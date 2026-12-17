const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const locale = JSON.parse(fs.readFileSync(path.join(root, 'public/statics/locales/fa.json'), 'utf8'));
const source = fs.readFileSync(path.join(root, 'src/utils/apiError.ts'), 'utf8');
const exportsObject = {};
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
vm.runInNewContext(code, { exports: exportsObject, require: () => ({ default: { t: (key, args = {}) => locale[key] || args.defaultValue || key } }) });
const { localizedApiError, safeUserMessage } = exportsObject;
for (const detail of ['IntegrityError SQLAlchemy', 'خطا: SELECT password FROM admins', { code: 'internal_driver_crashed' }, { message_fa: 'خطا: pymysql.IntegrityError' }]) {
  const result = localizedApiError({ data: { detail } });
  assert.ok(result.endsWith(locale['errors.fallback']), result);
  assert.ok(!/^\[[A-Za-z0-9_.:-]+\] /.test(result), 'Do not expose technical codes');
}
assert.ok(localizedApiError({ data: { detail: { code: 'backup_missing_part', part: 3, total: 4 } } }).includes('3'));
assert.equal(localizedApiError({ data: { detail: { code: 'plan_only_direct_edit_forbidden' } } }), 'این کاربر فقط از طریق پلن قابل تغییر است.');
assert.equal(safeUserMessage('نام کاربری تکراری است.'), 'نام کاربری تکراری است.');
assert.equal(safeUserMessage('Traceback: خطای داخلی'), null);
console.log('UI error mapping: 8 assertions passed');

const loginErrorExports = {};
const loginErrorSource = fs.readFileSync(path.join(root, 'src/utils/loginError.ts'), 'utf8');
vm.runInNewContext(ts.transpileModule(loginErrorSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
  { exports: loginErrorExports, require: () => exportsObject });
const { loginErrorMessage } = loginErrorExports;
const credentialFailure = { response: { status: 401, _data: { detail: {
  error_code: 'AUTHENTICATION_REQUIRED', message_fa: 'برای ادامه دوباره وارد حساب شوید.', request_id: 'test-trace'
} } } };
assert.equal(loginErrorMessage(credentialFailure), 'نام کاربری یا رمز عبور اشتباه است.');
assert.ok(!localizedApiError(credentialFailure).includes('AUTHENTICATION_REQUIRED'));
assert.ok(localizedApiError(credentialFailure).includes('test-trace'));
assert.equal(loginErrorMessage({statusCode: 401}), 'نام کاربری یا رمز عبور اشتباه است.');
for (const status of [403, 429, 500, 503]) {
  const err = { response: { status, _data: { detail: { request_id: 'test-trace' } } } };
  assert.equal(loginErrorMessage(err), localizedApiError(err));
}
const loginPage = fs.readFileSync(path.join(root, 'src/pages/Login.tsx'), 'utf8');
for (const unwanted of ['MANAGEMENT CONSOLE', 'دسترسی به بخش‌های پنل مطابق مجوزهای حساب شماست.', '<Footer', '{branding.panel_name}</Text>', 'ورود به فضای مدیریت', 'branding.login_title', 'branding.description', 'branding.logo_url', '<BrandMark']) {
  assert.ok(!loginPage.includes(unwanted), 'Unexpected login label: ' + unwanted);
}
assert.ok(loginPage.includes('setError(loginErrorMessage(err))'));
console.log('Login credential error and presentation regression checks passed');


const cf = localizedApiError({ response: { status: 521, _data: "<html>upstream private body</html>", headers: { get: name => name === "cf-ray" ? "test-ray-FRA" : null } } });
assert.ok(cf.includes("Cloudflare") && cf.includes("سرور اصلی"));
assert.ok(cf.includes("test-ray-FRA"));
assert.ok(!cf.includes("HTTP 521"));
assert.ok(!cf.includes("upstream private body"));
const gateway = localizedApiError({ response: { status: 504, _data: "<html>timeout</html>" } });
assert.ok(gateway.includes("نتیجه عملیات"));
const network = localizedApiError({ name: "FetchError" });
assert.ok(network.includes("ارتباط با پنل"));
console.log("Transport and Cloudflare diagnostic regression checks passed");

const frozen = localizedApiError({ status: 403, data: { detail: { code: 'account_read_only', message_fa: 'حساب شما یا ادمین معلق است.', request_id: 'trace-123' } } });
assert.equal(frozen, 'حساب شما معلق یا غیرفعال است.\nکد پیگیری: trace-123');
