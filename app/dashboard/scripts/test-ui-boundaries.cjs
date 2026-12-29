// A presentation change must preserve the existing network and action contracts.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const baselinePath = path.join(__dirname, 'ui-behavior-baseline.json');
const printer = ts.createPrinter({ removeComments: true });
function extract(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const result = { requests: [], actions: [], options: [] };
  const print = node => printer.printNode(ts.EmitHint.Unspecified, node, source);
  function visit(node) {
    if (ts.isCallExpression(node) && /^(fetch|useQuery|useMutation)$/.test(node.expression.getText(source))) result.requests.push(print(node));
    if (ts.isJsxAttribute(node) && /^(on[A-Z].*|isDisabled|hidden)$/.test(node.name.text)) result.actions.push(print(node));
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === 'option') result.options.push(print(node));
    ts.forEachChild(node, visit);
  }
  visit(source);
  for (const key in result) result[key].sort();
  return result;
}
const base = '270ffdddb8d1ac01b3c985dccc14058db27840e7';
if (process.argv.includes('--record')) {
  assert.equal(cp.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), base);
  const files = cp.execFileSync('git', ['ls-files', 'src'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(f => /\.tsx?$/.test(f));
  const contracts = Object.fromEntries(files.map(file => [file, extract(file, fs.readFileSync(path.join(root, file), 'utf8'))]));
  fs.writeFileSync(baselinePath, JSON.stringify({ base, contracts }, null, 2) + '\n');
  console.log(`Recorded ${files.length} original UI contracts at ${base}`);
} else {
  const { contracts } = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  // Owner-approved Plans UX replaces exactly two navigation/dismissal gestures.
  // Keep the immutable baseline and every request, business action, guard and option.
  const presentationReplacements = {
    'src/pages/Plans.tsx': [{ old: 'onClick={() => document.getElementById("access-groups")?.scrollIntoView({ behavior: "smooth", block: "start" })}', replacement: 'onChange={changeTab}', remaining: 1 }],
    'src/components/AccessGroupManager.tsx': [{ old: 'onClick={() => setDraft(emptyDraft())}', replacement: 'onClose={closeEditor}', remaining: 1 }],
    // Inline node editor: only obsolete selection and raw-certificate gestures are replaced.
    'src/components/NodesManagementWorkspace.tsx': [
      { old: 'onClick={() => row.editable && setSelectedKey(row.key)}', replacement: 'onClick={() => row.editable && setSelectedKey(selectedRow ? null : row.key)}', remaining: 1 },
      { old: 'onClick={(event) => {\n        event.stopPropagation();\n        if (row.editable)\n            setSelectedKey(row.key);\n    }}', replacement: 'onClick={() => row.editable && setSelectedKey(selectedRow ? null : row.key)}', remaining: 1 },
      { old: 'onClick={() => setShowCertificate((value) => !value)}', replacement: 'onClick={copyCertificate}', remaining: 1 },
      { old: 'onClick={(event) => selectCertificate(event.currentTarget)}', replacement: 'onClick={copyCertificate}', remaining: 1 },
      { old: 'onSaved={() => undefined}', replacement: 'onSaved={() => setSelectedKey(null)}', remaining: 1 },
      // Owner-approved independent node task dialogs.
      { old: 'onClick={() => setExpanded((value) => !value)}', replacement: 'onClick={open}', remaining: 1 },
      { old: 'onClick={() => setSelectedKey("new")}', replacement: 'onClick={() => setAddingNode(true)}', remaining: 1 },

    ],
  };
  // Owner-approved alert presentation changes only the summary query's toast callback.
  // Compare its exact request, key, enabled guard and polling options after removing
  // that one callback; the new callback must remain the named UI announcer.
  const alertSummary = text => {
    const source = ts.createSourceFile('query.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const call = source.statements[0]?.expression;
    assert.ok(ts.isCallExpression(call) && call.expression.getText(source) === 'useQuery');
    const options = call.arguments[2];
    assert.ok(ts.isObjectLiteralExpression(options));
    const announcements = options.properties.filter(p => p.name?.getText(source) === 'onSuccess');
    assert.equal(announcements.length, 1);
    const readonlyOptions = ts.factory.updateObjectLiteralExpression(options, options.properties.filter(p => p !== announcements[0]));
    const readonlyCall = ts.factory.updateCallExpression(call, call.expression, call.typeArguments, [call.arguments[0], call.arguments[1], readonlyOptions]);
    return { contract: printer.printNode(ts.EmitHint.Unspecified, readonlyCall, source), announcement: printer.printNode(ts.EmitHint.Unspecified, announcements[0], source) };
  };
  // Only the explicitly reorganized presentation gestures may move. Preserve
  // every original request/payload and the immutable protected-source baseline.
  const reorganizedActions = new Set([
    'src/pages/Users.tsx', 'src/components/Header.tsx',
    'src/components/FiltersCompact.tsx', 'src/components/UsersTablePro.tsx',
    'src/components/CreateUserFromPlan.tsx', 'src/components/AlertCenter.tsx',
  ]);
  // Follow-up scope: group picker/query, explicit refund operations, and Owner duration control.
  // Exact AST contract hashes from the reviewed delta against b2b9f829; other files
  // continue to use the original immutable comparison. No wildcard exemptions.
  // Owner-approved account-quota repair: exact changed contract digests only.
  const approvedFollowupUI = {
    "src/pages/admins/AdminsPage.tsx": "86f07182098e9eb1ea7ec73203963233465cf9bcc41652394bf7700158a99e1e",
  "src/components/AccessGroupManager.tsx": "a67ad2519ab296a0bc4365049391fc0f428a414e4e5467ca27c91315dd554830",
  "src/pages/admins/AdminTable.tsx": "f011e7710a065e86e1d7db78989aa8aae4e62de6d3da677a2c706080dca85ca8",
  "src/components/UsersTablePro.tsx": "c8235fd1dc32275fbbcab6bbf0d303e8afb6a90b5bae802c82a3fdd2709282ad",
  "src/components/AdminCreditSummary.tsx": "46cc7450c2424a38f6fef1130d46c39be572919a8a9461bf7cf5280dbae92207",
  "src/components/AdminHierarchyPanel.tsx": "31e8b59d4eb190f319e4c8739ce24633a3a7ad616df0a645da89c65e40fbe8c7",
  "src/components/CreateUserFromPlan.tsx": "b2b60b535cbb3488c3174dd27842b99518845a0be7ffb2b6ed83fa31fea500d8",
  "src/pages/Plans.tsx": "3298a6a7df7cf8ecd01d185ebdec680b9fa4cc43fa075c540c5eff91cf8b107c",
  "src/components/AdminFormDrawer.tsx": "411f4db672748599cf3d368f41628204e69dbd5b4a2fa250fdfeb436939cd696",
  "src/components/DeleteUserModal.tsx": "f0b2c9719bf31ad7efac6d5b8c49a3f2a6fff35443e4ebcf8f0986c5b404460a",
  "src/components/UserDialog.tsx": "9205eda446cd9d072fe84f1c399c3450c5902293a5c86ef3312e53aeb51ed7c7",
  "src/pages/admins/RequestsAlerts.tsx": "67ffadc3fa756edfdbdb70bdce62822df3f083c962a9c297af12057493ef3a58"
};
  // Approved tariff redesign: exact reviewed contracts, including the two new components.
  // Snapshot of the integrated NewMaster release (fb4b4a4). Pin exact
  // request/action ASTs and source bytes, including previously exempt files.
  const nm = require('./newmaster-1.1.28-contracts.json');
  const tariffUI = {
  "src/components/CreateUserFromPlan.tsx": "0cb2d706ecb071e62f988ebe95fb7e9a766e5b7ac5234e827e22091f07a242fb",
  "src/components/UsersTable.tsx": "25125cc70f58da738865c653e2158442f6b40593e22145720e784bde8cf9ea0e",
  "src/components/UsersTablePro.tsx": "84f74630ddd14f71fcb77193b96d65987dca671ff0098f9f92092d01b8e91542",
  "src/components/plans/TariffCatalog.tsx": "f496fc8f6c2ed06f99a45c747254002a0c0035323621b1db84258e987956ce90",
  "src/components/plans/TariffUserActions.tsx": "5b1762bd8dd59ff2697fcb0f8495c4dfb866b907c62d5bff9a6b0c6d6aa55858",
  "src/pages/Plans.tsx": "6616b1ae5df6ec2ba651b3125877d9090c59d0ce0818eea9133947c84b096753"
};
  Object.assign(tariffUI, nm.ui);
  for(const [file,digest] of Object.entries(tariffUI)) {
    assert.equal(crypto.createHash("sha256").update(JSON.stringify(extract(file,fs.readFileSync(path.join(root,file),"utf8")))).digest("hex"),digest,file+": tariff UI contract changed");
  }
  for (const [file, expected] of Object.entries(contracts)) {
    if(tariffUI[file]) continue;
    const actual = extract(file, fs.readFileSync(path.join(root, file), 'utf8'));
    if (approvedFollowupUI[file]) {
      assert.equal(crypto.createHash('sha256').update(JSON.stringify(actual)).digest('hex'),
        approvedFollowupUI[file], file + ': approved follow-up UI contract changed');
      continue;
    }
    if (file === 'src/components/CreateUserFromPlan.tsx') {
      // Quick creation changes presentation callbacks and stores its retry key
      // with the request identity. Its effective Plan/network APIs and payload
      // remain the same; exercise retry behavior in test-workspace-ux.cjs.
      const calls = list => list.filter(x => x.startsWith('fetch(')).map(x => x.replace(/idempotency_key: request\.current(?:\.id)?/g, 'idempotency_key: REQUEST_KEY'));
      // The only intentional payload change is first-use activation for new plans.
      assert.deepEqual(calls(actual.requests), calls(expected.requests).map(x => x.includes('/users/from-plan') ? x.replace('status: "active"', 'status: "on_hold"') : x), 'Quick creation API or payload changed');
      assert.deepEqual(actual.requests.filter(x => x.startsWith('useQuery')), expected.requests.filter(x => x.startsWith('useQuery')), 'Effective Plan/network query guards changed');
    } else if (file === 'src/components/AlertCenter.tsx') {
      const isSummary = text => text.includes('api("/admin-management/alert-center")');
      const oldSummary = expected.requests.filter(isSummary), newSummary = actual.requests.filter(isSummary);
      assert.equal(oldSummary.length, 1); assert.equal(newSummary.length, 1);
      assert.equal(alertSummary(newSummary[0]).contract, alertSummary(oldSummary[0]).contract, 'Alert summary transport or polling changed');
      assert.equal(alertSummary(newSummary[0]).announcement, 'onSuccess: announce', 'Unexpected alert callback replacement');
      assert.deepEqual(actual.requests.filter(x => !isSummary(x)), expected.requests.filter(x => !isSummary(x)), 'Other alert queries changed');
    } else assert.deepEqual(actual.requests, expected.requests, `${file}: network/query contract changed`);
    for (const key of ['actions', 'options']) {
      if (key === 'actions' && reorganizedActions.has(file)) continue;
      if (key === 'options' && file === 'src/components/CreateUserFromPlan.tsx') continue;
      const remaining = [...actual[key]];
      for (const item of expected[key]) {
        // Owner explicitly removed the logo upload control; keep favicon and all API contracts.
        if (file === 'src/pages/Settings.tsx' && key === 'actions' && item === 'onChange={(event) => uploadBrand("logo", event)}') {
          assert.ok(!actual.actions.includes(item), 'Removed logo input must stay absent');
          continue;
        }
        const index = remaining.indexOf(item);
        if (file === 'src/pages/Settings.tsx' && key === 'actions' && item === 'isDisabled={uploading}' && index === -1) {
          assert.equal(actual.actions.filter(action => action === item).length, expected.actions.filter(action => action === item).length - 1, 'Only the removed logo field may lose its upload guard');
          continue;
        }
        if (index === -1 && key === 'actions') {
          if (file === "src/components/UserDialog.tsx" && item.includes("if (!date)\n            notifyRequiredDuration();")) {
            const updated = item.replace("if (!date)", "if (!date && !ownerUnlimited)");
            assert.ok(remaining.includes(updated), "Owner-only date-clear action changed unexpectedly");
            remaining.splice(remaining.indexOf(updated), 1);
            continue;
          }
          const approved = presentationReplacements[file]?.find(change => change.old === item && change.remaining > 0);
          if (approved) {
            assert.ok(actual.actions.includes(approved.replacement), `${file}: replacement interaction missing`);
            approved.remaining--;
            continue;
          }
        }
        assert.ok(index !== -1, `${file}: existing ${key} changed: ${item.slice(0, 160)}`);
        remaining.splice(index, 1);
      }
    }
  }
  const protectedFiles = JSON.parse(fs.readFileSync(baselinePath, 'utf8')).protectedFiles;
  const repository = path.resolve(root, '../..');
  const files = cp.execFileSync('git', ['ls-files'], { cwd: repository, encoding: 'utf8' }).trim().split('\n');
  const protectedNames = files.filter(file => !file.startsWith('app/dashboard/') || /^app\/dashboard\/src\/(service|contexts|types|hooks)\//.test(file));
  // Preserve all previously protected files, except the precise SS2022 feature.
  const ss2022Allowlist = new Set(
    ['1.1.22', '1.1.23', '1.1.24', '1.1.25', '1.1.26', '1.1.27'].includes(fs.readFileSync(path.join(repository, 'VERSION'), 'utf8').trim()) ? [
      'VERSION', 'RELEASES.md', 'app/__init__.py', 'app/models/proxy.py',
      'app/subscription/share.py', 'app/subscription/v2ray.py',
      'app/utils/shadowsocks2022.py', 'app/xray/config.py', 'app/xray/operations.py', 'app/xray/node.py', 'docs/RELEASE_NOTES_v1.1.23.md',
      'docker-compose.yml', 'docs/RELEASE_NOTES_v1.1.22.md',
      'scripts/marzban.sh', 'scripts/migrate_shadowsocks2022.py',
      'tests/test_shadowsocks2022.py', 'xray_api/types/account.py',
      'xray_api/proto/proxy/shadowsocks_2022/account_pb2.py', 'xray_config.json',
    ] : []
  );
  // The owner-approved Node compatibility release changes only these additional
  // runtime, image, documentation and test files. Keep every UI behavior check
  // and the immutable baseline; unknown backend additions still fail closed.
  const nodeMemoryAllowlist = new Set(
    fs.readFileSync(path.join(repository, 'VERSION'), 'utf8').trim() === '1.1.24' || fs.readFileSync(path.join(repository, 'VERSION'), 'utf8').trim() === '1.1.25' || fs.readFileSync(path.join(repository, 'VERSION'), 'utf8').trim() === '1.1.26' || fs.readFileSync(path.join(repository, 'VERSION'), 'utf8').trim() === '1.1.27' ? [
      'Dockerfile', 'README.md', 'docker-compose.node.yml',
      'node_runtime/config.py', 'node_runtime/core.py', 'node_runtime/memory.py',
      'scripts/Dockerfile.dev', 'scripts/install-xray.sh',
      'tests/node_panel_e2e.sh', 'tests/node_memory_e2e.py', 'tests/test_node_memory.py',
      'docs/RELEASE_NOTES_v1.1.24.md',
    ] : []
  );
  const workspaceReleaseFiles = new Set(['docs/RELEASE_NOTES_v1.1.27.md', 'docs/RELEASE_NOTES_v1.1.26.md', 'docs/RELEASE_NOTES_v1.1.25.md', 'tests/test_compatible_patch_rollback.py']);
  const approvedRoleCleanup = {
    "app/models/admin.py": "a45b161601a65e15ee24daa6e1b9192fcd8c034a670157e018486f912f485b41",
    "app/utils/admin_hierarchy.py": "d8c9c790b0dec13540f9a18a7df65c7e8df7e8be4523a287bfe07126fbfcc1a4",
    "tests/test_admin_hierarchy_service.py": "2d3f59d863e84a8dd63d27c1bd0defa507856383045566060a53570892064ab4",
    "tests/test_stage5_restricted_creation_namespace.py": "8913018e6837ef556717b056564c6c547bb41e7e47ffce1a371f36e9276f5e46",
    "app/db/migrations/versions/d9e4f6b2a710_retire_legacy_super_admin.py": "deff6f67092785ff0ff8612f70769aa9526d5986b9af65979e0e134469e064a1",
    "tests/test_user_access_scope.py": "e7f356edd48ffaa3091e508239def3aa0d308c2082a1e1176d325813cad4863c",
    "app/utils/marzhelp_policy.py": "99796e231cb8e1f69e4fe1449e4bc0569079cbbca9e28d524e7418239ec71847",
    "tests/test_mysql_stage8_bulk_jobs.py": "4b33a2ce4c5f2fcdb0ff18fee8309e6f61a8b40fbd5a54fbc4442ed1732a2500"
};
  const approvedFollowupSources = {
    "tests/test_stage5_restricted_creation_namespace.py": "43481f874c84de84cc6e1777d8567b4a82568fccad9b2667026cf780a0493198",
    "tests/test_admin_management.py": "07323494706c2cef54da4cacd9d52b111d1a602444fbea9bf70a67b5cf27dead",
    "app/utils/money_billing.py": "1d9dcfbe1b3fd792df288a4ac61fff929c9439cf6ad6d1200a1f90c593ffcb39",
    "app/utils/financial_controls.py": "26186d093f598510ef64ab8bb6bcb716a4737da41a914f36c8a9fd857ed02bfa",
  "app/models/system.py": "d50dd6993c71786aa9795afea218d580580b86eb274704667742a587daffe459",
  "tests/test_stage9_admin_dashboard.py": "8ad2382e450e283ec528ea8339e72d93368917e1956cf07cdc3e0bfaff9bcc76",
  "app/db/owner_transfer_guard.py": "2714afac429d1d2c7a7fde78ae26d70267ea50a368fb1a3ada373b08145013fa",
  "app/db/migrations/versions/3b2c4d5e6f70_canonical_admin_billing.py": "edf4d2c3fda31c71448bf6387c5559e51b6bed1d6c0ca519a092d0198c43fc56",
  "app/dashboard/src/types/Dashboard.ts": "ee072ab58bf7ed543b5c5da58cce974a77af5b66066941b893607a9a1490a768",
  "AGENTS.md": "df328e1f0da995b4ca71e5c74c437ca61dc8d727e648e9f3ef820ef51752e3a6",
  "scripts/install.sh": "fd2124fdbaf58ed165e5a89c3043e8b0e2124ac4f7979bdd513ed0ca3a55bf24",
  "scripts/marzban.sh": "6aa90d1b023414c9a6c3c2721b330bfbe45e7bdabb098dd787b42f3b1a578ebe",
  "docs/NEWMASTER_NEXT_CHECKPOINT.md": "5ea61ed3a79a2929d6e9a7e67f0c4683f98e0500942ffabc7bb8db937f2c95e0",
  "app/utils/node_provisioning_policy.py": "fd9e0a2fd8a1d9d62e4e21a57bfb68aa3b2315811169d03bf5ffcd8cbe96e0d2",
  "tests/test_node_provisioning_policy.py": "e06ee0cb54d474d535dce81e82332a4f92b563ebabc17772b9a209c02c02656d",
  "tests/test_unified_node_entry.py": "283aa9c5ea161741dca05a80d62eb5dc65da3e2b8c80fab948ce6f5272088f86",
  "tests/test_admin_alert_center.py": "a4d317d55004effe55aac2b70364af09f9097fe5b874ea014273c8aeedbefe41",
  "app/utils/admin_alerts.py": "cd59ed9cc2bbf41cc8a798e6442342097c51fbc9e817782a5efd5e982a2054fd",
  "tests/test_installer_v1_contract.sh": "1c183b8ccb83bd48dbfd594852fef903e3b8da32b561197ade0c139a0a5f6220",
  "app/db/crud.py": "6434bd72d4f755d791bd0bb28404947d8ee87558bd9ded00f7eea173eaf00c0e",
  "app/db/migrations/versions/1f0c2e3a4b56_admin_access_group_inheritance.py": "6e67339e609e021498d5c111caf0b08f79fb51a2c864b3b914f64632c5bcbbfa",
  "app/db/migrations/versions/2a1b3c4d5e60_refund_accounting_baseline.py": "62e12f24e184906c4035be2b386a67264a46c32e5c7afaba9270dcdae8e4579d",
  "app/db/models.py": "4db3ac6afadad61f004f00ff9aebf89405491720f09c6f7cdcdafad0c2bfd8d4",
  "app/jobs/record_usages.py": "78925f97e87f99dd637897d513071360d34d7480089a7f4aa93b2213b4e2f3f6",
  "app/jobs/reset_user_data_usage.py": "85700bfc1a00d7a1adafb9902e8c6a7a6823856d5036773272b171862ffd7021",
  "app/jobs/review_users.py": "cad9f4b7f369fe52d8ed2a23c2fbf5d7781722e5da0883bc902a3bac464b3fff",
  "app/models/admin.py": "b19b53a28c9bc266590b67aa0dde7531ef3606c98bebd814fdf99c01118b8bb8",
  "app/models/admin_hierarchy.py": "07416c0d1a57d39dbc4eeee70e335539afb284e9937d34030d25ce6fd0d2b5d3",
  "app/models/user.py": "dd2d85829ebf34a0dae3fba822994e695492da01dad0b8a13b90fe2940885653",
  "app/routers/admin.py": "c9ca700a493a34b383400a43b9a6f357f7742dc3a0798a7ceee24be6cb59ba16",
  "app/routers/admin_hierarchy.py": "f63c5b71845be408f3c6d32e4263d8010fe987f2b0667488bcb8a8642d566293",
  "app/routers/user.py": "d801cdb5c87b00b4e6c3acee9312ac9cf4f612a83e041f6b2ad69bd68c36e011",
  "app/utils/access_groups.py": "be3ad46e00bbdc3e1e9d9ee08fb48eb7483b0d0b2410bdc89d3a3fed5b1706c1",
  "app/utils/admin_hierarchy.py": "6097a0790cd6af46af0af3e2a25ced4f9a76a7ceec01b227596e130e5499c81e",
  "app/utils/admin_plans.py": "b69d3ba7209fb3b506fda9d141c5023922b2d72fe4a7a54d6570a36bf7617731",
  "app/utils/api_errors.py": "c07c9946a21f9c1640d6cd0a841a3b5404cefd279c7ebf657c85701c415ee887",
  "app/utils/billing_service.py": "9beac24e9ea287968997b4168389100f023ed19ccf0fd080ca8e862ce5273cf8",
  "app/utils/marzhelp_policy.py": "0ae7354e43cf235e1c01dc0c50c4824e6129e9a8d67ee9e413413b99e9328e4f",
  "app/utils/user_deletion_finance.py": "848fc9de7291e8d6955bb101ce48b9059c3e1c54b5138e9ce79a85503ed2a110",
  "tests/test_access_group_admin_assignment_validation.py": "4ac73037fb3a535d7cb221e404f2e84f9fac0c3280146607d8fd6207180960ac",
  "tests/test_access_group_admin_permissions_contract.py": "5c30da38fdd925fb905442f7de094a63731f34ae436850274e45411e4ec49bb5",
  "tests/test_admin_wallet_duration_trials.py": "94378b8251ffe3a286d23d0145babb9fc9850e88a89435ef2a1b3d181cf3d939",
  "tests/test_financial_controls.py": "6f606342ec9282b37fcb254e98d5beae5eb5e4e5da8c234eb39ffc09991e487e",
  "tests/test_newmaster_followup.py": "0c9f348ef14ee80177710027c84670f26960709d36de528b9ca57e13fe141a73",
  "tests/test_node_operations_collector.py": "46d460c8b81746133ff13245679e0f7b1055d3183ed17f8fbf9cdaaf00d80ef4",
  "tests/test_plan_account_renewal.py": "51b35813d00d7e55607c136f1f768c266d9d0a5631fc884ba0cc82861b1d70f9",
  "tests/test_stage3_billing_modes.py": "41403ce0010f37b22e0b2ed09b26a3efa377b74a680c26ed91c360a8d82aeedc",
  "app/dashboard/src/types/Admin.ts": "7551d4aad6421e6bf55d449eade43750d47bd3ccde5b1a1c3af8bb844a61af7f",
  "app/dashboard/src/types/User.ts": "3bf232b21ccef36e9256c207a3183c6ee0b9e1aeab4304dc27380bb9551e5e73",
  "app/xray/operations.py": "8223cd3a8060836276f745f260150144a85b7762272689aff6bc97e678df5b7e",
  "tests/test_device_limit.py": "ac43b12dbc9ff33beb02eac2892efce845572ec163e07c829db0bff092bebc8f",
  "tests/test_marzhelp_migration_backup.py": "f6ddca9ccf9d52135de3b63ac8934bc8bbb8f59aa02b09f5f456d628d7578b0e",
  "tests/test_marzhelp_policy.py": "a02cc2a1d6c31b28746f4f639ca106796c275b657880ee7be9bdae33d9d34672",
  "tests/test_mysql_admin_hierarchy_migration.py": "613fcdc3dd8e1f61ad58c124376df9955ba86662a785573e72121e35d66afe9f",
  "tests/test_mysql_financial_refunds.py": "8f68a7d51fdf551fbfec74733976076d134688907d5f2d6e155e3420521f9d78",
  "tests/test_stage6_trials.py": "ef819c08d1abedc6c66439770832651baf1e8365d6dabd4c61c114a63158beb1",
  "tests/test_v102_resource_bandwidth.py": "603e04580c0b234b8b922b9f3c22e692cdb4ed5422a954ebcbc2dba0f2c3fe3f",
  "app/subscription/share.py": "5a98d19e8bf536253b6b259e0190e88cf2e6f80e2202692253dbfa4464512649",
  "tests/test_access_group_live_sync.py": "592f6ab36b92e9d35d702caeeda7033f11944159ef46afccc1e4a309b1c16693"
};
  // Exact scope of the tariff feature; no blanket backend exemption.
  const tariffSources = {
  "app/db/crud.py": "c6f7925f647a50061af50c22c826180ca02095d9244353ec4918033fcf6c5f5e",
  "app/db/migrations/versions/4d8c6a9b210f_plan_tariff_catalog.py": "b0adaef446893a428cd941d6850501f7ce4c25989b88cd2b15fb0ba0ed75208d",
  "app/db/migrations/versions/5ea9c71b302d_paid_tariff_reservations.py": "4f1e67e8ce9c29b202f245301223147bfc06545e6fb526ccb3f58f4380f0c6fd",
  "app/db/models.py": "0e20fa49fafbff244dc0af0c07b3f69d0791a04d295d9d391a6f8648e3239b58",
  "app/db/tariff_models.py": "3b5f8a3fa077215c868383130b063780c1b59f8815aa5cac49c8c6133a1e9081",
  "app/jobs/review_users.py": "db004fedfde489ba57db817f548dc8172331a9f62d128739c29507f4c89d8fb7",
  "app/routers/__init__.py": "a654432b008f9685c0c6acaefebde64631070b00de98b572a0f4ad47b02bc230",
  "app/routers/admin_hierarchy.py": "1814a8f4d9bc281285d862af1517a41a7843fb4c58a2ae93f8325d97f06c2d01",
  "app/routers/tariffs.py": "fe5f81a5086bbcfb6bf0a13e25b210fd8a36f3b3cc0cfffd537c28e1df2c2cdb",
  "app/utils/admin_plans.py": "a88cf44eff2b66114ba44dabc3afa09ab54a90d3210d08f21bb0ddd7e4cf04fd",
  "app/utils/money_billing.py": "94a60b21b6bfa29347147805c0df77b551f781f99a1493239d74738c4a8a73ff",
  "app/utils/tariff_catalog.py": "a6cb68a9a5e8b0264ab2ed6aac43da812cdc4201fb2eb659fda622ee7b3018d6",
  "app/utils/tariff_policy.py": "ae22fb255e7f116e126448a0ab600ab9141d33474d3fed20f58192672c4119d2",
  "app/utils/tariff_reservation.py": "4c40392b64d1069a806f2585372848a8e5b7ac9e8e09e63edcb289cf2bf5abe8",
  "app/utils/tariff_transfer.py": "2163fdcc10fb3bbe483dcd5f0dce3db88ab90def2d8cfeb0a381d27d97ea1089",
  "app/utils/user_deletion_finance.py": "c32796f85b77bc0114040df69273a78c97376ca901c06629bead1d5b27958218",
  "docs/NEWMASTER-TARIFFS.md": "eb37ba70854bd471eb99cf22cd4b5d75307d41acd27d5c1f4f854a2903849b32",
  "tests/test_tariff_catalog.py": "5df0c86c57df9a6f2f7f78e730bd8163786d41b413f3db87740743ae0f12f3f9",
  "tests/test_tariff_policy.py": "c03fda4417bde6f4f0e006568d8bd5dee5bf31072108f608fcac8c97247dbdd1",
  "tests/test_tariff_http.py": "5dc583021f7c2d8526ecd6f56994226c4691e571a742b0ee529ba0c39f3cab39"
};
  const approvedFeatureFile = file => file === 'docs/NEWMASTER_CHECKPOINT.md' || ss2022Allowlist.has(file) || nodeMemoryAllowlist.has(file) || workspaceReleaseFiles.has(file);
  assert.deepEqual(Object.keys(protectedFiles).filter(file => !protectedNames.includes(file)), [],
    'Previously protected files were removed');
  assert.deepEqual(protectedNames.filter(file => !(file in nm.sources) && !(file in protectedFiles) && !(file in approvedRoleCleanup) && !(file in approvedFollowupSources) && !(file in tariffSources) && !approvedFeatureFile(file)), [],
    'Unexpected files outside presentation scope were added');
  // Owner-reviewed CLI password correction: only these exact source digests are permitted.
  const approvedCliPasswordFix = {
    "app/models/admin.py": "a45b161601a65e15ee24daa6e1b9192fcd8c034a670157e018486f912f485b41",
    "cli/admin.py": "e85160f500d26aa7bb9c9e3a29ee069b8f1429db726c7cc52dd59c380b120ac5",
    "marzban-cli.py": "793e98694d637e5dacdc3b670620904cf7df72a9020c28b4ed3da7531198c5a2",
    "tests/test_cli_admin_bootstrap.py": "4d3b1bf3d561ed4ef0646e329afcb478d1aef07aff950abcd0b243e4acc00edd"
};
  // Explicit owner duration and public error correction; exact digests only.
  const approvedNewMasterFix = {
    "app/utils/user_duration.py": "574b3114ce5449ae1e0987c459fb409a1b5a8190b9305b512985e035a5fdcedc",
    "app/db/crud.py": "6434bd72d4f755d791bd0bb28404947d8ee87558bd9ded00f7eea173eaf00c0e",
    "app/routers/user.py": "d801cdb5c87b00b4e6c3acee9312ac9cf4f612a83e041f6b2ad69bd68c36e011",
    "app/routers/admin_hierarchy.py": "a1da238506365b75dba7d2fc75d62ddd352f394005b80c6eb4a842bf2c2cb7a7",
    "app/utils/api_errors.py": "c07c9946a21f9c1640d6cd0a841a3b5404cefd279c7ebf657c85701c415ee887",
    "tests/test_capped_duration_policy.py": "2abe8f613dbea39b9c41917dc8a12bd00fa7d4f4c76cf2384578d835ed91b673",
    "tests/test_stage4_api_errors.py": "8d6bd4053edbb9cd189662197afa7e3a88ce27f3e50eda89e3dfd4ebf87b1a24",
    "app/utils/marzhelp_policy.py": "99796e231cb8e1f69e4fe1449e4bc0569079cbbca9e28d524e7418239ec71847"
};
  // Owner-authorized hierarchy audit: only these exact backend and test digests.
  const approvedHierarchyAudit = {
    "app/db/crud.py": "6434bd72d4f755d791bd0bb28404947d8ee87558bd9ded00f7eea173eaf00c0e",
    "app/models/admin.py": "a45b161601a65e15ee24daa6e1b9192fcd8c034a670157e018486f912f485b41",
    "app/routers/admin.py": "7dad2f46520a6839daaf99a106aeffa44c53ae4ba0539f57d2fa2c7b0efcd488",
    "app/routers/admin_hierarchy.py": "a1da238506365b75dba7d2fc75d62ddd352f394005b80c6eb4a842bf2c2cb7a7",
    "app/utils/admin_hierarchy.py": "d8c9c790b0dec13540f9a18a7df65c7e8df7e8be4523a287bfe07126fbfcc1a4",
    "app/utils/api_errors.py": "c07c9946a21f9c1640d6cd0a841a3b5404cefd279c7ebf657c85701c415ee887",
    "app/utils/dashboard_metrics.py": "6c16995b45512568c0f229bf7f27eccbaf3879127db41c20fd60836355b5c83f",
    "app/utils/financial_controls.py": "d11df7560bea5cdcfbd88e13fbef8e1165b9b6ecc825413e88157e62fc81f6b2",
    "app/utils/marzhelp_policy.py": "99796e231cb8e1f69e4fe1449e4bc0569079cbbca9e28d524e7418239ec71847",
    "app/utils/money_billing.py": "9d29cd22a0526e5e8675210d887cc1e20d78691769a864cf51ce0fcdf092234e",
    "tests/test_admin_hierarchy_service.py": "92ebe1d2cbb62ce6ee3202a6165dda8375c5d6d3282fe6a0076b76e2783a1aba",
    "tests/test_capped_duration_policy.py": "2abe8f613dbea39b9c41917dc8a12bd00fa7d4f4c76cf2384578d835ed91b673"
};
  for (const file of Object.keys(nm.sources)) assert.ok(protectedNames.includes(file), file + ': missing protected source');
  for (const file of protectedNames) {
    if (!nm.sources[file] && approvedFeatureFile(file) && file !== 'scripts/marzban.sh') continue;
    const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(repository, file))).digest('hex');
    assert.equal(digest, nm.sources[file] || tariffSources[file] || approvedFollowupSources[file] || approvedRoleCleanup[file] || approvedHierarchyAudit[file] || approvedNewMasterFix[file] || approvedCliPasswordFix[file] || protectedFiles[file], file + ': protected backend, API or policy source changed');
  }
  console.log(`Preserved original API payloads, unaffected query/action contracts and protected backend sources across ${Object.keys(contracts).length} files; approved workspace interactions have behavioral coverage.`);
}
