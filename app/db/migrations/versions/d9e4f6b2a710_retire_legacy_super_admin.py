"""Retire the unused legacy role; retain existing admins and their policies."""
from alembic import op
import sqlalchemy as sa

revision = "d9e4f6b2a710"
down_revision = "c7f3a1d9e820"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    legacy = bind.execute(sa.text("SELECT id FROM admin_roles WHERE code='SUPER_ADMIN'")).scalar()
    if legacy is None:
        return
    regular = bind.execute(sa.text("SELECT id FROM admin_roles WHERE code='ADMIN'")).scalar()
    if regular is None:
        raise RuntimeError("Canonical ADMIN role is missing")
    bind.execute(sa.text("UPDATE admins SET role_id=:regular, is_sudo=false WHERE role_id=:legacy"),
                 {"regular": regular, "legacy": legacy})
    bind.execute(sa.text("DELETE FROM admin_roles WHERE id=:legacy"), {"legacy": legacy})


def downgrade():
    # Restore the historical lookup row, never restore previous privileges.
    bind = op.get_bind()
    if bind.execute(sa.text("SELECT id FROM admin_roles WHERE id=2")).scalar() is None:
        bind.execute(sa.text("INSERT INTO admin_roles (id, code) VALUES (2, 'SUPER_ADMIN')"))
