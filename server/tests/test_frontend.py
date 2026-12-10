import pytest
from fastapi.testclient import TestClient

from app.main import FRONTEND_DIR, app

pytestmark = pytest.mark.skipif(
    not FRONTEND_DIR.is_dir(), reason="frontend/ folder not present on this branch"
)

client = TestClient(app)


def test_home_page_is_served():
    response = client.get("/")
    assert response.status_code == 200
    assert "text/html" in response.headers["content-type"]
    assert "Wander Frequency" in response.text


@pytest.mark.parametrize("path", ["/passport.html", "/login.html", "/css/style.css", "/js/common.js"])
def test_frontend_files_are_served(path):
    assert client.get(path).status_code == 200


def test_api_routes_still_win_over_static_files():
    assert client.get("/api/health").json() == {"status": "ok"}
    assert client.get("/api/auth/me").status_code == 401
