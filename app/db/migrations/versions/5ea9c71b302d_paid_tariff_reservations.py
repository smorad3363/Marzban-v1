"""Store prepaid reservations independently of their mutable queue projection."""
import sqlalchemy as sa
from alembic import op

revision = "5ea9c71b302d"
down_revision = "4d8c6a9b210f"
branch_labels = None
depends_on = None


def identifier():
    return sa.BigInteger().with_variant(sa.Integer(), "sqlite")


def upgrade():
    if "plan_tariff_reservations" not in sa.inspect(op.get_bind()).get_table_names():
        op.create_table(
            "plan_tariff_reservations",
            sa.Column("id", identifier(), primary_key=True, autoincrement=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("pending_user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="RESTRICT"),
                      nullable=True, unique=True),
            sa.Column("next_plan_id", sa.Integer(), sa.ForeignKey("next_plans.id", ondelete="SET NULL"),
                      nullable=True, unique=True),
            sa.Column("purchase_id", identifier(), sa.ForeignKey("plan_tariff_purchases.id", ondelete="RESTRICT"),
                      nullable=False, unique=True),
            sa.Column("activation_assignment_id", identifier(),
                      sa.ForeignKey("user_plan_assignments.id", ondelete="SET NULL"), nullable=True, unique=True),
            sa.Column("legacy_version_id", identifier(),
                      sa.ForeignKey("admin_user_plan_versions.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("source_group_id", identifier(), sa.ForeignKey("access_groups.id", ondelete="RESTRICT"),
                      nullable=False),
            sa.Column("state", sa.String(16), nullable=False, server_default="pending"),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.current_timestamp()),
            sa.Column("resolved_at", sa.DateTime(), nullable=True),
            sa.Column("resolved_by_admin_id", sa.Integer(),
                      sa.ForeignKey("admins.id", ondelete="RESTRICT"), nullable=True),
            sa.Column("activation_usage_baseline", sa.BigInteger(), nullable=True),
            sa.CheckConstraint("state IN ('pending','activated','cancelled')", name="ck_paid_reservation_state"),
        )
        op.create_index("ix_plan_tariff_reservations_user_id", "plan_tariff_reservations", ["user_id"])


def downgrade():
    if "plan_tariff_reservations" in sa.inspect(op.get_bind()).get_table_names():
        if op.get_bind().execute(sa.text("SELECT COUNT(*) FROM plan_tariff_reservations")).scalar_one():
            raise RuntimeError("Preserve paid reservation history before downgrading")
        op.drop_table("plan_tariff_reservations")
