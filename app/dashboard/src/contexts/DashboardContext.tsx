import { StatisticsQueryKey } from "components/Statistics";
import { fetch } from "service/http";
import { User, UserCreate, UserPlanMeta } from "types/User";
import { getAuthToken } from "utils/authStorage";
import { queryClient } from "utils/react-query";
import { getUsersPerPageLimitSize } from "utils/userPreferenceStorage";
import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";

export type FilterType = {
  search?: string;
  limit?: number;
  offset?: number;
  sort: string;
  admin?: string;
  origin?: string;
  online?: boolean;
  status?: "active" | "disabled" | "limited" | "expired" | "on_hold";
  access_group_id?: number;
  plan_id?: number;
  without_plan?: boolean;
  trial?: boolean;
  attention?: boolean;
  expires_within_days?: number;
  usage_percent_min?: number;
  has_device_limit?: boolean;
  unlimited_traffic?: boolean;
  inactive_hours?: number;
};
export type ProtocolType = "vmess" | "vless" | "trojan" | "shadowsocks";

export type FilterUsageType = {
  start?: string;
  end?: string;
};

export type InboundType = {
  tag: string;
  protocol: ProtocolType;
  network: string;
  tls: string;
  port?: number;
};
export type Inbounds = Map<ProtocolType, InboundType[]>;

type DashboardStateType = {
  isCreatingNewUser: boolean;
  editingUser: User | null | undefined;
  deletingUser: User | null;
  version: string | null;
  users: {
    users: User[];
    total: number;
    page: number;
    page_size: number;
    pages: number;
    origins?: Record<string,{kind:string;name:string}>;
    creators?: Record<string,string>;
    plan_meta: Record<string, UserPlanMeta | null>;
  };
  inbounds: Inbounds;
  loading: boolean;
  usersError: boolean;
  filters: FilterType;
  subscribeUrl: string | null;
  QRcodeLinks: string[] | null;
  isEditingHosts: boolean;
  isEditingNodes: boolean;
  isShowingNodesUsage: boolean;
  isResetingAllUsage: boolean;
  resetUsageUser: User | null;
  revokeSubscriptionUser: User | null;
  isEditingCore: boolean;
  onCreateUser: (isOpen: boolean) => void;
  onEditingUser: (user: User | null) => void;
  onDeletingUser: (user: User | null) => void;
  onResetAllUsage: (isResetingAllUsage: boolean) => void;
  refetchUsers: () => void;
  resetAllUsage: () => Promise<void>;
  onFilterChange: (filters: Partial<FilterType>) => void;
  deleteUser: (user: User) => Promise<{ status?: string; request_id?: number; refund_toman?: number }>;
  createUser: (user: UserCreate) => Promise<User>;
  editUser: (user: UserCreate) => Promise<void>;
  fetchUserUsage: (user: User, query: FilterUsageType) => Promise<void>;
  setQRCode: (links: string[] | null) => void;
  setSubLink: (subscribeURL: string | null) => void;
  onEditingHosts: (isEditingHosts: boolean) => void;
  onEditingNodes: (isEditingHosts: boolean) => void;
  onShowingNodesUsage: (isShowingNodesUsage: boolean) => void;
  resetDataUsage: (user: User) => Promise<void>;
  revokeSubscription: (user: User) => Promise<void>;
};

type UsersPage = DashboardStateType["users"];
let latestUsersRequest = 0;

const invalidateUserAggregates = () => {
  queryClient.invalidateQueries(StatisticsQueryKey);
  queryClient.invalidateQueries(["users-summary"]);
  queryClient.invalidateQueries(["account-summary"]);
  queryClient.invalidateQueries(["dashboard-overview-v2"]);
  queryClient.invalidateQueries(["daily-sales"]);
};

const fetchUsers = async (query: FilterType): Promise<void> => {
  const authToken = getAuthToken();
  const requestId = ++latestUsersRequest;
  const current = () => getAuthToken() === authToken && requestId === latestUsersRequest;
  const requestQuery = Object.fromEntries(
    Object.entries(query).filter(([, value]) => value !== undefined && value !== null && value !== "" && value !== false)
  );
  useDashboard.setState({ loading: true });
  try {
    const users = await fetch<UsersPage>("/users/management", { query: requestQuery });
    if (!current()) return;
    const size = query.limit || users.page_size;
    if (size > 0 && (query.offset || 0) > 0 && (query.offset || 0) >= users.total) {
      // Deleting the final row of a page may remove several pages in a bulk job.
      const offset = Math.max(0, Math.ceil(users.total / size) - 1) * size;
      useDashboard.getState().onFilterChange({ offset });
      return;
    }
    useDashboard.setState({ users, usersError: false });
  } catch {
    if (current()) useDashboard.setState({ usersError: true });
  } finally {
    if (current()) useDashboard.setState({ loading: false });
  }
};

export const fetchInbounds = async () => {
  const authToken = getAuthToken();
  const inbounds = await fetch<Record<string, InboundType[]>>("/inbounds");
  if (getAuthToken() === authToken) {
    useDashboard.setState({ inbounds: new Map(Object.entries(inbounds)) as Inbounds });
  }
};

