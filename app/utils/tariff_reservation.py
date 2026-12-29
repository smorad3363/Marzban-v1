"""Purchase a future renewal now and apply the exact paid terms once.

The ordinary next_plan row is a queue projection only. The durable reservation
references the immutable purchased versions, independent of later price edits.
"""
from datetime import datetime, timezone

from app.db.models import (
    Admin, AdminUserPlan, AdminUserPlanVersion, AdminUserPlanPrice, User,
    UserPlanAssignment, UserUsageResetLogs, NextPlan, MarzhelpAdminSettings,
)
from app.db.tariff_models import (
    PlanTariffPurchase, PlanTariffReservation, PlanTariffVersion,
)
from app.models.user import UserDataLimitResetStrategy, UserStatus
from app.utils import admin_hierarchy, admin_plans, access_groups, money_billing, marzhelp_policy, admin_billing
from app.utils import tariff_catalog as catalog
from app.utils.tariff_policy import Operation
from app.device_limit.slots import sync_device_slots


def pending(db, user_id, *, lock=False):
    query = db.query(PlanTariffReservation).filter_by(pending_user_id=user_id)
    if lock:
        query = query.with_for_update().populate_existing()
    return query.one_or_none()


def require_no_pending(db, user_id):
    if pending(db, user_id, lock=True) is not None:
        catalog.fail("tariff_reservation_pending", "Resolve the paid reservation first")


def require_reservable(user):
    """Ended services must use immediate renewal, not a new queued charge."""
    now = int(datetime.now(timezone.utc).timestamp())
    if (user.status in (UserStatus.expired, UserStatus.limited)
            or (user.expire and user.expire <= now)
            or (user.data_limit and int(user.used_traffic or 0) >= user.data_limit)):
        catalog.fail("service_exhausted", "Renew this ended service immediately")


def _authorized_user(db, actor, user_id):
    user = catalog._locked(db, User, user_id)
    if user is None:
        catalog.fail("user_not_found")
    if not admin_hierarchy.can_access_user(db, actor, user):
        catalog.fail("user_scope_forbidden")
    return user


def _response(db, row):
    purchase = db.get(PlanTariffPurchase, row.purchase_id)
    version = db.get(AdminUserPlanVersion, row.legacy_version_id)
    return {
        "id": row.id, "state": row.state,
        "plan_id": version.plan_id, "access_group_id": purchase.access_group_id,
        "tariff_version_id": purchase.tariff_version_id,
        "duration_days": version.duration_days, "data_limit": version.data_limit,
        "concurrent_user_limit": version.concurrent_user_limit,
        "charged_user_days": purchase.billing_snapshot.get("days"),
        "price_toman": 0 if purchase.billing_snapshot.get("settlement") in ("time","usage") else purchase.price_toman,
        "charged_toman": purchase.billing_snapshot.get("charged_toman", 0),
    }


