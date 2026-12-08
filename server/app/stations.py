"""Single-station lookup, used when someone tunes in.

GET /api/stations/points (the globe's dot list) stays light, so the stream URL
is fetched here only for the station a person actually picks.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app import stream_health
from app.db import get_db
from app.models import Station, utcnow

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


class FailureReport(BaseModel):
    """Result of a failure report: whether the station is still shown on the globe."""
    station_id: int
    alive: bool
    failed_checks: int
    checked: bool  # False when the station was checked too recently to check again


@router.post("/{station_id:int}/report-failure", response_model=FailureReport)
def report_failure(
    station_id: int, db: Annotated[Session, Depends(get_db)]
) -> FailureReport:
    """Called by the globe when a stream fails to start (error or 10 s timeout).

    The server checks the stream itself and only counts a failure it confirms;
    after 3 confirmed failures in a row the station is hidden.
    """
    station = db.get(Station, station_id)
    if station is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Station not found")

    now = utcnow()
    checked = station.is_alive and not stream_health.checked_recently(station, now)
    if checked:
        alive = stream_health.stream_is_alive(station.stream_url)
        stream_health.record_check(station, alive, now)
        db.commit()

    return FailureReport(
        station_id=station.id,
        alive=station.is_alive,
        failed_checks=station.failed_checks,
        checked=checked,
    )
