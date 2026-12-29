"""Deletion refunds reverse a recorded purchase, never metered usage charges."""
from datetime import datetime
from sqlalchemy import and_, or_
from app.db.models import Admin, AdminMoneyTransaction, AllocatedTrafficRefundRequest, MarzhelpAdminSettings, User, UserDeletionRequest
from app.utils import admin_hierarchy, financial_controls
from app.utils.money_billing import usage_total

PURCHASE_TYPES = ('plan_create','plan_renew','form_create')


def visible_requests(db,actor):
    query=db.query(UserDeletionRequest)
    if admin_hierarchy.is_owner(db,actor): return query
    direct_accounts=db.query(Admin.id).filter(Admin.parent_admin_id==actor.id)
    return query.filter(or_(UserDeletionRequest.requester_admin_id==actor.id,and_(UserDeletionRequest.status!="PENDING",UserDeletionRequest.reviewer_admin_id==actor.id),UserDeletionRequest.account_admin_id==actor.id,UserDeletionRequest.account_admin_id.in_(direct_accounts)))


def current_reviewer(db,row,lock=False):
    account=(db.query(Admin).filter(Admin.id==row.account_admin_id).with_for_update().populate_existing().one_or_none() if lock else db.get(Admin,row.account_admin_id))
    return (account.parent_admin_id if account is not None else None) or admin_hierarchy.owner_id(db)


def request_response(db,row):
    from app.models.admin_hierarchy import DeletionRequestResponse
    response=DeletionRequestResponse.model_validate(row)
    if row.status=='PENDING': response.reviewer_admin_id=current_reviewer(db,row)
    return response


def _unused_purchases(db, user):
    """Unwind paid cycles only when the service has never been used.

    The historical owner of a debit can differ from today's service owner.
    Keep the journal legs of every purchase together, including reseller
    margins. Pending reservations have their own cancellation transaction.
    """
    from app.db.tariff_models import PlanTariffReservation, PlanTariffPurchase

    entries = db.query(AdminMoneyTransaction).filter(
        AdminMoneyTransaction.user_id == user.id,
        AdminMoneyTransaction.operation_type.in_((*PURCHASE_TYPES, "plan_reserve")),
    ).order_by(AdminMoneyTransaction.id.desc()).with_for_update().all()
    activated = set()
    if any(entry.operation_type == "plan_reserve" for entry in entries):
        activated = {f"plan-money:{key}" for key, in db.query(PlanTariffPurchase.idempotency_key)
            .join(PlanTariffReservation, PlanTariffReservation.purchase_id == PlanTariffPurchase.id)
            .filter(PlanTariffReservation.user_id == user.id,
                    PlanTariffReservation.state == "activated").with_for_update().all()}
    groups = {}
    for entry in entries:
        if entry.operation_type == "plan_reserve" and entry.operation_key not in activated:
            continue
        groups.setdefault(entry.operation_key, []).append(entry)

    total, rows = 0, []
    for legs in groups.values():
        debits = [leg for leg in legs if leg.delta_toman < 0]
        if not debits and all(leg.delta_toman == 0 for leg in legs):
            continue
        if len(debits) != 1 or sum(leg.delta_toman for leg in legs) > 0:
            raise admin_hierarchy.HierarchyError("refund_purchase_changed", "Invalid purchase ledger")
        buyer = debits[0]
        total -= int(buyer.delta_toman)
        rows.extend({"admin_id": leg.admin_id, "delta": int(leg.delta_toman),
                     "source_id": leg.id, "payment_id": buyer.id,
                     "counterparty_id": leg.counterparty_admin_id} for leg in legs)
    return total, rows, 0, int(user.data_limit or 0)


