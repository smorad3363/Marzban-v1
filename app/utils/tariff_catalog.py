"""Transactional catalog for technical plans and group-specific offers.

Legacy AdminUserPlan IDs are stable sale IDs. Their current version is a
compatibility projection maintained alongside the authoritative catalog.
Callers own the transaction, authorization and network application.
"""
from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.db.models import (
    AccessGroup, Admin, AdminUserPlan, AdminUserPlanVersion, AdminUserPlanPrice,
)
from app.db.tariff_models import (
    PlanTemplate, PlanTemplateVersion, PlanTariff, PlanTariffVersion,
    PlanTariffPurchase, GroupTransferRule,
)
from app.utils import admin_hierarchy
from app.utils.tariff_policy import (
    Operation, PlanTerms, SaleState, TariffPolicyError, TransferPolicy,
    DEFAULT_TRANSFER_POLICY, group_transfer_charge,
    require_legacy_group_match, require_tariff_operation,
)


def fail(code: str, message: str | None = None):
    raise admin_hierarchy.HierarchyError(code, message or code)


def _terms(owner_id: int, is_trial: bool, version) -> PlanTerms:
    return PlanTerms(
        owner_admin_id=owner_id,
        data_limit=int(version.data_limit),
        duration_days=int(version.duration_days),
        concurrent_user_limit=version.concurrent_user_limit,
        reset_strategy=version.reset_strategy,
        renewal_volume_strategy=version.renewal_volume_strategy,
        renewal_time_strategy=version.renewal_time_strategy,
        is_trial=bool(is_trial),
    )


def _technical_values(terms: PlanTerms) -> dict:
    return dict(
        data_limit=terms.data_limit,
        duration_days=terms.duration_days,
        concurrent_user_limit=terms.concurrent_user_limit,
        reset_strategy=terms.reset_strategy,
        renewal_volume_strategy=terms.renewal_volume_strategy,
        renewal_time_strategy=terms.renewal_time_strategy,
    )


def _latest(db, model, key, value, *, lock=False):
    query = db.query(model).filter(key == value).order_by(model.version_number.desc())
    if lock:
        query = query.with_for_update().populate_existing()
    return query.first()


def _locked(db, model, identity):
    return db.query(model).filter(model.id == identity).with_for_update().populate_existing().one_or_none()


def _require_owner(db, actor):
    if not admin_hierarchy.is_owner(db, actor):
        fail("tariff_owner_only", "Only the Owner can manage tariffs")


def _validate_terms(terms):
    if terms.data_limit < 0 or terms.duration_days <= 0:
        fail("invalid_plan_terms")
    if terms.concurrent_user_limit is not None and terms.concurrent_user_limit <= 0:
        fail("invalid_plan_terms")


def _validate_price(price_toman, state, is_trial):
    if type(price_toman) is not int or price_toman < 0 or not isinstance(state, SaleState):
        fail("invalid_tariff_amount")
    if is_trial and price_toman != 0:
        fail("trial_tariff_must_be_free")


@dataclass(frozen=True)
class ResolvedOffer:
    tariff: PlanTariff
    tariff_version: PlanTariffVersion
    template: PlanTemplate
    template_version: PlanTemplateVersion
    legacy_plan: AdminUserPlan
    legacy_version: AdminUserPlanVersion

    @property
    def price_toman(self):
        return int(self.tariff_version.price_toman)


def catalog_enabled(db: Session, owner_admin_id: int) -> bool:
    return db.query(PlanTemplate.id).filter(
        PlanTemplate.owner_admin_id == owner_admin_id
    ).first() is not None


