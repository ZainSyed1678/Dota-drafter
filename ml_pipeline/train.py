"""
Dota 2 Drafter - partial-draft model training.

One model serves every draft stage: LightGBM on partial drafts (0-10 heroes revealed, the
scored team shown on a random side) plus a logistic combiner over matchup / synergy /
winrate tables. Features come from backend/app/draft_features.py, the same code the API runs.

- Uses all matches; matches from older patches get a lower weight (--old-patch-weight).
- Validation (early stopping, combiner fit) = the latest current-patch matches.
- Writes backend/model/<version>/ with metadata.json. Scoring against the clean holdout is
  ml_pipeline/gate.py, run from scripts/train_from_psql.py or by hand.

    python ml_pipeline/train.py --input data/snapshots/all_matches.parquet --patch 7.42 --version v2026.12.07
"""

import argparse
import datetime
import json
import pickle
import shutil
import subprocess
import sys
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
import requests
from sklearn.linear_model import LogisticRegression

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend" / "app"))
sys.path.insert(0, str(ROOT))
import draft_features as F  # noqa: E402  (shared with the API)

from ml_pipeline.adaptive_shrinkage import (  # noqa: E402
    compute_adaptive_matchup_shrinkage,
    compute_adaptive_synergy_shrinkage,
)
from ml_pipeline.metrics import compute_all_metrics  # noqa: E402

DEFAULT_MODEL_DIR = ROOT / "backend" / "model" / "v2026.12.07"  # static role/hero files
LGB_PARAMS = {
    "objective": "binary", "metric": "binary_logloss", "learning_rate": 0.05,
    "num_leaves": 63, "min_child_samples": 200, "feature_fraction": 0.8,
    "bagging_fraction": 0.8, "bagging_freq": 1, "lambda_l2": 1.0,
    "verbose": -1, "seed": 42,
}
# Revealed-hero counts for training states; weighted toward the middle of a draft
REVEAL_P = np.array([0.03, 0.05, 0.08, 0.10, 0.12, 0.13, 0.13, 0.12, 0.10, 0.08, 0.06])


def load_matches(path: str) -> pd.DataFrame:
    """Matches with radiant/dire as int arrays (N x 5); drops anything not a clean 5v5."""
    df = pd.read_parquet(path) if path.endswith(".parquet") else pd.read_csv(path)
    if "patch" not in df.columns:
        df["patch"] = df.get("patch_true", df.get("patch_version"))
    teams = {}
    for side in ("radiant_team", "dire_team"):
        t = df[side].astype(str).str.strip("[]").str.split(",", expand=True)
        teams[side] = t.apply(pd.to_numeric, errors="coerce")
    ok = teams["radiant_team"].notna().all(axis=1) & teams["dire_team"].notna().all(axis=1)
    ok &= teams["radiant_team"].shape[1] == 5
    df = df[ok].copy()
    r = teams["radiant_team"][ok].to_numpy(dtype=np.int64)[:, :5]
    d = teams["dire_team"][ok].to_numpy(dtype=np.int64)[:, :5]
    both = np.concatenate([r, d], axis=1)
    distinct = np.array([len(set(row)) == 10 for row in both]) & (both > 0).all(axis=1)
    df, r, d = df[distinct], r[distinct], d[distinct]
    df["radiant"] = list(r)
    df["dire"] = list(d)
    df["radiant_win"] = df["radiant_win"].astype(bool).astype(int)
    return df.sort_values("match_id").reset_index(drop=True)


_hero_cache = None  # the last list fetched from OpenDota, so a run can fetch it before collection uses up the quota


def load_hero_map():
    """Hero names and coarse roles from OpenDota, else the copy shipped with the default model."""
    global _hero_cache
    if _hero_cache is not None:
        return _hero_cache
    try:
        resp = requests.get("https://api.opendota.com/api/heroes", timeout=8)
        resp.raise_for_status()
        heroes = resp.json()
        hero_map = {int(h["id"]): h["localized_name"] for h in heroes}
        roles = {}
        for h in heroes:
            r = set()
            if "Carry" in h.get("roles", []): r.add("carry")
            if "Nuker" in h.get("roles", []): r.add("mid")
            if {"Initiator", "Durable"} & set(h.get("roles", [])): r.add("offlane")
            if "Support" in h.get("roles", []): r.add("support")
            roles[int(h["id"])] = sorted(r) or ["offlane"]
        _hero_cache = (hero_map, roles)
        return hero_map, roles
    except Exception as e:
        print(f"OpenDota heroes unavailable ({e}); using {DEFAULT_MODEL_DIR.name} hero files")
        with open(DEFAULT_MODEL_DIR / "hero_map.pkl", "rb") as f: hero_map = pickle.load(f)
        with open(DEFAULT_MODEL_DIR / "roles.pkl", "rb") as f: roles = pickle.load(f)
        return hero_map, roles


