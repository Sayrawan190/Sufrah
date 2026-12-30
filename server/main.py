import io
import logging
import secrets
import threading
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from openpyxl import Workbook
from pydantic import BaseModel, Field, StringConstraints

from . import admin, ai, auth, config, db, google, nutrition, push, setup
from .auth import User

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
log = logging.getLogger("sufrah")
RECENT_DAYS = 100


@asynccontextmanager
async def lifespan(_):
    db.open_pool()
    with db.tx() as c:  # يضيف أي عمود أو جدول جديد مع التحديث
        c.execute(setup.SCHEMA)
    push.public_key()
    stop = threading.Event()
    threading.Thread(target=push.loop, args=(stop,), daemon=True).start()
    yield
    stop.set()
    db.close_pool()


app = FastAPI(title="Sufrah", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(admin.router)
app.add_middleware(GZipMiddleware, minimum_size=1000)


@app.middleware("http")
async def guard(request: Request, call_next):
    api = request.url.path.startswith("/api/")
    # رأس خاص ما تقدر صفحة من موقع ثاني ترسله، يحمي من CSRF
    if api and request.method != "GET" and request.headers.get("x-sufrah") != "1":
        return JSONResponse({"detail": "طلب غير مسموح."}, 403)
    r = await call_next(request)
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["Referrer-Policy"] = "same-origin"
    r.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
        "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
    r.headers["Cache-Control"] = "no-store" if api else "no-cache"
    return r


@app.exception_handler(RequestValidationError)
async def invalid(_, exc):
    return JSONResponse({"detail": "فيه رقم أو خانة غير صحيحة. راجعها وجرّب."}, 422)


# ---------- أشكال البيانات ----------
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)]
Cid = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")] | None  # رقم الإضافة من الجهاز


def F(lo, hi, **k):
    return Field(ge=lo, le=hi, allow_inf_nan=False, **k)


class Meal(BaseModel):
    name: Name
    desc: Text = ""
    cal: float = F(0.1, 5000)
    p: float = F(0, 500)
    f: float = F(0, 500)
    c: float = F(0, 1000)
    g: float = F(0, 5000, default=0)


class NewMeal(Meal):
    cid: Cid = None


class Entry(NewMeal):
    day: date | None = None


class Item(BaseModel):
    name: Name
    cal: float = F(0, 900)
    p: float = F(0, 100)
    f: float = F(0, 100)
    c: float = F(0, 100)
    s: float = F(1, 2000)


class NewItem(Item):
    cid: Cid = None


class Profile(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
    gen: Literal["male", "female"]
    yob: int = F(1930, 2100)
    h: float = F(120, 230)
    w: float = F(30, 250)
    act: Literal["low", "light", "moderate", "high", "very_high"]
    goal: Literal["cut", "maintain", "bulk"]
    start: int = F(0, 23)


class Targets(BaseModel):
    cal: float = F(1, 10000)
    p: float = F(0, 1000)
    f: float = F(0, 1000)
    c: float = F(0, 2000)


class Onboard(BaseModel):
    profile: Profile
    targets: Targets | None = None  # بدونها ينحسب تلقائي


class SetTargets(BaseModel):
    targets: Targets | None = None


class Weight(BaseModel):
    kg: float = F(30, 250)


class Reminder(BaseModel):
    hour: int = F(0, 23)
    minute: int = F(0, 59, default=0)
    weekday: int | None = F(0, 6, default=None)


class Turn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class Chat(BaseModel):
    messages: list[Turn] = Field(min_length=1, max_length=12)


class Fill(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=400)]
    per100: bool = False


class SubKeys(BaseModel):
    p256dh: str = Field(max_length=200)
    auth: str = Field(max_length=100)


class Sub(BaseModel):
    endpoint: str = Field(max_length=1000)
    keys: SubKeys


