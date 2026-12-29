"""Owner-managed network access groups, independent from commercial Plans."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import func, or_
from sqlalchemy.orm import Session
from sqlalchemy.orm import object_session

from app import xray
from app.device_limit.slots import sync_device_slots
from app.db.access_group_models import AccessGroupAdminAccess
from app.db.models import (
    AccessGroup,
    AccessGroupHost,
    AccessGroupInbound,
    AccessGroupNode,
    Admin,
    AdminHierarchy,
    MarzhelpAdminSettings,
    Node,
    ProxyHost,
    User,
    UserPlanAssignment,
)
from app.models.admin_hierarchy import AccessGroupInput, AccessGroupResponse
from app.models.user import UserStatus
from app.utils import admin_hierarchy


def _require_owner(db: Session, actor: Admin) -> None:
    if not admin_hierarchy.is_owner(db, actor):
        raise admin_hierarchy.HierarchyError(
            "access_group_management_forbidden", "Only Owner can manage Access Groups"
        )


def _permission_admin_ids(db: Session, group_id: int) -> list[int]:
    """Return persisted permission rows, including the internal Owner sentinel."""
    return [
        row[0]
        for row in db.query(AccessGroupAdminAccess.admin_id)
        .filter(AccessGroupAdminAccess.access_group_id == group_id)
        .order_by(AccessGroupAdminAccess.admin_id)
        .all()
    ]


def _allowed_admin_ids(db: Session, group_id: int) -> list[int]:
    """Return API-visible Admin grants without exposing the Owner sentinel."""
    group = db.get(AccessGroup, group_id)
    if group is None:
        return []
    return [
        admin_id
        for admin_id in _permission_admin_ids(db, group_id)
        if admin_id != group.owner_admin_id
    ]


def _require_group_access(db: Session, group: AccessGroup, admin_id: int) -> None:
    actor = db.get(Admin, admin_id)
    if actor is None:
        raise admin_hierarchy.HierarchyError("policy_missing", "Administrator is unavailable")
    if admin_hierarchy.is_owner(db, actor):
        return
    persisted = set(_permission_admin_ids(db, group.id))
    if not admin_hierarchy.hierarchy_enabled(db):
        if not persisted or admin_id in persisted:
            return
        raise admin_hierarchy.HierarchyError("access_group_forbidden", "Administrator is not allowed to use this Access Group")

    # The Owner sentinel is not a grant. Explicit Owner grants at any level
    # remain valid and flow down that branch. Every ancestor's explicit group
    # restriction and network ceiling still applies; delegated admins cannot
    # manufacture a new grant by changing their own policy.
    owner_id = admin_hierarchy.owner_id(db)
    chain = [row[0] for row in db.query(AdminHierarchy.ancestor_id).filter(
        AdminHierarchy.descendant_id == admin_id
    ).order_by(AdminHierarchy.depth.desc()).all()]
    if not chain or chain[0] != owner_id or chain[-1] != admin_id or len(chain) < 2:
        raise admin_hierarchy.HierarchyError("access_group_forbidden", "Administrator is outside the active Access Group hierarchy")
    branch = chain[1:]
    if persisted and not persisted.intersection(branch):
        raise admin_hierarchy.HierarchyError("access_group_forbidden", "Access Group is not granted to the parent branch")
    inbounds, _, _ = _scope(db, group.id)
    for member_id in branch:
        settings = db.get(MarzhelpAdminSettings, member_id)
        if settings is None:
            raise admin_hierarchy.HierarchyError("policy_missing", "Ancestor network policy is missing")
        allowed_groups = settings.access_group_ids
        if allowed_groups is not None and group.id not in allowed_groups:
            raise admin_hierarchy.HierarchyError("access_group_forbidden", "Access Group is restricted by an ancestor")
        _require_admin_network_scope(db, inbounds, member_id)


def _validate_allowed_admin_ids(db: Session, values: AccessGroupInput) -> set[int]:
    allowed = set(values.allowed_admin_ids)
    if not allowed:
        return allowed
    existing = {
        row[0]
        for row in db.query(Admin.id).filter(Admin.id.in_(allowed)).all()
    }
    missing = sorted(allowed - existing)
    if missing:
        raise admin_hierarchy.HierarchyError(
            "access_group_admin_invalid", f"Unknown administrators: {missing}"
        )
    return allowed


def _replace_admin_access(
    db: Session,
    group: AccessGroup,
    values: AccessGroupInput,
) -> None:
    allowed = _validate_allowed_admin_ids(db, values)
    explicit_policy = "allowed_admin_ids" in values.model_fields_set
    # Permission policy controls future Access Group selection. Existing users
    # keep their already-authorized binding so Owner can revoke an Admin without
    # breaking active subscriptions or blocking later network maintenance.
    persisted_ids = allowed | ({group.owner_admin_id} if explicit_policy else set())
    existing_ids = set(_permission_admin_ids(db, group.id))
    revoked = existing_ids - persisted_ids
    if revoked:
        db.query(AccessGroupAdminAccess).filter(
            AccessGroupAdminAccess.access_group_id == group.id,
            AccessGroupAdminAccess.admin_id.in_(revoked),
        ).delete(synchronize_session=False)
    # Retained grants are not new assignments. Recreating them would reject
    # network maintenance whenever a previously authorized Admin is suspended.
    # Newly granted IDs still pass the persistence role/hierarchy/scope guard.
    new_grants = persisted_ids - existing_ids
    db.add_all(
        AccessGroupAdminAccess(access_group_id=group.id, admin_id=admin_id)
        for admin_id in sorted(new_grants)
    )
    # A grant made from the group editor must also open an explicitly
    # restricted Admin policy. Ancestor and network ceilings still apply.
    for admin_id in sorted(new_grants - {group.owner_admin_id}):
        settings = db.get(MarzhelpAdminSettings, admin_id)
        if settings is not None and settings.access_group_ids is not None:
            settings.access_group_ids = sorted(set(settings.access_group_ids) | {group.id})


def grant_selected_groups(db: Session, actor: Admin, target: Admin, group_ids: list[int] | None) -> None:
    """Authorize explicit Admin-form selections in the caller's transaction.

    Owner can grant restricted groups; other managers can only delegate
    access they already possess. Public groups stay public.
    """
    if group_ids is None:
        return
    owner = admin_hierarchy.is_owner(db, actor)
    db.flush()
    for group_id in sorted(set(group_ids)):
        group = db.query(AccessGroup).filter(AccessGroup.id == group_id, AccessGroup.archived_at.is_(None)).with_for_update().first()
        if group is None:
            raise admin_hierarchy.HierarchyError("access_group_unavailable", "Access Group is unavailable")
        if not owner:
            validated_scope(db, group.id, actor.id)
        inbounds, _, _ = _validated_network_scope(db, group.id)
        _require_admin_network_scope(db, inbounds, target.id)
        grants = set(_permission_admin_ids(db, group.id))
        if owner and grants and target.id not in grants:
            db.add(AccessGroupAdminAccess(access_group_id=group.id, admin_id=target.id))
            db.flush()
        validated_scope(db, group.id, target.id)



def _scope(db: Session, group_id: int) -> tuple[set[str], dict[str, set[int]], set[int]]:
    inbounds = {
        row.inbound_tag
        for row in db.query(AccessGroupInbound).filter(AccessGroupInbound.access_group_id == group_id)
    }
    hosts = {tag: set() for tag in inbounds}
    for row in db.query(AccessGroupHost).filter(AccessGroupHost.access_group_id == group_id):
        hosts.setdefault(row.inbound_tag, set()).add(row.host_id)
    nodes = {
        row.node_id
        for row in db.query(AccessGroupNode).filter(AccessGroupNode.access_group_id == group_id)
    }
    return inbounds, hosts, nodes


def _validated_network_scope(
    db: Session,
    group_id: int,
) -> tuple[set[str], dict[str, set[int]], set[int]]:
    """Validate persisted network scope without re-authorizing an existing binding."""
    group = db.get(AccessGroup, group_id)
    if group is None or group.archived_at is not None:
        raise admin_hierarchy.HierarchyError(
            "access_group_unavailable", "Access Group is unavailable"
        )
    inbounds, hosts, nodes = _scope(db, group_id)
    if not inbounds or set(hosts) != inbounds or any(not hosts[tag] for tag in inbounds):
        raise admin_hierarchy.HierarchyError(
            "access_group_invalid", "Access Group has incomplete network scope"
        )
    unknown = inbounds - set(xray.config.inbounds_by_tag)
    if unknown:
        raise admin_hierarchy.HierarchyError(
            "access_group_inbound_unavailable",
            f"Access Group contains unavailable inbounds: {sorted(unknown)}",
        )
    selected_ids = {host_id for ids in hosts.values() for host_id in ids}
    active_hosts = {
        row.id: row.inbound_tag
        for row in db.query(ProxyHost.id, ProxyHost.inbound_tag)
        .filter(
            ProxyHost.id.in_(selected_ids),
            ProxyHost.is_legacy.is_(False),
            ProxyHost.is_disabled.is_(False),
            ProxyHost.address != "",
        )
        .all()
    }
    invalid = sorted(
        host_id
        for tag, host_ids in hosts.items()
        for host_id in host_ids
        if active_hosts.get(host_id) != tag
    )
    if invalid:
        raise admin_hierarchy.HierarchyError(
            "access_group_host_unavailable",
            f"Access Group contains unavailable or mismatched hosts: {invalid}",
        )
    return inbounds, hosts, nodes


def _require_admin_network_scope(
    db: Session,
    inbounds: set[str],
    admin_id: int,
) -> None:
    """Keep existing bindings inside the owning Admin's inbound ceiling."""
    settings = db.get(MarzhelpAdminSettings, admin_id)
    if settings is None:
        raise admin_hierarchy.HierarchyError("policy_missing", "Administrator policy is missing")
    if not settings.all_inbounds:
        forbidden = inbounds - set(settings.allowed_inbounds or [])
        if forbidden:
            raise admin_hierarchy.HierarchyError(
                "access_group_scope_forbidden",
                f"Access Group exceeds Admin scope: {sorted(forbidden)}",
            )


