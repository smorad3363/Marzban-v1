from datetime import datetime, timedelta, timezone
from typing import List, Optional, Union

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Query,
    Request,
)
from sqlalchemy.exc import IntegrityError

from app import logger, xray
from app.db import Session, crud, get_db
from app.db.models import Admin as DBAdmin, AdminHierarchy, MarzhelpAdminSettings
from app.dependencies import get_expired_users_list, get_validated_user, validate_dates
from app.models.admin import Admin
from app.models.user import (
    BulkUserActionRequest,
    BulkUserActionResponse,
    BulkUserOperation,
    UserCreate,
    UserModify,
    UserResponse,
    UsersResponse,
    UserStatus,
    UsersUsagesResponse,
    UserUsagesResponse,
)
from app.utils import (
    access_groups,
    admin_billing,
    admin_hierarchy,
    admin_plans,
    marzhelp_policy,
    money_billing,
    owner_pricing,
    report,
    responses,
)
from app.utils.api_errors import user_creation_conflict_detail
from app.utils.audit import (
    AuditLogService,
    changed_fields,
    classify_user_change,
    summarize_targets,
    user_audit_state,
)

router = APIRouter(tags=["User"], prefix="/api", responses={401: responses._401})


@router.post("/user", response_model=UserResponse, responses={400: responses._400, 409: responses._409})
def add_user(
    request: Request,
    new_user: UserCreate,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: Admin = Depends(Admin.get_current),
    owner_admin: Optional[str] = None,
    waive_purchase: bool = False,
):
    """
    Add a new user

    - **username**: 3 to 32 characters, can include a-z, 0-9, and underscores.
    - **status**: Legacy status input remains accepted; all new users wait for first recorded connection.
    - **expire**: Future UTC timestamp is converted to a duration at creation, or supply a positive on-hold duration. Owner may omit duration for unlimited service.
    - **data_limit**: Max data usage in bytes (e.g., `1073741824` for 1GB). `0` means unlimited.
    - **data_limit_reset_strategy**: Defines how/if data limit resets. `no_reset` means it never resets.
    - **proxies**: Dictionary of protocol settings (e.g., `vmess`, `vless`).
    - **inbounds**: Dictionary of protocol tags to specify inbound connections.
    - **note**: Optional text field for additional user information or notes.
    - **on_hold_timeout**: Legacy input; ignored for newly created services.
    - **on_hold_expire_duration**: Service duration in seconds, starting at first recorded connection.
    - **next_plan**: Next user plan (resets after use).
    """

    form_days = new_user.form_days
    expected_cost = new_user.expected_cost_toman
    if form_days is not None:
        if new_user.expire or new_user.on_hold_expire_duration not in (None, form_days * 86400):
            raise HTTPException(422, detail={"code": "duration_required"})
        new_user = new_user.model_copy(update={"expire": int(datetime.now(timezone.utc).timestamp()) + form_days * 86400})

    actor = crud.get_admin(db, admin.username)
    dbadmin = actor
    delegated = bool(owner_admin and owner_admin != admin.username)
    if delegated or waive_purchase:
        if actor is None or not admin_hierarchy.is_owner(db, actor):
            raise HTTPException(status_code=403, detail={"code": "owner_only", "message": "Only Owner can provision for another administrator"})
        if not delegated:
            raise HTTPException(status_code=400, detail={"code": "invalid_owner_purchase", "message": "Select a destination administrator"})
        dbadmin = crud.get_admin(db, owner_admin)
        if dbadmin is None:
            raise HTTPException(status_code=404, detail="Admin not found")
        if not admin_hierarchy.hierarchy_enabled(db):
            raise HTTPException(status_code=403, detail="Owner provisioning requires administrator hierarchy")
        if db.get(MarzhelpAdminSettings, dbadmin.id) is None:
            raise HTTPException(status_code=403, detail={"code": "policy_missing", "message": "Administrator policy is missing"})
    from app.utils import group_billing, sales_policy
    if new_user.access_group_id and dbadmin and admin_hierarchy.is_owner(db, dbadmin):
        from app.utils.tariff_catalog import group_unlimited
        family = group_unlimited(db, new_user.access_group_id)
        if family is not None and family != (not new_user.data_limit):
            raise HTTPException(422, detail={"code": "mixed_product_group"})
    settings = None
    billing_mode = None
    form_cost_toman = 0
    form_preset = None
    if dbadmin is not None and admin_hierarchy.hierarchy_enabled(db) and not admin_hierarchy.is_owner(db, dbadmin):
        settings = db.query(MarzhelpAdminSettings).filter_by(admin_id=dbadmin.id).with_for_update().populate_existing().one_or_none()
        if settings is None:
            raise HTTPException(403, detail={"code": "policy_missing"})
        billing_mode = admin_billing.billing_mode(settings) if settings is not None else None
        if (
            billing_mode == admin_billing.BillingMode.SEAT_CREDIT
            or not admin_hierarchy.allows_form_creation(settings)
        ):
            raise HTTPException(
                status_code=403,
                detail={"code": "plan_only", "message": "Use /api/users/from-plan for this administrator"},
            )
        if settings is not None:
            if new_user.access_group_id is None and billing_mode in {
                admin_billing.BillingMode.USED_TRAFFIC, admin_billing.BillingMode.ALLOCATED_TRAFFIC, admin_billing.BillingMode.USER_CREDIT
            }:
                try:
                    selected_group = access_groups.default_custom_group(
                        db, dbadmin, {tag for tags in new_user.inbounds.values() for tag in tags}
                    )
                    if selected_group is not None:
                        new_user = new_user.model_copy(update={"access_group_id": selected_group})
                except admin_hierarchy.HierarchyError as exc:
                    raise HTTPException(status_code=403, detail={"code": exc.code, "message": str(exc)}) from exc
            # Owner explicitly chooses network/device settings, but the destination's
            # quotas, permitted inbounds, duration and device policies still apply.
            if not delegated:
                new_user = marzhelp_policy.restricted_create_payload(settings, new_user)
            if billing_mode in {
                admin_billing.BillingMode.USED_TRAFFIC,
                admin_billing.BillingMode.ALLOCATED_TRAFFIC,
                admin_billing.BillingMode.USER_CREDIT,
            }:
                try:
                    if new_user.access_group_id is not None:
                        access_groups.validated_scope(db, new_user.access_group_id, dbadmin.id)
                    if new_user.next_plan is not None:
                        raise admin_hierarchy.HierarchyError("queued_paid_renewal_forbidden", "Use reservation")
                    if not new_user.data_limit and new_user.concurrent_user_limit is None:
                        new_user = new_user.model_copy(update={"concurrent_user_limit": 1})
                    sales_policy.check_kind(settings, new_user.data_limit, new_user.concurrent_user_limit)
                    kind = "volume" if new_user.data_limit else "unlimited"
                    if kind not in sales_policy.form_kinds(db, settings, new_user.access_group_id):
                        raise admin_hierarchy.HierarchyError("form_unavailable", "Service unavailable in this group")
                except admin_hierarchy.HierarchyError as exc:
                    raise HTTPException(403, detail={"code": exc.code, "message": str(exc)}) from exc
                try:
                    quote_expire = new_user.expire or None
                    if not form_days and delegated and new_user.status and new_user.status.value == "on_hold":
                        quote_expire = int(datetime.now(timezone.utc).timestamp()) + int(new_user.on_hold_expire_duration or 0)
                    form_preset = owner_pricing.duration_preset(db, quote_expire)
                    form_cost_toman = 0 if billing_mode == admin_billing.BillingMode.USER_CREDIT else owner_pricing.form_price(
                        db,
                        settings,
                        group_id=new_user.access_group_id,
                        data_limit=new_user.data_limit or None,
                        expire=quote_expire,
                    )
                except admin_hierarchy.HierarchyError as exc:
                    raise HTTPException(status_code=400, detail={"code": exc.code, "message": str(exc)})

    if expected_cost is not None and expected_cost != form_cost_toman:
        raise HTTPException(409, detail={"code": "tariff_quote_conflict"})
    if form_days is not None:
        new_user = new_user.model_copy(update={"expire": None, "on_hold_expire_duration": form_days * 86400,
                                               "status": UserStatus.on_hold})
    if new_user.access_group_id is not None and dbadmin is not None and not new_user.proxies:
        # Owner form delegates the network choice entirely to the group.
        from app.models.proxy import ProxySettings, ProxyTypes
        try:
            tags, _, _ = access_groups.validated_scope(db, new_user.access_group_id, dbadmin.id)
        except admin_hierarchy.HierarchyError as exc:
            raise HTTPException(403, detail={"code": exc.code, "message": str(exc)})
        scoped = {}
        for tag in sorted(tags):
            protocol = ProxyTypes(xray.config.inbounds_by_tag[tag]["protocol"])
            scoped.setdefault(protocol, []).append(tag)
        new_user = new_user.model_copy(update={"inbounds": scoped, "proxies": {
            protocol: ProxySettings.from_dict(protocol, {}) for protocol in scoped}})
    if not new_user.proxies:
        raise HTTPException(
            status_code=422,
            detail={"proxies": "Each user needs at least one proxy"},
        )

    for proxy_type in new_user.proxies:
        if not xray.config.inbounds_by_protocol.get(proxy_type):
            raise HTTPException(
                status_code=400,
                detail=f"Protocol {proxy_type} is disabled on your server",
            )

    try:
        dbuser = crud.create_user(db, new_user, admin=dbadmin, commit=False)
        if form_preset is not None:
            dbuser.form_duration_days = form_preset.duration_days
            dbuser.duration_multiplier_basis_points = form_preset.multiplier_basis_points
        if new_user.access_group_id is not None:
            access_groups.apply_to_user(db, dbuser, new_user.access_group_id)
        if billing_mode == admin_billing.BillingMode.USER_CREDIT:
            time_result = group_billing.debit_time(db, settings, form_preset.duration_days, dbuser.concurrent_user_limit,
                                     new_user.access_group_id, "form", f"form:{dbadmin.id}:{dbuser.id}", dbuser.id)
        elif dbadmin is not None:
            money_billing.charge_form_purchase(
                db,
                buyer=dbadmin,
                actor=actor,
                user_id=dbuser.id,
                amount_toman=0 if waive_purchase else form_cost_toman,
            )
        from app.utils.sale_facts import purchase
        from app.db.models import AdminMoneyTransaction
        form_key = f"form-money:create:{dbuser.id}"
        db.flush()
        payment = db.query(AdminMoneyTransaction).filter_by(operation_key=form_key).first()
        data = time_result if billing_mode == admin_billing.BillingMode.USER_CREDIT else {
            "charged_toman": -payment.delta_toman if payment else 0,
            "settlement": "usage" if billing_mode == admin_billing.BillingMode.USED_TRAFFIC else None}
        if dbadmin is not None:
            purchase(db, dbadmin, form_key, "form", dbuser.access_group_id,
                     dbuser.data_limit, form_cost_toman if billing_mode == admin_billing.BillingMode.ALLOCATED_TRAFFIC else None,
                     data, waived=waive_purchase)
        if delegated:
            AuditLogService.log(db, actor, "user.create", "user",
                f"Owner {actor.username} created user {dbuser.username} for {dbadmin.username}",
                target_id=dbuser.id, target_name=dbuser.username,
                new_value=user_audit_state(dbuser),
                details={"owner_admin_id": dbadmin.id, "waive_purchase": waive_purchase,
                         "quoted_form_toman": form_cost_toman}, request=request, commit=False)
        db.commit()
        db.refresh(dbuser)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=user_creation_conflict_detail(exc)) from exc
    except admin_hierarchy.HierarchyError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail={"code": exc.code, "message": str(exc)})
    except Exception:
        db.rollback()
        raise

    bg.add_task(xray.operations.add_user_by_id, user_id=dbuser.id)
    user = admin_plans.scoped_user_response(db, dbuser, actor=actor or admin)
    report.user_created(user=user, user_id=dbuser.id, by=admin, user_admin=dbuser.admin)
    if not delegated:
        AuditLogService.log(
            db,
            admin,
            "user.create",
            "user",
            f'Admin {admin.username} created user {dbuser.username}',
            target_id=dbuser.id,
            target_name=dbuser.username,
            new_value=user_audit_state(dbuser),
            request=request,
        )
    logger.info(f'New user "{dbuser.username}" added')
    return user


