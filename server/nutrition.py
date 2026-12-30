"""حسابات التغذية، منقولة من البوت كما هي (services/targets.py و services/food_day.py)."""
from datetime import date, datetime, timedelta

from .config import TZ

ACTIVITY = {"low": 1.2, "light": 1.375, "moderate": 1.55, "high": 1.725, "very_high": 1.9}
GOAL_CAL = {"cut": 0.78, "maintain": 1.0, "bulk": 1.1}
GOAL_PROTEIN = {"cut": 2.2, "maintain": 1.8, "bulk": 1.7}
GOAL_FAT = {"cut": 0.22, "maintain": 0.28, "bulk": 0.25}


def targets(gender, birth_year, height, weight, activity, goal, year=None) -> dict:
    """Mifflin-St Jeor ثم معامل النشاط ثم الهدف."""
    age = (year or datetime.now(TZ).year) - birth_year
    bmr = 10 * weight + 6.25 * height - 5 * age + (5 if gender == "male" else -161)
    cal = round(bmr * ACTIVITY[activity] * GOAL_CAL[goal])
    protein = round(weight * GOAL_PROTEIN[goal], 1)
    fat = round(max(cal * GOAL_FAT[goal] / 9, 0.6 * weight), 1)
    carb = round(max(cal - protein * 4 - fat * 9, 0) / 4, 1)
    return {"cal": cal, "p": protein, "f": fat, "c": carb}


def food_day(day_start: int, now: datetime | None = None) -> date:
    """اليوم الغذائي: قبل ساعة البداية ينحسب على اليوم اللي قبله."""
    now = now or datetime.now(TZ)
    return now.date() - timedelta(days=1) if now.hour < day_start else now.date()


def previous_month(today: date) -> tuple[date, date]:
    end = today.replace(day=1) - timedelta(days=1)
    return end.replace(day=1), end
