"""A hero released after the model was trained: usable everywhere, never suggested."""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT))

from app.main import app  # noqa: E402
from app.model_loader import store  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

BEX = 150
client = TestClient(app)


@pytest.fixture(autouse=True)
def bex_has_no_data(monkeypatch):
    """Keep these tests meaningful after a retrain that includes the hero."""
    monkeypatch.setattr(store, "candidates", [h for h in store.candidates if h != BEX])


def test_listed_and_known_by_name():
    hero = next(h for h in client.get("/heroes").json() if h["id"] == BEX)
    assert hero["name"] == "Bex & Bogg" and hero["short_name"] == "bex"
    assert store.name_to_id["bex & bogg"] == BEX


@pytest.mark.parametrize("draft", [{"enemy": [BEX]}, {"team": ["Bex & Bogg"]}, {"bans": [BEX]}, {}])
def test_suggest_accepts_it_but_never_suggests_it(draft):
    res = client.post("/suggest", json=draft)
    assert res.status_code == 200
    cards = [c for cat in res.json()["categories"].values() for c in cat]
    assert cards and BEX not in {c["id"] for c in cards}


def test_review_with_it_on_our_team():
    picks = [(BEX, "radiant"), (71, "dire"), (31, "radiant"), (1, "dire")]
    res = client.post("/review", json={"picks": [{"hero": h, "team": t} for h, t in picks], "bans": [], "side": "radiant"})
    assert res.status_code == 200
    first, *rest = res.json()["steps"]
    assert first["rank"] is None and "Too little match data" in first["why"]["summary"]
    assert all(a["hero"] != BEX for s in [first, *rest] for a in s["alternatives"])


def test_established_heroes_stay_eligible():
    assert set(store.candidates) == set(store.hero_map) - {BEX}


def test_few_games_do_not_make_an_extreme_winrate():
    from ml_pipeline.train import build_tables

    df = pd.DataFrame({"radiant": [np.array([BEX, 1, 2, 3, 4])] * 2, "dire": [np.array([5, 6, 7, 8, 9])] * 2,
                       "radiant_win": [1, 1]})
    hero_wr = build_tables(df, np.ones(2), [*range(1, 10), BEX], 15.0)[0]
    assert 0.5 < hero_wr[BEX] < 0.53
