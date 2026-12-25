"""Telegram bot commands against the real API (no Telegram traffic: replies are captured)."""
import json
import sys
from pathlib import Path
from unittest import mock

import pytest
import telebot

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

import bot_service  # noqa: E402
from app.main import app  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

client = TestClient(app)


class _Resp:
    """requests-like wrapper over a TestClient response."""
    def __init__(self, r):
        self.status_code, self.text, self._r = r.status_code, r.text, r

    def json(self):
        return self._r.json()

    def raise_for_status(self):
        self._r.raise_for_status()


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
        "entities": [{"type": "bot_command", "offset": 0, "length": len(text.split()[0])}] if text[0] == "/" else [],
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


def test_suggest_accepts_what_players_type():
    names = [h["name"] for h in client.get("/heroes").json()]
    for typed, heroes in {
        "Pudge, Lina": ["Pudge", "Lina"],
        "pudge lina": ["Pudge", "Lina"],
        "am qop, jugg": ["Anti-Mage", "Queen of Pain", "Juggernaut"],
        "crystal maiden storm spirit": ["Crystal Maiden", "Storm Spirit"],
        "nature’s prophet antimage bb": ["Nature's Prophet", "Anti-Mage", "Bristleback"],
        "pudge, pudge": ["Pudge"],
    }.items():
        assert bot_service.match_heroes(typed, names) == heroes
    for name in names:
        assert bot_service.match_heroes(name, names) == [name]


def test_suggest_reply_has_reasons():
    out = _run("/suggest@agnahimbot pudge lina")
    assert len(out) == 1 and "against Pudge, Lina" in out[0]
    assert "% to win" in out[0] and "vs an average pick" in out[0] and "games)" in out[0]


def test_suggest_explains_what_it_cannot_read():
    assert "Did you mean Pudge" in _run("/suggest pudgee")[0]
    assert "Faceless Void or Void Spirit" in _run("/suggest void")[0]
    assert "one to five" in _run("/suggest axe lina lion sven tiny zeus")[0]
    assert "for example" in _run("/suggest")[0]


def test_status_with_github_and_without():
    github = {
        bot_service.FINDINGS_URL: json.loads((ROOT / "frontend/src/findings.json").read_text(encoding="utf-8")),
        bot_service.RETRAIN_URL: {"workflow_runs": [
            {"conclusion": "failure", "created_at": "2026-12-22T08:23:01Z", "html_url": "https://example/run"}]},
    }
    with mock.patch.object(bot_service, "_get", lambda u: github[u] if u in github else client.get(u.replace(bot_service.BACKEND_URL, "")).json()):
        out = _run("/status")[0]
        assert _run("/matches") == [out]
    assert "v2026.12.07" in out and "over 60% sure" in out and "22 Dec 2026" in out and "[failed](https://example/run)" in out

    def offline(u):
        if u in github:
            raise ConnectionError
        return client.get(u.replace(bot_service.BACKEND_URL, "")).json()
    with mock.patch.object(bot_service, "_get", offline):
        out = _run("/status")[0]
    assert "v2026.12.07" in out and out.count("could not reach GitHub") == 2


def test_anything_else_gets_an_answer():
    assert _run("hello") == _run("/deploy") == _run("/start") == [bot_service.HELP]
    with mock.patch.object(bot_service, "status_text", side_effect=RuntimeError("secret")):
        assert "try again" in _run("/status")[0]


URL = "https://api.example/telegram/webhook"


def test_embedded_bot_is_off_in_tests():
    from app.config import settings
    assert settings.ENABLE_EMBEDDED_BOT is False


def test_local_run_never_touches_the_webhook(monkeypatch):
    for name in ("RENDER_EXTERNAL_URL", "WEBHOOK_URL", "BOT_LOCAL_POLLING"):
        monkeypatch.delenv(name, raising=False)
    with mock.patch.object(bot_service, "get_or_create_bot") as get_bot:
        assert bot_service.start_bot_service("123:TEST") is None
    get_bot.assert_not_called()


def test_missing_webhook_is_restored():
    bot = mock.Mock()
    bot.get_webhook_info.return_value.url = ""
    assert bot_service.ensure_webhook(bot, URL) is True
    bot.set_webhook.assert_called_once_with(url=URL, drop_pending_updates=False)


def test_present_webhook_is_left_alone():
    bot = mock.Mock()
    bot.get_webhook_info.return_value.url = URL
    assert bot_service.ensure_webhook(bot, URL) is False
    bot.set_webhook.assert_not_called()


def test_webhook_check_survives_errors_and_repeats():
    class Stop(Exception):
        pass

    bot = mock.Mock()
    bot.get_webhook_info.side_effect = [RuntimeError("429"), mock.Mock(url=""), mock.Mock(url=URL)]
    with mock.patch.object(bot_service.time, "sleep", side_effect=[None, None, Stop]) as sleep:
        with pytest.raises(Stop):
            bot_service.keep_webhook(bot, URL)
    bot.set_webhook.assert_called_once()
    every = bot_service.WEBHOOK_CHECK_SECONDS
    assert [c.args[0] for c in sleep.call_args_list] == [2, every, every]
