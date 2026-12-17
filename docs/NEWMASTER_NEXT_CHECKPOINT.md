# NewMaster next issues — 2026-12-17
Branch: fix/newmaster-next-issues; baseline 440608557e8c1016045c27f561e7295a12f5c627 (login redesign #69 already deployed). No main merge or production work.
- Task 1 unified installer: candidate auto-dispatch, refuse partial/unknown state or downgrade, same-version no-restart guard, prefetch verified target, verified backup and restore unchanged service on pre-migration backup failure; preserve compose resource settings/MySQL.
- Task 2 alerts: backend reason/details, one shared banner, distinct low/zero/debt and trial messages; existing subtree scopes retained. 53 backend targeted tests passed at e222358/9062f67.
- Task 3 errors: localized message and trace on separate lines, keep transport/API codes; user creation errors inline in all three forms.
- Task 4 contact: self-service fixed follow-up request recorded in scoped incident; one active request, explicit user click, no arbitrary recipient, read-only exception restricted to exact routes. No external Telegram delivery promised.
- Task 5 remove footer slogan and forbidden UI terminology; preserve custom branding.
- One-off branch-only dashboard build workflow 50038846351 succeeded; generated assets committed 1b16e1b481b97dcfab270fc051cff77f824fc29c; temporary workflow removed.
- Pending: exact contract digest update, installer routing tests, additional authorization test, staging backup/deploy/health and real browser acceptance. No claim of complete acceptance.