# ---------- مساعدات ----------
ENTRY = "id, name, note AS desc, cal, p, f, c, grams AS g"
MEAL = "id, name, note AS desc, cal, p, f, c, grams AS g"
ITEM = "id, name, cal, p, f, c, serving AS s"
# نفس الإضافة انرسلت مرة ثانية: نعتمد آخر قيم ونرجّع نفس الصف
SAME = "ON CONFLICT (user_id, cid) DO UPDATE SET name=EXCLUDED.name, cal=EXCLUDED.cal, p=EXCLUDED.p, f=EXCLUDED.f, c=EXCLUDED.c"
SAME_MEAL = f"{SAME}, note=EXCLUDED.note, grams=EXCLUDED.grams"
SAME_ITEM = f"{SAME}, serving=EXCLUDED.serving"


def today_of(u) -> date:
    return nutrition.food_day(u["day_start"])


def targets_of(u) -> dict:
    return {"cal": u["t_cal"], "p": u["t_p"], "f": u["t_f"], "c": u["t_c"]}


def ensure_day(c, uid: int, day: date):
    c.execute("""INSERT INTO days SELECT id, %s, t_cal, t_p, t_f, t_c FROM users WHERE id = %s
                 ON CONFLICT DO NOTHING""", (day, uid))


def days_between(c, uid: int, a: date, b: date) -> dict:
    out = {d["day"].isoformat(): {"t": {"cal": d["t_cal"], "p": d["t_p"], "f": d["t_f"], "c": d["t_c"]}, "e": []}
           for d in c.execute("SELECT * FROM days WHERE user_id = %s AND day BETWEEN %s AND %s", (uid, a, b))}
    for e in c.execute(f"SELECT day, {ENTRY} FROM entries WHERE user_id = %s AND day BETWEEN %s AND %s ORDER BY id",
                       (uid, a, b)):
        out[e.pop("day").isoformat()]["e"].append(e)
    return out


def ai_left(c, uid: int, day: date) -> int:
    r = c.execute("""SELECT ai_limit - coalesce((SELECT n FROM ai_usage WHERE user_id = users.id AND day = %s
                     AND kind = 'text'), 0) AS n FROM users WHERE id = %s""", (day, uid)).fetchone()
    return max(0, r["n"])


def found(row):
    if not row:
        raise HTTPException(404, "ما لقيتها. يمكن انحذفت من جهاز ثاني.")
    return row


def set_targets(c, uid: int, t: dict, day: date):
    """الهدف الجديد يبدأ من اليوم، والأيام السابقة تبقى على هدفها."""
    v = (t["cal"], t["p"], t["f"], t["c"], uid)
    c.execute("UPDATE users SET t_cal=%s, t_p=%s, t_f=%s, t_c=%s WHERE id=%s", v)
    c.execute("UPDATE days SET t_cal=%s, t_p=%s, t_f=%s, t_c=%s WHERE user_id=%s AND day>=%s", (*v, day))


def auto_targets(u) -> dict:
    return nutrition.targets(u["gender"], u["birth_year"], u["height"], u["weight"], u["activity"], u["goal"])


def save_profile(c, uid: int, p: Profile) -> dict:
    if p.yob > datetime.now(config.TZ).year - 1:
        raise HTTPException(422, "سنة الميلاد غير صحيحة.")
    return c.execute("""UPDATE users SET name=%s, gender=%s, birth_year=%s, height=%s, weight=%s, activity=%s, goal=%s,
                        day_start=%s WHERE id=%s RETURNING *""",
                     (p.name, p.gen, p.yob, p.h, p.w, p.act, p.goal, p.start, uid)).fetchone()


def save_weight(c, uid: int, day: date, kg: float):
    c.execute("INSERT INTO weights VALUES (%s,%s,%s) ON CONFLICT (user_id, day) DO UPDATE SET kg = EXCLUDED.kg",
              (uid, day, kg))
    c.execute("UPDATE users SET weight = %s WHERE id = %s", (kg, uid))