def validated_scope(
    db: Session,
    group_id: int,
    admin_id: int,
) -> tuple[set[str], dict[str, set[int]], set[int]]:
    """Resolve one active Access Group and fail closed on permission or network scope."""
    group = db.get(AccessGroup, group_id)
    if group is None or group.archived_at is not None:
        raise admin_hierarchy.HierarchyError(
            "access_group_unavailable", "Access Group is unavailable"
        )
    _require_group_access(db, group, admin_id)
    inbounds, hosts, nodes = _validated_network_scope(db, group_id)
    _require_admin_network_scope(db, inbounds, admin_id)
    return inbounds, hosts, nodes

def network_options(db: Session, actor: Admin) -> list[dict]:
    """Return active Inbound/Host choices for Owner-managed Access Groups."""
    _require_owner(db, actor)
    settings = db.get(MarzhelpAdminSettings, actor.id)
    if settings is None:
        raise admin_hierarchy.HierarchyError("policy_missing", "Administrator policy is missing")
    allowed = set(xray.config.inbounds_by_tag)
    if not settings.all_inbounds:
        allowed &= set(settings.allowed_inbounds)
    host_rows = (
        db.query(ProxyHost.id, ProxyHost.inbound_tag, ProxyHost.remark)
        .filter(
            ProxyHost.inbound_tag.in_(allowed),
            or_(ProxyHost.is_disabled.is_(False), ProxyHost.is_disabled.is_(None)),
            ProxyHost.is_legacy.is_(False),
            ProxyHost.address != "",
        )
        .order_by(ProxyHost.inbound_tag, ProxyHost.id)
        .all()
        if allowed
        else []
    )
    hosts_by_tag = {tag: [] for tag in allowed}
    for host_id, inbound_tag, remark in host_rows:
        hosts_by_tag[inbound_tag].append({"id": host_id, "remark": remark})
    return [
        {
            "tag": tag,
            "protocol": inbound.get("protocol", ""),
            "network": inbound.get("network", ""),
            "tls": inbound.get("tls", ""),
            "port": inbound.get("port"),
            "hosts": hosts_by_tag.get(tag, []),
        }
        for tag, inbound in sorted(xray.config.inbounds_by_tag.items())
        if tag in allowed
    ]


