import { Alert, AlertIcon, Box, Button, FormControl, FormLabel, HStack, Modal, ModalBody, ModalCloseButton, ModalContent, ModalFooter, ModalHeader, ModalOverlay, Select, Stack, Text, useToast } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "react-query";
import { fetch } from "service/http";
import { AccessGroup } from "types/Admin";
import { User } from "types/User";
import { formatBytes } from "utils/formatByte";
import { apiErrorInfo, localizedApiError } from "utils/apiError";

type Plan = {current_version_id:number;concurrent_user_limit:number|null;id:number; name:string; data_limit:number; duration_days:number; price_toman:number};
type TransferQuote = {source_group_id:number; destination_group_id:number; source_tariff_version_id:number; destination_tariff_version_id:number; remaining_bytes:number; total_bytes:number; price_toman:number};
type ReservationQuote = {concurrent_user_limit:number|null;plan_id:number; access_group_id:number; tariff_version_id:number; price_toman:number; data_limit:number; duration_days:number};
type Reservation = ReservationQuote & {id:number; state:string; charged_user_days?:number|null; charged_toman:number};
type Mode = "renew" | "reserve" | "transfer";
const number = (n:number) => n.toLocaleString("fa-IR");

export function TariffUserActions({user,isOpen,onClose,onChanged,isOwner,ownerAdmin}:{user:User|null;isOpen:boolean;onClose:()=>void;onChanged:()=>void;isOwner:boolean;ownerAdmin?:string}) {
  const amountLabel=(price:number, days:number, seats?:number|null, unlimited=false)=>user?.owner_billing_mode==="USER_CREDIT"?number(days*(seats??1)/30)+" اعتبار زمانی":user?.owner_billing_mode==="USED_TRAFFIC"&&!unlimited?"بر اساس مصرف واقعی":number(price)+" تومان"+(unlimited?" · بدون هزینه مصرف":"");
  const toast = useToast(), qc = useQueryClient();
  const [mode,setMode] = useState<Mode>("renew");
  const [group,setGroup] = useState("");
  const [plan,setPlan] = useState("");
  const [quote,setQuote] = useState<TransferQuote|ReservationQuote|null>(null);
  const [cancelConfirm,setCancelConfirm] = useState(false);
  const request = useRef<string|null>(null);
  const base = "/users/"+encodeURIComponent(user?.username||"");
  const enabled = isOpen && !!user;
  const groups = useQuery<AccessGroup[]>(["tariff-user-groups",ownerAdmin||"self",mode],()=>fetch("/access-groups",{query:{purpose:mode==="transfer"?"all":"renew",...(ownerAdmin?{owner_admin:ownerAdmin}:{})}}),{enabled});
  const plans = useQuery<Plan[]>(["available-user-plans",ownerAdmin||"self",group,"renew"],()=>fetch("/available-user-plans",{query:{...(ownerAdmin?{owner_admin:ownerAdmin}:{}),access_group_id:Number(group),operation:"renew"}}),{enabled:enabled && !!group && mode!=="transfer"});
  const pending = useQuery<Reservation|null>(["tariff-reservation",user?.username],()=>fetch(base+"/tariff-reservation"),{enabled});
  useEffect(()=>{setMode("renew");setGroup(String(user?.access_group_id||""));setPlan("");setQuote(null);setCancelConfirm(false);request.current=null;},[isOpen,user?.username,user?.access_group_id]);
  useEffect(()=>{if(plans.data?.length===1 && !plan) setPlan(String(plans.data[0].id));},[plans.data,plan]);
  const selected = plans.data?.find(p=>p.id===Number(plan));
  const getQuote = useMutation<TransferQuote|ReservationQuote,unknown,void>(()=>mode==="transfer"?fetch<TransferQuote>(base+"/tariff-transfer/quote",{method:"POST",body:{destination_group_id:Number(group)}}):fetch<ReservationQuote>(base+"/tariff-reservation/quote",{method:"POST",body:{plan_id:Number(plan),access_group_id:Number(group)}}),{onSuccess:q=>{setQuote(q);request.current=null;},onError:e=>{toast({title:localizedApiError(e),status:"error",duration:5000});}});
  const save = useMutation(()=>{
    if(!request.current) request.current=crypto.randomUUID();
    const idempotency_key=request.current;
    if(mode==="transfer" && quote && "source_group_id" in quote) return fetch(base+"/tariff-transfer",{method:"POST",body:{destination_group_id:quote.destination_group_id,expected_source_group_id:quote.source_group_id,expected_source_tariff_version_id:quote.source_tariff_version_id,expected_destination_tariff_version_id:quote.destination_tariff_version_id,expected_price_toman:quote.price_toman,idempotency_key}});
    if(mode==="reserve" && quote && "plan_id" in quote) return fetch(base+"/tariff-reservation",{method:"POST",body:{plan_id:quote.plan_id,access_group_id:quote.access_group_id,expected_tariff_version_id:quote.tariff_version_id,expected_price_toman:quote.price_toman,idempotency_key}});
    if(mode==="renew") return fetch(base+"/renew-from-plan",{method:"POST",body:{plan_id:Number(plan),access_group_id:Number(group),expected_price_toman:selected?.price_toman,expected_version_id:selected?.current_version_id,idempotency_key}});
    throw Error("Confirmation required");
  },{onSuccess:()=>{qc.invalidateQueries("account-summary");qc.invalidateQueries("users-summary");qc.invalidateQueries(["tariff-reservation",user?.username]);onChanged();toast({title:mode==="transfer"?"گروه دسترسی تغییر کرد":mode==="reserve"?"رزرو ثبت شد":"تمدید انجام شد",status:"success"});onClose();},onError:e=>{if(apiErrorInfo(e).code==="tariff_quote_conflict"){setQuote(null);request.current=null;}toast({title:localizedApiError(e),status:"error",duration:5000});}});
  const cancel = useMutation(()=>fetch(base+"/tariff-reservation/cancel",{method:"POST",body:{confirm_no_refund:true}}),{onSuccess:()=>{setCancelConfirm(false);pending.refetch();onChanged();toast({title:"رزرو لغو شد",status:"success"});},onError:e=>{toast({title:localizedApiError(e),status:"error",duration:5000});}});
  const busy=save.isLoading||getQuote.isLoading||cancel.isLoading;
  const clear=()=>{setQuote(null);request.current=null;};
  const valid=!!group&&!groups.isError&&!groups.isLoading&&(mode==="transfer"?Number(group)!==user?.access_group_id:!!selected);
  return <Modal isOpen={isOpen} onClose={busy?()=>undefined:onClose} isCentered scrollBehavior="inside">
    <ModalOverlay/><ModalContent dir="rtl" lang="fa" mx={3} borderRadius="16px">
      <ModalHeader fontWeight="500">تمدید و انتقال · <bdi>{user?.username}</bdi></ModalHeader><ModalCloseButton isDisabled={busy}/>
      <ModalBody><Stack spacing={4}>
        {pending.isLoading&&<Text fontSize="sm">در حال بررسی رزرو…</Text>}
        {pending.isError&&<Alert status="error"><AlertIcon/>وضعیت رزرو دریافت نشد<Button size="sm" onClick={()=>pending.refetch()}>تلاش مجدد</Button></Alert>}
        {pending.data ? <Box p={3} borderWidth="1px" borderColor="var(--panel-border)" borderRadius="8px"><Stack spacing={2}>
          <Text fontWeight="500">رزرو پرداخت‌شده</Text><Text>{pending.data.data_limit?String(formatBytes(pending.data.data_limit)):"نامحدود"+(pending.data.concurrent_user_limit?" · "+number(pending.data.concurrent_user_limit)+" کاربر همزمان":"")} · {number(pending.data.duration_days)} روز</Text><Text sx={{fontVariantNumeric:"tabular-nums"}}>{pending.data.charged_user_days!=null?number(pending.data.charged_user_days/30)+" اعتبار زمانی":number(pending.data.charged_toman)+" تومان"} پرداخت شده</Text>
          {isOwner&&<>{cancelConfirm&&<Alert status="warning"><AlertIcon/>با لغو رزرو مبلغ به‌صورت خودکار برنمی‌گردد</Alert>}<HStack><Button size="sm" variant="outline" colorScheme="red" isLoading={cancel.isLoading} onClick={()=>cancelConfirm?cancel.mutate():setCancelConfirm(true)}>{cancelConfirm?"تأیید لغو بدون بازپرداخت":"لغو رزرو"}</Button>{cancelConfirm&&<Button size="sm" onClick={()=>setCancelConfirm(false)}>انصراف</Button>}</HStack></>}
        </Stack></Box>:pending.isSuccess&&<>
          <HStack spacing={1} flexWrap="wrap">{([["renew","تمدید فوری"],["reserve","رزرو"],["transfer","انتقال گروه"]] as const).filter(([v])=>(isOwner||v!=="transfer") && (v!=="reserve" || (user?.status!=="expired" && user?.status!=="limited"))).map(([v,label])=><Button key={v} size="sm" minH="36px" variant={mode===v?"solid":"outline"} colorScheme={mode===v?"primary":undefined} isDisabled={busy||v==="transfer"&&!user?.data_limit} onClick={()=>{setMode(v);setGroup(v==="transfer"?"":String(user?.access_group_id||""));setPlan("");clear();}}>{label}</Button>)}</HStack>
          <FormControl><FormLabel>گروه دسترسی</FormLabel><Select value={group} isDisabled={busy||groups.isLoading||groups.isError} onChange={e=>{setGroup(e.target.value);setPlan("");clear();}}><option value="">انتخاب گروه</option>{groups.data?.filter(g=>mode!=="transfer"||g.id!==user?.access_group_id).map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</Select></FormControl>
          {groups.isError&&<Button size="sm" onClick={()=>groups.refetch()}>دریافت دوباره گروه‌ها</Button>}
          {mode!=="transfer"&&<FormControl><FormLabel>پلن</FormLabel><Select value={plan} isDisabled={!group||busy||plans.isLoading||plans.isError} onChange={e=>{setPlan(e.target.value);clear();}}><option value="">انتخاب پلن</option>{plans.data?.map(p=><option key={p.id} value={p.id}>{p.name} · {number(p.duration_days)} روز{!p.data_limit?" · "+number(p.concurrent_user_limit??1)+" کاربر همزمان":""}</option>)}</Select>{plans.isError&&<Button size="sm" onClick={()=>plans.refetch()}>دریافت دوباره پلن‌ها</Button>}</FormControl>}
          {mode==="renew"&&selected&&<Text sx={{fontVariantNumeric:"tabular-nums"}}>{amountLabel(selected.price_toman,selected.duration_days,selected.concurrent_user_limit,!selected.data_limit)}</Text>}
          {quote&&<Box p={3} borderWidth="1px" borderColor="var(--panel-border)" borderRadius="8px" role="status"><Text fontSize="sm" color="var(--panel-text-muted)">{mode==="transfer"?"مابه‌التفاوت بر اساس حجم باقی‌مانده":"قیمت رزرو در زمان ثبت"}</Text><Text fontWeight="500" fontSize="lg" sx={{fontVariantNumeric:"tabular-nums"}}>{amountLabel(quote.price_toman,"duration_days" in quote?quote.duration_days:0,"concurrent_user_limit" in quote?quote.concurrent_user_limit:null,"data_limit" in quote&&!quote.data_limit)}</Text>{"remaining_bytes" in quote&&<Text fontSize="sm">{String(formatBytes(quote.remaining_bytes))} از {String(formatBytes(quote.total_bytes))} باقی مانده؛ حجم و زمان تغییر نمی‌کند</Text>}</Box>}
        </>}
      </Stack></ModalBody>
      <ModalFooter gap={2}><Button variant="ghost" isDisabled={busy} onClick={onClose}>بستن</Button>{pending.isSuccess&&!pending.data&&<Button colorScheme="primary" isDisabled={!valid||busy} isLoading={busy} onClick={()=>mode==="renew"||quote?save.mutate():getQuote.mutate()}>{mode==="renew"?"تأیید تمدید":quote?"تأیید نهایی":"محاسبه هزینه"}</Button>}</ModalFooter>
    </ModalContent>
  </Modal>;
}
