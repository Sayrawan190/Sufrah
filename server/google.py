"""الدخول بحساب جوجل (OAuth 2.0). المتصفح يروح لجوجل ويرجع برمز، والسيرفر يبدّله ببيانات الحساب."""
from urllib.parse import urlencode

import requests

from . import config

CALLBACK = "/api/google/callback"
_AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
_TOKEN = "https://oauth2.googleapis.com/token"
_USERINFO = "https://openidconnect.googleapis.com/v1/userinfo"


class GoogleError(Exception):
    pass


def ready() -> bool:
    return bool(config.GOOGLE_CLIENT_ID and config.GOOGLE_CLIENT_SECRET)


def redirect_uri() -> str:
    return config.SITE_URL + CALLBACK


def login_url(state: str) -> str:
    return _AUTH + "?" + urlencode({
        "client_id": config.GOOGLE_CLIENT_ID, "redirect_uri": redirect_uri(), "response_type": "code",
        "scope": "openid email profile", "state": state, "prompt": "select_account"})


def account(code: str) -> dict:
    """يرجع sub (رقم ثابت للحساب) وemail والاسم. البريد فاضي لو جوجل ما وثّقه."""
    try:
        r = requests.post(_TOKEN, timeout=15, data={
            "code": code, "client_id": config.GOOGLE_CLIENT_ID, "client_secret": config.GOOGLE_CLIENT_SECRET,
            "redirect_uri": redirect_uri(), "grant_type": "authorization_code"})
        if not r.ok:
            raise GoogleError(f"token {r.status_code}: {r.text[:300]}")
        r = requests.get(_USERINFO, timeout=15, headers={"Authorization": f"Bearer {r.json()['access_token']}"})
        if not r.ok:
            raise GoogleError(f"userinfo {r.status_code}: {r.text[:300]}")
        g = r.json()
        return {"sub": g["sub"], "email": g.get("email", "").lower() if g.get("email_verified") is True else "",
                "name": (g.get("given_name") or g.get("name") or "").strip()[:40]}
    except (requests.RequestException, KeyError, ValueError) as e:
        raise GoogleError(repr(e)) from e
