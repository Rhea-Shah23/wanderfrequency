from app.db import DEFAULT_DATABASE_URL, database_url


def test_database_url_defaults_to_the_local_sqlite_file(monkeypatch):
    monkeypatch.delenv("WF_DATABASE_URL", raising=False)
    assert database_url() == DEFAULT_DATABASE_URL


def test_database_url_comes_from_the_environment(monkeypatch):
    monkeypatch.setenv("WF_DATABASE_URL", "sqlite:///./other.db")
    assert database_url() == "sqlite:///./other.db"


def test_blank_database_url_falls_back_to_the_default(monkeypatch):
    monkeypatch.setenv("WF_DATABASE_URL", "  ")
    assert database_url() == DEFAULT_DATABASE_URL
