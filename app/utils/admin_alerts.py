"""Current incidents are materialized by writers, never by a viewer's poll."""
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import and_, func, or_
from sqlalchemy.orm import aliased
from app.db.models import Admin, AdminAccountAlert, AdminAlertIncident, AdminAlertReceipt, AdminAlertScanState, AdminHierarchy, AdminSuspensionEvent, MarzhelpAdminSettings
from app.utils import admin_hierarchy


_REASON_CODES = {1: 'MANUAL', 2: 'CREDIT_EXHAUSTED', 3: 'ACCOUNT_EXPIRED'}


def account_details(s):
    return {'reason': _REASON_CODES.get(s.suspended_reason_id, 'UNKNOWN'),
            'suspended_at': s.suspended_at.isoformat() if s.suspended_at else None}


def restriction_for(db, actor_id, *, owner=None):
    """Read effective restrictions without exposing another account's financial values."""
    from app.utils.financial_controls import state
    if owner is None:
        owner = admin_hierarchy.owner_id(db)
    if actor_id == owner:
        return None
    ids = {actor_id} | {r[0] for r in db.query(AdminHierarchy.ancestor_id).filter(
        AdminHierarchy.descendant_id == actor_id).all()}
    ids.discard(owner)
    policies = db.query(MarzhelpAdminSettings).filter(MarzhelpAdminSettings.admin_id.in_(ids)).all()
    today = datetime.now(timezone.utc).date()
    restrictions = []
    for policy in policies:
        inherited = policy.admin_id != actor_id
        financial = state(policy)
        status = int(policy.account_status_id or 1)
        if status != 1:
            reason = _REASON_CODES.get(policy.suspended_reason_id, 'UNKNOWN')
            level = 'disabled' if status == 3 else 'suspended'
        elif financial in ('disabled', 'frozen'):
            reason, level = 'FINANCIAL_DEBT', 'disabled' if financial == 'disabled' else 'suspended'
        elif policy.expiry_date is not None and policy.expiry_date < today:
            reason, level = 'ACCOUNT_EXPIRED', 'suspended'
        else:
            continue
        restrictions.append((level == 'disabled', not inherited, reason, level, policy))
    if not restrictions:
        return None
    _, local, reason, level, policy = max(restrictions, key=lambda x: (x[0], x[1], x[2]))
    result = {'state': level, 'reason': reason if local else 'INHERITED', 'inherited': not local}
    if local and policy.suspension_event_id:
        event = db.get(AdminSuspensionEvent, policy.suspension_event_id)
        note = (event.limits_snapshot or {}).get('note') if event else None
        if note:
            result['note'] = str(note)[:500]
    return result


# The existing incident remains the thread's durable storage. Only one
# matching restriction card is exposed; old requests need no schema migration.
def _restriction_incident(row):
    return (row.resource == 'account' or
            (row.resource == 'financial' and row.state in ('frozen', 'disabled')) or
            (row.resource == 'expiry' and row.state == 'expired'))


def _matching_primary(thread, rows):
    choices = [r for r in rows if r.admin_id == thread.admin_id and
               r.resolved_at == thread.resolved_at and _restriction_incident(r)]
    return min(choices, key=lambda r: ('account', 'financial', 'expiry').index(r.resource), default=None)


def _visible_incidents(query):
    primary = aliased(AdminAlertIncident)
    matching = query.session.query(primary.id).filter(
        primary.admin_id == AdminAlertIncident.admin_id,
        or_(and_(primary.resolved_at.is_(None), AdminAlertIncident.resolved_at.is_(None)),
            primary.resolved_at == AdminAlertIncident.resolved_at),
        or_(primary.resource == 'account',
            and_(primary.resource == 'financial', primary.state.in_(['frozen', 'disabled'])),
            and_(primary.resource == 'expiry', primary.state == 'expired'))).correlate(AdminAlertIncident).exists()
    return query.filter(or_(AdminAlertIncident.resource != 'restriction_followup', ~matching))


def _messages(thread):
    details = thread.details or {}
    if 'messages' in details:
        return list(details['messages'])
    # Preserve the existing fixed request as the first entry.
    return [{'id': 'legacy-' + str(thread.id), 'sender': 'admin',
             'text': 'درخواست بررسی علت تعلیق حساب', 'at': thread.opened_at.isoformat(),
             'request_id': details.get('request_id')}]


