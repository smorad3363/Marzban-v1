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

## Backend catalog checkpoint — 2026-12-27

Owner clarified NewMaster and the bot are test installations and will be
reinstalled. Prioritize correct business behavior and fresh-schema support;
do not spend time on unnecessary test-data migration or releases. No request
to delete current data. No production migration/deployment in this step.

Implemented additive migration 4d8c6a9b210f and ORM models: shared technical
templates and versions, stable legacy offer IDs, independent tariff versions,
group transfer rules and immutable purchase snapshots. An explicit import
service groups identical technical terms; it never guesses group assignments.
Legacy purchase endpoints retain the existing payload and reject mismatched
offers in a configured catalog. The catalog query supports group and operation
filters. New creation and renewal use the existing billing transaction and
record price, tariff/template revision, group and actual charge chain. Old
unconfigured catalogs retain legacy behavior until explicitly configured.

Owner-only management API: list catalog, create/update shared template,
create/edit tariff, atomic batch edit, history, and transfer rule update.
Legacy price/plan edits cannot silently change a mapped tariff. Generic user
edit blocks paid transfer and unpaid reservation bypasses; permitted zero-cost
group transfers and renewal policies are checked. The dedicated paid transfer
and paid reservation operations remain to be implemented.

Verification on the NewMaster development worktree: 19/19 unittest cases
passed inside the existing application image, network disabled, using isolated
SQLite fixtures. The tests exercise schema upgrade/retry/empty rollback,
independent tariffs, shared technical edits, existing IDs, free/renew-only,
explicit group mismatch, actual create/renew and wallet debit (40k then 50k),
immutable original purchase price and idempotent retry. MySQL migration,
full existing regression suite, concurrent transaction tests, browser UI,
paid transfer/reservation, copying and preview tools are NOT VERIFIED / not
complete. No production DB write, container restart, build or release.

## Confirmed transfer checkpoint

The explicit transfer quote/confirmation APIs now use the same wallet ledger
as Plan purchases. They compare matching technical offers, apply the
remaining-volume fraction at each reseller edge, check the quoted tariff
versions and price, reject a cheaper destination and replay the recorded
result for a matching idempotency key. Quota, usage and expiry stay unchanged.
Pending queue blocks a transfer. Owner finite transfers remain free.
The integration test extended the original purchase/renewal case: with
10/20 GiB remaining and a 20,000 toman difference, exactly 10,000 was charged;
a changed confirmation, cheaper destination and duplicate charge were
rejected or prevented. All 19 targeted tests passed before reservation work.
MySQL concurrency and browser integration remain unverified.

Paid reservation service and schema are separate in-progress work in the
server development worktree. Its API and tests are incomplete and excluded
from this commit; do not deploy the worktree as a finished feature.

## Prepaid reservation checkpoint

Implemented a durable paid reservation model and additive migration
5ea9c71b302d, a quote/purchase/read/cancel API, and activation via the existing
next-plan scheduler. Purchase records exact price and technical versions and
consumes the applicable quota; activation applies the purchased version
without a second debit or quota consumption. One pending reservation per
account. Cancellation requires Owner confirmation and does not issue an
automatic refund. Guards protect pending reservations against direct
renewal, transfer, reset, deletion, or queue replacement.
Refund lookup after activation uses the original purchase ledger and the
activation usage baseline.

Targeted SQLite suite: 19/19 passed including extended integration
assertions for reservation purchase, repeated request, a price change
from 70,000 to 90,000 toman, activation without another charge, and Owner
cancellation without refund. Migration upgrade/retry/empty downgrade tested
on SQLite. MySQL concurrency, full regression suite, HTTP/browser runtime
and live deployment remain unverified. No active database/service changes.

## Dashboard and MySQL verification checkpoint

Added technical-plan, tariff matrix, per-group price/transfer-rule views,
single-cell and batch revisions with preview, tariff history/restore,
group-first provisioning, and common renewal/reservation/transfer dialogs.
Existing group network editor is retained. Group copying currently operates
per missing offer; atomic full-group copy and browser visual review remain.
Persian error messages distinguish tariff conflicts, forbidden transfers,
missing offers and outstanding reservations. Source-only dashboard changes;
the generated dashboard assets must be rebuilt from the final source before
deployment.

MySQL test used a fresh internal Docker network and separate disposable
database; migrations upgraded from the previous head, downgraded while empty
and upgraded again. The initial concurrent transfer replay exposed stale
snapshot reads, now corrected using locking current reads for transfer and
reservation replay. Final results: 10/10 catalog tests (including the MySQL
integration with two simultaneous transfer requests and two simultaneous
reservation requests), 19/19 SQLite tariff tests. TypeScript check, initial
production UI build and mocked Plans/Access UX test succeeded. Production
database and services untouched. Final visual/HTTP regression and real-data
migration dry-run remain required before deployment.

## Atomic group copy and API contract checkpoint

Group-copy preview now accepts percent/fixed adjustment and rounding; the
owner-only batch endpoint validates source price and technical versions and
creates all missing destination offers in one transaction. Existing
destination prices, network permissions, category grants and representative
overrides are not overwritten or copied. Trial tariffs remain zero.
SQLite service tests include stale-source and existing-destination rejection;
HTTP ASGI tests exercise real route validation, owner authorization and
legacy available-plan create/renew filters against synthetic accounts.
UI tests exercise preview without writes, confirmation payload, group-first
creation and renewal and retry keys. The UI boundary checks retain exact
hashes for this authorized feature scope, without changing unrelated files.
Fresh installation is prioritized per the owner's clarification; no existing
NewMaster test accounts have been deleted, migrated or restarted.

Category management remains reachable for the Owner. New offers can carry
an explicit representative-access category, and category-only edits create
a new revision without changing unrelated grants or financial overrides.
Legacy tariff edits that omit category_id preserve it. HTTP tests verify
the category assignment and preservation during a subsequent price change.
Current targeted backend suite: 21/21 passed.
