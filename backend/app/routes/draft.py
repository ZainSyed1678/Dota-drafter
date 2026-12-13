from fastapi import APIRouter, HTTPException, Request, Response

import app.review as review_logic
import app.scoring as scoring
from app.cache import draft_cache
from app.config import settings
from app.hero_knowledge import get_hero_difficulty, get_hero_overview
from app.logger import get_logger
from app.model_loader import store
from app.schemas import DraftRequest, HeroSuggestion, SuggestResponse

router = APIRouter(tags=["draft"])
log = get_logger("dota-api.draft")


@router.post("/suggest", response_model=SuggestResponse)
def suggest(request: Request, req: DraftRequest, response: Response):
    if not store.hero_map:
        raise HTTPException(status_code=503, detail="Model not loaded yet — pkl files missing")

    enemy_ids = scoring.resolve_or_raise(req.enemy, "enemy")
    ally_ids = scoring.resolve_or_raise(req.team, "team")
    ban_ids = scoring.resolve_or_raise(req.bans, "bans")
    selected = set(enemy_ids + ally_ids + ban_ids)

    # Determine role-aware mode and target roles
    is_role_aware = req.role_aware or bool(req.roles_needed)
    if req.roles_needed:
        target_roles = [r.lower().strip() for r in req.roles_needed]
    elif req.role_aware:
        target_roles = scoring.infer_missing_roles(ally_ids)
    else:
        target_roles = []

    side = {"radiant": 1.0, "dire": -1.0}.get(req.side or "", 0.0)

    # Bracket handling
    bracket = req.bracket or "all"
    bracket_note = None
    bracket_fallback = False
    if bracket.lower() != "all":
        bracket_fallback = True
        bracket_note = f"Rank bracket '{bracket}' requested, but separate bracket data is unavailable. Falling back to global matrices."

    # Cache lookup
    cache_key = (
        tuple(sorted(enemy_ids)),
        tuple(sorted(ally_ids)),
        tuple(sorted(ban_ids)),
        tuple(sorted(target_roles)),
        is_role_aware,
        bracket.lower(),
        side,
    )

    cached_res = draft_cache.get(cache_key)
    if cached_res is not None:
        response.headers["X-Cache"] = "HIT"
        return cached_res

    response.headers["X-Cache"] = "MISS"

    scored = []
    engine = settings.PREDICTION_ENGINE

    # Partial-draft models: score every candidate in one model call, keep the parts for breakdowns
    batch = {}
    if engine == "combined" and store.ml_model is not None and store.combiner_weights.get("is_masked"):
        pool = [h for h in store.candidates if h not in selected]
        batch = dict(zip(pool, review_logic.evaluate([(ally_ids + [h], enemy_ids) for h in pool], side)))

    for hero_id in store.candidates:
        if hero_id in selected:
            continue
        if batch:
            h_roles = set(scoring.get_roles(hero_id))
            matches_role = bool(h_roles & set(target_roles)) if is_role_aware else True
            scored.append((hero_id, batch[hero_id]["p"] - 0.5, matches_role))
            continue

        primary_target_role = target_roles[0] if (is_role_aware and target_roles) else None
        score = scoring.predict(hero_id, enemy_ids, ally_ids, engine=engine, target_role=primary_target_role, side=side)
        h_roles = set(scoring.get_roles(hero_id))
        matches_role = bool(h_roles & set(target_roles)) if is_role_aware else True
        scored.append((hero_id, score, matches_role))

    scored.sort(key=lambda x: x[1], reverse=True)

    enemy_names = [store.id_to_name.get(e, str(e)) for e in enemy_ids]
    ally_names = [store.id_to_name.get(a, str(a)) for a in ally_ids]

    suggestion_cache = {}

    # Detect missing roles from ally composition
    missing_roles = scoring.infer_missing_roles(ally_ids) if ally_ids else []
    primary_missing = missing_roles[0] if (len(ally_ids) == 4 and missing_roles) else None

    def get_or_create_suggestion(hero_id: int, score: float, target_role: str = None) -> HeroSuggestion:
        cache_key = (hero_id, target_role)
        if cache_key in suggestion_cache:
            return suggestion_cache[cache_key]
        hero_name = store.id_to_name[hero_id]
        reasons, reason_details, _, hero_samples, one_liner = scoring.build_reasons_and_details(
            hero_id, enemy_ids, enemy_names, ally_ids, ally_names, target_role=target_role
        )
        ci, ci_w, eff_n, top_pos, top_neg = scoring.compute_uncertainty_and_pairings(
            hero_id, score, enemy_ids, enemy_names, ally_ids, ally_names, hero_samples
        )
        sug = HeroSuggestion(
            id=hero_id,
            name=hero_name,
            score=round(score, 4),
            win_probability=round(0.5 + score, 4) if store.combiner_weights.get("is_masked") else None,
            confidence=scoring.tier_for_width(ci_w),  # same interval as credible_interval
            sample_size=hero_samples,
            one_liner=one_liner,
            reasons=reasons,
            reason_details=reason_details,
            roles=scoring.get_roles(hero_id),
            difficulty=get_hero_difficulty(hero_name),
            overview=get_hero_overview(hero_name),
            credible_interval=ci,
            credible_interval_width=ci_w,
            effective_sample_size=eff_n,
            top_positive_pairings=top_pos,
            top_negative_pairings=top_neg,
            breakdown=review_logic.suggestion_breakdown(
                hero_id, batch[hero_id], list(batch.values()), ally_ids, enemy_ids) if batch else None,
        )
        suggestion_cache[cache_key] = sug
        return sug

    # Populate 10 picks per role category
    categories = {}
    for cat in ["all", "carry", "mid", "offlane", "soft_support", "hard_support"]:
        if cat == "all":
            candidates = scored[:10]
            cat_role = primary_missing
        else:
            candidates = [x for x in scored if cat in scoring.get_roles(x[0])][:10]
            cat_role = cat
        categories[cat] = [get_or_create_suggestion(hid, sc, target_role=cat_role) for hid, sc, _ in candidates]

    if is_role_aware and target_roles:
        role_candidates = [x for x in scored if x[2]]
        selected_picks = role_candidates[:10]
        if len(selected_picks) < 10:
            other_candidates = [x for x in scored if not x[2]]
            selected_picks.extend(other_candidates[: 10 - len(selected_picks)])
        picks = [get_or_create_suggestion(hid, sc, target_role=target_roles[0]) for hid, sc, _ in selected_picks]
    else:
        picks = categories["all"]

    result = SuggestResponse(
        picks=picks,
        categories=categories,
        roles_needed=target_roles,
        role_aware=is_role_aware,
        bracket=bracket,
        bracket_fallback=bracket_fallback,
        bracket_note=bracket_note
    )

    # Store in LRU cache
    draft_cache.put(cache_key, result)
    return result
