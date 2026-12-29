from datetime import date
import re
from typing import Literal, Optional

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from passlib.context import CryptContext
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.db import Session, crud, get_db
from app.device_limit.constants import (
    DEFAULT_ADMIN_SUBSCRIPTION_MODES,
    SubscriptionMode,
)
from app.utils.admin_billing import BillingMode
from app.models.admin_hierarchy import AdminPlanPriceInput
from app.utils.jwt import get_admin_payload
from config import SUDOERS

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/admin/token")  # Admin view url


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"


class Admin(BaseModel):
    id: Optional[int] = None
    username: str
    is_sudo: bool = False
    role: Optional[Literal["OWNER", "ADMIN"]] = None
    parent_admin_id: Optional[int] = None
    external_api_enabled: bool = False
    bot_client: bool = Field(default=False,exclude=True)
    auth_method: Literal["session", "automation"] = Field(default="session", exclude=True)
    key_label: Optional[str] = Field(default=None, exclude=True)
    api_scopes: set[str] = Field(default_factory=set, exclude=True)
    telegram_id: Optional[int] = None
    phone: Optional[str] = None
    dashboard_theme: Literal["heisenberg", "black_gold"] = "heisenberg"
    logo_url: Optional[str] = None
    discord_webhook: Optional[str] = None
    users_usage: Optional[int] = None
    model_config = ConfigDict(from_attributes=True)

    @field_validator("role", mode="before")
    @classmethod
    def normalize_role(cls, value):
        value = getattr(value, "code", value)
        return value if value in (None, "OWNER", "ADMIN") else "ADMIN"

    @field_validator("users_usage",  mode='before')
    def cast_to_int(cls, v):
        if v is None:  # Allow None values
            return v
        if isinstance(v, float):  # Allow float to int conversion
            return int(v)
        if isinstance(v, int):  # Allow integers directly
            return v
        raise ValueError("must be an integer or a float, not a string")  # Reject strings

    @classmethod
    def get_admin(cls, token: str, db: Session):
        from app.utils import admin_hierarchy

        payload = get_admin_payload(token)
        if payload:
            if (
                not admin_hierarchy.hierarchy_enabled(db)
                and payload['username'] in SUDOERS
                and payload['is_sudo'] is True
            ):
                return cls(username=payload['username'], is_sudo=True)

            dbadmin = crud.get_admin(db, payload['username'])
            if not dbadmin:
                return

            if dbadmin.password_reset_at:
                if not payload.get("created_at"):
                    return
                if dbadmin.password_reset_at > payload.get("created_at"):
                    return

            result = cls.from_authenticated_record(db, dbadmin)
            result.bot_client = bool(payload.get("bot_client"))
            return result

        authenticated = admin_hierarchy.authenticate_api_token(db, token)
        if authenticated is None:
            return
        dbadmin, scopes = authenticated
        result = cls.from_authenticated_record(db, dbadmin)
        result.key_label = getattr(dbadmin, "authenticated_key_label", None)
        result.auth_method = "automation"
        result.api_scopes = scopes
        return result

    @classmethod
    def from_authenticated_record(cls, db: Session, dbadmin):
        from app.utils import admin_hierarchy
        result = cls.model_validate(dbadmin)
        if admin_hierarchy.hierarchy_enabled(db):
            owner = admin_hierarchy.is_owner(db, dbadmin)
            result.role = "OWNER" if owner else "ADMIN"
            result.is_sudo = owner
        return result

    @classmethod
    def get_current(cls,
                    request: Request,
                    db: Session = Depends(get_db),
                    token: str = Depends(oauth2_scheme)):
        from app.utils import admin_hierarchy

        admin = cls.get_admin(token, db)
        if not admin:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Could not validate credentials",
                headers={"WWW-Authenticate": "Bearer"},
            )
        dbadmin = crud.get_admin(db, admin.username)
        if dbadmin is not None and admin_hierarchy.hierarchy_enabled(db):
            owner = admin_hierarchy.is_owner(db, dbadmin)
            admin.role = "OWNER" if owner else "ADMIN"
            admin.is_sudo = owner
            state = admin_hierarchy.effective_account_status_code(db, dbadmin.id)
            read_only_paths = {"/api/admin", "/api/admin/logout", "/api/account/summary", "/api/account/activity", "/api/admin-management/requests-alerts"}
            suspended_read_allowed = (
                state == admin_hierarchy.SUSPENDED
                and request.method.upper() in {"GET", "HEAD", "OPTIONS"}
            )
            disabled_path_allowed = (
                state == admin_hierarchy.DISABLED
                and request.url.path in read_only_paths
            )
            logout_allowed = request.url.path == "/api/admin/logout"
            # Exact self-service paths; no account or user mutation is granted.
            alert_read_allowed = request.method.upper() in {"GET", "HEAD"} and request.url.path in {
                "/api/admin-management/alert-center", "/api/admin-management/alert-events"}
            alert_action_allowed = request.method.upper() == "POST" and (
                request.url.path == "/api/account/restriction-followup" or
                (request.url.path.startswith("/api/admin-management/alert-center/") and
                 request.url.path.endswith("/seen") and request.url.path.split("/")[-2].isdigit()))
            if (
                state != admin_hierarchy.ACTIVE
                and not suspended_read_allowed
                and not disabled_path_allowed
                and not logout_allowed
                and not alert_read_allowed
                and not alert_action_allowed
            ):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail={"code": "account_read_only", "message": f"Administrative account is {state.lower()}"},
                )
        if request is not None and hasattr(request, "state"):
            client = request.headers.get("X-Panel-Client","").lower()
            bot_session = client == "bot" or (admin.auth_method != "automation" and client != "dashboard" and getattr(admin,"bot_client",False))
            request.state.creation_client = (
                (("bot" if (admin.key_label or "").lower().startswith("bot:") else "key"), admin.key_label) if admin.auth_method == "automation" else
                ("bot",None) if bot_session else ("web",None) if client=="dashboard" else ("api",None)
            )
        if admin.auth_method == "automation":
            required_scope = cls._required_api_scope(request.method, request.url.path)
            if required_scope is None or required_scope not in admin.api_scopes:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail={"code": "api_scope_forbidden", "message": "Automation token lacks endpoint scope"},
                )
        return admin

    @staticmethod
    def _required_api_scope(method: str, path: str) -> Optional[str]:
        write = method.upper() not in {"GET", "HEAD", "OPTIONS"}
        if path in {"/api/available-user-plans", "/api/access-groups"} and not write:
            return "plans:read"
        if path.startswith("/api/account"):
            return "account:read"
        if path.startswith("/api/user-plans"):
            return "plans:write" if write else "plans:read"
        if path.startswith("/api/user") or path.startswith("/api/users"):
            return "users:write" if write else "users:read"
        if path.startswith("/api/admin-management") or path.startswith("/api/admins"):
            return None if write else "admins:read"
        if path.startswith("/api/audit"):
            return "audit:read" if not write else None
        return None

    @classmethod
    def check_sudo_admin(cls,
                         request: Request,
                         db: Session = Depends(get_db),
                         token: str = Depends(oauth2_scheme)):
        from app.utils import admin_hierarchy

        admin = cls.get_current(request, db, token)
        dbadmin = crud.get_admin(db, admin.username)
        if dbadmin is not None and admin_hierarchy.hierarchy_enabled(db):
            allowed = admin_hierarchy.is_owner(db, dbadmin)
        else:
            allowed = admin.is_sudo
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You're not allowed"
            )
        return admin

    @classmethod
    def check_admin_manager(cls,
                            request: Request,
                            db: Session = Depends(get_db),
                            token: str = Depends(oauth2_scheme)):
        from app.utils import admin_hierarchy

        admin = cls.get_current(request, db, token)
        dbadmin = crud.get_admin(db, admin.username)
        effective_owner_session = dbadmin is not None and admin_hierarchy.is_owner(db, dbadmin)
        if dbadmin is None or not (
            effective_owner_session or admin_hierarchy.can_manage_children(db, dbadmin)
        ):
            raise HTTPException(status_code=403, detail="You're not allowed")
        return admin


