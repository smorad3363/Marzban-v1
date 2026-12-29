"""Optional per-service subset of authorized network hosts."""
from alembic import op
import sqlalchemy as sa

revision = "ba063f712ccd"
down_revision = "af198d523b12"


def upgrade():
    if not any(c["name"]=="network_host_ids" for c in sa.inspect(op.get_bind()).get_columns("users")):
        op.add_column("users",sa.Column("network_host_ids",sa.JSON(),nullable=True))


def downgrade():
    op.drop_column("users","network_host_ids")