def sample_states(df: pd.DataFrame, rng: np.random.RandomState, reveal=None, flip=True):
    """One partial draft per match: (ally heroes, enemy heroes, ally won, side).

    reveal: fixed revealed count, or None to draw from REVEAL_P. flip: show the scored team
    on a random side; side is +1 when the scored team is radiant, -1 when dire.
    """
    states = []
    for r, d, win in zip(df["radiant"], df["dire"], df["radiant_win"]):
        k = int(rng.choice(11, p=REVEAL_P)) if reveal is None else reveal
        n_a = rng.randint(max(0, k - 5), min(5, k) + 1)
        ally, enemy, y, side = r, d, win, 1.0
        if flip and rng.rand() < 0.5:
            ally, enemy, y, side = d, r, 1 - win, -1.0
        states.append((list(rng.choice(ally, n_a, replace=False)),
                       list(rng.choice(enemy, k - n_a, replace=False)), int(y), side))
    return states


def build_tables(df: pd.DataFrame, w: np.ndarray, hero_ids, k_shrink: float):
    """Weighted hero winrates and shrunk matchup / synergy tables from the training rows."""
    size = max(hero_ids) + 1
    r = np.stack(df["radiant"].to_numpy())
    d = np.stack(df["dire"].to_numpy())
    y = df["radiant_win"].to_numpy(dtype=np.float64)

    hw, hg = np.zeros(size), np.zeros(size)
    mw, mg = np.zeros((size, size)), np.zeros((size, size))
    sw, sg = np.zeros((size, size)), np.zeros((size, size))
    for team, win in ((r, y), (d, 1 - y)):
        for i in range(5):
            np.add.at(hw, team[:, i], w * win)
            np.add.at(hg, team[:, i], w)
    for i in range(5):
        for j in range(5):
            np.add.at(mw, (r[:, i], d[:, j]), w * y)
            np.add.at(mg, (r[:, i], d[:, j]), w)
            np.add.at(mw, (d[:, j], r[:, i]), w * (1 - y))
            np.add.at(mg, (d[:, j], r[:, i]), w)
    for team, win in ((r, y), (d, 1 - y)):
        for i in range(5):
            for j in range(i + 1, 5):
                lo, hi = np.minimum(team[:, i], team[:, j]), np.maximum(team[:, i], team[:, j])
                np.add.at(sw, (lo, hi), w * win)
                np.add.at(sg, (lo, hi), w)

    # Pulled toward 50% by 50 games: a new hero's first few results must not read as 0% or 100%.
    # Established heroes have thousands of games, so this barely moves them.
    hero_wr = {h: float((hw[h] + 25.0) / (hg[h] + 50.0)) for h in hero_ids}
    prior = float(np.mean(list(hero_wr.values())))
    nz = lambda a: {(int(i), int(j)): float(a[i, j]) for i, j in zip(*np.nonzero(a))}  # noqa: E731
    m_games, s_games = nz(mg), nz(sg)
    m_wins = {p: float(mw[p]) for p in m_games}
    s_wins = {p: float(sw[p]) for p in s_games}
    matchup, _ = compute_adaptive_matchup_shrinkage(m_wins, m_games, hero_wr, prior, base_k=k_shrink)
    synergy, _ = compute_adaptive_synergy_shrinkage(s_wins, s_games, base_k=k_shrink)
    return hero_wr, prior, matchup, synergy, m_games, s_games


def state_matrix(states, hero_to_idx, hero_wr, prior):
    X = np.zeros((len(states), len(hero_to_idx) + 7), dtype=np.float32)
    for i, (a, e, *_) in enumerate(states):
        X[i] = F.masked_vector(a, e, hero_to_idx, hero_wr, prior)
    return X, np.array([s[2] for s in states], dtype=np.int32)