def _receipt(db, viewer_id, row):
    receipt = db.get(AdminAlertReceipt, (viewer_id, row.id))
    if receipt is None:
        receipt = AdminAlertReceipt(viewer_admin_id=viewer_id, incident_id=row.id, revision=row.revision)
        db.add(receipt)
    receipt.revision, receipt.seen_at = row.revision, datetime.utcnow()


def _message_text(message, *, reply=False):
    if message is not None and not isinstance(message, str):
        raise admin_hierarchy.HierarchyError('followup_invalid_message', 'Invalid message')
    value = (message or '').strip()
    if len(value) > 500 or (reply and not value) or any(ord(c) < 32 and c not in '\n\t' for c in value):
        raise admin_hierarchy.HierarchyError('followup_invalid_message', 'Invalid message')
    return value or 'لطفاً علت تعلیق حساب من را بررسی کنید.'


def _write_followup(db, actor, target, request_id=None, message=None, *, reply=False):
    # Same policy-first lock order as the incident collector.
    policy = db.query(MarzhelpAdminSettings).filter(
        MarzhelpAdminSettings.admin_id == target.id).with_for_update().populate_existing().one_or_none()
    if not policy or not target.parent_admin_id or not db.get(Admin, target.parent_admin_id):
        raise admin_hierarchy.HierarchyError('followup_unavailable', 'No administrator is available')
    if reply and actor.id != target.parent_admin_id and not admin_hierarchy.is_owner(db, actor):
        raise admin_hierarchy.HierarchyError('followup_forbidden', 'Permission denied')
    restriction = restriction_for(db, target.id)
    if not restriction:
        raise admin_hierarchy.HierarchyError('followup_unavailable', 'Account has no current restriction')
    # Materialize the current restriction before selecting its single visible card.
    sync_settings(db, [policy])
    rows = db.query(AdminAlertIncident).filter_by(admin_id=target.id).order_by(
        AdminAlertIncident.id).with_for_update().populate_existing().all()
    thread = next((r for r in rows if r.resource == 'restriction_followup'), None)
    if reply and (thread is None or thread.resolved_at is not None):
        raise admin_hierarchy.HierarchyError('followup_unavailable', 'No active follow-up')
    active = thread is not None and thread.resolved_at is None
    messages = _messages(thread) if active else []
    # Backward compatibility: old clients without a body are idempotent.
    if active and not reply and message is None:
        return {'sent': True, 'already_sent': True}
    value = _message_text(message, reply=reply)
    now = datetime.utcnow()
    sender = 'manager' if reply else 'admin'
    last = next((m for m in reversed(messages) if m.get('sender') == sender), None)
    if last:
        elapsed = (now - datetime.fromisoformat(last['at'])).total_seconds()
        if elapsed < 300:
            if last.get('text') == value:
                return {'sent': True, 'already_sent': True}
            if not reply:
                raise admin_hierarchy.HierarchyError('followup_cooldown', 'Follow-up cooldown')
    if len(messages) >= 1000:
        raise admin_hierarchy.HierarchyError('followup_unavailable', 'Thread capacity reached')
    entry = {'id': uuid4().hex, 'sender': sender, 'text': value, 'at': now.isoformat()}
    if reply:
        entry['username'] = actor.username
    if request_id and len(request_id) <= 128 and all(c.isascii() and (c.isalnum() or c in '-_.:') for c in request_id):
        entry['request_id'] = request_id
    messages.append(entry)
    details = {'reason': restriction['reason'], 'recipient_admin_id': target.parent_admin_id, 'messages': messages}
    if thread is None:
        thread = AdminAlertIncident(admin_id=target.id, resource='restriction_followup', state='requested',
                                    severity='warning', details=details, revision=1, opened_at=now, updated_at=now)
        db.add(thread)
    else:
        if not active:
            thread.opened_at = now
        thread.state, thread.severity, thread.details = 'requested', 'warning', details
        thread.revision += 1
        thread.updated_at, thread.resolved_at = now, None
    db.flush()
    primary = _matching_primary(thread, rows)
    if primary is not None:
        primary.revision += 1
        primary.updated_at = now
        _receipt(db, actor.id, primary)
    _receipt(db, actor.id, thread)
    # Append-only event history also preserves messages from earlier restriction episodes.
    db.add(AdminAccountAlert(admin_id=target.id, event_key='followup:'+uuid4().hex,
                             kind='restriction_followup', details={'reason': restriction['reason'], 'recipient_admin_id': target.parent_admin_id, 'message': entry}))
    db.flush()
    return {'sent': True, 'already_sent': False}