@router.get("/user/{username}", response_model=UserResponse, responses={403: responses._403, 404: responses._404})
def get_user(
    db: Session = Depends(get_db),
    dbuser: UserResponse = Depends(get_validated_user),
    admin: Admin = Depends(Admin.get_current),
):
    """Get user information"""
    return admin_plans.scoped_user_response(
        db, dbuser, actor=crud.get_admin(db, admin.username) or admin
    )


@router.get("/user/{username}/network-settings")
def network_settings(db: Session=Depends(get_db),dbuser: UsersResponse=Depends(get_validated_user),
                     admin: Admin=Depends(Admin.get_current)):
    from app.utils import access_groups
    from app.db.models import ProxyHost
    actor=crud.get_admin(db,admin.username)
    if not actor or not admin_hierarchy.is_owner(db,actor) or not dbuser.access_group_id:
        raise HTTPException(403,detail={"code":"owner_only"})
    _,hosts,_=access_groups._validated_network_scope(db,dbuser.access_group_id)
    ids=set().union(*hosts.values())
    options=[dict(id=h.id,tag=h.inbound_tag,name=h.remark or "") for h in
             db.query(ProxyHost).filter(ProxyHost.id.in_(ids)).order_by(ProxyHost.inbound_tag,ProxyHost.id)]
    return dict(options=options,selected=sorted(ids.intersection(dbuser.network_host_ids or ids)),
                custom=dbuser.network_host_ids is not None)


