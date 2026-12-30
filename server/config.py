import os
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

WEB = ROOT / "web"
DATA = ROOT / "data"
TZ = ZoneInfo("Asia/Riyadh")

DATABASE_URL = os.getenv("DATABASE_URL", "")
XAI_API_KEY = os.getenv("XAI_API_KEY", "")
SIGNUP_CODE = os.getenv("SIGNUP_CODE", "").strip()
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "0") == "1"
PUSH_CONTACT = os.getenv("PUSH_CONTACT", "mailto:admin@example.com")

# نفس حدود البوت اليومية
AI_LIMITS = {"text": 5, "photo": 3}
