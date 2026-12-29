const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

const router = read("src/pages/Router.tsx");
const dashboard = read("src/pages/Dashboard.tsx");
const dashboardOverview = read("src/components/DashboardOverview.tsx");
const usersPage = read("src/pages/Users.tsx");
const header = read("src/components/Header.tsx");
const brandingSettings = read("src/pages/Settings.tsx");
assert.ok(!header.includes("BrandingControls"), "Sidebar logo upload must not render");
assert.ok(!brandingSettings.includes('uploadBrand("logo", event)') && brandingSettings.includes('uploadBrand("favicon", event)'), "Remove logo upload only; preserve browser icon upload");
assert.ok(!header.includes("MANAGEMENT CONSOLE") && !header.includes("BrandMark"), "Default sidebar brand must be removed");
assert.ok(header.includes('lg: showSidebarBrand ? "flex" : "none"') && header.includes('aria-expanded={mobileMenuOpen}'), "Hide empty desktop brand row while retaining mobile navigation");
const plans = read("src/pages/Plans.tsx");
const deviceLimits = read("src/pages/DeviceLimits.tsx");
const appShell = read("src/components/AppShell.tsx");
const usersTable = read("src/components/UsersTablePro.tsx");
const bulkUserActions = read("src/components/BulkUserActions.tsx");
const userDetailsDrawer = read("src/components/UserDetailsDrawer.tsx");
const adminForm = read("src/components/AdminFormDrawer.tsx");
const userDialog = read("src/components/UserDialog.tsx");
const createUserFromPlan = read("src/components/CreateUserFromPlan.tsx");
const adminsPage = read("src/pages/admins/AdminsPage.tsx");
const nodesWorkspace = read("src/components/NodesManagementWorkspace.tsx");

// The owner-approved workspace combines landing statistics and user operations.
assert.ok(router.includes('path: "/users/"'), "Users must have a dedicated route");
assert.ok(header.includes('to="/users/"'), "Navigation must expose the dedicated Users route");
assert.ok(dashboard.includes("DashboardOverview"), "Dashboard wrapper must render the role-based overview");
assert.ok(dashboardOverview.includes("مانده اعتبار"), "Admin dashboard must expose remaining credit");
assert.ok(dashboardOverview.includes("اعتبار"), "Admin dashboard must expose account credit");
assert.ok(dashboardOverview.includes("داشبورد مدیریتی"), "Owner dashboard must expose its dedicated management heading");
assert.ok(dashboardOverview.includes("داشبورد کاربران"), "Admin dashboard must expose its dedicated scoped heading");
assert.ok(!dashboardOverview.includes("UserManagementControls"), "Dashboard must not embed user management controls");
assert.ok(usersPage.includes("FiltersCompact"), "Users workspace must expose management controls");
assert.ok(router.includes('path: "/", element: <Users />'), "Users workspace must be the landing page");
assert.ok(usersPage.includes("WorkspaceSummary") && router.includes('path: "/audit-logs/"') && read("src/pages/AuditLogs.tsx").includes("<Reports "), "Summary and full analytics must remain available");
assert.ok(usersPage.includes("UsersTablePro"), "Users page must own the users table");
for (const hiddenCommercialLabel of ["بر اساس حجم مصرفی", "بر اساس حجم ساخته‌شده", "اعتبار زمانی (نفرماه)"]) {
  assert.ok(!dashboardOverview.includes(hiddenCommercialLabel), `Admin self dashboard must hide commercial mode label: ${hiddenCommercialLabel}`);
}

// Plans must use the same active-account + can_manage_plans contract across page, route and navigation.
assert.ok(router.includes("const PlanManagerOnly"), "Plans route must use a dedicated permission guard");
assert.ok(router.includes('account.data?.account_status === "ACTIVE"'), "Plans route must require an active delegated Admin account");
assert.ok(router.includes("account.data?.can_manage_plans"), "Plans route must honor can_manage_plans");
assert.ok(router.includes("<PlanManagerOnly><Plans /></PlanManagerOnly>"), "Plans route must be wrapped by PlanManagerOnly");
assert.ok(!router.includes("<OwnerOnly><Plans /></OwnerOnly>"), "Plans route must not regress to Owner-only access");

