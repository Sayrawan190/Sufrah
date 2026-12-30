"""لوحة التحكم: أرقام الموقع، وفتح الذكاء لكل مستخدم. الدخول بكلمة ADMIN_PASSWORD من ملف .env."""
import hmac
import time

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from . import auth, config, db

COOKIE = "sufrah_admin"
HOURS = 12
TICKS = 1e10  # كل دولار في فواتير xAI

router = APIRouter(prefix="/api/admin")


# ---------- الدخول ----------
def _sign(expires: str) -> str:
    # تغيير كلمة السر يطلّع كل الجلسات المفتوحة
    key = f"{config.ADMIN_PASSWORD}|{config.GOOGLE_CLIENT_SECRET}|{config.DATABASE_URL}"
    return hmac.new(key.encode(), f"admin:{expires}".encode(), "sha256").hexdigest()


def admin_only(sufrah_admin: str = Cookie("")):
    expires, _, sign = sufrah_admin.partition(".")
    if not (config.ADMIN_PASSWORD and expires.isdecimal() and auth.same(sign, _sign(expires))
            and int(expires) > time.time()):
        raise HTTPException(401, "ادخل بكلمة السر أول.")


class Password(BaseModel):
    password: str = Field(max_length=200)


class AiAccess(BaseModel):
    on: bool
    limit: int = Field(ge=0, le=1000)


@router.post("/login", status_code=204)
def login(b: Password, request: Request, response: Response):
    if not config.ADMIN_PASSWORD:
        raise HTTPException(503, "حط ADMIN_PASSWORD في ملف .env وشغّل السيرفر من جديد.")
    key = f"admin:{auth.client_ip(request)}"
    auth.throttle(key)
    if not auth.same(b.password.strip(), config.ADMIN_PASSWORD):
        auth.failed(key)
        raise HTTPException(401, "كلمة السر غلط.")
    expires = str(int(time.time()) + HOURS * 3600)
    response.set_cookie(COOKIE, f"{expires}.{_sign(expires)}", max_age=HOURS * 3600, httponly=True,
                        samesite="strict", secure=config.COOKIE_SECURE, path="/api/admin")


@router.post("/logout", status_code=204)
def logout(response: Response):
    response.delete_cookie(COOKIE, path="/api/admin")


# ---------- الأرقام ----------
USERS = """
SELECT u.id, u.name, u.email, u.google_sub IS NOT NULL AS google, u.ready, u.created_at, u.ai_on, u.ai_limit,
       u.gender, u.goal, u.activity, greatest(u.last_seen, e.last) AS seen,
       coalesce(e.n, 0) AS entries, coalesce(e.today, 0) AS entries_today, coalesce(e.week, 0) AS entries_week,
       (SELECT count(*) FROM items i WHERE i.user_id = u.id) AS items,
       (SELECT count(*) FROM meals m WHERE m.user_id = u.id) AS meals,
       (SELECT count(*) FROM weights w WHERE w.user_id = u.id) AS weights,
       (SELECT count(*) FROM push_subs p WHERE p.user_id = u.id) AS devices,
       (SELECT count(*) FROM reminders r WHERE r.user_id = u.id) AS reminders,
       coalesce((SELECT n FROM ai_usage x WHERE x.user_id = u.id AND x.kind = 'text' AND
                 x.day = ((now() AT TIME ZONE 'Asia/Riyadh') - make_interval(hours => u.day_start))::date), 0) AS ai_today,
       coalesce(a.n, 0) AS calls, coalesce(a.cost, 0) AS cost, coalesce(a.month, 0) AS cost_month,
       coalesce(a.tokens, 0) AS tokens, coalesce(a.unknown, 0) AS unknown_cost
FROM users u
LEFT JOIN (SELECT user_id, count(*) AS n, max(created_at) AS last,
                  count(*) FILTER (WHERE created_at >= %(today)s) AS today,
                  count(*) FILTER (WHERE created_at >= now() - interval '7 days') AS week
           FROM entries GROUP BY user_id) e ON e.user_id = u.id
LEFT JOIN (SELECT user_id, count(*) AS n, sum(cost_ticks)::float8 / %(ticks)s AS cost,
                  sum(cost_ticks) FILTER (WHERE created_at >= %(month)s)::float8 / %(ticks)s AS month,
                  sum(tokens_in + tokens_out) AS tokens, count(*) FILTER (WHERE cost_ticks IS NULL) AS unknown
           FROM ai_calls GROUP BY user_id) a ON a.user_id = u.id
"""

