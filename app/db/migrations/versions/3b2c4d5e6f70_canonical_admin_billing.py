"""Constrain active admin billing to the three commercial modes; Owner is NULL."""
from alembic import op
import sqlalchemy as sa

revision = "3b2c4d5e6f70"
down_revision = "2a1b3c4d5e60"
branch_labels = None
depends_on = None

TABLE = "marzhelp_admin_settings"
CHECK = "ck_admin_canonical_billing"


def upgrade():
    bind = op.get_bind()
    # Never infer a different commercial entitlement for legacy non-Owner accounts.
    invalid = bind.execute(sa.text("""SELECT COUNT(*) FROM marzhelp_admin_settings s
        WHERE NOT EXISTS (SELECT 1 FROM system_owner o WHERE o.admin_id = s.admin_id)
        AND (s.billing_mode IS NULL OR s.billing_mode NOT IN ('USED_TRAFFIC','ALLOCATED_TRAFFIC','USER_CREDIT'))""")).scalar_one()
    if invalid:
        raise RuntimeError("Resolve legacy non-Owner billing and settle its credit before upgrading")
    op.execute(sa.text("UPDATE marzhelp_admin_settings SET billing_mode = NULL WHERE admin_id IN (SELECT admin_id FROM system_owner)"))
    op.alter_column(TABLE, "billing_mode", existing_type=sa.String(32), existing_nullable=True, server_default="ALLOCATED_TRAFFIC")
    if CHECK not in {item["name"] for item in sa.inspect(bind).get_check_constraints(TABLE)}:
        op.create_check_constraint(CHECK, TABLE, "billing_mode IS NULL OR billing_mode IN ('USED_TRAFFIC','ALLOCATED_TRAFFIC','USER_CREDIT')")


def downgrade():
    bind = op.get_bind()
    if CHECK in {item["name"] for item in sa.inspect(bind).get_check_constraints(TABLE)}:
        op.drop_constraint(CHECK, TABLE, type_="check")
    op.execute(sa.text("UPDATE marzhelp_admin_settings SET billing_mode = 'LEGACY_COMPAT' WHERE admin_id IN (SELECT admin_id FROM system_owner) AND billing_mode IS NULL"))
    op.alter_column(TABLE, "billing_mode", existing_type=sa.String(32), existing_nullable=True, server_default="LEGACY_COMPAT")
