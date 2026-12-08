"""Проверяемая резервная копия базы аккаунтов SQLite."""

from __future__ import annotations

import argparse
import os
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import NamedTemporaryFile


def backup(source: Path, destination: Path) -> None:
    source = source.resolve(strict=True)
    destination = destination.expanduser().absolute()
    if source == destination.resolve():
        raise ValueError("Укажите отдельный файл для копии.")
    destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)

    with NamedTemporaryFile(dir=destination.parent, prefix=".accounts-", delete=False) as file:
        temporary = Path(file.name)
    try:
        with (
            closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as original,
            closing(sqlite3.connect(temporary)) as copy,
        ):
            original.backup(copy)
            if copy.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise RuntimeError("Копия не прошла проверку целостности.")
            if not copy.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'"
            ).fetchone():
                raise RuntimeError("В копии отсутствует таблица аккаунтов.")
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    backup(args.source, args.destination)
