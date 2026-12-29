"""Owner-only management of shared technical plans and Access Group tariffs."""
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.exc import IntegrityError

from app.db import Session, get_db
from app.db.models import AccessGroup, AdminUserPlan
from app.db.tariff_models import (
    GroupTransferRule, PlanTariff, PlanTariffVersion, PlanTemplate, PlanTemplateVersion,
)
from app.models.admin import Admin
from app.models.admin_hierarchy import PlanVersionInput
from app.routers.admin_hierarchy import _db_actor, _raise_domain
from app.utils import admin_hierarchy, admin_plans, tariff_catalog as catalog
from app.utils.audit import AuditLogService
from app.utils.tariff_policy import PlanTerms, SaleState, TransferPolicy

router = APIRouter(prefix="/api", tags=["Tariffs"])


class TermsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    data_limit: int = Field(ge=0)
    duration_days: int = Field(ge=1, le=3650)
    concurrent_user_limit: int | None = Field(default=None, ge=1)
    reset_strategy: Literal["no_reset", "day", "week", "month", "year"] = "no_reset"
    renewal_volume_strategy: Literal["replace"] = "replace"
    renewal_time_strategy: Literal["extend_max"] = "extend_max"
    is_trial: bool = False

    def terms(self, db, actor):
        if self.data_limit == 0 and self.concurrent_user_limit is None:
            self.concurrent_user_limit = 1
        values = self.model_dump(exclude={"is_trial"})
        admin_plans._validate_version(db, actor, PlanVersionInput(**values))
        return PlanTerms(owner_admin_id=actor.id, **self.model_dump())


class OfferInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    group_id: int = Field(gt=0)
    price_toman: int = Field(ge=0)
    state: SaleState = SaleState.ENABLED
    name: str | None = Field(default=None, max_length=128)
    category_id: int | None = None
    allowed_admin_ids: list[int] = Field(default_factory=list)
    include_subtree: bool = False


class TemplateCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=128)
    terms: TermsInput
    offers: list[OfferInput] = Field(default_factory=list)


class TemplateUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_version: int = Field(gt=0)
    terms: TermsInput


class TariffUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_version: int = Field(gt=0)
    price_toman: int = Field(ge=0)
    state: SaleState
    category_id: int | None = Field(default=None, gt=0)


class TariffBatchItem(TariffUpdate):
    tariff_id: int = Field(gt=0)


class TariffCopyItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_tariff_id: int = Field(gt=0)
    expected_source_version_id: int = Field(gt=0)
    expected_template_version_id: int = Field(gt=0)
    price_toman: int = Field(ge=0, le=9_007_199_254_740_991)


class TariffCopyInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_group_id: int = Field(gt=0)
    destination_group_id: int = Field(gt=0)
    items: list[TariffCopyItem] = Field(min_length=1, max_length=500)


class TransferRuleInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    policy: TransferPolicy


def owner(db, admin):
    actor = _db_actor(db, admin)
    if not admin_hierarchy.is_owner(db, actor):
        raise HTTPException(status_code=403, detail="Only Owner can manage tariffs")
    return actor


def terms_response(row):
    return {field: getattr(row, field) for field in (
        "id", "version_number", "data_limit", "duration_days", "concurrent_user_limit",
        "reset_strategy", "renewal_volume_strategy", "renewal_time_strategy", "is_trial",
    )}


def version_response(row):
    return {field: getattr(row, field) for field in (
        "id", "version_number", "price_toman", "state", "created_at",
    )}