@router.put("/user/{username}", response_model=UserResponse, responses={400: responses._400, 403: responses._403, 404: responses._404})
def modify_user(
    request: Request,
    modified_user: UserModify,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    dbuser: UsersResponse = Depends(get_validated_user),
    admin: Admin = Depends(Admin.get_current),
):
    """
    Modify an existing user

    - **username**: Cannot be changed. Used to identify the user.
    - **status**: User's new status. Can be 'active', 'disabled', 'on_hold', 'limited', or 'expired'.
    - **expire**: Future UTC timestamp for expiration; Owner may set `0` for no expiry on their own service. Use `null` or omit for no change.
    - **data_limit**: New max data usage in bytes (e.g., `1073741824` for 1GB). Set to `0` for unlimited, `null` for no change.
    - **data_limit_reset_strategy**: New strategy for data limit reset. Options include 'daily', 'weekly', 'monthly', or 'no_reset'.
    - **proxies**: Dictionary of new protocol settings (e.g., `vmess`, `vless`). Empty dictionary means no change.
    - **inbounds**: Dictionary of new protocol tags to specify inbound connections. Empty dictionary means no change.
    - **note**: New optional text for additional user information or notes. `null` means no change.
    - **on_hold_timeout**: Legacy input, ignored. Waiting services start on first use.
    - **on_hold_expire_duration**: New duration (in seconds) for how long the user should stay in `on_hold` status. Only applicable if status is changed to 'on_hold'.
    - **next_plan**: Next user plan (resets after use).

    Note: Fields set to `null` or omitted will not be modified.
    """

    for proxy_type in modified_user.proxies:
        if not xray.config.inbounds_by_protocol.get(proxy_type):
            raise HTTPException(
                status_code=400,
                detail=f"Protocol {proxy_type} is disabled on your server",
            )

    previous_value = user_audit_state(dbuser)
    old_status = dbuser.status
    dbactor = crud.get_admin(db, admin.username) or admin
    try:
        dbuser = crud.update_user(db, dbuser, modified_user, actor=dbactor)
    except admin_hierarchy.HierarchyError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail={"code": exc.code, "message": str(exc)}) from exc
    user = admin_plans.scoped_user_response(db, dbuser, actor=dbactor)
    new_value = user_audit_state(dbuser)
    audit_action = classify_user_change(previous_value, new_value)

    if user.status in [UserStatus.active, UserStatus.on_hold]:
        bg.add_task(xray.operations.update_user_by_id, user_id=dbuser.id)
    elif user.status == UserStatus.disabled and old_status != UserStatus.disabled:
        # HandlerService removes credentials for new connections only.
        # Reloading the cores also terminates already-established streams.
        bg.add_task(xray.operations.restart_all_cores)
    else:
        bg.add_task(xray.operations.remove_user_by_id, user_id=dbuser.id)

    bg.add_task(report.user_updated, user=user, user_admin=dbuser.admin, by=admin)

    logger.info(f'User "{user.username}" modified')
    AuditLogService.log(
        db,
        admin,
        audit_action,
        "user",
        f'Admin {admin.username} modified user {user.username}',
        target_id=dbuser.id,
        target_name=user.username,
        previous_value=previous_value,
        new_value=new_value,
        details={
            "changed_fields": changed_fields(
                previous_value,
                new_value,
            )
        },
        request=request,
    )

    if user.status != old_status:
        bg.add_task(
            report.status_change,
            username=user.username,
            status=user.status,
            user=user,
            user_admin=dbuser.admin,
            by=admin,
        )
        logger.info(
            f'User "{dbuser.username}" status changed from {old_status} to {user.status}'
        )

    return user


