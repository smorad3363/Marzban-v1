"""Write inside the original transaction. No balance changes here."""
from datetime import datetime
from sqlalchemy.dialects.mysql import insert
from app.db.models import SaleFact, MarzhelpAdminSettings, AdminUserPlanVersion


def purchase(db, buyer, source, kind, group, quota, price, billing, *,
             plan=None, product=None, trial=False, waived=False):
    if kind not in ("create", "renew", "reserve", "form"):
        return
    settings = db.get(MarzhelpAdminSettings, buyer.id)
    mode = settings.billing_mode if settings else None
    paid = int(billing.get("charged_toman") or 0)
    days = int(billing.get("days") or 0)
    if trial:
        category = "trial"
    elif days:
        category, mode = "time", "USER_CREDIT"
    elif paid:
        category = "paid"
    elif billing.get("settlement") == "usage":
        category, mode = "metered", "USED_TRAFFIC"
    elif waived:
        category = "waived"
    else:
        category = "free" if price == 0 else "uncharged"
    db.add(SaleFact(source=source, admin_id=buyer.id, group_id=group,
                    plan_id=plan, product=product, mode=mode, kind=kind,
                    category=category, tariff=price, charged=paid, days=days,
                    volume=quota or 0, incomplete=not mode or not group))


def plan_purchase(db, buyer, assignment, offer, price, billing, waived):
    version = offer.template_version if offer else db.get(AdminUserPlanVersion, assignment.version_id)
    purchase(db, buyer, "plan-money:" + assignment.idempotency_key,
             assignment.operation_type, offer.tariff.access_group_id if offer else None,
             version.data_limit, price, billing or {}, plan=assignment.plan_id,
             product=offer.template.name if offer else None,
             trial=assignment.is_trial, waived=waived)


def refund(db, admin_id, request_id, source_id, amount):
    from app.db.models import AdminMoneyTransaction
    original = db.get(AdminMoneyTransaction, source_id)
    fact = db.query(SaleFact).filter_by(source=original.operation_key, admin_id=admin_id).first() if original else None
    db.add(SaleFact(source=f"refund:{request_id}", admin_id=admin_id,
                    group_id=fact.group_id if fact else None, plan_id=fact.plan_id if fact else None,
                    product=fact.product if fact else None, mode=fact.mode if fact else None,
                    kind=fact.kind if fact else "unknown", category="refund",
                    refunded=amount, incomplete=not fact or fact.incomplete))


def split_usage(db, admin_id):
    from sqlalchemy import func
    totals = dict(db.query(SaleFact.category, func.sum(SaleFact.traffic))
                  .filter(SaleFact.admin_id == admin_id, SaleFact.kind == "usage")
                  .group_by(SaleFact.category).all())
    return dict(volume_usage_bytes=int(totals.get("usage", 0)),
                unlimited_usage_bytes=int(totals.get("unlimited", 0)))


def usage_bucket(now):
    """Keep ledger and usage facts on the same UTC half-hour (Tehran midnight)."""
    return now.replace(minute=30 if now.minute >= 30 else 0, second=0, microsecond=0)


def usage(db, raw, settings, rates, initial, *, unlimited=False, trial=False, sampled_at=None):
    category = "trial_usage" if trial else "unlimited" if unlimited else "usage"
    # Allocate the original integer settlement remainder to direct groups
    # in stable group order before descendant usage. Never count upstream legs.
    hour = usage_bucket(sampled_at or datetime.utcnow())
    divisor = (1 << 30) * 10000
    rows = []
    buckets = {}
    for (aid, gid, plan, multiplier), traffic in raw.items():
        key = (aid, gid, plan)
        count, cost = buckets.get(key, (0, 0))
        buckets[key] = (count + traffic, 0 if unlimited or trial else cost + traffic * multiplier * rates.get((aid, gid), 0))
    for (aid, gid, plan), (traffic, cost) in sorted(buckets.items(), key=lambda item: tuple(x or 0 for x in item[0])):
        if not traffic:
            continue
        mode = settings[aid].billing_mode if aid in settings else None
        amount, initial[aid] = divmod(initial.get(aid, 0) + cost, divisor)
        rows.append(dict(source=f"{category}:{hour:%Y%m%d%H%M}:{aid}:{gid}:{mode}:{plan}", created_at=hour, plan_id=plan,
                         admin_id=aid, group_id=gid, kind="usage", category=category, mode=mode,
                         traffic=int(traffic), charged=amount, incomplete=not mode or not gid))
    if not rows:
        return
    table = SaleFact.__table__
    if db.get_bind().dialect.name == "mysql":
        for start in range(0, len(rows), 500):
            stmt = insert(table).values(rows[start:start+500])
            db.execute(stmt.on_duplicate_key_update(traffic=table.c.traffic + stmt.inserted.traffic,
                                                     charged=table.c.charged + stmt.inserted.charged))
    else:
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert
        stmt = sqlite_insert(table).values(rows)
        db.execute(stmt.on_conflict_do_update(index_elements=["source"], set_={
            "traffic": table.c.traffic + stmt.excluded.traffic,
            "charged": table.c.charged + stmt.excluded.charged}))