def reserve(db, *, actor, user_id, plan_id, access_group_id,
            expected_tariff_version_id, expected_price_toman, idempotency_key):
    user = _authorized_user(db, actor, user_id)
    old = db.query(PlanTariffPurchase).filter_by(
        idempotency_key=idempotency_key).with_for_update().populate_existing().one_or_none()
    if old is not None:
        row = db.query(PlanTariffReservation).filter_by(
            purchase_id=old.id).with_for_update().populate_existing().one_or_none()
        if (row is None or row.user_id != user.id or old.actor_admin_id != actor.id
                or old.access_group_id != access_group_id or old.tariff_version_id != expected_tariff_version_id
                or old.price_toman != expected_price_toman
                or catalog._locked(db, AdminUserPlanVersion, row.legacy_version_id).plan_id != plan_id):
            catalog.fail("idempotency_conflict")
        return row, False
    require_no_pending(db, user.id)
    require_reservable(user)
    admin_plans.require_renewal_slot(db, user)
    if user.access_group_id is None:
        catalog.fail("access_group_required")
    buyer = db.get(Admin, user.admin_id)
    if buyer is None:
        catalog.fail("user_owner_missing")
    admin_hierarchy.require_active_account(db, actor)
    admin_hierarchy.require_active_account(db, buyer)
    marzhelp_policy.validate_no_active_penalty(user)
    if not admin_plans.can_use_plan(db, actor, plan_id) or not admin_plans.can_use_plan(db, buyer, plan_id):
        catalog.fail("plan_access_forbidden")
    offer = catalog.resolve_offer(
        db, plan=db.get(AdminUserPlan, plan_id), group_id=access_group_id,
        operation=Operation.RESERVE_RENEWAL,
    )
    if offer is None or offer.legacy_plan.is_trial:
        catalog.fail("tariff_unavailable", "Reservations require a non-trial tariff")
    version = offer.legacy_version
    access_groups.validated_scope(db, access_group_id, buyer.id)
    if actor.id != buyer.id and not admin_hierarchy.is_owner(db, actor):
        access_groups.validated_scope(db, access_group_id, actor.id)
    if user.access_group_id != access_group_id:
        catalog.require_renewal_group_transfer(db, actor=actor, buyer=buyer, user=user, destination=offer)

    override = db.query(AdminUserPlanPrice).filter_by(
        admin_id=buyer.id, plan_id=plan_id).with_for_update().populate_existing().one_or_none()
    from app.utils import sales_policy
    sales_policy.require_plan(db, buyer, version, access_group_id, renewal=True)
    price = sales_policy.sale_price(db, buyer, int(override.price_toman) if override else offer.price_toman, data_limit=version.data_limit)
    if offer.tariff_version.id != expected_tariff_version_id or price != expected_price_toman:
        catalog.fail("tariff_quote_conflict", "Reservation price changed; confirm again")
    settings = db.query(MarzhelpAdminSettings).filter_by(
        admin_id=buyer.id).with_for_update().populate_existing().one_or_none()
    if settings is None:
        catalog.fail("policy_missing")
    mode = admin_billing.billing_mode(settings)
    # Reserve using the same commercial modes as normal Plan renewal.
    # Retired seat-credit mode has no prepaid reservation contract.
    if mode == admin_billing.BillingMode.SEAT_CREDIT:
        catalog.fail("tariff_reservation_billing_unavailable")
    marzhelp_policy._validate_data_limit(settings, version.data_limit or None)
    marzhelp_policy._validate_subscription_mode(settings, version.data_limit or None,
                                                version.concurrent_user_limit)
    marzhelp_policy._validate_billing_plan(settings, version.concurrent_user_limit)
    marzhelp_policy._validate_expiration(settings, None, version.duration_days * 86400)
    if (not settings.all_user_limits and version.concurrent_user_limit is not None
            and version.concurrent_user_limit not in settings.allowed_user_limits):
        catalog.fail("user_limit_forbidden")
    # Reserve capacity and renewal allowance at purchase, not again at activation.
    if mode == admin_billing.BillingMode.ALLOCATED_TRAFFIC:
        marzhelp_policy._validate_traffic_credit(
            db, settings, allocated_charge=int(version.data_limit or 0),
            unlimited_requested=version.data_limit == 0)
    elif mode in (admin_billing.BillingMode.USED_TRAFFIC, admin_billing.BillingMode.USER_CREDIT):
        marzhelp_policy._validate_traffic_credit(db, settings)
    elif mode == admin_billing.BillingMode.LEGACY_COMPAT and settings.calculate_volume == "created_traffic":
        marzhelp_policy._validate_traffic_credit(
            db, settings, allocated_charge=int(version.data_limit or 0),
            unlimited_requested=version.data_limit == 0)
    marzhelp_policy.record_lifetime_created(settings, version.data_limit)
    settings.renewals_used = int(settings.renewals_used or 0) + 1
    assignment = UserPlanAssignment(
        user_id=user.id, plan_id=plan_id, version_id=version.id,
        actor_admin_id=actor.id, operation_type="reserve", is_trial=False,
        idempotency_key=idempotency_key,
    )
    db.add(assignment)
    from app.utils.group_billing import plan_event
    billing = plan_event(db, buyer, version, access_group_id, "reserve", idempotency_key, user.id) or money_billing.charge_plan_purchase(
        db, buyer=buyer, actor=actor, plan=offer.legacy_plan, version=version,
        operation_type="reserve", idempotency_key=idempotency_key, user_id=user.id)
    if billing and billing.get("buyer_price_toman",price) != price:
        catalog.fail("tariff_quote_conflict", "Reservation price changed; confirm again")
    if (price > 0 and not admin_hierarchy.is_owner(db, buyer)
            and (mode == admin_billing.BillingMode.ALLOCATED_TRAFFIC or not version.data_limit)
            and settings.money_billing_enabled
            and (not billing or billing["charged_toman"] != price)):
        catalog.fail("tariff_reservation_billing_unavailable", "Paid reservation must be charged before activation")
    catalog.record_purchase(
        db, offer=offer, assignment=assignment, buyer=buyer,
        billing={"buyer_price_toman": price, "reservation": True, **(billing or {})})
    purchase = db.query(PlanTariffPurchase).filter_by(assignment_id=assignment.id).one()
    # Existing scheduler fires on exhaustion or expiry. Expire here is a display
    # estimate; activation computes actual expiry using the purchased duration.
    now = int(datetime.now(timezone.utc).timestamp())
    queue = NextPlan(data_limit=version.data_limit,
                     expire=max(now, int(user.expire or 0)) + version.duration_days * 86400,
                     add_remaining_traffic=False, fire_on_either=True)
    user.next_plan = queue
    db.flush()
    row = PlanTariffReservation(
        user_id=user.id, pending_user_id=user.id, next_plan_id=queue.id,
        purchase_id=purchase.id, legacy_version_id=version.id,
        source_group_id=user.access_group_id, state="pending")
    db.add(row)
    db.flush()
    return row, True


