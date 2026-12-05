"""Person gender / birth year (migration v4) used for kinship terms."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app import db
from app.main import app


@pytest.fixture
def client():
    with TestClient(app, base_url="http://127.0.0.1:8756") as c:
        yield c


def _person(name=None) -> int:
    with db.transaction() as conn:
        return conn.execute("INSERT INTO people(name) VALUES (?)", (name,)).lastrowid


def test_schema_is_v4_with_detail_columns():
    conn = db.get_conn()
    assert conn.execute("PRAGMA user_version").fetchone()[0] >= 4
    cols = {r[1] for r in conn.execute("PRAGMA table_info(people)")}
    assert {"gender", "birth_year"} <= cols


def test_set_and_partially_update_details(client):
    pid = _person("Sister")
    r = client.put(f"/api/people/{pid}/details", json={"gender": "female", "birth_year": 1999})
    assert r.status_code == 200, r.text
    assert r.json()["person"] == {"id": pid, "name": "Sister", "gender": "female", "birth_year": 1999}
    # only birth_year sent: gender is kept
    r = client.put(f"/api/people/{pid}/details", json={"birth_year": 2000})
    assert r.json()["person"]["gender"] == "female"
    assert r.json()["person"]["birth_year"] == 2000
    # explicit null clears
    r = client.put(f"/api/people/{pid}/details", json={"gender": None})
    assert r.json()["person"]["gender"] is None
    assert r.json()["person"]["birth_year"] == 2000


@pytest.mark.parametrize("body", [{"gender": "x"}, {"birth_year": 1200}, {"birth_year": 3000}])
def test_invalid_details_rejected(client, body):
    pid = _person("A")
    assert client.put(f"/api/people/{pid}/details", json=body).status_code == 400


def test_unknown_person_404(client):
    assert client.put("/api/people/999999/details", json={"gender": "male"}).status_code == 404


def test_details_appear_in_relation_graph(client):
    a, b = _person("Dad"), _person("Me")
    client.put(f"/api/people/{a}/details", json={"gender": "male"})
    client.post("/api/relations", json={"person_a": a, "person_b": b, "kind": "parent"})
    nodes = {n["id"]: n for n in client.get("/api/relations").json()["nodes"]}
    assert nodes[a]["gender"] == "male" and nodes[b]["gender"] is None
    assert "birth_year" in nodes[b]


def test_v3_database_upgrades_keeping_relationships(tmp_path, monkeypatch):
    """A library created by the relationships branch (v3) opens and keeps its data."""
    import sqlite3

    conn = db.get_conn()
    a, b = _person("P"), _person("C")
    conn.execute("INSERT INTO relationships(person_a, person_b, label, directed, kind) VALUES (?,?,?,?,?)",
                 (a, b, "parent", 1, "parent"))
    conn.commit()
    # simulate the pre-v4 state, then migrate again
    conn.execute("PRAGMA user_version = 3")
    conn.commit()
    db.migrate(conn)
    assert conn.execute("PRAGMA user_version").fetchone()[0] == db.LATEST_VERSION
    assert conn.execute("SELECT COUNT(*) FROM relationships WHERE person_a=? AND person_b=?", (a, b)).fetchone()[0] == 1
