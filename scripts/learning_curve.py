"""How much does more data help? Trains the model on random parts of the training matches and scores each one on
the release-test holdout, mid-draft (5 to 8 heroes shown). Results are kept by hand in reports/experiments.json.

The 24,430 validation matches are the same for every size, and each larger part contains the smaller ones.
Training a million matches takes several minutes, so sizes can be run side by side:

    python scripts/learning_curve.py --out some/folder --train 100000
    python scripts/learning_curve.py --out some/folder --score 10000 30000 100000 300000 1000000
"""
import argparse
import pickle
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from ml_pipeline import gate as G  # noqa: E402
from ml_pipeline import train as T  # noqa: E402

LIVE, PATCH, VAL = ROOT / "backend/model/v2026.12.07", "7.42", 24430


def train(out: Path, n: int):
    T._hero_cache = tuple(pickle.loads((LIVE / f).read_bytes()) for f in ("hero_map.pkl", "roles.pkl"))
    df = T.load_matches(str(ROOT / "data/snapshots/all_matches.parquet"))
    val = np.flatnonzero(df["patch"] == PATCH)[-VAL:]
    part = np.random.RandomState(1).permutation(val[0])[:n]
    df = df.iloc[np.sort(np.r_[part, val])]
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"in{n}.parquet"
    df[["match_id", "radiant_win", "radiant_team", "dire_team", "patch"]].to_parquet(path)
    T.train(str(path), PATCH, f"n{n}", out, 0.1, val_frac=(VAL + 0.5) / int((df["patch"] == PATCH).sum()))
    path.unlink()


def score(out: Path, sizes):
    df, rng = G.load_matches(str(ROOT / "data/holdout_7.42.csv")), np.random.RandomState(7)
    states, match = [], np.tile(np.arange(len(df)), 10)
    for k in range(1, 11):
        states += G.sample_states(df, rng, reveal=k, flip=False)
    mid = np.isin(np.repeat(np.arange(1, 11), len(df)), list(G.MID_DRAFT))
    y, boot, last = np.array([s[2] for s in states]), np.random.RandomState(7), None
    for name, path in [(n, out / f"n{n}") for n in sorted(sizes)] + [("live", LIVE)]:
        loss = G.losses(y, G.predict(G.load_model(path), states))
        print(name, "log loss", round(float(loss[mid].mean()), 4), end="")
        if last is not None:
            d = np.bincount(match[mid], (loss - last)[mid]) / len(G.MID_DRAFT)
            ci = np.percentile([d[boot.randint(0, len(d), len(d))].mean() for _ in range(2000)], [2.5, 97.5])
            print(" change", round(float(d.mean()), 5), "interval", ci.round(5).tolist(), end="")
        print(flush=True)
        last = loss


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--train", type=int)
    ap.add_argument("--score", type=int, nargs="+")
    a = ap.parse_args()
    if a.train:
        train(a.out, a.train)
    if a.score:
        score(a.out, a.score)