assert.ok(header.includes("const canAccessPlans = isOwner || Boolean("), "Plans navigation must derive delegated access explicitly");
assert.ok(header.includes('account.data?.account_status === "ACTIVE"'), "Plans navigation must hide access for inactive delegated Admins");
assert.ok(header.includes("account.data?.can_manage_plans"), "Plans navigation must honor can_manage_plans");
assert.equal((header.match(/hidden=\{!canAccessPlans\}/g) || []).length, 2, "mobile and desktop Plans navigation must use canAccessPlans");
assert.ok(!/hidden=\{!isOwner\}[\s\S]{0,220}to="\/plans\/"/.test(header), "Plans navigation must not regress to Owner-only visibility");

assert.ok(plans.includes('const accountActive = account.data?.account_status === "ACTIVE";'), "Plans page must require an active account");
assert.ok(plans.includes('account.data?.role === "OWNER" || account.data?.can_manage_plans'), "Plans page must match the delegated plan-management contract");

// Device Limits must inherit the shared Light/Dark panel theme instead of pinning old dark-only surfaces.
for (const hardCodedDark of ["#2b4437", "#14231b", "#243d31"]) {
  assert.ok(!deviceLimits.toLowerCase().includes(hardCodedDark), `Device Limits must not hard-code ${hardCodedDark}`);
}
assert.ok(!deviceLimits.includes("linear-gradient(145deg, rgba(14,25,20,.98), rgba(7,19,23,.98))"), "Device Limits runtime card must not force the old dark gradient");
assert.ok(deviceLimits.includes('bg="var(--panel-surface)"'), "Device Limits cards must use the shared panel surface token");
assert.ok(deviceLimits.includes('borderColor="var(--panel-border)"'), "Device Limits separators must use the shared panel border token");

// One responsive card surface replaces the desktop table and hidden mobile duplicate.
assert.ok(usersTable.includes('role="list" aria-label="کارت‌های کاربران"'), "Users must retain an accessible card list");
assert.ok(usersTable.includes('as="article" role="listitem"'), "Each user must have a distinct card boundary");
assert.ok(!usersTable.includes("<TableContainer"), "The approved card layout must not retain a hidden table copy");
assert.ok(usersTable.includes("plan_meta"), "Users table must consume bounded current-Plan metadata instead of issuing per-row Plan requests");
assert.ok(usersTable.includes("UserDetailsDrawer"), "Users table must expose the dedicated details Drawer");
assert.ok(userDetailsDrawer.includes('enabled:') && userDetailsDrawer.includes('tabIndex === deviceTabIndex'), "Device detail query must remain lazy until its Drawer tab is selected");
assert.ok(userDetailsDrawer.includes('tabIndex === auditTabIndex'), "Audit detail query must remain lazy until its Drawer tab is selected");
assert.ok(bulkUserActions.includes("data-sticky-bulk-actions"), "Selected users must expose the sticky bulk-action surface");
assert.ok(bulkUserActions.includes('position={hasSelection ? "fixed" : "relative"}'), "Bulk actions must become fixed only while a selection is active");
assert.ok(bulkUserActions.includes('overflowX={{ base: "auto", md: "visible" }}'), "Sticky bulk actions must remain horizontally usable on narrow screens");
assert.ok(usersTable.includes('pb={selectedUsers.length > 0 ? { base: "104px", md: "88px" } : 0}'), "Users table must reserve content space while the sticky bulk bar is active");
for (const action of ["کپی لینک اشتراک", "ویرایش", "حذف کاربر", "تمدید با پلن", "بازنشانی مصرف", "ابطال لینک اشتراک"]) {
  assert.ok(usersTable.includes(action), `Users table action must remain available: ${action}`);
}

