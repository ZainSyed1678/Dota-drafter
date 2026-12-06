import argparse
import bisect
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Optional, Tuple

import psycopg2
import requests
from prometheus_client import Counter, start_http_server
from psycopg2.extras import execute_values

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

scripts_dir = Path(__file__).resolve().parent
if str(scripts_dir) not in sys.path:
    sys.path.insert(0, str(scripts_dir))
import lifecycle_manager

BATCH_SIZE = 100
API_DELAY = 1.1  # 1.1s delay ensures ~54 req/min, safely below OpenDota 60 req/min limit
PATCHES_URL = "https://api.opendota.com/api/constants/patch"
RANKED_LOBBY = 7        # OpenDota lobby_type: ranked matchmaking
RANKED_ALL_PICK = 22    # OpenDota game_mode: all pick (ranked)
MIN_DURATION_S = 15 * 60

PatchTable = List[Tuple[int, str]]  # (unix start time, patch name), ascending

# Prometheus Metrics
MATCHES_COLLECTED = Counter('dota_matches_collected_total', 'Total matches collected', ['patch'])
API_REQUESTS = Counter('dota_opendota_requests_total', 'Total OpenDota API requests made')
API_ERRORS = Counter('dota_api_errors_total', 'Total API errors encountered')
RATE_LIMITS = Counter('dota_rate_limits_total', 'Total rate limits hit')
VALIDATION_FAILURES = Counter('dota_validation_failures_total', 'Total matches rejected due to bad data')


def init_tables(conn):
    with conn.cursor() as cur:
        # Nullable columns: older rows stay NULL, adding them is metadata-only in Postgres
        cur.execute("""
            ALTER TABLE matches
                ADD COLUMN IF NOT EXISTS patch_version VARCHAR(50),
                ADD COLUMN IF NOT EXISTS patch_true VARCHAR(50),
                ADD COLUMN IF NOT EXISTS start_time TIMESTAMPTZ,
                ADD COLUMN IF NOT EXISTS duration INT,
                ADD COLUMN IF NOT EXISTS game_mode SMALLINT,
                ADD COLUMN IF NOT EXISTS lobby_type SMALLINT,
                ADD COLUMN IF NOT EXISTS avg_rank_tier SMALLINT;
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS collection_runs (
                id SERIAL PRIMARY KEY,
                patch_version VARCHAR(50) REFERENCES patches(patch_version),
                start_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                end_time TIMESTAMP,
                matches_fetched INT DEFAULT 0,
                matches_inserted INT DEFAULT 0,
                status VARCHAR(50)
            );
        """)
    conn.commit()


def fetch_patch_table() -> PatchTable:
    """Patch release dates from OpenDota. Raises instead of guessing a patch."""
    resp = requests.get(PATCHES_URL, timeout=10)
    resp.raise_for_status()
    table = sorted(
        (int(datetime.fromisoformat(p["date"].replace("Z", "+00:00")).timestamp()), p["name"])
        for p in resp.json()
    )
    if not table:
        raise RuntimeError("OpenDota returned an empty patch list")
    return table


def patch_for(start_time: int, table: PatchTable) -> str:
    """Name of the patch live at start_time (unix seconds)."""
    i = bisect.bisect_right([t for t, _ in table], start_time) - 1
    if i < 0:
        raise ValueError(f"start_time {start_time} is before the first known patch")
    return table[i][1]


def resolve_current_patch(patch_arg: str = "auto", table: Optional[PatchTable] = None) -> str:
    """Explicit patch name, or the latest patch from OpenDota for 'auto'. Never falls back."""
    if patch_arg and patch_arg.lower() != "auto":
        return patch_arg
    latest = (table or fetch_patch_table())[-1][1]
    print(f"Latest Dota 2 patch from OpenDota: {latest}")
    return latest


def _team(raw) -> List[int]:
    return [int(x) for x in raw.split(",")] if isinstance(raw, str) else [int(x) for x in raw or []]


