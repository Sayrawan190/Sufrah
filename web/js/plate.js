import { $, calm, esc, f0 } from './util.js';

export const FOOD = [['#a4561f', '#fff'], ['#ffa62b', '#2b1400'], ['#4b2015', '#fff'], ['#5c7a1f', '#fff'], ['#c23a1a', '#fff'], ['#f6d55c', '#2b1400'], ['#a83264', '#fff']];
const LEAF = 'M0 0C-9-6-11-17-4-26C6-21 9-9 0 0Z';

const FORK = 'M5 10a2.4 2.4 0 0 1 4.8 0V70a1.8 1.8 0 0 0 3.6 0V10a2.4 2.4 0 0 1 4.8 0V70a1.8 1.8 0 0 0 3.6 0V10a2.4 2.4 0 0 1 4.8 0V70a1.8 1.8 0 0 0 3.6 0V10a2.4 2.4 0 0 1 4.8 0V88C35 108 25 112 24.5 128L27 284a7 7 0 0 1-14 0L15.5 128C15 112 5 108 5 88Z';
const SPOON = 'M20 6C32 6 37 28 37 46C37 72 26 84 24.5 104L27 284a7 7 0 0 1-14 0L15.5 104C14 84 3 72 3 46C3 28 8 6 20 6Z';
const cutlery = (cls, d, extra = '') => `<svg class="cut ${cls}" viewBox="0 0 44 300" aria-hidden="true"><path d="${d}" fill="#173da8" transform="translate(3 5)"/><path d="${d}" fill="#f4f7ff"/>${extra}<path d="M20 140V278" stroke="#c3d0f7" stroke-width="3" stroke-linecap="round"/></svg>`;

let shown = new Map(), raf = 0, last = null;

/** يبني الطاولة مرة وحدة: الشوكة يسار، الصحن، الملعقة يمين. */
export const setTable = () => {
  $('#table').innerHTML = `${cutlery('fork', FORK)}
  <svg id="plate" viewBox="0 0 320 320" role="img" aria-label="صحن اليوم"><defs><pattern id="gh" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="10" height="10" fill="#fff"/><rect width="5" height="10" fill="#5f84ee"/></pattern></defs>
  <ellipse cx="160" cy="172" rx="150" ry="146" fill="#173da8"/><g id="dish"><circle cx="160" cy="160" r="150" fill="#fff"/><circle id="rim" cx="160" cy="160" r="139" fill="none" stroke="#ffa62b" stroke-width="7" stroke-linecap="round" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="1" transform="rotate(-90 160 160)"/><circle cx="160" cy="160" r="129" fill="#e3eaff"/>
  <g id="emblem"><circle cx="160" cy="160" r="129" fill="#f4f1e8"/><image href="/img/logo.svg" x="20" y="20" width="280" height="280"/></g>
  <g id="food" stroke="#e3eaff" stroke-width="5" stroke-linejoin="round"></g><g id="names" text-anchor="middle"></g></g><g id="bits"></g></svg>
  ${cutlery('spoon', SPOON, '<ellipse cx="20" cy="45" rx="11" ry="27" fill="#d5dffb"/>')}`;
};

const pt = (deg, r) => { const t = deg * Math.PI / 180; return [160 + r * Math.sin(t), 160 - r * Math.cos(t)]; };
const xy = (deg, r) => pt(deg, r).map((n) => n.toFixed(1)).join(' ');
const short = (s) => { s = String(s); if (s.length <= 8) return s; const w = s.split(' ')[0]; return w.length <= 9 ? w : `${w.slice(0, 8)}…`; };

const paint = (ws, rest) => {
  let o = '', l = '';
  for (const w of ws) {
    if (w.w < 0.4) continue;
    const [bg, ink] = w.gh ? ['url(#gh)', '#1f4fd8'] : FOOD[w.k % FOOD.length];
    const at = `fill="${bg}"${w.id ? ` class="w" data-a="edit" data-v="${w.id}"` : ''}`;
    o += w.w > 359.5 ? `<circle cx="160" cy="160" r="120" ${at}/>` : `<path d="M160 160L${xy(w.a, 120)}A120 120 0 ${w.w > 180 ? 1 : 0} 1 ${xy(w.a + w.w, 120)}Z" ${at}/>`;
    if (w.plain || w.out) continue;
    const [x, y] = pt(w.a + w.w / 2, w.w > 300 ? 0 : w.w > 100 ? 68 : 80);
    const T = (dy, size, t) => `<text x="${x.toFixed(1)}" y="${(y + dy).toFixed(1)}" font-size="${size}" fill="${ink}">${t}</text>`;
    if (w.w >= 44) l += T(-2, 17, esc(w.gh ? 'الجديد' : short(w.name))) + T(17, 16, f0(w.cal));
    else if (w.w >= 20) l += T(6, 15, f0(w.cal));
  }
  if (rest && ws.length) {
    const end = Math.max(...ws.map((w) => w.a + w.w));
    if (360 - end > 58) { const [x, y] = pt((end + 360) / 2, 72); l += `<text x="${x.toFixed(1)}" y="${(y - 2).toFixed(1)}" font-size="17" fill="#1f4fd8">باقي</text><text x="${x.toFixed(1)}" y="${(y + 18).toFixed(1)}" font-size="18" fill="#1f4fd8">${f0(rest)}</text>`; }
  }
  $('#food').innerHTML = o;
  $('#names').innerHTML = l;
};

/**
 * items: [{key, name, cal, k, id?, gh?, plain?}] والحصص تتحرك من مكانها الحالي للجديد.
 * emblem: يظهر الشعار وسط الصحن لما يكون فاضي.
 */