// Admin creation must always expose current billing modes and legacy time-credit editing to the Owner.
for (const label of ["بر اساس حجم مصرفی", "بر اساس حجم ساخته‌شده", "اعتبار زمانی (نفرماه)"]) {
  assert.ok(adminForm.includes(label), `Admin billing mode must remain visible: ${label}`);
}
assert.ok(adminForm.includes("canonicalOwnerBillingModes"), "Owner billing mode fallback must remain explicit");
assert.ok(adminForm.includes('accountQuery.data?.role === "OWNER"'), "Owner fallback must be gated by the account role");
assert.ok(adminForm.includes(`!allowedModes.length && <Text role="alert">`), "Missing delegated billing modes must show a visible warning instead of a blank selector");

// Plans use the scoped endpoint; custom Form duration is positive and priced by the daily curve.
assert.ok(createUserFromPlan.includes('fetch("/available-user-plans",') && createUserFromPlan.includes("access_group_id: Number(groupId)") && createUserFromPlan.includes("!!groupId"), "Plan user creation must load only effective plans");
assert.ok(createUserFromPlan.includes('fetch("/users/from-plan"'), "Plan user creation must use the dedicated Plan endpoint");
assert.ok(createUserFromPlan.includes("access_group_id: Number(groupId)"), "Plan user creation must keep explicit Access Group selection");
assert.ok(userDialog.includes("Number.isInteger(selectedRestrictedDuration)") && userDialog.includes("selectedRestrictedDuration > 0"), "custom creation must require positive whole days");
assert.ok(!userDialog.includes("restrictedDurationOptions"), "legacy presets must not cap or whitelist custom durations");
assert.ok(userDialog.includes("form_days:selectedRestrictedDuration"), "Server must receive the quoted number of whole days");
assert.ok(userDialog.includes('display={!isEditing ? "none" : "block"}'), "New creation must not expose the absolute calendar expiry control");

// Admin deletion is safe retirement: immutable history is retained while accounting state is not a blocker.
assert.ok(adminsPage.includes("حذف ادمین به‌صورت امن با بازنشسته‌سازی حساب انجام می‌شود"), "Admin deletion must explain safe retirement before submit");
assert.ok(adminsPage.includes("سابقه حسابداری و Audit حفظ می‌شود"), "Admin deletion must explain immutable history preservation");
assert.ok(adminsPage.includes("مانده اعتبار یا ترافیک مانع حذف نیست"), "Admin deletion must explain that accounting state does not block retirement");
assert.ok(adminsPage.includes("فقط ادمین دارای زیرمجموعه فعال"), "Admin deletion must keep the child-Admin blocker visible");

// Keep the already-correct global infrastructure modal architecture from regressing.
for (const modal of ["<CoreSettingsModal />", "<HostsDialog />", "<NodesDialog />"]) {
  assert.ok(appShell.includes(modal), `AppShell must keep ${modal} globally mounted`);
}
assert.ok(appShell.includes("{isOwner && ("), "global infrastructure modals must remain Owner-gated");

assert.ok(!appShell.includes("<NodesUsage />"), "Separate Nodes Usage modal must be removed after unified Node Operations is functional");
assert.ok(!header.includes("onShowingNodesUsage"), "Navigation must not expose the redundant Nodes Usage action");
assert.ok(nodesWorkspace.includes('fetch("/nodes/operations")'), "Unified Node Operations workspace must consume the operations summary endpoint");
assert.ok(nodesWorkspace.includes("/operations/history?minutes=1440&max_points=120"), "Unified Node Operations workspace must lazy-load bounded persisted history");
assert.ok(nodesWorkspace.includes("/events?offset=0&limit=50"), "Unified Node Operations workspace must lazy-load the sanitized event timeline");
assert.ok(nodesWorkspace.includes("میانگین ۱ ساعت") && nodesWorkspace.includes("میانگین ۲۴ ساعت"), "Unified Node Operations workspace must expose durable 1h/24h averages");
assert.ok(nodesWorkspace.includes("sortMode"), "Unified Node Operations workspace must expose deterministic sorting");

