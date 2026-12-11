"""Лендинг iOS и заявки на запуск."""

import argparse
import csv
import json
import sys
import time
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from . import auth

router = APIRouter()


class Campaign(BaseModel):
    source: str = Field(default="direct", pattern=r"^[a-z0-9_-]{1,40}$")


class PreviewEvent(Campaign):
    visitor: UUID
    event: Literal["visit"]


class LaunchRequest(Campaign):
    email: str = Field(max_length=254)
    consent: Literal[True]


def init_db() -> None:
    with auth._connect() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS ios_preview_events (
                visitor TEXT NOT NULL, event TEXT NOT NULL, source TEXT NOT NULL,
                created BIGINT NOT NULL, PRIMARY KEY(visitor, event))
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS ios_launch_requests (
                email TEXT PRIMARY KEY, source TEXT NOT NULL, created BIGINT NOT NULL)
        """)


@router.post("/api/ios/events", status_code=204)
def record_event(body: PreviewEvent):
    with auth._connect() as conn:
        auth._execute(conn, """
            INSERT INTO ios_preview_events (visitor, event, source, created)
            VALUES (?, ?, ?, ?) ON CONFLICT (visitor, event) DO NOTHING
        """, (str(body.visitor), body.event, body.source, int(time.time())))


@router.post("/api/ios/waitlist")
def join_waitlist(body: LaunchRequest):
    email = auth.normalize_email(body.email)
    if not auth._EMAIL_RE.fullmatch(email):
        raise HTTPException(status_code=422, detail="Enter a valid email address.")

    with auth._connect() as conn:
        auth._execute(conn, """
            INSERT INTO ios_launch_requests (email, source, created)
            VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING
        """, (email, body.source, int(time.time())))
    return {"ok": True}


def main() -> None:
    parser = argparse.ArgumentParser(description="Посещения и заявки лендинга ReCoin для iOS")
    parser.add_argument("command", choices=("stats", "leads"))
    args = parser.parse_args()
    init_db()
    with auth._connect() as conn:
        if args.command == "leads":
            writer = csv.writer(sys.stdout)
            writer.writerow(("email", "source", "created_utc_timestamp"))
            writer.writerows(
                (row["email"], row["source"], row["created"])
                for row in conn.execute("SELECT email, source, created FROM ios_launch_requests ORDER BY created")
            )
            return
        sources: dict[str, dict[str, int]] = {}
        rows = conn.execute("""
            SELECT source, event, COUNT(*) AS total FROM ios_preview_events WHERE event = 'visit' GROUP BY source, event
            UNION ALL
            SELECT source, 'request', COUNT(*) FROM ios_launch_requests GROUP BY source
            ORDER BY source
        """)
        for row in rows:
            counts = sources.setdefault(row["source"], {"visit": 0, "request": 0})
            counts[row["event"]] = row["total"]
    print(json.dumps(sources, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