class AdminCreate(Admin):
    password: str
    telegram_id: Optional[int] = None
    phone: Optional[str] = Field(default=None, max_length=32)
    discord_webhook: Optional[str] = None

    @property
    def hashed_password(self):
        return pwd_context.hash(self.password)

    @field_validator("discord_webhook")
    @classmethod
    def validate_discord_webhook(cls, value):
        if value and not value.startswith("https://discord.com"):
            raise ValueError("Discord webhook must start with 'https://discord.com'")
        return value

    @field_validator("phone")
    @classmethod
    def normalize_phone(cls, value):
        value = value.strip() if value else None
        if value and re.fullmatch(r"09\d{9}", value) is None:
            raise ValueError("Phone must match 09xxxxxxxxx")
        return value or None


class AdminModify(BaseModel):
    password: Optional[str] = None
    is_sudo: Optional[bool] = None
    telegram_id: Optional[int] = None
    phone: Optional[str] = Field(default=None, max_length=32)
    discord_webhook: Optional[str] = None

    @property
    def hashed_password(self):
        if self.password:
            return pwd_context.hash(self.password)

    @field_validator("discord_webhook")
    @classmethod
    def validate_discord_webhook(cls, value):
        if value and not value.startswith("https://discord.com"):
            raise ValueError("Discord webhook must start with 'https://discord.com'")
        return value

    @field_validator("phone")
    @classmethod
    def normalize_phone(cls, value):
        value = value.strip() if value else None
        if value and re.fullmatch(r"09\d{9}", value) is None:
            raise ValueError("Phone must match 09xxxxxxxxx")
        return value or None


