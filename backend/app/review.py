"""Draft review and data-backed pick explanations.

Every number here comes from the loaded partial-draft model and its matchup / synergy
tables; nothing is templated prose. The only written text is the hand-written counter
note from hero_knowledge.SPECIFIC_COUNTERS, shown when one exists for the exact pair.
"""
from typing import Dict, List, Optional, Sequence

import numpy as np

from app import draft_features as F
from app.hero_knowledge import SPECIFIC_COUNTERS
from app.model_loader import store

FACTORS = ("matchups", "synergy", "hero", "draft")  # how a pick's edge splits up


def _require_model():
    w = store.combiner_weights
    if store.ml_model is None or not w.get("is_masked"):
        raise RuntimeError("draft review needs a partial-draft model")


def _z(comps: Sequence[float], p_model: float) -> Dict[str, float]:
    """Logit contribution of each factor (the combiner is linear in these)."""
    w = store.combiner_weights
    model_term = F.logit(p_model) if w.get("model_input") == "logit" else p_model - 0.5
    return {
        "matchups": w.get("matchup", 0.0) * comps[0],
        "synergy": w.get("synergy", 0.0) * comps[1],
        "hero": w.get("winrate", 0.0) * comps[2],
        "draft": w.get("model", 0.0) * model_term,
        "base": w.get("intercept", 0.0) + w.get("progress", 0.0) * comps[3] + w.get("side", 0.0) * comps[4],
    }


def evaluate(teams: List[tuple], side: float) -> List[Dict[str, float]]:
    """For each (ally, enemy) pair: win probability for ally plus the logit parts. One model call."""
    _require_model()
    X = np.stack([F.masked_vector(a, e, store.hero_to_idx, store.hero_winrate, store.prior) for a, e in teams])
    p_model = store.ml_model.predict(X)
    out = []
    for (a, e), p in zip(teams, p_model):
        comps = F.components(a, e, store.hero_winrate, store.prior, store.matchup_matrix, store.synergy_matrix, side)
        parts = _z(comps, float(p))
        z = sum(parts.values())
        out.append({**parts, "p": 1.0 / (1.0 + np.exp(-z))})
    return out


def _pct(x: float) -> float:
    return round(100.0 * x, 1)


def evidence(hero: int, ally: Sequence[int], enemy: Sequence[int]) -> Dict[str, list]:
    """Pair-level facts behind a hero in this draft: how it does against each enemy and with each ally."""
    name = store.id_to_name.get(hero, str(hero))
    vs = []
    for e in enemy:
        wr = store.matchup_matrix.get((hero, e))
        if wr is None:
            continue
        base = store.hero_winrate.get(hero, store.prior)
        note = SPECIFIC_COUNTERS.get((name, store.id_to_name.get(e, "")))
        vs.append({
            "hero": e,
            "winrate": round(wr, 4),
            "edge": _pct(wr - base),  # vs this hero's usual winrate, in percentage points
            "games": int(store.matchup_samples.get((hero, e), 0)),
            "note": (note.get("one_liner") or note["how_and_why"]) if note else None,
        })
    with_ = []
    for a in ally:
        pair = (min(hero, a), max(hero, a))
        wr = store.synergy_matrix.get(pair)
        if wr is None:
            continue
        apart = (store.hero_winrate.get(hero, store.prior) + store.hero_winrate.get(a, store.prior)) / 2
        with_.append({"hero": a, "winrate": round(wr, 4), "edge": _pct(wr - apart),  # together vs apart
                      "games": int(store.synergy_samples.get(pair, 0))})
    vs.sort(key=lambda r: r["edge"], reverse=True)
    with_.sort(key=lambda r: r["edge"], reverse=True)
    return {"vs_enemies": vs, "with_allies": with_,
            "hero_winrate": round(store.hero_winrate.get(hero, store.prior), 4)}


def explain(hero: int, mine: Dict[str, float], ref: Dict[str, float], ally, enemy) -> Dict:
    """Why `mine` beats (or trails) `ref`: the win-chance gap split across the four factors.

    The combiner is linear in logit space, so each factor's share of the logit gap is exact;
    shares are scaled to the probability gap so they add up to it.
    """
    gap_p = mine["p"] - ref["p"]
    gap_z = sum(mine[f] - ref[f] for f in FACTORS)
    shares = {f: (mine[f] - ref[f]) / gap_z * gap_p if abs(gap_z) > 1e-9 else 0.0 for f in FACTORS}
    ev = evidence(hero, ally, enemy)
    top = max(FACTORS, key=lambda f: shares[f] if gap_p >= 0 else -shares[f])
    return {
        "gain": _pct(gap_p),
        "factors": {f: _pct(v) for f, v in shares.items()},
        "summary": _summary(top, gap_p, ev) if hero in store.candidates
        else "Too little match data for this hero yet, so it counts as about average.",
        **ev,
    }


