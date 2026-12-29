"""Versioned, scoped administrator plans and immutable user assignments."""

from __future__ import annotations

from datetime import datetime, timezone
import time

from sqlalchemy import and_, exists, func, or_, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app import xray
from app.db import crud
from app.db.models import (
    Admin,
    AdminHierarchy,
    AdminPlanCategory,
    AdminPlanCategoryAccess,
    AdminUserPlan,
    AdminUserPlanAccess,
    AdminUserPlanHost,
    AdminUserPlanInbound,
    AdminUserPlanPrice,
    AdminUserPlanVersion,
    MarzhelpAdminSettings,
    Proxy,
    User,
    UserPlanAssignment,
    UserUsageResetLogs,
)
from app.models.admin_hierarchy import (
    PlanCategoryCreate,
    PlanCategoryResponse,
    PlanCategoryUpdate,
    PlanCreate,
    PlanResponse,
    PlanUpdate,
    PlanVersionInput,
    PlanVersionResponse,
)
from app.models.proxy import ProxySettings, ProxyTypes
from app.models.user import UserCreate, UserDataLimitResetStrategy, UserResponse, UserStatus, UserStatusCreate
from app.device_limit.slots import sync_device_slots
from app.utils import admin_billing, admin_hierarchy, marzhelp_policy, money_billing, tariff_catalog
from app.utils.tariff_policy import Operation


def _can_manage_plans(db: Session, actor: Admin) -> bool:
    return admin_hierarchy.is_owner(db, actor)


def effective_categories_query(db: Session, actor: Admin):
    query = db.query(AdminPlanCategory).filter(AdminPlanCategory.archived_at.is_(None))
    if admin_hierarchy.is_owner(db, actor):
        return query
    assigned = exists().where(
        and_(
            AdminPlanCategoryAccess.category_id == AdminPlanCategory.id,
            AdminPlanCategoryAccess.admin_id == actor.id,
        )
    )
    return query.filter(or_(AdminPlanCategory.owner_admin_id == actor.id, assigned))


def category_response(
    db: Session,
    category: AdminPlanCategory,
    plan_count: int | None = None,
) -> PlanCategoryResponse:
    return PlanCategoryResponse(
        id=category.id,
        owner_admin_id=category.owner_admin_id,
        name=category.name,
        description=category.description,
        archived_at=category.archived_at,
        plan_count=plan_count if plan_count is not None else (
            db.query(func.count(AdminUserPlan.id))
            .filter(
                AdminUserPlan.category_id == category.id,
                AdminUserPlan.archived_at.is_(None),
            )
            .scalar()
            or 0
        ),
    )


def category_responses(
    db: Session,
    categories: list[AdminPlanCategory],
) -> list[PlanCategoryResponse]:
    category_ids = [category.id for category in categories]
    counts = (
        dict(
            db.query(AdminUserPlan.category_id, func.count(AdminUserPlan.id))
            .filter(
                AdminUserPlan.category_id.in_(category_ids),
                AdminUserPlan.archived_at.is_(None),
            )
            .group_by(AdminUserPlan.category_id)
            .all()
        )
        if category_ids
        else {}
    )
    return [
        category_response(db, category, int(counts.get(category.id, 0)))
        for category in categories
    ]


def create_category(
    db: Session,
    actor: Admin,
    values: PlanCategoryCreate,
) -> AdminPlanCategory:
    if not _can_manage_plans(db, actor):
        raise admin_hierarchy.HierarchyError("plan_management_forbidden", "Plan management is not enabled")
    category = AdminPlanCategory(
        owner_admin_id=actor.id,
        name=values.name.strip(),
        description=values.description,
    )
    db.add(category)
    db.commit()
    db.refresh(category)
    return category


def update_category(
    db: Session,
    actor: Admin,
    category: AdminPlanCategory,
    values: PlanCategoryUpdate,
) -> AdminPlanCategory:
    if not admin_hierarchy.is_owner(db, actor) and category.owner_admin_id != actor.id:
        raise admin_hierarchy.HierarchyError("category_update_forbidden", "Only category owner can update it")
    if not _can_manage_plans(db, actor):
        raise admin_hierarchy.HierarchyError("plan_management_forbidden", "Plan management is not enabled")
    category.name = values.name.strip()
    category.description = values.description
    db.commit()
    db.refresh(category)
    return category


def archive_category(db: Session, actor: Admin, category: AdminPlanCategory) -> None:
    if not admin_hierarchy.is_owner(db, actor) and category.owner_admin_id != actor.id:
        raise admin_hierarchy.HierarchyError("category_archive_forbidden", "Only category owner can archive it")
    active_plans = db.query(AdminUserPlan.id).filter(
        AdminUserPlan.category_id == category.id,
        AdminUserPlan.archived_at.is_(None),
    ).first()
    if active_plans:
        raise admin_hierarchy.HierarchyError(
            "category_in_use",
            "Archive or move active plans before archiving this category",
        )
    category.archived_at = admin_hierarchy.utc_now_naive()
    db.commit()


def admin_category_ids(db: Session, admin_id: int) -> list[int]:
    return [
        row[0]
        for row in db.query(AdminPlanCategoryAccess.category_id)
        .filter(AdminPlanCategoryAccess.admin_id == admin_id)
        .order_by(AdminPlanCategoryAccess.category_id)
        .all()
    ]


def admin_category_ids_map(db: Session, admin_ids: list[int]) -> dict[int, list[int]]:
    result = {admin_id: [] for admin_id in admin_ids}
    if not admin_ids:
        return result
    for admin_id, category_id in (
        db.query(AdminPlanCategoryAccess.admin_id, AdminPlanCategoryAccess.category_id)
        .filter(AdminPlanCategoryAccess.admin_id.in_(admin_ids))
        .order_by(AdminPlanCategoryAccess.admin_id, AdminPlanCategoryAccess.category_id)
        .all()
    ):
        result[admin_id].append(category_id)
    return result


