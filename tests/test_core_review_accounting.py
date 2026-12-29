from contextlib import contextmanager
from unittest.mock import Mock
from types import SimpleNamespace

import pytest
from pymysql.err import OperationalError as DriverOperationalError
from sqlalchemy.exc import OperationalError

from app.jobs import record_usages


@pytest.mark.parametrize("code", [1205, 1213])
def test_record_usage_retries_sqlalchemy_wrapped_lock_errors(monkeypatch, code):
    db = Mock()
    db.query.return_value.filter.return_value.order_by.return_value.with_for_update.return_value.all.return_value = [SimpleNamespace(id=7, admin_id=9, data_limit=1000, access_group_id=None, active_plan=None, is_trial=False, duration_multiplier_basis_points=13000)]
    @contextmanager
    def get_db():
        yield db
    monkeypatch.setattr(record_usages, "GetDB", get_db)
    monkeypatch.setattr(record_usages.xray, "nodes", {})
    monkeypatch.setattr(record_usages, "get_user_counter_snapshot", lambda _: {"sampled_at": None, "uptime": 1, "accounts": {}})
    monkeypatch.setattr(record_usages.usage_cursors, "accumulate_snapshots", lambda *_args, **_kwargs: ([{"uid": 7, "value": 100}], {None: []}))
    monkeypatch.setattr(record_usages, "DISABLE_RECORDING_NODE_USAGE", True)
    failure = OperationalError("UPDATE", {}, DriverOperationalError(code, "lock failure"))
    settle = Mock(side_effect=[failure, set()])
    monkeypatch.setattr(record_usages.money_billing, "settle_used_traffic", settle)
    record_usages.record_user_usages()
    assert settle.call_count == 2
    assert settle.call_args.kwargs["weighted_usage"] == {9: 1300000}
    assert db.rollback.call_count == 1
    assert db.commit.call_count == 1


def test_safe_execute_retries_driver_deadlock_wrapped_by_sqlalchemy():
    db = Mock()
    db.bind.name = "mysql"
    db.connection.return_value.execute.side_effect = [
        OperationalError("UPDATE", {}, DriverOperationalError(1213, "deadlock")), None,
    ]
    record_usages.safe_execute(db, Mock())
    assert db.rollback.call_count == 1
    assert db.commit.call_count == 1
