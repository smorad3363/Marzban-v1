import {
  Alert,
  AlertDescription,
  AlertIcon,
  Badge,
  Box,
  Button,
  Checkbox,
  FormControl,
  FormLabel,
  Grid,
  HStack,
  IconButton,
  Input,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalHeader,
  ModalOverlay,
  Select,
  Skeleton,
  Stack,
  Switch,
  Text,
  Textarea,
  Tooltip,
  VStack,
  useToast,
} from "@chakra-ui/react";
import {
  ArrowPathIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  FetchNodesQueryKey,
  getNodeDefaultValues,
  NodeSchema,
  NodeType,
  NodeWatchdogSettings,
  useNodes,
  useNodesQuery,
} from "contexts/NodesContext";
import { FC, useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { useMutation, useQuery, useQueryClient } from "react-query";
import { fetch } from "service/http";
import { Status } from "types/User";
import {
  generateErrorMessage,
  generateSuccessMessage,
} from "utils/toastHandler";
import { NodeModalStatusBadge } from "./NodeModalStatusBadge";
import { FormSection } from "design-system/Console";

type NodeBandwidthEntry = {
  node_id: number | null;
  node_name: string;
  state: "online" | "warming_up" | "stale" | "offline" | string;
  sampled_at: string | null;
  sample_age_seconds: number | null;
  uplink_bps: number;
  downlink_bps: number;
  total_bps: number;
  peak_5m_uplink_bps: number;
  peak_5m_downlink_bps: number;
};

type BandwidthResponse = {
  nodes: NodeBandwidthEntry[];
  total_uplink_bps: number;
  total_downlink_bps: number;
  total_bps: number;
  online_nodes: number;
  total_nodes: number;
};

type NodeTrafficAverage = {
  uplink_bytes: number;
  downlink_bytes: number;
  sample_seconds: number;
  sample_count: number;
  uplink_bps: number;
  downlink_bps: number;
  total_bps: number;
};

type NodeOperationsEntry = {
  node_id: number;
  node_name: string;
  status: Status;
  operational_state: string;
  message: string | null;
  xray_version: string | null;
  last_status_change: string | null;
  live: NodeBandwidthEntry;
  average_1h: NodeTrafficAverage;
  average_24h: NodeTrafficAverage;
};

type NodesOperationsResponse = {
  nodes: NodeOperationsEntry[];
};

type NodeTrafficPoint = {
  bucket_start: string;
  uplink_bps: number;
  downlink_bps: number;
  total_bps: number;
  sample_seconds: number;
  sample_count: number;
};

type NodeTrafficHistoryResponse = {
  node_id: number;
  window_minutes: number;
  points: NodeTrafficPoint[];
};

type NodeEventEntry = {
  id: number;
  occurred_at: string;
  received_at: string;
  event_type: string;
  severity: string;
  reason_code: string | null;
  trigger_reason: string | null;
  root_cause: string | null;
  source: string;
  message: string | null;
  previous_state: string | null;
  new_state: string | null;
  reconnect_mode: string | null;
  reconnect_attempt: number | null;
  reconnect_result: string | null;
  downtime_seconds: number | null;
  runtime_version: string | null;
  metadata: unknown;
};

type NodeEventsResponse = {
  node_id: number;
  events: NodeEventEntry[];
  total: number;
  offset: number;
  limit: number;
};

type NodeRow = {
  key: string;
  name: string;
  node: NodeType | null;
  bandwidth?: NodeBandwidthEntry;
  operation?: NodeOperationsEntry;
  status: Status;
  editable: boolean;
};

type StatusFilter = "all" | "connected" | "connecting" | "disabled" | "error";
type SortMode = "name" | "status" | "traffic" | "avg_1h" | "avg_24h";

const formatRate = (value?: number | null) => {
  const safe = Number.isFinite(value) && Number(value) > 0 ? Number(value) : 0;
  const units = ["bps", "Kbps", "Mbps", "Gbps", "Tbps"];
  let amount = safe;
  let unit = 0;
  while (amount >= 1000 && unit < units.length - 1) {
    amount /= 1000;
    unit += 1;
  }
  return `${new Intl.NumberFormat("fa-IR", {
    maximumFractionDigits: unit === 0 ? 0 : 1,
  }).format(amount)} ${units[unit]}`;
};

const bandwidthStateToStatus = (state?: string): Status => {
  if (state === "online") return "connected";
  if (state === "warming_up") return "connecting";
  return "error";
};

const sampleAgeLabel = (age?: number | null) => {
  if (age == null || !Number.isFinite(age)) return "بدون نمونه";
  if (age < 60) {
    return `${new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0 }).format(age)} ثانیه پیش`;
  }
  const minutes = age / 60;
  if (minutes < 60) {
    return `${new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0 }).format(minutes)} دقیقه پیش`;
  }
  return `${new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0 }).format(minutes / 60)} ساعت پیش`;
};

const sampledAtLabel = (value?: string | null) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("fa-IR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
};

const Sparkline: FC<{ values: number[]; label?: string }> = ({ values, label = "روند زنده ترافیک" }) => {
  const normalized = values.length > 1 ? values : [0, ...(values.length ? values : [0])];
  const max = Math.max(...normalized, 1);
  const min = Math.min(...normalized, 0);
  const spread = Math.max(max - min, 1);
  const points = normalized
    .map((value, index) => {
      const x = normalized.length === 1 ? 50 : (index / (normalized.length - 1)) * 100;
      const y = 30 - ((value - min) / spread) * 24;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg viewBox="0 0 100 32" width="100%" height="34" role="img" aria-label={label}>
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
};

const operationalStateLabel = (state?: string) => {
  if (state === "healthy") return "سالم";
  if (state === "degraded") return "افت کیفیت";
  if (state === "reconnecting") return "اتصال مجدد";
  if (state === "offline") return "آفلاین";
  if (state === "disabled") return "غیرفعال";
  return state || "نامشخص";
};

const operationalStateScheme = (state?: string) => {
  if (state === "healthy") return "green";
  if (state === "degraded") return "orange";
  if (state === "reconnecting") return "yellow";
  if (state === "disabled") return "gray";
  return "red";
};

const severityScheme = (severity?: string) => {
  if (severity === "error" || severity === "critical") return "red";
  if (severity === "warning") return "orange";
  if (severity === "info") return "blue";
  return "gray";
};

const downtimeLabel = (seconds?: number | null) => {
  if (seconds == null || !Number.isFinite(seconds)) return null;
  if (seconds < 60) return `${new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0 }).format(seconds)} ثانیه`;
  if (seconds < 3600) return `${new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0 }).format(seconds / 60)} دقیقه`;
  return `${new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 }).format(seconds / 3600)} ساعت`;
};

const SummaryCard: FC<{
  label: string;
  value: string;
  hint?: string;
  accent?: string;
}> = ({ label, value, hint, accent = "var(--panel-accent)" }) => (
  <Box
    minW={0}
    p={3}
    borderWidth="1px"
    borderColor="var(--panel-border)"
    borderRadius="12px"
    bg="var(--panel-nested)"
  >
    <HStack justify="space-between" align="start" spacing={3}>
      <Box minW={0}>
        <Text fontSize="xs" color="var(--panel-text-muted)" fontWeight="700">
          {label}
        </Text>
        <Text mt={1} fontSize={{ base: "lg", md: "xl" }} fontWeight="700" dir="ltr" textAlign="start">
          {value}
        </Text>
        {hint && (
          <Text mt={1} fontSize="xs" color="var(--panel-text-muted)" noOfLines={1}>
            {hint}
          </Text>
        )}
      </Box>
      <Box mt={1} boxSize="9px" borderRadius="full" bg={accent} boxShadow={`0 0 14px ${accent}`} />
    </HStack>
  </Box>
);

const WatchdogPanel: FC = () => {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [settings, setSettings] = useState<NodeWatchdogSettings | null>(null);
  const [token, setToken] = useState("");
  const query = useQuery<NodeWatchdogSettings>({
    queryKey: "node-watchdog-settings",
    queryFn: () => fetch("/node/watchdog/settings"),
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (query.data) setSettings((current) => opened && current ? current : query.data);
  }, [query.data, opened]);

  const save = useMutation(
    () =>
      fetch<NodeWatchdogSettings>("/node/watchdog/settings", {
        method: "PUT",
        body: {
          ...settings,
          telegram_bot_token: token || undefined,
        },
      }),
    {
      onSuccess: (value) => {
        setSettings(value);
        setToken("");
        generateSuccessMessage("تنظیمات نگهبان نودها ذخیره شد", toast);
      },
      onError: (error) => {
        generateErrorMessage(error, toast);
      },
    }
  );

  const test = useMutation(() => fetch("/node/watchdog/test", { method: "POST" }), {
    onSuccess: () => {
      generateSuccessMessage("پیام آزمایشی نگهبان ارسال شد", toast);
    },
    onError: (error) => {
        generateErrorMessage(error, toast);
      },
  });

  const setNumber = (key: keyof NodeWatchdogSettings, value: string) => {
    const parsed = Number(value);
    setSettings((current) =>
      current && Number.isFinite(parsed) ? { ...current, [key]: parsed } : current
    );
  };

  useEffect(() => {
    if (save.data) queryClient.setQueryData("node-watchdog-settings", save.data);
  }, [save.data, queryClient]);

  const close = () => {
    if (save.isLoading || test.isLoading) return;
    setToken("");
    setSettings(query.data || null);
    setOpened(false);
  };
  const open = () => {
    setSettings(query.data || null);
    setToken("");
    setOpened(true);
  };
  return (
    <>
      <Button size="sm" variant="outline" onClick={open} aria-haspopup="dialog">
        نگهبان نودها
        <Text as="span" fontSize="xs" ms={2} color={query.data?.enabled ? "var(--panel-success)" : "var(--panel-text-muted)"}>
          {query.data ? (query.data.enabled ? "فعال" : "غیرفعال") : "—"}
        </Text>
      </Button>
      <Modal isOpen={opened} onClose={close} isCentered scrollBehavior="inside" closeOnOverlayClick={false} size="lg">
        <ModalOverlay bg="rgba(0,0,0,.60)" />
        <ModalContent className="node-create-dialog node-watchdog-dialog" dir="rtl" w="calc(100% - 24px)" maxW="36rem" maxH="calc(100dvh - 24px)" my={3} mx={3} borderWidth="1px" borderRadius="10px" bg="var(--panel-surface)">
          <ModalHeader className="node-create-header" fontSize="lg" fontWeight="600">نگهبان نودها</ModalHeader>
          <ModalCloseButton aria-label="بستن تنظیمات نگهبان" isDisabled={save.isLoading || test.isLoading} />
          <ModalBody p={0}>
            <Stack className="node-watchdog-form" spacing={4}>
              {query.isError && !settings ? (
                <Alert status="error"><AlertIcon /><Text fontSize="sm">دریافت تنظیمات نگهبان ناموفق بود.</Text><Button size="sm" ms={2} onClick={() => query.refetch()}>تلاش مجدد</Button></Alert>
              ) : !settings ? <Skeleton height="120px" /> : (
                <>
                  <HStack className="node-watchdog-toggle" align="start" spacing={3}>
                    <Switch id="node-watchdog-enabled" colorScheme="green" isChecked={settings.enabled} onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })} />
                    <Box>
                      <Text as="label" htmlFor="node-watchdog-enabled" fontSize="sm" fontWeight="500">فعال‌سازی نگهبان</Text>
                      <Text className="node-help">پایش قطعی نودها و اعلان رخدادها در تلگرام</Text>
                    </Box>
                  </HStack>
                  <Grid className="node-watchdog-credentials" templateColumns={{ base: "1fr", sm: "minmax(0, 1.4fr) minmax(0, 1fr)" }} gap={3}>
                    <FormControl>
                      <FormLabel>توکن ربات تلگرام</FormLabel>
                      <Input size="sm" type="password" dir="ltr" autoComplete="new-password" placeholder={settings.telegram_bot_token_configured ? "••••••••" : "Bot token"} value={token} onChange={(event) => setToken(event.target.value)} />
                      {settings.telegram_bot_token_configured && <Text className="node-help">توکن ثبت شده؛ برای حفظ آن خالی بگذارید.</Text>}
                    </FormControl>
                    <FormControl>
                      <FormLabel>شناسه چت تلگرام</FormLabel>
                      <Input size="sm" dir="ltr" autoComplete="off" placeholder="Chat ID" value={settings.telegram_chat_id || ""} onChange={(event) => setSettings({ ...settings, telegram_chat_id: event.target.value })} />
                    </FormControl>
                  </Grid>
                  <Box className="node-watchdog-timing">
                    <Text fontSize="sm" fontWeight="500" mb={2}>زمان‌بندی (ثانیه)</Text>
                    <Grid templateColumns="repeat(3, minmax(0, 1fr))" gap={2}>
                      <FormControl><FormLabel>بازه بررسی</FormLabel><Input size="sm" type="number" dir="ltr" value={settings.check_interval} onChange={(event) => setNumber("check_interval", event.target.value)} /></FormControl>
                      <FormControl><FormLabel>حد تأخیر مجدد</FormLabel><Input size="sm" type="number" dir="ltr" value={settings.backoff_cap} onChange={(event) => setNumber("backoff_cap", event.target.value)} /></FormControl>
                      <FormControl><FormLabel>یادآوری</FormLabel><Input size="sm" type="number" dir="ltr" value={settings.remind_every} onChange={(event) => setNumber("remind_every", event.target.value)} /></FormControl>
                    </Grid>
                  </Box>
                  <HStack className="node-watchdog-footer" flexWrap="wrap" spacing={2}>
                    <Button size="sm" colorScheme="primary" onClick={() => save.mutate()} isLoading={save.isLoading} isDisabled={test.isLoading}>ذخیره تنظیمات</Button>
                    <Button size="sm" variant="ghost" onClick={close} isDisabled={save.isLoading || test.isLoading}>انصراف</Button>
                    <Box flex="1" />
                    <Button size="sm" variant="outline" onClick={() => test.mutate()} isLoading={test.isLoading} isDisabled={save.isLoading}>ارسال تست</Button>
                  </HStack>
                </>
              )}
            </Stack>
          </ModalBody>
        </ModalContent>
      </Modal>
    </>
  );
};

