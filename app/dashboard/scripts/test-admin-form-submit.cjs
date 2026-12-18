const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const React = require("react");
const { create, act } = require("react-test-renderer");
const chakra = require("@chakra-ui/react");
const { QueryClient, QueryClientProvider, setLogger } = require("react-query");

// Exercise the real form, mutation/cache hooks and Chakra loading button.
// Only the portal/layout and the API transport are replaced for Node rendering.
const componentPath = path.resolve(__dirname, "../src/components/AdminFormDrawer.tsx");
const consolePath = path.resolve(__dirname, "../src/design-system/Console.tsx");
let sharedConsole;
const requests = [];
const toasts = [];
const capabilities = { hierarchy_enabled: true, allowed_child_billing_modes: ["ALLOCATED_TRAFFIC", "USED_TRAFFIC", "USER_CREDIT"] };
const account = { role: "OWNER", user_creation_mode: "BOTH" };
const inbounds = new Map();
const translations = { "admins.create": "Create Admin", save: "Save changes", cancel: "Cancel" };
const layoutTags = { Modal: "mock-modal", ModalContent: "form", ModalFooter: "footer", Input: "input" };
const layout = (name) => React.forwardRef(({ children, ...props }, ref) =>
  name === "Modal" && !props.isOpen ? null : React.createElement(layoutTags[name] || "div", { ...props, ref }, children)
);
const mockChakra = { Button: chakra.Button, useToast: () => (message) => toasts.push(message) };
for (const name of ["Alert", "AlertIcon", "Badge", "Box", "Checkbox", "Code", "Flex", "FormControl", "FormHelperText", "FormLabel", "HStack", "Input", "Modal", "ModalBody", "ModalCloseButton", "ModalContent", "ModalFooter", "ModalHeader", "ModalOverlay", "SimpleGrid", "Skeleton", "Stack", "Switch", "Tag", "TagCloseButton", "TagLabel", "Text"]) {
  mockChakra[name] = layout(name);
}
const fetch = (url, options) => {
  if (options?.method) return new Promise((resolve, reject) => requests.push({ url, options, resolve, reject }));
  if (url === "/admin/capabilities") return Promise.resolve(capabilities);
  if (url === "/account/summary") return Promise.resolve(account);
  if (url === "/plan-categories") return Promise.resolve([]);
  if (url === "/access-groups") return Promise.resolve([{id: 42, name: "Network fixture", inbounds: ["vless-fixture"]}]);
  throw new Error(`Unexpected request: ${url}`);
};
const originalLoad = Module._load;
Module._load = function (name, parent, ...rest) {
  if (parent?.filename === consolePath && name === "@chakra-ui/react") return mockChakra;
  if (parent?.filename === componentPath) {
    if (name === "design-system/Console") return sharedConsole;
    if (name === "@chakra-ui/react") return mockChakra;
    if (name === "contexts/DashboardContext") return { useDashboard: () => ({ inbounds }) };
    if (name === "react-i18next") return { useTranslation: () => ({ t: (key) => translations[key] || key, i18n: { dir: () => "rtl" } }) };
    if (name === "service/http") return { fetch };
    if (name === "utils/apiError") return { localizedApiError: (error) => error.message };
  }
  return originalLoad.call(this, name, parent, ...rest);
};
const consoleModule = new Module(consolePath, module);
consoleModule.filename = consolePath;
consoleModule.paths = Module._nodeModulePaths(path.dirname(consolePath));
consoleModule._compile(ts.transpileModule(fs.readFileSync(consolePath, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
}).outputText, consolePath);
sharedConsole = consoleModule.exports;
const compiled = ts.transpileModule(fs.readFileSync(componentPath, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
}).outputText;
const componentModule = new Module(componentPath, module);
componentModule.filename = componentPath;
componentModule.paths = Module._nodeModulePaths(path.dirname(componentPath));
componentModule._compile(compiled, componentPath);
const { AdminFormDrawer } = componentModule.exports;
Module._load = originalLoad;

const text = (node) => typeof node === "string" ? node : node.children.map(text).join("");
const flush = () => new Promise((resolve) => setTimeout(resolve, 10));
setLogger({ log() {}, warn() {}, error() {} });

