"""Read-only, buyer-scoped reporting. Never serialize ledger JSON or pricing edges."""
from datetime import datetime, time, timedelta, timezone
from typing import Literal
from zoneinfo import ZoneInfo
import jdatetime
from fastapi import Depends, HTTPException, Query
import sqlalchemy as sa
from sqlalchemy import case, func, or_, select, literal, union_all
from app.db import get_db, crud
from app.db.models import (
    SaleFact as F, Admin as A, AdminHierarchy as H, AccessGroup as G,
    AdminUserPlan as P, AdminMoneyTransaction as M, AdminCreditTransfer as C,
    MarzhelpAccountingTransaction as T, MarzhelpAdminSettings as S,
)
from app.models.admin import Admin
from app.utils.admin_hierarchy import is_owner

TZ = ZoneInfo("Asia/Tehran")


def local_day(day):
    return datetime.combine(day, time.min, TZ).astimezone(timezone.utc).replace(tzinfo=None)


def parse_day(value):
    try:
        parts = [int(x) for x in value.replace("-", "/").split("/")]
        if len(parts) != 3 or not 1300 <= parts[0] <= 1500:
            raise ValueError
        return jdatetime.date(*parts).togregorian()
    except (TypeError, ValueError, OverflowError):
        raise HTTPException(422, "تاریخ شمسی معتبر وارد کنید")


def window(period, start, end):
    today = datetime.now(TZ).date()
    if period == "custom":
        a, b = parse_day(start), parse_day(end)
    elif period == "quarter":
        j = jdatetime.date.fromgregorian(date=today)
        y, m = divmod(j.year * 12 + j.month - 3, 12)
        a, b = jdatetime.date(y,m+1,1).togregorian(), today
    elif period == "yesterday":
        a = b = today - timedelta(days=1)
    else:
        b = today
        a = today - timedelta(days={"today": 0, "week": (today.weekday()+2)%7,
                                    "month": jdatetime.date.fromgregorian(date=today).day-1}[period])
    if not 0 <= (b-a).days <= 365:
        raise HTTPException(422, "بازه باید بین یک تا ۳۶۶ روز باشد")
    return a, b+timedelta(days=1)


def scope(db, admin, selected, branch):
    actor = crud.get_admin(db, admin.username)
    if not actor or actor.deleted_at:
        raise HTTPException(403)
    owner = is_owner(db, actor)
    ids = select(A.id)
    def tree(root):
        return or_(A.id == root, A.id.in_(select(H.descendant_id).where(H.ancestor_id == root)))
    if not owner:
        ids = ids.where(tree(actor.id))
    root = selected or actor.id
    if selected and not db.scalar(ids.where(A.id == root)):
        raise HTTPException(403)
    allowed = ids
    if branch == "direct":
        ids = ids.where(A.id == root)
    elif selected:
        ids = ids.where(tree(root))
    if branch == "children":
        ids = ids.where(A.id != root)
    return owner, root, allowed, ids


def options(db=Depends(get_db), admin=Depends(Admin.get_current)):
    owner, root, allowed, _ = scope(db, admin, None, "all")
    def pairs(cls, field, key):
        q = db.query(cls.id, field).filter(cls.id.in_(select(key).where(F.admin_id.in_(allowed))))
        return [list(r) for r in q.order_by(field)]
    modes = {str(i): m for i,m in db.query(S.admin_id,S.billing_mode).filter(S.admin_id.in_(allowed))}
    return dict(modes=modes, admins=[list(r) for r in db.query(A.id,A.username).filter(A.id.in_(allowed)).order_by(A.username)],
                groups=pairs(G,G.name,F.group_id), plans=pairs(P,P.name,F.plan_id), owner=owner)


def commercial():
    return (F.kind.in_(("create","form","renew","reserve"))
            & ~F.category.in_(("trial","refund","unknown"))
            & or_(F.retail > 0, F.retail.is_(None) & or_(
                F.category.in_(("paid","time","metered")),
                (F.category == "uncharged") & (F.tariff > 0))))


def summary(root, owner=False):
    paid = commercial()
    def total(expr, key):
        return func.coalesce(func.sum(expr), 0).label(key)
    def count(test, key):
        return total(case((test,1),else_=0),key)
    return [total(F.charged-F.refunded,"net"), count(paid,"sales"),
            count(paid & F.kind.in_(("create","form")),"created"),
            count(paid & F.kind.in_(("renew","reserve")),"renewed"),
            total(F.refunded,"refund"), total(case((paid,F.volume),else_=0),"volume"),
            total(F.days,"days"),total(F.traffic,"traffic"),
            count(paid & (F.admin_id==root),"direct"),count(paid & (F.admin_id!=root),"children"),
            count(F.incomplete,"incomplete"),func.count().label("events"),
            total(case((paid, F.retail), else_=0), "retail_total"),
            count(paid & (F.retail > 0), "confirmed"),
            count((F.category=="uncharged") & F.retail.is_(None) & or_(F.tariff.is_(None), F.tariff==0), "unclassified"),
            count(F.retail==0, "gifts"),
            count(F.category.in_(("waived","free")) & F.retail.is_(None), "free_count"),
            count(F.kind.in_(("create","form")) & ~F.category.in_(("refund","trial")), "issued")
            ] + ([total(case((paid & F.retail.is_(None), F.tariff),else_=0),"estimated")] if owner else [])