def _validate_scope(db: Session, values: AccessGroupInput) -> None:
    configured = set(xray.config.inbounds_by_tag)
    unknown = set(values.inbounds) - configured
    if unknown:
        raise admin_hierarchy.HierarchyError(
            "unknown_inbound", f"Unknown Access Group inbounds: {sorted(unknown)}"
        )
    selected_hosts = {host_id for ids in values.hosts.values() for host_id in ids}
    host_rows = (
        db.query(ProxyHost.id, ProxyHost.inbound_tag)
        .filter(ProxyHost.id.in_(selected_hosts), ProxyHost.is_legacy.is_(False),
                ProxyHost.is_disabled.is_(False), ProxyHost.address != "")
        .all()
        if selected_hosts
        else []
    )
    host_map = {row.id: row.inbound_tag for row in host_rows}
    missing = selected_hosts - set(host_map)
    mismatched = {
        host_id
        for tag, ids in values.hosts.items()
        for host_id in ids
        if host_map.get(host_id) != tag
    }
    if missing or mismatched:
        raise admin_hierarchy.HierarchyError(
            "access_group_host_invalid",
            f"Unavailable hosts: {sorted(missing)}; inbound mismatch: {sorted(mismatched)}",
        )
    if values.node_ids:
        existing_nodes = {
            row[0] for row in db.query(Node.id).filter(Node.id.in_(values.node_ids)).all()
        }
        if existing_nodes != set(values.node_ids):
            raise admin_hierarchy.HierarchyError("access_group_node_invalid", "Unknown node selected")


