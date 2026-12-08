from uuid import uuid4
import os

import pytest

from app import auth
from app.backup_accounts import backup
from app.migrate_accounts import migrate


@pytest.fixture
def local_db(tmp_path, monkeypatch):
    monkeypatch.delenv("RECOIN_DATABASE_URL", raising=False)
    monkeypatch.delenv("RECOIN_CLEAR_ACCOUNTS", raising=False)
    path = tmp_path / "accounts.db"
    monkeypatch.setattr(auth, "DB_PATH", path)
    monkeypatch.setattr(auth, "RESET_MARKER", tmp_path / ".accounts-cleared")
    auth.init_db()
    return path


def test_sqlite_account_survives_initialization(local_db):
    original = auth.register("test@example.org", "ExamplePass!1", "Тест")
    auth.init_db()
    assert auth.authenticate(original.email, "ExamplePass!1") == original


def test_register_preserves_existing_account_on_duplicate(local_db):
    original = auth.register("duplicate@example.org", "ExamplePass!1", "Тест")
    with pytest.raises(auth.AuthError, match="уже зарегистрирована"):
        auth.register(original.email, "OtherPass!2", "Другое имя")
    assert auth.authenticate(original.email, "ExamplePass!1") == original


def test_sqlite_backup_can_restore_login(local_db, monkeypatch):
    original = auth.register("backup@example.org", "ExamplePass!1", "Тест")
    token = auth.start_session(original.id)
    snapshot = local_db.parent / "backup.db"
    backup(local_db, snapshot)

    monkeypatch.setattr(auth, "DB_PATH", snapshot)
    auth.init_db()
    assert auth.authenticate(original.email, "ExamplePass!1") == original
    assert auth.user_for_token(token) == original


def test_reset_code_is_blocked_after_five_failed_attempts(local_db):
    user = auth.register("reset@example.org", "ExamplePass!1", "Тест")
    code, _ = auth.create_reset_code(user.email)
    wrong_code = "000000" if code != "000000" else "111111"
    for left in range(4, 0, -1):
        with pytest.raises(auth.AuthError, match=f"Осталось попыток: {left}"):
            auth.reset_password(user.email, wrong_code, "NewPassword!2")
    with pytest.raises(auth.AuthError, match="Попытки исчерпаны"):
        auth.reset_password(user.email, wrong_code, "NewPassword!2")
    with pytest.raises(auth.AuthError, match="Слишком много попыток"):
        auth.reset_password(user.email, code, "NewPassword!2")

    fresh_code, _ = auth.create_reset_code(user.email)
    assert auth.reset_password(user.email, fresh_code, "NewPassword!2") == user


def test_postgres_import_preserves_accounts(local_db, monkeypatch):
    url = os.getenv("RECOIN_TEST_POSTGRES_URL")
    if not url:
        pytest.skip("Для проверки PostgreSQL задайте RECOIN_TEST_POSTGRES_URL")
    import psycopg
    from psycopg import sql
    from psycopg.conninfo import make_conninfo

    user = auth.register("test@example.org", "ExamplePass!1", "Тест")
    token = auth.start_session(user.id)
    auth.set_avatar(user.id, b"test-avatar", "image/png")
    code, _ = auth.create_reset_code(user.email)

    schema = sql.Identifier("recoin_test_" + uuid4().hex)
    with psycopg.connect(url, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(schema))
        try:
            monkeypatch.setenv("RECOIN_DATABASE_URL", make_conninfo(url, options="-c search_path=" + schema.as_string()))
            assert migrate(local_db) == {"users": 1, "sessions": 1, "reset_codes": 1}
            auth.init_db()
            assert auth.authenticate(user.email, "ExamplePass!1").id == user.id
            assert auth.user_for_token(token).id == user.id
            assert auth.get_avatar(user.id) == (b"test-avatar", "image/png")
            with pytest.raises(ValueError, match="уже содержит данные"):
                migrate(local_db)
            assert auth.register("second@example.org", "OtherPass!2").id > user.id
            auth.reset_password(user.email, code, "ChangedPass!3")
            assert auth.user_for_token(token) is None
            assert auth.authenticate(user.email, "ChangedPass!3").id == user.id
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema))
