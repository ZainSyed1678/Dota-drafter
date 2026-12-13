"""POST /review and the data-backed breakdowns (backend/app/review.py)."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from app.main import app  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

client = TestClient(app)

# Ranked All Pick match 9124920727 (radiant won), picks in draft order
PICKS = [(91, "radiant"), (71, "dire"), (31, "radiant"), (1, "dire"), (52, "radiant"),
         (61, "radiant"), (30, "dire"), (60, "dire"), (89, "radiant"), (97, "dire")]
BANS = [2, 14, 8, 44, 35, 74]


def _review(side="radiant", picks=PICKS, bans=BANS):
    return client.post("/review", json={"picks": [{"hero": h, "team": t} for h, t in picks],
                                        "bans": bans, "side": side})


def test_review_chains_win_probabilities():
    res = _review()
    assert res.status_code == 200
    d = res.json()
    steps = d["steps"]
    assert len(steps) == 10
    assert steps[0]["win_prob_before"] == d["start_win_prob"]
    for prev, cur in zip(steps, steps[1:]):
        assert cur["win_prob_before"] == prev["win_prob_after"]
    assert d["final_win_prob"] == steps[-1]["win_prob_after"]
    assert abs(steps[d["biggest_swing"]]["swing"]) == max(abs(s["swing"]) for s in steps)


def test_alternatives_only_on_our_turns_and_better_than_the_pick():
    for side in ("radiant", "dire"):
        for s in _review(side).json()["steps"]:
            assert s["ours"] == (s["team"] == side)
            if not s["ours"]:
                assert s["alternatives"] == [] and s["rank"] is None
                continue
            assert len(s["alternatives"]) == 3
            assert s["hero"] not in {a["hero"] for a in s["alternatives"]}
            if s["rank"] > 3:  # at least three heroes beat the pick
                assert all(a["win_prob"] > s["win_prob_after"] for a in s["alternatives"])


def test_factor_shares_add_up_to_the_gain():
    for s in _review().json()["steps"]:
        for a in s["alternatives"] + ([s["why"]] if s["why"] else []):
            assert sum(a["factors"].values()) == pytest.approx(a["gain"], abs=0.3)  # rounding of 4 parts
            assert a["summary"]


def test_banned_and_earlier_picks_are_never_alternatives():
    steps = _review().json()["steps"]
    for i, s in enumerate(steps):
        earlier = {p["hero"] for p in steps[:i]}
        for a in s["alternatives"]:
            assert a["hero"] not in set(BANS) | earlier


@pytest.mark.parametrize("picks,bans", [
    ([(1, "radiant"), (1, "dire")], []),                       # duplicate pick
    ([(1, "radiant")], [1]),                                   # picked and banned
    ([(h, "radiant") for h in (1, 2, 4, 5, 6, 7)], []),        # six on one team
    ([(99999, "radiant")], []),                                # unknown hero
])
def test_invalid_drafts_are_rejected(picks, bans):
    assert _review(picks=picks, bans=bans).status_code == 422


def test_suggest_cards_carry_a_breakdown():
    res = client.post("/suggest", json={"enemy": [14, 47], "team": [26], "side": "dire"})
    picks = res.json()["picks"]
    assert picks and all(p["breakdown"] for p in picks)
    top = picks[0]["breakdown"]
    assert top["gain"] > 0  # the best pick beats the average candidate
    assert {r["hero"] for r in top["vs_enemies"]} <= {14, 47}
    assert {r["hero"] for r in top["with_allies"]} <= {26}


def test_every_counter_note_can_be_shown():
    from app.hero_knowledge import SPECIFIC_COUNTERS
    from app.model_loader import store
    from app.review import evidence

    ids = {n: i for i, n in store.id_to_name.items()}
    shown = 0
    for hero, enemy in SPECIFIC_COUNTERS:
        if hero in ids and enemy in ids:
            for row in evidence(ids[hero], [], [ids[enemy]])["vs_enemies"]:
                assert row["note"], (hero, enemy)
                shown += 1
    assert shown


def test_server_errors_stay_readable_cross_origin(monkeypatch):
    from app import review as review_logic

    def boom(*args, **kwargs):
        raise KeyError("boom")

    monkeypatch.setattr(review_logic, "suggestion_breakdown", boom)
    res = TestClient(app, raise_server_exceptions=False).post(
        "/suggest", json={"enemy": [14], "team": [26]}, headers={"Origin": "https://example.com"})
    assert res.status_code == 500
    assert res.headers["access-control-allow-origin"] == "*"
