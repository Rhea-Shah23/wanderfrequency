from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, update
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import auth
from app.db import Base, get_db
from app.main import app
from app.models import LoginSession, User, utcnow

EMAIL = "ash@example.com"
PASSWORD = "radio-passport-1"


@pytest.fixture
def session_factory():
    # Fresh in-memory database for every test, so tests never touch wanderfrequency.db.
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    yield sessionmaker(bind=engine, autoflush=False)
    engine.dispose()


@pytest.fixture
def client(session_factory, monkeypatch):
    monkeypatch.setattr(auth, "PBKDF2_ITERATIONS", 1_000)  # real value is slow on purpose

    def override_get_db():
        db = session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()


def signup(client, email=EMAIL, password=PASSWORD):
    return client.post("/api/auth/signup", json={"email": email, "password": password})


def login(client, email=EMAIL, password=PASSWORD):
    return client.post("/api/auth/login", json={"email": email, "password": password})


# ---------- passwords ----------
def test_password_hash_round_trip():
    stored = auth.hash_password("correct horse")
    assert stored.startswith("pbkdf2_sha256$")
    assert "correct horse" not in stored
    assert auth.verify_password("correct horse", stored)
    assert not auth.verify_password("wrong horse", stored)


def test_same_password_gets_different_hashes():
    assert auth.hash_password("same-password") != auth.hash_password("same-password")


def test_verify_rejects_malformed_hash():
    assert not auth.verify_password("anything", "not-a-real-hash")


# ---------- sign up ----------
def test_signup_creates_account_and_logs_in(client):
    response = signup(client, email="  Ash@Example.com ")
    assert response.status_code == 201
    assert response.json()["email"] == EMAIL  # trimmed and lowercased
    assert "httponly" in response.headers["set-cookie"].lower()

    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json() == response.json()


def test_signup_stores_only_a_hash(client, session_factory):
    signup(client)
    with session_factory() as db:
        user = db.scalar(select(User).where(User.email == EMAIL))
        assert user.password_hash != PASSWORD
        assert auth.verify_password(PASSWORD, user.password_hash)


def test_signup_rejects_duplicate_email_any_case(client):
    assert signup(client).status_code == 201
    assert signup(client, email="ASH@example.com").status_code == 409


@pytest.mark.parametrize("email", ["", "no-at-sign", "a@b", "two words@x.com"])
def test_signup_rejects_bad_email(client, email):
    assert signup(client, email=email).status_code == 422


def test_signup_rejects_short_password(client):
    assert signup(client, password="short").status_code == 422


# ---------- log in ----------
def test_login_with_correct_password(client):
    signup(client)
    client.cookies.clear()  # act like a different browser

    response = login(client, email="ASH@example.com")
    assert response.status_code == 200
    assert response.json()["email"] == EMAIL
    assert client.get("/api/auth/me").status_code == 200


def test_login_wrong_password_and_unknown_email_look_the_same(client):
    signup(client)
    client.cookies.clear()

    wrong_password = login(client, password="not-the-password")
    unknown_email = login(client, email="nobody@example.com")
    assert wrong_password.status_code == unknown_email.status_code == 401
    assert wrong_password.json() == unknown_email.json()
    assert client.get("/api/auth/me").status_code == 401


# ---------- who am I / log out ----------
def test_me_requires_login(client):
    assert client.get("/api/auth/me").status_code == 401


def test_me_rejects_made_up_token(client):
    client.cookies.set(auth.COOKIE_NAME, "made-up-token")
    assert client.get("/api/auth/me").status_code == 401


def test_logout_ends_the_session(client):
    signup(client)
    token = client.cookies.get(auth.COOKIE_NAME)

    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401

    # The old token stays dead even if someone kept a copy of the cookie.
    client.cookies.set(auth.COOKIE_NAME, token)
    assert client.get("/api/auth/me").status_code == 401


def test_logout_when_not_logged_in_is_fine(client):
    assert client.post("/api/auth/logout").status_code == 204


def test_expired_session_is_rejected(client, session_factory):
    signup(client)
    with session_factory() as db:
        db.execute(update(LoginSession).values(expires_at=utcnow() - timedelta(days=1)))
        db.commit()
    assert client.get("/api/auth/me").status_code == 401


# ---------- secure cookie setting ----------
def test_cookie_not_secure_by_default(client, monkeypatch):
    monkeypatch.delenv("WF_SECURE_COOKIES", raising=False)
    response = signup(client)
    assert "secure" not in response.headers["set-cookie"].lower()


def test_cookie_secure_when_configured(client, monkeypatch):
    monkeypatch.setenv("WF_SECURE_COOKIES", "1")
    response = signup(client)
    assert "secure" in response.headers["set-cookie"].lower()


# ---------- failed-login limit ----------
def wrong_logins(client, times, email=EMAIL):
    return [login(client, email=email, password="not-the-password").status_code for _ in range(times)]


def test_too_many_failed_logins_are_blocked(client):
    signup(client)
    client.cookies.clear()

    assert wrong_logins(client, auth.MAX_FAILED_LOGINS) == [401] * auth.MAX_FAILED_LOGINS
    blocked = login(client)  # even the right password is refused for now
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) > 0


def test_block_lifts_after_the_window(client, monkeypatch):
    signup(client)
    client.cookies.clear()
    clock = [1000.0]
    monkeypatch.setattr(auth, "_now", lambda: clock[0])

    wrong_logins(client, auth.MAX_FAILED_LOGINS)
    assert login(client).status_code == 429

    clock[0] += auth.FAILED_LOGIN_WINDOW_SECONDS + 1
    assert login(client).status_code == 200


def test_successful_login_resets_the_count(client):
    signup(client)
    client.cookies.clear()

    wrong_logins(client, auth.MAX_FAILED_LOGINS - 1)
    assert login(client).status_code == 200
    client.cookies.clear()
    # The count started over, so a few more mistakes are allowed again.
    assert wrong_logins(client, auth.MAX_FAILED_LOGINS - 1) == [401] * (auth.MAX_FAILED_LOGINS - 1)
    assert login(client).status_code == 200


def test_limit_is_per_email(client):
    signup(client, email="ash@example.com")
    signup(client, email="rhea@example.com")
    client.cookies.clear()

    wrong_logins(client, auth.MAX_FAILED_LOGINS, email="ash@example.com")
    assert login(client, email="rhea@example.com").status_code == 200