def _replace_scope(db: Session, group: AccessGroup, values: AccessGroupInput) -> None:
    for model in (AccessGroupHost, AccessGroupInbound, AccessGroupNode):
        db.query(model).filter(model.access_group_id == group.id).delete(synchronize_session=False)
    db.add_all(
        AccessGroupInbound(access_group_id=group.id, inbound_tag=tag) for tag in values.inbounds
    )
    db.add_all(
        AccessGroupHost(access_group_id=group.id, inbound_tag=tag, host_id=host_id)
        for tag, ids in values.hosts.items()
        for host_id in ids
    )
    db.add_all(
        AccessGroupNode(access_group_id=group.id, node_id=node_id) for node_id in values.node_ids
    )


def response(db: Session, group: AccessGroup) -> AccessGroupResponse:
    inbounds, hosts, nodes = _scope(db, group.id)
    active_count = (
        db.query(func.count(User.id))
        .filter(User.access_group_id == group.id, User.status.in_((UserStatus.active, UserStatus.on_hold)))
        .scalar()
        or 0
    )
    return AccessGroupResponse(
        id=group.id,
        owner_admin_id=group.owner_admin_id,
        name=group.name,
        description=group.description,
        node_ids=sorted(nodes),
        inbounds=sorted(inbounds),
        hosts={tag: sorted(hosts[tag]) for tag in sorted(inbounds)},
        network_status="READY" if inbounds else "NO_NETWORK_ACCESS",
        allowed_admin_ids=_allowed_admin_ids(db, group.id),
        admin_access_restricted=bool(_permission_admin_ids(db, group.id)),
        archived_at=group.archived_at,
        active_user_count=active_count,
    )


def list_groups(db: Session, actor: Admin) -> list[AccessGroup]:
    query = db.query(AccessGroup).filter(AccessGroup.archived_at.is_(None))
    groups = query.order_by(AccessGroup.name, AccessGroup.id).all()
    if admin_hierarchy.is_owner(db, actor):
        return groups

    # Selection endpoints should expose only groups that can actually be used by
    # this Admin. validated_scope applies both the explicit group permission and
    # the Admin's inbound ceiling, and also hides stale/invalid Host scopes.
    visible: list[AccessGroup] = []
    for group in groups:
        try:
            validated_scope(db, group.id, actor.id)
        except admin_hierarchy.HierarchyError:
            continue
        visible.append(group)
    return visible