def resolve_offer(
    db: Session, *, plan: AdminUserPlan, group_id: int, operation: Operation, lock: bool = True,
) -> ResolvedOffer | None:
    """Resolve and enforce a sale; old unconfigured installations remain readable.

    After a catalog is configured for an owner, unmapped plans cannot bypass it.
    Locks and current reads prevent using a stale tariff after a price edit.
    """
    if lock:
        plan = _locked(db, AdminUserPlan, plan.id)
    if plan is None or plan.archived_at is not None:
        fail("plan_access_forbidden")
    tariff = _locked(db, PlanTariff, plan.id) if lock else db.get(PlanTariff, plan.id)
    if tariff is None:
        if catalog_enabled(db, plan.owner_admin_id):
            fail("tariff_unavailable", "Plan has no configured tariff")
        return None
    try:
        require_legacy_group_match(offer_group_id=tariff.access_group_id,
                                   requested_group_id=group_id)
    except TariffPolicyError as exc:
        fail(exc.code, "The selected Plan is not sold in this Access Group")
    template = _locked(db, PlanTemplate, tariff.template_id) if lock else db.get(PlanTemplate, tariff.template_id)
    group = db.get(AccessGroup, group_id)
    if (template is None or template.archived_at is not None or group is None
            or group.archived_at is not None
            or template.owner_admin_id != plan.owner_admin_id
            or group.owner_admin_id != plan.owner_admin_id):
        fail("tariff_unavailable")
    current = _latest(db, PlanTariffVersion, PlanTariffVersion.tariff_id, tariff.id, lock=lock)
    terms = _latest(db, PlanTemplateVersion, PlanTemplateVersion.template_id, template.id, lock=lock)
    if current is None or terms is None:
        fail("tariff_version_missing")
    try:
        require_tariff_operation(price_toman=int(current.price_toman),
                                 state=SaleState(current.state), operation=operation)
    except (ValueError, TariffPolicyError) as exc:
        fail(getattr(exc, "code", "invalid_tariff_state"))
    legacy = _locked(db, AdminUserPlanVersion, plan.current_version_id) if lock else db.get(
        AdminUserPlanVersion, plan.current_version_id)
    if (legacy is None or legacy.plan_id != plan.id
            or _terms(plan.owner_admin_id, plan.is_trial, legacy) != _terms(template.owner_admin_id, terms.is_trial, terms)
            or int(legacy.price_toman) != int(current.price_toman)):
        fail("tariff_projection_conflict", "Tariff compatibility projection is stale")
    return ResolvedOffer(tariff, current, template, terms, plan, legacy)


def _new_template(db, actor, name, terms):
    _validate_terms(terms)
    if terms.owner_admin_id != actor.id:
        fail("tariff_owner_only")
    name = name.strip()
    if not name or len(name) > 128:
        fail("invalid_plan_name")
    template = PlanTemplate(owner_admin_id=actor.id, name=name)
    db.add(template)
    db.flush()
    version = PlanTemplateVersion(
        template_id=template.id, version_number=1, **_technical_values(terms),
        is_trial=terms.is_trial, created_by_admin_id=actor.id,
    )
    db.add(version)
    db.flush()
    return template, version


def create_template(db: Session, actor: Admin, *, name: str, terms: PlanTerms):
    _require_owner(db, actor)
    return _new_template(db, actor, name, terms)


def _append_projection(db, actor, plan, terms, price):
    old = _latest(db, AdminUserPlanVersion, AdminUserPlanVersion.plan_id, plan.id, lock=True)
    number = 1 if old is None else old.version_number + 1
    row = AdminUserPlanVersion(
        plan_id=plan.id, version_number=number, price_toman=price,
        **_technical_values(terms), created_by_admin_id=actor.id,
    )
    db.add(row)
    db.flush()
    plan.current_version_id = row.id
    plan.is_trial = bool(terms.is_trial)
    db.flush()
    return row


def _append_tariff_version(db, actor, tariff, price_toman, state):
    old = _latest(db, PlanTariffVersion, PlanTariffVersion.tariff_id, tariff.id, lock=True)
    row = PlanTariffVersion(
        tariff_id=tariff.id, version_number=1 if old is None else old.version_number + 1,
        price_toman=price_toman, state=state.value, created_by_admin_id=actor.id,
    )
    db.add(row)
    db.flush()
    return row


def group_unlimited(db, group_id, *, lock=False):
    """The first live offer defines the product family. Names are display-only."""
    query = (db.query(AdminUserPlanVersion.data_limit)
             .select_from(PlanTariff)
             .join(AdminUserPlan, AdminUserPlan.id == PlanTariff.id)
             .join(AdminUserPlanVersion, AdminUserPlanVersion.id == AdminUserPlan.current_version_id)
             .filter(PlanTariff.access_group_id == group_id, AdminUserPlan.archived_at.is_(None),
                     AdminUserPlan.is_trial.is_(False)))
    if lock:
        query = query.with_for_update()
    kinds = {limit == 0 for (limit,) in query}
    if len(kinds) > 1:
        if lock:
            fail("mixed_product_group")
        return None
    return next(iter(kinds), None)


