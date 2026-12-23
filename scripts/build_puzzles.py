"""Drafts for the "Beat the model" page, written to frontend/src/puzzles.json.

Takes matches at random from the release-test holdout (never used in training), Ancient rank and up. The only
other conditions are technical: OpenDota has all ten picks in order, and the model knows the hero that was picked.
Nothing looks at whether the model called the match right, so its record in the game is an honest one.

Each puzzle stops before one team's last pick (9th or 10th of the draft) and carries the model's win chance for
every hero that could have been picked there, so the page needs no server.

    python scripts/build_puzzles.py --n 20
"""
import argparse
import csv
import json
import random
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from app import review as R  # noqa: E402
from app.model_loader import store  # noqa: E402

MIN_RANK = 60  # Ancient


def read_draft(m):
    """Same rule as readDraft in frontend/src/opendota.js: a hero both teams picked at once is void and dropped."""
    pb = sorted(m.get("picks_bans") or [], key=lambda x: x["order"])
    picks = [x for x in pb if x["is_pick"]]
    if len(picks) > 10:
        played = {p["hero_id"] for p in m["players"]}
        picks = [x for x in picks if x["hero_id"] in played]
    kept = {id(x) for x in picks}
    return ([(x["hero_id"], "radiant" if x["team"] == 0 else "dire") for x in picks],
            [x["hero_id"] for x in pb if id(x) not in kept])


def pairings(hero, ours, theirs):
    """The two strongest counted pairings: [0 vs / 1 with, other hero, edge in points]."""
    ev = R.evidence(hero, ours, theirs)
    rows = [[0, r["hero"], r["edge"]] for r in ev["vs_enemies"]] + [[1, r["hero"], r["edge"]] for r in ev["with_allies"]]
    return sorted(rows, key=lambda r: -abs(r[2]))[:2]


def puzzle(m, rank, at):
    picks, bans = read_draft(m)
    if len(picks) != 10 or sum(t == "radiant" for _, t in picks) != 5 or m.get("radiant_win") is None:
        return None
    if picks[8][1] == picks[9][1]:
        at = 9  # one team had both of the final picks
    hero, side = picks[at]
    if hero not in store.candidates:
        return None
    s = 1.0 if side == "radiant" else -1.0
    ours = [h for h, t in picks[:at] if t == side]
    theirs = [h for h, t in picks[:at] if t != side]
    gone = set(ours + theirs + bans) - {hero}
    pool = [h for h in store.candidates if h not in gone]
    scored = sorted(zip(pool, R.evaluate([(ours + [h], theirs) for h in pool], s)), key=lambda x: -x[1]["p"])
    full = R.evaluate([(ours + [hero], [h for h, t in picks if t != side])], s)[0]["p"]
    return {
        "id": str(m["match_id"]), "side": side, "at": at, "rank": rank, "duration": m["duration"],
        "radiantWin": m["radiant_win"], "picks": picks, "bans": [b for b in bans if b != hero],
        "final": round(float(full), 4),  # the model's win chance for `side` once all ten are picked
        "pool": [[h, round(float(r["p"]), 4), pairings(h, ours, theirs)] for h, r in scored],
    }


def fetch(match_id):
    try:
        res = requests.get(f"https://api.opendota.com/api/matches/{match_id}", timeout=20)
        res.raise_for_status()
        return res.json()
    except requests.RequestException as e:
        print(match_id, e, flush=True)
        return None


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--n", type=int, default=20)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--holdout", default=str(ROOT / "data/holdout_7.42.csv"))
    args = ap.parse_args()
    rng = random.Random(args.seed)
    rows = [r for r in csv.DictReader(open(args.holdout, encoding="utf-8")) if int(float(r["avg_rank_tier"] or 0)) >= MIN_RANK]
    rng.shuffle(rows)
    out = []
    # downloads overlap, but start 1.2 s apart to stay under OpenDota's 60 a minute; order does not depend on speed
    with ThreadPoolExecutor(6) as ex:
        while len(out) < args.n and rows:
            batch, rows = rows[:args.n - len(out) + 2], rows[args.n - len(out) + 2:]
            jobs = []
            for r in batch:
                jobs.append(ex.submit(fetch, r["match_id"]))
                time.sleep(1.2)
            if not any(job.result() for job in jobs):
                sys.exit("OpenDota refused every request; stopping.")
            for r, job in zip(batch, jobs):
                m = job.result()
                p = m and puzzle(m, int(float(r["avg_rank_tier"])), rng.choice([8, 9]))
                if p and len(out) < args.n:
                    out.append(p)
    data = {"model": store.metadata.get("version"), "puzzles": out}
    (ROOT / "frontend/src/puzzles.json").write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8", newline="\n")
    right = sum((p["final"] > 0.5) == (p["radiantWin"] == (p["side"] == "radiant")) for p in out)
    print(f"Wrote {len(out)} puzzles; the model called {right} of them right")


if __name__ == "__main__":
    main()
