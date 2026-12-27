"""HTTP contract checks using an isolated ASGI app and synthetic accounts."""
import asyncio
import json
import unittest

import sqlalchemy as sa
from fastapi import FastAPI
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.db import get_db
from app.db.models import Base, Admin, AccessGroup, AdminPlanCategory, AdminUserPlan
from app.db.tariff_models import PlanTariff, PlanTariffVersion, PlanTemplateVersion
from app.models.admin import Admin as AuthAdmin
from app.routers import tariffs, admin_hierarchy as admin_routes
from app.utils import tariff_catalog as catalog
from app.utils.tariff_policy import PlanTerms, SaleState


class TariffHttpTests(unittest.TestCase):
    def setUp(self):
        self.engine = sa.create_engine("sqlite+pysqlite://", poolclass=StaticPool,
                                       connect_args={"check_same_thread": False})
        Base.metadata.create_all(self.engine)
        with Session(self.engine) as db:
            owner = Admin(username="api-owner", hashed_password="fixture", is_sudo=True)
            reseller = Admin(username="api-reseller", hashed_password="fixture", is_sudo=False)
            db.add_all([owner, reseller])
            db.flush()
            groups = [AccessGroup(owner_admin_id=owner.id, name=n) for n in ("Standard", "Luxury", "Solo")]
            db.add_all(groups)
            category=AdminPlanCategory(owner_admin_id=owner.id,name="Sales")
            db.add(category)
            db.flush()
            self.category_id=category.id
            template, terms = catalog.create_template(db, owner, name="20 GB", terms=PlanTerms(
                owner.id, 20 * 2**30, 30, None, "no_reset", "replace", "extend_max", False))
            first = catalog.create_offer(db, owner, template_id=template.id, group_id=groups[0].id,
                                         price_toman=40000, state=SaleState.ENABLED)
            second = catalog.create_offer(db, owner, template_id=template.id, group_id=groups[1].id,
                                          price_toman=70000, state=SaleState.RENEW_ONLY)
            db.flush()
            self.source, self.renew_only, self.dest = [g.id for g in groups]
            self.first_id, self.second_id = first.id, second.id
            self.item = dict(source_tariff_id=first.id, expected_source_version_id=catalog._latest(
                db, PlanTariffVersion, PlanTariffVersion.tariff_id, first.id).id,
                expected_template_version_id=catalog._latest(
                db, PlanTemplateVersion, PlanTemplateVersion.template_id, template.id).id,
                price_toman=44000)
            db.commit()
        self.app = FastAPI()
        self.app.include_router(tariffs.router)
        self.app.include_router(admin_routes.router)
        self.username = "api-owner"

        def fixture_db():
            with Session(self.engine) as db:
                yield db

        def fixture_admin():
            return AuthAdmin(username=self.username)

        self.app.dependency_overrides[get_db] = fixture_db
        self.app.dependency_overrides[AuthAdmin.get_current] = fixture_admin

    def tearDown(self):
        self.engine.dispose()

    def request(self, method, path, body=None):
        async def run():
            target, _, query = path.partition("?")
            data = json.dumps(body).encode() if body is not None else b""
            messages = []
            received = False

            async def receive():
                nonlocal received
                if not received:
                    received = True
                    return {"type": "http.request", "body": data, "more_body": False}
                return {"type": "http.disconnect"}

            async def send(message):
                messages.append(message)

            await self.app({"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1",
                            "method": method, "scheme": "http", "path": target,
                            "raw_path": target.encode(), "query_string": query.encode(),
                            "root_path": "", "headers": [(b"content-type", b"application/json")],
                            "client": ("127.0.0.1", 1), "server": ("test", 80)}, receive, send)
            status = next(m["status"] for m in messages if m["type"] == "http.response.start")
            payload = b"".join(m.get("body", b"") for m in messages if m["type"] == "http.response.body")
            return status, json.loads(payload)
        return asyncio.run(run())

    def test_owner_catalog_copy_and_legacy_sales_filter(self):
        status, body = self.request("GET", "/api/tariff-catalog")
        self.assertEqual(status, 200)
        self.assertEqual(len(body["templates"]), 1)
        self.assertEqual(len(body["templates"][0]["tariffs"]), 2)
        status, body = self.request("GET", f"/api/available-user-plans?access_group_id={self.source}")
        self.assertEqual(status, 200)
        self.assertEqual([(r["id"], r["price_toman"]) for r in body], [(self.first_id, 40000)])
        status, body = self.request("GET", f"/api/available-user-plans?access_group_id={self.renew_only}")
        self.assertEqual((status, body), (200, []))
        status, body = self.request("GET", f"/api/available-user-plans?access_group_id={self.renew_only}&operation=renew")
        self.assertEqual(status, 200)
        self.assertEqual([(r["id"], r["price_toman"]) for r in body], [(self.second_id, 70000)])
        payload = dict(source_group_id=self.source, destination_group_id=self.dest, items=[self.item])
        self.username = "api-reseller"
        self.assertEqual(self.request("GET", "/api/tariff-catalog")[0], 403)
        self.assertEqual(self.request("POST", "/api/plan-tariffs/copy", payload)[0], 403)
        self.username = "api-owner"
        self.assertEqual(self.request("POST", "/api/plan-tariffs/copy", {**payload, "items":[]})[0], 422)
        stale = {**payload, "items":[{**self.item, "expected_source_version_id":9999}]}
        status, body = self.request("POST", "/api/plan-tariffs/copy", stale)
        self.assertEqual(status, 409)
        self.assertEqual(body["detail"]["code"], "tariff_version_conflict")
        status, body = self.request("POST", "/api/plan-tariffs/copy", payload)
        self.assertEqual(status, 200)
        offer = next(o for o in body["templates"][0]["tariffs"] if o["access_group_id"] == self.dest)
        self.assertEqual(offer["version"]["price_toman"], 44000)
        self.assertNotEqual(offer["id"], self.first_id)
        self.assertEqual(self.request("POST", "/api/plan-tariffs/copy", payload)[0], 409)
        update = {"expected_version": 1, "price_toman": 44000, "state": "enabled",
                  "category_id":self.category_id}
        status, body = self.request("PUT", f"/api/plan-tariffs/{offer['id']}", update)
        self.assertEqual(status, 200)
        edited = next(o for o in body["templates"][0]["tariffs"] if o["id"] == offer["id"])
        self.assertEqual(edited["category_id"], self.category_id)
        self.assertEqual(edited["version"]["version_number"], 2)
        update = {"expected_version": 2, "price_toman": 45000, "state": "enabled"}
        self.assertEqual(self.request("PUT", f"/api/plan-tariffs/{offer['id']}", update)[0], 200)
        with Session(self.engine) as db:
            self.assertEqual(db.query(PlanTariff).count(), 3)
            self.assertEqual(db.get(AdminUserPlan, offer["id"]).category_id,self.category_id)
