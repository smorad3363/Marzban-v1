"""Regressions from observed live Admin failures; production disables autoflush."""
from datetime import datetime, timedelta, timezone
import importlib.util

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import BackgroundTasks
from starlette.requests import Request

from app.db.models import Admin, MarzhelpAdminSubscriptionModePermission, AdminAccountAlert, AdminMoneyTransaction, AdminSuspensionUser, MarzhelpAdminSettings, OwnerDurationPreset, User, UserPlanAssignment
from app.models.admin import Admin as APIAdmin, ManagedAdminCreate, MarzhelpAdminPolicy
from app.models.admin_hierarchy import PlanCreate, PlanVersionInput
from app.models.user import UserStatus
from app.routers import admin as admin_api, admin_hierarchy as hierarchy_api
from app.utils import admin_hierarchy, admin_plans, financial_controls, money_billing, owner_pricing, trials
from test_financial_controls import tree
from test_stage6_trials import db as trial_db


def request():
    return Request({"type": "http", "method": "POST", "path": "/api/admin-management", "headers": []})


def test_initial_credit_and_repeated_grants_survive_reload_and_replay(tree):
    db, owner, _, _, _ = tree
    result = admin_api.create_managed_admin(request(), ManagedAdminCreate(
        username="funded-new", password="secret123", initial_money_credit_toman=10000,
        policy=MarzhelpAdminPolicy(billing_mode="ALLOCATED_TRAFFIC"),
    ), db, APIAdmin(username=owner.username, is_sudo=True))
    settings = db.get(MarzhelpAdminSettings, result.id)
    assert result.policy.money_balance_toman == settings.money_balance_toman == 10000
    child = db.get(Admin, result.id)
    for i in range(2):
        money_billing.transfer_money(db, actor=owner, parent=owner, child=child, amount_toman=1000,
                                     operation_type="grant", idempotency_key=f"grant-repeat-{i}")
        db.commit(); db.refresh(settings)
        assert settings.money_balance_toman == 11000 + i * 1000
    _, created = money_billing.transfer_money(db, actor=owner, parent=owner, child=child, amount_toman=1000,
                                             operation_type="grant", idempotency_key="grant-repeat-1")
    assert not created and settings.money_balance_toman == 12000
    assert sum(r.delta_toman for r in db.query(AdminMoneyTransaction).filter_by(admin_id=child.id)) == 12000


def test_legacy_debt_suspension_has_resume_action_and_restores_only_valid_users(tree):
    db, owner, child, active, settings = tree
    db.add(MarzhelpAdminSubscriptionModePermission(admin_id=child.id, mode="limited_traffic_unlimited_devices")); db.commit()
    expired = User(username="legacy-expired", admin_id=child.id, status=UserStatus.active, expire=1)
    manual = User(username="legacy-manual", admin_id=child.id, status=UserStatus.active)
    db.add_all([expired, manual]); db.commit()
    admin_hierarchy.suspend_admin(db, actor=owner, target=child, reason_id=2)
    db.refresh(settings)
    response = admin_api.managed_admin_response(db, child, settings)
    assert response.account_status == "SUSPENDED" and response.active_owner_freeze_event_id is None
    financial_controls.mark_manual_status(db, manual); db.commit()
    admin_hierarchy.resume_admin(db, actor=owner, target=child)
    assert settings.account_status_id == 1 and active.status == UserStatus.active
    assert expired.status == UserStatus.expired and manual.status == UserStatus.disabled


def test_legacy_resume_refuses_debt_and_owner_freeze(tree):
    db, owner, child, _, settings = tree
    db.add(MarzhelpAdminSubscriptionModePermission(admin_id=child.id, mode="limited_traffic_unlimited_devices")); db.commit()
    admin_hierarchy.suspend_admin(db, actor=owner, target=child, reason_id=2)
    db.refresh(settings)
    settings.money_balance_toman = -400; db.commit()
    with pytest.raises(admin_hierarchy.HierarchyError, match="condition is still active"):
        admin_hierarchy.resume_admin(db, actor=owner, target=child)
    db.rollback()
    settings.money_balance_toman = 1000; db.commit()
    admin_hierarchy.resume_admin(db, actor=owner, target=child)
    event, _ = admin_hierarchy.freeze_admin(db, actor=owner, target=child, reason_id=1, idempotency_key="manual-freeze-regression")
    assert admin_api.managed_admin_response(db, child, settings).active_owner_freeze_event_id == event.id
    with pytest.raises(admin_hierarchy.HierarchyError, match="Owner Freeze"):
        admin_hierarchy.resume_admin(db, actor=owner, target=child)


