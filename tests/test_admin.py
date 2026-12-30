import pytest
from conftest import ITEM, MEAL
from fastapi.testclient import TestClient

from server import admin, config, db
from server.main import app


@pytest.fixture
def boss(server):
    c = TestClient(app, headers={"X-Sufrah": "1"})
    assert c.post("/api/admin/login", json={"password": "admin-pass"}).status_code == 204
    return c


def test_only_the_password_opens_it(me, boss, monkeypatch):
    out = TestClient(app, headers={"X-Sufrah": "1"})
    for c in (out, me):  # ولا المستخدم المسجل
        assert c.get("/api/admin").status_code == c.get("/api/admin/users/1").status_code == 401
        assert c.put("/api/admin/users/1/ai", json={"on": True, "limit": 9}).status_code == 401
    token = boss.cookies[admin.COOKIE]
    sign = token.split(".")[1]
    for bad in ("", "x", f"9999999999.{sign}", "9999999999.", f"1.{admin._sign('1')}"):
        assert out.get("/api/admin", headers={"Cookie": f"{admin.COOKIE}={bad}"}).status_code == 401, bad
    assert out.get("/api/admin", headers={"Cookie": f"{admin.COOKIE}={token}"}).status_code == 200
    monkeypatch.setattr(config, "ADMIN_PASSWORD", "changed")
    assert boss.get("/api/admin").status_code == 401
    monkeypatch.setattr(config, "ADMIN_PASSWORD", "")
    assert boss.get("/api/admin").status_code == 401
    assert out.post("/api/admin/login", json={"password": ""}).status_code == 503


def test_wrong_passwords_are_limited(server):
    c = TestClient(app, headers={"X-Sufrah": "1"})
    assert [c.post("/api/admin/login", json={"password": "غلط"}).status_code for _ in range(11)] == [401] * 10 + [429]
    assert c.post("/api/admin/login", json={"password": "admin-pass"}).status_code == 429


def test_logout(boss):
    assert boss.get("/api/admin").status_code == 200
    boss.post("/api/admin/logout")
    assert boss.get("/api/admin").status_code == 401


def test_empty_site(boss):
    s = boss.get("/api/admin").json()
    assert s["users"]["all"] == 0 and s["ai"]["cost"] == 0 and s["list"] == [] and len(s["daily"]) == 90


def test_numbers(new, boss):
    a, b, _ = new("aaa"), new("bbb"), new("ccc", ready=False)
    for c in (a, a, b):
        c.post("/api/entries", json=MEAL)
    a.post("/api/items", json=ITEM); b.post("/api/meals", json=MEAL)
    a.post("/api/push", json={"endpoint": "https://fcm.googleapis.com/x", "keys": {"p256dh": "a", "auth": "b"}})
    a.put("/api/reminders/b", json={"hour": 8})
    with db.tx() as c:
        ids = {r["name"]: r["id"] for r in c.execute("SELECT split_part(email, '@', 1) AS name, id FROM users")}
        for ticks, ago in ((10_000_000_000, "0"), (5_000_000_000, "70 days"), (None, "0")):
            c.execute("""INSERT INTO ai_calls (user_id, kind, model, tokens_in, cost_ticks, created_at)
                         VALUES (%s, 'chat', 'm', 10, %s, now() - %s::interval)""", (ids["aaa"], ticks, ago))
        c.execute("UPDATE users SET last_seen = now() - interval '20 days' WHERE id = %s", (ids["ccc"],))
    s = boss.get("/api/admin").json()
    u = s["users"]
    assert (u["all"], u["ready"], u["google"], u["active7"], u["active30"], u["today"]) == (3, 2, 3, 2, 3, 2)
    assert (s["food"]["entries"], s["food"]["items"], s["food"]["meals"]) == (3, 1, 1)
    assert (s["push"]["on"], s["push"]["devices"], s["push"]["reminded"], s["push"]["kinds"]) == (1, 1, 1, {"b": 1})
    assert (s["ai"]["cost"], s["ai"]["month"], s["ai"]["calls"], s["ai"]["unknown"]) == (1.5, 1.0, 3, 1)
    last = s["daily"][-1]
    assert (last["entries"], last["people"], last["joined"], last["cost"]) == (3, 2, 3, 1.0)
    assert s["spread"]["goal"] == {"cut": 2} and s["foods"][0]["n"] == 3
    one = boss.get(f"/api/admin/users/{ids['aaa']}").json()
    assert one["cost"] == 1.5 and one["cal30"] == 1400 and one["days30"] == 1 and one["height"] == 173
    assert boss.get("/api/admin/users/0").status_code == 404


def test_open_ai_and_raise_the_limit(new, boss):
    a, b = new("aaa"), new("bbb")
    assert a.get("/api/state").json()["aiOn"] is False
    uid = next(u["id"] for u in boss.get("/api/admin").json()["list"] if u["email"] == "aaa@gmail.com")
    r = boss.put(f"/api/admin/users/{uid}/ai", json={"on": True, "limit": 40}).json()
    assert r["ai_on"] and r["ai_limit"] == 40
    s = a.get("/api/state").json()
    assert s["aiOn"] and s["ai"] == s["aiLimit"] == 40
    assert b.get("/api/state").json()["aiOn"] is False
    for bad in ({"on": True, "limit": -1}, {"on": True, "limit": 1001}, {"on": True}):
        assert boss.put(f"/api/admin/users/{uid}/ai", json=bad).status_code == 422
    assert boss.put("/api/admin/users/0/ai", json={"on": True, "limit": 5}).status_code == 404
