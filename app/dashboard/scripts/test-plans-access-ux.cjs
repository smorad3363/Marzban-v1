const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { QueryClient, QueryClientProvider, setLogger } = require('react-query');
const root = path.resolve(__dirname, '../src');
const requests = [];
const GIB = 1024 ** 3;
const plan = { id: 8, name: 'Silver', description: 'Example', category_id: 1, category_name: 'Standard', version_number: 1, is_trial: false, effective_price_toman: 49000, allowed_admin_ids: [], include_subtree: false, version: { data_limit: 50 * GIB, price_toman: 49000, duration_days: 30, concurrent_user_limit: 2, reset_strategy: 'no_reset' } };
const group = { id: 1, name: 'Owner network', description: '', node_ids: [], inbounds: ['alpha'], hosts: { alpha: [1] }, admin_access_restricted: true, allowed_admin_ids: [], active_user_count: 2 };
const fixtures = {
  '/account/summary': { role: 'OWNER', account_status: 'ACTIVE', can_manage_plans: true },
  '/tariff-catalog': {templates:[{id:7,name:'20 GB',version:{id:5,version_number:1,data_limit:20*GIB,duration_days:30,concurrent_user_limit:null,reset_strategy:'no_reset',renewal_volume_strategy:'replace',renewal_time_strategy:'extend_max',is_trial:false},tariffs:[{id:8,access_group_id:1,version:{id:9,version_number:1,price_toman:49000,state:'enabled'}}]}],groups:[{id:1,name:'Owner network'},{id:2,name:'Legacy network'}],transfer_rules:[]},
  '/user-plans': [plan], '/plan-categories': [{ id: 1, name: 'Standard', description: null, plan_count: 1 }],
  '/access-groups': [group, { ...group, id: 2, name: 'Legacy network', admin_access_restricted: false, active_user_count: 0 }],
  '/access-group-network-options': [{ tag: 'alpha', protocol: 'vless', network: 'tcp', port: '8080,8443', hosts: [{ id: 1, remark: 'First' }] }, { tag: 'beta', protocol: 'vless', network: 'ws', port: 443, hosts: [{ id: 7, remark: 'Second' }] }],
  '/nodes': [], '/admin-management?offset=0&limit=100': { admins: [{ id: 3, username: 'reseller_one', role: 'ADMIN', account_status: 'ACTIVE' }, { id: 4, username: 'reseller_two', role: 'ADMIN', account_status: 'ACTIVE' }], total: 2 },
};
const fetch = (url, options) => options?.method
  ? new Promise((resolve, reject) => requests.push({ url, options, resolve, reject }))
  : Promise.resolve(fixtures[url] ?? (() => { throw Error(`Unexpected GET ${url}`); })());