def test_alerts_return_scoped_admin_usernames(tree):
    db, owner, child, _, _ = tree
    db.add(AdminAccountAlert(admin_id=child.id, event_key="low-credit-name", kind="low")); db.commit()
    result = hierarchy_api.requests_alerts(None, None, db, APIAdmin(username=owner.username, is_sudo=True))
    assert result['alerts'][0]['admin_username'] == child.username
    assert result['alerts'][0]['admin_id'] == child.id


@pytest.mark.parametrize('days', [1,30,31,45,59,60,180,365,1000])
def test_arbitrary_days_use_capped_daily_curve(tree, days):
    db, _, _, _, settings = tree
    db.add_all([OwnerDurationPreset(duration_days=30, multiplier_basis_points=10000), OwnerDurationPreset(duration_days=60, multiplier_basis_points=13000, enabled=False)])
    db.commit()
    expire = int((datetime.now(timezone.utc) + timedelta(days=days)).timestamp())
    factor = owner_pricing.duration_multiplier_basis_points(days)
    assert owner_pricing.duration_preset(db, expire).multiplier_basis_points == factor
    assert owner_pricing.form_price(db, settings, data_limit=1024**3, expire=expire) == (factor + 9) // 10
    assert owner_pricing.duration_days_preset(db, 100000).multiplier_basis_points == 12000


def test_usage_factor_settles_exactly_without_changing_real_usage(tree):
    db, _, child, user, settings = tree
    settings.billing_mode = "USED_TRAFFIC"
    settings.used_traffic_price_per_gib_toman = 1000
    settings.money_balance_toman = 10000
    settings.usage_billing_remainder = 0; db.commit()
    original_usage = user.used_traffic
    # Fractional samples must give the same result as one full GiB at 1.3x.
    for value in [1, 3, 1024**3 - 4]:
        money_billing.settle_used_traffic(db, {child.id: value}, weighted_usage={child.id: value * 13000})
        db.commit()
    assert settings.money_balance_toman == 8700
    assert settings.usage_billing_remainder == settings.usage_billing_fraction == 0
    assert user.used_traffic == original_usage


def test_trial_can_renew_once_per_quota_and_cannot_convert_paid_user(trial_db):
    db, owner, tag, host, group_id = trial_db
    plan = admin_plans.create_plan(db, owner, PlanCreate(name="renewable trial", is_trial=True, version=PlanVersionInput(data_limit=1024**3, duration_days=1)))
    user, _, _ = admin_plans.create_user_from_plan(db, actor=owner, plan_id=plan.id, username="trial-renew", status="active", note=None, idempotency_key="trial-new-renew", access_group_id=group_id)
    settings = db.get(MarzhelpAdminSettings, owner.id)
    from datetime import datetime
    from app.db import crud
    before = settings.trial_quota
    user.used_traffic = 123
    user.online_at = datetime.utcnow()
    db.commit()
    assert crud.activate_waiting_user(db, user, datetime.utcnow()) is not None
    expire = user.expire
    _, assignment, changed = admin_plans.renew_user_from_plan(db, actor=owner, user=user, plan_id=plan.id, idempotency_key="trial-renew-once")
    assert changed and assignment.is_trial and settings.trial_quota == before - 1
    assert user.expire == expire + 86400 and user.used_traffic == 0
    assert user.lifetime_used_traffic == 123
    assert not admin_plans.renew_user_from_plan(db, actor=owner, user=user, plan_id=plan.id, idempotency_key="trial-renew-once")[2]
    assert settings.trial_quota == before - 1
    settings.trial_quota = 0; db.commit()
    with pytest.raises(admin_hierarchy.HierarchyError, match="quota is exhausted"):
        admin_plans.renew_user_from_plan(db, actor=owner, user=user, plan_id=plan.id, idempotency_key="trial-no-quota")
    db.rollback()
    assignment.is_trial = False; db.commit()
    with pytest.raises(admin_hierarchy.HierarchyError, match="paid User"):
        admin_plans.renew_user_from_plan(db, actor=owner, user=user, plan_id=plan.id, idempotency_key="trial-cannot-free")


