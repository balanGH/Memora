"""Switching between Memora builds (branches/releases) on the same library."""
from __future__ import annotations

import pytest

from app import db


def _set_newer(version: int, min_reader):
    conn = db.get_conn()
    conn.execute(f"PRAGMA user_version = {version}")
    db._ensure_meta(conn)
    conn.execute("DELETE FROM schema_meta")
    if min_reader is not None:
        conn.execute("INSERT INTO schema_meta VALUES ('min_reader', ?)", (str(min_reader),))
    conn.commit()
    return conn


def test_fresh_library_records_its_min_reader():
    conn = db.get_conn()
    assert db.min_reader_version(conn) == db.READABLE_BY.get(db.LATEST_VERSION, db.LATEST_VERSION)


def test_newer_library_marked_compatible_opens_untouched():
    conn = _set_newer(db.LATEST_VERSION + 2, db.LATEST_VERSION)
    result = db.migrate(conn)
    assert result["compat"] is True and result["applied"] == []
    assert db.schema_version(conn) == db.LATEST_VERSION + 2  # never downgraded
    assert db.min_reader_version(conn) == db.LATEST_VERSION  # not overwritten


@pytest.mark.parametrize("min_reader", [None, 10_000])
def test_newer_library_not_marked_compatible_is_refused(min_reader):
    conn = _set_newer(db.LATEST_VERSION + 1, min_reader)
    with pytest.raises(RuntimeError, match="newer than this Memora build"):
        db.migrate(conn)


def test_related_people_without_faces_are_not_pruned():
    conn = db.get_conn()
    a = conn.execute("INSERT INTO people(name) VALUES ('Grandpa')").lastrowid
    b = conn.execute("INSERT INTO people(name) VALUES ('Me')").lastrowid
    lonely = conn.execute("INSERT INTO people(name) VALUES ('Nobody')").lastrowid
    conn.execute("INSERT INTO relationships(person_a, person_b, label, directed) VALUES (?, ?, 'parent', 1)", (a, b))
    conn.execute(db.PRUNE_EMPTY_PEOPLE_SQL)
    conn.commit()
    left = {r[0] for r in conn.execute("SELECT id FROM people")}
    assert {a, b} <= left and lonely not in left
    assert conn.execute("SELECT COUNT(*) FROM relationships").fetchone()[0] == 1


def test_library_from_this_build_is_readable_by_v2_builds():
    assert db.min_reader_version(db.get_conn()) == 2


def test_links_saved_by_an_older_build_get_their_kind_back():
    """Main (v2 code) saves links without a kind; they become typed again."""
    conn = db.get_conn()
    a = conn.execute("INSERT INTO people(name) VALUES ('Dad')").lastrowid
    b = conn.execute("INSERT INTO people(name) VALUES ('Me')").lastrowid
    c = conn.execute("INSERT INTO people(name) VALUES ('Friend')").lastrowid
    d = conn.execute("INSERT INTO people(name) VALUES ('Other')").lastrowid
    # exactly what the v2 code writes: no kind column given
    conn.execute("INSERT INTO relationships(person_a, person_b, label, directed) VALUES (?, ?, 'parent', 1)", (a, b))
    conn.execute("INSERT INTO relationships(person_a, person_b, label, directed) VALUES (?, ?, 'Friend', 0)", (b, c))
    conn.execute("INSERT INTO relationships(person_a, person_b, label, directed) VALUES (?, ?, 'appears with', 0)", (b, d))
    conn.commit()
    db.migrate(conn)
    kinds = dict(conn.execute("SELECT person_b, kind FROM relationships").fetchall())
    assert kinds == {b: "parent", c: "friend", d: "custom"}