DAILY = """
SELECT d::date AS day, coalesce(e.n, 0) AS entries, coalesce(e.people, 0) AS people,
       coalesce(u.n, 0) AS joined, coalesce(a.cost, 0) AS cost
FROM generate_series((now() AT TIME ZONE 'Asia/Riyadh')::date - 89, (now() AT TIME ZONE 'Asia/Riyadh')::date, '1 day') d
LEFT JOIN (SELECT (created_at AT TIME ZONE 'Asia/Riyadh')::date AS day, count(*) AS n, count(DISTINCT user_id) AS people
           FROM entries GROUP BY 1) e ON e.day = d::date
LEFT JOIN (SELECT (created_at AT TIME ZONE 'Asia/Riyadh')::date AS day, count(*) AS n
           FROM users GROUP BY 1) u ON u.day = d::date
LEFT JOIN (SELECT (created_at AT TIME ZONE 'Asia/Riyadh')::date AS day, sum(cost_ticks)::float8 / %(ticks)s AS cost
           FROM ai_calls GROUP BY 1) a ON a.day = d::date
ORDER BY d
"""


def user_rows(c, where: str = "", **more) -> list[dict]:
    t = c.execute("""SELECT date_trunc('day', now(), 'Asia/Riyadh') AS today,
                            date_trunc('month', now(), 'Asia/Riyadh') AS month""").fetchone()
    return c.execute(USERS + where + " ORDER BY seen DESC NULLS LAST, u.id", {**t, "ticks": TICKS, **more}).fetchall()


@router.get("", dependencies=[Depends(admin_only)])
def overview():
    with db.tx() as c:
        users = user_rows(c)
        now = c.execute("SELECT now() AS n, date_trunc('day', now(), 'Asia/Riyadh') AS today").fetchone()
        daily = c.execute(DAILY, {"ticks": TICKS}).fetchall()
        reminders = c.execute("SELECT kind, count(*) AS n FROM reminders GROUP BY kind").fetchall()
        ai_kinds = c.execute("""SELECT kind, count(*) AS n, coalesce(sum(cost_ticks), 0)::float8 / %s AS cost
                                FROM ai_calls GROUP BY kind ORDER BY n DESC""", (TICKS,)).fetchall()
        foods = c.execute("""SELECT name, count(*) AS n FROM entries GROUP BY name
                             ORDER BY n DESC, name LIMIT 8""").fetchall()
    total = lambda k: sum(u[k] for u in users)
    many = lambda ok: sum(1 for u in users if ok(u))
    since = lambda k, days: many(lambda u: u[k] and (now["n"] - u[k]).total_seconds() < days * 86400)
    spread = lambda k: {v: many(lambda u: u[k] == v) for v in {u[k] for u in users if u["ready"] and u[k]}}
    return {
        "now": now["n"],
        "users": {"all": len(users), "ready": many(lambda u: u["ready"]), "google": many(lambda u: u["google"]),
                  "new7": since("created_at", 7), "new30": since("created_at", 30),
                  "today": many(lambda u: u["seen"] and u["seen"] >= now["today"]),
                  "active7": since("seen", 7), "active30": since("seen", 30)},
        "food": {k: total(k) for k in ("entries", "entries_today", "entries_week", "items", "meals", "weights")},
        "push": {"on": many(lambda u: u["devices"]), "devices": total("devices"),
                 "reminded": many(lambda u: u["reminders"]), "kinds": {r["kind"]: r["n"] for r in reminders}},
        "ai": {"key": bool(config.XAI_API_KEY), "on": many(lambda u: u["ai_on"]), "today": total("ai_today"),
               "calls": total("calls"), "cost": total("cost"), "month": total("cost_month"),
               "tokens": total("tokens"), "unknown": total("unknown_cost"), "kinds": ai_kinds},
        "spread": {k: spread(k) for k in ("goal", "gender", "activity")},
        "foods": foods, "daily": daily, "list": users,
    }


@router.get("/users/{id}", dependencies=[Depends(admin_only)])
def user(id: int):
    with db.tx() as c:
        rows = user_rows(c, "WHERE u.id = %(id)s", id=id)
        if not rows:
            raise HTTPException(404, "ما لقيت هذا المستخدم.")
        more = c.execute("SELECT birth_year, height, weight, day_start, t_cal, t_p, t_f, t_c FROM users WHERE id = %s",
                         (id,)).fetchone()
        avg = c.execute("""SELECT count(*) AS days, avg(cal) AS cal FROM (
                               SELECT sum(cal) AS cal FROM entries WHERE user_id = %s
                               AND day >= (now() AT TIME ZONE 'Asia/Riyadh')::date - 30 GROUP BY day) x""", (id,)).fetchone()
        kinds = c.execute("""SELECT kind, count(*) AS n, coalesce(sum(cost_ticks), 0)::float8 / %s AS cost
                             FROM ai_calls WHERE user_id = %s GROUP BY kind ORDER BY n DESC""", (TICKS, id)).fetchall()
    return {**rows[0], **more, "days30": avg["days"], "cal30": avg["cal"], "kinds": kinds}


@router.put("/users/{id}/ai", dependencies=[Depends(admin_only)])
def set_ai(id: int, b: AiAccess):
    with db.tx() as c:
        if not c.execute("UPDATE users SET ai_on = %s, ai_limit = %s WHERE id = %s RETURNING id",
                         (b.on, b.limit, id)).fetchone():
            raise HTTPException(404, "ما لقيت هذا المستخدم.")
        return user_rows(c, "WHERE u.id = %(id)s", id=id)[0]