def create_offer(db: Session, actor: Admin, *, template_id: int, group_id: int,
                 price_toman: int, state: SaleState, name: str | None = None,
                 category_id: int | None = None, allowed_admin_ids=(), include_subtree=False):
    """Create one commercial offer while sharing the template's current terms."""
    _require_owner(db, actor)
    from app.utils import admin_plans

    template = _locked(db, PlanTemplate, template_id)
    group = _locked(db, AccessGroup, group_id)
    if (template is None or group is None or template.archived_at is not None
            or group.archived_at is not None or template.owner_admin_id != actor.id
            or group.owner_admin_id != actor.id):
        fail("tariff_unavailable")
    if db.query(PlanTariff).filter_by(template_id=template_id, access_group_id=group_id).first():
        fail("tariff_already_exists")
    version = _latest(db, PlanTemplateVersion, PlanTemplateVersion.template_id, template_id, lock=True)
    if version is None:
        fail("tariff_version_missing")
    family = group_unlimited(db, group_id, lock=True)
    if not version.is_trial and family is not None and family != (version.data_limit == 0):
        fail("mixed_product_group")
    _validate_price(price_toman, state, bool(version.is_trial))
    admin_plans._validate_category(db, actor, category_id)
    admin_plans._validate_access_targets(db, actor, list(allowed_admin_ids))
    name = (name or f"{group.name} - {template.name}").strip()
    if not name or len(name) > 128:
        fail("invalid_plan_name")
    plan = AdminUserPlan(owner_admin_id=actor.id, name=name, category_id=category_id,
                         is_trial=bool(version.is_trial))
    db.add(plan)
    db.flush()
    _append_projection(db, actor, plan, _terms(actor.id, version.is_trial, version), price_toman)
    admin_plans._replace_access(db, plan, list(allowed_admin_ids), include_subtree)
    tariff = PlanTariff(id=plan.id, template_id=template_id, access_group_id=group_id)
    db.add(tariff)
    db.flush()
    _append_tariff_version(db, actor, tariff, price_toman, state)
    return tariff


def copy_group_offers(db: Session, actor: Admin, *, source_group_id: int,
                      destination_group_id: int, items: list[dict]):
    """Copy missing offers atomically, retaining prices explicitly confirmed
    in the preview and source sale states. Never copy admin grants or overrides."""
    _require_owner(db, actor)
    ids = [row["source_tariff_id"] for row in items]
    if source_group_id == destination_group_id or not ids or len(ids) > 500 or len(set(ids)) != len(ids):
        fail("invalid_tariff_copy")
    with db.begin_nested():
        # Lock sale projections first, consistent with tariff updates.
        plans = {i: _locked(db, AdminUserPlan, i) for i in sorted(ids)}
        tariffs = {i: _locked(db, PlanTariff, i) for i in sorted(ids)}
        prepared = []
        for row in sorted(items, key=lambda x: x["source_tariff_id"]):
            i = row["source_tariff_id"]
            plan, tariff = plans[i], tariffs[i]
            if (plan is None or plan.archived_at or plan.owner_admin_id != actor.id
                    or tariff is None or tariff.access_group_id != source_group_id):
                fail("tariff_unavailable")
            template = _locked(db, PlanTemplate, tariff.template_id)
            if template is None or template.archived_at or template.owner_admin_id != actor.id:
                fail("tariff_unavailable")
            version = _latest(db, PlanTariffVersion, PlanTariffVersion.tariff_id, i, lock=True)
            terms = _latest(db, PlanTemplateVersion, PlanTemplateVersion.template_id, template.id, lock=True)
            if (version is None or terms is None or version.id != row["expected_source_version_id"]
                    or terms.id != row["expected_template_version_id"]):
                fail("tariff_version_conflict", "Source offer changed; preview again")
            state = SaleState(version.state)
            _validate_price(row["price_toman"], state, bool(terms.is_trial))
            prepared.append((template.id, row["price_toman"], state))
        for group_id in sorted((source_group_id, destination_group_id)):
            group = _locked(db, AccessGroup, group_id)
            if group is None or group.archived_at or group.owner_admin_id != actor.id:
                fail("access_group_unavailable")
        for template_id, _, _ in prepared:
            if db.query(PlanTariff.id).filter_by(template_id=template_id, access_group_id=destination_group_id).with_for_update().first():
                fail("tariff_copy_destination_conflict", "Destination already has an offer; preview again")
        return [create_offer(db, actor, template_id=template_id,
                             group_id=destination_group_id, price_toman=price, state=state)
                for template_id, price, state in prepared]


