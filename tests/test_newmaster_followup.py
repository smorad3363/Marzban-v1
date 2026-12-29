from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest

from app.db import crud
from app.db.models import UserUsageResetLogs
from app.models.admin import ManagedAdminCreate
from app.models.user import UserStatus, UserStatusCreate
from app.utils import admin_plans, marzhelp_policy
from app.utils.api_errors import http_error_detail
from app.utils.user_duration import validate_new_user
from test_financial_controls import tree
from test_stage5_restricted_creation_namespace import db, _network


@pytest.mark.parametrize("policy", [None, {}, {"billing_mode": "USED_TRAFFIC"}])
def test_new_admin_manual_reset_depends_on_mode(policy):
    data = {"username": "newadmin", "password": "valid-password", "phone": "09123456789"}
    if policy is not None:
        data["policy"] = policy
    assert ManagedAdminCreate.model_validate(data).policy.prevent_user_reset is (not policy or policy.get("billing_mode") != "USED_TRAFFIC")


def test_new_admin_explicit_manual_reset_grant_is_preserved():
    data = {"username": "newadmin", "password": "valid-password", "phone": "09123456789",
            "policy": {"prevent_user_reset": False}}
    assert ManagedAdminCreate.model_validate(data).policy.prevent_user_reset is False


@pytest.mark.parametrize("legacy_status", ["active", "on_hold"])
def test_new_plan_waits_for_first_use_even_with_legacy_active_argument(db, monkeypatch, legacy_status):
    session, _ = db
    tag, _ = _network(session, monkeypatch)
    version = SimpleNamespace(duration_days=30, data_limit=1024, concurrent_user_limit=1,
                              reset_strategy="no_reset")
    payload = admin_plans._plan_user_payload(version, "new_customer", legacy_status, None, {tag})
    assert payload.status == UserStatusCreate.on_hold
    assert payload.expire is None
    assert payload.on_hold_expire_duration == 30 * 86400
    assert payload.on_hold_timeout is None
    validate_new_user(payload)


def test_bulk_reset_and_delete_keep_lifetime_used_traffic(tree):
    session, owner, child, user, settings = tree
    settings.billing_mode = "USED_TRAFFIC"
    settings.prevent_user_reset = False
    user.used_traffic = 700
    session.add(UserUsageResetLogs(user_id=user.id, used_traffic_at_reset=300))
    session.commit()
    assert marzhelp_policy.used_traffic_spend(session, child.id) == 1000
    crud.reset_all_users_data_usage(session, child)
    session.refresh(user)
    assert user.used_traffic == 0
    assert marzhelp_policy.used_traffic_spend(session, child.id) == 1000
    user.used_traffic = 200
    session.commit()
    with pytest.raises(ValueError):
        crud.remove_user(session, user)
    user.status = UserStatus.expired
    session.commit()
    crud.remove_user(session, user)
    assert marzhelp_policy.used_traffic_spend(session, child.id) == 1200


@pytest.mark.parametrize("code", [
    "traffic_exhausted", "access_group_scope_forbidden", "refund_review_required",
    "max_users_exceeded", "trial_quota_exhausted", "reset_forbidden",
])
def test_commercial_errors_have_specific_safe_persian_messages(code):
    result = http_error_detail(403, {"code": code, "message": "SELECT password FROM admins"}, "req-test")
    assert result["error_code"] == code
    assert result["message_fa"] != "اجازه انجام این عملیات را ندارید."
    assert "SELECT" not in result["message_fa"]
    assert result["request_id"] == "req-test"


def test_manual_reset_permission_does_not_block_owner_or_scheduled_reset(tree):
    session, owner, child, user, settings = tree
    settings.billing_mode = "USED_TRAFFIC"
    settings.prevent_user_reset = True
    user.used_traffic = 500
    session.commit()
    with pytest.raises(marzhelp_policy.MarzhelpPolicyError) as err:
        crud.reset_user_data_usage(session, user, actor=child)
    assert err.value.code == "reset_forbidden"
    session.rollback()
    crud.reset_user_data_usage(session, user, actor=owner)
    assert user.used_traffic == 0
    assert marzhelp_policy.used_traffic_spend(session, child.id) == 500
    user.used_traffic = 100
    session.commit()
    crud.reset_user_data_usage(session, user, scheduled=True)
    assert marzhelp_policy.used_traffic_spend(session, child.id) == 600


def test_waiting_user_activation_is_deferred_and_atomic(tree):
    session, owner, child, user, settings = tree
    settings.billing_mode = "USED_TRAFFIC"
    now = datetime.utcnow()
    user.status = UserStatus.on_hold
    user.expire = None
    user.created_at = now - timedelta(minutes=5)
    user.last_status_change = user.created_at
    user.edit_at = None
    user.online_at = None
    user.on_hold_timeout = now - timedelta(minutes=1)
    user.on_hold_expire_duration = 30 * 86400
    session.commit()
    assert crud.activate_waiting_user(session, user, now) is None
    assert user.status == UserStatus.on_hold and user.expire is None
    user.online_at = now - timedelta(seconds=5)
    session.commit()
    activated = crud.activate_waiting_user(session, user, now)
    assert activated.status == UserStatus.active
    assert activated.expire == int((now - timedelta(seconds=5)).timestamp()) + 30 * 86400
    assert activated.on_hold_expire_duration is None
    assert crud.activate_waiting_user(session, user, now) is None


