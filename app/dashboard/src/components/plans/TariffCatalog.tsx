import { Alert, AlertIcon, Box, Button, Checkbox, Flex, FormControl, FormLabel, HStack, Input, Modal, ModalBody, ModalCloseButton, ModalContent, ModalFooter, ModalHeader, ModalOverlay, Select, Stack, Table, Tbody, Td, Text, Th, Thead, Tr, useToast } from "@chakra-ui/react";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "react-query";
import { Surface } from "design-system/Console";
import { fetch } from "service/http";
import { localizedApiError } from "utils/apiError";
import { formatBytes } from "utils/formatByte";

type State = "enabled"|"renew_only"|"disabled";
type Policy = "free"|"difference"|"renew_only"|"owner_only";
type Version = {id:number;version_number:number;price_toman:number;state:State;created_at:string};
type Terms = {id:number;version_number:number;data_limit:number;duration_days:number;concurrent_user_limit:number|null;reset_strategy:"no_reset"|"day"|"week"|"month"|"year";renewal_volume_strategy:"replace";renewal_time_strategy:"extend_max";is_trial:boolean};
type Offer = {id:number;access_group_id:number;category_id?:number|null;version:Version};
type Template = {id:number;name:string;version:Terms;tariffs:Offer[]};
type Group = {id:number;name:string};
type Catalog = {templates:Template[];groups:Group[];transfer_rules:{source_group_id:number;destination_group_id:number;policy:Policy}[]};
type CopyRow = {source_tariff_id:number;expected_source_version_id:number;expected_template_version_id:number;price_toman:number;original:number;name:string;state:State};
type CopyPreview = {source_group_id:number;destination_group_id:number;rows:CopyRow[]};
type Change = {tariff_id:number;expected_version:number;price_toman:number;state:State};
const stateLabels:Record<State,string>={enabled:"فروش و تمدید",renew_only:"فقط تمدید",disabled:"غیرفعال"};
const policyLabels:Record<Policy,string>={free:"رایگان",difference:"مابه‌التفاوت حجم",renew_only:"هنگام تمدید",owner_only:"فقط مالک"};
const n=(x:number)=>x.toLocaleString("fa-IR");
const GIB=2**30;
const integer=(s:string)=>s.trim()!==""&&Number.isSafeInteger(Number(s))&&Number(s)>=0;