_CATEGORY_UNSET = object()


def change_tariff(db: Session, actor: Admin, *, tariff_id: int, expected_version: int,
                  price_toman: int, state: SaleState, category_id=_CATEGORY_UNSET):
    """Append a price revision and update only that offer's legacy projection."""
    _require_owner(db, actor)
    plan = _locked(db, AdminUserPlan, tariff_id)
    tariff = _locked(db, PlanTariff, tariff_id)
    if tariff is None or plan is None or plan.owner_admin_id != actor.id or plan.archived_at:
        fail("tariff_unavailable")
    template = _locked(db, PlanTemplate, tariff.template_id)
    if template is None or template.archived_at or template.owner_admin_id != actor.id:
        fail("tariff_unavailable")
    current = _latest(db, PlanTariffVersion, PlanTariffVersion.tariff_id, tariff_id, lock=True)
    terms = _latest(db, PlanTemplateVersion, PlanTemplateVersion.template_id, template.id, lock=True)
    if current is None or terms is None:
        fail("tariff_version_missing")
    if current.version_number != expected_version:
        fail("tariff_version_conflict", "Tariff price changed; reload and confirm")
    _validate_price(price_toman, state, bool(terms.is_trial))
    # Preserve all existing override prices. A base increase must not create
    # a resale price below its parent's purchase price, including descendants.
    overrides = {row.admin_id: int(row.price_toman) for row in
                 db.query(AdminUserPlanPrice).filter_by(plan_id=plan.id).with_for_update().all()}
    admins = db.query(Admin).filter(Admin.deleted_at.is_(None)).all()
    for admin in admins:
        if admin.parent_admin_id is None:
            continue
        child_price = overrides.get(admin.id, price_toman)
        parent_price = overrides.get(admin.parent_admin_id, price_toman)
        if child_price < parent_price:
            fail("plan_price_below_parent", "Adjust reseller overrides before changing this tariff")
    category_changed = category_id is not _CATEGORY_UNSET and category_id != plan.category_id
    if category_changed:
        from app.utils import admin_plans
        admin_plans._validate_category(db, actor, category_id)
        plan.category_id = category_id
    if current.price_toman == price_toman and current.state == state.value and not category_changed:
        return current
    row = _append_tariff_version(db, actor, tariff, price_toman, state)
    _append_projection(db, actor, plan, _terms(actor.id, terms.is_trial, terms), price_toman)
    return row


def import_legacy_catalog(db: Session, actor: Admin, mapping: dict[int, int]):
    """Explicit, all-or-nothing mapping; no inference from category or names.

    Equal technical fingerprints share a new template. Old sale IDs,
    versions, overrides and user history remain untouched.
    """
    _require_owner(db, actor)
    if catalog_enabled(db, actor.id):
        fail("tariff_catalog_already_configured")
    plans = db.query(AdminUserPlan).filter_by(owner_admin_id=actor.id, archived_at=None).order_by(
        AdminUserPlan.id).with_for_update().all()
    if set(mapping) != {plan.id for plan in plans} or not plans:
        fail("tariff_mapping_incomplete")
    groups = {g.id: g for g in db.query(AccessGroup).filter(
        AccessGroup.id.in_(set(mapping.values()))).with_for_update().all()}
    prepared = []
    pairs = set()
    for plan in plans:
        version = _locked(db, AdminUserPlanVersion, plan.current_version_id)
        group_id = mapping[plan.id]
        group = groups.get(group_id)
        if (group is None or group.archived_at is not None or group.owner_admin_id != actor.id
                or version is None or version.plan_id != plan.id):
            fail("tariff_mapping_invalid")
        terms = _terms(actor.id, plan.is_trial, version)
        _validate_terms(terms)
        _validate_price(int(version.price_toman), SaleState.ENABLED, terms.is_trial)
        if (terms, group_id) in pairs:
            fail("tariff_mapping_duplicate")
        pairs.add((terms, group_id))
        prepared.append((plan, version, terms, group_id))
    templates = {}
    for plan, version, terms, group_id in prepared:
        if terms not in templates:
            # Include the stable ID so genuinely distinct terms never collide.
            name = f"Technical plan {plan.id}"
            templates[terms], _ = _new_template(db, actor, name, terms)
        tariff = PlanTariff(id=plan.id, template_id=templates[terms].id, access_group_id=group_id)
        db.add(tariff)
        db.flush()
        _append_tariff_version(db, actor, tariff, int(version.price_toman), SaleState.ENABLED)
    return {"templates": len(templates), "tariffs": len(prepared)}


