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
import { AuditLog, AuditLogList, AuditLogOptions, AuditValue } from "types/Audit";

const SearchIcon = chakra(MagnifyingGlassIcon, { baseStyle: { w: 4, h: 4 } });
const AuditIcon = chakra(DocumentMagnifyingGlassIcon, { baseStyle: { w: 5, h: 5 } });
const FilterIcon = chakra(FunnelIcon, { baseStyle: { w: 4, h: 4 } });
const PAGE_SIZE = 25;

const actionLabels: Record<string, string> = {
  "admin.activate":"فعال‌سازی ادمین","admin.api_token_create":"ساخت کلید رابط","admin.api_token_revoke":"ابطال کلید رابط",
  "admin.billing_mode_assign":"تغییر مدل حسابداری","admin.child_create":"ساخت زیرمجموعه","admin.external_api":"دسترسی رابط خارجی",
  "admin.orphan_repair":"اصلاح سرپرست","admin.referral_attribution_remove":"حذف معرف","admin.referral_attribution_update":"تغییر معرف",
  "admin.renewal_policy_update":"تغییر سیاست تمدید","admin.reparent":"تغییر سرپرست","admin.resume":"رفع تعلیق","admin.suspend":"تعلیق ادمین",
  "admin.usage_reset":"بازنشانی مصرف","admin.users_disable_bulk":"غیرفعال‌سازی کاربران",
  "bulk.activate":"فعال‌سازی گروهی","bulk.deactivate":"غیرفعال‌سازی گروهی","bulk.delete":"حذف گروهی","bulk.delete_expired":"حذف منقضی‌ها","bulk.delete_limited":"حذف حجم‌تمام‌ها",
  "bulk.job.create":"ثبت کار گروهی","bulk.job.execute":"اجرای کار گروهی","bulk.selection.execute":"اجرای عملیات انتخابی","bulk.traffic_reset":"بازنشانی گروهی مصرف",
  "core.restart":"راه‌اندازی مجدد هسته","device_limit.settings_update":"تنظیم محدودیت دستگاه","device_limit.slot_update":"تغییر ظرفیت دستگاه","device_limit.strikes_reset":"پاک‌کردن تخلفات","device_limit.unblock":"رفع مسدودی دستگاه","device_limit.warning_delete":"حذف اخطار",
  "money.grant":"شارژ تومانی","money.reclaim":"برداشت تومانی","node.reconnect":"اتصال دوباره نود","owner.pricing_update":"ویرایش قیمت‌گذاری","plan.version_create":"ثبت نسخه پلن",
  "refund.request_create":"درخواست بازگشت اعتبار","settings.core_inbound_rename":"تغییر نام ورودی","settings.core_update":"تنظیمات هسته","settings.hosts_update":"تنظیم هاست‌ها","settings.watchdog_test":"آزمون پایش","settings.watchdog_update":"تنظیم پایش",
  "trial.cleanup":"پاک‌سازی تست‌ها","user.deletion_decision":"تصمیم حذف کاربر","user.deletion_request":"درخواست حذف کاربر","user.next_plan_activate":"فعال‌سازی رزرو","user.owner_change":"تغییر مالک کاربر","user.renew_from_plan":"تمدید از پلن","user.subscription_revoke":"ابطال اشتراک","user.traffic_reset":"بازنشانی مصرف کاربر",
  "tariff.template_update":"ویرایش الگوی تعرفه","tariff.offer_update":"ویرایش تعرفه","tariff.offer_create":"ساخت تعرفه","tariff.template_create":"ساخت الگوی تعرفه",
  ...Object.fromEntries(Object.entries({access_group:"گروه دسترسی",node:"نود",host:"هاست",template:"الگو",plan:"پلن",plan_category:"دسته پلن"}).flatMap(([k,n])=>Object.entries({create:"ساخت",update:"ویرایش",archive:"بایگانی",delete:"حذف"}).map(([v,t])=>[k+"."+v,t+" "+n]))),

  "user.activate":"فعال‌سازی کاربر","user.deactivate":"غیرفعال‌سازی کاربر","user.renew":"تمدید کاربر","user.traffic_add":"افزایش حجم","user.traffic_subtract":"کاهش حجم","user.expiration_add":"افزایش زمان","user.expiration_subtract":"کاهش زمان",
  "tariff.batch_update":"ویرایش گروهی تعرفه","tariff.group_copy":"کپی تعرفه‌های گروه","tariff.group_rates":"تغییر نرخ گروه","tariff.group_transfer":"انتقال گروه","tariff.reservation_cancel":"لغو رزرو","tariff.reservation_purchase":"خرید رزروی","tariff.transfer_rule_update":"ویرایش قانون انتقال",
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

const localizeAction = (action: string) => actionLabels[action] || "سایر فعالیت‌ها";
const localizeTarget = (type: string) => ({ plan: "پلن", access_group:"گروه دسترسی", node:"نود", host:"هاست", admin: "ادمین", user: "کاربر", admin_credit: "اعتبار ادمین", admin_trial_quota: "سهمیه تست" }[type] || "مدیریت سامانه");
const localizeDescription = (log: AuditLog) => {
  const actor = log.admin_username;
  const target = log.target_name || log.target_id || "—";
  const known: Record<string, string> = {
    "auth.login": `${actor} وارد پنل شد.`,
    "auth.logout": `${actor} از پنل خارج شد.`,
    "admin.owner_freeze": `${actor} ادمین ${target} و زیرشاخه‌اش را فریز کرد.`,
    "admin.owner_unfreeze": `${actor} فریز ادمین ${target} را برداشت.`,
    "trial_quota.reset": `${actor} سهمیه تست ${target} را بازنشانی کرد.`,
    "user.create": `${actor} کاربر ${target} را ساخت.`,
    "user.create_from_plan": `${actor} کاربر ${target} را از پلن ساخت.`,
    "user.update": `${actor} کاربر ${target} را ویرایش کرد.`,
    "admin.create": `${actor} ادمین ${target} را ساخت.`,
    "admin.update": `${actor} ادمین ${target} را ویرایش کرد.`,
    "credit.grant": `${actor} اعتبار ${target} را افزایش داد.`,
    "credit.reclaim": `${actor} از اعتبار ${target} پس گرفت.`,
    "device_limit.penalties_update": `${actor} مراحل محدودیت دستگاه را ویرایش کرد.`,
  };
  return known[log.action] || `${localizeAction(log.action)} برای ${target}`;
};

const formatAuditDate = (value: string) => {
  const normalized = /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : `${value}Z`;
  return new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
    .format(new Date(normalized))
    .replace("،", " -");
};

const actionTone = (action: string, status: string) => {
  if (status === "failed") return { bg: "rgba(239,68,68,.15)", color: "var(--panel-danger)", border: "rgba(248,113,113,.35)" };
  if (action.includes("delete") || action.includes("deactivate")) return { bg: "rgba(239,68,68,.12)", color: "var(--panel-danger)", border: "rgba(248,113,113,.3)" };
  if (action.includes("create") || action.includes("activate")) return { bg: "rgba(34,197,94,.12)", color: "var(--panel-success)", border: "rgba(74,222,128,.3)" };
  if (action.includes("traffic") || action.includes("expiration") || action.includes("renew")) return { bg: "rgba(6,182,212,.13)", color: "var(--panel-info)", border: "rgba(34,211,238,.3)" };
  if (action.startsWith("bulk")) return { bg: "rgba(59,130,246,.14)", color: "var(--panel-info)", border: "rgba(96,165,250,.34)" };
  return { bg: "var(--panel-muted-soft)", color: "var(--panel-text-body)", border: "var(--panel-border)" };
};

const prettyJson = (value: AuditValue) => value == null ? "—" : JSON.stringify(value, null, 2);

const ActionBadge: FC<{ log: AuditLog }> = ({ log }) => {
  const tone = actionTone(log.action, log.status);
  return (
    <Badge px={2.5} py={1} borderRadius="full" textTransform="none" bg={tone.bg} color={tone.color} borderWidth="1px" borderColor={tone.border} fontFamily="mono" fontSize="xs">
      {localizeAction(log.action)}
    </Badge>
  );
};

const ValuePanel: FC<{ title: string; value: AuditValue; accent: string }> = ({ title, value, accent }) => (
  <Box minW={0} bg="var(--panel-nested)" borderWidth="1px" borderColor="var(--panel-border)" borderRadius="12px" overflow="hidden">
    <Text px={4} py={2.5} color={accent} bg="var(--panel-muted-soft)" fontSize="xs" fontWeight="700" >{title}</Text>
    <Code display="block" maxH="280px" overflow="auto" p={4} bg="transparent" color="var(--panel-text-body)" whiteSpace="pre-wrap" wordBreak="break-word" fontSize="xs" lineHeight="1.8" dir="ltr">
      {prettyJson(value)}
    </Code>
  </Box>
);

const AuditDetails: FC<{ log: AuditLog | null; isOpen: boolean; onClose: () => void }> = ({ log, isOpen, onClose }) => {
  const { t, i18n } = useTranslation();
  if (!log) return null;
  return (
    <Drawer isOpen={isOpen} onClose={onClose} placement="left" size="md">
      <DrawerOverlay bg="var(--panel-overlay)" backdropFilter="blur(5px)" />
      <DrawerContent dir={i18n.dir()}  bg="var(--panel-surface)" color="var(--panel-text)" borderWidth="1px" borderColor="var(--panel-border)" borderRadius="16px" boxShadow="var(--shadow-elevated)">
        <DrawerHeader pe={14}>
          <HStack flexWrap="wrap"><ActionBadge log={log} /><Text fontSize="lg">{t("audit.detailsTitle")}</Text></HStack>
        </DrawerHeader>
        <DrawerCloseButton />
        <DrawerBody pb={6}>
          <Stack spacing={4}>
            <Box className="console-form-section" p={4}>
              <Text fontWeight="700" lineHeight="1.7">{localizeDescription(log)}</Text>
              <SimpleGrid columns={{ base: 1, sm: 2, lg: 4 }} gap={3} mt={3} fontSize="sm">
                <Box><Text color="var(--panel-text-muted)" fontSize="xs">{t("audit.admin")}</Text><Text mt={1}>{log.admin_username}</Text></Box>
                <Box><Text color="var(--panel-text-muted)" fontSize="xs">{t("audit.target")}</Text><Text mt={1}>{log.target_name || log.target_id || "—"}</Text></Box>
                <Box><Text color="var(--panel-text-muted)" fontSize="xs">{t("audit.ip")}</Text><Text mt={1} dir="ltr">{log.ip_address || "—"}</Text></Box>
                <Box><Text color="var(--panel-text-muted)" fontSize="xs">{t("audit.date")}</Text><Text mt={1} dir="ltr">{formatAuditDate(log.created_at)}</Text></Box>
              </SimpleGrid>
            </Box>
            <SimpleGrid columns={1} gap={4}>
              <ValuePanel title={t("audit.previousValue")} value={log.previous_value} accent="var(--panel-warning)" />
              <ValuePanel title={t("audit.newValue")} value={log.new_value} accent="var(--panel-success)" />
            </SimpleGrid>
            <ValuePanel title={t("audit.metadata")} value={log.details} accent="var(--panel-info)" />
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
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);
  const [filters, setFilters] = useState({ search: "", admin: "", action: "", target: "", from: "", to: "", sort: "newest" });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((current) => ({ ...current, search: searchInput.trim() }));
      setPage(0);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const queryString = useMemo(() => {
    const params = new URLSearchParams({ offset: String(page * PAGE_SIZE), limit: String(PAGE_SIZE), sort: filters.sort });
    if (filters.search) params.set("search", filters.search);
    if (filters.admin) params.set("admin_username", filters.admin);
    if (filters.action) params.set("action", filters.action);
    if (filters.target) params.set("target", filters.target);
    if (filters.from) params.set("shamsi_from", filters.from);
    if (filters.to) params.set("shamsi_to", filters.to);
    return params.toString();
  }, [filters, page]);

  const optionsQuery = useQuery<AuditLogOptions>(["audit-log-options",userData.username], () => fetch("/audit-logs/options"), { enabled: !getUserIsPending });
  const logsQuery = useQuery<AuditLogList, Error>(["audit-logs", userData.username, queryString], () => fetch(`/audit-logs?${queryString}`), { retry:false, enabled: !getUserIsPending && [filters.from,filters.to].every(v=>!v||/^[0-9۰-۹]{4}[/-][0-9۰-۹]{1,2}[/-][0-9۰-۹]{1,2}$/.test(v)) });
  const logs = logsQuery.data?.logs || [];
  const total = logsQuery.data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const setFilter = (key: keyof typeof filters, value: string) => { setFilters((current) => ({ ...current, [key]: value })); setPage(0); };
  const clearFilters = () => { setSearchInput(""); setFilters({ search: "", admin: "", action: "", target: "", from: "", to: "", sort: "newest" }); setPage(0); };
  const showDetails = (log: AuditLog) => { setSelected(log); details.onOpen(); };
  const advancedFilterCount = [filters.admin, filters.action, filters.target, filters.from, filters.to, filters.sort !== "newest" ? filters.sort : ""].filter(Boolean).length;

  return (
    <>


      <Card bg="var(--panel-surface)" color="var(--panel-text)" borderWidth="1px" borderColor="var(--panel-border)" borderRadius="var(--radius-panel)" boxShadow="panel" overflow="hidden">
        <Box className="console-toolbar" p={{ base: 4, md: 5 }} borderBottomWidth="1px" borderColor="var(--panel-border)">
          <HStack mb={3} color="var(--panel-text-body)"><FilterIcon /><Text fontWeight="700">{t("audit.filters")}</Text><Text ms="auto" fontSize="xs" color="var(--panel-text-muted)">{t("audit.resultCount", { count: total })}</Text></HStack>
          <HStack align="stretch" gap={2} flexWrap={{ base: "wrap", md: "nowrap" }}>
          <InputGroup flex="1" minW={{ base: "100%", md: "260px" }}>
            <InputLeftElement pointerEvents="none" color="var(--panel-text-muted)"><SearchIcon /></InputLeftElement>
            <Input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder={t("audit.searchPlaceholder")} minH="44px" />
          </InputGroup>
          <Button minH="44px" variant="outline" borderColor="var(--panel-border)" onClick={() => setAdvancedFiltersOpen((value) => !value)} aria-expanded={advancedFiltersOpen}>{advancedFiltersOpen ? "بستن فیلترها" : `فیلترهای بیشتر${advancedFilterCount ? ` (${advancedFilterCount})` : ""}`}</Button>
          </HStack>
          <Collapse in={advancedFiltersOpen} animateOpacity>
          <SimpleGrid columns={{ base: 1, sm: 2, xl: 6 }} gap={3} mt={3}>
            <FormControl><FormLabel fontSize="xs">{t("audit.admin")}</FormLabel><Select value={filters.admin} onChange={(e) => setFilter("admin", e.target.value)}><option value="">{t("audit.allAdmins")}</option>{optionsQuery.data?.admins.map((item) => <option key={item} value={item}>{item}</option>)}</Select></FormControl>
            <FormControl><FormLabel fontSize="xs">{t("audit.action")}</FormLabel><Select value={filters.action} onChange={(e) => setFilter("action", e.target.value)}><option value="">{t("audit.allActions")}</option>{optionsQuery.data?.actions.map((item) => <option key={item} value={item}>{localizeAction(item)}</option>)}</Select></FormControl>
            <FormControl><FormLabel fontSize="xs">{t("audit.target")}</FormLabel><Input value={filters.target} onChange={(e) => setFilter("target", e.target.value)} placeholder={t("audit.targetPlaceholder")} /></FormControl>
            <FormControl><FormLabel fontSize="xs">{t("audit.fromDate")}</FormLabel><Input placeholder="۱۴۰۵/۰۱/۰۱" dir="ltr" value={filters.from} onChange={(e) => setFilter("from", e.target.value)} /></FormControl>
            <FormControl><FormLabel fontSize="xs">{t("audit.toDate")}</FormLabel><Input placeholder="۱۴۰۵/۰۱/۰۱" dir="ltr" value={filters.to} onChange={(e) => setFilter("to", e.target.value)} /></FormControl>
            <FormControl><FormLabel fontSize="xs">{t("audit.sort")}</FormLabel><Select value={filters.sort} onChange={(e) => setFilter("sort", e.target.value)}><option value="newest">{t("audit.newest")}</option><option value="oldest">{t("audit.oldest")}</option></Select></FormControl>
          </SimpleGrid>
          <HStack mt={4} justify="end" flexWrap="wrap">
            <Button size="sm" variant="ghost" onClick={clearFilters}>{t("audit.clear")}</Button>
          </HStack>
          </Collapse>
        </Box>

        {logsQuery.isError && <Alert status="error" m={4} w="auto"><AlertIcon />{t("audit.loadFailed")}<Button size="sm" ms="auto" onClick={() => logsQuery.refetch()}>{t("retry")}</Button></Alert>}
        {logsQuery.isLoading ? (
          <Stack p={5}>{Array.from({ length: 6 }).map((_, index) => <Skeleton key={index} startColor="var(--panel-nested)" endColor="var(--panel-border)" h="56px" borderRadius="9px" />)}</Stack>
        ) : logs.length === 0 ? (
          <VStack py={16} px={5} spacing={3}><Box p={3} borderRadius="full" bg="rgba(6,182,212,.1)" color="var(--panel-info)"><AuditIcon /></Box><Text fontWeight="700">{t("audit.empty")}</Text><Text color="var(--panel-text-muted)" fontSize="sm" textAlign="center">{t("audit.emptyHelp")}</Text></VStack>
        ) : (
          <>
            <TableContainer display={{ base: "none", lg: "block" }}>
              <Table size="sm"><Thead><Tr><Th>{t("audit.admin")}</Th><Th>{t("audit.action")}</Th><Th>{t("audit.target")}</Th><Th>{t("audit.description")}</Th><Th>{t("audit.date")}</Th><Th textAlign="end">{t("audit.details")}</Th></Tr></Thead>
                <Tbody>{logs.map((log) => <Tr key={log.id} _hover={{ bg: "rgba(6,182,212,.035)" }}>
                  <Td><Text color="var(--panel-text)" fontWeight="700">{log.admin_username}</Text></Td>
                  <Td><ActionBadge log={log} /></Td>
                  <Td py={2}><Text maxW="170px" noOfLines={1}>{log.target_name || log.target_id || "—"}</Text><Text color="var(--panel-text-muted)" fontSize="xs">{localizeTarget(log.target_type)}</Text></Td>
                  <Td py={2} maxW="430px"><Text noOfLines={1} lineHeight="1.6">{localizeDescription(log)}</Text></Td>
                  <Td whiteSpace="nowrap"><HStack spacing={1.5}><ClockIcon width={15} color="var(--panel-info)" aria-hidden="true" /><Text dir="ltr" fontSize="xs">{formatAuditDate(log.created_at)}</Text></HStack></Td>
                  <Td textAlign="end"><Button size="xs" variant="outline" borderColor="var(--panel-border-strong)" onClick={() => showDetails(log)}>{t("audit.details")}</Button></Td>
                </Tr>)}</Tbody>
              </Table>
            </TableContainer>

            <Stack display={{ base: "flex", lg: "none" }} divider={<Divider borderColor="var(--panel-border)" />} spacing={0}>
              {logs.map((log) => <Box key={log.id} p={3} role="group">
                <HStack justify="space-between" align="start" gap={3}><Box minW={0}><Text color="var(--panel-text)" fontWeight="700" noOfLines={1}>{log.admin_username}</Text><Text color="var(--panel-text-muted)" fontSize="xs" mt={1} noOfLines={1}>{log.target_name || log.target_id || localizeTarget(log.target_type)}</Text></Box><ActionBadge log={log} /></HStack>
                <Text my={2} lineHeight="1.6" fontSize="sm">{localizeDescription(log)}</Text>
                <HStack justify="space-between" align="center" gap={3}><Text dir="ltr" color="var(--panel-text-muted)" fontSize="xs">{formatAuditDate(log.created_at)}</Text><Button size="sm" minH="40px" variant="outline" borderColor="var(--panel-border-strong)" onClick={() => showDetails(log)}>{t("audit.details")}</Button></HStack>
              </Box>)}
            </Stack>
          </>
        )}

        <HStack justify="space-between" p={4} borderTopWidth="1px" borderColor="var(--panel-border)" gap={3}>
          <Text fontSize="sm" color="var(--panel-text-muted)">{t("audit.page", { current: page + 1, total: pages })}</Text>
          <HStack><Button aria-label={t("previous")} size="sm" minW="40px" variant="outline" borderColor="var(--panel-border-strong)" isDisabled={page === 0} onClick={() => setPage((value) => value - 1)}><ChevronRightIcon width={16} /></Button><Button aria-label={t("next")} size="sm" minW="40px" variant="outline" borderColor="var(--panel-border-strong)" isDisabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage((value) => value + 1)}><ChevronLeftIcon width={16} /></Button></HStack>
        </HStack>
      </Card>
      <AuditDetails log={selected} isOpen={details.isOpen} onClose={details.onClose} />
    </>
  );
};