def request_restriction_followup(db, actor, request_id=None, message=None):
    return _write_followup(db, actor, actor, request_id, message)


def reply_restriction_followup(db, actor, incident_id, message):
    row = admin_hierarchy.scope_admin_column(db.query(AdminAlertIncident), db, actor,
        AdminAlertIncident.admin_id).filter_by(id=incident_id).one_or_none()
    if row is None or row.admin_id == actor.id or row.resolved_at is not None or (
            not _restriction_incident(row) and row.resource != 'restriction_followup'):
        raise admin_hierarchy.HierarchyError('followup_forbidden', 'Permission denied')
    target = db.get(Admin, row.admin_id)
    if target is None:
        raise admin_hierarchy.HierarchyError('followup_forbidden', 'Permission denied')
    return _write_followup(db, actor, target, message=message, reply=True)


def conditions(s, *, today=None):
    """Evaluate stored counters only; no per-user scan and no financial mutation."""
    from app.utils.financial_controls import state
    today = today or datetime.now(timezone.utc).date()
    result = {}
    financial = state(s)
    if financial != 'normal':
        basis = int(s.last_positive_charge_toman or 0)
        balance = int(s.money_balance_toman or 0)
        freeze = basis * int(s.financial_freeze_percent or 10) // 100
        cutoff = basis * int(s.financial_disable_percent or 40) // 100
        result['financial'] = ('debt' if financial == 'empty' and balance < 0 else financial, 'critical' if financial in ('frozen','disabled') else 'warning', {
            'balance_toman': balance, 'basis_toman': basis,
            'debt_percent': round(max(-balance, 0) * 100 / basis, 2) if basis else None,
            'freeze_percent': int(s.financial_freeze_percent or 10),
            'cutoff_percent': int(s.financial_disable_percent or 40),
            'remaining_to_freeze_toman': max(balance + freeze, 0),
            'remaining_to_cutoff_toman': max(balance + cutoff, 0),
        })
    if int(s.account_status_id or 1) != 1:
        result['account'] = ('suspended' if s.account_status_id == 2 else 'disabled', 'critical', account_details(s))
    if s.expiry_date is not None:
        days = (s.expiry_date - today).days
        if days <= 7:
            result['expiry'] = ('expired' if days < 0 else 'near_limit', 'critical' if days < 0 else 'warning',
                                {'remaining_days': days, 'expiry_date': str(s.expiry_date)})
    def quota(key, used, limit, unit='count'):
        if limit is None: return
        used, limit = int(used or 0), int(limit)
        percent = 100 if limit <= 0 else min(used * 100 / limit, 100)
        if percent >= 80:
            result[key] = ('exhausted' if used >= limit else 'near_limit', 'critical' if used >= limit else 'warning',
                           {'used': used, 'limit': limit, 'remaining': max(limit-used,0), 'percent': round(percent,2), 'unit': unit})
    if s.billing_mode == "USER_CREDIT":
        quota("time_days", int(s.spent_days or 0)+30*int(s.delegated_traffic or 0), 30*int(s.max_users or 0))
    else:
        quota("accounts", int(s.user_count_used or 0), s.max_users)
    quota('create_operations', 0, s.user_limit)
    quota('renewals', 0, s.renewal_remaining)
    quota('renewal_budget', s.renewals_used, s.renewal_limit)
    quota('provisioning_volume', s.provisioning_volume_used, s.provisioning_volume_limit, 'bytes')
    if s.billing_mode == 'SEAT_CREDIT':
        quota('devices', int(s.capacity_used or 0) + int(s.delegated_traffic or 0), s.device_capacity_limit)
    if s.billing_mode == 'ALLOCATED_TRAFFIC':
        quota('traffic', int(s.used_traffic or 0) + int(s.delegated_traffic or 0), s.total_traffic, 'bytes')
    if int(s.trial_quota_limit or 0) > 0:
        quota('trials', int(s.trials_used or 0), s.trial_quota_limit)
    return result


