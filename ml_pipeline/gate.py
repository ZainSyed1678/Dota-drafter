"""
Acceptance gate: does a candidate model beat the baseline on clean current-patch matches?

Each holdout match is cut into partial drafts with 1..10 heroes revealed (same cuts for both
models, scored team = radiant, side given to models that use it). The gate passes when, on mid-draft cuts (5-8 revealed):
  - candidate log loss is lower, with the 95% paired bootstrap CI of the difference below 0
    (resampling matches, since cuts of one match are correlated), and
  - candidate ECE <= 0.03.

    python ml_pipeline/gate.py --candidate backend/model/v2026.12.07 \
        --baseline path/to/v2026.12.04 --holdout data/holdout_7.42.csv
"""

import argparse
import json
import math
import pickle
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend" / "app"))
sys.path.insert(0, str(ROOT))
import draft_features as F  # noqa: E402

from ml_pipeline.metrics import compute_ece  # noqa: E402
from ml_pipeline.train import load_matches, sample_states  # noqa: E402

MID_DRAFT = range(5, 9)
MAX_ECE = 0.03


def load_model(model_dir: Path) -> dict:
    m = {}
    for name in ("model", "hero_map", "hero_winrate", "matchup", "synergy", "combiner_weights"):
        with open(model_dir / f"{name}.pkl", "rb") as f:
            m[name] = pickle.load(f)
    m["hero_to_idx"] = {h: i for i, h in enumerate(sorted(m["hero_map"]))}  # as the API builds it
    m["prior"] = float(np.mean(list(m["hero_winrate"].values())))
    return m


def predict(m: dict, states) -> np.ndarray:
    """P(ally wins) for each state, the way the API would compute it for this model."""
    w, wr, prior, idx = m["combiner_weights"], m["hero_winrate"], m["prior"], m["hero_to_idx"]
    if w.get("is_masked"):
        X = np.stack([F.masked_vector(a, e, idx, wr, prior) for a, e, *_ in states])
        p_model = m["model"].predict(X)
        return np.array([
            F.combine(w, F.components(a, e, wr, prior, m["matchup"], m["synergy"], side), p)
            for (a, e, _, side), p in zip(states, p_model)
        ])
    # Full-draft model (old ml_pipeline/train.py): 3 extra features, team sums over 25 / 10 pairs
    X = np.zeros((len(states), len(idx) + 3), dtype=np.float32)
    out = []
    for i, (a, e, *_) in enumerate(states):
        for h in a:
            X[i, idx[h]] = 1.0
        for h in e:
            X[i, idx[h]] = -1.0
        a_wr = np.mean([wr.get(h, 0.5) for h in a]) if a else 0.5
        e_wr = np.mean([wr.get(h, 0.5) for h in e]) if e else 0.5
        X[i, -3:] = [a_wr, e_wr, a_wr - e_wr]
    p_model = m["model"].predict(X)
    for (a, e, *_), p in zip(states, p_model):
        c = F.components(a, e, wr, prior, m["matchup"], m["synergy"])
        n_pairs = len(a) * (len(a) - 1) // 2 + len(e) * (len(e) - 1) // 2
        mt = c[0] * len(a) * len(e) / 25.0
        st = c[1] * n_pairs / 10.0
        z = (w["intercept"] + w["matchup"] * mt + w["synergy"] * st + w["winrate"] * c[2]
             + w["model"] * (p - 0.5))
        out.append(1.0 / (1.0 + math.exp(-z)))
    return np.array(out)


def losses(y, p):
    p = np.clip(p, 1e-7, 1 - 1e-7)
    return -(y * np.log(p) + (1 - y) * np.log(1 - p))


def reliability(y, p, edges=(0.0, 0.40, 0.45, 0.48, 0.50, 0.52, 0.55, 0.60, 1.0)) -> list:
    """Calibration points: mean predicted vs observed win rate per predicted-probability bin."""
    out = []
    for lo, hi in zip(edges[:-1], edges[1:]):
        sel = (p >= lo) & (p < hi)
        if sel.sum():
            out.append({"lo": lo, "hi": hi, "n": int(sel.sum()),
                        "predicted": round(float(p[sel].mean()), 4), "observed": round(float(y[sel].mean()), 4)})
    return out


