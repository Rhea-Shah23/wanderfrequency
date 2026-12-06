from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app import models  # noqa: F401  (registers the tables on Base)
from app.auth import router as auth_router
from app.stamps import router as stamps_router
from app.stations import router as stations_router
from app.db import Base, engine

# The repo's frontend/ folder (server/app/main.py -> repo root -> frontend).
FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create any missing tables (users, login_sessions, ...) when the server starts.
    Base.metadata.create_all(engine)
    yield


app = FastAPI(title="Wander Frequency API", lifespan=lifespan)
app.include_router(auth_router)
app.include_router(stamps_router)
app.include_router(stations_router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# Serve the website itself (index.html, passport.html, login.html, css/, js/).
# Mounted last so every /api route above takes priority. Pages and API share one
# origin, which is what lets the login cookie work without any CORS setup.
if FRONTEND_DIR.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