def purchase(db,user):
    # Only the latest paid entitlement can be refunded. A renewal cannot refund
    # already consumed previous cycles, and a manual counter reset cannot hide usage.
    from app.db.models import UserPlanAssignment
    from app.db.tariff_models import PlanTariffReservation, PlanTariffPurchase
    active = db.query(UserPlanAssignment).filter_by(user_id=user.id).filter(
        UserPlanAssignment.operation_type.in_(("create", "renew", "reserve_activate"))
    ).order_by(UserPlanAssignment.id.desc()).first()
    activation_baseline = None
    if active is not None and active.operation_type == "reserve_activate":
        reservation = db.query(PlanTariffReservation).filter_by(
            activation_assignment_id=active.id, state="activated").one_or_none()
        if reservation is None:
            raise admin_hierarchy.HierarchyError("tariff_reservation_conflict", "Missing paid renewal history")
        paid = db.get(PlanTariffPurchase, reservation.purchase_id)
        row = db.query(AdminMoneyTransaction).filter_by(
            operation_key=f"plan-money:{paid.idempotency_key}", admin_id=paid.buyer_admin_id,
            operation_type="plan_reserve").filter(AdminMoneyTransaction.delta_toman < 0).one_or_none()
        activation_baseline = int(reservation.activation_usage_baseline or 0)
    elif active is not None:
        # Never fall back to an older paid plan when this assignment was free.
        paid = db.query(PlanTariffPurchase).filter_by(assignment_id=active.id).one_or_none()
        query = db.query(AdminMoneyTransaction).filter_by(
            user_id=user.id, operation_key=f"plan-money:{active.idempotency_key}",
            operation_type=f"plan_{active.operation_type}")
        if paid is not None:
            query = query.filter_by(admin_id=paid.buyer_admin_id)
        row = query.filter(AdminMoneyTransaction.delta_toman < 0).one_or_none()
    else:
        row=db.query(AdminMoneyTransaction).filter(AdminMoneyTransaction.user_id==user.id,AdminMoneyTransaction.operation_type.in_(PURCHASE_TYPES),AdminMoneyTransaction.delta_toman<0).order_by(AdminMoneyTransaction.id.desc()).first()
    if row is None: return 0,[],usage_total(db,user),int(user.data_limit or 0)
    rows = db.query(AdminMoneyTransaction).filter_by(operation_key=row.operation_key).order_by(
        AdminMoneyTransaction.admin_id).all()
    rows.sort(key=lambda t: t.id != row.id)
    details=row.details or {}
    baseline = int(details.get('usage_baseline',0)) if row.operation_type != 'form_create' else 0
    if activation_baseline is not None: baseline = activation_baseline
    used=max(0,usage_total(db,user)-baseline)
    quota=int(details.get('quota_bytes',user.data_limit or 0))
    return -int(row.delta_toman),[{'admin_id':r.admin_id,'delta':int(r.delta_toman),'source_id':r.id} for r in rows],used,quota


def low_usage(used,quota):
    # Any positive consumption requires explicit monetary review.
    return used == 0


def deletion_state(db, user):
    """Use lifetime evidence, including traffic moved into reset history."""
    from time import time
    from app.utils.trials import active_trial

    connected = user.online_at is not None or usage_total(db, user) > 0
    expired = bool(user.expire and user.expire <= time()) or user.status == "expired"
    exhausted = bool(user.data_limit and int(user.used_traffic or 0) >= user.data_limit) or user.status == "limited"
    trial = active_trial(db, user.id) is not None
    if connected and not (expired or exhausted or trial):
        raise admin_hierarchy.HierarchyError("connected_delete_forbidden", "Service is still in use")
    return connected, trial