def state(c, uid: int) -> dict:
    u = c.execute("SELECT * FROM users WHERE id = %s", (uid,)).fetchone()
    today = today_of(u)
    q = lambda sql: c.execute(sql, (uid,)).fetchall()
    return {
        "id": u["id"], "today": today.isoformat(), "ready": u["ready"], "email": u["email"],
        "p": {"name": u["name"], "gen": u["gender"], "yob": u["birth_year"], "h": u["height"], "w": u["weight"],
              "act": u["activity"], "goal": u["goal"], "start": u["day_start"]},
        "t": targets_of(u), "days": days_between(c, uid, today - timedelta(days=RECENT_DAYS), today),
        "items": q(f"SELECT {ITEM} FROM items WHERE user_id = %s ORDER BY id"),
        "meals": q(f"SELECT {MEAL} FROM meals WHERE user_id = %s ORDER BY id"),
        "w": [{"d": r["day"].isoformat(), "w": r["kg"]}
              for r in q("SELECT day, kg FROM weights WHERE user_id = %s ORDER BY day")],
        "rem": {r["kind"]: {"hour": r["hour"], "minute": r["minute"], "weekday": r["weekday"]}
                for r in q("SELECT kind, hour, minute, weekday FROM reminders WHERE user_id = %s")},
        "ai": ai_left(c, uid, today), "aiLimit": u["ai_limit"], "aiOn": bool(config.XAI_API_KEY) and u["ai_on"],
        "pushKey": push.public_key(),
        "reports": {r["month"].isoformat(): r["body"]
                    for r in q("SELECT month, body FROM reports WHERE user_id = %s ORDER BY month DESC LIMIT 3")},
    }


# ---------- الحساب ----------
@app.post("/api/google/start")
def google_start(response: Response):
    """يرجع رابط جوجل، ويحفظ في المتصفح رمز نتأكد منه لما يرجع."""
    if not google.ready():
        raise HTTPException(503, "الدخول بجوجل غير مفعّل. ناقص مفتاح جوجل في السيرفر.")
    flow = secrets.token_urlsafe(24)
    response.set_cookie(auth.FLOW, flow, max_age=600, httponly=True, samesite="lax", secure=config.COOKIE_SECURE,
                        path="/api/google")
    return {"url": google.login_url(flow)}


@app.get(google.CALLBACK)
def google_callback(request: Request, state: str = "", code: str = ""):
    """جوجل يرجّع المستخدم هنا. أي مشكلة ترجع لصفحة الدخول مع سببها."""
    def back(why=""):
        r = RedirectResponse(f"/?login={why}" if why else "/", 303)
        r.delete_cookie(auth.FLOW, path="/api/google")
        return r

    flow = request.cookies.get(auth.FLOW, "")
    if not flow or not auth.same(flow, state):
        return back("expired")
    if not code:
        return back("cancelled")
    try:
        g = google.account(code)
    except google.GoogleError as e:
        log.warning("google login: %s", e)
        return back("failed")
    with db.tx() as c:
        r = back()
        auth.start_session(c, auth.google_user(c, g), r)
    return r


@app.post("/api/logout", status_code=204)
def logout(request: Request, response: Response):
    token = request.cookies.get(auth.COOKIE)
    if token:
        with db.tx() as c:
            c.execute("DELETE FROM sessions WHERE token_hash = %s", (auth.sha(token),))
    response.delete_cookie(auth.COOKIE, path="/")


@app.get("/api/state")
def get_state(u=User):
    with db.tx() as c:
        return state(c, u["id"])


@app.post("/api/onboard")
def onboard(b: Onboard, u=User):
    with db.tx() as c:
        row = save_profile(c, u["id"], b.profile)
        day = today_of(row)
        set_targets(c, u["id"], b.targets.model_dump() if b.targets else auto_targets(row), day)
        save_weight(c, u["id"], day, b.profile.w)
        c.execute("UPDATE users SET ready = true WHERE id = %s", (u["id"],))
        return state(c, u["id"])


