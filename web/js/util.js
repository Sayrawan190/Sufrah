export const $ = (s) => document.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** يقرأ الرقم سواء انكتب 150 أو ١٥٠ أو 1٫5، ويرجع NaN لو مو رقم. */
export const num = (v) => {
  const s = String(v ?? '').trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٫،,]/g, '.');
  return /^\d*\.?\d+$|^\d+\.$/.test(s) ? +s : NaN;
};
export const r1 = (n) => Math.round(n * 10) / 10;
export const f0 = (n) => Math.round(n).toLocaleString('en-US');
export const f1 = (n) => r1(n).toLocaleString('en-US');

const p2 = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const toDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return iso(d); };
export const fd = (s, o) => toDate(s).toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', o || { weekday: 'long', day: 'numeric', month: 'long' });
export const hr = (h) => `${h % 12 || 12} ${h < 12 ? 'صباحًا' : 'مساءً'}`;
export const clock = (r) => `${r.hour % 12 || 12}:${p2(r.minute || 0)} ${r.hour < 12 ? 'صباحًا' : 'مساءً'}`;
export const HOURS = [...Array(24)].map((_, h) => [h, hr(h)]);
export const WEEK = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export const tot = (es) => es.reduce((a, e) => ({ cal: a.cal + e.cal, p: a.p + e.p, f: a.f + e.f, c: a.c + e.c }), { cal: 0, p: 0, f: 0, c: 0 });
export const macros = (m) => `بروتين ${f1(m.p)}، دهون ${f1(m.f)}، كارب ${f1(m.c)}`;

export const calm = matchMedia('(prefers-reduced-motion: reduce)');

const ICONS = {
  plate: '<circle cx="12" cy="12" r="9"/><path d="M12 12V3M12 12l7.5 5"/>',
  book: '<path d="M4 5h16M4 12h16M4 19h10"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chart: '<path d="M5 20v-7M12 20V4M19 20v-11"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 4-7 8-7s7 2 8 7"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  back: '<path d="M9 5l7 7-7 7"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  cam: '<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.5"/>',
  chat: '<path d="M4 5h16v11H10l-5 4v-4H4z"/>',
  bowl: '<path d="M3 11h18c0 5-4 8-9 8s-9-3-9-8zM8 7c0-2 2-2 2-4M14 7c0-2 2-2 2-4"/>',
  scale: '<path d="M12 4v16M6 20h12M5 7h14M5 7l-3 7h6zM19 7l-3 7h6z"/>',
  pen: '<path d="M4 20l1-5L16 4l4 4L9 19z"/>',
};
export const icon = (n, s = 26) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;

export const GOAL = { cut: 'نزول وزن', maintain: 'ثبات', bulk: 'تضخيم' };
export const GENDER = { male: 'ذكر', female: 'أنثى' };
export const ACT = {
  low: ['منخفض', 'حركة قليلة وبدون رياضة', 1.2],
  light: ['خفيف', 'رياضة يوم أو يومين بالأسبوع', 1.375],
  moderate: ['متوسط', 'رياضة 3 إلى 4 أيام', 1.55],
  high: ['عالي', 'رياضة 5 إلى 6 أيام', 1.725],
  very_high: ['عالي جدًا', 'رياضة يومية أو شغل بدني', 1.9],
};
/** معاينة فقط. الحساب المعتمد في server/nutrition.py */
export const calcTargets = (p) => {
  const age = new Date().getFullYear() - p.yob, bmr = 10 * p.w + 6.25 * p.h - 5 * age + (p.gen === 'male' ? 5 : -161);
  const cal = Math.round(bmr * ACT[p.act][2] * { cut: 0.78, maintain: 1, bulk: 1.1 }[p.goal]);
  const pr = r1(p.w * { cut: 2.2, maintain: 1.8, bulk: 1.7 }[p.goal]);
  const f = r1(Math.max(cal * { cut: 0.22, maintain: 0.28, bulk: 0.25 }[p.goal] / 9, 0.6 * p.w));
  return { cal, p: pr, f, c: r1(Math.max(cal - pr * 4 - f * 9, 0) / 4) };
};
