import {ComputerDesktopIcon,CpuChipIcon,KeyIcon,CodeBracketIcon,QuestionMarkCircleIcon} from "@heroicons/react/24/outline";
import { TariffUserActions } from "components/plans/TariffUserActions";
import { EmptyState } from "design-system/Console";
import {
  Alert,
  AlertIcon,
  Badge,
  Box,
  Button,
  Checkbox,
  HStack,
  IconButton,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Progress,
  Select,
  Stack,
  Text,
  Tooltip,
  chakra,
  useDisclosure,
  useToast,
} from "@chakra-ui/react";
import {
  ArrowPathIcon,
  ClipboardDocumentIcon,
  DocumentMagnifyingGlassIcon,
  InformationCircleIcon,
  LinkIcon,
  PauseIcon,
  PencilSquareIcon,
  PlayIcon,
  QrCodeIcon,
  RectangleStackIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { useDashboard } from "contexts/DashboardContext";
import useGetUser from "hooks/useGetUser";
import { FC, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "react-query";
import { useNavigate } from "react-router-dom";
import { fetch } from "service/http";
import { AccountSummary, UserPlan } from "types/Admin";
import { Input } from "@chakra-ui/react";
import { User, UserCreate } from "types/User";
import { localizedApiError } from "utils/apiError";
import { formatBytes } from "utils/formatByte";
import { BulkUserActions } from "./BulkUserActions";
import { Pagination } from "./Pagination";
import { UserDetailsDrawer } from "./UserDetailsDrawer";
import { UserDeviceLimit } from "./UserDeviceLimit";

const CopyIcon = chakra(ClipboardDocumentIcon, { baseStyle: { w: 4, h: 4 } });
const QRIcon = chakra(QrCodeIcon, { baseStyle: { w: 4, h: 4 } });
const EditIcon = chakra(PencilSquareIcon, { baseStyle: { w: 4, h: 4 } });
const PauseActionIcon = chakra(PauseIcon, { baseStyle: { w: 4, h: 4 } });
const PlayActionIcon = chakra(PlayIcon, { baseStyle: { w: 4, h: 4 } });
const RenewIcon = chakra(RectangleStackIcon, { baseStyle: { w: 4, h: 4 } });
const ResetIcon = chakra(ArrowPathIcon, { baseStyle: { w: 4, h: 4 } });
const RevokeIcon = chakra(LinkIcon, { baseStyle: { w: 4, h: 4 } });
const DeleteIcon = chakra(TrashIcon, { baseStyle: { w: 4, h: 4 } });
const AuditIcon = chakra(DocumentMagnifyingGlassIcon, { baseStyle: { w: 4, h: 4 } });
const InfoIcon = chakra(InformationCircleIcon, { baseStyle: { w: 4, h: 4 } });

const statusMeta: Record<User["status"], { label: string; color: string; bg: string; border: string; dot: string }> = {
  active: { label: "فعال", color: "var(--panel-success)", bg: "var(--panel-success-soft)", border: "var(--panel-success-border)", dot: "var(--panel-success)" },
  connected: { label: "فعال", color: "var(--panel-success)", bg: "var(--panel-success-soft)", border: "var(--panel-success-border)", dot: "var(--panel-success)" },
  connecting: { label: "در اتصال", color: "var(--panel-info)", bg: "var(--panel-info-soft)", border: "var(--panel-info-border)", dot: "var(--panel-info)" },
  on_hold: { label: "در انتظار", color: "var(--panel-warning)", bg: "var(--panel-warning-soft)", border: "var(--panel-warning-border)", dot: "var(--panel-warning)" },
  disabled: { label: "غیرفعال", color: "var(--panel-text-muted)", bg: "var(--panel-muted-soft)", border: "var(--panel-border-strong)", dot: "var(--panel-text-muted)" },
  expired: { label: "منقضی", color: "var(--panel-danger)", bg: "var(--panel-danger-soft)", border: "var(--panel-danger-border)", dot: "var(--panel-danger)" },
  limited: { label: "محدود", color: "var(--panel-warning)", bg: "var(--panel-warning-soft)", border: "var(--panel-warning-border)", dot: "var(--panel-warning)" },
  error: { label: "خطا", color: "var(--panel-danger)", bg: "var(--panel-danger-soft)", border: "var(--panel-danger-border)", dot: "var(--panel-danger)" },
};

const parseUtc = (value: string | null | undefined) => {
  if (!value) return null;
  const normalized = /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : `${value}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
};

const fmtDateTime = (value: string | null | undefined) => {
  const date = parseUtc(value);
  if (!date) return "—";
  return new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date).replace("،", " ");
};

const fmtExpire = (value: number | null) => {
  if (!value) return "نامحدود";
  return new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value * 1000));
};

const relativeActivity = (value: string | null | undefined) => {
  const date = parseUtc(value);
  if (!date) return "بدون فعالیت";
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return "همین الآن";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes.toLocaleString("fa-IR")} دقیقه پیش`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours.toLocaleString("fa-IR")} ساعت پیش`;
  const days = Math.floor(hours / 24);
  return `${days.toLocaleString("fa-IR")} روز پیش`;
};

const relativeExpiry = (value: number | null) => {
  if (!value) return "نامحدود";
  const seconds = value - Math.floor(Date.now() / 1000);
  const days = Math.ceil(Math.abs(seconds) / 86400);
  if (seconds <= 0) return days <= 1 ? "منقضی" : `${days.toLocaleString("fa-IR")} روز گذشته`;
  if (days <= 1) return "کمتر از یک روز";
  return `${days.toLocaleString("fa-IR")} روز مانده`;
};

const expiryPresentation = (user: User) => {
  if (user.expire) return { label: "انقضا", value: relativeExpiry(user.expire), detail: fmtExpire(user.expire) };
  if (user.on_hold_expire_duration && user.on_hold_expire_duration > 0) {
    const days = Math.ceil(user.on_hold_expire_duration / 86400);
    return { label: "مدت اعتبار", value: `${days.toLocaleString("fa-IR")} روز`, detail: "مدت سرویس پیش از اولین اتصال" };
  }
  return { label: "انقضا", value: "نامحدود", detail: "بدون تاریخ پایان" };
};

const UsageCell: FC<{ user: User }> = ({ user }) => {
  if (user.used_traffic == null) return <Text color="var(--panel-text-muted)" fontSize="sm">مصرف ترافیک —</Text>;
  const used = user.used_traffic;
  const unlimited = !user.data_limit;
  const percent = unlimited ? 0 : Math.min(100, Math.max(0, (used / Math.max(user.data_limit || 1, 1)) * 100));
  const color = percent >= 95 ? "var(--panel-danger)" : percent >= 80 ? "var(--panel-warning)" : "var(--panel-success)";
  return (
    <Stack spacing={1} minW={0} w="full">
      <HStack justify="space-between" spacing={2} minW={0}>
        <Text dir="ltr" textAlign="start" fontSize="xs" fontWeight="700" noOfLines={1} sx={{ unicodeBidi: "isolate" }}>
          {String(formatBytes(used))} / {user.data_limit ? String(formatBytes(user.data_limit)) : "∞"}
        </Text>
        <Text flexShrink={0} color={unlimited ? "var(--panel-accent)" : color} fontSize="xs" fontWeight="700">
          {unlimited ? "∞" : `${Math.round(percent)}٪`}
        </Text>
      </HStack>
      {!unlimited && <Progress value={percent} h="4px" borderRadius="full" bg="var(--panel-nested)" sx={{ "& > div": { background: color } }} />}
    </Stack>
  );
};

const StatusPill: FC<{ status: User["status"] }> = ({ status }) => {
  const meta = statusMeta[status];
  return (
    <HStack w="fit-content" flexShrink={0} spacing={1.5} px={2} py={0.5} borderRadius="md" bg={meta.bg} borderWidth="1px" borderColor={meta.border}>
      <Box boxSize="6px" borderRadius="full" bg={meta.dot} />
      <Text color={meta.color} fontSize="xs" fontWeight="700">{meta.label}</Text>
    </HStack>
  );
};

const Action: FC<{ label: string; shortLabel: string; icon: React.ReactElement; onClick: () => void; tone?: "blue" | "green" | "red" | "gray"; disabled?: boolean; named?: boolean }> = ({ label, shortLabel, icon, onClick, tone = "gray", disabled, named }) => {
  const palettes = {
    gray: { color: "var(--panel-text-body)", bg: "transparent", border: "transparent" },
    blue: { color: "var(--panel-accent)", bg: "var(--panel-accent-soft)", border: "var(--panel-accent-border)" },
    green: { color: "var(--panel-success)", bg: "var(--panel-success-soft)", border: "var(--panel-success-border)" },
    red: { color: "var(--panel-danger)", bg: "var(--panel-danger-soft)", border: "var(--panel-danger-border)" },
  } as const;
  const palette = palettes[tone];
  return <Tooltip label={label} hasArrow placement="top" openDelay={250}>
    <Button aria-label={label} className="user-card-action" data-tone={tone} data-named={named || undefined} size="sm" minW={0} w="full" h="36px" px={1} gap={1} borderRadius="8px" color={palette.color} bg={palette.bg} borderWidth="1px" borderColor={palette.border} isDisabled={disabled} onClick={onClick} _hover={{ borderColor: "var(--panel-border-strong)", bg: palette.bg }}>
      <Box as="span" display="inline-flex" aria-hidden="true">{icon}</Box><Text as="span" className="user-card-action-label" fontSize="xs">{shortLabel}</Text>
    </Button>
  </Tooltip>;
};

export const UsersTablePro: FC = () => {
  const {
    users: { users, plan_meta, creators, origins },
    usersError, loading,
    onEditingUser,
    onDeletingUser,
    setQRCode,
    setSubLink,
    refetchUsers,
    editUser,
    resetDataUsage,
    revokeSubscription,
  } = useDashboard();
  const { i18n } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const renewalModal = useDisclosure();
  const { userData, getUserIsSuccess } = useGetUser();
  const isOwner = getUserIsSuccess && (userData.is_sudo || userData.role === "OWNER");
  const account = useQuery<AccountSummary, Error>("account-summary", () => fetch("/account/summary"));
  const readOnly = account.data?.account_status !== "ACTIVE";
  const [selectedMap, setSelectedMap] = useState<Map<string, User>>(() => new Map());
  const [busyUsername, setBusyUsername] = useState<string | null>(null);
  const [renewalUser, setRenewalUser] = useState<User | null>(null);
  const [drawerUsername, setDrawerUsername] = useState<string | null>(null);
  const [limited,setLimited]=useState<User|null>(null);
  const [volume,setVolume]=useState("");
  const [days,setDays]=useState("");
  const canEdit=(u:User)=>isOwner || (account.data?.billing_mode==="USED_TRAFFIC" && !!u.data_limit && !plan_meta[u.username] && (!u.admin || u.admin.username===userData.username));
  const openEdit=(u:User)=>{
    if(!canEdit(u)) return;
    if(isOwner) return onEditingUser(u);
    setVolume(String(Number(u.data_limit)/2**30));
    setDays(u.expire ? "0" : String(Math.ceil(Number(u.on_hold_expire_duration) / 86400)));
    setLimited(u);
  };
  const bytes = Math.round(Number(volume) * 2 ** 30);
  const dayCount = Number(days);
  const newExpiry = limited?.expire ? limited.expire + dayCount * 86400 : null;
  const waitingDays = Math.ceil(Number(limited?.on_hold_expire_duration) / 86400);
  const volumeError = !Number.isSafeInteger(bytes) || bytes <= 0;
  const dayError = !days.trim() || !Number.isSafeInteger(dayCount) ||
    (newExpiry == null ? dayCount <= 0 || !Number.isSafeInteger(dayCount * 86400) :
      dayCount !== 0 && (newExpiry * 1000 <= Date.now() || !Number.isFinite(new Date(newExpiry * 1000).getTime())));
  const changeDuration = limited?.expire ? dayCount !== 0 : dayCount !== waitingDays;
  const canSave = !volumeError && !dayError && (changeDuration || bytes !== limited?.data_limit);
  const saveLimited = async () => {
    if (!limited || busyUsername || !canSave) return;
    setBusyUsername(limited.username);
    try {
      await editUser({
        username: limited.username,
        ...(bytes !== limited.data_limit ? { data_limit: bytes } : {}),
        // Preserve the exact waiting seconds on a volume-only edit.
        ...(changeDuration ? newExpiry == null
          ? { on_hold_expire_duration: dayCount * 86400 } : { expire: newExpiry } : {}),
      } as UserCreate);
      setLimited(null);
      toast({title:"تغییرات ذخیره شد",status:"success"});
    } catch (e) {
      toast({title:"ذخیره انجام نشد", description:localizedApiError(e), status:"error"});
    } finally { setBusyUsername(null); }
  };
  type Network={options:{id:number;tag:string;name:string}[];selected:number[];custom:boolean};
  const [network,setNetwork]=useState<(Network & {username:string})|null>(null);
  const loadNetwork=async(u:User)=>{
    try{const data=await fetch<Network>("/user/"+encodeURIComponent(u.username)+"/network-settings");
      setNetwork({...data,username:u.username});}
    catch(e){toast({title:localizedApiError(e),status:"error"});}
  };
  const saveNetwork=async(reset:boolean)=>{
    if(!network||busyUsername)return;
    setBusyUsername(network.username);
    try{await fetch("/user/"+encodeURIComponent(network.username),{method:"PUT",body:{network_host_ids:reset?null:network.selected}});
      setNetwork(null);refetchUsers();toast({title:"تنظیمات شبکه ذخیره شد",status:"success"});}
    catch(e){toast({title:localizedApiError(e),status:"error"});}
    finally{setBusyUsername(null);}
  };
  const originFor=(name:string)=>{
    const source=origins?.[name];
    const kind=source?.kind||"unknown";
    const Icon=({web:ComputerDesktopIcon,bot:CpuChipIcon,key:KeyIcon,api:CodeBracketIcon} as Record<string,typeof KeyIcon>)[kind]||QuestionMarkCircleIcon;
    const label=({web:"پنل وب",bot:"ربات",key:"کلید API",api:"API با نشست"} as Record<string,string>)[kind]||"منبع نامشخص";
    return {Icon,kind,label:label+(source?.name?" · "+source.name.replace(/^bot:/i,""):"")};
  };
  const drawerUser = drawerUsername ? users.find((user) => user.username === drawerUsername) || null : null;
  const drawerPlanMeta = drawerUser ? plan_meta[drawerUser.username] || null : null;
  const openRenewal = (user: User) => { setRenewalUser(user); renewalModal.onOpen(); };

  useEffect(() => {
    setSelectedMap((current) => {
      if (current.size === 0) return current;
      const next = new Map(current);
      users.forEach((user) => {
        if (next.has(user.username)) next.set(user.username, user);
      });
      return next;
    });
  }, [users]);

  useEffect(() => {
    if (drawerUsername && !users.some((user) => user.username === drawerUsername)) {
      setDrawerUsername(null);
    }
  }, [drawerUsername, users]);

  const selectedUsers = useMemo(() => Array.from(selectedMap.values()), [selectedMap]);
  const allVisibleSelected = users.length > 0 && users.every((user) => selectedMap.has(user.username));

  const setSelected = (user: User, checked: boolean) => {
    setSelectedMap((current) => {
      const next = new Map(current);
      if (checked) next.set(user.username, user);
      else next.delete(user.username);
      return next;
    });
  };

  const toggleAllVisible = (checked: boolean) => {
    setSelectedMap((current) => {
      const next = new Map(current);
      users.forEach((user) => checked ? next.set(user.username, user) : next.delete(user.username));
      return next;
    });
  };

  const copySubscription = async (user: User) => {
    const value = user.subscription_url.startsWith("/") ? window.location.origin + user.subscription_url : user.subscription_url;
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: "لینک کپی شد", status: "success", duration: 1400 });
    } catch {
      toast({ title: "کپی لینک انجام نشد", status: "error", duration: 2200 });
    }
  };

  const showQr = (user: User) => {
    setQRCode(user.links);
    setSubLink(user.subscription_url);
  };

  const toggleStatus = async (user: User) => {
    if (readOnly) return;
    setBusyUsername(user.username);
    try {
      const payload = {username:user.username,status:user.status==="disabled"?"active":"disabled"} as UserCreate;
      await editUser(payload);
      toast({ title: user.status === "disabled" ? "کاربر فعال شد" : "کاربر غیرفعال شد", status: "success", duration: 1800 });
    } catch (error) {
      toast({ title: "تغییر وضعیت انجام نشد", description: localizedApiError(error), status: "error", duration: 4500 });
    } finally {
      setBusyUsername(null);
    }
  };

  const resetUsage = async (user: User) => {
    if (!window.confirm(`مصرف ${user.username} بازنشانی شود؟`)) return;
    setBusyUsername(user.username);
    try {
      await resetDataUsage(user);
      toast({ title: "مصرف کاربر بازنشانی شد", status: "success", duration: 1800 });
    } catch (error) {
      toast({ title: "بازنشانی انجام نشد", description: localizedApiError(error), status: "error", duration: 4500 });
    } finally {
      setBusyUsername(null);
    }
  };

  const revoke = async (user: User) => {
    if (!window.confirm(`لینک اشتراک ${user.username} باطل و دوباره ساخته شود؟`)) return;
    setBusyUsername(user.username);
    try {
      await revokeSubscription(user);
      toast({ title: "لینک اشتراک باطل شد", status: "success", duration: 1800 });
    } catch (error) {
      toast({ title: "ابطال لینک انجام نشد", description: localizedApiError(error), status: "error", duration: 4500 });
    } finally {
      setBusyUsername(null);
    }
  };

  const renderUserActions = (user: User, busy: boolean) => (
    <Box className="user-card-actions" role="group" aria-label={`عملیات ${user.username}`} data-read-only={readOnly || undefined}>
      {!readOnly && <Action label="تمدید با پلن" shortLabel="تمدید" icon={<RenewIcon />} onClick={() => openRenewal(user)} tone="green" disabled={busy} named />}
      {!readOnly && canEdit(user) && <Action label="ویرایش" shortLabel="ویرایش" icon={<EditIcon />} onClick={() => openEdit(user)} tone="blue" disabled={busy} named />}
      {isOwner && !readOnly && plan_meta[user.username] && <Action label="ویرایش هاست و اینباند" shortLabel="شبکه" icon={<ComputerDesktopIcon width={16}/>} onClick={()=>loadNetwork(user)} named />}
      <Action label="کپی لینک اشتراک" shortLabel="کپی" icon={<CopyIcon />} onClick={() => copySubscription(user)} />
      <Action label="QR Code" shortLabel="QR" icon={<QRIcon />} onClick={() => showQr(user)} />
      <Action label="جزئیات کاربر" shortLabel="جزئیات" icon={<InfoIcon />} onClick={() => setDrawerUsername(user.username)} />
      <Action label="گزارش فعالیت" shortLabel="گزارش" icon={<AuditIcon />} onClick={() => navigate(`/audit-logs/?search=${encodeURIComponent(user.username)}`)} />
      {!readOnly && <Action label={user.status === "disabled" ? "فعال‌سازی" : "غیرفعال‌سازی"} shortLabel={user.status === "disabled" ? "فعال" : "توقف"} icon={user.status === "disabled" ? <PlayActionIcon /> : <PauseActionIcon />} onClick={() => toggleStatus(user)} disabled={busy} />}
      {!readOnly && user.can_reset_usage && <Action label="بازنشانی مصرف" shortLabel="ریست" icon={<ResetIcon />} onClick={() => resetUsage(user)} disabled={busy} />}
      {!readOnly && <Action label="ابطال لینک اشتراک" shortLabel="ابطال" icon={<RevokeIcon />} onClick={() => revoke(user)} disabled={busy} />}
      {!readOnly && <Action label="حذف کاربر" shortLabel="حذف" icon={<DeleteIcon />} onClick={() => onDeletingUser(user)} tone="red" disabled={busy} />}
    </Box>
  );

  if (usersError) {
    return <Alert status="error" gap={2} flexWrap="wrap">
      <AlertIcon />فهرست کاربران دریافت نشد
      <Button size="sm" isLoading={loading} onClick={refetchUsers}>تلاش دوباره</Button>
    </Alert>;
  }
  if (loading && users.length === 0) {
    return <Text role="status" p={4} fontSize="sm">در حال دریافت کاربران…</Text>;
  }
  if (users.length === 0) {
    return (
      <><EmptyState text="کاربری برای نمایش نیست" description="فیلترها را تغییر دهید یا کاربر جدید بسازید." /><Pagination /></>
    );
  }

  return (
    <Box
      dir={i18n.dir()}
      w="full"
      minW={0}
      pb={selectedUsers.length > 0 ? { base: "104px", md: "88px" } : 0}
    >
      <Box mb={readOnly ? 0 : 3}>
        {!readOnly && (
          <Box
            className="console-bulk-toolbar"
            px={{ base: 2, md: 2.5 }}
            borderRadius="var(--radius-control)"
            bg="var(--panel-toolbar)"
            sx={{
              "& > div:first-of-type": {
                marginTop: "0 !important",
                paddingInline: "0 !important",
                paddingBlock: "8px !important",
                border: "0 !important",
                borderRadius: "0 !important",
                background: "transparent !important",
              },
            }}
          >
            <BulkUserActions
              editable={selectedUsers.every(canEdit)} users={selectedUsers}
              allVisibleSelected={allVisibleSelected}
              visibleCount={users.length}
              onToggleAll={toggleAllVisible}
              onClear={() => setSelectedMap(new Map())}
            />
            {selectedUsers.length > users.filter((user) => selectedMap.has(user.username)).length && (
              <Text pb={2} color="var(--panel-warning)" fontSize="xs">
                انتخاب‌ها بین صفحه‌ها حفظ شده‌اند؛ مجموع انتخاب‌شده: {selectedUsers.length.toLocaleString("fa-IR")}
              </Text>
            )}
          </Box>
        )}

      </Box>
      <Box role="list" aria-label="کارت‌های کاربران" className="user-card-grid">
        {users.map((user) => {
          const busy = busyUsername === user.username;
          const source=originFor(user.username);
          const creator = creators?.[user.username];
          const planMeta = plan_meta[user.username] || null;
          const expiry = expiryPresentation(user);
          const deviceWarned = Boolean(user.device_limit_state && user.device_limit_state.penalty_status !== "clear");
          return <Box as="article" role="listitem" key={user.username} aria-labelledby={`user-card-title-${user.id}`} className="user-card" data-username={user.username} data-selected={selectedMap.has(user.username) || undefined} data-status={user.status}>
            <HStack justify="space-between" align="center" spacing={2} minW={0}>
              <HStack spacing={2} minW={0} flex="1">
                {!readOnly && <Checkbox aria-label={`انتخاب ${user.username}`} colorScheme="primary" isChecked={selectedMap.has(user.username)} onChange={(event) => setSelected(user, event.target.checked)} />}

                <Tooltip label={user.username} hasArrow openDelay={250}>
                  <Button id={`user-card-title-${user.id}`} flex="1" overflow="hidden" variant="link" color="var(--panel-text)" fontSize="sm" fontWeight="700" minW={0} maxW="full" h="auto" justifyContent="start" onClick={() => setDrawerUsername(user.username)}>
                    <Text as="bdi" dir="ltr" noOfLines={1} textAlign="start" sx={{ unicodeBidi: "isolate" }}>{user.username}</Text>
                  </Button>
                </Tooltip>
              </HStack>
              <StatusPill status={user.status} />
            </HStack>
            {user.note && <Text fontSize="xs" color="var(--panel-text-muted)" noOfLines={1} title={user.note} mt={-1}>{user.note}</Text>}
            <Box className="user-card-facts" data-owner="yes">
              {<Box minW={0}><HStack spacing={1}><Text className="user-card-label">{creator?"سازنده":"مالک"}</Text><Tooltip label={source.label}><Box as="span" tabIndex={0} aria-label={source.label} display="inline-flex" flexShrink={0} alignItems="center">
                {source.kind==="bot" ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                    <rect x="4" y="7" width="16" height="13" rx="4" />
                    <path d="M12 7V3H9M2 12v4m20-4v4M9 12v2m6-2v2m-5 3h4" />
                  </svg>
                ) : <source.Icon width={18} height={18}/>}
              </Box></Tooltip></HStack><Text dir="ltr" textAlign="right" fontWeight="600" fontSize="xs" noOfLines={1} title={creator ? creator+" · مالک: "+(user.admin?.username||"—") : user.admin?.username}>{creator||user.admin?.username||(!isOwner?userData.username:"—")}</Text></Box>}
              <Box minW={0}><Text className="user-card-label">پلن</Text><HStack spacing={1} flexWrap="wrap" minW={0}><Text fontSize="xs" fontWeight="600" noOfLines={2} dir="auto" textAlign="right" overflowWrap="anywhere" title={planMeta ? `${planMeta.plan_name} · نسخه ${planMeta.version_number.toLocaleString("fa-IR")}` : "ساخت سفارشی"}>{planMeta?.plan_name || "سفارشی"}</Text>{planMeta?.is_trial && <Badge colorScheme="yellow" fontSize="xs">آزمایشی</Badge>}</HStack></Box>
              <Box minW={0}><Text className="user-card-label">{expiry.label}</Text><Tooltip label={expiry.detail} hasArrow><Text fontSize="xs" fontWeight="600" color={user.status === "expired" ? "var(--panel-danger)" : undefined} tabIndex={0}>{expiry.value}</Text></Tooltip></Box>
              <Box minW={0}><Text className="user-card-label">دستگاه</Text><HStack spacing={1} flexWrap="wrap"><Text dir="ltr" fontSize="xs" fontWeight="600">{user.concurrent_user_limit ?? "∞"}</Text>{deviceWarned && <Badge colorScheme="orange" fontSize="xs">هشدار</Badge>}{!readOnly && isOwner && user.concurrent_user_limit != null && <UserDeviceLimit user={user} compact />}</HStack></Box>
            </Box>
            <UsageCell user={user} />
            <HStack justify="space-between" align="center" spacing={2} minW={0} fontSize="xs" color="var(--panel-text-muted)">
              <HStack spacing={1}><Text>آخرین فعالیت</Text></HStack>
              <Tooltip label={fmtDateTime(user.online_at)} hasArrow><Text tabIndex={0} ms={isOwner ? undefined : "auto"}>{relativeActivity(user.online_at)}</Text></Tooltip>
            </HStack>
            {renderUserActions(user, busy)}
          </Box>;
        })}
      </Box>

      <Pagination />

      <Modal isOpen={!!network} onClose={()=>setNetwork(null)} size="md" isCentered>
        <ModalOverlay/><ModalContent dir="rtl" mx={3} maxW="min(28rem, calc(100vw - 24px))" bg="var(--panel-surface)">
        <ModalHeader fontSize="md">شبکه اختصاصی <bdi>{network?.username}</bdi></ModalHeader>
        <ModalBody maxH="55vh" overflowY="auto"><Stack>
        <Text fontSize="sm">با برداشتن همه هاست‌های یک اینباند، آن اینباند برای این کاربر غیرفعال می‌شود.</Text>
        {network?.options.map(o=><Checkbox key={o.id} isChecked={network.selected.includes(o.id)} onChange={e=>setNetwork({...network,selected:e.target.checked?[...network.selected,o.id]:network.selected.filter(x=>x!==o.id)})}><bdi>{o.tag} · {o.name} #{o.id}</bdi></Checkbox>)}</Stack></ModalBody>
        <ModalFooter gap={2} flexWrap="wrap" px={4}><Button size="sm" isDisabled={!network?.selected.length} isLoading={!!busyUsername} onClick={()=>saveNetwork(false)}>ذخیره</Button><Button size="sm" isDisabled={!network?.custom||!!busyUsername} onClick={()=>saveNetwork(true)} whiteSpace="normal" height="auto" minH="36px">بازگشت به تنظیمات پلن</Button><Button size="sm" onClick={()=>setNetwork(null)}>بستن</Button></ModalFooter>
        </ModalContent>
      </Modal>
      <Modal isOpen={!!limited} onClose={()=>{if(!busyUsername) setLimited(null);}} size="sm" isCentered>
        <ModalOverlay/><ModalContent dir="rtl" bg="var(--panel-surface)">
          <ModalHeader fontSize="md">ویرایش سرویس <bdi>{limited?.username}</bdi></ModalHeader>
          <ModalBody><Stack spacing={3}>
            <Text as="label">حجم کل (گیگ)
              <Input dir="ltr" type="number" step="any" isInvalid={volumeError} value={volume} onChange={e=>setVolume(e.target.value)}/>
            </Text>
            {volumeError && <Text role="alert" fontSize="sm" color="var(--panel-danger)">حجم باید بیشتر از صفر باشد</Text>}
            <Text as="label">{limited?.expire?"تغییر تاریخ پایان به روز (مثبت یا منفی)":"مدت از اولین اتصال (روز)"}
              <Input dir="ltr" type="number" step={1} isInvalid={dayError} value={days} onChange={e=>setDays(e.target.value)}/>
            </Text>
            {dayError && <Text role="alert" fontSize="sm" color="var(--panel-danger)">
              {limited?.expire ? "تعداد روز را به عدد صحیح وارد کنید تا تاریخ پایان در آینده باشد" : "تعداد روز باید عدد صحیح و بیشتر از صفر باشد"}
            </Text>}
            {!dayError && newExpiry != null && <Text fontSize="sm">پایان جدید {new Date(newExpiry*1000).toLocaleString("fa-IR",{timeZone:"Asia/Tehran"})}</Text>}
          </Stack></ModalBody>
          <ModalFooter gap={2}>
            <Button size="sm" colorScheme="primary" isDisabled={!canSave} isLoading={!!busyUsername} onClick={saveLimited}>ذخیره</Button>
            <Button size="sm" isDisabled={!!busyUsername} onClick={()=>setLimited(null)}>انصراف</Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
      <UserDetailsDrawer
        user={drawerUser}
        planMeta={drawerPlanMeta} origin={drawerUser?originFor(drawerUser.username).label:undefined} creator={drawerUser?creators?.[drawerUser.username]:undefined}
        isOpen={Boolean(drawerUser)}
        onClose={() => setDrawerUsername(null)}
        readOnly={readOnly} canEdit={!!drawerUser && canEdit(drawerUser)}
        canViewDevices={isOwner}
        onEdit={(user) => { setDrawerUsername(null); openEdit(user); }}
        onDelete={(user) => { setDrawerUsername(null); onDeletingUser(user); }}
        onRenew={(user) => { setDrawerUsername(null); openRenewal(user); }}
        onToggleStatus={toggleStatus}
        onResetUsage={resetUsage}
        onRevokeSubscription={revoke}
        onShowQr={showQr}
      />

      <TariffUserActions user={renewalUser} isOpen={renewalModal.isOpen} onClose={()=>{renewalModal.onClose();setRenewalUser(null);}} onChanged={refetchUsers} isOwner={isOwner} ownerAdmin={isOwner ? renewalUser?.admin?.username : undefined}/>
    </Box>
  );
};

export default UsersTablePro;
