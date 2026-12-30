import io
from datetime import date, timedelta
from urllib.parse import parse_qs, urlparse

import pytest
from conftest import ITEM, MEAL, PROFILE
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from server import config, db, google
from server.main import app


def today(c):
    return date.fromisoformat(c.get("/api/state").json()["today"])


# ---------- إضافات بدون نت ----------
def test_resent_addition_is_saved_once(me):
    cid = "a" * 32
    for path, body in [("entries", MEAL), ("meals", MEAL), ("items", ITEM)]:
        a = me.post(f"/api/{path}", json={**body, "cid": cid}).json()
        b = me.post(f"/api/{path}", json={**body, "cid": cid, "name": "بعد التعديل"})
        assert b.status_code == 201, b.text
        b = b.json()
        a, b = a.get("entry", a), b.get("entry", b)
        assert a["id"] == b["id"] and b["name"] == "بعد التعديل"
    s = me.get("/api/state").json()
    assert len(s["days"][s["today"]]["e"]) == len(s["meals"]) == len(s["items"]) == 1
    # بدون رقم، كل إضافة مستقلة
    me.post("/api/meals", json=MEAL), me.post("/api/meals", json=MEAL)
    assert len(me.get("/api/state").json()["meals"]) == 3


def test_resent_entry_stays_on_its_day(me):
    day, body = today(me) - timedelta(days=1), {**MEAL, "cid": "b" * 32}
    assert me.post("/api/entries", json={**body, "day": str(day)}).json()["day"] == str(day)
    assert me.post("/api/entries", json=body).json()["day"] == str(day)


def test_same_cid_from_two_users_does_not_mix(new):
    a, b, body = new("aaa"), new("bbb"), {**MEAL, "cid": "c" * 32}
    assert a.post("/api/meals", json=body).json()["id"] != b.post("/api/meals", json=body).json()["id"]
    assert a.get("/api/state").json()["id"] != b.get("/api/state").json()["id"]
    assert a.post("/api/meals", json={**MEAL, "cid": "x"}).status_code == 422


# ---------- الدخول والحماية ----------
def client():
    return TestClient(app, headers={"X-Sufrah": "1"})


def test_google_login_logout_and_back(new, sign_in):
    c = new("saad")
    c.post("/api/entries", json=MEAL)
    assert c.get("/api/state").json()["email"] == "saad@gmail.com"
    assert c.post("/api/logout").status_code == 204
    assert c.get("/api/state").status_code == 401
    # نفس حساب جوجل يرجع لنفس البيانات، حتى لو تغيّر بريده
    assert sign_in(c, "saad", email="new@gmail.com") == "/"
    s = c.get("/api/state").json()
    assert s["ready"] and s["email"] == "new@gmail.com" and len(s["days"][s["today"]]["e"]) == 1


def test_name_starts_from_google_then_the_account_page_wins(server, sign_in):
    c = client()
    sign_in(c, "saad", name="Saad G")
    assert c.get("/api/state").json()["p"]["name"] == "Saad G"
    c.post("/api/onboard", json={"profile": PROFILE})
    c.put("/api/profile", json={**PROFILE, "name": "أبو فهد"})
    sign_in(c, "saad", name="Saad G")
    assert c.get("/api/state").json()["p"]["name"] == "أبو فهد"


def test_callback_needs_the_same_browser(server, monkeypatch):
    monkeypatch.setattr(google, "account", lambda code: pytest.fail("ما المفروض نوصل لجوجل"))
    get = lambda c, **q: c.get("/api/google/callback", params=q, follow_redirects=False).headers["location"]
    assert get(client(), state="x", code="ok") == get(client(), state="", code="ok") == "/?login=expired"
    c = client()
    c.post("/api/google/start", json={})
    assert get(c, state="غلط", code="ok") == "/?login=expired"
    flow = parse_qs(urlparse(c.post("/api/google/start", json={}).json()["url"]).query)["state"][0]
    assert get(c, state=flow, error="access_denied") == "/?login=cancelled"
    assert c.get("/api/state").status_code == 401


class Reply:
    def __init__(self, body, ok=True):
        self.body, self.ok, self.status_code, self.text = body, ok, 200 if ok else 400, str(body)

    def json(self):
        return self.body


def test_google_account_details(monkeypatch):
    sent = {}
    monkeypatch.setattr(google.requests, "post", lambda url, data, **k: sent.update(data) or Reply({"access_token": "t"}))
    info = {"sub": "1", "email": "Saad@Gmail.com", "email_verified": True, "given_name": "سعد", "name": "سعد العلي"}
    monkeypatch.setattr(google.requests, "get", lambda url, **k: Reply(info))
    assert google.account("c") == {"sub": "1", "email": "saad@gmail.com", "name": "سعد"}
    assert sent["code"] == "c" and sent["redirect_uri"] == "http://testserver/api/google/callback"
    info["email_verified"] = False
    assert google.account("c")["email"] == ""
    monkeypatch.setattr(google.requests, "post", lambda url, data, **k: Reply({"error": "invalid_grant"}, ok=False))
    with pytest.raises(google.GoogleError):
        google.account("c")


def test_missing_google_keys(server, monkeypatch):
    monkeypatch.setattr(config, "GOOGLE_CLIENT_ID", "")
    assert client().post("/api/google/start", json={}).status_code == 503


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
                    ("GET", "export/history.xlsx", None), ("POST", "ai/report", None),
                    ("POST", "ai/fill", {"text": "موز"}), ("POST", "weights", {"kg": 80}), ("POST", "push/test", None)]:
        assert c.request(m, f"/api/{p}", json=b).status_code == 401, p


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


def test_email_set_by_hand_links_an_old_account(server, sign_in):
    with db.tx() as t:
        t.execute("INSERT INTO users (name, email, ready) VALUES ('قديم', 'Old@gmail.com', true)")
    c, other = client(), client()
    sign_in(other, "thief", email="")  # بريد غير موثّق ما يربط شيء
    assert other.get("/api/state").json()["p"]["name"] == "thief"
    sign_in(c, "old")
    assert c.get("/api/state").json()["p"]["name"] == "قديم"
    sign_in(other, "second", email="old@gmail.com")  # انربط خلاص، ما ينربط بحساب جوجل ثاني
    assert other.get("/api/state").json()["p"]["name"] == "second"


def test_accounts_cannot_be_deleted(me):
    assert me.delete("/api/account").status_code in (404, 405)
    assert me.get("/api/state").status_code == 200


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