def replace_admin_categories(
    db: Session,
    *,
    actor: Admin,
    target: Admin,
    category_ids: list[int],
) -> None:
    if not admin_hierarchy.admin_in_scope(db, actor, target.id):
        raise admin_hierarchy.HierarchyError("admin_scope_forbidden", "Administrator is outside actor scope")
    wanted = sorted(set(category_ids))
    available = {
        row[0]
        for row in effective_categories_query(db, actor)
        .with_entities(AdminPlanCategory.id)
        .filter(AdminPlanCategory.id.in_(wanted))
        .all()
    } if wanted else set()
    if available != set(wanted):
        raise admin_hierarchy.HierarchyError(
            "category_access_forbidden",
            "One or more plan categories are unavailable to the assigning administrator",
        )
    db.query(AdminPlanCategoryAccess).filter(
        AdminPlanCategoryAccess.admin_id == target.id
    ).delete(synchronize_session=False)
    db.add_all(
        AdminPlanCategoryAccess(
            category_id=category_id,
            admin_id=target.id,
            assigned_by_admin_id=actor.id,
        )
        for category_id in wanted
    )
    db.flush()


def _validate_category(db: Session, actor: Admin, category_id: int | None) -> None:
    if category_id is None:
        return
    category = effective_categories_query(db, actor).filter(AdminPlanCategory.id == category_id).first()
    if category is None:
        raise admin_hierarchy.HierarchyError("category_access_forbidden", "Plan category is unavailable")


def _validate_version(db: Session, actor: Admin, version: PlanVersionInput) -> None:
    settings = db.get(MarzhelpAdminSettings, actor.id)
    if settings is None:
        raise admin_hierarchy.HierarchyError("policy_missing", "Administrator policy is missing")
    try:
        admin_billing.strategy_for(settings).validate_plan(version.concurrent_user_limit)
    except admin_billing.BillingModeError as exc:
        raise admin_hierarchy.HierarchyError(exc.code, str(exc)) from exc
    if settings.max_user_duration_days and version.duration_days > settings.max_user_duration_days:
        raise admin_hierarchy.HierarchyError("duration_exceeded", "Plan duration exceeds administrator limit")
    if not settings.all_user_limits and version.concurrent_user_limit is not None:
        if version.concurrent_user_limit not in settings.allowed_user_limits:
            raise admin_hierarchy.HierarchyError("user_limit_forbidden", "Plan device limit is not allowed")
    mode = admin_billing.billing_mode(settings)
    available = admin_hierarchy.available_credit(db, settings)
    if mode == admin_billing.BillingMode.SEAT_CREDIT:
        seat_cost = admin_billing.finite_seat_cost(version.concurrent_user_limit)
        if available is not None and seat_cost > available:
            raise admin_hierarchy.HierarchyError(
                "credit_exhausted", "Plan seat cost exceeds available seat credit"
            )
        return
    if mode == admin_billing.BillingMode.USED_TRAFFIC and not admin_hierarchy.is_owner(db, actor):
        raise admin_hierarchy.HierarchyError(
            "plan_for_used_traffic_forbidden",
            "Actual-usage Admins use custom users and cannot create Plans",
        )
    if version.data_limit == 0 and available is not None:
        raise admin_hierarchy.HierarchyError("unlimited_traffic_forbidden", "Finite credit cannot create unlimited plans")
    if available is not None and version.data_limit > available:
        raise admin_hierarchy.HierarchyError("credit_exhausted", "Plan volume exceeds available credit")


def _validate_access_targets(db: Session, actor: Admin, admin_ids: list[int]) -> None:
    existing = {
        row[0] for row in db.query(Admin.id).filter(Admin.id.in_(set(admin_ids))).all()
    } if admin_ids else set()
    if existing != set(admin_ids):
        raise admin_hierarchy.HierarchyError("admin_not_found", "One or more plan access targets do not exist")
    for admin_id in existing:
        if not admin_hierarchy.admin_in_scope(db, actor, admin_id):
            raise admin_hierarchy.HierarchyError("plan_access_scope_forbidden", "Plan access target is outside scope")


def _replace_access(
    db: Session,
    plan: AdminUserPlan,
    admin_ids: list[int],
    include_subtree: bool,
) -> None:
    db.query(AdminUserPlanAccess).filter(AdminUserPlanAccess.plan_id == plan.id).delete(
        synchronize_session=False
    )
    db.add_all(
        AdminUserPlanAccess(
            admin_id=admin_id,
            plan_id=plan.id,
            include_subtree=include_subtree,
        )
        for admin_id in sorted(set(admin_ids))
    )


def _add_version(
    db: Session,
    plan: AdminUserPlan,
    actor: Admin,
    values: PlanVersionInput,
) -> AdminUserPlanVersion:
    number = (
        db.query(func.max(AdminUserPlanVersion.version_number))
        .filter(AdminUserPlanVersion.plan_id == plan.id)
        .scalar()
        or 0
    ) + 1
    version = AdminUserPlanVersion(
        plan_id=plan.id,
        version_number=number,
        price_toman=0 if plan.is_trial else values.price_toman,
        data_limit=values.data_limit,
        duration_days=values.duration_days,
        concurrent_user_limit=values.concurrent_user_limit,
        reset_strategy=values.reset_strategy,
        renewal_volume_strategy=values.renewal_volume_strategy,
        renewal_time_strategy=values.renewal_time_strategy,
        created_by_admin_id=actor.id,
    )
    db.add(version)
    db.flush()
    plan.current_version_id = version.id
    return version


def create_plan(db: Session, actor: Admin, values: PlanCreate) -> AdminUserPlan:
    if not _can_manage_plans(db, actor):
        raise admin_hierarchy.HierarchyError("plan_management_forbidden", "Plan management is not enabled")
    if tariff_catalog.catalog_enabled(db, actor.id):
        raise admin_hierarchy.HierarchyError("tariff_catalog_managed", "Use the shared Plan and Tariff catalog")
    _validate_version(db, actor, values.version)
    _validate_category(db, actor, values.category_id)
    _validate_access_targets(db, actor, values.allowed_admin_ids)
    if values.is_trial and not admin_hierarchy.is_owner(db, actor):
        raise admin_hierarchy.HierarchyError(
            "trial_plan_owner_required", "Only Owner can create Trial plans"
        )
    plan = AdminUserPlan(
        owner_admin_id=actor.id,
        category_id=values.category_id,
        name=values.name.strip(),
        description=values.description,
        is_trial=values.is_trial,
    )
    try:
        db.add(plan)
        db.flush()
        _add_version(db, plan, actor, values.version)
        _replace_access(db, plan, values.allowed_admin_ids, values.include_subtree)
        db.commit()
        db.refresh(plan)
        return plan
    except Exception:
        db.rollback()
        raise


