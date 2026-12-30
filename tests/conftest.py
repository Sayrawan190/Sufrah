"""الاختبارات تشتغل على قاعدة منفصلة، وتمسح جداولها. حدد عنوانها في TEST_DATABASE_URL."""
import os

import psycopg
import pytest

URL = os.environ.get("TEST_DATABASE_URL", "")
if not URL or not psycopg.conninfo.conninfo_to_dict(URL).get("dbname", "").endswith("_test"):
    pytest.exit("حدد TEST_DATABASE_URL لقاعدة ينتهي اسمها بـ _test", 2)
os.environ.update(DATABASE_URL=URL, XAI_API_KEY="test-key", SIGNUP_CODE="", COOKIE_SECURE="0")

from fastapi.testclient import TestClient  # noqa: E402

from server import ai, auth, db, push, setup  # noqa: E402
from server.main import app  # noqa: E402

setup.create_database(URL)
setup.apply_schema(URL)

PROFILE = {"name": "سعد", "gen": "male", "yob": 2003, "h": 173, "w": 80, "act": "moderate", "goal": "cut", "start": 4}
MEAL = {"name": "كبسة دجاج", "desc": "رز ودجاج", "cal": 700, "p": 45, "f": 20, "c": 80, "g": 350}
ITEM = {"name": "رز أبيض", "cal": 130, "p": 2.7, "f": 0.3, "c": 28, "s": 150}


@pytest.fixture(scope="session")
def server():
    # بدون خيط التذكيرات، عشان ما يتداخل مع الاختبارات
    push.loop = lambda stop: None
    with TestClient(app):
        yield


@pytest.fixture(autouse=True)
def clean(server, monkeypatch):
    with db.tx() as c:
        c.execute("TRUNCATE users, imported CASCADE")
    auth._fails.clear()

    def no_network(*a, **k):
        raise AssertionError("اختبار حاول يتصل بالشبكة")
    monkeypatch.setattr(ai.requests, "post", no_network)
    monkeypatch.setattr(push, "webpush", no_network)


@pytest.fixture
def new(server):
    def make(username="saad", ready=True):
        c = TestClient(app, headers={"X-Sufrah": "1"})
        r = c.post("/api/register", json={"username": username, "password": "password1"})
        assert r.status_code == 201, r.text
        if ready:
            assert c.post("/api/onboard", json={"profile": PROFILE}).status_code == 200
        return c
    return make


@pytest.fixture
def me(new):
    return new()
