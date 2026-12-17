"""Preserve allocated entitlement and deleted-user accounting baselines."""
from alembic import op
import sqlalchemy as sa

revision = "2a1b3c4d5e60"
down_revision = "1f0c2e3a4b56"
branch_labels = None
depends_on = None

def _add(table, column):
    if column.name not in {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}:
        op.add_column(table, column)

def upgrade():
    _add("users", sa.Column("allocated_usage_baseline", sa.BigInteger(), nullable=True))
    _add("marzhelp_deleted_users", sa.Column("refund_recovered_traffic", sa.BigInteger(), server_default="0", nullable=False))
    _add("marzhelp_deleted_users", sa.Column("duration_multiplier_basis_points", sa.Integer(), server_default="10000", nullable=False))
    _add("allocated_traffic_refund_requests", sa.Column("approved_refund_amount", sa.BigInteger(), nullable=True))
    op.execute(sa.text("UPDATE allocated_traffic_refund_requests SET approved_refund_amount = requested_refund_amount WHERE status = 'APPROVED' AND ledger_transfer_id IS NOT NULL AND approved_refund_amount IS NULL"))

def downgrade():
    for table, name in (("allocated_traffic_refund_requests", "approved_refund_amount"),
                        ("marzhelp_deleted_users", "duration_multiplier_basis_points"),
                        ("marzhelp_deleted_users", "refund_recovered_traffic"),
                        ("users", "allocated_usage_baseline")):
        if name in {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}:
            op.drop_column(table, name)
