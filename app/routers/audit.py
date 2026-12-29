from datetime import date, datetime, time, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import Body, Request, APIRouter, Depends, Query, HTTPException
from sqlalchemy import exists, or_, func, case, and_

from app.db import Session, crud, get_db
from app.db.models import AdminAuditLog, AdminHierarchy
from app.models.admin import Admin
from app.models.audit import AuditLogList, AuditLogOptions
from app.utils import admin_hierarchy


router = APIRouter(
    tags=["Audit"],
    prefix="/api",
)


TEHRAN_TIMEZONE = ZoneInfo("Asia/Tehran")


def _utc_naive(value: Optional[datetime]) -> Optional[datetime]:
    if value is None:
        return None
    if value.tzinfo is None:
        return value
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def _tehran_date_boundary(value: Optional[date], end: bool = False) -> Optional[datetime]:
    if value is None:
        return None
    local_value = datetime.combine(value, time.max if end else time.min, TEHRAN_TIMEZONE)
    return local_value.astimezone(timezone.utc).replace(tzinfo=None)


def _scoped_audit_query(db: Session, admin: Admin):
    query = db.query(AdminAuditLog)
    actor = crud.get_admin(db, admin.username)
    if actor is None or actor.deleted_at:
        raise HTTPException(403)
    if not admin_hierarchy.is_owner(db, actor):
        query = query.filter(
            or_(AdminAuditLog.admin_id == actor.id, exists().where(
                (AdminHierarchy.ancestor_id == actor.id)
                & (AdminHierarchy.descendant_id == AdminAuditLog.admin_id)
            ))
        )
    return query


@router.get("/audit-logs/options", response_model=AuditLogOptions)
def get_audit_log_options(
    db: Session = Depends(get_db),
    admin: Admin = Depends(Admin.get_current),
):
    scoped = _scoped_audit_query(db, admin)
    admins = [
        value
        for (value,) in scoped.with_entities(AdminAuditLog.admin_username)
        .distinct()
        .order_by(AdminAuditLog.admin_username.asc())
        .all()
    ]
    actions = [
        value
        for (value,) in scoped.with_entities(AdminAuditLog.action)
        .distinct()
        .order_by(AdminAuditLog.action.asc())
        .all()
    ]
    return AuditLogOptions(admins=admins, actions=actions)


@router.get("/audit-logs", response_model=AuditLogList)
def get_audit_logs(
    offset: int = Query(0, ge=0),
    limit: int = Query(25, ge=1, le=100),
    admin_username: Optional[str] = None,
    action: Optional[str] = None,
    target: Optional[str] = None,
    search: Optional[str] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    shamsi_from: str = "",
    shamsi_to: str = "",
    compact: bool = False,
    mark_first: bool = False,
    sort: str = Query("newest", pattern="^(newest|oldest)$"),
    db: Session = Depends(get_db),
    admin: Admin = Depends(Admin.get_current),
):
    query = _scoped_audit_query(db, admin)
    if shamsi_from:
        date_from = reports.parse_day(shamsi_from)
    if shamsi_to:
        date_to = reports.parse_day(shamsi_to)
    if admin_username:
        query = query.filter(
            AdminAuditLog.admin_username == admin_username
        )
    if action:
        query = query.filter(AdminAuditLog.action == action)
    if target:
        value = f"%{target.strip()}%"
        query = query.filter(
            or_(
                AdminAuditLog.target_name.ilike(value),
                AdminAuditLog.target_id.ilike(value),
            )
        )
    if search:
        value = f"%{search.strip()}%"
        query = query.filter(
            or_(
                AdminAuditLog.ip_address.ilike(value),
                AdminAuditLog.description.ilike(value),
                AdminAuditLog.admin_username.ilike(value),
                AdminAuditLog.action.ilike(value),
                AdminAuditLog.target_name.ilike(value),
                AdminAuditLog.target_id.ilike(value),
            )
        )
    normalized_from = _tehran_date_boundary(date_from)
    normalized_to = _tehran_date_boundary(date_to, end=True)
    if normalized_from:
        query = query.filter(AdminAuditLog.created_at >= normalized_from)
    if normalized_to:
        query = query.filter(AdminAuditLog.created_at <= normalized_to)

    L = AdminAuditLog
    counts = {}
    first_ids = set()
    if compact or mark_first:
        # Keep the first known successful sign-in per account and IP separate,
        # even if filters exclude part of its history.
        login = and_(L.action == "auth.login", L.status == "success",
                     L.ip_address.isnot(None), L.ip_address != "")
        first = (_scoped_audit_query(db, admin).filter(login)
                 .with_entities(func.min(L.id).label("first_id"))
                 .group_by(L.admin_id, L.admin_username, L.ip_address).subquery())
        query = query.outerjoin(first, L.id == first.c.first_id)
        keys = [case((and_(login, first.c.first_id.is_(None)), 0), else_=L.id)]
        if compact:
            day = (func.date(L.created_at, "+210 minutes") if db.get_bind().dialect.name == "sqlite"
                   else func.date(func.addtime(L.created_at, "03:30:00")))
            keys.extend([L.admin_id, L.admin_username, L.ip_address, day,
                         L.details["client"].as_string()])
        else:
            keys = [L.id]
        groups = query.with_entities(
            func.max(L.id).label("row_id"), func.count(L.id).label("n"),
            func.max(first.c.first_id).label("initial")
        ).group_by(*keys).subquery()
        total = db.query(groups).count()
        ordering = L.created_at.asc() if sort == "oldest" else L.created_at.desc()
        page = (db.query(L, groups.c.n, groups.c.initial).join(groups, groups.c.row_id == L.id)
                .order_by(ordering, L.id.desc()).offset(offset).limit(limit).all())
        logs = [row for row, _, _ in page]
        counts = {row.id: n for row, n, _ in page}
        first_ids = {initial for _, _, initial in page if initial is not None}
    else:
        total = query.count()
        order = (
            AdminAuditLog.created_at.asc()
            if sort == "oldest"
            else AdminAuditLog.created_at.desc()
        )
        logs = (
            query.order_by(order, AdminAuditLog.id.desc())
            .offset(offset)
            .limit(limit)
            .all()
        )
    actor = crud.get_admin(db, admin.username)
    if not admin_hierarchy.is_owner(db, actor):
        from app.models.audit import AuditLogResponse
        def public(value):
            if isinstance(value, dict):
                return {k: public(v) for k,v in value.items()
                        if not any(w in k.lower() for w in (
                            "edge", "parent", "upstream", "multiplier", "formula", "price",
                            "rate", "basis_point", "cost", "coefficient", "billing_snapshot"))}
            if isinstance(value, list):
                return [public(item) for item in value]
            return value
        logs = [AuditLogResponse.model_validate(row).model_copy(update={
            "previous_value": public(row.previous_value), "new_value": public(row.new_value),
            "details": public(row.details), "description": row.action}) for row in logs]
    if compact or mark_first:
        from app.models.audit import AuditLogResponse
        logs = [AuditLogResponse.model_validate(row).model_copy(update={
            "occurrences": counts[row.id], "first_ip": row.id in first_ids}) for row in logs]
    return AuditLogList(
        logs=logs,
        total=total,
        offset=offset,
        limit=limit,
    )