@app.put("/api/profile")
def put_profile(b: Profile, u=User):
    with db.tx() as c:
        row = save_profile(c, u["id"], b)
        if b.w != u["weight"]:
            save_weight(c, u["id"], today_of(row), b.w)
        return state(c, u["id"])


@app.put("/api/targets")
def put_targets(b: SetTargets, u=User):
    if not b.targets and not u["ready"]:
        raise HTTPException(409, "كمّل معلوماتك أول.")
    with db.tx() as c:
        set_targets(c, u["id"], b.targets.model_dump() if b.targets else auto_targets(u), today_of(u))
        return state(c, u["id"])


# ---------- الوجبات ----------
@app.post("/api/entries", status_code=201)
def add_entry(b: Entry, u=User):
    today = today_of(u)
    day = b.day or today
    if day > today:
        raise HTTPException(422, "ما تقدر تسجل ليوم ما جاء.")
    with db.tx() as c:
        ensure_day(c, u["id"], day)
        e = c.execute(f"""INSERT INTO entries (user_id, day, name, note, cal, p, f, c, grams, cid)
                          VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) {SAME_MEAL} RETURNING day, {ENTRY}""",
                      (u["id"], day, b.name, b.desc, b.cal, b.p, b.f, b.c, b.g, b.cid)).fetchone()
        return {"day": e.pop("day").isoformat(), "entry": e}


@app.put("/api/entries/{id}")
def edit_entry(id: int, b: Meal, u=User):
    with db.tx() as c:
        return found(c.execute(f"""UPDATE entries SET name=%s, note=%s, cal=%s, p=%s, f=%s, c=%s, grams=%s
                                   WHERE id=%s AND user_id=%s RETURNING {ENTRY}""",
                               (b.name, b.desc, b.cal, b.p, b.f, b.c, b.g, id, u["id"])).fetchone())


@app.delete("/api/entries/{id}", status_code=204)
def delete_entry(id: int, u=User):
    with db.tx() as c:
        found(c.execute("DELETE FROM entries WHERE id=%s AND user_id=%s RETURNING id", (id, u["id"])).fetchone())


@app.get("/api/days")
def older_days(before: date, u=User):
    """صفحة أقدم من السجل."""
    with db.tx() as c:
        row = c.execute("""SELECT min(day) AS a FROM (SELECT DISTINCT day FROM entries WHERE user_id = %s AND day < %s
                           ORDER BY day DESC LIMIT 60) x""", (u["id"], before)).fetchone()
        return days_between(c, u["id"], row["a"], before - timedelta(days=1)) if row["a"] else {}


@app.post("/api/meals", status_code=201)
def add_meal(b: NewMeal, u=User):
    with db.tx() as c:
        return c.execute(f"""INSERT INTO meals (user_id, name, note, cal, p, f, c, grams, cid)
                             VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) {SAME_MEAL} RETURNING {MEAL}""",
                         (u["id"], b.name, b.desc, b.cal, b.p, b.f, b.c, b.g, b.cid)).fetchone()


@app.put("/api/meals/{id}")
def edit_meal(id: int, b: Meal, u=User):
    with db.tx() as c:
        return found(c.execute(f"""UPDATE meals SET name=%s, note=%s, cal=%s, p=%s, f=%s, c=%s, grams=%s
                                   WHERE id=%s AND user_id=%s RETURNING {MEAL}""",
                               (b.name, b.desc, b.cal, b.p, b.f, b.c, b.g, id, u["id"])).fetchone())