class AdminPartialModify(AdminModify):
    """Inherit optional fields and their defaults for partial updates."""

    pass


class AdminInDB(Admin):
    username: str
    hashed_password: str

    def verify_password(self, plain_password):
        return pwd_context.verify(plain_password, self.hashed_password)


class AdminValidationResult(BaseModel):
    username: str
    is_sudo: bool


class MarzhelpAdminPolicy(BaseModel):
    """Editable MarzHelp limits exposed to sudo admins in the dashboard."""

    billing_mode: Optional[BillingMode] = BillingMode.LEGACY_COMPAT
    money_billing_enabled: bool = False
    money_balance_toman: int = Field(default=0)
    last_positive_charge_toman: int = Field(default=0, ge=0)
    financial_state: str = "normal"
    financial_limits_enabled: bool = True
    financial_freeze_percent: int = Field(default=10, ge=1, le=1000)
    financial_disable_percent: int = Field(default=20, ge=1, le=1000)
    used_traffic_price_per_gib_toman: Optional[int] = Field(default=None, ge=0)
    total_traffic: Optional[int] = Field(default=None, ge=0)
    expiry_date: Optional[date] = None
    user_limit: Optional[int] = Field(default=None, ge=0)
    max_users: Optional[int] = Field(default=None, ge=0)
    device_capacity_limit: Optional[int] = Field(default=None, ge=1)
    admin_traffic_warning_percent: int = Field(default=80, ge=1, le=100)
    sudo_traffic_warning_percent: int = Field(default=80, ge=1, le=100)
    all_inbounds: bool = True
    allowed_inbounds: list[str] = Field(default_factory=list)
    all_user_limits: bool = True
    allowed_user_limits: list[int] = Field(default_factory=list)
    allowed_subscription_modes: list[SubscriptionMode] = Field(
        default_factory=lambda: list(DEFAULT_ADMIN_SUBSCRIPTION_MODES)
    )
    view_full_client_ip: bool = True
    max_user_duration_days: Optional[int] = Field(default=None, ge=1)
    calculate_volume: Literal["used_traffic", "created_traffic"] = "used_traffic"
    access_group_ids: Optional[list[int]] = None
    prevent_user_creation: bool = False
    manual_refund_enabled: bool = False
    prevent_user_deletion: bool = False
    prevent_user_reset: bool = False
    prevent_revoke_subscription: bool = False
    prevent_unlimited_traffic: bool = False
    model_config = ConfigDict(from_attributes=True)

    @model_validator(mode="after")
    def validate_financial_thresholds(self):
        if self.financial_disable_percent <= self.financial_freeze_percent:
            raise ValueError("Disable percentage must exceed freeze percentage")
        return self

    @field_validator("access_group_ids")
    @classmethod
    def normalize_access_group_ids(cls, value):
        if value is None:
            return None
        if any(group_id <= 0 for group_id in value):
            raise ValueError("Access Group IDs must be positive")
        return sorted(set(value))

    @field_validator("allowed_inbounds")
    @classmethod
    def normalize_inbounds(cls, value: list[str]) -> list[str]:
        return sorted({tag.strip() for tag in value if tag.strip()})

    @field_validator("allowed_user_limits")
    @classmethod
    def normalize_user_limits(cls, value: list[int]) -> list[int]:
        if any(limit < 1 for limit in value):
            raise ValueError("Allowed user limits must be positive integers")
        return sorted(set(value))

    @field_validator("allowed_subscription_modes")
    @classmethod
    def normalize_subscription_modes(
        cls, value: list[SubscriptionMode]
    ) -> list[SubscriptionMode]:
        return sorted(set(value), key=lambda item: item.value)

    @model_validator(mode="after")
    def validate_selected_permissions(self):
        if not self.all_inbounds and not self.allowed_inbounds:
            raise ValueError("Select at least one inbound")
        if not self.all_user_limits and not self.allowed_user_limits:
            raise ValueError("Select at least one user limit")
        if not self.allowed_subscription_modes:
            raise ValueError("Select at least one subscription mode")
        return self