@router.delete("/user/{username}", responses={403: responses._403, 404: responses._404})
def remove_user(
    request: Request,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    dbuser: UserResponse = Depends(get_validated_user),
    admin: Admin = Depends(Admin.get_current),
    request_refund: bool = False,
):
    """Remove a user; monetary review is explicit for used services."""
    from app.utils import user_deletion_finance
    actor = crud.get_admin(db, admin.username)
    try:
        if request_refund and not getattr(db.get(MarzhelpAdminSettings, dbuser.admin_id), "manual_refund_enabled", False):
            raise admin_hierarchy.HierarchyError("manual_refund_disabled", "Manual refund is disabled")
        deletion = user_deletion_finance.request_deletion(db, actor, dbuser, refund_requested=request_refund)
        if deletion.status == "PENDING":
            AuditLogService.log(db, actor, "user.deletion_request", "user_deletion_request", f"Deletion requested for {dbuser.username}", target_id=deletion.id, details={"purchase_toman": deletion.purchase_toman}, request=request, commit=False)
            db.commit()
            return {"detail": "Deletion request sent to direct parent", "status": "PENDING", "request_id": deletion.id}
        if deletion.status != "APPROVED":
            raise admin_hierarchy.HierarchyError("refund_already_finalized", "Deletion request was rejected")
    except admin_hierarchy.HierarchyError as exc:
        db.rollback()
        raise HTTPException(status_code=403, detail={"code": exc.code, "message": str(exc)}) from exc
    previous_value = user_audit_state(dbuser)
    user_id = dbuser.id
    username = dbuser.username
    crud.remove_user(db, dbuser)
    bg.add_task(xray.operations.remove_user, dbuser=dbuser)

    bg.add_task(
        report.user_deleted, username=dbuser.username, user_admin=Admin.model_validate(dbuser.admin), by=admin
    )
    AuditLogService.log(
        db,
        admin,
        "user.delete",
        "user",
        f'Admin {admin.username} deleted user {username}',
        target_id=user_id,
        target_name=username,
        previous_value=previous_value,
        request=request,
    )

    logger.info(f'User "{dbuser.username}" deleted')
    return {"detail": "User successfully deleted", "refund_toman": int(deletion.refund_toman or 0) + getattr(deletion, "reservation_refund_toman", 0)}


