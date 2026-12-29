"""Integration of tariff catalog with existing ORM; isolated database only."""
import importlib.util
import unittest
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy.orm import Session

from app.db.models import (
    Base, Admin, AccessGroup, AdminUserPlan, AdminUserPlanVersion, AdminUserPlanPrice,
)
from app.db.tariff_models import (
    PlanTemplate, PlanTemplateVersion, PlanTariff, PlanTariffVersion,
)
from app.utils import tariff_catalog as catalog, admin_hierarchy
from app.utils.tariff_policy import Operation, PlanTerms, SaleState


NEW_TABLES = {
    "plan_templates", "plan_template_versions", "plan_tariffs",
    "plan_tariff_versions", "plan_group_transfer_rules", "plan_tariff_purchases",
}


class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.engine = sa.create_engine("sqlite+pysqlite:///:memory:")
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine)
        self.owner = Admin(username="owner", hashed_password="x", is_sudo=True)
        self.db.add(self.owner)
        self.db.flush()
        self.a = AccessGroup(owner_admin_id=self.owner.id, name="Standard")
        self.b = AccessGroup(owner_admin_id=self.owner.id, name="Luxury")
        self.db.add_all([self.a, self.b])
        self.db.flush()
        self.terms = PlanTerms(self.owner.id, 20 * 2**30, 30, None,
                               "no_reset", "replace", "extend_max", False)

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def legacy(self, group, price, *, terms=None):
        terms = terms or self.terms
        row = AdminUserPlan(owner_admin_id=self.owner.id, name=group.name + str(price),
                            is_trial=terms.is_trial)
        self.db.add(row)
        self.db.flush()
        old = catalog._append_projection(self.db, self.owner, row, terms, price)
        return row, old

    def import_pair(self):
        first, old1 = self.legacy(self.a, 40000)
        second, old2 = self.legacy(self.b, 70000)
        result = catalog.import_legacy_catalog(
            self.db, self.owner, {first.id: self.a.id, second.id: self.b.id})
        self.assertEqual(result, {"templates": 1, "tariffs": 2})
        self.db.commit()
        return first, second, old1, old2

    def code(self, code, function, **kwargs):
        with self.assertRaises(admin_hierarchy.HierarchyError) as err:
            function(**kwargs)
        self.assertEqual(err.exception.code, code)

    def test_group_copy_atomic_versions_and_no_overwrite(self):
        first, second, _, _ = self.import_pair()
        source = self.db.get(PlanTariff, first.id)
        target = self.db.get(PlanTariff, second.id)
        third = AccessGroup(owner_admin_id=self.owner.id, name="Solo")
        self.db.add(third)
        self.db.flush()
        t2, _ = catalog.create_template(self.db, self.owner, name="50 GB",
                                       terms=replace(self.terms, data_limit=50*2**30))
        source2 = catalog.create_offer(self.db, self.owner, template_id=t2.id, group_id=self.a.id,
                                      price_toman=99000, state=SaleState.RENEW_ONLY)
        self.db.commit()
        def item(row, price):
            v = catalog._latest(self.db, PlanTariffVersion, PlanTariffVersion.tariff_id, row.id)
            t = catalog._latest(self.db, PlanTemplateVersion, PlanTemplateVersion.template_id, row.template_id)
            return dict(source_tariff_id=row.id, expected_source_version_id=v.id,
                        expected_template_version_id=t.id, price_toman=price)
        items = [item(source, 44000), item(source2, 108900)]
        before = self.db.query(PlanTariff).count()
        args = dict(db=self.db, actor=self.owner, source_group_id=self.a.id,
                    destination_group_id=third.id, items=items)
        self.code("tariff_version_conflict", catalog.copy_group_offers,
                  **{**args, "items":[items[0],{**items[1],"expected_source_version_id":9999}]})
        self.assertEqual(self.db.query(PlanTariff).count(),before)
        self.code("tariff_copy_destination_conflict",catalog.copy_group_offers,
                  **{**args,"destination_group_id":self.b.id})
        self.assertEqual(self.db.query(PlanTariff).count(),before)
        rows = catalog.copy_group_offers(**args)
        self.db.commit()
        self.assertEqual(len(rows),2)
        versions = [catalog._latest(self.db,PlanTariffVersion,PlanTariffVersion.tariff_id,r.id) for r in rows]
        self.assertEqual([(v.price_toman,v.state) for v in versions],[(44000,"enabled"),(108900,"renew_only")])
        self.assertEqual(catalog._latest(self.db,PlanTariffVersion,PlanTariffVersion.tariff_id,target.id).price_toman,70000)
        self.code("tariff_copy_destination_conflict",catalog.copy_group_offers,**args)
        self.assertEqual(self.db.query(PlanTariff).count(),before+2)

    def test_import_keeps_offer_ids_history_and_distinct_prices(self):
        first, second, old1, old2 = self.import_pair()
        a = catalog.resolve_offer(self.db, plan=first, group_id=self.a.id, operation=Operation.CREATE)
        b = catalog.resolve_offer(self.db, plan=second, group_id=self.b.id, operation=Operation.CREATE)
        self.assertEqual(a.template.id, b.template.id)
        self.assertEqual([a.price_toman, b.price_toman], [40000, 70000])
        self.assertEqual([a.legacy_version.id, b.legacy_version.id], [old1.id, old2.id])
        self.code("plan_access_group_mismatch", catalog.resolve_offer,
                  db=self.db, plan=first, group_id=self.b.id, operation=Operation.CREATE)
        self.assertEqual(self.db.query(AdminUserPlanVersion).count(), 2)

    def test_tariff_update_does_not_change_other_price_or_terms(self):
        first, second, old1, _ = self.import_pair()
        rev = catalog.change_tariff(self.db, self.owner, tariff_id=first.id, expected_version=1,
                                    price_toman=45000, state=SaleState.ENABLED)
        self.assertEqual(rev.version_number, 2)
        self.assertEqual(old1.price_toman, 40000)
        a = catalog.resolve_offer(self.db, plan=first, group_id=self.a.id, operation=Operation.CREATE)
        b = catalog.resolve_offer(self.db, plan=second, group_id=self.b.id, operation=Operation.CREATE)
        self.assertEqual((a.price_toman, b.price_toman), (45000, 70000))
        self.assertEqual(a.template_version.id, b.template_version.id)
        self.code("tariff_version_conflict", catalog.change_tariff, db=self.db, actor=self.owner,
                  tariff_id=first.id, expected_version=1, price_toman=50000, state=SaleState.ENABLED)

    def test_technical_update_changes_both_offers_but_not_prices(self):
        first, second, old1, old2 = self.import_pair()
        template = self.db.query(PlanTemplate).one()
        rev = catalog.update_template(self.db, self.owner, template_id=template.id,
                                      expected_version=1, terms=replace(self.terms, duration_days=60))
        self.assertEqual(rev.version_number, 2)
        for plan, group, price in ((first, self.a, 40000), (second, self.b, 70000)):
            offer = catalog.resolve_offer(self.db, plan=plan, group_id=group.id,
                                          operation=Operation.CREATE)
            self.assertEqual(offer.legacy_version.duration_days, 60)
            self.assertEqual(offer.price_toman, price)
            self.assertEqual(offer.template_version.id, rev.id)
        self.assertEqual((old1.duration_days, old2.duration_days), (30, 30))
        self.assertEqual(self.db.query(PlanTariffVersion).count(), 2)

    def test_unlimited_seat_change_expires_quote_without_changing_price(self):
        self.terms = replace(self.terms, data_limit=0, concurrent_user_limit=2)
        plan, _, _, _ = self.import_pair()
        template = self.db.query(PlanTemplate).one()
        terms = replace(self.terms, data_limit=0, concurrent_user_limit=1)
        catalog.update_template(self.db, self.owner, template_id=template.id, expected_version=1, terms=terms)
        old = catalog.resolve_offer(self.db,plan=plan,group_id=self.a.id,operation=Operation.RESERVE_RENEWAL)
        catalog.update_template(self.db, self.owner, template_id=template.id, expected_version=2,
                                terms=replace(terms, concurrent_user_limit=3))
        new = catalog.resolve_offer(self.db,plan=plan,group_id=self.a.id,operation=Operation.RESERVE_RENEWAL)
        self.assertNotEqual(old.tariff_version.id, new.tariff_version.id)
        self.assertEqual((old.price_toman, new.price_toman), (40000,40000))
        self.assertEqual((old.legacy_version.concurrent_user_limit,new.legacy_version.concurrent_user_limit),(1,3))

    def test_new_template_new_group_free_and_renew_only(self):
        template, _ = catalog.create_template(self.db, self.owner, name="20 GB", terms=self.terms)
        self.assertEqual(self.db.query(PlanTariff).count(), 0)
        a = catalog.create_offer(self.db, self.owner, template_id=template.id, group_id=self.a.id,
                                 price_toman=0, state=SaleState.ENABLED)
        b = catalog.create_offer(self.db, self.owner, template_id=template.id, group_id=self.b.id,
                                 price_toman=70000, state=SaleState.RENEW_ONLY)
        self.assertEqual(catalog.resolve_offer(self.db, plan=self.db.get(AdminUserPlan, a.id),
                         group_id=self.a.id, operation=Operation.CREATE).price_toman, 0)
        self.code("tariff_renew_only", catalog.resolve_offer, db=self.db,
                  plan=self.db.get(AdminUserPlan, b.id), group_id=self.b.id, operation=Operation.CREATE)
        self.assertEqual(catalog.resolve_offer(self.db, plan=self.db.get(AdminUserPlan, b.id),
                         group_id=self.b.id, operation=Operation.RENEW).price_toman, 70000)
        self.code("tariff_already_exists", catalog.create_offer, db=self.db, actor=self.owner,
                  template_id=template.id, group_id=self.a.id, price_toman=1, state=SaleState.ENABLED)

    def test_unmapped_and_disabled_are_not_free(self):
        first, second, _, _ = self.import_pair()
        unbound, _ = self.legacy(self.a, 0, terms=replace(self.terms, duration_days=90))
        self.code("tariff_unavailable", catalog.resolve_offer, db=self.db, plan=unbound,
                  group_id=self.a.id, operation=Operation.CREATE)
        catalog.change_tariff(self.db, self.owner, tariff_id=second.id, expected_version=1,
                              price_toman=0, state=SaleState.DISABLED)
        self.code("tariff_unavailable", catalog.resolve_offer, db=self.db, plan=second,
                  group_id=self.b.id, operation=Operation.RENEW)
        plans = [first, second, unbound]
        self.assertEqual([p.id for p in catalog.eligible_plans(
            self.db, self.owner, plans, group_id=self.a.id)], [first.id])

    def test_incomplete_mapping_fails_before_writes(self):
        first, _ = self.legacy(self.a, 40000)
        self.legacy(self.b, 70000)
        self.code("tariff_mapping_incomplete", catalog.import_legacy_catalog, db=self.db,
                  actor=self.owner, mapping={first.id: self.a.id})
        self.assertEqual(self.db.query(PlanTemplate).count(), 0)
        self.assertEqual(self.db.query(PlanTariff).count(), 0)

    def test_unequal_terms_are_not_merged(self):
        first, _ = self.legacy(self.a, 40000)
        second, _ = self.legacy(self.b, 70000, terms=replace(self.terms, duration_days=60))
        result = catalog.import_legacy_catalog(self.db, self.owner,
                                               {first.id:self.a.id, second.id:self.b.id})
        self.assertEqual(result, {"templates": 2, "tariffs": 2})

    def test_legacy_price_override_remains_offer_specific(self):
        first, second, _, _ = self.import_pair()
        child = Admin(username="child", hashed_password="x", parent_admin_id=self.owner.id)
        self.db.add(child)
        self.db.flush()
        self.db.add(AdminUserPlanPrice(admin_id=child.id, plan_id=first.id, price_toman=50000,
                                      assigned_by_admin_id=self.owner.id))
        self.db.flush()
        from app.utils import money_billing
        self.assertEqual(money_billing.effective_plan_price(self.db, child, first), 50000)
        self.assertEqual(money_billing.effective_plan_price(self.db, child, second), 70000)
        self.code("plan_price_below_parent", catalog.change_tariff, db=self.db, actor=self.owner,
                  tariff_id=first.id, expected_version=1, price_toman=60000, state=SaleState.ENABLED)