def update_plan(db: Session, actor: Admin, plan: AdminUserPlan, values: PlanUpdate) -> AdminUserPlan:
    if not admin_hierarchy.is_owner(db, actor) and plan.owner_admin_id != actor.id:
        raise admin_hierarchy.HierarchyError("plan_update_forbidden", "Only plan owner can update this plan")
    if not _can_manage_plans(db, actor):
        raise admin_hierarchy.HierarchyError("plan_management_forbidden", "Plan management is not enabled")
    if tariff_catalog.catalog_enabled(db, actor.id):
        raise admin_hierarchy.HierarchyError("tariff_catalog_managed", "Use the shared Plan and Tariff catalog")
    _validate_version(db, actor, values.version)
    _validate_category(db, actor, values.category_id)
    _validate_access_targets(db, actor, values.allowed_admin_ids)
    plan = db.query(AdminUserPlan).filter(AdminUserPlan.id == plan.id).with_for_update().one()
    plan.description = values.description
    plan.category_id = values.category_id
    _add_version(db, plan, actor, values.version)
    _replace_access(db, plan, values.allowed_admin_ids, values.include_subtree)
    db.commit()
    db.refresh(plan)
    return plan


def effective_plans_query(db: Session, actor: Admin):
    query = db.query(AdminUserPlan).filter(AdminUserPlan.archived_at.is_(None))
    if admin_hierarchy.is_owner(db, actor):
        return query
    settings = db.get(MarzhelpAdminSettings, actor.id)
    if (
        settings is not None
        and settings.money_billing_enabled
        and admin_billing.billing_mode(settings) in money_billing.PRICED_PLAN_MODES
        and not db.query(AdminPlanCategoryAccess).filter_by(admin_id=actor.id).first()
    ):
        # Legacy open sale applies only to offers without category or grants.
        public = and_(settings.access_group_ids is None, AdminUserPlan.category_id.is_(None), ~exists().where(
            AdminUserPlanAccess.plan_id == AdminUserPlan.id))
    else:
        public = False
    direct = exists().where(
        and_(
            AdminUserPlanAccess.plan_id == AdminUserPlan.id,
            AdminUserPlanAccess.admin_id == actor.id,
        )
    )
    inherited = exists().where(
        and_(
            AdminUserPlanAccess.plan_id == AdminUserPlan.id,
            AdminUserPlanAccess.include_subtree.is_(True),
            exists().where(
                and_(
                    AdminHierarchy.ancestor_id == AdminUserPlanAccess.admin_id,
                    AdminHierarchy.descendant_id == actor.id,
                )
            ),
        )
    )
    category_access = exists().where(
        and_(
            AdminPlanCategoryAccess.category_id == AdminUserPlan.category_id,
            AdminPlanCategoryAccess.admin_id == actor.id,
        )
    )
    query = query.filter(
        or_(AdminUserPlan.owner_admin_id == actor.id, category_access, direct, inherited, public)
    )
    return query


def assignable_offers(db, actor):
    from app.db.tariff_models import PlanTariff
    from app.utils import tariff_catalog
    from app.utils.tariff_policy import Operation

    plans = effective_plans_query(db, actor).all()
    visible = {p.id for operation in (Operation.CREATE, Operation.RENEW)
               for p in tariff_catalog.eligible_plans(db, actor, plans, group_id=None, operation=operation)}
    return (db.query(AdminUserPlan, PlanTariff, AdminUserPlanVersion)
            .join(PlanTariff, PlanTariff.id == AdminUserPlan.id)
            .join(AdminUserPlanVersion, AdminUserPlanVersion.id == AdminUserPlan.current_version_id)
            .filter(AdminUserPlan.id.in_(visible)).order_by(AdminUserPlan.id).all())


def grant_default_offers(db, actor, target, settings):
    from app.utils import access_groups
    groups = {g.id for g in access_groups.list_groups(db, target)}
    ids = [p.id for p, tariff, version in assignable_offers(db, actor)
           if tariff.access_group_id in groups and (version.data_limit or version.concurrent_user_limit)]
    replace_sale_selection(db, actor, target, settings, ids)


def replace_sale_selection(db, actor, target, settings, ids):
    """Replace category grants with exact offer grants only on explicit selection."""
    if actor.id == target.id or not admin_hierarchy.admin_in_scope(db, actor, target.id):
        raise admin_hierarchy.HierarchyError("admin_scope_forbidden", "Cannot change own plan grants")
    from app.utils import access_groups, sales_policy
    groups = {g.id for g in access_groups.list_groups(db, target)}
    offered = {p.id: (p, t, v) for p,t,v in assignable_offers(db, actor)}
    wanted = set(ids)
    if not wanted.issubset(offered):
        raise admin_hierarchy.HierarchyError("plan_access_forbidden", "Offer outside manager scope")
    for key in wanted:
        p, tariff, version = offered[key]
        if tariff.access_group_id not in groups:
            raise admin_hierarchy.HierarchyError("access_group_forbidden", "Group is not assigned")
        sales_policy.check_kind(settings, version.data_limit, version.concurrent_user_limit, trial=p.is_trial)
    grants = db.query(AdminUserPlanAccess).filter_by(admin_id=target.id).with_for_update().all()
    existing = {g.plan_id for g in grants}
    if not existing.issubset(offered) and not admin_hierarchy.is_owner(db, actor):
        raise admin_hierarchy.HierarchyError("plan_access_forbidden", "Other grants require owner review")
    for grant in grants:
        if grant.plan_id in offered and grant.plan_id not in wanted:
            if grant.include_subtree:
                raise admin_hierarchy.HierarchyError("subtree_grant", "Shared grant requires separate review")
            db.delete(grant)
    replace_admin_categories(db, actor=actor, target=target, category_ids=[])
    db.add_all(AdminUserPlanAccess(admin_id=target.id, plan_id=i, include_subtree=False)
               for i in wanted - existing)
    db.flush()
    effective = {p.id for p in effective_plans_query(db,target).filter(AdminUserPlan.id.in_(offered)).all()
                 if offered[p.id][1].access_group_id in groups}
    if effective != wanted:
        raise admin_hierarchy.HierarchyError("inherited_plan_access", "An inherited or public offer requires owner review")


def can_use_plan(db: Session, actor: Admin, plan_id: int) -> bool:
    return bool(effective_plans_query(db, actor).filter(AdminUserPlan.id == plan_id).first())


