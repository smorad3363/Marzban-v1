# NewMaster tariffs — development checkpoint

Branch: dev/newmaster. Baseline: d0a78df1b426e859ada1cc61d786d0544d1c3749.
This is a development branch, not a released or deployed implementation.

## Owner decisions (2026-12-27)

- Separate shared technical Plan terms, Access Group network scope and
  versioned tariff for each pair. Keep stable legacy sale IDs, versions,
  assignments and accounting. Do not infer the original network group
  of historical assignments from the current user group.
- Missing tariff is unavailable, zero is free; renew-only cannot create.
  New purchase, renewal and renewal reservation use the current tariff.
  A paid reservation is activated without a second charge or price change.
- Access Group destination policies: free, difference, renewal-only
  (default), Owner-only. Finite group transfers to cheaper destinations
  are forbidden for representatives. Unlimited group transfers are
  forbidden altogether, including Owner and renewal. Manual finite
  Owner transfer can be free. Existing network/admin checks remain.
- Mid-cycle difference is proportional to remaining volume only, not time.
  Quota and expiry are unchanged. During renewal charge the new renewal
  price, not an additional mid-cycle difference.
- Old API must reject incompatible plan/group pairs without silently
  substituting either. Existing mismatched users remain unchanged;
  subsequent purchase or renewal needs an explicit compatible selection.

## Technical decisions pending integration verification

- Compare effective prices for the same buyer, taking each parent's
  effective rate into account in the accounting transaction; calculate
  using integer bytes/toman, clamped to the entitlement and rounded up
  to a whole toman. Rounding is an implementation proposal.
- Pure tariff_policy.py is only a rule layer; it does not yet enforce
  database, permission, accounting, API or network behavior.
- Keep old sale IDs as compatibility aliases / offers, not as the shared
  technical plan identity. Group and legacy category/admin grants must
  remain independent and enforced. Never merge technically unequal plans
  or different owners.
- Add versioned templates, offers, price history and operation snapshots
  through additive migration; explicitly validate the legacy mapping
  instead of matching groups by name at runtime. Historical unknown group
  must stay unknown. Test against a disposable database before live
  migration; verify a backup by restore before altering production.
- Integrate authoritative tariff resolution across catalog, create,
  renew, reserve, transfer, bulk operations and old API. Use existing
  billing transaction and locking; preserve replay with immutable operation
  identity, reject changed group or amount for reused keys. Enforce
  permissions in backend, and never rely on UI filtering alone.
- UI follows the approved Unslop/Signs/Tokens/RTL standard; read current
  references before UI work. No UI change in this checkpoint.

## Verification

- python3 -m unittest discover -s tests -p test_tariff_policy.py -v:
  9 tests passed on NewMaster's isolated development worktree.
- Not yet verified: migration, accounting integration, application API,
  live user lifecycle, UI and deployment. No live database changes.
