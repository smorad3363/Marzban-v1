import {
  Box,
  Button,
  chakra,
  Drawer,
  DrawerBody,
  DrawerCloseButton,
  DrawerContent,
  DrawerHeader,
  DrawerOverlay,
  Flex,
  HStack,
  IconButton,
  Image,
  SimpleGrid,
  Spacer,
  Stack,
  Text,
  useColorMode,
} from "@chakra-ui/react";
import {
  ArrowLeftOnRectangleIcon,
  ChartPieIcon,
  ClipboardDocumentListIcon,
  Cog6ToothIcon,
  LinkIcon,
  SquaresPlusIcon,
  UserGroupIcon,
  UsersIcon,
  ShieldCheckIcon,
  RectangleStackIcon,
  Bars3Icon,
  XMarkIcon,
  MoonIcon,
  SunIcon,
} from "@heroicons/react/24/outline";
import { resetDashboardState, useDashboard } from "contexts/DashboardContext";
import useGetUser from "hooks/useGetUser";
import { useBranding } from "hooks/useBranding";
import { FC, ReactElement, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "react-query";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { fetch } from "service/http";
import { removeAuthToken } from "utils/authStorage";
import { updateThemeColor } from "utils/themeColor";
import { AccountSummary, AdminCapabilities } from "types/Admin";

const iconProps = { baseStyle: { w: 4, h: 4, flexShrink: 0 } };
const CoreSettingsIcon = chakra(Cog6ToothIcon, iconProps);
const LogoutIcon = chakra(ArrowLeftOnRectangleIcon, iconProps);
const HostsIcon = chakra(LinkIcon, iconProps);
const NodesIcon = chakra(SquaresPlusIcon, iconProps);
const DashboardNavIcon = chakra(ChartPieIcon, iconProps);
const UsersNavIcon = chakra(UsersIcon, iconProps);
const AdminsNavIcon = chakra(UserGroupIcon, iconProps);
const AuditNavIcon = chakra(ClipboardDocumentListIcon, iconProps);
const DeviceLimitNavIcon = chakra(ShieldCheckIcon, iconProps);
const PlansNavIcon = chakra(RectangleStackIcon, iconProps);

type ActionButtonProps = {
  icon: ReactElement;
  label: string;
  onClick: () => void;
  danger?: boolean;
};

const ActionButton: FC<ActionButtonProps> = ({ icon, label, onClick, danger }) => (
  <Button
    size="sm"
    variant="ghost"
    leftIcon={icon}
    justifyContent="flex-start"
    minW={0}
    w="full"
    color={danger ? "var(--panel-danger)" : "var(--panel-text-body)"}
    fontWeight="500"
    _hover={{ bg: danger ? "var(--panel-danger-soft)" : "var(--panel-row-hover)", color: danger ? "var(--panel-danger)" : "var(--panel-text)" }}
    _active={{ bg: danger ? "var(--panel-danger-soft)" : "var(--panel-nested)" }}
    onClick={onClick}
  >
    <Text as="span" noOfLines={1}>{label}</Text>
  </Button>
);

export const Header: FC = () => {
  const { userData, getUserIsSuccess, getUserIsPending } = useGetUser();
  const { branding } = useBranding();
  const { colorMode, toggleColorMode } = useColorMode();
  const queryClient = useQueryClient();
  const isOwner = !getUserIsPending && getUserIsSuccess && (userData.is_sudo || userData.role === "OWNER");
  const capabilities = useQuery<AdminCapabilities, Error>(
    ["admin-capabilities", userData.username],
    () => fetch("/admin/capabilities"),
    { enabled: getUserIsSuccess }
  );
  const account = useQuery<AccountSummary, Error>(
    "account-summary",
    () => fetch("/account/summary"),
    { enabled: getUserIsSuccess }
  );
  const canManage = Boolean(capabilities.data?.can_manage_admins);
  const canAccessPlans = isOwner || Boolean(
    account.data?.account_status === "ACTIVE" && account.data?.can_manage_plans
  );
  const { onEditingHosts, onEditingNodes } = useDashboard();
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const sidebarLogo = branding.logo_url || userData.logo_url || null;
  const sidebarName = (branding.panel_name || "").trim();
  const showSidebarName = Boolean(sidebarName && sidebarName !== "Operations Console");
  const showSidebarBrand = Boolean(sidebarLogo || showSidebarName);
  useEffect(() => updateThemeColor(colorMode), [colorMode]);
  useEffect(() => { setMobileMenuOpen(false); }, [location.pathname]);
  const isDashboardPage = location.pathname === "/";
  const isUsersPage = location.pathname === "/" || location.pathname.startsWith("/users");
  const isAdminsPage = location.pathname.startsWith("/admins");
  const isAuditPage = location.pathname.startsWith("/audit-logs");
  const isDeviceLimitPage = location.pathname.startsWith("/device-limits");
  const isPlansPage = location.pathname.startsWith("/plans");
  const isSettingsPage = location.pathname.startsWith("/settings");
  const logout = async () => {
    try {
      await fetch("/admin/logout", { method: "POST" });
    } finally {
      removeAuthToken();
      queryClient.clear();
      resetDashboardState();
      navigate("/login/", { replace: true });
    }
  };
  return (
    <Flex
      as="aside"
      className="operations-sidebar"
      data-color-mode={colorMode}
      w={{ base: "full", lg: "216px" }}
      minW={{ lg: "216px" }}
      minH={{ lg: "100dvh" }}
      h={{ lg: "100dvh" }}
      overflowY={{ lg: "auto" }}
      sx={{ "& > *": { flexShrink: 0 } }}
      position={{ base: "relative", lg: "sticky" }}
      top="0"
      zIndex="sticky"
      direction="column"
      bg="var(--panel-sidebar)"
      color="var(--panel-text)"
      borderEndWidth={{ lg: "1px" }}
      borderBottomWidth={{ base: "1px", lg: "0" }}
      borderColor="var(--panel-border)"
      backdropFilter="blur(12px)"
      px={{ base: 4, lg: 4 }}
      py={{ base: 3, lg: 5 }}
    >
      <HStack display={{ base: "flex", lg: showSidebarBrand ? "flex" : "none" }} className="operations-mobile-topbar" justify="space-between" align="center" gap={3} minH="48px">
        {showSidebarBrand && (
          <HStack spacing={3} minW={0}>
            {sidebarLogo && (
              <Image
                src={sidebarLogo}
                alt={showSidebarName ? `${sidebarName} logo` : "لوگوی پنل"}
                boxSize={{ base: "38px", lg: "46px" }}
                objectFit="contain"
                borderRadius="10px"
              />
            )}
            {showSidebarName && (
              <Text fontSize="sm" fontWeight="700" letterSpacing="-0.01em" color="var(--panel-text)" noOfLines={1}>
                {sidebarName}
              </Text>
            )}
          </HStack>
        )}
        <HStack className="operations-mobile-controls" display={{ base: "flex", lg: "none" }} spacing={1} flexShrink={0}>
          <IconButton color="var(--panel-text-body)" onClick={toggleColorMode} size="sm" variant="ghost" aria-label={colorMode === "dark" ? "Use light theme" : "Use dark theme"} icon={colorMode === "dark" ? <SunIcon width={19} /> : <MoonIcon width={19} />} />
          <IconButton color="var(--panel-text)" minW="44px" minH="44px" onClick={() => setMobileMenuOpen((value) => !value)} size="sm" variant="outline" aria-label={mobileMenuOpen ? "بستن منو" : "بازکردن منو"} aria-expanded={mobileMenuOpen} icon={mobileMenuOpen ? <XMarkIcon width={20} /> : <Bars3Icon width={20} />} />
        </HStack>
      </HStack>

      <Text display={{ base: "none", lg: "block" }} mt={showSidebarBrand ? 5 : 0} mb={2} px={3} fontSize="xs" fontWeight="500" color="var(--panel-text-muted)">فضای کاری</Text>
      <Drawer isOpen={mobileMenuOpen} placement="right" onClose={() => setMobileMenuOpen(false)} size="xs">
        <DrawerOverlay bg="rgba(0,0,0,.62)" />
        <DrawerContent className="operations-mobile-drawer" dir="rtl" bg="var(--panel-sidebar)" maxW="min(320px, 88vw)" m={0} h="100dvh" maxH="100dvh">
          <DrawerHeader>منوی مدیریت</DrawerHeader>
          <DrawerCloseButton aria-label="بستن منو" />
          <DrawerBody>
            <Text className="mobile-nav-label">فضای کاری</Text>
      <SimpleGrid as="nav" aria-label="ناوبری اصلی" onClick={(event) => { if ((event.target as Element).closest("a")) setMobileMenuOpen(false); }} columns={1} spacing={1}>
        <Button
          as={Link}
          to="/users/"
          size="md"
          variant={isUsersPage ? "solid" : "ghost"}
          colorScheme={isUsersPage ? "primary" : "gray"}
          color={isUsersPage ? "var(--panel-accent-contrast)" : "var(--panel-text-body)"}
          _hover={isUsersPage ? undefined : { bg: "var(--panel-row-hover)", color: "var(--panel-text)" }}
          leftIcon={<UsersNavIcon />}
          justifyContent="flex-start"
          aria-current={isUsersPage ? "page" : undefined}
        >{t("users")}</Button>
        <Button
          hidden={!canAccessPlans}
          as={Link}
          to="/plans/"
          size="md"
          variant={isPlansPage ? "solid" : "ghost"}
          colorScheme={isPlansPage ? "primary" : "gray"}
          color={isPlansPage ? "var(--panel-accent-contrast)" : "var(--panel-text-body)"}
          _hover={isPlansPage ? undefined : { bg: "var(--panel-row-hover)", color: "var(--panel-text)" }}
          leftIcon={<PlansNavIcon />}
          justifyContent="flex-start"
          aria-current={isPlansPage ? "page" : undefined}
        >پلن‌ها</Button>
        {canManage && (
          <Button
            as={Link}
            to="/admins/"
            size="md"
            variant={isAdminsPage ? "solid" : "ghost"}
            colorScheme={isAdminsPage ? "primary" : "gray"}
            color={isAdminsPage ? "var(--panel-accent-contrast)" : "var(--panel-text-body)"}
            _hover={isAdminsPage ? undefined : { bg: "var(--panel-row-hover)", color: "var(--panel-text)" }}
            leftIcon={<AdminsNavIcon />}
            justifyContent="flex-start"
            aria-current={isAdminsPage ? "page" : undefined}
          >{t("admins.nav")}</Button>
        )}
        {isOwner && (
          <Button
            as={Link}
            to="/device-limits/"
            size="md"
            variant={isDeviceLimitPage ? "solid" : "ghost"}
            colorScheme={isDeviceLimitPage ? "primary" : "gray"}
            color={isDeviceLimitPage ? "var(--panel-accent-contrast)" : "var(--panel-text-body)"}
            _hover={isDeviceLimitPage ? undefined : { bg: "var(--panel-row-hover)", color: "var(--panel-text)" }}
            leftIcon={<DeviceLimitNavIcon />}
            justifyContent="flex-start"
            aria-current={isDeviceLimitPage ? "page" : undefined}
          >{t("deviceLimit.nav")}</Button>
        )}
        {isOwner && <Button as={Link} to="/settings/" size="md" variant={isSettingsPage ? "solid" : "ghost"} colorScheme={isSettingsPage ? "primary" : "gray"} color={isSettingsPage ? "var(--panel-accent-contrast)" : "var(--panel-text-body)"} leftIcon={<CoreSettingsIcon />} justifyContent="flex-start" aria-current={isSettingsPage ? "page" : undefined}>پیکربندی</Button>}
        {(
          <Button
            as={Link}
            to="/audit-logs/"
            size="md"
            variant={isAuditPage ? "solid" : "ghost"}
            colorScheme={isAuditPage ? "primary" : "gray"}
            color={isAuditPage ? "var(--panel-accent-contrast)" : "var(--panel-text-body)"}
            _hover={isAuditPage ? undefined : { bg: "var(--panel-row-hover)", color: "var(--panel-text)" }}
            leftIcon={<AuditNavIcon />}
            justifyContent="flex-start"
            aria-current={isAuditPage ? "page" : undefined}
          >گزارش‌ها</Button>
        )}
      </SimpleGrid>

            {isOwner && <Box className="mobile-nav-section">
              <Text className="mobile-nav-label">تنظیمات سرور</Text>
              <Stack spacing={1}>
                <ActionButton icon={<CoreSettingsIcon />} label={t("core.title")} onClick={() => { setMobileMenuOpen(false); useDashboard.setState({ isEditingCore: true }); }} />
                <ActionButton icon={<HostsIcon />} label={t("header.hostSettings")} onClick={() => { setMobileMenuOpen(false); onEditingHosts(true); }} />
                <ActionButton icon={<NodesIcon />} label={t("header.nodeSettings")} onClick={() => { setMobileMenuOpen(false); onEditingNodes(true); }} />
              </Stack>
            </Box>}
            <Stack className="mobile-nav-section" spacing={1}>
              <Text className="mobile-nav-label">حساب کاربری</Text>
              <Text fontSize="sm" px={3} dir="auto" noOfLines={1}>{userData?.username}</Text>
              <Button onClick={toggleColorMode} size="sm" variant="ghost" leftIcon={colorMode === "dark" ? <SunIcon width={16} /> : <MoonIcon width={16} />} justifyContent="flex-start">{colorMode === "dark" ? "تم روشن" : "تم تیره"}</Button>
              <Button onClick={logout} size="sm" variant="ghost" color="var(--panel-danger)" leftIcon={<LogoutIcon />} justifyContent="flex-start">{t("header.logout")}</Button>
            </Stack>
          </DrawerBody>
        </DrawerContent>
      </Drawer>

      <SimpleGrid as="nav" aria-label="ناوبری اصلی دسکتاپ" display={{ base: "none", lg: "grid" }} columns={1} spacing={1}>
        <Button as={Link} to="/users/" size="md" variant={isUsersPage ? "solid" : "ghost"} colorScheme={isUsersPage ? "primary" : "gray"} color={isUsersPage ? "var(--panel-accent-contrast)" : "var(--panel-text-body)"} leftIcon={<UsersNavIcon />} justifyContent="flex-start" aria-current={isUsersPage ? "page" : undefined}>{t("users")}</Button>
        <Button hidden={!canAccessPlans} as={Link} to="/plans/" size="md" variant={isPlansPage ? "solid" : "ghost"} colorScheme={isPlansPage ? "primary" : "gray"} color={isPlansPage ? "var(--panel-accent-contrast)" : "var(--panel-text-body)"} leftIcon={<PlansNavIcon />} justifyContent="flex-start" aria-current={isPlansPage ? "page" : undefined}>پلن‌ها</Button>
        {canManage && <Button as={Link} to="/admins/" size="md" variant={isAdminsPage ? "solid" : "ghost"} colorScheme={isAdminsPage ? "primary" : "gray"} color={isAdminsPage ? "var(--panel-accent-contrast)" : "var(--panel-text-body)"} leftIcon={<AdminsNavIcon />} justifyContent="flex-start" aria-current={isAdminsPage ? "page" : undefined}>{t("admins.nav")}</Button>}
        {isOwner && <Button as={Link} to="/device-limits/" size="md" variant={isDeviceLimitPage ? "solid" : "ghost"} colorScheme={isDeviceLimitPage ? "primary" : "gray"} color={isDeviceLimitPage ? "var(--panel-accent-contrast)" : "var(--panel-text-body)"} leftIcon={<DeviceLimitNavIcon />} justifyContent="flex-start" aria-current={isDeviceLimitPage ? "page" : undefined}>{t("deviceLimit.nav")}</Button>}
        <Button as={Link} to="/audit-logs/" size="md" variant={isAuditPage ? "solid" : "ghost"} colorScheme={isAuditPage ? "primary" : "gray"} color={isAuditPage ? "var(--panel-accent-contrast)" : "var(--panel-text-body)"} leftIcon={<AuditNavIcon />} justifyContent="flex-start" aria-current={isAuditPage ? "page" : undefined}>گزارش‌ها</Button>
        {isOwner && <Button as={Link} to="/settings/" size="md" variant={isSettingsPage ? "solid" : "ghost"} colorScheme={isSettingsPage ? "primary" : "gray"} color={isSettingsPage ? "var(--panel-accent-contrast)" : "var(--panel-text-body)"} leftIcon={<CoreSettingsIcon />} justifyContent="flex-start" aria-current={isSettingsPage ? "page" : undefined}>پیکربندی</Button>}
      </SimpleGrid>

      {isOwner && (
        <Box display={{ base: "none", lg: "block" }} mt={{ base: 4, lg: 7 }} pt={{ base: 4, lg: 0 }} borderTopWidth={{ base: "1px", lg: "0" }} borderColor="var(--panel-border)">
          <Text mb={2} px={2} fontSize="xs" color="var(--panel-text-muted)" fontFamily="mono" letterSpacing=".1em" textTransform="uppercase">{t("core.configuration")}</Text>
          <SimpleGrid columns={{ base: 2, sm: 3, lg: 1 }} spacing={1}>
            <ActionButton icon={<CoreSettingsIcon />} label={t("core.title")} onClick={() => useDashboard.setState({ isEditingCore: true })} />
            <ActionButton icon={<HostsIcon />} label={t("header.hostSettings")} onClick={() => onEditingHosts(true)} />
            <ActionButton icon={<NodesIcon />} label={t("header.nodeSettings")} onClick={() => onEditingNodes(true)} />
          </SimpleGrid>
        </Box>
      )}

      <Spacer display={{ base: "none", lg: "block" }} />
      <Stack display={{ base: "none", lg: "flex" }} mt={6} pt={4} borderTopWidth="1px" borderColor="var(--panel-border)" spacing={2}>
        <Text fontSize="xs" color="var(--panel-text-muted)" px={2} noOfLines={1}>{userData?.username || "Administrator"}</Text>
        <Button color="var(--panel-text-body)" onClick={toggleColorMode} size="sm" variant="ghost" leftIcon={colorMode === "dark" ? <SunIcon width={16} /> : <MoonIcon width={16} />} justifyContent="flex-start">{colorMode === "dark" ? "تم روشن" : "تم تیره"}</Button>
        <Button onClick={logout} size="sm" variant="ghost" color="var(--panel-danger)" leftIcon={<LogoutIcon />} justifyContent="flex-start" _hover={{ bg: "rgba(239, 68, 68, .14)", color: "var(--panel-danger)" }}>{t("header.logout")}</Button>
      </Stack>
    </Flex>
  );
};
