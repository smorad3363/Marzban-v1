# v1.1.27 — NewMaster follow-up

- Preserve the real Owner and ADMIN roles, three commercial modes, delegated Access Group inheritance and explicit narrowing.
- Start new plan time on first recorded use; preserve pending renewal duration and previous user entitlements.
- Protect allocation and usage accounting on deletion, renewal and reset; explicit refund below 1 GiB and review at or above 1 GiB; prevent repeated credit.
- Disable manual reset for new Admins by default; preserve history.
- Keep the Owner node bandwidth graph raw; retain weighted accounting elsewhere; improve Persian dashboard and transport errors.
- Refund removes the affected credentials without a global Xray restart. Old sessions can continue on existing cores; later reported volume can recover refunded credit. No core version change, no Master traffic enabled.
- Preserve sales API compatibility. NewMaster validation evidence and outstanding acceptance limitations: [checkpoint](NEWMASTER_CHECKPOINT.md). Historical 521 cause not reproduced; actual external closed-source bot and live first-use validation remain pending.

Use `marzban update --version v1.1.27` once the immutable release is published. The standard installation wrapper resolves the latest published stable release.
