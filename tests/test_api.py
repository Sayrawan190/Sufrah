import io
from datetime import date, timedelta

import pytest
from conftest import ITEM, MEAL, PROFILE
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from server import config, db
from server.claim import make_code
from server.main import app


def today(c):
    return date.fromisoformat(c.get("/api/state").json()["today"])


# ---------- الدخول والحماية ----------
def test_register_login_logout(new):
    c = new("Saad")
    assert c.get("/api/state").json()["username"] == "saad"
    assert c.post("/api/logout").status_code == 204
    assert c.get("/api/state").status_code == 401
    assert c.post("/api/login", json={"username": "saad", "password": "wrong-one"}).status_code == 401
    assert c.post("/api/login", json={"username": "SAAD", "password": "password1"}).json()["ready"]


def test_logout_kills_the_session_itself(me):
    token = me.cookies["sufrah"]
    me.post("/api/logout")
    assert TestClient(app, cookies={"sufrah": token}).get("/api/state").status_code == 401


def test_writes_need_the_custom_header(me):
    r = TestClient(app, cookies={"sufrah": me.cookies["sufrah"]}).post("/api/entries", json=MEAL)
    assert r.status_code == 403


def test_every_private_route_needs_login(server):
    c = TestClient(app, headers={"X-Sufrah": "1"})
    for m, p, b in [("GET", "state", None), ("GET", "days?before=2026-01-01", None), ("POST", "entries", MEAL),
                    ("POST", "meals", MEAL), ("POST", "items", ITEM), ("DELETE", "items/1", None),
                    ("DELETE", "account", None), ("GET", "export/history.xlsx", None), ("POST", "ai/report", None),
                    ("POST", "ai/label", None), ("POST", "weights", {"kg": 80}), ("POST", "push/test", None)]:
        assert c.request(m, f"/api/{p}", json=b).status_code == 401, p


def test_login_throttle(new):
    c = new()
    for _ in range(10):
        assert c.post("/api/login", json={"username": "saad", "password": "nope"}).status_code == 401
    assert c.post("/api/login", json={"username": "saad", "password": "password1"}).status_code == 429


def test_signup_code(server, monkeypatch):
    monkeypatch.setattr(config, "SIGNUP_CODE", "secret")
    c = TestClient(app, headers={"X-Sufrah": "1"})
    assert c.get("/api/config").json() == {"signupCode": True}
    b = {"username": "x_1", "password": "password1"}
    assert c.post("/api/register", json=b).status_code == 403
    assert c.post("/api/register", json={**b, "code": "secret"}).status_code == 201


def test_duplicate_username(new):
    new("saad")
    c = TestClient(app, headers={"X-Sufrah": "1"})
    assert c.post("/api/register", json={"username": "Saad", "password": "password1"}).status_code == 409


def test_users_cannot_touch_each_other(new):
    a, b = new("aaa"), new("bbb")
    e = a.post("/api/entries", json=MEAL).json()["entry"]["id"]
    m, i = a.post("/api/meals", json=MEAL).json()["id"], a.post("/api/items", json=ITEM).json()["id"]
    for path, body in [(f"entries/{e}", MEAL), (f"meals/{m}", MEAL), (f"items/{i}", ITEM)]:
        assert b.put(f"/api/{path}", json=body).status_code == 404
        assert b.delete(f"/api/{path}").status_code == 404
    s, o = a.get("/api/state").json(), b.get("/api/state").json()
    assert len(s["days"][s["today"]]["e"]) == len(s["meals"]) == len(s["items"]) == 1
    assert not o["days"].get(o["today"], {"e": []})["e"] and not o["meals"] and not o["items"]


def test_claim_code_links_bot_user_once(server):
    with db.tx() as c:
        uid = c.execute("INSERT INTO users (legacy_chat_id, name, ready) VALUES (77, 'قديم', true) RETURNING id").fetchone()["id"]
        code = make_code(c, 77)
        assert make_code(c, 78) is None
    c = TestClient(app, headers={"X-Sufrah": "1"})
    b = {"username": "old_one", "password": "password1", "code": code.lower()}
    assert c.post("/api/claim", json={**b, "code": "WRONG"}).status_code == 403
    assert c.post("/api/claim", json=b).json()["p"]["name"] == "قديم"
    assert c.post("/api/claim", json=b).status_code == 403
    with db.tx() as t:
        assert t.execute("SELECT username FROM users WHERE id = %s", (uid,)).fetchone()["username"] == "old_one"


