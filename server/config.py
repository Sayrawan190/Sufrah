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
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "").strip()
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET", "").strip()
SITE_URL = os.getenv("SITE_URL", "http://localhost:8000").strip().rstrip("/")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "").strip()
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "0") == "1"
PUSH_CONTACT = os.getenv("PUSH_CONTACT", "mailto:admin@example.com")
