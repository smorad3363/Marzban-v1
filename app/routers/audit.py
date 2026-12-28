from datetime import date, datetime, time, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, HTTPException
from sqlalchemy import exists, or_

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
    return AuditLogList(
        logs=logs,
        total=total,
        offset=offset,
        limit=limit,
    )

from app.routers import reports

router.add_api_route("/reports/options", reports.options, methods=["GET"])
router.add_api_route("/reports", reports.report, methods=["GET"])