def plan_responses(
    db: Session,
    plans: list[AdminUserPlan],
    actor: Admin | None = None,
) -> list[PlanResponse]:
    if not plans:
        return []
    version_ids = [plan.current_version_id for plan in plans if plan.current_version_id]
    versions = {
        version.id: version
        for version in db.query(AdminUserPlanVersion)
        .filter(AdminUserPlanVersion.id.in_(version_ids))
        .all()
    }
    inbounds_by_version = {version_id: [] for version_id in version_ids}
    for version_id, inbound_tag in (
        db.query(AdminUserPlanInbound.version_id, AdminUserPlanInbound.inbound_tag)
        .filter(AdminUserPlanInbound.version_id.in_(version_ids))
        .order_by(AdminUserPlanInbound.version_id, AdminUserPlanInbound.inbound_tag)
        .all()
    ):
        inbounds_by_version[version_id].append(inbound_tag)
    hosts_by_version = {
        version_id: {tag: [] for tag in inbounds_by_version.get(version_id, [])}
        for version_id in version_ids
    }
    for version_id, inbound_tag, host_id in (
        db.query(
            AdminUserPlanHost.version_id,
            AdminUserPlanHost.inbound_tag,
            AdminUserPlanHost.host_id,
        )
        .filter(AdminUserPlanHost.version_id.in_(version_ids))
        .order_by(
            AdminUserPlanHost.version_id,
            AdminUserPlanHost.inbound_tag,
            AdminUserPlanHost.host_id,
        )
        .all()
    ):
        hosts_by_version[version_id].setdefault(inbound_tag, []).append(host_id)
    plan_ids = [plan.id for plan in plans]
    actor_is_owner = bool(actor is not None and admin_hierarchy.is_owner(db, actor))
    actor_prices = {
        row.plan_id: int(row.price_toman)
        for row in db.query(AdminUserPlanPrice)
        .filter(
            AdminUserPlanPrice.admin_id == actor.id,
            AdminUserPlanPrice.plan_id.in_(plan_ids),
        )
        .all()
    } if actor is not None and not actor_is_owner else {}
    access_by_plan = {plan_id: [] for plan_id in plan_ids}
    for row in (
        db.query(AdminUserPlanAccess)
        .filter(AdminUserPlanAccess.plan_id.in_(plan_ids))
        .order_by(AdminUserPlanAccess.plan_id, AdminUserPlanAccess.admin_id)
        .all()
    ):
        access_by_plan[row.plan_id].append(row)

    responses = []
    for plan in plans:
        version = versions.get(plan.current_version_id)
        if version is None:
            raise admin_hierarchy.HierarchyError(
                "plan_version_missing", "Plan current version is missing"
            )
        inbounds = inbounds_by_version.get(version.id, [])
        access = access_by_plan.get(plan.id, [])
        responses.append(
            PlanResponse(
                id=plan.id,
                owner_admin_id=plan.owner_admin_id,
                name=plan.name,
                description=plan.description,
                category_id=plan.category_id,
                category_name=plan.category.name if plan.category is not None else None,
                current_version_id=version.id,
                version_number=version.version_number,
                archived_at=plan.archived_at,
                version=PlanVersionResponse(
                    price_toman=int(version.price_toman or 0),
                    data_limit=version.data_limit,
                    duration_days=version.duration_days,
                    concurrent_user_limit=version.concurrent_user_limit,
                    reset_strategy=version.reset_strategy,
                    renewal_volume_strategy=version.renewal_volume_strategy,
                    renewal_time_strategy=version.renewal_time_strategy,
                    inbounds=inbounds,
                    hosts=hosts_by_version.get(version.id, {}),
                ),
                allowed_admin_ids=[row.admin_id for row in access],
                include_subtree=any(row.include_subtree for row in access),
                is_trial=bool(plan.is_trial),
                effective_price_toman=(
                    0
                    if plan.is_trial
                    else actor_prices.get(plan.id, int(version.price_toman or 0))
                ),
                base_price_toman=(
                    int(version.price_toman or 0)
                    if actor_is_owner
                    else None
                ),
            )
        )
    return responses


def plan_response(db: Session, plan: AdminUserPlan, actor: Admin | None = None) -> PlanResponse:
    return plan_responses(db, [plan], actor=actor)[0]


def _plan_user_payload(
    version: AdminUserPlanVersion,
    username: str,
    status,
    note,
    inbound_tags: set[str],
):
    inbounds: dict[ProxyTypes, list[str]] = {}
    for tag in sorted(inbound_tags):
        protocol = xray.config.inbounds_by_tag[tag]["protocol"]
        proxy_type = ProxyTypes(protocol)
        inbounds.setdefault(proxy_type, []).append(tag)
    proxies = {proxy_type: {} for proxy_type in inbounds}
    # Keep accepting the legacy status argument for sales API compatibility.
    # A new plan entitlement always starts on first recorded connection traffic.
    return UserCreate(
        username=username,
        status=UserStatusCreate.on_hold,
        proxies=proxies,
        inbounds=inbounds,
        data_limit=version.data_limit,
        concurrent_user_limit=version.concurrent_user_limit,
        data_limit_reset_strategy=UserDataLimitResetStrategy(version.reset_strategy),
        expire=None,
        on_hold_expire_duration=version.duration_days * 86400,
        on_hold_timeout=None,
        note=note,
    )


def _apply_network_to_user(
    db: Session,
    user: User,
    inbound_tags: set[str],
) -> None:
    desired: dict[ProxyTypes, list[str]] = {}
    for tag in sorted(inbound_tags):
        proxy_type = ProxyTypes(xray.config.inbounds_by_tag[tag]["protocol"])
        desired.setdefault(proxy_type, []).append(tag)

    existing = {ProxyTypes(proxy.type): proxy for proxy in list(user.proxies)}
    for proxy_type, tags in desired.items():
        proxy = existing.pop(proxy_type, None)
        if proxy is None:
            settings = ProxySettings.from_dict(proxy_type, {})
            proxy = Proxy(type=proxy_type, settings=settings.dict(no_obj=True))
            user.proxies.append(proxy)
        allowed = set(tags)
        proxy.excluded_inbounds = [
            crud.get_or_create_inbound(db, inbound["tag"])
            for inbound in xray.config.inbounds_by_protocol.get(proxy_type, [])
            if inbound["tag"] not in allowed
        ]
    for proxy in existing.values():
        user.proxies.remove(proxy)


