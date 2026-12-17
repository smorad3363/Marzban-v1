import { Surface } from "design-system/Console";
import { Alert, AlertIcon, Badge, Box, Button, FormControl, FormLabel, HStack, Input, Select, Stack, Text, useToast } from "@chakra-ui/react";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "react-query";
import { fetch } from "service/http";
import { localizedApiError } from "utils/apiError";

type RequestItem = { id: number; username: string; account_admin_id: number; reviewer_admin_id: number; status: string; purchase_toman: number; refund_toman: number | null; used_bytes: number; quota_bytes: number; created_at: string; decision_note: string | null };
type VolumeRequest = { id: number; target_username: string; requester_admin_id: number; reviewer_admin_id: number; status: string; snapshot_used_traffic: number; requested_refund_amount: number; approved_refund_amount: number | null };
const gib = (n: number) => (n / 1073741824).toLocaleString("fa-IR", {maximumFractionDigits: 3}) + " گیگابایت";
type AlertItem = { id: number; admin_id: number; admin_username: string | null; kind: string; details?: { username?: string; percent?: number; balance_toman?: number }; created_at: string };
type Data = { actor_id: number; requests: RequestItem[]; alerts: AlertItem[] };
const labels: Record<string, string> = { incident_open: "هشدار جدید", incident_change: "تغییر وضعیت هشدار", incident_resolved: "رفع هشدار", low: "کمبود موجودی (۱۰٪ آخرین شارژ)", empty: "اتمام موجودی", frozen: "فریز مالی؛ ساخت و تمدید متوقف است", disabled: "قطع کاربران به دلیل بدهی", normal: "رفع محدودیت مالی", user_usage: "رسیدن کاربر به حد مصرف", account_suspended: "تعلیق حساب ادمین", account_disabled: "غیرفعال شدن حساب ادمین" };
const statuses: Record<string, string> = { PENDING: "در انتظار بررسی", APPROVED: "تأیید و حذف شد", REJECTED: "رد شد" };