// Global API errors must expose a stable code, actionable Persian text and context.
const apiError = read("src/utils/apiError.ts");
const toastHandler = read("src/utils/toastHandler.ts");
const httpService = read("src/service/http.ts");
assert.ok(apiError.includes("candidate?.response?.data"), "API error parser must accept Axios-compatible response.data as well as ofetch data");
assert.ok(apiError.includes("const parts = [info.message]") && !apiError.includes("[${info.code}] ${info.message}"), "Visible errors must hide raw technical codes while preserving the localized message");
assert.ok(apiError.includes("فیلد: ${labels[field]}"), "Visible errors must identify the failing field when available");
assert.ok(apiError.includes("کد پیگیری: ${info.requestId}"), "Visible errors must expose the request tracking id");
assert.ok(toastHandler.includes("localizedApiError(e, field)"), "Validation field errors must use the contextual formatter");
assert.ok(httpService.includes("error.message = localizedApiError(error)"), "All shared fetch failures must normalize legacy error.message");

console.log("stage 1 UI contracts: assertions passed");

// New service must report missing time live, while legacy metadata stays editable.
const durationForm = read("src/components/UserDialog.tsx");
const durationSettings = read("src/pages/Settings.tsx");
assert.ok(durationForm.includes('aria-live="polite"') && durationForm.includes('role="alert"'), "missing duration must have a live warning");
assert.ok(durationForm.includes('toast.isActive("user-duration-required")'), "duration warning must be actionable without duplicate toasts");
assert.ok(durationForm.includes('if (!creationDurationValid) { notifyRequiredDuration(); return; }'), "submit must not send missing duration");
assert.ok(!durationSettings.includes('pricing.allow_unlimited_duration'), "unlimited-time permission must not be exposed");
assert.ok(durationForm.includes("expected_cost_toman") && durationForm.includes("quote.data?.cost"), "Submit must bind to the server quote for duration pricing");

const alertCenter = fs.readFileSync(path.join(root, "src/components/AlertCenter.tsx"), "utf8");
const appShellAlerts = fs.readFileSync(path.join(root, "src/components/AppShell.tsx"), "utf8");
assert.ok(appShellAlerts.includes("<AlertCenter>") && appShellAlerts.includes("{trigger}") && appShellAlerts.includes("{summary}"), "each shell must retain one alert query owner, a header trigger and a scoped dashboard summary");
assert.ok(alertCenter.includes("refetchInterval:60000") && alertCenter.includes("refetchIntervalInBackground:false"), "alerts must use a single slow foreground fallback");
assert.ok(alertCenter.includes("/admin-management/alert-events") && alertCenter.includes("Authorization:"), "event delivery must use authenticated fetch, without query-string credentials");
assert.ok(alertCenter.includes("aria-live=\"polite\"") && alertCenter.includes("aria-haspopup=\"dialog\"") && !alertCenter.includes("position=\"sticky\""), "the accessible alert trigger must replace the sticky content banner");
assert.ok(alertCenter.includes("/seen?revision=") && alertCenter.includes("resolved_at"), "view receipts and resolved state must remain distinct");
assert.ok(alertCenter.includes("visibilitychange") && alertCenter.includes("generation++"), "hidden-tab streams must stop without duplicate reconnects");

// Every CI UI contract run also guards the untouched backend and original actions.
require("./test-ui-boundaries.cjs");
require("./test-ui-presentation.cjs");

// Exercise the real reorganized forms and mutation hooks with a synthetic transport.
require("node:child_process").execFileSync(process.execPath, [path.join(__dirname, "test-plans-access-ux.cjs")], { stdio: "inherit" });

// Critical notification receipts, Drawer flows and unchanged alert transport.
require("node:child_process").execFileSync(process.execPath, [path.join(__dirname, "test-alert-center.cjs")], { stdio: "inherit" });

require("node:child_process").execFileSync(process.execPath, [path.join(__dirname, "test-workspace-ux.cjs")], { stdio: "inherit" });

require("node:child_process").execFileSync(process.execPath, [path.join(__dirname, "test-user-cards.cjs")], { stdio: "inherit" });
