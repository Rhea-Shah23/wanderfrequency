"""Accounts: sign up, log in, log out, and "who am I".

Logins use a session cookie (wf_session) holding a random token. The database
stores only a SHA-256 of that token, and passwords are hashed with PBKDF2 from
Python's standard library, so no extra packages are needed.
"""

import hashlib
import hmac
import os
import re
import secrets
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import LoginSession, User, utcnow

router = APIRouter(prefix="/api/auth", tags=["auth"])

COOKIE_NAME = "wf_session"
SESSION_DAYS = 30
PBKDF2_ITERATIONS = 600_000
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
BAD_LOGIN = "Wrong email or password"

# Failed-login limit: after MAX_FAILED_LOGINS wrong tries for the same email from
# the same address, login is refused (429) until the window has passed.
# Kept in memory, so it resets when the server restarts; fine for one server.
MAX_FAILED_LOGINS = 5
FAILED_LOGIN_WINDOW_SECONDS = 15 * 60
_failed_logins: dict[tuple[str, str], deque[float]] = defaultdict(deque)
_now = time.monotonic  # tests swap this out to skip ahead in time


# ---------- request / response shapes ----------
class Credentials(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(min_length=8, max_length=128)


class UserOut(BaseModel):
    id: int
    email: str


# ---------- passwords ----------
def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algorithm, iterations, salt_hex, digest_hex = stored.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256", password.encode(), bytes.fromhex(salt_hex), int(iterations)
        )
    except ValueError:
        return False
    return hmac.compare_digest(digest.hex(), digest_hex)


# Checked against when the email doesn't exist, so a wrong email takes as long
# as a wrong password and response times don't reveal which emails have accounts.
_DUMMY_HASH = hash_password(secrets.token_hex(16))


# ---------- failed-login limit ----------
def _recent_failures(key: tuple[str, str]) -> deque[float]:
    failures = _failed_logins[key]
    cutoff = _now() - FAILED_LOGIN_WINDOW_SECONDS
    while failures and failures[0] < cutoff:
        failures.popleft()
    return failures


def reset_login_limits() -> None:
    _failed_logins.clear()


# ---------- sessions ----------
def secure_cookies() -> bool:
    """Set WF_SECURE_COOKIES=1 when the site is served over HTTPS (e.g. when deployed).

    Secure cookies are only sent over HTTPS, so this stays off for http://localhost.
    """
    return os.environ.get("WF_SECURE_COOKIES", "").strip().lower() in {"1", "true", "yes"}


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _as_utc(dt: datetime) -> datetime:
    # SQLite gives datetimes back without a timezone; ours are always UTC.
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _start_session(db: Session, response: Response, user: User) -> None:
    token = secrets.token_urlsafe(32)
    db.add(
        LoginSession(
            user_id=user.id,
            token_hash=_token_hash(token),
            expires_at=utcnow() + timedelta(days=SESSION_DAYS),
        )
    )
    db.commit()
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=SESSION_DAYS * 24 * 60 * 60,
        httponly=True,  # page JavaScript can't read it
        samesite="lax",
        secure=secure_cookies(),
        path="/",
    )


def get_current_user(
    db: Annotated[Session, Depends(get_db)],
    wf_session: Annotated[str | None, Cookie()] = None,
) -> User:
    """Dependency for any route that needs a logged-in user (e.g. saving stamps)."""
    if not wf_session:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not logged in")
    session = db.scalar(
        select(LoginSession).where(LoginSession.token_hash == _token_hash(wf_session))
    )
    if session is None or _as_utc(session.expires_at) <= utcnow():
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not logged in")
    return session.user


def get_optional_user(
    db: Annotated[Session, Depends(get_db)],
    wf_session: Annotated[str | None, Cookie()] = None,
) -> User | None:
    """Like get_current_user, but None instead of 401 for routes that work logged out."""
    try:
        return get_current_user(db, wf_session)
    except HTTPException:
        return None


# ---------- routes ----------
@router.post("/signup", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def signup(
    creds: Credentials, response: Response, db: Annotated[Session, Depends(get_db)]
) -> UserOut:
    email = creds.email.strip().lower()
    if not EMAIL_RE.match(email):
        raise HTTPException(422, "Enter a valid email")
    if db.scalar(select(User).where(User.email == email)) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with that email already exists")

    user = User(email=email, password_hash=hash_password(creds.password))
    db.add(user)
    try:
        db.commit()
    except IntegrityError:  # two sign-ups with the same email at the same moment
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with that email already exists")
    db.refresh(user)

    _start_session(db, response, user)
    return UserOut(id=user.id, email=user.email)


@router.post("/login", response_model=UserOut)
def login(
    creds: Credentials,
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
) -> UserOut:
    email = creds.email.strip().lower()
    key = (request.client.host if request.client else "unknown", email)
    failures = _recent_failures(key)
    if len(failures) >= MAX_FAILED_LOGINS:
        retry_after = int(failures[0] + FAILED_LOGIN_WINDOW_SECONDS - _now()) + 1
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many failed attempts. Try again in a few minutes.",
            headers={"Retry-After": str(max(retry_after, 1))},
        )

    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        verify_password(creds.password, _DUMMY_HASH)
        ok = False
    else:
        ok = verify_password(creds.password, user.password_hash)
    if not ok:
        failures.append(_now())
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, BAD_LOGIN)

    _failed_logins.pop(key, None)  # a successful login clears the count
    _start_session(db, response, user)
    return UserOut(id=user.id, email=user.email)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    db: Annotated[Session, Depends(get_db)],
    wf_session: Annotated[str | None, Cookie()] = None,
) -> Response:
    if wf_session:
        db.execute(delete(LoginSession).where(LoginSession.token_hash == _token_hash(wf_session)))
        db.commit()
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    response.delete_cookie(COOKIE_NAME, path="/")
    return response


@router.get("/me", response_model=UserOut)
def me(user: Annotated[User, Depends(get_current_user)]) -> UserOut:
    return UserOut(id=user.id, email=user.email)