@router.post("/user/{username}/reset", response_model=UserResponse, responses={403: responses._403, 404: responses._404})
def reset_user_data_usage(
    request: Request,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    dbuser: UserResponse = Depends(get_validated_user),
    admin: Admin = Depends(Admin.get_current),
):
    """Reset user data usage"""
    previous_value = user_audit_state(dbuser)
    try:
        dbuser = crud.reset_user_data_usage(db=db, dbuser=dbuser, actor=crud.get_admin(db, admin.username))
    except admin_hierarchy.HierarchyError as exc:
        db.rollback()
        raise HTTPException(409, detail={"code": exc.code}) from exc
    if dbuser.status in [UserStatus.active, UserStatus.on_hold]:
        bg.add_task(xray.operations.add_user, dbuser=dbuser)

    user = admin_plans.scoped_user_response(
        db, dbuser, actor=crud.get_admin(db, admin.username) or admin
    )
    bg.add_task(
        report.user_data_usage_reset, user=user, user_admin=dbuser.admin, by=admin
    )
    AuditLogService.log(
        db,
        admin,
        "user.traffic_reset",
        "user",
        f'Admin {admin.username} reset traffic for user {dbuser.username}',
        target_id=dbuser.id,
        target_name=dbuser.username,
        previous_value=previous_value,
        new_value=user_audit_state(dbuser),
        request=request,
    )

    logger.info(f'User "{dbuser.username}"\'s usage was reset')
    return user


@router.post("/user/{username}/revoke_sub", response_model=UserResponse, responses={403: responses._403, 404: responses._404})
def revoke_user_subscription(
    request: Request,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    dbuser: UserResponse = Depends(get_validated_user),
    admin: Admin = Depends(Admin.get_current),
):
    """Revoke users subscription (Subscription link and proxies)"""
    dbuser = crud.revoke_user_sub(db=db, dbuser=dbuser)

    if dbuser.status in [UserStatus.active, UserStatus.on_hold]:
        bg.add_task(xray.operations.update_user, dbuser=dbuser)
    user = admin_plans.scoped_user_response(
        db, dbuser, actor=crud.get_admin(db, admin.username) or admin
    )
    bg.add_task(
        report.user_subscription_revoked, user=user, user_admin=dbuser.admin, by=admin
    )
    AuditLogService.log(
        db,
        admin,
        "user.subscription_revoke",
        "user",
        f'Admin {admin.username} revoked the subscription for user {dbuser.username}',
        target_id=dbuser.id,
        target_name=dbuser.username,
        request=request,
    )

    logger.info(f'User "{dbuser.username}" subscription revoked')

    return user


@router.get("/users", response_model=UsersResponse, responses={400: responses._400, 403: responses._403, 404: responses._404})
def get_users(
    offset: int = 0,
    limit: int = 10,
    username: List[str] = Query(None),
    search: Union[str, None] = None,
    owner: Union[List[str], None] = Query(None, alias="admin"),
    status: UserStatus = None,
    sort: str = None,
    db: Session = Depends(get_db),
    admin: Admin = Depends(Admin.get_current),
):
    """Get all users"""
    if limit not in {10, 25, 50}:
        raise HTTPException(
            status_code=422,
            detail={
                "code": "pagination_size_invalid",
                "message": "Page size must be one of 10, 25, or 50",
            },
        )
    if offset < 0 or offset % limit != 0:
        raise HTTPException(
            status_code=422,
            detail={
                "code": "pagination_offset_invalid",
                "message": "Offset must be non-negative and aligned to page size",
            },
        )
    if sort is not None:
        opts = sort.strip(",").split(",")
        sort = []
        for opt in opts:
            try:
                sort.append(crud.UsersSortingOptions[opt])
            except KeyError:
                raise HTTPException(
                    status_code=400,
                    detail={
                        "code": "sort_option_invalid",
                        "message": f'"{opt}" is not a valid sort option',
                    },
                )

    dbadmin = crud.get_admin(db, admin.username)
    hierarchy_on = dbadmin is not None and admin_hierarchy.hierarchy_enabled(db)
    owner_role = dbadmin is not None and admin_hierarchy.is_owner(db, dbadmin)
    if hierarchy_on or admin.is_sudo:
        selected_admins = owner
    else:
        selected_admins = (
            [admin.username]
            if owner is None or admin.username in owner
            else []
        )
    users, count = crud.get_users(
        db=db,
        offset=offset,
        limit=limit,
        search=search,
        usernames=username,
        status=status,
        sort=sort,
        admins=selected_admins,
        scope_admin_id=(dbadmin.id if hierarchy_on and not owner_role else None),
        allowed_inbounds=marzhelp_policy.allowed_inbound_tags(
            db, crud.get_admin(db, admin.username) or admin
        ),
        return_with_count=True,
    )

    page = offset // limit + 1
    return {
        "users": admin_plans.scoped_user_responses(
            db, users, actor=dbadmin or admin
        ),
        "total": count,
        "page": page,
        "page_size": limit,
        "pages": (count + limit - 1) // limit,
    }


