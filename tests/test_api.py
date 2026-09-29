"""API tests: all modes validate, bad inputs, no-key behaviour. No live Groq calls."""
import os

import pytest
from fastapi.testclient import TestClient

# Ensure no key leaks into tests
os.environ.pop("GROQ_API_KEY", None)

import app as appmod

client = TestClient(appmod.app)

ALL_MODES = ["blog", "social", "instagram", "linkedin", "youtube",
             "rewrite", "summarize", "expand", "tone", "hooks", "ideas"]


def test_modes_list():
    r = client.get("/api/modes")
    assert r.status_code == 200
    j = r.json()
    ids = sorted(m["id"] for m in j["modes"])
    assert ids == sorted(ALL_MODES)
    assert set(j["tones"]) == {"Professional", "Casual", "Funny", "Bold", "Friendly"}
    assert set(j["lengths"]) == {"Short", "Medium", "Long"}


def test_status_unconfigured_without_key():
    appmod.SESSION_KEY = None
    r = client.get("/api/status")
    assert r.status_code == 200
    j = r.json()
    assert j["configured"] is False
    assert j["source"] == "none"


def test_no_key_returns_friendly_503():
    appmod.SESSION_KEY = None
    r = client.post("/api/generate", json={
        "mode": "blog", "topic": "Habits for focus", "tone": "Professional", "length": "Medium"})
    assert r.status_code == 503
    assert "key" in r.json()["error"].lower()


@pytest.mark.parametrize("mode", ALL_MODES)
def test_all_modes_pass_validation_stage(mode):
    """With no key, every valid mode must reach the no-key branch (503),
    proving whitelist validation passes for all 11 modes."""
    appmod.SESSION_KEY = None
    r = client.post("/api/generate", json={
        "mode": mode, "topic": "Test topic for validation", "tone": "Casual", "length": "Short"})
    assert r.status_code == 503, f"mode {mode} failed validation: {r.text}"


def test_bad_mode_400():
    appmod.SESSION_KEY = None
    r = client.post("/api/generate", json={
        "mode": "nope", "topic": "x", "tone": "Professional", "length": "Medium"})
    assert r.status_code == 400
    assert "unknown mode" in r.json()["error"].lower()


def test_bad_tone_and_length_400():
    r = client.post("/api/generate", json={
        "mode": "blog", "topic": "x", "tone": "Royal", "length": "Medium"})
    assert r.status_code == 400
    r = client.post("/api/generate", json={
        "mode": "blog", "topic": "x", "tone": "Professional", "length": "Huge"})
    assert r.status_code == 400


def test_empty_and_long_input_422_or_400():
    r = client.post("/api/generate", json={
        "mode": "blog", "topic": "   ", "tone": "Professional", "length": "Medium"})
    assert r.status_code in (400, 422)
    r = client.post("/api/generate", json={
        "mode": "blog", "topic": "x" * 3001, "tone": "Professional", "length": "Medium"})
    assert r.status_code in (400, 422)


def test_history_endpoints():
    r = client.get("/api/history")
    assert r.status_code == 200
    assert "history" in r.json()
    r = client.delete("/api/history")
    assert r.status_code == 200
    assert r.json()["ok"] is True


def test_key_empty_rejected():
    r = client.post("/api/key", json={"key": ""})
    assert r.status_code == 200
    assert r.json()["ok"] is False


def test_remove_key_ok():
    r = client.delete("/api/key")
    assert r.status_code == 200
    assert r.json()["ok"] is True
