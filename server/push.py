"""تذكيرات الوجبات والوزن كإشعارات متصفح، بدل رسائل تليجرام."""
import base64
import json
import logging
import threading
from datetime import datetime
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import serialization
from py_vapid import Vapid01
from pywebpush import WebPushException, webpush

from . import config, db
from .config import TZ

log = logging.getLogger("sufrah.push")
KEY = config.DATA / "vapid.pem"
HOSTS = ("fcm.googleapis.com", ".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com")
LATE = 15  # لو السيرفر كان واقف وقت التذكير، يرسله لين ربع ساعة بعده
TEXT = {
    "b": ("وقت الفطور", "وش نحط في الصحن؟"), "l": ("وقت الغداء", "وش نحط في الصحن؟"),
    "d": ("وقت العشاء", "وش نحط في الصحن؟"), "s": ("وقت السناك", "وش نحط في الصحن؟"),
    "w": ("وقت الوزن", "سجّل وزنك لهالأسبوع."),
}


def public_key() -> str:
    if not KEY.exists():
        config.DATA.mkdir(exist_ok=True)
        v = Vapid01()
        v.generate_keys()
        v.save_key(str(KEY))
    raw = Vapid01.from_file(str(KEY)).public_key.public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def allowed(endpoint: str) -> bool:
    """العنوان يجي من المتصفح، فما نرسل إلا لخدمات الإشعارات المعروفة."""
    u = urlsplit(endpoint)
    host = u.hostname or ""
    return u.scheme == "https" and any(host == h or (h[0] == "." and host.endswith(h)) for h in HOSTS)


def send(user_id: int, title: str, body: str, url: str) -> int:
    with db.tx() as c:
        subs = c.execute("SELECT * FROM push_subs WHERE user_id = %s", (user_id,)).fetchall()
    sent = 0
    for s in subs:
        try:
            webpush({"endpoint": s["endpoint"], "keys": {"p256dh": s["p256dh"], "auth": s["auth"]}},
                    json.dumps({"title": title, "body": body, "url": url}, ensure_ascii=False),
                    vapid_private_key=str(KEY), vapid_claims={"sub": config.PUSH_CONTACT}, ttl=3600, timeout=10)
            sent += 1
        except WebPushException as e:
            if e.response is not None and e.response.status_code in (404, 410):
                with db.tx() as c:
                    c.execute("DELETE FROM push_subs WHERE endpoint = %s", (s["endpoint"],))
            else:
                log.error("push failed: %s", e.response.status_code if e.response is not None else type(e).__name__)
        except Exception as e:
            log.error("push failed: %s", type(e).__name__)
    return sent


def tick(now: datetime):
    """يرسل المستحق الآن. التحديث نفسه يحجز التذكير، فما يتكرر حتى لو اشتغل أكثر من سيرفر."""
    today = now.date()
    with db.tx() as c:
        due = c.execute("""UPDATE reminders SET last_sent = %(d)s
                           WHERE %(m)s - (hour * 60 + minute) BETWEEN 0 AND %(late)s AND (weekday IS NULL OR weekday = %(w)s)
                             AND (last_sent IS NULL OR last_sent < %(d)s) RETURNING user_id, kind""",
                        {"d": today, "m": now.hour * 60 + now.minute, "late": LATE, "w": now.isoweekday() % 7}).fetchall()
        monthly = c.execute("""UPDATE users SET month_notified = %(d)s
                               WHERE ready AND id IN (SELECT user_id FROM push_subs)
                                 AND (month_notified IS NULL OR month_notified < %(d)s) RETURNING id""",
                            {"d": today}).fetchall() if now.day == 1 and now.hour == 9 else []
    for r in due:
        send(r["user_id"], *TEXT[r["kind"]], "/#progress-weight" if r["kind"] == "w" else "/#add")
    for u in monthly:
        send(u["id"], "تقرير الشهر", "شوف كيف كان أكلك الشهر اللي راح.", "/#progress-month")
    return due


def loop(stop: threading.Event):
    while not stop.wait(30):
        try:
            tick(datetime.now(TZ))
        except Exception:
            log.exception("reminder tick failed")
