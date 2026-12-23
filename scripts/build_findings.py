"""Numbers for the Findings page, written to frontend/src/findings.json.

.github/workflows/weekly_findings.yml runs this every week. The numbers come from three places:
  - every match in PostgreSQL (read only): sides, heroes and hero pairs, newest patch against the one before;
  - ranked matches played after the live model was trained: how often it is right;
  - reports/experiments.json: training experiments, which are records and do not change week to week.

    python scripts/build_findings.py --model backend/model/v2026.12.07
"""
import argparse
import datetime
import io
import json
import os
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import psycopg2

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from ml_pipeline import gate as G  # noqa: E402
from ml_pipeline.train import sample_states  # noqa: E402

OUT = ROOT / "frontend/src/findings.json"
MIN_PATCH = 100_000  # a new patch takes over the page once it has this many matches
MIN_GAMES, MIN_AGAIN = 1000, 100  # games a ranked pair needs on the older patch, and on the newer one
MIN_UNSEEN, MAX_UNSEEN = 3000, 100_000  # matches to measure accuracy on; the newest are used
GROUP = 80_000  # matches per step in the Radiant chart
QUERY = """
    SELECT match_id, radiant_win::int AS win, radiant_team || ',' || dire_team AS heroes,
           COALESCE(patch_true, patch_version) AS patch,
           COALESCE(lobby_type = 7 AND game_mode = 22 AND duration >= 900, false)::int AS clean
    FROM matches
"""
SIZE = 200  # above every hero id


def logit(p):
    return np.log(p / (1 - p))


def edges(r, d, y):
    """Per hero: games, win rate. Per pair: games and edge, the points above what the two win rates predict."""
    def count(a, b, w):
        return np.bincount(a * SIZE + b, w, SIZE * SIZE).reshape(SIZE, SIZE)

    hw, hg = np.zeros(SIZE), np.zeros(SIZE)
    vw, vg, sw, sg = (np.zeros((SIZE, SIZE)) for _ in range(4))
    for i in range(5):
        for j in range(5):
            wins, games = count(r[:, i], d[:, j], y), count(r[:, i], d[:, j], None)
            vw += wins + (games - wins).T  # the same matches seen from Dire
            vg += games + games.T
    for team, win in ((r, y), (d, 1.0 - y)):
        for i in range(5):
            hw += np.bincount(team[:, i], win, SIZE)
            hg += np.bincount(team[:, i], minlength=SIZE)
            for j in range(i + 1, 5):
                wins, games = count(team[:, i], team[:, j], win), count(team[:, i], team[:, j], None)
                sw += wins + wins.T
                sg += games + games.T
    with np.errstate(divide="ignore", invalid="ignore"):
        wr = hw / hg
        z = logit(wr)
        vs = 100 * (vw / vg - 1 / (1 + np.exp(-(z[:, None] - z[None, :]))))
        duo = 100 * (sw / sg - 1 / (1 + np.exp(-(z[:, None] + z[None, :]))))
    return {"games": hg, "wr": wr, "vs": vs, "vs_n": vg, "with": duo, "with_n": sg}


def margin(n):
    """Half of a 95% interval on a win rate near 50%, in points."""
    return 196 * np.sqrt(0.25 / n)


def pairs(old, new, kind):
    """How large pair edges are, whether they survive the patch, and the biggest ones.

    The biggest pairs are chosen on the older patch and measured again on the newer one, so the second number
    is not inflated by having been picked for being large.
    """
    e0, n0, e1, n1 = old[kind], old[f"{kind}_n"], new[kind], new[f"{kind}_n"]
    a, b = np.nonzero(np.triu(n0 >= MIN_GAMES, 1))
    x, var = e0[a, b], 2500 / n0[a, b]
    both = n1[a, b] >= 300
    order = np.argsort(-np.abs(x) if kind == "vs" else -x)
    rows = []
    for i in order[n1[a, b][order] >= MIN_AGAIN][:5]:
        h, k = int(a[i]), int(b[i])
        if e0[h, k] < 0:
            h, k = k, h  # a counter reads from the winning hero's side
        n = n1[h, k]
        rows.append({"a": h, "b": k, "old": round(float(e0[h, k]), 1), "old_n": int(n0[h, k]),
                     "new": round(float(e1[h, k]), 1), "new_n": int(n), "new_ci": round(float(margin(n)), 1)})
    return {"pairs": len(a), "spread": round(float(np.sqrt(max(x.var() - var.mean(), 0))), 2),
            "kept_n": int(both.sum()), "kept": round(float(np.corrcoef(x[both], e1[a, b][both])[0, 1]), 2), "top": rows}


def sides(old, new):
    """Radiant's win rate on both patches, in time order in groups of about GROUP matches, and right at the patch."""
    groups = [{"new": is_new, "n": len(g), "wr": round(float(g.mean()), 4)}
              for is_new, y in ((0, old), (1, new)) for g in np.array_split(y, max(1, round(len(y) / GROUP)))]
    return {"old": round(float(old.mean()), 4), "new": round(float(new.mean()), 4), "groups": groups,
            "last_before": round(float(old[-40000:].mean()), 4), "first_after": round(float(new[:40000].mean()), 4)}


