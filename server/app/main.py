from typing import Annotated, Generator

from fastapi import Depends, FastAPI
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import SessionLocal
from app.models import Station

app = FastAPI(title="Wander Frequency API")


# ---------------------------------------------------------------------------
# Database dependency
# ---------------------------------------------------------------------------


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


DB = Annotated[Session, Depends(get_db)]


# ---------------------------------------------------------------------------
# Response models
# ---------------------------------------------------------------------------


class StationPoint(BaseModel):
    id: int
    name: str
    latitude: float
    longitude: float
    country: str
    genres: list[str]


class StationsResponse(BaseModel):
    stations: list[StationPoint]


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/stations/points", response_model=StationsResponse)
def get_station_points(db: DB) -> StationsResponse:
    """Return active station locations for the globe frontend.

    Queries only stations where is_alive=True and returns the six fields
    the globe needs: id, name, latitude, longitude, country, and genres.
    Results are ordered by id so responses are deterministic.
    """
    rows = db.execute(
        select(Station)
        .where(Station.is_alive == True)  # noqa: E712
        .order_by(Station.id)
    ).scalars().all()

    return StationsResponse(
        stations=[
            StationPoint(
                id=s.id,
                name=s.name,
                latitude=s.latitude,
                longitude=s.longitude,
                country=s.country or "",
                genres=s.genres or [],
            )
            for s in rows
        ]
    )