def sync_settings(db, settings):
    """Caller holds policy locks; incident and history commit with that policy."""
    if not settings: return
    if len(settings) > 250:
        for offset in range(0,len(settings),250): sync_settings(db,settings[offset:offset+250])
        return
    db.flush()
    ids = [s.admin_id for s in settings]
    owner = admin_hierarchy.owner_id(db)
    rows = {(r.admin_id, r.resource): r for r in db.query(AdminAlertIncident).filter(
        AdminAlertIncident.admin_id.in_(ids)).with_for_update().populate_existing().all()}
    by_admin = {}
    for admin_id, resource in rows: by_admin.setdefault(admin_id,set()).add(resource)
    now = datetime.utcnow()
    for s in settings:
        desired = {} if s.admin_id == owner else conditions(s)
        if 'account' in desired and s.suspension_event_id:
            event = db.get(AdminSuspensionEvent, s.suspension_event_id)
            note = (event.limits_snapshot or {}).get('note') if event else None
            if note: desired['account'][2]['note'] = str(note)[:500]
        followup = rows.get((s.admin_id, 'restriction_followup'))
        if followup and followup.resolved_at is None and restriction_for(db, s.admin_id, owner=owner):
            desired['restriction_followup'] = (followup.state, followup.severity, followup.details)
        resources = set(desired) | by_admin.get(s.admin_id,set())
        for resource in resources:
            row = rows.get((s.admin_id,resource))
            value = desired.get(resource)
            transition = None
            if value is None:
                if row is None or row.resolved_at is not None: continue
                row.resolved_at = now
                row.revision += 1
                transition = 'incident_resolved'
            else:
                state, severity, details = value
                if row is None:
                    row = AdminAlertIncident(admin_id=s.admin_id, resource=resource, state=state,
                        severity=severity, details=details, revision=1, opened_at=now, updated_at=now)
                    db.add(row); rows[(s.admin_id,resource)] = row
                    transition = 'incident_open'
                elif row.resolved_at is not None or (row.state,row.severity) != (state,severity) or (resource == 'account' and row.details != details):
                    transition = 'incident_change'
                    if row.resolved_at is not None: row.opened_at = now
                    row.revision += 1
                row.state, row.severity, row.details = state, severity, details
                row.resolved_at = None
            row.updated_at = now
            if transition:
                db.add(AdminAccountAlert(admin_id=s.admin_id, event_key='incident:'+uuid4().hex,
                    kind=transition, details={'resource':resource,'state':row.state,'severity':row.severity,
                                            'revision':row.revision,'values':row.details}))
    db.flush()


def collect(db):
    """Lock policies in stable order, matching financial writer order."""
    db.flush()
    last = 0
    while True:
        settings = db.query(MarzhelpAdminSettings).filter(MarzhelpAdminSettings.admin_id > last).order_by(
            MarzhelpAdminSettings.admin_id).limit(250).with_for_update().populate_existing().all()
        if not settings: break
        sync_settings(db, settings)
        last = settings[-1].admin_id
    marker = db.get(AdminAlertScanState,1)
    if marker is None:
        marker = AdminAlertScanState(id=1, checked_at=datetime.utcnow())
        db.add(marker)
    marker.checked_at = datetime.utcnow()
    db.flush()


