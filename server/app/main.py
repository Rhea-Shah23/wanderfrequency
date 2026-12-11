from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models  # noqa: F401  (registers the tables on Base)
from app.auth import router as auth_router
from app.db import Base, engine, get_db
from app.models import Station
from app.recommend import router as recommend_router
from app.stamps import router as stamps_router
from app.stations import router as stations_router

# The repo's frontend/ folder (server/app/main.py -> repo root -> frontend).
FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create any missing tables (users, login_sessions, ...) when the server starts.
    Base.metadata.create_all(engine)
    yield


app = FastAPI(title="Wander Frequency API", lifespan=lifespan)
# The globe loads every station's point at once (about 3.7 MB of JSON for ~20k
# stations); gzip cuts that several-fold. Small responses are left alone.
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.include_router(auth_router)
app.include_router(stamps_router)
app.include_router(stations_router)
app.include_router(recommend_router)


# ---------------------------------------------------------------------------
# Database dependency
# ---------------------------------------------------------------------------


# get_db lives in app.db so every router shares one dependency; tests override
# it once. Re-exported here because tests/test_stations.py imports it from main.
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


# Serve the website itself (index.html, passport.html, login.html, css/, js/).
# Mounted last so every /api route above takes priority. Pages and API share one
# origin, which is what lets the login cookie work without any CORS setup.
if FRONTEND_DIR.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
