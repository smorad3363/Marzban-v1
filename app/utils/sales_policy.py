"""Shared commercial entitlements. Prices and group ACLs are resolved server-side."""
from app.db.models import MarzhelpAdminSettings
from app.utils import admin_hierarchy as hierarchy, group_billing
from app.utils.admin_billing import BillingMode, billing_mode


def initial_mode(db, parent, values, mode):
    if "user_creation_mode" in values.model_fields_set:
        return values.user_creation_mode
    if mode == BillingMode.USED_TRAFFIC:
        if hierarchy.is_owner(db, parent):
            return hierarchy.BOTH
        policy = db.get(MarzhelpAdminSettings, parent.id)
        if policy and hierarchy.allows_form_creation(policy):
            return hierarchy.BOTH if hierarchy.allows_plan_creation(policy) else hierarchy.FORM_ONLY
    return hierarchy.PLAN_ONLY


def check_kind(settings, limit, seats, *, trial=False):
    mode = billing_mode(settings)
    if mode == BillingMode.ALLOCATED_TRAFFIC and not limit:
        raise hierarchy.HierarchyError("unlimited_traffic_forbidden", "Choose a volume service")
    if mode == BillingMode.USER_CREDIT and (limit or trial):
        raise hierarchy.HierarchyError("unlimited_plan_required", "Choose an unlimited service")
    if mode in (BillingMode.USER_CREDIT, BillingMode.USED_TRAFFIC) and not limit and not seats:
        raise hierarchy.HierarchyError("user_limit_required", "Choose a concurrent user limit")


def form_kinds(db, settings, group_id):
    if not settings or not hierarchy.allows_form_creation(settings) or settings.prevent_user_creation:
        return []
    mode = billing_mode(settings)
    if mode == BillingMode.SEAT_CREDIT:
        return []
    if mode in (BillingMode.USED_TRAFFIC, BillingMode.ALLOCATED_TRAFFIC):
        kind = "usage" if mode == BillingMode.USED_TRAFFIC else "allocated"
        if group_billing.rate(db, settings, group_id, kind, required=False) is None:
            return []
    allowed = set(settings.allowed_subscription_modes)
    result = []
    if mode != BillingMode.USER_CREDIT and (not allowed or "limited_traffic_unlimited_devices" in allowed
            or (not settings.all_user_limits and "limited_traffic_limited_devices" in allowed)):
        result.append("volume")
    if (mode in (BillingMode.USED_TRAFFIC, BillingMode.USER_CREDIT)
            and not settings.prevent_unlimited_traffic
            and (not allowed or "unlimited_traffic_limited_devices" in allowed)
            and (settings.all_user_limits or settings.allowed_user_limits)):
        result.append("unlimited")
    return result


def require_plan(db, actor, version, group_id, *, trial=False, renewal=False):
    from app.utils import marzhelp_policy as limits
    if hierarchy.is_owner(db, actor):
        return
    settings = db.get(MarzhelpAdminSettings, actor.id)
    if settings is None or not hierarchy.allows_plan_creation(settings):
        raise hierarchy.HierarchyError("form_only", "Plan access required")
    if trial and not renewal and (billing_mode(settings) != BillingMode.ALLOCATED_TRAFFIC or not settings.trial_quota):
        raise hierarchy.HierarchyError("trial_quota_exhausted", "Trial not available")
    if not renewal and settings.prevent_user_creation:
        raise hierarchy.HierarchyError("creation_forbidden", "User creation is disabled")
    if renewal and (not settings.renewal_enabled or settings.renewal_remaining == 0):
        raise hierarchy.HierarchyError("renewal_disabled", "Renewal unavailable")
    if settings.max_user_duration_days and version.duration_days > settings.max_user_duration_days:
        raise hierarchy.HierarchyError("duration_exceeded", "Duration exceeds account limit")
    check_kind(settings, version.data_limit, version.concurrent_user_limit, trial=trial)
    if billing_mode(settings) == BillingMode.USED_TRAFFIC:
        group_billing.rate(db, settings, group_id, "usage")
    try:
        limits._validate_data_limit(settings, version.data_limit or None)
        limits._validate_concurrent_user_limit(settings, version.concurrent_user_limit)
        limits._validate_subscription_mode(settings, version.data_limit or None, version.concurrent_user_limit)
    except limits.MarzhelpPolicyError as exc:
        raise hierarchy.HierarchyError(exc.code, str(exc)) from exc


def sale_price(db, actor, price):
    settings = db.get(MarzhelpAdminSettings, actor.id)
    if settings and not hierarchy.is_owner(db, actor) and billing_mode(settings) in (
            BillingMode.USED_TRAFFIC, BillingMode.USER_CREDIT):
        return 0
    return price
