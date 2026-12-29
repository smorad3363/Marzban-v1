import {
  Badge,
  Box,
  Button,
  Divider,
  HStack,
  IconButton,
  Input,
  SimpleGrid,
  Stack,
  Table,
  TableContainer,
  Tbody,
  Td,
  Text,
  Th,
  Thead,
  Tooltip,
  Tr,
  chakra,
} from "@chakra-ui/react";
import {
  ArrowPathIcon,
  PauseIcon,
  PencilSquareIcon,
  PlayIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { FC, Fragment } from "react";
import { useTranslation } from "react-i18next";
import { AdminTrialQuota } from "components/AdminTrialQuota";
import { ManagedAdmin } from "types/Admin";
import { formatBytes } from "utils/formatByte";
import { AdminAvatar, billingModeLabels, control, DetailChip, StatusPill } from "./AdminUi";

const EditIcon = chakra(PencilSquareIcon, { baseStyle: { w: 4, h: 4 } });
const DeleteIcon = chakra(TrashIcon, { baseStyle: { w: 4, h: 4 } });
const PauseActionIcon = chakra(PauseIcon, { baseStyle: { w: 4, h: 4 } });
const PlayActionIcon = chakra(PlayIcon, { baseStyle: { w: 4, h: 4 } });
const ResetIcon = chakra(ArrowPathIcon, { baseStyle: { w: 4, h: 4 } });

export type CreditOperation = "grant" | "reclaim";

type Props = {
  admins: ManagedAdmin[];
  currentUsername: string;
  hierarchyReady: boolean;
  creditAmounts: Record<string, string>;
  busy: boolean;
  onCreditAmountChange: (username: string, value: string) => void;
  onCredit: (item: ManagedAdmin, operation: CreditOperation) => void;
  onEdit: (item: ManagedAdmin) => void;
  onDelete: (item: ManagedAdmin) => void;
  onStatus: (item: ManagedAdmin) => void;
  onTrialReset: (item: ManagedAdmin) => void;
};

const creationModeLabel = (item: ManagedAdmin) => {
  if (item.user_creation_mode === "PLAN_ONLY") return "فقط پلن";
  if (item.user_creation_mode === "FREE_FORM") return "سفارشی";
  if (item.user_creation_mode === "FORM_ONLY") return "فقط فرم";
  return "پلن + سفارشی";
};

const limitText = (value: number | null | undefined, suffix = "") =>
  value == null ? "نامحدود" : `${value.toLocaleString("fa-IR")}${suffix}`;

const InlineDetails: FC<{ item: ManagedAdmin }> = ({ item }) => (
  <Box as="details"><Box as="summary" cursor="pointer" color="var(--panel-text-muted)" fontSize="xs" py={1}>جزئیات و دسترسی‌ها</Box><HStack spacing={1.5} flexWrap="wrap" rowGap={1.5}>
    <Text color="var(--panel-text-muted)" fontSize="xs" fontWeight="700" me={1}>اطلاعات:</Text>
    <DetailChip label="والد" value={item.parent_username || "ریشه"} />
    <DetailChip label="ساخت کاربر" value={creationModeLabel(item)} />
    <DetailChip label="مصرف کل" value={String(formatBytes(item.quota.lifetime_consumed_traffic))} />
    <DetailChip label="ساخت کل" value={String(formatBytes(item.quota.lifetime_created_traffic))} />
    <DetailChip label="عملیات مانده" value={limitText(item.quota.operation_allowance_remaining)} />
    <DetailChip label="مدت کاربر" value={limitText(item.policy.max_user_duration_days, " روز")} />
    <DetailChip label="انقضا" value={item.policy.expiry_date || "نامحدود"} />
    <DetailChip label="تلگرام" value={item.telegram_id?.toString() || "ثبت نشده"} />
    <Box w={{ base: "full", xl: "1px" }} h={{ base: "1px", xl: "24px" }} bg="var(--panel-border)" mx={1} />
    <Text color="var(--panel-text-muted)" fontSize="xs" fontWeight="700" me={1}>دسترسی:</Text>
    <DetailChip label="ایجاد" value={item.policy.prevent_user_creation ? "مسدود" : "مجاز"} tone={item.policy.prevent_user_creation ? "var(--panel-danger)" : "var(--panel-success)"} />
    <DetailChip label="حذف" value={item.policy.prevent_user_deletion ? "مسدود" : "مجاز"} tone={item.policy.prevent_user_deletion ? "var(--panel-danger)" : "var(--panel-success)"} />
    <DetailChip label="ریست" value={item.policy.prevent_user_reset ? "مسدود" : "مجاز"} tone={item.policy.prevent_user_reset ? "var(--panel-danger)" : "var(--panel-success)"} />
    <DetailChip label="نامحدود" value={item.policy.prevent_unlimited_traffic ? "مسدود" : "مجاز"} tone={item.policy.prevent_unlimited_traffic ? "var(--panel-warning)" : "var(--panel-success)"} />
  </HStack></Box>
);

export const AdminTable: FC<Props> = ({
  admins,
  currentUsername,
  hierarchyReady,
  creditAmounts,
  busy,
  onCreditAmountChange,
  onCredit,
  onEdit,
  onDelete,
  onStatus,
  onTrialReset,
}) => {
  const { t } = useTranslation();

  const canEdit = (item: ManagedAdmin) =>
    hierarchyReady && (item.role !== "OWNER" || item.username === currentUsername);
  const canAct = (item: ManagedAdmin) =>
    hierarchyReady && item.role !== "OWNER" && item.username !== currentUsername;

  const statusActionLabel = (item: ManagedAdmin) => {
    if (item.account_status === "SUSPENDED") return "رفع فریز";
    if (item.account_status === "DISABLED") return "فعال‌سازی";
    return "فریز";
  };

  const rowActions = (item: ManagedAdmin) => {
    const amount = creditAmounts[item.username] || "";
    const validAmount = Number.isFinite(Number(amount)) && Number(amount) > 0;

    return (
      <HStack className="console-admin-actions" justify="end" spacing={2} minW={0} flexWrap="wrap">
        {canAct(item) && (
          <HStack className="console-admin-credit" spacing={1} flexWrap="wrap">
            <Button
              aria-label={`کاهش اعتبار ${item.username}`}
              size="sm"
              h="36px"
              minW="64px"
              px={3}
              gap={2}
              color="var(--panel-danger)"
              bg="var(--panel-danger-soft)"
              borderWidth="1px"
              borderColor="var(--panel-danger-border)"
              borderRadius="12px"
              isDisabled={!validAmount || busy}
              onClick={() => onCredit(item, "reclaim")}
              transition="background .16s ease, border-color .16s ease, transform .16s ease"
              _hover={{ bg: "var(--panel-danger-soft)", borderColor: "var(--panel-danger-border)", }}
              _active={{ transform: "translateY(0)" }}
            >
              <Text as="span" fontSize="19px" lineHeight="1" fontWeight="400">−</Text>
              <Text as="span" fontSize="12px" fontWeight="700">کاهش</Text>
            </Button>

            <Input
              aria-label={`مبلغ اعتبار ${item.username}`}
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              value={amount}
              onChange={(event) => onCreditAmountChange(item.username, event.target.value)}
              placeholder={item.policy.billing_mode === "USER_CREDIT" ? "اعتبار ماهانه" : "مبلغ (تومان)"}
              size="sm"
              dir="ltr"
              textAlign="center"
              w="112px"
              h="36px"
              px={2}
              borderRadius="12px"
              fontSize="xs"
              fontWeight="700"
              sx={{ fontVariantNumeric: "tabular-nums" }}
              {...control}
            />

            <Button
              aria-label={`افزایش اعتبار ${item.username}`}
              size="sm"
              h="36px"
              minW="64px"
              px={3}
              gap={2}
              color="var(--panel-success)"
              bg="var(--panel-success-soft)"
              borderWidth="1px"
              borderColor="var(--panel-success-border)"
              borderRadius="12px"
              isDisabled={!validAmount || busy}
              onClick={() => onCredit(item, "grant")}
              transition="background .16s ease, border-color .16s ease, transform .16s ease"
              _hover={{ bg: "var(--panel-success-soft)", borderColor: "rgba(74,222,128,.48)", }}
              _active={{ transform: "translateY(0)" }}
            >
              <Text as="span" fontSize="19px" lineHeight="1" fontWeight="400">+</Text>
              <Text as="span" fontSize="12px" fontWeight="700">افزایش</Text>
            </Button>
          </HStack>
        )}

        <Tooltip label="ویرایش" hasArrow>
          <IconButton
            aria-label={`ویرایش ${item.username}`}
            icon={<EditIcon />}
            size="sm"
            minW="36px"
            h="36px"
            color="var(--panel-accent)"
            bg="var(--panel-accent-soft)"
            borderWidth="1px"
            borderColor="var(--panel-accent-border)"
            borderRadius="12px"
            isDisabled={!canEdit(item)}
            onClick={() => onEdit(item)}
            _hover={{ bg: "var(--panel-accent-soft-strong)", }}
            _active={{ transform: "translateY(0)" }}
          />
        </Tooltip>

        {canAct(item) && (
          <>
            {["ALLOCATED_TRAFFIC", "USED_TRAFFIC", "USER_CREDIT"].includes(item.policy.billing_mode || "") && <AdminTrialQuota admin={item} disabled={busy} />}
            <Tooltip label={statusActionLabel(item)} hasArrow>
              <IconButton
                aria-label={`${statusActionLabel(item)} ${item.username}`}
                icon={item.account_status === "ACTIVE" ? <PauseActionIcon /> : <PlayActionIcon />}
                size="sm"
                minW="36px"
                h="36px"
                color={item.account_status === "ACTIVE" ? "var(--panel-warning)" : "var(--panel-success)"}
                bg={item.account_status === "ACTIVE" ? "var(--panel-warning-soft)" : "var(--panel-success-soft)"}
                borderWidth="1px"
                borderColor={item.account_status === "ACTIVE" ? "var(--panel-warning-soft)" : "var(--panel-success-border)"}
                borderRadius="12px"
                isDisabled={busy}
                onClick={() => onStatus(item)}
                _hover={{ bg: item.account_status === "ACTIVE" ? "var(--panel-warning-soft)" : "var(--panel-success-soft)", }}
                _active={{ transform: "translateY(0)" }}
              />
            </Tooltip>

            {item.trial_quota_limit > 0 && ["ALLOCATED_TRAFFIC", "USED_TRAFFIC", "USER_CREDIT"].includes(item.policy.billing_mode || "") && (
              <Tooltip label="بازنشانی سهمیه تست" hasArrow>
                <IconButton
                  aria-label={`بازنشانی سهمیه تست ${item.username}`}
                  icon={<ResetIcon />}
                  size="sm"
                  minW="36px"
                  h="36px"
                  color="var(--panel-info)"
                  bg="var(--panel-info-soft)"
                  borderWidth="1px"
                  borderColor="var(--panel-info-border)"
                  borderRadius="12px"
                  isDisabled={busy}
                  onClick={() => onTrialReset(item)}
                  _hover={{ bg: "var(--panel-info-soft)", }}
                  _active={{ transform: "translateY(0)" }}
                />
              </Tooltip>
            )}

            <Tooltip label="حذف ادمین" hasArrow>
              <IconButton
                aria-label={`حذف ${item.username}`}
                icon={<DeleteIcon />}
                size="sm"
                minW="36px"
                h="36px"
                color="var(--panel-danger)"
                bg="var(--panel-danger-soft)"
                borderWidth="1px"
                borderColor="var(--panel-danger-border)"
                borderRadius="12px"
                isDisabled={busy}
                onClick={() => onDelete(item)}
                _hover={{ bg: "var(--panel-danger-soft)", }}
                _active={{ transform: "translateY(0)" }}
              />
            </Tooltip>
          </>
        )}
      </HStack>
    );
  };

  return (
    <>
      <TableContainer className="console-admin-table" display={{ base: "none", lg: "block" }} overflowX="auto">
        <Table size="sm" minW="1050px" sx={{ tableLayout: "fixed" }}>
          <Thead bg="var(--panel-nested)">
            <Tr>
              <Th w="16%" fontSize="xs">ادمین</Th>
              <Th w="8%" fontSize="xs">وضعیت</Th>
              <Th w="13%" fontSize="xs">نقش و اعتبار</Th>
              <Th w="10%" fontSize="xs">کیف پول</Th>
              <Th w="9%" fontSize="xs">کاربران</Th>
              <Th w="7%" fontSize="xs">والد</Th>
              <Th w="37%" fontSize="xs" textAlign="end">عملیات سریع</Th>
            </Tr>
          </Thead>
          <Tbody>
            {admins.map((item) => {
              const isItemOwner = item.role === "OWNER";
              return (
                <Fragment key={item.username}>
                  <Tr
                    role="group"
                    data-disabled={item.account_status === "DISABLED" ? "true" : undefined}
                    transition="background-color .16s ease, box-shadow .16s ease"
                    _hover={{ bg: "var(--panel-row-hover)", boxShadow: "inset 3px 0 0 var(--panel-accent)" }}
                  >
                    <Td py={3}>
                      <HStack spacing={2} minW={0}>
                        <AdminAvatar username={item.username} owner={isItemOwner} />
                        <Box minW={0}>
                          <Text dir="ltr" textAlign="start" fontSize="13px" fontWeight="700" noOfLines={1}>{item.username}</Text>
                          <Text mt={1} color="var(--panel-text-muted)" fontSize="xs" noOfLines={1}>
                            {item.user_creation_mode === "PLAN_ONLY" ? "ساخت کاربر فقط از پلن" : "ساخت کاربر سفارشی"}
                          </Text>
                        </Box>
                      </HStack>
                    </Td>
                    <Td><StatusPill status={item.account_status} />{["frozen", "disabled"].includes(item.policy.financial_state || "") && <Badge colorScheme="red">{item.policy.financial_state === "frozen" ? "فریز مالی" : "قطع مالی کاربران"}</Badge>}</Td>
                    <Td>
                      <HStack spacing={1.5} flexWrap="wrap">
                        <Badge variant="outline" color={isItemOwner ? "var(--panel-accent)" : "var(--panel-text-body)"} borderColor={isItemOwner ? "var(--panel-accent-border)" : "var(--panel-border)"} bg={isItemOwner ? "var(--panel-accent-soft)" : "var(--panel-muted-soft)"} fontSize="xs" textTransform="none">
                          {t(`admins.role.${item.role}`)}
                        </Badge>
                        {!isItemOwner && <Badge variant="outline" color="var(--panel-text-body)" borderColor="var(--panel-border)" fontSize="xs" textTransform="none">
                          {billingModeLabels[item.policy.billing_mode || ""] || "—"}
                        </Badge>}
                      </HStack>
                    </Td>
                    <Td>
                      <Text fontSize="13px" fontWeight="700" sx={{ fontVariantNumeric: "tabular-nums" }}>
                        {isItemOwner ? "بدون سقف" : item.policy.billing_mode === "USER_CREDIT" ? ((item.quota.time_remaining_days??0)/30).toLocaleString("fa-IR") : item.policy.money_balance_toman.toLocaleString("fa-IR")}
                      </Text>
                      {!isItemOwner && <Text mt={1} color="var(--panel-text-muted)" fontSize="xs">{item.policy.billing_mode === "USER_CREDIT" ? "اعتبار زمانی" : "تومان"}</Text>}
                    </Td>
                    <Td>
                      <Text fontSize="13px" fontWeight="700">
                        {item.quota.current_users.toLocaleString("fa-IR")}
                        <Text as="span" color="var(--panel-text-muted)" fontSize="xs" fontWeight="600">
                          {item.policy.billing_mode==="USER_CREDIT" ? "" : item.quota.max_users == null ? " / ∞" : ` / ${item.quota.max_users.toLocaleString("fa-IR")}`}
                        </Text>
                      </Text>
                      <Text mt={1} color="var(--panel-text-muted)" fontSize="xs">
                        {item.policy.billing_mode==="USER_CREDIT" ? (item.quota.time_remaining_days??0)+" روز باقیمانده" : item.quota.remaining_user_slots == null ? "بدون سقف" : `${item.quota.remaining_user_slots.toLocaleString("fa-IR")} باقی‌مانده`}
                      </Text>
                    </Td>
                    <Td>
                      <Text dir="ltr" color={item.parent_username ? "var(--panel-text-body)" : "var(--panel-text-muted)"} fontSize="12px" fontWeight="700" noOfLines={1}>
                        {item.parent_username || "—"}
                      </Text>
                    </Td>
                    <Td textAlign="end" py={2.5}>{rowActions(item)}</Td>
                  </Tr>
                  <Tr bg="var(--panel-toolbar)">
                    <Td colSpan={7} py={2} px={4} borderBottomColor="rgba(148,163,184,.14)">
                      <InlineDetails item={item} />
                    </Td>
                  </Tr>
                </Fragment>
              );
            })}
          </Tbody>
        </Table>
      </TableContainer>

      <Stack display={{ base: "flex", lg: "none" }} divider={<Divider borderColor="var(--panel-border)" />} spacing={0}>
        {admins.map((item) => {
          const isItemOwner = item.role === "OWNER";
          const amount = creditAmounts[item.username] || "";
          const validAmount = Number.isFinite(Number(amount)) && Number(amount) > 0;

          return (
            <Box key={item.username} p={3.5} role="group" transition="background .16s ease" _hover={{ bg: "var(--panel-row-hover)" }}>
              <HStack justify="space-between" align="start" gap={3}>
                <HStack align="start" spacing={2.5} minW={0}>
                  <AdminAvatar username={item.username} owner={isItemOwner} />
                  <Box minW={0}>
                    <HStack spacing={2} flexWrap="wrap">
                      <Text dir="ltr" fontSize="14px" fontWeight="700">{item.username}</Text>
                      <StatusPill status={item.account_status} />{["frozen", "disabled"].includes(item.policy.financial_state || "") && <Badge colorScheme="red">{item.policy.financial_state === "frozen" ? "فریز مالی" : "قطع مالی کاربران"}</Badge>}
                    </HStack>
                    <Text mt={1} color="var(--panel-text-muted)" fontSize="xs" dir="ltr">{item.parent_username ? `↳ ${item.parent_username}` : "ادمین ریشه"}</Text>
                  </Box>
                </HStack>
                <HStack spacing={1}>
                  <IconButton aria-label="ویرایش" icon={<EditIcon />} size="sm" colorScheme="blue" variant="ghost" isDisabled={!canEdit(item)} onClick={() => onEdit(item)} />
                  {canAct(item) && (
                    <>
                      <IconButton aria-label={statusActionLabel(item)} icon={item.account_status === "ACTIVE" ? <PauseActionIcon /> : <PlayActionIcon />} size="sm" colorScheme="orange" variant="ghost" onClick={() => onStatus(item)} />
                      <IconButton aria-label="حذف" icon={<DeleteIcon />} size="sm" colorScheme="red" variant="ghost" onClick={() => onDelete(item)} />
                    </>
                  )}
                </HStack>
              </HStack>

              <SimpleGrid columns={2} gap={3} mt={3}>
                <Box>
                  <Text color="var(--panel-text-muted)" fontSize="xs">نقش / اعتبار</Text>
                  <HStack mt={1.5} spacing={1} flexWrap="wrap">
                    <Badge colorScheme={isItemOwner ? "purple" : "blue"} fontSize="xs">{t(`admins.role.${item.role}`)}</Badge>
                    {!isItemOwner && <Badge variant="outline" borderColor="whiteAlpha.200" color="var(--panel-text-body)" fontSize="xs">{billingModeLabels[item.policy.billing_mode || ""] || "—"}</Badge>}
                  </HStack>
                </Box>
                <Box>
                  <Text color="var(--panel-text-muted)" fontSize="xs">{item.policy.billing_mode === "USER_CREDIT" ? "اعتبار ماهانه" : "کیف پول"}</Text>
                  <Text mt={1.5} fontWeight="700">{isItemOwner ? "بدون سقف" : item.policy.billing_mode === "USER_CREDIT" ? ((item.quota.time_remaining_days??0)/30).toLocaleString("fa-IR") : `${item.policy.money_balance_toman.toLocaleString("fa-IR")} تومان`}</Text>
                </Box>
              </SimpleGrid>

              {canAct(item) && (
                <Stack mt={3} spacing={2}>
                  <Input
                    type="number"
                    min={1}
                    step={1}
                    inputMode="numeric"
                    value={amount}
                    onChange={(event) => onCreditAmountChange(item.username, event.target.value)}
                    placeholder={item.policy.billing_mode === "USER_CREDIT" ? "اعتبار ماهانه" : "مبلغ اعتبار (تومان)"}
                    size="sm"
                    dir="ltr"
                    textAlign="center"
                    borderRadius="12px"
                    {...control}
                  />
                  <HStack spacing={2}>
                    <Button
                      flex="1"
                      size="sm"
                      h="38px"
                      color="var(--panel-danger)"
                      bg="var(--panel-danger-soft)"
                      borderWidth="1px"
                      borderColor="var(--panel-danger-border)"
                      borderRadius="12px"
                      isDisabled={!validAmount || busy}
                      onClick={() => onCredit(item, "reclaim")}
                      _hover={{ bg: "var(--panel-danger-soft)" }}
                    >
                      <Text as="span" me={2} fontSize="18px">−</Text>
                      کاهش
                    </Button>
                    <Button
                      flex="1"
                      size="sm"
                      h="38px"
                      color="var(--panel-success)"
                      bg="var(--panel-success-soft)"
                      borderWidth="1px"
                      borderColor="var(--panel-success-border)"
                      borderRadius="12px"
                      isDisabled={!validAmount || busy}
                      onClick={() => onCredit(item, "grant")}
                      _hover={{ bg: "var(--panel-success-soft)" }}
                    >
                      <Text as="span" me={2} fontSize="18px">+</Text>
                      افزایش
                    </Button>
                  </HStack>
                </Stack>
              )}

              <Box mt={3} pt={3} borderTopWidth="1px" borderColor="var(--panel-border)">
                <InlineDetails item={item} />
              </Box>
            </Box>
          );
        })}
      </Stack>
    </>
  );
};
