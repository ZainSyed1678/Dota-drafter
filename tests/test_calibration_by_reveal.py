"""The shipped default model's gate report (ml_pipeline/gate.py) must show a passing, calibrated model."""

import json
from pathlib import Path

GATE = Path(__file__).resolve().parent.parent / "backend" / "model" / "v2026.12.07" / "gate.json"


def test_default_model_passed_the_gate():
    report = json.loads(GATE.read_text())
    assert report["passed"]
    mid = report["mid_draft"]
    assert mid["diff_ci95"][1] < 0
    assert mid["candidate"]["ece"] <= 0.03


def test_calibrated_at_every_reveal_depth_and_better_with_more_heroes():
    by_reveal = json.loads(GATE.read_text())["by_reveal"]
    for k, m in by_reveal.items():
        assert m["candidate"]["ece"] < 0.05, f"{k} revealed: ECE {m['candidate']['ece']}"
    assert by_reveal["10"]["candidate"]["log_loss"] < by_reveal["1"]["candidate"]["log_loss"]