def update_template(db: Session, actor: Admin, *, template_id: int,
                    expected_version: int, terms: PlanTerms):
    """Update technical terms once, preserving independent prices and old versions."""
    _require_owner(db, actor)
    _validate_terms(terms)
    # Lock sale projections before the template, in stable ID order.
    ids = [row[0] for row in db.query(PlanTariff.id).filter_by(
        template_id=template_id).order_by(PlanTariff.id).all()]
    plans = [_locked(db, AdminUserPlan, offer_id) for offer_id in ids]
    tariffs = [_locked(db, PlanTariff, offer_id) for offer_id in ids]
    template = _locked(db, PlanTemplate, template_id)
    if template is None or template.archived_at or template.owner_admin_id != actor.id:
        fail("tariff_unavailable")
    if terms.owner_admin_id != template.owner_admin_id:
        fail("tariff_owner_only")
    # Refuse to miss an offer inserted while discovering the lock set.
    locked_ids = [row[0] for row in db.query(PlanTariff.id).filter_by(
        template_id=template_id).order_by(PlanTariff.id).with_for_update().all()]
    if ids != locked_ids:
        fail("tariff_version_conflict", "Offer list changed; reload and confirm")
    current = _latest(db, PlanTemplateVersion, PlanTemplateVersion.template_id,
                      template_id, lock=True)
    if current is None or current.version_number != expected_version:
        fail("tariff_version_conflict")
    if ids and bool(current.data_limit) != bool(terms.data_limit):
        fail("mixed_product_group")
    if bool(current.is_trial) != terms.is_trial:
        fail("plan_trial_kind_immutable")
    if _terms(actor.id, current.is_trial, current) == terms:
        return current
    revision = PlanTemplateVersion(
        template_id=template_id, version_number=current.version_number + 1,
        **_technical_values(terms), is_trial=terms.is_trial, created_by_admin_id=actor.id,
    )
    db.add(revision)
    db.flush()
    for plan, tariff in zip(plans, tariffs):
        current_price = _latest(db, PlanTariffVersion, PlanTariffVersion.tariff_id,
                                tariff.id, lock=True)
        if current_price is None or plan is None:
            fail("tariff_version_missing")
        # A time-credit quote must expire when the purchased user-days change.
        if (not terms.data_limit or not current.data_limit) and (
            current.data_limit != terms.data_limit or current.duration_days != terms.duration_days
            or current.concurrent_user_limit != terms.concurrent_user_limit
        ):
            _append_tariff_version(db, actor, tariff, int(current_price.price_toman), SaleState(current_price.state))
        _append_projection(db, actor, plan, terms, int(current_price.price_toman))
    return revision


