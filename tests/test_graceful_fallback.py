"""Tests for optional model loading and graceful degradation."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from app.model_loader import store
from app.scoring import predict


def test_ml_model_graceful_fallback_when_none():
    """Verify that when ml_model is None, scoring falls back to heuristic engine."""
    orig_ml = store.ml_model
    try:
        store.ml_model = None
        score = predict(1, [2, 3], [4, 5])
        assert isinstance(score, float)
        assert -1.0 <= score <= 1.0
    finally:
        store.ml_model = orig_ml
