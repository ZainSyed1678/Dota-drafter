"""Telegram bot commands against the real API (no Telegram traffic: replies are captured)."""
import sys
from pathlib import Path
from unittest import mock

import pytest
import telebot

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from app.main import app  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import bot_service  # noqa: E402

client = TestClient(app)


class _Resp:
    """requests-like wrapper over a TestClient response."""
    def __init__(self, r):
        self.status_code, self.text, self._r = r.status_code, r.text, r

    def json(self):
        return self._r.json()


def _get(url, **_):
    return _Resp(client.get(url.replace(bot_service.BACKEND_URL, "")))


def _post(url, json=None, **_):
    return _Resp(client.post(url.replace(bot_service.BACKEND_URL, ""), json=json))


def _run(text):
    bot = bot_service.create_bot("123:TEST")
    replies = []
    msg = telebot.types.Message.de_json({
        "message_id": 1, "date": 0, "text": text,
        "chat": {"id": 1, "type": "private"}, "from": {"id": 1, "is_bot": False, "first_name": "t"},
        "entities": [{"type": "bot_command", "offset": 0, "length": len(text.split()[0])}],
    })
    with mock.patch.object(bot, "reply_to", lambda m, t, **k: replies.append(t)), \
         mock.patch.object(bot_service.requests, "get", _get), \
         mock.patch.object(bot_service.requests, "post", _post):
        bot.process_new_messages([msg])
    return replies


@pytest.fixture(scope="module", autouse=True)
def _loaded():
    with client:
        yield


def test_suggest_shows_win_chance():
    out = _run("/suggest Pudge, Lina")[-1]
    assert "win chance" in out and "vs average pick" in out and "/drafter" in out


def test_suggest_unknown_hero_is_explained():
    out = _run("/suggest Notahero")[-1]
    assert "Unknown hero" in out


def test_model_reports_validation_metrics():
    out = _run("/model")[-1]
    assert "v2026.12.07" in out and "Validation Accuracy:* `54." in out and "7.35f" not in out


def test_matches_without_database_says_so():
    from app.config import settings
    with mock.patch.object(settings, "DATABASE_URL", None), mock.patch.object(bot_service, "DATABASE_URL", ""):
        out = _run("/matches")[-1]
    assert "not connected" in out


def test_deploy_without_key_says_disabled():
    with mock.patch.object(bot_service, "ADMIN_API_KEY", ""):
        out = _run("/deploy")[-1]
    assert "disabled" in out
