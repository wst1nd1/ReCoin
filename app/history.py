"""Снимки разборов для истории аккаунта."""

from __future__ import annotations

from pydantic import BaseModel, Field, FiniteFloat


class StatementPeriod(BaseModel):
    period: str = Field(default="", max_length=80)


class SummaryRow(BaseModel):
    name: str = Field(default="", max_length=1000)
    category: str = Field(default="", max_length=200)
    date: str = Field(default="", max_length=40)
    merchant: str = Field(default="", max_length=1000)
    amount: int = 0
    share: FiniteFloat = 0
    count: int = 0
    per_year: int = 0


class Month(BaseModel):
    key: str = Field(default="", max_length=10)
    label: str = Field(default="", max_length=80)
    amount: int = 0
    count: int = 0
    top_category: str = Field(default="", max_length=200)
    delta: FiniteFloat | None = None


class BreakdownTotals(BaseModel):
    debited: int
    counted: int


class SpendingSnapshot(BaseModel):
    totals: dict[str, int | FiniteFloat] = Field(max_length=40)
    statements: list[StatementPeriod] = Field(default_factory=list, max_length=200)
    months_detail: list[Month] = Field(default_factory=list, max_length=600)
    categories: list[SummaryRow] = Field(default_factory=list, max_length=200)
    merchants: list[SummaryRow] = Field(default_factory=list, max_length=100)
    biggest: list[SummaryRow] = Field(default_factory=list, max_length=100)
    regulars: list[SummaryRow] = Field(default_factory=list, max_length=200)
    spending_breakdown: BreakdownTotals | None = None


class Advice(BaseModel):
    title: str = Field(default="", max_length=1000)
    text: str = Field(default="", max_length=5000)
    saving_per_year: int = 0


class ReviewSnapshot(BaseModel):
    score: int = Field(ge=0, le=100)
    score_reason: str = Field(default="", max_length=5000)
    strengths: list[str] = Field(default_factory=list, max_length=40)
    problems: list[str] = Field(default_factory=list, max_length=40)
    advice: list[Advice] = Field(default_factory=list, max_length=40)
    offline: bool = False


class HistoryEntry(BaseModel):
    id: str = Field(pattern=r"^(?:[a-fA-F0-9-]{36}|h[0-9]{10,16})$")
    created: int = Field(gt=0, lt=4_102_444_800_000)
    reviewedAt: int | None = Field(default=None, gt=0, lt=4_102_444_800_000)
    when: str = Field(default="", max_length=100)
    period: str = Field(default="", max_length=150)
    spent: int = 0
    operations: int = 0
    dash: SpendingSnapshot
    report: ReviewSnapshot | None = None