def clean_match(match: dict, table: PatchTable) -> Optional[tuple]:
    """Row for the matches table, or None if the match is not a complete ranked All Pick game."""
    if match.get("lobby_type") != RANKED_LOBBY or match.get("game_mode") != RANKED_ALL_PICK:
        return None
    duration = match.get("duration") or 0
    if duration < MIN_DURATION_S or match.get("radiant_win") is None or not match.get("start_time"):
        return None
    radiant, dire = _team(match.get("radiant_team")), _team(match.get("dire_team"))
    heroes = set(radiant) | set(dire)
    if len(radiant) != 5 or len(dire) != 5 or len(heroes) != 10 or 0 in heroes:
        return None
    patch = patch_for(match["start_time"], table)
    return (
        match["match_id"],
        bool(match["radiant_win"]),
        ",".join(map(str, radiant)),
        ",".join(map(str, dire)),
        patch,  # patch_version
        patch,  # patch_true
        datetime.fromtimestamp(match["start_time"], tz=timezone.utc),
        duration,
        match["game_mode"],
        match["lobby_type"],
        match.get("avg_rank_tier"),
    )


INSERT_SQL = (
    "INSERT INTO matches (match_id, radiant_win, radiant_team, dire_team, patch_version, patch_true,"
    " start_time, duration, game_mode, lobby_type, avg_rank_tier) VALUES %s ON CONFLICT (match_id) DO NOTHING"
)


def fetch_public_matches(last_match_id=None, api_key=None, retry_count=0):
    """
    Fetch public matches from OpenDota.
    Returns:
        list of matches,
        or None if API quota is exhausted (HTTP 429 after retries).
    """
    url = "https://api.opendota.com/api/publicMatches"
    params = {}  # all ranks, newest first; avg_rank_tier is stored per match
    if last_match_id:
        params['less_than_match_id'] = last_match_id
    if api_key:
        params['api_key'] = api_key

    try:
        API_REQUESTS.inc()
        response = requests.get(url, params=params, timeout=12)
        if response.status_code == 429:
            RATE_LIMITS.inc()
            if retry_count < 2:
                print("Rate limit encountered. Waiting 30s before retry...")
                time.sleep(30)
                return fetch_public_matches(last_match_id, api_key=api_key, retry_count=retry_count + 1)
            else:
                print("OpenDota API daily/monthly quota exhausted (HTTP 429).")
                return None  # Signal quota exhaustion
        response.raise_for_status()
        return response.json()
    except Exception as e:
        API_ERRORS.inc()
        print(f"Error fetching matches: {e}")
        return []