def eligible_plans(db: Session, actor: Admin, plans, *, group_id: int | None,
                   operation: Operation = Operation.CREATE):
    """Filter the existing permission-scoped legacy sales catalog."""
    from app.utils import access_groups

    from app.db.models import MarzhelpAdminSettings
    account = db.get(MarzhelpAdminSettings, actor.id)
    group_ids = {g.id for g in access_groups.list_groups(db, actor)}
    if group_id is not None and group_id not in group_ids:
        fail("access_group_forbidden")
    result = []
    for plan in plans:
        if plan.is_trial and operation != Operation.CREATE:
            continue
        tariff = db.get(PlanTariff, plan.id)
        if tariff is None:
            if not catalog_enabled(db, plan.owner_admin_id):
                from app.utils import sales_policy
                from app.db.models import AdminUserPlanVersion
                try:
                    sales_policy.require_plan(db, actor, db.get(AdminUserPlanVersion, plan.current_version_id),
                                              group_id, trial=plan.is_trial, renewal=operation != Operation.CREATE)
                except admin_hierarchy.HierarchyError:
                    continue
                result.append(plan)
            continue
        if tariff.access_group_id not in group_ids:
            continue
        if group_id is not None and tariff.access_group_id != group_id:
            continue
        try:
            resolve_offer(db, plan=plan, group_id=tariff.access_group_id,
                          operation=operation, lock=False)
        except admin_hierarchy.HierarchyError as exc:
            if exc.code in ("tariff_unavailable", "tariff_renew_only"):
                continue
            raise
        from app.utils import sales_policy
        from app.db.models import AdminUserPlanVersion
        try:
            sales_policy.require_plan(db, actor, db.get(AdminUserPlanVersion, plan.current_version_id),
                                      tariff.access_group_id, trial=plan.is_trial, renewal=operation != Operation.CREATE)
        except admin_hierarchy.HierarchyError:
            continue
        result.append(plan)
    return result


def require_replay_group(db: Session, assignment, group_id):
    """An explicit change of group cannot reuse a completed purchase key."""
    if group_id is None:
        return
    snapshot = db.query(PlanTariffPurchase).filter_by(assignment_id=assignment.id).one_or_none()
    if snapshot is not None and snapshot.access_group_id != group_id:
        fail("idempotency_conflict", "Group differs from original purchase")


def record_purchase(db: Session, *, offer: ResolvedOffer | None, assignment,
                    buyer: Admin, billing: dict | None = None, waived: bool = False):
    from app.utils.sale_facts import plan_purchase
    if offer is None:
        plan_purchase(db, buyer, assignment, None, None, billing, waived)
        return
    from app.utils import money_billing
    db.flush()
    quoted = (billing or {}).get("buyer_price_toman")
    if (billing or {}).get("settlement") in ("time", "usage"):
        quoted = 0
    if quoted is None:
        quoted = money_billing.effective_plan_price(
            db, buyer, offer.legacy_plan, offer.legacy_version)
    plan_purchase(db, buyer, assignment, offer, quoted, billing, waived)
    db.add(PlanTariffPurchase(
        assignment_id=assignment.id, idempotency_key=assignment.idempotency_key,
        buyer_admin_id=buyer.id, actor_admin_id=assignment.actor_admin_id,
        tariff_version_id=offer.tariff_version.id,
        template_version_id=offer.template_version.id,
        access_group_id=offer.tariff.access_group_id, price_toman=quoted,
        billing_snapshot={"waived": waived, "charged_toman": 0, "edges": [],
                          **(billing or {})},
    ))
    db.flush()


def _source_binding(db: Session, user):
    from app.db.models import UserPlanAssignment
    latest = db.query(UserPlanAssignment).filter_by(user_id=user.id).filter(
        UserPlanAssignment.operation_type != "reserve").order_by(
        UserPlanAssignment.id.desc()).first()
    return db.get(PlanTariff, latest.plan_id) if latest is not None else None