@router.post(
    "/users/bulk",
    response_model=BulkUserActionResponse,
    responses={
        400: responses._400,
        403: responses._403,
        404: responses._404,
    },
)
def bulk_user_action(
    request: Request,
    payload: BulkUserActionRequest,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: Admin = Depends(Admin.get_current),
):
    """Apply one validated operation to a selected set of users."""

    usernames = list(dict.fromkeys(payload.usernames))
    dbusers = crud.get_users(db=db, usernames=usernames)
    users_by_username = {user.username: user for user in dbusers}
    missing = [username for username in usernames if username not in users_by_username]
    if missing:
        raise HTTPException(status_code=404, detail={"missing_users": missing})

    effective_admin = crud.get_admin(db, admin.username) or admin
    forbidden = [
        user.username
        for user in dbusers
        if not admin_hierarchy.can_access_user(db, effective_admin, user)
    ]
    if forbidden:
        raise HTTPException(status_code=403, detail={"forbidden_users": forbidden})

    raise HTTPException(
        status_code=409,
        detail={
            "code": "bulk_scope_required",
            "message": (
                "Legacy username-list bulk execution is disabled; create a scoped "
                "persistent job through /api/users/bulk/jobs"
            ),
        },
    )

    ordered_users = [users_by_username[username] for username in usernames]

    if payload.operation == BulkUserOperation.delete:
        crud.remove_users(db, ordered_users)
        for dbuser in ordered_users:
            bg.add_task(xray.operations.remove_user, dbuser=dbuser)
            bg.add_task(
                report.user_deleted,
                username=dbuser.username,
                user_admin=dbuser.admin,
                by=admin,
            )
            logger.info(f'User "{dbuser.username}" deleted by bulk action')
        AuditLogService.log(
            db,
            admin,
            "bulk.delete",
            "user",
            f"Admin {admin.username} deleted {len(usernames)} users in a bulk action",
            details={
                "operation": payload.operation,
                **summarize_targets(usernames),
            },
            request=request,
        )
        return BulkUserActionResponse(operation=payload.operation, updated=usernames)

    updated = []
    skipped = []
    updated_users = []

    try:
        for dbuser in ordered_users:
            changes = {}

            if payload.operation == BulkUserOperation.activate:
                marzhelp_policy.validate_activation(db, dbuser)
                changes["status"] = UserStatus.active
            elif payload.operation == BulkUserOperation.deactivate:
                changes["status"] = UserStatus.disabled
            elif payload.operation in (
                BulkUserOperation.add_data,
                BulkUserOperation.subtract_data,
            ):
                if dbuser.data_limit is None:
                    skipped.append(dbuser.username)
                    continue
                delta = payload.amount or 0
                changes["data_limit"] = (
                    dbuser.data_limit + delta
                    if payload.operation == BulkUserOperation.add_data
                    else max(1, dbuser.data_limit - delta)
                )
            elif payload.operation in (
                BulkUserOperation.add_days,
                BulkUserOperation.subtract_days,
            ):
                if dbuser.expire is None:
                    skipped.append(dbuser.username)
                    continue
                delta = (payload.amount or 0) * 86400
                changes["expire"] = (
                    int(dbuser.expire) + delta
                    if payload.operation == BulkUserOperation.add_days
                    else max(1, int(dbuser.expire) - delta)
                )

            next_plan = None
            if dbuser.next_plan is not None:
                next_plan = {
                    "data_limit": dbuser.next_plan.data_limit,
                    "expire": dbuser.next_plan.expire,
                    "add_remaining_traffic": dbuser.next_plan.add_remaining_traffic,
                    "fire_on_either": dbuser.next_plan.fire_on_either,
                }

            old_status = dbuser.status
            modified_user = UserModify(**changes)
            dbuser = crud.update_user(db, dbuser, modified_user, commit=False, actor=effective_admin)
            updated.append(dbuser.username)
            updated_users.append((dbuser, old_status))

        db.commit()
    except Exception:
        db.rollback()
        raise

    if payload.operation == BulkUserOperation.deactivate and any(old != UserStatus.disabled for _, old in updated_users):
        # One reload handles the whole batch and disconnects active streams.
        bg.add_task(xray.operations.restart_all_cores)

    for dbuser, old_status in updated_users:
        db.refresh(dbuser)
        user = admin_plans.scoped_user_response(db, dbuser, actor=effective_admin)
        if user.status in [UserStatus.active, UserStatus.on_hold]:
            bg.add_task(xray.operations.update_user_by_id, user_id=dbuser.id)
        elif payload.operation != BulkUserOperation.deactivate:
            bg.add_task(xray.operations.remove_user_by_id, user_id=dbuser.id)
        bg.add_task(report.user_updated, user=user, user_admin=dbuser.admin, by=admin)
        if user.status != old_status:
            bg.add_task(
                report.status_change,
                username=user.username,
                status=user.status,
                user=user,
                user_admin=dbuser.admin,
                by=admin,
            )

    AuditLogService.log(
        db,
        admin,
        f"bulk.{payload.operation.value}",
        "user",
        (
            f"Admin {admin.username} applied {payload.operation.value} "
            f"to {len(updated)} users"
        ),
        details={
            "operation": payload.operation,
            "amount": payload.amount,
            "updated": summarize_targets(updated),
            "skipped": summarize_targets(skipped),
        },
        request=request,
    )
    return BulkUserActionResponse(
        operation=payload.operation,
        updated=updated,
        skipped=skipped,
    )