def main():
    parser = argparse.ArgumentParser(description="Patch-Aware Match Collector for Dota 2")
    parser.add_argument("--patch", type=str, default="auto",
                        help="Patch name for this run's bookkeeping (default: auto = latest from OpenDota). "
                             "Each match is labelled from its own start_time regardless.")
    parser.add_argument("--target", type=int, default=50000, help="Number of valid matches to collect")
    parser.add_argument("--max-calls", type=int, default=1500, help="Maximum API calls per collection run")
    parser.add_argument("--exhaust-api", action="store_true", help="Continue collecting until daily API quota is exhausted")
    parser.add_argument("--metrics-port", type=int, default=8002)
    args = parser.parse_args()

    patch_table = fetch_patch_table()
    patch = resolve_current_patch(args.patch, patch_table)
    api_key = os.environ.get("OPENDOTA_API_KEY")

    print(f"Starting collector for patch {patch} (target={args.target}, max_calls={args.max_calls}, exhaust={args.exhaust_api})...")
    try:
        start_http_server(args.metrics_port)
    except Exception as e:
        print(f"Could not start metrics on {args.metrics_port} ({e})")

    lifecycle_manager.init_lifecycle_db()

    db_url = os.environ.get("DATABASE_URL", "postgresql://dotauser:dotapassword@localhost:5432/dotadb")
    conn = psycopg2.connect(db_url, connect_timeout=15)
    init_tables(conn)

    # 1. Patch Association & Lifecycle Update
    lifecycle_manager.detect_patch(patch)
    lifecycle_manager.transition_state(patch, "COLLECTION_ACTIVE")

    # 2. Collection Run tracking
    run_id = None
    with conn.cursor() as cur:
        cur.execute("""
            INSERT INTO collection_runs (patch_version, status)
            VALUES (%s, %s) RETURNING id
        """, (patch, "RUNNING"))
        run_id = cur.fetchone()[0]
    conn.commit()

    matches_collected = 0
    total_fetched = 0
    calls_made = 0
    last_id = None
    api_exhausted = False
    consecutive_empty = 0

    try:
        while calls_made < args.max_calls:
            if not args.exhaust_api and matches_collected >= args.target:
                print(f"Target match count ({args.target}) reached.")
                break

            calls_made += 1
            batch = fetch_public_matches(last_match_id=last_id, api_key=api_key)

            if batch is None:
                # Quota exhausted
                api_exhausted = True
                print("OpenDota daily/monthly API quota reached. Concluding collection cleanly.")
                break

            if not batch:
                consecutive_empty += 1
                if consecutive_empty >= 5:
                    print("Received 5 consecutive empty batches from OpenDota. Ending collection run.")
                    break
                print("Empty batch returned, pausing 5s...")
                time.sleep(5)
                continue

            consecutive_empty = 0
            total_fetched += len(batch)
            processed_batch = []

            for match in batch:
                row = clean_match(match, patch_table)
                if row is None:
                    VALIDATION_FAILURES.inc()
                    continue
                processed_batch.append(row)

            if processed_batch:
                with conn.cursor() as cur:
                    execute_values(cur, INSERT_SQL, processed_batch)
                    inserted_now = cur.rowcount

                conn.commit()

                MATCHES_COLLECTED.labels(patch=patch).inc(inserted_now)
                matches_collected += inserted_now

                with conn.cursor() as cur:
                    cur.execute("""
                        UPDATE collection_runs
                        SET matches_fetched = %s, matches_inserted = %s
                        WHERE id = %s
                    """, (total_fetched, matches_collected, run_id))
                conn.commit()

            last_id = min(m['match_id'] for m in batch)
            if calls_made % 10 == 0 or calls_made == 1:
                print(f"Call {calls_made}/{args.max_calls} | Saved {matches_collected} new matches for patch {patch} | Total fetched: {total_fetched} | Last ID: {last_id}")

            time.sleep(API_DELAY)

        # Finalize run status
        final_status = "EXHAUSTED" if api_exhausted else "SUCCESS"
        with conn.cursor() as cur:
            cur.execute("UPDATE collection_runs SET status = %s, end_time = CURRENT_TIMESTAMP WHERE id = %s", (final_status, run_id))
        conn.commit()

        print(f"Collection complete ({final_status})! Fetched {total_fetched} raw matches across {calls_made} calls. Inserted {matches_collected} new matches for patch {patch}.")

        # 4. Lifecycle state update
        with conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) FROM matches WHERE patch_version = %s", (patch,))
            total_patch_matches = cur.fetchone()[0]

        is_ready = total_patch_matches >= 1000
        lifecycle_manager.register_dataset(patch, "v1", total_patch_matches, is_ready=is_ready)
        if is_ready:
            lifecycle_manager.transition_state(patch, "DATA_READINESS_CHECK")

    except Exception as e:
        print(f"CRITICAL ERROR during collection: {e}")
        with conn.cursor() as cur:
            cur.execute("UPDATE collection_runs SET status = 'FAILED', end_time = CURRENT_TIMESTAMP WHERE id = %s", (run_id,))
        conn.commit()
        raise  # non-zero exit so the pipeline sees the failure
    finally:
        conn.close()


if __name__ == "__main__":
    main()