class AdminQuotaSummary(BaseModel):
    time_remaining_days: Optional[int] = None
    current_users: int
    lifetime_consumed_traffic: int = 0
    lifetime_created_traffic: int = 0
    max_users: Optional[int] = None
    remaining_user_slots: Optional[int] = None
    credit_limit: Optional[int] = None
    credit_used: int = 0
    credit_remaining: Optional[int] = None
    credit_usage_percent: Optional[float] = None
    credit_calculation_mode: Literal["used_traffic", "created_traffic"] = "used_traffic"
    billing_mode: Optional[BillingMode] = BillingMode.LEGACY_COMPAT
    operation_allowance_remaining: Optional[int] = None
    admin_warning_percent: int = 80
    sudo_warning_percent: int = 80
    admin_warning_active: bool = False
    sudo_warning_active: bool = False


class ManagedAdmin(Admin):
    time_limit_days: Optional[int] = None
    account_status: Literal["ACTIVE", "SUSPENDED", "DISABLED"] = "ACTIVE"
    parent_username: Optional[str] = None
    active_owner_freeze_event_id: Optional[int] = None
    trial_quota: int = 0
    trial_quota_limit: int = 0
    trials_used: int = 0
    user_count: int = 0
    capacity_used: int = 0
    policy: MarzhelpAdminPolicy
    quota: AdminQuotaSummary
    plan_category_ids: list[int] = Field(default_factory=list)
    plan_prices: list[AdminPlanPriceInput] = Field(default_factory=list)
    user_creation_mode: Literal["FORM_ONLY", "PLAN_ONLY", "BOTH", "FREE_FORM"] = "PLAN_ONLY"
    can_manage_plans: bool = False
    can_create_admins: bool = False
    can_delegate_admin_creation: bool = False
    can_create_allocated_children: bool = True
    admin_creation_limit: Optional[int] = None
    admin_creations_used: int = 0
    delegated_admin_creation_limit: int = 0
    admin_creation_remaining: Optional[int] = None


