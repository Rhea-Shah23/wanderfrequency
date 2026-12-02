from contextlib import asynccontextmanager

from fastapi import FastAPI

from app import models  # noqa: F401  (registers the tables on Base)
from app.auth import router as auth_router
from app.db import Base, engine


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create any missing tables (users, login_sessions, ...) when the server starts.
    Base.metadata.create_all(engine)
    yield


app = FastAPI(title="Wander Frequency API", lifespan=lifespan)
app.include_router(auth_router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
