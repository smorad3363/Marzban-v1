"""Keep whole-month legacy limits and exact day remainders."""
from alembic import op
import sqlalchemy as sa

revision = "af198d523b12"
down_revision = "817bd423c0af"
branch_labels = depends_on = None
table = "marzhelp_admin_settings"
fields = ("time_extra_days", "delegated_extra_days")


def upgrade():
    present = {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}
    for name in fields:
        if name not in present:
            op.add_column(table, sa.Column(name, sa.Integer(), nullable=False, server_default="0"))


def downgrade():
    if op.get_bind().execute(sa.text("SELECT 1 FROM marzhelp_admin_settings WHERE time_extra_days<>0 OR delegated_extra_days<>0 LIMIT 1")).first():
        raise RuntimeError("Settle fractional time balances before downgrade")
    for name in fields:
        op.drop_column(table, name)