def subscription_host_scope(db: Session, user: User) -> dict[str, set[int]] | None:
    if user.access_group_id is not None:
        from app.utils import access_groups

        return access_groups.host_scope(db, user)
    assignment = (
        db.query(UserPlanAssignment)
        .filter(UserPlanAssignment.user_id == user.id)
        .order_by(UserPlanAssignment.created_at.desc(), UserPlanAssignment.id.desc())
        .first()
    )
    if assignment is None:
        return None
    return {}


def subscription_host_scopes(
    db: Session, users: list[User]
) -> dict[int, dict[str, set[int]] | None]:
    """Resolve Access Group Host scopes for a bounded User page without N+1 queries."""
    if not users:
        return {}
    from app.utils import access_groups

    result = access_groups.host_scopes(db, users)
    without_group = [user.id for user in users if user.access_group_id is None]
    if not without_group:
        return result
    assigned_user_ids = {
        row[0]
        for row in db.query(UserPlanAssignment.user_id)
        .filter(UserPlanAssignment.user_id.in_(without_group))
        .distinct()
        .all()
    }
    for user_id in assigned_user_ids:
        result[user_id] = {}
    return result


def usage_is_visible(db: Session, actor: Admin | None) -> bool:
    if actor is None or admin_hierarchy.is_owner(db, actor):
        return True
    settings = db.get(MarzhelpAdminSettings, actor.id)
    return bool(
        settings is None
        or admin_billing.billing_mode(settings)
        not in {admin_billing.BillingMode.SEAT_CREDIT, admin_billing.BillingMode.USER_CREDIT}
    )


def _redact_usage(response: UserResponse, visible: bool) -> UserResponse:
    if not visible:
        response.used_traffic = None
        response.lifetime_used_traffic = None
        response.reset_history = []
    return response


def _reset_candidates(db, users, actor, policies):
    """Batch UI permissions for an already scoped page. Writes recheck under lock."""
    if actor is None or not users:
        return set()
    owner = admin_hierarchy.is_owner(db, actor)
    allowed = {aid for aid, policy in policies.items() if policy and policy.billing_mode == "USED_TRAFFIC"
               and (owner or not policy.prevent_user_reset)}
    if not allowed:
        return set()
    if not owner and admin_hierarchy.hierarchy_enabled(db):
        manager = db.get(MarzhelpAdminSettings, actor.id)
        if not manager or manager.prevent_user_reset:
            return set()
        blocked = (db.query(AdminHierarchy.descendant_id)
                   .join(MarzhelpAdminSettings, MarzhelpAdminSettings.admin_id == AdminHierarchy.ancestor_id)
                   .filter(AdminHierarchy.descendant_id.in_(allowed),
                           AdminHierarchy.ancestor_id != admin_hierarchy.owner_id(db),
                           MarzhelpAdminSettings.prevent_user_reset.is_(True)))
        allowed.difference_update(aid for aid, in blocked)
    ids = {u.id for u in users if u.admin_id in allowed and u.data_limit and u.next_plan is None}
    if not ids:
        return set()
    latest = (db.query(func.max(UserPlanAssignment.id))
              .filter(UserPlanAssignment.user_id.in_(ids), UserPlanAssignment.operation_type != "reserve")
              .group_by(UserPlanAssignment.user_id))
    trials = db.query(UserPlanAssignment.user_id).filter(
        UserPlanAssignment.id.in_(latest), UserPlanAssignment.is_trial.is_(True))
    return ids.difference(uid for uid, in trials)


def scoped_user_response(
    db: Session, user: User, *, actor: Admin | None = None
) -> UserResponse:
    response = UserResponse.model_validate(
        user,
        context={"host_scope": subscription_host_scope(db, user)},
    )
    if actor is not None and user.admin_id is not None:
        settings = db.get(MarzhelpAdminSettings, user.admin_id)
        response.owner_billing_mode = settings.billing_mode if settings else None
        response.manual_refund_enabled = bool(settings and settings.manual_refund_enabled)
        response.can_reset_usage = user.id in _reset_candidates(db, [user], actor, {user.admin_id: settings})
    return _redact_usage(response, usage_is_visible(db, actor))


def scoped_user_responses(
    db: Session, users: list[User], *, actor: Admin | None = None
) -> list[UserResponse]:
    scopes = subscription_host_scopes(db, users)
    visible = usage_is_visible(db, actor)
    modes = {s.admin_id: s for s in db.query(MarzhelpAdminSettings).filter(
        MarzhelpAdminSettings.admin_id.in_({u.admin_id for u in users if u.admin_id is not None})
    ).all()} if actor is not None and users else {}
    resettable = _reset_candidates(db, users, actor, modes)
    responses = []
    for user in users:
        response = UserResponse.model_validate(user, context={"host_scope": scopes[user.id]})
        settings = modes.get(user.admin_id)
        response.owner_billing_mode = settings.billing_mode if settings else None
        response.manual_refund_enabled = bool(settings and settings.manual_refund_enabled)
        response.can_reset_usage = user.id in resettable
        responses.append(_redact_usage(response, visible))
    return responses


def _assignment_replay(
    db: Session,
    *,
    actor: Admin,
    plan_id: int,
    username: str,
    operation_type: str,
    idempotency_key: str,
    current_read: bool = False,
) -> tuple[User, UserPlanAssignment] | None:
    query = db.query(UserPlanAssignment).filter(
        UserPlanAssignment.idempotency_key == idempotency_key
    )
    if current_read:
        # MySQL REPEATABLE READ keeps an older snapshot for ordinary SELECTs,
        # even after another transaction commits and the user lock is acquired.
        # Read the committed assignment before evaluating wallet/renewal limits.
        query = query.with_for_update().populate_existing()
    assignment = query.one_or_none()
    if assignment is None:
        return None
    user = db.get(User, assignment.user_id)
    if (
        user is None
        or assignment.actor_admin_id != actor.id
        or assignment.plan_id != plan_id
        or assignment.operation_type != operation_type
        or user.username != username
    ):
        raise admin_hierarchy.HierarchyError(
            "idempotency_conflict",
            "Idempotency key belongs to another plan operation",
        )
    if not admin_hierarchy.can_access_user(db, actor, user):
        raise admin_hierarchy.HierarchyError(
            "user_scope_forbidden",
            "The prior plan operation is outside actor scope",
        )
    return user, assignment