def refund_reservation(db, user, actor):
    """Caller locks the user. Reverse only the actual reserve ledger, including margins."""
    from app.db.tariff_models import PlanTariffPurchase
    from app.utils import tariff_reservation, sale_facts
    from app.utils.audit import AuditLogService

    reservation = tariff_reservation.pending(db, user.id, lock=True)
    if reservation is None:
        return 0
    paid = db.get(PlanTariffPurchase, reservation.purchase_id)
    if (paid is None or reservation.state != "pending" or reservation.user_id != user.id
            or user.next_plan is None or user.next_plan.id != reservation.next_plan_id):
        raise admin_hierarchy.HierarchyError("tariff_reservation_conflict", "Reservation changed")
    entries = db.query(AdminMoneyTransaction).filter_by(
        operation_key=f"plan-money:{paid.idempotency_key}", operation_type="plan_reserve",
        user_id=user.id).order_by(AdminMoneyTransaction.admin_id).with_for_update().all()
    buyer = next((t for t in entries if t.admin_id == paid.buyer_admin_id), None)
    amount = -buyer.delta_toman if buyer else 0
    if amount < 0 or (entries and buyer is None) or amount > paid.price_toman or (
            not buyer and (paid.billing_snapshot or {}).get("charged_toman")):
        raise admin_hierarchy.HierarchyError("tariff_reservation_conflict", "Invalid reservation ledger")
    key = f"reserve-refund:{reservation.id}"
    ids = {t.admin_id for t in entries}
    wallets = {s.admin_id: s for s in db.query(MarzhelpAdminSettings).filter(
        MarzhelpAdminSettings.admin_id.in_(ids)).order_by(MarzhelpAdminSettings.admin_id)
        .with_for_update().populate_existing().all()}
    for entry in entries:
        wallet = wallets[entry.admin_id]
        before = int(wallet.money_balance_toman or 0)
        wallet.money_balance_toman = before - entry.delta_toman
        db.add(AdminMoneyTransaction(operation_key=key, operation_type="purchase_refund",
            admin_id=entry.admin_id, actor_admin_id=actor.id, counterparty_admin_id=entry.counterparty_admin_id,
            delta_toman=-entry.delta_toman, balance_before=before, balance_after=wallet.money_balance_toman,
            details={"reservation_id": reservation.id, "source_transaction_id": entry.id, "username": user.username}))
    if amount:
        sale_facts.refund(db, buyer.admin_id, key, buyer.id, amount)
        financial_controls.alert(db, buyer.admin_id, key, "purchase_refund",
                                 {"amount": amount, "username": user.username})
    queue = user.next_plan
    user.next_plan = None
    reservation.pending_user_id = reservation.next_plan_id = None
    reservation.state = "cancelled"
    reservation.resolved_at = datetime.utcnow()
    reservation.resolved_by_admin_id = actor.id
    db.delete(queue)
    db.flush()
    if ids:
        financial_controls.reconcile(db, ids)
    AuditLogService.log(db, actor, "reservation.refund", "reservation", "بازگشت رزرو هنگام حذف",
                        target_id=reservation.id, details={"refund_toman": amount}, commit=False)
    return amount


def request_deletion(db,actor,user,*,refund_requested=True,suppress_refund=False):
    user=db.query(User).filter(User.id==user.id).with_for_update().populate_existing().one()
    if not admin_hierarchy.can_access_user(db,actor,user):
        raise admin_hierarchy.HierarchyError('user_scope_forbidden','User is outside actor scope')
    connected, trial = deletion_state(db, user)
    settings=db.get(MarzhelpAdminSettings,user.admin_id)
    if settings is not None and settings.prevent_user_deletion:
        raise admin_hierarchy.HierarchyError('deletion_forbidden','User deletion is disabled')
    if not suppress_refund and db.query(AllocatedTrafficRefundRequest.id).filter(
        AllocatedTrafficRefundRequest.target_user_id==user.id,
        AllocatedTrafficRefundRequest.status=="PENDING"
    ).with_for_update().first():
        raise admin_hierarchy.HierarchyError("refund_review_required","Resolve the pending volume refund first")
    existing=db.query(UserDeletionRequest).filter(UserDeletionRequest.user_id==user.id).order_by(UserDeletionRequest.id.desc()).with_for_update().first()
    if existing is not None and existing.status != "REJECTED":
        if suppress_refund and (existing.status == "PENDING" or int(existing.refund_toman or 0) > 0):
            raise admin_hierarchy.HierarchyError("refund_review_required","Resolve monetary refund before volume refund")
        return existing
    if not connected and not trial and not suppress_refund:
        amount,rows,used,quota = _unused_purchases(db, user)
    else:
        amount,rows,used,quota = purchase(db,user)
    payer_id=next((entry["admin_id"] for entry in rows if entry["delta"]<0),user.admin_id)
    payers = {entry["admin_id"] for entry in rows if entry["delta"] < 0} or {payer_id}
    if not all(admin_hierarchy.admin_in_scope(db,actor,payer) for payer in payers):
        raise admin_hierarchy.HierarchyError("refund_payer_scope_forbidden", "Original purchaser is outside actor scope; contact Owner")
    account=db.get(Admin,payer_id)
    if account is None: raise admin_hierarchy.HierarchyError('user_owner_missing','User owner is missing')
    reviewer=account.parent_admin_id or admin_hierarchy.owner_id(db)
    automatic = suppress_refund or not refund_requested or amount == 0 or low_usage(used,quota)
    automatic_amount = amount if not (suppress_refund or connected or trial) and used == 0 else 0
    row=UserDeletionRequest(user_id=user.id,username=user.username,account_admin_id=account.id,requester_admin_id=actor.id,reviewer_admin_id=reviewer,status='PENDING',purchase_toman=amount,used_bytes=used,quota_bytes=quota,purchase_snapshot=rows)
    db.add(row);db.flush()
    if automatic:
        apply_refund(db,row,actor,automatic_amount)
        row.reservation_refund_toman = refund_reservation(db, user, actor)
    return row


