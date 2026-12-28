# NewMaster synchronization — 2026-12-28

## Source and branch history

- main: d0a78df1b426e859ada1cc61d786d0544d1c3749 (unchanged).
- dev/newmaster: 3a76c642dfbe2921b0cfd1609e254ff9d3c66c0e, already synchronized.
- The two previously local UI commits were imported through the GitHub API because direct Git HTTPS push lacked credentials. Original b216e2e38c84ef3451e6695ac65eb21ac6532cc2 maps to 293e205a870ead5407008b5ce81ce0eec2f907c9, with identical tree 1cd056dc72011dc0c8420a1466c9441ee76df2fb. Original c6a74e82c36e0a68681a1a25aab624c67caffae3 maps to fee1e3ae6d26365aacf7ad13923dc25a5bed6922, with identical tree 97ee93e817e34bd146074a5e9b3dfa2675f47d4a. Original history is retained in the local checkpoint/newmaster-ui-local-c6a74e8 branch.
- The active panel image remains users-c6a74e8. All 63 changed runtime Python and built dashboard files still present in the candidate tree matched the running container by SHA-256. No tracked changes or untracked source remained in either checkout. Only ignored node_modules and stats.html were identified in the UI checkout.
- Only committed source and built assets were transferred; path checks and limited pattern scanning found no apparent private keys, common API tokens or credential-bearing connection strings in the two UI commits. This is not a comprehensive secret audit.
- No main merge, release, tag, image rebuild, service restart or live database change was performed. No push workflows ran for the imported UI head.

## Verification

- Isolated MySQL migration from an empty database and upgrade from the existing main revision 3b2c4d5e6f70 both reached 817bd423c0af (head). This is a schema test, not a full end-to-end installation or populated production upgrade.
- 21 tariff unit tests passed. Exact checkout targeted pytest suite: 62 passed, 6 subtests passed (deprecation warnings). This includes reports, user-management queries, tariff and renewal logic, wallet duration, access permissions and the QA installer contract. Disposable DBs and networks were removed.
- TypeScript noEmit passed; UI deployment helper passed 3 tests. Installer shell syntax and V1 routing/upgrade contract passed.
- Merge gates remain open: legacy stage1 UI contract rejects the new combined Users summary (requires embedded Analytics); development branch already has a separate failing account-count label assertion. Both branches fail the compact admin section, Hosts form module resolution and admin form submit checks. These require review, not automatic assertion deletion.
- The installer public-source fallback test failed with HTTP 404 when fetching its source fixture; the installer and that test are unchanged from main. Full installation/startup/login and real sales bot smoke tests were not performed.
- Both development histories are ahead of main with no main-only commits. No content conflict is expected from ancestry alone, but tests must be reviewed before merge.

This checkpoint records synchronization and verification only. No additional feature development was made.
