"""Collect clean ranked All Pick matches into a local CSV, for evaluation only (no database writes).

Uses the collector's own filter (patch_aware_collector.clean_match), so the rows match what
the production collector stores. Newest matches first, so they are later than anything the
training data holds.

    python scripts/collect_holdout.py --calls 400 --out data/holdout_7.42.csv
"""
import argparse
import csv
import time
from pathlib import Path

from patch_aware_collector import API_DELAY, clean_match, fetch_patch_table, fetch_public_matches

COLUMNS = ["match_id", "radiant_win", "radiant_team", "dire_team", "patch_version", "patch_true",
           "start_time", "duration", "game_mode", "lobby_type", "avg_rank_tier"]


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--calls", type=int, default=400)
    parser.add_argument("--out", default="data/holdout_7.42.csv")
    args = parser.parse_args()

    table = fetch_patch_table()
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    rows, last_id = {}, None
    for call in range(args.calls):
        batch = fetch_public_matches(last_match_id=last_id)
        if batch is None:  # quota exhausted
            break
        if batch:
            last_id = min(m["match_id"] for m in batch)
            for m in batch:
                row = clean_match(m, table)
                if row:
                    rows[row[0]] = row
        if call % 25 == 0:
            print(f"call {call}: {len(rows)} clean matches", flush=True)
        time.sleep(API_DELAY)

    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(COLUMNS)
        w.writerows(sorted(rows.values()))
    print(f"Wrote {len(rows)} clean matches to {out}")


if __name__ == "__main__":
    main()