const NodeEditor: FC<{
  node: NodeType | null;
  bandwidth?: NodeBandwidthEntry;
  isNew: boolean;
  onSaved: () => void;
  onCancel?: () => void;
}> = ({ node, bandwidth, isNew, onSaved, onCancel }) => {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { addNode, updateNode, reconnectNode, setDeletingNode } = useNodes();
  const form = useForm<NodeType>({
    resolver: zodResolver(NodeSchema),
    defaultValues: isNew
      ? { ...getNodeDefaultValues(), add_as_new_host: false }
      : node || getNodeDefaultValues(),
  });

  const isDirty = form.formState.isDirty;
  useEffect(() => {
    if (isDirty) return;
    form.reset(
      isNew
        ? { ...getNodeDefaultValues(), add_as_new_host: false }
        : node || getNodeDefaultValues()
    );
  }, [form, isNew, node, isDirty]);

  const nodeSettings = useQuery<{ min_node_version: string; certificate: string }>({
    queryKey: "node-settings",
    queryFn: () => fetch("/node/settings"),
    refetchOnWindowFocus: false,
  });

  // Only public PEM certificates may be copied or downloaded from this editor.
  const certificate = nodeSettings.data?.certificate;
  const publicCertificate = certificate && certificate.includes("-----BEGIN CERTIFICATE-----") &&
    !/-----BEGIN [^-\r\n]*PRIVATE KEY-----/.test(certificate) ? certificate : null;
  const certificateUrl = useMemo(() => {
    if (!publicCertificate) return null;
    return URL.createObjectURL(new Blob([publicCertificate], { type: "text/plain" }));
  }, [publicCertificate]);

  useEffect(() => {
    return () => {
      if (certificateUrl) URL.revokeObjectURL(certificateUrl);
    };
  }, [certificateUrl]);

  const normalize = (value: NodeType): NodeType => {
    const normalized: NodeType = { ...value };
    if (normalized.ip_source_mode === "direct") {
      normalized.cdn_provider = null;
      normalized.trusted_proxy_cidrs = [];
    } else if (normalized.ip_source_mode === "proxy_protocol") {
      normalized.cdn_provider = null;
    }
    return normalized;
  };

  const saveNode = useMutation(
    (value: NodeType) => (isNew ? addNode(normalize(value)) : updateNode(normalize(value))),
    {
      onSuccess: () => {
        generateSuccessMessage(isNew ? "نود با موفقیت اضافه شد" : "تغییرات نود ذخیره شد", toast);
        queryClient.invalidateQueries(FetchNodesQueryKey);
        queryClient.invalidateQueries(["nodes-live-bandwidth"]);
        onSaved();
      },
      onError: (error) => {
        generateErrorMessage(error, toast, form);
      },
    }
  );

  const reconnect = useMutation(
    () => (node ? reconnectNode(node) : Promise.resolve()),
    {
      onSuccess: () => {
        generateSuccessMessage("درخواست اتصال مجدد ارسال شد", toast);
        queryClient.invalidateQueries(FetchNodesQueryKey);
      },
      onError: (error) => {
        generateErrorMessage(error, toast);
      },
    }
  );

  // Suggest a recognizable name only while the Owner has not edited it.
  // Never claim an unverified datacenter or overwrite a manually chosen name.
  const nodeAddress = form.watch("address");
  useEffect(() => {
    if (!isNew || form.getFieldState("name").isDirty) return;
    const address = nodeAddress.trim();
    const parts = address.split(".");
    const ipv4 = parts.length === 4 && parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255);
    let name = ipv4 ? "node-" + parts.map(part => Number(part)).join("-") : "";
    if (!name && address.includes(":") && /^[0-9a-fA-F:]+$/.test(address)) {
      try {
        const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
        name = "node-" + canonical.replace(/:/g, "-");
      } catch { /* incomplete IPv6 address: keep the name empty */ }
    }
    form.setValue("name", name, { shouldDirty: false });
  }, [form, isNew, nodeAddress]);

  const ipSourceMode = form.watch("ip_source_mode") || "direct";
  const cdnProvider = form.watch("cdn_provider");
  const nodeStatus: Status = node?.status || bandwidthStateToStatus(bandwidth?.state);

  const copyCertificate = async () => {
    if (!publicCertificate) return;
    const fallback = () => {
      // Keep the temporary selection inside the modal focus trap. Do not
      // display or retain the certificate text in the editor.
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const container = active?.closest('[role="dialog"]') || document.body;
      const field = document.createElement("textarea");
      field.value = publicCertificate;
      field.readOnly = true;
      field.tabIndex = -1;
      field.setAttribute("aria-hidden", "true");
      Object.assign(field.style, { position: "fixed", opacity: "0", width: "1px", height: "1px", pointerEvents: "none", insetInlineStart: "0", top: "0" });
      container.appendChild(field);
      try {
        field.focus({ preventScroll: true });
        field.select();
        field.setSelectionRange(0, field.value.length);
        return document.execCommand("copy");
      } catch {
        return false;
      } finally {
        field.remove();
        active?.focus({ preventScroll: true });
      }
    };
    let copied = false;
    // The legacy synchronous path retains the click's transient activation
    // even when Clipboard API permission is denied (including non-TLS panels).
    if (document.queryCommandSupported?.("copy")) copied = fallback();
    if (!copied && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(publicCertificate);
        copied = true;
      } catch {
        copied = false;
      }
    }
    toast(copied ? { status: "success", title: "گواهی کپی شد" } : {
      status: "error", title: "کپی گواهی امکان‌پذیر نیست", description: "از گزینه دانلود گواهی استفاده کنید."
    });
  };

  const certificateActions = (
    <HStack className="console-certificate-row" flexWrap="wrap" spacing={2} justify="space-between">
          <Text fontSize="sm" fontWeight="500">گواهی اتصال <bdi dir="ltr">Master</bdi></Text>
          <HStack flexWrap="wrap">
            <Button type="button" size="sm" variant="outline" isDisabled={!publicCertificate} onClick={copyCertificate}>کپی گواهی</Button>
            {certificateUrl && <Button as="a" href={certificateUrl} download="ssl_client_cert.pem" size="sm" variant="outline">دانلود گواهی</Button>}
            {nodeSettings.isError && <Button type="button" size="sm" variant="ghost" onClick={() => nodeSettings.refetch()}>دریافت مجدد</Button>}
          </HStack>
        </HStack>
  );

  return (
    <Box
      className="console-node-editor"
      data-new={isNew ? "true" : undefined}
      borderTopWidth={isNew ? 0 : "1px"}
      borderColor="var(--panel-border)"
      minW={0}
    >
      {!isNew && <Box p={4} borderBottomWidth="1px" borderColor="var(--panel-border)">
        <HStack justify="space-between" align="start" gap={3}>
          <Box minW={0}>
            <HStack mt={1} spacing={2}>
              <Text fontSize="lg" fontWeight="700" noOfLines={1} dir="ltr">{isNew ? "نود جدید" : node?.name || "—"}</Text>
              {!isNew && <NodeModalStatusBadge status={nodeStatus} compact />}
            </HStack>
            {!isNew && bandwidth && (
              <Text mt={1} fontSize="xs" color="var(--panel-text-muted)">
                آخرین نمونه: {sampleAgeLabel(bandwidth.sample_age_seconds)}
              </Text>
            )}
          </Box>
          {!isNew && node?.xray_version && (
            <Badge colorScheme="primary" borderRadius="full" px={2} py={1}>Xray {node.xray_version}</Badge>
          )}
        </HStack>
      </Box>}

      <Box className={isNew ? "node-create-body" : undefined} p={{ base: 3, md: 4 }}>
        {!isNew && nodeStatus === "error" && (
          <Alert status="error" mb={4} borderRadius="10px" alignItems="start">
            <AlertIcon mt={0.5} />
            <Box>
              <Text fontSize="sm" fontWeight="700">خطا در اتصال نود</Text>
              <Text mt={1} fontSize="xs">{node?.message || "اتصال با نود برقرار نیست."}</Text>
            </Box>
          </Alert>
        )}

        {!isNew && certificateActions}

        <form className={isNew ? "node-create-form" : undefined} onSubmit={form.handleSubmit((value) => saveNode.mutate(value))}>
          <VStack className={isNew ? "node-create-layout" : undefined} align="stretch" spacing={4}>
            <FormSection title="مشخصات اتصال"><Stack className={isNew ? "node-connection-fields" : undefined} spacing={3}>
            <Grid className={isNew ? "node-identity-fields" : undefined} templateColumns={{ base: "1fr", md: "repeat(2, minmax(0, 1fr))" }} gap={3} alignItems="end">
              <HStack align="end" spacing={2}>
              <FormControl isInvalid={Boolean(form.formState.errors.name)}>
                <FormLabel fontSize="sm">نام</FormLabel>
                <Input size="sm" dir="auto" placeholder="node-203-0-113-42" {...form.register("name")} />
              </FormControl>
              {!isNew && (
                <Controller
                  name="status"
                  control={form.control}
                  render={({ field }) => (
                    <Tooltip label={field.value === "disabled" ? "فعال کردن نود" : "غیرفعال کردن نود"}>
                      <Box pb={1}>
                        <Switch
                          colorScheme="green"
                          isChecked={field.value !== "disabled"}
                          onChange={(event) => field.onChange(event.target.checked ? "connecting" : "disabled")}
                        />
                      </Box>
                    </Tooltip>
                  )}
                />
              )}
            </HStack>

            <FormControl isInvalid={Boolean(form.formState.errors.address)}>
              <FormLabel fontSize="sm">آدرس</FormLabel>
              <Input size="sm" dir="ltr" textAlign="left" placeholder="51.20.12.13" {...form.register("address")} />
            </FormControl>
            </Grid>

            <Grid className={isNew ? "node-number-fields" : undefined} templateColumns={{ base: "1fr", sm: "repeat(3, 1fr)" }} gap={2}>
              <FormControl>
                <FormLabel fontSize="sm">پورت</FormLabel>
                <Input size="sm" type="number" dir="ltr" {...form.register("port")} />
              </FormControl>
              <FormControl>
                <FormLabel fontSize="sm">پورت API</FormLabel>
                <Input size="sm" type="number" dir="ltr" {...form.register("api_port")} />
              </FormControl>
              <FormControl>
                <FormLabel fontSize="sm">ضریب گره</FormLabel>
                <Input size="sm" type="number" step="0.1" dir="ltr" {...form.register("usage_coefficient")} />
              </FormControl>
            </Grid>
            </Stack></FormSection>

            <FormSection title="شبکه و منبع IP">
              <VStack className={isNew ? "node-network-fields" : undefined} align="stretch" spacing={3}>
                <FormControl>
                  <FormLabel fontSize="sm">منبع <bdi dir="ltr">IP</bdi> کاربر</FormLabel>
                  <Controller
                    name="ip_source_mode"
                    control={form.control}
                    render={({ field }) => (
                      <Select size="sm" value={field.value || "direct"} onChange={field.onChange}>
                        <option value="direct">اتصال مستقیم</option>
                        <option value="trusted_xff">هدر X-Forwarded-For مورد اعتماد</option>
                        <option value="proxy_protocol">Proxy Protocol</option>
                      </Select>
                    )}
                  />
                  <Text mt={1} fontSize="xs" color="var(--panel-text-muted)">
                    دریافت <bdi dir="ltr">IP</bdi> واقعی کاربر؛ مستقیم یا از پراکسی مورد اعتماد.
                  </Text>
                </FormControl>

                {ipSourceMode === "trusted_xff" && (
                  <FormControl>
                    <FormLabel fontSize="sm">ارائه‌دهنده CDN</FormLabel>
                    <Controller
                      name="cdn_provider"
                      control={form.control}
                      render={({ field }) => (
                        <Select size="sm" value={field.value || ""} onChange={(event) => field.onChange(event.target.value || null)}>
                          <option value="">انتخاب کنید</option>
                          <option value="cloudflare">Cloudflare</option>
                          <option value="custom">پراکسی سفارشی</option>
                        </Select>
                      )}
                    />
                  </FormControl>
                )}

                {(ipSourceMode === "proxy_protocol" || (ipSourceMode === "trusted_xff" && cdnProvider === "custom")) && (
                  <FormControl>
                    <FormLabel fontSize="sm">CIDR پراکسی‌های مورد اعتماد</FormLabel>
                    <Controller
                      name="trusted_proxy_cidrs"
                      control={form.control}
                      render={({ field }) => (
                        <Textarea
                          size="sm"
                          rows={3}
                          dir="ltr"
                          textAlign="left"
                          value={(field.value || []).join("\n")}
                          onChange={(event) =>
                            field.onChange(
                              event.target.value
                                .split(/[\n,]+/)
                                .map((value) => value.trim())
                                .filter(Boolean)
                            )
                          }
                          placeholder={"173.245.48.0/20\n2400:cb00::/32"}
                        />
                      )}
                    />
                  </FormControl>
                )}

                {ipSourceMode !== "direct" && (
                  <Alert status="warning" borderRadius="8px" alignItems="start">
                    <AlertIcon mt={0.5} />
                    <Text fontSize="xs">تنظیمات منبع IP فقط باید برای پراکسی‌های کاملاً مورد اعتماد فعال شود.</Text>
                  </Alert>
                )}
              </VStack>
            </FormSection>

            <FormSection title="تنظیمات تکمیلی"><Stack className={isNew ? "node-option-fields" : undefined} spacing={3}>
            {isNew && (
              <Checkbox {...form.register("add_as_new_host")}>ساخت هاست برای همه ورودی‌ها</Checkbox>
            )}

            <Controller
              name="watchdog_enabled"
              control={form.control}
              render={({ field }) => (
                <HStack className={isNew ? "node-watchdog-row" : undefined} justify="space-between" gap={3}>
                  <Box>
                    <Text fontSize="sm" fontWeight="500">پایش این نود</Text>
                    <Text className={isNew ? "node-help" : undefined} fontSize="xs" color="var(--panel-text-muted)">بررسی قطعی این نود توسط نگهبان</Text>
                  </Box>
                  <Switch aria-label="پایش این نود" colorScheme="green" isChecked={field.value !== false} onChange={field.onChange} />
                </HStack>
              )}
            />
            </Stack></FormSection>

            <HStack className={isNew ? "node-create-footer" : "console-node-actions"} flexWrap="wrap">
              {isNew && <Box className="node-create-certificate">{certificateActions}</Box>}
              {!isNew && node && (
                <>
                  <Button
                    size="sm"
                    colorScheme="red"
                    variant="outline"
                    leftIcon={<TrashIcon width={16} />}
                    onClick={() => setDeletingNode(node)}
                  >
                    حذف
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<ArrowPathIcon width={16} />}
                    onClick={() => reconnect.mutate()}
                    isLoading={reconnect.isLoading}
                  >
                    اتصال مجدد
                  </Button>
                </>
              )}
              <HStack className={isNew ? "node-create-actions" : undefined} flex="0 0 auto">
                <Button flex="0 0 auto" minW="auto" type="submit" size="sm" colorScheme="primary" isLoading={saveNode.isLoading}>
                  {isNew ? "افزودن نود" : "ذخیره تغییرات"}
                </Button>
                {isNew && <Button type="button" size="sm" variant="ghost" onClick={onCancel} isDisabled={saveNode.isLoading}>انصراف</Button>}
              </HStack>
            </HStack>
          </VStack>
        </form>
      </Box>
    </Box>
  );
};

