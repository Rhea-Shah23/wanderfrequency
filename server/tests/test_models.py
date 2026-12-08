import pytest
from sqlalchemy import create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import Base
from app.models import Stamp, Station, User


@pytest.fixture
def session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as s:
        yield s
    engine.dispose()


def make_station(**overrides) -> Station:
    fields = dict(
        source_uuid="abc-123",
        name="Test FM",
        country="Japan",
        country_code="JP",
        latitude=35.68,
        longitude=139.69,
        stream_url="https://example.com/stream",
        genres=["jazz", "lofi"],
    )
    return Station(**{**fields, **overrides})


def test_station_defaults(session):
    station = make_station()
    session.add(station)
    session.commit()
    assert station.is_alive is True
    assert station.failed_checks == 0
    assert station.genres == ["jazz", "lofi"]


def test_user_email_is_unique(session):
    session.add(User(email="a@b.com", password_hash="x"))
    session.commit()
    session.add(User(email="a@b.com", password_hash="y"))
    with pytest.raises(IntegrityError):
        session.commit()


def test_duplicate_stamp_rejected_but_kinds_are_separate(session):
    user = User(email="a@b.com", password_hash="x")
    session.add(user)
    session.commit()
    session.add_all(
        [
            Stamp(user_id=user.id, kind="country", value="jazz"),
            Stamp(user_id=user.id, kind="genre", value="jazz"),
        ]
    )
    session.commit()
    session.add(Stamp(user_id=user.id, kind="genre", value="jazz"))
    with pytest.raises(IntegrityError):
        session.commit()