const layoutNames = ['Alert', 'AlertIcon', 'Badge', 'Box', 'Button', 'Card', 'Checkbox', 'Flex', 'FormControl', 'FormHelperText', 'FormLabel', 'HStack', 'Icon', 'Input', 'Modal', 'ModalBody', 'ModalCloseButton', 'ModalContent', 'ModalFooter', 'ModalHeader', 'ModalOverlay', 'Select', 'SimpleGrid', 'Skeleton', 'Stack', 'Text', 'Textarea', 'Menu', 'MenuButton', 'MenuList', 'MenuItem', 'Table', 'Tbody', 'Td', 'Th', 'Thead', 'Tr', 'Tabs', 'TabList', 'Tab', 'TabPanels', 'TabPanel', 'AlertDialog', 'AlertDialogOverlay', 'AlertDialogContent', 'AlertDialogHeader', 'AlertDialogBody', 'AlertDialogFooter'];
layoutNames.push('Portal');
const native = { Input: 'input', Textarea: 'textarea', Select: 'select', Button: 'button', MenuButton: 'button', MenuItem: 'button', Checkbox: 'mock-checkbox', FormControl: 'mock-field', FormLabel: 'label', ModalFooter: 'footer' };
const mockChakra = {
  useToast: () => () => {},
  useDisclosure: () => { const [isOpen, setOpen] = React.useState(false); return { isOpen, onOpen: React.useCallback(() => setOpen(true), []), onClose: React.useCallback(() => setOpen(false), []) }; },
};
for (const name of layoutNames) mockChakra[name] = React.forwardRef(({ children, ...props }, ref) => {
  if ((name === 'Modal' || name === 'AlertDialog') && !props.isOpen) return null;
  const tag = typeof props.as === 'string' ? props.as : native[name] || 'div';
  return React.createElement(tag, { ...props, ref, disabled: props.isDisabled || props.isLoading || props.disabled }, children);
});
const cache = new Map();
const originalLoad = Module._load;
function loadSource(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file)); cache.set(file, m);
  m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 } }).outputText, file);
  return m.exports;
}
Module._load = function (name, parent, ...rest) {
  if (parent?.filename.startsWith(root)) {
    if (name === './alerts/presentation') return { alertTime:v=>v, fa:v=>String(v) };
    if (name === '@chakra-ui/react') return mockChakra;
    if (name === 'service/http') return { fetch };
    if (name === 'hooks/useGetUser') return { default: () => ({ getUserIsPending: false }) };
    if (name === 'components/RestrictionFollowup') return loadSource(path.join(root, 'components/RestrictionFollowup.tsx'));
    if (name === 'components/AppShell') return { AppShell: ({ children }) => children };
    if (name === 'design-system/Console') return Object.fromEntries(['PageHeader', 'Surface', 'SectionHeader', 'EmptyState'].map(n => [n, ({ children, title, description, text, actions }) => React.createElement('div', {}, title || text, description, actions, children)]));
    if (name === 'components/AccessGroupManager') return { AccessGroupManager: () => React.createElement('group-workspace') };
    if (name === 'react-router-dom') return { useSearchParams: () => React.useState(new URLSearchParams()) };
    if (name === 'utils/apiError') return { localizedApiError: error => error?.message || 'Failure', apiErrorInfo: error => ({ code: 'REQUEST_FAILED', message: error?.message || 'Failure', field: null, requestId: null, status: 0 }) };
    if (name === 'utils/formatByte') return { formatBytes: value => `${value / GIB} GB` };
    if (name.startsWith('components/plans/') || name === 'utils/accessGroupScope') return loadSource(path.join(root, name + (/(CatalogPager|TariffCatalog|TariffUserActions)$/.test(name) ? '.tsx' : '.ts')));
  }
  return originalLoad.call(this, name, parent, ...rest);
};
const { TariffUserActions } = loadSource(path.join(root, 'components/plans/TariffUserActions.tsx'));
const { Plans } = loadSource(path.join(root, 'pages/Plans.tsx'));
const { AccessGroupManager } = loadSource(path.join(root, 'components/AccessGroupManager.tsx'));
const helpers = loadSource(path.join(root, 'components/plans/presentation.ts'));
Module._load = originalLoad;
setLogger({ log() {}, warn() {}, error() {} });
const text = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : (node?.children || []).map(text).join('');
const flush = () => new Promise(resolve => setTimeout(resolve, 15));
const click = (renderer, label) => {
  const node = renderer.root.findAllByType('button').find(n => text(n) === label);
  assert.ok(node, `Missing button ${label}`); assert.ok(!node.props.disabled, `Disabled button ${label}`); node.props.onClick();
};
const checkbox = (renderer, label) => renderer.root.findAllByType('mock-checkbox').find(n => text(n).includes(label));
async function mount(Component, account) {
  if (account) fixtures['/account/summary'] = account;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, cacheTime: Infinity, staleTime: Infinity }, mutations: { retry: false } } });
  let renderer; await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client }, React.createElement(Component))); await flush(); });
  return { renderer, client };
}
(async () => {
  assert.equal(helpers.accessGroupPermissionLabel(group), 'فقط مالک');
  assert.equal(helpers.accessGroupPermissionLabel({ ...group, admin_access_restricted: false }), 'همهٔ ادمین‌ها');
  assert.equal(helpers.accessGroupPermissionLabel({ ...group, allowed_admin_ids: [3] }), '۱ ادمین مجاز');
  assert.equal(helpers.filterPlans([{ ...plan, name: 'پلن ترکیبی' }], 'تركيبي', '').length, 1);
  assert.equal(helpers.filterPlans([plan], '', '2').length, 0);
  assert.deepEqual(helpers.catalogPage(Array.from({ length: 25 }, (_, i) => i), 100).items, [24]);
  const selected = ['alpha']; assert.equal(helpers.filterNetworkOptions(fixtures['/access-group-network-options'], 'Second', selected, false)[0].tag, 'beta'); assert.deepEqual(selected, ['alpha']);

  const groups = await mount(AccessGroupManager); const g = groups.renderer;
  assert.equal(g.root.findAllByType('form').length, 0, 'Group form must start closed');
  assert.ok(text(g.toJSON()).includes('فقط مالک'), 'Restricted empty group must have the correct badge');
  await act(async () => { click(g, 'گروه دسترسی جدید'); await flush(); });
  assert.ok(text(g.toJSON()).includes('8080,8443'), 'Multiport inbound must remain visible and selectable');
  await act(async () => {
    g.root.findAllByType('input').find(n => n.props.maxLength === 128).props.onChange({ target: { value: 'New network' } });
    checkbox(g, 'alpha').props.onChange({ target: { checked: true } });
  });
  await act(async () => { checkbox(g, '#1').props.onChange({ target: { checked: true } }); checkbox(g, 'reseller_one').props.onChange({ target: { checked: true } }); });
  await act(async () => { g.root.findAllByType('input').find(n => n.props['aria-label'] === 'جستجوی اینباند یا هاست').props.onChange({ target: { value: 'beta' } }); g.root.findAllByType('input').find(n => n.props['aria-label'] === 'جستجوی ادمین مجاز').props.onChange({ target: { value: 'reseller_two' } }); });
  await act(async () => { checkbox(g, 'beta').props.onChange({ target: { checked: true } }); });
  await act(async () => { checkbox(g, '#7').props.onChange({ target: { checked: true } }); });
  const submitGroup = () => g.root.findByType('form').props.onSubmit({ preventDefault() {} });
  await act(async () => { submitGroup(); submitGroup(); await flush(); });
  assert.equal(requests.length, 1, 'Repeated submit must not dispatch twice');
  assert.deepEqual(requests[0].options.body, { name: 'New network', description: null, node_ids: [], inbounds: ['alpha', 'beta'], hosts: { alpha: [1], beta: [7] }, allowed_admin_ids: [3] });
  await act(async () => { requests[0].reject(new Error('Simulated group error')); await flush(); });
  assert.ok(text(g.toJSON()).includes('Simulated group error'));
  assert.equal(g.root.findAllByType('input').find(n => n.props.maxLength === 128).props.value, 'New network');
  await act(async () => { submitGroup(); await flush(); });
  assert.deepEqual(requests[1].options.body, requests[0].options.body, 'Retry must retain hidden selections and values');
  await act(async () => { requests[1].resolve({ ...group, name: 'New network' }); await flush(); });
  assert.equal(g.root.findAllByType('form').length, 0, 'Successful group save must close the editor');
  g.unmount(); groups.client.clear(); requests.length = 0;

  const plans = await mount(Plans, { role: 'OWNER', account_status: 'ACTIVE', can_manage_plans: true }); const p = plans.renderer;
  assert.equal(p.root.findAllByType("group-workspace").length, 0, "Owner starts in technical plans");
  assert.ok(text(p.toJSON()).includes("20 GB"));
  await act(async()=>{click(p,"گروه‌های دسترسی");await flush();});
  assert.equal(p.root.findAllByType("group-workspace").length,1);
  await act(async()=>{click(p,"تعرفه‌ها");await flush();});
  assert.ok(text(p.toJSON()).includes("تعریف تعرفه"));
  const cell=p.root.findAllByType("button").find(b=>text(b).includes("فروش و تمدید"));
  await act(async()=>{cell.props.onClick();await flush();});
  const price=p.root.findAllByType("input").find(i=>i.props.value==="49000");
  await act(async()=>{price.props.onChange({target:{value:"55000"}});await flush();});
  await act(async()=>{click(p,"ذخیره");await flush();});
  assert.equal(requests[0].url,"/plan-tariffs/8");
  assert.deepEqual(requests[0].options.body,{expected_version:1,price_toman:55000,state:"enabled"});
  await act(async()=>{requests[0].resolve(fixtures["/tariff-catalog"]);await flush();});
  requests.length=0;
  await act(async()=>{click(p,"پلن‌ها و قیمت‌های گروه");await flush();});
  const groupSelect=p.root.findAllByType("select").find(i=>i.children.some(c=>typeof c!=="string"&&c.type==="option"&&text(c)==="انتخاب گروه"));
  await act(async()=>{groupSelect.props.onChange({target:{value:"2"}});await flush();});
  const sourceSelect=p.root.findAllByType("select").find(i=>i.children.some(c=>typeof c!=="string"&&c.type==="option"&&text(c)==="انتخاب مبدأ"));
  await act(async()=>{sourceSelect.props.onChange({target:{value:"1"}});await flush();});
  await act(async()=>{p.root.findAllByType("input").find(i=>i.props["aria-label"]==="مقدار تغییر کپی").props.onChange({target:{value:"10"}});await flush();});
  await act(async()=>{click(p,"پیش‌نمایش کپی");await flush();});
  assert.equal(requests.length,0,"Preview must not write");
  await act(async()=>{click(p,"تأیید کپی");await flush();});
  assert.equal(requests[0].url,"/plan-tariffs/copy");
  assert.deepEqual(requests[0].options.body,{source_group_id:1,destination_group_id:2,items:[{source_tariff_id:8,expected_source_version_id:9,expected_template_version_id:5,price_toman:53900}]});
  await act(async()=>{requests[0].resolve(fixtures["/tariff-catalog"]);await flush();});
  p.unmount(); plans.client.clear();
  const delegated = await mount(Plans, { role: 'ADMIN', account_status: 'ACTIVE', can_manage_plans: true });
  assert.equal(delegated.renderer.root.findAllByType('group-workspace').length, 0, 'Delegated manager must not mount Owner network management');
  delegated.renderer.unmount(); delegated.client.clear();
  console.log('Plans/Access UX: scopes, filtering, closed forms, hidden selections, payloads, pending, error/retry and success passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