class PurchaseIntegrationTests(unittest.TestCase):
    def test_create_renew_current_price_and_idempotency(self):
        from unittest.mock import patch
        from app import xray
        from app.db.models import (
            AdminRole, AdminUserCreationMode, AdminAccountStatus, AdminSuspensionReason,
            AdminHierarchySettings, MarzhelpAdminSettings, ProxyInbound, ProxyHost,
            AdminMoneyTransaction, User, UserPlanAssignment,
        )
        from app.db.tariff_models import PlanTariffPurchase
        from app.models.admin_hierarchy import AccessGroupInput
        from app.utils import access_groups, admin_plans

        import os
        from concurrent.futures import ThreadPoolExecutor
        from sqlalchemy.engine import make_url
        url = os.getenv("TEST_TARIFF_MYSQL_URL")
        if url:
            parsed = make_url(url)
            assert parsed.get_backend_name() == "mysql" and parsed.database.endswith("_tariff_test")
        engine = sa.create_engine(url or "sqlite+pysqlite:///:memory:")
        if url:
            assert not sa.inspect(engine).get_table_names(), "Use a fresh disposable database"
            from alembic import command
            from alembic.config import Config
            from OpenSSL import crypto
            cfg = Config("alembic.ini")
            cfg.set_main_option("sqlalchemy.url", url)
            original = crypto.X509.gmtime_adj_notAfter
            with patch.object(crypto.X509, "gmtime_adj_notAfter",
                              lambda cert, seconds: original(cert, min(seconds, 2_000_000_000))):
                command.upgrade(cfg, "3b2c4d5e6f70")
                command.upgrade(cfg, "head")
                command.downgrade(cfg, "3b2c4d5e6f70")
                command.upgrade(cfg, "head")
        else:
            Base.metadata.create_all(engine)
        with Session(engine) as db:
            fixture_rows = [
                AdminRole(id=1, code="OWNER"),
                AdminRole(id=2, code="SUPER_ADMIN"),
                AdminRole(id=3, code="ADMIN"),
                AdminUserCreationMode(id=1, code="FREE_FORM"),
                AdminUserCreationMode(id=2, code="PLAN_ONLY"),
                AdminAccountStatus(id=1, code="ACTIVE"),
                AdminAccountStatus(id=2, code="SUSPENDED"),
                AdminAccountStatus(id=3, code="DISABLED"),
                AdminSuspensionReason(id=1, code="MANUAL"),
                AdminSuspensionReason(id=2, code="CREDIT_EXHAUSTED"),
                AdminSuspensionReason(id=3, code="ACCOUNT_EXPIRED"),
                AdminHierarchySettings(id=1, enabled=False, max_depth=64),
            ]
            for row in fixture_rows:
                db.merge(row)
            owner = Admin(username="owner", hashed_password="x", is_sudo=True)
            db.add(owner)
            db.flush()
            db.add(MarzhelpAdminSettings(admin_id=owner.id, total_traffic=None))
            db.commit()
            admin_hierarchy.set_owner(db, owner.username)
            child = Admin(username="reseller", hashed_password="x",
                          parent_admin_id=owner.id, role_id=3)
            db.add(child)
            db.flush()
            settings = MarzhelpAdminSettings(
                admin_id=child.id, billing_mode="ALLOCATED_TRAFFIC",
                user_creation_mode_id=2, money_billing_enabled=True,
                money_balance_toman=1_000_000, last_positive_charge_toman=1_000_000,
                total_traffic=None, renewal_enabled=True, all_inbounds=True,
                all_user_limits=True,
            )
            db.add(settings)
            db.commit()
            admin_hierarchy.reparent_subtree(db, owner, child, owner)
            tag = "VLESS TCP"
            inbound_config = {"tag":tag, "protocol":"vless", "network":"tcp", "tls":"none",
                              "port":443, "sni":[], "host":[], "path":"", "header_type":"none"}
            with patch.object(xray.config, "inbounds_by_tag", {tag: inbound_config}), patch.object(
                    xray.config, "inbounds_by_protocol", {"vless":[inbound_config]}):
                inbound = ProxyInbound(tag=tag)
                db.add(inbound)
                db.flush()
                host = ProxyHost(remark="selected {USERNAME}", address="one.example", inbound=inbound)
                db.add(host)
                db.flush()
                a = access_groups.create(db, owner, AccessGroupInput(
                    name="Standard", inbounds=[tag], hosts={tag:[host.id]}))
                b = access_groups.create(db, owner, AccessGroupInput(
                    name="Luxury", inbounds=[tag], hosts={tag:[host.id]}))
                terms = PlanTerms(owner.id, 20 * 2**30, 30, None,
                                  "no_reset", "replace", "extend_max", False)
                template, _ = catalog.create_template(db, owner, name="20 GB", terms=terms)
                offer = catalog.create_offer(db, owner, template_id=template.id, group_id=a.id,
                                              price_toman=40000, state=SaleState.ENABLED)
                catalog.create_offer(db, owner, template_id=template.id, group_id=b.id,
                                     price_toman=70000, state=SaleState.ENABLED)
                offer_id, a_id, b_id = offer.id, a.id, b.id
                db.commit()

                def create(group_id):
                    return admin_plans.create_user_from_plan(
                        db, actor=child, plan_id=offer_id, username="tariff-customer",
                        status="active", note=None, idempotency_key="new-tariff-create",
                        access_group_id=group_id)

                with self.assertRaises(admin_hierarchy.HierarchyError) as err:
                    create(b_id)
                self.assertEqual(err.exception.code, "plan_access_group_mismatch")
                db.rollback()
                self.assertEqual(db.query(User).count(), 0)
                self.assertEqual(settings.money_balance_toman, 1_000_000)
                user, assignment, created = create(a_id)
                self.assertTrue(created)
                self.assertEqual(user.access_group_id, a_id)
                self.assertEqual(settings.money_balance_toman, 960000)
                snapshot = db.query(PlanTariffPurchase).filter_by(assignment_id=assignment.id).one()
                self.assertEqual(snapshot.price_toman, 40000)
                self.assertEqual(snapshot.billing_snapshot["charged_toman"], 40000)
                catalog.change_tariff(db, owner, tariff_id=offer_id, expected_version=1,
                                      price_toman=50000, state=SaleState.ENABLED)
                db.commit()
                _, _, created = create(a_id)
                self.assertFalse(created)
                self.assertEqual(settings.money_balance_toman, 960000)
                with self.assertRaises(admin_hierarchy.HierarchyError) as err:
                    create(b_id)
                self.assertEqual(err.exception.code, "idempotency_conflict")
                db.rollback()
                user, renewed_assignment, renewed = admin_plans.renew_user_from_plan(
                    db, actor=child, user=user, plan_id=offer_id,
                    idempotency_key="new-tariff-renew", access_group_id=a_id)
                self.assertTrue(renewed)
                self.assertEqual(settings.money_balance_toman, 910000)
                self.assertEqual(snapshot.price_toman, 40000)
                next_snapshot = db.query(PlanTariffPurchase).filter_by(
                    assignment_id=renewed_assignment.id).one()
                self.assertEqual(next_snapshot.price_toman, 50000)
                _, _, renewed = admin_plans.renew_user_from_plan(
                    db, actor=child, user=user, plan_id=offer_id,
                    idempotency_key="new-tariff-renew", access_group_id=a_id)
                self.assertFalse(renewed)
                self.assertEqual(settings.money_balance_toman, 910000)
                self.assertEqual(db.query(AdminMoneyTransaction).count(), 2)
                self.assertEqual(db.query(UserPlanAssignment).count(), 2)
                self.assertEqual(db.query(PlanTariffPurchase).count(), 2)
                from app.utils import tariff_transfer
                from app.db.tariff_models import GroupTransferRule
                from app.utils.tariff_policy import TransferPolicy
                db.add(GroupTransferRule(source_group_id=a_id, destination_group_id=b_id,
                                         policy=TransferPolicy.DIFFERENCE.value,
                                         updated_by_admin_id=owner.id))
                db.add(GroupTransferRule(source_group_id=b_id, destination_group_id=a_id,
                                         policy=TransferPolicy.DIFFERENCE.value,
                                         updated_by_admin_id=owner.id))
                user.used_traffic = 10 * 2**30
                db.commit()
                expiry = (user.expire, user.on_hold_expire_duration)
                quote = tariff_transfer.quote(db, actor=child, user_id=user.id,
                                              destination_group_id=b_id)
                self.assertEqual(quote.price_toman, 10000)
                args = dict(actor=child, user_id=user.id, destination_group_id=b_id,
                            expected_source_group_id=a_id,
                            expected_source_tariff_version_id=quote.source.tariff_version.id,
                            expected_destination_tariff_version_id=quote.destination.tariff_version.id,
                            expected_price_toman=10000, idempotency_key="new-tariff-transfer")
                with self.assertRaises(admin_hierarchy.HierarchyError) as err:
                    tariff_transfer.transfer(db, **{**args, "expected_price_toman": 9999})
                self.assertEqual(err.exception.code, "tariff_quote_conflict")
                db.rollback()
                self.assertEqual(settings.money_balance_toman, 910000)
                if url:
                    uid, aid = user.id, child.id
                    db.rollback()
                    def transfer_once(_):
                        with Session(engine) as concurrent_db:
                            result = tariff_transfer.transfer(
                                concurrent_db, **{**args, "actor": concurrent_db.get(Admin, aid), "user_id": uid})
                            concurrent_db.commit()
                            return result[1], result[2]
                    with ThreadPoolExecutor(max_workers=2) as pool:
                        results = list(pool.map(transfer_once, range(2)))
                    self.assertEqual(sorted(results), [(10000, False), (10000, True)])
                    db.rollback()
                    user = db.get(User, uid)
                    price, changed = 10000, True
                else:
                    user, price, changed = tariff_transfer.transfer(db, **args)
                    db.commit()
                self.assertTrue(changed)
                self.assertEqual(price, 10000)
                self.assertEqual(settings.money_balance_toman, 900000)
                self.assertEqual(user.access_group_id, b_id)
                self.assertEqual(user.data_limit, 20 * 2**30)
                self.assertEqual(user.used_traffic, 10 * 2**30)
                self.assertEqual((user.expire, user.on_hold_expire_duration), expiry)
                _, _, changed = tariff_transfer.transfer(db, **args)
                self.assertFalse(changed)
                self.assertEqual(settings.money_balance_toman, 900000)
                with self.assertRaises(admin_hierarchy.HierarchyError) as err:
                    tariff_transfer.quote(db, actor=child, user_id=user.id, destination_group_id=a_id)
                self.assertEqual(err.exception.code, "cheaper_group_transfer_forbidden")
                db.rollback()
                self.assertEqual(db.query(AdminMoneyTransaction).count(), 3)
                self.assertEqual(db.query(PlanTariffPurchase).count(), 3)
                from app.utils import tariff_reservation, user_deletion_finance
                from app.db import crud
                from app.db.tariff_models import PlanTariffReservation
                luxury = db.query(PlanTariff).filter_by(access_group_id=b_id).one()
                luxury_offer = catalog.resolve_offer(db, plan=db.get(AdminUserPlan, luxury.id),
                                                      group_id=b_id, operation=Operation.RESERVE_RENEWAL)
                reservation_args = dict(actor=child, user_id=user.id, plan_id=luxury.id,
                                        access_group_id=b_id, expected_tariff_version_id=luxury_offer.tariff_version.id,
                                        expected_price_toman=70000, idempotency_key="new-tariff-reserve")
                before = settings.money_balance_toman
                old_volume = user.data_limit
                old_expiry = (user.expire, user.on_hold_expire_duration)
                if url:
                    uid, aid = user.id, child.id
                    db.rollback()
                    def reserve_once(_):
                        with Session(engine) as concurrent_db:
                            row, changed = tariff_reservation.reserve(
                                concurrent_db, **{**reservation_args, "actor": concurrent_db.get(Admin, aid), "user_id": uid})
                            reservation_id = row.id
                            concurrent_db.commit()
                            return reservation_id, changed
                    with ThreadPoolExecutor(max_workers=2) as pool:
                        results = list(pool.map(reserve_once, range(2)))
                    self.assertEqual(results[0][0], results[1][0])
                    self.assertEqual(sum(r[1] for r in results), 1)
                    db.rollback()
                    reservation_id = results[0][0]
                    row = db.get(PlanTariffReservation, reservation_id)
                    changed = True
                else:
                    row, changed = tariff_reservation.reserve(db, **reservation_args)
                    reservation_id = row.id
                    db.commit()
                self.assertTrue(changed)
                self.assertEqual(settings.money_balance_toman, before - 70000)
                self.assertEqual(user.data_limit, old_volume)
                self.assertEqual((user.expire, user.on_hold_expire_duration), old_expiry)
                self.assertEqual(user.used_traffic, 10 * 2**30)
                _, changed = tariff_reservation.reserve(db, **reservation_args)
                self.assertFalse(changed)
                self.assertEqual(settings.money_balance_toman, before - 70000)
                with self.assertRaises(admin_hierarchy.HierarchyError) as err:
                    tariff_reservation.reserve(db, **{**reservation_args, "idempotency_key":"another-reservation"})
                self.assertEqual(err.exception.code, "tariff_reservation_pending")
                db.rollback()
                catalog.change_tariff(db, owner, tariff_id=luxury.id, expected_version=1,
                                      price_toman=90000, state=SaleState.ENABLED)
                db.commit()
                reserved_quota = settings.used_traffic
                reserved_renewals = settings.renewals_used
                user = crud.reset_user_by_next(db, user)
                self.assertEqual(settings.money_balance_toman, before - 70000)
                self.assertEqual(settings.used_traffic, reserved_quota)
                self.assertEqual(settings.renewals_used, reserved_renewals)
                self.assertEqual(user.used_traffic, 0)
                self.assertEqual(user.data_limit, 20 * 2**30)
                self.assertIsNone(user.next_plan)
                self.assertEqual(db.get(PlanTariffReservation, reservation_id).state, "activated")
                from app.db.models import SaleFact
                paid_fact = db.query(SaleFact).filter_by(kind="reserve").one()
                self.assertEqual((paid_fact.tariff, paid_fact.charged), (70000, 70000))
                self.assertEqual(db.query(SaleFact).filter_by(kind="reserve_activate").count(), 0)
                self.assertEqual(user_deletion_finance.purchase(db, user)[0], 70000)
                self.assertEqual(db.query(AdminMoneyTransaction).count(), 4)
                self.assertIsNone(crud.reset_user_by_next(db, user))
                self.assertEqual(db.query(AdminMoneyTransaction).count(), 4)
                latest = catalog.resolve_offer(db, plan=db.get(AdminUserPlan, luxury.id),
                                               group_id=b_id, operation=Operation.RESERVE_RENEWAL)
                new_args = {**reservation_args, "expected_tariff_version_id": latest.tariff_version.id,
                            "expected_price_toman": 90000, "idempotency_key": "new-tariff-cancel"}
                cancelled, changed = tariff_reservation.reserve(db, **new_args)
                self.assertTrue(changed)
                db.commit()
                balance_after_reserve = settings.money_balance_toman
                with self.assertRaises(admin_hierarchy.HierarchyError) as err:
                    tariff_reservation.cancel(db, actor=child, user_id=user.id, confirm_no_refund=True)
                self.assertEqual(err.exception.code, "tariff_owner_only")
                db.rollback()
                with self.assertRaises(admin_hierarchy.HierarchyError) as err:
                    tariff_reservation.cancel(db, actor=owner, user_id=user.id, confirm_no_refund=False)
                self.assertEqual(err.exception.code, "invalid_reservation_cancel_confirmation")
                db.rollback()
                cancelled = tariff_reservation.cancel(db, actor=owner, user_id=user.id, confirm_no_refund=True)
                db.commit()
                self.assertEqual(cancelled.state, "cancelled")
                self.assertEqual(settings.money_balance_toman, balance_after_reserve)
                self.assertIsNone(user.next_plan)
                self.assertIsNone(tariff_reservation.pending(db, user.id))
                self.assertEqual(db.query(AdminMoneyTransaction).count(), 5)
                # End-to-end exercise of time and consumption settlement through the same Plan API.
                from app.db.models import AdminUserPlanAccess
                from app.utils.group_billing import available_days
                dedicated = access_groups.create(db, owner, AccessGroupInput(
                    name="Unlimited", inbounds=[tag], hosts={tag:[host.id]}))
                for mode in ("USER_CREDIT","USED_TRAFFIC"):
                    acct = Admin(username="timed" if mode=="USER_CREDIT" else "metered",
                                 hashed_password="x", parent_admin_id=owner.id, role_id=3)
                    db.add(acct)
                    db.flush()
                    wallet = MarzhelpAdminSettings(admin_id=acct.id, billing_mode=mode,
                        user_creation_mode_id=2, money_billing_enabled=mode=="USED_TRAFFIC",
                        money_balance_toman=10000 if mode=="USED_TRAFFIC" else 0,
                        last_positive_charge_toman=10000 if mode=="USED_TRAFFIC" else 0,
                        max_users=10 if mode=="USER_CREDIT" else None,
                        total_traffic=None, renewal_enabled=True, all_inbounds=True, all_user_limits=True)
                    db.add(wallet)
                    db.commit()
                    admin_hierarchy.reparent_subtree(db, owner, acct, owner)
                    if mode=="USER_CREDIT":
                        terms45 = PlanTerms(owner.id,0,45,2,"no_reset","replace","extend_max",False)
                        tpl,_=catalog.create_template(db,owner,name="45 days",terms=terms45)
                        timed=catalog.create_offer(db,owner,template_id=tpl.id, group_id=dedicated.id,
                            price_toman=550000,state=SaleState.ENABLED)
                        pid=timed.id
                        with self.assertRaises(admin_hierarchy.HierarchyError) as err:
                            catalog.create_offer(db,owner,template_id=tpl.id, group_id=a_id,
                                price_toman=550000,state=SaleState.ENABLED)
                        self.assertEqual(err.exception.code, "mixed_product_group")
                    else:
                        a.billing_rates={"usage":3500,"allocated":2000,"version":1}
                        pid=offer_id
                    db.add(AdminUserPlanAccess(admin_id=acct.id,plan_id=pid))
                    db.commit()
                    gid = dedicated.id if mode == "USER_CREDIT" else a_id
                    opts=dict(actor=acct,plan_id=pid,username="service-"+acct.username,
                              status="active",note=None,idempotency_key="new-"+mode,access_group_id=gid)
                    u,_,made=admin_plans.create_user_from_plan(db,**opts)
                    self.assertTrue(made)
                    self.assertFalse(admin_plans.create_user_from_plan(db,**opts)[2])
                    self.assertEqual(wallet.spent_days,90 if mode=="USER_CREDIT" else 0)
                    admin_plans.renew_user_from_plan(db,actor=acct,user=u,plan_id=pid,
                        idempotency_key="renew-"+mode,access_group_id=gid)
                    if mode=="USER_CREDIT":
                        self.assertEqual(available_days(wallet),120)
                        resolved=catalog.resolve_offer(db,plan=db.get(AdminUserPlan,pid),
                            group_id=gid,operation=Operation.RESERVE_RENEWAL)
                        args45=dict(actor=acct,user_id=u.id,plan_id=pid,access_group_id=gid,
                            expected_tariff_version_id=resolved.tariff_version.id,
                            expected_price_toman=0,idempotency_key="reserve-45-days")
                        with self.assertRaises(admin_hierarchy.HierarchyError) as limit:
                            tariff_reservation.reserve(db,**args45)
                        self.assertEqual(limit.exception.code,"waiting_renewal_limit")
                        u.used_traffic=1
                        db.commit()
                        queued,_=tariff_reservation.reserve(db,**args45)
                        db.commit()
                        self.assertEqual(available_days(wallet),30)
                        self.assertFalse(tariff_reservation.reserve(db,**args45)[1])
                        tariff_reservation.activate(db,u,queued)
                        db.commit()
                        self.assertEqual(available_days(wallet),30)
                        self.assertEqual(u.concurrent_user_limit,2)
                        self.assertEqual(wallet.money_balance_toman,0)
                    else:
                        self.assertEqual(wallet.money_balance_toman,10000)
                samples = []
                for group in (a, dedicated):
                    t,_ = catalog.create_template(db,owner,name=f"Trial {group.id}",
                        terms=PlanTerms(owner.id,2**30,1,None,"no_reset","replace","extend_max",True))
                    samples.append((group.id,catalog.create_offer(db,owner,template_id=t.id,
                        group_id=group.id,price_toman=0,state=SaleState.ENABLED).id))
                for mode in ("USED_TRAFFIC", "ALLOCATED_TRAFFIC"):
                    acct = Admin(username="fixed-"+mode.lower(), hashed_password="x", parent_admin_id=owner.id, role_id=3)
                    db.add(acct)
                    db.flush()
                    wallet = MarzhelpAdminSettings(admin_id=acct.id, billing_mode=mode,
                        user_creation_mode_id=2, money_billing_enabled=True, money_balance_toman=2_000_000,
                        last_positive_charge_toman=2_000_000, renewal_enabled=True, all_inbounds=True,
                        all_user_limits=True, access_group_ids=[a.id,b.id,dedicated.id])
                    db.add(wallet)
                    db.commit()
                    admin_hierarchy.reparent_subtree(db, owner, acct, owner)
                    admin_plans.grant_default_offers(db, owner, acct, wallet)
                    self.assertTrue(admin_plans.can_use_plan(db, acct, timed.id))
                    admin_plans.replace_sale_selection(db, owner, acct, wallet, [])
                    self.assertFalse(admin_plans.can_use_plan(db, acct, timed.id))
                    admin_plans.replace_sale_selection(db, owner, acct, wallet, [timed.id])
                    u,_,made=admin_plans.create_user_from_plan(db,actor=acct,plan_id=timed.id,
                        username="u-"+mode.lower(),status="active",note=None,
                        idempotency_key="fixed-new-"+mode,access_group_id=dedicated.id)
                    self.assertTrue(made)
                    self.assertEqual(wallet.money_balance_toman, 1_450_000)
                    admin_plans.renew_user_from_plan(db,actor=acct,user=u,plan_id=timed.id,
                        idempotency_key="fixed-renew-"+mode,access_group_id=dedicated.id)
                    self.assertEqual(wallet.money_balance_toman, 900_000)
                    with self.assertRaises(admin_hierarchy.HierarchyError) as limit:
                        tariff_reservation.reserve(db,actor=acct,user_id=u.id,plan_id=timed.id,
                            access_group_id=dedicated.id,expected_tariff_version_id=resolved.tariff_version.id,
                            expected_price_toman=550000,idempotency_key="fixed-reserve-"+mode)
                    self.assertEqual(limit.exception.code,"waiting_renewal_limit")
                    self.assertEqual(wallet.money_balance_toman, 900_000)
                    u.used_traffic=1
                    db.commit()
                    queued,_=tariff_reservation.reserve(db,actor=acct,user_id=u.id,plan_id=timed.id,
                        access_group_id=dedicated.id,expected_tariff_version_id=resolved.tariff_version.id,
                        expected_price_toman=550000,idempotency_key="fixed-reserve-"+mode)
                    db.commit()
                    self.assertEqual(wallet.money_balance_toman,350_000)
                    tariff_reservation.activate(db,u,queued)
                    db.commit()
                    self.assertEqual(wallet.money_balance_toman,350_000)
                    self.assertFalse(wallet.spent_days)
                    wallet.money_balance_toman = 1_000_000
                    self.assertEqual(wallet.trial_quota,5)
                    admin_plans.replace_sale_selection(db,owner,acct,wallet,[timed.id]+[p for g,p in samples])
                    for i,(gid,pid) in enumerate(samples):
                        args=dict(actor=acct,plan_id=pid,username=f"t{i}-"+mode.lower(),
                            status="active",note=None,idempotency_key=f"trial-{i}-"+mode,access_group_id=gid)
                        test,_,made=admin_plans.create_user_from_plan(db,**args)
                        self.assertTrue(made)
                        self.assertFalse(admin_plans.create_user_from_plan(db,**args)[2])
                        self.assertEqual(wallet.trial_quota,4-i)
                        self.assertEqual(wallet.money_balance_toman,1_000_000)
                        self.assertEqual(test.status,"on_hold")
                        self.assertFalse(test.expire)
                        self.assertEqual(test.on_hold_expire_duration,86400)
                    for _ in range(2):
                        admin_plans.renew_user_from_plan(db,actor=acct,user=test,plan_id=timed.id,
                            idempotency_key="convert-"+mode,access_group_id=dedicated.id)
                        self.assertEqual(wallet.trial_quota,4)
                        self.assertEqual(wallet.trials_used,1)
                        self.assertEqual(wallet.money_balance_toman,450_000)
        engine.dispose()


