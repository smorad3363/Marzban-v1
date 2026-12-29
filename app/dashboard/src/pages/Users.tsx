import { Alert, AlertIcon, Box, Button, Card, Stack } from "@chakra-ui/react";
import { AppShell } from "components/AppShell";
import { DeleteUserModal } from "components/DeleteUserModal";
import { FiltersCompact } from "components/FiltersCompact";
import { QRCodeDialog } from "components/QRCodeDialog";
import { ResetUserUsageModal } from "components/ResetUserUsageModal";
import { RevokeSubscriptionModal } from "components/RevokeSubscriptionModal";
import { UserDialog } from "components/UserDialog";
import { WorkspaceSummary } from "components/WorkspaceSummary";
import { UsersTablePro } from "components/UsersTablePro";
import { fetchInbounds, useDashboard } from "contexts/DashboardContext";
import { FC, useEffect, useState } from "react";

export const Users: FC = () => {
  const [networkError, setNetworkError] = useState(false);
  const loadNetwork = () => fetchInbounds().then(() => setNetworkError(false), () => setNetworkError(true));
  useEffect(() => {
    useDashboard.getState().refetchUsers();
    loadNetwork();
  }, []);
  return (
    <AppShell>
      <Stack spacing={3}>
        <WorkspaceSummary />
        <Card
          as="section"
          className="console-users-workspace"
          aria-label="مدیریت کاربران"
          borderWidth="1px"
          borderColor="var(--panel-border)"
          borderRadius="14px"
          boxShadow="var(--shadow-panel)"
          overflow="hidden"
        >
          {networkError && (
            <Alert status="error" flexWrap="wrap" gap={2}>
              <AlertIcon />دریافت اینباندها انجام نشد
              <Button size="sm" onClick={loadNetwork}>تلاش دوباره</Button>
            </Alert>
          )}
          <FiltersCompact />
          <Box px={{ base: 2, md: 3 }} pb={3}>
            <UsersTablePro />
          </Box>
        </Card>
      </Stack>
      <UserDialog />
      <DeleteUserModal />
      <QRCodeDialog />
      <ResetUserUsageModal />
      <RevokeSubscriptionModal />
    </AppShell>
  );
};
export default Users;
