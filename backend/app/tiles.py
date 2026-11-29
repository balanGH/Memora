"""Map-tile proxy with an on-disk cache.

The Places map requests tiles from the local backend instead of the internet.
On a cache miss we fetch the tile from the provider once, store it under
``~/.memora/tiles/<provider>/z/x/y.png``, and serve it. Later views — offline
or after a restart — are served from disk with no network access.

Provider: OpenStreetMap's standard tile server, which needs no API key. Its
tile usage policy asks clients to send an identifying User-Agent, cache tiles
and keep request volume low; this proxy does all three (each tile is fetched
once, then served from disk). Dark mode is a CSS filter in the renderer: OSM
has no keyless dark style.

CARTO basemaps (the previous provider) now answer every keyless request with
an "API KEY REQUIRED" image. Those images were cached as if they were real
tiles; they are recognised by hash, never cached or served, and purged.

Override the provider with MEMORA_TILE_URL (a ``{z}/{x}/{y}`` template),
e.g. a self-hosted tile server or a provider URL that includes your own key.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import urllib.error
import urllib.request
from pathlib import Path
from typing import Optional

from .config import TILES_DIR

# No personal data in the User-Agent: it identifies the app, as OSM requires.
# Don't add "offline": OSM blocks user agents that look like bulk "offline"
# downloaders (returns an "Access blocked" image). Memora only caches tiles
# the user actually views, which the policy allows.
_USER_AGENT = "Memora/0.2 (desktop photo manager)"
_TIMEOUT = 10
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"

_OSM_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
_CUSTOM_URL = os.environ.get("MEMORA_TILE_URL")

# SHA-256 of placeholder images providers return instead of a map tile.
# Never cache or serve these.
_PLACEHOLDER_SHA256 = {
    # CARTO "API KEY REQUIRED" (dark_all)
    "cc3f31364a735d9a8179af36b3db7617cdff8bdb0248654ebcc3df91607abedc",
    # CARTO "API KEY REQUIRED" (light_all, rastertiles/voyager)
    "69be4aecf9f814ba45d585801a5aa41e79b16fc88eafec5b1954a9f06a69e6be",
    # OpenStreetMap "403 Access blocked" (served with HTTP 200)
    "109722facb0459991ce2c9983b3ae40232e84be7273aaa454071b50049e3d88b",
}

# Count of outbound tile fetches (cache misses) this session — surfaced in the
# Privacy dashboard so the user can see the app's only network activity.
_request_count = 0


def request_count() -> int:
    return _request_count


def _provider() -> tuple[str, str]:
    """(cache directory name, URL template) for the active provider."""
    if _CUSTOM_URL:
        digest = hashlib.sha1(_CUSTOM_URL.encode("utf-8")).hexdigest()[:10]
        return f"custom-{digest}", _CUSTOM_URL
    return "osm", _OSM_URL


def _valid(z: int, x: int, y: int) -> bool:
    if not (0 <= z <= 19):  # OSM serves zoom 0-19
        return False
    n = 1 << z
    return 0 <= x < n and 0 <= y < n


def _cache_path(z: int, x: int, y: int) -> Path:
    name, _ = _provider()
    return TILES_DIR / name / str(z) / str(x) / f"{y}.png"


def is_placeholder(data: bytes) -> bool:
    return hashlib.sha256(data).hexdigest() in _PLACEHOLDER_SHA256


def _usable(data: Optional[bytes]) -> bool:
    """A real PNG tile, not an error/placeholder image."""
    return bool(data) and data.startswith(_PNG_MAGIC) and not is_placeholder(data)


def get_tile(style: str, z: int, x: int, y: int) -> Optional[bytes]:
    """PNG bytes for a tile, fetching + caching on miss. None if offline and
    uncached, or on error (caller serves a blank tile).

    ``style`` ('light' | 'dark' | 'voyager') is accepted for API compatibility;
    every style uses the same tiles (dark is styled by the renderer).
    """
    if not _valid(z, x, y):
        return None

    path = _cache_path(z, x, y)
    if path.exists() and path.stat().st_size > 0:
        try:
            data = path.read_bytes()
            if _usable(data):
                return data
            path.unlink(missing_ok=True)  # corrupt / placeholder: refetch
        except OSError:
            pass

    _, template = _provider()
    req = urllib.request.Request(
        template.format(z=z, x=x, y=y), headers={"User-Agent": _USER_AGENT}
    )
    global _request_count
    _request_count += 1
    try:
        with urllib.request.urlopen(req, timeout=_TIMEOUT) as resp:
            data = resp.read()
    except (urllib.error.URLError, TimeoutError, OSError):
        return None
    if not _usable(data):
        return None

    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(data)
        tmp.replace(path)
    except OSError:
        pass
    return data


def purge_placeholders() -> int:
    """Delete cached placeholder tiles ("API KEY REQUIRED") left by older
    versions, and the directories they leave empty. Real tiles are kept."""
    removed = 0
    if not TILES_DIR.exists():
        return 0
    for p in TILES_DIR.rglob("*.png"):
        try:
            if p.stat().st_size < 64 * 1024 and is_placeholder(p.read_bytes()):
                p.unlink()
                removed += 1
        except OSError:
            pass
    # prune empty directories, deepest first
    for d in sorted((d for d in TILES_DIR.rglob("*") if d.is_dir()),
                    key=lambda d: len(d.parts), reverse=True):
        try:
            d.rmdir()  # only succeeds when empty
        except OSError:
            pass
    return removed


def cache_stats() -> dict:
    tiles, total = 0, 0
    if TILES_DIR.exists():
        for p in TILES_DIR.rglob("*.png"):
            try:
                total += p.stat().st_size
                tiles += 1
            except OSError:
                pass
    return {"tiles": tiles, "bytes": total}


def clear_cache() -> dict:
    freed = cache_stats()
    if TILES_DIR.exists():
        shutil.rmtree(TILES_DIR, ignore_errors=True)
    TILES_DIR.mkdir(parents=True, exist_ok=True)
    return freed