const NodeOperationalDetail: FC<{ row: NodeRow }> = ({ row }) => {
  const nodeId = row.node?.id;
  const historyQuery = useQuery<NodeTrafficHistoryResponse>({
    queryKey: ["node-operations-history", nodeId],
    queryFn: () => fetch(`/node/${nodeId}/operations/history?minutes=1440&max_points=120`),
    enabled: Boolean(nodeId),
    refetchOnWindowFocus: false,
    staleTime: 30_000,
  });
  const eventsQuery = useQuery<NodeEventsResponse>({
    queryKey: ["node-operations-events", nodeId],
    queryFn: () => fetch(`/node/${nodeId}/events?offset=0&limit=50`),
    enabled: Boolean(nodeId),
    refetchInterval: 15_000,
    refetchOnWindowFocus: false,
    staleTime: 10_000,
  });
  const operation = row.operation;
  const points = historyQuery.data?.points || [];
  const events = eventsQuery.data?.events || [];

  return (
    <Box className="console-node-operations" borderWidth="1px" borderColor="var(--panel-border)" borderRadius="var(--radius-panel)" p={4}>
      <HStack justify="space-between" align="start" gap={3}>
        <Box minW={0}>
          <Text color="var(--panel-accent)" fontSize="xs" fontWeight="700">عملیات و تله‌متری</Text>
          <Text mt={1} fontSize="lg" fontWeight="700">{row.name}</Text>
          <Text mt={1} fontSize="xs" color="var(--panel-text-muted)">
            میانگین‌های پایدار، تاریخچه ۲۴ ساعت و رخدادهای sanitize‌شده
          </Text>
        </Box>
        <Badge colorScheme={operationalStateScheme(operation?.operational_state)}>
          {operationalStateLabel(operation?.operational_state)}
        </Badge>
      </HStack>

      {operation?.message && (
        <Alert mt={3} status={operation.operational_state === "healthy" ? "info" : "warning"} borderRadius="10px" alignItems="start">
          <AlertIcon mt={0.5} />
          <AlertDescription fontSize="xs">{operation.message}</AlertDescription>
        </Alert>
      )}

      <Grid mt={3} templateColumns="repeat(2, minmax(0, 1fr))" gap={2}>
        <SummaryCard
          label="میانگین ۱ ساعت"
          value={formatRate(operation?.average_1h.total_bps)}
          hint={`${new Intl.NumberFormat("fa-IR").format(operation?.average_1h.sample_count || 0)} نمونه پایدار`}
          accent="#38bdf8"
        />
        <SummaryCard
          label="میانگین ۲۴ ساعت"
          value={formatRate(operation?.average_24h.total_bps)}
          hint={`${new Intl.NumberFormat("fa-IR").format(operation?.average_24h.sample_count || 0)} نمونه پایدار`}
          accent="#818cf8"
        />
        <SummaryCard label="نسخه Xray" value={operation?.xray_version || "—"} hint="گزارش‌شده توسط نود" />
        <SummaryCard label="آخرین تغییر وضعیت" value={sampledAtLabel(operation?.last_status_change)} hint={operation?.status || row.status} />
      </Grid>

      <Box mt={3} p={3} borderWidth="1px" borderColor="var(--panel-border)" borderRadius="12px" bg="var(--panel-nested)">
        <HStack justify="space-between" mb={2}>
          <Box>
            <Text fontSize="sm" fontWeight="700">تاریخچه ترافیک ۲۴ ساعت</Text>
            <Text fontSize="xs" color="var(--panel-text-muted)">داده persisted و downsample‌شده؛ بدون polling جدید Xray</Text>
          </Box>
          <Badge variant="outline">{new Intl.NumberFormat("fa-IR").format(points.length)} نقطه</Badge>
        </HStack>
        {historyQuery.isLoading ? (
          <Skeleton height="54px" borderRadius="8px" />
        ) : historyQuery.isError ? (
          <Alert status="warning" borderRadius="8px"><AlertIcon /><AlertDescription fontSize="xs">تاریخچه ترافیک در دسترس نیست.</AlertDescription></Alert>
        ) : points.length ? (
          <Box color="var(--panel-info)">
            <Sparkline values={points.map((point) => point.total_bps)} label="روند ترافیک ۲۴ ساعت" />
            <HStack justify="space-between" mt={1}>
              <Text fontSize="xs" color="var(--panel-text-muted)">{sampledAtLabel(points[0]?.bucket_start)}</Text>
              <Text fontSize="xs" color="var(--panel-text-muted)">{sampledAtLabel(points[points.length - 1]?.bucket_start)}</Text>
            </HStack>
          </Box>
        ) : (
          <Text fontSize="xs" color="var(--panel-text-muted)">هنوز نمونه persisted برای این بازه ثبت نشده است.</Text>
        )}
      </Box>

      <Box mt={3} p={3} borderWidth="1px" borderColor="var(--panel-border)" borderRadius="12px" bg="var(--panel-nested)">
        <HStack justify="space-between" mb={2}>
          <Box>
            <Text fontSize="sm" fontWeight="700">رخدادهای اخیر</Text>
            <Text fontSize="xs" color="var(--panel-text-muted)">Timeline تشخیصی sanitize‌شده</Text>
          </Box>
          <Badge variant="outline">{new Intl.NumberFormat("fa-IR").format(eventsQuery.data?.total || 0)}</Badge>
        </HStack>
        {eventsQuery.isLoading ? (
          <Stack spacing={2}>{[0, 1, 2].map((item) => <Skeleton key={item} height="54px" borderRadius="8px" />)}</Stack>
        ) : eventsQuery.isError ? (
          <Alert status="warning" borderRadius="8px"><AlertIcon /><AlertDescription fontSize="xs">Timeline رخدادها در دسترس نیست.</AlertDescription></Alert>
        ) : events.length ? (
          <VStack align="stretch" spacing={2}>
            {events.slice(0, 8).map((event) => (
              <Box key={event.id} p={2.5} borderWidth="1px" borderColor="var(--panel-border)" borderRadius="9px">
                <HStack justify="space-between" align="start" gap={2}>
                  <HStack spacing={2} minW={0}>
                    <Badge colorScheme={severityScheme(event.severity)}>{event.severity}</Badge>
                    <Text fontSize="xs" fontWeight="700" dir="ltr" noOfLines={1}>{event.event_type}</Text>
                  </HStack>
                  <Text fontSize="xs" color="var(--panel-text-muted)" whiteSpace="nowrap">{sampledAtLabel(event.occurred_at)}</Text>
                </HStack>
                {(event.previous_state || event.new_state) && (
                  <Text mt={1} fontSize="xs" color="var(--panel-text-muted)" dir="ltr" textAlign="start">
                    {event.previous_state || "—"} → {event.new_state || "—"}
                  </Text>
                )}
                {(event.reconnect_mode || event.reconnect_attempt != null || event.reconnect_result) && (
                  <Text mt={1} fontSize="xs" color="var(--panel-text-muted)" dir="ltr" textAlign="start">
                    reconnect: {event.reconnect_mode || "—"} · attempt {event.reconnect_attempt ?? "—"} · {event.reconnect_result || "—"}
                  </Text>
                )}
                {(event.root_cause || event.trigger_reason || downtimeLabel(event.downtime_seconds)) && (
                  <Text mt={1} fontSize="xs" color="var(--panel-text-muted)">
                    {[event.trigger_reason, event.root_cause, downtimeLabel(event.downtime_seconds) ? `قطعی ${downtimeLabel(event.downtime_seconds)}` : null].filter(Boolean).join(" · ")}
                  </Text>
                )}
                {event.message && <Text mt={1} fontSize="xs">{event.message}</Text>}
              </Box>
            ))}
          </VStack>
        ) : (
          <Text fontSize="xs" color="var(--panel-text-muted)">رخدادی برای این نود ثبت نشده است.</Text>
        )}
      </Box>
    </Box>
  );
};