def catalog_response(db, actor):
    templates = db.query(PlanTemplate).filter_by(
        owner_admin_id=actor.id, archived_at=None).order_by(PlanTemplate.id).all()
    rows = []
    for template in templates:
        current = catalog._latest(db, PlanTemplateVersion, PlanTemplateVersion.template_id, template.id)
        offers = []
        for tariff in db.query(PlanTariff).filter_by(template_id=template.id).order_by(PlanTariff.id):
            version = catalog._latest(db, PlanTariffVersion, PlanTariffVersion.tariff_id, tariff.id)
            if version is not None:
                offers.append({"id": tariff.id, "access_group_id": tariff.access_group_id,
                               "category_id": db.get(AdminUserPlan, tariff.id).category_id,
                               **{"version": version_response(version)}})
        if current is not None:
            rows.append({"id": template.id, "name": template.name,
                         "version": terms_response(current), "tariffs": offers})
    groups = db.query(AccessGroup).filter_by(owner_admin_id=actor.id, archived_at=None).order_by(
        AccessGroup.name, AccessGroup.id).all()
    group_ids = {g.id for g in groups}
    rules = db.query(GroupTransferRule).filter(
        GroupTransferRule.source_group_id.in_(group_ids),
        GroupTransferRule.destination_group_id.in_(group_ids)).all() if groups else []
    return {"templates": rows, "groups": [{"id": g.id, "name": g.name} for g in groups],
            "transfer_rules": [{"source_group_id": r.source_group_id,
                                "destination_group_id": r.destination_group_id,
                                "policy": r.policy} for r in rules]}


def finish(db, actor, request, action, details):
    AuditLogService.log(db, actor, action, "tariff_catalog", action,
                        details=details, request=request, commit=False)
    db.commit()


def fail(db, exc):
    db.rollback()
    if isinstance(exc, IntegrityError):
        raise HTTPException(status_code=409, detail={"code": "tariff_conflict",
                                                     "message": "Duplicate or conflicting catalog entry"}) from exc
    _raise_domain(exc)


