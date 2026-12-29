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

## Sales and finance reports — 2026-12-28

Base c4ec81f, dev/newmaster only. NewMaster test host. The separately named
NewMaster-Tariffs.md v15 was absent from the accessible Library (title,
content and full Markdown inventory). This is the existing repository record.
Reviewed the current code, schema and the Unslop references at 86c7e48
(SKILL, Signs, Tokens and RTL, Damir Sokolovsky, CC BY 4.0).

- Four dashboard tabs at /audit-logs/. Preserve activity search and old
  requests/alerts links. Tehran Persian dates, side drawers, combined inbox,
  compact controls, trend and previous equal-length calendar window. Saturday
  week start, Persian month start, custom ranges up to 366 days. New GET
  /api/reports and /api/reports/options. Existing audit date parameters remain.
- Migration 817bd423c0af adds indexed sale_facts and ledger date indexes.
  Facts have no cascading user FK. Capture one buyer row in the same commit
  as create/renew/reserve/form and original-buyer refund. No activation,
  group transfer, credit grant, ancestor margin or adjustment counted as
  a purchase. Paid/time events count as sales. A reserve is a renewal.
  Trials, waived, free, metered and zero-debit events remain distinct.
  Net = purchase debits + direct usage settlements minus actual refunds.
  Time in user-days; dashboard divides by 30. Retail remains null without
  a source. No reconstruction with today's prices or today's billing mode.
- Usage follows the existing non-reset cursor transaction. Half-hour UTC
  buckets respect Tehran midnight. Label by active assignment, never pending
  reservations. Unknown plan remains unassigned. Split integer rounding by
  direct group then plan ID before descendant legs using the original wallet
  carry. This is report attribution only, not a change to the settlement.
  No historical per-user usage inferred from coalesced ancestor journals.
- Current hierarchy controls rows, options, ranking, totals and XLSX. Fail
  closed on missing actor. Only owner sees tariff. No pricing edges or
  internal formulas in report responses. XLSX uses inline strings and
  batched reads. Financial journal shows each account movement separately.
  Live balances are independent of historical dates.
- Restored a single-transaction logical backup from 6fe031aa82cb into an
  isolated MySQL 26.7.0 network. Corrected collation conflict during rehearsal.
  Restored five creation records (two known tariff snapshots at 70000 and
  550000, one legacy assignment and two forms), no actual debit. Incomplete
  historical rows are marked. No snapshot revaluation.
- Targeted suite: 36 passed plus six subtests (reports, tariffs, audit,
  collection and usage cursors). Includes missing actor, cross-scope XLSX,
  paired reseller legs, refunds, time, repeated usage, combined filters,
  reservation replay/activation and frozen price. Updated audit fixture to
  provision its real sudo principal. HTTP with injected identity on restored
  data: options, all three views, finance, XLSX, Persian dates and activity
  returned 200; invalid date 422. XLSX archive and XML validated.
- 100000 synthetic paid rows in an isolated rollback transaction returned
  100000 sales and 100000000 toman in each view. One local run after reducing
  ranking work: all 0.766s, admin 1.362s, product 1.278s. Not a concurrency SLA.
- TypeScript and Vite production build. Browser tests on built assets with
  mocked HTTP at 390 / 768 / 1440, light Admin and dark Owner, tab switching,
  sales and audit drawers, finance, grouping and inbox. Browser screenshots
  and logs kept privately on NewMaster. No external publication, release,
  main merge, new tag or manual Actions dispatch.
- Fresh isolated MySQL 26.7.0 migration, empty downgrade, upgrade again,
  concurrent replay and tariff catalog suite: 12 passed. Not tested here
  on MySQL 8.0. Build carries existing Vite chunk-size warnings.

### NewMaster deployment evidence

- Runtime 167cf84, image marzban-v1-local:reports-cached-167cf84 based
  on the verified c4ec81f image with unchanged Dockerfile and dependencies.
  The normal Docker build also succeeded. Recreated only the panel service.
- Final pre-deploy dump restored to a separate database and migrated with
  the candidate image before rollout. Protected host backup directory
  /root/nm-reports-c4ec81f contains pre-deploy.sql.gz and compose.original.
  Rollback: preserve a new dump first, revert the panel image with the saved
  compose file and recreate only marzban. The schema is additive. Do not
  downgrade nonempty facts or overwrite newer transactions with a stale dump.
