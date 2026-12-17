"""Add optional delegated Access Group restriction without changing old rows."""
from alembic import op
import sqlalchemy as sa

revision = "1f0c2e3a4b56"
down_revision = "d9e4f6b2a710"
branch_labels = None
depends_on = None

def upgrade():
    if "access_group_ids" not in {c["name"] for c in sa.inspect(op.get_bind()).get_columns("marzhelp_admin_settings")}:
        op.add_column("marzhelp_admin_settings", sa.Column("access_group_ids", sa.JSON(none_as_null=True), nullable=True))

def downgrade():
    if "access_group_ids" in {c["name"] for c in sa.inspect(op.get_bind()).get_columns("marzhelp_admin_settings")}:
        op.drop_column("marzhelp_admin_settings", "access_group_ids")
