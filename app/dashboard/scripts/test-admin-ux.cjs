const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

const drawer = read("src/components/AdminFormDrawer.tsx");
const planCreate = read("src/components/CreateUserFromPlan.tsx");
const admins = [
  read("src/pages/Admins.tsx"),
  read("src/pages/admins/AdminsPage.tsx"),
  read("src/pages/admins/AdminTable.tsx"),
].join("\n");
const dashboard = read("src/pages/Dashboard.tsx");
const appShell = read("src/components/AppShell.tsx");
const compactOverview = read("src/components/DashboardOverviewCompact.tsx");
const nodesWorkspace = read("src/components/NodesManagementWorkspace.tsx");
const dashboardStyles = read("src/index.scss");
const overview = read("src/components/DashboardOverview.tsx");
const userDialog = read("src/components/UserDialog.tsx");
const filters = read("src/components/Filters.tsx");
const usersTable = read("src/components/UsersTable.tsx");
const usersTablePro = read("src/components/UsersTablePro.tsx");
const deviceLimits = read("src/pages/DeviceLimits.tsx");
const auditLogs = read("src/pages/AuditLogs.tsx");
const header = read("src/components/Header.tsx");
const hostsDialog = read("src/components/HostsDialog.tsx");
const hostsContext = read("src/contexts/HostsContext.tsx");
const http = read("src/service/http.ts");
const apiError = read("src/utils/apiError.ts");
const toastHandler = read("src/utils/toastHandler.ts");
const onlineBadge = read("src/components/OnlineBadge.tsx");
const plans = read("src/pages/Plans.tsx");

assert.ok(apiError.includes("detail.message_fa"), "frontend error mapper must prefer backend Persian messages");
assert.ok(apiError.includes("detail.error_code"), "frontend error mapper must understand stable error_code");
assert.ok(apiError.includes("detail.request_id"), "frontend error mapper must expose safe tracking IDs");
assert.ok(toastHandler.includes("localizedApiError(e)"), "shared toast handler must use the central error mapper");
assert.ok(onlineBadge.includes("الان آنلاین") && onlineBadge.includes("آخرین فعالیت:"), "user cards must show Persian last-activity semantics");
assert.ok(onlineBadge.includes("exactTimestamp") && onlineBadge.includes("<Tooltip"), "last activity must expose its exact timestamp in a tooltip");
assert.ok(plans.includes("editingCategoryId") && plans.includes("/plan-categories/${category.id}"), "Plan category UI must support editing");
assert.ok(plans.includes("این دسته‌بندی پلن فعال دارد") && plans.includes("archiveCategory.mutate(category)"), "Plan category UI must safely explain and perform logical archive");