from app.routers import reports

router.add_api_route("/reports/options", reports.options, methods=["GET"])
router.add_api_route("/reports", reports.report, methods=["GET"])


@router.get("/audit-logs/{log_id}/targets")
def audit_targets(log_id: int, db: Session = Depends(get_db),
                  admin: Admin = Depends(Admin.get_current)):
    from app.db.models import AdminBulkJob as Job, AdminBulkJobTarget as Target

    entry = _scoped_audit_query(db, admin).filter(
        AdminAuditLog.id == log_id,
        AdminAuditLog.action == "bulk.selection.execute",
    ).one_or_none()
    if not entry:
        raise HTTPException(404)
    key = (entry.details or {}).get("operation_id")
    if not key or not entry.admin_id:
        return []
    rows = (db.query(Target.target_id, Target.target_username, Target.status)
            .join(Job, Job.id == Target.job_id)
            .filter(Job.actor_admin_id == entry.admin_id, Job.job_kind == "SELECTION",
                    Job.idempotency_key == key, Target.target_type == "USER")
            .order_by(Target.sequence).all())
    return [{"id": uid, "username": name, "status": status} for uid, name, status in rows]


@router.put("/reports/{sale_id}/retail")
def record_customer_price(sale_id: int, request: Request,
                          amount: int = Body(..., embed=True, ge=0, le=10**12),
                          db: Session = Depends(get_db), admin: Admin = Depends(Admin.get_current)):
    from app.utils.audit import AuditLogService
    actor = crud.get_admin(db, admin.username)
    if not actor or actor.deleted_at:
        raise HTTPException(403)
    fact = (db.query(reports.F).filter_by(id=sale_id, admin_id=actor.id)
            .with_for_update().one_or_none())
    if not fact:
        raise HTTPException(404)
    if fact.kind not in ("form","create","renew","reserve") or fact.category in ("trial","refund","unknown"):
        raise HTTPException(422, "این رویداد قابل قیمت‌گذاری نیست")
    if fact.retail is not None:
        if fact.retail != amount:
            raise HTTPException(409, "قیمت نهایی قبلاً ثبت شده است")
        return {"retail": amount}
    fact.retail = amount
    AuditLogService.log(db, actor, "sale.retail", "sale", "Customer sale amount recorded",
                        target_id=fact.id, new_value={"amount_toman": amount},
                        request=request, commit=False)
    db.commit()
    return {"retail": amount}