def _summary(top: str, gap_p: float, ev: Dict) -> str:
    name = store.id_to_name.get
    if top == "matchups":
        rows = ev["vs_enemies"] if gap_p >= 0 else list(reversed(ev["vs_enemies"]))
        names = [name(r["hero"], "?") for r in rows[:2]]
        verb = "beats" if gap_p >= 0 else "struggles against"
        return f"Mostly matchups: {verb} {' and '.join(names)}." if names else "Mostly matchups."
    if top == "synergy":
        rows = ev["with_allies"] if gap_p >= 0 else list(reversed(ev["with_allies"]))
        names = [name(r["hero"], "?") for r in rows[:2]]
        word = "fits with" if gap_p >= 0 else "fits poorly with"
        return f"Mostly synergy: {word} {' and '.join(names)}." if names else "Mostly synergy."
    if top == "hero":
        return f"Mostly the hero itself: {_pct(ev['hero_winrate'])}% winrate on this patch."
    best = max(ev["vs_enemies"] + ev["with_allies"], key=lambda r: r["edge"] * (1 if gap_p >= 0 else -1), default=None)
    if best is None:
        return "Mostly the model's read of the whole draft."
    rel = "vs" if best in ev["vs_enemies"] else "with"
    return (f"Mostly the model's read of the whole draft; strongest pairing: {rel} {name(best['hero'], '?')} "
            f"({best['edge']:+.1f} pts, {best['games']:,} games).")


def review(picks: List[Dict], bans: Sequence[int], side: str, n_alternatives: int = 3) -> Dict:
    """Win chance for `side` after each pick, and the best alternatives at that side's turns.

    picks: [{"hero": id, "team": "radiant" | "dire"}] in pick order.
    """
    _require_model()
    s = 1.0 if side == "radiant" else -1.0
    ours, theirs, steps = [], [], []
    taken = set(bans)
    before = evaluate([([], [])], s)[0]
    for i, pk in enumerate(picks):
        hero, is_ours = pk["hero"], pk["team"] == side
        if is_ours:
            pool = [h for h in store.candidates if h not in taken and h != hero]
            results = evaluate([(ours + [h], theirs) for h in [hero] + pool], s)
            actual, others = results[0], list(zip(pool, results[1:]))
            others.sort(key=lambda t: t[1]["p"], reverse=True)
            # The model's top choices other than the pick; when the pick was itself near the top,
            # some of these trail it and show a negative gain
            alternatives = [
                {"hero": h, "win_prob": round(float(r["p"]), 4), **explain(h, r, actual, ours, theirs)}
                for h, r in others[:n_alternatives]
            ]
            # no rank for a hero the model has too few games on
            rank = 1 + sum(1 for _, r in others if r["p"] > actual["p"]) if hero in store.candidates else None
            why = explain(hero, actual, before, ours, theirs)
            ours = ours + [hero]
        else:
            theirs = theirs + [hero]
            actual = evaluate([(ours, theirs)], s)[0]
            alternatives, rank = [], None
            why = None
        taken.add(hero)
        steps.append({
            "order": i, "hero": hero, "team": pk["team"], "ours": is_ours,
            "win_prob_before": round(float(before["p"]), 4),
            "win_prob_after": round(float(actual["p"]), 4),
            "swing": _pct(actual["p"] - before["p"]),
            "rank": rank,  # 1 = the model's top choice at that turn
            "pool_size": len(pool) + 1 if is_ours else None,
            "why": why,
            "alternatives": alternatives,
        })
        before = actual
    biggest = max(range(len(steps)), key=lambda j: abs(steps[j]["swing"])) if steps else None
    return {
        "side": side,
        "steps": steps,
        "start_win_prob": round(float(evaluate([([], [])], s)[0]["p"]), 4),
        "final_win_prob": round(float(before["p"]), 4),
        "biggest_swing": biggest,
        "model_version": store.metadata.get("version"),
    }


def suggestion_breakdown(hero: int, mine: Dict[str, float], field: List[Dict[str, float]],
                         ally: Sequence[int], enemy: Sequence[int]) -> Optional[Dict]:
    """Drafter cards: explain a candidate against the average candidate in the same spot."""
    if not field:
        return None
    avg = {k: float(np.mean([r[k] for r in field])) for k in (*FACTORS, "base", "p")}
    return explain(hero, mine, avg, ally, enemy)