for (const section of ["تنظیمات مدیر", "نوع حساب", "اجازه ساخت زیرمدیر", "محدودیت‌های اختیاری", "پلن‌ها و محدودیت دسترسی"]) {
  assert.ok(drawer.includes(section), `missing compact admin section: ${section}`);
}
assert.ok(drawer.includes('<Modal isOpen={isOpen}') && drawer.includes("isCentered"), "Admin form must open as a centered modal");
assert.ok(drawer.includes('size="5xl"') && drawer.includes('maxH="calc(100dvh - 24px)"'), "Admin modal must fit the desktop and mobile viewport");
assert.ok(drawer.includes('insetInlineStart={4}') && drawer.includes('insetInlineEnd="auto"') && drawer.includes('<Box pe={12}>'), "RTL Admin modal close button must stay opposite the title");
assert.ok(drawer.includes("overflowY=\"auto\""), "Admin modal body must scroll independently");
assert.ok(drawer.includes("<ModalFooter"), "Admin modal actions must live in persistent footer");
assert.ok(!drawer.includes("<Drawer"), "Admin form must not regress to a side drawer");
assert.ok(!drawer.includes("<Accordion"), "Admin limits and access sections must stay visible");
assert.ok(!drawer.includes("گزینه‌های پیشرفته"), "obsolete advanced section must be removed");
assert.ok(drawer.includes('type="tel"'), "optional phone field must remain a telephone field");
assert.ok(drawer.includes("^09\\d{9}$"), "phone validation must require 09xxxxxxxxx when supplied");
assert.ok(drawer.includes('useState<BillingMode | "">("")'), "new Admin billing mode must have no implicit default");
assert.ok(!drawer.includes('<option value="LEGACY_COMPAT"'), "legacy compatibility mode must be hidden from fresh creation");
assert.ok(drawer.includes("اعتبار اولیه (تومان)"), "new Admin flow must accept monetary credit");
assert.ok(drawer.includes("قیمت خرید هر گیگ (تومان)"), "actual-usage Admin must receive a per-GiB purchase price");
assert.ok(!drawer.includes("قیمت فروش پلن‌ها") && !drawer.includes("دسته‌های پلن"), "Admin form must not select Plan type or Plan price");
assert.ok(drawer.includes("اجازه واگذاری ساخت زیرمدیر"), "delegated Admin creation must be explicit");
assert.ok(drawer.includes('user_creation_mode: "PLAN_ONLY"'), "new Admins must default to Plan-only user creation");
assert.ok(drawer.includes('role: "ADMIN" as const'), "all saved child accounts must use the single Admin role");
assert.ok(!drawer.includes("allowed_child_roles.map"), "Admin form must not expose a role selector");
assert.ok(drawer.includes("روش ساخت کاربر") && drawer.includes("فقط فرم دلخواه") && drawer.includes("فقط پلن") && drawer.includes("هر دو روش"), "Admin form must expose Form-only, Plan-only, and Both creation modes");
assert.ok(drawer.includes("plan_prices: undefined"), "ordinary Admin edits must preserve reseller prices managed by the Plan flow");
assert.ok(drawer.includes('setQueriesData<ManagedAdminList | undefined>("admin-management"'), "saved Admin response must replace stale list cache before closing");
assert.ok(drawer.includes("item.id === savedAdmin.id ? savedAdmin : item"), "Admin cache update must use the canonical saved record");
assert.ok(drawer.includes('mode === "USER_CREDIT"') && drawer.includes("normalizedCreationMode"), "USER_CREDIT must stay Plan-only while other billing modes preserve the explicit creation choice");
assert.ok(drawer.includes("hierarchy_enabled") && drawer.includes("command-line administration") && drawer.includes("!hierarchyReady"), "Admin form must fail closed until hierarchy initialization");
assert.ok(drawer.includes("تغییر سریع اعتبار"), "edit flow must expose a separate credit adjustment section");
assert.ok(drawer.includes('/money/${operation}'), "credit adjustment must use the monetary ledger endpoint");
assert.ok(drawer.includes("idempotency_key"), "credit adjustment must send an idempotency key");
assert.ok(!admins.includes("<Modal"), "Admins page must not duplicate the shared Admin modal inline");
assert.ok(admins.includes("<AdminFormDrawer"), "Admins page must use the shared Admin form");
assert.ok(admins.includes("openAdminForm") && !admins.includes("canCreate, formDisclosure, searchParams"), "Admin create deep-link must not depend on an unstable disclosure object");
assert.ok(admins.includes("hierarchy_enabled") && admins.includes("command-line administration"), "Admins page must explain required owner initialization");
assert.ok(!admins.includes("<AdminHierarchyPanel"), "Admins page must not render a second competing hierarchy list");
assert.ok(admins.includes("colSpan={7}") && admins.includes("عملیات سریع"), "Admin desktop list must keep the approved dense operational columns");
assert.ok(admins.includes("<StatusPill status={item.account_status} />"), "Admin rows must expose status with a distinct semantic surface");
assert.ok(admins.includes("کیف پول") && admins.includes("money_balance_toman"), "Admin summary must show the monetary wallet");
assert.ok(admins.includes("onEdit(item)") && admins.includes("onStatus(item)") && admins.includes("onDelete(item)"), "Admin cards must keep edit, status and delete as direct real actions");
assert.ok(admins.includes("نوع اعتبار:") && admins.includes("setBillingFilter"), "Admin list must expose billing-mode filtering");
assert.ok(admins.includes('item.account_status === "SUSPENDED"'), "Admin freeze state must remain visible");
assert.ok(!admins.includes("bulk-credit/jobs"), "obsolete mixed-resource bulk credit must not bypass the Toman wallet");
assert.ok(admins.includes("trial-quota/reset"), "trial allowance reset must be an inline quick action");
assert.ok(admins.includes("freezeReason.trim()"), "manual freeze must require a human-readable reason");
assert.ok(admins.includes('item.account_status === "SUSPENDED"'), "every suspended Admin must expose an unfreeze action");
assert.ok(admins.includes('item.active_owner_freeze_event_id ? "unfreeze" : "resume"'), "unfreeze action must route owner freezes and manual suspensions correctly");
assert.ok(admins.includes('operation: "activate"'), "disabled Admins must expose an activation action");
assert.ok(admins.includes("parent_username") && admins.includes("والد"), "Admin relationship must expose the parent relationship");
for (const key of ["admins.preventDelete", "admins.preventReset", "admins.preventUnlimited"]) {
  assert.ok(drawer.includes(key), `advanced Admin policy translation missing: ${key}`);
}
assert.ok(!drawer.includes("admins.preventCreate"), "prevent-user-creation switch must be removed");
assert.ok(!drawer.includes("admins.preventRevoke"), "prevent-revoke switch must be removed");
assert.ok(!drawer.includes("نمایش کامل IP کاربر"), "full-IP switch must be removed because visibility is always enabled");
assert.ok(admins.includes("lifetime_consumed_traffic") && admins.includes("lifetime_created_traffic"), "Owner must see both lifetime traffic counters");
assert.ok(admins.includes('onCredit(item, "grant")'), "Admin rows must expose direct quick credit grant beside the amount field");
assert.ok(admins.includes('onCredit(item, "reclaim")'), "Admin rows must expose direct quick credit reclaim beside the amount field");
assert.ok(admins.includes('item.policy.billing_mode === "USER_CREDIT"') && admins.includes('quota ? "credit" : "money"') && admins.includes("amount_toman: Math.round(amount)") && admins.includes("amount: Math.round(amount)"), "quick actions must use account-credit or monetary ledger according to billing mode");
assert.ok(admins.includes("<FilterButton") && !admins.includes("filtersDisclosure"), "approved Admin status and billing filters must stay directly visible");

