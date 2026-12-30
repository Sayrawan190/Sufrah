from datetime import date, datetime

import pytest

from server.config import TZ
from server.nutrition import food_day, previous_month, targets


# نفس نتائج دالة البوت (services/targets.py)
@pytest.mark.parametrize("args, want", [
    (("male", 2003, 173, 80, "moderate", "cut"), {"cal": 2141, "p": 176.0, "f": 52.3, "c": 241.6}),
    (("female", 1995, 160, 60, "low", "maintain"), {"cal": 1541, "p": 108.0, "f": 47.9, "c": 169.5}),
    (("male", 1990, 180, 120, "very_high", "bulk"), None),
])
def test_targets(args, want):
    got = targets(*args, year=2026)
    if want:
        assert got == want
    assert got["f"] >= round(0.6 * args[3], 1)
    assert abs(got["p"] * 4 + got["f"] * 9 + got["c"] * 4 - got["cal"]) < 1


def test_food_day_boundary():
    at = lambda h, m: datetime(2026, 3, 1, h, m, tzinfo=TZ)
    assert food_day(4, at(3, 59)) == date(2026, 2, 28)
    assert food_day(4, at(4, 0)) == date(2026, 3, 1)
    assert food_day(0, at(0, 0)) == date(2026, 3, 1)


def test_previous_month():
    assert previous_month(date(2026, 1, 5)) == (date(2025, 12, 1), date(2025, 12, 31))
    assert previous_month(date(2028, 3, 31)) == (date(2028, 2, 1), date(2028, 2, 29))
