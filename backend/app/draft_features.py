"""Partial-draft features, shared by training (ml_pipeline/train.py) and serving (scoring.py).

Pure numpy, no app imports, so the trainer can import this file directly and both sides
build exactly the same inputs. "ally" is the team being scored, "enemy" the other one.
"""
import math
from typing import Dict, List, Sequence, Tuple

import numpy as np

Pair = Tuple[int, int]


def masked_vector(
    ally: Sequence[int],
    enemy: Sequence[int],
    hero_to_idx: Dict[int, int],
    hero_winrate: Dict[int, float],
    prior: float = 0.50,
) -> np.ndarray:
    """LightGBM input: +1 ally / -1 enemy per hero, then 7 draft-state values (n_heroes + 7)."""
    vec = np.zeros(len(hero_to_idx) + 7, dtype=np.float32)
    for h in ally:
        if h in hero_to_idx:
            vec[hero_to_idx[h]] = 1.0
    for h in enemy:
        if h in hero_to_idx:
            vec[hero_to_idx[h]] = -1.0
    n_a, n_e = len(ally), len(enemy)
    a_wr = float(np.mean([hero_winrate.get(h, prior) for h in ally])) if n_a else prior
    e_wr = float(np.mean([hero_winrate.get(h, prior) for h in enemy])) if n_e else prior
    vec[-7:] = [n_a / 5.0, n_e / 5.0, (n_a - n_e) / 5.0, (n_a + n_e) / 10.0, a_wr, e_wr, a_wr - e_wr]
    return vec


def components(
    ally: Sequence[int],
    enemy: Sequence[int],
    hero_winrate: Dict[int, float],
    prior: float,
    matchup: Dict[Pair, float],
    synergy: Dict[Pair, float],
    side: float = 0.0,
) -> List[float]:
    """Combiner inputs [matchup, synergy, winrate, progress, side] for the ally team.

    side: +1 ally is radiant, -1 dire, 0 unknown.
    """
    n_a, n_e = len(ally), len(enemy)
    m = 0.0
    if n_a and n_e:
        for a in ally:
            pa = hero_winrate.get(a, prior)
            for e in enemy:
                m += matchup.get((a, e), pa) - pa
        for e in enemy:
            pe = hero_winrate.get(e, prior)
            for a in ally:
                m -= matchup.get((e, a), pe) - pe
        m /= n_a * n_e

    s, pairs = 0.0, 0
    for team, sign in ((ally, 1.0), (enemy, -1.0)):
        for i in range(len(team)):
            for j in range(i + 1, len(team)):
                s += sign * (synergy.get((min(team[i], team[j]), max(team[i], team[j])), 0.50) - 0.50)
                pairs += 1
    s = s / pairs if pairs else 0.0

    a_wr = float(np.mean([hero_winrate.get(h, prior) for h in ally])) if n_a else prior
    e_wr = float(np.mean([hero_winrate.get(h, prior) for h in enemy])) if n_e else prior
    return [m, s, a_wr - e_wr, (n_a + n_e) / 10.0, side]


def logit(p: float) -> float:
    p = min(max(p, 1e-6), 1 - 1e-6)
    return math.log(p / (1 - p))


def combine(weights: Dict[str, float], comps: Sequence[float], p_model: float) -> float:
    """Combiner probability that the ally team wins.

    Models from ml_pipeline/train.py feed the booster as a logit (model_input="logit");
    the older masked model used p - 0.5.
    """
    model_term = logit(p_model) if weights.get("model_input") == "logit" else p_model - 0.5
    z = (weights.get("intercept", 0.0)
         + weights.get("matchup", 0.0) * comps[0]
         + weights.get("synergy", 0.0) * comps[1]
         + weights.get("winrate", 0.0) * comps[2]
         + weights.get("progress", 0.0) * comps[3]
         + weights.get("side", 0.0) * comps[4]
         + weights.get("model", 0.0) * model_term)
    return 1.0 / (1.0 + math.exp(-z))
