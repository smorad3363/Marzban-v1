import logging
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from operator import attrgetter
from typing import Union

from sqlalchemy import and_, bindparam, case, func, insert, select, update
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError, OperationalError, SQLAlchemyError
from sqlalchemy.sql.dml import Insert

from app import scheduler, xray
from app.db import GetDB
from app.db.models import Admin, NodeUsage, NodeUserUsage, System, User
from app.models.user import UserStatus
from app.db.node_operations import record_traffic_bucket
from app.utils import money_billing, usage_cursors, marzhelp_policy
from threading import RLock
from app.utils.bandwidth import bandwidth_store
from config import (
    DISABLE_RECORDING_NODE_USAGE,
    XRAY_LOCAL_CORE_ENABLED,
    JOB_RECORD_NODE_USAGES_INTERVAL,
    JOB_RECORD_USER_USAGES_INTERVAL,
    XRAY_STATS_MAX_WORKERS,
)
from xray_api import XRay as XRayAPI
from xray_api import exc as xray_exc


logger = logging.getLogger(__name__)


def _worker_count(instance_count: int) -> int:
    """Keep stats fan-out bounded on small VPSes while retaining parallel I/O."""
    return max(1, min(int(instance_count or 1), int(XRAY_STATS_MAX_WORKERS)))


def safe_execute(db: Session, stmt, params=None):
    if db.bind.name == 'mysql':
        if isinstance(stmt, Insert):
            stmt = stmt.prefix_with('IGNORE')

        tries = 0
        done = False
        while not done:
            try:
                db.connection().execute(stmt, params)
                db.commit()
                done = True
            except OperationalError as err:
                mysql_code = getattr(getattr(err, "orig", None), "args", (None,))[0]
                if mysql_code in {1205, 1213} and tries < 3:
                    db.rollback()
                    tries += 1
                    continue
                raise err

    else:
        db.connection().execute(stmt, params)
        db.commit()


def record_user_stats(params: list, node_id: Union[int, None],
                      consumption_factor: int = 1):
    if not params:
        return

    with GetDB() as db:
        _record_user_stats(db, params, node_id, consumption_factor)
        db.commit()


def _record_user_stats(db, params, node_id, consumption_factor=1):
    created_at = datetime.fromisoformat(datetime.utcnow().strftime('%Y-%m-%dT%H:00:00'))
    select_stmt = select(NodeUserUsage.user_id) \
        .where(and_(NodeUserUsage.node_id == node_id, NodeUserUsage.created_at == created_at))
    existings = [r[0] for r in db.execute(select_stmt).fetchall()]
    uids_to_insert = set()

    for p in params:
        uid = int(p['uid'])
        if uid in existings:
            continue
        uids_to_insert.add(uid)

    if uids_to_insert:
        stmt = insert(NodeUserUsage).values(
            user_id=bindparam('uid'),
            created_at=created_at,
            node_id=node_id,
            used_traffic=0
        )
        db.connection().execute(stmt, [{'uid': uid} for uid in uids_to_insert])

    stmt = update(NodeUserUsage) \
        .values(used_traffic=NodeUserUsage.used_traffic + bindparam('value') * consumption_factor) \
        .where(and_(NodeUserUsage.user_id == bindparam('uid'),
                    NodeUserUsage.node_id == node_id,
                    NodeUserUsage.created_at == created_at))
    db.connection().execute(stmt, params)

def record_node_stats(params: list[dict], node_id: Union[int, None]):
    if not params:
        return

    created_at = datetime.fromisoformat(datetime.utcnow().strftime('%Y-%m-%dT%H:00:00'))

    with GetDB() as db:
        select_stmt = select(NodeUsage.node_id). \
            where(and_(NodeUsage.node_id == node_id, NodeUsage.created_at == created_at))
        notfound = db.execute(select_stmt).first() is None
        if notfound:
            stmt = insert(NodeUsage).values(created_at=created_at, node_id=node_id, uplink=0, downlink=0)
            safe_execute(db, stmt)

        stmt = update(NodeUsage). \
            values(uplink=NodeUsage.uplink + bindparam('up'), downlink=NodeUsage.downlink + bindparam('down')). \
            where(and_(NodeUsage.node_id == node_id,
                        NodeUsage.created_at == created_at))

        safe_execute(db, stmt, params)


