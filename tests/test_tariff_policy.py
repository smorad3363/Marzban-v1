"""Pure domain tests; do not initialise the application or touch a database."""
import importlib.util
import sys
import unittest
from dataclasses import replace
from pathlib import Path

path = Path(__file__).resolve().parents[1] / "app/utils/tariff_policy.py"
spec = importlib.util.spec_from_file_location("newmaster_tariff_policy", path)
policy = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = policy
spec.loader.exec_module(policy)


class TariffPolicyTests(unittest.TestCase):
    def assert_code(self, code, function, **kwargs):
        with self.assertRaises(policy.TariffPolicyError) as caught:
            function(**kwargs)
        self.assertEqual(caught.exception.code, code)

    def transfer(self, **overrides):
        args = dict(
            policy=policy.TransferPolicy.DIFFERENCE,
            owner=False, at_renewal=False,
            source_unlimited=False, destination_unlimited=False,
            source_price_toman=40_000, destination_price_toman=70_000,
            total_bytes=20 * 2**30, remaining_bytes=10 * 2**30,
        )
        args.update(overrides)
        return policy.group_transfer_charge(**args)

    def test_exact_volume_examples_and_clamp(self):
        for gb, amount in [(0, 0), (5, 7500), (10, 15000), (15, 22500),
                           (20, 30000), (25, 30000)]:
            with self.subTest(gb=gb):
                self.assertEqual(self.transfer(remaining_bytes=gb * 2**30), amount)

    def test_integer_rounding_without_float(self):
        self.assertEqual(self.transfer(total_bytes=3, remaining_bytes=1,
                                       source_price_toman=0, destination_price_toman=1), 1)

    def test_cheaper_denied_even_at_renewal_or_free_policy(self):
        for renewal in (True, False):
            for mode in policy.TransferPolicy:
                self.assert_code("cheaper_group_transfer_forbidden", self.transfer,
                                 destination_price_toman=39_999,
                                 at_renewal=renewal, policy=mode)

    def test_unlimited_denied_even_for_owner_and_renewal(self):
        for owner in (True, False):
            for renewal in (True, False):
                for flag in ("source_unlimited", "destination_unlimited"):
                    self.assert_code("unlimited_group_transfer_forbidden", self.transfer,
                                     owner=owner, at_renewal=renewal, **{flag: True})
        self.assert_code("unlimited_group_transfer_forbidden", self.transfer, total_bytes=0)

    def test_default_and_manual_rules(self):
        self.assertIs(policy.DEFAULT_TRANSFER_POLICY, policy.TransferPolicy.RENEW_ONLY)
        self.assert_code("group_transfer_renew_only", self.transfer,
                         policy=policy.DEFAULT_TRANSFER_POLICY)
        self.assertEqual(self.transfer(policy=policy.DEFAULT_TRANSFER_POLICY, at_renewal=True), 0)
        self.assert_code("group_transfer_owner_only", self.transfer,
                         policy=policy.TransferPolicy.OWNER_ONLY, at_renewal=True)
        self.assertEqual(self.transfer(owner=True, policy=policy.TransferPolicy.OWNER_ONLY,
                                       destination_price_toman=None), 0)
        self.assertEqual(self.transfer(policy=policy.TransferPolicy.FREE), 0)
        self.assertEqual(self.transfer(at_renewal=True), 0)
        self.assert_code("tariff_unavailable", self.transfer, destination_price_toman=None)

    def test_free_is_not_missing_and_renew_only(self):
        for operation in policy.Operation:
            policy.require_tariff_operation(price_toman=0, state=policy.SaleState.ENABLED,
                                            operation=operation)
            self.assert_code("tariff_unavailable", policy.require_tariff_operation,
                             price_toman=None, state=policy.SaleState.ENABLED, operation=operation)
            self.assert_code("tariff_unavailable", policy.require_tariff_operation,
                             price_toman=0, state=policy.SaleState.DISABLED, operation=operation)
        self.assert_code("tariff_renew_only", policy.require_tariff_operation, price_toman=50000,
                         state=policy.SaleState.RENEW_ONLY, operation=policy.Operation.CREATE)
        for operation in (policy.Operation.RENEW, policy.Operation.RESERVE_RENEWAL):
            policy.require_tariff_operation(price_toman=50000, state=policy.SaleState.RENEW_ONLY,
                                            operation=operation)

    def test_legacy_binding_fails_without_reinterpretation(self):
        policy.require_legacy_group_match(offer_group_id=2, requested_group_id=2)
        self.assert_code("plan_access_group_mismatch", policy.require_legacy_group_match,
                         offer_group_id=2, requested_group_id=3)

    def test_terms_do_not_merge_distinct_entitlements(self):
        terms = policy.PlanTerms(1, 20 * 2**30, 30, None, "no_reset",
                                 "replace", "extend_max", False)
        for field, value in dict(owner_admin_id=2, data_limit=0, duration_days=60,
                                 concurrent_user_limit=1, reset_strategy="day",
                                 renewal_volume_strategy="add",
                                 renewal_time_strategy="replace", is_trial=True).items():
            self.assertNotEqual(terms, replace(terms, **{field: value}))

    def test_invalid_values_rejected(self):
        for amount in (-1, 1.5, True):
            self.assert_code("invalid_tariff_amount", self.transfer, remaining_bytes=amount)
        self.assert_code("invalid_tariff_operation", policy.require_tariff_operation,
                         price_toman=0, state="enabled", operation=policy.Operation.CREATE)


if __name__ == "__main__":
    unittest.main()
