import { addDays, tot } from './util.js';

/** D: بيانات المستخدم كما رجعت من السيرفر. ui: حالة الشاشة فقط. */
export let D = null;
export const ui = { r: 'today', f: {}, er: {}, chat: [], step: 0, tab: 'week', lib: 'meals', page: 14 };
export const setD = (d) => { D = d; overlay(); };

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
    setD(s.d); at = s.at; return true;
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
const lib = (k) => (k === 'items' ? itemBody : body);
const rows = (k, d) => (k === 'entries' ? day(d).e : D[k]);
const put = (l, x) => { const i = l.findIndex((y) => y.id === x.id); if (i < 0) l.push(x); else l[i] = x; };
const cut = (l, id) => { const i = l.findIndex((y) => y.id === id); if (i >= 0) l.splice(i, 1); };

/* ---------- إضافات بانتظار النت ----------
   كل إضافة: id سالب مؤقت للشاشة، وcid ثابت يمنع التكرار في السيرفر، وuid صاحبها.
   ما تنمسح من الجهاز إلا بعد ما يأكد السيرفر حفظها. */
const QUEUE = 'sufrah-queue';
const readQ = () => { try { return JSON.parse(localStorage.getItem(QUEUE)) || []; } catch { return []; } };
const writeQ = (q) => localStorage.setItem(QUEUE, JSON.stringify(q));
const mine = () => (D?.id ? readQ().filter((o) => o.uid === D.id) : []);
/** عدد الإضافات اللي ما وصلت للسيرفر. */
export const waiting = () => mine().filter((o) => !o.del).length;
/** فيه شيء يستاهل نحاول نرسله؟ اللي رفضه السيرفر ينتظر التحديث الجاي. */
export const unsent = () => mine().some((o) => !o.err);
const overlay = () => {
  if (!D?.ready) return;
  const sure = (l) => l.filter((x) => !x.wait);
  for (const x of Object.values(D.days)) x.e = sure(x.e);
  D.meals = sure(D.meals); D.items = sure(D.items);
  for (const o of mine()) if (!o.del) rows(o.k, o.b.day).push({ ...o.b, id: o.id, wait: 1, err: o.err });
};
const change = (id, fn) => {
  const q = readQ(), i = q.findIndex((o) => o.id === id);
  if (i < 0) throw new ApiError(409, 'انرسلت قبل شوي من نافذة ثانية. حدّث الصفحة وجرّب.');
  q[i] = fn(q[i]); writeQ(q); overlay();
};
const sent = new Map();
/** الرقم المؤقت يصير رقم السيرفر بعد الإرسال. */
export const real = (id) => sent.get(id) ?? id;

const post = async (k, b, d) => {
  const cid = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
  try {
    return await api('POST', k, { ...b, ...(d ? { day: d } : {}), cid }, { signal: AbortSignal.timeout?.(8000) });
  } catch (e) {
    if (e.status !== 0 || !D?.id) throw e;
    offline();
    const q = readQ(), id = Math.min(-Date.now(), ...q.map((o) => o.id - 1));
    if (k === 'entries') b = { ...b, day: d || D.today };
    try { writeQ([...q, { id, cid, uid: D.id, k, b }]); } catch { throw e; } // الجهاز ما قدر يحفظها
    overlay();
    return { ...b, id, wait: 1 };
  }
};
/** يرسل المنتظر بالترتيب. يوقف لو انقطع النت أو تعطل السيرفر، والباقي ينتظر. */
export const flush = async () => {
  for (const o of mine()) {
    let r = null, err = 0;
    const b = { ...o.b, cid: o.cid };
    if (b.day > D.today) b.day = D.today; // ساعة الجوال كانت متقدمة
    try {
      r = await api('POST', o.k, b);
      // انحذفت وهي تنتظر: يمكن وصلت من محاولة سابقة، فنحذفها من السيرفر بعد
      if (o.del) await api('DELETE', `${o.k}/${(r.entry || r).id}`).catch((e) => { if (e.status !== 404) throw e; });
    } catch (e) {
      if (e.status === 0 || e.status === 401) throw e;
      if (e.status >= 500 || e.status === 429) return;
      err = 1;
    }
    const q = readQ(), i = q.findIndex((x) => x.id === o.id);
    if (i >= 0) {
      if (JSON.stringify(q[i]) !== JSON.stringify(o)) continue; // تعدّلت وهي تنرسل، ترجع تنرسل بآخر شكل
      if (err && !o.del) q[i] = { ...o, err: 1 }; else q.splice(i, 1);
      writeQ(q);
    }
    overlay();
    if (err) continue;
    const x = r.entry || r, l = rows(o.k, r.day);
    if (o.del) cut(l, x.id); else { put(l, x); sent.set(o.id, x.id); }
  }
};

/* كل عملية ترجع دالة تراجع */
export const addEntry = async (m, d) => {
  const r = await post('entries', body(m), d), e = r.wait ? r : r.entry;
  if (!r.wait) {
    put(day(r.day).e, e);
    // لو بدأ يوم غذائي جديد والصفحة مفتوحة
    if (!d && r.day !== D.today) D.today = r.day;
  }
  return { entry: e, undo: () => delEntry(e.id, r.day) };
};
const del = async (k, id, d) => {
  id = real(id);
  const old = rows(k, d).find((x) => x.id === id);
  if (id < 0) change(id, (o) => ({ ...o, del: 1 }));
  else { await api('DELETE', `${k}/${id}`); cut(rows(k, d), id); }
  return old;
};
const edit = async (k, id, b, d) => {
  id = real(id);
  const old = rows(k, d).find((x) => x.id === id);
  if (id < 0) change(id, ({ err, ...o }) => ({ ...o, b: { ...o.b, ...b } }));
  else put(rows(k, d), await api('PUT', `${k}/${id}`, b));
  return old;
};
export const delEntry = async (id, d) => { const old = await del('entries', id, d); return { undo: () => addEntry(old, d) }; };
export const editEntry = async (id, d, m) => { const old = await edit('entries', id, body(m), d); return { undo: () => editEntry(id, d, old) }; };
export const addSaved = async (k, m) => {
  const row = await post(k, lib(k)(m));
  if (!row.wait) put(D[k], row);
  return { wait: row.wait, undo: () => delSaved(k, row.id) };
};
export const delSaved = async (k, id) => { const old = await del(k, id); return { undo: () => addSaved(k, old) }; };
export const editSaved = async (k, id, m) => { const old = await edit(k, id, lib(k)(m)); return { undo: () => editSaved(k, id, old) }; };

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
