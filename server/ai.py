"""نفس مزود البوت (xAI) ونفس موديلاته وقواعد الحساب."""
import json
import logging
import re
from contextvars import ContextVar

import requests

from . import config

log = logging.getLogger("sufrah.ai")
URL = "https://api.x.ai/v1/chat/completions"
TEXT_MODEL = "grok-4-1-fast-non-reasoning"
DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩٫", "0123456789.")

RULES = """You are a precise nutrition calculator.
Use USDA FoodData Central values as the primary reference, or the closest equivalent entry.
- If the user gives grams for an item, use them exactly.
- If no quantity is given, assume a common real-world single serving.
- If an ingredient is ambiguous, choose the most common form.
- Chicken is skinless unless stated. Rice is cooked white rice unless stated.
- Oils are pure fat (no protein or carbs).
- Never add items the user did not mention. Ignore nonsensical quantities.
- Round to 1 decimal place."""


# الطلبات اللي انحسبت علينا في العملية الحالية، حتى لو الرد طلع غير صالح
billed: ContextVar[list | None] = ContextVar("billed", default=None)


class AIError(Exception):
    """code: off لا يوجد مفتاح، busy ضغط، bad رد غير صالح، down عطل."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _call(model, messages, max_tokens, temperature=0) -> str:
    if not config.XAI_API_KEY:
        raise AIError("off")
    try:
        r = requests.post(URL, timeout=60, headers={"Authorization": f"Bearer {config.XAI_API_KEY}"},
                          json={"model": model, "temperature": temperature, "stream": False,
                                "max_tokens": max_tokens, "messages": messages})
    except requests.RequestException as e:
        log.error("xAI unreachable: %s", type(e).__name__)
        raise AIError("down")
    if r.status_code != 200:
        log.error("xAI %s: %s", r.status_code, r.text[:300])
        raise AIError("busy" if r.status_code == 429 else "off" if r.status_code in (401, 403) else "down")
    _meter(model, r)
    try:
        # أحيانًا يرد بأرقام هندية رغم التعليمات
        return r.json()["choices"][0]["message"]["content"].strip().translate(DIGITS)
    except (ValueError, KeyError, IndexError, AttributeError, TypeError):
        raise AIError("bad")


def _meter(model, r):
    calls = billed.get()
    if calls is None:
        return
    try:
        u = r.json().get("usage") or {}
    except (ValueError, AttributeError):
        u = {}
    n = lambda k: u[k] if isinstance(u.get(k), int) else None
    calls.append({"model": model, "tokens_in": n("prompt_tokens") or 0, "tokens_out": n("completion_tokens") or 0,
                  "cost_ticks": n("cost_in_usd_ticks")})


def _json(text: str) -> dict:
    m = re.search(r"\{.*\}", text, re.S)
    try:
        value = json.loads(m.group(0)) if m else None
    except ValueError:
        value = None
    if not isinstance(value, dict):
        raise AIError("bad")
    return value


def _n(v, top) -> float:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= top:
        raise AIError("bad")
    return round(float(v), 1)


def _macros(j: dict) -> dict:
    return {"cal": _n(j.get("calories"), 5000), "p": _n(j.get("protein_g"), 500),
            "f": _n(j.get("fat_g"), 500), "c": _n(j.get("carb_g"), 1000)}


def chat(history: list[dict], context: str) -> dict:
    """history: [{"role": "user"|"assistant", "content": str}] وآخرها من المستخدم."""
    system = f"""{RULES}

You are the food assistant inside an Arabic calorie app called Sufrah.
Reply in short, friendly Saudi Arabic with Western digits, no emoji, no markdown.
{context}
Return ONLY JSON: {{"reply": "one or two short sentences", "meal": null or {{"title": "short Arabic meal name",
"items": [{{"name": "Arabic", "grams": number, "cal": number}}], "calories": number, "protein_g": number,
"fat_g": number, "carb_g": number}}}}
Set "meal" when the user says what they ate, or corrects the previous meal (return the whole corrected meal).
Set "meal" to null for questions and suggestions. Item calories must add up to "calories"."""
    j = _json(_call(TEXT_MODEL, [{"role": "system", "content": system}, *history], 700))
    meal, m = None, j.get("meal")
    if isinstance(m, dict):
        meal = {"name": str(m.get("title") or "وجبة")[:60], **_macros(m), "items": []}
        if meal["cal"] <= 0:
            raise AIError("bad")
        for x in m.get("items") or []:
            if isinstance(x, dict) and isinstance(x.get("cal"), (int, float)):
                grams = x.get("grams")
                meal["items"].append({"name": str(x.get("name", ""))[:60], "cal": round(x["cal"], 1),
                                      "grams": grams if isinstance(grams, (int, float)) else 0})
    return {"reply": str(j.get("reply") or "حسبتها لك.")[:600], "meal": meal}


def fill(text: str, per_100g: bool) -> dict:
    ask = ("Give the values per 100 g of this food, and its typical single serving in grams as serving_g."
           if per_100g else "Give the total for the whole meal.")
    j = _json(_call(TEXT_MODEL, [
        {"role": "system", "content": f'{RULES}\n{ask}\nReturn ONLY JSON: {{"calories": number, "protein_g": number, '
                                      f'"fat_g": number, "carb_g": number{", " + chr(34) + "serving_g" + chr(34) + ": number" if per_100g else ""}}}'},
        {"role": "user", "content": text}], 220))
    out = _macros(j)
    if per_100g:
        s = j.get("serving_g")
        out["s"] = round(s) if isinstance(s, (int, float)) and 0 < s <= 2000 else 100
    return out


def report(facts: str) -> str:
    return _call(TEXT_MODEL, [
        {"role": "system", "content": "You are a nutrition coach inside an Arabic calorie tracking app."},
        {"role": "user", "content": f"""{facts}

Write a concise monthly report in Arabic, 4 short paragraphs:
1. Logged days, compliance and one short sentence on consistency (2 lines at most).
2. Calories and macros against the targets: the strongest point and the most common mistake.
3. Weight trend, whether it fits the goal, and practical advice for next month. If weight data is missing, say that
   progress cannot be judged accurately.
4. Eating pattern from the top meals: which ones add the most calories, and 1 or 2 concrete swaps.
Rules: Western digits only. No tables, markdown, bullet points or emoji. Be direct and realistic. Do not list every
macro when the difference is small. Never use the English words cut or bulk."""}], 950, 0.4)