@app.post("/api/items", status_code=201)
def add_item(b: NewItem, u=User):
    with db.tx() as c:
        return c.execute(f"""INSERT INTO items (user_id, name, cal, p, f, c, serving, cid)
                             VALUES (%s,%s,%s,%s,%s,%s,%s,%s) {SAME_ITEM} RETURNING {ITEM}""",
                         (u["id"], b.name, b.cal, b.p, b.f, b.c, b.s, b.cid)).fetchone()


@app.put("/api/items/{id}")
def edit_item(id: int, b: Item, u=User):
    with db.tx() as c:
        return found(c.execute(f"""UPDATE items SET name=%s, cal=%s, p=%s, f=%s, c=%s, serving=%s
                                   WHERE id=%s AND user_id=%s RETURNING {ITEM}""",
                               (b.name, b.cal, b.p, b.f, b.c, b.s, id, u["id"])).fetchone())


@app.delete("/api/{kind}/{id}", status_code=204)
def delete_saved(kind: Literal["meals", "items"], id: int, u=User):
    # البوت كان يحذف مع الصنف كل وجباته السابقة. هنا السجل يبقى.
    with db.tx() as c:
        found(c.execute(f"DELETE FROM {kind} WHERE id=%s AND user_id=%s RETURNING id", (id, u["id"])).fetchone())


# ---------- الوزن والتذكيرات ----------
@app.post("/api/weights")
def add_weight(b: Weight, u=User):
    with db.tx() as c:
        save_weight(c, u["id"], today_of(u), b.kg)
        return state(c, u["id"])


@app.put("/api/reminders/{kind}", status_code=204)
def put_reminder(kind: Literal["b", "l", "d", "s", "w"], b: Reminder, u=User):
    if (kind == "w") != (b.weekday is not None):
        raise HTTPException(422, "اختر يوم تذكير الوزن.")
    now = datetime.now(config.TZ)
    # لو الوقت فات اليوم، يبدأ من المرة الجاية بدل ما يرسل فورًا
    passed = now.date() if (b.hour, b.minute) < (now.hour, now.minute) else None
    with db.tx() as c:
        c.execute("""INSERT INTO reminders (user_id, kind, hour, minute, weekday, last_sent) VALUES (%s,%s,%s,%s,%s,%s)
                     ON CONFLICT (user_id, kind) DO UPDATE SET hour=EXCLUDED.hour, minute=EXCLUDED.minute,
                     weekday=EXCLUDED.weekday, last_sent=EXCLUDED.last_sent""",
                  (u["id"], kind, b.hour, b.minute, b.weekday, passed))


@app.delete("/api/reminders", status_code=204)
def clear_reminders(u=User, kind: Literal["b", "l", "d", "s", "w"] | None = None):
    with db.tx() as c:
        c.execute("DELETE FROM reminders WHERE user_id = %s AND (%s::text IS NULL OR kind = %s)", (u["id"], kind, kind))


@app.post("/api/push", status_code=204)
def subscribe(b: Sub, u=User):
    if not push.allowed(b.endpoint):
        raise HTTPException(422, "متصفحك يستخدم خدمة إشعارات غير مدعومة.")
    with db.tx() as c:
        c.execute("""INSERT INTO push_subs VALUES (%s,%s,%s,%s) ON CONFLICT (endpoint)
                     DO UPDATE SET user_id=EXCLUDED.user_id, p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth""",
                  (b.endpoint, u["id"], b.keys.p256dh, b.keys.auth))


@app.post("/api/push/test")
def push_test(u=User):
    return {"sent": push.send(u["id"], "سفرة", "التنبيهات شغالة على هذا الجهاز.", "/#today")}


# ---------- الذكاء ----------
AI_TEXT = {"off": "الذكاء غير مفعّل. تأكد من مفتاح xAI في السيرفر.", "busy": "الخدمة مضغوطة الحين. جرّب بعد شوي.",
           "bad": "ما طلعت أرقام واضحة. جرّب وصف أو صورة أوضح.", "down": "ما قدرت أوصل للذكاء. جرّب مرة ثانية."}


