import {
  Button,
  chakra,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Text,
  useToast,
} from "@chakra-ui/react";
import { TrashIcon } from "@heroicons/react/24/outline";
import { useDashboard } from "contexts/DashboardContext";
import { FC, useRef, useState } from "react";
import { fetch } from "service/http";
import { localizedApiError } from "utils/apiError";
import { useQueryClient } from "react-query";
import { Trans, useTranslation } from "react-i18next";
import { Icon } from "./Icon";

export const DeleteIcon = chakra(TrashIcon, {
  baseStyle: {
    w: 5,
    h: 5,
  },
});

export type DeleteUserModalProps = {
  deleteCallback?: () => void;
};

export const DeleteUserModal: FC<DeleteUserModalProps> = () => {
  const [loading, setLoading] = useState(false);
  const { deletingUser: user, onDeletingUser, deleteUser } = useDashboard();
  const { t } = useTranslation();
  const toast = useToast();
  const client = useQueryClient();
  const request = useRef<{ username: string; key: string } | null>(null);
  const canVolumeRefund = user?.manual_refund_enabled && user.owner_billing_mode === 'ALLOCATED_TRAFFIC' && !!user.data_limit;
  const canMoneyRefund = user?.manual_refund_enabled && user.owner_billing_mode === 'ALLOCATED_TRAFFIC';
  const onClose = () => {
    onDeletingUser(null);
  };
  const onDelete = () => {
    if (user) {
      setLoading(true);
      deleteUser(user)
        .then((result) => {
          toast({
            title: result?.status === "PENDING" ? "درخواست حذف و بازگشت وجه برای ادمین بالاسری ثبت شد" : t("deleteUser.deleteSuccess", { username: user.username }),
            description: result?.refund_toman ? `${result.refund_toman.toLocaleString("fa-IR")} تومان به ادمین خریدار برگردانده شد` : undefined,
            status: "success",
            isClosable: true,
            position: "top",
            duration: 3000,
          });
        })
        .then(onClose)
        .catch((error) => toast({ title: 'حذف انجام نشد', description: localizedApiError(error), status: 'error' }))
        .finally(setLoading.bind(null, false));
    }
  };
  const refund = async (volume: boolean) => {
    if (!user || loading) return;
    setLoading(true);
    try {
      if (volume) {
        if (request.current?.username !== user.username) request.current = {username: user.username, key: crypto.randomUUID()};
        const key = request.current.key;
        const result = await fetch<{status: string; approved_refund_amount?: number}>(`/users/${encodeURIComponent(user.username)}/allocated-traffic-refunds`, {method: "POST", body: {request_reason: "درخواست بازگشت حجم با حذف کاربر", correlation_id: key, idempotency_key: key}});
        toast({title: result.status === "APPROVED" ? "حجم باقی‌مانده بازگشت داده شد" : "درخواست بررسی بازگشت حجم ثبت شد", status: "success"});
      } else {
        const result = await fetch<{status?: string; refund_toman?: number}>(`/user/${encodeURIComponent(user.username)}?request_refund=true`, {method: "DELETE"});
        toast({title: result.status === "PENDING" ? "درخواست بازگشت وجه ثبت شد" : "حذف انجام شد", status: "success"});
      }
      request.current = null;
      useDashboard.getState().refetchUsers();
      client.invalidateQueries("account-summary");
      client.invalidateQueries("admin-requests-alerts");
      client.invalidateQueries("allocated-refunds");
      onClose();
    } catch (error) {
      toast({title: "درخواست انجام نشد", description: localizedApiError(error), status: "error"});
    } finally { setLoading(false); }
  };
  return (
    <Modal isCentered isOpen={!!user} onClose={onClose} size="sm">
      <ModalOverlay bg="var(--panel-overlay)" backdropFilter="blur(5px)" />
      <ModalContent mx="3">
        <ModalHeader pt={6}>
          <Icon color="red">
            <DeleteIcon />
          </Icon>
        </ModalHeader>
        <ModalCloseButton mt={3} />
        <ModalBody>
          <Text fontWeight="semibold" fontSize="lg">
            {t("deleteUser.title")}
          </Text>
          {user && (
            <Text
              mt={1}
              fontSize="sm"
              _dark={{ color: "var(--panel-text-muted)" }}
              color="var(--panel-text-muted)"
            >
              <Trans components={{ b: <b /> }}>
                {t("deleteUser.prompt", { username: user.username })}
              </Trans>
            </Text>
          )}
          <Text mt={3} fontSize="sm">حذف مستقیم سرویس مصرف‌شده، اعتبار آن را برنمی‌گرداند.</Text>
          {canVolumeRefund && <Button mt={3} w="full" variant="outline" colorScheme="orange" isDisabled={loading} onClick={() => refund(true)}>درخواست حذف و بازگشت حجم باقی‌مانده</Button>}
          {canMoneyRefund && <Button mt={2} w="full" variant="outline" isDisabled={loading} onClick={() => refund(false)}>درخواست بررسی بازگشت وجه</Button>}
        </ModalBody>
        <ModalFooter display="flex">
          <Button size="sm" onClick={onClose} me={3} w="full" variant="outline" isDisabled={loading}>
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            w="full"
            colorScheme="red"
            onClick={onDelete}
            isLoading={loading}
          >
            {t("delete")}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
};