export const AuditLogs: FC = () => {
  const [params, setParams] = useSearchParams();
  const tabs = ["sales","activity","requests"];
  const active = params.get("tab")==="finance"?"sales":params.get("tab")==="alerts"?"requests":params.get("tab") || (params.has("search")?"activity":"sales");
  return <AppShell><PageHeader title="گزارش‌ها" />
    <Tabs index={Math.max(0,tabs.indexOf(active))} onChange={i=>setParams({tab:tabs[i]})} colorScheme="primary" isLazy lazyBehavior="unmount">
      <TabList aria-label="بخش گزارش‌ها" mb={3} display={{base:"grid",md:"flex"}} gridTemplateColumns="1fr 1fr 1.3fr" gap={1} borderBottom="none">{["فروش و مالی","فعالیت‌ها","درخواست‌ها و هشدارها"].map(t=><Tab minH="44px" borderRadius="6px" border="1px solid transparent" _selected={{bg:"var(--panel-nested)",color:"var(--panel-info)",borderColor:"var(--panel-border-strong)"}} fontSize={{base:"xs",md:"sm"}} px={1} key={t}>{t}</Tab>)}</TabList>
      <TabPanels>
        <TabPanel p={0}><Reports initialFinance={params.get("tab")==="finance"} /></TabPanel>
        <TabPanel p={0}><AuditActivity key={params.get("search") || ""} /></TabPanel>
        <TabPanel p={0}><RequestsAlerts showTitle={false} view="all" /></TabPanel>
      </TabPanels>
    </Tabs>
  </AppShell>;
};
export default AuditLogs;