def apply_refund(db,row,actor,amount):
    if row.status!='PENDING':
        raise admin_hierarchy.HierarchyError('refund_already_finalized','Deletion decision is already finalized')
    if amount<0 or amount>row.purchase_toman:
        raise admin_hierarchy.HierarchyError('invalid_refund_amount','Refund exceeds recorded purchase')
    ids={entry['admin_id'] for entry in row.purchase_snapshot}
    from app.utils.money_billing import _settings_for_update
    settings = _settings_for_update(db, ids)
    multiple = sum(entry["delta"] < 0 for entry in row.purchase_snapshot) > 1
    if multiple and amount != row.purchase_toman:
        raise admin_hierarchy.HierarchyError("invalid_refund_amount", "Unused purchases require a full reversal")
    refunds = []
    for entry in row.purchase_snapshot:
        delta=(-entry['delta']*amount//row.purchase_toman) if entry['delta']<=0 else -(entry['delta']*amount//row.purchase_toman)
        if not delta: continue
        key = f"{row.id}:{entry['payment_id']}" if multiple else str(row.id)
        if delta > 0:
            from app.utils.sale_facts import refund
            refund(db, entry['admin_id'], key, entry['source_id'], delta)
            refunds.append((entry, key, delta))
        policy=settings[entry['admin_id']]
        before=int(policy.money_balance_toman or 0)
        policy.money_balance_toman=before+delta
        db.add(AdminMoneyTransaction(
            operation_key=f'deletion-refund:{key}', operation_type='purchase_refund',
            admin_id=policy.admin_id, actor_admin_id=actor.id,
            counterparty_admin_id=entry.get("counterparty_id", row.account_admin_id
                if policy.admin_id != row.account_admin_id else row.reviewer_admin_id),
            delta_toman=delta, balance_before=before, balance_after=before+delta,
            details={'deletion_request_id':row.id,'source_transaction_id':entry['source_id'],'username':row.username}))
    row.status='APPROVED';row.refund_toman=amount;row.decided_by_admin_id=actor.id;row.decided_at=datetime.utcnow()
    db.flush()
    financial_controls.reconcile(db, ids)
    for entry, key, delta in refunds:
        from app.utils.audit import AuditLogService
        financial_controls.alert(db, entry['admin_id'], f"refund:{key}", "purchase_refund",
                                 {"amount": delta, "username": row.username})
        AuditLogService.log(db, actor, "user.refund", "user_deletion_request", "بازگشت وجه خرید",
                            target_id=row.id, details={"refund_toman": delta, "payer_admin_id":entry["admin_id"],
                                                      "source_transaction_id":entry["source_id"]}, commit=False)


def decide(db,actor,request_id,approve,amount,note):
    # Lock user before request consistently with the deletion/renewal paths.
    candidate=db.get(UserDeletionRequest,request_id)
    if candidate is None: raise admin_hierarchy.HierarchyError('refund_request_not_found','Deletion request not found')
    user=db.query(User).filter(User.id==candidate.user_id).with_for_update().populate_existing().one_or_none()
    row=db.query(UserDeletionRequest).filter(UserDeletionRequest.id==request_id).with_for_update().populate_existing().one()
    reviewer_id=current_reviewer(db,row,lock=True) if row.status=='PENDING' else row.reviewer_admin_id
    if actor.id!=reviewer_id:
        raise admin_hierarchy.HierarchyError('refund_decision_forbidden','Only the direct parent assigned to this request can decide')
    if row.status!='PENDING':
        # Exact repeat is harmless; differing decisions are rejected.
        if row.decided_by_admin_id==actor.id and row.status==('APPROVED' if approve else 'REJECTED') and (not approve or row.refund_toman==amount) and row.decision_note==note: return row,None
        raise admin_hierarchy.HierarchyError('refund_already_finalized','Deletion request is already finalized')
    row.reviewer_admin_id=reviewer_id
    if approve:
        if user is None: raise admin_hierarchy.HierarchyError('user_not_found','User no longer exists')
        if not admin_hierarchy.can_access_user(db,actor,user):
            raise admin_hierarchy.HierarchyError('user_scope_forbidden','User moved outside reviewer scope')
        deletion_state(db, user)
        current_amount,current_rows,_,_=purchase(db,user)
        if current_amount!=row.purchase_toman or current_rows!=row.purchase_snapshot:
            raise admin_hierarchy.HierarchyError('refund_purchase_changed','Purchase changed; reject this request before deleting again')
        apply_refund(db,row,actor,amount)
        from app.db import crud
        # capture_delete sees the finalized, locked request and cannot refund twice.
        from app.utils import marzhelp_policy
        marzhelp_policy.capture_delete(db,user)
        db.delete(user)
    else:
        row.status='REJECTED';row.refund_toman=0;row.decided_by_admin_id=actor.id;row.decided_at=datetime.utcnow()
    row.decision_note=note
    db.flush()
    return row,user if approve else None


def capture_financial_delete(db,user,*,suppress_refund=False):
    """Central guard also covers bulk, cleanup and retirement deletion paths."""
    connected, trial = deletion_state(db, user)
    actor = db.get(Admin, admin_hierarchy.owner_id(db)) or db.get(Admin, user.admin_id)
    policy=db.query(MarzhelpAdminSettings).filter(MarzhelpAdminSettings.admin_id==user.admin_id).with_for_update().one_or_none()
    if policy is not None:
        policy.financial_runtime_revision=int(policy.financial_runtime_revision or 0)+1
    if not suppress_refund and db.query(AllocatedTrafficRefundRequest.id).filter(
        AllocatedTrafficRefundRequest.target_user_id==user.id,
        AllocatedTrafficRefundRequest.status=="PENDING"
    ).with_for_update().first():
        raise admin_hierarchy.HierarchyError("refund_review_required","Resolve the pending volume refund first")
    row=db.query(UserDeletionRequest).filter(UserDeletionRequest.user_id==user.id).order_by(UserDeletionRequest.id.desc()).with_for_update().first()
    if row is not None and row.status=='APPROVED':
        if suppress_refund and int(row.refund_toman or 0)>0:
            raise admin_hierarchy.HierarchyError("refund_already_finalized","Monetary refund already credited")
        refund_reservation(db, user, db.get(Admin, row.requester_admin_id) or actor)
        return
    if row is not None and row.status=='PENDING':
        raise admin_hierarchy.HierarchyError('refund_review_required','Resolve the existing deletion request first')
    if not connected and not trial and not suppress_refund:
        amount = _unused_purchases(db, user)[0]
    else:
        amount = purchase(db, user)[0]
    if amount:
        request_deletion(db,actor,user,refund_requested=False,suppress_refund=suppress_refund)
    refund_reservation(db, user, actor)
