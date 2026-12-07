"""GET /model/report (Research page) and the gate's calibration bins."""
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT))

from app.main import app  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

client = TestClient(app)


def test_report_has_gate_without_local_paths():
    with client:
        d = client.get("/model/report").json()
    assert d["version"]
    assert d["data_freshness"]["match_count"] > 0
    assert d["gate"]["passed"] is True
    assert "candidate" not in d["gate"] and "baseline" not in d["gate"]
    assert set(d["gate"]["by_reveal"]) == {str(k) for k in range(1, 11)}


def test_reliability_bins_cover_every_prediction():
    from ml_pipeline.gate import reliability
    rng = np.random.RandomState(0)
    p = rng.uniform(0.3, 0.7, 5000)
    y = (rng.uniform(size=5000) < p).astype(float)
    bins = reliability(y, p)
    assert sum(b["n"] for b in bins) == 5000
    for b in bins:
        assert b["lo"] <= b["predicted"] < b["hi"]
        assert abs(b["observed"] - b["predicted"]) < 0.06