def train(input_path: str, patch: str, version: str, output_dir: Path,
          old_patch_weight: float = 0.1, val_frac: float = 0.10, k_shrink: float = 15.0,
          seed: int = 42):
    rng = np.random.RandomState(seed)
    df = load_matches(input_path)
    print(f"{len(df):,} clean 5v5 matches; patches: {df['patch'].value_counts().to_dict()}")

    current = np.flatnonzero((df["patch"] == patch).to_numpy())
    if len(current) < 1000:
        raise SystemExit(f"Only {len(current)} matches on patch {patch}; need at least 1000")
    val_idx = current[-max(500, int(len(current) * val_frac)):]
    train_df = df.iloc[: val_idx[0]].reset_index(drop=True)
    val_df = df.iloc[val_idx].reset_index(drop=True)
    w = np.where(train_df["patch"] == patch, 1.0, old_patch_weight)
    print(f"Train {len(train_df):,} (weight 1.0 on {patch}, {old_patch_weight} on older) | Val {len(val_df):,}")

    hero_map, roles = load_hero_map()
    seen = set(np.concatenate([*train_df["radiant"], *train_df["dire"]]).tolist())
    hero_ids = sorted(set(hero_map) | seen)
    for h in hero_ids:
        hero_map.setdefault(h, f"Hero_{h}")
        roles.setdefault(h, ["offlane"])
    hero_to_idx = {h: i for i, h in enumerate(hero_ids)}

    hero_wr, prior, matchup, synergy, m_games, s_games = build_tables(train_df, w, hero_ids, k_shrink)

    print("Building partial-draft states...")
    tr_states = sample_states(train_df, rng)
    va_states = sample_states(val_df, rng)
    X_tr, y_tr = state_matrix(tr_states, hero_to_idx, hero_wr, prior)
    X_va, y_va = state_matrix(va_states, hero_to_idx, hero_wr, prior)

    booster = lgb.train(
        LGB_PARAMS, lgb.Dataset(X_tr, y_tr, weight=w), num_boost_round=2000,
        valid_sets=[lgb.Dataset(X_va, y_va)],
        callbacks=[lgb.early_stopping(50, verbose=False), lgb.log_evaluation(100)],
    )
    del X_tr
    p_va = booster.predict(X_va)

    # Combiner on validation: tables + side + booster logit -> probability
    C_va = np.array([F.components(a, e, hero_wr, prior, matchup, synergy, side) for a, e, _, side in va_states])
    Z_va = np.column_stack([C_va, [F.logit(p) for p in p_va]])
    comb = LogisticRegression(C=1.0).fit(Z_va, y_va)
    weights = dict(zip(["matchup", "synergy", "winrate", "progress", "side", "model"], map(float, comb.coef_[0])))
    weights.update(intercept=float(comb.intercept_[0]), is_masked=True, model_input="logit")
    p_comb = comb.predict_proba(Z_va)[:, 1]

    val_metrics = {"booster": compute_all_metrics(y_va, p_va), "combined": compute_all_metrics(y_va, p_comb)}
    for k, m in val_metrics.items():
        m.pop("reliability_bins")
        print(f"Val {k}: log_loss={m['log_loss']} auc={m['roc_auc']} ece={m['ece']}")

    out = output_dir / version
    out.mkdir(parents=True, exist_ok=True)
    artifacts = {
        "model.pkl": booster, "hero_map.pkl": hero_map, "roles.pkl": roles,
        "hero_winrate.pkl": hero_wr, "hero_avg_matchup.pkl": hero_wr,
        "matchup.pkl": matchup, "synergy.pkl": synergy,
        "matchup_samples.pkl": {p: int(round(g)) for p, g in m_games.items()},
        "synergy_samples.pkl": {p: int(round(g)) for p, g in s_games.items()},
        "combiner_weights.pkl": weights,
    }
    for name, obj in artifacts.items():
        with open(out / name, "wb") as f:
            pickle.dump(obj, f)
    for static in ("role_distributions.pkl", "role_distributions.json", "heroes_metadata.json"):
        if (DEFAULT_MODEL_DIR / static).exists():
            shutil.copy2(DEFAULT_MODEL_DIR / static, out / static)

    try:
        commit = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT).decode().strip()
    except Exception:
        commit = "unknown"
    metadata = {
        "version": version,
        "trained_at": datetime.datetime.now().isoformat(),
        "git_commit": commit,
        "is_masked": True,
        "feature_dim": len(hero_ids) + 7,
        "data_freshness": {
            "latest_match_id": int(df["match_id"].max()),
            "latest_patch": patch,
            "match_count": len(df),
            "training_matches": len(train_df),
            "training_matches_current_patch": int((train_df["patch"] == patch).sum()),
            "validation_matches": len(val_df),
            "latest_match_timestamp": datetime.datetime.now().isoformat(),
        },
        "config": {"old_patch_weight": old_patch_weight, "k_shrink": k_shrink,
                   "boost_rounds": booster.best_iteration, "lgb_params": LGB_PARAMS},
        "learned_weights": weights,
        "validation_metrics": val_metrics,
    }
    with open(out / "metadata.json", "w") as f:
        json.dump(metadata, f, indent=2)
    print(f"Saved model to {out}")
    return out


def main():
    p = argparse.ArgumentParser(description="Train the partial-draft model")
    p.add_argument("--input", required=True, help="Matches parquet/csv (radiant_team, dire_team, radiant_win, patch)")
    p.add_argument("--patch", required=True, help="Current patch, e.g. 7.42")
    p.add_argument("--version", required=True)
    p.add_argument("--output_dir", default=str(ROOT / "backend" / "model"))
    p.add_argument("--old-patch-weight", type=float, default=0.1)
    args = p.parse_args()
    train(args.input, args.patch, args.version, Path(args.output_dir), args.old_patch_weight)


if __name__ == "__main__":
    main()
