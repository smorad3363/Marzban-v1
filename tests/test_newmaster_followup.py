from types import SimpleNamespace

import pytest

from app.db import crud
from app.db.models import UserUsageResetLogs
from app.models.admin import ManagedAdminCreate
from app.models.user import UserStatusCreate
from app.utils import admin_plans, marzhelp_policy
from app.utils.api_errors import http_error_detail
from app.utils.user_duration import validate_new_user
from test_financial_controls import tree
from test_stage5_restricted_creation_namespace import db, _network


@pytest.mark.parametrize("policy", [None, {}, {"billing_mode": "USED_TRAFFIC"}])
def test_new_admin_manual_reset_is_denied_by_default(policy):
    data = {"username": "newadmin", "password": "valid-password", "phone": "09123456789"}
    if policy is not None:
        data["policy"] = policy
    assert ManagedAdminCreate.model_validate(data).policy.prevent_user_reset is True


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
    crud.remove_user(session, user)
    assert marzhelp_policy.used_traffic_spend(session, child.id) == 1200


@pytest.mark.parametrize("code", [
    "traffic_exhausted", "access_group_scope_forbidden", "refund_review_required",
    "max_users_exceeded", "renewal_quota_exhausted", "reset_forbidden",
])
def test_commercial_errors_have_specific_safe_persian_messages(code):
    result = http_error_detail(403, {"code": code, "message": "SELECT password FROM admins"}, "req-test")
    assert result["error_code"] == code
    assert result["message_fa"] != "اجازه انجام این عملیات را ندارید."
    assert "SELECT" not in result["message_fa"]
    assert result["request_id"] == "req-test"