def run_ai(u, kind: str, work):
    """يحجز محاولة قبل الاتصال ويرجعها لو فشل، ويسجل التكلفة في الحالتين."""
    if not u["ai_on"]:
        raise HTTPException(403, "الذكاء غير مفتوح لحسابك.")
    day = today_of(u)
    with db.tx() as c:
        ok = c.execute("""INSERT INTO ai_usage SELECT %s, %s, 'text', 1 WHERE %s > 0 ON CONFLICT (user_id, day, kind)
                          DO UPDATE SET n = ai_usage.n + 1 WHERE ai_usage.n < %s RETURNING n""",
                       (u["id"], day, u["ai_limit"], u["ai_limit"])).fetchone()
    if not ok:
        raise HTTPException(429, "خلص حدك اليومي من الذكاء. سجّل يدوي، أو ارجع بكرة.")
    calls = []
    token = ai.billed.set(calls)
    try:
        result = work()
    except Exception as e:
        with db.tx() as c:
            c.execute("UPDATE ai_usage SET n = n - 1 WHERE user_id=%s AND day=%s AND kind='text' AND n > 0",
                      (u["id"], day))
        if isinstance(e, ai.AIError):
            raise HTTPException(502, AI_TEXT[e.code])
        raise
    finally:
        ai.billed.reset(token)
        with db.tx() as c:
            for x in calls:
                c.execute("""INSERT INTO ai_calls (user_id, kind, model, tokens_in, tokens_out, cost_ticks)
                             VALUES (%s,%s,%s,%s,%s,%s)""",
                          (u["id"], kind, x["model"], x["tokens_in"], x["tokens_out"], x["cost_ticks"]))
    with db.tx() as c:
        return {**result, "left": ai_left(c, u["id"], day)}


GOAL_AR = {"cut": "نزول وزن", "maintain": "ثبات", "bulk": "تضخيم"}


@app.post("/api/ai/chat")
def ai_chat(b: Chat, u=User):
    if b.messages[-1].role != "user":
        raise HTTPException(422, "اكتب رسالتك أول.")
    with db.tx() as c:
        s = c.execute("""SELECT coalesce(sum(cal),0) cal, coalesce(sum(p),0) p, coalesce(sum(f),0) f,
                         coalesce(sum(c),0) c FROM entries WHERE user_id=%s AND day=%s""",
                      (u["id"], today_of(u))).fetchone()
    t = targets_of(u)
    ctx = (f"Left for today: {t['cal'] - s['cal']:.0f} kcal, {t['p'] - s['p']:.0f} g protein, {t['f'] - s['f']:.0f} g "
           f"fat, {t['c'] - s['c']:.0f} g carbs. Goal: {GOAL_AR.get(u['goal'], '')}.")
    return run_ai(u, "chat", lambda: ai.chat([m.model_dump() for m in b.messages], ctx))


@app.post("/api/ai/fill")
def ai_fill(b: Fill, u=User):
    return run_ai(u, "fill", lambda: ai.fill(b.text, b.per100))


