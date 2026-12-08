"""Перенос аккаунтов из снимка SQLite в пустую PostgreSQL."""

import argparse
import sqlite3
from contextlib import closing
from pathlib import Path

from . import auth

TABLES = {
    "users": ("id", "email", "name", "password_hash", "created_at", "avatar", "avatar_type", "avatar_updated"),
    "sessions": ("token", "user_id", "created_at", "expires_at"),
    "reset_codes": ("email", "code_hash", "expires_at", "attempts"),
    "analysis_history": ("user_id", "entry_id", "created", "completed", "payload"),
    "analysis_history_state": ("user_id", "cleared_at"),
}


def migrate(source: Path) -> dict[str, int]:
    if not auth.database_url():
        raise ValueError("Укажите RECOIN_DATABASE_URL для целевой базы PostgreSQL.")
    uri = source.resolve(strict=True).as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as src, auth._connect() as dest:
        src.execute("BEGIN")
        auth._init_schema(dest)
        dest.execute(f"LOCK TABLE {', '.join((*TABLES, 'account_settings'))} IN ACCESS EXCLUSIVE MODE")
        for table in (*TABLES, "account_settings"):
            if dest.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone():
                raise ValueError("Целевая база уже содержит данные. Перенос отменён.")
        counts = {}
        for table, columns in TABLES.items():
            names = ", ".join(columns)
            available = {row[1] for row in src.execute(f"PRAGMA table_info({table})")}
            if not available and table in {"analysis_history", "analysis_history_state"}:
                counts[table] = 0
                continue
            fields = []
            for column in columns:
                if column in available:
                    fields.append(column)
                elif table == "users" and column in {"avatar", "avatar_type", "avatar_updated"}:
                    fields.append("NULL")
                else:
                    raise ValueError(f"В исходной таблице {table} отсутствует поле {column}.")
            placeholders = ", ".join(["%s"] * len(columns))
            with dest.cursor() as cursor:
                cursor.executemany(
                    f"INSERT INTO {table} ({names}) VALUES ({placeholders})",
                    src.execute(f"SELECT {', '.join(fields)} FROM {table}"),
                )
            counts[table] = dest.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"]
            if counts[table] != src.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]:
                raise ValueError(f"Число строк в таблице {table} не совпало.")
        # Сохраняем верхнюю границу даже при удалённых аккаунтах.
        sequence = src.execute("SELECT seq FROM sqlite_sequence WHERE name = 'users'").fetchone()
        if sequence and sequence[0]:
            dest.execute("SELECT setval(pg_get_serial_sequence('users', 'id'), %s)", (sequence[0],))
        dest.execute("INSERT INTO account_settings VALUES ('sqlite_import', 'complete')")
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    counts = migrate(parser.parse_args().source)
    print(f"Перенесено аккаунтов: {counts['users']}, сессий: {counts['sessions']}, "
          f"кодов: {counts['reset_codes']}, записей истории: {counts['analysis_history']}.")
