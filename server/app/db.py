import os
from collections.abc import Iterator

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

DEFAULT_DATABASE_URL = "sqlite:///./wanderfrequency.db"


def database_url() -> str:
    """WF_DATABASE_URL from the environment (see .env.example), else the local SQLite file."""
    return os.environ.get("WF_DATABASE_URL", "").strip() or DEFAULT_DATABASE_URL


DATABASE_URL = database_url()

# SQLite connections are tied to one thread unless told otherwise; FastAPI uses several.
_connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=_connect_args)
SessionLocal = sessionmaker(bind=engine, autoflush=False)


class Base(DeclarativeBase):
    pass


def get_db() -> Iterator[Session]:
    """FastAPI dependency: one database session per request, always closed afterwards."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
