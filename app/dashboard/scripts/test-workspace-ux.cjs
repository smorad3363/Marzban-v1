const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { QueryClient, QueryClientProvider, setLogger } = require('react-query');
const root = path.resolve(__dirname, '../src');
const requests = [], toasts = [], cache = new Map();
let closes = 0, failure = false;
const plan = { id: 7, name: 'Plan', data_limit: 1024 ** 3, duration_days: 20, price_toman: 2333 };
const admin = { id: 2, username: 'child', role: 'ADMIN', trial_quota: 2, trial_quota_limit: 10, trials_used: 8 };
const actor = { username: 'owner', is_sudo: true, role: 'OWNER' };
const api = (url, options) => {
  if (options?.method) { requests.push({ url, options }); return failure ? Promise.reject(new Error('Synthetic failure')) : Promise.resolve({ ok: true }); }
  if (url === '/available-user-plans') { assert.equal(options.query.access_group_id,4); assert.equal(options.query.operation,'create'); return Promise.resolve([plan]); }
  if (url === '/access-groups') return Promise.resolve([{ id: 4, name: 'Allowed network' }]);
  if (url === '/account/summary') return Promise.resolve({ money_balance_toman:2333, account_status:'SUSPENDED' });
  if (url.startsWith('/dashboard/overview?')) return Promise.resolve({ total_users:5, online_users:2, active_users:3, attention_count:1, online_window_seconds:60, today_traffic:100 });
  if (url === '/admin/capabilities') return Promise.resolve({ can_manage_admins: true });
  if (url.startsWith('/admin-management?')) return Promise.resolve({ admins: [admin] });
  throw Error('Unexpected query ' + url);
};
const text = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : (node?.children || []).map(text).join('');
const chakra = { useToast: () => toast => { toasts.push(toast); } };
for (const name of ['Alert','AlertIcon','Box','Button','FormControl','FormHelperText','FormLabel','HStack','Input','Modal','ModalBody','ModalCloseButton','ModalContent','ModalFooter','ModalHeader','ModalOverlay','Select','Stack','Text','Textarea','Popover','PopoverBody','PopoverCloseButton','PopoverContent','PopoverHeader','PopoverTrigger','SimpleGrid','Skeleton','Tooltip']) {
 chakra[name] = React.forwardRef(({ children, ...props }, ref) => {
   if (name === 'Popover') return React.createElement('div', null, React.cloneElement(children[0], { onOpen:props.onOpen }), props.isOpen ? children[1] : null);
   if (name === 'PopoverTrigger') return React.cloneElement(children, { onClick:props.onOpen });
   if (name === 'Modal' && !props.isOpen) return null;
   const tag = name === 'Textarea' ? 'textarea' : name === 'Input' ? 'input' : name === 'Select' ? 'select' : name.includes('Button') || name === 'Button' ? 'button' : props.as === 'form' ? 'form' : 'div';
   return React.createElement(tag, { ...props, ref, disabled: props.isDisabled || props.isLoading }, children);
 });
}
let client;
const original = Module._load;
function load(file) {
 if (cache.has(file)) return cache.get(file).exports;
 const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file)); cache.set(file,m);
 m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{ compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020 } }).outputText,file);
 return m.exports;
}
Module._load = function(name, parent, ...rest) {
 if (parent?.filename.startsWith(root)) {
   if (name === './alerts/presentation') return { alertTime:v=>v, fa:v=>String(v) };
    if (name === '@chakra-ui/react') return chakra;
   if (name === 'service/http') return { fetch:api };
   if (name === 'hooks/useGetUser') return { default:() => ({ userData:actor,getUserIsSuccess:true }) };
   if (name === 'contexts/DashboardContext') { const useDashboard=()=>({ filters:{},onFilterChange(){} });useDashboard.getState=()=>({refetchUsers(){}});return {useDashboard}; }
   if (name === 'utils/apiError') return { localizedApiError:error => error.message, apiErrorInfo:error => ({code:error.code || 'REQUEST_FAILED',requestId:null}) };
   if (name === 'utils/formatByte') return { formatBytes:value => `${value} B` };
   if (name === 'utils/react-query') return { get queryClient() { return client; } };
   if (name === './AdminFormDrawer') return { AdminFormDrawer:() => React.createElement('editing-admin') };
   if (name.startsWith('./')) { const file=path.resolve(path.dirname(parent.filename),name+'.tsx'); if(fs.existsSync(file)) return load(file); }
 }
 return original.call(this,name,parent,...rest);
};
const { CreateUserFromPlan } = load(path.join(root,'components/CreateUserFromPlan.tsx'));
const { AdminTrialQuota } = load(path.join(root,'components/AdminTrialQuota.tsx'));
const { WorkspaceSummary } = load(path.join(root,'components/WorkspaceSummary.tsx'));
const { AlertAccountActions } = load(path.join(root,'components/AlertAccountActions.tsx'));
const { RestrictionFollowup, FollowupThread } = load(path.join(root,'components/RestrictionFollowup.tsx'));
Module._load = original;
global.window = { confirm:() => true };
setLogger({ log(){},warn(){},error(){} });
const flush=()=>new Promise(resolve=>setTimeout(resolve,20));
async function mount(Component,props) {
 client=new QueryClient({defaultOptions:{queries:{retry:false,cacheTime:Infinity},mutations:{retry:false}}});
 let r; await act(async()=>{r=create(React.createElement(QueryClientProvider,{client},React.createElement(Component,props)));await flush();});
 return r;
}
async function click(r,label){const b=r.root.findAllByType('button').find(n=>text(n)===label);assert(b,'Missing '+label);assert(!b.props.disabled,'Disabled '+label);await act(async()=>{b.props.onClick();await flush();});}
(async()=>{
 let r=await mount(CreateUserFromPlan,{isOpen:true,onClose:()=>closes++});
 await act(async()=>{await flush();});
 let input=r.root.findByType('input');assert.match(input.props.value,/^u_[a-f0-9]{12}$/);
 assert.deepEqual(r.root.findAllByType('select').map(n=>n.props.value),['4','7'],'group must preselect before its available plan');
 failure=true;
 await act(async()=>{r.root.findByType('form').props.onSubmit({preventDefault(){}});await flush();});
 assert.equal(closes,0,'failure must retain the creation form');
 assert.match(text(r.toJSON()),/ساخت کاربر انجام نشد/);
 const first=requests.at(-1);assert.equal(first.url,'/users/from-plan');assert.equal(first.options.body.access_group_id,4);
 failure=false;
 await act(async()=>{r.root.findByType('form').props.onSubmit({preventDefault(){}});await flush();});
 assert.equal(requests.at(-1).options.body.idempotency_key,first.options.body.idempotency_key,'retry must keep its operation key');assert.equal(closes,1);
 await act(async()=>r.unmount());client.clear();
 r=await mount(AdminTrialQuota,{admin});
 await click(r,'تست: ۲');
 await act(async()=>r.root.findByType('input').props.onChange({target:{value:'3'}}));
 assert(r.root.findAllByType('button').find(n=>text(n)==='کاهش').props.disabled,'cannot reclaim more than remaining quota');
 await click(r,'افزایش');assert.equal(requests.at(-1).url,'/admin-management/child/trial-quota/grant');assert.equal(requests.at(-1).options.body.amount,3);
 await act(async()=>r.unmount());client.clear();
 r=await mount(AlertAccountActions,{item:{admin_username:'child',resource:'financial'}});
 await act(async()=>r.root.findByType('input').props.onChange({target:{value:'2333'}}));
 await click(r,'افزایش');assert.equal(requests.at(-1).options.body.amount_toman,2333);
 await click(r,'ویرایش محدودیت‌ها');assert.equal(r.root.findAllByType('editing-admin').length,1,'edit must open in the same alert');
 await act(async()=>r.unmount());client.clear();
 actor.is_sudo=false;actor.role='ADMIN';
 r=await mount(WorkspaceSummary,{});
 assert.match(text(r.toJSON()),/مانده اعتبار/);assert.match(text(r.toJSON()),/۲٬۳۳۳ تومان/);assert.doesNotMatch(text(r.toJSON()),/فریز|تعلیق/,'Restriction banner belongs only to the shared shell');
 await act(async()=>r.unmount());client.clear();actor.is_sudo=true;actor.role='OWNER';
 r=await mount(RestrictionFollowup,{requestId:'trace-test'});
 await click(r,'پیگیری از ادمین');
 await act(async()=>r.root.findByType('textarea').props.onChange({target:{value:'علت را بررسی کنید'}}));
 failure=true;await click(r,'ارسال درخواست');assert.equal(r.root.findByType('textarea').props.value,'علت را بررسی کنید');
 failure=false;await click(r,'ارسال درخواست');assert.equal(requests.at(-1).url,'/account/restriction-followup?request_id=trace-test');assert.equal(requests.at(-1).options.body.message,'علت را بررسی کنید');
 assert.equal(r.root.findAllByType('textarea').length,0);await act(async()=>r.unmount());client.clear();
 r=await mount(FollowupThread,{item:{id:42,admin_username:'child',seen:false,details:{followup_can_reply:true,followup_messages:[{id:'one',sender:'admin',text:'بررسی کنید',at:'2026-12-17'}]}}});
 assert.match(text(r.toJSON()),/بررسی کنید/);await click(r,'پاسخ به ادمین');
 assert.ok(r.root.findAllByType('button').find(n=>text(n)==='ارسال پاسخ').props.disabled);
 await act(async()=>r.root.findByType('textarea').props.onChange({target:{value:'پیگیری شد'}}));await click(r,'ارسال پاسخ');
 assert.equal(requests.at(-1).url,'/admin-management/alert-center/42/reply');assert.equal(requests.at(-1).options.body.message,'پیگیری شد');
 await act(async()=>r.unmount());client.clear();
 console.log('Workspace UX: generated username, explicit network, failed creation/retry, idempotency, trial grant/reclaim limits, 2333-Toman alert credit and inline edit passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