def require_renewal_slot(db: Session, user: User) -> None:
    """Caller holds the user lock. Replays must be resolved first."""
    if user.next_plan is not None:
        raise admin_hierarchy.HierarchyError("tariff_reservation_pending", "Resolve the reservation first")
    if user.online_at or user.used_traffic or user.expire or money_billing.usage_total(db, user):
        return
    previous = db.query(UserPlanAssignment.id).filter_by(
        user_id=user.id, operation_type="renew"
    ).with_for_update().first()
    if previous:
        raise admin_hierarchy.HierarchyError("waiting_renewal_limit", "Already renewed before first use")


def _confirm_plan_quote(db, buyer, plan, version, expected_version, expected_price):
    if expected_version is None and expected_price is None:
        return
    from app.utils import sales_policy
    current = db.query(AdminUserPlan.current_version_id).filter_by(id=plan.id).with_for_update().scalar()
    override = db.query(AdminUserPlanPrice).filter_by(
        admin_id=buyer.id, plan_id=plan.id
    ).with_for_update().populate_existing().one_or_none()
    amount = 0 if plan.is_trial else int(override.price_toman if override else version.price_toman or 0)
    price = sales_policy.sale_price(db, buyer, amount, data_limit=version.data_limit)
    if (current != version.id or (expected_version is not None and current != expected_version)
            or (expected_price is not None and price != expected_price)):
        raise admin_hierarchy.HierarchyError("tariff_quote_conflict", "Plan changed, confirm again")


def create_user_from_plan(
    db: Session,
    *,
    actor: Admin,
    plan_id: int,
    username: str,
    status: str,
    note: str | None,
    idempotency_key: str,
    expected_version_id: int | None = None,
    expected_price_toman: int | None = None,
    access_group_id: int | None = None,
    target: Admin | None = None,
    waive_purchase: bool = False,
    audit_request=None,
) -> tuple[User, UserPlanAssignment, bool]:
    beneficiary = target or actor
    delegated = beneficiary.id != actor.id
    if delegated or waive_purchase:
        if not delegated or not admin_hierarchy.hierarchy_enabled(db) or not admin_hierarchy.is_owner(db, actor):
            raise admin_hierarchy.HierarchyError("owner_only", "Only Owner can provision for another administrator")
    username = marzhelp_policy.customer_username(db, beneficiary, username)
    def find_replay():
        replay = _assignment_replay(db, actor=actor, plan_id=plan_id, username=username,
                                    operation_type="create", idempotency_key=idempotency_key)
        if replay:
            tariff_catalog.require_replay_group(db, replay[1], access_group_id)
        if replay and delegated:
            from app.db.models import AdminAuditLog
            rows = db.query(AdminAuditLog).filter_by(admin_id=actor.id, action="user.create_from_plan", target_id=str(replay[0].id)).all()
            details = next((row.details for row in rows if isinstance(row.details, dict) and row.details.get("idempotency_key") == idempotency_key), None)
            if not details or details.get("owner_admin_id") != beneficiary.id or details.get("waive_purchase") != waive_purchase:
                raise admin_hierarchy.HierarchyError("idempotency_conflict", "Purchase mode or destination differs from the original operation")
        return replay

    replay = find_replay()
    if replay:
        return replay[0], replay[1], False
    if not can_use_plan(db, beneficiary, plan_id):
        raise admin_hierarchy.HierarchyError("plan_access_forbidden", "Plan is unavailable in this scope")
    settings = db.get(MarzhelpAdminSettings, beneficiary.id)
    if settings and settings.user_creation_mode_id not in (1, 2):
        if settings.user_creation_mode_id != admin_hierarchy.USER_CREATION_MODE_IDS[admin_hierarchy.BOTH]:
            raise admin_hierarchy.HierarchyError("invalid_creation_mode", "Unknown user creation mode")
    if not admin_hierarchy.is_owner(db, beneficiary) and not admin_hierarchy.allows_plan_creation(settings):
        raise admin_hierarchy.HierarchyError("form_only", "This administrator can create users only with Form")
    plan = db.get(AdminUserPlan, plan_id)
    version = db.get(AdminUserPlanVersion, plan.current_version_id)
    if settings is None:
        raise admin_hierarchy.HierarchyError("policy_missing", "Administrator policy is missing")
    if access_group_id is None:
        raise admin_hierarchy.HierarchyError(
            "access_group_required",
            "Select an active Access Group before creating a User from a Plan",
        )
    from app.utils import access_groups

    group_inbounds, _, _ = access_groups.validated_scope(db, access_group_id, beneficiary.id)
    offer = tariff_catalog.resolve_offer(db, plan=plan, group_id=access_group_id,
                                         operation=Operation.CREATE)
    if offer is not None:
        plan, version = offer.legacy_plan, offer.legacy_version
    from app.utils import sales_policy
    _confirm_plan_quote(db, beneficiary, plan, version, expected_version_id, expected_price_toman)
    sales_policy.require_plan(db, beneficiary, version, access_group_id, trial=plan.is_trial)
    if plan.is_trial:
        replay = find_replay()
        if replay:
            return replay[0], replay[1], False
        from app.utils import trials
        trials.consume_quota(db, beneficiary, settings)
    payload = _plan_user_payload(version, username, status, note, group_inbounds)
    try:
        user = crud.create_user(
            db,
            payload,
            admin=beneficiary,
            commit=False,
            apply_namespace=False,
            trial=bool(plan.is_trial),
        )
        access_groups.apply_to_user(db, user, access_group_id)
        assignment = UserPlanAssignment(
            user_id=user.id,
            plan_id=plan.id,
            version_id=version.id,
            actor_admin_id=actor.id,
            operation_type="create",
            is_trial=bool(plan.is_trial),
            idempotency_key=idempotency_key,
        )
        db.add(assignment)
        db.flush()
        from app.utils import group_billing, owner_pricing
        if version.data_limit and settings.billing_mode == "USED_TRAFFIC":
            user.duration_multiplier_basis_points = owner_pricing.duration_multiplier_basis_points(version.duration_days)
        billing = group_billing.plan_event(db, beneficiary, version, access_group_id, "create", idempotency_key, user.id, trial=plan.is_trial)
        if not waive_purchase and billing is None:
            billing = money_billing.charge_plan_purchase(
                db,
                buyer=beneficiary,
                actor=actor,
                plan=plan,
                version=version,
                operation_type="create",
                idempotency_key=idempotency_key,
                user_id=user.id,
            )
        tariff_catalog.record_purchase(db, offer=offer, assignment=assignment,
                                       buyer=beneficiary, billing=billing, waived=waive_purchase)
        if delegated:
            from app.utils.audit import AuditLogService
            AuditLogService.log(db, actor, "user.create_from_plan", "user",
                f"Owner {actor.username} created user {user.username} for {beneficiary.username}",
                target_id=user.id, target_name=user.username,
                details={"plan_id": plan_id, "idempotency_key": idempotency_key,
                         "owner_admin_id": beneficiary.id, "waive_purchase": waive_purchase},
                request=audit_request, commit=False)
        db.commit()
        db.refresh(user)
        db.refresh(assignment)
        return user, assignment, True
    except IntegrityError:
        db.rollback()
        replay = find_replay()
        if replay:
            return replay[0], replay[1], False
        raise


