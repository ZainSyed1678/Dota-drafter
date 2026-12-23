"""The weekly Findings numbers: what counts as a match, which patches are compared, and the pair edges."""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts import build_findings as B  # noqa: E402


def test_only_clean_5v5_in_time_order():
    good, other = "1,2,3,4,5,6,7,8,9,10", "11,12,13,14,15,16,17,18,19,20"
    df = pd.DataFrame({"match_id": [3, 1, 4, 5, 6], "heroes": [good, other, "1,2,3", good.replace("10", "1"), good.replace("10", "0")]})
    df, teams = B.clean_5v5(df)
    assert df["match_id"].tolist() == [1, 3]
    assert teams[:, 0].tolist() == [11, 1]


def test_a_new_patch_waits_until_it_has_enough_matches(monkeypatch):
    monkeypatch.setattr(B, "MIN_PATCH", 3)
    df = pd.DataFrame({"match_id": range(8), "patch": ["7.9"] * 3 + ["7.10"] * 3 + ["7.11"] * 2})
    assert B.two_patches(df) == ("7.9", "7.10")
    df = pd.concat([df, pd.DataFrame({"match_id": [8], "patch": ["7.11"]})])
    assert B.two_patches(df) == ("7.10", "7.11")
    with pytest.raises(SystemExit):
        B.two_patches(df.head(5))


def test_edges_match_a_plain_count():
    rng = np.random.RandomState(0)
    teams = np.array([rng.permutation(12)[:10] + 1 for _ in range(4000)])
    y = rng.randint(0, 2, 4000).astype(float)
    t = B.edges(teams[:, :5], teams[:, 5:], y)
    a_rad, b_rad = (teams[:, :5] == 3).any(1), (teams[:, :5] == 7).any(1)
    a_dire, b_dire = (teams[:, 5:] == 3).any(1), (teams[:, 5:] == 7).any(1)
    wr = {}
    for h, rad, dire in ((3, a_rad, a_dire), (7, b_rad, b_dire)):
        wr[h] = (y[rad].sum() + (1 - y[dire]).sum()) / (rad.sum() + dire.sum())
        assert t["wr"][h] == pytest.approx(wr[h])
    za, zb = (np.log(w / (1 - w)) for w in (wr[3], wr[7]))
    for kind, first, second, z in (("vs", a_rad & b_dire, a_dire & b_rad, za - zb), ("with", a_rad & b_rad, a_dire & b_dire, za + zb)):
        n = first.sum() + second.sum()
        won = (y[first].sum() + (1 - y[second]).sum()) / n
        assert t[f"{kind}_n"][3, 7] == n
        assert t[kind][3, 7] == pytest.approx(100 * (won - 1 / (1 + np.exp(-z))))
    assert t["vs_n"][7, 3] == t["vs_n"][3, 7]
