"""One policy for plan purchases, reservations and per-group traffic."""
from hashlib import sha256
from app.db.models import AccessGroup, MarzhelpAdminSettings, MarzhelpAccountingTransaction
from app.utils import admin_hierarchy
from app.utils.admin_billing import BillingMode, billing_mode


def rate(db, settings, group_id, kind, *, cache=None, required=True):
    key = (settings.admin_id, group_id, kind)
    if cache is not None and key in cache:
        return cache[key]
    group = db.get(AccessGroup, group_id) if group_id else None
    rates = group.billing_rates if group else None
    if rates is None:
        # Legacy deployments have no group overrides until the owner configures them.
        if kind == "usage":
            value = settings.used_traffic_price_per_gib_toman
        else:
            from app.utils.owner_pricing import get_policy
            value = get_policy(db).price_per_gib_toman
    else:
        value = rates.get("overrides", {}).get(str(settings.admin_id), {}).get(kind)
        if value is None:
            value = rates.get(kind)
    if value is None and required:
        raise admin_hierarchy.HierarchyError("group_rate_missing", "No rate for this access group")
    if cache is not None:
        cache[key] = value
    return value


def available_days(settings):
    return max(0, 30 * (int(settings.max_users or 0) - int(settings.delegated_traffic or 0))
               + int(getattr(settings, "time_extra_days", 0) or 0)
               - int(getattr(settings, "delegated_extra_days", 0) or 0)
               - int(settings.spent_days or 0))


def plan_event(db, buyer, version, group_id, operation, key, user_id, *, trial=False):
    if trial:
        return {"charged_toman": 0, "settlement": "trial"}
    if admin_hierarchy.is_owner(db, buyer):
        return None
    db.flush()
    settings = db.query(MarzhelpAdminSettings).filter_by(admin_id=buyer.id).with_for_update().populate_existing().one()
    mode = billing_mode(settings)
    if mode in (BillingMode.USED_TRAFFIC, BillingMode.ALLOCATED_TRAFFIC) and not version.data_limit:
        if not settings.money_billing_enabled or not version.duration_days or not version.concurrent_user_limit:
            raise admin_hierarchy.HierarchyError("unlimited_plan_required", "Unlimited sales require a wallet and a timed plan")
        return None
    if mode == BillingMode.USED_TRAFFIC:
        rate(db, settings, group_id, "usage")
        return {"charged_toman": 0, "settlement": "usage"}
    if mode != BillingMode.USER_CREDIT:
        return None
    return debit_time(db, settings, version.duration_days, version.concurrent_user_limit,
                      group_id, operation, key, user_id, version.id, version.data_limit, trial)


def debit_time(db, settings, duration_days, seats, group_id, operation, key, user_id,
               version_id=None, data_limit=0, trial=False):
    """Caller holds the account lock and commits this debit with the service."""
    days = int(duration_days)
    if data_limit or days < 1 or trial:
        raise admin_hierarchy.HierarchyError("unlimited_plan_required", "Choose a finite-duration unlimited plan")
    if not seats or seats < 1:
        raise admin_hierarchy.HierarchyError("user_limit_required", "Unlimited plans require a positive concurrent user limit")
    duration = days
    days = duration * seats
    before = available_days(settings)
    if days > before:
        raise admin_hierarchy.HierarchyError("time_credit_exhausted", "Insufficient time credit")
    settings.spent_days = int(settings.spent_days or 0) + days
    details = dict(days=days, duration_days=duration, concurrent_user_limit=seats, before_days=before, after_days=before-days, group_id=group_id,
                   plan_version_id=version_id, charged_toman=0, settlement="time")
    db.add(MarzhelpAccountingTransaction(
        admin_id=settings.admin_id, user_id=user_id, operation_type="time_"+operation,
        operation_key="time:"+sha256(key.encode()).hexdigest(), details=details))
    db.flush()
    return details
