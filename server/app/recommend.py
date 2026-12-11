"""Next-station suggestions: GET /api/recommend.

The ranking is a pure function (suggest) over plain Candidate rows, so it can be
unit-tested without a database. The rules, from the design doc:

- never suggest a station already played this session (the browser sends that list),
- avoid the same country twice in a row,
- prefer stations that share a genre with the one you just heard,
- when logged in, prefer stations that would earn a new passport stamp.

Each rule is relaxed, in reverse order of importance, rather than returning
nothing: the user always gets a station while any other live station exists.
"""

import random
from dataclasses import dataclass, field
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_optional_user
from app.db import get_db
from app.models import Stamp, Station, User
from app.stamps import _clean_genres

router = APIRouter(prefix="/api/recommend", tags=["recommend"])

# Pick at random among this many best-scored stations, so "Next" doesn't always
# land on the same place when many stations tie.
TOP_N = 10
# Bound the played list from the query string.
MAX_PLAYED = 500

# Score weights. Kept small and explicit so they're easy to tune.
SHARED_GENRE_POINTS = 2  # per shared genre, counted up to 2
NEW_COUNTRY_STAMP_POINTS = 2
NEW_GENRE_STAMP_POINTS = 1


@dataclass(frozen=True)
class Candidate:
    id: int
    country: str
    genres: tuple[str, ...]


@dataclass
class Owned:
    """Stamps the user already has (empty when logged out)."""
    countries: set[str] = field(default_factory=set)
    genres: set[str] = field(default_factory=set)


def _genres(c: Candidate) -> set[str]:
    return set(_clean_genres(list(c.genres)))


def score(candidate: Candidate, current: Candidate | None, owned: Owned) -> int:
    points = 0
    if current is not None:
        shared = len(_genres(candidate) & _genres(current))
        points += SHARED_GENRE_POINTS * min(shared, 2)
    country = candidate.country.strip()
    if country and country not in owned.countries:
        points += NEW_COUNTRY_STAMP_POINTS
    if _genres(candidate) - owned.genres:
        points += NEW_GENRE_STAMP_POINTS
    return points


def suggest(
    candidates: list[Candidate],
    current: Candidate | None = None,
    played: set[int] | frozenset[int] = frozenset(),
    owned: Owned | None = None,
    rng: random.Random | None = None,
) -> Candidate | None:
    """Return one suggested station, or None only if there is no other station at all."""
    owned = owned or Owned()
    rng = rng or random.Random()
    current_id = current.id if current else None
    others = [c for c in candidates if c.id != current_id]
    if not others:
        return None

    fresh = [c for c in others if c.id not in played]
    elsewhere = [c for c in fresh if not current or c.country != current.country]
    # Strictest pool first: unplayed and in another country; then unplayed; then
    # anything except the current station (everything has been played).
    pool = elsewhere or fresh or others

    ranked = sorted(pool, key=lambda c: score(c, current, owned), reverse=True)
    best = score(ranked[0], current, owned)
    # Choose among the top-scored stations (at least the ties, at most TOP_N).
    top = [c for c in ranked[:TOP_N] if score(c, current, owned) == best] or ranked[:1]
    return rng.choice(top)


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------


class Suggestion(BaseModel):
    id: int
    name: str
    country: str
    genres: list[str]
    latitude: float
    longitude: float
    reason: str


def _reason(chosen: Station, current: Station | None, owned: Owned) -> str:
    shared = (
        set(_clean_genres(chosen.genres)) & set(_clean_genres(current.genres))
        if current else set()
    )
    # The card already shows the station's country, so the reason doesn't repeat it.
    if shared:
        return f"More {sorted(shared)[0]}"
    country = (chosen.country or "").strip()
    if country and country not in owned.countries:
        return "New country for your passport"
    return "Somewhere you haven't been this session"


@router.get(
    "",
    response_model=Suggestion,
    responses={204: {"description": "No other live station exists"}},
)
def recommend(
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User | None, Depends(get_optional_user)],
    station_id: int | None = None,
    played: Annotated[list[int], Query()] = [],  # noqa: B006 (FastAPI copies defaults)
) -> Suggestion | Response:
    """Suggest the next station to listen to.

    - station_id: the station just heard (optional).
    - played: ids already played this session; may be repeated (?played=1&played=2).
    """
    rows = db.execute(
        select(Station.id, Station.country, Station.genres).where(Station.is_alive == True)  # noqa: E712
    ).all()
    candidates = [Candidate(id=r.id, country=r.country or "", genres=tuple(r.genres or ())) for r in rows]

    current_row = db.get(Station, station_id) if station_id is not None else None
    current = (
        Candidate(id=current_row.id, country=current_row.country or "",
                  genres=tuple(current_row.genres or ()))
        if current_row else None
    )

    owned = Owned()
    if user is not None:
        for kind, value in db.execute(
            select(Stamp.kind, Stamp.value).where(Stamp.user_id == user.id)
        ):
            (owned.countries if kind == "country" else owned.genres).add(value)

    chosen = suggest(candidates, current, set(played[:MAX_PLAYED]), owned)
    if chosen is None:
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    station = db.get(Station, chosen.id)
    return Suggestion(
        id=station.id,
        name=station.name,
        country=station.country or "",
        genres=station.genres or [],
        latitude=station.latitude,
        longitude=station.longitude,
        reason=_reason(station, current_row, owned),
    )
