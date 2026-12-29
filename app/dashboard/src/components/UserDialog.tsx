import { canCreateForm, canCreatePlan } from "./salesAccess";
import {
  Alert,
  AlertIcon,
  Box,
  Button,
  Flex,
  FormControl,
  FormErrorMessage,
  FormHelperText,
  FormLabel,
  Grid,
  GridItem,
  HStack,
  IconButton,
  Input as ChakraInput,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  Tooltip,
  VStack,
  chakra,
  useColorMode,
  useToast,
} from "@chakra-ui/react";
import {
  ChartPieIcon,
  PencilIcon,
  UserPlusIcon,
} from "@heroicons/react/24/outline";
import { zodResolver } from "@hookform/resolvers/zod";
import { resetStrategy } from "constants/UserSettings";
import { FilterUsageType, useDashboard } from "contexts/DashboardContext";
import dayjs from "dayjs";
import useGetUser from "hooks/useGetUser";
import { localizedApiError } from "utils/apiError";
import { CreationErrorDetails } from "./RestrictionFollowup";
import { FC, useEffect, useState } from "react";
import ReactApexChart from "react-apexcharts";
import ReactDatePicker from "react-datepicker";
import { Controller, FormProvider, useForm, useWatch } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "react-query";
import { fetch } from "service/http";
import { AccessGroup, AccountSummary, AdminCapabilities, ManagedAdmin, ManagedAdminList, SubscriptionMode } from "types/Admin";
import {
  ProxyKeys,
  ProxyType,
  User,
  UserCreate,
  UserInbounds,
} from "types/User";
import { relativeExpiryDate } from "utils/dateFormatter";
import { z } from "zod";
import { DeleteIcon } from "./DeleteUserModal";
import { Icon } from "./Icon";
import { Input } from "./Input";
import { RadioGroup } from "./RadioGroup";
import { PlanCreationFields, usePlanCreation } from "./CreateUserFromPlan";
import { UsageFilter, createUsageConfig } from "./UsageFilter";
import { ReloadIcon } from "./Filters";
import classNames from "classnames";

const AddUserIcon = chakra(UserPlusIcon, {
  baseStyle: {
    w: 5,
    h: 5,
  },
});

const EditUserIcon = chakra(PencilIcon, {
  baseStyle: {
    w: 5,
    h: 5,
  },
});

const UserUsageIcon = chakra(ChartPieIcon, {
  baseStyle: {
    w: 5,
    h: 5,
  },
});


export type UserDialogProps = {};

export type FormType = Pick<UserCreate, keyof UserCreate> & {
  selected_proxies: ProxyKeys;
  concurrent_user_limit: number | null;
  owner_admin: string;
};

const formatUser = (user: User): FormType => {
  return {
    ...user,
    data_limit: user.data_limit
      ? Number((user.data_limit / 1073741824).toFixed(5))
      : user.data_limit,
    on_hold_expire_duration: user.on_hold_expire_duration
      ? Number(user.on_hold_expire_duration / (24 * 60 * 60))
      : user.on_hold_expire_duration,
    selected_proxies: Object.keys(user.proxies) as ProxyKeys,
    concurrent_user_limit: user.concurrent_user_limit ?? null,
    owner_admin: user.admin?.username || "",
  };
};
const getDefaultValues = (): FormType => {
  const defaultInbounds = Object.fromEntries(useDashboard.getState().inbounds);
  const inbounds: UserInbounds = {};
  for (const key in defaultInbounds) {
    inbounds[key] = defaultInbounds[key].map((i) => i.tag);
  }
  return {
    selected_proxies: Object.keys(defaultInbounds) as ProxyKeys,
    data_limit: null,
    expire: null,
    username: "",
    data_limit_reset_strategy: "no_reset",
    status: "active",
    on_hold_expire_duration: null,
    note: "",
    concurrent_user_limit: null,
    owner_admin: "",
    access_group_id: null,
    inbounds,
    proxies: {
      vless: { id: "", flow: "" },
      vmess: { id: "" },
      trojan: { password: "" },
      shadowsocks: { password: "", method: "2022-blake3-aes-256-gcm" },
    },
  };
};

const mergeProxies = (
  proxyKeys: ProxyKeys,
  proxyType: ProxyType | undefined
): ProxyType => {
  const proxies: ProxyType = proxyKeys.reduce(
    (ac, a) => ({ ...ac, [a]: {} }),
    {}
  );
  if (!proxyType) return proxies;
  proxyKeys.forEach((proxy) => {
    if (proxyType[proxy]) {
      proxies[proxy] = proxyType[proxy];
    }
  });
  return proxies;
};

const baseSchema = {
  username: z.string().min(1, { message: "Required" }),
  selected_proxies: z.array(z.string()).refine((value) => value.length > 0, {
    message: "userDialog.selectOneProtocol",
  }),
  note: z.string().nullable(),
  proxies: z
    .record(z.string(), z.record(z.string(), z.any()))
    .transform((ins) => {
      const deleteIfEmpty = (obj: any, key: string) => {
        if (obj && obj[key] === "") {
          delete obj[key];
        }
      };
      deleteIfEmpty(ins.vmess, "id");
      deleteIfEmpty(ins.vless, "id");
      deleteIfEmpty(ins.trojan, "password");
      deleteIfEmpty(ins.shadowsocks, "password");
      deleteIfEmpty(ins.shadowsocks, "method");
      return ins;
    }),
  data_limit: z
    .string()
    .min(0)
    .or(z.number())
    .nullable()
    .transform((str) => {
      if (str) return Number((parseFloat(String(str)) * 1073741824).toFixed(5));
      return 0;
    }),
  expire: z.number().nullable(),
  data_limit_reset_strategy: z.string(),
  concurrent_user_limit: z.preprocess(
    (value) => value === "" || value === null ? null : Number(value),
    z.number().int().min(1).nullable()
  ),
  owner_admin: z.string(),
  access_group_id: z.preprocess(
    (value) => value === "" || value === null || value === undefined ? null : Number(value),
    z.number().int().positive().nullable()
  ),
  inbounds: z.record(z.string(), z.array(z.string())).transform((ins) => {
    Object.keys(ins).forEach((protocol) => {
      if (Array.isArray(ins[protocol]) && !ins[protocol]?.length)
        delete ins[protocol];
    });
    return ins;
  }),
};

const schema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("active"),
    ...baseSchema,
  }),
  z.object({
    status: z.literal("disabled"),
    ...baseSchema,
  }),
  z.object({
    status: z.literal("limited"),
    ...baseSchema,
  }),
  z.object({
    status: z.literal("expired"),
    ...baseSchema,
  }),
  z.object({
    status: z.literal("on_hold"),
    on_hold_expire_duration: z.preprocess(
      (value) => value === "" || value == null ? null : Number(value),
      z.number().min(0.1, "Required").nullable().transform(d => d === null ? null : d * 86400)
    ),
    ...baseSchema,
  }),
]);

const fetchAssignableAdmins = async (): Promise<ManagedAdmin[]> => {
  const admins: ManagedAdmin[] = [];
  let offset = 0;
  let total = 0;

  do {
    const page = await fetch<ManagedAdminList>(
      `/admin-management?offset=${offset}&limit=100`
    );
    admins.push(...page.admins);
    total = page.total;
    if (page.admins.length === 0) break;
    offset += page.admins.length;
  } while (offset < total);

  return admins;
};

