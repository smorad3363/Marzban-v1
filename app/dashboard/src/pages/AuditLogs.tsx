import "./activity-list.css";
import { Checkbox } from "@chakra-ui/react";
import { Fragment } from "react";
import { Reports } from "./Reports";
import { Tabs, TabList, Tab, TabPanels, TabPanel } from "@chakra-ui/react";
import { RequestsAlerts } from "./admins/RequestsAlerts";
import { useSearchParams } from "react-router-dom";
import { PageHeader } from "design-system/Console";
import {
  Alert,
  AlertIcon,
  Badge,
  Box,
  Button,
  Card,
  Code,
  Collapse,
  Divider,
  FormControl,
  FormLabel,
  HStack,
  Input,
  InputGroup,
  InputLeftElement,
  Drawer,
  DrawerBody,
  DrawerCloseButton,
  DrawerContent,
  DrawerHeader,
  DrawerOverlay,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  TableContainer,
  Tbody,
  Td,
  Text,
  Th,
  Thead,
  Tr,
  VStack,
  chakra,
  useDisclosure,
} from "@chakra-ui/react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  DocumentMagnifyingGlassIcon,
  FunnelIcon,
  MagnifyingGlassIcon,
  ShieldCheckIcon,
} from "@heroicons/react/24/outline";
import { AppShell } from "components/AppShell";
import useGetUser from "hooks/useGetUser";
import { FC, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "react-query";
import { fetch } from "service/http";
import {
  AuditLog,
  AuditLogList,
  AuditLogOptions,
  AuditValue,
} from "types/Audit";

const SearchIcon = chakra(MagnifyingGlassIcon, { baseStyle: { w: 4, h: 4 } });
const AuditIcon = chakra(DocumentMagnifyingGlassIcon, {
  baseStyle: { w: 5, h: 5 },
});
const FilterIcon = chakra(FunnelIcon, { baseStyle: { w: 4, h: 4 } });
const PAGE_SIZE = 25;

const actionLabels: Record<string, string> = {
  "sale.retail":"ثبت مبلغ مشتری",
  "admin.activate": "فعال‌سازی ادمین",
  "admin.api_token_create": "ساخت کلید رابط",
  "admin.api_token_revoke": "ابطال کلید رابط",
  "admin.billing_mode_assign": "تغییر مدل حسابداری",
  "admin.child_create": "ساخت زیرمجموعه",
  "admin.external_api": "دسترسی رابط خارجی",
  "admin.orphan_repair": "اصلاح سرپرست",
  "admin.referral_attribution_remove": "حذف معرف",
  "admin.referral_attribution_update": "تغییر معرف",
  "admin.renewal_policy_update": "تغییر سیاست تمدید",
  "admin.reparent": "تغییر سرپرست",
  "admin.resume": "رفع تعلیق",
  "admin.suspend": "تعلیق ادمین",
  "admin.usage_reset": "بازنشانی مصرف",
  "admin.users_disable_bulk": "غیرفعال‌سازی کاربران",
  "bulk.activate": "فعال‌سازی گروهی",
  "bulk.deactivate": "غیرفعال‌سازی گروهی",
  "bulk.delete": "حذف گروهی",
  "bulk.delete_expired": "حذف منقضی‌ها",
  "bulk.delete_limited": "حذف حجم‌تمام‌ها",
  "bulk.job.create": "ثبت کار گروهی",
  "bulk.job.execute": "اجرای کار گروهی",
  "bulk.selection.execute": "اجرای عملیات انتخابی",
  "bulk.traffic_reset": "بازنشانی گروهی مصرف",
  "core.restart": "راه‌اندازی مجدد هسته",
  "device_limit.settings_update": "تنظیم محدودیت دستگاه",
  "device_limit.slot_update": "تغییر ظرفیت دستگاه",
  "device_limit.strikes_reset": "پاک‌کردن تخلفات",
  "device_limit.unblock": "رفع مسدودی دستگاه",
  "device_limit.warning_delete": "حذف اخطار",
  "money.grant": "شارژ تومانی",
  "money.reclaim": "برداشت تومانی",
  "node.reconnect": "اتصال دوباره نود",
  "owner.pricing_update": "ویرایش قیمت‌گذاری",
  "plan.version_create": "ثبت نسخه پلن",
  "refund.request_create": "درخواست بازگشت اعتبار",
  "settings.core_inbound_rename": "تغییر نام ورودی",
  "settings.core_update": "تنظیمات هسته",
  "settings.hosts_update": "تنظیم هاست‌ها",
  "settings.watchdog_test": "آزمون پایش",
  "settings.watchdog_update": "تنظیم پایش",
  "trial.cleanup": "پاک‌سازی تست‌ها",
  "user.deletion_decision": "تصمیم حذف کاربر",
  "user.deletion_request": "درخواست حذف کاربر",
  "user.next_plan_activate": "فعال‌سازی رزرو",
  "user.owner_change": "تغییر مالک کاربر",
  "user.renew_from_plan": "تمدید از پلن",
  "user.subscription_revoke": "ابطال اشتراک",
  "user.traffic_reset": "بازنشانی مصرف کاربر",
  "tariff.template_update": "ویرایش الگوی تعرفه",
  "tariff.offer_update": "ویرایش تعرفه",
  "tariff.offer_create": "ساخت تعرفه",
  "tariff.template_create": "ساخت الگوی تعرفه",
  ...Object.fromEntries(
    Object.entries({
      access_group: "گروه دسترسی",
      node: "نود",
      host: "هاست",
      template: "الگو",
      plan: "پلن",
      plan_category: "دسته پلن",
    }).flatMap(([k, n]) =>
      Object.entries({
        create: "ساخت",
        update: "ویرایش",
        archive: "بایگانی",
        delete: "حذف",
      }).map(([v, t]) => [k + "." + v, t + " " + n])
    )
  ),

  "user.activate": "فعال‌سازی کاربر",
  "user.deactivate": "غیرفعال‌سازی کاربر",
  "user.renew": "تمدید کاربر",
  "user.traffic_add": "افزایش حجم",
  "user.traffic_subtract": "کاهش حجم",
  "user.expiration_add": "افزایش زمان",
  "user.expiration_subtract": "کاهش زمان",
  "tariff.batch_update": "ویرایش گروهی تعرفه",
  "tariff.group_copy": "کپی تعرفه‌های گروه",
  "tariff.group_rates": "تغییر نرخ گروه",
  "tariff.group_transfer": "انتقال گروه",
  "tariff.reservation_cancel": "لغو رزرو",
  "tariff.reservation_purchase": "خرید رزروی",
  "tariff.transfer_rule_update": "ویرایش قانون انتقال",
  "auth.login": "ورود ادمین",
  "auth.logout": "خروج ادمین",
  "admin.create": "ساخت ادمین",
  "admin.update": "ویرایش ادمین",
  "admin.delete": "حذف ادمین",
  "admin.owner_freeze": "فریز ادمین",
  "admin.owner_unfreeze": "رفع فریز ادمین",
  "admin.user_creation_mode_update": "تغییر روش ساخت کاربر",
  "user.create": "ساخت کاربر",
  "user.create_from_plan": "ساخت کاربر از پلن",
  "user.update": "ویرایش کاربر",
  "user.delete": "حذف کاربر",
  "credit.grant": "افزایش اعتبار",
  "credit.reclaim": "پس‌گرفتن اعتبار",
  "trial_quota.reset": "بازنشانی سهمیه تست",
  "device_limit.penalties_update": "ویرایش مراحل محدودیت دستگاه",
};

const localizeAction = (action: string) =>
  actionLabels[action] || "سایر فعالیت‌ها";
const localizeTarget = (type: string) =>
  ({
    plan: "پلن",
    access_group: "گروه دسترسی",
    node: "نود",
    host: "هاست",
    admin: "ادمین",
    user: "کاربر",
    admin_credit: "اعتبار ادمین",
    admin_trial_quota: "سهمیه تست",
  }[type] || "مدیریت سامانه");
const groupName = (a: string) =>
  /^(auth|admin.api_token)/.test(a)
    ? "ورود و امنیت"
    : /^(user|bulk|trial|device_limit)/.test(a)
    ? "کاربران"
    : /^(money|refund|credit|wallet|billing)/.test(a)
    ? "مالی و اعتبار"
    : /^(plan|tariff|access_group|template|owner.pricing)/.test(a)
    ? "پلن و تعرفه"
    : a.startsWith("admin.")
    ? "ادمین‌ها"
    : "تنظیمات و زیرساخت";
const num = (n: number) => n.toLocaleString("fa-IR");
function activity(log: AuditLog) {
  const d = (log.details || {}) as {
    client?: string;
    actions?: { operation: string; amount?: number }[];
    user_ids?: number[];
    success?: number;
    failed?: number;
  };
  let label = actionLabels[log.action] || log.action;
  let target =
    log.target_name || log.target_id || localizeTarget(log.target_type);
  let result =
    log.status === "failed"
      ? "ناموفق"
      : log.status === "success"
      ? "موفق"
      : log.status;
  if (log.action === "auth.login") {
    label =
      log.status === "failed"
        ? "ورود ناموفق"
        : d.client === "dashboard"
        ? "ورود پنل"
        : d.client === "token"
        ? "دریافت توکن"
        : "احراز هویت";
    target = log.ip_address || "مبدأ نامشخص";
    if (log.first_ip) result += " · اولین ورود از این IP";
    if ((log.occurrences || 1) > 1)
      result = num(log.occurrences!) + " بار موفق";
  }
  if (log.action === "bulk.selection.execute") {
    const names: Record<string, string> = {
      activate: "فعال‌سازی",
      deactivate: "غیرفعال‌سازی",
      delete: "حذف",
      add_days: "افزایش مدت",
      subtract_days: "کاهش مدت",
      add_data: "افزایش حجم",
      subtract_data: "کاهش حجم",
    };
    if (Array.isArray(d.actions) && d.actions.length)
      label = d.actions
        .map(
          ({ operation: o, amount: n }) =>
            (names[o] || o) +
            (n
              ? o.endsWith("_data")
                ? " " +
                  (n / 1073741824).toLocaleString("fa-IR", {
                    maximumFractionDigits: 6,
                  }) +
                  " گیگابایت"
                : " " + num(n) + " روز"
              : "")
        )
        .join("، ");
    target = d.user_ids
      ? num(
          d.success != null && d.failed != null
            ? d.success + d.failed
            : d.user_ids.length
        ) + " کاربر"
      : "کاربران انتخابی";
    if (d.success != null && d.failed != null)
      result = num(d.success) + " موفق · " + num(d.failed) + " خطا";
  }
  return {
    label,
    target,
    result,
    danger: log.status === "failed" || Boolean(d.failed),
  };
}
const dayFmt = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
  timeZone: "Asia/Tehran",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const timeFmt = new Intl.DateTimeFormat("fa-IR", {
  timeZone: "Asia/Tehran",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const stamp = (v: string) =>
  new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(v) ? v : v + "Z");
const formatAuditDate = (v: string) =>
  dayFmt.format(stamp(v)) + " · " + timeFmt.format(stamp(v));

const fieldLabels: Record<string, string> = {
  username: "نام کاربری",
  name: "نام",
  status: "وضعیت",
  id: "شناسه",
  data_limit: "حجم (بایت)",
  expire: "انقضا",
  used_traffic: "مصرف (بایت)",
  admin_id: "شناسه ادمین",
  admin_username: "ادمین",
  plan_id: "شناسه پلن",
  plan_name: "پلن",
  access_group_id: "شناسه گروه",
  amount: "مبلغ",
  amount_toman: "مبلغ (تومان)",
  balance_toman: "مانده (تومان)",
  days: "روز",
  duration_days: "مدت (روز)",
  description: "شرح",
  note: "یادداشت",
  reason: "علت",
  count: "تعداد",
  operation_id: "شناسه عملیات",
  enabled: "فعال",
  price_toman: "قیمت (تومان)",
  client: "منبع",
  billing_mode: "مدل حسابداری",
  user_id: "شناسه کاربر",
  group_id: "گروه",
  version: "نسخه",
};
function fields(x: unknown, key = ""): string[][] {
  if (x == null || x === "") return [];
  if (typeof x === "object")
    return Object.entries(x).flatMap(([k, v]) =>
      fields(
        v,
        [
          key,
          Array.isArray(x)
            ? num(+k + 1)
            : fieldLabels[k] || k.split("_").join(" "),
        ]
          .filter(Boolean)
          .join(" / ")
      )
    );
  return [
    [key || "مقدار", typeof x === "boolean" ? (x ? "بله" : "خیر") : String(x)],
  ];
}
function Info({ title, rows }: { title: string; rows: string[][] }) {
  if (!rows.length) return null;
  return (
    <Box>
      <Text fontWeight="bold" mb={1}>
        {title}
      </Text>
      {rows.map(([k, v], i) => (
        <HStack
          key={i}
          justify="space-between"
          py={2}
          borderBottom="1px solid var(--panel-border)"
          sx={{ overflowWrap: "anywhere" }}
        >
          <Text color="var(--panel-text-muted)">{k}</Text>
          <bdi>{v}</bdi>
        </HStack>
      ))}
    </Box>
  );
}
const AuditDetails: FC<{
  log: AuditLog | null;
  isOpen: boolean;
  onClose: () => void;
}> = ({ log, isOpen, onClose }) => {
  const { t, i18n } = useTranslation();
  const bulk = log?.action === "bulk.selection.execute";
  const { userData } = useGetUser();
  const targets = useQuery<{ id: number; username: string; status: string }[]>(
    ["audit-targets", userData.username, log?.id],
    () => fetch("/audit-logs/" + log?.id + "/targets"),
    { enabled: isOpen && bulk, retry: false }
  );
  if (!log) return null;
  const row = activity(log);
  return (
    <Drawer isOpen={isOpen} onClose={onClose} placement="left" size="md">
      <DrawerOverlay bg="var(--panel-overlay)" backdropFilter="blur(5px)" />
      <DrawerContent
        dir={i18n.dir()}
        bg="var(--panel-surface)"
        color="var(--panel-text)"
        borderWidth="1px"
        borderColor="var(--panel-border)"
        borderRadius="16px"
        boxShadow="var(--shadow-elevated)"
      >
        <DrawerHeader pe={14}>
          {row.label}
          {bulk ? " گروهی کاربران" : ""}
        </DrawerHeader>
        <DrawerCloseButton />
        <DrawerBody pb={6}>
          <Stack spacing={5} fontSize="sm">
            <Info
              title="مشخصات عملیات"
              rows={[
                ["انجام‌دهنده", log.admin_username],
                [bulk ? "تعداد کاربران" : "هدف", row.target],
                ["نتیجه", row.result],
                ["زمان تهران", formatAuditDate(log.created_at)],
                ...(log.ip_address && row.target !== log.ip_address
                  ? [["نشانی IP", log.ip_address]]
                  : []),
              ]}
            />
            {bulk &&
              (targets.isLoading ? (
                <Skeleton h="72px" />
              ) : targets.isError ? (
                <Button onClick={() => targets.refetch()}>
                  دریافت دوباره کاربران
                </Button>
              ) : targets.data?.length ? (
                <Info
                  title="نتیجه هر کاربر"
                  rows={targets.data.map((u) => [
                    u.username || "شناسه " + num(u.id),
                    u.status === "SUCCESS"
                      ? "موفق"
                      : u.status === "FAILED"
                      ? "ناموفق"
                      : u.status,
                  ])}
                />
              ) : (
                <Text>نام کاربران در سابقه موجود نیست.</Text>
              ))}
            <Info title="مقدار قبلی" rows={fields(log.previous_value)} />
            <Info title="مقدار جدید" rows={fields(log.new_value)} />
            {!bulk && log.action !== "auth.login" && (
              <Info title="اطلاعات تکمیلی" rows={fields(log.details)} />
            )}
          </Stack>
        </DrawerBody>
      </DrawerContent>
    </Drawer>
  );
};
const AuditActivity: FC = () => {
  const [params] = useSearchParams();
  const { t } = useTranslation();
  const { userData, getUserIsPending } = useGetUser();
  const details = useDisclosure();
  const [selected, setSelected] = useState<AuditLog | null>(null);
  const [page, setPage] = useState(0);
  const [searchInput, setSearchInput] = useState(params.get("search") || "");
  const [expanded, setExpanded] = useState(false);
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);
  const [filters, setFilters] = useState({
    search: "",
    admin: "",
    action: "",
    target: "",
    from: "",
    to: "",
    sort: "newest",
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((current) => ({ ...current, search: searchInput.trim() }));
      setPage(0);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const queryString = useMemo(() => {
    const params = new URLSearchParams({
      offset: String(page * PAGE_SIZE),
      limit: String(PAGE_SIZE),
      sort: filters.sort,
    });
    params.set(expanded ? "mark_first" : "compact", "true");
    if (filters.search) params.set("search", filters.search);
    if (filters.admin) params.set("admin_username", filters.admin);
    if (filters.action) params.set("action", filters.action);
    if (filters.target) params.set("target", filters.target);
    if (filters.from) params.set("shamsi_from", filters.from);
    if (filters.to) params.set("shamsi_to", filters.to);
    return params.toString();
  }, [filters, page, expanded]);

  const optionsQuery = useQuery<AuditLogOptions>(
    ["audit-log-options", userData.username],
    () => fetch("/audit-logs/options"),
    { enabled: !getUserIsPending }
  );
  const logsQuery = useQuery<AuditLogList, Error>(
    ["audit-logs", userData.username, queryString],
    () => fetch(`/audit-logs?${queryString}`),
    {
      retry: false,
      enabled:
        !getUserIsPending &&
        [filters.from, filters.to].every(
          (v) => !v || /^[0-9۰-۹]{4}[/-][0-9۰-۹]{1,2}[/-][0-9۰-۹]{1,2}$/.test(v)
        ),
    }
  );
  const logs = logsQuery.data?.logs || [];
  const total = logsQuery.data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const setFilter = (key: keyof typeof filters, value: string) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(0);
  };
  const clearFilters = () => {
    setExpanded(false);
    setSearchInput("");
    setFilters({
      search: "",
      admin: "",
      action: "",
      target: "",
      from: "",
      to: "",
      sort: "newest",
    });
    setPage(0);
  };
  const showDetails = (log: AuditLog) => {
    setSelected(log);
    details.onOpen();
  };
  const advancedFilterCount = [
    filters.admin,
    filters.action,
    filters.target,
    filters.sort !== "newest" ? filters.sort : "",
  ].filter(Boolean).length;

  return (
    <>
      <Card
        bg="var(--panel-surface)"
        color="var(--panel-text)"
        borderWidth="1px"
        borderColor="var(--panel-border)"
        borderRadius="var(--radius-panel)"
        boxShadow="panel"
        overflow="hidden"
      >
        <Box
          className="audit-tools"
          p={3}
          borderBottomWidth="1px"
          borderColor="var(--panel-border)"
        >
          <div className="audit-bar">
            <HStack className="audit-basic" gap={2} flexWrap="wrap">
              <InputGroup flex="1" minW={{ base: "100%", md: "260px" }}>
                <InputLeftElement
                  pointerEvents="none"
                  color="var(--panel-text-muted)"
                >
                  <SearchIcon />
                </InputLeftElement>
                <Input
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="جستجوی عملیات، ادمین یا IP"
                  aria-label="جستجوی فعالیت‌ها"
                  minH="44px"
                />
              </InputGroup>
              <FormControl w={{ base: "calc(50% - 5px)", lg: "140px" }}>
                <FormLabel srOnly>{t("audit.fromDate")}</FormLabel>
                <Input
                  placeholder="از تاریخ"
                  dir="ltr"
                  value={filters.from}
                  onChange={(e) => setFilter("from", e.target.value)}
                />
              </FormControl>
              <FormControl w={{ base: "calc(50% - 5px)", lg: "140px" }}>
                <FormLabel srOnly>{t("audit.toDate")}</FormLabel>
                <Input
                  placeholder="تا تاریخ"
                  dir="ltr"
                  value={filters.to}
                  onChange={(e) => setFilter("to", e.target.value)}
                />
              </FormControl>
              <Checkbox
                size="sm"
                isChecked={expanded}
                onChange={(e) => {
                  setExpanded(e.target.checked);
                  setPage(0);
                }}
              >
                نمایش ورودهای تکراری
              </Checkbox>
              <Button
                className="audit-toggle"
                minH="44px"
                variant="outline"
                borderColor="var(--panel-border)"
                onClick={() => setAdvancedFiltersOpen((value) => !value)}
                aria-expanded={advancedFiltersOpen}
              >
                {advancedFiltersOpen
                  ? "بستن فیلتر"
                  : `فیلتر${
                      advancedFilterCount ? ` (${advancedFilterCount})` : ""
                    }`}
              </Button>
            </HStack>

            <div className="audit-extra" data-open={advancedFiltersOpen}>
              <FormControl>
                <FormLabel fontSize="xs">{t("audit.admin")}</FormLabel>
                <Select
                  value={filters.admin}
                  onChange={(e) => setFilter("admin", e.target.value)}
                >
                  <option value="">{t("audit.allAdmins")}</option>
                  {optionsQuery.data?.admins.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </Select>
              </FormControl>
              <FormControl>
                <FormLabel fontSize="xs">{t("audit.action")}</FormLabel>
                <Select
                  value={filters.action}
                  onChange={(e) => setFilter("action", e.target.value)}
                >
                  <option value="">{t("audit.allActions")}</option>
                  {Array.from(
                    new Set(optionsQuery.data?.actions.map(groupName))
                  ).map((group) => (
                    <optgroup key={group} label={group}>
                      {optionsQuery.data?.actions
                        .filter((a) => groupName(a) === group)
                        .map((a) => (
                          <option key={a} value={a}>
                            {actionLabels[a] || a}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </Select>
              </FormControl>
              <FormControl>
                <FormLabel fontSize="xs">{t("audit.target")}</FormLabel>
                <Input
                  value={filters.target}
                  onChange={(e) => setFilter("target", e.target.value)}
                  placeholder={t("audit.targetPlaceholder")}
                />
              </FormControl>

              <FormControl>
                <FormLabel fontSize="xs">{t("audit.sort")}</FormLabel>
                <Select
                  value={filters.sort}
                  onChange={(e) => setFilter("sort", e.target.value)}
                >
                  <option value="newest">{t("audit.newest")}</option>
                  <option value="oldest">{t("audit.oldest")}</option>
                </Select>
              </FormControl>
            </div>
            {Boolean(
              searchInput ||
                filters.from ||
                filters.to ||
                expanded ||
                advancedFilterCount
            ) && (
              <Button
                className="audit-reset"
                size="sm"
                variant="ghost"
                onClick={clearFilters}
              >
                {t("audit.clear")}
              </Button>
            )}
          </div>
        </Box>

        {logsQuery.isError && (
          <Alert status="error" m={4} w="auto">
            <AlertIcon />
            {t("audit.loadFailed")}
            <Button size="sm" ms="auto" onClick={() => logsQuery.refetch()}>
              {t("retry")}
            </Button>
          </Alert>
        )}
        {logsQuery.isLoading ? (
          <Stack p={5}>
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton
                key={index}
                startColor="var(--panel-nested)"
                endColor="var(--panel-border)"
                h="56px"
                borderRadius="9px"
              />
            ))}
          </Stack>
        ) : logs.length === 0 ? (
          <VStack py={16} px={5} spacing={3}>
            <Box
              p={3}
              borderRadius="full"
              bg="rgba(6,182,212,.1)"
              color="var(--panel-info)"
            >
              <AuditIcon />
            </Box>
            <Text fontWeight="700">{t("audit.empty")}</Text>
            <Text
              color="var(--panel-text-muted)"
              fontSize="sm"
              textAlign="center"
            >
              {t("audit.emptyHelp")}
            </Text>
          </VStack>
        ) : (
          <>
            <div className="audit-stream" dir="rtl">
              {logs.map((log, i) => {
                const date = dayFmt.format(stamp(log.created_at));
                const row = activity(log);
                return (
                  <Fragment key={log.id}>
                    {(!i ||
                      dayFmt.format(stamp(logs[i - 1].created_at)) !==
                        date) && <h3 dir="ltr">{date}</h3>}
                    <button
                      type="button"
                      className="audit-event"
                      onClick={() => showDetails(log)}
                    >
                      <time dir="ltr">
                        {timeFmt.format(stamp(log.created_at))}
                      </time>
                      <span>
                        <strong>{row.label}</strong>
                        <bdi title={row.target}>{row.target}</bdi>
                      </span>
                      <span>
                        <bdi title={log.admin_username}>
                          {log.admin_username}
                        </bdi>
                        <small
                          className={
                            row.danger ? "err" : log.first_ip ? "warn" : ""
                          }
                        >
                          {row.result}
                        </small>
                      </span>
                    </button>
                  </Fragment>
                );
              })}
            </div>
          </>
        )}

        <HStack
          justify="space-between"
          p={2}
          borderTopWidth="1px"
          borderColor="var(--panel-border)"
          gap={3}
        >
          <Text fontSize="sm" color="var(--panel-text-muted)">
            {num(total)} ردیف ·{" "}
            {t("audit.page", { current: page + 1, total: pages })}
          </Text>
          <HStack>
            <Button
              aria-label={t("previous")}
              size="sm"
              minW="40px"
              variant="outline"
              borderColor="var(--panel-border-strong)"
              isDisabled={page === 0}
              onClick={() => setPage((value) => value - 1)}
            >
              <ChevronRightIcon width={16} />
            </Button>
            <Button
              aria-label={t("next")}
              size="sm"
              minW="40px"
              variant="outline"
              borderColor="var(--panel-border-strong)"
              isDisabled={(page + 1) * PAGE_SIZE >= total}
              onClick={() => setPage((value) => value + 1)}
            >
              <ChevronLeftIcon width={16} />
            </Button>
          </HStack>
        </HStack>
      </Card>
      <AuditDetails
        log={selected}
        isOpen={details.isOpen}
        onClose={details.onClose}
      />
    </>
  );
};

export const AuditLogs: FC = () => {
  const [params, setParams] = useSearchParams();
  const tabs = ["sales", "activity", "requests"];
  const active =
    params.get("tab") === "finance"
      ? "sales"
      : params.get("tab") === "alerts"
      ? "requests"
      : params.get("tab") || (params.has("search") ? "activity" : "sales");
  return (
    <AppShell>
      <PageHeader title="گزارش‌ها" />
      <Tabs
        index={Math.max(0, tabs.indexOf(active))}
        onChange={(i) => setParams({ tab: tabs[i] })}
        colorScheme="primary"
        isLazy
        lazyBehavior="unmount"
      >
        <TabList
          aria-label="بخش گزارش‌ها"
          mb={3}
          display={{ base: "grid", md: "flex" }}
          gridTemplateColumns="1fr 1fr 1.3fr"
          gap={1}
          borderBottom="none"
        >
          {["فروش و مالی", "فعالیت‌ها", "درخواست‌ها و هشدارها"].map((t) => (
            <Tab
              minH="44px"
              borderRadius="6px"
              border="1px solid transparent"
              _selected={{
                bg: "var(--panel-nested)",
                color: "var(--panel-info)",
                borderColor: "var(--panel-border-strong)",
              }}
              fontSize={{ base: "xs", md: "sm" }}
              px={1}
              key={t}
            >
              {t}
            </Tab>
          ))}
        </TabList>
        <TabPanels>
          <TabPanel p={0}>
            <Reports initialFinance={params.get("tab") === "finance"} />
          </TabPanel>
          <TabPanel p={0}>
            <AuditActivity key={params.get("search") || ""} />
          </TabPanel>
          <TabPanel p={0}>
            <RequestsAlerts showTitle={false} view="all" />
          </TabPanel>
        </TabPanels>
      </Tabs>
    </AppShell>
  );
};
export default AuditLogs;
