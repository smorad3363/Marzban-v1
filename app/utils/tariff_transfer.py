"""Atomic, explicitly confirmed group transfer for a finite purchased Plan."""
from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.db.models import (
    Admin, AdminUserPlan, AdminUserPlanPrice, User, UserPlanAssignment,
    MarzhelpAdminSettings,
)
from app.db.tariff_models import GroupTransferRule, PlanTariff, PlanTariffPurchase
from app.utils import admin_hierarchy, admin_plans, access_groups, money_billing
from app.utils import tariff_catalog as catalog
from app.utils.tariff_policy import (
    DEFAULT_TRANSFER_POLICY, Operation, TransferPolicy, TariffPolicyError,
    group_transfer_charge,
)


@dataclass(frozen=True)
class Quote:
    source: catalog.ResolvedOffer
    destination: catalog.ResolvedOffer
    buyer: Admin
    total_bytes: int
    remaining_bytes: int
    price_toman: int
    policy: TransferPolicy
    owner: bool

    def public(self):
        return {
            "source_group_id": self.source.tariff.access_group_id,
            "destination_group_id": self.destination.tariff.access_group_id,
            "source_tariff_version_id": self.source.tariff_version.id,
            "destination_tariff_version_id": self.destination.tariff_version.id,
            "remaining_bytes": self.remaining_bytes,
            "total_bytes": self.total_bytes,
            "price_toman": self.price_toman,
            "policy": self.policy.value,
        }


def _price(db, buyer, offer):
    row = db.query(AdminUserPlanPrice).filter_by(
        admin_id=buyer.id, plan_id=offer.legacy_plan.id
    ).with_for_update().populate_existing().one_or_none()
    return int(row.price_toman) if row is not None else offer.price_toman


def _user(db, actor, user_id):
    user = catalog._locked(db, User, user_id)
    if user is None:
        catalog.fail("user_not_found")
    if not admin_hierarchy.can_access_user(db, actor, user):
        catalog.fail("user_scope_forbidden")
    return user


def quote(db: Session, *, actor: Admin, user_id: int, destination_group_id: int) -> Quote:
    user = _user(db, actor, user_id)
    if user.access_group_id == destination_group_id:
        catalog.fail("invalid_group_transfer_policy", "Select another group")
    if not user.data_limit:
        catalog.fail("unlimited_group_transfer_forbidden")
    if user.next_plan is not None:
        catalog.fail("tariff_reservation_pending", "Resolve the pending reservation first")
    buyer = db.get(Admin, user.admin_id)
    if buyer is None:
        catalog.fail("user_owner_missing")
    owner = admin_hierarchy.is_owner(db, actor)
    admin_hierarchy.require_active_account(db, actor)
    admin_hierarchy.require_active_account(db, buyer)
    binding = catalog._source_binding(db, user)
    if binding is None:
        catalog.fail("tariff_unavailable")
    rows = db.query(PlanTariff).filter(
        PlanTariff.template_id == binding.template_id,
        PlanTariff.access_group_id.in_([user.access_group_id, destination_group_id]),
    ).order_by(PlanTariff.id).all()
    if len(rows) != 2:
        catalog.fail("tariff_unavailable", "Equivalent tariff missing")
    # Match the catalog update order; lock both plans before template/version reads.
    plans = {row.id: catalog._locked(db, AdminUserPlan, row.id) for row in rows}
    offers = {}
    for row in rows:
        group_id = row.access_group_id
        plan = plans[row.id]
        if plan is None:
            catalog.fail("tariff_unavailable")
        if group_id == destination_group_id:
            if not admin_plans.can_use_plan(db, actor, plan.id) or not admin_plans.can_use_plan(db, buyer, plan.id):
                catalog.fail("plan_access_forbidden")
        resolved = catalog.resolve_offer(
            db, plan=plan, group_id=group_id,
            operation=Operation.RENEW if group_id == user.access_group_id else Operation.CREATE,
        )
        if resolved is None:
            catalog.fail("tariff_unavailable")
        offers[group_id] = resolved
    source, destination = offers[user.access_group_id], offers[destination_group_id]
    access_groups.validated_scope(db, destination_group_id, buyer.id)
    if not owner and actor.id != buyer.id:
        access_groups.validated_scope(db, destination_group_id, actor.id)
    if not destination.template_version.data_limit:
        catalog.fail("unlimited_group_transfer_forbidden")
    rule = db.query(GroupTransferRule).filter_by(
        source_group_id=user.access_group_id, destination_group_id=destination_group_id
    ).with_for_update().populate_existing().one_or_none()
    policy = TransferPolicy(rule.policy) if rule else DEFAULT_TRANSFER_POLICY
    total = int(user.data_limit)
    remaining = max(0, total - int(user.used_traffic or 0))
    try:
        price = group_transfer_charge(
            policy=policy, owner=owner, at_renewal=False,
            source_unlimited=False, destination_unlimited=False,
            source_price_toman=_price(db, buyer, source),
            destination_price_toman=_price(db, buyer, destination),
            total_bytes=total, remaining_bytes=remaining,
        )
    except TariffPolicyError as exc:
        catalog.fail(exc.code)
    settings = db.get(MarzhelpAdminSettings, buyer.id)
    if settings and settings.billing_mode == "USED_TRAFFIC":
        from app.utils.group_billing import rate
        rate(db, settings, destination_group_id, "usage")
        price = 0
    if price:
        if settings is None or not settings.money_billing_enabled or settings.billing_mode not in money_billing.PRICED_PLAN_MODES:
            catalog.fail("tariff_transfer_billing_unavailable", "Wallet billing is required")
    return Quote(source, destination, buyer, total, remaining, price, policy, owner)