def renew_user_from_plan(
    db: Session,
    *,
    actor: Admin,
    user: User,
    plan_id: int,
    idempotency_key: str,
    expected_version_id: int | None = None,
    expected_price_toman: int | None = None,
    access_group_id: int | None = None,
) -> tuple[User, UserPlanAssignment, bool]:
    """Retry a rolled-back MySQL deadlock with the original operation identity."""
    actor_id, user_id = actor.id, user.id
    for attempt in range(3):
        try:
            return _renew_user_from_plan_once(
                db, actor=db.get(Admin, actor_id), user=db.get(User, user_id),
                plan_id=plan_id, idempotency_key=idempotency_key,
                expected_version_id=expected_version_id, expected_price_toman=expected_price_toman,
                access_group_id=access_group_id,
            )
        except OperationalError as exc:
            db.rollback()
            mysql_code = getattr(getattr(exc, "orig", None), "args", [None])[0]
            if mysql_code != 1213 or attempt == 2:
                raise
            time.sleep(0.02 * (attempt + 1))
    raise AssertionError("unreachable")


def _renew_user_from_plan_once(
    db: Session,
    *,
    actor: Admin,
    user: User,
    plan_id: int,
    idempotency_key: str,
    expected_version_id: int | None = None,
    expected_price_toman: int | None = None,
    access_group_id: int | None = None,
) -> tuple[User, UserPlanAssignment, bool]:
    replay = _assignment_replay(
        db,
        actor=actor,
        plan_id=plan_id,
        username=user.username,
        operation_type="renew",
        idempotency_key=idempotency_key,
    )
    if replay:
        tariff_catalog.require_replay_group(db, replay[1], access_group_id)
        return replay[0], replay[1], False
    user = (
        db.query(User)
        .filter(User.id == user.id)
        .with_for_update()
        .populate_existing()
        .one()
    )
    replay = _assignment_replay(
        db,
        actor=actor,
        plan_id=plan_id,
        username=user.username,
        operation_type="renew",
        idempotency_key=idempotency_key,
        current_read=True,
    )
    if replay:
        tariff_catalog.require_replay_group(db, replay[1], access_group_id)
        return replay[0], replay[1], False
    from app.utils import tariff_reservation
    tariff_reservation.require_no_pending(db, user.id)
    require_renewal_slot(db, user)
    requested_access_group_id = access_group_id
    if access_group_id is None:
        access_group_id = user.access_group_id
    if access_group_id is None:
        raise admin_hierarchy.HierarchyError(
            "access_group_required",
            "User has no active Access Group; assign one before renewal",
        )
    change_access_group = (
        requested_access_group_id is not None
        and requested_access_group_id != user.access_group_id
    )
    plan = db.get(AdminUserPlan, plan_id)
    from app.utils.financial_controls import require_spending
    require_spending(db, actor.id, allow_unfunded=bool(plan and plan.is_trial))
    require_spending(db, user.admin_id, allow_unfunded=bool(plan and plan.is_trial))
    admin_hierarchy.require_active_account(db, actor)
    owner_account = db.get(Admin, user.admin_id)
    if owner_account is not None:
        admin_hierarchy.require_active_account(db, owner_account)
    marzhelp_policy.validate_no_active_penalty(user)
    if not admin_hierarchy.can_access_user(db, actor, user):
        raise admin_hierarchy.HierarchyError("user_scope_forbidden", "User is outside actor scope")
    if not can_use_plan(db, actor, plan_id):
        raise admin_hierarchy.HierarchyError("plan_access_forbidden", "Plan is unavailable in this scope")
    plan = db.get(AdminUserPlan, plan_id)
    if plan.archived_at is not None:
        raise admin_hierarchy.HierarchyError("plan_archived", "Archived plan cannot be renewed")
    from app.utils import access_groups

    access_groups.validated_scope(db, access_group_id, user.admin_id)
    if actor.id != user.admin_id and not admin_hierarchy.is_owner(db, actor):
        access_groups.validated_scope(db, access_group_id, actor.id)
    offer = tariff_catalog.resolve_offer(db, plan=plan, group_id=access_group_id,
                                         operation=Operation.RENEW)
    if offer is not None:
        if owner_account is None or not can_use_plan(db, owner_account, plan_id):
            raise admin_hierarchy.HierarchyError("plan_access_forbidden", "Plan unavailable to the user owner")
        plan = offer.legacy_plan
        if change_access_group:
            tariff_catalog.require_renewal_group_transfer(
                db, actor=actor, buyer=owner_account, user=user, destination=offer)

    if plan.is_trial:
        raise admin_hierarchy.HierarchyError("trial_renewal_forbidden", "Choose a commercial plan")
    from app.utils import trials
    previous_trial = trials.active_trial(db, user.id)
    version = db.get(AdminUserPlanVersion, plan.current_version_id)
    settings = (
        db.query(MarzhelpAdminSettings)
        .filter(MarzhelpAdminSettings.admin_id == user.admin_id)
        .with_for_update()
        .populate_existing()
        .one()
    )
    mode = admin_billing.billing_mode(settings)
    from app.utils import sales_policy
    _confirm_plan_quote(db, owner_account, plan, version, expected_version_id, expected_price_toman)
    sales_policy.require_plan(db, db.get(Admin, user.admin_id), version, access_group_id, trial=plan.is_trial, renewal=True)
    try:
        admin_billing.strategy_for(settings).validate_plan(version.concurrent_user_limit)
    except admin_billing.BillingModeError as exc:
        raise admin_hierarchy.HierarchyError(exc.code, str(exc)) from exc
    if settings.max_user_duration_days and version.duration_days > settings.max_user_duration_days:
        raise admin_hierarchy.HierarchyError("duration_exceeded", "Plan duration exceeds user owner limit")
    if (
        not settings.all_user_limits
        and version.concurrent_user_limit is not None
        and version.concurrent_user_limit not in settings.allowed_user_limits
    ):
        raise admin_hierarchy.HierarchyError("user_limit_forbidden", "Plan device limit is not allowed")
    available = admin_hierarchy.available_credit(db, settings)
    seat_cost = 0
    if mode == admin_billing.BillingMode.SEAT_CREDIT:
        seat_cost = admin_billing.finite_seat_cost(version.concurrent_user_limit)
        if available is not None and seat_cost > available:
            raise admin_hierarchy.HierarchyError(
                "credit_exhausted",
                "Renewal Seat cost exceeds available Seat Credit",
            )
    elif mode not in (admin_billing.BillingMode.USED_TRAFFIC, admin_billing.BillingMode.USER_CREDIT):
        if version.data_limit == 0 and available is not None:
            raise admin_hierarchy.HierarchyError("unlimited_traffic_forbidden", "Finite credit cannot renew unlimited")
        if available is not None and version.data_limit > available:
            raise admin_hierarchy.HierarchyError("credit_exhausted", "Renewal exceeds available credit")
    else:
        marzhelp_policy._validate_traffic_credit(db, settings)

    was_waiting = not user.expire and (user.status == UserStatus.on_hold or (user.status == UserStatus.disabled and user.on_hold_expire_duration is not None))
    first_use = user.online_at if was_waiting and user.online_at and user.online_at >= (user.last_status_change or user.created_at) else None
    if was_waiting and (first_use is not None or int(user.used_traffic or 0) > 0):
        first_use = first_use or datetime.now(timezone.utc).replace(tzinfo=None)
        user.expire = int(first_use.replace(tzinfo=timezone.utc).timestamp()) + int(user.on_hold_expire_duration or 0)
    waiting_for_activation = was_waiting and not user.expire
    pending_duration = (
        int(user.on_hold_expire_duration or 0) + version.duration_days * 86400
        if waiting_for_activation else None
    )
    if waiting_for_activation:
        marzhelp_policy._validate_expiration(settings, None, pending_duration)
    user.form_duration_days = None
    from app.utils import group_billing, owner_pricing
    user.duration_multiplier_basis_points = owner_pricing.duration_multiplier_basis_points(version.duration_days) if version.data_limit and settings.billing_mode == "USED_TRAFFIC" else 10000
    if user.used_traffic:
        db.add(UserUsageResetLogs(user_id=user.id, used_traffic_at_reset=user.used_traffic))
    user.used_traffic = 0
    user.allocated_usage_baseline = money_billing.usage_total(db, user)
    user.data_limit = version.data_limit or None
    user.status = UserStatus.on_hold if waiting_for_activation else UserStatus.active
    user.concurrent_user_limit = version.concurrent_user_limit
    user.data_limit_reset_strategy = UserDataLimitResetStrategy(version.reset_strategy)
    if change_access_group:
        access_groups.apply_to_user(db, user, access_group_id)
    sync_device_slots(db, user)
    now_ts = int(datetime.now(timezone.utc).timestamp())
    if waiting_for_activation:
        user.expire = None
        user.on_hold_expire_duration = pending_duration
    else:
        user.expire = max(now_ts, int(user.expire or 0)) + version.duration_days * 86400
        user.on_hold_expire_duration = None
    user.on_hold_timeout = None
    if mode == admin_billing.BillingMode.ALLOCATED_TRAFFIC:
        marzhelp_policy._validate_traffic_credit(
            db,
            settings,
            allocated_charge=int(version.data_limit or 0),
            unlimited_requested=version.data_limit == 0,
        )
    elif (
        mode == admin_billing.BillingMode.LEGACY_COMPAT
        and (settings.calculate_volume or "used_traffic") == "created_traffic"
    ):
        settings.used_traffic = int(settings.used_traffic or 0) + int(version.data_limit or 0)
    marzhelp_policy.record_lifetime_created(settings, version.data_limit)
    settings.renewals_used = int(settings.renewals_used or 0) + 1
    if mode == admin_billing.BillingMode.SEAT_CREDIT:
        marzhelp_policy.consume_seat_renewal(
            db,
            settings,
            user=user,
            seat_cost=seat_cost,
            idempotency_key=idempotency_key,
            plan_id=plan.id,
            version_id=version.id,
        )
    assignment = UserPlanAssignment(
        user_id=user.id,
        plan_id=plan.id,
        version_id=version.id,
        actor_admin_id=actor.id,
        operation_type="renew",
        is_trial=bool(plan.is_trial),
        idempotency_key=idempotency_key,
    )
    try:
        db.add(assignment)
        buyer = db.get(Admin, user.admin_id)
        if buyer is None:
            raise admin_hierarchy.HierarchyError("user_owner_missing", "User owner Admin is missing")
        billing = group_billing.plan_event(db, buyer, version, access_group_id, "renew", idempotency_key, user.id, trial=plan.is_trial) or money_billing.charge_plan_purchase(
            db,
            buyer=buyer,
            actor=actor,
            plan=plan,
            version=version,
            operation_type="renew",
            idempotency_key=idempotency_key,
            user_id=user.id,
        )
        tariff_catalog.record_purchase(db, offer=offer, assignment=assignment,
                                       buyer=buyer, billing=billing)
        trials.converted(db, previous_trial, settings, billing)
        db.commit()
        db.refresh(user)
        db.refresh(assignment)
        return user, assignment, True
    except IntegrityError:
        db.rollback()
        replay = _assignment_replay(
            db,
            actor=actor,
            plan_id=plan_id,
            username=user.username,
            operation_type="renew",
            idempotency_key=idempotency_key,
        )
        if replay:
            tariff_catalog.require_replay_group(db, replay[1], requested_access_group_id)
            return replay[0], replay[1], False
        raise
