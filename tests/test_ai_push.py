import json
from datetime import date, datetime, timedelta

import pytest
from conftest import MEAL

from server import ai, db, push
from server.config import TZ

GOOD = {"calories": 500, "protein_g": 40, "fat_g": 10, "carb_g": 60}


@pytest.fixture
def grok(me, monkeypatch):
    """يرد بدل xAI لمستخدم الذكاء مفتوح له. sent فيها الرسائل اللي أرسلناها."""
    db_run("UPDATE users SET ai_on = true")
    box = {"reply": "", "sent": []}

    def call(model, messages, *a, **k):
        box["sent"].append((model, messages))
        if isinstance(box["reply"], Exception):
            raise box["reply"]
        return box["reply"] if isinstance(box["reply"], str) else json.dumps(box["reply"], ensure_ascii=False)
    monkeypatch.setattr(ai, "_call", call)
    return box


def ask(c, text="رز ودجاج"):
    return c.post("/api/ai/chat", json={"messages": [{"role": "user", "content": text}]})


def test_chat_meal_and_question(me, grok):
    grok["reply"] = {"reply": "تمام", "meal": {"title": "رز ودجاج", **GOOD, "items": [{"name": "رز", "grams": 200, "cal": 260}]}}
    j = ask(me).json()
    assert j["meal"]["cal"] == 500 and j["meal"]["items"][0]["grams"] == 200 and j["left"] == 4
    grok["reply"] = {"reply": "كل تونة", "meal": None}
    assert ask(me).json()["meal"] is None


def test_daily_limit_then_no_call(me, grok):
    grok["reply"] = {"reply": "x", "meal": None}
    assert [ask(me).status_code for _ in range(6)] == [200] * 5 + [429]
    assert len(grok["sent"]) == 5


@pytest.mark.parametrize("reply", ["كلام بدون أرقام", "{bad json}", {"reply": "x", "meal": {**GOOD, "calories": None}},
                                   {"reply": "x", "meal": {**GOOD, "fat_g": -3}}, ai.AIError("busy"), RuntimeError("x")])
def test_failure_returns_the_attempt(me, grok, reply):
    grok["reply"] = reply
    if isinstance(reply, RuntimeError):
        with pytest.raises(RuntimeError):
            ask(me)
    else:
        assert ask(me).status_code == 502
    assert me.get("/api/state").json()["ai"] == 5


def test_call_errors_and_digits(monkeypatch):
    class R:
        status_code, text = 200, ""
        def json(self): return {"choices": [{"message": {"content": " ٢٠٠ جم "}}]}
    r = R()
    monkeypatch.setattr(ai.requests, "post", lambda *a, **k: r)
    assert ai._call("m", [], 5) == "200 جم"
    for status, code in ((429, "busy"), (403, "off"), (500, "down")):
        r.status_code = status
        with pytest.raises(ai.AIError) as e:
            ai._call("m", [], 5)
        assert e.value.code == code


def test_fill(me, grok):
    grok["reply"] = {**GOOD, "serving_g": 120}
    assert me.post("/api/ai/fill", json={"text": "موز", "per100": True}).json()["s"] == 120
    assert "s" not in me.post("/api/ai/fill", json={"text": "كبسة"}).json()


def test_ai_is_locked_until_the_admin_opens_it(me, grok):
    with db.tx() as c:
        c.execute("UPDATE users SET ai_on = false")
    assert me.get("/api/state").json()["aiOn"] is False
    assert ask(me).status_code == me.post("/api/ai/fill", json={"text": "موز"}).status_code == 403
    assert grok["sent"] == []


def test_limit_is_per_user(me, grok):
    grok["reply"] = {"reply": "x", "meal": None}
    limit = lambda n: db_run("UPDATE users SET ai_limit = %s", n)
    limit(0); assert ask(me).status_code == 429
    limit(1); assert ask(me).json()["left"] == 0 and ask(me).status_code == 429
    limit(3); assert ask(me).json()["left"] == 1
    limit(1); assert me.get("/api/state").json()["ai"] == 0


def db_run(sql, *args):
    with db.tx() as c:
        c.execute(sql, args)


def test_cost_is_saved_even_when_the_reply_is_useless(me, monkeypatch):
    db_run("UPDATE users SET ai_on = true")

    class R:
        status_code, text = 200, ""
        body = {"choices": [{"message": {"content": '{"reply": "تمام", "meal": null}'}}],
                "usage": {"prompt_tokens": 600, "completion_tokens": 40, "cost_in_usd_ticks": 1_400_000}}
        def json(self): return self.body
    r = R()
    monkeypatch.setattr(ai.requests, "post", lambda *a, **k: r)
    assert ask(me).status_code == 200
    r.body = {**R.body, "choices": [{"message": {"content": "كلام"}}]}
    assert ask(me).status_code == 502
    r.body = {"choices": R.body["choices"]}  # بدون usage
    assert ask(me).status_code == 200
    r.status_code = 500  # ما انحسب علينا
    assert ask(me).status_code == 502
    with db.tx() as c:
        rows = c.execute("SELECT kind, tokens_in, tokens_out, cost_ticks FROM ai_calls ORDER BY id").fetchall()
    assert [x["cost_ticks"] for x in rows] == [1_400_000, 1_400_000, None]
    assert rows[0]["kind"] == "chat" and rows[0]["tokens_in"] == 600 and rows[0]["tokens_out"] == 40
    assert me.get("/api/state").json()["ai"] == 3