def create(db: Session, actor: Admin, values: AccessGroupInput) -> AccessGroup:
    _require_owner(db, actor)
    _validate_scope(db, values)
    group = AccessGroup(
        owner_admin_id=actor.id,
        name=values.name.strip(),
        description=values.description,
    )
    db.add(group)
    db.flush()
    _replace_scope(db, group, values)
    _replace_admin_access(db, group, values)
    db.commit()
    db.refresh(group)
    return group


def selected_hosts(user, hosts):
    ids = getattr(user,"network_host_ids",None)
    if ids is None:
        return hosts
    keep = set(ids)
    return {tag: values & keep for tag,values in hosts.items() if values & keep}


def _install_network(db,user,inbounds,hosts):
    # Keep credentials for temporarily hidden protocols, including device slots.
    from app.utils.admin_plans import _apply_network_to_user
    from app.db import crud
    _apply_network_to_user(db,user,inbounds)
    if user.network_host_ids is None:
        return
    hidden=inbounds-set(selected_hosts(user,hosts))
    for proxy in user.proxies:
        for tag in hidden:
            if xray.config.inbounds_by_tag[tag]["protocol"] == proxy.type and tag not in {i.tag for i in proxy.excluded_inbounds}:
                proxy.excluded_inbounds.append(crud.get_or_create_inbound(db,tag))


def apply_to_user(db: Session, user: User, group_id: int) -> None:
    if user.admin_id is None:
        raise admin_hierarchy.HierarchyError(
            "access_group_owner_missing", "Access Group users require an administrator owner"
        )
    inbounds, hosts, _ = validated_scope(db, group_id, user.admin_id)
    from app.utils.admin_plans import _apply_network_to_user

    if user.access_group_id != group_id:
        user.network_host_ids = None
    _install_network(db,user,inbounds,hosts)
    user.access_group_id = group_id


def sync_existing_user(db: Session, user: User) -> None:
    """A bound user's network is defined by its group, not raw proxy edits."""
    if user.access_group_id is None:
        return
    if user.admin_id is None:
        raise admin_hierarchy.HierarchyError("access_group_owner_missing", "Access Group users require an administrator owner")
    inbounds, hosts, _ = _validated_network_scope(db, user.access_group_id)
    _require_admin_network_scope(db, inbounds, user.admin_id)
    from app.utils.admin_plans import _apply_network_to_user
    _install_network(db,user,inbounds,hosts)


def default_custom_group(db: Session, actor: Admin, requested_tags: set[str]) -> int | None:
    """Resolve unambiguous groups for legacy form clients without changing their API schema."""
    groups = list_groups(db, actor)
    if len(groups) == 1:
        return groups[0].id
    matching = [group.id for group in groups if _scope(db, group.id)[0] == requested_tags]
    if len(matching) == 1:
        return matching[0]
    if groups or db.query(AccessGroup.id).filter(AccessGroup.archived_at.is_(None)).first():
        raise admin_hierarchy.HierarchyError("access_group_required", "Select an authorized Access Group; no unique default")
    # Older standalone installations without any configured groups retain their
    # raw creation contract until an Owner configures network groups.
    return None


