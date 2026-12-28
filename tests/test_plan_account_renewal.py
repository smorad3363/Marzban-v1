import pytest
from datetime import datetime
from app.db import crud
from app.models.user import UserStatus
from app.db.models import Admin, AdminMoneyTransaction, MarzhelpAdminSettings, UserPlanAssignment
from app.models.admin_hierarchy import AccessGroupInput, PlanCreate, PlanVersionInput
from app.utils import access_groups, admin_hierarchy, admin_plans
from test_stage4_plan_network_scope import db, _configure_network


def test_plan_only_user_credit_renewal_does_not_charge_wallet_or_account_slot(db,monkeypatch):
    session,owner=db
    tag,host,_=_configure_network(session,monkeypatch)
    child=Admin(username='plan-renew-admin',hashed_password='x',parent_admin_id=owner.id,role_id=3)
    session.add(child);session.flush()
    settings=MarzhelpAdminSettings(admin_id=child.id,billing_mode='USER_CREDIT',user_creation_mode_id=2,money_billing_enabled=True,money_balance_toman=0,last_positive_charge_toman=0,max_users=3,total_traffic=None,renewal_enabled=True)
    session.add(settings);session.commit()
    admin_hierarchy.reparent_subtree(session,owner,child,owner)
    plan=admin_plans.create_plan(session,owner,PlanCreate(name='paid-unlimited',allowed_admin_ids=[child.id],version=PlanVersionInput(price_toman=200,data_limit=0,duration_days=30,concurrent_user_limit=1)))
    group=access_groups.create(session,owner,AccessGroupInput(name='renew-net',inbounds=[tag],hosts={tag:[host.id]}))
    user,_,_=admin_plans.create_user_from_plan(session,actor=child,plan_id=plan.id,access_group_id=group.id,username='renew-customer',status='active',note=None,idempotency_key='paid-create-renewal')
    assert user.status == UserStatus.on_hold and user.expire is None
    assert user.lifetime_used_traffic==0
    user.used_traffic=1234
    user.online_at=datetime.utcnow()
    session.commit()
    assert crud.activate_waiting_user(session,user,datetime.utcnow()) is not None
    original_expire=user.expire
    assert settings.money_balance_toman==0
    assert settings.user_count_used==1
    assert admin_hierarchy.available_credit(session,settings)==2
    user,_,changed=admin_plans.renew_user_from_plan(session,actor=child,user=user,plan_id=plan.id,idempotency_key='paid-renewal-once')
    assert changed and settings.money_balance_toman==0
    assert session.query(AdminMoneyTransaction).filter_by(admin_id=child.id).count()==0
    assert user.data_limit is None and user.expire==original_expire+30*86400
    assert user.used_traffic==0 and settings.user_count_used==1
    _,_,changed=admin_plans.renew_user_from_plan(session,actor=child,user=user,plan_id=plan.id,idempotency_key='paid-renewal-once')
    assert not changed and settings.money_balance_toman==0
    assert session.query(AdminMoneyTransaction).filter_by(operation_type='plan_renew',admin_id=child.id).count()==0
    settings.money_balance_toman=-100;session.commit()
    _,_,changed=admin_plans.renew_user_from_plan(session,actor=child,user=user,plan_id=plan.id,idempotency_key='historical-debt-renewal')
    assert changed and settings.money_balance_toman==-100 and settings.user_count_used==1
    assert settings.spent_days==90 and admin_hierarchy.available_credit(session,settings)==0