const unrestrictedCapabilities: AdminCapabilities = {
  hierarchy_enabled: false,
  all_inbounds: true,
  allowed_inbounds: [],
  all_user_limits: true,
  allowed_user_limits: [],
  allowed_subscription_modes: [
    "limited_traffic_unlimited_devices",
    "unlimited_traffic_limited_devices",
    "limited_traffic_limited_devices",
    "unlimited_traffic_unlimited_devices",
  ],
  allowed_form_duration_days: [],
  view_full_client_ip: true,
  capacity_used: 0,
  capacity_limit: null,
  capacity_remaining: null,
  quota: {
    current_users: 0,
    lifetime_consumed_traffic: 0,
    lifetime_created_traffic: 0,
    max_users: null,
    remaining_user_slots: null,
    credit_limit: null,
    credit_used: 0,
    credit_remaining: null,
    credit_usage_percent: null,
    credit_calculation_mode: "used_traffic",
    operation_allowance_remaining: null,
    admin_warning_percent: 80,
    sudo_warning_percent: 80,
    admin_warning_active: false,
    sudo_warning_active: false,
  },
  can_manage_admins: false,
  can_create_admins: false,
  can_delegate_admin_creation: false,
  can_create_allocated_children: false,
  admin_creation_limit: 0,
  admin_creations_used: 0,
  delegated_admin_creation_limit: 0,
  admin_creation_remaining: 0,
  allowed_child_roles: [],
  allowed_child_billing_modes: [],
  allowed_child_user_creation_modes: [],
  can_delegate_plan_management: false,
};