def update(db: Session, actor: Admin, group: AccessGroup, values: AccessGroupInput) -> list[int]:
    _require_owner(db, actor)
    _validate_scope(db, values)
    group.name = values.name.strip()
    group.description = values.description
    _replace_scope(db, group, values)
    _replace_admin_access(db, group, values)
    db.flush()
    users = (
        db.query(User)
        .filter(User.access_group_id == group.id)
        .order_by(User.id)
        .all()
    )
    inbounds, hosts, _ = _validated_network_scope(db, group.id)
    from app.utils.admin_plans import _apply_network_to_user

    for user in users:
        # This is maintenance of an existing binding, not a new selection.
        # Permission revocation is intentionally ignored, but the owning Admin's
        # inbound ceiling remains fail-closed.
        if user.admin_id is None:
            raise admin_hierarchy.HierarchyError(
                "access_group_owner_missing", "Access Group users require an administrator owner"
            )
        _require_admin_network_scope(db, inbounds, user.admin_id)
        subset = selected_hosts(user,hosts)
        if not subset:
            raise admin_hierarchy.HierarchyError("host_change_would_invalidate_access_group","Restore custom network first")
        _install_network(db,user,inbounds,hosts)
        user.access_group_id = group.id
        sync_device_slots(db, user)
    active_ids = [user.id for user in users if user.status in (UserStatus.active, UserStatus.on_hold)]
    db.commit()
    return active_ids


def archive(db: Session, actor: Admin, group: AccessGroup) -> None:
    _require_owner(db, actor)
    active_users = (
        db.query(func.count(User.id))
        .filter(User.access_group_id == group.id, User.status.in_((UserStatus.active, UserStatus.on_hold)))
        .scalar()
        or 0
    )
    if active_users:
        raise admin_hierarchy.HierarchyError(
            "access_group_in_use", "Access Group cannot be archived while active users reference it"
        )
    group.archived_at = datetime.utcnow()
    db.commit()


def host_scope(db: Session, user: User) -> dict[str, set[int]] | None:
    if getattr(user, "access_group_id", None) is None:
        return None
    try:
        inbounds, hosts, _ = _validated_network_scope(db, user.access_group_id)
        if user.admin_id is None:
            return {}
        _require_admin_network_scope(db, inbounds, user.admin_id)
    except admin_hierarchy.HierarchyError:
        return {}
    return selected_hosts(user,hosts)


def host_scopes(
    db: Session,
    users: list[User],
) -> dict[int, dict[str, set[int]] | None]:
    """Resolve Access Group Host scopes for a bounded User page with fixed query count."""
    result = {user.id: None for user in users}
    group_ids = sorted(
        {user.access_group_id for user in users if user.access_group_id is not None}
    )
    if not group_ids:
        return result
    active_group_rows = (
        db.query(AccessGroup.id, AccessGroup.owner_admin_id)
        .filter(AccessGroup.id.in_(group_ids), AccessGroup.archived_at.is_(None))
        .all()
    )
    active_groups = {row[0] for row in active_group_rows}
    group_owners = {row[0]: row[1] for row in active_group_rows}
    group_inbounds = {group_id: set() for group_id in active_groups}
    for group_id, tag in (
        db.query(AccessGroupInbound.access_group_id, AccessGroupInbound.inbound_tag)
        .filter(AccessGroupInbound.access_group_id.in_(active_groups))
        .all()
    ):
        group_inbounds[group_id].add(tag)
    group_hosts = {group_id: {} for group_id in active_groups}
    host_ids: set[int] = set()
    for group_id, tag, host_id in (
        db.query(
            AccessGroupHost.access_group_id,
            AccessGroupHost.inbound_tag,
            AccessGroupHost.host_id,
        )
        .filter(AccessGroupHost.access_group_id.in_(active_groups))
        .all()
    ):
        group_hosts[group_id].setdefault(tag, set()).add(host_id)
        host_ids.add(host_id)
    active_hosts = {
        row.id: row.inbound_tag
        for row in db.query(ProxyHost.id, ProxyHost.inbound_tag)
        .filter(
            ProxyHost.id.in_(host_ids),
            ProxyHost.is_legacy.is_(False),
            ProxyHost.is_disabled.is_(False),
            ProxyHost.address != "",
        )
        .all()
    }
    admin_ids = sorted({user.admin_id for user in users if user.admin_id is not None})
    settings_by_admin = {
        row.admin_id: row
        for row in db.query(MarzhelpAdminSettings)
        .filter(MarzhelpAdminSettings.admin_id.in_(admin_ids))
        .all()
    }
    permission_rows = (
        db.query(AccessGroupAdminAccess.access_group_id, AccessGroupAdminAccess.admin_id)
        .filter(AccessGroupAdminAccess.access_group_id.in_(active_groups))
        .all()
    )
    restricted_groups = {row[0] for row in permission_rows}
    allowed_admins_by_group: dict[int, set[int]] = {}
    for group_id, admin_id in permission_rows:
        allowed_admins_by_group.setdefault(group_id, set()).add(admin_id)
    configured = set(xray.config.inbounds_by_tag)
    for user in users:
        group_id = user.access_group_id
        if group_id is None:
            continue
        inbounds = group_inbounds.get(group_id, set())
        hosts = group_hosts.get(group_id, {})
        settings = settings_by_admin.get(user.admin_id)
        allowed = (
            configured
            if settings is not None and settings.all_inbounds
            else set(settings.allowed_inbounds or []) if settings is not None else set()
        )
        # Batched Host scope resolution serves already-bound users. Permission
        # revocation blocks future selection but must not invalidate these bindings.
        valid = (
            bool(inbounds)
            and set(hosts) == inbounds
            and all(hosts.get(tag) for tag in inbounds)
            and inbounds <= configured
            and inbounds <= allowed
            and all(
                active_hosts.get(host_id) == tag
                for tag, ids in hosts.items()
                for host_id in ids
            )
        )
        result[user.id] = selected_hosts(user,hosts) if valid else {}
    return result