def center(db, actor, *, status='active', severity=None, username=None, before=None, limit=50):
    base = admin_hierarchy.scope_admin_column(db.query(AdminAlertIncident), db, actor, AdminAlertIncident.admin_id)
    base = _visible_incidents(base)
    active = base.filter(AdminAlertIncident.resolved_at.is_(None))
    counts = dict(active.with_entities(AdminAlertIncident.severity, func.count(AdminAlertIncident.id))
                  .group_by(AdminAlertIncident.severity).all())
    query = base.join(Admin, Admin.id == AdminAlertIncident.admin_id)
    if status != 'all':
        query = query.filter(AdminAlertIncident.resolved_at.is_(None) if status == 'active' else AdminAlertIncident.resolved_at.isnot(None))
    if severity: query = query.filter(AdminAlertIncident.severity == severity)
    if username: query = query.filter(Admin.username.contains(username, autoescape=True))
    if before is not None: query = query.filter(AdminAlertIncident.id < before)
    records = query.with_entities(AdminAlertIncident, Admin.username, Admin.parent_admin_id).order_by(AdminAlertIncident.id.desc()).limit(limit+1).all()
    more = len(records) > limit
    records = records[:limit]
    related_ids = {r.admin_id for r,_,_ in records if r.resource == 'restriction_followup' or _restriction_incident(r)}
    related = db.query(AdminAlertIncident).filter(
        AdminAlertIncident.admin_id.in_(related_ids),
        AdminAlertIncident.resource.in_(['account','financial','expiry','restriction_followup'])).all() if related_ids else []
    threads = {r.admin_id: r for r in related if r.resource == 'restriction_followup'}
    primary_by_thread = {r.id: _matching_primary(r, related) for r in threads.values()}
    receipts = dict(db.query(AdminAlertReceipt.incident_id, AdminAlertReceipt.revision).filter(
        AdminAlertReceipt.viewer_admin_id == actor.id,
        AdminAlertReceipt.incident_id.in_({r.id for r,_,_ in records} | {r.id for r in threads.values()})).all()) if records else {}
    owner_id = admin_hierarchy.owner_id(db)
    owner = actor.id == owner_id
    items = []
    for r,name,parent_id in records:
        details = dict(r.details or {})
        thread = threads.get(r.admin_id)
        attached = thread is not None and (r.id == thread.id or
                    primary_by_thread[thread.id] is not None and primary_by_thread[thread.id].id == r.id)
        is_seen = receipts.get(r.id) == r.revision
        if attached:
            details['followup_messages'] = _messages(thread)
            details['followup_can_reply'] = (thread.resolved_at is None and r.admin_id != actor.id
                                              and (owner or parent_id == actor.id))
            details['followup_can_send'] = thread.resolved_at is None and r.admin_id == actor.id
            is_seen = is_seen and receipts.get(thread.id) == thread.revision
        items.append(dict(id=r.id, admin_id=r.admin_id, admin_username=name, resource=r.resource, state=r.state,
            severity=r.severity, details=details, revision=r.revision, opened_at=r.opened_at,
            updated_at=r.updated_at, resolved_at=r.resolved_at, seen=is_seen))
    inherited = False
    if not owner:
        inherited = db.query(MarzhelpAdminSettings.admin_id).join(AdminHierarchy,
            AdminHierarchy.ancestor_id == MarzhelpAdminSettings.admin_id).filter(
                AdminHierarchy.descendant_id == actor.id,
                AdminHierarchy.ancestor_id != actor.id,
                AdminHierarchy.ancestor_id != owner_id,
                or_(MarzhelpAdminSettings.account_status_id.in_([2,3]),
                    MarzhelpAdminSettings.financial_state.in_(['frozen','disabled']),
                    MarzhelpAdminSettings.expiry_date < datetime.now(timezone.utc).date())).first() is not None
    marker = db.get(AdminAlertScanState,1)
    return dict(items=items, inherited_restriction=inherited, counts={'critical':counts.get('critical',0),'warning':counts.get('warning',0)},
                next_before=records[-1][0].id if more else None, checked_at=marker.checked_at if marker else None,
                own_restriction=restriction_for(db, actor.id, owner=owner_id))


def seen(db, actor, incident_id, revision):
    scoped = admin_hierarchy.scope_admin_column(db.query(AdminAlertIncident), db, actor, AdminAlertIncident.admin_id)
    target = scoped.filter(AdminAlertIncident.id == incident_id).one_or_none()
    if target is None:
        raise admin_hierarchy.HierarchyError('incident_not_found','Incident not found')
    db.query(MarzhelpAdminSettings).filter_by(admin_id=target.admin_id).with_for_update().one_or_none()
    rows = db.query(AdminAlertIncident).filter_by(admin_id=target.admin_id).order_by(
        AdminAlertIncident.id).with_for_update().populate_existing().all()
    row = next((r for r in rows if r.id == incident_id), None)
    if row is None:
        raise admin_hierarchy.HierarchyError('incident_not_found','Incident not found')
    if revision != row.revision:
        raise admin_hierarchy.HierarchyError('incident_changed','Refresh the changed incident')
    _receipt(db, actor.id, row)
    thread = next((r for r in rows if r.resource == 'restriction_followup'), None)
    if thread is not None:
        primary = _matching_primary(thread, rows)
        if primary is not None and primary.id == row.id:
            _receipt(db, actor.id, thread)
    db.flush()
