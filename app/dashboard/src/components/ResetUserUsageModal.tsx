import {
  Box,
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
  Toast,
  useToast,
} from "@chakra-ui/react";
import { FC, useEffect, useRef, useState } from "react";
import { ArrowPathIcon } from "@heroicons/react/24/outline";
import { Icon } from "./Icon";
import { useDashboard } from "contexts/DashboardContext";
import { useTranslation, Trans } from "react-i18next";
import { localizedApiError } from "utils/apiError";

export const ResetIcon = chakra(ArrowPathIcon, {
  baseStyle: {
    w: 5,
    h: 5,
  },
});

export type DeleteUserModalProps = {};

export const ResetUserUsageModal: FC<DeleteUserModalProps> = () => {
  const [loading, setLoading] = useState(false);
  const { resetUsageUser: user, resetDataUsage } = useDashboard();
  const { t } = useTranslation();
  const toast = useToast();
  const onClose = () => {
    useDashboard.setState({ resetUsageUser: null });
  };
  const onReset = () => {
    if (user) {
      setLoading(true);
      resetDataUsage(user)
        .then(() => {
          toast({
            title: t("resetUserUsage.success", {username: user.username}),
            status: "success",
            isClosable: true,
            position: "top",
            duration: 3000,
          });
        })
        .catch((error) => {
          toast({
            title: t("resetUserUsage.error"),
            description: localizedApiError(error),
            status: "error",
            isClosable: true,
            position: "top",
            duration: 3000,
          });
        })
        .finally(() => {
          setLoading(false);
        });
    }
  };
  return (
    <Modal isCentered isOpen={!!user} onClose={onClose} size="sm">
      <ModalOverlay bg="var(--panel-overlay)" backdropFilter="blur(5px)" />
      <ModalContent mx="3">
        <ModalHeader pt={6}>
          <Icon color="primary.500">
            <ResetIcon />
          </Icon>
        </ModalHeader>
        <ModalCloseButton mt={3} />
        <ModalBody>
          <Text fontWeight="semibold" fontSize="lg">
            {t("resetUserUsage.title")}
          </Text>
          {user && (
            <Text
              mt={1}
              fontSize="sm"
              _dark={{ color: "var(--panel-text-muted)" }}
              color="var(--panel-text-muted)"
            >
              <Trans
                components={{b: <b /> }}>
                {t("resetUserUsage.prompt", {username: user.username})}
              </Trans>
            </Text>
          )}
        </ModalBody>
        <ModalFooter display="flex">
          <Button size="sm" onClick={onClose} me={3} w="full" variant="outline" isDisabled={loading}>
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            w="full"
            colorScheme="primary"
            onClick={onReset}
            isLoading={loading}
          >
            {t("reset")}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
};