@router.post("/users/reset", responses={403: responses._403, 404: responses._404})
def reset_users_data_usage(
    request: Request,
    db: Session = Depends(get_db),
    admin: Admin = Depends(Admin.check_sudo_admin),
):
    """Reset all users data usage"""
    dbadmin = crud.get_admin(db, admin.username)
    usernames = [
        user.username
        for user in crud.get_users(db=db, admin=dbadmin)
    ]
    crud.reset_all_users_data_usage(db=db, admin=dbadmin)
    startup_config = xray.config.include_db_users()
    xray.core.restart(startup_config)
    for node_id, node in list(xray.nodes.items()):
        if node.connected:
            xray.operations.restart_node(node_id, startup_config)
    AuditLogService.log(
        db,
        admin,
        "bulk.traffic_reset",
        "user",
        f"Admin {admin.username} reset traffic for {len(usernames)} users",
        details=summarize_targets(usernames),
        request=request,
    )
    return {"detail": "Users successfully reset."}


@router.get("/user/{username}/usage", response_model=UserUsagesResponse, responses={403: responses._403, 404: responses._404})
def get_user_usage(
    dbuser: UserResponse = Depends(get_validated_user),
    start: str = "",
    end: str = "",
    db: Session = Depends(get_db),
    admin: Admin = Depends(Admin.get_current),
):
    """Get users usage"""
    start, end = validate_dates(start, end)

    actor = crud.get_admin(db, admin.username) or admin
    usages = (
        crud.get_user_usages(db, dbuser, start, end)
        if admin_plans.usage_is_visible(db, actor)
        else None
    )

    return {"usages": usages, "username": dbuser.username}


@router.post("/user/{username}/active-next", response_model=UserResponse, responses={403: responses._403, 404: responses._404})
def active_next_plan(
    request: Request,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    dbuser: UserResponse = Depends(get_validated_user),
    admin: Admin = Depends(Admin.get_current),
):
    """Reset user by next plan"""
    if dbuser.next_plan is None:
        raise HTTPException(
            status_code=404,
            detail="User doesn't have next plan",
        )

    previous_value = user_audit_state(dbuser)
    dbuser = crud.reset_user_by_next(db=db, dbuser=dbuser)

    if dbuser.status in [UserStatus.active, UserStatus.on_hold]:
        bg.add_task(xray.operations.add_user, dbuser=dbuser)

    user = admin_plans.scoped_user_response(
        db, dbuser, actor=crud.get_admin(db, admin.username) or admin
    )
    bg.add_task(
        report.user_data_reset_by_next, user=user, user_admin=dbuser.admin,
    )
    AuditLogService.log(
        db,
        admin,
        "user.next_plan_activate",
        "user",
        f'Admin {admin.username} activated the next plan for user {dbuser.username}',
        target_id=dbuser.id,
        target_name=dbuser.username,
        previous_value=previous_value,
        new_value=user_audit_state(dbuser),
        request=request,
    )

    logger.info(f'User "{dbuser.username}"\'s usage was reset by next plan')
    return user


