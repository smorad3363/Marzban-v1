"""Pure tariff and transfer rules.

These functions are deliberately independent of persistence, permissions,
transactions and network changes. A caller must resolve authorised offers and
effective prices under the same database transaction as the purchase.
"""
from __future__ import annotations

from dataclasses import dataclass
from enum import Enum


class TariffPolicyError(ValueError):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


class SaleState(str, Enum):
    ENABLED = "enabled"
    RENEW_ONLY = "renew_only"
    DISABLED = "disabled"


class Operation(str, Enum):
    CREATE = "create"
    RENEW = "renew"
    RESERVE_RENEWAL = "reserve_renewal"


class TransferPolicy(str, Enum):
    FREE = "free"
    DIFFERENCE = "difference"
    RENEW_ONLY = "renew_only"
    OWNER_ONLY = "owner_only"


DEFAULT_TRANSFER_POLICY = TransferPolicy.RENEW_ONLY


@dataclass(frozen=True)
class PlanTerms:
    """Only technical/commercial entitlement fields, never price or network scope."""
    owner_admin_id: int
    data_limit: int
    duration_days: int
    concurrent_user_limit: int | None
    reset_strategy: str
    renewal_volume_strategy: str
    renewal_time_strategy: str
    is_trial: bool


def _nonnegative_int(value: int) -> None:
    if type(value) is not int or value < 0:
        raise TariffPolicyError("invalid_tariff_amount")


def require_tariff_operation(
    *,
    price_toman: int | None,
    state: SaleState,
    operation: Operation,
) -> None:
    """Missing/disabled is never free. Renew-only permits renewal reservations."""
    if not isinstance(state, SaleState) or not isinstance(operation, Operation):
        raise TariffPolicyError("invalid_tariff_operation")
    if price_toman is None or state is SaleState.DISABLED:
        raise TariffPolicyError("tariff_unavailable")
    _nonnegative_int(price_toman)
    if state is SaleState.RENEW_ONLY and operation is Operation.CREATE:
        raise TariffPolicyError("tariff_renew_only")


def require_legacy_group_match(*, offer_group_id: int, requested_group_id: int) -> None:
    """Preserve old IDs; never silently reinterpret an incompatible request."""
    if offer_group_id != requested_group_id:
        raise TariffPolicyError("plan_access_group_mismatch")


def remaining_volume_difference(
    *,
    source_price_toman: int,
    destination_price_toman: int,
    total_bytes: int,
    remaining_bytes: int,
) -> int:
    """Integer toman, rounded up; time is intentionally not an input."""
    for value in (source_price_toman, destination_price_toman, total_bytes, remaining_bytes):
        _nonnegative_int(value)
    if total_bytes == 0:
        raise TariffPolicyError("unlimited_group_transfer_forbidden")
    if destination_price_toman < source_price_toman:
        raise TariffPolicyError("cheaper_group_transfer_forbidden")
    difference = destination_price_toman - source_price_toman
    remaining = min(remaining_bytes, total_bytes)
    return (difference * remaining + total_bytes - 1) // total_bytes


def group_transfer_charge(
    *,
    policy: TransferPolicy,
    owner: bool,
    at_renewal: bool,
    source_unlimited: bool,
    destination_unlimited: bool,
    source_price_toman: int | None,
    destination_price_toman: int | None,
    total_bytes: int,
    remaining_bytes: int,
) -> int:
    """Quote extra transfer charge, not the normal purchase price on renewal.

    Same-group renewals are not transfers and must not call this function.
    Unlimited transfers are forbidden even for the Owner. Owner manual
    transfers for finite plans are free, without granting network permission.
    """
    if not isinstance(policy, TransferPolicy):
        raise TariffPolicyError("invalid_group_transfer_policy")
    if source_unlimited or destination_unlimited or total_bytes == 0:
        raise TariffPolicyError("unlimited_group_transfer_forbidden")
    _nonnegative_int(total_bytes)
    _nonnegative_int(remaining_bytes)
    if owner:
        return 0
    if destination_price_toman is None or source_price_toman is None:
        raise TariffPolicyError("tariff_unavailable")
    _nonnegative_int(source_price_toman)
    _nonnegative_int(destination_price_toman)
    if destination_price_toman < source_price_toman:
        raise TariffPolicyError("cheaper_group_transfer_forbidden")
    if policy is TransferPolicy.OWNER_ONLY:
        raise TariffPolicyError("group_transfer_owner_only")
    if policy is TransferPolicy.RENEW_ONLY and not at_renewal:
        raise TariffPolicyError("group_transfer_renew_only")
    if at_renewal or policy is TransferPolicy.FREE:
        return 0
    return remaining_volume_difference(
        source_price_toman=source_price_toman,
        destination_price_toman=destination_price_toman,
        total_bytes=total_bytes,
        remaining_bytes=remaining_bytes,
    )