class AdminCapabilities(BaseModel):
    hierarchy_enabled: bool = False
    all_inbounds: bool = True
    allowed_inbounds: list[str] = Field(default_factory=list)
    all_user_limits: bool = True
    allowed_user_limits: list[int] = Field(default_factory=list)
    allowed_subscription_modes: list[SubscriptionMode] = Field(
        default_factory=lambda: list(DEFAULT_ADMIN_SUBSCRIPTION_MODES)
    )
    allowed_form_duration_days: list[int] = Field(default_factory=list)
    view_full_client_ip: bool = True
    capacity_used: int = 0
    capacity_limit: Optional[int] = None
    capacity_remaining: Optional[int] = None
    quota: AdminQuotaSummary = Field(
        default_factory=lambda: AdminQuotaSummary(
            current_users=0,
        )
    )
    can_manage_admins: bool = False
    can_create_admins: bool = False
    can_delegate_admin_creation: bool = False
    can_create_allocated_children: bool = True
    admin_creation_limit: Optional[int] = None
    admin_creations_used: int = 0
    delegated_admin_creation_limit: int = 0
    admin_creation_remaining: Optional[int] = None
    allowed_child_roles: list[Literal["ADMIN"]] = Field(default_factory=list)
    allowed_child_billing_modes: list[BillingMode] = Field(default_factory=list)
    allowed_child_user_creation_modes: list[Literal["FORM_ONLY", "PLAN_ONLY", "BOTH", "FREE_FORM"]] = Field(default_factory=list)
    can_delegate_plan_management: bool = False


class ManagedAdminList(BaseModel):
    admins: list[ManagedAdmin]
    total: int
    offset: int
    limit: int


class ManagedAdminCreate(AdminCreate):
    initial_time_days: Optional[int] = Field(default=None, ge=1, le=300000000)
    sale_plan_ids: Optional[list[int]] = None
    policy: MarzhelpAdminPolicy = Field(default_factory=lambda: MarzhelpAdminPolicy(prevent_user_reset=True))

    @field_validator("policy")
    @classmethod
    def default_manual_reset_policy(cls, policy: MarzhelpAdminPolicy) -> MarzhelpAdminPolicy:
        if "prevent_user_reset" not in policy.model_fields_set:
            return policy.model_copy(update={"prevent_user_reset": policy.billing_mode != BillingMode.USED_TRAFFIC})
        return policy

    plan_category_ids: list[int] = Field(default_factory=list)
    user_creation_mode: Literal["FORM_ONLY", "PLAN_ONLY", "BOTH", "FREE_FORM"] = "PLAN_ONLY"
    can_manage_plans: bool = False
    can_create_admins: bool = False
    can_delegate_admin_creation: bool = False
    can_create_allocated_children: bool = True
    admin_creation_limit: Optional[int] = Field(default=0, ge=0)
    initial_money_credit_toman: int = Field(default=0, ge=0)
    plan_prices: list[AdminPlanPriceInput] = Field(default_factory=list)


class ManagedAdminModify(AdminModify):
    time_limit_days: Optional[int] = Field(default=None, ge=0, le=300000000)
    expected_time_days: Optional[int] = Field(default=None, ge=0)
    sale_plan_ids: Optional[list[int]] = None
    policy: MarzhelpAdminPolicy
    account_limit: Optional[int] = Field(default=None, ge=0)
    expected_account_limit: Optional[int] = Field(default=None, ge=0)
    plan_category_ids: Optional[list[int]] = None
    user_creation_mode: Optional[Literal["FORM_ONLY", "PLAN_ONLY", "BOTH", "FREE_FORM"]] = None
    can_manage_plans: Optional[bool] = None
    can_create_admins: bool = False
    can_delegate_admin_creation: bool = False
    can_create_allocated_children: bool = True
    admin_creation_limit: Optional[int] = Field(default=0, ge=0)
    plan_prices: Optional[list[AdminPlanPriceInput]] = None


class AdminDeleteRequest(BaseModel):
    strategy: Literal["delete_users", "disable_users", "keep_users"] = "keep_users"


class BrandingUpdate(BaseModel):
    dashboard_theme: Literal["heisenberg", "black_gold"]


class BrandingResponse(BaseModel):
    dashboard_theme: Literal["heisenberg", "black_gold"] = "heisenberg"
    logo_url: Optional[str] = None


class SystemBrandingUpdate(BaseModel):
    panel_name: str = Field(min_length=1, max_length=80)
    login_title: str = Field(min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=280)


class SystemBrandingResponse(SystemBrandingUpdate):
    logo_url: Optional[str] = None
    favicon_url: Optional[str] = None
