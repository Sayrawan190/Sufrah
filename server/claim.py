"""يطلع رمز يربط حساب البوت القديم بحساب الموقع.

    python -m server.claim            يعرض المستخدمين المنقولين
    python -m server.claim 123456     يطلع رمز لصاحب رقم المحادثة هذا (صالح 7 أيام)
"""
import secrets
import sys

import psycopg
from psycopg.rows import dict_row

from . import config
from .auth import sha

ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def make_code(conn, chat_id: int) -> str | None:
    u = conn.execute("SELECT id FROM users WHERE legacy_chat_id = %s", (chat_id,)).fetchone()
    if not u:
        return None
    code = "".join(secrets.choice(ALPHABET) for _ in range(10))
    conn.execute("DELETE FROM claim_codes WHERE user_id = %s", (u["id"],))
    conn.execute("INSERT INTO claim_codes VALUES (%s, %s, now() + interval '7 days')", (sha(code), u["id"]))
    return code


if __name__ == "__main__":
    with psycopg.connect(config.DATABASE_URL, row_factory=dict_row) as conn:
        if len(sys.argv) > 1:
            code = make_code(conn, int(sys.argv[1]))
            print(f"الرمز: {code}\nافتح الموقع، ثم: عندي حساب في البوت" if code else "ما لقيت هذا الرقم.")
        else:
            for u in conn.execute("""SELECT u.legacy_chat_id, u.name, u.username, count(e.id) AS n FROM users u
                                     LEFT JOIN entries e ON e.user_id = u.id
                                     WHERE u.legacy_chat_id IS NOT NULL GROUP BY u.id ORDER BY n DESC"""):
                state = f"مربوط بـ {u['username']}" if u["username"] else "غير مربوط"
                print(f"{u['legacy_chat_id']}\t{u['name']}\t{u['n']} وجبة\t{state}")