export const drawPlate = (items, goal, { label = 'صحن اليوم', rest = true, delay = 0 } = {}) => {
  const sum = items.reduce((a, e) => a + e.cal, 0), full = Math.max(goal, sum, 1);
  let a = 0;
  const next = items.map((e) => { const w = e.cal / full * 360, x = { ...e, a, w }; a += w; return x; });
  const keys = new Set(next.map((x) => x.key)), from = shown;
  const gone = [...from.values()].filter((x) => !keys.has(x.key) && !x.gh).map((x) => ({ ...x, a: x.a + x.w / 2, w: 0, out: 1 }));
  const plan = [...next, ...gone].map((to) => ({ to, f: from.get(to.key) || { a: to.a, w: 0 } }));
  $('#plate').setAttribute('aria-label', label);
  $('#emblem').classList.toggle('off', items.length > 0);
  const left = rest && goal > sum ? goal - sum : 0;
  const sig = JSON.stringify([next.map((x) => [x.key, x.a, x.w, x.name, x.k]), left]);
  if (sig === last) return;
  last = sig;
  cancelAnimationFrame(raf);
  const done = () => { shown = new Map(next.map((x) => [x.key, x])); paint(next, left); };
  if (calm.matches || document.hidden) return done();
  const t0 = performance.now() + delay, ms = 620;
  const frame = (t) => {
    const p = Math.min(1, Math.max(0, (t - t0) / ms)), e = 1 - (1 - p) ** 4;
    const now = plan.map(({ to, f }) => ({ ...to, a: f.a + (to.a - f.a) * e, w: f.w + (to.w - f.w) * e }));
    shown = new Map(now.map((x) => [x.key, x]));
    paint(now, left);
    if (p < 1) raf = requestAnimationFrame(frame); else done();
  };
  raf = requestAnimationFrame(frame);
};

// الحركة مرة وحدة، وبعدها ينشال الكلاس عشان ما تتكرر لما يرجع الصحن للشاشة
const once = (el, cls) => {
  el.classList.remove(cls); void el.getBoundingClientRect(); el.classList.add(cls);
  Promise.allSettled(el.getAnimations().map((x) => x.finished)).then((r) => { if (r.every((x) => x.status === 'fulfilled')) el.classList.remove(cls); });
};
/** أول فتح: الشوكة والملعقة والصحن ينزلون على السفرة. */
export const lay = () => { const t = $('#table'); t.classList.add('lay'); setTimeout(() => t.classList.remove('lay'), 1100); };
const fly = (el, frames, o) => { const x = el.animate(frames, { fill: 'both', ...o }); x.onfinish = () => el.remove(); };
const bit = (html) => { const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.innerHTML = html; $('#bits').append(g); return g; };

/** الملعقة تغرف وتحط الأكل في مكان حصته. */
export const serve = (k, at) => {
  if (calm.matches) return;
  once($('.spoon'), 'serve');
  once($('#dish'), 'thud');
  const [x, y] = pt(at, 74);
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4, r = 6 + (i % 3) * 13, X = x + Math.cos(a) * r, Y = y + Math.sin(a) * r;
    fly(bit(`<circle r="${5 + i % 4 * 1.8}" fill="${FOOD[k % FOOD.length][0]}"/>`),
      [{ transform: `translate(${230 + i * 3}px,${10 + i * 4}px) scale(.5)`, opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: `translate(${X}px,${Y}px) scale(1)`, opacity: 1, offset: 0.85 }, { transform: `translate(${X}px,${Y}px) scale(.3)`, opacity: 0 }],
      { duration: 520, delay: 180 + i * 28, easing: 'cubic-bezier(.5,0,.8,.6)' });
  }
  navigator.vibrate?.(12);
};
/** الشوكة تشيل حصة انحذفت. */
export const pickUp = () => { if (!calm.matches) once($('.fork'), 'take'); };

/** ورق الشعار ينتثر حول الصحن لما يضبط اليوم. */
export const garnish = () => {
  if (calm.matches) return;
  for (let i = 0; i < 14; i++) {
    const a = i / 14 * 360, [x, y] = pt(a, 95), [X, Y] = pt(a + 14, 172 + (i % 3) * 16);
    fly(bit(`<path d="${LEAF}" fill="${['#354B3C', '#ffa62b', '#fff'][i % 3]}"/>`),
      [{ transform: `translate(${x}px,${y}px) rotate(${a}deg) scale(0)`, opacity: 1 }, { transform: `translate(${X}px,${Y}px) rotate(${a + 40}deg) scale(1.1)`, opacity: 1, offset: 0.55 }, { transform: `translate(${X}px,${Y + 22}px) rotate(${a + 90}deg) scale(.9)`, opacity: 0 }],
      { duration: 1500, delay: 500 + i * 22, easing: 'cubic-bezier(.2,.7,.3,1)' });
  }
};
export const rim = (share) => { $('#rim').style.strokeDashoffset = 1 - Math.min(1, share); };

let cN = null, cR = 0;
/** يعدّ الرقم في العنوان من القديم للجديد. */
export const headline = (make, value, instant) => {
  const el = $('#hl');
  cancelAnimationFrame(cR);
  const from = cN;
  if (from === null || instant || calm.matches || document.hidden || Math.sign(from) !== Math.sign(value || 1)) { cN = value; el.textContent = make(value); return; }
  const t0 = performance.now();
  const step = (t) => { const p = Math.min(1, Math.max(0, (t - t0) / 620)), e = 1 - (1 - p) ** 4; cN = from + (value - from) * e; el.textContent = make(cN); if (p < 1) cR = requestAnimationFrame(step); else cN = value; };
  cR = requestAnimationFrame(step);
};