def test_delete_account_removes_everything(me):
    me.post("/api/entries", json=MEAL); me.post("/api/items", json=ITEM); me.post("/api/weights", json={"kg": 80})
    assert me.delete("/api/account").status_code == 204
    with db.tx() as c:
        for t in ("users", "sessions", "days", "entries", "items", "weights"):
            assert c.execute(f"SELECT count(*) n FROM {t}").fetchone()["n"] == 0, t


# ---------- الوجبات والأهداف ----------
def test_entry_add_edit_delete(me):
    r = me.post("/api/entries", json=MEAL)
    assert r.status_code == 201
    e = r.json()["entry"]
    assert {k: e[k] for k in MEAL} == MEAL
    assert me.put(f"/api/entries/{e['id']}", json={**MEAL, "cal": 500}).json()["cal"] == 500
    assert me.delete(f"/api/entries/{e['id']}").status_code == 204
    assert me.delete(f"/api/entries/{e['id']}").status_code == 404


@pytest.mark.parametrize("bad", [{"cal": -1}, {"cal": 0}, {"cal": 99999}, {"name": " "}, {"p": "x"}, {"g": -5}])
def test_bad_entries_rejected(me, bad):
    assert me.post("/api/entries", json={**MEAL, **bad}).status_code == 422


def test_no_future_days_but_past_ones_work(me):
    d = today(me)
    assert me.post("/api/entries", json={**MEAL, "day": str(d + timedelta(1))}).status_code == 422
    assert me.post("/api/entries", json={**MEAL, "day": str(d - timedelta(1))}).status_code == 201


def test_new_target_keeps_old_days(me):
    d = today(me)
    old = me.get("/api/state").json()["t"]["cal"]
    for x in (d, d - timedelta(1)):
        me.post("/api/entries", json={**MEAL, "day": str(x)})
    s = me.put("/api/targets", json={"targets": {"cal": 1800, "p": 150, "f": 50, "c": 180}}).json()
    assert s["days"][str(d)]["t"]["cal"] == 1800 and s["days"][str(d - timedelta(1))]["t"]["cal"] == old
    assert me.put("/api/targets", json={}).json()["t"]["cal"] == old


def test_deleting_saved_item_keeps_history(me):
    i = me.post("/api/items", json=ITEM).json()["id"]
    me.post("/api/entries", json={**MEAL, "name": ITEM["name"]})
    assert me.delete(f"/api/items/{i}").status_code == 204
    s = me.get("/api/state").json()
    assert not s["items"] and len(s["days"][s["today"]]["e"]) == 1


def test_weight_replaces_same_day_and_updates_profile(me):
    me.post("/api/weights", json={"kg": 79})
    s = me.post("/api/weights", json={"kg": 78.5}).json()
    assert [x["w"] for x in s["w"]] == [78.5] and s["p"]["w"] == 78.5
    s = me.put("/api/profile", json={**PROFILE, "w": 78.5, "goal": "bulk"}).json()
    assert s["p"]["goal"] == "bulk" and len(s["w"]) == 1


def test_older_days_page(me):
    d = today(me)
    for n in range(101, 171):
        me.post("/api/entries", json={**MEAL, "day": str(d - timedelta(n))})
    assert str(d - timedelta(101)) not in me.get("/api/state").json()["days"]
    a = me.get(f"/api/days?before={d - timedelta(100)}").json()
    assert len(a) == 60
    b = me.get(f"/api/days?before={min(a)}").json()
    assert len(b) == 10 and not set(a) & set(b)
    assert me.get(f"/api/days?before={min(b)}").json() == {}


def test_export(me):
    me.post("/api/entries", json=MEAL); me.post("/api/entries", json=MEAL)
    ws = load_workbook(io.BytesIO(me.get("/api/export/history.xlsx").content)).active
    assert ws.max_row == 2 and ws["B2"].value == 1400
    assert load_workbook(io.BytesIO(me.get("/api/export/weight.xlsx").content)).active["B2"].value == 80
    assert me.get("/api/export/other.xlsx").status_code == 422


def test_pages_and_headers(server):
    r = TestClient(app).get("/")
    assert r.status_code == 200 and "frame-ancestors 'none'" in r.headers["content-security-policy"]
    for p in ("js/app.js", "css/app.css", "sw.js", "manifest.webmanifest", "img/logo.svg", "img/icon-192.png",
              "img/icon-512.png", "img/icon-maskable.png", "fonts/baloo-arabic.woff2"):
        assert TestClient(app).get(f"/{p}").status_code == 200, p
    assert TestClient(app).get("/../.env").status_code == 404