def run_gate(candidate: Path, baseline: Path, holdout: str, n_boot: int = 2000, seed: int = 7) -> dict:
    df = load_matches(holdout)
    rng = np.random.RandomState(seed)
    states, reveal, match = [], [], []
    for k in range(1, 11):
        s = sample_states(df, rng, reveal=k, flip=False)
        states += s
        reveal += [k] * len(s)
        match += list(range(len(df)))
    y = np.array([s[2] for s in states])
    reveal, match = np.array(reveal), np.array(match)

    models = {"candidate": load_model(candidate), "baseline": load_model(baseline)}
    probs = {name: predict(m, states) for name, m in models.items()}

    report = {"holdout_matches": len(df), "radiant_winrate": round(float(df["radiant_win"].mean()), 4),
              "by_reveal": {}, "candidate": str(candidate), "baseline": str(baseline)}
    for k in range(1, 11):
        sel = reveal == k
        report["by_reveal"][k] = {
            name: {"log_loss": round(float(losses(y[sel], p[sel]).mean()), 4),
                   "ece": round(compute_ece(y[sel], p[sel])[0], 4)}
            for name, p in probs.items()
        }

    mid = np.isin(reveal, list(MID_DRAFT))
    diff = losses(y[mid], probs["candidate"][mid]) - losses(y[mid], probs["baseline"][mid])
    per_match = np.bincount(match[mid], weights=diff) / np.maximum(np.bincount(match[mid]), 1)
    boot_rng = np.random.RandomState(seed)
    boots = [per_match[boot_rng.randint(0, len(per_match), len(per_match))].mean() for _ in range(n_boot)]
    lo, hi = np.percentile(boots, [2.5, 97.5])
    mid_report = {
        name: {"log_loss": round(float(losses(y[mid], p[mid]).mean()), 4),
               "ece": round(compute_ece(y[mid], p[mid])[0], 4)}
        for name, p in probs.items()
    }
    mid_report["reliability"] = reliability(y[mid], probs["candidate"][mid])
    mid_report["log_loss_diff"] = round(float(per_match.mean()), 5)
    mid_report["diff_ci95"] = [round(float(lo), 5), round(float(hi), 5)]
    report["mid_draft"] = mid_report
    report["passed"] = bool(hi < 0 and mid_report["candidate"]["ece"] <= MAX_ECE)
    return report


def print_report(r: dict):
    m = r["mid_draft"]
    print(f"Holdout: {r['holdout_matches']} clean matches (radiant won {r['radiant_winrate']:.1%})")
    print(f"MID-DRAFT (5-8 revealed): candidate log loss {m['candidate']['log_loss']} vs baseline "
          f"{m['baseline']['log_loss']}; diff {m['log_loss_diff']} CI95 {m['diff_ci95']}; "
          f"candidate ECE {m['candidate']['ece']} (max {MAX_ECE})")
    print("revealed | cand LL | base LL | cand ECE | base ECE")
    for k, v in r["by_reveal"].items():
        c, b = v["candidate"], v["baseline"]
        print(f"{k:>8} | {c['log_loss']:.4f}  | {b['log_loss']:.4f}  | {c['ece']:.4f}   | {b['ece']:.4f}")
    print("GATE:", "PASSED" if r["passed"] else "FAILED")


def main():
    p = argparse.ArgumentParser(description="Score a candidate model against a baseline")
    p.add_argument("--candidate", required=True)
    p.add_argument("--baseline", required=True)
    p.add_argument("--holdout", required=True, help="Clean current-patch matches (scripts/collect_holdout.py)")
    args = p.parse_args()
    report = run_gate(Path(args.candidate), Path(args.baseline), args.holdout)
    print_report(report)
    with open(Path(args.candidate) / "gate.json", "w") as f:
        json.dump(report, f, indent=2)
    sys.exit(0 if report["passed"] else 1)


if __name__ == "__main__":
    main()
