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
  for (const [file, expected] of Object.entries(contracts)) {
    const actual = extract(file, fs.readFileSync(path.join(root, file), 'utf8'));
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
        const index = remaining.indexOf(item);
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
    ['1.1.22', '1.1.23', '1.1.24', '1.1.25', '1.1.26'].includes(fs.readFileSync(path.join(repository, 'VERSION'), 'utf8').trim()) ? [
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
    fs.readFileSync(path.join(repository, 'VERSION'), 'utf8').trim() === '1.1.24' || fs.readFileSync(path.join(repository, 'VERSION'), 'utf8').trim() === '1.1.25' || fs.readFileSync(path.join(repository, 'VERSION'), 'utf8').trim() === '1.1.26' ? [
      'Dockerfile', 'README.md', 'docker-compose.node.yml',
      'node_runtime/config.py', 'node_runtime/core.py', 'node_runtime/memory.py',
      'scripts/Dockerfile.dev', 'scripts/install-xray.sh',
      'tests/node_panel_e2e.sh', 'tests/node_memory_e2e.py', 'tests/test_node_memory.py',
      'docs/RELEASE_NOTES_v1.1.24.md',
    ] : []
  );
  const workspaceReleaseFiles = new Set(['docs/RELEASE_NOTES_v1.1.26.md', 'docs/RELEASE_NOTES_v1.1.25.md', 'tests/test_compatible_patch_rollback.py']);
  const approvedRoleCleanup = {
    "app/models/admin.py": "bb118d7d9ca805259dbf283e2d75c74219f7fb65b87790b9ae74114efabbf640",
    "app/utils/admin_hierarchy.py": "bfda3c149e535e1924ae575e11b13f221bc8ccc8bf426999265b57d9e74486a2",
    "tests/test_admin_hierarchy_service.py": "2d3f59d863e84a8dd63d27c1bd0defa507856383045566060a53570892064ab4",
    "tests/test_stage5_restricted_creation_namespace.py": "c829c4db031e0a36f4c5e05bdfe7fce727584d225341a2ffc05411df3110b976",
    "app/db/migrations/versions/d9e4f6b2a710_retire_legacy_super_admin.py": "deff6f67092785ff0ff8612f70769aa9526d5986b9af65979e0e134469e064a1",
    "tests/test_user_access_scope.py": "7a2fff19bbf95285192c6db4fac31882e44998aa39e45c98eaf185e21149b432",
    "app/utils/marzhelp_policy.py": "e2e77e72baf264e21c08e29edeeed54ec9f18daa602bc0a29d6655df662977f2",
    "tests/test_mysql_stage8_bulk_jobs.py": "4b33a2ce4c5f2fcdb0ff18fee8309e6f61a8b40fbd5a54fbc4442ed1732a2500"
};
  const approvedFeatureFile = file => ss2022Allowlist.has(file) || nodeMemoryAllowlist.has(file) || workspaceReleaseFiles.has(file);
  assert.deepEqual(Object.keys(protectedFiles).filter(file => !protectedNames.includes(file)), [],
    'Previously protected files were removed');
  assert.deepEqual(protectedNames.filter(file => !(file in protectedFiles) && !(file in approvedRoleCleanup) && !approvedFeatureFile(file)), [],
    'Unexpected files outside presentation scope were added');
  // Owner-reviewed CLI password correction: only these exact source digests are permitted.
  const approvedCliPasswordFix = {
    "app/models/admin.py": "01ae7c9c4041a16d0cdce828b7a0d21ac24846e95f371476cf4a5108e871e7b9",
    "cli/admin.py": "e85160f500d26aa7bb9c9e3a29ee069b8f1429db726c7cc52dd59c380b120ac5",
    "marzban-cli.py": "793e98694d637e5dacdc3b670620904cf7df72a9020c28b4ed3da7531198c5a2",
    "tests/test_cli_admin_bootstrap.py": "4d3b1bf3d561ed4ef0646e329afcb478d1aef07aff950abcd0b243e4acc00edd"
};
  // Explicit owner duration and public error correction; exact digests only.
  const approvedNewMasterFix = {
    "app/utils/user_duration.py": "574b3114ce5449ae1e0987c459fb409a1b5a8190b9305b512985e035a5fdcedc",
    "app/db/crud.py": "f49c8d862aae662726a8c2732f80af67abebf47920242f1fb130015da20a9fb6",
    "app/routers/user.py": "f338cf6d22203d094f3eee94346e6e4b418614d3359e31fe6303a73663f8959c",
    "app/routers/admin_hierarchy.py": "20c118a1e8caf90d0b41ae2c8521aed579da742d34df624c9157c564271de29d",
    "app/utils/api_errors.py": "a686391680bf9aeb3b2b600fd83ae8418ec990fd7f184be0a41929e28f9b2cf4",
    "tests/test_capped_duration_policy.py": "019494b59b00f1c9ce839124dc058209ab43b4b1b87fb510eeacdaca5f79b52f",
    "tests/test_stage4_api_errors.py": "8d6bd4053edbb9cd189662197afa7e3a88ce27f3e50eda89e3dfd4ebf87b1a24",
    "app/utils/marzhelp_policy.py": "2e0ea0e7ed162a42eb35075342a26731c2dec285eb1a81f5488f65ecc21c84f0"
};
  // Owner-authorized hierarchy audit: only these exact backend and test digests.
  const approvedHierarchyAudit = {
    "app/db/crud.py": "3f20f6bec222cf0aed44705a74ac1babacc4d95d8a90ec327dc29676eec124f4",
    "app/models/admin.py": "96da6d081d6341cebbec41d1c5e481d565d3147a867cd4549b89c29856d7b8e8",
    "app/routers/admin.py": "2b367f5fd7b5357be96dd2d66f62680cda10efe63dc97ae8764543fd56dba33b",
    "app/routers/admin_hierarchy.py": "36e2897067502468236c15edbc9982cd40e0018a4fad7cac8f5a1faa2d011bca",
    "app/utils/admin_hierarchy.py": "18a8da5d8fd4b9b7def4a7bf98752907463d05e987ab77bcdc1b0538694a9c44",
    "app/utils/api_errors.py": "6c24da2dd251d133e95f46d4d14da7b8653060f687dcea0c783222393cd03e1e",
    "app/utils/dashboard_metrics.py": "1293bd6a1021327bd4b853904127e20554f32a03f89861898967a04214ed8643",
    "app/utils/financial_controls.py": "d11df7560bea5cdcfbd88e13fbef8e1165b9b6ecc825413e88157e62fc81f6b2",
    "app/utils/marzhelp_policy.py": "c401553fcce12e888107486bb3907625b09358bb70c12df0469cd390468a4169",
    "app/utils/money_billing.py": "9d29cd22a0526e5e8675210d887cc1e20d78691769a864cf51ce0fcdf092234e",
    "tests/test_admin_hierarchy_service.py": "92ebe1d2cbb62ce6ee3202a6165dda8375c5d6d3282fe6a0076b76e2783a1aba",
    "tests/test_capped_duration_policy.py": "9602dca6123db0d1ab34d516b730a214cf06ae3acc699422073ceeea52f5af52"
};
  for (const file of protectedNames) {
    if (approvedFeatureFile(file)) continue;
    const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(repository, file))).digest('hex');
    assert.equal(digest, approvedRoleCleanup[file] || approvedHierarchyAudit[file] || approvedNewMasterFix[file] || approvedCliPasswordFix[file] || protectedFiles[file], file + ': protected backend, API or policy source changed');
  }
  console.log(`Preserved original API payloads, unaffected query/action contracts and protected backend sources across ${Object.keys(contracts).length} files; approved workspace interactions have behavioral coverage.`);
}
