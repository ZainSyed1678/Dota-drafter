from typing import List, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, model_validator

from app import review as review_logic
from app.model_loader import store

router = APIRouter(tags=["review"])


class Pick(BaseModel):
    hero: int
    team: Literal["radiant", "dire"]


class ReviewRequest(BaseModel):
    picks: List[Pick] = Field(..., min_length=1, max_length=10, description="Picks in draft order")
    bans: List[int] = Field(default_factory=list, max_length=24)
    side: Literal["radiant", "dire"] = Field(..., description="The team being reviewed")
    alternatives: int = Field(default=3, ge=1, le=5)

    @model_validator(mode="after")
    def check_draft(self):
        heroes = [p.hero for p in self.picks]
        unknown = [h for h in heroes + self.bans if h not in store.id_to_name]
        if unknown:
            raise ValueError(f"Unknown hero ids: {sorted(set(unknown))}")
        if len(set(heroes)) != len(heroes) or set(heroes) & set(self.bans):
            raise ValueError("A hero appears more than once in the draft")
        for team in ("radiant", "dire"):
            if sum(p.team == team for p in self.picks) > 5:
                raise ValueError(f"More than 5 {team} picks")
        return self


@router.post("/review")
def review(req: ReviewRequest):
    """Win chance after each pick for `side`, and the model's best alternatives at its turns."""
    try:
        return review_logic.review([p.model_dump() for p in req.picks], req.bans, req.side, req.alternatives)
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e))
