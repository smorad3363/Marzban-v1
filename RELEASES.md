# v1.1.29

Release target: v1.1.29

Keep counter-based logins consistent with customer invoices. [Notes](docs/RELEASE_NOTES_v1.1.29.md).

# v1.1.28

Release target: v1.1.28

NewMaster tariff, accounting, renewal and dashboard fixes. [Notes](docs/RELEASE_NOTES_v1.1.28.md).

# v1.1.27

Release target: v1.1.27

NewMaster hierarchy, Access Group, first-use plan activation, billing/refund, reset authorization, node graph and Persian error fixes. Refunds revoke credentials without restarting Xray; already-open sessions may continue. [Notes](docs/RELEASE_NOTES_v1.1.27.md).

# v1.1.26

Release target: v1.1.26

Replace the wide user table with the approved responsive card layout: two users per desktop row and one per mobile row, clear boundaries and direct actions. Official compatible return to v1.1.25 is supported. [Notes](docs/RELEASE_NOTES_v1.1.26.md).

# v1.1.25

Release target: v1.1.25

Compact user workspace, direct operations, actionable alerts, report tabs and unrestricted whole-Toman inputs. Official update supports a qualified same-schema rollback to v1.1.24. [Notes](docs/RELEASE_NOTES_v1.1.25.md).

# v1.1.24

Release target: v1.1.24

Bound standalone Node memory, enforce idle policies for modern cores, and verify a compatible Xray build for classic and SS2022 traffic. [Notes](docs/RELEASE_NOTES_v1.1.24.md).

# v1.1.23

Release target: v1.1.23

Fix SS2022 node config and support simultaneous legacy and SS2022 inbounds. [Notes](docs/RELEASE_NOTES_v1.1.23.md).

# v1.1.22

Release target: v1.1.22

Shadowsocks 2022 AES-256-GCM multi-user support and migration. [Notes](docs/RELEASE_NOTES_v1.1.22.md).

# v1.1.21

Release target: v1.1.21

Keep Admin submission controls visible, show persistent form errors and preserve the form during saving. [Notes](docs/RELEASE_NOTES_v1.1.21.md).

# v1.1.20

Release target: v1.1.20

Management-only fresh Master installation, scoped persistent alert center and consumption-rate visibility. [Notes](docs/RELEASE_NOTES_v1.1.20.md).

# v1.1.19

Release target: v1.1.19

Capped daily Form duration pricing and mandatory finite account time. [Notes](docs/RELEASE_NOTES_v1.1.19.md).

# v1.1.18

Release target: v1.1.18

Fix Admin wallet persistence, legacy debt recovery, duration coefficients and Trial management. [Notes](docs/RELEASE_NOTES_v1.1.18.md).

# v1.1.17

Release target: v1.1.17

Reconcile removed core Inbounds with Access Groups and add explicit tag rename. [Notes](docs/RELEASE_NOTES_v1.1.17.md).

# v1.1.16

Release target: v1.1.16

Preserve Owner exemption in financial ancestor checks. [Notes](docs/RELEASE_NOTES_v1.1.16.md).

# v1.1.15

Release target: v1.1.15

Deletion purchase refunds, direct-parent decisions, debt controls and Plan renewal. [Notes](docs/RELEASE_NOTES_v1.1.15.md).

# v1.1.14

Release target: v1.1.14

Explicit Access Group network synchronization. [Notes](docs/RELEASE_NOTES_v1.1.14.md).

# v1.1.13

Release target: v1.1.13

Access Group navigation and delegated permission refresh. [Notes](docs/RELEASE_NOTES_v1.1.13.md).

# v1.1.12

Release target: v1.1.12

Host editor and Access Group refresh fixes. See [release notes](docs/RELEASE_NOTES_v1.1.12.md).

# v1.1.11

Release target: v1.1.11

Safety fixes and unified latest-stable installer. See [release notes](docs/RELEASE_NOTES_v1.1.11.md). Real traffic qualification remains pending.

# Marzban V1 — Immutable Releases

Current stable: v1.1.10. Latest **verified stable Release**: [v1.1.10](https://github.com/smorad3363/Marzban-v1/releases/tag/v1.1.10) (published 2026-10-16). Source commit: `b09801ca922199b06eaf43938664544331328668`.

Release notes: [v1.1.10](docs/RELEASE_NOTES_v1.1.10.md).

Published multi-arch image: `ghcr.io/smorad3363/marzban-v1:v1.1.10`, digest `sha256:2b37aefc1b37a2e3f6c27489e69ca323f34e5aa3c00ff2e51c55c59361f5bb8f`. Both published-image verification and disposable fresh installation **PASS**; see [STATE](docs/STATE.md), [TESTING](docs/TESTING.md) and [RELEASE](docs/RELEASE.md).

Prior stable [v1.1.9](https://github.com/smorad3363/Marzban-v1/releases/tag/v1.1.9) and older tags/images (including historical v1.0.9, v1.1.7 and v1.1.8) remain unchanged. Immutable image names use `ghcr.io/smorad3363/marzban-v1:vX.Y.Z` and `ghcr.io/smorad3363/marzban-v1:sha-<short-source-sha>`.

```bash
marzban update --version v1.1.10
sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/smorad3363/Marzban-v1/v1.1.10/scripts/marzban.sh)" @ install --version v1.1.10 --database mysql
```
