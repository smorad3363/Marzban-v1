"""Regression cases for NewMaster service lifecycle, with no live Xray calls."""
from contextlib import nullcontext
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
import sqlalchemy as sa
from fastapi import BackgroundTasks
from sqlalchemy.orm import sessionmaker

from app.db import crud
from app.db.base import Base
from app.db.models import Admin, AdminFinancialUserHold, NextPlan, Proxy, User
from app.db.tariff_models import PlanTariffReservation
from app.jobs import reset_user_data_usage as reset_job, review_users
from app.models.proxy import ProxyTypes
from app.models.user import UserModify, UserStatus
from app.routers import bulk
from app.utils import admin_hierarchy, bulk_operations, marzhelp_policy, tariff_reservation


@pytest.fixture
def db():
    engine = sa.create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with sessionmaker(bind=engine, expire_on_commit=False)() as session:
        yield session
    engine.dispose()


def make_user(db, name="qa", **kw):
    owner = Admin(username=f"{name}-admin", hashed_password="x", is_sudo=True)
    user = User(username=name, admin=owner, data_limit=100,
                proxies=[Proxy(type=ProxyTypes.VLESS, settings={})], **kw)
    db.add(user)
    db.commit()
    return user


@pytest.mark.parametrize("status", ["limited", "expired"])
def test_ended_service_requires_immediate_renewal(status):
    with pytest.raises(admin_hierarchy.HierarchyError) as err:
        tariff_reservation.require_reservable(SimpleNamespace(status=status))
    assert err.value.code == "service_exhausted"


def test_rejected_when_usage_already_exhausted():
    with pytest.raises(admin_hierarchy.HierarchyError):
        tariff_reservation.require_reservable(
            SimpleNamespace(status="active", expire=None, used_traffic=100, data_limit=100)
        )


def test_due_reset_restores_runtime(db, monkeypatch):
    user = make_user(db, status=UserStatus.limited, used_traffic=100,
                     data_limit_reset_strategy="day", created_at=datetime.utcnow()-timedelta(days=2))
    add = Mock()
    monkeypatch.setattr(reset_job, "GetDB", lambda: nullcontext(db))
    monkeypatch.setattr(reset_job.xray.operations, "add_user", add)
    reset_job.reset_user_data_usage()
    assert user.used_traffic == 0 and user.status == UserStatus.active
    add.assert_called_once_with(user)


def test_same_status_metadata_keeps_financial_hold(db):
    user = make_user(db, status=UserStatus.disabled)
    hold = AdminFinancialUserHold(user_id=user.id, admin_id=user.admin_id,
                                  previous_status="active", restore_allowed=True)
    db.add(hold)
    db.commit()
    crud.update_user(db, user, UserModify(status="disabled", note="note"), actor=user.admin)
    db.refresh(hold)
    assert hold.restore_allowed and user.note == "note"


def test_revoke_preserves_entitlement_and_rotates_slots(db):
    user = make_user(db, status=UserStatus.on_hold, on_hold_expire_duration=86400,
                     concurrent_user_limit=2)
    crud.sync_device_slots(db, user)
    db.commit()
    previous = [s.token_version for s in user.device_slots]
    crud.revoke_user_sub(db, user)
    assert user.sub_revoked_at is not None
    assert user.status == UserStatus.on_hold and user.on_hold_expire_duration == 86400
    assert len(user.device_slots) == 2
    assert all(s.credentials and s.token_version not in previous for s in user.device_slots)


def test_paid_reservation_cannot_change_payer(db, monkeypatch):
    user = make_user(db)
    target = make_user(db, "other").admin
    monkeypatch.setattr(tariff_reservation, "pending", lambda *a, **k: object())
    with pytest.raises(admin_hierarchy.HierarchyError) as err:
        crud.set_owner(db, user, target)
    assert err.value.code == "tariff_reservation_pending"


def test_pending_policy_error_does_not_stop_next_user(db, monkeypatch):
    due = make_user(db, "due", status=UserStatus.active, expire=1)
    queued = make_user(db, "queued", status=UserStatus.active, expire=1,
                       next_plan=NextPlan(data_limit=200, fire_on_either=True))
    monkeypatch.setattr(review_users, "GetDB", lambda: nullcontext(db))
    monkeypatch.setattr(review_users, "get_users",
                        lambda db, status: [queued, due] if status == UserStatus.active else [])
    monkeypatch.setattr(review_users.xray.operations, "remove_user", Mock())
    monkeypatch.setattr(review_users.report, "status_change", Mock())
    monkeypatch.setattr(review_users, "UserResponse", Mock())
    monkeypatch.setattr(tariff_reservation, "pending", lambda *a, **kw: object())
    monkeypatch.setattr(tariff_reservation, "activate",
                        Mock(side_effect=marzhelp_policy.MarzhelpPolicyError("financial_users_disabled", "hold")))
    review_users.review()
    assert due.status == queued.status == UserStatus.expired
    assert queued.next_plan is not None


def test_bulk_changes_waiting_duration_and_rejects_excess_subtraction():
    user = SimpleNamespace(expire=None, on_hold_expire_duration=30*86400, data_limit=100)
    assert bulk_operations._entitlement_changes(user, 0, 7) == {"on_hold_expire_duration": 37*86400}
    with pytest.raises(bulk_operations.BulkOperationError):
        bulk_operations._entitlement_changes(user, -120, 0)
    with pytest.raises(bulk_operations.BulkOperationError):
        bulk_operations._entitlement_changes(user, 0, -30)


def test_bulk_sync_is_scoped_for_non_disconnecting_changes():
    bg = BackgroundTasks()
    bulk._sync_runtime(bg, [(1, "active", "active"), (2, "limited", "active")])
    assert len(bg.tasks) == 1
    assert bg.tasks[0].func == bulk.xray.operations.update_user_by_id
    assert bg.tasks[0].kwargs == {"user_id": 2}
    bulk._sync_runtime(bg, [])
    assert len(bg.tasks) == 1
