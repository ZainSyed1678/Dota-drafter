"""Boundary search and CASE building for scripts/relabel_patches.py (no network, no DB)."""

import sys
from pathlib import Path

scripts_path = Path(__file__).resolve().parent.parent / "scripts"
if str(scripts_path) not in sys.path:
    sys.path.insert(0, str(scripts_path))

import relabel_patches as rp


def probe(match_id):
    return match_id // 10  # fake clock: start time rises with match id


TABLE = [(100, "7.40"), (5_000_000, "7.41"), (8_000_000, "7.42")]  # release times on the fake clock


def test_find_boundary_within_precision():
    b = rp.find_boundary(10_000_000, 100_000_000, 8_000_000, probe)
    assert 80_000_000 <= b <= 80_000_000 + rp.PRECISION


def test_plan_segments_one_boundary():
    segs = rp.plan_segments(60_000_000, 90_000_000, TABLE, probe)
    assert segs[0] == (60_000_000, "7.41")
    assert [name for _, name in segs] == ["7.41", "7.42"]
    assert 80_000_000 <= segs[1][0] <= 80_000_000 + rp.PRECISION


def test_plan_segments_single_patch():
    assert rp.plan_segments(81_000_000, 90_000_000, TABLE, probe) == [(81_000_000, "7.42")]


def test_case_sql():
    expr, params = rp.case_sql([(1, "7.41"), (500, "7.42")])
    assert expr == "CASE WHEN match_id < %s THEN %s ELSE %s END"
    assert params == [500, "7.41", "7.42"]
    assert rp.case_sql([(1, "7.42")]) == ("%s", ["7.42"])
