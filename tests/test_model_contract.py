"""The loaded model.pkl must accept exactly the feature vector scoring builds.

Regression for 2026-12-06: a 134-feature model was served by code building 130,
every prediction raised inside LightGBM and silently fell back to 0.5.
"""

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

backend_path = Path(__file__).resolve().parent.parent / "backend"
if str(backend_path) not in sys.path:
    sys.path.insert(0, str(backend_path))

from app import scoring
from app.model_loader import feature_layout, store


def _fake_model(n_features):
    return SimpleNamespace(num_feature=lambda: n_features)


def test_layout_detection():
    assert feature_layout(_fake_model(130), 127) == "full"
    assert feature_layout(_fake_model(134), 127) == "masked"
    assert feature_layout(None, 127) is None


def test_mismatched_model_is_rejected():
    with pytest.raises(RuntimeError, match="expects 131 features"):
        feature_layout(_fake_model(131), 127)


def test_loaded_model_predicts_without_fallback(caplog):
    assert store.metadata["status"] == "ready"
    if store.ml_model is None:
        pytest.skip("no model.pkl in this checkout")
    ids = store.sorted_hero_ids
    with caplog.at_level("ERROR"):
        p = scoring.compute_model_win_prob(ids[0], ids[1:4], ids[4:6])
    assert "falling back" not in caplog.text
    assert 0.0 < p < 1.0 and p != 0.5