def activate(db, user, row):
    """Apply paid terms only. No price lookup, debit, or second quota charge."""
    purchase = db.get(PlanTariffPurchase, row.purchase_id)
    version = db.get(AdminUserPlanVersion, row.legacy_version_id)
    if (row.state != "pending" or row.pending_user_id != user.id or user.next_plan is None
            or row.next_plan_id != user.next_plan.id or purchase is None or version is None
            or purchase.buyer_admin_id != user.admin_id or row.source_group_id != user.access_group_id):
        catalog.fail("tariff_reservation_conflict", "Paid reservation no longer matches the account")
    buyer = db.get(Admin, user.admin_id)
    if buyer is None:
        catalog.fail("user_owner_missing")
    admin_hierarchy.require_active_account(db, buyer)
    marzhelp_policy.validate_no_active_penalty(user)
    access_groups.validated_scope(db, purchase.access_group_id, buyer.id)
    if user.access_group_id != purchase.access_group_id:
        if not user.data_limit or not version.data_limit:
            catalog.fail("unlimited_group_transfer_forbidden")
        access_groups.apply_to_user(db, user, purchase.access_group_id)
    now = int(datetime.now(timezone.utc).timestamp())
    if user.used_traffic:
        db.add(UserUsageResetLogs(user_id=user.id, used_traffic_at_reset=user.used_traffic))
    user.used_traffic = 0
    user.node_usages.clear()
    user.data_limit = version.data_limit or None
    user.concurrent_user_limit = version.concurrent_user_limit
    user.data_limit_reset_strategy = UserDataLimitResetStrategy(version.reset_strategy)
    user.form_duration_days = None
    from app.utils.owner_pricing import duration_multiplier_basis_points
    user.duration_multiplier_basis_points = duration_multiplier_basis_points(version.duration_days) if purchase.billing_snapshot.get("settlement") == "usage" else 10000
    if user.status == UserStatus.on_hold and not user.expire and not user.online_at:
        user.on_hold_expire_duration = int(user.on_hold_expire_duration or 0) + version.duration_days * 86400
        user.expire = None
    else:
        user.expire = max(now, int(user.expire or 0)) + version.duration_days * 86400
        user.on_hold_expire_duration = None
        user.status = UserStatus.active
    user.on_hold_timeout = None
    sync_device_slots(db, user)
    user.allocated_usage_baseline = money_billing.usage_total(db, user)
    from app.utils import trials
    previous_trial = trials.active_trial(db, user.id)
    if previous_trial is not None:
        wallet = db.query(MarzhelpAdminSettings).filter_by(admin_id=purchase.buyer_admin_id).with_for_update().populate_existing().one()
        trials.converted(db, previous_trial, wallet, purchase.billing_snapshot)
    activation = UserPlanAssignment(
        user_id=user.id, plan_id=version.plan_id, version_id=version.id,
        actor_admin_id=purchase.actor_admin_id, operation_type="reserve_activate",
        is_trial=False, idempotency_key=f"tariff-activate:{row.id}:{purchase.id}",
    )
    db.add(activation)
    db.flush()
    row.state = "activated"
    row.pending_user_id = None
    row.activation_assignment_id = activation.id
    row.activation_usage_baseline = user.allocated_usage_baseline
    row.resolved_at = datetime.now(timezone.utc).replace(tzinfo=None)
    row.next_plan_id = None
    queue = user.next_plan
    user.next_plan = None
    db.delete(queue)
    db.flush()
    return user


def cancel(db, *, actor, user_id, confirm_no_refund):
    if not admin_hierarchy.is_owner(db, actor):
        catalog.fail("tariff_owner_only")
    if not confirm_no_refund:
        catalog.fail("invalid_reservation_cancel_confirmation")
    user = _authorized_user(db, actor, user_id)
    row = pending(db, user.id, lock=True)
    if row is None:
        catalog.fail("tariff_reservation_not_found")
    if user.next_plan is None or user.next_plan.id != row.next_plan_id:
        catalog.fail("tariff_reservation_conflict")
    queue = user.next_plan
    row.pending_user_id = None
    row.next_plan_id = None
    row.state = "cancelled"
    row.resolved_by_admin_id = actor.id
    row.resolved_at = datetime.now(timezone.utc).replace(tzinfo=None)
    user.next_plan = None
    db.delete(queue)
    db.flush()
    return row
