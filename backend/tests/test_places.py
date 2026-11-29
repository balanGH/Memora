"""Places map data: hidden photos never appear, no silent cap, sort order."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app import db, repository
from app.main import app


@pytest.fixture
def client():
    with TestClient(app, base_url="http://127.0.0.1:8756") as c:
        yield c


def _geo(n: int, lat=13.08, lon=80.27, hidden_every: int = 0, start: int = 1) -> None:
    """Insert n geotagged media rows directly (no files needed for these queries)."""
    with db.transaction() as conn:
        for i in range(start, start + n):
            conn.execute(
                """INSERT INTO media(id, path, filename, kind, taken_at, gps_lat, gps_lon, is_hidden)
                   VALUES (?, ?, ?, 'image', ?, ?, ?, ?)""",
                (i, f"/x/{i}.jpg", f"{i}.jpg", f"2020-01-{1 + i % 28:02d}T10:00:{i % 60:02d}",
                 lat, lon, 1 if hidden_every and i % hidden_every == 0 else 0),
            )


def test_hidden_photos_never_appear_on_the_map(client):
    _geo(10, hidden_every=2)  # 5 hidden
    body = client.get("/api/geo/media").json()
    assert len(body["items"]) == 5 and body["total"] == 5
    assert {it["id"] for it in body["items"]} == {1, 3, 5, 7, 9}  # even ids hidden
    places = client.get("/api/places").json()["places"]
    assert sum(p["count"] for p in places) == 5
    key = places[0]["key"]
    assert len(client.get(f"/api/places/media?key={key}").json()["items"]) == 5


def test_trashed_photos_never_appear_on_the_map(client):
    _geo(3)
    repository.set_flag(2, "is_trashed", True)
    assert {it["id"] for it in client.get("/api/geo/media").json()["items"]} == {1, 3}


def test_no_silent_cap_at_5000(client):
    _geo(5200)
    body = client.get("/api/geo/media").json()
    assert body["total"] == 5200
    assert len(body["items"]) == 5200


def test_total_reported_even_when_capped(monkeypatch, client):
    _geo(30)
    monkeypatch.setattr(repository, "GEO_LIMIT", 10)
    monkeypatch.setattr(repository.geotagged_media, "__defaults__", (10, "newest"))
    body = client.get("/api/geo/media").json()
    assert len(body["items"]) == 10 and body["total"] == 30


def test_sort_orders(client):
    _geo(5)
    newest = [it["taken_at"] for it in client.get("/api/geo/media?sort=newest").json()["items"]]
    oldest = [it["taken_at"] for it in client.get("/api/geo/media?sort=oldest").json()["items"]]
    assert newest == sorted(newest, reverse=True)
    assert oldest == sorted(oldest)


def test_photos_without_gps_are_excluded(client):
    _geo(2)
    with db.transaction() as conn:
        conn.execute("INSERT INTO media(id, path, filename, kind) VALUES (99, '/x/n.jpg', 'n.jpg', 'image')")
    assert client.get("/api/geo/media").json()["total"] == 2