def test_month_report(me, grok):
    assert me.post("/api/ai/report").status_code == 409
    end = date.fromisoformat(me.get("/api/state").json()["today"]).replace(day=1) - timedelta(1)
    for n in range(25):
        me.post("/api/entries", json={**MEAL, "day": str(end - timedelta(n))})
    grok["reply"] = "تقرير الشهر"
    j = me.post("/api/ai/report").json()
    assert j["month"] == str(end.replace(day=1)) and me.get("/api/state").json()["reports"] == {j["month"]: "تقرير الشهر"}
    assert "Logged 25 of" in grok["sent"][0][1][-1]["content"]


# ---------- التذكيرات ----------
@pytest.fixture
def outbox(monkeypatch):
    out = []
    monkeypatch.setattr(push, "send", lambda uid, title, body, url: out.append((title, url)))
    return out


def test_reminders_fire_once_on_time(me, outbox):
    # تاريخ بعيد، عشان "فات وقته اليوم" ما يأثر على الاختبار
    assert me.put("/api/reminders/b", json={"hour": 8, "minute": 25}).status_code == 204
    assert me.put("/api/reminders/w", json={"hour": 8, "minute": 30, "weekday": 5}).status_code == 204
    fri = datetime(2099, 7, 3, 8, 0, tzinfo=TZ)  # الجمعة
    assert fri.isoweekday() == 5
    push.tick(fri.replace(minute=24)); assert outbox == []
    push.tick(fri.replace(minute=25)); push.tick(fri.replace(minute=26))
    assert outbox == [("وقت الفطور", "/#add")]
    push.tick(fri.replace(minute=44)); assert outbox[1:] == [("وقت الوزن", "/#progress-weight")]
    push.tick(fri.replace(minute=25) + timedelta(1)); assert len(outbox) == 3
    push.tick(fri.replace(minute=41) + timedelta(2)); assert len(outbox) == 3  # فات أكثر من ربع ساعة
    assert me.get("/api/state").json()["rem"]["b"] == {"hour": 8, "minute": 25, "weekday": None}
    me.delete("/api/reminders?kind=b"); push.tick(fri.replace(minute=25) + timedelta(3)); assert len(outbox) == 3
    me.delete("/api/reminders"); assert me.get("/api/state").json()["rem"] == {}


def test_time_already_passed_today_waits_for_next_day(me, outbox, monkeypatch):
    from server import main

    class Fixed(datetime):
        @classmethod
        def now(cls, tz=None): return cls(2099, 7, 3, 10, 5, tzinfo=tz)
    monkeypatch.setattr(main, "datetime", Fixed)
    at = datetime(2099, 7, 3, 10, 5, tzinfo=TZ)
    me.put("/api/reminders/b", json={"hour": 10, "minute": 0}); push.tick(at); assert outbox == []
    me.put("/api/reminders/l", json={"hour": 10, "minute": 5}); push.tick(at); assert len(outbox) == 1
    push.tick(at.replace(minute=0) + timedelta(1)); assert len(outbox) == 2


def test_reminder_validation(me):
    assert me.put("/api/reminders/w", json={"hour": 8}).status_code == 422
    assert me.put("/api/reminders/b", json={"hour": 24}).status_code == 422
    assert me.put("/api/reminders/b", json={"hour": 8, "minute": 60}).status_code == 422
    assert me.put("/api/reminders/z", json={"hour": 8}).status_code == 422


def test_push_endpoint_allowlist(me):
    sub = lambda e: me.post("/api/push", json={"endpoint": e, "keys": {"p256dh": "a", "auth": "b"}}).status_code
    assert sub("https://fcm.googleapis.com/fcm/send/abc") == 204
    for bad in ("https://evil.com/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.com/x",
                "https://evil.com#.push.apple.com", "https://127.0.0.1/"):
        assert sub(bad) == 422, bad


def test_month_notice_once_for_subscribers(me, outbox):
    first = datetime(2026, 8, 1, 9, 0, tzinfo=TZ)
    push.tick(first); assert outbox == []
    me.post("/api/push", json={"endpoint": "https://fcm.googleapis.com/x", "keys": {"p256dh": "a", "auth": "b"}})
    push.tick(first); push.tick(first)
    assert outbox == [("تقرير الشهر", "/#progress-month")]
    with db.tx() as c:
        assert c.execute("SELECT month_notified FROM users").fetchone()["month_notified"] == first.date()
