import { Alert, AlertIcon, Box, Button, FormControl, FormLabel, HStack, Input, Modal, ModalBody, ModalCloseButton, ModalContent, ModalFooter, ModalHeader, ModalOverlay, Select, Stack, Text, useToast } from "@chakra-ui/react";
import { ArrowPathIcon } from "@heroicons/react/24/outline";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "react-query";
import { useDashboard } from "contexts/DashboardContext";
import { fetch } from "service/http";
import { AccessGroup, AccountSummary, AdminPolicy } from "types/Admin";
import { CreationErrorDetails } from "./RestrictionFollowup";
import { queryClient } from "utils/react-query";
import { formatBytes } from "utils/formatByte";

type AvailableUserPlan = { current_version_id:number; is_trial: boolean; id: number; name: string; data_limit: number; duration_days: number; price_toman: number; concurrent_user_limit: number | null };
const randomUsername = () => `u_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
export const usePlanCreation = ({ isOpen, onClose, ownerAdmin, billingMode, username }: { isOpen: boolean; onClose: () => void; ownerAdmin?: string; billingMode?: AdminPolicy["billing_mode"]; username: string }) => {
  const [planId, setPlanId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [waivePurchase, setWaivePurchase] = useState(false);
  const account = useQuery<AccountSummary>(["account-summary"], () => fetch("/account/summary"), { enabled: isOpen && !ownerAdmin });
  const quotaOnly = (ownerAdmin ? billingMode : account.data?.billing_mode) === "USER_CREDIT";
  const priced = (ownerAdmin ? billingMode : account.data?.billing_mode) === "ALLOCATED_TRAFFIC";
  const request = useRef<{ key: string; id: string } | null>(null);
  const toast = useToast();
  const groups = useQuery<AccessGroup[]>(["access-groups", "create", ownerAdmin || "self"], () => fetch("/access-groups", { query: { purpose:"create", ...(ownerAdmin?{owner_admin:ownerAdmin}:{}) } }), { enabled: isOpen,refetchOnMount:"always" });
  const plans = useQuery<AvailableUserPlan[]>(["available-user-plans", ownerAdmin || "self", groupId, "create"], () => fetch("/available-user-plans", { query: { ...(ownerAdmin ? { owner_admin: ownerAdmin } : {}), access_group_id: Number(groupId), operation: "create" } }), { enabled: isOpen && !!groupId });
  useEffect(() => { setPlanId(""); setGroupId(""); setWaivePurchase(false); request.current = null; create.reset(); }, [isOpen, ownerAdmin]);
  useEffect(() => { setPlanId(""); }, [groupId, ownerAdmin]);
  useEffect(() => { if (plans.data) setPlanId(v => plans.data!.some(i => String(i.id) === v) ? v : plans.data!.length === 1 ? String(plans.data![0].id) : ""); }, [plans.data, isOpen, ownerAdmin, groupId]);
  useEffect(() => { if (groups.data) setGroupId(v => groups.data!.some(i => String(i.id) === v) ? v : groups.data!.length === 1 ? String(groups.data![0].id) : ""); }, [groups.data, isOpen, ownerAdmin]);
  const create = useMutation(() => {
    const key = JSON.stringify([username.trim(), planId, groupId, ownerAdmin, waivePurchase]);
    if (request.current?.key !== key) request.current = { key, id: `create-${crypto.randomUUID()}` };
    const body = { username: username.trim(), plan_id: Number(planId), expected_version_id:plan?.current_version_id, expected_price_toman:plan?.price_toman, access_group_id: Number(groupId), status: "on_hold", idempotency_key: request.current.id };
    return ownerAdmin ? fetch("/users/from-plan", { method: "POST", body, query: { owner_admin: ownerAdmin, waive_purchase: priced && waivePurchase } }) : fetch("/users/from-plan", { method: "POST", body });
  }, {
    onSuccess: () => { useDashboard.getState().refetchUsers(); ["account-summary", "available-user-plans", "access-groups", "users-summary", "dashboard-overview-v2", "admin-management", "assignable-admins"].forEach(key => queryClient.invalidateQueries(key)); toast({ title: "کاربر ساخته شد", status: "success", duration: 2200 }); onClose(); },
  });
  const plan = plans.data?.find(i => i.id === Number(planId));
  const group = groups.data?.find(i => i.id === Number(groupId));
  const valid = /^[a-zA-Z0-9_]{3,32}$/.test(username.trim());
  const ready = Boolean(isOpen && plan && group && valid && !create.isLoading && !plans.isLoading && !groups.isLoading && !plans.isError && !groups.isError);
  return { remaining: account.data?.trial_quota, missingRates: account.data?.missing_usage_rates || [], planId, setPlanId, groupId, setGroupId, waivePurchase, setWaivePurchase, priced, quotaOnly, ownerAdmin, plans, groups, create, plan, ready, submit: () => { if (ready) create.mutate(); } };
};

export const PlanCreationFields = ({ state }: { state: ReturnType<typeof usePlanCreation> }) => {
  const { planId, setPlanId, groupId, setGroupId, waivePurchase, setWaivePurchase, priced, quotaOnly, ownerAdmin, plans, groups, create, plan } = state;
  return <Stack spacing={3}>
      {create.isError && <Alert status="error" alignItems="start"><AlertIcon/><Stack spacing={1}><Text fontWeight="600">ساخت کاربر انجام نشد</Text><CreationErrorDetails error={create.error}/></Stack></Alert>}
      {!!state.missingRates.length && <Alert status="warning"><AlertIcon />نرخ مصرف حجمی برای {state.missingRates.join("، ")} ثبت نشده است. از مالک بخواهید نرخ را تعیین کند.</Alert>}
      {(plans.isError || groups.isError) && <Alert status="error"><AlertIcon />دریافت گزینه‌ها انجام نشد.<Button size="sm" onClick={() => { plans.refetch(); groups.refetch(); }}>تلاش مجدد</Button></Alert>}
      <HStack align="start" flexWrap="wrap" spacing={0} gap={3}>
      <FormControl isRequired flex="1 1 12rem" minW={0}><FormLabel>گروه دسترسی</FormLabel><Select value={groupId} isDisabled={groups.isLoading || create.isLoading} onChange={e => { setPlanId(""); setGroupId(e.target.value); }}><option value="">{groups.isLoading ? "در حال دریافت…" : "انتخاب مسیر اتصال"}</option>{groups.data?.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></FormControl>
      {!groups.isLoading && !groups.isError && !groups.data?.length && <Alert status="warning" flex="1 0 100%"><AlertIcon />گروه دسترسی موجود نیست؛ ابتدا یک گروه مجاز تعریف کنید.</Alert>}
      <FormControl isRequired flex="1 1 13rem" minW={0}><FormLabel>پلن</FormLabel><Select value={planId} isDisabled={!groupId || plans.isLoading || create.isLoading} onChange={e => setPlanId(e.target.value)}><option value="">{!groupId ? "ابتدا گروه را انتخاب کنید" : plans.isLoading ? "در حال دریافت…" : "انتخاب پلن"}</option>{plans.data?.map(i => <option key={i.id} value={i.id}>{i.name}{priced || (!i.data_limit && !quotaOnly) ? ` · ${i.price_toman.toLocaleString("fa-IR")} تومان` : ""}</option>)}</Select></FormControl>
      {!!groupId && !plans.isLoading && !plans.isError && !plans.data?.length && <Text role="status" flex="1 0 100%">تعرفه قابل خرید برای این گروه وجود ندارد</Text>}
      {ownerAdmin && priced && <FormControl flex="1 1 9rem" minW={0}><FormLabel>حسابداری ساخت</FormLabel><Select value={waivePurchase ? "free" : "paid"} isDisabled={create.isLoading} onChange={e => setWaivePurchase(e.target.value === "free")}><option value="paid">طبق تعرفه</option><option value="free">رایگان</option></Select></FormControl>}
      </HStack>
      {plan?.is_trial && <Text fontSize="sm">تست رایگان از اولین اتصال · کسر یک سهم از سهمیه مشترک{!ownerAdmin && state.remaining != null ? " · مانده " + state.remaining.toLocaleString("fa-IR") : ""}</Text>}
      {plan && <Box role="status" p={3} bg="var(--panel-nested)" borderRadius="10px"><HStack justify="space-between" flexWrap="wrap"><Text>{plan.duration_days.toLocaleString("fa-IR")} روز · {plan.data_limit ? String(formatBytes(plan.data_limit)) : "حجم نامحدود · "+(plan.concurrent_user_limit??1).toLocaleString("fa-IR")+" کاربر همزمان"}</Text>{quotaOnly&&<Text>{(plan.duration_days*(plan.concurrent_user_limit??1)/30).toLocaleString("fa-IR")} اعتبار زمانی</Text>}{(priced || (!plan.data_limit && !quotaOnly)) && <Text fontWeight="500" sx={{fontVariantNumeric:"tabular-nums"}}>{(priced && waivePurchase ? 0 : plan.price_toman).toLocaleString("fa-IR")} تومان{!plan.data_limit && " · بدون هزینه مصرف"}</Text>}</HStack></Box>}
  </Stack>;
};

export const CreateUserFromPlan = ({ isOpen, onClose, ownerAdmin, billingMode, initialUsername }: { isOpen: boolean; onClose: () => void; ownerAdmin?: string; billingMode?: AdminPolicy["billing_mode"]; initialUsername?: string }) => {
  const [username, setUsername] = useState("");
  useEffect(() => { if (isOpen) setUsername(initialUsername || randomUsername()); }, [isOpen, ownerAdmin, initialUsername]);
  const state = usePlanCreation({ isOpen, onClose, ownerAdmin, billingMode, username });
  const { create } = state;
  return <Modal isOpen={isOpen} onClose={create.isLoading ? () => undefined : onClose} isCentered scrollBehavior="inside"><ModalOverlay /><ModalContent dir="rtl" mx={3} as="form" onSubmit={event => { event.preventDefault(); state.submit(); }}>
    <ModalHeader>ساخت از پلن{ownerAdmin ? ` · ${ownerAdmin}` : ""}{ownerAdmin && billingMode && <Text as="span" display="block" fontSize="xs" color="var(--panel-text-muted)" fontWeight="400">{({ USED_TRAFFIC: "مصرف واقعی", ALLOCATED_TRAFFIC: "حجم ساخته‌شده", USER_CREDIT: "اعتبار زمانی" } as Record<string, string>)[billingMode]}</Text>}</ModalHeader><ModalCloseButton aria-label="بستن ساخت کاربر" isDisabled={create.isLoading} />
    <ModalBody><Stack spacing={3}>
      <FormControl isRequired><FormLabel>نام کاربری</FormLabel><HStack><Input dir="ltr" autoComplete="off" maxLength={32} value={username} isDisabled={create.isLoading} onChange={e => setUsername(e.target.value)} /><Button type="button" minW="44px" variant="outline" aria-label="ساخت نام تصادفی" isDisabled={create.isLoading} onClick={() => setUsername(randomUsername())}><ArrowPathIcon width={16} /></Button></HStack></FormControl>
      <PlanCreationFields state={state} />
    </Stack></ModalBody><ModalFooter gap={2}><Button type="button" minH="44px" onClick={onClose} isDisabled={create.isLoading}>انصراف</Button><Button minH="44px" type="submit" colorScheme="primary" isLoading={create.isLoading} isDisabled={!state.ready}>ساخت کاربر</Button></ModalFooter>
  </ModalContent></Modal>;
};