@pytest.mark.parametrize("kind", ["absolute", "duration", "unlimited"])
def test_all_owner_creations_wait_for_first_use(db, monkeypatch, kind):
    from app.models.user import UserCreate
    from app.utils import admin_hierarchy
    from test_stage5_restricted_creation_namespace import _admin
    session, _ = db
    tag, _ = _network(session, monkeypatch)
    owner, _ = _admin(session, "first-use-owner")
    owner.is_sudo = True
    session.commit()
    admin_hierarchy.set_owner(session, owner.username)
    now = datetime.utcnow()
    from datetime import timezone
    payload = UserCreate(username="first_use_customer", proxies={"vless": {}}, inbounds={"vless": [tag]},
                         status="on_hold" if kind == "duration" else "active",
                         expire=int(now.replace(tzinfo=timezone.utc).timestamp()) + 30*86400 if kind == "absolute" else None,
                         on_hold_expire_duration=30*86400 if kind == "duration" else None,
                         on_hold_timeout=now-timedelta(seconds=1))
    user = crud.create_user(session, payload, admin=owner)
    assert user.status == UserStatus.on_hold and user.expire is None and user.on_hold_timeout is None
    duration = user.on_hold_expire_duration
    if kind == "unlimited":
        assert duration is None
    else:
        assert 30*86400-2 <= duration <= 30*86400
    assert crud.activate_waiting_user(session, user, now+timedelta(days=1)) is None
    user.online_at = now+timedelta(days=2)
    session.commit()
    assert crud.activate_waiting_user(session, user, user.online_at).status == UserStatus.active
    assert user.expire == (int(user.online_at.replace(tzinfo=timezone.utc).timestamp())+duration if duration else None)
    assert crud.activate_waiting_user(session, user, user.online_at) is None


def test_waiting_allocated_duration_extension_is_forbidden(db, monkeypatch):
    from app.models.user import UserModify
    from test_stage5_restricted_creation_namespace import _delegated_fixture, _delegate_raw
    from app.db.models import User, AdminMoneyTransaction
    session, _ = db
    owner, child, settings, tag, group = _delegated_fixture(session, monkeypatch, "ALLOCATED_TRAFFIC")
    result = _delegate_raw(session, owner, child, tag, group)
    user = session.query(User).filter_by(username=result.username).one()
    before = settings.money_balance_toman
    allowance = settings.user_limit
    original=user.on_hold_expire_duration
    for patch in (dict(on_hold_expire_duration=365*86400),dict(note="blocked"),dict(data_limit=123)):
        with pytest.raises(marzhelp_policy.MarzhelpPolicyError):
            crud.update_user(session,user,UserModify(**patch),actor=child)
    assert user.on_hold_expire_duration==original and user.expire is None
    assert settings.money_balance_toman==before and settings.user_limit==allowance
    for status in ("disabled","active"):
        crud.update_user(session,user,UserModify(status=status),actor=child)
    assert user.status==UserStatus.on_hold and not user.expire


def test_metered_network_and_volume(db,monkeypatch):
    from app.models.user import UserModify
    from test_stage5_restricted_creation_namespace import _delegated_fixture, _delegate_raw
    from app.db.models import User
    from app.utils import access_groups
    session,_=db
    owner,child,settings,tag,group=_delegated_fixture(session,monkeypatch,"USED_TRAFFIC")
    result=_delegate_raw(session,owner,child,tag,group)
    user=session.query(User).filter_by(username=result.username).one()
    settings.user_creation_mode_id=2
    session.commit()
    hosts=access_groups.host_scope(session,user)
    ids=list(hosts[tag])
    for patch in (dict(network_host_ids=ids),dict(expire=123),dict(note="blocked"),dict(data_limit=0)):
        with pytest.raises(marzhelp_policy.MarzhelpPolicyError):
            crud.update_user(session,user,UserModify(**patch),actor=child)
    crud.update_user(session,user,UserModify(data_limit=3*1024**3,on_hold_expire_duration=60*86400),actor=child)
    assert user.data_limit==3*1024**3 and not user.expire
    for value in (ids,None):
        crud.update_user(session,user,UserModify(network_host_ids=value),actor=owner)
        assert user.network_host_ids==value
        assert access_groups.host_scopes(session,[user])[user.id]==hosts
    user.data_limit=None
    session.commit()
    with pytest.raises(marzhelp_policy.MarzhelpPolicyError):
        crud.update_user(session,user,UserModify(data_limit=1024),actor=child)
    crud.update_user(session,user,UserModify(status="disabled"),actor=child)
    assert user.status==UserStatus.disabled