@router.get("/users/usage", response_model=UsersUsagesResponse)
def get_users_usage(
    start: str = "",
    end: str = "",
    db: Session = Depends(get_db),
    owner: Union[List[str], None] = Query(None, alias="admin"),
    admin: Admin = Depends(Admin.get_current),
):
    """Get all users usage"""
    start, end = validate_dates(start, end)

    actor = crud.get_admin(db, admin.username)
    hierarchy_on = admin_hierarchy.hierarchy_enabled(db)
    if hierarchy_on and actor is not None and not admin_hierarchy.is_owner(db, actor):
        scoped_admins = [
            row[0]
            for row in db.query(DBAdmin.username)
            .join(AdminHierarchy, AdminHierarchy.descendant_id == DBAdmin.id)
            .filter(AdminHierarchy.ancestor_id == actor.id)
            .all()
        ]
        selected_admins = (
            sorted(set(owner).intersection(scoped_admins)) if owner else scoped_admins
        )
    elif not hierarchy_on and not admin.is_sudo:
        selected_admins = (
            [admin.username]
            if owner is None or admin.username in owner
            else []
        )
    else:
        selected_admins = owner
    usages = None
    if admin_plans.usage_is_visible(db, actor or admin):
        usages = crud.get_all_users_usages(
            db=db,
            start=start,
            end=end,
            admin=selected_admins,
            allowed_inbounds=marzhelp_policy.allowed_inbound_tags(
                db, actor or admin
            ),
        )

    return {"usages": usages}


@router.put("/user/{username}/set-owner", response_model=UserResponse)
def set_owner(
    request: Request,
    admin_username: str,
    dbuser: UserResponse = Depends(get_validated_user),
    db: Session = Depends(get_db),
    admin: Admin = Depends(Admin.check_sudo_admin),
):
    """Set a new owner (admin) for a user."""
    new_admin = crud.get_admin(db, username=admin_username)
    if not new_admin:
        raise HTTPException(status_code=404, detail="Admin not found")

    previous_owner = (
        dbuser.admin.username if dbuser.admin is not None else None
    )
    try:
        dbuser = crud.set_owner(db, dbuser, new_admin, commit=False)
        if dbuser.access_group_id is not None:
            access_groups.apply_to_user(db, dbuser, dbuser.access_group_id)
        user = admin_plans.scoped_user_response(
            db, dbuser, actor=crud.get_admin(db, admin.username) or admin
        )
        AuditLogService.log(
            db,
            admin,
            "user.owner_change",
            "user",
            (
                f"Admin {admin.username} changed owner of user "
                f"{user.username} to {new_admin.username}"
            ),
            target_id=dbuser.id,
            target_name=user.username,
            previous_value={"admin": previous_owner},
            new_value={"admin": new_admin.username},
            request=request,
            commit=False,
        )
        db.commit()
        db.refresh(dbuser)
    except Exception:
        db.rollback()
        raise

    logger.info(
        f'User "{user.username}" owner successfully set to '
        f'"{new_admin.username}" by "{admin.username}"'
    )

    return user


@router.get("/users/expired", response_model=List[str])
def get_expired_users(
    expired_after: Optional[datetime] = Query(None, example="2024-01-01T00:00:00"),
    expired_before: Optional[datetime] = Query(None, example="2024-01-31T23:59:59"),
    db: Session = Depends(get_db),
    admin: Admin = Depends(Admin.get_current),
):
    """
    Get users who have expired within the specified date range.

    - **expired_after** UTC datetime (optional)
    - **expired_before** UTC datetime (optional)
    - At least one of expired_after or expired_before must be provided for filtering
    - If both are omitted, returns all expired users
    """

    expired_after, expired_before = validate_dates(expired_after, expired_before)

    expired_users = get_expired_users_list(db, admin, expired_after, expired_before)
    return [u.username for u in expired_users]


@router.delete("/users/expired", response_model=List[str])
def delete_expired_users(
    request: Request,
    bg: BackgroundTasks,
    expired_after: Optional[datetime] = Query(None, example="2024-01-01T00:00:00"),
    expired_before: Optional[datetime] = Query(None, example="2024-01-31T23:59:59"),
    db: Session = Depends(get_db),
    admin: Admin = Depends(Admin.get_current),
):
    """
    Delete users who have expired within the specified date range.

    - **expired_after** UTC datetime (optional)
    - **expired_before** UTC datetime (optional)
    - At least one of expired_after or expired_before must be provided
    """
    expired_after, expired_before = validate_dates(expired_after, expired_before)

    expired_users = get_expired_users_list(db, admin, expired_after, expired_before)
    removed_users = [u.username for u in expired_users]

    if not removed_users:
        raise HTTPException(
            status_code=404, detail="No expired users found in the specified date range"
        )

    crud.remove_users(db, expired_users)

    for removed_user in removed_users:
        logger.info(f'User "{removed_user}" deleted')
        bg.add_task(
            report.user_deleted,
            username=removed_user,
            user_admin=next(
                (u.admin for u in expired_users if u.username == removed_user), None
            ),
            by=admin,
        )

    AuditLogService.log(
        db,
        admin,
        "bulk.delete_expired",
        "user",
        (
            f"Admin {admin.username} deleted {len(removed_users)} "
            "expired users"
        ),
        details={
            **summarize_targets(removed_users),
            "expired_after": expired_after,
            "expired_before": expired_before,
        },
        request=request,
    )
    return removed_users
