"""Single-station lookup, used when someone tunes in.

GET /api/stations/points (the globe's dot list) stays light, so the stream URL
is fetched here only for the station a person actually picks.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Station

router = APIRouter(prefix="/api/stations", tags=["stations"])


class StationDetail(BaseModel):
    id: int
    name: str
    country: str
    genres: list[str]
    latitude: float
    longitude: float
    stream_url: str


# ":int" means only numbers match, so /api/stations/points still reaches its own route.
@router.get("/{station_id:int}", response_model=StationDetail)
def get_station(station_id: int, db: Annotated[Session, Depends(get_db)]) -> StationDetail:
    station = db.get(Station, station_id)
    if station is None or not station.is_alive:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Station not found")
    return StationDetail(
        id=station.id,
        name=station.name,
        country=station.country or "",
        genres=station.genres or [],
        latitude=station.latitude,
        longitude=station.longitude,
        stream_url=station.stream_url,
    )
