from datetime import datetime
import pytest
from app.db import crud
from app.db.models import AdminMoneyTransaction, AdminAccountAlert, AdminAuditLog, UserUsageResetLogs
from app.models.user import UserStatus
from app.models.admin import ManagedAdminCreate
from app.utils import admin_hierarchy, marzhelp_policy, user_deletion_finance as refunds, financial_controls
from test_financial_controls import tree, paid


@pytest.mark.parametrize("mode", ["USED_TRAFFIC", "ALLOCATED_TRAFFIC"])
def test_minimal_admin_defaults(mode):
    payload = ManagedAdminCreate(username="freshseller", password="Example-only-123", policy={"billing_mode":mode})
    assert payload.admin_creation_limit == 0 and not payload.can_create_admins
    assert payload.user_creation_mode == "PLAN_ONLY"
    assert not payload.policy.manual_refund_enabled
    assert payload.policy.financial_disable_percent == 20
    assert payload.policy.financial_freeze_percent == 10
    assert payload.policy.prevent_user_reset == (mode == "ALLOCATED_TRAFFIC")


@pytest.mark.parametrize("status", ["active", "disabled", "on_hold"])
@pytest.mark.parametrize("signal", ["online_at", "usage", "history"])
def test_connected_service_cannot_be_deleted(tree, status, signal):
    db, owner, child, user, settings = tree
    paid(db,owner,child,user)
    user.expire = None
    user.status = UserStatus(status)
    if signal == "online_at":
        user.online_at = datetime.utcnow()
    elif signal == "usage":
        user.used_traffic = 1
    else:
        db.add(UserUsageResetLogs(user_id=user.id, used_traffic_at_reset=1))
    db.commit()
    with pytest.raises(admin_hierarchy.HierarchyError) as err:
        crud.remove_users(db,[user])
    assert err.value.code == "connected_delete_forbidden"
    db.rollback()
    assert settings.money_balance_toman == 1000


@pytest.mark.parametrize("status", ["expired", "limited"])
def test_ended_service_deleted_without_returning_consumption(tree, status):
    db, owner, child, user, settings = tree
    paid(db,owner,child,user)
    user.status = UserStatus(status)
    user.online_at = datetime.utcnow()
    user.used_traffic = user.data_limit if status == "limited" else 10
    db.commit()
    crud.remove_user(db,user)
    assert settings.money_balance_toman == 1000


def test_unused_refund_once_with_audit(tree):
    db, owner, child, user, settings = tree
    paid(db,owner,child,user)
    first = refunds.request_deletion(db,child,user,refund_requested=False)
    assert first.refund_toman == 1000
    assert refunds.request_deletion(db,child,user,refund_requested=False).id == first.id
    crud.remove_user(db,user)
    assert settings.money_balance_toman == 2000
    assert db.query(AdminMoneyTransaction).filter_by(operation_type="purchase_refund").count() == 1
    assert db.query(AdminAuditLog).filter_by(action="user.refund").count() == 1
    assert db.query(AdminAccountAlert).filter_by(kind="purchase_refund").count() == 1


@pytest.mark.parametrize("mode,limit", [("ALLOCATED_TRAFFIC",1000),("ALLOCATED_TRAFFIC",0),("USED_TRAFFIC",0)])
def test_reset_denied_even_by_owner(tree, mode, limit):
    db, owner, child, user, settings = tree
    settings.billing_mode = mode
    settings.prevent_user_reset = False
    user.data_limit = limit
    db.commit()
    with pytest.raises(marzhelp_policy.MarzhelpPolicyError):
        crud.reset_user_data_usage(db,user,actor=owner)



def test_reset_affordance_matches_policy(tree):
    from app.utils.admin_plans import _reset_candidates
    from app.db.models import NextPlan
    db, owner, child, user, settings = tree
    def allowed(actor):
        return _reset_candidates(db, [user], actor, {child.id:settings})
    assert not allowed(owner)
    settings.billing_mode = "USED_TRAFFIC"
    settings.prevent_user_reset = False
    db.commit()
    assert allowed(child) == allowed(owner) == {user.id}
    settings.prevent_user_reset = True
    assert not allowed(child)
    assert allowed(owner) == {user.id}
    user.data_limit = None
    assert not allowed(owner)
    user.data_limit = 5
    user.next_plan = NextPlan(data_limit=5, expire=None)
    assert not allowed(owner)


def test_last_short_esfand_boundary():
    import jdatetime
    from app.utils.trials import period_start
    year = next(y for y in range(1403,1410) if not jdatetime.date(y,12,29).isleap())
    last = jdatetime.date(year,12,29).togregorian()
    assert period_start(last) == last
    assert period_start(jdatetime.date(year+1,1,1).togregorian()) == last
