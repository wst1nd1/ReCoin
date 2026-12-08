"""Временные рабочие сеансы разбора для процессов одного сервера."""

from __future__ import annotations

import hashlib
import os
import pickle
import sqlite3
import stat
import time
from contextlib import closing, contextmanager
from pathlib import Path


class SessionInUse(Exception):
    """Параллельный запрос уже меняет этот разбор."""


class SharedSessions:
    def __init__(self, directory: Path, ttl: int, limit: int):
        directory.mkdir(mode=0o700, exist_ok=True)
        metadata = directory.stat()
        if metadata.st_uid != os.geteuid() or stat.S_IMODE(metadata.st_mode) != 0o700:
            raise RuntimeError("Каталог рабочих сеансов должен быть закрыт для других пользователей.")
        self.directory = directory
        self.database = directory / "sessions.sqlite3"
        self.ttl = ttl
        self.limit = limit
        with self._connect() as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS sessions (
                    key TEXT PRIMARY KEY, expires REAL NOT NULL, payload BLOB NOT NULL
                )
            """)
        self.database.chmod(0o600)

    @contextmanager
    def _connect(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("PRAGMA secure_delete = ON")
            yield conn

    @contextmanager
    def _lock(self, token: str):
        import fcntl

        key = hashlib.sha256(token.encode()).hexdigest()
        lock = os.open(self.directory / f"lock-{key[:3]}", os.O_CREAT | os.O_RDWR, 0o600)
        try:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise SessionInUse from exc
            yield key
        finally:
            os.close(lock)

    @contextmanager
    def open(self, token: str, factory):
        with self._lock(token) as key:
            with self._connect() as conn:
                now = time.time()
                conn.execute("DELETE FROM sessions WHERE expires <= ?", (now,))
                row = conn.execute("SELECT payload FROM sessions WHERE key = ?", (key,)).fetchone()
            # Содержимое создают только процессы приложения в закрытом каталоге.
            session = pickle.loads(row[0]) if row else factory()
            yield session
            if session.statements:
                with self._connect() as conn:
                    conn.execute(
                        "INSERT OR REPLACE INTO sessions (key, expires, payload) VALUES (?, ?, ?)",
                        (key, session.created + self.ttl, pickle.dumps(session, protocol=pickle.HIGHEST_PROTOCOL)),
                    )
                    conn.execute("""
                        DELETE FROM sessions WHERE key IN (
                            SELECT key FROM sessions ORDER BY expires DESC, key LIMIT -1 OFFSET ?
                        )
                    """, (self.limit,))

    def clear(self, token: str) -> None:
        with self._lock(token) as key, self._connect() as conn:
            conn.execute("DELETE FROM sessions WHERE key = ?", (key,))