export function TariffCatalog({view}:{view:"templates"|"matrix"|"group"}) {
 const qc=useQueryClient(),toast=useToast();
 const catalog=useQuery<Catalog>("tariff-catalog",()=>fetch("/tariff-catalog"));
 const data=catalog.data;
 const categories=useQuery<{id:number;name:string}[]>("plan-categories",()=>fetch("/plan-categories"));
 const [groupId,setGroupId]=useState("");
 const [selected,setSelected]=useState<number[]>([]);
 const [adjust,setAdjust]=useState("");
 const [adjustMode,setAdjustMode]=useState("percent");
 const [round,setRound]=useState("1");
 const [changes,setChanges]=useState<Change[]>([]);
 const [preview,setPreview]=useState(false);
 const [edit,setEdit]=useState<{template:Template;group:Group;offer?:Offer}|null>(null);
 const [price,setPrice]=useState("");
 const [category,setCategory]=useState("");
 const [newCategory,setNewCategory]=useState("");
 const [state,setState]=useState<State>("enabled");
 const [historyId,setHistoryId]=useState<number|null>(null);
 const [form,setForm]=useState<Template|null|undefined>(undefined);
 const [name,setName]=useState("");
 const [volume,setVolume]=useState("20");
 const [days,setDays]=useState("30");
 const [devices,setDevices]=useState("");
 const [reset,setReset]=useState<Terms["reset_strategy"]>("no_reset");
 const [trial,setTrial]=useState(false);
 const [newOffers,setNewOffers]=useState<Record<number,string>>({});
 const [source,setSource]=useState("");
 const [copyMode,setCopyMode]=useState("percent");
 const [copyAdjust,setCopyAdjust]=useState("0");
 const [copyRound,setCopyRound]=useState("1");
 const [copyPreview,setCopyPreview]=useState<CopyPreview|null>(null);
 const [dest,setDest]=useState("");
 const [policy,setPolicy]=useState<Policy>("renew_only");
 const invalidate=()=>{qc.invalidateQueries("tariff-catalog");qc.invalidateQueries("available-user-plans");qc.invalidateQueries("user-plans");qc.invalidateQueries("plan-categories");};
 const success=()=>{invalidate();setEdit(null);setForm(undefined);setPreview(false);setCopyPreview(null);setSelected([]);setChanges([]);toast({title:"تغییرات ذخیره شد",status:"success"});};
 const error=(e:unknown)=>{toast({title:localizedApiError(e),status:"error",duration:5000});};
 const save=useMutation((request:{url:string;method:"POST"|"PUT";body:any})=>fetch(request.url,{method:request.method,body:request.body}),{onSuccess:success,onError:error});
 const history=useQuery<Version[]>(["tariff-history",historyId],()=>fetch("/plan-tariffs/"+historyId+"/history"),{enabled:historyId!==null});
 const visibleGroups=(data?.groups||[]).filter(g=>view!=="group"||String(g.id)===groupId);
 const visibleOffers=(data?.templates||[]).flatMap(t=>t.tariffs.filter(o=>visibleGroups.some(g=>g.id===o.access_group_id)));
 const chosen=visibleOffers.filter(o=>selected.includes(o.id));
 const toggle=(ids:number[])=>setSelected(current=>ids.every(id=>current.includes(id))?current.filter(id=>!ids.includes(id)):Array.from(new Set([...current,...ids])));
 const openEdit=(template:Template,group:Group,offer?:Offer)=>{setEdit({template,group,offer});setPrice(offer?String(offer.version.price_toman):"");setState(offer?.version.state||"enabled");setCategory(String(offer?.category_id||""));};
 const openTemplate=(t:Template|null)=>{setForm(t);setName(t?.name||"");setVolume(t?String(t.version.data_limit/GIB):"20");setDays(String(t?.version.duration_days||30));setDevices(t?.version.concurrent_user_limit?String(t.version.concurrent_user_limit):"");setReset(t?.version.reset_strategy||"no_reset");setTrial(t?.version.is_trial||false);setNewOffers({});setNewCategory("");};
 const validTerms=!!name.trim()&&integer(volume)&&integer(days)&&Number(days)>0&&Number(days)<=3650&&(!devices||integer(devices)&&Number(devices)>0)&&Object.values(newOffers).every(integer);
 const batch=()=>{if(!adjust.trim()||!Number.isFinite(Number(adjust)))return;const step=Number(round);const next=chosen.map(o=>({tariff_id:o.id,expected_version:o.version.version_number,price_toman:Math.max(0,Math.round((o.version.price_toman+(adjustMode==="percent"?o.version.price_toman*Number(adjust)/100:Number(adjust)))/step)*step),state:o.version.state}));if(next.length&&next.every(c=>Number.isSafeInteger(c.price_toman))){setChanges(next);setPreview(true);}};
 const copyCandidates=(data?.templates||[]).flatMap(t=>{
   const o=t.tariffs.find(o=>String(o.access_group_id)===source);
   if(!o||!groupId||source===groupId||t.tariffs.some(o=>String(o.access_group_id)===groupId))return [];
   const step=Number(copyRound), delta=Number(copyAdjust);
   const price=t.version.is_trial?0:Math.max(0,Math.round((o.version.price_toman+(copyMode==="percent"?o.version.price_toman*delta/100:delta))/step)*step);
   return [{source_tariff_id:o.id,expected_source_version_id:o.version.id,expected_template_version_id:t.version.id,price_toman:price,original:o.version.price_toman,name:t.name,state:o.version.state}];
 });
 const canCopy=copyCandidates.length>0&&copyCandidates.length<=500&&copyAdjust.trim()!==""&&copyCandidates.every(row=>Number.isSafeInteger(row.price_toman));
 const historyOffer=data?.templates.flatMap(t=>t.tariffs).find(o=>o.id===historyId);
 const selectPolicy=(s:string,d:string)=>setPolicy(data?.transfer_rules.find(r=>String(r.source_group_id)===s&&String(r.destination_group_id)===d)?.policy||"renew_only");
 if(catalog.isLoading)return <Text>در حال دریافت تعرفه‌ها…</Text>;
 if(catalog.isError||!data)return <Alert status="error"><AlertIcon/>دریافت تعرفه‌ها انجام نشد<Button size="sm" onClick={()=>catalog.refetch()}>تلاش مجدد</Button></Alert>;
 return <Stack spacing={4} dir="rtl" lang="fa">
  {view==="templates"?<>
   <Flex justify="space-between" align="center"><Text fontSize="lg" fontWeight="500">پلن‌های فنی</Text><Button colorScheme="primary" onClick={()=>openTemplate(null)}>پلن جدید</Button></Flex>
   <Surface p={3}><Stack spacing={0}>{data.templates.map(t=><Flex key={t.id} align="center" justify="space-between" gap={3} py={3} borderBottomWidth="1px" borderColor="var(--panel-border)" wrap="wrap"><Box><Text fontWeight="500"><bdi>{t.name}</bdi></Text><Text fontSize="sm" color="var(--panel-text-muted)">{t.version.data_limit?String(formatBytes(t.version.data_limit)):"نامحدود"} · {n(t.version.duration_days)} روز · {n(t.tariffs.length)} تعرفه</Text></Box><Button size="sm" variant="outline" onClick={()=>openTemplate(t)}>ویرایش مشخصات</Button></Flex>)}{!data.templates.length&&<Text>پلن فنی تعریف نشده است</Text>}</Stack></Surface>
  </>:<>
   {view==="group"&&<FormControl><FormLabel>گروه دسترسی</FormLabel><Select value={groupId} onChange={e=>{setGroupId(e.target.value);setSelected([]);setSource("");setDest("");setPolicy("renew_only");}} maxW="360px"><option value="">انتخاب گروه</option>{data.groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</Select></FormControl>}
   <Text fontSize="sm" color="var(--panel-text-muted)">مبلغ صفر یعنی رایگان؛ خانه خالی یعنی تعرفه تعریف نشده است</Text>
   <Surface p={3}><Box overflowX="auto"><Table size="sm" sx={{td:{py:2,whiteSpace:"nowrap"},th:{textAlign:"start",whiteSpace:"nowrap"},fontVariantNumeric:"tabular-nums"}}><Thead><Tr><Th>پلن</Th>{visibleGroups.map(g=><Th key={g.id}><HStack spacing={2}><Checkbox aria-label={"انتخاب ستون "+g.name} isChecked={visibleOffers.filter(o=>o.access_group_id===g.id).length>0&&visibleOffers.filter(o=>o.access_group_id===g.id).every(o=>selected.includes(o.id))} onChange={()=>toggle(visibleOffers.filter(o=>o.access_group_id===g.id).map(o=>o.id))}/><bdi>{g.name}</bdi></HStack></Th>)}</Tr></Thead><Tbody>{data.templates.map(t=><Tr key={t.id}><Td><HStack><Checkbox aria-label={"انتخاب ردیف "+t.name} isChecked={t.tariffs.filter(o=>visibleGroups.some(g=>g.id===o.access_group_id)).length>0&&t.tariffs.filter(o=>visibleGroups.some(g=>g.id===o.access_group_id)).every(o=>selected.includes(o.id))} onChange={()=>toggle(t.tariffs.filter(o=>visibleGroups.some(g=>g.id===o.access_group_id)).map(o=>o.id))}/><bdi>{t.name}</bdi></HStack></Td>{visibleGroups.map(g=>{const o=t.tariffs.find(o=>o.access_group_id===g.id);return <Td key={g.id}><HStack spacing={2}>{o&&<Checkbox aria-label={"انتخاب تعرفه "+t.name+" "+g.name} isChecked={selected.includes(o.id)} onChange={()=>toggle([o.id])}/>}<Button size="sm" variant="ghost" onClick={()=>openEdit(t,g,o)}><Stack spacing={0} align="start"><Text fontWeight="500">{o?n(o.version.price_toman):"تعریف تعرفه"}</Text>{o&&<Text fontSize="xs" color="var(--panel-text-muted)">{stateLabels[o.version.state]}</Text>}</Stack></Button>{o&&<Button size="xs" variant="ghost" onClick={()=>setHistoryId(o.id)}>تاریخچه</Button>}</HStack></Td>})}</Tr>)}</Tbody></Table></Box></Surface>
   {!!chosen.length&&<Surface p={3}><Stack spacing={3}><Text>{n(chosen.length)} تعرفه انتخاب شده</Text><Flex gap={2} wrap="wrap"><Select aria-label="نوع تغییر" value={adjustMode} onChange={e=>setAdjustMode(e.target.value)} maxW="160px"><option value="percent">درصدی</option><option value="fixed">مبلغ ثابت</option></Select><Input aria-label="مقدار تغییر" dir="ltr" type="number" placeholder="+10 / -10" value={adjust} onChange={e=>setAdjust(e.target.value)} maxW="120px"/><Select aria-label="گرد کردن" value={round} onChange={e=>setRound(e.target.value)} maxW="144px"><option value="1">بدون گرد کردن</option><option value="100">صد تومان</option><option value="1000">هزار تومان</option></Select><Button colorScheme="primary" onClick={batch} isDisabled={!adjust.trim()}>پیش‌نمایش</Button><Button variant="ghost" onClick={()=>setSelected([])}>لغو انتخاب</Button></Flex></Stack></Surface>}
   {view==="group"&&!!groupId&&<Surface p={3}>
     <Stack spacing={3}>
       <Text fontWeight="500">کپی تعرفه از گروه دیگر</Text>
       <Text fontSize="sm" color="var(--panel-text-muted)">فقط تعرفه‌های تعریف‌نشده در مقصد اضافه می‌شوند. قیمت‌های موجود و مجوز نمایندگان تغییر نمی‌کنند.</Text>
       <Flex gap={2} wrap="wrap" align="end">
         <FormControl flex="1 1 160px"><FormLabel fontSize="sm">گروه مبدأ</FormLabel><Select value={source} onChange={e=>setSource(e.target.value)}><option value="">انتخاب مبدأ</option>{data.groups.filter(g=>String(g.id)!==groupId).map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</Select></FormControl>
         <FormControl flex="1 1 120px"><FormLabel fontSize="sm">نوع تغییر</FormLabel><Select value={copyMode} onChange={e=>setCopyMode(e.target.value)}><option value="percent">درصدی</option><option value="fixed">مبلغ ثابت</option></Select></FormControl>
         <FormControl flex="1 1 96px"><FormLabel fontSize="sm">مقدار تغییر</FormLabel><Input aria-label="مقدار تغییر کپی" dir="ltr" type="number" value={copyAdjust} onChange={e=>setCopyAdjust(e.target.value)}/></FormControl>
         <FormControl flex="1 1 120px"><FormLabel fontSize="sm">گرد کردن</FormLabel><Select value={copyRound} onChange={e=>setCopyRound(e.target.value)}><option value="1">بدون گرد کردن</option><option value="100">صد تومان</option><option value="1000">هزار تومان</option></Select></FormControl>
         <Button colorScheme="primary" isDisabled={!canCopy||save.isLoading} onClick={()=>setCopyPreview({source_group_id:Number(source),destination_group_id:Number(groupId),rows:copyCandidates})}>پیش‌نمایش کپی</Button>
       </Flex>
       {source&&<Text fontSize="sm" color="var(--panel-text-muted)">{n(copyCandidates.length)} تعرفه قابل کپی</Text>}
     </Stack>
   </Surface>}
   {view==="group"&&<Surface p={3}><Stack spacing={3}><Text fontWeight="500">قانون انتقال گروه</Text><Flex gap={2} wrap="wrap"><Select aria-label="گروه مبدأ" value={groupId} onChange={e=>{setGroupId(e.target.value);setSource("");setSelected([]);setDest("");setPolicy("renew_only");}} maxW="180px"><option value="">مبدأ</option>{data.groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</Select><Select aria-label="گروه مقصد" value={dest} onChange={e=>{setDest(e.target.value);selectPolicy(groupId,e.target.value);}} maxW="180px"><option value="">مقصد</option>{data.groups.filter(g=>String(g.id)!==groupId).map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</Select><Select aria-label="سیاست انتقال" value={policy} onChange={e=>setPolicy(e.target.value as Policy)} maxW="200px">{Object.entries(policyLabels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</Select><Button isDisabled={!groupId||!dest||groupId===dest} isLoading={save.isLoading} onClick={()=>save.mutate({url:"/tariff-transfer-rules/"+groupId+"/"+dest,method:"PUT",body:{policy}})}>ذخیره قانون</Button></Flex></Stack></Surface>}
  </>}
  <Modal isOpen={!!edit} onClose={()=>!save.isLoading&&setEdit(null)} isCentered><ModalOverlay/><ModalContent mx={3} dir="rtl"><ModalHeader fontWeight="500">{edit?.template.name} · {edit?.group.name}</ModalHeader><ModalCloseButton/><ModalBody><Stack spacing={3}><FormControl><FormLabel>قیمت (تومان)</FormLabel><Input type="number" dir="ltr" min={0} value={price} onChange={e=>setPrice(e.target.value)}/></FormControl><FormControl><FormLabel>وضعیت فروش</FormLabel><Select value={state} onChange={e=>setState(e.target.value as State)}>{Object.entries(stateLabels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</Select></FormControl><FormControl><FormLabel>دسته‌بندی دسترسی نمایندگان</FormLabel><Select value={category} onChange={e=>setCategory(e.target.value)} isDisabled={categories.isLoading||categories.isError}><option value="">بدون دسته‌بندی</option>{categories.data?.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Select></FormControl></Stack></ModalBody><ModalFooter gap={2}><Button variant="ghost" onClick={()=>setEdit(null)}>انصراف</Button><Button colorScheme="primary" isLoading={save.isLoading} isDisabled={!integer(price)||!!edit?.template.version.is_trial&&Number(price)!==0} onClick={()=>edit&&save.mutate(edit.offer?{url:"/plan-tariffs/"+edit.offer.id,method:"PUT",body:{expected_version:edit.offer.version.version_number,price_toman:Number(price),state,...(String(edit.offer.category_id||"")!==category?{category_id:category?Number(category):null}:{})}}:{url:"/tariff-templates/"+edit.template.id+"/offers",method:"POST",body:{group_id:edit.group.id,price_toman:Number(price),state,category_id:category?Number(category):null}})}>ذخیره</Button></ModalFooter></ModalContent></Modal>
  <Modal isOpen={form!==undefined} onClose={()=>!save.isLoading&&setForm(undefined)} isCentered scrollBehavior="inside"><ModalOverlay/><ModalContent mx={3} dir="rtl"><ModalHeader fontWeight="500">{form?"ویرایش پلن فنی":"پلن فنی جدید"}</ModalHeader><ModalCloseButton/><ModalBody><Stack spacing={3}><FormControl><FormLabel>نام پلن</FormLabel><Input value={name} isDisabled={!!form} onChange={e=>setName(e.target.value)}/></FormControl><HStack><FormControl><FormLabel>حجم (گیگ)</FormLabel><Input type="number" min={0} value={volume} onChange={e=>setVolume(e.target.value)}/></FormControl><FormControl><FormLabel>مدت (روز)</FormLabel><Input type="number" min={1} value={days} onChange={e=>setDays(e.target.value)}/></FormControl></HStack><FormControl><FormLabel>سقف دستگاه (خالی = نامحدود)</FormLabel><Input type="number" min={1} value={devices} onChange={e=>setDevices(e.target.value)}/></FormControl><FormControl><FormLabel>بازنشانی حجم</FormLabel><Select value={reset} onChange={e=>setReset(e.target.value as Terms["reset_strategy"])}>{Object.entries({no_reset:"بدون ریست",day:"روزانه",week:"هفتگی",month:"ماهانه",year:"سالانه"}).map(([v,l])=><option key={v} value={v}>{l}</option>)}</Select></FormControl><Checkbox isChecked={trial} isDisabled={!!form} onChange={e=>setTrial(e.target.checked)}>پلن تست</Checkbox>{!form&&<><Text fontWeight="500">تعرفه گروه‌ها</Text><FormControl><FormLabel>دسته‌بندی دسترسی نمایندگان</FormLabel><Select value={newCategory} onChange={e=>setNewCategory(e.target.value)} isDisabled={categories.isLoading||categories.isError}><option value="">بدون دسته‌بندی</option>{categories.data?.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Select></FormControl>{data.groups.map(g=><Flex key={g.id} align="center" gap={3}><Checkbox isChecked={g.id in newOffers} onChange={e=>setNewOffers(old=>{const next={...old};if(e.target.checked)next[g.id]="";else delete next[g.id];return next;})}><bdi>{g.name}</bdi></Checkbox>{g.id in newOffers&&<Input aria-label={"قیمت "+g.name} type="number" min={0} maxW="144px" value={newOffers[g.id]} onChange={e=>setNewOffers(old=>({...old,[g.id]:e.target.value}))}/>}</Flex>)}</>}</Stack></ModalBody><ModalFooter gap={2}><Button variant="ghost" onClick={()=>setForm(undefined)}>انصراف</Button><Button colorScheme="primary" isDisabled={!validTerms||trial&&Object.values(newOffers).some(v=>Number(v)!==0)} isLoading={save.isLoading} onClick={()=>{const terms={data_limit:Math.round(Number(volume)*GIB),duration_days:Number(days),concurrent_user_limit:devices?Number(devices):null,reset_strategy:reset,renewal_volume_strategy:"replace",renewal_time_strategy:"extend_max",is_trial:trial};save.mutate(form?{url:"/tariff-templates/"+form.id,method:"PUT",body:{expected_version:form.version.version_number,terms}}:{url:"/tariff-templates",method:"POST",body:{name:name.trim(),terms,offers:Object.entries(newOffers).map(([id,v])=>({group_id:Number(id),price_toman:Number(v),state:"enabled",category_id:newCategory?Number(newCategory):null}))}});}}>ذخیره پلن</Button></ModalFooter></ModalContent></Modal>
  <Modal isOpen={preview} onClose={()=>!save.isLoading&&setPreview(false)} isCentered scrollBehavior="inside"><ModalOverlay/><ModalContent mx={3} dir="rtl"><ModalHeader fontWeight="500">پیش‌نمایش تغییر تعرفه</ModalHeader><ModalCloseButton/><ModalBody><Stack>{changes.map(c=><Flex key={c.tariff_id} justify="space-between"><Text>تعرفه {n(c.tariff_id)}</Text><Text><bdi>{n(chosen.find(o=>o.id===c.tariff_id)?.version.price_toman||0)} ← {n(c.price_toman)}</bdi> تومان</Text></Flex>)}</Stack></ModalBody><ModalFooter gap={2}><Button variant="ghost" onClick={()=>setPreview(false)}>انصراف</Button><Button colorScheme="primary" isLoading={save.isLoading} onClick={()=>save.mutate({url:"/plan-tariffs/batch",method:"PUT",body:changes})}>تأیید و ذخیره</Button></ModalFooter></ModalContent></Modal>
  <Modal isOpen={!!copyPreview} onClose={()=>!save.isLoading&&setCopyPreview(null)} isCentered scrollBehavior="inside">
    <ModalOverlay/><ModalContent mx={3} dir="rtl" lang="fa"><ModalHeader fontWeight="500">پیش‌نمایش کپی تعرفه‌ها</ModalHeader><ModalCloseButton isDisabled={save.isLoading}/>
    <ModalBody><Stack spacing={3}>
      <Text fontSize="sm" color="var(--panel-text-muted)"><bdi>{data.groups.find(g=>g.id===copyPreview?.source_group_id)?.name}</bdi> به <bdi>{data.groups.find(g=>g.id===copyPreview?.destination_group_id)?.name}</bdi></Text>
      {copyPreview?.rows.map(r=><Flex key={r.source_tariff_id} py={2} gap={3} borderBottomWidth="1px" borderColor="var(--panel-border)" justify="space-between" align="center"><Box><Text fontWeight="500"><bdi>{r.name}</bdi></Text><Text fontSize="sm" color="var(--panel-text-muted)">{stateLabels[r.state]}</Text></Box><Box textAlign="end" sx={{fontVariantNumeric:"tabular-nums"}}><Text fontSize="sm" color="var(--panel-text-muted)">{n(r.original)}</Text><Text>{n(r.price_toman)} تومان</Text></Box></Flex>)}
    </Stack></ModalBody><ModalFooter gap={2}><Button variant="ghost" isDisabled={save.isLoading} onClick={()=>setCopyPreview(null)}>انصراف</Button><Button colorScheme="primary" isLoading={save.isLoading} onClick={()=>copyPreview&&save.mutate({url:"/plan-tariffs/copy",method:"POST",body:{source_group_id:copyPreview.source_group_id,destination_group_id:copyPreview.destination_group_id,items:copyPreview.rows.map(({original,name,state,...item})=>item)}})}>تأیید کپی</Button></ModalFooter></ModalContent>
  </Modal>
  <Modal isOpen={historyId!==null} onClose={()=>setHistoryId(null)} isCentered scrollBehavior="inside"><ModalOverlay/><ModalContent mx={3} dir="rtl"><ModalHeader fontWeight="500">تاریخچه تعرفه</ModalHeader><ModalCloseButton/><ModalBody>{history.isError&&<Alert status="error"><AlertIcon/>دریافت تاریخچه ناموفق بود</Alert>}<Stack>{history.data?.map(v=><Flex key={v.id} justify="space-between" gap={2} wrap="wrap"><Text>نسخه {n(v.version_number)} · {n(v.price_toman)} تومان · {stateLabels[v.state]}</Text>{historyOffer&&v.id!==historyOffer.version.id&&<Button size="xs" isLoading={save.isLoading} onClick={()=>{if(!historyOffer)return;const t=data.templates.find(t=>t.tariffs.some(o=>o.id===historyOffer.id))!;const g=data.groups.find(g=>g.id===historyOffer.access_group_id)!;setHistoryId(null);openEdit(t,g,historyOffer);setPrice(String(v.price_toman));setState(v.state);}}>بازیابی</Button>}</Flex>)}</Stack></ModalBody><ModalFooter><Button onClick={()=>setHistoryId(null)}>بستن</Button></ModalFooter></ModalContent></Modal>
 </Stack>;
}