def user_node_scope(user: User) -> set[int] | None:
    """None means unrestricted; an empty set fails closed for unavailable groups."""
    if getattr(user, "access_group_id", None) is None:
        return None
    db = object_session(user)
    if db is None:
        return set()
    try:
        _, _, nodes = _validated_network_scope(db, user.access_group_id)
    except admin_hierarchy.HierarchyError:
        return set()
    return nodes or None



def user_inbound_scope(user: User) -> set[str] | None:
    """Return the allowed current Inbound tags of an existing group binding.

    None means a legacy/form user without an Access Group; an empty set denies
    all Inbounds when an assigned group is missing, invalid, or exceeds Admin scope.
    """
    group_id = getattr(user, "access_group_id", None)
    db = object_session(user)
    if group_id is None:
        # Legacy Form users may be unrestricted, but Plan users must have a group.
        if db is None or user.id is None:
            return set()
        plan_bound = db.query(UserPlanAssignment.id).filter(
            UserPlanAssignment.user_id == user.id
        ).first()
        return set() if plan_bound else None
    if db is None or user.admin_id is None:
        return set()
    try:
        inbounds, hosts, _ = _validated_network_scope(db, group_id)
        _require_admin_network_scope(db, inbounds, user.admin_id)
        inbounds=set(selected_hosts(user,hosts))
    except admin_hierarchy.HierarchyError:
        return set()
    return inbounds