def quote_group_transfer(db: Session, *, actor: Admin, buyer: Admin, user,
                         destination_group_id: int, destination_unlimited: bool,
                         at_renewal: bool) -> int:
    """Compare equal technical terms, not different bundle sizes."""
    from app.utils import money_billing

    if user.access_group_id == destination_group_id:
        return 0
    owner = admin_hierarchy.is_owner(db, actor)
    source_binding = _source_binding(db, user)
    source_price = destination_price = None
    if source_binding is not None and not owner:
        for group_id, key in ((user.access_group_id, "source"),
                              (destination_group_id, "destination")):
            equivalent = db.query(PlanTariff).filter_by(
                template_id=source_binding.template_id, access_group_id=group_id).first()
            if equivalent is None:
                continue
            equivalent_plan = db.get(AdminUserPlan, equivalent.id)
            try:
                current = resolve_offer(db, plan=equivalent_plan, group_id=group_id,
                                        operation=Operation.RENEW if at_renewal or key == "source"
                                        else Operation.CREATE, lock=False)
            except admin_hierarchy.HierarchyError as exc:
                if exc.code not in ("tariff_unavailable", "tariff_renew_only"):
                    raise
                continue
            price = money_billing.effective_plan_price(
                db, buyer, current.legacy_plan, current.legacy_version)
            if key == "source":
                source_price = price
            else:
                destination_price = price
    rule = db.get(GroupTransferRule, (user.access_group_id, destination_group_id)) if user.access_group_id else None
    try:
        return group_transfer_charge(
            policy=TransferPolicy(rule.policy) if rule else DEFAULT_TRANSFER_POLICY,
            owner=owner, at_renewal=at_renewal,
            source_unlimited=not bool(user.data_limit),
            destination_unlimited=destination_unlimited,
            source_price_toman=source_price, destination_price_toman=destination_price,
            total_bytes=int(user.data_limit or 0),
            remaining_bytes=max(0, int(user.data_limit or 0) - int(user.used_traffic or 0)),
        )
    except TariffPolicyError as exc:
        fail(exc.code)


def require_renewal_group_transfer(db: Session, *, actor: Admin, buyer: Admin,
                                   user, destination: ResolvedOffer):
    # Normal renewal charges the full destination rate; no second charge.
    quote_group_transfer(db, actor=actor, buyer=buyer, user=user,
                         destination_group_id=destination.tariff.access_group_id,
                         destination_unlimited=not bool(destination.template_version.data_limit),
                         at_renewal=True)


def guard_legacy_user_edit(db: Session, user, modify, actor):
    """Do not let generic UserModify bypass the new financial rules.

    Zero-cost permitted transfers can use this route. Charged transfers and
    new reservations need their explicit transactional purchase paths.
    """
    from app.utils import tariff_reservation
    paid = tariff_reservation.pending(db, user.id, lock=True)
    if paid is not None:
        for field in ("data_limit", "expire", "on_hold_expire_duration", "concurrent_user_limit",
                      "data_limit_reset_strategy", "access_group_id"):
            value = getattr(modify, field, None)
            if value is not None and value != getattr(user, field):
                fail("tariff_reservation_pending", "Resolve the paid reservation first")
        if "next_plan" in modify.model_fields_set:
            fail("tariff_reservation_pending", "Use the reservation management operation")
    binding = _source_binding(db, user)
    requested = getattr(modify, "access_group_id", None)
    if binding is None:
        if requested is not None and requested != user.access_group_id and user.access_group_id:
            if not user.data_limit:
                fail("unlimited_group_transfer_forbidden")
            if actor is None or not admin_hierarchy.is_owner(db, actor):
                fail("tariff_transfer_confirmation_required")
            from app.db.models import MarzhelpAdminSettings
            from app.utils.group_billing import rate
            account = db.get(MarzhelpAdminSettings,user.admin_id)
            if account and account.billing_mode == "USED_TRAFFIC":
                rate(db,account,requested,"usage")
        return
    if requested is not None and requested != user.access_group_id:
        buyer = db.get(Admin, user.admin_id)
        if actor is None or buyer is None:
            fail("tariff_transfer_confirmation_required")
        fields = modify.model_fields_set
        for field in ("data_limit", "expire", "on_hold_expire_duration"):
            if field in fields and getattr(modify, field, None) is not None:
                if (getattr(modify, field) or None) != (getattr(user, field) or None):
                    fail("tariff_transfer_entitlement_change", "Transfer cannot also change volume or duration")
        cost = quote_group_transfer(db, actor=actor, buyer=buyer, user=user,
                                    destination_group_id=requested, destination_unlimited=False,
                                    at_renewal=False)
        if cost or not admin_hierarchy.is_owner(db, actor):
            fail("tariff_transfer_confirmation_required", "Use the confirmed transfer operation")
    if modify.next_plan is not None:
        old = user.next_plan
        fields = ("data_limit", "expire", "add_remaining_traffic", "fire_on_either")
        if old is None or any(getattr(old, f) != getattr(modify.next_plan, f) for f in fields):
            fail("tariff_reservation_purchase_required", "Use the tariff reservation purchase operation")