export const RequestsAlerts = ({ showTitle = true, view = "all" }: { showTitle?: boolean; view?: "all" | "requests" | "alerts" }) => {
  const toast = useToast();
  const client = useQueryClient();
  const [filter, setFilter] = useState("");
  const [requestBefore, setRequestBefore] = useState<number | null>(null);
  const [alertBefore, setAlertBefore] = useState<number | null>(null);
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [notes, setNotes] = useState<Record<number, string>>({});
  const query = useQuery<Data, Error>(["admin-requests-alerts", requestBefore, alertBefore], () => fetch(`/admin-management/requests-alerts?${new URLSearchParams({ ...(requestBefore ? { request_before_id: String(requestBefore) } : {}), ...(alertBefore ? { alert_before_id: String(alertBefore) } : {}) })}`), { refetchInterval: 60000, refetchIntervalInBackground: false });
  const [volumeBefore, setVolumeBefore] = useState<number | null>(null);
  const keys = useRef<Record<string,string>>({});
  const volume = useQuery<VolumeRequest[], Error>(["allocated-refunds", filter, volumeBefore], () => fetch(`/admin-management/allocated-traffic-refunds?${new URLSearchParams({limit: "50", ...(filter ? {status: filter} : {}), ...(volumeBefore ? {before_id: String(volumeBefore)} : {})})}`), {enabled: view !== "alerts", refetchInterval: 60000});
  const account = useQuery<{role?: string}, Error>("account-summary", () => fetch("/account/summary"), {enabled: view !== "alerts"});
  const volumeDecision = useMutation(({id, action}: {id: number; action: "approve" | "reject" | "cancel"}) => {
    const k = `${id}:${action}`;
    const key = keys.current[k] || (keys.current[k] = crypto.randomUUID());
    return fetch(`/admin-management/allocated-traffic-refunds/${id}/${action}`, {method: "POST", body: {idempotency_key: key}});
  }, {onSuccess: () => { client.invalidateQueries("allocated-refunds"); client.invalidateQueries("account-summary"); client.invalidateQueries("admin-requests-alerts"); client.invalidateQueries("users"); toast({title: "تصمیم ثبت شد", status: "success"}); }, onError: (error) => { toast({title: "ثبت تصمیم انجام نشد", description: localizedApiError(error), status: "error"}); }});
  const decide = useMutation(({ item, approve }: { item: RequestItem; approve: boolean }) => fetch(`/admin-management/deletion-requests/${item.id}/decision`, { method: "POST", body: { approve, refund_toman: approve ? Number(amounts[item.id] ?? item.purchase_toman) : 0, note: notes[item.id]?.trim() || null } }), {
    onSuccess: () => { client.invalidateQueries("admin-requests-alerts"); client.invalidateQueries("admin-management"); client.invalidateQueries("account-summary"); client.invalidateQueries("users"); toast({ title: "تصمیم ثبت شد", status: "success" }); },
    onError: (error) => { toast({ title: "ثبت تصمیم انجام نشد", description: localizedApiError(error), status: "error" }); },
  });
  return <Surface p={{ base: 4, md: 5 }}>
    {showTitle && <Text as="h2" fontWeight="700">درخواست‌ها و هشدارها</Text>}
    {query.isError && <Alert status="error" mt={3}><AlertIcon />{localizedApiError(query.error)}<Button ms={2} onClick={() => query.refetch()}>تلاش مجدد</Button></Alert>}
    {query.isLoading && <Text role="status">در حال دریافت…</Text>}
    {view !== "alerts" && <>
    <Text fontSize="sm" mt={2}>بازگشت وجه سرویس مصرف‌شده فقط با درخواست و تأیید بالادست انجام می‌شود. بازگشت حجم مصرف‌نشده برای مصرف کمتر از یک گیگابایت خودکار است.</Text>

    <Select aria-label="وضعیت درخواست" my={3} value={filter} onChange={(e) => {setFilter(e.target.value); setVolumeBefore(null);}} maxW="240px"><option value="">تاریخچه همه درخواست‌ها</option><option value="PENDING">در انتظار بررسی</option><option value="APPROVED">تأییدشده</option><option value="REJECTED">ردشده</option></Select>
    <Stack spacing={3}>
      {query.data?.requests.filter((item) => !filter || item.status === filter).map((item) => <Box key={item.id} borderWidth="1px" borderColor="var(--panel-border)" borderRadius="12px" p={3}>
        <HStack justify="space-between" flexWrap="wrap"><Text dir="ltr">{item.username}</Text><Badge>{statuses[item.status] || item.status}</Badge></HStack>
        <Text fontSize="sm" mt={2}>مبلغ خرید: {item.purchase_toman.toLocaleString("fa-IR")} تومان · مصرف: {item.quota_bytes ? (item.used_bytes * 100 / item.quota_bytes).toFixed(2) + "٪" : `${item.used_bytes} بایت`}</Text>
        {item.status === "PENDING" && item.reviewer_admin_id === query.data?.actor_id ? <Stack mt={3}>
          <FormControl><FormLabel fontSize="sm">مبلغ بازگشت (تومان، حداکثر مبلغ خرید)</FormLabel><Input aria-label={`مبلغ بازگشت ${item.id}`} dir="ltr" inputMode="numeric" value={amounts[item.id] ?? String(item.purchase_toman)} onChange={(e) => setAmounts((old) => ({ ...old, [item.id]: e.target.value }))} /></FormControl>
          <Input aria-label={`توضیح تصمیم ${item.id}`} placeholder="توضیح تصمیم" value={notes[item.id] || ""} onChange={(e) => setNotes((old) => ({ ...old, [item.id]: e.target.value }))} />
          <HStack flexWrap="wrap" gap={2} spacing={0}><Button colorScheme="green" isLoading={decide.isLoading} isDisabled={!/^\d+$/.test(amounts[item.id] ?? String(item.purchase_toman)) || Number(amounts[item.id] ?? item.purchase_toman) > item.purchase_toman} onClick={() => decide.mutate({ item, approve: true })}>تأیید بازگشت و حذف</Button><Button isDisabled={decide.isLoading} onClick={() => decide.mutate({ item, approve: false })}>رد درخواست</Button></HStack>
        </Stack> : <Text mt={2} fontSize="sm">{item.refund_toman !== null ? `بازگشت: ${item.refund_toman.toLocaleString("fa-IR")} تومان` : "منتظر بررسی بالادستی"} {item.decision_note}</Text>}
      </Box>)}
      {query.isSuccess && query.data?.requests.filter(item => !filter || item.status === filter).length === 0 && <Text>درخواستی با این وضعیت وجود ندارد.</Text>}
    </Stack>
    <HStack mt={3} flexWrap="wrap" gap={2} spacing={0}><Button size="sm" onClick={() => setRequestBefore(null)} isDisabled={!requestBefore}>جدیدترین درخواست‌ها</Button><Button size="sm" isDisabled={query.data?.requests.length !== 100} onClick={() => setRequestBefore(query.data?.requests[query.data.requests.length - 1]?.id || null)}>درخواست‌های قدیمی‌تر</Button></HStack>
    <Text mt={5} fontWeight="bold">درخواست‌های بازگشت حجم</Text>
    {volume.isError && <Alert status="error"><AlertIcon />{localizedApiError(volume.error)}</Alert>}
    <Stack mt={2} spacing={3}>
      {volume.data?.map(item => <Box key={item.id} borderWidth="1px" borderRadius="12px" p={3}>
        <HStack justify="space-between"><Text dir="ltr">{item.target_username}</Text><Badge>{statuses[item.status] || (item.status === "CANCELLED" ? "لغو شد" : item.status)}</Badge></HStack>
        <Text fontSize="sm">مصرف: {gib(item.snapshot_used_traffic)} · درخواست: {gib(item.requested_refund_amount)}</Text>
        {item.approved_refund_amount != null && <Text fontSize="sm">تأییدشده: {gib(item.approved_refund_amount)}</Text>}
        {item.status === "PENDING" && <HStack mt={3} flexWrap="wrap">
          {(account.data?.role === "OWNER" || (item.reviewer_admin_id === query.data?.actor_id && item.requester_admin_id !== query.data?.actor_id)) && <>
            <Button size="sm" colorScheme="green" isDisabled={volumeDecision.isLoading} onClick={() => volumeDecision.mutate({id:item.id, action:"approve"})}>تأیید و حذف</Button>
            <Button size="sm" isDisabled={volumeDecision.isLoading} onClick={() => volumeDecision.mutate({id:item.id, action:"reject"})}>رد</Button>
          </>}
          {(account.data?.role === "OWNER" || item.requester_admin_id === query.data?.actor_id) && <Button size="sm" isDisabled={volumeDecision.isLoading} onClick={() => volumeDecision.mutate({id:item.id, action:"cancel"})}>لغو درخواست</Button>}
        </HStack>}
      </Box>)}
      {volume.isSuccess && !volume.data?.length && <Text>درخواست بازگشت حجمی ثبت نشده است.</Text>}
    </Stack>
    <HStack mt={3}><Button size="sm" isDisabled={!volumeBefore} onClick={() => setVolumeBefore(null)}>جدیدترین</Button><Button size="sm" isDisabled={volume.data?.length !== 50} onClick={() => setVolumeBefore(volume.data?.[49]?.id || null)}>قدیمی‌تر</Button></HStack>
    </>}
    {view !== "requests" && <>
    {query.isSuccess && query.data?.alerts.length === 0 && <Text py={4}>هشداری ثبت نشده است.</Text>}
    <Stack mt={4} spacing={2}>{query.data?.alerts.map((item) => <Box key={item.id} borderWidth="1px" borderColor="var(--panel-border)" borderRadius="10px" p={3}><Text fontSize="sm">{labels[item.kind] || item.kind} · ادمین {item.admin_username || "حذف‌شده"} {item.details?.username} {item.details?.percent ? `${item.details.percent}٪` : ""}</Text><Text fontSize="xs" color="var(--panel-text-muted)">{new Date(item.created_at + (item.created_at.endsWith("Z") ? "" : "Z")).toLocaleString("fa-IR")}</Text></Box>)}</Stack>
    <HStack mt={3} flexWrap="wrap" gap={2} spacing={0}><Button size="sm" onClick={() => setAlertBefore(null)} isDisabled={!alertBefore}>جدیدترین هشدارها</Button><Button size="sm" isDisabled={query.data?.alerts.length !== 100} onClick={() => setAlertBefore(query.data?.alerts[query.data.alerts.length - 1]?.id || null)}>هشدارهای قدیمی‌تر</Button></HStack>
    </>}
  </Surface>;
};
