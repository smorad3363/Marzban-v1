import { FormSection } from "design-system/Console";
import {
  Alert, AlertIcon, Badge, Box, Button, Checkbox, Code,
  Flex, FormControl, FormHelperText, FormLabel, HStack, Input,
  Modal, ModalBody, ModalCloseButton, ModalContent, ModalFooter, ModalHeader, ModalOverlay,
  SimpleGrid, Skeleton, Stack, Switch, Tag, TagCloseButton, TagLabel, Text,
  useToast,
} from "@chakra-ui/react";

import { ChangeEvent, FC, FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "react-query";
import { fetch } from "service/http";
import {
  AccountSummary, AdminCapabilities, AdminPolicy, ManagedAdmin, ManagedAdminList, ManagedAdminPayload,
  AccessGroup,
} from "types/Admin";
import { localizedApiError } from "utils/apiError";
type BillingMode = NonNullable<AdminPolicy["billing_mode"]>;
type UserCreationMode = "FORM_ONLY" | "PLAN_ONLY" | "BOTH";

const billingLabels: Record<BillingMode, { title: string; help: string }> = {
  USED_TRAFFIC: { title: "بر اساس حجم مصرفی", help: "حجمی بر اساس مصرف واقعی و نامحدود با قیمت ثابت پلن محاسبه می‌شود." },
  ALLOCATED_TRAFFIC: { title: "بر اساس حجم ساخته‌شده", help: "هزینه ساخت و تمدید از کیف پول تومانی کسر می‌شود." },
  USER_CREDIT: { title: "اعتبار زمانی", help: "هر کاربر همزمان برای ۳۰ روز، یک اعتبار مصرف می‌کند." },
};

const canonicalOwnerBillingModes: BillingMode[] = [
  "USED_TRAFFIC",
  "ALLOCATED_TRAFFIC",
];

const accessPolicyOptions = [
  { key: "prevent_user_deletion", label: "admins.preventDelete", help: "admins.preventDeleteHelp" },
  { key: "prevent_user_reset", label: "admins.preventReset", help: "admins.preventResetHelp" },
] as const;

const emptyPolicy = (): AdminPolicy => ({
  billing_mode: "USED_TRAFFIC", total_traffic: null, expiry_date: null, access_group_ids: [],
  financial_limits_enabled: true, financial_freeze_percent: 10, financial_disable_percent: 20,
  money_billing_enabled: true, money_balance_toman: 0, used_traffic_price_per_gib_toman: null,
  user_limit: null, max_users: null, device_capacity_limit: null,
  admin_traffic_warning_percent: 80, sudo_traffic_warning_percent: 80,
  all_inbounds: true, allowed_inbounds: [], all_user_limits: true,
  allowed_user_limits: [], allowed_subscription_modes: [
    "limited_traffic_unlimited_devices", "unlimited_traffic_limited_devices",
    "limited_traffic_limited_devices",
  ],
  view_full_client_ip: true, max_user_duration_days: null,
  calculate_volume: "used_traffic", prevent_user_creation: false,
  prevent_user_deletion: false, prevent_user_reset: false,
  prevent_revoke_subscription: false, prevent_unlimited_traffic: false,
});

const emptyAdmin = (): ManagedAdminPayload => ({
  username: "", password: "", is_sudo: false, role: "ADMIN",
  telegram_id: null, phone: "", discord_webhook: null,
  policy: emptyPolicy(), plan_category_ids: [], can_create_admins: false,
  plan_prices: [], initial_money_credit_toman: 0,
  user_creation_mode: "PLAN_ONLY", can_manage_plans: false,
  can_delegate_admin_creation: false, can_create_allocated_children: true,
  admin_creation_limit: 0,
});

const Section = FormSection;

type Props = { isOpen: boolean; admin: ManagedAdmin | null; onClose: () => void };

export const AdminFormDrawer: FC<Props> = ({ isOpen, admin, onClose }) => {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();

  const usernameRef = useRef<HTMLInputElement>(null);
  const creditRequest = useRef<{ key: string; id: string } | null>(null);
  const saveInFlight = useRef(false);
  const [form, setForm] = useState<ManagedAdminPayload>(emptyAdmin());
  const [billingMode, setBillingMode] = useState<BillingMode | "">("");
  const [picked, setPicked] = useState<number[] | null>(null);
  const [newUserLimit, setNewUserLimit] = useState("");
  const [creditAmount, setCreditAmount] = useState("");
  const [creditReason, setCreditReason] = useState("");
  const [creditBalance, setCreditBalance] = useState<number | null>(null);
  const [trialAmount, setTrialAmount] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const trialRequest = useRef<{ key: string; id: string } | null>(null);
  const isEditing = Boolean(admin);

  const capabilitiesQuery = useQuery<AdminCapabilities, Error>(
    "admin-capabilities", () => fetch("/admin/capabilities"),
    { enabled: isOpen, staleTime: 15000 }
  );
  const accountQuery = useQuery<AccountSummary, Error>(
    "account-summary", () => fetch("/account/summary"),
    { enabled: isOpen, staleTime: 15000 }
  );
  const groupsQuery = useQuery<AccessGroup[], Error>(
    "access-groups", () => fetch("/access-groups"), { enabled: isOpen, staleTime: 15000 }
  );
  type Offer = { id:number; group_id:number; name:string; unlimited:boolean; missing_rate?:boolean; assigned:boolean };
  const offersQuery = useQuery<{offers: Offer[]; groups:number[]}, Error>(
    ["admin-sale-options",admin?.username || "new"],
    () => fetch("/admin-management/sale-options", {query:admin ? {target:admin.username} : {}}),
    { enabled:isOpen, refetchOnMount:"always", cacheTime:0 }
  );

  useEffect(() => {
    if (admin) {
      setForm({
        username: admin.username, password: "", is_sudo: admin.is_sudo,
        role: "ADMIN", telegram_id: admin.telegram_id, phone: admin.phone,
        discord_webhook: admin.discord_webhook, policy: { ...admin.policy, max_users:admin.time_limit_days!=null?admin.time_limit_days/30:admin.policy.max_users },
        plan_category_ids: admin.plan_category_ids ?? [], plan_prices: admin.plan_prices, initial_money_credit_toman: 0,
        user_creation_mode: admin.user_creation_mode,
        can_manage_plans: admin.can_manage_plans,
        can_create_admins: admin.can_create_admins,
        can_delegate_admin_creation: admin.can_delegate_admin_creation,
        can_create_allocated_children: admin.can_create_allocated_children,
        admin_creation_limit: admin.admin_creation_limit,
      });
      setBillingMode(admin.policy.billing_mode || "");
    } else {
      setForm(emptyAdmin());
      setBillingMode("");
    }
    setPicked(null); setNewUserLimit(""); setCreditAmount(""); setCreditReason("");
    setCreditBalance(admin?.policy.money_balance_toman ?? null);
    setTrialAmount(""); trialRequest.current = null;
    setSaveError(null);
  }, [admin, isOpen]);

  const mutation = useMutation<ManagedAdmin, Error, ManagedAdminPayload>((payload) => fetch(
    isEditing ? `/admin-management/${admin?.username}` : "/admin-management",
    { method: isEditing ? "PUT" : "POST", body: payload, timeout: 30000, retry: 0 }
  ), {
    onSuccess: (savedAdmin) => {
      if (isEditing) {
        queryClient.setQueriesData<ManagedAdminList | undefined>("admin-management", (current) => current ? ({
          ...current,
          admins: current.admins.map((item) => item.id === savedAdmin.id ? savedAdmin : item),
        }) : current);
      }
      queryClient.invalidateQueries("admin-management");
      queryClient.invalidateQueries("access-groups");
      queryClient.invalidateQueries("account-summary");
      queryClient.invalidateQueries("admin-capabilities");
      queryClient.invalidateQueries("available-user-plans");
      queryClient.invalidateQueries("access-group-admin-options");
      queryClient.invalidateQueries("admin-hierarchy-tree");
      queryClient.invalidateQueries("admin-capabilities");
      queryClient.invalidateQueries("account-summary");
      toast({ title: t(isEditing ? "admins.updated" : "admins.created"), status: "success", duration: 3000 });
      onClose();
    },
    onError: (error) => {
      const message = localizedApiError(error);
      setSaveError(message);
      toast({ title: t("admins.saveFailed"), description: message, status: "error", duration: 5000 });
    },
    onSettled: () => { saveInFlight.current = false; },
  });

  const creditMutation = useMutation<{ target_balance_toman: number }, Error, { operation: "grant" | "reclaim"; amount: number }>(
    ({ operation, amount }) => {
      const key = JSON.stringify([admin?.username, operation, amount, creditReason.trim()]);
      if (creditRequest.current?.key !== key) creditRequest.current = { key, id: `admin-money-${crypto.randomUUID()}` };
      return fetch(`/admin-management/${encodeURIComponent(admin?.username || "")}/money/${operation}`, {
      method: "POST",
      body: { amount_toman: amount, idempotency_key: creditRequest.current.id, note: creditReason.trim() || undefined },
      });
    }, {
      onSuccess: (result) => {
        creditRequest.current = null;
        setCreditBalance(result.target_balance_toman);
        setCreditAmount(""); setCreditReason("");
        queryClient.invalidateQueries("admin-management");
        queryClient.invalidateQueries("admin-hierarchy-tree");
        queryClient.invalidateQueries("account-summary");
        queryClient.invalidateQueries("admin-requests-alerts");
        toast({ title: "اعتبار به‌روزرسانی شد", status: "success", duration: 3000 });
      },
      onError: (error) => { toast({ title: "تغییر اعتبار انجام نشد", description: localizedApiError(error), status: "error", duration: 5000 }); },
    }
  );

  const trialMutation = useMutation<unknown, Error, "grant" | "reclaim" | "reset">(
    (operation) => {
      const key = JSON.stringify([admin?.username, operation, trialAmount]);
      if (trialRequest.current?.key !== key) trialRequest.current = { key, id: `trial-${crypto.randomUUID()}` };
      return fetch(`/admin-management/${encodeURIComponent(admin?.username || "")}/trial-quota/${operation}`, {
        method: "POST", body: { idempotency_key: trialRequest.current.id, ...(operation === "reset" ? {} : { amount: Number(trialAmount) }) },
      });
    }, {
      onSuccess: () => {
        trialRequest.current = null;
        setTrialAmount("");
        queryClient.invalidateQueries("admin-management");
        queryClient.invalidateQueries("admin-hierarchy-tree");
        queryClient.invalidateQueries("account-summary");
        toast({ title: "سهمیه تست به‌روزرسانی شد", status: "success" });
        onClose();
      },
      onError: (error) => { toast({ title: "تغییر سهمیه تست انجام نشد", description: localizedApiError(error), status: "error" }); },
    }
  );

  const setField = <K extends keyof ManagedAdminPayload>(key: K, value: ManagedAdminPayload[K]) => setForm((current) => ({ ...current, [key]: value }));
  const setPolicy = <K extends keyof AdminPolicy>(key: K, value: AdminPolicy[K]) => setForm((current) => ({ ...current, policy: { ...current.policy, [key]: value } }));
  const nullableNumber = (event: ChangeEvent<HTMLInputElement>) => event.target.value === "" ? null : Number(event.target.value);

  const selectBillingMode = (mode: BillingMode | "") => {
    setBillingMode(mode);
    setPicked(null);
    if (!mode) return;
    setForm((current) => ({
      ...current,
      initial_money_credit_toman: mode === "USER_CREDIT" ? 0 : current.initial_money_credit_toman,
      user_creation_mode: parentFormOnly ? "FORM_ONLY" : "PLAN_ONLY",
      can_manage_plans: false,
      can_create_allocated_children: mode === "USED_TRAFFIC" && current.can_create_allocated_children,
      policy: {
        ...current.policy, billing_mode: mode, prevent_user_reset: mode !== "USED_TRAFFIC",
        access_group_ids: [],
        all_inbounds: capabilitiesQuery.data?.all_inbounds ?? true,
        allowed_inbounds: capabilitiesQuery.data?.allowed_inbounds || [],
        all_user_limits: capabilitiesQuery.data?.all_user_limits ?? true,
        allowed_user_limits: capabilitiesQuery.data?.allowed_user_limits || [],
        calculate_volume: mode === "ALLOCATED_TRAFFIC" ? "created_traffic" : "used_traffic",
        total_traffic: null, max_users: null, device_capacity_limit: null,
        allowed_subscription_modes: mode === "USER_CREDIT" ? ["unlimited_traffic_limited_devices"] : emptyPolicy().allowed_subscription_modes,
      },
    }));
  };

  const mode = billingMode || form.policy.billing_mode || "USED_TRAFFIC";
  const normalizedCreationMode: UserCreationMode = form.user_creation_mode === "FREE_FORM"
    ? "FORM_ONLY"
    : form.user_creation_mode;
  const parentCreationMode = accountQuery.data?.user_creation_mode;
  const parentFormOnly = accountQuery.data?.role !== "OWNER" && (parentCreationMode === "FREE_FORM" || parentCreationMode === "FORM_ONLY");
  const bothAllowed = accountQuery.data?.role === "OWNER" || parentCreationMode === "BOTH";
  const allowedCreationModes: UserCreationMode[] = bothAllowed ? ["BOTH","PLAN_ONLY","FORM_ONLY"] : parentFormOnly ? ["FORM_ONLY"] : ["PLAN_ONLY"];
  const groups = groupsQuery.data || [];
  const selectedGroups = form.policy.access_group_ids ?? offersQuery.data?.groups ?? [];
  const usesPlans = normalizedCreationMode !== "FORM_ONLY";
  const offers = (offersQuery.data?.offers || []).filter(p => mode !== "USER_CREDIT" || p.unlimited);
  const chosen = picked ?? offers.filter(o => o.assigned).map(o => o.id);
  const saleIds = offers.filter(o => selectedGroups.includes(o.group_id) && chosen.includes(o.id)).map(o => o.id);
  const replaceSelection = isEditing && picked !== null;
  const toggleOffers = (ids:number[], enabled:boolean) =>
    setPicked(enabled ? [...new Set([...chosen,...ids])] : chosen.filter(id => !ids.includes(id)));
  const toggleGroup = (id:number, checked:boolean, ids:number[]) => {
    setPolicy("access_group_ids",checked ? [...selectedGroups,id] : selectedGroups.filter(i=>i!==id));
    if (usesPlans) toggleOffers(ids, checked);
  };
  const showWarning = (title: string) => { setSaveError(title); return false; };

  const remaining=capabilitiesQuery.data?.admin_creation_remaining;
  const requested=1+(form.can_create_admins?(form.admin_creation_limit??0):0);
  const oldDays=admin?.time_limit_days??(admin?.policy.max_users!=null?admin.policy.max_users*30:null);
  const days=Math.round(Number(form.policy.max_users)*30);
  const effectiveModes = isEditing || !capabilitiesQuery.data?.allowed_subscription_modes?.length
          ? form.policy.allowed_subscription_modes
          : form.policy.allowed_subscription_modes.filter(m=>capabilitiesQuery.data?.allowed_subscription_modes.includes(m));
  const validate = () => {
    if (!form.username.trim()) return showWarning("نام کاربری را وارد کنید");
    if (!isEditing && !form.password) return showWarning(t("admins.passwordRequired"));
    if (form.phone && !/^09\d{9}$/.test(form.phone)) return showWarning("شماره تلفن باید با فرمت 09xxxxxxxxx باشد");
    if (!isEditing && !billingMode) return showWarning("نوع حساب فرزند را انتخاب کنید");
    if(mode==="USER_CREDIT"&&!(isEditing&&oldDays==null&&form.policy.max_users==null)&&(form.policy.max_users==null||days<(isEditing&&oldDays!=null?0:1)||Math.abs(days-Number(form.policy.max_users)*30)>0.000001))return showWarning("اعتبار باید معادل تعداد روز کامل باشد؛ برای نمونه ۱٫۵ نفرماه برابر ۴۵ روز است");

    if(!isEditing&&remaining!=null&&(requested>remaining||(form.can_create_admins&&form.admin_creation_limit==null)))return showWarning("سهمیه ساخت یا واگذاری کافی نیست");
    if (!allowedCreationModes.includes(normalizedCreationMode)) return showWarning("روش ساخت کاربر با دسترسی والد سازگار نیست");
    if (replaceSelection && !groupsQuery.isSuccess) return showWarning("گروه‌ها هنوز بارگذاری نشده‌اند");
    if (replaceSelection && usesPlans && !offersQuery.isSuccess) return showWarning("پلن‌ها هنوز بارگذاری نشده‌اند");

    if (!isEditing && form.initial_money_credit_toman < 0) return showWarning("اعتبار اولیه نامعتبر است");
    if (!form.policy.all_inbounds && !form.policy.allowed_inbounds.length) return showWarning(t("admins.selectInboundRequired"));
    if (!form.policy.all_user_limits && !form.policy.allowed_user_limits.length) return showWarning(t("admins.selectUserLimitRequired"));
    if (!effectiveModes.length) return showWarning("نوع حساب انتخابی با اشتراک‌های مجاز مدیر بالادست سازگار نیست. نوع حساب را تغییر دهید یا دسترسی مدیر بالادست را بررسی کنید.");
    const {financial_freeze_percent: freeze = 10, financial_disable_percent: disable = 20} = form.policy;
    if (Number(disable) <= Number(freeze)) return showWarning("درصد بدهی قطع کاربران باید بیشتر از درصد بدهی فریز باشد. برای نمونه فریز ۱۰٪ و قطع ۲۰٪.");
    if (form.policy.access_group_ids?.length && (groupsQuery.isLoading || groupsQuery.isError)) return showWarning("دریافت گروه‌های دسترسی کامل نشده است");
    if (form.policy.access_group_ids?.some(id => {
      const group = groupsQuery.data?.find(item => item.id === id);
      return group && !form.policy.all_inbounds && !group.inbounds.every(tag => form.policy.allowed_inbounds.includes(tag));
    })) return showWarning("گروه دسترسی انتخاب‌شده خارج از محدوده اینباندهای ادمین است");
    return true;
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (saveInFlight.current) return;
    setSaveError(null);
    if (!validate()) return;
    const payload = {
      ...form,
      plan_prices: undefined,
      plan_category_ids: undefined,
      sale_plan_ids: replaceSelection && usesPlans ? saleIds : undefined,
      ...(mode==="USER_CREDIT"&&!isEditing?{initial_time_days:days}:{}),
      ...(mode==="USER_CREDIT"&&isEditing&&form.policy.max_users!=null&&days!==oldDays?{time_limit_days:days,expected_time_days:oldDays}:{}),
      role: "ADMIN" as const,
      user_creation_mode: normalizedCreationMode,
      can_manage_plans: form.can_manage_plans,
      phone: form.phone?.trim() || null,
      policy: {
        ...form.policy,
        access_group_ids: isEditing ? form.policy.access_group_ids : null,
        max_users: mode==="USER_CREDIT"?(admin?.policy.max_users??null):form.policy.max_users,
        allowed_subscription_modes: effectiveModes,

        money_billing_enabled: mode !== "USER_CREDIT",
      },
    };
    if (isEditing && !payload.password) delete payload.password;
    saveInFlight.current = true;
    mutation.mutate(payload);
  };

  const addUserLimit = () => {
    const value = Number(newUserLimit);
    if (!Number.isInteger(value) || value < 1) return;
    setPolicy("allowed_user_limits", [...new Set([...form.policy.allowed_user_limits, value])].sort((a, b) => a - b));
    setNewUserLimit("");
  };
  const parsedCreditAmount = Number(creditAmount);
  const creditAmountValid = Number.isInteger(parsedCreditAmount) && parsedCreditAmount > 0;
  const adjustCredit = (operation: "grant" | "reclaim") => {
    if (!creditAmountValid || !admin) return;
    if (operation === "reclaim" && !window.confirm(`اعتبار ${admin.username} کم شود؟`)) return;
    creditMutation.mutate({ operation, amount: parsedCreditAmount });
  };
  const displayedBalance = `${(creditBalance || 0).toLocaleString("fa-IR")} تومان`;
  const apiAllowedModes = capabilitiesQuery.data?.allowed_child_billing_modes || [];
  const visibleApiModes = apiAllowedModes.filter(item => canonicalOwnerBillingModes.includes(item) && !(parentFormOnly && item==="USER_CREDIT"));
  const allowedModes: BillingMode[] = visibleApiModes.length > 0
    ? visibleApiModes
    : accountQuery.data?.role === "OWNER"
      ? canonicalOwnerBillingModes
      : [];
  const hierarchyReady = capabilitiesQuery.data?.hierarchy_enabled !== false;
  return (
    <Modal isOpen={isOpen} onClose={() => { if (!mutation.isLoading) onClose(); }} closeOnOverlayClick={!mutation.isLoading} closeOnEsc={!mutation.isLoading} size={isEditing ? "3xl" : "2xl"} scrollBehavior="inside" initialFocusRef={usernameRef} isCentered>
      <ModalOverlay bg="var(--panel-overlay)" backdropFilter="blur(4px)" />
      <ModalContent as="form" sx={{"input[dir=ltr]":{textAlign:"end"},"label.chakra-form__label":{fontSize:"sm",mb:1},"summary":{cursor:"pointer",fontWeight:600,fontSize:"sm",py:2}}} onSubmit={submit} dir={i18n.dir()} mx={3} my={3} maxH="calc(100dvh - 24px)" overflow="hidden" bg="var(--panel-surface)" color="var(--panel-text)" borderWidth="1px" borderColor="var(--panel-border)" borderRadius="12px" boxShadow="elevated">
        <ModalHeader flexShrink={0} px={{ base: 4, md: 5 }} py={4} borderBottomWidth="1px" borderColor="var(--panel-border)">
          <ModalCloseButton isDisabled={mutation.isLoading} top={4} insetInlineStart={4} insetInlineEnd="auto" />
          <Box pe={12}><Text fontSize="lg" fontWeight="700">{t(isEditing ? "admins.editTitle" : "admins.createTitle")}</Text></Box>
        </ModalHeader>

        <ModalBody minH={0} px={{ base: 4, md: 5 }} py={4} overflowY="auto">
          {capabilitiesQuery.isLoading ? <Skeleton h="240px" borderRadius="12px" /> : capabilitiesQuery.isError ? <Alert status="error"><AlertIcon />مجوزهای حساب بارگذاری نشد.</Alert> : (
            <Stack spacing={3}>
              {!hierarchyReady && (
                <Alert status="warning" alignItems="flex-start" borderRadius="12px">
                  <AlertIcon mt={0.5} />
                  <Box>
                    <Text fontWeight="700">ساختار ادمین‌ها هنوز روی سرور فعال نشده است.</Text>
                    <Text mt={1} fontSize="sm">ابتدا روی سرور این دستور را اجرا کنید؛ سپس این فرم را دوباره باز کنید:</Text>
                    <Text mt={2}>مالک را از طریق خط فرمان سرور تعیین کنید.</Text>
                  </Box>
                </Alert>
              )}
              <Stack spacing={3}>
                <SimpleGrid columns={{ base: 1, md: isEditing ? 3 : 2 }} gap={3}>
                  <FormControl isRequired><FormLabel>{t("admins.username")}</FormLabel><Input ref={usernameRef} value={form.username} isDisabled={isEditing} maxLength={34} dir="ltr" autoComplete="username" onChange={(e) => setField("username", e.target.value)} /></FormControl>
                  <FormControl isRequired={!isEditing}><FormLabel>{t("admins.password")}</FormLabel><Input type="password" value={form.password || ""} dir="ltr" autoComplete="new-password" placeholder={isEditing ? t("admins.passwordKeep") : ""} onChange={(e) => setField("password", e.target.value)} /></FormControl>
                  {isEditing && <FormControl><FormLabel>شماره تلفن</FormLabel><Input type="tel" inputMode="numeric" autoComplete="tel" maxLength={11} placeholder="09xxxxxxxxx" value={form.phone || ""} onChange={(e) => setField("phone", e.target.value)} dir="ltr" /></FormControl>}
                </SimpleGrid>

                <Box borderTopWidth="1px" borderColor="var(--panel-border)" pt={3}>
                  <SimpleGrid columns={{base:1,md:2}} gap={3} alignItems="end">
                    <Box>
                      <Text fontWeight="600" fontSize="sm" mb={1}>نوع حساب</Text>
                      {isEditing ? <Text>{billingLabels[mode]?.title}</Text> :
                        <Flex gap={1} role="group" aria-label="نوع حساب">
                          {allowedModes.map(item => (
                            <Button key={item} type="button" flex="1" minW={0} px={1} fontSize="sm"
                              aria-pressed={billingMode===item} variant={billingMode===item?"solid":"outline"}
                              colorScheme={billingMode===item?"primary":"gray"} onClick={()=>selectBillingMode(item)}>
                              {item==="USED_TRAFFIC"?"حجم مصرفی":"حجم ساخته‌شده"}
                            </Button>
                          ))}
                          {!allowedModes.length && <Text role="alert">مجوز ساخت ادمین ندارید</Text>}
                        </Flex>}
                    </Box>
                    {!isEditing && <FormControl><FormLabel>اعتبار اولیه (تومان)</FormLabel><Input type="number" min={0} step={1} dir="ltr" value={form.initial_money_credit_toman} onChange={(e) => setField("initial_money_credit_toman", Math.max(0, Number(e.target.value || 0)))} /></FormControl>}
                  {mode === "USER_CREDIT" && <FormControl isRequired={!isEditing || admin?.policy.max_users != null}><FormLabel>اعتبار زمانی (نفرماه)</FormLabel><Input type="number" min={isEditing && admin?.policy.max_users != null ? 0 : 0.01} step="any" dir="ltr" value={form.policy.max_users ?? ""} onChange={(e) => setPolicy("max_users", nullableNumber(e))} /></FormControl>}
                  </SimpleGrid>

                  {isEditing && mode === "USER_CREDIT" && <Text fontSize="sm">مانده {((admin?.quota.time_remaining_days??0)/30).toLocaleString("fa-IR")} اعتبار · {admin?.quota.time_remaining_days??0} روز</Text>}
                  {isEditing && <Flex align="center" justify="space-between" gap={2} wrap="wrap" mt={2}>
                    <Text color="var(--panel-text-muted)" fontSize="sm">{billingMode && billingLabels[mode]?.help}</Text>
                    {isEditing && <Checkbox minH="36px" isChecked={normalizedCreationMode !== "PLAN_ONLY"}
                      isDisabled={!billingMode || !bothAllowed || parentFormOnly}
                      onChange={e=>setField("user_creation_mode",e.target.checked?"BOTH":"PLAN_ONLY")}>
                      اجازه ساخت از فرم آزاد
                    </Checkbox>}
                  </Flex>}
                </Box>
                {isEditing && billingMode && <Box borderTopWidth="1px" borderColor="var(--panel-border)" pt={3}>
                  <HStack justify="space-between" mb={2}>
                    <Text fontWeight="600" fontSize="sm">گروه‌های دسترسی{usesPlans && " و پلن‌ها"}</Text>
                    <Text fontSize="sm" color="var(--panel-text-muted)">{selectedGroups.length.toLocaleString("fa-IR")} گروه{usesPlans && " · "+saleIds.length.toLocaleString("fa-IR")+" پلن"}</Text>
                  </HStack>
                  {groupsQuery.isError || (usesPlans && offersQuery.isError) ?
                    <Button type="button" size="sm" onClick={()=>{groupsQuery.refetch();offersQuery.refetch()}}>تلاش دوباره برای دریافت دسترسی‌ها</Button> :
                    groupsQuery.isLoading || (usesPlans && offersQuery.isLoading) ? <Skeleton h="72px"/> :
                    groups.map(group=>{
                      const list = offers.filter(o=>o.group_id===group.id);
                      const ids = list.map(o=>o.id);
                      const checked = selectedGroups.includes(group.id);
                      const count = ids.filter(id=>saleIds.includes(id)).length;
                      if (!checked && !ids.length && (normalizedCreationMode==="PLAN_ONLY" || (mode !== "USED_TRAFFIC" && offersQuery.data?.offers.some(o=>o.group_id===group.id)))) return null;
                      return <Box key={group.id} borderBottomWidth="1px" borderColor="var(--panel-border)" py={1}>
                        <HStack justify="space-between" minH="36px">
                          <Checkbox isChecked={checked} onChange={e=>toggleGroup(group.id,e.target.checked,ids)}>
                            <bdi>{group.name}</bdi>
                          </Checkbox>
                          {usesPlans && (checked && ids.length>0 ?
                            <Checkbox size="sm" isChecked={count===ids.length} isIndeterminate={count>0 && count<ids.length}
                              onChange={e=>toggleOffers(ids,e.target.checked)}>همه ({ids.length.toLocaleString("fa-IR")})</Checkbox> :
                            <Text fontSize="sm" color="var(--panel-text-muted)">{ids.length ? ids.length.toLocaleString("fa-IR")+" پلن" : "بدون پلن سازگار"}</Text>)}
                        </HStack>
                        {checked && usesPlans && list.some(o=>o.missing_rate) &&
                          <Text fontSize="xs" color="var(--panel-text-muted)">نرخ مصرف این گروه ثبت نشده است. برای فروش پلن‌های حجمی، مالک باید نرخ هر گیگابایت را در تنظیمات گروه ثبت کند.</Text>}
                        {checked && usesPlans && !!ids.length && <SimpleGrid columns={{base:1,sm:2}} ps={5} pb={1} columnGap={3}>
                          {list.map(o=><Checkbox key={o.id} minH="34px" isChecked={chosen.includes(o.id)}
                            onChange={e=>toggleOffers([o.id],e.target.checked)}><Text fontSize="sm" dir="auto">{o.name}</Text></Checkbox>)}
                        </SimpleGrid>}
                      </Box>;
                    })}
                  {!groupsQuery.isLoading && !groupsQuery.isError && !groups.some(g=>normalizedCreationMode!=="PLAN_ONLY" || offers.some(o=>o.group_id===g.id)) && <Text fontSize="sm">گروه سازگار در دسترس نیست.</Text>}
                </Box>}
                {isEditing && (capabilitiesQuery.data?.can_delegate_admin_creation || form.can_create_admins) &&
                  <Box>

                    <Stack mt={2} spacing={2}><FormControl><FormLabel>سهمیه زیرمدیر (خالی یعنی نامحدود)</FormLabel><Input type="number" min={0} isDisabled={!capabilitiesQuery.data?.can_delegate_admin_creation} dir="ltr" value={form.admin_creation_limit ?? ""} onChange={(e) => { const limit = nullableNumber(e); setForm(current => ({...current, admin_creation_limit:limit, can_create_admins:limit!==0, can_delegate_admin_creation:limit!==0 && current.can_delegate_admin_creation})); }} /></FormControl><HStack className="console-option-row" gap={2}><Text fontSize="sm">اجازه واگذاری ساخت زیرمدیر</Text><Switch isChecked={form.can_delegate_admin_creation} isDisabled={!form.can_create_admins || !capabilitiesQuery.data?.can_delegate_admin_creation} onChange={(e) => setField("can_delegate_admin_creation", e.target.checked)} /></HStack>{mode === "USED_TRAFFIC" && capabilitiesQuery.data?.can_create_allocated_children && <HStack className="console-option-row" gap={2}><Text fontSize="sm">اجازه ساخت فرزند «حجم ساخته‌شده»</Text><Switch isChecked={form.can_create_allocated_children} onChange={(e) => setField("can_create_allocated_children", e.target.checked)} /></HStack>}</Stack>
                  </Box>}
              </Stack>
              {isEditing && <details><summary>تنظیمات پیشرفته</summary><Stack spacing={3}>

              {isEditing && admin?.parent_admin_id !== null && mode !== "USER_CREDIT" && (
                <Section title="تغییر سریع اعتبار" description={`اعتبار فعلی: ${displayedBalance}`}>
                  <Stack direction={{ base: "column", md: "row" }} align={{ md: "end" }} spacing={2}>
                    <FormControl maxW={{ md: "220px" }}><FormLabel>مقدار (تومان)</FormLabel><Input type="number" min={1} step={1} dir="ltr" value={creditAmount} onChange={(e) => setCreditAmount(e.target.value)} /></FormControl>
                    <FormControl flex="1"><FormLabel>یادداشت اختیاری</FormLabel><Input maxLength={512} value={creditReason} onChange={(e) => setCreditReason(e.target.value)} /></FormControl>
                    <Button type="button" colorScheme="primary" isDisabled={!creditAmountValid} isLoading={creditMutation.isLoading} onClick={() => adjustCredit("grant")}>افزایش</Button>
                    <Button type="button" variant="outline" colorScheme="orange" isDisabled={!creditAmountValid} isLoading={creditMutation.isLoading} onClick={() => adjustCredit("reclaim")}>کاهش</Button>
                  </Stack>
                </Section>
              )}

              {isEditing && (mode === "ALLOCATED_TRAFFIC" || mode === "USED_TRAFFIC") && (
                <Section title="مدیریت تست" description="هر تست یک سهم از سهمیه مشترک همه محصولات کم می‌کند. با تبدیل تست به سرویس پولی یک سهم برمی‌گردد.">
                  <Stack spacing={3}>
                    <Text>مانده: {admin?.trial_quota ?? 0} · سقف سهمیه: {admin?.trial_quota_limit ?? 0} · استفاده‌شده: {admin?.trials_used ?? 0}</Text>
                    {accountQuery.data?.role === "OWNER" && <HStack flexWrap="wrap">
                      <Input aria-label="تعداد سهمیه تست" type="number" min={1} step={1} dir="ltr" value={trialAmount} onChange={(e) => setTrialAmount(e.target.value)} maxW="160px" />
                      <Button type="button" isDisabled={!Number.isInteger(Number(trialAmount)) || Number(trialAmount) <= 0} isLoading={trialMutation.isLoading} onClick={() => trialMutation.mutate("grant")}>افزایش سهمیه تست</Button>
                      <Button type="button" isDisabled={!Number.isInteger(Number(trialAmount)) || Number(trialAmount) <= 0} isLoading={trialMutation.isLoading} onClick={() => trialMutation.mutate("reclaim")}>کاهش سهمیه تست</Button>
                    </HStack>}
                    <Button type="button" alignSelf="start" isDisabled={!admin?.trial_quota_limit} isLoading={trialMutation.isLoading} onClick={() => trialMutation.mutate("reset")}>بازنشانی سهمیه تست</Button>
                  </Stack>
                </Section>
              )}

              <Stack spacing={2}>
                <SimpleGrid columns={{ base: 1, md: 2 }} gap={3}>

                  {mode!=="USER_CREDIT" && <FormControl><FormLabel>هشدار مصرف کاربر (درصد)</FormLabel><Input type="number" min={1} max={100} dir="ltr" value={form.policy.admin_traffic_warning_percent} onChange={(e) => setPolicy("admin_traffic_warning_percent", Number(e.target.value))} /></FormControl>}
                  {mode !== "USER_CREDIT" && <FormControl><FormLabel>بدهی فریز (درصد آخرین شارژ)</FormLabel><Input type="number" min={1} max={1000} dir="ltr" value={form.policy.financial_freeze_percent ?? 10} onChange={(e) => setPolicy("financial_freeze_percent", Number(e.target.value))} /></FormControl>}
                  {mode !== "USER_CREDIT" && <FormControl><FormLabel>بدهی قطع کاربران (درصد آخرین شارژ)</FormLabel><Input type="number" min={1} max={1000} dir="ltr" value={form.policy.financial_disable_percent ?? 20} onChange={(e) => setPolicy("financial_disable_percent", Number(e.target.value))} /></FormControl>}

                </SimpleGrid>
              </Stack>

              {mode!=="ALLOCATED_TRAFFIC" && <Section title="تعداد کاربران همزمان در سرویس نامحدود"><Checkbox isChecked={form.policy.all_user_limits} onChange={(e) => setPolicy("all_user_limits", e.target.checked)}>بدون محدودیت انتخاب</Checkbox>{!form.policy.all_user_limits && <Stack mt={3}><HStack><Input type="number" min={1} dir="ltr" value={newUserLimit} onChange={(e) => setNewUserLimit(e.target.value)} /><Button type="button" onClick={addUserLimit}>افزودن</Button></HStack><Flex gap={2} wrap="wrap">{form.policy.allowed_user_limits.map((limit) => <Tag key={limit}><TagLabel>{limit}</TagLabel><TagCloseButton onClick={() => setPolicy("allowed_user_limits", form.policy.allowed_user_limits.filter((value) => value !== limit))} /></Tag>)}</Flex></Stack>}</Section>}

                  <Checkbox isChecked={!!form.policy.manual_refund_enabled} onChange={e=>setPolicy("manual_refund_enabled",e.target.checked)}>اجازه درخواست دستی بازگشت وجه</Checkbox>
                  <SimpleGrid columns={{ base: 1, md: 3 }} gap={2}>{accessPolicyOptions.map((item) => <HStack key={item.key} className="console-option-row" align="start" gap={2}><Box pe={2}><Text fontSize="sm">{t(item.label)}</Text><Text mt={1} fontSize="xs" color="var(--panel-text-muted)">{t(item.help)}</Text></Box><Switch flexShrink={0} isChecked={Boolean(form.policy[item.key])} onChange={(e) => setPolicy(item.key, e.target.checked as never)} /></HStack>)}</SimpleGrid>
              </Stack></details>}

            </Stack>
          )}
        </ModalBody>

        <ModalFooter display="block" flexShrink={0} px={{ base: 4, md: 5 }} py={3} borderTopWidth="1px" borderColor="var(--panel-border)" bg="var(--panel-surface)">
          {saveError && <Alert status="error" mb={3} borderRadius="10px"><AlertIcon /><Text fontSize="sm">{saveError}</Text></Alert>}
          <HStack spacing={2}>
            <Button type="button" variant="ghost" onClick={onClose} isDisabled={mutation.isLoading}>{t("cancel")}</Button>
            <Box flex={1} />
            <Button type="submit" colorScheme="primary" isLoading={mutation.isLoading} loadingText={isEditing ? "در حال ذخیره..." : "در حال ساخت..."} isDisabled={capabilitiesQuery.isLoading || capabilitiesQuery.isError || accountQuery.isLoading || accountQuery.isError || !hierarchyReady}>{t(isEditing ? "save" : "admins.create")}</Button>
          </HStack>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
};
