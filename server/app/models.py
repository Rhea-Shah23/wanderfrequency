from datetime import datetime, timezone

from sqlalchemy import JSON, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Station(Base):
    __tablename__ = "stations"

    id: Mapped[int] = mapped_column(primary_key=True)
    # Stable id from the Radio Browser directory, used to upsert on nightly import.
    source_uuid: Mapped[str] = mapped_column(unique=True, index=True)
    name: Mapped[str]
    country: Mapped[str] = mapped_column(index=True)
    country_code: Mapped[str | None]
    latitude: Mapped[float] = mapped_column(index=True)
    longitude: Mapped[float] = mapped_column(index=True)
    stream_url: Mapped[str]
    genres: Mapped[list[str]] = mapped_column(JSON, default=list)
    # Health check: a station is hidden after 3 consecutive failed checks.
    is_alive: Mapped[bool] = mapped_column(default=True, index=True)
    failed_checks: Mapped[int] = mapped_column(default=0)
    last_checked_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(default=utcnow, onupdate=utcnow)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(unique=True, index=True)
    password_hash: Mapped[str]
    created_at: Mapped[datetime] = mapped_column(default=utcnow)

    stamps: Mapped[list["Stamp"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class Stamp(Base):
    __tablename__ = "stamps"
    # One stamp per country and one per genre per user; the two kinds count separately.
    __table_args__ = (UniqueConstraint("user_id", "kind", "value"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    kind: Mapped[str]  # "country" or "genre"
    value: Mapped[str]  # e.g. "Japan" or "jazz"
    # Station that earned the stamp; kept even if the station is later hidden.
    station_id: Mapped[int | None] = mapped_column(ForeignKey("stations.id"))
    earned_at: Mapped[datetime] = mapped_column(default=utcnow)

    user: Mapped[User] = relationship(back_populates="stamps")
    station: Mapped[Station | None] = relationship()


class LoginSession(Base):
    """A logged-in browser. The cookie holds a random token; only its SHA-256 is stored."""

    __tablename__ = "login_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    token_hash: Mapped[str] = mapped_column(unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(default=utcnow)
    expires_at: Mapped[datetime]

    user: Mapped[User] = relationship()
