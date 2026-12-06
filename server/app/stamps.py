"""Passport stamps: earned by listening to a station, listed on the passport page.

Listening to a station earns a "country" stamp for its country and "genre" stamps
for (up to) its first few genres. Each user gets each stamp once; the Stamp
table's unique constraint (user_id, kind, value) enforces that.
"""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.db import get_db
from app.models import Stamp, Station, User

router = APIRouter(prefix="/api/stamps", tags=["stamps"])

# Many stations list lots of tags; only the first few count as genre stamps.
MAX_GENRE_STAMPS_PER_STATION = 3


class StampOut(BaseModel):
    id: int
    kind: str  # "country" or "genre"
    value: str  # e.g. "Japan" or "jazz"
    station_id: int | None
    station_name: str | None
    earned_at: datetime


class EarnRequest(BaseModel):
    station_id: int


class EarnResponse(BaseModel):
    new_stamps: list[StampOut]


def _out(stamp: Stamp) -> StampOut:
    return StampOut(
        id=stamp.id,
        kind=stamp.kind,
        value=stamp.value,
        station_id=stamp.station_id,
        station_name=stamp.station.name if stamp.station else None,
        earned_at=stamp.earned_at,
    )


def _clean_genres(genres: list[str] | None) -> list[str]:
    """Lowercase, trim, drop blanks and duplicates, keep the first few."""
    cleaned: list[str] = []
    for genre in genres or []:
        g = str(genre).strip().lower()
        if g and g not in cleaned:
            cleaned.append(g)
    return cleaned[:MAX_GENRE_STAMPS_PER_STATION]


@router.get("", response_model=list[StampOut])
def list_stamps(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[StampOut]:
    """Every stamp the logged-in user has, oldest first."""
    stamps = db.scalars(
        select(Stamp).where(Stamp.user_id == user.id).order_by(Stamp.earned_at, Stamp.id)
    ).all()
    return [_out(s) for s in stamps]


@router.post("", response_model=EarnResponse)
def earn_stamps(
    body: EarnRequest,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> EarnResponse:
    """Called by the globe page after 30 seconds of listening to a station.

    Returns only the stamps that are new for this user (empty if they had them all).
    """
    station = db.get(Station, body.station_id)
    if station is None or not station.is_alive:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Station not found")

    owned = {(kind, value) for kind, value in db.execute(
        select(Stamp.kind, Stamp.value).where(Stamp.user_id == user.id)
    )}

    wanted: list[tuple[str, str]] = []
    country = (station.country or "").strip()
    if country:
        wanted.append(("country", country))
    wanted += [("genre", g) for g in _clean_genres(station.genres)]

    new: list[Stamp] = []
    for kind, value in wanted:
        if (kind, value) in owned:
            continue
        stamp = Stamp(user_id=user.id, kind=kind, value=value, station_id=station.id)
        db.add(stamp)
        new.append(stamp)
        owned.add((kind, value))

    try:
        db.commit()
    except IntegrityError:  # same request sent twice at once: the other one won
        db.rollback()
        return EarnResponse(new_stamps=[])

    for stamp in new:
        db.refresh(stamp)
    return EarnResponse(new_stamps=[_out(s) for s in new])
