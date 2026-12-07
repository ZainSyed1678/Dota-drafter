"""
Dota 2 Drafter - Partial-Draft (Masked) Training Data Generator
Generates realistic mid-draft states with random hero masking (0-9 revealed heroes)
and explicit mask state indicators.
"""

import sys
from pathlib import Path
from typing import Any, Dict, List

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend" / "app"))
import draft_features as F  # noqa: E402


def generate_masked_draft_sample(
    radiant_team: List[int],
    dire_team: List[int],
    radiant_win: int,
    rng: np.random.RandomState
) -> Dict[str, Any]:
    """
    Sample a partial draft state from a complete 5v5 match.
    Emphasizes realistic mid-draft states (1-4 enemies, 0-4 allies).
    """
    # Distribution over total revealed heroes (0 to 10)
    # Give higher weight to realistic mid-draft states (1 to 8 revealed)
    weights = np.array([0.02, 0.05, 0.10, 0.15, 0.20, 0.18, 0.14, 0.08, 0.05, 0.02, 0.01])
    weights /= weights.sum()
    total_revealed = int(rng.choice(np.arange(11), p=weights))

    # Split total_revealed between radiant and dire
    # e.g., if total_revealed = 5, radiant can have 0..5, dire has the rest bounded by 5
    min_r = max(0, total_revealed - 5)
    max_r = min(5, total_revealed)
    n_r = rng.randint(min_r, max_r + 1)
    n_d = total_revealed - n_r

    # Select random subsets of heroes
    rev_r = list(rng.choice(radiant_team, size=n_r, replace=False)) if n_r > 0 else []
    rev_d = list(rng.choice(dire_team, size=n_d, replace=False)) if n_d > 0 else []

    return {
        "revealed_radiant": rev_r,
        "revealed_dire": rev_d,
        "n_radiant": n_r,
        "n_dire": n_d,
        "total_revealed": total_revealed,
        "radiant_win": radiant_win
    }


def build_masked_feature_vector(
    revealed_radiant: List[int],
    revealed_dire: List[int],
    hero_to_idx: Dict[int, int],
    hero_winrate: Dict[int, float],
    global_prior: float = 0.50
) -> np.ndarray:
    """Partial-draft feature vector; the one definition lives in backend/app/draft_features.py."""
    return F.masked_vector(revealed_radiant, revealed_dire, hero_to_idx, hero_winrate, global_prior)
