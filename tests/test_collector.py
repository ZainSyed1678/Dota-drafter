"""Collector filters and per-match patch labelling (scripts/patch_aware_collector.py)."""

import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

scripts_path = Path(__file__).resolve().parent.parent / "scripts"
if str(scripts_path) not in sys.path:
    sys.path.insert(0, str(scripts_path))

import patch_aware_collector as pac


def _ts(iso):
    return int(datetime.fromisoformat(iso).replace(tzinfo=timezone.utc).timestamp())


TABLE = [(_ts("2026-03-24T00:50:59"), "7.41"), (_ts("2026-11-18T21:28:07"), "7.42")]


def _match(**over):
    m = {
        "match_id": 9124000000, "radiant_win": True, "start_time": _ts("2026-12-01T12:00:00"),
        "duration": 2100, "lobby_type": 7, "game_mode": 22, "avg_rank_tier": 55,
        "radiant_team": [1, 2, 3, 4, 5], "dire_team": [6, 7, 8, 9, 10],
    }
    m.update(over)
    return m


def test_patch_for_uses_release_boundaries():
    assert pac.patch_for(_ts("2026-11-18T21:28:06"), TABLE) == "7.41"
    assert pac.patch_for(_ts("2026-11-18T21:28:07"), TABLE) == "7.42"
    with pytest.raises(ValueError):
        pac.patch_for(_ts("2020-01-01T00:00:00"), TABLE)


def test_clean_match_keeps_ranked_all_pick_with_metadata():
    row = pac.clean_match(_match(), TABLE)
    assert row[:6] == (9124000000, True, "1,2,3,4,5", "6,7,8,9,10", "7.42", "7.42")
    assert row[6] == datetime(2026, 12, 1, 12, tzinfo=timezone.utc)
    assert row[7:] == (2100, 22, 7, 55)


def test_clean_match_accepts_comma_string_teams():
    assert pac.clean_match(_match(radiant_team="1,2,3,4,5"), TABLE) is not None


@pytest.mark.parametrize("over", [
    {"lobby_type": 0},                       # unranked
    {"game_mode": 23},                       # turbo
    {"game_mode": 19},                       # event mode (seen live on 2026-12-06)
    {"duration": 61},                        # abandoned
    {"radiant_win": None},
    {"start_time": None},
    {"dire_team": [6, 7, 8, 9]},             # incomplete draft
    {"dire_team": [6, 7, 8, 9, 9]},          # duplicate hero
    {"dire_team": [5, 7, 8, 9, 10]},         # hero on both teams
    {"dire_team": [0, 7, 8, 9, 10]},         # empty slot
])
def test_clean_match_rejects(over):
    assert pac.clean_match(_match(**over), TABLE) is None


def test_auto_patch_never_falls_back(monkeypatch):
    def offline(*a, **k):
        raise ConnectionError("offline")
    monkeypatch.setattr(pac.requests, "get", offline)
    with pytest.raises(ConnectionError):
        pac.resolve_current_patch("auto")
    assert pac.resolve_current_patch("7.42") == "7.42"
    assert pac.resolve_current_patch("auto", TABLE) == "7.42"
