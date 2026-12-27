"""Add independent technical plans, tariffs, transfer rules and purchase facts.

No automatic data inference; legacy IDs and historical assignments are intact.
A separate explicitly mapped import prepares existing catalogs.
"""
from alembic import op
import sqlalchemy as sa

revision = "4d8c6a9b210f"
down_revision = "3b2c4d5e6f70"
branch_labels = None
depends_on = None


def identifier():
    return sa.BigInteger().with_variant(sa.Integer(), "sqlite")


def pk():
    return sa.Column("id", identifier(), primary_key=True, autoincrement=True)


def fk(name, target, *, admin=False, primary_key=False, delete="RESTRICT"):
    return sa.Column(name, sa.Integer() if admin else identifier(),
                     sa.ForeignKey(target, ondelete=delete), nullable=False,
                     primary_key=primary_key)


def created():
    return sa.Column("created_at", sa.DateTime(), nullable=False,
                     server_default=sa.func.current_timestamp())


def upgrade():
    # MySQL commits DDL; retry can safely finish tables after partial DDL.
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    if "plan_templates" not in tables:
        op.create_table(
            "plan_templates", pk(), fk("owner_admin_id", "admins.id", admin=True),
            sa.Column("name", sa.String(128), nullable=False),
            sa.Column("archived_at", sa.DateTime(), nullable=True), created(),
            sa.UniqueConstraint("owner_admin_id", "name", name="uq_plan_template_owner_name"),
        )
    if "plan_template_versions" not in tables:
        op.create_table(
            "plan_template_versions", pk(), fk("template_id", "plan_templates.id"),
            sa.Column("version_number", sa.Integer(), nullable=False),
            sa.Column("data_limit", sa.BigInteger(), nullable=False),
            sa.Column("duration_days", sa.Integer(), nullable=False),
            sa.Column("concurrent_user_limit", sa.Integer(), nullable=True),
            sa.Column("reset_strategy", sa.String(32), nullable=False),
            sa.Column("renewal_volume_strategy", sa.String(32), nullable=False),
            sa.Column("renewal_time_strategy", sa.String(32), nullable=False),
            sa.Column("is_trial", sa.Boolean(), nullable=False),
            fk("created_by_admin_id", "admins.id", admin=True), created(),
            sa.UniqueConstraint("template_id", "version_number", name="uq_template_version"),
            sa.CheckConstraint("version_number > 0 AND data_limit >= 0 AND duration_days > 0",
                               name="ck_template_terms"),
            sa.CheckConstraint("concurrent_user_limit IS NULL OR concurrent_user_limit > 0",
                               name="ck_template_device_limit"),
        )
    if "plan_tariffs" not in tables:
        op.create_table(
            "plan_tariffs",
            sa.Column("id", identifier(), sa.ForeignKey("admin_user_plans.id", ondelete="RESTRICT"),
                      primary_key=True, autoincrement=False),
            fk("template_id", "plan_templates.id"), fk("access_group_id", "access_groups.id"), created(),
            sa.UniqueConstraint("template_id", "access_group_id", name="uq_tariff_template_group"),
        )
    if "plan_tariff_versions" not in tables:
        op.create_table(
            "plan_tariff_versions", pk(), fk("tariff_id", "plan_tariffs.id"),
            sa.Column("version_number", sa.Integer(), nullable=False),
            sa.Column("price_toman", sa.BigInteger(), nullable=False),
            sa.Column("state", sa.String(16), nullable=False),
            fk("created_by_admin_id", "admins.id", admin=True), created(),
            sa.UniqueConstraint("tariff_id", "version_number", name="uq_tariff_version"),
            sa.CheckConstraint("version_number > 0 AND price_toman >= 0", name="ck_tariff_version_price"),
            sa.CheckConstraint("state IN ('enabled','renew_only','disabled')", name="ck_tariff_sale_state"),
        )
    if "plan_group_transfer_rules" not in tables:
        op.create_table(
            "plan_group_transfer_rules",
            fk("source_group_id", "access_groups.id", primary_key=True, delete="CASCADE"),
            fk("destination_group_id", "access_groups.id", primary_key=True, delete="CASCADE"),
            sa.Column("policy", sa.String(16), nullable=False),
            fk("updated_by_admin_id", "admins.id", admin=True),
            sa.CheckConstraint("source_group_id <> destination_group_id", name="ck_transfer_distinct_groups"),
            sa.CheckConstraint("policy IN ('free','difference','renew_only','owner_only')",
                               name="ck_transfer_policy"),
        )
    if "plan_tariff_purchases" not in tables:
        op.create_table(
            "plan_tariff_purchases",
            pk(),
            sa.Column("assignment_id", identifier(),
                      sa.ForeignKey("user_plan_assignments.id", ondelete="SET NULL"), nullable=True, unique=True),
            sa.Column("idempotency_key", sa.String(128), nullable=False, unique=True),
            fk("buyer_admin_id", "admins.id", admin=True),
            fk("actor_admin_id", "admins.id", admin=True),
            fk("tariff_version_id", "plan_tariff_versions.id"),
            fk("template_version_id", "plan_template_versions.id"),
            fk("access_group_id", "access_groups.id"),
            sa.Column("price_toman", sa.BigInteger(), nullable=False),
            sa.Column("billing_snapshot", sa.JSON(), nullable=False), created(),
            sa.CheckConstraint("price_toman >= 0", name="ck_tariff_purchase_price"),
        )


def downgrade():
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    # Never discard a nonempty new catalog or purchase history on rollback.
    for table in ("plan_tariff_purchases", "plan_group_transfer_rules", "plan_tariff_versions",
                  "plan_tariffs", "plan_template_versions", "plan_templates"):
        if table in tables:
            count = op.get_bind().execute(sa.text(f"SELECT COUNT(*) FROM {table}")).scalar_one()
            if count:
                raise RuntimeError("Tariff catalog is in use; downgrade requires explicit data preservation")
    for table in ("plan_tariff_purchases", "plan_group_transfer_rules", "plan_tariff_versions",
                  "plan_tariffs", "plan_template_versions", "plan_templates"):
        if table in tables:
            op.drop_table(table)
