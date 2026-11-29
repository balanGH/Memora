"""The backend's "parent app died" watchdog.

It used to block reading a stdin pipe, which on Windows stalled every later
DLL load (``import onnxruntime`` hung, then no new thread could start), so a
scan request froze the whole API. It now waits on the parent process.
"""
from __future__ import annotations

import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

from app.main import wait_for_process_exit


def test_returns_when_the_process_exits():
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(1.0)"])
    t0 = time.time()
    assert wait_for_process_exit(child.pid) is True
    assert 0.5 < time.time() - t0 < 15
    child.wait(5)


def test_keeps_waiting_while_the_process_lives():
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
    try:
        done = threading.Event()
        threading.Thread(target=lambda: (wait_for_process_exit(child.pid), done.set()), daemon=True).start()
        assert not done.wait(1.5)  # parent alive: no shutdown
        child.kill()
        assert done.wait(10)  # parent gone: watchdog fires
    finally:
        child.kill()


@pytest.mark.skipif(sys.platform != "win32", reason="Windows process handles")
def test_unknown_pid_cannot_be_watched():
    # PIDs are multiples of 4 on Windows; 0x7FFFFFFC is never a live process.
    assert wait_for_process_exit(0x7FFFFFFC) is False


@pytest.mark.skipif(sys.platform != "win32", reason="the deadlock was Windows-specific")
def test_dll_import_not_blocked_while_watching():
    """Regression: a native-extension import in a fresh process must finish
    while the watchdog is waiting (it hung with the old stdin reader)."""
    backend_dir = str(Path(__file__).resolve().parents[1])  # not the cwd
    code = (
        "import os, sys, threading, time;"
        f"sys.path.insert(0, {backend_dir!r});"
        "from app.main import wait_for_process_exit;"
        "threading.Thread(target=wait_for_process_exit, args=(os.getppid(),), daemon=True).start();"
        "time.sleep(0.3); import sqlite3, ssl, ctypes, _decimal; print('imported')"
    )
    out = subprocess.run([sys.executable, "-c", code], stdin=subprocess.PIPE,
                         capture_output=True, text=True, timeout=30)
    assert "imported" in out.stdout
