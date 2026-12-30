"""ينقل من قاعدة بوت مصغرة بنفس أعمدة البوت، ثم يعيد النقل بعد تعديلات في الموقع."""
import sqlite3

import pytest

from server import db
from server.import_bot import run

SCHEMA = """
CREATE TABLE users (user_id INTEGER PRIMARY KEY, chat_id, display_name, gender, year_of_birth, height, current_weight,
  activity_level, goal, day_start_hour, target_calories, target_protein, target_fat, target_carb, is_profile_complete);
CREATE TABLE daily_logs (daily_id INTEGER PRIMARY KEY, user_id, day_date, target_calories, target_protein, target_fat, target_carb);
CREATE TABLE food_entry (entry_id INTEGER PRIMARY KEY, user_id, daily_id, title, description, calories, protein_g, fat_g,
  carb_g, grams, created_at);
CREATE TABLE saved_meals (saved_meal_id INTEGER PRIMARY KEY, user_id, meal_name, description, calories, protein, fat, carb);
CREATE TABLE saved_items (saved_item_id INTEGER PRIMARY KEY, user_id, item_name, calories_100g, protein_100g, fat_100g,
  carb_100g, serving_grams);
CREATE TABLE weight_logs (weight_id INTEGER PRIMARY KEY, user_id, weight_log_date, weight);
CREATE TABLE reminders (user_id, is_enabled, breakfast_time, lunch_time, dinner_time, snack_time, weight_day, weight_time);
INSERT INTO users VALUES (1, 100, 'سعد', 'male', 2003, 173, 80, 'moderate', 'cut', 4, 2100, 170, 50, 240, 1),
                         (2, 200, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0);
INSERT INTO daily_logs VALUES (1, 1, '2026-01-01', 2000, 160, 50, 230);
INSERT INTO food_entry VALUES (1, 1, 1, 'كبسة', NULL, 700, 40, 20, 80, NULL, '2026-01-01 22:30:00'),
                              (2, 1, 1, 'تمر', NULL, 100, 1, 0, 25, 30, '2026-01-01 23:30:00');
INSERT INTO saved_meals VALUES (1, 1, 'كبسة', NULL, 700, 40, 20, 80);
INSERT INTO saved_items VALUES (1, 1, 'رز', 130, 2.7, 0.3, 28, NULL);
INSERT INTO weight_logs VALUES (1, 1, '2026-01-01', 81), (2, 1, '2026-01-01', 80);
INSERT INTO reminders VALUES (1, 1, '08:45', NULL, NULL, NULL, 'FRI', '09:00');
"""


@pytest.fixture
def bot(tmp_path):
    path = tmp_path / "bot.db"
    c = sqlite3.connect(path)
    c.executescript(SCHEMA)
    yield path, c
    c.close()


def go(path):
    with db.tx() as c:
        return run(path, c)


def one(sql):
    with db.tx() as c:
        return list(c.execute(sql).fetchone().values())[0]


def test_first_import(bot):
    r = go(bot[0])
    assert r["المستخدمون"] == (2, 2) and r["مجموع السعرات"] == (800, 800)
    assert one("SELECT kg FROM weights") == 80
    assert one("SELECT t_cal FROM days") == 2000 and one("SELECT serving FROM items") == 100
    assert one("SELECT string_agg(kind || hour || ':' || minute || coalesce(weekday::text, '-'), ',' ORDER BY kind) FROM reminders") == "b8:45-,w9:05"
    assert one("SELECT ready FROM users WHERE legacy_chat_id = 200") is False


def test_second_import_adds_only_new_rows(bot):
    path, src = bot
    go(path)
    with db.tx() as c:
        c.execute("UPDATE entries SET cal = 650 WHERE legacy_id = 1")
        c.execute("DELETE FROM entries WHERE legacy_id = 2")
        c.execute("DELETE FROM items"); c.execute("DELETE FROM reminders")
        c.execute("UPDATE weights SET kg = 79")
    src.execute("INSERT INTO food_entry VALUES (3, 1, 1, 'موز', NULL, 105, 1, 0, 27, 118, '2026-01-02 00:30:00')"); src.commit()
    assert go(path)["الوجبات المسجلة"] == (1, 1)
    assert one("SELECT sum(cal) FROM entries") == 755
    assert one("SELECT count(*) FROM items") == one("SELECT count(*) FROM reminders") == 0
    assert one("SELECT kg FROM weights") == 79


def test_deleted_account_stays_deleted(bot):
    path, _ = bot
    go(path)
    with db.tx() as c:
        c.execute("DELETE FROM users WHERE legacy_chat_id = 100")
    go(path)
    assert one("SELECT count(*) FROM users") == 1 and one("SELECT count(*) FROM entries") == 0
