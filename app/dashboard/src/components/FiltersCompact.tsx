import { canCreateForm, canCreatePlan } from "./salesAccess";
import {
  Box,
  Button,
  Flex,
  HStack,
  IconButton,
  Input,
  InputGroup,
  InputLeftElement,
  Select,
  Spinner,
  Stack,
  Text,
  chakra,
} from "@chakra-ui/react";
import {
  ArrowPathIcon,
  FunnelIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { useDashboard } from "contexts/DashboardContext";
import useGetUser from "hooks/useGetUser";
import debounce from "lodash.debounce";
import { ChangeEvent, FC, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "react-query";
import { fetch } from "service/http";
import { AccountSummary, AdminCapabilities, UserPlan } from "types/Admin";
import { CreateUserFromPlan } from "./CreateUserFromPlan";

const SearchIcon = chakra(MagnifyingGlassIcon, { baseStyle: { w: 4, h: 4 } });
const ReloadIcon = chakra(ArrowPathIcon, { baseStyle: { w: 4, h: 4 } });
const AddIcon = chakra(PlusIcon, { baseStyle: { w: 4, h: 4 } });
const FilterIcon = chakra(FunnelIcon, { baseStyle: { w: 4, h: 4 } });
const ClearIcon = chakra(XMarkIcon, { baseStyle: { w: 4, h: 4 } });

type AdminOption = { username: string };
type UsersSummary = {
  expiring_within_days: number;
  high_usage_threshold_percent: number;
};

const control = {
  bg: "var(--panel-nested)",
  color: "var(--panel-text)",
  borderColor: "var(--panel-border)",
  _hover: { borderColor: "var(--panel-border-strong)" },
  _focusVisible: { borderColor: "var(--panel-accent)", boxShadow: "0 0 0 2px var(--panel-accent-soft)" },
} as const;

const FilterChip: FC<{
  active: boolean;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}> = ({ active, label, onClick, disabled }) => (
  <Button
    size="sm"
    h="32px"
    px={3}
    borderRadius="full"
    variant="outline"
    borderColor={active ? "var(--panel-accent-border)" : "var(--panel-border)"}
    bg={active ? "var(--panel-accent-soft)" : "var(--panel-nested)"}
    color={active ? "var(--panel-accent)" : "var(--panel-text-muted)"}
    fontSize="xs"
    fontWeight="700"
    whiteSpace="nowrap"
    flexShrink={0}
    aria-pressed={active}
    isDisabled={disabled}
    onClick={onClick}
    _hover={{ borderColor: "var(--panel-accent-border)", color: "var(--panel-accent)" }}
  >
    {label}
  </Button>
);

const sortOptions = [
  {value:"plan",label:"نام پلن · صعودی"},
  {value:"-plan",label:"نام پلن · نزولی"},
  { value: "-created_at", label: "جدیدترین‌ها" },
  { value: "created_at", label: "قدیمی‌ترین‌ها" },
  { value: "username", label: "نام کاربری A-Z" },
  { value: "-username", label: "نام کاربری Z-A" },
  { value: "-used_traffic", label: "مصرف بیشتر" },
  { value: "used_traffic", label: "مصرف کمتر" },
  { value: "expire", label: "انقضای نزدیک" },
  { value: "-expire", label: "انقضای دور" },
] as const;

export const UserManagementControls: FC = () => {
  const { filters, onFilterChange } = useDashboard();
  const { userData } = useGetUser();
  const { i18n } = useTranslation();
  const summary = useQuery<UsersSummary, Error>(
    ["users-summary"],
    () => fetch("/users/summary"),
    { staleTime: 15000 }
  );

  const advancedActive = Boolean(filters.origin ||
    filters.attention ||
    filters.expires_within_days ||
    filters.usage_percent_min ||
    filters.has_device_limit ||
    filters.unlimited_traffic ||
    filters.trial ||
    filters.inactive_hours
  );

  const clearAdvanced = () => onFilterChange({origin:undefined,
    attention: undefined,
    expires_within_days: undefined,
    usage_percent_min: undefined,
    has_device_limit: undefined,
    unlimited_traffic: undefined,
    trial: undefined,
    inactive_hours: undefined,
    offset: 0,
  });

  return (
    <Stack dir={i18n.dir()} spacing={2.5} w="full" minW={0}>
      <Flex
        w="full"
        minW={0}
        align="center"
        gap={2}
        flexWrap="wrap"
        overflowX="visible"
        pb={{ base: 1, lg: 0 }}
        sx={{ scrollbarWidth: "thin" }}
      >
        <Select aria-label="منبع ساخت" w="155px" size="sm" h="36px" fontSize="xs" value={filters.origin||""} onChange={e=>onFilterChange({origin:e.target.value||undefined,offset:0})}>
          <option value="">همه منابع ساخت</option><option value="web">پنل وب</option><option value="bot">ربات</option><option value="key">کلید API</option><option value="api">API با نشست</option><option value="unknown">نامشخص</option>
        </Select>
        <Select
          aria-label="مرتب‌سازی کاربران"
          value={filters.sort}
          onChange={(event) => onFilterChange({ sort: event.target.value, offset: 0 })}
          size="sm"
          h="36px"
          w={{ base: "calc(50% - 4px)", md: "175px" }}
          flexShrink={0}
          borderRadius="12px"
          fontSize="xs"
          fontWeight="700"
          {...control}
          sx={{ option: { background: "var(--panel-surface)", color: "var(--panel-text)" } }}
        >
          {sortOptions.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </Select>
      </Flex>

      <Flex
        gap={1.5}
        w="full"
        minW={0}
        overflowX="visible"
        flexWrap="wrap"
        pb={{ base: 1, xl: 0 }}
        sx={{ scrollbarWidth: "thin" }}
      >
        <HStack spacing={1} color="var(--panel-text-muted)" flexShrink={0}>
          <FilterIcon />
          <Text fontSize="xs" fontWeight="700" whiteSpace="nowrap">فیلتر هوشمند</Text>
        </HStack>
        <FilterChip
          active={Boolean(filters.attention)}
          label="نیازمند توجه"
          onClick={() => onFilterChange({ attention: filters.attention ? undefined : true, offset: 0 })}
        />
        <FilterChip
          active={Boolean(filters.expires_within_days)}
          label={summary.data ? `انقضا ≤ ${summary.data.expiring_within_days.toLocaleString("fa-IR")} روز` : "نزدیک انقضا"}
          disabled={!summary.data}
          onClick={() => onFilterChange({
            expires_within_days: filters.expires_within_days ? undefined : summary.data?.expiring_within_days,
            offset: 0,
          })}
        />
        <FilterChip
          active={Boolean(filters.usage_percent_min)}
          label={summary.data ? `مصرف ≥ ${summary.data.high_usage_threshold_percent.toLocaleString("fa-IR")}٪` : "مصرف بالا"}
          disabled={!summary.data}
          onClick={() => onFilterChange({
            usage_percent_min: filters.usage_percent_min ? undefined : summary.data?.high_usage_threshold_percent,
            offset: 0,
          })}
        />
        <FilterChip
          active={Boolean(filters.has_device_limit)}
          label="محدودیت دستگاه"
          onClick={() => onFilterChange({ has_device_limit: filters.has_device_limit ? undefined : true, offset: 0 })}
        />
        <FilterChip
          active={Boolean(filters.unlimited_traffic)}
          label="ترافیک نامحدود"
          onClick={() => onFilterChange({ unlimited_traffic: filters.unlimited_traffic ? undefined : true, offset: 0 })}
        />
        <FilterChip
          active={Boolean(filters.trial)}
          label="آزمایشی"
          onClick={() => onFilterChange({
            trial: filters.trial ? undefined : true,
            without_plan: filters.trial ? filters.without_plan : undefined,
            offset: 0,
          })}
        />
        <FilterChip
          active={Boolean(filters.inactive_hours)}
          label="بدون فعالیت ۷ روز"
          onClick={() => onFilterChange({ online: undefined, inactive_hours: filters.inactive_hours ? undefined : 24 * 7, offset: 0 })}
        />
        {advancedActive && (
          <Button
            size="xs"
            h="30px"
            px={2.5}
            flexShrink={0}
            variant="ghost"
            color="var(--panel-text-muted)"
            leftIcon={<ClearIcon />}
            onClick={clearAdvanced}
            fontSize="xs"
          >
            پاک کردن
          </Button>
        )}
      </Flex>
    </Stack>
  );
};

export const FiltersCompact: FC = () => {
  const { loading, filters, onFilterChange, refetchUsers, onCreateUser } = useDashboard();
  const { i18n } = useTranslation();
  const [search, setSearch] = useState(filters.search || "");
  const [planCreateOpen, setPlanCreateOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { userData } = useGetUser();
  const isOwner = userData.is_sudo || userData.role === "OWNER";
  const capabilities = useQuery<AdminCapabilities, Error>(
    ["admin-capabilities", userData.username],
    () => fetch("/admin/capabilities")
  );
  const canManageAdmins = Boolean(capabilities.data?.can_manage_admins);
  const adminOptions = useQuery<AdminOption[], Error>(
    ["user-filter-admins", userData.username],
    () => fetch("/admins", { query: { limit: 1000 } }),
    { enabled: isOwner && canManageAdmins, staleTime: 30000 }
  );
  const changeAdmin = (event: ChangeEvent<HTMLSelectElement>) =>
    onFilterChange({ admin: event.target.value || undefined, offset: 0 });

  const changePlan = (event: ChangeEvent<HTMLSelectElement>) => {
    const value = event.target.value;
    if (value === "without") {
      onFilterChange({ plan_id: undefined, without_plan: true, trial: undefined, offset: 0 });
      return;
    }
    onFilterChange({
      plan_id: value ? Number(value) : undefined,
      without_plan: undefined,
      offset: 0,
    });
  };

  type Option = {group_id:number|null;group_name:string;plan_id:number|null;plan_name:string};
  const catalog=useQuery<Option[]>(["management-options",userData.username],()=>fetch("/users/management/options"),{enabled:!!userData.username,staleTime:15000,refetchInterval:60000});
  const rows=catalog.data||[];
  const groups=Array.from(new Map(rows.filter(r=>r.group_id).map(r=>[r.group_id!,r.group_name])).entries());
  const plans=Array.from(new Map(rows.filter(r=>r.plan_id&&(!filters.access_group_id||r.group_id===filters.access_group_id)).map(r=>[r.plan_id!,{id:r.plan_id!,name:r.plan_name}])).values());
  const advancedCount = [ filters.origin, filters.attention, filters.expires_within_days, filters.usage_percent_min, filters.has_device_limit, filters.unlimited_traffic, filters.trial, filters.inactive_hours, filters.sort !== "-created_at"].filter(Boolean).length;
  useEffect(() => setSearch(filters.search || ""), [filters.search]);

  const account = useQuery<AccountSummary, Error>("account-summary", () => fetch("/account/summary"));
  const accountActive = account.data?.account_status === "ACTIVE";

  const updateSearch = useMemo(
    () => debounce((value: string) => onFilterChange({ search: value || undefined, offset: 0 }), 280),
    [onFilterChange]
  );
  useEffect(() => () => updateSearch.cancel(), [updateSearch]);


  return (
    <Stack dir={i18n.dir()} spacing={2} px={2} pt={2} pb={2} minW={0}>
      <Flex align="center" gap={2} wrap="wrap" w="full" minW={0}>
        <InputGroup
          flex="1 1 210px"
          minW={{ base: "full", md: "190px" }}

          ms={{ base: 0, xl: "auto" }}
        >
          <InputLeftElement pointerEvents="none" h="38px" color="var(--panel-text-muted)"><SearchIcon /></InputLeftElement>
          <Input
            h="38px"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              updateSearch(event.target.value.trim());
            }}
            aria-label="جستجوی کاربران"
            placeholder="جستجو در نام کاربری یا توضیحات..."
            fontSize="xs"
            borderRadius="12px"
            {...control}
          />
        </InputGroup>
        <div className="user-quick">
        <Select aria-label="گروه دسترسی" value={filters.access_group_id||""} onChange={e=>onFilterChange({access_group_id:Number(e.target.value)||undefined,plan_id:undefined,without_plan:undefined,offset:0})} h="36px" fontSize="xs" {...control}>
          <option value="">همه گروه‌ها</option>
          {groups.map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </Select>
        <Select
          aria-label="فیلتر پلن"
          value={filters.without_plan ? "without" : filters.plan_id ? String(filters.plan_id) : ""}
          onChange={changePlan}
          size="sm"
          h="36px"
          w={{ base: "calc(50% - 4px)", md: "144px" }}
          flexShrink={0}
          borderRadius="12px"
          fontSize="xs"
          fontWeight="700"
          {...control}
          sx={{ option: { background: "var(--panel-surface)", color: "var(--panel-text)" } }}
        >
          <option value="">همه پلن‌ها</option>
          <option value="without">سفارشی</option>
          {plans.map((plan) => (
            <option key={plan.id} value={plan.id}>{plan.name}</option>
          ))}
        </Select>

        {isOwner && canManageAdmins && (
          <Select
            aria-label="فیلتر ادمین"
            value={filters.admin || ""}
            onChange={changeAdmin}
            size="sm"
            h="36px"
            w={{ base: "calc(50% - 4px)", md: "132px" }}
            flexShrink={0}
            borderRadius="12px"
            fontSize="xs"
            fontWeight="700"
            {...control}
            sx={{ option: { background: "var(--panel-surface)", color: "var(--panel-text)" } }}
          >
            <option value="">همه ادمین‌ها</option>
            {adminOptions.data?.map((admin) => <option key={admin.username} value={admin.username}>{admin.username}</option>)}
          </Select>
        )}

        </div>
        <HStack
          spacing={1.5}
          w={{ base: "full", md: "auto" }}
          minW={0}
          overflowX="visible"
          flexWrap="wrap"
          flexShrink={1}
          pb={{ base: 1, md: 0 }}
          sx={{ scrollbarWidth: "thin" }}
        >
          {accountActive && (isOwner || canCreatePlan(account.data)) && <Button size="sm" h="38px" colorScheme="primary" leftIcon={<AddIcon />} onClick={() => setPlanCreateOpen(true)}>ساخت سریع از پلن</Button>}
          {accountActive && canCreateForm(account.data) && <Button size="sm" h="38px" variant="outline" leftIcon={<AddIcon />} onClick={() => onCreateUser(true)}>ساخت سفارشی</Button>}
          <Button size="sm" h="38px" variant="outline" leftIcon={<FilterIcon />} aria-expanded={filtersOpen} aria-controls="user-advanced-filters" onClick={() => setFiltersOpen(v => !v)}>فیلترها{advancedCount ? ` (${advancedCount.toLocaleString("fa-IR")})` : ""}</Button>
          <IconButton
            aria-label="به‌روزرسانی کاربران"
            icon={loading ? <Spinner size="xs" /> : <ReloadIcon />}
            size="sm"
            minW="38px"
            w="38px"
            h="38px"
            flexShrink={0}
            variant="outline"
            borderColor="var(--panel-border)"
            onClick={refetchUsers}
            isDisabled={loading}
            borderRadius="12px"
          />
        </HStack>




      </Flex>

      <Box id="user-advanced-filters" hidden={!filtersOpen} pt={filtersOpen ? 2 : 0} borderTopWidth={filtersOpen ? "1px" : 0} borderColor="var(--panel-border)">{filtersOpen && <UserManagementControls />}</Box>
      <CreateUserFromPlan isOpen={planCreateOpen} onClose={() => setPlanCreateOpen(false)} />
    </Stack>
  );
};

export default FiltersCompact;