def get_users_stats(api: XRayAPI):
    try:
        params = defaultdict(int)
        for stat in filter(attrgetter('value'), api.get_users_stats(reset=False, timeout=30)):
            params[stat.name.split('.', 1)[0]] += stat.value
        params = list({"uid": uid, "value": value} for uid, value in params.items())
        return params
    except xray_exc.XrayError:
        return []


def get_outbounds_stats(api: XRayAPI):
    try:
        return [
            {"up": stat.value, "down": 0}
            if stat.link == "uplink"
            else {"up": 0, "down": stat.value}
            for stat in filter(attrgetter('value'), api.get_outbounds_stats(reset=True, timeout=10))
        ]
    except xray_exc.XrayError:
        # None means the sample itself failed. An empty list means a successful
        # poll with zero traffic; bandwidth health must not confuse the two.
        return None


def aggregate_user_usages(api_params, usage_coefficient):
    users_usage = defaultdict(int)
    for node_id, params in api_params.items():
        coefficient = usage_coefficient.get(node_id, 1)
        for param in params:
            users_usage[param['uid']] += int(param['value'] * coefficient)
    return [{"uid": uid, "value": value} for uid, value in users_usage.items()]


def _aggregate_link_bytes(params: list[dict]) -> tuple[int, int]:
    uplink = 0
    downlink = 0
    for param in params:
        uplink += int(param.get('up') or 0)
        downlink += int(param.get('down') or 0)
    return uplink, downlink


def _persist_node_operations_traffic(samples: list[dict]) -> None:
    """Persist derived telemetry after legacy reset-counter accounting is safe."""

    if not samples:
        return
    try:
        with GetDB() as db:
            for sample in samples:
                record_traffic_bucket(db, **sample)
            db.commit()
    except SQLAlchemyError:
        # Node Operations history must never turn an already-reset Xray counter
        # into an accounting regression. Legacy System/NodeUsage writes happen
        # first; telemetry persistence is isolated and retried on later samples.
        logger.exception("Failed to persist Node Operations traffic telemetry")


def get_user_counter_snapshot(api: XRayAPI):
    """Poll non-destructive cumulative stats, with process-uptime identity."""
    try:
        # Do not read+reset counters: MySQL may be unavailable after polling.
        from datetime import datetime as _datetime

        system = api.get_sys_stats(timeout=10)
        sampled_at = _datetime.utcnow()
        accounts = defaultdict(dict)
        for stat in api.get_users_stats(reset=False, timeout=30):
            if stat.link not in ("uplink", "downlink"):
                continue
            if int(stat.value) < 0:
                continue
            accounts[stat.name][stat.link] = int(stat.value)
        return {
            "uptime": int(system.uptime),
            "sampled_at": sampled_at,
            "accounts": dict(accounts),
        }
    except xray_exc.XrayError:
        logger.exception("Xray usage snapshot unavailable; counters remain unchanged")
        return None


_user_collection_lock = RLock()


def record_user_usages():
    with _user_collection_lock:
        _record_user_usages()


def flush_usage_without_restart():
    """Collect available cumulative counters; older streams may still run."""
    with _user_collection_lock:
        try:
            _record_user_usages(restart_suspended=False)
        except Exception:
            logger.exception("Refund usage collection failed; periodic collection will retry")


