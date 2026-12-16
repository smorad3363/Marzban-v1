import typer

import cli.admin as admin_cli


class _DBContext:
    def __init__(self, db):
        self.db = db

    def __enter__(self):
        return self.db

    def __exit__(self, exc_type, exc, traceback):
        return False


def test_bootstrap_owner_creates_missing_admin_and_assigns_owner(monkeypatch):
    db = object()
    created = []
    assigned = []

    monkeypatch.setattr(admin_cli, "GetDB", lambda: _DBContext(db))
    monkeypatch.setattr(admin_cli.crud, "get_admin", lambda current_db, username: None)
    monkeypatch.setattr(
        admin_cli.crud,
        "create_admin",
        lambda current_db, values, commit: created.append((current_db, values, commit)),
    )
    monkeypatch.setattr(
        admin_cli.admin_hierarchy,
        "set_owner",
        lambda current_db, username: assigned.append((current_db, username))
        or {"owner": username},
    )

    try:
        admin_cli.bootstrap_owner(username="saji", password="secret-password")
    except typer.Exit as exc:
        assert exc.exit_code == 0

    assert len(created) == 1
    assert created[0][0] is db
    assert created[0][1].username == "saji"
    assert created[0][1].password == "secret-password"
    assert created[0][1].is_sudo is True
    assert created[0][2] is False
    assert assigned == [(db, "saji")]


def test_partial_admin_modify_preserves_inherited_defaults():
    from app.models.admin import AdminPartialModify

    changes = AdminPartialModify(password="test-password")
    assert changes.is_sudo is None
    assert changes.phone is None
    assert changes.telegram_id is None
    assert changes.discord_webhook is None
    assert changes.model_fields_set == {"password"}
    assert AdminPartialModify().model_dump(exclude_unset=True) == {}


def test_cli_password_update_preserves_permissions_and_contact_fields(monkeypatch):
    from types import SimpleNamespace
    from typer.testing import CliRunner

    admin = SimpleNamespace(is_sudo=True, phone="09123456789", telegram_id=12345,
                            discord_webhook="https://discord.com/api/webhooks/test")
    changes = []
    db = object()
    monkeypatch.setattr(admin_cli, "GetDB", lambda: _DBContext(db))
    monkeypatch.setattr(admin_cli.crud, "get_admin", lambda db, username: admin)
    monkeypatch.setattr(admin_cli.crud, "partial_update_admin",
                        lambda db, target, values: changes.append(values))
    result = CliRunner().invoke(admin_cli.app, ["update", "--username", "test-admin"],
                                input="test-password\ntest-password\n\n\n")
    assert result.exit_code == 0, result.output
    assert len(changes) == 1
    assert changes[0].password == "test-password"
    assert changes[0].is_sudo is None
    assert changes[0].phone is None
    assert changes[0].telegram_id == 12345
    assert changes[0].discord_webhook == admin.discord_webhook
    assert "test-password" not in result.output


def test_cli_password_update_with_empty_contacts(monkeypatch):
    from types import SimpleNamespace
    from typer.testing import CliRunner

    admin = SimpleNamespace(is_sudo=True, phone=None, telegram_id=None, discord_webhook=None)
    changes = []
    monkeypatch.setattr(admin_cli, "GetDB", lambda: _DBContext(object()))
    monkeypatch.setattr(admin_cli.crud, "get_admin", lambda db, username: admin)
    monkeypatch.setattr(admin_cli.crud, "partial_update_admin",
                        lambda db, target, values: changes.append(values))
    result = CliRunner().invoke(admin_cli.app, ["update", "--username", "test-admin"],
                                input="test-password\ntest-password\n\n\n")
    assert result.exit_code == 0, result.output
    assert len(changes) == 1
    assert changes[0].is_sudo is None and changes[0].phone is None
    assert "test-password" not in result.output
