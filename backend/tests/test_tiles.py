"""Map tile proxy: keyless provider, never cache/serve placeholder images.

The network is mocked; no real tile server is contacted.
"""
from __future__ import annotations

import io

import pytest
from PIL import Image

from app import tiles
from app.config import TILES_DIR


def _png(color=(10, 120, 200)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (256, 256), color).save(buf, "PNG")
    return buf.getvalue()


class _Resp:
    def __init__(self, data: bytes):
        self._data = data

    def read(self) -> bytes:
        return self._data

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


@pytest.fixture
def upstream(monkeypatch):
    """Replace urlopen; returns the list of requested URLs and a setter."""
    calls: list[str] = []
    state = {"data": _png()}

    def fake_urlopen(req, timeout=None):
        calls.append(req.full_url)
        assert "User-Agent" in req.headers or "User-agent" in req.headers
        return _Resp(state["data"])

    monkeypatch.setattr(tiles.urllib.request, "urlopen", fake_urlopen)
    monkeypatch.setattr(tiles, "_CUSTOM_URL", None)
    return calls, state


def test_uses_keyless_openstreetmap_and_caches(upstream):
    calls, _ = upstream
    data = tiles.get_tile("dark", 3, 4, 2)
    assert data and data.startswith(b"\x89PNG")
    assert calls == ["https://tile.openstreetmap.org/3/4/2.png"]
    assert (TILES_DIR / "osm" / "3" / "4" / "2.png").exists()
    # second request is served from disk
    assert tiles.get_tile("light", 3, 4, 2) == data
    assert len(calls) == 1


def test_user_agent_carries_no_personal_details(upstream):
    seen = {}

    def capture(req, timeout=None):
        seen["ua"] = req.headers.get("User-agent") or req.headers.get("User-Agent")
        return _Resp(_png())

    tiles.urllib.request.urlopen = capture
    tiles.get_tile("light", 1, 0, 0)
    assert seen["ua"].startswith("Memora/")
    assert "@" not in seen["ua"] and "github" not in seen["ua"].lower()
    # OSM blocks user agents that advertise "offline" (bulk downloaders)
    assert "offline" not in seen["ua"].lower()


def test_placeholder_api_key_image_is_never_cached(upstream, monkeypatch):
    _, state = upstream
    state["data"] = b"\x89PNG\r\n\x1a\n" + b"fake"
    monkeypatch.setattr(tiles, "_PLACEHOLDER_SHA256",
                        tiles._PLACEHOLDER_SHA256 | {tiles.hashlib.sha256(state["data"]).hexdigest()})
    assert tiles.get_tile("light", 2, 1, 1) is None
    assert not (TILES_DIR / "osm" / "2" / "1" / "1.png").exists()


def test_non_png_error_pages_are_not_cached(upstream):
    _, state = upstream
    state["data"] = b"<html>Access blocked</html>"
    assert tiles.get_tile("light", 2, 0, 0) is None
    assert not (TILES_DIR / "osm" / "2" / "0" / "0.png").exists()


def test_cached_placeholder_is_discarded_and_refetched(upstream, monkeypatch):
    calls, _ = upstream
    bad = b"\x89PNG\r\n\x1a\nPLACEHOLDER"
    monkeypatch.setattr(tiles, "_PLACEHOLDER_SHA256",
                        tiles._PLACEHOLDER_SHA256 | {tiles.hashlib.sha256(bad).hexdigest()})
    path = TILES_DIR / "osm" / "4" / "3" / "2.png"
    path.parent.mkdir(parents=True)
    path.write_bytes(bad)
    good = tiles.get_tile("light", 4, 3, 2)
    assert good and good != bad and len(calls) == 1
    assert path.read_bytes() == good


def test_purge_removes_only_placeholders(monkeypatch):
    bad = b"\x89PNG\r\n\x1a\nAPI KEY REQUIRED"
    monkeypatch.setattr(tiles, "_PLACEHOLDER_SHA256",
                        tiles._PLACEHOLDER_SHA256 | {tiles.hashlib.sha256(bad).hexdigest()})
    for i in range(3):  # legacy CARTO cache dir full of placeholders
        p = TILES_DIR / "dark" / "11" / str(i) / "1.png"
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(bad)
    real = TILES_DIR / "light" / "5" / "1" / "1.png"
    real.parent.mkdir(parents=True)
    real.write_bytes(_png())

    assert tiles.purge_placeholders() == 3
    assert real.exists()                       # real tiles survive
    assert not (TILES_DIR / "dark").exists()   # emptied dirs pruned


def test_known_placeholder_hashes_are_listed():
    # CARTO dark + light/voyager "API KEY REQUIRED", OSM "Access blocked"
    assert len(tiles._PLACEHOLDER_SHA256) >= 3


@pytest.mark.parametrize("z,x,y", [(-1, 0, 0), (20, 0, 0), (2, 4, 0), (2, 0, -1)])
def test_invalid_coordinates_never_hit_network(upstream, z, x, y):
    calls, _ = upstream
    assert tiles.get_tile("light", z, x, y) is None
    assert calls == []


def test_custom_provider_gets_its_own_cache(upstream, monkeypatch):
    calls, _ = upstream
    monkeypatch.setattr(tiles, "_CUSTOM_URL", "https://tiles.example/{z}/{x}/{y}.png?key=abc")
    tiles.get_tile("light", 1, 1, 1)
    assert calls == ["https://tiles.example/1/1/1.png?key=abc"]
    assert any(p.name.startswith("custom-") for p in TILES_DIR.iterdir())
