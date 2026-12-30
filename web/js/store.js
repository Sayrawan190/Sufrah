import { addDays, tot } from './util.js';

/** D: بيانات المستخدم كما رجعت من السيرفر. ui: حالة الشاشة فقط. */
export let D = null;
export const ui = { r: 'today', f: {}, er: {}, chat: [], step: 0, tab: 'week', lib: 'meals', page: 14 };
export const setD = (d) => { D = d; };

/* آخر نسخة من البيانات على الجهاز، عشان ينفتح الموقع بدون نت. تنمسح مع الخروج أو انتهاء الجلسة. */
const SAVED = 'sufrah-state';
let at = 0;
const forget = () => { try { localStorage.removeItem(SAVED); } catch { /* لا يوجد تخزين */ } };
const keep = () => {
  if (!D?.ready) { forget(); return; }
  at = Date.now();
  try { localStorage.setItem(SAVED, JSON.stringify({ at, d: D })); } catch { /* لا يوجد تخزين أو امتلأ */ }
};
export const restore = () => {
  try {
    const s = JSON.parse(localStorage.getItem(SAVED));
    if (!s?.d?.ready) return false;
    D = s.d; at = s.at; return true;
  } catch { return false; }
};
/** يعلّم إن المعروض نسخة محفوظة، ويبدأ يوم جديد لو جاء وقته. نفس حسبة food_day في السيرفر، والرياض دايم UTC+3. */
export const offline = () => {
  ui.off = at;
  const t = new Date(Date.now() + (3 - D.p.start) * 36e5).toISOString().slice(0, 10);
  if (t > D.today) D.today = t;
};

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const LOST = 'ما فيه اتصال. تأكد من الشبكة وجرّب.';
export const api = async (method, path, body, opts = {}) => {
  const raw = body instanceof Blob;
  let r;
  try {
    r = await fetch(`/api/${path}`, {
      method, signal: opts.signal,
      headers: { 'X-Sufrah': '1', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) },
      body: raw ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError(0, LOST);
  }
  if (r.status === 401) forget();
  if (r.status === 204) { setTimeout(keep); return null; }
  const j = await r.json().catch((e) => {
    if (e.name === 'AbortError') throw e;
    if (r.ok) throw new ApiError(0, LOST); // انقطع قبل ما يكمل الرد
    return {};
  });
  if (!r.ok) throw new ApiError(r.status, typeof j.detail === 'string' ? j.detail : 'صار خطأ عندنا. جرّب مرة ثانية.');
  setTimeout(keep); // بعد ما يتحدث D بالرد
  return j;
};

export const peek = (d = D.today) => D.days[d] || { t: { ...D.t }, e: [] };
const day = (d) => D.days[d] || (D.days[d] = { t: { ...D.t }, e: [] });
const body = ({ name, desc = '', cal, p, f, c, g = 0 }) => ({ name, desc, cal, p, f, c, g });
const itemBody = ({ name, cal, p, f, c, s }) => ({ name, cal, p, f, c, s });

/* كل عملية ترجع دالة تراجع */
export const addEntry = async (m, d) => {
  const r = await api('POST', 'entries', { ...body(m), ...(d ? { day: d } : {}) });
  day(r.day).e.push(r.entry);
  // لو بدأ يوم غذائي جديد والصفحة مفتوحة
  if (!d && r.day !== D.today) D.today = r.day;
  return { entry: r.entry, undo: () => delEntry(r.entry.id, r.day) };
};
export const delEntry = async (id, d) => {
  const es = day(d).e, i = es.findIndex((e) => e.id === id), old = es[i];
  await api('DELETE', `entries/${id}`);
  es.splice(i, 1);
  return { undo: () => addEntry(old, d) };
};
export const editEntry = async (id, d, m) => {
  const es = day(d).e, i = es.findIndex((e) => e.id === id), old = es[i];
  es[i] = await api('PUT', `entries/${id}`, body(m));
  return { undo: () => editEntry(id, d, old) };
};
const lib = (k) => (k === 'items' ? itemBody : body);
export const addSaved = async (k, m) => {
  const row = await api('POST', k, lib(k)(m));
  D[k].push(row);
  return { undo: () => delSaved(k, row.id) };
};
export const delSaved = async (k, id) => {
  const i = D[k].findIndex((x) => x.id === id), old = D[k][i];
  await api('DELETE', `${k}/${id}`);
  D[k].splice(i, 1);
  return { undo: () => addSaved(k, old) };
};
export const editSaved = async (k, id, m) => {
  const i = D[k].findIndex((x) => x.id === id), old = D[k][i];
  D[k][i] = await api('PUT', `${k}/${id}`, lib(k)(m));
  return { undo: () => editSaved(k, id, old) };
};

/* ---------- مشتقات ---------- */
export const logged = () => Object.keys(D.days).filter((d) => D.days[d].e.length && d < D.today).sort().reverse();
export const frequent = () => {
  const m = new Map(), from = addDays(D.today, -30);
  for (const d of Object.keys(D.days).sort()) {
    if (d <= from) continue;
    for (const e of D.days[d].e) { const x = m.get(e.name) || { n: 0 }; x.n++; x.e = e; m.set(e.name, x); }
  }
  const now = new Set(peek().e.map((e) => e.name));
  return [...m.values()].filter((x) => x.n > 1 && !now.has(x.e.name)).sort((a, b) => b.n - a.n).slice(0, 6).map((x) => x.e);
};
export const status = (x) => {
  const t = x.t.cal, d = tot(x.e).cal - t, q = t ? d / t * 100 : 0, g = D.p.goal;
  if (g === 'cut') return d <= 0 ? ['', 'ضمن هدف النزول'] : q <= 10 ? ['mid', 'فوق الهدف شوي'] : ['bad', 'فوق هدف النزول'];
  if (g === 'bulk') return d >= 0 ? ['', 'وصلت هدف التضخيم'] : q >= -10 ? ['mid', 'قريب من هدف التضخيم'] : ['bad', 'أقل من هدف التضخيم'];
  return Math.abs(q) <= 10 ? ['', 'قريب من هدف الثبات'] : Math.abs(q) <= 20 ? ['mid', 'بعيد شوي عن الثبات'] : ['bad', 'بعيد عن هدف الثبات'];
};