// v1.1.21 uses explicit page actions; the earlier floating-launcher assertions were stale on the baseline.
assert.ok(overview.includes("<PageHeader") && overview.includes("<Metric"), "dashboard must use shared presentation primitives");
// The approved compact status distribution replaces the large donut; its underlying
// actual status values and labels remain visible beside the traffic chart.
assert.ok(overview.includes('<Chart type="area"') && overview.includes('data-testid="status-distribution"') && overview.includes('statusItems.filter(item => item.value > 0)') && overview.includes('statusItems.map((item) =>') && overview.includes('fa(item.value)'), "dashboard must preserve real traffic and all status values");
assert.ok(overview.includes("useChartPalette") && overview.includes("traffic_range=${range}"), "charts must follow the theme without changing range requests");
assert.ok(appShell.includes("{isOwner && ("), "infrastructure dialogs must remain Owner-only");
assert.ok(nodesWorkspace.includes('fetch("/nodes/bandwidth")') && nodesWorkspace.includes("nodes-live-bandwidth"), "Node Management must retain its bounded bandwidth query");
assert.ok(nodesWorkspace.includes("onClick={copyCertificate}") && nodesWorkspace.includes('download="ssl_client_cert.pem"') && !nodesWorkspace.includes("showCertificate"), "certificate copy/download must replace raw certificate display");
assert.ok(nodesWorkspace.includes('aria-controls={`node-editor-${row.key}`}' ) && nodesWorkspace.includes("<NodeOperationalDetail row={row} />") && nodesWorkspace.includes('key={row.key} node={row.node}'), "node configuration and operational detail must be inline");
assert.ok(dashboardStyles.includes("--panel-accent-soft") && dashboardStyles.includes(".chakra-ui-dark") && dashboardStyles.includes(".chakra-ui-light") && dashboardStyles.includes("prefers-reduced-motion"), "one design system must provide both themes and reduced motion");
assert.ok(overview.includes('refetchInterval: 30000') && overview.includes('keepPreviousData: true'), "dashboard must preserve bounded polling");
assert.ok(!dashboard.includes("<AdminCreditSummary") && !dashboard.includes("<Statistics"), "dashboard must not repeat legacy summaries");
assert.ok(overview.includes('["FREE_FORM", "FORM_ONLY", "BOTH"]') && overview.includes("CreateUserFromPlan"), "quick creation must respect explicit modes without Owner-only routing");
assert.ok(planCreate.includes('fetch("/available-user-plans",') && planCreate.includes("access_group_id: Number(groupId)") && planCreate.includes("!!groupId") && !planCreate.includes('fetch("/user-plans")'), "Admin Plan picker must use the scoped available-user-plans endpoint");
assert.ok(planCreate.includes('"available-user-plans"') && planCreate.includes("price_toman"), "scoped Plan picker must use its own cache shape and effective price summary");
assert.ok(userDialog.includes('isOpen && customCreateAllowed'), "user dialog must fail closed until free-form creation is explicitly allowed");
assert.ok(userDialog.includes('["FREE_FORM", "FORM_ONLY", "BOTH"]') && userDialog.includes('billing_mode !== "USER_CREDIT"'), "Form creation must support Core modes and exclude USER_CREDIT");
assert.ok(userDialog.includes("planOnlyEditLocked"), "Plan-only Admin edits must lock traffic, expiry, and device limits");
assert.ok(!filters.includes('user_creation_mode !== "PLAN_ONLY"'), "user filter actions must not fail open while account policy is loading");
assert.ok(filters.includes("CreateUserFromPlan") && !filters.includes('to="/plans/"'), "Plan-only Admin creation must not route to Owner management");
assert.ok(!usersTable.includes('user_creation_mode !== "PLAN_ONLY"'), "empty user state must not fail open while account policy is loading");
assert.ok(usersTable.includes("CreateUserFromPlan") && !usersTable.includes('to="/plans/"'), "empty state must offer scoped Plan creation");
assert.ok(usersTable.includes('account.data?.account_status !== "ACTIVE"'), "suspended Admin user table must be read-only");
// The approved responsive user-card workspace replaced the table and overflow menu.
// test-user-cards.cjs exercises the single rendered card and every direct action.
assert.ok(usersTablePro.includes('className="user-card-grid"') && !usersTablePro.includes('minW="1680px"'), "user cards must fit the available width");
assert.ok(usersTablePro.includes('aria-label="کارت‌های کاربران"') && usersTablePro.includes('as="article"'), "user cards must remain accessible at desktop and mobile widths");
assert.ok(usersTablePro.includes('className="user-card-actions"') && usersTablePro.includes('label="کپی لینک اشتراک"') && usersTablePro.includes('label="حذف کاربر"'), "user cards must preserve direct copy and delete actions");
assert.ok(overview.includes('accountData?.account_status === "ACTIVE"'), "suspended Admin dashboard actions must be hidden");
assert.ok(userDialog.includes('insetInlineStart={3}'), "RTL modal close button must stay opposite the title");
assert.ok(userDialog.includes('my="3"'), "user modal must reserve top and bottom viewport margins");
assert.ok(deviceLimits.includes("removeStage"), "device penalty stages must be removable");
assert.ok(deviceLimits.includes('<Navigate to="/" replace />'), "non-Owner direct Device Limit navigation must redirect");
assert.ok(header.includes("{isOwner && (") && header.includes('to="/device-limits/"'), "Device Limit navigation must be Owner-only");
assert.ok(usersTable.includes("isOwner") && usersTable.includes("isOwner && <UserDeviceLimit"), "per-user Device Limit controls must be Owner-only");
assert.ok(auditLogs.includes("localizeAction"), "audit actions must be localized");
assert.ok(auditLogs.includes("advancedFiltersOpen"), "audit advanced filters must be collapsible");
assert.ok(header.includes("mobileMenuOpen"), "mobile navigation must be collapsed by default");
assert.ok(overview.includes("<PageHeader"), "dashboard must expose one consistent page heading");
assert.ok(overview.includes("وضعیت نودها"), "dashboard Owner node summary missing");
const usersPage = read("src/pages/Users.tsx");
assert.ok(usersPage.includes('aria-expanded={analyticsOpen}') && usersPage.includes('aria-controls="users-analytics"') && usersPage.includes('hidden={!analyticsOpen}') && usersPage.includes("<UsersTablePro />"), "approved responsive users workspace must keep cards visible and analytics collapsed by default");
assert.ok(http.includes('import.meta.env.VITE_BASE_API || "/api/"'), "production login must retain the /api/ fallback");
assert.ok(appShell.includes("{isOwner && (") && appShell.includes("<CoreSettingsModal />") && appShell.includes("<HostsDialog />") && appShell.includes("<NodesDialog />"), "Owner-only infrastructure dialogs must be globally mounted without querying restricted APIs for children");
assert.ok(hostsContext.includes('fetch<HostUpdateImpact>("/hosts/impact"'), "Host save must preview Access Group/User impact");
assert.ok(hostsContext.includes("impact_action=${encodeURIComponent(action)}"), "confirmed Host action must be sent explicitly");
assert.ok(hostsDialog.includes("اثر تغییر Host روی Access Groupها"), "Host impact confirmation must be Persian and explicit");
assert.ok(hostsDialog.includes("affected_access_group_count") && hostsDialog.includes("active_user_count"), "Host impact modal must show Access Group/User counts");
for (const action of ["apply_current", "future_only", "detach"]) {
  assert.ok(hostsDialog.includes(`confirmImpact("${action}")`), `Host impact action missing: ${action}`);
}
assert.ok(hostsDialog.includes("لغو عملیات"), "Host impact modal must offer cancellation");

console.log("admin UX contract: assertions passed");

const checkedBulk = read("src/components/CheckedBulkDialog.tsx");
const settings = read("src/pages/Settings.tsx");
assert.ok(checkedBulk.includes("previewKey !== payloadKey") && checkedBulk.includes("operation_id: execution.current.id"), "bulk preview and retry must stay bound to the same payload");
const tariffActions=read("src/components/plans/TariffUserActions.tsx");
assert.ok(usersTable.includes("<TariffUserActions")&&usersTablePro.includes("<TariffUserActions")&&tariffActions.includes("if(!request.current) request.current=crypto.randomUUID()")&&tariffActions.includes("idempotency_key=request.current"), "shared renewal dialog must retain its retry key");
assert.ok(!settings.includes('fetch("/owner/backups/restore"') && settings.includes("بازیابی آنلاین برای حفاظت از داده فعال غیرفعال است"), "UI must honor offline-only recovery");