export const NodesManagementWorkspace: FC = () => {
  const { data: nodes, isLoading } = useNodesQuery();
  const bandwidth = useQuery<BandwidthResponse>({
    queryKey: ["nodes-live-bandwidth"],
    queryFn: () => fetch("/nodes/bandwidth"),
    refetchInterval: 5_000,
    refetchOnWindowFocus: false,
    staleTime: 3_000,
  });
  const operations = useQuery<NodesOperationsResponse>({
    queryKey: ["nodes-operations"],
    queryFn: () => fetch("/nodes/operations"),
    refetchInterval: 10_000,
    refetchOnWindowFocus: false,
    staleTime: 5_000,
  });
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("status");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [addingNode, setAddingNode] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [history, setHistory] = useState<Record<string, number[]>>({});

  useEffect(() => {
    if (!bandwidth.data?.nodes) return;
    setHistory((current) => {
      const next = { ...current };
      bandwidth.data!.nodes.forEach((item) => {
        const key = item.node_id == null ? "master" : String(item.node_id);
        next[key] = [...(next[key] || []), item.total_bps].slice(-24);
      });
      return next;
    });
  }, [bandwidth.data]);

  const rows = useMemo<NodeRow[]>(() => {
    const bandwidthById = new Map<string, NodeBandwidthEntry>();
    (bandwidth.data?.nodes || []).forEach((item) => {
      bandwidthById.set(item.node_id == null ? "master" : String(item.node_id), item);
    });

    const operationsById = new Map<string, NodeOperationsEntry>();
    (operations.data?.nodes || []).forEach((item) => {
      operationsById.set(String(item.node_id), item);
    });
    const result: NodeRow[] = [];
    const masterBandwidth = bandwidthById.get("master");
    if (masterBandwidth) {
      result.push({
        key: "master",
        name: masterBandwidth.node_name || "Master",
        node: null,
        bandwidth: masterBandwidth,
        status: bandwidthStateToStatus(masterBandwidth.state),
        editable: false,
      });
    }

    (nodes || []).forEach((node) => {
      const key = String(node.id);
      const operation = operationsById.get(key);
    const nodeBandwidth = operation?.live || bandwidthById.get(key);
      result.push({
        key,
        name: node.name,
        node,
        bandwidth: nodeBandwidth,
      operation,
        status: operation?.status || node.status || bandwidthStateToStatus(nodeBandwidth?.state),
        editable: true,
      });
    });
    return result;
  }, [bandwidth.data?.nodes, nodes, operations.data?.nodes]);

  useEffect(() => {
    if (selectedKey && !rows.some((row) => row.key === selectedKey)) setSelectedKey(null);
  }, [rows, selectedKey]);

  const counts = useMemo(() => {
    return rows.reduce(
      (acc, row) => {
        acc.all += 1;
        if (row.status === "connected") acc.connected += 1;
        else if (row.status === "connecting") acc.connecting += 1;
        else if (row.status === "disabled") acc.disabled += 1;
        else acc.error += 1;
        return acc;
      },
      { all: 0, connected: 0, connecting: 0, disabled: 0, error: 0 }
    );
  }, [rows]);

  const filteredRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      const matchesSearch =
        !needle ||
        row.name.toLowerCase().includes(needle) ||
        row.node?.address?.toLowerCase().includes(needle);
      const matchesStatus = statusFilter === "all" || row.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [rows, search, statusFilter]);

  const sortedRows = useMemo(() => {
    return [...filteredRows].sort((left, right) => {
      if (sortMode === "name") return left.name.localeCompare(right.name);
      if (sortMode === "status") {
        return (left.operation?.operational_state || left.status).localeCompare(
          right.operation?.operational_state || right.status
        );
      }
      const metric = (row: NodeRow) => {
        if (sortMode === "traffic") return row.bandwidth?.total_bps || 0;
        if (sortMode === "avg_1h") return row.operation?.average_1h.total_bps || 0;
        return row.operation?.average_24h.total_bps || 0;
      };
      return metric(right) - metric(left);
    });
  }, [filteredRows, sortMode]);

  useEffect(() => setPage(1), [search, statusFilter, sortMode, pageSize]);

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleRows = sortedRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const filterButtons: Array<{ key: StatusFilter; label: string; scheme: string; count: number }> = [
    { key: "all", label: "همه", scheme: "primary", count: counts.all },
    { key: "connected", label: "زنده", scheme: "green", count: counts.connected },
    { key: "connecting", label: "در حال اتصال", scheme: "yellow", count: counts.connecting },
    { key: "disabled", label: "غیرفعال", scheme: "gray", count: counts.disabled },
    { key: "error", label: "خطادار", scheme: "red", count: counts.error },
  ];

  return (
    <VStack align="stretch" spacing={3}>
      <Box
        className="console-node-summary"
        borderWidth="1px"
        borderColor="var(--panel-border)"
        borderRadius="8px"
        px={3} py={2}
      >
        <HStack justify="space-between" align="center" gap={3} flexWrap="wrap">
          <HStack spacing={3} flexWrap="wrap">
            <Box>
              <Text fontSize="xs" color="var(--panel-text-muted)">پهنای‌باند لحظه‌ای</Text>
              <Text dir="ltr" textAlign="start" fontSize="md" fontWeight="600" sx={{ fontVariantNumeric: "tabular-nums" }}>{formatRate(bandwidth.data?.total_bps)}</Text>
            </Box>
            <Text fontSize="xs" color="var(--panel-text-muted)">مجموع دانلود و آپلود</Text>
          </HStack>
          <HStack spacing={2} flexWrap="wrap"><Button size="sm" colorScheme="primary" leftIcon={<PlusIcon width={16} />} onClick={() => setAddingNode(true)}>افزودن نود</Button><WatchdogPanel /></HStack>
        </HStack>
      </Box>

      <Modal isOpen={addingNode} onClose={() => setAddingNode(false)} isCentered scrollBehavior="inside" closeOnOverlayClick={false} size="xl">
        <ModalOverlay bg="rgba(0,0,0,.60)" />
        <ModalContent className="node-create-dialog" dir="rtl" w="calc(100% - 24px)" maxW="50rem" maxH="calc(100dvh - 24px)" my={3} mx={3} borderWidth="1px" borderColor="var(--panel-border)" borderRadius="10px" bg="var(--panel-surface)">
          <ModalHeader className="node-create-header" fontSize="lg" fontWeight="600">افزودن نود</ModalHeader>
          <ModalCloseButton aria-label="بستن فرم افزودن نود" />
          <ModalBody p={0}>
            <NodeEditor key="new" node={null} isNew bandwidth={undefined} onSaved={() => setAddingNode(false)} onCancel={() => setAddingNode(false)} />
          </ModalBody>
        </ModalContent>
      </Modal>

      <Stack dir="rtl" spacing={4}>
        <Box dir="rtl" minW={0}>
          <Box
            borderWidth="1px"
            borderColor="var(--panel-border)"
            borderRadius="14px"
            bg="var(--panel-surface)"
            overflow="hidden"
          >
            <Box className="console-toolbar">
              <HStack justify="space-between" align="start" gap={3} flexWrap="wrap">
                <Box>
                  <Text as="h2" className="console-list-heading">لیست گره‌ها</Text>
                </Box>
                <HStack className="console-status-filters" flexWrap="wrap" justify="flex-end">
                  {filterButtons.map((item) => (
                    <Button
                      key={item.key}
                      size="sm"
                      colorScheme={item.scheme}
                      variant={statusFilter === item.key ? "solid" : "outline"}
                      aria-pressed={statusFilter === item.key}
                      onClick={() => setStatusFilter(item.key)}
                    >
                      {item.label} {new Intl.NumberFormat("fa-IR").format(item.count)}
                    </Button>
                  ))}
                </HStack>
              </HStack>
              <HStack mt={3} gap={2} flexWrap="wrap">
                <Box position="relative" flex="1" minW={{ base: "100%", sm: "190px" }}>
                  <Box position="absolute" insetInlineStart="10px" top="50%" transform="translateY(-50%)" color="var(--panel-text-muted)" zIndex={1}>
                    <MagnifyingGlassIcon width={17} />
                  </Box>
                  <Input
                    size="sm"
                    ps="34px"
                    placeholder="جستجو در نام نود یا آدرس..."
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </Box>
                <Select
                  size="sm"
                  w={{ base: "full", sm: "190px" }}
                  value={sortMode}
                  onChange={(event) => setSortMode(event.target.value as SortMode)}
                >
                  <option value="status">مرتب‌سازی: وضعیت عملیاتی</option>
                  <option value="traffic">ترافیک لحظه‌ای</option>
                  <option value="avg_1h">میانگین ۱ ساعت</option>
                  <option value="avg_24h">میانگین ۲۴ ساعت</option>
                  <option value="name">نام نود</option>
                </Select>
                <Tooltip label="به‌روزرسانی اطلاعات">
                  <IconButton
                    aria-label="به‌روزرسانی نودها"
                    size="sm"
                    variant="outline"
                    icon={<ArrowPathIcon width={17} />}
                    onClick={() => {
                      bandwidth.refetch();
                      operations.refetch();
                    }}
                    isLoading={bandwidth.isFetching || operations.isFetching}
                  />
                </Tooltip>
              </HStack>
            </Box>

            <Box minW={0}>
              <Box minW={0}>
                <Grid
                  display={{ base: "none", xl: "grid" }}
                  templateColumns="minmax(0, 1.6fr) repeat(3, minmax(0, 1fr)) minmax(0, 1fr) 100px"
                  gap={2}
                  px={3}
                  py={2}
                  bg="var(--panel-nested)"
                  borderBottomWidth="1px"
                  borderColor="var(--panel-border)"
                >
                  <Text fontSize="xs" fontWeight="700" color="var(--panel-text-muted)">نام نود / وضعیت</Text>
                  <Text fontSize="xs" fontWeight="700" color="var(--panel-text-muted)">دانلود</Text>
                  <Text fontSize="xs" fontWeight="700" color="var(--panel-text-muted)">آپلود</Text>
                  <Text fontSize="xs" fontWeight="700" color="var(--panel-text-muted)">آخرین نمونه</Text>
                  <Text fontSize="xs" fontWeight="700" color="var(--panel-text-muted)">روند زنده</Text>
                  <Text fontSize="xs" fontWeight="700" color="var(--panel-text-muted)">عملیات</Text>
                </Grid>

                {isLoading ? (
                  <Stack p={3} spacing={2}>
                    {[0, 1, 2, 3].map((item) => <Skeleton key={item} height="62px" borderRadius="10px" />)}
                  </Stack>
                ) : visibleRows.length === 0 ? (
                  <Box p={8} textAlign="center">
                    <Text fontWeight="700">نودی با این فیلتر پیدا نشد.</Text>
                    <Text mt={1} fontSize="sm" color="var(--panel-text-muted)">فیلتر یا عبارت جستجو را تغییر دهید.</Text>
                  </Box>
                ) : (
                  visibleRows.map((row) => {
                    const selectedRow = selectedKey === row.key;
                    const color = row.status === "connected" ? "var(--panel-success)" : row.status === "connecting" ? "var(--panel-warning)" : row.status === "disabled" ? "gray.400" : "var(--panel-danger)";
                    return (
                      <Box as="article" key={row.key} className="console-node-row" data-expanded={selectedRow ? "true" : undefined} minW={0} borderBottomWidth="1px" borderColor="var(--panel-border)">
                      <Grid
                        templateColumns={{ base: "repeat(2, minmax(0, 1fr))", xl: "minmax(0, 1.6fr) repeat(3, minmax(0, 1fr)) minmax(0, 1fr) 100px" }}
                        gap={2}
                        px={3}
                        py={2.5}
                        alignItems="center"
                        minW={0}
                      >
                        <Box minW={0} gridColumn={{ base: "1 / -1", xl: "auto" }}>
                          <HStack spacing={2} minW={0} flexWrap="wrap">
                            <Text fontWeight="700" noOfLines={1} dir="ltr">{row.name}</Text>
                            <NodeModalStatusBadge status={row.status} compact />
                            {row.operation && (
                              <Badge colorScheme={operationalStateScheme(row.operation.operational_state)} variant="subtle">
                                {operationalStateLabel(row.operation.operational_state)}
                              </Badge>
                            )}
                          </HStack>
                          <Text mt={1} fontSize="xs" color="var(--panel-text-muted)" noOfLines={1} dir="ltr" textAlign="start">
                            {row.node?.address || (row.key === "master" ? "Local core" : "—")}
                          </Text>
                        </Box>
                        <Box minW={0}><Text display={{ base: "block", xl: "none" }} fontSize="xs" color="var(--panel-text-muted)">دانلود</Text><Text fontSize="sm" fontWeight="500" dir="ltr" textAlign="end">{formatRate(row.bandwidth?.downlink_bps)}</Text></Box>
                        <Box minW={0}><Text display={{ base: "block", xl: "none" }} fontSize="xs" color="var(--panel-text-muted)">آپلود</Text><Text fontSize="sm" fontWeight="500" dir="ltr" textAlign="end">{formatRate(row.bandwidth?.uplink_bps)}</Text></Box>
                        <Box minW={0}>
                          <Text display={{ base: "block", xl: "none" }} fontSize="xs" color="var(--panel-text-muted)">آخرین نمونه</Text>
                          <Text fontSize="xs" fontWeight="500">{sampleAgeLabel(row.bandwidth?.sample_age_seconds)}</Text>
                          <Text mt={1} fontSize="xs" color="var(--panel-text-muted)" dir="ltr" textAlign="start">{sampledAtLabel(row.bandwidth?.sampled_at)}</Text>
                        </Box>
                        <Box color={color} minW={0}>
                          <Text display={{ base: "block", xl: "none" }} fontSize="xs" color="var(--panel-text-muted)">روند زنده</Text>
                          <Sparkline values={history[row.key] || []} />
                        </Box>
                        <Button
                          size="xs"
                          variant="outline"
                          isDisabled={!row.editable}
                          aria-expanded={selectedRow}
                          aria-controls={`node-editor-${row.key}`}
                          gridColumn={{ base: "1 / -1", xl: "auto" }}
                          onClick={() => row.editable && setSelectedKey(selectedRow ? null : row.key)}
                        >
                          {row.editable ? selectedRow ? "بستن" : "ویرایش" : "سیستمی"}
                        </Button>
                      </Grid>
                      {selectedRow && row.editable && row.node && (
                        <Stack id={`node-editor-${row.key}`} spacing={3} p={{ base: 2, md: 3 }}>
                          <NodeEditor key={row.key} node={row.node} bandwidth={row.bandwidth} isNew={false} onSaved={() => setSelectedKey(null)} />
                          <NodeOperationalDetail row={row} />
                        </Stack>
                      )}
                      </Box>
                    );
                  })
                )}
              </Box>
            </Box>

            <HStack px={3} py={3} justify="space-between" gap={3} flexWrap="wrap">
              <HStack>
                <Button size="sm" variant="outline" isDisabled={safePage <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>قبلی</Button>
                <Badge colorScheme="primary" px={3} py={1.5} borderRadius="8px">{new Intl.NumberFormat("fa-IR").format(safePage)}</Badge>
                <Button size="sm" variant="outline" isDisabled={safePage >= totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))}>بعدی</Button>
              </HStack>
              <HStack>
                <Text fontSize="xs" color="var(--panel-text-muted)">
                  نمایش {new Intl.NumberFormat("fa-IR").format(sortedRows.length ? (safePage - 1) * pageSize + 1 : 0)} تا {new Intl.NumberFormat("fa-IR").format(Math.min(safePage * pageSize, sortedRows.length))} از {new Intl.NumberFormat("fa-IR").format(sortedRows.length)} گره
                </Text>
                <Select size="sm" w="74px" value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}>
                  <option value={10}>10</option>
                  <option value={20}>20</option>
                  <option value={50}>50</option>
                </Select>
              </HStack>
            </HStack>
          </Box>

        </Box>

      </Stack>
    </VStack>
  );
};