def timeline(q, interval, a, b):
    # Current Tehran offset is fixed. Build local boundaries for historical DST.
    edges = [a]
    while edges[-1] < b:
        d = edges[-1]
        if interval == "month":
            j = jdatetime.date.fromgregorian(date=d)
            d = jdatetime.date(j.year + int(j.month==12), j.month%12+1, 1).togregorian()
        else:
            d += timedelta(days=1 if interval=="day" else 7-(d.weekday()+2)%7)
        edges.append(min(d,b))
    bucket = func.date(func.date_add(F.created_at, sa.text("INTERVAL 210 MINUTE")))
    if any(datetime.combine(d,time.min,TZ).utcoffset()!=timedelta(minutes=210)
           for d in (a+timedelta(days=i) for i in range((b-a).days+1))):
        bucket = case(*[(F.created_at < local_day(e),literal(d)) for d,e in zip(edges,edges[1:])])
    from bisect import bisect_right
    values = [0]*(len(edges)-1)
    for d, value in q.with_entities(bucket.label("local_date"),func.sum(F.charged-F.refunded)).group_by("local_date"):
        values[bisect_right(edges,d)-1] += int(value)
    return [[str(jdatetime.date.fromgregorian(date=d)),n] for d,n in zip(edges,values)]


def finance(db, ids, lo, hi, offset, limit, unit, direction, sort, excel=False):
    def part(model, aid, resource, amount, before, after, peer, condition):
        return select(model.id.label("id"),model.created_at.label("at"),aid.label("aid"),
                      resource.label("unit"),model.operation_type.label("kind"),amount.label("amount"),
                      before.label("before"),after.label("after"),peer.label("peer")).where(
            model.created_at>=lo, model.created_at<hi, aid.in_(ids),condition)
    days = T.details["days"].as_integer()
    ledger = union_all(
        part(M,M.admin_id,literal("toman"),M.delta_toman,M.balance_before,M.balance_after,M.counterparty_admin_id,True),
        part(T,T.admin_id,literal("days"),-days,T.details["before_days"].as_integer(),
             T.details["after_days"].as_integer(),literal(None),T.operation_type.like("time!_%",escape="!")),
        part(C,C.adjusted_admin_id,C.resource,C.delta,C.balance_before,C.balance_after,
             case((C.from_admin_id==C.adjusted_admin_id,C.to_admin_id),else_=C.from_admin_id),
             C.resource.in_(("days","user_credit","traffic_credit","seat_credit")))
    ).subquery()
    c = ledger.c
    from sqlalchemy.orm import aliased
    other = aliased(A)
    q = db.query(ledger,A.username.label("admin"),other.username.label("counterparty")).join(
        A,A.id==c.aid).outerjoin(other,(other.id==c.peer)&other.id.in_(ids))
    if unit == "time":
        q = q.filter(c.unit.in_(("days","user_credit")))
    elif unit:
        q = q.filter(c.unit==unit)
    order = c.amount if sort=="net" else c.at
    ordered = q.order_by(direction(order),c.id.desc(),c.unit)
    if excel:
        from app.utils.report_excel import workbook
        return workbook(ordered.with_entities(c.at,A.username.label("admin"),c.kind,c.unit,c.amount,
                                              c.before,c.after,other.username.label("counterparty")),False,financial=True)
    rows = [dict(r._mapping) for r in ordered.offset(offset).limit(limit)]
    for row in rows:
        row.pop("peer")
    balance = db.query(func.sum(S.money_balance_toman),
        func.sum(case((S.money_balance_toman<0,-S.money_balance_toman),else_=0)),
        func.sum(case((S.billing_mode=="USER_CREDIT",30*(func.coalesce(S.max_users,0)-func.coalesce(S.delegated_traffic,0))+S.time_extra_days-S.delegated_extra_days-S.spent_days),else_=0))
        ).filter(S.admin_id.in_(ids)).one()
    return dict(rows=rows,total=q.count(),balance=[int(n or 0) for n in balance])


