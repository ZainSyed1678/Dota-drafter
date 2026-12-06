"""Fill matches.patch_true for rows collected before per-match labelling existed.

Old rows have no start_time, but match IDs rise with time, so each patch release
maps to one match-ID boundary. Boundaries are found by binary search on
OpenDota's publicMatches (start time of the newest match below an ID).
patch_version is never touched.

Dry run (default) prints the plan; --apply writes it:
    python scripts/relabel_patches.py [--apply]
"""

import argparse
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, List, Tuple

import psycopg2
import requests

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

scripts_dir = Path(__file__).resolve().parent
if str(scripts_dir) not in sys.path:
    sys.path.insert(0, str(scripts_dir))
from patch_aware_collector import fetch_patch_table, patch_for

PUBLIC_MATCHES_URL = "https://api.opendota.com/api/publicMatches"
PRECISION = 1000  # stop when the boundary is known to within this many match IDs


def start_time_at(match_id: int) -> int:
    """Start time (unix) of the newest public match with id <= match_id."""
    time.sleep(1.1)  # OpenDota free tier: 60 req/min
    resp = requests.get(PUBLIC_MATCHES_URL, params={"less_than_match_id": match_id + 1}, timeout=15)
    resp.raise_for_status()
    batch = resp.json()
    if not batch:
        raise RuntimeError(f"OpenDota returned no matches below {match_id}")
    return max(batch, key=lambda m: m["match_id"])["start_time"]


def find_boundary(lo: int, hi: int, release_ts: int, probe: Callable[[int], int] = start_time_at) -> int:
    """Smallest match ID in (lo, hi] whose start time is >= release_ts (to within PRECISION)."""
    while hi - lo > PRECISION:
        mid = (lo + hi) // 2
        if probe(mid) >= release_ts:
            hi = mid
        else:
            lo = mid
    return hi


def plan_segments(min_id: int, max_id: int, table, probe: Callable[[int], int] = start_time_at) -> List[Tuple[int, str]]:
    """[(first match id, patch)] covering min_id..max_id, ascending."""
    first_ts, last_ts = probe(min_id), probe(max_id)
    segments = [(min_id, patch_for(first_ts, table))]
    for release_ts, name in table:
        if first_ts < release_ts <= last_ts:
            segments.append((find_boundary(min_id, max_id, release_ts, probe), name))
    return segments


def case_sql(segments: List[Tuple[int, str]]) -> Tuple[str, list]:
    """CASE expression mapping match_id to patch, with its parameters."""
    if len(segments) == 1:
        return "%s", [segments[0][1]]
    whens, params = [], []
    for (start, name), nxt in zip(segments, segments[1:] + [None]):
        if nxt is None:
            whens.append("ELSE %s")
            params.append(name)
        else:
            whens.append("WHEN match_id < %s THEN %s")
            params += [nxt[0], name]
    return "CASE " + " ".join(whens) + " END", params


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="Write patch_true (default: dry run)")
    args = parser.parse_args()

    conn = psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=15)
    with conn.cursor() as cur:
        cur.execute("SELECT min(match_id), max(match_id), count(*) FROM matches WHERE patch_true IS NULL")
        min_id, max_id, n = cur.fetchone()
    if not n:
        print("No rows without patch_true; nothing to do.")
        return

    segments = plan_segments(min_id, max_id, fetch_patch_table())
    for (start, name), nxt in zip(segments, segments[1:] + [None]):
        end = nxt[0] - 1 if nxt else max_id
        print(f"  {name}: match_id {start} .. {end}")

    expr, params = case_sql(segments)
    with conn.cursor() as cur:
        cur.execute(f"SELECT {expr} AS p, count(*) FROM matches WHERE patch_true IS NULL GROUP BY p ORDER BY p", params)
        for name, count in cur.fetchall():
            print(f"  {name}: {count:,} rows")

    if not args.apply:
        print(f"Dry run: {n:,} rows would be labelled. Re-run with --apply to write.")
        return

    with conn.cursor() as cur:
        cur.execute(f"UPDATE matches SET patch_true = {expr} WHERE patch_true IS NULL", params)
        print(f"Labelled {cur.rowcount:,} rows at {datetime.now(timezone.utc).isoformat()}")
    conn.commit()
    conn.close()


if __name__ == "__main__":
    main()
