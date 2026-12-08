import pytest

from app import auth


@pytest.fixture(autouse=True)
def reset_login_limits():
    # The failed-login counter lives in memory; start every test with a clean slate.
    auth.reset_login_limits()
    yield
    auth.reset_login_limits()