(async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, cacheTime: Infinity }, mutations: { retry: false } } });
  client.setQueryData("admin-capabilities", capabilities);
  client.setQueryData("account-summary", account);
  client.setQueryData("plan-categories", []);
  client.setQueryData(["admin-management", 0, "", "", ""], { admins: [], total: 0 });
  let closes = 0;
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(chakra.ThemeProvider, { theme: chakra.theme },
      React.createElement(chakra.LightMode, null, React.createElement(QueryClientProvider, { client }, React.createElement(AdminFormDrawer, { isOpen: true, admin: null, onClose: () => closes++ })))
    ));
  });
  const submitButton = () => renderer.root.findAllByType("button").find((node) => node.props.type === "submit");
  const click = (label) => renderer.root.findAllByType("button").find((node) => text(node).includes(label)).props.onClick();
  const change = (match, value) => renderer.root.findAllByType("input").find(match).props.onChange({ target: { value } });
  const submit = () => renderer.root.findByType("form").props.onSubmit({ preventDefault() {} });

  await act(async () => {
    change((node) => node.props.maxLength === 34, "diagnostic_admin");
    change((node) => node.props.type === "password", "diagnostic-only");
    click("بر اساس حجم مصرفی");
    click("فقط فرم دلخواه");
  });
  await act(async () => {
    for (const label of ["اعتبار اولیه (تومان)", "قیمت خرید هر گیگ (تومان)"]) {
      const fieldLabel = renderer.root.findAllByType("div").find(node => node.children.some(child => child === label));
      assert.ok(fieldLabel, label);
      let control = fieldLabel.parent;
      while (control && control.findAllByType("input").length !== 1) control = control.parent;
      assert.ok(control, "Missing numeric control for " + label);
      const field = control.findByType("input");
      assert.equal(field.props.step, 1, "every whole Toman amount must pass native step validation");
      field.props.onChange({ target: { value: "2333" } });
    }
  });
  await act(async () => { await flush(); const group = renderer.root.findAllByType("div").find(node => node.props.isChecked === false && text(node).includes("Network fixture")); assert.ok(group, "Group picker available during create"); group.props.onChange({target:{checked:true}}); });
  assert.equal(text(submitButton()), "Create Admin");
  await act(async () => { submit(); submit(); await flush(); });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/admin-management");
  assert.equal(requests[0].options.body.username, "diagnostic_admin");
  assert.deepEqual(requests[0].options.body.policy.access_group_ids, [42]);
  assert.equal(requests[0].options.body.initial_money_credit_toman, 2333);
  assert.equal(requests[0].options.body.policy.used_traffic_price_per_gib_toman, 2333);
  assert.match(text(submitButton()), /در حال ساخت/);
  assert.equal(submitButton().props.disabled, true);
  assert.equal(closes, 0);
  await act(async () => {
    submit();
    renderer.root.findByType("mock-modal").props.onClose();
  });
  assert.equal(requests.length, 1, "pending submits must not create another request");
  assert.equal(closes, 0, "pending save must retain the form");

  await act(async () => { requests[0].reject(new Error("Diagnostic conflict")); await flush(); });
  assert.equal(closes, 0);
  assert.match(text(renderer.root.findByType("footer")), /Diagnostic conflict/);
  assert.equal(text(submitButton()), "Create Admin");
  assert.equal(submitButton().props.disabled, false);
  assert.equal(renderer.root.findAllByType("input").find((node) => node.props.maxLength === 34).props.value, "diagnostic_admin");

  await act(async () => { submit(); await flush(); });
  assert.equal(requests.length, 2, "the failed form must allow a deliberate retry");
  await act(async () => { requests[1].resolve({ id: 99, username: "diagnostic_admin" }); await flush(); });
  assert.equal(closes, 1, "only a successful response may close the form");
  assert.equal(client.getQueryState(["admin-management", 0, "", "", ""]).isInvalidated, true);
  assert(toasts.some((toast) => toast.status === "success"));
  await act(async () => {
    client.setQueryData("plan-categories", [{id: 7, name: "Quota plans", plan_count: 1}]);
    click("سقف تعداد اکانت");
    await flush();
  });
  assert.ok(!renderer.root.findAllByType("div").some(node => node.children.some(child => child === "اعتبار اولیه (تومان)")));
  const quotaLabel = renderer.root.findAllByType("div").find(node => node.children.some(child => child === "حداکثر تعداد اکانت"));
  assert.ok(quotaLabel);
  let quotaControl = quotaLabel.parent;
  while (quotaControl && quotaControl.findAllByType("input").length !== 1) quotaControl = quotaControl.parent;
  await act(async () => {
    quotaControl.findByType("input").props.onChange({target:{value:"5"}});
    const category = renderer.root.findAllByType("div").find(node => node.props.isChecked === false && text(node).includes("Quota plans"));
    assert.ok(category);
    category.props.onChange({target:{checked:true}});
  });
  await act(async () => { submit(); await flush(); });
  assert.equal(requests.length, 3);
  assert.equal(requests[2].options.body.policy.max_users, 5);
  assert.equal(requests[2].options.body.policy.money_billing_enabled, false);
  assert.equal(requests[2].options.body.initial_money_credit_toman, 0);
  await act(async () => { requests[2].resolve({id: 100, username:"quota-only"}); await flush(); });
  await act(async () => { renderer.unmount(); });
  client.clear();
  console.log("Admin form submission: pending, error, retry and success passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