def report(period: Literal["today","yesterday","week","month","quarter","custom"]="month",
           start: str="", end: str="", selected: int=Query(None,gt=0),
           branch: Literal["direct","children","all"]="all",
           group: int=None, plan: int=None, mode: str="", kind: str="", category: str="",
           view: Literal["all","admin","product","group","finance"]="all",
           interval: Literal["day","week","month"]="day", unit: str="",
           sort: Literal["at","net","sales","volume","traffic","days"]="at",
           asc: bool=False, offset: int=Query(0,ge=0), limit: int=Query(25,ge=1,le=100),
           overview: bool=False, excel: bool=False, db=Depends(get_db), admin=Depends(Admin.get_current)):
    owner, root, _, ids = scope(db,admin,selected,branch)
    a,b = window(period,start,end)
    lo,hi = local_day(a),local_day(b)
    direction = (lambda col: col.asc()) if asc else (lambda col: col.desc())
    if view=="finance":
        return finance(db,ids,lo,hi,offset,limit,unit,direction,sort,excel)
    base = db.query(F).filter(F.admin_id.in_(ids))
    for key,value in [(F.group_id,group),(F.plan_id,plan),(F.mode,mode),(F.kind,kind),(F.category,category)]:
        if value:
            base=base.filter(key==value)
    q = base.filter(F.created_at>=lo,F.created_at<hi)
    metrics = summary(root, owner)
    if overview and not excel:
        return {"current": dict(q.with_entities(*metrics).one()._mapping)}
    def aggregate(by, ranking=False):
        if by=="admin":
            key,name=F.admin_id,A.username
            grouped = q.join(A,A.id==F.admin_id)
        elif by=="group":
            key = func.coalesce(F.group_id,0)
            name = func.coalesce(G.name,"بدون گروه")
            grouped = q.outerjoin(G,G.id==F.group_id)
        else:
            key=func.coalesce(F.plan_id,case((F.kind=="form",-1),else_=-2))
            name=func.coalesce(F.product.collate("utf8mb4_unicode_ci"),P.name,case((F.kind=="form","فرم سفارشی"),else_="بدون پلن"))
            grouped=q.outerjoin(P,P.id==F.plan_id)
        # Top-five panels only need the net, count and time. Avoid running
        # the full KPI aggregation twice for every interaction.
        fields = [metrics[i] for i in (0,1,6)] if ranking else [func.max(F.created_at).label("at"), *metrics]
        return grouped.with_entities(key.label("key"),func.max(name).label("name"),*fields).group_by("key")
    if view=="all":
        cols = [F.id,F.created_at.label("at"),A.username.label("admin"),G.name.label("group_name"),
                func.coalesce(F.product.collate("utf8mb4_unicode_ci"),P.name,case((F.kind=="form","فرم سفارشی"))).label("name"),F.kind,F.category,F.mode,F.charged,F.refunded,
                (F.charged-F.refunded).label("net"),F.days,F.traffic,F.volume,F.incomplete,F.retail,
                (F.tariff if owner else literal(None)).label("tariff")]
        table=q.join(A,A.id==F.admin_id).outerjoin(G,G.id==F.group_id).outerjoin(P,P.id==F.plan_id).with_entities(*cols)
        table=table.order_by(direction(next(c for c in cols if c.key==("at" if sort=="sales" else sort))),F.id.desc())
    else:
        product_key = func.coalesce(F.plan_id,case((F.kind=="form",-1),else_=-2))
        count_key = F.admin_id if view=="admin" else (func.coalesce(F.group_id,0) if view=="group" else product_key)
        table=aggregate(view).order_by((sa.asc if asc else sa.desc)(sort),"key")
    if excel:
        from app.utils.report_excel import workbook
        return workbook(table,owner)
    def subtotal(cond, label, value=1):
        return func.coalesce(func.sum(case((cond,value),else_=0)),0).label(label)
    paid = commercial()
    breakdown = [
        subtotal(paid & (F.kind=="reserve"), "reserved"),
        subtotal(F.category=="trial", "trials"),
        subtotal(F.category.in_(("waived","free","uncharged")), "no_charge"),
        subtotal(F.category=="metered", "metered_count"),
        subtotal(paid & (F.volume==0) & (~F.incomplete), "unlimited"),
        subtotal(F.kind=="usage","usage_cost", F.charged),
        subtotal(F.kind=="form","form_cost", F.charged),
        subtotal(F.kind.in_(("create","renew","reserve")),"plan_cost", F.charged),
    ]
    current = dict(q.with_entities(*metrics,*breakdown).one()._mapping)
    if not any((group,plan,mode,kind,category)):
        current["funded"] = db.query(func.coalesce(func.sum(M.delta_toman),0)).filter(
            M.admin_id.in_(ids), M.created_at>=lo, M.created_at<hi,
            M.operation_type=="grant", M.delta_toman>0).scalar()
    previous = dict(base.filter(F.created_at>=local_day(a-(b-a)),F.created_at<lo).with_entities(*metrics).one()._mapping)
    result = dict(current=current,previous=previous,trend=timeline(q,interval,a,b),
                  rows=[dict(r._mapping) for r in table.offset(offset).limit(limit)],
                  total=current["events"] if view=="all" else q.with_entities(func.count(sa.distinct(count_key))).scalar())
    for by in ("admin","product"):
        result[by]=[dict(r._mapping) for r in aggregate(by, ranking=True).having((func.sum(F.charged)>0) | (func.sum(F.days)>0) | (func.sum(case((commercial(),1),else_=0))>0)).order_by(sa.desc("net"),sa.desc("days"),"key").limit(5)]
    return result