def _record_user_usages(restart_suspended=True):
    api_instances = {None: xray.api} if XRAY_LOCAL_CORE_ENABLED else {}
    usage_coefficient = {None: 1}

    for node_id, node in list(xray.nodes.items()):
        if node.connected and node.started:
            api_instances[node_id] = node.api
            usage_coefficient[node_id] = node.usage_coefficient

    with ThreadPoolExecutor(max_workers=_worker_count(len(api_instances))) as executor:
        futures = {
            node_id: executor.submit(get_user_counter_snapshot, api)
            for node_id, api in api_instances.items()
        }
    snapshots = {node_id: future.result() for node_id, future in futures.items()}
    if not any(snapshot is not None for snapshot in snapshots.values()):
        return

    # Cursor checkpoints and all charged usage advance in ONE transaction.
    # Failed commits leave Xray's non-reset counters untouched for the next poll.
    tries = 0
    while True:
        with GetDB() as db:
            try:
                users_usage, per_node = usage_cursors.accumulate_snapshots(
                    db, snapshots, usage_coefficient
                )
                suspended_admin_ids = set()
                admin_by_user = {}
                if users_usage:
                    ids = [int(item["uid"]) for item in users_usage]
                    from app.db.models import UserPlanAssignment as Assignment
                    # Indexed lookup of the entitlement active at collection.
                    # Pending reservations do not become active until activation.
                    active_plan = (select(Assignment.plan_id)
                        .where(Assignment.user_id == User.id, Assignment.operation_type != "reserve")
                        .order_by(Assignment.created_at.desc(), Assignment.id.desc())
                        .limit(1).correlate(User).scalar_subquery())
                    trial_flag = (select(Assignment.is_trial)
                        .where(Assignment.user_id == User.id, Assignment.operation_type != "reserve")
                        .order_by(Assignment.created_at.desc(), Assignment.id.desc())
                        .limit(1).correlate(User).scalar_subquery())
                    billing_rows = db.query(trial_flag.label("is_trial"), User.id, User.admin_id, User.access_group_id, User.data_limit, User.duration_multiplier_basis_points, active_plan.label("active_plan")).filter(User.id.in_(ids)).order_by(User.id).with_for_update().all()
                    admin_by_user = {row.id: row.admin_id for row in billing_rows}
                    coefficients = {row.id: row.duration_multiplier_basis_points for row in billing_rows}
                    admin_usage = defaultdict(int)
                    # Use the locked live entitlement, never a pending reservation or the latest tariff.
                    unlimited = {row.id for row in billing_rows if not row.data_limit}
                    fixed_usage = defaultdict(int)
                    trial_usage = defaultdict(int)
                    trial_ids = {row.id for row in billing_rows if row.is_trial}
                    volume_usage = defaultdict(int)
                    weighted_usage = defaultdict(int)
                    groups = {r.id:r.access_group_id for r in billing_rows}
                    plans = {r.id:r.active_plan for r in billing_rows}
                    raw_group = defaultdict(int)
                    by_group = defaultdict(int)
                    for item in users_usage:
                        uid = int(item["uid"])
                        admin_id = admin_by_user.get(uid)
                        multiplier = coefficients.get(uid, 10000)
                        if uid not in admin_by_user:
                            archived = marzhelp_policy.capture_late_deleted_usage(db, uid, int(item["value"]))
                            if archived is not None:
                                admin_id = archived.admin_id
                                from app.db.models import MarzhelpAccountingTransaction
                                event = db.query(MarzhelpAccountingTransaction).filter_by(operation_key=f"delete:{uid}").first()
                                if event and (event.details or {}).get("is_trial"):
                                    trial_ids.add(uid)
                                if not archived.allocated_traffic:
                                    unlimited.add(uid)
                                groups[uid] = archived.billing_group_id
                                multiplier = archived.duration_multiplier_basis_points or 10000
                        if admin_id is not None:
                            admin_usage[admin_id] += item["value"]
                            if uid in trial_ids:
                                trial_usage[(admin_id, groups.get(uid), plans.get(uid), 0)] += int(item["value"])
                                continue
                            if uid in unlimited:
                                fixed_usage[(admin_id, groups.get(uid), plans.get(uid), 0)] += int(item["value"])
                                continue
                            volume_usage[admin_id] += int(item["value"])
                            raw_group[(admin_id, groups.get(uid), plans.get(uid), int(multiplier))] += int(item["value"])
                            by_group[(admin_id, groups.get(uid))] += int(item["value"]) * int(multiplier)
                            weighted_usage[admin_id] += int(item["value"]) * int(multiplier)

                    user_stmt = update(User).where(
                        User.id == bindparam("uid")
                    ).values(
                        used_traffic=User.used_traffic + bindparam("value"),
                        online_at=case(
                            (and_(User.status == UserStatus.on_hold,
                                  User.online_at >= func.coalesce(User.last_status_change, User.created_at)),
                             User.online_at),
                            else_=datetime.utcnow(),
                        ),
                    )
                    db.connection().execute(user_stmt, users_usage)
                    if admin_usage:
                        admin_stmt = update(Admin).where(
                            Admin.id == bindparam("admin_id")
                        ).values(users_usage=Admin.users_usage + bindparam("value"))
                        db.connection().execute(admin_stmt, [
                            {"admin_id": admin_id, "value": amount}
                            for admin_id, amount in admin_usage.items()
                        ])
                    suspended_admin_ids = money_billing.settle_used_traffic(
                        db, dict(volume_usage), weighted_usage=dict(weighted_usage), grouped_usage=by_group, raw_group=raw_group
                    )
                    if fixed_usage or trial_usage:
                        from app.utils import sale_facts
                        from app.db.models import MarzhelpAdminSettings
                        accounts = {k[0] for k in fixed_usage} | {k[0] for k in trial_usage}
                        policies = db.query(MarzhelpAdminSettings).filter(MarzhelpAdminSettings.admin_id.in_(accounts))
                        mapped = {s.admin_id: s for s in policies}
                        sale_facts.usage(db, fixed_usage, mapped, {}, {}, unlimited=True)
                        sale_facts.usage(db, trial_usage, mapped, {}, {}, trial=True)
                if not DISABLE_RECORDING_NODE_USAGE:
                    for node_id, items in per_node.items():
                        existing_items = [item for item in items if int(item["uid"]) in admin_by_user]
                        if existing_items:
                            _record_user_stats(db, existing_items, node_id)
                db.commit()
                break
            except (OperationalError, IntegrityError) as err:
                db.rollback()
                mysql_code = getattr(getattr(err, "orig", None), "args", (None,))[0]
                if tries < 3 and (
                    isinstance(err, IntegrityError) or mysql_code in {1205, 1213}
                ):
                    tries += 1
                    continue
                raise

    if suspended_admin_ids and restart_suspended:
        xray.operations.restart_all_cores()



