"""Training, gate and serving must agree on the partial-draft model."""

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "backend"):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

from app import scoring  # noqa: E402
from app.config import settings  # noqa: E402
from app.model_loader import store  # noqa: E402

from ml_pipeline import gate, train  # noqa: E402
from scripts.train_from_psql import split_holdout  # noqa: E402

HEROES = list(range(1, 31))


def _matches(n, seed, start_id=1):
    rng = np.random.RandomState(seed)
    rows = []
    for i in range(n):
        h = rng.choice(HEROES, 10, replace=False)
        win = rng.rand() < (0.65 if 1 in h[:5] else 0.45)  # hero 1 is strong on radiant
        rows.append({"match_id": start_id + i, "radiant_win": bool(win),
                     "radiant_team": ",".join(map(str, h[:5])), "dire_team": ",".join(map(str, h[5:])),
                     "patch": "7.42" if i > n // 3 else "7.41"})
    return pd.DataFrame(rows)


@pytest.fixture(scope="module")
def tiny_model(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("models")
    mp = pytest.MonkeyPatch()
    mp.setattr(train, "load_hero_map", lambda: ({h: f"Hero {h}" for h in HEROES}, {h: ["carry"] for h in HEROES}))
    data = tmp / "matches.parquet"
    _matches(3000, seed=1).to_parquet(data)
    holdout = tmp / "holdout.parquet"
    _matches(1500, seed=2, start_id=10_000).to_parquet(holdout)
    out = train.train(str(data), "7.42", "vtest", tmp)
    mp.undo()
    return out, holdout


def test_api_probability_matches_gate(tiny_model, monkeypatch):
    out, _ = tiny_model
    monkeypatch.setattr(settings, "MODEL_DIR", str(out.parent))
    try:
        assert store.load("vtest")
        assert store.feature_layout == "masked"
        model = gate.load_model(out)
        for ally, hero, enemy, side in [([], 1, [], 0.0), ([2, 3], 4, [5, 6, 7], 1.0), ([8, 9, 10, 11], 12, [13, 14, 15, 16, 17], -1.0)]:
            api = scoring.draft_win_prob(hero, enemy, ally, side)
            offline = gate.predict(model, [(ally + [hero], enemy, 0, side)])[0]
            assert api == pytest.approx(offline, abs=1e-9)
            assert scoring.predict(hero, enemy, ally, engine="combined", side=side) == pytest.approx(api - 0.5)
    finally:
        monkeypatch.undo()
        store.load(settings.MODEL_VERSION)


def test_gate_fails_when_candidate_is_the_baseline(tiny_model):
    out, holdout = tiny_model
    report = gate.run_gate(out, out, str(holdout), n_boot=200)
    assert report["mid_draft"]["log_loss_diff"] == 0
    assert not report["passed"]


def test_holdout_is_newest_clean_current_patch_rows():
    df = pd.DataFrame({
        "match_id": range(30_000),
        "patch": ["7.41"] * 10_000 + ["7.42"] * 20_000,
        "clean": [True] * 10_000 + [False, True] * 10_000,  # 10,000 clean 7.42 rows
    })
    train_df, holdout = split_holdout(df, "7.42")
    assert len(holdout) == 2000  # a fifth of the clean current-patch rows
    assert holdout["clean"].all() and (holdout["patch"] == "7.42").all()
    assert holdout["match_id"].min() > df[df["clean"] & (df["patch"] == "7.42")]["match_id"].iloc[-2001]
    assert train_df["match_id"].max() < holdout["match_id"].min()


def test_no_holdout_without_enough_clean_rows():
    df = pd.DataFrame({"match_id": range(6000), "patch": "7.42", "clean": [True] * 4000 + [False] * 2000})
    assert split_holdout(df, "7.42")[1] is None  # 4,000 / 5 = 800 < 1,000


def test_confidence_label_matches_interval():
    assert scoring.tier_for_width(0.05) == "high"
    assert scoring.tier_for_width(0.12) == "medium"
    assert scoring.tier_for_width(0.55) == "low"
    # Many games but a wide interval is no longer "high" (it was, via games >= 200)
    tier, width = scoring.compute_posterior_confidence(games=250, raw_rate=0.5)
    assert width > 0.08 and tier == "medium"
