"""Access group rates, immutable time spend and late usage attribution."""
from alembic import op
import sqlalchemy as sa

revision = "6fe031aa82cb"
down_revision = "5ea9c71b302d"
branch_labels = depends_on = None

def upgrade():
    db = op.get_bind()
    for table, col in [
        ("access_groups", sa.Column("billing_rates", sa.JSON())),
        ("marzhelp_admin_settings", sa.Column("spent_days", sa.BigInteger(), nullable=False, server_default="0")),
        ("marzhelp_deleted_users", sa.Column("billing_group_id", sa.BigInteger())),
    ]:
        if col.name not in {c["name"] for c in sa.inspect(db).get_columns(table)}:
            op.add_column(table, col)
            if col.name == "spent_days":
                db.execute(sa.text("UPDATE marzhelp_admin_settings SET spent_days=30*user_count_used WHERE billing_mode='USER_CREDIT'"))

def downgrade():
    db = op.get_bind()
    if db.scalar(sa.text("SELECT COUNT(*) FROM marzhelp_admin_settings WHERE spent_days>0")) or db.scalar(
        sa.text("SELECT COUNT(*) FROM access_groups WHERE billing_rates IS NOT NULL")):
        raise RuntimeError("Restore a validated backup to avoid dropping billing data")
    op.drop_column("marzhelp_deleted_users","billing_group_id")
    op.drop_column("marzhelp_admin_settings","spent_days")
    op.drop_column("access_groups","billing_rates")
