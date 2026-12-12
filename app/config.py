"""Настройки приложения и клиент модели."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

# override=True принципиально: в окружении, откуда запускают приложение, могут
# быть свои ANTHROPIC_* (например, у разработчика в терминале), и без этого
# флага они молча победят настройки из .env, а запросы уйдут не туда.
load_dotenv(override=True)

DEFAULT_MODEL = "claude-opus-5"
YANDEX_API_URL = "https://ai.api.cloud.yandex.net/v1"
YANDEX_MODEL = "aliceai-llm"
YANDEX_FLASH_MODEL = "aliceai-llm-flash"

# Каталог, куда приложение пишет свои файлы: базу аккаунтов и копии отзывов.
# По умолчанию это корень проекта. На хостинге переменная RECOIN_DATA_DIR
# указывает на подключённый диск, и тогда данные переживают развёртывание.
BASE_DIR = Path(__file__).resolve().parent.parent


def data_dir() -> Path:
    path = Path(os.getenv("RECOIN_DATA_DIR") or BASE_DIR)
    try:
        path.mkdir(parents=True, exist_ok=True)
    except OSError:
        return BASE_DIR
    return path


@dataclass(frozen=True)
class Settings:
    base_url: str | None
    auth_token: str | None
    api_key: str | None
    model: str
    https_only: bool
    yandex_api_key: str | None = None
    yandex_folder_id: str | None = None

    @property
    def use_yandex(self) -> bool:
        return bool(self.yandex_api_key and self.yandex_folder_id)

    @property
    def ai_available(self) -> bool:
        return self.use_yandex or bool(self.auth_token or self.api_key)


def get_settings() -> Settings:
    yandex_api_key = os.getenv("YANDEX_API_KEY", "").strip() or None
    yandex_folder_id = os.getenv("YANDEX_FOLDER_ID", "").strip() or None
    use_yandex = bool(yandex_api_key and yandex_folder_id)
    return Settings(
        base_url=os.getenv("ANTHROPIC_BASE_URL") or None,
        auth_token=os.getenv("ANTHROPIC_AUTH_TOKEN") or None,
        api_key=os.getenv("ANTHROPIC_API_KEY") or None,
        model=YANDEX_MODEL if use_yandex else (os.getenv("RECOIN_MODEL") or DEFAULT_MODEL),
        # На хостинге сайт работает по HTTPS, и сессионную куку нужно помечать
        # флагом secure. Локально запуск идёт по HTTP, где такая кука браузером
        # отбрасывается, поэтому режим включается переменной окружения.
        https_only=os.getenv("RECOIN_HTTPS", "").strip().lower() in {"1", "true", "yes"},
        yandex_api_key=yandex_api_key,
        yandex_folder_id=yandex_folder_id,
    )


def build_client(settings: Settings):
    """Клиент Anthropic. None, если ключей нет – тогда работает режим без ИИ.

    Прокси-сервисы обычно принимают заголовок Authorization: Bearer, что в SDK
    задаётся параметром auth_token; прямой доступ к Anthropic использует x-api-key.
    """
    if not (settings.auth_token or settings.api_key):
        return None

    import anthropic

    kwargs: dict[str, object] = {}
    if settings.base_url:
        kwargs["base_url"] = settings.base_url
    if settings.auth_token:
        kwargs["auth_token"] = settings.auth_token
    else:
        kwargs["api_key"] = settings.api_key

    return anthropic.Anthropic(**kwargs)
