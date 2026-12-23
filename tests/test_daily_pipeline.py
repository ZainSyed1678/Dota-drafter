"""The pipeline's three outcomes: published, kept (stays green, publishes nothing) and failed (exits 1)."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import daily_pipeline as dp  # noqa: E402

from ml_pipeline import train  # noqa: E402


def run(mp, tmp_path, status):
    out, summary = tmp_path / "out", tmp_path / "summary"
    mp.setenv("GITHUB_OUTPUT", str(out))
    mp.setenv("GITHUB_STEP_SUMMARY", str(summary))
    mp.setattr(sys, "argv", ["daily_pipeline.py", "--patch", "7.42", "--version", "vtest", "--skip-collect", "--backend-url", ""])
    mp.setattr(dp, "resolve_current_patch", lambda p: p)
    mp.setattr(train, "load_hero_map", lambda: None)
    mp.setattr(dp, "run_retrain", lambda **kw: status)
    mp.setattr(dp, "send_telegram_alert", lambda **kw: None)
    code = 0
    try:
        dp.main()
    except SystemExit as e:
        code = e.code
    return code, out.read_text(), summary.read_text()


def test_kept_model_is_not_a_failure(monkeypatch, tmp_path):
    code, out, summary = run(monkeypatch, tmp_path, dp.KEPT)
    assert code == 0
    assert "published=false" in out
    assert "Kept the live model" in summary


def test_passed_model_is_published(monkeypatch, tmp_path):
    code, out, summary = run(monkeypatch, tmp_path, dp.PASSED)
    assert code == 0
    assert "published=true" in out
    assert "vtest passed the gate" in summary


def test_real_failure_exits_1(monkeypatch, tmp_path):
    code, out, _ = run(monkeypatch, tmp_path, dp.FAILED)
    assert code == 1
    assert "published=false" in out


def test_hero_list_is_fetched_once_and_reused(monkeypatch):
    calls = []

    class Resp:
        def raise_for_status(self):
            pass

        def json(self):
            return [{"id": 1, "localized_name": "Anti-Mage", "roles": ["Carry"]}]

    def fake_get(*a, **k):
        calls.append(1)
        if len(calls) > 1:
            raise RuntimeError("429 Too Many Requests")  # quota used up by collection
        return Resp()

    monkeypatch.setattr(train, "_hero_cache", None)
    monkeypatch.setattr(train.requests, "get", fake_get)
    first = train.load_hero_map()
    second = train.load_hero_map()
    assert first == second == ({1: "Anti-Mage"}, {1: ["carry"]})
    assert len(calls) == 1