def heroes(t, matches):
    ids = np.flatnonzero(t["games"] >= MIN_GAMES)
    rate, wr = t["games"][ids] / matches, t["wr"][ids]
    return {"matches": int(matches), "corr": round(float(np.corrcoef(rate, wr)[0, 1]), 2),
            "all": [[int(h), round(float(p), 4), round(float(w), 4)] for h, p, w in zip(ids, rate, wr)]}


def accuracy(model_dir, df, teams):
    """How often the live model names the winner of ranked matches played after it was trained, by how sure it was."""
    trained_to = json.loads((model_dir / "metadata.json").read_text(encoding="utf-8"))["data_freshness"]["latest_match_id"]
    at = np.flatnonzero((df["match_id"] > trained_to) & (df["clean"] == 1))[-MAX_UNSEEN:]
    if len(at) < MIN_UNSEEN:
        sys.exit(f"Only {len(at)} ranked matches since the live model was trained; need {MIN_UNSEEN}. Page left as it is.")
    unseen = pd.DataFrame({"radiant": list(teams[at, :5]), "dire": list(teams[at, 5:]), "radiant_win": df["win"].to_numpy()[at]})
    states = sample_states(unseen, np.random.RandomState(7), reveal=10, flip=False)
    y, p = np.array([s[2] for s in states]), G.predict(G.load_model(model_dir), states)
    right, sure, bins = (p > 0.5) == y, np.maximum(p, 1 - p), []
    for lo, hi in ((0.5, 0.525), (0.525, 0.55), (0.55, 0.6), (0.6, 1.0)):
        q = (sure >= lo) & (sure < hi)
        bins.append({"lo": lo, "hi": hi, "n": int(q.sum()), "right": round(float(right[q].mean()), 4) if q.any() else None})
    return {"matches": len(at), "right": round(float(right.mean()), 4), "bins": bins}


def read_matches():
    """(matches in time order, their ten heroes as an array, Radiant first), without rows that are not a clean 5v5."""
    buf = io.StringIO()
    conn = psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=15)
    try:
        conn.set_session(readonly=True)
        with conn.cursor() as cur:
            cur.copy_expert(f"COPY ({QUERY}) TO STDOUT WITH CSV HEADER", buf)
    finally:
        conn.close()
    buf.seek(0)
    return clean_5v5(pd.read_csv(buf, dtype={"patch": str}))


def clean_5v5(df):
    df = df[df["heroes"].str.fullmatch(r"\d+(,\d+){9}")]
    teams = np.array(",".join(df["heroes"]).split(","), dtype=np.int64).reshape(-1, 10)
    order = np.sort(teams, axis=1)
    ok = (order[:, 0] > 0) & (np.diff(order, axis=1) > 0).all(axis=1)
    df, teams = df[ok].drop(columns="heroes").reset_index(drop=True), teams[ok]
    by_time = np.argsort(df["match_id"].to_numpy())
    return df.iloc[by_time].reset_index(drop=True), teams[by_time]


def two_patches(df):
    """(older, newer): the two latest patches with enough matches."""
    g = df.groupby("patch")["match_id"].agg(["min", "size"])
    ready = g[g["size"] >= MIN_PATCH].sort_values("min").index
    if len(ready) < 2:
        sys.exit(f"Need two patches with {MIN_PATCH:,} matches each. Page left as it is.")
    return ready[-2], ready[-1]


def build(df, teams, model_dir):
    before, now = two_patches(df)
    y, tables = df["win"].to_numpy(float), {}
    for patch in (before, now):
        sel = (df["patch"] == patch).to_numpy()
        tables[patch] = edges(teams[sel, :5], teams[sel, 5:], y[sel]), y[sel]
    (old, y0), (new, y1) = tables[before], tables[now]
    return {
        "updated": datetime.datetime.now(datetime.timezone.utc).date().isoformat(),
        "patch": now, "old_patch": before, "matches": len(df),
        "accuracy": accuracy(model_dir, df, teams),
        "counters": pairs(old, new, "vs"), "duos": pairs(old, new, "with"),
        "heroes": heroes(new, len(y1)), "sides": sides(y0, y1),
        "experiments": json.loads((ROOT / "reports/experiments.json").read_text(encoding="utf-8")),
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--model", type=Path, required=True, help="Folder of the live model")
    args = ap.parse_args()
    last = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    df, teams = read_matches()
    print(f"{len(df):,} matches: {df['patch'].value_counts().to_dict()}", flush=True)
    if len(df) < last.get("matches", 0):
        sys.exit(f"Fewer matches than the page already shows ({last['matches']:,}). Page left as it is.")
    out = build(df, teams, args.model)
    if {**out, "updated": 0} == {**last, "updated": 0}:
        print("Nothing changed")
        return
    # allow_nan: a broken number must stop the run, not reach the page
    OUT.write_text(json.dumps(out, separators=(",", ":"), allow_nan=False), encoding="utf-8", newline="\n")
    print(f"Wrote {OUT} ({OUT.stat().st_size / 1000:.0f} kB)")


if __name__ == "__main__":
    main()