def record_node_usages():
    api_instances = {None: xray.api} if XRAY_LOCAL_CORE_ENABLED else {}
    for node_id, node in list(xray.nodes.items()):
        if node.connected and node.started:
            api_instances[node_id] = node.api

    with ThreadPoolExecutor(max_workers=_worker_count(len(api_instances))) as executor:
        futures = {node_id: executor.submit(get_outbounds_stats, api) for node_id, api in api_instances.items()}
    api_params = {node_id: future.result() for node_id, future in futures.items()}

    total_up = 0
    total_down = 0
    successful_params: dict[int | None, list[dict]] = {}
    traffic_samples: list[dict] = []
    for node_id, params in api_params.items():
        if params is None:
            continue
        successful_params[node_id] = params
        uplink, downlink = _aggregate_link_bytes(params)
        total_up += uplink
        total_down += downlink
        point = bandwidth_store.observe(node_id, uplink, downlink)
        if (
            node_id is not None
            and point is not None
            and not DISABLE_RECORDING_NODE_USAGE
        ):
            traffic_samples.append(
                {
                    "node_id": node_id,
                    "sampled_at": datetime.utcfromtimestamp(point.sampled_at),
                    "uplink_bytes": uplink,
                    "downlink_bytes": downlink,
                    "sample_seconds": point.sample_seconds,
                }
            )

    # Preserve legacy accounting order after Xray reset=True collection. New
    # telemetry is persisted only after these writes so a telemetry failure can
    # never discard already-reset accounting deltas.
    if total_up or total_down:
        with GetDB() as db:
            stmt = update(System).values(
                uplink=System.uplink + total_up,
                downlink=System.downlink + total_down
            )
            safe_execute(db, stmt)

        if not DISABLE_RECORDING_NODE_USAGE:
            for node_id, params in successful_params.items():
                record_node_stats(params, node_id)

    _persist_node_operations_traffic(traffic_samples)


scheduler.add_job(record_user_usages, 'interval',
                  seconds=JOB_RECORD_USER_USAGES_INTERVAL,
                  coalesce=True, max_instances=1)
scheduler.add_job(record_node_usages, 'interval',
                  seconds=JOB_RECORD_NODE_USAGES_INTERVAL,
                  coalesce=True, max_instances=1)
