import hashlib
import hmac
import secrets
import time
from collections import defaultdict, deque

from fastapi import Cookie, Depends, HTTPException, Request, Response

from . import config, db

COOKIE = "sufrah"
SESSION_DAYS = 90
FLOW = "sufrah_google"  # يعيش بين الضغط على الزر والرجوع من جوجل


def sha(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


# حد محاولات بسيط في الذاكرة. يكفي لعملية سيرفر وحدة.
_fails: dict[str, deque] = defaultdict(deque)
_WINDOW, _MAX = 900, 10


def throttle(key: str):
    q = _fails[key]
    while q and q[0] < time.monotonic() - _WINDOW:
        q.popleft()
    if len(q) >= _MAX:
        raise HTTPException(429, "محاولات كثيرة. انتظر ربع ساعة وجرّب.")


def failed(*keys: str):
    for k in keys:
        _fails[k].append(time.monotonic())


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "?"


def same(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())


def google_user(conn, g: dict) -> int:
    """يرجع صاحب حساب جوجل، أو ينشئ له حساب."""
    u = conn.execute("UPDATE users SET email = %s WHERE google_sub = %s RETURNING id", (g["email"], g["sub"])).fetchone()
    if not u and g["email"]:  # حساب قديم انحط له البريد يدوي في القاعدة
        u = conn.execute("""UPDATE users SET google_sub = %s WHERE id = (
                                SELECT id FROM users WHERE lower(email) = %s AND google_sub IS NULL ORDER BY id LIMIT 1)
                            RETURNING id""", (g["sub"], g["email"])).fetchone()
    if not u:
        u = conn.execute("""INSERT INTO users (google_sub, email, name) VALUES (%s, %s, %s)
                            ON CONFLICT (google_sub) DO UPDATE SET email = EXCLUDED.email RETURNING id""",
                         (g["sub"], g["email"], g["name"])).fetchone()
    return u["id"]


def start_session(conn, user_id: int, response: Response):
    token = secrets.token_urlsafe(32)
    conn.execute("DELETE FROM sessions WHERE expires_at < now()")
    conn.execute("INSERT INTO sessions VALUES (%s, %s, now() + make_interval(days => %s))",
                 (sha(token), user_id, SESSION_DAYS))
    response.set_cookie(COOKIE, token, max_age=SESSION_DAYS * 86400, httponly=True,
                        samesite="lax", secure=config.COOKIE_SECURE, path="/")


def current_user(sufrah: str | None = Cookie(None)) -> dict:
    if sufrah:
        with db.tx() as c:
            u = c.execute("""SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
                             WHERE s.token_hash = %s AND s.expires_at > now()""", (sha(sufrah),)).fetchone()
            if u:
                c.execute("""UPDATE users SET last_seen = now() WHERE id = %s
                             AND (last_seen IS NULL OR last_seen < now() - interval '10 minutes')""", (u["id"],))
        if u:
            return u
    raise HTTPException(401, "سجّل دخولك أول.")


User = Depends(current_user)
