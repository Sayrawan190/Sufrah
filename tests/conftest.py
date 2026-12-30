"""الاختبارات تشتغل على قاعدة منفصلة، وتمسح جداولها. حدد عنوانها في TEST_DATABASE_URL."""
import os
from urllib.parse import parse_qs, urlparse

import psycopg
import pytest

URL = os.environ.get("TEST_DATABASE_URL", "")
if not URL or not psycopg.conninfo.conninfo_to_dict(URL).get("dbname", "").endswith("_test"):
    pytest.exit("حدد TEST_DATABASE_URL لقاعدة ينتهي اسمها بـ _test", 2)
os.environ.update(DATABASE_URL=URL, XAI_API_KEY="test-key", ADMIN_PASSWORD="admin-pass", COOKIE_SECURE="0",
                  GOOGLE_CLIENT_ID="test-id", GOOGLE_CLIENT_SECRET="test-secret", SITE_URL="http://testserver")

from fastapi.testclient import TestClient  # noqa: E402

from server import ai, auth, db, google, push, setup  # noqa: E402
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
    monkeypatch.setattr(ai.requests, "get", no_network)
    monkeypatch.setattr(push, "webpush", no_network)


@pytest.fixture
def sign_in(monkeypatch):
    """يمر على خطوات الدخول كاملة مع جوجل وهمي، ويرجع وين وصل المستخدم."""
    def go(c, who="saad", **google_says):
        r = c.post("/api/google/start")
        assert r.status_code == 200, r.text
        flow = parse_qs(urlparse(r.json()["url"]).query)["state"][0]
        g = {"sub": f"id-{who}", "email": f"{who}@gmail.com", "name": who, **google_says}
        monkeypatch.setattr(google, "account", lambda code: g)
        r = c.get("/api/google/callback", params={"state": flow, "code": "ok"}, follow_redirects=False)
        assert r.status_code == 303
        return r.headers["location"]
    return go


@pytest.fixture
def new(server, sign_in):
    def make(username="saad", ready=True):
        c = TestClient(app, headers={"X-Sufrah": "1"})
        assert sign_in(c, username) == "/"
        if ready:
            assert c.post("/api/onboard", json={"profile": PROFILE}).status_code == 200
        return c
    return make


@pytest.fixture
def me(new):
    return new()
