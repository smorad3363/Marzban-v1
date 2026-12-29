"""Explicit billing-mode transitions and allocated-traffic refund workflow."""

from __future__ import annotations

import hashlib
from datetime import datetime, timezone

from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.models import (
    Admin,
    AdminCreditTransfer,
    AdminMoneyTransaction,
    AdminUserPlan,
    AdminUserPlanVersion,
    AllocatedTrafficRefundEvent,
    AllocatedTrafficRefundRequest,
    MarzhelpAccountingTransaction,
    MarzhelpAdminSettings,
    User,
    UserDeletionRequest,
    UserPlanAssignment,
)
from app.utils import admin_billing, admin_hierarchy


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _operation_key(kind: str, value: str) -> str:
    return f"{kind}:{hashlib.sha256(value.encode()).hexdigest()}"


def _expire_datetime(value: int | None) -> datetime | None:
    return datetime.fromtimestamp(value, timezone.utc).replace(tzinfo=None) if value else None


def assign_billing_mode(
    db: Session,
    *,
    actor: Admin,
    target: Admin,
    mode: admin_billing.BillingMode,
    idempotency_key: str,
    reason: str,
) -> tuple[MarzhelpAdminSettings, bool]:
    """Owner-only explicit assignment; never reinterpret a non-empty legacy account."""

    if not admin_hierarchy.is_owner(db, actor):
        raise admin_hierarchy.HierarchyError("owner_required", "Only Owner can assign billing modes")
    if admin_hierarchy.is_owner(db, target):
        raise admin_hierarchy.HierarchyError("owner_billing_forbidden", "Owner has no commercial billing mode")
    if mode not in {admin_billing.BillingMode.USED_TRAFFIC, admin_billing.BillingMode.ALLOCATED_TRAFFIC}:
        raise admin_hierarchy.HierarchyError("invalid_billing_mode", "Only the three commercial billing modes may be assigned")
    operation_key = _operation_key("billing-mode", idempotency_key)
    existing = db.query(MarzhelpAccountingTransaction).filter(
        MarzhelpAccountingTransaction.operation_key == operation_key
    ).one_or_none()
    if existing is not None:
        details = existing.details or {}
        if (
            existing.admin_id != target.id
            or details.get("mode") != mode.value
            or details.get("reason") != reason
        ):
            raise admin_hierarchy.HierarchyError(
                "idempotency_conflict", "Idempotency key belongs to another billing-mode assignment"
            )
        return db.get(MarzhelpAdminSettings, target.id), False

    settings = db.query(MarzhelpAdminSettings).filter(
        MarzhelpAdminSettings.admin_id == target.id
    ).with_for_update().one_or_none()
    if settings is None:
        raise admin_hierarchy.HierarchyError("policy_missing", "Target billing policy is missing")
    previous = admin_billing.billing_mode(settings)
    if previous != mode:
        has_users = bool(db.query(User.id).filter(User.admin_id == target.id).first())
        has_economic_state = any(
            int(value or 0) != 0
            for value in (
                settings.spent_days, settings.time_extra_days, settings.delegated_extra_days, settings.money_balance_toman, settings.max_users, settings.total_traffic,
                settings.used_traffic,
                settings.capacity_used,
                settings.delegated_traffic,
                settings.renewals_used,
            )
        )
        if has_users or has_economic_state:
            raise admin_hierarchy.HierarchyError(
                "billing_mode_transition_requires_settlement",
                "Existing users or balances must be explicitly settled before changing billing mode",
            )
        settings.billing_mode = mode.value
        settings.money_billing_enabled = mode != admin_billing.BillingMode.USER_CREDIT
        if not settings.money_billing_enabled:
            settings.user_creation_mode_id = admin_hierarchy.USER_CREATION_MODE_IDS[admin_hierarchy.PLAN_ONLY]
    db.add(
        MarzhelpAccountingTransaction(
            operation_key=operation_key,
            operation_type="billing_mode",
            admin_id=target.id,
            result="consumed",
            details={
                "previous_mode": previous.value,
                "mode": mode.value,
                "reason": reason,
                "actor_admin_id": actor.id,
            },
        )
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return assign_billing_mode(
            db,
            actor=actor,
            target=target,
            mode=mode,
            idempotency_key=idempotency_key,
            reason=reason,
        )
    db.refresh(settings)
    return settings, True


def _authorized_reviewer(db: Session, account: Admin) -> int:
    if account.parent_admin_id is not None:
        return int(account.parent_admin_id)
    owner = admin_hierarchy.owner_id(db)
    if owner is None:
        raise admin_hierarchy.HierarchyError("owner_missing", "Owner is not configured")
    return int(owner)


GIB = 1024 ** 3


def _latest_assignment(db, user):
    return db.query(UserPlanAssignment).filter_by(user_id=user.id).order_by(UserPlanAssignment.id.desc()).first()


def allocation_used(db, user, assignment=None):
    """Count consumption in the current paid allocation, including manual resets."""
    from app.utils.money_billing import usage_total
    lifetime = usage_total(db, user)
    baseline = user.allocated_usage_baseline
    if baseline is None and assignment is not None:
        # Legacy paid plans already recorded an exact lifetime baseline.
        purchase = db.query(AdminMoneyTransaction).filter(
            AdminMoneyTransaction.user_id == user.id,
            AdminMoneyTransaction.plan_id == assignment.plan_id,
            AdminMoneyTransaction.version_id == assignment.version_id,
            AdminMoneyTransaction.operation_type.in_(("plan_create", "plan_renew")),
            AdminMoneyTransaction.delta_toman < 0,
        ).order_by(AdminMoneyTransaction.id.desc()).first()
        if purchase is not None and "usage_baseline" in (purchase.details or {}):
            baseline = int(purchase.details["usage_baseline"])
    # No reliable legacy baseline: count all lifetime usage, never invent a
    # credit that might have been consumed in an unrecorded/reset cycle.
    return max(0, lifetime - int(baseline or 0))


def refund_replay(db, actor, username, requested_refund_amount, request_reason,
                  request_note, correlation_id, idempotency_key):
    existing = db.query(AllocatedTrafficRefundRequest).filter_by(idempotency_key=idempotency_key).one_or_none()
    if existing is None:
        return None
    if (
        existing.requester_admin_id != actor.id
        or existing.target_username != username
        or (requested_refund_amount is not None and existing.requested_refund_amount != requested_refund_amount)
        or existing.request_reason != request_reason
        or existing.request_note != request_note
        or existing.correlation_id != correlation_id
    ):
        raise admin_hierarchy.HierarchyError("idempotency_conflict", "Idempotency key belongs to another refund request")
    return existing


def _approve_volume(db, actor, row, user, operation_key, explanation):
    from app.utils import marzhelp_policy
    if user is None or user.admin_id != row.account_admin_id or user.username != row.target_username or user.created_at != row.snapshot_user_created_at:
        raise admin_hierarchy.HierarchyError("refund_purchase_changed", "Refund target changed; submit a new request")
    assignment = _latest_assignment(db, user)
    if (
        (assignment.plan_id if assignment else None) != row.snapshot_plan_id
        or (assignment.version_id if assignment else None) != row.snapshot_plan_version_id
        or int(user.data_limit or 0) != row.snapshot_current_quota
        or _expire_datetime(user.expire) != row.snapshot_user_expire_at
    ):
        raise admin_hierarchy.HierarchyError("refund_purchase_changed", "Allocation changed; submit a new request")
    used = allocation_used(db, user, assignment)
    if used < row.snapshot_used_traffic:
        raise admin_hierarchy.HierarchyError("refund_purchase_changed", "Allocation usage baseline changed")
    amount = min(row.requested_refund_amount, max(int(user.data_limit or 0) - used, 0))
    if amount <= 0:
        raise admin_hierarchy.HierarchyError("refund_exceeds_remaining", "No unused traffic remains")
    settings = db.query(MarzhelpAdminSettings).filter_by(admin_id=row.account_admin_id).with_for_update().populate_existing().one()
    if settings.money_billing_enabled or admin_billing.billing_mode(settings) != admin_billing.BillingMode.ALLOCATED_TRAFFIC:
        raise admin_hierarchy.HierarchyError("refund_mode_changed", "Account billing mode changed")
    before = int(settings.used_traffic or 0)
    if amount > before:
        raise admin_hierarchy.HierarchyError("refund_exceeds_allocated_spend", "Refund exceeds current allocated spend")
    # Capture identifiers under the user lock before cascade deletion. The API
    # uses these after commit to revoke credentials without closing old streams.
    from app.xray.operations import user_removal_emails
    row._runtime_removal_emails = user_removal_emails(user)
    # Credit and deletion remain atomic; any subsequently reported bytes are
    # recovered from the refunded allocation by capture_late_deleted_usage.
    marzhelp_policy.capture_delete(db, user, allocated_refund=amount)
    settings.used_traffic = before - amount
    ledger = AdminCreditTransfer(
        from_admin_id=None, to_admin_id=row.account_admin_id, actor_admin_id=actor.id,
        adjusted_admin_id=row.account_admin_id, resource="allocated_refund",
        amount=amount, delta=-amount, balance_before=before, balance_after=before-amount,
        operation_type="allocated_refund", idempotency_key=operation_key, note=explanation,
    )
    db.add(ledger)
    db.flush()
    row.ledger_transfer_id = ledger.id
    row.approved_refund_amount = amount
    db.delete(user)


def _finalize(db, actor, row, decision, operation_key, explanation):
    row.status = decision
    row.decided_at = _now()
    row.decided_by_admin_id = actor.id
    row.decision_explanation = explanation
    db.add(AllocatedTrafficRefundEvent(
        request_id=row.id, actor_admin_id=actor.id, from_status="PENDING",
        to_status=decision, explanation=explanation, operation_key=operation_key,
        correlation_id=row.correlation_id, created_at=_now(),
    ))


def create_refund_request(
    db: Session, *, actor: Admin, user: User, requested_refund_amount: int | None,
    request_reason: str, request_note: str | None, correlation_id: str,
    idempotency_key: str,
) -> tuple[AllocatedTrafficRefundRequest, bool]:
    existing = refund_replay(db, actor, user.username, requested_refund_amount,
                             request_reason, request_note, correlation_id, idempotency_key)
    if existing is not None:
        return existing, False
    user = db.query(User).filter_by(id=user.id).with_for_update().populate_existing().one_or_none()
    if user is None:
        raise admin_hierarchy.HierarchyError("user_not_found", "Refund target no longer exists")
    existing = refund_replay(db, actor, user.username, requested_refund_amount,
                             request_reason, request_note, correlation_id, idempotency_key)
    if existing is not None:
        return existing, False
    if not admin_hierarchy.can_access_user(db, actor, user):
        raise admin_hierarchy.HierarchyError("user_scope_forbidden", "User is outside actor scope")
    if db.query(AllocatedTrafficRefundRequest.id).filter(
        AllocatedTrafficRefundRequest.target_user_id == user.id,
        AllocatedTrafficRefundRequest.status.in_(("PENDING", "APPROVED")),
    ).with_for_update().first():
        raise admin_hierarchy.HierarchyError("refund_already_finalized", "A pending or approved refund already exists for this user")
    if db.query(UserDeletionRequest.id).filter(
        UserDeletionRequest.user_id == user.id,
        or_(UserDeletionRequest.status == "PENDING", UserDeletionRequest.refund_toman > 0),
    ).with_for_update().first():
        raise admin_hierarchy.HierarchyError("refund_review_required", "Resolve the monetary refund first")
    account = db.get(Admin, user.admin_id)
    settings = db.query(MarzhelpAdminSettings).filter_by(admin_id=user.admin_id).with_for_update().populate_existing().one_or_none()
    if account is None or settings is None:
        raise admin_hierarchy.HierarchyError("policy_missing", "User owner billing policy is missing")
    if settings.money_billing_enabled or admin_billing.billing_mode(settings) != admin_billing.BillingMode.ALLOCATED_TRAFFIC:
        raise admin_hierarchy.HierarchyError("refund_mode_forbidden", "Refund requests are only valid for ALLOCATED_TRAFFIC")
    if settings.prevent_user_deletion:
        raise admin_hierarchy.HierarchyError("deletion_forbidden", "User deletion is disabled")
    assignment = _latest_assignment(db, user)
    current_quota = int(user.data_limit or 0)
    used = allocation_used(db, user, assignment)
    remaining = max(current_quota - used, 0)
    amount = remaining if requested_refund_amount is None else int(requested_refund_amount)
    if amount <= 0 or amount > remaining:
        raise admin_hierarchy.HierarchyError("refund_exceeds_remaining", "Requested refund exceeds unused traffic")
    plan = db.get(AdminUserPlan, assignment.plan_id) if assignment else None
    version = db.get(AdminUserPlanVersion, assignment.version_id) if assignment else None
    row = AllocatedTrafficRefundRequest(
        requester_admin_id=actor.id, account_admin_id=account.id,
        reviewer_admin_id=_authorized_reviewer(db, account),
        target_user_id=user.id, target_username=user.username,
        snapshot_billing_mode=admin_billing.BillingMode.ALLOCATED_TRAFFIC.value,
        snapshot_plan_id=assignment.plan_id if assignment else None,
        snapshot_plan_version_id=assignment.version_id if assignment else None,
        snapshot_plan_name=plan.name if plan else None,
        snapshot_allocated_quota=int(version.data_limit or 0) if version else current_quota,
        snapshot_current_quota=current_quota, snapshot_used_traffic=used,
        snapshot_remaining_traffic=remaining, snapshot_user_created_at=user.created_at,
        snapshot_user_expire_at=_expire_datetime(user.expire),
        snapshot_pre_delete_status=str(getattr(user.status, "value", user.status)),
        requested_refund_amount=amount, request_reason=request_reason, request_note=request_note,
        correlation_id=correlation_id, idempotency_key=idempotency_key,
        status="PENDING", requested_at=_now(),
    )
    db.add(row)
    try:
        db.flush()
        db.add(AllocatedTrafficRefundEvent(
            request_id=row.id, actor_admin_id=actor.id, from_status=None, to_status="PENDING",
            explanation=request_reason, operation_key=_operation_key("refund-request", idempotency_key),
            correlation_id=correlation_id, created_at=_now(),
        ))
        if used < GIB:
            operation_key = _operation_key("refund-auto", idempotency_key)
            explanation = "Automatic: recorded allocation usage below 1 GiB"
            _approve_volume(db, actor, row, user, operation_key, explanation)
            _finalize(db, actor, row, "APPROVED", operation_key, explanation)
        db.commit()
    except IntegrityError:
        db.rollback()
        replay = refund_replay(db, actor, row.target_username, requested_refund_amount,
                               request_reason, request_note, correlation_id, idempotency_key)
        if replay is not None:
            return replay, False
        raise
    db.refresh(row)
    return row, True


def decide_refund_request(
    db: Session, *, actor: Admin, request_id: int, decision: str,
    idempotency_key: str, explanation: str | None,
) -> tuple[AllocatedTrafficRefundRequest, bool]:
    operation_key = _operation_key(f"refund-{decision.lower()}", idempotency_key)
    prior_event = db.query(AllocatedTrafficRefundEvent).filter_by(operation_key=operation_key).one_or_none()
    if prior_event is not None:
        if prior_event.request_id != request_id or prior_event.to_status != decision or prior_event.actor_admin_id != actor.id:
            raise admin_hierarchy.HierarchyError("idempotency_conflict", "Idempotency key belongs to another refund decision")
        return db.get(AllocatedTrafficRefundRequest, request_id), False
    candidate = db.get(AllocatedTrafficRefundRequest, request_id)
    if candidate is None:
        raise admin_hierarchy.HierarchyError("refund_request_not_found", "Refund request was not found")
    # Same lock order as deletion/renewal/collector: target first, then request.
    user = db.query(User).filter_by(id=candidate.target_user_id).with_for_update().populate_existing().one_or_none()
    row = db.query(AllocatedTrafficRefundRequest).filter_by(id=request_id).with_for_update().populate_existing().one()
    if row.status != "PENDING":
        raise admin_hierarchy.HierarchyError("refund_already_finalized", "Refund request is finalized")
    owner = admin_hierarchy.is_owner(db, actor)
    account = db.get(Admin, row.account_admin_id)
    reviewer_id = _authorized_reviewer(db, account) if account else row.reviewer_admin_id
    if decision in {"APPROVED", "REJECTED"}:
        if not owner and (actor.id != reviewer_id or actor.id == row.requester_admin_id):
            raise admin_hierarchy.HierarchyError("refund_decision_forbidden", "Only the authorized parent or Owner can decide")
    elif decision == "CANCELLED":
        if actor.id != row.requester_admin_id and not owner:
            raise admin_hierarchy.HierarchyError("refund_cancel_forbidden", "Only requester or Owner can cancel")
    else:
        raise admin_hierarchy.HierarchyError("invalid_refund_status", "Unsupported refund decision")
    if decision == "APPROVED":
        if user is None or not admin_hierarchy.can_access_user(db, actor, user):
            raise admin_hierarchy.HierarchyError("user_scope_forbidden", "Refund target unavailable or outside reviewer scope")
        _approve_volume(db, actor, row, user, operation_key, explanation)
    row.reviewer_admin_id = reviewer_id
    _finalize(db, actor, row, decision, operation_key, explanation)
    db.commit()
    db.refresh(row)
    return row, True


def refund_requests_query(db: Session, actor: Admin):
    query = db.query(AllocatedTrafficRefundRequest)
    if admin_hierarchy.is_owner(db, actor):
        return query
    return query.filter(
        or_(
            AllocatedTrafficRefundRequest.requester_admin_id == actor.id,
            AllocatedTrafficRefundRequest.reviewer_admin_id == actor.id,
            AllocatedTrafficRefundRequest.account_admin_id == actor.id,
            AllocatedTrafficRefundRequest.account_admin_id.in_(
                db.query(Admin.id).filter(Admin.parent_admin_id == actor.id)
            ),
        )
    )