export const useDashboard = create(
  subscribeWithSelector<DashboardStateType>((set, get) => ({
    version: null,
    editingUser: null,
    deletingUser: null,
    isCreatingNewUser: false,
    QRcodeLinks: null,
    subscribeUrl: null,
    users: {
      users: [],
      total: 0,
      page: 1,
      page_size: getUsersPerPageLimitSize(),
      pages: 0,
      plan_meta: {},
    },
    loading: true,
    usersError: false,
    isResetingAllUsage: false,
    isEditingHosts: false,
    isEditingNodes: false,
    isShowingNodesUsage: false,
    resetUsageUser: null,
    revokeSubscriptionUser: null,
    filters: {
      username: "",
      limit: getUsersPerPageLimitSize(),
      sort: "-created_at",
    },
    inbounds: new Map(),
    isEditingCore: false,
    refetchUsers: () => {
      fetchUsers(get().filters);
    },
    resetAllUsage: () => {
      return fetch(`/users/reset`, { method: "POST" }).then(() => {
        get().onResetAllUsage(false);
        get().refetchUsers();
        invalidateUserAggregates();
      });
    },
    onResetAllUsage: (isResetingAllUsage) => set({ isResetingAllUsage }),
    onCreateUser: (isCreatingNewUser) => set({ isCreatingNewUser }),
    onEditingUser: (editingUser) => {
      set({ editingUser });
    },
    onDeletingUser: (deletingUser) => {
      set({ deletingUser });
    },
    onFilterChange: (filters) => {
      set(state => ({
        filters: { ...state.filters, ...filters },
        users: { ...state.users, users: [], plan_meta: {}, creators: {}, origins: {} },
        usersError: false,
      }));
      get().refetchUsers();
    },
    setQRCode: (QRcodeLinks) => {
      set({ QRcodeLinks });
    },
    deleteUser: (user: User) => {
      set({ editingUser: null });
      return fetch<{ status?: string; request_id?: number; refund_toman?: number }>(`/user/${user.username}`, { method: "DELETE" }).then((result) => {
        set({ deletingUser: null });
        get().refetchUsers();
        invalidateUserAggregates();
        return result;
      });
    },
    createUser: (body: UserCreate) => {
      return fetch<User>(`/user`, { method: "POST", body }).then((createdUser) => {
        set({ editingUser: null });
        get().refetchUsers();
        invalidateUserAggregates();
        return createdUser;
      });
    },
    editUser: (body: UserCreate) => {
      return fetch(`/user/${body.username}`, { method: "PUT", body }).then(
        () => {
          get().onEditingUser(null);
          get().refetchUsers();
          invalidateUserAggregates();
        }
      );
    },
    fetchUserUsage: (body: User, query: FilterUsageType) => {
      const requestQuery = Object.fromEntries(
        Object.entries(query).filter(([, value]) => value !== undefined && value !== null && value !== "")
      );
      return fetch(`/user/${body.username}/usage`, { method: "GET", query: requestQuery });
    },
    onEditingHosts: (isEditingHosts: boolean) => {
      set({ isEditingHosts });
    },
    onEditingNodes: (isEditingNodes: boolean) => {
      set({ isEditingNodes });
    },
    onShowingNodesUsage: (isShowingNodesUsage: boolean) => {
      set({ isShowingNodesUsage });
    },
    setSubLink: (subscribeUrl) => {
      set({ subscribeUrl });
    },
    resetDataUsage: (user) => {
      return fetch(`/user/${user.username}/reset`, { method: "POST" }).then(
        () => {
          set({ resetUsageUser: null });
          get().refetchUsers();
          invalidateUserAggregates();
        }
      );
    },
    revokeSubscription: (user) => {
      return fetch(`/user/${user.username}/revoke_sub`, {
        method: "POST",
      }).then((updated: User) => {
        set(state => ({
          revokeSubscriptionUser: null,
          editingUser: state.editingUser?.id === updated.id ? updated : state.editingUser,
        }));
        get().refetchUsers();
      });
    },
  }))
);

export const resetDashboardState = () => {
  ++latestUsersRequest;
  useDashboard.setState({
    version: null,
    editingUser: null,
    deletingUser: null,
    isCreatingNewUser: false,
    QRcodeLinks: null,
    subscribeUrl: null,
    users: {
      users: [],
      total: 0,
      page: 1,
      page_size: getUsersPerPageLimitSize(),
      pages: 0,
      plan_meta: {},
    },
    loading: true,
    usersError: false,
    isResetingAllUsage: false,
    isEditingHosts: false,
    isEditingNodes: false,
    isShowingNodesUsage: false,
    resetUsageUser: null,
    revokeSubscriptionUser: null,
    filters: {
      limit: getUsersPerPageLimitSize(),
      sort: "-created_at",
    },
    inbounds: new Map(),
    isEditingCore: false,
  });
};
