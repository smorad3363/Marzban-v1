"""Plan-only sales, trial quota and opt-in manual review. Preserve existing grants."""
import sqlalchemy as sa
from alembic import op

revision = "dec298a1b452"
down_revision = "ce29a8c1f520"
table = "marzhelp_admin_settings"


def upgrade():
    if "manual_refund_enabled" not in {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}:
        op.add_column(table, sa.Column("manual_refund_enabled", sa.Boolean(), nullable=False, server_default="0"))
    op.execute(f"ALTER TABLE {table} ALTER COLUMN trial_quota SET DEFAULT 5, ALTER COLUMN trial_quota_limit SET DEFAULT 5, ALTER COLUMN admin_creation_limit SET DEFAULT 0, ALTER COLUMN user_creation_mode_id SET DEFAULT 2")


def downgrade():
    op.execute(f"ALTER TABLE {table} ALTER COLUMN trial_quota SET DEFAULT 0, ALTER COLUMN trial_quota_limit SET DEFAULT 0, ALTER COLUMN admin_creation_limit SET DEFAULT NULL, ALTER COLUMN user_creation_mode_id SET DEFAULT 1")
    op.drop_column(table, "manual_refund_enabled")
