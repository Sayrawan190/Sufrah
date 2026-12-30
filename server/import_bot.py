"""ينقل بيانات بوت تليجرام من SQLite إلى PostgreSQL. يقرأ ملف البوت فقط وما يعدّل عليه.

    python -m server.import_bot "../DataBase/DB.db"

كله في معاملة وحدة: لو ما تطابقت الأعداد والمجاميع ما ينحفظ شيء.
تقدر تعيده لو زادت بيانات البوت: ينضاف الجديد فقط، وتعديلاتك وحذفك في الموقع يبقون.
"""
import sqlite3
import sys
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

from . import config

KINDS = {"b": "breakfast_time", "l": "lunch_time", "d": "dinner_time", "s": "snack_time"}
WEEKDAYS = {"SUN": 0, "MON": 1, "TUE": 2, "WED": 3, "THU": 4, "FRI": 5, "SAT": 6}


def one_of(value, allowed):
    v = (value or "").strip().lower()
    return v if v in allowed else None


def run(sqlite_path: Path, conn) -> dict:
    """ينقل الصفوف اللي ما انتقلت قبل، ويرجع {الاسم: (في البوت، في سفرة)} للي انتقل الآن."""
    src = sqlite3.connect(f"{sqlite_path.resolve().as_uri()}?mode=ro", uri=True)
    src.row_factory = sqlite3.Row
    rows = lambda q: src.execute(q).fetchall()
    seen = {(r["kind"], r["id"]) for r in conn.execute("SELECT kind, id FROM imported")}

    def fresh(kind, key, query):
        """الجديد فقط، ويسجله عشان ما يرجع لو انحذف من الموقع."""
        out = [r for r in rows(query) if (kind, r[key]) not in seen]
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO imported VALUES (%s, %s)", [(kind, r[key]) for r in out])
        return out

    new_users = set()
    for u in fresh("user", "user_id", "SELECT * FROM users"):
        new_users.add(u["user_id"])
        conn.execute("""INSERT INTO users (legacy_chat_id, name, gender, birth_year, height, weight, activity, goal,
                                           day_start, t_cal, t_p, t_f, t_c, ready)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                     (u["chat_id"], u["display_name"] or "",
                      one_of(u["gender"], ("male", "female")), u["year_of_birth"] or None, u["height"] or None,
                      u["current_weight"] or None,
                      one_of(u["activity_level"], ("low", "light", "moderate", "high", "very_high")),
                      one_of(u["goal"], ("cut", "maintain", "bulk")), u["day_start_hour"] or 0,
                      u["target_calories"] or 2000, u["target_protein"] or 120, u["target_fat"] or 60,
                      u["target_carb"] or 240, bool(u["is_profile_complete"])))
    # اللي حذف حسابه من الموقع ما له مقابل هنا، فتنترك صفوفه
    by_chat = {r["legacy_chat_id"]: r["id"] for r in
               conn.execute("SELECT id, legacy_chat_id FROM users WHERE legacy_chat_id IS NOT NULL")}
    ids = {u["user_id"]: by_chat[u["chat_id"]] for u in rows("SELECT user_id, chat_id FROM users")
           if u["chat_id"] in by_chat}
    live = lambda rs: [r for r in rs if r["user_id"] in ids]

    days = {}
    for d in live(rows("SELECT * FROM daily_logs")):
        days[d["daily_id"]] = d["day_date"]
        conn.execute("INSERT INTO days VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                     (ids[d["user_id"]], d["day_date"], d["target_calories"], d["target_protein"],
                      d["target_fat"], d["target_carb"]))

    entries = live(fresh("entry", "entry_id", "SELECT * FROM food_entry"))
    for e in entries:
        conn.execute("""INSERT INTO entries (user_id, day, name, note, cal, p, f, c, grams, legacy_id, created_at)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::timestamp AT TIME ZONE 'UTC')""",
                     (ids[e["user_id"]], days[e["daily_id"]], e["title"], e["description"] or "", e["calories"],
                      e["protein_g"], e["fat_g"], e["carb_g"], e["grams"] or 0, e["entry_id"], e["created_at"]))
    meals = live(fresh("meal", "saved_meal_id", "SELECT * FROM saved_meals"))
    for m in meals:
        conn.execute("""INSERT INTO meals (user_id, name, note, cal, p, f, c, legacy_id)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                     (ids[m["user_id"]], m["meal_name"], m["description"] or "", m["calories"], m["protein"],
                      m["fat"], m["carb"], m["saved_meal_id"]))
    items = live(fresh("item", "saved_item_id", "SELECT * FROM saved_items"))
    for i in items:
        conn.execute("""INSERT INTO items (user_id, name, cal, p, f, c, serving, legacy_id)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                     (ids[i["user_id"]], i["item_name"], i["calories_100g"], i["protein_100g"], i["fat_100g"],
                      i["carb_100g"], i["serving_grams"] or 100, i["saved_item_id"]))

    # البوت يسمح بأكثر من وزن في اليوم، نبقي آخر واحد
    for w in live(fresh("weight", "weight_id", "SELECT * FROM weight_logs ORDER BY weight_log_date, weight_id")):
        conn.execute("""INSERT INTO weights VALUES (%s,%s,%s)
                        ON CONFLICT (user_id, day) DO UPDATE SET kg = EXCLUDED.kg""",
                     (ids[w["user_id"]], w["weight_log_date"][:10], w["weight"]))

    # التذكيرات تنتقل مرة وحدة مع المستخدم، وبعدها إعدادات الموقع هي الأساس
    for r in rows("SELECT * FROM reminders WHERE is_enabled = 1"):
        if r["user_id"] not in new_users:
            continue
        found = [(k, r[col], None) for k, col in KINDS.items() if r[col]]
        if r["weight_day"] and r["weight_time"]:
            found.append(("w", r["weight_time"], WEEKDAYS[r["weight_day"]]))
        for kind, time, weekday in found:
            conn.execute("""INSERT INTO reminders (user_id, kind, hour, minute, weekday) VALUES (%s,%s,%s,%s,%s)
                            ON CONFLICT DO NOTHING""", (ids[r["user_id"]], kind, *map(int, time.split(":")[:2]), weekday))
    src.close()

    # مطابقة اللي انتقل الآن مع مصدره
    def got(table, what, legacy):
        return conn.execute(f"SELECT coalesce({what}, 0) n FROM {table} WHERE legacy_id = ANY(%s)", (legacy,)).fetchone()["n"]
    e_ids = [e["entry_id"] for e in entries]
    result = {
        "المستخدمون": (len(new_users), sum(1 for u in new_users if u in ids)),
        "الوجبات المسجلة": (len(entries), got("entries", "count(*)", e_ids)),
        "مجموع السعرات": (round(sum(e["calories"] for e in entries), 1), round(got("entries", "sum(cal)", e_ids), 1)),
        "مجموع البروتين": (round(sum(e["protein_g"] for e in entries), 1), round(got("entries", "sum(p)", e_ids), 1)),
        "الوجبات الدائمة": (len(meals), got("meals", "count(*)", [m["saved_meal_id"] for m in meals])),
        "الأصناف الدائمة": (len(items), got("items", "count(*)", [i["saved_item_id"] for i in items])),
    }
    bad = {k: v for k, v in result.items() if v[0] != v[1]}
    if bad:
        raise RuntimeError(f"الأرقام ما تطابقت، ما انحفظ شيء: {bad}")
    return result


if __name__ == "__main__":
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else config.ROOT.parent / "DataBase" / "DB.db"
    if not path.exists():
        raise SystemExit(f"ما لقيت الملف: {path}")
    with psycopg.connect(config.DATABASE_URL, row_factory=dict_row) as conn:
        result = run(path, conn)
    print("الجديد اللي انتقل الآن:")
    for name, (a, b) in result.items():
        print(f"{name}: {a} في البوت، {b} في سفرة")
    print("تطابقت الأرقام.")