class MigrationTests(unittest.TestCase):
    def test_additive_schema_empty_rollback_and_retry(self):
        engine = sa.create_engine("sqlite+pysqlite:///:memory:")
        path = Path(__file__).resolve().parents[1] / "app/db/migrations/versions/4d8c6a9b210f_plan_tariff_catalog.py"
        spec = importlib.util.spec_from_file_location("tariff_migration", path)
        migration = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(migration)
        with engine.begin() as conn:
            Base.metadata.create_all(conn, tables=[
                t for t in Base.metadata.sorted_tables if t.name not in NEW_TABLES | {"plan_tariff_reservations"}])
            before = set(sa.inspect(conn).get_table_names())
            with Operations.context(MigrationContext.configure(conn)):
                migration.upgrade()
                migration.upgrade()
                self.assertEqual(set(sa.inspect(conn).get_table_names()) - before, NEW_TABLES)
                for name in NEW_TABLES:
                    columns = {c["name"] for c in sa.inspect(conn).get_columns(name)}
                    self.assertEqual(columns, set(Base.metadata.tables[name].columns.keys()))
                reservation_path = path.with_name("5ea9c71b302d_paid_tariff_reservations.py")
                reservation_spec = importlib.util.spec_from_file_location("reservation_migration", reservation_path)
                reservation_migration = importlib.util.module_from_spec(reservation_spec)
                reservation_spec.loader.exec_module(reservation_migration)
                reservation_migration.upgrade()
                reservation_migration.upgrade()
                self.assertEqual(set(sa.inspect(conn).get_table_names()) - before,
                                 NEW_TABLES | {"plan_tariff_reservations"})
                reservation_migration.downgrade()
                migration.downgrade()
                self.assertEqual(set(sa.inspect(conn).get_table_names()), before)
        engine.dispose()


if __name__ == "__main__":
    unittest.main()
