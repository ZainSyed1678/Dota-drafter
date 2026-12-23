"""Train the partial-draft model on every match in PostgreSQL, then gate it.

The newest clean current-patch matches (ranked All Pick, >= 15 min) are held out of training
and used by ml_pipeline/gate.py to compare the new model with --baseline (the live model).
Returns "passed" (publish it), "kept" (trained fine but not clearly better: the live model stays)
or "failed" (training or the gate could not run). Only "passed" is published.

    python scripts/train_from_psql.py --patch 7.42 --version v2026.12.07 --baseline /tmp/baseline
"""
import argparse
import datetime
import json
import os
import sys
from pathlib import Path

import pandas as pd
import psycopg2

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from ml_pipeline.gate import print_report, run_gate  # noqa: E402
from ml_pipeline.train import train  # noqa: E402

MIN_HOLDOUT = 1000
MAX_HOLDOUT = 5000

QUERY = """
    SELECT match_id, radiant_win, radiant_team, dire_team,
           COALESCE(patch_true, patch_version) AS patch,  -- patch_true: scripts/relabel_patches.py
           (lobby_type = 7 AND game_mode = 22 AND duration >= 900) AS clean
    FROM matches ORDER BY match_id
"""


def split_holdout(df: pd.DataFrame, patch: str):
    """(training rows, holdout rows): holdout = newest clean matches on patch; training = older rows."""
    clean = df[df["clean"].eq(True) & (df["patch"] == patch)]
    n = min(MAX_HOLDOUT, len(clean) // 5)
    if n < MIN_HOLDOUT:
        return df, None
    holdout = clean.tail(n)
    return df[df["match_id"] < holdout["match_id"].min()], holdout


PASSED, KEPT, FAILED = "passed", "kept", "failed"


def train_from_postgres(patch: str, version: str = None, baseline: str = None) -> str:
    version = version or datetime.datetime.now().strftime("v%Y.%m.%d")
    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        print("DATABASE_URL is not set")
        return FAILED
    with psycopg2.connect(db_url, connect_timeout=15) as conn:
        df = pd.read_sql(QUERY, conn)
    print(f"{len(df):,} matches in PostgreSQL; by patch: {df['patch'].value_counts().to_dict()}")

    train_df, holdout = split_holdout(df, patch)
    if baseline and holdout is None:
        print(f"Gate cannot run: need {MIN_HOLDOUT * 5} clean {patch} matches for a {MIN_HOLDOUT}-match holdout")
        return FAILED

    data_dir = ROOT / "data"
    data_dir.mkdir(exist_ok=True)
    train_path = data_dir / f"train_{version}.parquet"
    train_df.drop(columns="clean").to_parquet(train_path)
    out = train(str(train_path), patch, version, ROOT / "backend" / "model")
    train_path.unlink()

    if not baseline:
        print("No --baseline given: gate skipped")
        return PASSED
    holdout_path = data_dir / f"holdout_{version}.parquet"
    holdout.drop(columns="clean").to_parquet(holdout_path)
    report = run_gate(out, Path(baseline), str(holdout_path))
    holdout_path.unlink()
    print_report(report)
    with open(out / "gate.json", "w") as f:
        json.dump(report, f, indent=2)
    return PASSED if report["passed"] else KEPT


def main():
    parser = argparse.ArgumentParser(description="Train from PostgreSQL and gate against a baseline model")
    parser.add_argument("--patch", required=True, help="Current patch, e.g. 7.42")
    parser.add_argument("--version", default=None)
    parser.add_argument("--baseline", default=None, help="Model folder to beat (the live release)")
    args = parser.parse_args()
    if train_from_postgres(args.patch, args.version, args.baseline) == FAILED:
        sys.exit(1)


if __name__ == "__main__":
    main()
