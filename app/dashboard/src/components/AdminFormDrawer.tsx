import { FormSection } from "design-system/Console";
import {
  Alert, AlertIcon, Badge, Box, Button, Checkbox, Code,
  Flex, FormControl, FormHelperText, FormLabel, HStack, Input,
  Modal, ModalBody, ModalCloseButton, ModalContent, ModalFooter, ModalHeader, ModalOverlay,
  SimpleGrid, Skeleton, Stack, Switch, Tag, TagCloseButton, TagLabel, Text,
  useToast,
} from "@chakra-ui/react";
import { useDashboard } from "contexts/DashboardContext";
import { ChangeEvent, FC, FormEvent, ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "react-query";
import { fetch } from "service/http";
import {
  AccountSummary, AdminCapabilities, AdminPolicy, ManagedAdmin, ManagedAdminList, ManagedAdminPayload,
  AccessGroup, PlanCategory, SubscriptionMode,
} from "types/Admin";
import { localizedApiError } from "utils/apiError";
type BillingMode = NonNullable<AdminPolicy["billing_mode"]>;
type UserCreationMode = "FORM_ONLY" | "PLAN_ONLY" | "BOTH";

const creationModeLabels: Record<UserCreationMode, { title: string; help: string }> = {
  FORM_ONLY: { title: "فقط فرم دلخواه", help: "ادمین فقط با فرم دستی و محدودیت‌های واگذارشده کاربر می‌سازد." },
  PLAN_ONLY: { title: "فقط پلن", help: "ادمین فقط از پلن‌های قابل استفاده در محدوده خودش کاربر می‌سازد." },
  BOTH: { title: "هر دو روش", help: "ادمین هم فرم دلخواه و هم پلن‌های مجاز را برای ساخت کاربر در اختیار دارد." },
};

const billingLabels: Record<BillingMode, { title: string; help: string }> = {
  USED_TRAFFIC: { title: "بر اساس حجم مصرفی", help: "اعتبار با مصرف واقعی کاربران این شاخه کم می‌شود." },
  ALLOCATED_TRAFFIC: { title: "بر اساس حجم ساخته‌شده", help: "اعتبار هنگام اختصاص حجم به کاربر کم می‌شود." },
  USER_CREDIT: { title: "سقف تعداد اکانت", help: "ساخت طبق پلن‌های مجاز، بدون نیاز به موجودی ریالی." },
};

const canonicalOwnerBillingModes: BillingMode[] = [
  "USED_TRAFFIC",
  "ALLOCATED_TRAFFIC",
  "USER_CREDIT",
];

const accessPolicyOptions = [
  { key: "prevent_user_deletion", label: "admins.preventDelete", help: "admins.preventDeleteHelp" },
  { key: "prevent_user_reset", label: "admins.preventReset", help: "admins.preventResetHelp" },
  { key: "prevent_unlimited_traffic", label: "admins.preventUnlimited", help: "admins.preventUnlimitedHelp" },
] as const;

const emptyPolicy = (): AdminPolicy => ({
  billing_mode: "USED_TRAFFIC", total_traffic: null, expiry_date: null, access_group_ids: [],
  financial_limits_enabled: true, financial_freeze_percent: 10, financial_disable_percent: 40,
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
  prevent_user_deletion: false, prevent_user_reset: true,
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
  const { inbounds } = useDashboard();
  const usernameRef = useRef<HTMLInputElement>(null);
  const creditRequest = useRef<{ key: string; id: string } | null>(null);
  const saveInFlight = useRef(false);
  const [form, setForm] = useState<ManagedAdminPayload>(emptyAdmin());
  const [billingMode, setBillingMode] = useState<BillingMode | "">("");
  const [inboundSearch, setInboundSearch] = useState("");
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
  const categoriesQuery = useQuery<PlanCategory[], Error>(
    "plan-categories", () => fetch("/plan-categories"),
    { enabled: isOpen, staleTime: 15000 }
  );
  useEffect(() => {
    if (admin) {
      setForm({
        username: admin.username, password: "", is_sudo: admin.is_sudo,
        role: "ADMIN", telegram_id: admin.telegram_id, phone: admin.phone,
        discord_webhook: admin.discord_webhook, policy: {
          ...admin.policy,
          view_full_client_ip: true,
          prevent_user_creation: false,
          prevent_revoke_subscription: false,
        },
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
    setInboundSearch(""); setNewUserLimit(""); setCreditAmount(""); setCreditReason("");
    setCreditBalance(admin?.policy.money_balance_toman ?? null);
    setTrialAmount(""); trialRequest.current = null;
    setSaveError(null);
  }, [admin, isOpen]);

  const availableInbounds = useMemo(() => [...inbounds.values()].flat().filter((item) =>
    item.tag.toLocaleLowerCase().includes(inboundSearch.trim().toLocaleLowerCase())
  ), [inbounds, inboundSearch]);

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
    if (!mode) return;
    setForm((current) => ({
      ...current,
      initial_money_credit_toman: mode === "USER_CREDIT" ? 0 : current.initial_money_credit_toman,
      user_creation_mode: mode === "USER_CREDIT"
        ? "PLAN_ONLY"
        : current.user_creation_mode === "FREE_FORM" ? "FORM_ONLY" : current.user_creation_mode,
      can_manage_plans: mode === "USED_TRAFFIC" ? false : current.can_manage_plans,
      can_create_allocated_children: mode === "USED_TRAFFIC" && current.can_create_allocated_children,
      policy: {
        ...current.policy, billing_mode: mode,
        calculate_volume: mode === "ALLOCATED_TRAFFIC" ? "created_traffic" : "used_traffic",
        total_traffic: null, max_users: null, device_capacity_limit: null,
      },
    }));
  };

  const mode = billingMode || form.policy.billing_mode || "USED_TRAFFIC";
  const normalizedCreationMode: UserCreationMode = form.user_creation_mode === "FREE_FORM"
    ? "FORM_ONLY"
    : form.user_creation_mode;
  const parentCreationMode = accountQuery.data?.user_creation_mode;
  const allowedCreationModes: UserCreationMode[] = mode === "USER_CREDIT"
    ? ["PLAN_ONLY"]
    : accountQuery.data?.role === "OWNER"
      ? ["FORM_ONLY", "PLAN_ONLY", "BOTH"]
      : parentCreationMode === "BOTH"
        ? ["FORM_ONLY", "PLAN_ONLY", "BOTH"]
        : parentCreationMode === "FREE_FORM" || parentCreationMode === "FORM_ONLY"
          ? ["FORM_ONLY"]
          : ["PLAN_ONLY"];

  const showWarning = (title: string) => { setSaveError(title); return false; };
  const validate = () => {
    if (!form.username.trim()) return showWarning("نام کاربری را وارد کنید");
    if (!isEditing && !form.password) return showWarning(t("admins.passwordRequired"));
    if (form.phone && !/^09\d{9}$/.test(form.phone)) return showWarning("شماره تلفن باید با فرمت 09xxxxxxxxx باشد");
    if (!isEditing && !billingMode) return showWarning("نوع حساب فرزند را انتخاب کنید");
    if (mode === "USER_CREDIT" && (!isEditing || form.policy.max_users !== admin?.policy.max_users) && (!Number.isInteger(form.policy.max_users) || Number(form.policy.max_users) < (isEditing && admin?.policy.max_users != null ? 0 : 1))) return showWarning("تعداد اکانت مجاز را وارد کنید");
    if (!allowedCreationModes.includes(normalizedCreationMode)) return showWarning("روش ساخت کاربر با دسترسی والد سازگار نیست");
    if (normalizedCreationMode !== "FORM_ONLY" && !form.plan_category_ids.length) return showWarning("حداقل یک دسته‌بندی پلن برای این روش ساخت کاربر انتخاب کنید");
    if (mode === "USED_TRAFFIC" && form.policy.used_traffic_price_per_gib_toman === null) return showWarning("قیمت خرید هر گیگ را وارد کنید");
    if (!isEditing && form.initial_money_credit_toman < 0) return showWarning("اعتبار اولیه نامعتبر است");
    if (!form.policy.all_inbounds && !form.policy.allowed_inbounds.length) return showWarning(t("admins.selectInboundRequired"));
    if (!form.policy.all_user_limits && !form.policy.allowed_user_limits.length) return showWarning(t("admins.selectUserLimitRequired"));
    if (!form.policy.allowed_subscription_modes.length) return showWarning(t("admins.selectSubscriptionModeRequired"));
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
      ...(isEditing && mode === "USER_CREDIT" && form.policy.max_users !== admin?.policy.max_users ? { account_limit: form.policy.max_users ?? undefined, expected_account_limit: admin?.policy.max_users ?? null } : {}),
      role: "ADMIN" as const,
      user_creation_mode: normalizedCreationMode,
      can_manage_plans: mode === "USED_TRAFFIC" ? false : form.can_manage_plans,
      phone: form.phone?.trim() || null,
      policy: {
        ...form.policy,
        view_full_client_ip: true,
        prevent_user_creation: false,
        prevent_revoke_subscription: false,
        money_billing_enabled: mode !== "USER_CREDIT",
      },
    };
    if (isEditing && !payload.password) delete payload.password;
    saveInFlight.current = true;
    mutation.mutate(payload);
  };

  const togglePlanCategory = (categoryId: number, checked: boolean) => setField(
    "plan_category_ids",
    checked
      ? [...new Set([...form.plan_category_ids, categoryId])].sort((a, b) => a - b)
      : form.plan_category_ids.filter((value) => value !== categoryId)
  );
  const toggleInbound = (tag: string, checked: boolean) => setPolicy("allowed_inbounds", (checked
    ? [...new Set([...form.policy.allowed_inbounds, tag])]
    : form.policy.allowed_inbounds.filter((value) => value !== tag)).sort());
  const addUserLimit = () => {
    const value = Number(newUserLimit);
    if (!Number.isInteger(value) || value < 1) return;
    setPolicy("allowed_user_limits", [...new Set([...form.policy.allowed_user_limits, value])].sort((a, b) => a - b));
    setNewUserLimit("");
  };
  const toggleSubscriptionMode = (mode: SubscriptionMode, checked: boolean) => setPolicy("allowed_subscription_modes", checked
    ? [...new Set([...form.policy.allowed_subscription_modes, mode])]
    : form.policy.allowed_subscription_modes.filter((value) => value !== mode));

  const parsedCreditAmount = Number(creditAmount);
  const creditAmountValid = Number.isInteger(parsedCreditAmount) && parsedCreditAmount > 0;
  const adjustCredit = (operation: "grant" | "reclaim") => {
    if (!creditAmountValid || !admin) return;
    if (operation === "reclaim" && !window.confirm(`اعتبار ${admin.username} کم شود؟`)) return;
    creditMutation.mutate({ operation, amount: parsedCreditAmount });
  };
  const displayedBalance = `${(creditBalance || 0).toLocaleString("fa-IR")} تومان`;
  const apiAllowedModes = capabilitiesQuery.data?.allowed_child_billing_modes || [];
  const visibleApiModes = apiAllowedModes.filter(item => canonicalOwnerBillingModes.includes(item));
  const allowedModes: BillingMode[] = visibleApiModes.length > 0
    ? visibleApiModes
    : accountQuery.data?.role === "OWNER"
      ? canonicalOwnerBillingModes
      : [];
  const hierarchyReady = capabilitiesQuery.data?.hierarchy_enabled !== false;
  const subscriptionModes: SubscriptionMode[] = [
    "limited_traffic_unlimited_devices", "unlimited_traffic_limited_devices",
    "limited_traffic_limited_devices", "unlimited_traffic_unlimited_devices",
  ];

  return (
    <Modal isOpen={isOpen} onClose={() => { if (!mutation.isLoading) onClose(); }} closeOnOverlayClick={!mutation.isLoading} closeOnEsc={!mutation.isLoading} size="5xl" scrollBehavior="inside" initialFocusRef={usernameRef} isCentered>
      <ModalOverlay bg="var(--panel-overlay)" backdropFilter="blur(4px)" />
      <ModalContent as="form" onSubmit={submit} dir={i18n.dir()} mx={3} my={3} maxH="calc(100dvh - 24px)" overflow="hidden" bg="var(--panel-surface)" color="var(--panel-text)" borderWidth="1px" borderColor="var(--panel-border)" borderRadius="12px" boxShadow="elevated">
        <ModalHeader flexShrink={0} px={{ base: 4, md: 5 }} py={4} borderBottomWidth="1px" borderColor="var(--panel-border)">
          <ModalCloseButton isDisabled={mutation.isLoading} top={4} insetInlineStart={4} insetInlineEnd="auto" />
          <Box pe={12}><Text fontSize="lg" fontWeight="700">{t(isEditing ? "admins.editTitle" : "admins.createTitle")}</Text><Text mt={1} color="var(--panel-text-muted)" fontSize="xs">فرم فشرده؛ همه تنظیمات اصلی و محدودیت‌های دسترسی یکجا.</Text></Box>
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
                    <Text mt={2}>Use command-line administration to promote an Owner.</Text>
                  </Box>
                </Alert>
              )}
              <Section title="تنظیمات مدیر" description="مشخصات، نوع حساب و دسترسی‌های اصلی را یکجا تنظیم کنید.">
                <SimpleGrid columns={{ base: 1, md: 3 }} gap={3}>
                  <FormControl isRequired><FormLabel>{t("admins.username")}</FormLabel><Input ref={usernameRef} value={form.username} isDisabled={isEditing} maxLength={34} dir="ltr" autoComplete="username" onChange={(e) => setField("username", e.target.value)} /></FormControl>
                  <FormControl isRequired={!isEditing}><FormLabel>{t("admins.password")}</FormLabel><Input type="password" value={form.password || ""} dir="ltr" autoComplete="new-password" placeholder={isEditing ? t("admins.passwordKeep") : ""} onChange={(e) => setField("password", e.target.value)} /></FormControl>
                  <FormControl><FormLabel>شماره تلفن</FormLabel><Input type="tel" inputMode="numeric" autoComplete="tel" maxLength={11} placeholder="09xxxxxxxxx" value={form.phone || ""} onChange={(e) => setField("phone", e.target.value)} dir="ltr" /></FormControl>
                </SimpleGrid>

                <Box mt={4} pt={4} borderTopWidth="1px" borderColor="var(--panel-border)">
                  <Text fontSize="sm" fontWeight="700">نوع حساب</Text>
                  {isEditing ? <Box><HStack mt={2}><Badge colorScheme="primary">{billingLabels[mode].title}</Badge><Text color="var(--panel-text-muted)" fontSize="xs">{billingLabels[mode].help}</Text></HStack>{mode === "USED_TRAFFIC" && <FormControl mt={3} isRequired maxW="360px"><FormLabel>قیمت خرید هر گیگ (تومان)</FormLabel><Input type="number" min={0} step={1} dir="ltr" value={form.policy.used_traffic_price_per_gib_toman ?? ""} onChange={(e) => setPolicy("used_traffic_price_per_gib_toman", nullableNumber(e))} /></FormControl>}</Box> : (
                    <SimpleGrid mt={2} columns={{ base: 1, md: Math.min(Math.max(allowedModes.length, 1), 3) }} gap={2}>
                      {allowedModes.map((item) => (
                        <Button key={item} type="button" minH="68px" h="auto" py={2.5} px={3} whiteSpace="normal" textAlign="start" justifyContent="flex-start" variant={billingMode === item ? "solid" : "outline"} colorScheme={billingMode === item ? "green" : "gray"} onClick={() => selectBillingMode(item)}>
                          <Box><Text fontWeight="700">{billingLabels[item].title}</Text><Text mt={1} fontSize="xs" fontWeight="400" opacity={0.78}>{billingLabels[item].help}</Text></Box>
                        </Button>
                      ))}
                    </SimpleGrid>
                  )}
                  {!isEditing && allowedModes.length === 0 && (
                    <Alert mt={2} status="warning" borderRadius="10px">
                      <AlertIcon />
                      <Text fontSize="sm">نوع حساب قابل ساخت از سرور دریافت نشد. دسترسی ساخت زیرمدیر یا وضعیت Owner را بررسی کنید.</Text>
                    </Alert>
                  )}
                  {!isEditing && billingMode && mode !== "USER_CREDIT" && <SimpleGrid mt={3} columns={{ base: 1, md: 2 }} gap={3}>
                    <FormControl><FormLabel>اعتبار اولیه (تومان)</FormLabel><Input type="number" min={0} step={1} dir="ltr" value={form.initial_money_credit_toman} onChange={(e) => setField("initial_money_credit_toman", Math.max(0, Number(e.target.value || 0)))} /><FormHelperText>از کیف پول والد به این مدیر منتقل می‌شود.</FormHelperText></FormControl>
                    {billingMode === "USED_TRAFFIC" && <FormControl isRequired><FormLabel>قیمت خرید هر گیگ (تومان)</FormLabel><Input type="number" min={0} step={1} dir="ltr" value={form.policy.used_traffic_price_per_gib_toman ?? ""} onChange={(e) => setPolicy("used_traffic_price_per_gib_toman", nullableNumber(e))} /><FormHelperText>قیمت فروش به زیرمدیر نباید از این کمتر باشد.</FormHelperText></FormControl>}
                  </SimpleGrid>}
                </Box>

                <Box mt={4} pt={4} borderTopWidth="1px" borderColor="var(--panel-border)">
                  <Text fontSize="sm" fontWeight="700">روش ساخت کاربر</Text>
                  <Text mt={1} color="var(--panel-text-muted)" fontSize="xs">مشخص کنید این ادمین با فرم دلخواه، پلن‌های مجاز یا هر دو روش بتواند کاربر بسازد.</Text>
                  <SimpleGrid mt={2} columns={{ base: 1, md: Math.min(Math.max(allowedCreationModes.length, 1), 3) }} gap={2}>
                    {allowedCreationModes.map((item) => (
                      <Button key={item} type="button" minH="66px" h="auto" py={2.5} px={3} whiteSpace="normal" textAlign="start" justifyContent="flex-start" variant={normalizedCreationMode === item ? "solid" : "outline"} colorScheme={normalizedCreationMode === item ? "primary" : "gray"} onClick={() => setField("user_creation_mode", item)}>
                        <Box><Text fontWeight="700">{creationModeLabels[item].title}</Text><Text mt={1} fontSize="xs" fontWeight="400" opacity={0.78}>{creationModeLabels[item].help}</Text></Box>
                      </Button>
                    ))}
                  </SimpleGrid>
                  {mode === "USER_CREDIT" && <Text mt={1} color="var(--panel-text-muted)" fontSize="xs">حساب «سقف اکانت» طبق قرارداد Backend همیشه فقط با پلن کار می‌کند.</Text>}
                </Box>

                <Box mt={4} pt={4} borderTopWidth="1px" borderColor="var(--panel-border)">
                  <HStack justify="space-between" align="center" flexWrap="wrap">
                    <Text fontSize="sm" fontWeight="700">گروه‌های دسترسی</Text>
                    {form.policy.access_group_ids != null && <Text fontSize="xs" color="var(--panel-text-muted)">{form.policy.access_group_ids.length.toLocaleString("fa-IR")} انتخاب شده</Text>}
                  </HStack>
                  <Checkbox mt={2} isChecked={form.policy.access_group_ids == null} onChange={(e) => setPolicy("access_group_ids", e.target.checked ? null : [])}>
                    ارث‌بری گروه‌های مجاز بالادست
                  </Checkbox>
                  {groupsQuery.isLoading ? <Skeleton mt={2} h="32px" /> : groupsQuery.isError ? <HStack mt={2}><Text color="red.400" fontSize="xs">دریافت گروه‌ها ناموفق بود.</Text><Button size="xs" variant="outline" type="button" onClick={() => groupsQuery.refetch()}>تلاش مجدد</Button></HStack> : form.policy.access_group_ids != null && (
                    <SimpleGrid mt={2} columns={{ base: 1, md: 2 }} gap={2}>
                      {(groupsQuery.data || []).map(group => {
                        const allowed = form.policy.all_inbounds || group.inbounds.every(tag => form.policy.allowed_inbounds.includes(tag));
                        const checked = Boolean(form.policy.access_group_ids?.includes(group.id));
                        return <Checkbox key={group.id} isDisabled={!allowed && !checked} isChecked={checked} onChange={(e) => setPolicy("access_group_ids", e.target.checked ? [...new Set([...(form.policy.access_group_ids || []), group.id])] : (form.policy.access_group_ids || []).filter(id => id !== group.id))}>{group.name}{!allowed && <Text as="span" color="var(--panel-text-muted)" fontSize="xs"> · خارج از محدوده شبکه</Text>}</Checkbox>;
                      })}
                      {!groupsQuery.data?.length && <Text fontSize="xs" color="var(--panel-text-muted)">گروه دسترسی موجود نیست.</Text>}
                    </SimpleGrid>
                  )}
                </Box>

                <Box mt={4} pt={4} borderTopWidth="1px" borderColor="var(--panel-border)">
                  <Text fontSize="sm" fontWeight="700">دسترسی پلن</Text>
                  <Text mt={1} color="var(--panel-text-muted)" fontSize="xs">دسته‌بندی‌هایی را انتخاب کنید که پلن‌هایشان برای این ادمین قابل مشاهده باشد. در حالت «فقط فرم دلخواه»، این دسترسی فقط فهرست پلن‌ها را فراهم می‌کند و اجازه ساخت کاربر از پلن را فعال نمی‌کند.</Text>
                    {categoriesQuery.isLoading ? <Skeleton mt={2} h="52px" borderRadius="10px" /> : categoriesQuery.isError ? (
                      <Alert mt={2} status="error" borderRadius="10px"><AlertIcon />دسته‌بندی‌های پلن بارگذاری نشد.</Alert>
                    ) : (
                      <SimpleGrid mt={2} columns={{ base: 1, md: 2 }} gap={2}>
                        {(categoriesQuery.data || []).map((category) => (
                          <Checkbox key={category.id} isChecked={form.plan_category_ids.includes(category.id)} onChange={(e) => togglePlanCategory(category.id, e.target.checked)}>
                            {category.name} · {category.plan_count} پلن
                          </Checkbox>
                        ))}
                      </SimpleGrid>
                    )}
                    {!categoriesQuery.isLoading && !categoriesQuery.isError && (categoriesQuery.data || []).length === 0 && (
                      <Alert mt={2} status="warning" borderRadius="10px"><AlertIcon />ابتدا در بخش پلن‌ها یک دسته‌بندی و پلن فعال بسازید.</Alert>
                    )}
                </Box>

                <SimpleGrid mt={4} pt={4} borderTopWidth="1px" borderColor="var(--panel-border)" columns={{ base: 1, lg: 2 }} gap={3}>
                  {mode !== "USED_TRAFFIC" && <HStack className="console-option-row" gap={2}><Box><Text fontSize="sm" fontWeight="700">اجازه مدیریت پلن</Text><Text color="var(--panel-text-muted)" fontSize="xs">ساخت و ویرایش پلن با مجوز والد.</Text></Box><Switch isChecked={form.can_manage_plans} isDisabled={!capabilitiesQuery.data?.can_delegate_plan_management} onChange={(e) => setField("can_manage_plans", e.target.checked)} /></HStack>}
                  <Box>
                    <HStack className="console-option-row" gap={2}><Box><Text fontSize="sm" fontWeight="700">اجازه ساخت زیرمدیر</Text><Text color="var(--panel-text-muted)" fontSize="xs">سهم باقی‌مانده: {capabilitiesQuery.data?.admin_creation_remaining ?? "نامحدود"}</Text></Box><Switch colorScheme="primary" isChecked={form.can_create_admins} isDisabled={!capabilitiesQuery.data?.can_delegate_admin_creation} onChange={(e) => setForm((current) => ({ ...current, can_create_admins: e.target.checked, can_delegate_admin_creation: e.target.checked ? current.can_delegate_admin_creation : false, admin_creation_limit: e.target.checked ? current.admin_creation_limit : 0 }))} /></HStack>
                    {form.can_create_admins && <Stack mt={2} spacing={2}><FormControl><FormLabel>تعداد مدیر قابل ساخت</FormLabel><Input type="number" min={0} dir="ltr" value={form.admin_creation_limit ?? ""} onChange={(e) => setField("admin_creation_limit", nullableNumber(e))} /></FormControl><HStack className="console-option-row" gap={2}><Text fontSize="sm">اجازه واگذاری ساخت زیرمدیر</Text><Switch isChecked={form.can_delegate_admin_creation} isDisabled={!capabilitiesQuery.data?.can_delegate_admin_creation} onChange={(e) => setField("can_delegate_admin_creation", e.target.checked)} /></HStack>{mode === "USED_TRAFFIC" && capabilitiesQuery.data?.can_create_allocated_children && <HStack className="console-option-row" gap={2}><Text fontSize="sm">اجازه ساخت فرزند «حجم ساخته‌شده»</Text><Switch isChecked={form.can_create_allocated_children} onChange={(e) => setField("can_create_allocated_children", e.target.checked)} /></HStack>}</Stack>}
                  </Box>
                </SimpleGrid>
              </Section>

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

              {(mode === "ALLOCATED_TRAFFIC" || mode === "USER_CREDIT") && (
                <Section title="مدیریت تست" description="هر ساخت یا تمدید تست یک سهمیه مصرف می‌کند. قیمت و مدت تست از پلن آزمایشی گرفته می‌شود.">
                  {isEditing ? <Stack spacing={3}>
                    <Text>مانده: {admin?.trial_quota ?? 0} · سقف سهمیه: {admin?.trial_quota_limit ?? 0} · استفاده‌شده: {admin?.trials_used ?? 0}</Text>
                    {accountQuery.data?.role === "OWNER" && <HStack flexWrap="wrap">
                      <Input aria-label="تعداد سهمیه تست" type="number" min={1} step={1} dir="ltr" value={trialAmount} onChange={(e) => setTrialAmount(e.target.value)} maxW="160px" />
                      <Button type="button" isDisabled={!Number.isInteger(Number(trialAmount)) || Number(trialAmount) <= 0} isLoading={trialMutation.isLoading} onClick={() => trialMutation.mutate("grant")}>افزایش سهمیه تست</Button>
                      <Button type="button" isDisabled={!Number.isInteger(Number(trialAmount)) || Number(trialAmount) <= 0} isLoading={trialMutation.isLoading} onClick={() => trialMutation.mutate("reclaim")}>کاهش سهمیه تست</Button>
                    </HStack>}
                    <Button type="button" alignSelf="start" isDisabled={!admin?.trial_quota_limit} isLoading={trialMutation.isLoading} onClick={() => trialMutation.mutate("reset")}>بازنشانی سهمیه تست</Button>
                  </Stack> : <Text fontSize="sm">بعد از ذخیره ادمین، سهمیه تست را از ویرایش همین ادمین تنظیم کنید.</Text>}
                </Section>
              )}

              <Section title="محدودیت‌های اختیاری" description="خالی‌گذاشتن سقف‌ها یعنی بدون سقف اضافی؛ تنظیم مدت مشخص برای خود اکانت همیشه الزامی است.">
                <SimpleGrid columns={{ base: 1, md: 2, xl: 4 }} gap={3}>
                  {mode === "USER_CREDIT" && <FormControl isRequired={!isEditing || admin?.policy.max_users != null}><FormLabel>حداکثر تعداد اکانت</FormLabel><Input type="number" min={isEditing && admin?.policy.max_users != null ? 0 : 1} step={1} dir="ltr" value={form.policy.max_users ?? ""} onChange={(e) => setPolicy("max_users", nullableNumber(e))} /></FormControl>}
                  {!isEditing && (mode === "ALLOCATED_TRAFFIC" || mode === "USED_TRAFFIC") && <FormControl><FormLabel>اعتبار اولیه حجم (گیگابایت)</FormLabel><Input type="number" min={0} step="any" dir="ltr" value={form.policy.total_traffic == null ? "" : form.policy.total_traffic / 1073741824} onChange={(e) => setPolicy("total_traffic", e.target.value === "" ? null : Math.round(Number(e.target.value) * 1073741824))} /></FormControl>}
                  {isEditing && mode === "USER_CREDIT" && <Text fontSize="sm">تعداد فعلی: {admin?.quota.current_users ?? 0} · مانده: {admin?.quota.remaining_user_slots ?? "نامحدود"}</Text>}{isEditing && mode !== "USER_CREDIT" && <Text fontSize="sm">تغییر اعتبار حجمی از بخش انتقال اعتبار انجام می‌شود.</Text>}
                  <FormControl><FormLabel>بیشترین مدت اشتراک (روز)</FormLabel><Input type="number" min={1} dir="ltr" value={form.policy.max_user_duration_days ?? ""} onChange={(e) => setPolicy("max_user_duration_days", nullableNumber(e))} /></FormControl>
                  <FormControl><FormLabel>هشدار مصرف کاربر (درصد)</FormLabel><Input type="number" min={1} max={100} dir="ltr" value={form.policy.admin_traffic_warning_percent} onChange={(e) => setPolicy("admin_traffic_warning_percent", Number(e.target.value))} /></FormControl>
                  {mode !== "USER_CREDIT" && <FormControl><FormLabel>بدهی فریز (درصد آخرین شارژ)</FormLabel><Input type="number" min={1} max={1000} dir="ltr" value={form.policy.financial_freeze_percent ?? 10} onChange={(e) => setPolicy("financial_freeze_percent", Number(e.target.value))} /></FormControl>}
                  {mode !== "USER_CREDIT" && <FormControl><FormLabel>بدهی قطع کاربران (درصد آخرین شارژ)</FormLabel><Input type="number" min={1} max={1000} dir="ltr" value={form.policy.financial_disable_percent ?? 40} onChange={(e) => setPolicy("financial_disable_percent", Number(e.target.value))} /></FormControl>}
                  <FormControl><FormLabel>تاریخ پایان مدیر</FormLabel><Input type="date" dir="ltr" value={form.policy.expiry_date || ""} onChange={(e) => setPolicy("expiry_date", e.target.value || null)} /></FormControl>
                  <FormControl><FormLabel>{t("admins.telegramId")}</FormLabel><Input type="number" value={form.telegram_id ?? ""} dir="ltr" onChange={(e) => setField("telegram_id", nullableNumber(e))} /></FormControl>
                </SimpleGrid>
              </Section>

              <Box p={{ base: 3, md: 4 }} bg="var(--panel-nested)" borderWidth="1px" borderColor="var(--panel-border)" borderRadius="12px">
                <Text as="h3" fontWeight="700" fontSize="sm">پلن‌ها و محدودیت دسترسی</Text>
                <Text color="var(--panel-text-muted)" fontSize="xs" mt={1}>این بخش همیشه باز است؛ ورودی، دستگاه و عملیات مجاز را تعیین می‌کند. قیمت هر پلن فقط داخل همان پلن تنظیم می‌شود.</Text>
                <Stack mt={4} spacing={3}>
                  <SimpleGrid columns={{ base: 1, lg: 2 }} gap={3}>
                    <Section title="ورودی‌های مجاز"><Checkbox isChecked={form.policy.all_inbounds} onChange={(e) => setPolicy("all_inbounds", e.target.checked)}>همه ورودی‌ها</Checkbox>{!form.policy.all_inbounds && <Stack mt={3}><Input value={inboundSearch} onChange={(e) => setInboundSearch(e.target.value)} placeholder="جست‌وجوی ورودی" /><Stack maxH="180px" overflowY="auto">{availableInbounds.map((item) => <Checkbox key={item.tag} minH="40px" isChecked={form.policy.allowed_inbounds.includes(item.tag)} onChange={(e) => toggleInbound(item.tag, e.target.checked)}><Text dir="ltr">{item.tag}</Text></Checkbox>)}</Stack></Stack>}</Section>
                    <Section title="تعداد دستگاه قابل انتخاب"><Checkbox isChecked={form.policy.all_user_limits} onChange={(e) => setPolicy("all_user_limits", e.target.checked)}>بدون محدودیت انتخاب</Checkbox>{!form.policy.all_user_limits && <Stack mt={3}><HStack><Input type="number" min={1} dir="ltr" value={newUserLimit} onChange={(e) => setNewUserLimit(e.target.value)} /><Button type="button" onClick={addUserLimit}>افزودن</Button></HStack><Flex gap={2} wrap="wrap">{form.policy.allowed_user_limits.map((limit) => <Tag key={limit}><TagLabel>{limit}</TagLabel><TagCloseButton onClick={() => setPolicy("allowed_user_limits", form.policy.allowed_user_limits.filter((value) => value !== limit))} /></Tag>)}</Flex></Stack>}</Section>
                  </SimpleGrid>
                  <Section title="نوع اشتراک‌های مجاز"><SimpleGrid columns={{ base: 1, md: 2 }} gap={2}>{subscriptionModes.map((item) => <Checkbox key={item} minH="42px" isChecked={form.policy.allowed_subscription_modes.includes(item)} onChange={(e) => toggleSubscriptionMode(item, e.target.checked)}>{t(`admins.subscriptionMode.${item}`)}</Checkbox>)}</SimpleGrid></Section>
                  <SimpleGrid columns={{ base: 1, md: 3 }} gap={2}>{accessPolicyOptions.map((item) => <HStack key={item.key} className="console-option-row" align="start" gap={2}><Box pe={2}><Text fontSize="sm">{t(item.label)}</Text><Text mt={1} fontSize="xs" color="var(--panel-text-muted)">{t(item.help)}</Text></Box><Switch flexShrink={0} isChecked={Boolean(form.policy[item.key])} onChange={(e) => setPolicy(item.key, e.target.checked as never)} /></HStack>)}</SimpleGrid>
                </Stack>
              </Box>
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