def month_facts(c, u) -> tuple[date, str]:
    a, b = nutrition.previous_month(today_of(u))
    total = (b - a).days + 1
    logs = c.execute("""SELECT d.day, sum(e.cal) cal, sum(e.p) p, sum(e.f) f, sum(e.c) c FROM days d
                        JOIN entries e USING (user_id, day) WHERE user_id=%s AND day BETWEEN %s AND %s
                        GROUP BY d.day ORDER BY d.day""", (u["id"], a, b)).fetchall()
    rate = round(len(logs) / total * 100, 1)
    if rate < 65:  # نفس حد البوت
        raise HTTPException(409, f"سجلت {len(logs)} يوم من {total}. نحتاج 65% على الأقل عشان يطلع تقرير دقيق.")
    weeks = []
    for i, lo in enumerate((1, 8, 15, 22)):
        w = [x for x in logs if lo <= x["day"].day <= (lo + 6 if i < 3 else 31)]
        if w:
            m = {k: sum(x[k] for x in w) / len(w) for k in ("cal", "p", "f", "c")}
            weeks.append(f"Week {i + 1} ({len(w)} days): {m['cal']:.0f} kcal, {m['p']:.0f} g protein, "
                         f"{m['f']:.0f} g fat, {m['c']:.0f} g carbs per day")
    kg = c.execute("SELECT kg FROM weights WHERE user_id=%s AND day BETWEEN %s AND %s ORDER BY day",
                   (u["id"], a, b)).fetchall()
    top = c.execute("""SELECT name, count(*) n, avg(cal) cal, avg(p) p, avg(f) f, avg(c) c FROM entries
                       WHERE user_id=%s AND day BETWEEN %s AND %s GROUP BY name ORDER BY sum(cal) DESC LIMIT 7""",
                    (u["id"], a, b)).fetchall()
    t = targets_of(u)
    nl = "\n"
    return a, f"""Goal: {GOAL_AR.get(u['goal'], '')}.
Daily targets: {t['cal']:.0f} kcal, {t['p']:.0f} g protein, {t['f']:.0f} g fat, {t['c']:.0f} g carbs.
Period: {a} to {b}. Logged {len(logs)} of {total} days ({rate}%).
{nl.join(weeks)}
Weight: {f"{kg[0]['kg']} kg to {kg[-1]['kg']} kg ({len(kg)} readings)" if len(kg) > 1 else "not enough data"}
Top meals by total calories:
{nl.join(f"- {x['name']}: {x['n']} times, about {x['cal']:.0f} kcal, {x['p']:.0f} g protein, {x['f']:.0f} g fat, {x['c']:.0f} g carbs" for x in top)}"""


@app.post("/api/ai/report")
def ai_report(u=User):
    with db.tx() as c:
        month, facts = month_facts(c, u)

    def work():
        body = ai.report(facts)
        with db.tx() as c:
            c.execute("INSERT INTO reports VALUES (%s,%s,%s) ON CONFLICT (user_id, month) DO UPDATE SET body=EXCLUDED.body",
                      (u["id"], month, body))
        return {"month": month.isoformat(), "body": body}

    return run_ai(u, "report", work)


# ---------- التصدير ----------
@app.get("/api/export/{kind}.xlsx")
def export(kind: Literal["history", "weight"], u=User):
    wb = Workbook()
    ws = wb.active
    ws.sheet_view.rightToLeft = True
    with db.tx() as c:
        if kind == "weight":
            ws.title = "الوزن"
            ws.append(["التاريخ", "الوزن (كجم)"])
            for r in c.execute("SELECT day, kg FROM weights WHERE user_id=%s ORDER BY day", (u["id"],)):
                ws.append([r["day"], r["kg"]])
        else:
            ws.title = "السجل اليومي"
            ws.append(["التاريخ"] + [f"{a}{b}" for a in ("السعرات", "البروتين", "الدهون", "الكارب")
                                     for b in ("", " الهدف", " الفرق")])
            for r in c.execute("""SELECT d.*, sum(e.cal) cal, sum(e.p) p, sum(e.f) f, sum(e.c) c FROM days d
                                  JOIN entries e USING (user_id, day) WHERE d.user_id=%s
                                  GROUP BY d.user_id, d.day ORDER BY d.day""", (u["id"],)):
                ws.append([r["day"]] + [round(v, 1) for k in ("cal", "p", "f", "c")
                                        for v in (r[k], r["t_" + k], r[k] - r["t_" + k])])
    for col in ws.columns:
        ws.column_dimensions[col[0].column_letter].width = 16
    out = io.BytesIO()
    wb.save(out)
    return Response(out.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="sufrah-{kind}.xlsx"'})


app.mount("/", StaticFiles(directory=config.WEB, html=True), name="web")
