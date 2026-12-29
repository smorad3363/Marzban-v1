"""Change only defaults, preserving existing negotiated percentages."""
from alembic import op

revision = "ce29a8c1f520"
down_revision = "ba063f712ccd"


def upgrade():
    op.execute("ALTER TABLE marzhelp_admin_settings ALTER COLUMN financial_disable_percent SET DEFAULT 20")


def downgrade():
    op.execute("ALTER TABLE marzhelp_admin_settings ALTER COLUMN financial_disable_percent SET DEFAULT 40")
