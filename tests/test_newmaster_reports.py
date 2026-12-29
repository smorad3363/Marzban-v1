"""Opt-in integration test using a restored, disposable NewMaster MySQL copy."""
import asyncio
import io
import zipfile
import xml.etree.ElementTree as ET
from types import SimpleNamespace
import pytest
from app.db import GetDB, engine
from app.routers.reports import A,H,M,F,T,report,options,window,local_day
from app.utils.sale_facts import usage
from fastapi import HTTPException


@pytest.mark.skipif(engine.url.host != "nm-report-db" or engine.url.database != "reports",
                    reason="requires dedicated report restore lab")
def test_scoped_report():
    with GetDB() as db:
        parent,child,sibling = [A(username=n,hashed_password="disabled") for n in
                                ("rpt-parent","rpt-child","rpt-sibling")]
        db.add_all([parent,child,sibling])
        db.flush()
        db.add(H(ancestor_id=parent.id,descendant_id=child.id,depth=1))
        db.flush()
        actor=SimpleNamespace(username=parent.username)
        def run(**filters):
            return report(**dict(dict(selected=None,offset=0,limit=25,admin=actor,db=db,period="today"),**filters))
        for i,(aid,kind,category,charged,days,refund) in enumerate([
            (parent.id,"create","paid",70000,0,0),(child.id,"reserve","paid",550000,0,0),
            (child.id,"reserve","refund",0,0,50000),(child.id,"renew","time",0,60,0),
            (child.id,"create","trial",0,0,0),(parent.id,"create","waived",0,0,0),
            (parent.id,"form","metered",0,0,0),(sibling.id,"create","paid",900000,0,0)]):
            db.add(F(admin_id=aid,source=f"test{i}",kind=kind,category=category,
                     charged=charged,days=days,refunded=refund,group_id=100+i%2,plan_id=22,
                     tariff=777777,product="=unsafe",mode="USER_CREDIT" if days else "ALLOCATED_TRAFFIC"))
        for i,(aid,kind,delta) in enumerate([(parent.id,"grant",1000000),(parent.id,"plan_reserve",10000),
                                            (child.id,"plan_reserve",-550000),(sibling.id,"grant",1000000)]):
            db.add(M(admin_id=aid,actor_admin_id=aid,operation_key="rpt"+str(i),operation_type=kind,
                     delta_toman=delta,balance_before=5000000,balance_after=5000000+delta))
        db.add(T(admin_id=child.id,operation_key="rpt-time",operation_type="time_renew",
                 details={"days":60,"before_days":90,"after_days":30}))
        for _ in range(2):
            usage(db,{(child.id,100,None,10000):1<<30},{child.id:SimpleNamespace(billing_mode="USED_TRAFFIC")},
                  {(child.id,100):42},{})
        db.flush()
        data=run()
        s=data["current"]
        assert (s["sales"],s["direct"],s["children"],s["net"],s["days"],s["traffic"])==(4,2,2,570084,60,2<<30)
        assert run(overview=True)["current"]["net"] == s["net"]
        assert (s["reserved"],s["trials"],s["plan_cost"],s["usage_cost"],s["funded"])==(1,1,620000,84,1000000)
        assert "funded" not in run(plan=22)["current"]
        assert run(view="group")["total"]==2
        assert run(period="quarter")["current"]["net"]==570084
        assert all(r["tariff"] is None for r in data["rows"])
        assert run(selected=child.id,kind="reserve",group=101,plan=22,mode="ALLOCATED_TRAFFIC")["current"]["net"]==550000
        assert run(branch="children",interval="week")["current"]["net"]==500084
        assert run(view="admin",interval="month",sort="sales",asc=True)["total"]==2
        assert run(view="product",limit=1)["total"]==2
        assert run(view="finance")["total"]==4
        assert run(view="finance",unit="time")["rows"][0]["after"]==30
        assert run(view="finance",unit="toman")["total"]==3
        assert run(period="yesterday")["total"]==0
        assert len(options(db,actor)["admins"])==2
        with pytest.raises(HTTPException):
            run(selected=sibling.id,excel=True)
        async def read(response):
            return b"".join([part async for part in response.body_iterator])
        for view in ("all","admin","product","group","finance"):
            with zipfile.ZipFile(io.BytesIO(asyncio.run(read(run(excel=True,view=view))))) as z:
                for path in z.namelist():
                    ET.fromstring(z.read(path))
                xml=z.read("xl/worksheets/sheet1.xml")
                assert not any(v in xml for v in (b"777777",b"rpt-sibling",b"<f>"))
        db.rollback()
