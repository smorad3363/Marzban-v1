"""Shared technical plans and separately versioned commercial tariffs.

The old AdminUserPlan ID is a stable offer ID, not a template identity.
Historical legacy rows remain readable; a tariff binding is explicit.
"""
from sqlalchemy import (
    BigInteger, Boolean, CheckConstraint, Column, DateTime, ForeignKey,
    Integer, JSON, String, UniqueConstraint, func,
)

from app.db.base import Base


def identifier():
    return BigInteger().with_variant(Integer, "sqlite")


class PlanTemplate(Base):
    __tablename__ = "plan_templates"
    __table_args__ = (
        UniqueConstraint("owner_admin_id", "name", name="uq_plan_template_owner_name"),
    )
    id = Column(identifier(), primary_key=True, autoincrement=True)
    owner_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="RESTRICT"), nullable=False)
    name = Column(String(128), nullable=False)
    archived_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.current_timestamp())


class PlanTemplateVersion(Base):
    __tablename__ = "plan_template_versions"
    __table_args__ = (
        UniqueConstraint("template_id", "version_number", name="uq_template_version"),
        CheckConstraint("version_number > 0 AND data_limit >= 0 AND duration_days > 0",
                        name="ck_template_terms"),
        CheckConstraint("concurrent_user_limit IS NULL OR concurrent_user_limit > 0",
                        name="ck_template_device_limit"),
    )
    id = Column(identifier(), primary_key=True, autoincrement=True)
    template_id = Column(identifier(), ForeignKey("plan_templates.id", ondelete="RESTRICT"), nullable=False)
    version_number = Column(Integer, nullable=False)
    data_limit = Column(BigInteger, nullable=False)
    duration_days = Column(Integer, nullable=False)
    concurrent_user_limit = Column(Integer, nullable=True)
    reset_strategy = Column(String(32), nullable=False)
    renewal_volume_strategy = Column(String(32), nullable=False)
    renewal_time_strategy = Column(String(32), nullable=False)
    is_trial = Column(Boolean, nullable=False)
    created_by_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="RESTRICT"), nullable=False)
    created_at = Column(DateTime, nullable=False, server_default=func.current_timestamp())


class PlanTariff(Base):
    __tablename__ = "plan_tariffs"
    __table_args__ = (
        UniqueConstraint("template_id", "access_group_id", name="uq_tariff_template_group"),
    )
    # Stable public/API offer identity, including all imported legacy IDs.
    id = Column(identifier(), ForeignKey("admin_user_plans.id", ondelete="RESTRICT"), primary_key=True,
                autoincrement=False)
    template_id = Column(identifier(), ForeignKey("plan_templates.id", ondelete="RESTRICT"), nullable=False)
    access_group_id = Column(identifier(), ForeignKey("access_groups.id", ondelete="RESTRICT"), nullable=False)
    created_at = Column(DateTime, nullable=False, server_default=func.current_timestamp())


class PlanTariffVersion(Base):
    __tablename__ = "plan_tariff_versions"
    __table_args__ = (
        UniqueConstraint("tariff_id", "version_number", name="uq_tariff_version"),
        CheckConstraint("version_number > 0 AND price_toman >= 0", name="ck_tariff_version_price"),
        CheckConstraint("state IN ('enabled','renew_only','disabled')", name="ck_tariff_sale_state"),
    )
    id = Column(identifier(), primary_key=True, autoincrement=True)
    tariff_id = Column(identifier(), ForeignKey("plan_tariffs.id", ondelete="RESTRICT"), nullable=False)
    version_number = Column(Integer, nullable=False)
    price_toman = Column(BigInteger, nullable=False)
    state = Column(String(16), nullable=False)
    created_by_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="RESTRICT"), nullable=False)
    created_at = Column(DateTime, nullable=False, server_default=func.current_timestamp())


class GroupTransferRule(Base):
    __tablename__ = "plan_group_transfer_rules"
    __table_args__ = (
        CheckConstraint("source_group_id <> destination_group_id", name="ck_transfer_distinct_groups"),
        CheckConstraint("policy IN ('free','difference','renew_only','owner_only')",
                        name="ck_transfer_policy"),
    )
    source_group_id = Column(identifier(), ForeignKey("access_groups.id", ondelete="CASCADE"), primary_key=True)
    destination_group_id = Column(identifier(), ForeignKey("access_groups.id", ondelete="CASCADE"), primary_key=True)
    policy = Column(String(16), nullable=False)
    updated_by_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="RESTRICT"), nullable=False)


class PlanTariffPurchase(Base):
    """Immutable purchase facts, independent of future tariff or template edits."""
    __tablename__ = "plan_tariff_purchases"
    __table_args__ = (
        CheckConstraint("price_toman >= 0", name="ck_tariff_purchase_price"),
    )
    id = Column(identifier(), primary_key=True, autoincrement=True)
    assignment_id = Column(identifier(), ForeignKey("user_plan_assignments.id", ondelete="SET NULL"),
                           nullable=True, unique=True)
    idempotency_key = Column(String(128), nullable=False, unique=True)
    buyer_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="RESTRICT"), nullable=False)
    actor_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="RESTRICT"), nullable=False)
    tariff_version_id = Column(identifier(), ForeignKey("plan_tariff_versions.id", ondelete="RESTRICT"), nullable=False)
    template_version_id = Column(identifier(), ForeignKey("plan_template_versions.id", ondelete="RESTRICT"), nullable=False)
    access_group_id = Column(identifier(), ForeignKey("access_groups.id", ondelete="RESTRICT"), nullable=False)
    price_toman = Column(BigInteger, nullable=False)
    # Per-level prices and actual billing mode. Never expose parent costs to child.
    billing_snapshot = Column(JSON, nullable=False)
    created_at = Column(DateTime, nullable=False, server_default=func.current_timestamp())


class PlanTariffReservation(Base):
    """Paid future entitlement; only one pending reservation per user."""
    __tablename__ = "plan_tariff_reservations"
    __table_args__ = (
        CheckConstraint("state IN ('pending','activated','cancelled')", name="ck_paid_reservation_state"),
    )
    id = Column(identifier(), primary_key=True, autoincrement=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    pending_user_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=True, unique=True)
    next_plan_id = Column(Integer, ForeignKey("next_plans.id", ondelete="SET NULL"), nullable=True, unique=True)
    purchase_id = Column(identifier(), ForeignKey("plan_tariff_purchases.id", ondelete="RESTRICT"),
                         nullable=False, unique=True)
    activation_assignment_id = Column(identifier(), ForeignKey("user_plan_assignments.id", ondelete="SET NULL"),
                                      nullable=True, unique=True)
    legacy_version_id = Column(identifier(), ForeignKey("admin_user_plan_versions.id", ondelete="RESTRICT"),
                               nullable=False)
    source_group_id = Column(identifier(), ForeignKey("access_groups.id", ondelete="RESTRICT"), nullable=False)
    state = Column(String(16), nullable=False, server_default="pending")
    created_at = Column(DateTime, nullable=False, server_default=func.current_timestamp())
    resolved_at = Column(DateTime, nullable=True)
    resolved_by_admin_id = Column(Integer, ForeignKey("admins.id", ondelete="RESTRICT"), nullable=True)
    activation_usage_baseline = Column(BigInteger, nullable=True)
