"""Financial regressions on throwaway SQLite, with a deterministic UTC clock."""
from datetime import datetime

from app.db.models import (
    Admin, AdminAccountAlert, AdminAuditLog, AdminMoneyTransaction, AdminUserPlan,
    AdminUserPlanVersion, MarzhelpAdminSettings, SaleFact, UserUsageResetLogs,
)
from app.models.user import UserStatus
from app.utils import admin_hierarchy, money_billing, user_deletion_finance as refunds
from test_admin_hierarchy_service import db, _money_tree
from test_financial_controls import tree, paid


GIB = 1 << 30


def _record(db, user, admin, kind, key, delta):
    row = AdminMoneyTransaction(
        operation_key=key, operation_type=kind, admin_id=admin.id, actor_admin_id=admin.id,
        user_id=user.id, delta_toman=delta, balance_before=1000-delta, balance_after=1000,
    )
    db.add(row)
    if delta < 0:
        db.add(SaleFact(source=key, admin_id=admin.id, kind=kind.split("_")[-1],
                        category="paid", charged=-delta))
    return row


def test_unused_cycles_reverse_each_source_and_margin_once(tree):
    session, owner, child, user, settings = tree
    parent = Admin(username="qa-parent", hashed_password="x", parent_admin_id=owner.id)
    session.add(parent)
    session.flush()
    upstream = MarzhelpAdminSettings(admin_id=parent.id, billing_mode="ALLOCATED_TRAFFIC",
                                    money_balance_toman=1000)
    session.add(upstream)
    for kind, key, amount in (("plan_create", "create", 400), ("plan_renew", "renew", 500)):
        _record(session, user, child, kind, key, -amount)
        _record(session, user, parent, kind, key, 100)
    # A previous payer can also have received margin on another purchase.
    _record(session, user, parent, "plan_renew", "renew2", -300)
    user.admin_id = owner.id
    session.commit()
    result = refunds.request_deletion(session, owner, user, refund_requested=False)
    assert result.refund_toman == 1200
    assert settings.money_balance_toman == 1900
    assert upstream.money_balance_toman == 1100
    assert refunds.request_deletion(session, owner, user).id == result.id
    session.flush()
    assert session.query(AdminMoneyTransaction).filter_by(operation_type="purchase_refund").count() == 5
    assert session.query(AdminAuditLog).filter_by(action="user.refund").count() == 3
    assert session.query(AdminAccountAlert).filter_by(kind="purchase_refund").count() == 3
    assert sorted((f.admin_id, f.refunded) for f in session.query(SaleFact).filter_by(
        category="refund")) == sorted([(child.id,400), (child.id,500), (parent.id,300)])
    session.rollback()
    assert settings.money_balance_toman == upstream.money_balance_toman == 1000


def test_prior_traffic_prevents_aggregate_refund(tree):
    session, owner, child, user, settings = tree
    paid(session, owner, child, user)
    _record(session, user, child, "plan_renew", "renew", -500)
    session.add(UserUsageResetLogs(user_id=user.id, used_traffic_at_reset=1))
    user.status = UserStatus.expired
    session.commit()
    result = refunds.request_deletion(session, child, user, refund_requested=False)
    assert result.refund_toman == 0
    assert settings.money_balance_toman == 1000


def test_allocated_child_purchase_and_actual_usage_parent(db):
    owner, parent, child, upstream, settings = _money_tree(db)
    upstream.billing_mode = "USED_TRAFFIC"
    upstream.used_traffic_price_per_gib_toman = 5000
    upstream.can_create_allocated_children = True
    settings.billing_mode = "ALLOCATED_TRAFFIC"
    assert money_billing.BillingMode.ALLOCATED_TRAFFIC in admin_hierarchy.allowed_child_billing_modes(
        db, parent, upstream)
    plan = AdminUserPlan(owner_admin_id=owner.id, name="Metered parent")
    db.add(plan)
    db.flush()
    version = AdminUserPlanVersion(plan_id=plan.id, version_number=1, price_toman=70_000,
        data_limit=20*GIB, duration_days=30, reset_strategy="no_reset",
        renewal_volume_strategy="replace", renewal_time_strategy="extend_max",
        created_by_admin_id=owner.id)
    db.add(version)
    db.flush()
    plan.current_version_id = version.id
    money_billing.charge_plan_purchase(db, buyer=child, actor=child, plan=plan, version=version,
                                       operation_type="create", idempotency_key="qa-mixed-chain")
    assert settings.money_balance_toman == 930_000
    assert upstream.money_balance_toman == 1_070_000
    money_billing.settle_used_traffic(db, {child.id:GIB}, grouped_usage={(child.id,None):GIB*10000},
                                      raw_group={(child.id,None,plan.id,10000):GIB})
    assert settings.money_balance_toman == 930_000
    assert upstream.money_balance_toman == 1_065_000
    fact = db.query(SaleFact).filter_by(kind="usage").one()
    assert (fact.admin_id, fact.traffic, fact.charged) == (child.id, GIB, 0)
    journal = db.query(AdminMoneyTransaction).filter_by(operation_type="usage_settlement").one()
    assert (journal.admin_id, journal.delta_toman) == (parent.id, -5000)


def test_finance_and_sales_split_tehran_midnight(tree, monkeypatch):
    session, owner, child, user, settings = tree
    settings.billing_mode = "USED_TRAFFIC"
    settings.used_traffic_price_per_gib_toman = 100
    session.commit()
    class Clock:
        @staticmethod
        def utcnow():
            return datetime(2026, 12, 28, 20, minute)
    monkeypatch.setattr(money_billing, "datetime", Clock)
    for minute in (29, 31, 32):
        money_billing.settle_used_traffic(session, {child.id:GIB},
            grouped_usage={(child.id,None):GIB*10000}, raw_group={(child.id,None,None,10000):GIB})
        session.commit()
    ledger = session.query(AdminMoneyTransaction).filter_by(operation_type="usage_settlement")
    assert [(r.created_at.minute, r.delta_toman) for r in ledger.order_by(AdminMoneyTransaction.id)] == [
        (29, -100), (31, -200)]
    assert [(r.created_at.minute, r.charged) for r in session.query(SaleFact).order_by(SaleFact.id)] == [
        (0, 100), (30, 200)]
    assert settings.money_balance_toman == 700