def filter_node_config(config, node_id: int | None):
    """Enforce bound Access Group Inbounds and Nodes on every core start/reconnect.

    An explicit group binding is an allowlist, not a snapshot of exclusions.
    In particular, newly configured Inbounds never grant access implicitly.
    """
    from app.db import GetDB

    with GetDB() as db:
        rows = (
            db.query(User.id, User.admin_id, User.access_group_id, AccessGroupNode.node_id,User.network_host_ids)
            .outerjoin(AccessGroupNode, AccessGroupNode.access_group_id == User.access_group_id)
            .filter(User.access_group_id.isnot(None))
            .all()
        )
        # A Plan-assigned User without its required Access Group is denied.
        ungrouped_plan_users = {
            row[0] for row in db.query(UserPlanAssignment.user_id)
            .join(User, User.id == UserPlanAssignment.user_id)
            .filter(User.access_group_id.is_(None)).all()
        }
        group_ids = sorted({row[2] for row in rows})
        scopes = {}
        for group_id in group_ids:
            try:
                scopes[group_id] = _validated_network_scope(db, group_id)
            except admin_hierarchy.HierarchyError:
                scopes[group_id] = None
        admin_group_allowed = {}
        for _, admin_id, group_id, _, _ids in rows:
            key = (admin_id, group_id)
            if key in admin_group_allowed:
                continue
            inbounds = scopes.get(group_id)
            if inbounds is None or admin_id is None:
                admin_group_allowed[key] = False
                continue
            try:
                _require_admin_network_scope(db, inbounds[0], admin_id)
                admin_group_allowed[key] = True
            except admin_hierarchy.HierarchyError:
                admin_group_allowed[key] = False

    bound_users = {}
    blocked = set(ungrouped_plan_users)
    restricted = {}
    for user_id, admin_id, group_id, selected_node,ids in rows:
        if ids is not None and scopes.get(group_id):
            keep=set(ids)
            restricted[user_id]={tag for tag,values in scopes[group_id][1].items() if values & keep}
        bound_users[user_id] = group_id
        scope = scopes.get(group_id)
        if scope is None or not admin_group_allowed.get((admin_id, group_id), False):
            blocked.add(user_id)
        elif scope[2] and node_id not in scope[2]:
            blocked.add(user_id)

    result = config.copy()
    for inbound in result.get("inbounds", []):
        tag = inbound.get("tag")
        settings = inbound.get("settings", {})
        if "clients" not in settings:
            continue
        filtered = []
        for client in settings["clients"]:
            prefix = str(client.get("email", "")).split(".", 1)[0]
            if not prefix.isdigit():
                filtered.append(client)
                continue
            user_id = int(prefix)
            group_id = bound_users.get(user_id)
            if user_id in blocked or (user_id in restricted and tag not in restricted[user_id]) or (
                group_id is not None
                and (scopes.get(group_id) is None or tag not in scopes[group_id][0])
            ):
                continue
            filtered.append(client)
        settings["clients"] = filtered
    return result


def propagate_host_changes(
    db: Session,
    *,
    replacement_ids: dict[int, int],
    removed_ids: set[int],
) -> list[int]:
    changed_ids = set(replacement_ids) | removed_ids
    if not changed_ids:
        return []
    rows = (
        db.query(AccessGroupHost)
        .filter(AccessGroupHost.host_id.in_(changed_ids))
        .with_for_update()
        .all()
    )
    affected_groups = {row.access_group_id for row in rows}
    for row in rows:
        replacement = replacement_ids.get(row.host_id)
        if replacement is not None:
            row.host_id = replacement
        elif row.host_id in removed_ids:
            db.delete(row)
    db.flush()
    synced = []
    for group_id in sorted(affected_groups):
        inbounds, hosts, _ = _scope(db, group_id)
        if set(hosts) != inbounds or any(not hosts[tag] for tag in inbounds):
            raise admin_hierarchy.HierarchyError(
                "host_change_would_invalidate_access_group",
                f"Host change would leave Access Group {group_id} without explicit host access",
            )
        users = (
            db.query(User)
            .filter(User.access_group_id == group_id)
            .order_by(User.id)
            .all()
        )
        inbounds, _, _ = _validated_network_scope(db, group_id)
        from app.utils.admin_plans import _apply_network_to_user

        for user in users:
            # Host maintenance resyncs an existing binding; it is not a new
            # Access Group selection, so permission is intentionally not
            # re-evaluated. The owning Admin's inbound ceiling still applies.
            if user.admin_id is None:
                raise admin_hierarchy.HierarchyError(
                    "access_group_owner_missing", "Access Group users require an administrator owner"
                )
            _require_admin_network_scope(db, inbounds, user.admin_id)
            if user.network_host_ids is not None:
                user.network_host_ids=sorted({replacement_ids.get(i,i) for i in user.network_host_ids if i not in removed_ids or i in replacement_ids})
            subset=selected_hosts(user,hosts)
            if not subset:
                raise admin_hierarchy.HierarchyError("host_change_would_invalidate_access_group","Restore custom network first")
            _install_network(db,user,inbounds,hosts)
            if user.status in (UserStatus.active, UserStatus.on_hold):
                synced.append(user.id)
    return synced