- Live revision 817bd423c0af; 5 users, 2 tariff purchases, 5 report facts,
  zero charged/refunded, no money or accounting journal entries. Internal
  health passed, panel and MySQL healthy, panel restart count zero. Live
  reports, options and audit returned HTTP 401 without auth. SHA256 matched
  for reports.py and built index.html. No live purchase or refund generated.
- Final browser test: 30 viewport/section checks across two theme/role
  combinations. Controls 36px desktop, 44px mobile/tablet. Desktop first
  controls 121/112px wide, mobile 166px. No page-level overflow.
- GitHub read access verified. Push attempted and blocked by unavailable
  GitHub HTTPS authentication on the host. Remote dev/newmaster remained
  c4ec81f at verification. Local branch and bundle retained for fast-forward.

## NewMaster service permissions and client origin — 2026-12-29

Active local branch feature/newmaster-plan-billing, server code abf9a86, image marzban-v1-local:edit-abf9a86, additive migration ba063f712ccd. The older dev/audit-compact checkpoint 026b94d is an ancestor. No push, merge, CI or release. No global connection control change. Restricted backup on NewMaster under /root/nm-plan-qa/edit includes the original compose file, source archive and MySQL dump. Never distribute the backup.

- Direct edits by ordinary admins are scoped to their own users. USED_TRAFFIC can change finite volume and expiry or waiting duration. ALLOCATED_TRAFFIC, trials and unlimited service terms are locked. Status changes use a minimal patch, preserve waiting time and existing reservations, and retain penalty and exhaustion checks. Use paid routes for renewals and reservations. Existing reservation guards remain in effect.
- Owner can select a subset of authorized hosts on a plan user's network form. Clearing the override restores the current group. The shared access group controls network changes for existing bindings. Individual exclusions retain protocol credentials. A group change clears the override. Removing the last selected host requires restoring or revising the override first. Existing purchased plan terms are not rewritten when editing the catalog.
- Client provenance is descriptive only. Send X-Panel-Client: bot on password login or on the creation request. Existing bot: automation labels remain supported. Dashboard sends dashboard. Generic sessions remain API, absent evidence stays unknown. The native Telegram edit handler requires a mapped administrator. Bot integration is not configured for live testing here.
- Final targeted run passed 233 tests, including scoped bulk changes, first-use activation, origin classification, tariff purchase, host subset and credential restoration. TypeScript and dashboard production build passed. Both production containers healthy. Read-only authenticated HTTP probes returned four owner-visible users, two web and two unknown. Both plan users exposed authorized network options to Owner. Ordinary administrator received 403 for network settings. All four existing users retain default network settings. No live customer mutation, interactive browser test or external bot transaction was performed.


## 2026-12-29 Tehran • NewMaster verification

Local runtime 029c4fd on feature/newmaster-plan-billing, migration dec298a1b452. No push, merge, CI or release. Backups and QA logs in /root/nm-check-1798492292/reboot. Run resource-capped build, MySQL and browser jobs sequentially.

* Seller onboarding has four fields, two wallet models, PLAN_ONLY default, all permitted offers and inherited constraints. Defaults are 5 shared trials, 0 child slots, 80% alert and 10/20% freeze/cutoff. Manual refunds require a grant. Existing custom percentages were retained.
* MySQL hierarchy tests confirmed one successful concurrent last-slot creation, continued management at zero, recharging and rejection of excess delegation. Explicit null denotes unlimited. Lock hierarchy before inserts.
* Connected unexpired users with remaining volume cannot be deleted even after disabling or resetting. An eligible unused purchase and one pending reservation reverse their original entries, excluding usage settlement. A reservation blocks another reservation and manual reset. Current plan metadata excludes pending reservations.
* Seven refund entries, seven audit records and seven alerts on a disposable MySQL copy. Three concurrent MySQL tests and a restored report test passed. Focused runs of 87, 55 and 22 cases overlap. The original 25 failures were revisited with explicit historical fixtures and separate new-policy regressions. No full repository or MySQL 8 run.
* Chromium tested creation and editing at 390/800/1440 px, origin SVG and reset visibility at 390/1440 px in both themes. Live read-only API verified owner and seller scope. HTTP assets matched. Six data fingerprints matched immediately across each deployment. A new web user and ledger activity appeared between deployments. External Telegram and real device connections remain untested.