export const UserDialog: FC<UserDialogProps> = () => {
  const {
    editingUser,
    isCreatingNewUser,
    onCreateUser,
    editUser,
    fetchUserUsage,
    onEditingUser,
    createUser,
    onDeletingUser,
  } = useDashboard();
  const isEditing = !!editingUser;
  const isOpen = isCreatingNewUser || isEditing;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { userData } = useGetUser();

  const { colorMode } = useColorMode();

  const [usageVisible, setUsageVisible] = useState(false);
  const [restrictedDurationDays, setRestrictedDurationDays] = useState("");
  const [waivePurchase, setWaivePurchase] = useState(false);
  const [choosePlan, setChoosePlan] = useState(false);
  const handleUsageToggle = () => {
    setUsageVisible((current) => !current);
  };

  const form = useForm<FormType>({
    defaultValues: getDefaultValues(),
    resolver: zodResolver(schema),
  });

  const adminsQuery = useQuery<ManagedAdmin[], Error>(
    ["assignable-admins"],
    fetchAssignableAdmins,
    { enabled: isOpen && userData.is_sudo, staleTime: 30000 }
  );
  const capabilitiesQuery = useQuery<AdminCapabilities, Error>(
    ["admin-capabilities"],
    () => fetch("/admin/capabilities"),
    { enabled: isOpen, staleTime: 30000 }
  );
  const accountQuery = useQuery<AccountSummary, Error>(
    ["account-summary"],
    () => fetch("/account/summary"),
    { enabled: isOpen, staleTime: 0, refetchOnMount:"always" }
  );
  const isOwner = userData.role === "OWNER" || userData.is_sudo;
  const formModeAllowed = isOwner || canCreateForm(accountQuery.data);
  const customCreateAllowed = isEditing || formModeAllowed;
  const planOnlyEditLocked = Boolean(
    isEditing
    && !userData.is_sudo
    && userData.role !== "OWNER"
    && (accountQuery.data?.user_creation_mode === "PLAN_ONLY" || accountQuery.data?.billing_mode === "USER_CREDIT")
  );
  const restrictedCreate = !isEditing && !isOwner && formModeAllowed && (
    accountQuery.data?.billing_mode === "USER_CREDIT" || accountQuery.data?.billing_mode === "USED_TRAFFIC" ||
    accountQuery.data?.billing_mode === "ALLOCATED_TRAFFIC"
  );

  useEffect(
    () =>
      useDashboard.subscribe(
        (state) => state.inbounds,
        () => {
          form.reset(getDefaultValues());
        }
      ),
    []
  );

  const [dataLimit, userStatus, ownerAdmin, concurrentUserLimit, requestedUsername, expiryValue, holdDays] = useWatch({
    control: form.control,
    name: ["data_limit", "status", "owner_admin", "concurrent_user_limit", "username", "expire", "on_hold_expire_duration"],
  });
  const selectedOwner = adminsQuery.data?.find(
    (admin) => admin.username === ownerAdmin
  );
  const billingLabels: Record<string, string> = { USED_TRAFFIC: "مصرف واقعی", ALLOCATED_TRAFFIC: "حجم ساخته‌شده", USER_CREDIT: "اعتبار زمانی" };
  const targetPlanOnly = Boolean(!isEditing && selectedOwner && !canCreateForm(selectedOwner));
  const targetCanUsePlan = Boolean(!isEditing && selectedOwner && canCreatePlan(selectedOwner));
  const planMode = targetPlanOnly || (targetCanUsePlan && choosePlan);
  useEffect(() => { setChoosePlan(false); }, [ownerAdmin, isOpen]);
  const planCreation = usePlanCreation({ isOpen: isOpen && planMode, ownerAdmin: selectedOwner?.username, billingMode: selectedOwner?.policy.billing_mode, username: requestedUsername || "", onClose: () => onClose() });

  const selectedBillingLabel = selectedOwner ? billingLabels[selectedOwner.policy.billing_mode || ""] : (!isOwner ? billingLabels[accountQuery.data?.billing_mode || ""] : undefined);
  useEffect(() => { setWaivePurchase(false); }, [ownerAdmin]);
  const commercialForm = !isEditing && !planMode && (restrictedCreate || !!selectedOwner && selectedOwner.role!=="OWNER");
  const formBilling = selectedOwner?.policy.billing_mode ?? accountQuery.data?.billing_mode;
  const accessGroupsQuery = useQuery<AccessGroup[], Error>(
    ["access-groups",commercialForm?"form":"all", selectedOwner?.username || "self"],
    () => fetch("/access-groups",{query:{purpose:commercialForm?"form":"all",...(commercialForm&&selectedOwner?{owner_admin:selectedOwner.username}:{})}}),
    { enabled: isOpen && !planMode, refetchOnMount:"always" }
  );
  const [unlimitedChoice,setUnlimitedChoice] = useState(false);
  const selectedGroup = useWatch({control:form.control,name:"access_group_id"});
  const visibleAccessGroups = accessGroupsQuery.data || [];
  const activeGroup = visibleAccessGroups.find(g=>g.id===Number(selectedGroup));
  const kinds = activeGroup?.form_kinds || [];
  const ownerCustom = !isEditing && !planMode && isOwner && (!ownerAdmin || ownerAdmin===userData.username);
  const showType = (ownerCustom && activeGroup?.unlimited_product == null) || (commercialForm && formBilling==="USED_TRAFFIC" && kinds.includes("volume") && kinds.includes("unlimited"));
  const unlimitedForm = ownerCustom ? (activeGroup?.unlimited_product ?? unlimitedChoice) : commercialForm && (formBilling==="USER_CREDIT" || formBilling==="USED_TRAFFIC" && (showType?unlimitedChoice:kinds.includes("unlimited")));
  useEffect(()=>{
    if(!commercialForm || !accessGroupsQuery.isSuccess)return;
    if(!activeGroup)form.setValue("access_group_id",visibleAccessGroups.length===1?visibleAccessGroups[0].id:null);
  },[commercialForm,activeGroup,accessGroupsQuery.data,selectedOwner?.id]);
  useEffect(()=>{setUnlimitedChoice(false);},[isOpen,ownerAdmin,selectedGroup]);

  const effectiveCapabilities: AdminCapabilities = selectedOwner
    ? {
      ...unrestrictedCapabilities,
      all_inbounds: selectedOwner.policy.all_inbounds,
      allowed_inbounds: selectedOwner.policy.allowed_inbounds,
      all_user_limits: selectedOwner.policy.all_user_limits,
      allowed_user_limits: selectedOwner.policy.allowed_user_limits,
      allowed_subscription_modes: selectedOwner.policy.allowed_subscription_modes,
      view_full_client_ip: selectedOwner.policy.view_full_client_ip,
      capacity_used: selectedOwner.capacity_used,
      capacity_limit: null,
      capacity_remaining: null,
      quota: selectedOwner.quota,
    }
    : capabilitiesQuery.data || unrestrictedCapabilities;
  const allowedInboundTags = effectiveCapabilities.all_inbounds
    ? null
    : effectiveCapabilities.allowed_inbounds;
  const currentOwner = editingUser?.admin?.username || userData.username;
  const requestedOwner = ownerAdmin || userData.username;
  const reclaimedCapacity = isEditing && requestedOwner === currentOwner
    ? editingUser?.concurrent_user_limit || 1
    : 0;
  const assignableCapacity = effectiveCapabilities.capacity_remaining === null
    ? null
    : effectiveCapabilities.capacity_remaining + reclaimedCapacity;
  const requestedCapacity = concurrentUserLimit || 1;
  const lacksCapacity = assignableCapacity !== null && requestedCapacity > assignableCapacity;
  const subscriptionMode: SubscriptionMode = dataLimit && dataLimit > 0
    ? concurrentUserLimit === null
      ? "limited_traffic_unlimited_devices"
      : "limited_traffic_limited_devices"
    : concurrentUserLimit === null
      ? "unlimited_traffic_unlimited_devices"
      : "unlimited_traffic_limited_devices";
  const modeAllowed = effectiveCapabilities.allowed_subscription_modes.includes(subscriptionMode);
  const unlimitedDevicesAllowed = effectiveCapabilities.allowed_subscription_modes.some(
    (mode) => mode.endsWith("_unlimited_devices")
  );
  const allowedModes = effectiveCapabilities.allowed_subscription_modes;
  const finiteVolumeRequired = (commercialForm || ownerCustom) && !unlimitedForm;
  useEffect(()=>{
    if(!commercialForm && !ownerCustom)return;
    if(unlimitedForm){
      form.setValue("data_limit",null);
      if(!form.getValues("concurrent_user_limit"))form.setValue("concurrent_user_limit",effectiveCapabilities.all_user_limits?1:effectiveCapabilities.allowed_user_limits[0]??null);
    }else form.setValue("concurrent_user_limit",null);
  },[commercialForm,ownerCustom,unlimitedForm,ownerAdmin,activeGroup?.id]);
  const canUseUnlimitedDevices = isEditing && !commercialForm && allowedModes.includes(Number(dataLimit) > 0 || finiteVolumeRequired ? "limited_traffic_unlimited_devices" : "unlimited_traffic_unlimited_devices");
  useEffect(() => {
    if (!isOpen || isEditing || !selectedOwner || targetPlanOnly || commercialForm) return;
    const modes = selectedOwner.policy.allowed_subscription_modes;
    if (modes.length && !modes.some(mode => mode.startsWith("limited_traffic_"))) form.setValue("data_limit", null);
    const finite = Number(form.getValues("data_limit")) > 0 || finiteVolumeRequired;
    const allowUnlimited = modes.includes(finite ? "limited_traffic_unlimited_devices" : "unlimited_traffic_unlimited_devices");
    const allowFinite = modes.includes(finite ? "limited_traffic_limited_devices" : "unlimited_traffic_limited_devices");
    if (!allowFinite && allowUnlimited) form.setValue("concurrent_user_limit", null);
    else if (!allowUnlimited && allowFinite && !form.getValues("concurrent_user_limit")) form.setValue("concurrent_user_limit", selectedOwner.policy.all_user_limits ? 1 : selectedOwner.policy.allowed_user_limits[0] ?? null);
  }, [isOpen, isEditing, selectedOwner?.id, targetPlanOnly, finiteVolumeRequired, Number(dataLimit) > 0]);

  const selectedRestrictedDuration = Number(restrictedDurationDays);
  const invalidSale = (ownerCustom && (unlimitedForm ? !Number.isInteger(Number(concurrentUserLimit)) || Number(concurrentUserLimit)<1 : !(Number(dataLimit)>0))) || commercialForm && (!activeGroup || !kinds.includes(unlimitedForm?"unlimited":"volume") ||
    (unlimitedForm ? !Number.isInteger(Number(concurrentUserLimit)) || Number(concurrentUserLimit)<1 : !(Number(dataLimit)>0)));
  const ownerUnlimited = isOwner && requestedOwner === userData.username;
  const creationDurationValid = isEditing || (ownerUnlimited && restrictedDurationDays === "") || (Number.isInteger(selectedRestrictedDuration) && selectedRestrictedDuration > 0);
  const volumeBytes = Math.round(Number(dataLimit) * 1073741824);
  const needsQuote = commercialForm && formBilling==="ALLOCATED_TRAFFIC" && !waivePurchase && !invalidSale && creationDurationValid;
  const quote = useQuery<{cost:number;remaining:number}, Error>(
    ["form-quote",requestedOwner,selectedGroup,volumeBytes,selectedRestrictedDuration],
    () => fetch("/account/form-quote",{query:{group_id:selectedGroup,days:selectedRestrictedDuration,data_limit:volumeBytes,
      ...(selectedOwner ? {owner_admin:selectedOwner.username} : {})}}),
    {enabled:isOpen && needsQuote, retry:false, cacheTime:0, refetchOnWindowFocus:false}
  );
  const remainingDays = selectedOwner ? selectedOwner.quota.time_remaining_days : accountQuery.data?.time_remaining_days;
  const timeCost = Number(concurrentUserLimit)*selectedRestrictedDuration;
  const money = selectedOwner ? selectedOwner.policy.money_balance_toman : accountQuery.data?.money_balance_toman;
  const formatAmount = (n:number) => n.toLocaleString("fa-IR",{maximumFractionDigits:3});
  const timeShort = commercialForm && formBilling==="USER_CREDIT" && remainingDays != null && timeCost > remainingDays;
  const durationRequiredMessage = "حتماً یک مدت مشخص برای اکانت تنظیم کنید؛ زمان خالی یا نامحدود مجاز نیست.";
  const notifyRequiredDuration = () => {
    if (!toast.isActive("user-duration-required")) toast({ id: "user-duration-required", title: durationRequiredMessage, status: "warning", position: "top", duration: 4000, isClosable: true });
  };

  useEffect(() => {
    if (!isOpen || effectiveCapabilities.all_user_limits) return;
    const current = form.getValues("concurrent_user_limit");
    if (
      !isEditing
      && !(
        current === null
        ? unlimitedDevicesAllowed
        : effectiveCapabilities.allowed_user_limits.includes(current)
      )
    ) {
      form.setValue("concurrent_user_limit", effectiveCapabilities.allowed_user_limits[0] ?? null);
    }
  }, [
    isOpen,
    isEditing,
    effectiveCapabilities.all_user_limits,
    effectiveCapabilities.allowed_user_limits.join(","),
    unlimitedDevicesAllowed,
  ]);

  useEffect(() => {
    if (!isOpen || allowedInboundTags === null) return;
    const current = form.getValues("inbounds");
    Object.entries(current).forEach(([protocol, tags]) => {
      form.setValue(
        `inbounds.${protocol}`,
        tags.filter((tag) => allowedInboundTags.includes(tag))
      );
    });
  }, [isOpen, ownerAdmin, allowedInboundTags?.join(",")]);

  const usageTitle = t("userDialog.total");
  const [usage, setUsage] = useState(createUsageConfig(colorMode, usageTitle));
  const [usageFilter, setUsageFilter] = useState("1m");
  const fetchUsageWithFilter = (query: FilterUsageType) => {
    fetchUserUsage(editingUser!, query).then((data: any) => {
      const labels = [];
      const series = [];
      for (const key in data.usages) {
        series.push(data.usages[key].used_traffic);
        labels.push(data.usages[key].node_name);
      }
      setUsage(createUsageConfig(colorMode, usageTitle, series, labels));
    });
  };

  useEffect(() => {
    if (editingUser) {
      const values = formatUser(editingUser);
      values.owner_admin = editingUser.admin?.username === userData.username
        ? ""
        : editingUser.admin?.username || "";
      form.reset(values);

      fetchUsageWithFilter({
        start: dayjs().utc().subtract(30, "day").format("YYYY-MM-DDTHH:00:00"),
      });
    }
  }, [editingUser, userData.username]);

  const { dirtyFields } = form.formState;
  const submit = (values: FormType) => {
    if (planMode || invalidSale || timeShort || (needsQuote && !quote.isSuccess)) return;
    if (!creationDurationValid) { notifyRequiredDuration(); return; }
    setLoading(true);
    const methods = { edited: editUser, created: createUser };
    const method = isEditing ? "edited" : "created";
    setError(null);

    const {
      selected_proxies,
      concurrent_user_limit,
      owner_admin,
      ...rest
    } = values;

    const body = (restrictedCreate
      ? {
        username: values.username,
        data_limit: unlimitedForm ? 0 : values.data_limit,
        ...(unlimitedForm ? {concurrent_user_limit}:{}),
        form_days: selectedRestrictedDuration,
        ...(needsQuote ? {expected_cost_toman: quote.data?.cost} : {}),
        note: values.note,
        access_group_id: values.access_group_id,
      }
      : {
        ...rest,
        ...(!isEditing ? { expire: null, status: selectedRestrictedDuration > 0 ? "on_hold" : "active", on_hold_expire_duration: selectedRestrictedDuration > 0 ? selectedRestrictedDuration * 86400 : null, on_hold_timeout: null } : {}),
        concurrent_user_limit: finiteVolumeRequired ? null : concurrent_user_limit,
        data_limit: unlimitedForm ? 0 : values.data_limit,
        ...(commercialForm ? {form_days:selectedRestrictedDuration, expected_cost_toman:needsQuote ? quote.data?.cost : undefined} : {}),
        ...(!isEditing && values.access_group_id ? {} : {proxies:mergeProxies(selected_proxies, values.proxies)}),
        ...(!isEditing && values.access_group_id ? {inbounds:{}} : {}),
        data_limit_reset_strategy:
          values.data_limit && values.data_limit > 0
            ? values.data_limit_reset_strategy
            : "no_reset",
        status: !isEditing ? (selectedRestrictedDuration > 0 ? "on_hold" : "active") :
          values.status === "active" ||
            values.status === "disabled" ||
            values.status === "on_hold"
            ? values.status
            : "active",
      }) as UserCreate;

    if (!isEditing && values.access_group_id) delete (body as Partial<UserCreate>).proxies;
    // A waiting, unlimited Owner service has no duration to submit; preserve its
    // existing state on metadata edits without supplying an invalid on-hold payload.
    if (isEditing && editingUser?.status === "on_hold" && !editingUser.on_hold_expire_duration
        && values.status === "on_hold" && !values.on_hold_expire_duration && ownerUnlimited) {
      delete (body as Partial<UserCreate>).status;
      delete (body as Partial<UserCreate>).on_hold_expire_duration;
    }
    const requestedOwner = owner_admin || userData.username;
    const currentOwner = editingUser?.admin?.username || userData.username;
    const shouldAssignOwner = userData.is_sudo &&
      requestedOwner &&
      requestedOwner !== currentOwner;

    let savedUsername = values.username;
    const delegatedCreate = !isEditing && shouldAssignOwner;
    if (isEditing && shouldAssignOwner && Object.keys(dirtyFields).some(key => key !== "owner_admin")) {
      setLoading(false);
      toast({title:"تغییر مالک را جدا از ویرایش مشخصات ذخیره کنید.", status:"warning"});
      return;
    }
    const operation = isEditing && shouldAssignOwner
      ? fetch<User>(`/user/${encodeURIComponent(savedUsername)}/set-owner`, {
          method: "PUT", query: { admin_username: requestedOwner },
        })
      : delegatedCreate
      ? fetch<User>("/user", { method: "POST", body, query: { owner_admin: requestedOwner, waive_purchase: selectedOwner?.policy.billing_mode === "ALLOCATED_TRAFFIC" && waivePurchase } })
      : methods[method](body);
    const request = operation.then(async (savedUser) => {
      if (savedUser) savedUsername = savedUser.username;
      if (shouldAssignOwner) {
        ["admin-management", "assignable-admins", "account-summary", "users-summary", "dashboard-overview-v2"].forEach(key => queryClient.invalidateQueries(key));
        useDashboard.getState().refetchUsers();
      }
    });

    request
      .then(() => {
        toast({
          title: t(
            isEditing ? "userDialog.userEdited" : "userDialog.userCreated",
            { username: savedUsername }
          ),
          status: "success",
          isClosable: true,
          position: "top",
          duration: 3000,
        });
        onClose();
      })
      .catch((err) => {
        const detail = err?.response?._data?.detail;
        const fields = detail && typeof detail === "object" ? detail.fields : undefined;
        if (fields && typeof fields === "object") {
          Object.keys(fields).forEach((key) => {
            form.setError(
              key as "proxies" | "username" | "data_limit" | "expire",
              {
                type: "custom",
                message: localizedApiError(err),
              }
            );
          });
        }
        setError(err);
      })
      .finally(() => {
        setLoading(false);
      });
  };

  const onClose = () => {
    form.reset(getDefaultValues());
    onCreateUser(false);
    onEditingUser(null);
    setError(null);
    setUsageVisible(false);
    setUsageFilter("1m");
    setRestrictedDurationDays("");
    setWaivePurchase(false);
  };

  const handleResetUsage = () => {
    useDashboard.setState({ resetUsageUser: editingUser });
  };

  const handleRevokeSubscription = () => {
    useDashboard.setState({ revokeSubscriptionUser: editingUser });
  };

  const disabled = loading || planCreation.create.isLoading;
  const isOnHold = userStatus === "on_hold";

  const [randomUsernameLoading, setrandomUsernameLoading] = useState(false);

  const createRandomUsername = (): string => {
    setrandomUsernameLoading(true);
    let result = "";
    const characters =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const charactersLength = characters.length;
    let counter = 0;
    while (counter < 6) {
      result += characters.charAt(Math.floor(Math.random() * charactersLength));
      counter += 1;
    }
    return result;
  };

  return (<>
    <Modal isOpen={isOpen && customCreateAllowed} onClose={disabled ? () => undefined : onClose} size="6xl" scrollBehavior="inside" isCentered>
      <ModalOverlay bg="var(--panel-overlay)" />
      <FormProvider {...form}>
        <ModalContent
          mx="3"
          my="3"
          maxH="calc(100dvh - 24px)"
          overflow="hidden"
          dir={i18n.dir()}
          w="calc(100vw - 24px)"
          maxW={isEditing ? "54rem" : "42rem"}
          borderRadius="var(--radius-panel)"
          borderWidth="1px"
          borderColor="var(--panel-border)"
          boxShadow="elevated"
          bg="var(--panel-surface)"
          sx={{
            "& .chakra-form__label": {
              lineHeight: "1.9",
              marginBottom: "4px",
            },
          }}
        >
          <form onSubmit={planMode ? (event) => { event.preventDefault(); planCreation.submit(); } : form.handleSubmit(submit, () => { if (!creationDurationValid) notifyRequiredDuration(); })} style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0, maxWidth: "100%", overflow: "hidden" }}>
            <ModalHeader
              px={{ base: 4, md: 6 }}
              py={{ base: 3, md: 3 }}
              ps={{ base: 12, md: 14 }}
              pe={{ base: 4, md: 6 }}
              lineHeight="1.7"
              borderBottomWidth="1px"
              borderColor="var(--panel-border)"
              bg="var(--panel-surface)"
            >
              <HStack gap={3} align="start">
                <Icon color="var(--panel-accent)">
                  {isEditing ? (
                    <EditUserIcon />
                  ) : (
                    <AddUserIcon />
                  )}
                </Icon>
                <Box minW={0} flex="1">
                  <HStack spacing={2} flexWrap="wrap">
                    <Text fontWeight="700" fontSize={{ base: "md", sm: "xl" }} lineHeight="1.7">
                      {isEditing
                        ? t("userDialog.editUserTitle")
                        : t("createNewUser")}
                    </Text>

                  </HStack>

                </Box>
              </HStack>
            </ModalHeader>
            <ModalCloseButton top={3} insetInlineStart={3} insetInlineEnd="auto" isDisabled={disabled} aria-label={t("close")} />
            <ModalBody overflowY="auto" overflowX="hidden" px={{ base: 3, sm: 4, md: 6 }} py={{ base: 3, md: 3 }}>
              <Grid
                templateColumns={{
                  base: "minmax(0, 1fr)",
                  md: "repeat(2, minmax(0, 1fr))",
                }}
                gap={{ base: 3, md: 4 }}
                alignItems="start"
              >
                <GridItem minW={0} colSpan={{ base: 1, md: 2 }}>
                    <Flex align="start" wrap="wrap" w="full" gap={3}>
                      {userData.is_sudo && (
                        <FormControl flex="1 1 11rem" minW={0}>
                          <FormLabel>ادمین مالک{selectedBillingLabel && <Text as="span" color="var(--panel-text-muted)" fontWeight="400" ms={2}>· {selectedBillingLabel}</Text>}</FormLabel>
                          <Select
                            size="sm"
                            disabled={disabled || adminsQuery.isLoading}
                            {...form.register("owner_admin")}
                          >
                            <option value="">{userData.username}</option>
                            {adminsQuery.data?.filter((admin) => !admin.is_sudo).map((admin) => {
                              const isFull = admin.quota.max_users !== null &&
                                admin.quota.current_users >= admin.quota.max_users;
                              return (
                                <option key={admin.username} value={admin.username} disabled={(isFull || admin.account_status !== "ACTIVE") && admin.username !== editingUser?.admin?.username}>
                                  {admin.username} — {billingLabels[admin.policy.billing_mode || ""] || "نامشخص"}{admin.quota.max_users !== null ? ` (${admin.quota.current_users}/${admin.quota.max_users})` : ""}
                                </option>
                              );
                            })}
                          </Select>

                        </FormControl>
                      )}
                        <FormControl mb={0} flex="1 1 11rem" minW={0}>
                          <FormLabel>{t("username")}</FormLabel>
                          <Box position="relative">
                          <Input
                            size="sm"
                            pr={!isEditing ? "40px" : undefined}
                            placeholder="Username"
                            type="text"
                            dir="ltr"
                            borderRadius="8px"
                            error={form.formState.errors.username?.message}
                            disabled={disabled || isEditing}
                            {...form.register("username")}
                          />
                            {!isEditing && (
                                <IconButton
                                  type="button" position="absolute" right={1} top={0} zIndex={1} minW="32px"
                                  h="32px"
                                  variant="ghost"
                                  aria-label={t("userDialog.generateUsername")}
                                  icon={<ReloadIcon className={classNames({ "animate-spin": randomUsernameLoading })} />}
                                  onClick={() => {
                                    const randomUsername =
                                      createRandomUsername();
                                    form.setValue("username", randomUsername);
                                    setTimeout(() => {
                                      setrandomUsernameLoading(false);
                                    }, 350);
                                  }}
                                />
                            )}
                          </Box>
                          {!isEditing && !selectedOwner && requestedUsername && accountQuery.data?.user_namespace_prefix && (
                            <FormHelperText dir="ltr" textAlign="start">
                              {accountQuery.data.user_namespace_prefix}_{requestedUsername || t("username")}
                            </FormHelperText>
                          )}
                        </FormControl>
                        {isEditing && (
                        <FormControl flex="0 1 9rem" w="auto" maxW="full">
                          <FormLabel whiteSpace="normal" lineHeight="1.7">
                            {isEditing ? t("usersTable.status") : "وضعیت"}
                          </FormLabel>
                          <Controller
                            name="status"
                            control={form.control}
                            render={({ field }) => {
                              if (!isEditing) return <Select size="sm" value={field.value} isDisabled={disabled} onChange={(event) => field.onChange(event.target.value)}><option value="active">فعال</option><option value="on_hold">در انتظار اتصال</option></Select>;
                              const checked = isEditing
                                ? field.value === "active"
                                : field.value === "on_hold";
                              const statusLabel = isEditing
                                ? t(`status.${field.value}`)
                                : checked
                                  ? t("userDialog.onHold")
                                  : t("status.active");
                              return (
                                <HStack
                                  minH="44px"
                                  px={0}
                                  justify="flex-start"
                                  spacing={2}
                                  borderWidth="0"
                                  borderRadius="var(--radius-control)"
                                  bg="transparent"
                                >
                                  <Text fontSize="sm" color="var(--panel-text-body)" noOfLines={1}>{statusLabel}</Text>
                                  <Switch
                                    aria-label={isEditing ? t("usersTable.status") : t("userDialog.onHold")}
                                    colorScheme="primary"
                                    isChecked={checked}
                                    isDisabled={disabled}
                                    onChange={(event) => {
                                      if (isEditing) {
                                        field.onChange(event.target.checked ? "active" : "disabled");
                                      } else {
                                        field.onChange(event.target.checked ? "on_hold" : "active");
                                      }
                                    }}
                                  />
                                </HStack>
                              );
                            }}
                          />
                        </FormControl>
                        )}
                      </Flex>
                </GridItem>
                {targetCanUsePlan && !targetPlanOnly && <GridItem colSpan={{ base: 1, md: 2 }}><HStack spacing={2}><Button size="sm" type="button" variant={planMode ? "outline" : "solid"} isDisabled={disabled} onClick={() => setChoosePlan(false)}>سفارشی</Button><Button size="sm" type="button" variant={planMode ? "solid" : "outline"} isDisabled={disabled} onClick={() => setChoosePlan(true)}>پلن</Button></HStack></GridItem>}
                {planMode ? <GridItem minW={0} colSpan={{ base: 1, md: 2 }}><PlanCreationFields state={planCreation} /></GridItem> : <GridItem minW={0} colSpan={{ base: 1, md: 2 }}>
                  <VStack align="stretch" spacing={2}>
                    <Flex flexDirection="column" w="full" gap={1}>
                      {planOnlyEditLocked && (
                        <Alert status="info" borderRadius="10px" mb={3} alignItems="start">
                          <AlertIcon mt={0.5} />
                          <Text fontSize="sm">حجم، تاریخ پایان و محدودیت دستگاه فقط با تمدید از پلن تغییر می‌کنند.</Text>
                        </Alert>
                      )}
                      <Flex wrap="wrap" align="start" gap={3}>
                      {(!isEditing || !planOnlyEditLocked) && (
                        <FormControl flex="1 1 13rem" minW={0} mb={0} isInvalid={!!form.formState.errors.access_group_id}>
                          <FormLabel>گروه دسترسی</FormLabel>
                          <Controller
                            control={form.control}
                            name="access_group_id"
                            render={({ field }) => (
                              <Select
                                size="sm"
                                minH="44px"
                                value={field.value ?? ""}
                                onChange={(event) => field.onChange(event.target.value === "" ? null : Number(event.target.value))}
                                isDisabled={disabled || accessGroupsQuery.isLoading}
                              >
                                <option value="">{isEditing && editingUser?.access_group_id ? "حفظ گروه فعلی" : commercialForm?"انتخاب گروه":"بدون گروه"}</option>
                                {visibleAccessGroups.map((group) => (
                                  <option key={group.id} value={group.id}>{group.name}</option>
                                ))}
                              </Select>
                            )}
                          />

                          <FormErrorMessage>{form.formState.errors.access_group_id?.message}</FormErrorMessage>
                        </FormControl>
                      )}
                      {showType && <FormControl flex="1 1 9rem"><FormLabel>نوع سرویس</FormLabel>
                        <Select size="sm" minH="44px" value={unlimitedChoice?"unlimited":"volume"} onChange={e=>setUnlimitedChoice(e.target.value==="unlimited")}>
                          <option value="volume">حجمی</option><option value="unlimited">نامحدود</option>
                        </Select></FormControl>}
                      {commercialForm && !accessGroupsQuery.isLoading && !visibleAccessGroups.length && <Text role="alert">گروه مجاز برای این روش ساخت وجود ندارد.</Text>}
                      {unlimitedForm && !showType && <Text fontSize="sm" alignSelf="center">حجم نامحدود</Text>}
                      </Flex>
                      <Flex wrap="wrap" align="start" gap={3}>
                      {!unlimitedForm && <FormControl mb={0} flex="1 1 9rem" minW="6rem">
                        <FormLabel>حجم اشتراک{finiteVolumeRequired ? " *" : ""}</FormLabel>
                        <Controller
                          control={form.control}
                          name="data_limit"
                          render={({ field }) => {
                            return (
                              <Input
                                endAdornment="GB"
                                placeholder={finiteVolumeRequired ? "حجم" : "نامحدود"}
                                min={finiteVolumeRequired ? 1 : 0}
                                type="number"
                                dir="ltr"
                                size="sm"
                                borderRadius="6px"
                                onChange={field.onChange}
                                disabled={disabled || planOnlyEditLocked}
                                error={
                                  form.formState.errors.data_limit?.message
                                }
                                value={field.value ? String(field.value) : ""}
                              />
                            );
                          }}
                        />
                      </FormControl>}


                      {(isEditing || unlimitedForm) && (
                        <FormControl mb={0} flex="1 1 9rem" minW="7rem" isInvalid={!!form.formState.errors.concurrent_user_limit}>
                          <FormLabel>تعداد اتصال همزمان</FormLabel>
                          <Controller
                            control={form.control}
                            name="concurrent_user_limit"
                            render={({ field }) => effectiveCapabilities.all_user_limits ? (
                              <Input
                                type="number"
                                placeholder={canUseUnlimitedDevices ? "نامحدود" : "تعداد"}
                                dir="ltr"
                                min={1}
                                step={1}
                                size="sm"
                                borderRadius="6px"
                                disabled={disabled || planOnlyEditLocked}
                                value={field.value ? String(field.value) : ""}
                                onChange={field.onChange}
                                error={form.formState.errors.concurrent_user_limit?.message}
                              />
                            ) : (
                              <Select
                                {...field}
                                value={field.value ?? ""}
                                onChange={(event) => field.onChange(
                                  event.target.value === "" ? null : Number(event.target.value)
                                )}
                                isDisabled={disabled || planOnlyEditLocked}
                                dir="ltr"
                                minH="44px"
                              >
                                <option value="" disabled={!canUseUnlimitedDevices}>
                                  {canUseUnlimitedDevices
                                    ? t("unlimited")
                                    : t("userDialog.selectConnectionLimit")}
                                </option>
                                {effectiveCapabilities.allowed_user_limits.map((limit) => (
                                  <option
                                    key={limit}
                                    value={limit}
                                    disabled={assignableCapacity !== null && limit > assignableCapacity}
                                  >
                                    {t("userDialog.connectionLimitOption", { count: limit })}
                                  </option>
                                ))}
                              </Select>
                            )}
                          />
                          {assignableCapacity !== null && <FormHelperText color={lacksCapacity ? "var(--panel-danger)" : "var(--panel-text-muted)"}>
                            {t("userDialog.capacityCost", {
                              cost: requestedCapacity,
                              remaining: assignableCapacity ?? t("unlimited"),
                            })}
                          </FormHelperText>}
                        </FormControl>
                      )}
                      {finiteVolumeRequired && !allowedModes.some(mode => mode.startsWith("limited_traffic_")) && <Text color="var(--panel-danger)" fontSize="xs" role="alert" flex="1 0 100%">ادمین مجوز ساخت اشتراک با حجم مشخص ندارد.</Text>}
                      {!commercialForm && !modeAllowed && !(finiteVolumeRequired && !Number(dataLimit)) && <Text color="var(--panel-danger)" fontSize="xs" role="alert" flex="1 0 100%">{t("userDialog.subscriptionModeForbidden")}</Text>}
                      {isEditing && Number(dataLimit) > 0 && <FormControl flex="0 1 11rem" minW="8rem">
                          <FormLabel>
                            {t("userDialog.periodicUsageReset")}
                          </FormLabel>
                          <Controller
                            control={form.control}
                            name="data_limit_reset_strategy"
                            render={({ field }) => {
                              return (
                                <Select
                                  size="sm"
                                  {...field}
                                  disabled={disabled}
                                  bg={disabled ? "gray.700" : "whiteAlpha.50"}
                                  _dark={{
                                    bg: disabled ? "gray.700" : "whiteAlpha.50",
                                  }}
                                  sx={{
                                    option: {
                                      backgroundColor: "var(--panel-surface)",
                                      color: "var(--panel-text)",
                                    }
                                  }}
                                >
                                  {resetStrategy.map((s) => {
                                    return (
                                      <option key={s.value} value={s.value}>
                                        {t(
                                          "userDialog.resetStrategy" + s.title
                                        )}
                                      </option>
                                    );
                                  })}
                                </Select>
                              );
                            }}
                          />
                        </FormControl>}

                      {!isEditing && (
                        <FormControl flex="1 1 15rem" minW={0} isRequired={!ownerUnlimited}>
                          <FormLabel>مدت اعتبار (روز)</FormLabel>
                          <ChakraInput
                            type="number"
                            min={1}
                            step={1}
                            value={restrictedDurationDays}
                            placeholder={ownerUnlimited ? "نامحدود" : "تعداد روز"}
                            onChange={(event) => setRestrictedDurationDays(event.target.value)}
                            onBlur={() => { if (!creationDurationValid) notifyRequiredDuration(); }}
                            isDisabled={disabled || capabilitiesQuery.isLoading}
                            minH="44px"
                          />
                          <Flex gap={1} wrap="nowrap" mt={1}>{[30,60,90].map(days => <Button key={days} flex="1" minW={0} px={1} size="sm" type="button" variant={Number(restrictedDurationDays) === days ? "solid" : "outline"} isDisabled={disabled} onClick={() => setRestrictedDurationDays(String(days))}>{days.toLocaleString("fa-IR")} روز</Button>)}{ownerUnlimited && <Button flex="1" minW={0} px={1} size="sm" type="button" variant={!restrictedDurationDays ? "solid" : "outline"} isDisabled={disabled} onClick={() => setRestrictedDurationDays("")}>نامحدود</Button>}</Flex>
                        </FormControl>
                      )}
                      <FormControl flex="0 1 17rem" minW={0} maxW="full" display={!isEditing ? "none" : "block"}>
                        <FormLabel>
                          {isOnHold
                            ? t("userDialog.onHoldExpireDuration")
                            : t("userDialog.expiryDate")}
                        </FormLabel>

                        {isOnHold && (
                          <Controller
                            control={form.control}
                            name="on_hold_expire_duration"
                            render={({ field }) => {
                              return (
                                <Input
                                  endAdornment="Days"
                                  type="number"
                                  dir="ltr"
                                  size="sm"
                                  borderRadius="6px"
                                  onChange={(on_hold) => {
                                    form.setValue("expire", null);
                                    field.onChange({
                                      target: {
                                        value: on_hold,
                                      },
                                    });
                                  }}
                                  disabled={disabled || planOnlyEditLocked}
                                  error={
                                    form.formState.errors
                                      .on_hold_expire_duration?.message
                                  }
                                  value={field.value ? String(field.value) : ""}
                                />
                              );
                            }}
                          />
                        )}
                        {!isOnHold && (
                          <Controller
                            name="expire"
                            control={form.control}
                            render={({ field }) => {
                              function createDateAsUTC(num: number) {
                                return dayjs(
                                  dayjs(num * 1000).utc()
                                  // .format("MMMM D, YYYY") // exception with: dayjs.locale(lng);
                                ).toDate();
                              }
                              const { status, time } = relativeExpiryDate(
                                field.value
                              );
                              return (
                                <>
                                  <ReactDatePicker
                                    locale={i18n.language.toLocaleLowerCase()}
                                    dateFormat={t("dateFormat")}
                                    minDate={new Date()}
                                    selected={
                                      field.value
                                        ? createDateAsUTC(field.value)
                                        : undefined
                                    }
                                    onChange={(date: Date) => {
                                      if (!date && !ownerUnlimited) notifyRequiredDuration();
                                      form.setValue(
                                        "on_hold_expire_duration",
                                        null
                                      );
                                      field.onChange({
                                        target: {
                                          value: date
                                            ? dayjs(
                                              dayjs(date)
                                                .set("hour", 23)
                                                .set("minute", 59)
                                                .set("second", 59)
                                            )
                                              .utc()
                                              .valueOf() / 1000
                                            : 0,
                                          name: "expire",
                                        },
                                      });
                                    }}
                                    customInput={
                                      <Input
                                        size="sm"
                                        type="text"
                                        borderRadius="6px"
                                        clearable
                                        disabled={disabled || planOnlyEditLocked}
                                        error={
                                          form.formState.errors.expire?.message
                                        }
                                      />
                                    }
                                  />
                                  {!isEditing && <Flex wrap="wrap" gap={1} mt={1}>{[30,60,90].map(days => <Button key={days} size="xs" type="button" variant="outline" isDisabled={disabled} onClick={() => field.onChange(Math.floor(Date.now()/1000)+days*86400)}>{days} روز</Button>)}{ownerUnlimited && <Button size="xs" type="button" variant={field.value ? "outline" : "solid"} isDisabled={disabled} onClick={() => field.onChange(0)}>نامحدود</Button>}</Flex>}{isEditing && ownerUnlimited && field.value ? <Button mt={1} size="xs" type="button" variant="outline" onClick={() => field.onChange(0)}>نامحدود</Button> : null}
                                  {field.value ? (
                                    <FormHelperText>
                                      {t(status, { time: time })}
                                    </FormHelperText>
                                  ) : (
                                    ""
                                  )}
                                </>
                              );
                            }}
                          />
                        )}
                      </FormControl>

                      </Flex>
                      <Flex wrap="wrap" align="start" gap={3}>
                        {!isEditing && selectedOwner?.policy.billing_mode === "ALLOCATED_TRAFFIC" && <FormControl flex="0 1 12rem" minW="10rem"><FormLabel>حسابداری ساخت</FormLabel><Select size="sm" value={waivePurchase ? "free" : "paid"} isDisabled={disabled} onChange={event => setWaivePurchase(event.target.value === "free")}><option value="paid">طبق تعرفه</option><option value="free">رایگان</option></Select></FormControl>}
                      <FormControl
                        flex="1 1 14rem" minW={0} mb={0}
                        isInvalid={!!form.formState.errors.note}
                      >
                        <FormLabel>توضیحات (اختیاری)</FormLabel>
                        <Textarea
                          minH="42px" rows={1}
                          resize="vertical"
                          bg="whiteAlpha.50"
                          borderColor="gray.600"
                          lineHeight="1.8"
                          {...form.register("note")}
                        />
                        <FormErrorMessage>
                          {form.formState.errors?.note?.message}
                        </FormErrorMessage>
                      </FormControl>
                      </Flex>
                      {commercialForm && !invalidSale && creationDurationValid &&
                        <Flex wrap="wrap" role="status" justify="space-between" gap={2} mt={2} pt={3} borderTopWidth="1px" borderColor="var(--panel-border)" fontSize="sm">
                          {formBilling==="USER_CREDIT" ? <>
                            <Text fontWeight="600">هزینه {formatAmount(timeCost/30)} اعتبار زمانی</Text>
                            {remainingDays != null && <Text color={timeShort?"var(--panel-danger)":undefined}>{timeShort?"اعتبار کافی نیست":"مانده "+formatAmount((remainingDays-timeCost)/30)+" اعتبار"}</Text>}
                          </> : needsQuote ? quote.isError ?
                            <Button size="sm" type="button" onClick={()=>quote.refetch()}>دریافت دوباره هزینه</Button> :
                            quote.data ? <>
                              <Text fontWeight="600">هزینه {formatAmount(quote.data.cost)} تومان</Text>
                              <Text>مانده {formatAmount(quote.data.remaining)} تومان</Text>
                            </> : <Text>در حال محاسبه هزینه…</Text> : <>
                              <Text>{waivePurchase?"ساخت رایگان":"کسر اعتبار هنگام مصرف"}</Text>
                              {money!=null && <Text>مانده {formatAmount(money)} تومان</Text>}
                            </>}
                        </Flex>}
                      {!creationDurationValid && (expiryValue || holdDays) ? <Text color="var(--panel-danger)" fontSize="xs" role="alert" aria-live="polite">{durationRequiredMessage}</Text> : null}
                    </Flex>
                    {Boolean(error) && (
                      <Alert
                        status="error"
                        display={{ base: "none", md: "flex" }}
                      >
                        <AlertIcon />
                        <Stack spacing={1}><Text fontWeight="600">{isEditing ? "ویرایش کاربر انجام نشد" : "ساخت کاربر انجام نشد"}</Text><CreationErrorDetails error={error}/></Stack>
                      </Alert>
                    )}
                  </VStack>
                </GridItem>}
                {!commercialForm && !planMode && (isEditing || !selectedGroup) && <GridItem minW={0} colSpan={{ base: 1, md: 2 }} borderBlockStart="1px solid" borderColor="var(--panel-divider)" pt={3}>
                  <details open={isEditing || !!form.formState.errors.selected_proxies}>
                    <summary style={{cursor:"pointer",fontSize:"0.875rem",fontWeight:600}}>پروتکل‌ها</summary>
                    <FormControl
                      isInvalid={
                        !!form.formState.errors.selected_proxies?.message
                      }
                    >
                    <Controller
                      control={form.control}
                      name="selected_proxies"
                      render={({ field }) => {
                        return (
                          <RadioGroup
                            list={[
                              {
                                title: "vmess",
                                description: t("userDialog.vmessDesc"),
                              },
                              {
                                title: "vless",
                                description: t("userDialog.vlessDesc"),
                              },
                              {
                                title: "trojan",
                                description: t("userDialog.trojanDesc"),
                              },
                              {
                                title: "shadowsocks",
                                description: t("userDialog.shadowsocksDesc"),
                              },
                            ]}
                            disabled={disabled}
                            allowedInboundTags={allowedInboundTags}
                            {...field}
                          />
                        );
                      }}
                    />
                      <FormErrorMessage>
                        {t(
                          form.formState.errors.selected_proxies
                            ?.message as string
                        )}
                      </FormErrorMessage>
                    </FormControl>
                  </details>
                </GridItem>}
                {isEditing && editingUser?.used_traffic !== null && usageVisible && (
                  <GridItem pt={2} colSpan={{ base: 1, md: 2 }} minW={0}>
                    <VStack gap={4}>
                      <UsageFilter
                        defaultValue={usageFilter}
                        onChange={(filter, query) => {
                          setUsageFilter(filter);
                          fetchUsageWithFilter(query);
                        }}
                      />
                      <Box
                        width={{ base: "100%", md: "70%" }}
                        justifySelf="center"
                      >
                        <ReactApexChart
                          options={usage.options}
                          series={usage.series}
                          type="donut"
                        />
                      </Box>
                    </VStack>
                  </GridItem>
                )}
              </Grid>
              {Boolean(error) && (
                <Alert
                  mt="3"
                  status="error"
                  display={{ base: "flex", md: "none" }}
                >
                  <AlertIcon />
                  <Stack spacing={1}><Text fontWeight="600">{isEditing ? "ویرایش کاربر انجام نشد" : "ساخت کاربر انجام نشد"}</Text><CreationErrorDetails error={error}/></Stack>
                </Alert>
              )}
            </ModalBody>
            <ModalFooter flexShrink={0} mt={0} px={{ base: 3, sm: 4, md: 6 }} py={{ base: 3, md: 4 }} borderTopWidth="1px" borderColor="var(--panel-border)" bg="var(--panel-surface)">
              <Stack
                justify="space-between"
                align={{ base: "stretch", md: "center" }}
                w="full"
                spacing={2}
                direction={{ base: "column", md: "row" }}
              >
                <HStack
                  display={isEditing ? "flex" : "none"}
                  justifyContent="flex-start"
                  w={{
                    base: "full",
                    sm: "unset",
                  }}
                  flexWrap="wrap"
                >
                  {isEditing && (
                    <>
                      <Tooltip label={t("delete")} placement="top">
                        <IconButton
                          aria-label={t("delete")}
                          minW="44px"
                          h="44px"
                          colorScheme="red"
                          variant="ghost"
                          onClick={() => {
                            onDeletingUser(editingUser);
                            onClose();
                          }}
                        >
                          <DeleteIcon />
                        </IconButton>
                      </Tooltip>
                      {editingUser?.used_traffic !== null && <Tooltip label={t("userDialog.usage")} placement="top">
                        <IconButton
                          aria-label={t("userDialog.usage")}
                          minW="44px"
                          h="44px"
                          onClick={handleUsageToggle}
                        >
                          <UserUsageIcon />
                        </IconButton>
                      </Tooltip>}
                      {editingUser?.can_reset_usage && editingUser.used_traffic !== null && <Button onClick={handleResetUsage} size="sm" whiteSpace="normal" minH="44px" variant="outline" borderColor="var(--panel-border-strong)">
                        {t("userDialog.resetUsage")}
                      </Button>}
                      <Button onClick={handleRevokeSubscription} size="sm" whiteSpace="normal" minH="44px" variant="outline" borderColor="var(--panel-border-strong)">
                        {t("userDialog.revokeSubscription")}
                      </Button>
                    </>
                  )}
                </HStack>
                <Stack
                  direction="row"
                  w="auto"
                  maxW="full"
                  alignSelf={{ base: "flex-end", md: "auto" }}
                  spacing={2}
                  justify="end"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    minH="44px"
                    onClick={onClose}
                    isDisabled={disabled}
                    w="auto"
                  >
                    {t("cancel")}
                  </Button>
                  {planMode ? <Button type="submit" colorScheme="primary" isLoading={planCreation.create.isLoading} isDisabled={!planCreation.ready}>ساخت کاربر</Button> : <Button
                    type="submit"
                    size="md"
                    px={4}
                    colorScheme="primary"
                    isLoading={loading}
                    isDisabled={disabled || !creationDurationValid || invalidSale || timeShort || (needsQuote && !quote.isSuccess) || (!commercialForm && (lacksCapacity || !modeAllowed))}
                    w="auto"
                  >
                    {isEditing ? t("userDialog.editUser") : t("createUser")}
                  </Button>}
                </Stack>
              </Stack>
            </ModalFooter>
          </form>
        </ModalContent>
      </FormProvider>
    </Modal>
  </>);
};