def transfer(db: Session, *, actor: Admin, user_id: int, destination_group_id: int,
             expected_source_group_id: int, expected_source_tariff_version_id: int,
             expected_destination_tariff_version_id: int, expected_price_toman: int,
             idempotency_key: str):
    user = _user(db, actor, user_id)
    replay = db.query(UserPlanAssignment).filter_by(
        idempotency_key=idempotency_key).with_for_update().populate_existing().one_or_none()
    if replay is not None:
        saved = db.query(PlanTariffPurchase).filter_by(
            assignment_id=replay.id).with_for_update().populate_existing().one_or_none()
        if (replay.operation_type != "transfer" or replay.actor_admin_id != actor.id
                or replay.user_id != user.id or saved is None
                or saved.access_group_id != destination_group_id
                or saved.price_toman != expected_price_toman
                or saved.billing_snapshot.get("confirmation") != {
                    "source_group_id": expected_source_group_id,
                    "source_tariff_version_id": expected_source_tariff_version_id,
                    "destination_tariff_version_id": expected_destination_tariff_version_id,
                }):
            catalog.fail("idempotency_conflict")
        return user, saved.price_toman, False
    current = quote(db, actor=actor, user_id=user.id, destination_group_id=destination_group_id)
    confirmation = {
        "source_group_id": expected_source_group_id,
        "source_tariff_version_id": expected_source_tariff_version_id,
        "destination_tariff_version_id": expected_destination_tariff_version_id,
    }
    if (any(current.public()[key] != value for key, value in confirmation.items())
            or current.price_toman != expected_price_toman):
        catalog.fail("tariff_quote_conflict", "Transfer quote changed; confirm again")
    offer = current.destination
    billing = None
    if current.price_toman:
        billing = money_billing.charge_plan_purchase(
            db, buyer=current.buyer, actor=actor,
            plan=offer.legacy_plan, version=offer.legacy_version,
            operation_type="transfer", idempotency_key=idempotency_key, user_id=user.id,
            transfer_source=(current.source.legacy_plan, current.source.legacy_version),
            transfer_volume=(current.total_bytes, current.remaining_bytes),
            expected_transfer_toman=current.price_toman,
        )
        if not billing or billing["charged_toman"] != current.price_toman:
            catalog.fail("tariff_transfer_billing_unavailable")
    access_groups.apply_to_user(db, user, destination_group_id)
    assignment = UserPlanAssignment(
        user_id=user.id, actor_admin_id=actor.id, plan_id=offer.legacy_plan.id,
        version_id=offer.legacy_version.id, operation_type="transfer",
        is_trial=bool(offer.legacy_plan.is_trial), idempotency_key=idempotency_key,
    )
    db.add(assignment)
    catalog.record_purchase(
        db, offer=offer, assignment=assignment, buyer=current.buyer,
        billing={"buyer_price_toman": current.price_toman, "confirmation": confirmation,
                 "remaining_bytes": current.remaining_bytes, "total_bytes": current.total_bytes,
                 **(billing or {})}, waived=current.owner,
    )
    db.flush()
    return user, current.price_toman, True
