import {
  Alert,
  AlertIcon,
  Box,
  Button,
  HStack,
  Icon,
  Popover,
  PopoverBody,
  PopoverCloseButton,
  PopoverContent,
  PopoverHeader,
  PopoverTrigger,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react";
import { ServerStackIcon } from "@heroicons/react/24/outline";
import { useDashboard } from "contexts/DashboardContext";
import useGetUser from "hooks/useGetUser";
import { useState } from "react";
import { useQuery } from "react-query";
import { useNavigate } from "react-router-dom";
import { fetch } from "service/http";
import { AccountSummary } from "types/Admin";
import { DashboardOverview } from "types/Dashboard";
import { formatBytes } from "utils/formatByte";

const fa = (value?: number) =>
  value == null ? "—" : value.toLocaleString("fa-IR");
function useOverview(enabled = true) {
  const { userData, getUserIsSuccess } = useGetUser();
  const offset = 210; // Same day boundary as Tehran reports
  return useQuery<DashboardOverview, Error>(
    ["dashboard-overview-v2", userData.username, offset, "24h"],
    () =>
      fetch(
        `/dashboard/overview?timezone_offset_minutes=${offset}&traffic_range=24h`
      ),
    {
      enabled: enabled && getUserIsSuccess,
      staleTime: 15000,
      refetchInterval: enabled ? 60000 : false,
      refetchIntervalInBackground: false,
    }
  );
}

export function WorkspaceSummary() {
  const { userData, getUserIsSuccess } = useGetUser();
  const isOwner = userData.is_sudo || userData.role === "OWNER";
  const account = useQuery<AccountSummary, Error>(
    "account-summary",
    () => fetch("/account/summary"),
    {
      enabled: getUserIsSuccess && !isOwner,
      staleTime: 15000,
      refetchInterval: 60000,
      refetchIntervalInBackground: false,
    }
  );
  const query = useOverview();
  const { filters, onFilterChange } = useDashboard();
  const data = query.data;
  const daily = useQuery<{ current: Record<string, number> }>(
    ["daily-sales", userData.username, isOwner],
    () =>
      fetch(
        "/reports?period=today&overview=true&branch=" +
          (isOwner ? "all" : "direct")
      ),
    {
      enabled: getUserIsSuccess,
      staleTime: 30000,
      refetchInterval: 60000,
      refetchIntervalInBackground: false,
    }
  );
  const totals = daily.data?.current;
  const timed = !isOwner && account.data?.billing_mode === "USER_CREDIT";
  const statuses = [
    ["all", "کل کاربران", data?.total_users],
    ["online", "آنلاین", data?.online_users],
    ["active", "فعال", data?.active_users],
    ["expired", "منقضی", data?.expired_users],
    ["limited", "اتمام حجم", data?.limited_users],
    ["disabled", "غیرفعال", data?.disabled_users],
    ["on_hold", "در انتظار", data?.on_hold_users],
  ] as const;
  const current = filters.online ? "online" : filters.status || "all";
  const details = [
    ...(!isOwner
      ? [
          [
            "مانده اعتبار",
            !account.data
              ? "—"
              : timed
              ? fa((account.data.time_remaining_days ?? 0) / 30) + " نفرماه"
              : fa(account.data.money_balance_toman) + " تومان",
          ],
        ]
      : []),
    ...(!timed && data?.current_used_traffic != null
      ? [
          [
            "مصرف امروز",
            data.traffic_history_available
              ? String(formatBytes(data.today_traffic))
              : "—",
          ],
        ]
      : []),
    [
      timed ? "فروش امروز" : "خالص فروش امروز",
      totals
        ? timed
          ? fa(totals.days / 30) + " نفرماه"
          : fa(totals.net) + " تومان"
        : "—",
    ],
    ["ساخت امروز", fa(totals?.created)],
    ["تمدید امروز", fa(totals?.renewed)],
  ];
  return (
    <Box as="section" aria-label="خلاصه کاربران" className="workspace-summary">
      <SimpleGrid columns={{ base: 3, md: 7 }}>
        {statuses.map(([id, label, n]) => (
          <Box
            as="button"
            key={id}
            type="button"
            className="workspace-stat"
            gridColumn={{ base: id === "all" ? "1 / -1" : "auto", md: "auto" }}
            aria-pressed={current === id}
            title={
              id === "online"
                ? "فعالیت در " + fa(data?.online_window_seconds) + " ثانیه اخیر"
                : undefined
            }
            onClick={() =>
              onFilterChange({
                status: id === "all" || id === "online" ? undefined : id,
                online: id === "online" || undefined,
                offset: 0,
                ...(id === "online" ? { inactive_hours: undefined } : {}),
              })
            }
            bg={current === id ? "var(--panel-accent-soft)" : undefined}
            color={current === id ? "var(--panel-accent)" : undefined}
          >
            <Text fontSize="xs">{label}</Text>
            <Text fontSize="lg" fontWeight="700">
              {fa(n)}
            </Text>
          </Box>
        ))}
      </SimpleGrid>
      <SimpleGrid
        columns={{ base: 2, md: details.length }}
        borderTop="1px solid var(--panel-border)"
      >
        {details.map(([label, value], i) => (
          <Box
            key={label}
            textAlign="center"
            minW={0}
            py={1}
            px={1}
            gridColumn={{
              base: details.length % 2 && i === 0 ? "1 / -1" : "auto",
              md: "auto",
            }}
          >
            <Text fontSize="xs" color="var(--panel-text-muted)">
              {label}
            </Text>
            <Text fontSize="sm" fontWeight="600" dir="auto">
              {value}
            </Text>
          </Box>
        ))}
      </SimpleGrid>
      {(query.isError || daily.isError || (!isOwner && account.isError)) && (
        <HStack p={2} justify="space-between">
          <Text fontSize="xs" color="var(--panel-danger)">
            آمار تازه نشد؛ مقادیر قبلی ممکن است قدیمی باشند.
          </Text>
          <Button
            size="xs"
            onClick={() => {
              query.refetch();
              daily.refetch();
              if (!isOwner) account.refetch();
            }}
          >
            تلاش مجدد
          </Button>
        </HStack>
      )}
    </Box>
  );
}

export function WorkspaceStatus() {
  const [open, setOpen] = useState(false);
  const query = useOverview(open);
  const navigate = useNavigate();
  const nodes = query.data?.node_summary;
  const admins = query.data?.admin_summary;
  return (
    <Popover
      isOpen={open}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
      placement="bottom-end"
      isLazy
    >
      <PopoverTrigger>
        <Button
          size="sm"
          variant="ghost"
          h="44px"
          px={2}
          leftIcon={
            <Icon as={ServerStackIcon} boxSize={4} aria-hidden="true" />
          }
          aria-label="خلاصه وضعیت سرویس"
        >
          <Text display={{ base: "none", sm: "block" }}>وضعیت سرویس</Text>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        maxW="calc(100vw - 24px)"
        w="320px"
        bg="var(--panel-surface)"
        borderColor="var(--panel-border)"
        boxShadow="var(--shadow-elevated)"
      >
        <PopoverCloseButton aria-label="بستن وضعیت سرویس" />
        <PopoverHeader fontWeight="700">وضعیت سرویس</PopoverHeader>
        <PopoverBody>
          {query.isLoading && <Text role="status">در حال دریافت…</Text>}
          {query.isError && (
            <Alert status="error">
              <AlertIcon />
              <Button size="sm" onClick={() => query.refetch()}>
                دریافت دوباره
              </Button>
            </Alert>
          )}
          {query.data && (
            <Stack spacing={3} fontSize="sm">
              <HStack justify="space-between">
                <Text>کاربران با فعالیت اخیر</Text>
                <Text fontWeight="700">{fa(query.data.online_users)}</Text>
              </HStack>
              {nodes && (
                <>
                  <Text fontWeight="600">نودها</Text>
                  <SimpleGrid columns={2} gap={2}>
                    <Text>سالم: {fa(nodes.healthy)}</Text>
                    <Text>در اتصال: {fa(nodes.reconnecting)}</Text>
                    <Text
                      color={nodes.error ? "var(--panel-danger)" : undefined}
                    >
                      خطا: {fa(nodes.error)}
                    </Text>
                    <Text>غیرفعال: {fa(nodes.disabled)}</Text>
                  </SimpleGrid>
                </>
              )}
              {admins && (
                <HStack justify="space-between">
                  <Text>ادمین‌ها</Text>
                  <Text>
                    {fa(admins.active)} فعال · {fa(admins.suspended)} فریز
                  </Text>
                </HStack>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  navigate("/users/");
                }}
              >
                بازکردن کاربران
              </Button>
            </Stack>
          )}
        </PopoverBody>
      </PopoverContent>
    </Popover>
  );
}