@router.get("/tariff-catalog")
def read_tariff_catalog(db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    return catalog_response(db, owner(db, admin))


@router.post("/tariff-templates")
def create_template(values: TemplateCreate, request: Request,
                    db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    actor = owner(db, admin)
    try:
        if len({offer.group_id for offer in values.offers}) != len(values.offers):
            catalog.fail("invalid_duplicate_group")
        template, _ = catalog.create_template(db, actor, name=values.name,
                                              terms=values.terms.terms(db, actor))
        for offer in sorted(values.offers, key=lambda x: x.group_id):
            catalog.create_offer(db, actor, template_id=template.id, **offer.model_dump())
        finish(db, actor, request, "tariff.template_create", {"template_id": template.id})
    except Exception as exc:
        fail(db, exc)
    return catalog_response(db, actor)


@router.put("/tariff-templates/{template_id}")
def update_template(template_id: int, values: TemplateUpdate, request: Request,
                    db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    actor = owner(db, admin)
    try:
        catalog.update_template(db, actor, template_id=template_id,
                                expected_version=values.expected_version,
                                terms=values.terms.terms(db, actor))
        finish(db, actor, request, "tariff.template_update", {"template_id": template_id})
    except Exception as exc:
        fail(db, exc)
    return catalog_response(db, actor)


@router.post("/tariff-templates/{template_id}/offers")
def create_offer(template_id: int, values: OfferInput, request: Request,
                 db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    actor = owner(db, admin)
    try:
        tariff = catalog.create_offer(db, actor, template_id=template_id, **values.model_dump())
        finish(db, actor, request, "tariff.offer_create", {"tariff_id": tariff.id})
    except Exception as exc:
        fail(db, exc)
    return catalog_response(db, actor)


@router.post("/plan-tariffs/copy")
def copy_tariffs(values: TariffCopyInput, request: Request,
                 db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    actor = owner(db, admin)
    try:
        rows = catalog.copy_group_offers(db, actor, **values.model_dump())
        finish(db, actor, request, "tariff.group_copy",
               {"source_group_id": values.source_group_id,
                "destination_group_id": values.destination_group_id,
                "tariff_ids": [row.id for row in rows]})
    except Exception as exc:
        fail(db, exc)
    return catalog_response(db, actor)


@router.put("/plan-tariffs/batch")
def change_tariffs(values: list[TariffBatchItem], request: Request,
                   db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    actor = owner(db, admin)
    try:
        ids = [row.tariff_id for row in values]
        if not ids or len(ids) != len(set(ids)) or len(ids) > 500:
            catalog.fail("invalid_tariff_batch")
        for value in sorted(values, key=lambda x: x.tariff_id):
            catalog.change_tariff(db, actor, **value.model_dump(exclude_unset=True))
        finish(db, actor, request, "tariff.batch_update", {"tariff_ids": ids})
    except Exception as exc:
        fail(db, exc)
    return catalog_response(db, actor)


@router.put("/plan-tariffs/{tariff_id}")
def change_tariff(tariff_id: int, values: TariffUpdate, request: Request,
                  db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    actor = owner(db, admin)
    try:
        catalog.change_tariff(db, actor, tariff_id=tariff_id, **values.model_dump(exclude_unset=True))
        finish(db, actor, request, "tariff.offer_update", {"tariff_id": tariff_id})
    except Exception as exc:
        fail(db, exc)
    return catalog_response(db, actor)


@router.get("/plan-tariffs/{tariff_id}/history")
def tariff_history(tariff_id: int, db: Session = Depends(get_db),
                   admin: Admin = Depends(Admin.get_current)):
    actor = owner(db, admin)
    tariff = db.get(PlanTariff, tariff_id)
    template = db.get(PlanTemplate, tariff.template_id) if tariff else None
    if template is None or template.owner_admin_id != actor.id:
        raise HTTPException(status_code=404, detail="Tariff not found")
    return [version_response(row) for row in db.query(PlanTariffVersion).filter_by(
        tariff_id=tariff_id).order_by(PlanTariffVersion.version_number.desc())]


@router.put("/tariff-transfer-rules/{source_group_id}/{destination_group_id}")
def set_transfer_rule(source_group_id: int, destination_group_id: int, values: TransferRuleInput,
                      request: Request, db: Session = Depends(get_db),
                      admin: Admin = Depends(Admin.get_current)):
    actor = owner(db, admin)
    try:
        if source_group_id == destination_group_id:
            catalog.fail("invalid_group_transfer_policy")
        for group_id in sorted((source_group_id, destination_group_id)):
            group = catalog._locked(db, AccessGroup, group_id)
            if group is None or group.archived_at or group.owner_admin_id != actor.id:
                catalog.fail("access_group_unavailable")
        row = db.get(GroupTransferRule, (source_group_id, destination_group_id))
        if row is None:
            row = GroupTransferRule(source_group_id=source_group_id,
                                    destination_group_id=destination_group_id)
            db.add(row)
        row.policy = values.policy.value
        row.updated_by_admin_id = actor.id
        finish(db, actor, request, "tariff.transfer_rule_update",
               {"source": source_group_id, "destination": destination_group_id,
                "policy": values.policy.value})
    except Exception as exc:
        fail(db, exc)
    return catalog_response(db, actor)


class TransferQuoteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    destination_group_id: int = Field(gt=0)


class TransferConfirmInput(TransferQuoteInput):
    expected_source_group_id: int = Field(gt=0)
    expected_source_tariff_version_id: int = Field(gt=0)
    expected_destination_tariff_version_id: int = Field(gt=0)
    expected_price_toman: int = Field(ge=0)
    idempotency_key: str = Field(min_length=8, max_length=128)


@router.post("/users/{username}/tariff-transfer/quote")
def quote_transfer(username: str, values: TransferQuoteInput,
                   db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    from app.db import crud
    from app.utils import tariff_transfer
    actor = owner(db, admin)
    user = crud.get_user(db, username)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    try:
        return tariff_transfer.quote(db, actor=actor, user_id=user.id, **values.model_dump()).public()
    except Exception as exc:
        fail(db, exc)


@router.post("/users/{username}/tariff-transfer")
def confirm_transfer(username: str, values: TransferConfirmInput, request: Request,
                     bg: BackgroundTasks, db: Session = Depends(get_db),
                     admin: Admin = Depends(Admin.get_current)):
    from app import xray
    from app.db import crud
    from app.utils import tariff_transfer
    actor = owner(db, admin)
    user = crud.get_user(db, username)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    try:
        user, price, changed = tariff_transfer.transfer(
            db, actor=actor, user_id=user.id, **values.model_dump())
        if changed:
            finish(db, actor, request, "tariff.group_transfer",
                   {"user_id": user.id, "price_toman": price,
                    "destination_group_id": values.destination_group_id})
            bg.add_task(xray.operations.update_user_by_id, user_id=user.id)
        return {"user": admin_plans.scoped_user_response(db, user, actor=actor),
                "price_toman": price, "changed": changed}
    except Exception as exc:
        fail(db, exc)


class ReservationQuoteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan_id: int = Field(gt=0)
    access_group_id: int = Field(gt=0)


class ReservationConfirmInput(ReservationQuoteInput):
    expected_tariff_version_id: int = Field(gt=0)
    expected_price_toman: int = Field(ge=0)
    idempotency_key: str = Field(min_length=8, max_length=128)


class ReservationCancelInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm_no_refund: bool


@router.post("/users/{username}/tariff-reservation/quote")
def quote_reservation(username: str, values: ReservationQuoteInput,
                      db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    from app.db import crud
    from app.db.models import AdminUserPlan, Admin as DBAdmin
    from app.utils import access_groups, money_billing, tariff_reservation
    from app.utils.tariff_policy import Operation
    actor = _db_actor(db, admin)
    user = crud.get_user(db, username)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    try:
        user = tariff_reservation._authorized_user(db, actor, user.id)
        tariff_reservation.require_no_pending(db, user.id)
        tariff_reservation.require_reservable(user)
        admin_plans.require_renewal_slot(db, user)
        if user.next_plan is not None:
            catalog.fail("tariff_reservation_pending")
        buyer = db.get(DBAdmin, user.admin_id)
        if buyer is None or not admin_plans.can_use_plan(db, actor, values.plan_id) or not admin_plans.can_use_plan(db, buyer, values.plan_id):
            catalog.fail("plan_access_forbidden")
        offer = catalog.resolve_offer(db, plan=db.get(AdminUserPlan, values.plan_id),
                                     group_id=values.access_group_id,
                                     operation=Operation.RESERVE_RENEWAL)
        if offer is None or offer.legacy_plan.is_trial:
            catalog.fail("tariff_unavailable")
        access_groups.validated_scope(db, values.access_group_id, buyer.id)
        if actor.id != buyer.id and not admin_hierarchy.is_owner(db, actor):
            access_groups.validated_scope(db, values.access_group_id, actor.id)
        if user.access_group_id != values.access_group_id:
            catalog.require_renewal_group_transfer(db, actor=actor, buyer=buyer,
                                                   user=user, destination=offer)
        from app.utils import sales_policy
        sales_policy.require_plan(db, buyer, offer.legacy_version, values.access_group_id, renewal=True)
        return {"plan_id": values.plan_id, "access_group_id": values.access_group_id,
                "tariff_version_id": offer.tariff_version.id,
                "price_toman": sales_policy.sale_price(db, buyer, money_billing.effective_plan_price(
                    db, buyer, offer.legacy_plan, offer.legacy_version), data_limit=offer.legacy_version.data_limit),
                "duration_days": offer.legacy_version.duration_days,
                "concurrent_user_limit": offer.legacy_version.concurrent_user_limit,
                "data_limit": offer.legacy_version.data_limit}
    except Exception as exc:
        fail(db, exc)


@router.post("/users/{username}/tariff-reservation")
def purchase_reservation(username: str, values: ReservationConfirmInput, request: Request,
                         db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    from app.db import crud
    from app.utils import tariff_reservation
    actor = _db_actor(db, admin)
    user = crud.get_user(db, username)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    try:
        row, changed = tariff_reservation.reserve(db, actor=actor, user_id=user.id,
                                                  **values.model_dump())
        if changed:
            finish(db, actor, request, "tariff.reservation_purchase",
                   {"reservation_id": row.id, "user_id": user.id})
        return {**tariff_reservation._response(db, row), "changed": changed}
    except Exception as exc:
        fail(db, exc)


@router.get("/users/{username}/tariff-reservation")
def read_reservation(username: str, db: Session = Depends(get_db),
                     admin: Admin = Depends(Admin.get_current)):
    from app.db import crud
    from app.utils import tariff_reservation
    actor = _db_actor(db, admin)
    user = crud.get_user(db, username)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    try:
        user = tariff_reservation._authorized_user(db, actor, user.id)
        row = tariff_reservation.pending(db, user.id)
        return tariff_reservation._response(db, row) if row is not None else None
    except Exception as exc:
        fail(db, exc)


@router.post("/users/{username}/tariff-reservation/cancel")
def cancel_reservation(username: str, values: ReservationCancelInput, request: Request,
                       db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    from app.db import crud
    from app.utils import tariff_reservation
    actor = owner(db, admin)
    user = crud.get_user(db, username)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    try:
        row = tariff_reservation.cancel(db, actor=actor, user_id=user.id,
                                        confirm_no_refund=values.confirm_no_refund)
        finish(db, actor, request, "tariff.reservation_cancel",
               {"reservation_id": row.id, "user_id": user.id, "automatic_refund": False})
        return tariff_reservation._response(db, row)
    except Exception as exc:
        fail(db, exc)


class RateInput(BaseModel):
    plans: dict[int, int | None] = Field(default_factory=dict)
    model_config = ConfigDict(extra="forbid")
    expected_version: int = Field(ge=0)
    admin_id: int | None = Field(default=None, gt=0)
    usage: int | None = Field(default=None, ge=0, le=10**12)
    allocated: int | None = Field(default=None, ge=0, le=10**12)


def _group_rates(db, actor, group_id, lock=False):
    from app.db.models import Admin as Account, MarzhelpAdminSettings as Settings
    from app.utils.owner_pricing import get_policy
    query = db.query(AccessGroup).filter_by(id=group_id, owner_admin_id=actor.id, archived_at=None)
    group = (query.with_for_update() if lock else query).populate_existing().one_or_none()
    if not group:
        raise HTTPException(404, "Group not found")
    accounts = db.query(Account, Settings).join(Settings, Settings.admin_id == Account.id).filter(
        Settings.billing_mode.in_(("ALLOCATED_TRAFFIC", "USED_TRAFFIC"))).all()
    if catalog.group_unlimited(db, group_id):
        return group, accounts, {"usage": 0, "allocated": 0, "overrides": {},
                                 "version": (group.billing_rates or {}).get("version", 0)}
    rates = group.billing_rates
    if rates is None:
        rates = {"version": 0, "usage": None, "allocated": get_policy(db).price_per_gib_toman,
                 "overrides": {str(a.id): {"usage": s.used_traffic_price_per_gib_toman}
                               for a, s in accounts if s.billing_mode == "USED_TRAFFIC"
                               and s.used_traffic_price_per_gib_toman is not None}}
    return group, accounts, rates


@router.get("/access-groups/{group_id}/billing-rates")
def get_group_rates(group_id: int, db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    _, accounts, rates = _group_rates(db, owner(db, admin), group_id)
    from app.db.models import AdminUserPlanPrice
    plans = {}
    for entry in db.query(AdminUserPlanPrice).join(PlanTariff, PlanTariff.id==AdminUserPlanPrice.plan_id).filter(PlanTariff.access_group_id==group_id):
        plans.setdefault(str(entry.admin_id),{})[str(entry.plan_id)] = entry.price_toman
    return {**rates, "plans":plans, "admins": [{"id": a.id, "username": a.username, "mode": s.billing_mode}
                                for a, s in accounts]}


@router.put("/access-groups/{group_id}/billing-rates")
def put_group_rates(group_id: int, values: RateInput, request: Request,
                    db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    from app.db.models import User
    actor = owner(db, admin)
    group, accounts, old = _group_rates(db, actor, group_id, True)
    if catalog.group_unlimited(db, group_id) and (values.usage or values.allocated):
        raise HTTPException(422, detail={"code":"mixed_product_group"})
    if old["version"] != values.expected_version:
        raise HTTPException(409, "Rates changed. Reload before saving")
    rates = {**old, "version": old["version"]+1, "overrides": dict(old["overrides"])}
    modes = {a.id: s.billing_mode for a,s in accounts}
    if values.admin_id is not None:
        if values.admin_id not in modes:
            raise HTTPException(422, "Invalid billing account")
        field = "usage" if modes[values.admin_id] == "USED_TRAFFIC" else "allocated"
        key = str(values.admin_id)
        if field not in values.model_fields_set and values.plans:
            pass
        elif getattr(values,field) is None:
            rates["overrides"].pop(key, None)
        else:
            rates["overrides"][key] = {field:getattr(values,field)}
    else:
        rates.update(usage=values.usage, allocated=values.allocated)
    def effective(data, account_id, field):
        return data["overrides"].get(str(account_id),{}).get(field,data[field])
    for a,s in accounts:
        field = "usage" if s.billing_mode == "USED_TRAFFIC" else "allocated"
        price = effective(rates,a.id,field)
        if field == "usage" and price is None and effective(old,a.id,field) is not None:
            if db.query(User.id).filter_by(admin_id=a.id, access_group_id=group_id).first():
                raise HTTPException(409, "Current users require a usage rate")
        if price is not None and modes.get(a.parent_admin_id)==s.billing_mode:
            upstream = effective(rates,a.parent_admin_id,field)
            if upstream is None or price < upstream:
                raise HTTPException(409, "Parent purchase rate exceeds child rate")
    if values.plans:
        from app.db.models import AdminUserPlanPrice, Admin as Account
        from app.utils.money_billing import effective_plan_price
        if modes.get(values.admin_id) not in ("ALLOCATED_TRAFFIC","USED_TRAFFIC"):
            raise HTTPException(422, "Plan overrides require an allocated account")
        account = db.get(Account,values.admin_id)
        for plan_id,amount in sorted(values.plans.items()):
            binding = db.get(PlanTariff,plan_id)
            if binding is None or binding.access_group_id != group_id:
                raise HTTPException(422, "Plan is outside the selected group")
            plan = db.query(AdminUserPlan).filter_by(id=plan_id).with_for_update().populate_existing().one()
            from app.db.models import AdminUserPlanVersion
            if modes[account.id] == "USED_TRAFFIC" and db.get(AdminUserPlanVersion, plan.current_version_id).data_limit:
                raise HTTPException(422, "Metered volume has no fixed price")
            if plan.is_trial or amount is not None and not 0 <= amount <= 10**12:
                raise HTTPException(422, "Invalid price")
            price = amount if amount is not None else effective_plan_price(db,actor,plan)
            parent = db.get(Account,account.parent_admin_id) if account.parent_admin_id else None
            if parent and parent.id != actor.id and price < effective_plan_price(db,parent,plan):
                raise HTTPException(409,"Plan price below parent")
            for child in db.query(Account).filter_by(parent_admin_id=account.id,deleted_at=None):
                if effective_plan_price(db,child,plan) < price:
                    raise HTTPException(409,"Plan price above child")
            row = db.get(AdminUserPlanPrice,(account.id,plan_id))
            if amount is None:
                if row is not None:
                    db.delete(row)
            else:
                if row is None:
                    row = AdminUserPlanPrice(admin_id=account.id,plan_id=plan_id)
                    db.add(row)
                row.price_toman, row.assigned_by_admin_id = amount, actor.id
    group.billing_rates = rates
    finish(db, actor, request, "tariff.group_rates", {"group_id":group_id, "before":old, "after":rates, "admin_id":values.admin_id, "plans":values.plans})
    return {"version": rates["version"]}