def test_trial_management_is_limited_to_requested_billing_modes(tree):
    db, owner, child, _, settings = tree
    settings.billing_mode = "USED_TRAFFIC"; db.commit()
    with pytest.raises(admin_hierarchy.HierarchyError, match="only for Plan"):
        trials.adjust_quota(db, actor=owner, target=child, amount=5, operation="grant", idempotency_key="trial-used-block", note=None)
    for mode in ["ALLOCATED_TRAFFIC", "USER_CREDIT"]:
        settings.billing_mode = mode; db.commit()
        trials.adjust_quota(db, actor=owner, target=child, amount=5, operation="grant", idempotency_key=f"trial-grant-{mode}", note=None)
        db.commit()
        trials.consume_quota(db, child, settings); db.commit()
        trials.reset_quota(db, actor=owner, target=child, idempotency_key=f"trial-reset-{mode}", note=None); db.commit()
        assert settings.trial_quota == settings.trial_quota_limit and settings.trials_used == 0


def test_duration_migration_replay_preserves_existing_data():
    spec = importlib.util.spec_from_file_location('duration_migration', 'app/db/migrations/versions/a3d7e9f1b620_form_duration_billing_snapshot.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    engine = sa.create_engine('sqlite://')
    with engine.begin() as connection:
        connection.execute(sa.text('CREATE TABLE users (id INTEGER PRIMARY KEY, used_traffic BIGINT)'))
        connection.execute(sa.text('CREATE TABLE marzhelp_admin_settings (admin_id INTEGER PRIMARY KEY, money_balance_toman BIGINT, usage_billing_remainder BIGINT)'))
        connection.execute(sa.text('INSERT INTO users VALUES (1,123)'))
        connection.execute(sa.text('INSERT INTO marzhelp_admin_settings VALUES (1,456,789)'))
        with Operations.context(MigrationContext.configure(connection)):
            module.upgrade(); module.upgrade()
        assert tuple(connection.execute(sa.text('SELECT used_traffic,form_duration_days,duration_multiplier_basis_points FROM users')).one()) == (123,None,10000)
        assert tuple(connection.execute(sa.text('SELECT money_balance_toman,usage_billing_remainder,usage_billing_fraction FROM marzhelp_admin_settings')).one()) == (456,789,0)


def test_lost_grant_repair_is_dry_run_audited_and_idempotent(tree):
    from scripts.repair_lost_wallet_grants import repair
    db, owner, child, _, settings = tree
    settings.money_balance_toman = 0
    for i, amount in enumerate([1000, 10000]):
        db.add(AdminMoneyTransaction(operation_key=f"lost-grant-{i}", operation_type="grant",
            admin_id=child.id, actor_admin_id=owner.id, counterparty_admin_id=owner.id,
            delta_toman=amount, balance_before=0, balance_after=amount))
    db.commit()
    assert repair(db, owner, child.username)['after'] == 11000
    assert settings.money_balance_toman == 0
    assert repair(db, owner, child.username, apply=True)['changed']
    db.commit()
    assert settings.money_balance_toman == 11000
    assert not repair(db, owner, child.username, apply=True)['changed']
    assert db.query(AdminMoneyTransaction).filter_by(admin_id=child.id).count() == 2
    db.add(AdminMoneyTransaction(operation_key="spending-prevents-repair", operation_type="form_create",
        admin_id=child.id, actor_admin_id=child.id, delta_toman=-1, balance_before=11000, balance_after=10999))
    db.commit()
    with pytest.raises(ValueError, match="grant-only"):
        repair(db, owner, child.username, apply=True)


def test_new_admin_receives_explicit_group_on_creation(tree, monkeypatch):
    from app.models.admin_hierarchy import AccessGroupInput
    from app.utils import access_groups
    from app.db.access_group_models import AccessGroupAdminAccess
    from test_stage5_restricted_creation_namespace import _network
    db, owner, child, _, _ = tree
    tag, host = _network(db, monkeypatch)
    group = access_groups.create(db, owner, AccessGroupInput(name="new admin network", inbounds=[tag], hosts={tag:[host.id]}, allowed_admin_ids=[]))
    public = access_groups.create(db, owner, AccessGroupInput(name="public network", inbounds=[tag], hosts={tag:[host.id]}))
    payload = ManagedAdminCreate(username="network-new", password="fixture-pass-123", policy=MarzhelpAdminPolicy(billing_mode="ALLOCATED_TRAFFIC", access_group_ids=[group.id, public.id]))
    result = admin_api.create_managed_admin(request(), payload, db, APIAdmin(username=owner.username,is_sudo=True))
    target = db.get(Admin, result.id)
    assert db.get(MarzhelpAdminSettings, target.id).access_group_ids == [group.id, public.id]
    assert db.get(AccessGroupAdminAccess, (group.id,target.id)) is not None
    assert access_groups._permission_admin_ids(db, public.id) == []
    assert {g.id for g in access_groups.list_groups(db,target)} == {group.id, public.id}
    assert child.id not in access_groups._allowed_admin_ids(db,group.id)


def test_invalid_group_rolls_back_new_admin(tree):
    from fastapi import HTTPException
    db, owner, _, _, _ = tree
    before = db.query(AdminMoneyTransaction).count()
    with pytest.raises(HTTPException) as exc:
        admin_api.create_managed_admin(request(), ManagedAdminCreate(username="bad-network", password="fixture-pass-123",
          initial_money_credit_toman=1000,policy=MarzhelpAdminPolicy(billing_mode="ALLOCATED_TRAFFIC",access_group_ids=[99999])),
          db,APIAdmin(username=owner.username,is_sudo=True))
    assert exc.value.detail["code"] == "access_group_unavailable"
    assert db.query(Admin).filter_by(username="bad-network").count()==0
    assert db.query(AdminMoneyTransaction).count()==before


def test_quota_admin_create_edit_and_no_wallet(tree):
    from app.models.admin import ManagedAdminModify
    from fastapi import HTTPException
    db, owner, _, _, _ = tree
    actor = APIAdmin(username=owner.username, is_sudo=True)
    created = admin_api.create_managed_admin(request(), ManagedAdminCreate(
        username="quota-only-new", password="secret123",
        policy=MarzhelpAdminPolicy(billing_mode="USER_CREDIT", max_users=5),
    ), db, actor)
    assert created.policy.max_users == 5
    assert not created.policy.money_billing_enabled
    assert created.policy.money_balance_toman == 0
    target = db.get(Admin, created.id)
    def update(limit, expected):
        return admin_api.modify_managed_admin(
            request(), ManagedAdminModify(policy=created.policy, account_limit=limit,
                                          expected_account_limit=expected),
            target, db, actor,
        )
    updated = update(10, 5)
    assert updated.policy.max_users == 10
    assert update(10, 5).policy.max_users == 10  # replay of absolute limit
    with pytest.raises(HTTPException) as exc:
        update(8, 5)
    assert exc.value.detail["code"] == "credit_concurrent_conflict"
    assert update(3, 10).policy.max_users == 3
    assert db.query(AdminMoneyTransaction).filter_by(admin_id=created.id).count() == 0
    with pytest.raises(HTTPException) as exc:
        admin_api.create_managed_admin(request(), ManagedAdminCreate(
            username="quota-money-rejected", password="secret123", initial_money_credit_toman=500,
            policy=MarzhelpAdminPolicy(billing_mode="USER_CREDIT", max_users=5),
        ), db, actor)
    assert exc.value.detail["code"] == "user_credit_no_money"
    assert db.query(Admin).filter_by(username="quota-money-rejected").count() == 0


def test_quota_reservations_cannot_be_used_twice(tree):
    from app.utils import marzhelp_policy
    db, _, child, _, settings = tree
    settings.billing_mode = "USER_CREDIT"
    settings.max_users = 5
    settings.delegated_traffic = 4
    settings.money_balance_toman = -10000
    db.commit()
    financial_controls.require_spending(db, child.id)
    from app.utils.group_billing import plan_event, available_days
    from types import SimpleNamespace
    plan = SimpleNamespace(id=1, duration_days=30, data_limit=0, concurrent_user_limit=1)
    plan_event(db, child, plan, 1, "reserve", "reserve-1", None)
    assert available_days(settings) == 0
    assert admin_hierarchy.available_credit(db, settings) == 0
    assert marzhelp_policy.quota_summary(db, child.id)["remaining_user_slots"] == 0
    with pytest.raises(admin_hierarchy.HierarchyError) as exc:
        plan_event(db, child, plan, 1, "reserve", "reserve-2", None)
    assert exc.value.code == "time_credit_exhausted"
    db.rollback()
    marzhelp_policy._adjust_user_count(db, settings, -1)
    assert settings.user_count_used == 0


@pytest.mark.parametrize("days,seats,charge",[(30,1,30),(30,2,60),(60,3,180),(45,3,135),(45,2,90)])
def test_time_credit_scales_with_seats(tree,days,seats,charge):
    from app.utils.group_billing import plan_event, available_days
    from types import SimpleNamespace
    db, _, child, user, settings = tree
    settings.billing_mode = "USER_CREDIT"
    settings.max_users = 6
    settings.delegated_traffic = 0
    db.commit()
    version = SimpleNamespace(id=1,duration_days=days,data_limit=0,concurrent_user_limit=seats)
    result = plan_event(db, child, version, 1, "create", "seat-cost", user.id)
    assert result["days"] == charge and result["duration_days"] == days
    assert result["concurrent_user_limit"] == seats
    assert available_days(settings) == 180-charge
    version.concurrent_user_limit = 7
    with pytest.raises(admin_hierarchy.HierarchyError) as err:
        plan_event(db, child, version, 1, "renew", "too-many", user.id)
    assert err.value.code == "time_credit_exhausted"
    assert available_days(settings) == 180-charge


def test_time_days_exact_and_no_device_or_wallet_charge(tree):
    from app.utils.group_billing import plan_event, available_days
    from types import SimpleNamespace
    db, _, child, user, settings = tree
    settings.billing_mode = "USER_CREDIT"
    settings.max_users = 3
    settings.delegated_traffic = 0
    before = settings.money_balance_toman
    version = SimpleNamespace(id=1, duration_days=45, data_limit=0, concurrent_user_limit=1)
    db.commit()
    for op, remaining in [("create",45), ("renew",0)]:
        result = plan_event(db, child, version, 1, op, "test-"+op, user.id)
        db.commit()
        assert result["after_days"] == available_days(settings) == remaining
        assert settings.money_balance_toman == before
    with pytest.raises(admin_hierarchy.HierarchyError):
        plan_event(db, child, version, 1, "reserve", "cannot-pay", user.id)
    db.rollback()
    assert available_days(settings) == 0


def test_pricing_groups_exact_usage_and_defaults(tree):
    from app.db.models import AccessGroup
    from app.utils.group_billing import rate
    db, owner, child, user, settings = tree
    settings.billing_mode="USED_TRAFFIC"
    settings.money_billing_enabled=True
    settings.money_balance_toman=10000
    a = AccessGroup(owner_admin_id=owner.id,name="A",billing_rates={"usage":3500,"allocated":500})
    b = AccessGroup(owner_admin_id=owner.id,name="B",billing_rates={"usage":5000,"overrides":{str(child.id):{"usage":2000,"allocated":0}}})
    db.add_all([a,b])
    db.commit()
    assert rate(db,settings,b.id,"allocated")==0
    assert rate(db,settings,a.id,"allocated")==500
    gib = 2**30
    money_billing.settle_used_traffic(db,{child.id:gib},grouped_usage={(child.id,a.id):gib*10000})
    db.commit()
    assert settings.money_balance_toman==6500
    money_billing.settle_used_traffic(db,{child.id:gib},grouped_usage={
        (child.id,a.id):gib//2*10000,(child.id,b.id):gib//2*11000})
    db.commit()
    assert settings.money_balance_toman==3650


def test_wallet_only_does_not_spend_traffic(tree):
    from app.utils import marzhelp_policy
    db, owner, child, user, settings=tree
    settings.billing_mode="ALLOCATED_TRAFFIC"
    settings.money_billing_enabled=True
    settings.total_traffic=1
    settings.money_balance_toman=10000
    db.commit()
    before = settings.used_traffic
    marzhelp_policy._validate_traffic_credit(db,settings,allocated_charge=10*2**30)
    assert settings.used_traffic==before
    assert admin_hierarchy.available_credit(db,settings) is None
    money_billing.charge_form_purchase(db,buyer=child,actor=child,user_id=user.id,amount_toman=3500)
    db.commit()
    assert settings.money_balance_toman==6500
