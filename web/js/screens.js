import { ACT, GENDER, GOAL, HOURS, WEEK, addDays, calcTargets, clock, esc, f0, f1, fd, hr, icon, iso, macros, num, r1, toDate, tot } from './util.js';
import { D, frequent, logged, peek, status, ui } from './store.js';
import { FOOD } from './plate.js';

/* ---------- قطع مشتركة ---------- */
export const B = (t, a, v = '', c = '') => `<button class="b ${c}" data-a="${a}" data-v="${esc(v)}">${t}</button>`;
/** زر حذف: ما ينفّذ إلا بعد ما تستمر بالضغط عليه. */
const holdX = (a, id, name, extra) => `<button class="ib hold" data-hold="800" data-a="${a}" data-v="${id}" ${extra} aria-label="احذف ${esc(name)}، استمر بالضغط">${icon('x', 20)}<svg class="ring" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="19" pathLength="1"/></svg></button>`;
const holdB = (t, a, ms) => `<button class="b o hold red" data-hold="${ms}" style="--ms:${ms}ms" data-a="${a}">${t}</button>`;
const addB = (t, v) => `<button class="b s add" data-a="form" data-v="${v}">${icon('plus', 20)}${t}</button>`;
const head = (t, back, act = '') => `<div class="h">${back ? `<button class="ib" data-a="go" data-v="${back}" aria-label="رجوع">${icon('back')}</button>` : ''}<h2 tabindex="-1">${esc(t)}</h2>${act}</div>`;
const inp = (id, l, o = {}) => `<div class="f ${o.t ? '' : 'n'}"><label for="${id}">${l}</label><input type="${o.type || 'text'}" id="${id}" value="${esc(ui.f[id] ?? '')}" ${o.t ? '' : 'inputmode="decimal"'} autocomplete="${o.ac || 'off'}" ${o.ltr ? 'dir="ltr" autocapitalize="none" spellcheck="false"' : ''} ${ui.er[id] ? `aria-invalid="true" aria-describedby="${id}-e"` : ''} ${o.ph ? `placeholder="${esc(o.ph)}"` : ''}>${o.h ? `<small>${o.h}</small>` : ''}${ui.er[id] ? `<div class="er" id="${id}-e">${esc(ui.er[id])}</div>` : ''}</div>`;
const sel = (id, l, os, v) => `<div class="f"><label for="${id}">${l}</label><select id="${id}">${os.map(([k, t]) => `<option value="${k}"${String(v) === String(k) ? ' selected' : ''}>${t}</option>`).join('')}</select></div>`;
const seg = (a, cur, os) => `<div class="seg">${os.map(([k, t]) => `<button data-a="${a}" data-v="${k}" aria-pressed="${k === cur}">${t}</button>`).join('')}</div>`;
const macroFields = () => `${inp('cal', 'السعرات')}<div class="three">${inp('p', 'بروتين')}${inp('f', 'دهون')}${inp('c', 'كارب')}</div>`;
const info = (t) => `<p class="note info">${t}</p>`;
const problem = () => (ui.er.top ? `<p class="note bad" role="alert">${esc(ui.er.top)}</p>` : '');
export const steam = (t) => `<div class="cook" role="status"><svg viewBox="0 0 64 56" width="64" height="56" fill="none" stroke-linecap="round" aria-hidden="true"><g stroke="#8fa8ee" stroke-width="3.5"><path d="M22 20c0-6 5-6 5-12"/><path d="M32 18c0-6 5-6 5-12"/><path d="M42 20c0-6 5-6 5-12"/></g><path d="M8 28h48c0 14-10 22-24 22S8 42 8 28Z" fill="#ffa62b"/></svg><span>${t}</span></div>`;

const tiles = (s, t) => `<div class="tiles">${[['p', 'بروتين'], ['f', 'دهون'], ['c', 'كارب']].map(([k, n]) => { const l = t[k] - s[k]; return `<div><i style="height:${t[k] ? Math.min(100, s[k] / t[k] * 100) : 0}%"></i><b>${f0(Math.abs(l))}</b>${n} ${l >= 0 ? 'باقي' : 'زيادة'}<br><small>${f0(s[k])} من ${f0(t[k])} جم</small></div>`; }).join('')}</div>`;
const threeTiles = (m) => `<div class="tiles"><div><b>${f1(m.p)}</b>بروتين</div><div><b>${f1(m.f)}</b>دهون</div><div><b>${f1(m.c)}</b>كارب</div></div>`;
const entries = (d, newest) => {
  const es = peek(d).e;
  return es.length ? `<ul class="l">${(newest ? (x) => x.reverse() : (x) => x)(es.map((e, k) => `<li class="${e.id === ui.fresh ? 'fresh' : ''}"><button class="r" data-a="edit" data-v="${e.id}" data-d="${d}" aria-label="عدّل ${esc(e.name)}"><i style="background:${FOOD[k % 7][0]}"></i><span><b>${esc(e.name)}</b><small>${esc(e.desc ? `${e.desc}. ` : '')}${macros(e)}</small></span><b>${f0(e.cal)}</b></button>${holdX('del', e.id, e.name, `data-d="${d}"`)}</li>`)).join('')}</ul>` : info('ما فيه وجبات مسجلة في هذا اليوم.');
};
const notes = (s, t) => {
  const o = [], d = s.cal - t.cal, g = D.p.goal;
  if (g === 'bulk' && d < 0) o.push(`باقي لك ${f0(-d)} سعرة عشان توصل هدف التضخيم.`);
  if (g === 'maintain' && t.cal > 0 && d / t.cal > 0.1) o.push(`أنت أعلى من هدف الثبات بـ ${f1(d / t.cal * 100)}%.`);
  if (g === 'cut' && d > 0) o.push(`تجاوزت هدف السعرات بـ ${f0(d)} سعرة.`);
  if (s.f > t.f) o.push(`تجاوزت هدف الدهون بـ ${f1(s.f - t.f)} جم.`);
  if (s.c > t.c) o.push(`تجاوزت هدف الكارب بـ ${f1(s.c - t.c)} جم.`);
  return o;
};

/* ---------- حساب الكمية والمعاينة ---------- */
export const amount = () => {
  const k = ui.pick, a = num(ui.f.amt) || 0;
  let v = k.v, x = a, g = 0, desc = '';
  if (k.t === 'item') {
    g = k.u === 'g' ? a : a * v.s; x = g / 100;
    desc = k.u === 'g' ? `${f1(a)} جم` : `${f1(a)} حصة (${f0(g)} جم)`;
  } else if (k.t === 'meal') {
    desc = a === 1 ? v.desc : `${f1(a)} × ${v.desc || 'الوجبة'}`; g = (v.g || 0) * a;
  } else {
    const q = (i) => num(ui.f[i]) || 0, s = q('s');
    v = { cal: q('cal'), p: q('p'), f: q('f'), c: q('c') };
    g = k.u === 'g' ? a : a * s;
    x = k.b === '100' ? g / 100 : k.u === 's' ? a : s ? a / s : 0;
    desc = k.u === 'g' ? `${f1(a)} جم` : `${f1(a)} حصة`;
  }
  return { name: k.t === 'photo' ? (ui.f.name || '').trim() : v.name, desc: desc.slice(0, 300), cal: r1(v.cal * x), p: r1(v.p * x), f: r1(v.f * x), c: r1(v.c * x), g: r1(g) };
};
export const formVals = () => {
  const q = (i) => num(ui.f[i]) || 0;
  return { name: (ui.f.name || '').trim(), desc: (ui.f.desc || '').trim(), cal: q('cal'), p: q('p'), f: q('f'), c: q('c'), g: q('g'), s: q('s') };
};
export const live = () => {
  if (ui.r === 'pick') { const x = amount(); return `${threeTiles(x)}<p class="sum"><b>${f0(x.cal)}</b> سعرة</p>`; }
  const v = formVals(), e = v.p * 4 + v.c * 4 + v.f * 9;
  if (!(v.cal > 0 && e > 0)) return '';
  return Math.abs(e - v.cal) > Math.max(35, v.cal * 0.35) ? `<p class="note bad">الماكروز تعطي حوالي ${f0(e)} سعرة، والمكتوب ${f0(v.cal)}. راجع الأرقام.</p>` : '';
};

/* ---------- قوائم الأكلات ---------- */
export const KIND = {
  today: ['وجبة جديدة', 'حط في الصحن', 'add'], entry: ['تعديل الوجبة', 'احفظ التعديل', 'today'],
  meal: ['وجبة دائمة جديدة', 'احفظها في وجباتي', 'foods'], mealE: ['تعديل وجبة دائمة', 'احفظ التعديل', 'foods'],
  item: ['صنف دائم جديد', 'احفظه في أصنافي', 'foods'], itemE: ['تعديل صنف دائم', 'احفظ التعديل', 'foods'],
};
export const savedList = (k, adding) => {
  const q = (ui.f.q || '').trim(), it = k === 'items', xs = D[k].filter((x) => !q || x.name.includes(q)).reverse();
  if (!D[k].length) return info(it ? 'ما عندك أصناف دائمة. احفظ الأشياء اللي توزنها دايم، مثل الرز والدجاج.' : 'ما عندك وجبات دائمة. احفظ الوجبات اللي تكررها عشان تضيفها بضغطة.');
  if (!xs.length) return info('ما لقيت شيء بهذا الاسم.');
  return `<ul class="l">${xs.map((x) => `<li><button class="r" data-a="${adding ? 'pick' : 'editSaved'}" data-k="${k}" data-v="${x.id}"><span><b>${esc(x.name)}</b><small>${it ? `لكل 100 جم، الحصة ${f0(x.s)} جم. ` : x.desc ? `${esc(x.desc)}. ` : ''}${macros(x)}</small></span><b>${f0(x.cal)}</b></button>${adding ? (it ? '' : `<button class="b s" data-a="eatMeal" data-v="${x.id}" aria-label="حط ${esc(x.name)} في الصحن">حطها</button>`) : holdX('delSaved', x.id, x.name, `data-k="${k}"`)}</li>`).join('')}</ul>`;
};
const search = (k) => (D[k].length > 4 ? `<div class="f"><label for="q">ابحث بالاسم</label><input type="text" id="q" value="${esc(ui.f.q || '')}" autocomplete="off"></div>` : '');
const aiLeft = (k, w) => `<p class="dim">باقي لك ${D.ai[k]} من ${D.limits[k]} ${w} اليوم.</p>`;

/* ---------- التسجيل الأول ---------- */
export const STEPS = [['name', 'اسمك'], ['yob', 'ميلادك'], ['h', 'طولك'], ['w', 'وزنك'], ['gen', 'الجنس'], ['act', 'نشاطك'], ['goal', 'هدفك'], ['start', 'بداية يومك'], ['t', 'أهدافك']];
const DAY_HINT = '<p class="dim">لو اخترت 4 صباحًا، أكل الساعة 2 بعد نص الليل ينحسب على اليوم اللي قبله.</p>';

/* ---------- التقدم ---------- */
export const lastMonth = () => {
  const n = toDate(D.today), a = iso(new Date(n.getFullYear(), n.getMonth() - 1, 1)), b = iso(new Date(n.getFullYear(), n.getMonth(), 0));
  const ds = logged().filter((d) => d >= a && d <= b), N = toDate(b).getDate(), m = {};
  for (const d of ds) for (const e of D.days[d].e) { const x = (m[e.name] ??= { name: e.name, n: 0, cal: 0 }); x.n++; x.cal += e.cal; }
  return { a, ds, N, rate: r1(ds.length / N * 100), top: Object.values(m).sort((x, y) => y.cal - x.cal).slice(0, 5) };
};
const TAB = {
  week() {
    const ds = logged().slice(0, 7);
    if (!ds.length) return info('ما عندك بيانات كافية. سجّل وجباتك كم يوم ويطلع لك ملخص الأسبوع.');
    const n = ds.length, s = tot(ds.map((d) => tot(D.days[d].e))), g = tot(ds.map((d) => D.days[d].t)), d = s.cal - g.cal, q = g.cal ? d / g.cal * 100 : 0, a = Math.abs(q);
    const [gr, mo] = a <= 5 ? ['ممتاز', 'أسبوعك مضبوط. كمّل على نفس الرتم.'] : a <= 10 ? ['كويس', 'أنت قريب من الهدف. تعديل بسيط وبتصير ممتاز.'] : a <= 15 ? ['متوسط', 'فيه فرق واضح عن الهدف. اضبط كمياتك شوي.'] : a <= 20 ? ['يحتاج تعديل', 'الفرق كبير. ركّز على توزيع الوجبات خلال اليوم.'] : ['بعيد عن الهدف', 'ارجع للهدف تدريجيًا.'];
    const miss = [...Array(7)].filter((_, i) => !ds.includes(addDays(D.today, -1 - i))).length;
    const mx = Math.max(D.t.cal, ...ds.map((x) => tot(D.days[x].e).cal)) * 1.08, sg = (v) => (v > 0 ? '+' : '−') + f0(Math.abs(v));
    const bad = D.p.goal === 'cut' ? d > 0 : D.p.goal === 'bulk' ? d < 0 : a > 10;
    return `<div class="grade"><span>تقييم الأسبوع</span><b>${gr}</b>${mo}</div>${bad && g.cal ? `<p class="note bad">أكلك ${d > 0 ? 'أعلى' : 'أقل'} من هدف الأسبوع بحوالي ${f0(Math.abs(d))} سعرة (${f1(a)}%).</p>` : ''}
    <section><h3>كل يوم مقابل هدفه</h3><div class="bars">${ds.slice().reverse().map((x) => { const c = tot(D.days[x].e).cal, t = D.days[x].t.cal; return `<button data-a="day" data-v="${x}" aria-label="${fd(x)}: ${f0(c)} من ${f0(t)}"><span class="${c > t ? 'ov' : ''}" style="height:${c / mx * 100}%">${f0(c)}</span>${fd(x, { weekday: 'short' })}</button>`; }).join('')}<div class="goal" style="bottom:calc((100% - 21px)*${D.t.cal / mx} + 21px)"></div></div><p class="dim">الخط المنقط هدفك ${f0(D.t.cal)}. الأحمر يوم تعديت فيه. اضغط اليوم تشوف وجباته.</p></section>
    <section><h3>المتوسط اليومي</h3>${[['cal', 'سعرات', ''], ['p', 'بروتين', ' جم'], ['f', 'دهون', ' جم'], ['c', 'كارب', ' جم']].map(([k, l, u]) => `<div class="row"><span>${l}</span><span><b>${f0(s[k] / n)}${u}</b> <span class="dim">من ${f0(g[k] / n)}، المجموع ${f0(s[k])} (<bdi dir="ltr">${sg(s[k] - g[k])}</bdi>)</span></span></div>`).join('')}</section><p class="dim">محسوب على آخر ${n} أيام مسجلة قبل اليوم. أيام بدون تسجيل في آخر أسبوع: ${miss}.</p>`;
  },
  history() {
    const ds = logged();
    if (!ds.length) return `${info('ما فيه أيام مسجلة في آخر 100 يوم.')}${ui.noOlder ? '' : B('دوّر في الأقدم', 'more', '', 'o')}`;
    return `<ul class="l">${ds.slice(0, ui.page).map((d) => { const x = D.days[d], [c, t] = status(x), s = tot(x.e); return `<li><button class="r" data-a="day" data-v="${d}"><i class="dot ${c}"></i><span><b>${fd(d)}</b><small>${t}. ${macros(s)}</small></span><b>${f0(s.cal)}</b></button></li>`; }).join('')}</ul>${ds.length > ui.page || !ui.noOlder ? B('اعرض الأقدم', 'more', '', 'o') : ''}`;
  },
  weight() {
    const w = D.w, g = D.p.goal, L = w.at(-1);
    let ch = '';
    if (w.length > 1) {
      const v = w.slice(-12), lo = Math.min(...v.map((x) => x.w)) - 0.4, hi = Math.max(...v.map((x) => x.w)) + 0.4, t0 = +toDate(v[0].d), t1 = +toDate(L.d);
      const p = v.map((x) => [320 - (+toDate(x.d) - t0) / ((t1 - t0) || 1) * 290, 24 + (hi - x.w) / (hi - lo) * 110]), ln = `M${p.map((q) => q.map((n) => n.toFixed(1)).join(' ')).join('L')}`, e = p.at(-1);
      ch = `<svg class="line" viewBox="0 0 350 172" role="img" aria-label="الوزن من ${v[0].w} إلى ${L.w} كجم"><path class="area" d="${ln}L${e[0].toFixed(1)} 148L320 148Z" fill="#e3eaff"/><path class="ln" pathLength="1" d="${ln}" fill="none" stroke="#1f4fd8" stroke-width="4" stroke-linejoin="round"/>${p.map((q, i) => `<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="${i === p.length - 1 ? 7 : 4}" fill="${i === p.length - 1 ? '#ffa62b' : '#1f4fd8'}" stroke="#fff" stroke-width="2"/>`).join('')}<g font-weight="800" font-size="16" fill="#14214a" text-anchor="middle"><text x="${p[0][0]}" y="${p[0][1] - 12}">${v[0].w}</text><text x="${e[0]}" y="${e[1] - 13}">${L.w}</text></g><g font-size="13" fill="#4d5a85"><text x="345" y="167" text-anchor="start">${fd(v[0].d, { day: 'numeric', month: 'long' })}</text><text x="5" y="167" text-anchor="end">${fd(L.d, { day: 'numeric', month: 'long' })}</text></g></svg>`;
    }
    const d = w.length > 1 ? r1(L.w - w[0].w) : 0;
    return `${w.length > 1 ? `<h3>${d < 0 ? 'نزلت' : d > 0 ? 'زدت' : 'وزنك ثابت'}${d ? ` ${f1(Math.abs(d))} كيلو` : ''} من ${fd(w[0].d, { day: 'numeric', month: 'long' })}</h3>${ch}` : ''}<div class="two end">${inp('nw', 'وزنك اليوم بالكيلو', { ph: L ? String(L.w) : '80' })}${B('سجّل وزني', 'saveWeight')}</div>${w.length ? `<ul class="l">${w.map((x, i) => { const f = i ? r1(x.w - w[i - 1].w) : null, ok = g === 'cut' ? f < 0 : g === 'bulk' ? f > 0 : Math.abs(f) <= 0.3; return `<li><div class="r"><i class="dot ${f === null || ok ? '' : f === 0 || (g === 'maintain' && Math.abs(f) <= 0.8) ? 'mid' : 'bad'}"></i><span><b>${fd(x.d, { day: 'numeric', month: 'long' })}</b><small>${f === null ? 'أول تسجيل' : f === 0 ? 'ثابت' : f < 0 ? `نقص ${f1(-f)} كجم` : `زاد ${f1(f)} كجم`}</small></span><b>${f1(x.w)}</b></div></li>`; }).reverse().slice(0, ui.page).join('')}</ul>${w.length > ui.page ? B('اعرض الأقدم', 'more', '', 'o') : ''}` : ''}`;
  },
  month() {
    const m = lastMonth(), nm = fd(m.a, { month: 'long' }), rep = D.reports[m.a];
    if (m.rate < 65) return info(`سجلت ${m.ds.length} يوم من ${m.N} في ${nm} (${m.rate}%). نحتاج 65% على الأقل عشان يطلع تقرير دقيق.`);
    return `<div class="grade"><span>التزامك في ${nm}</span><b>${m.ds.length} من ${m.N} يوم</b>${m.rate}% من الشهر مسجل</div>${rep ? `<div class="note info rep">${esc(rep)}</div>` : ''}${problem()}${ui.busy ? steam('يكتب التقرير') : B(rep ? 'اكتبه من جديد' : 'اكتب لي تقرير الشهر', 'report', '', rep ? 'o' : '')}<section><h3>أكثر وجبات أخذت من سعراتك</h3>${m.top.map((x) => `<div class="top5"><div><span>${esc(x.name)} <span class="dim">${x.n} ${x.n > 10 ? 'مرة' : 'مرات'}</span></span><b>${f0(x.cal)}</b></div><div class="bar"><i style="width:${x.cal / m.top[0].cal * 100}%"></i></div></div>`).join('')}</section>`;
  },
};

const REM = [['b', 'الفطور'], ['l', 'الغداء'], ['d', 'العشاء'], ['s', 'السناك']];
const remRow = (k, n, label) => { const r = D.rem[k]; return `<div class="rem"><label for="r-${k}"><b>${label}</b></label><input type="checkbox" class="sw" id="r-${k}" data-c="rem" data-v="${k}" ${r ? 'checked' : ''}>${r ? `<button class="time" data-a="time" data-v="${k}" aria-label="غيّر وقت تذكير ${n}"><b>${k === 'w' ? `${WEEK[r.weekday]}، ` : ''}${clock(r)}</b><span>غيّر</span></button>` : ''}</div>`; };
/** نافذة الوقت: ساعة ودقيقة وصباح أو مساء، ومعها اليوم لتذكير الوزن. */
export const timeDialog = ({ k, h, m, pm, wd }) => {
  const col = (id, l, v, max) => `<div><button data-a="tick" data-v="${id}+" aria-label="زد ${l}">${icon('up')}</button><input type="text" inputmode="numeric" maxlength="2" id="${id}" aria-label="${l}" value="${v}" data-max="${max}"><button data-a="tick" data-v="${id}-" aria-label="أنقص ${l}">${icon('down')}</button></div>`;
  return `<h3>متى نذكرك؟ ${k === 'w' ? 'الوزن' : REM.find((x) => x[0] === k)[1]}</h3>${k === 'w' ? `<div class="wd">${[6, 0, 1, 2, 3, 4, 5].map((i) => `<button data-a="tmDay" data-v="${i}" aria-pressed="${i === wd}">${WEEK[i]}</button>`).join('')}</div>` : ''}
  <div class="clock" dir="ltr">${col('tmh', 'الساعة', h, 12)}<b>:</b>${col('tmm', 'الدقيقة', String(m).padStart(2, '0'), 59)}</div>
  ${seg('tmHalf', pm ? 'pm' : 'am', [['am', 'صباحًا AM'], ['pm', 'مساءً PM']])}<div class="er" id="tme" role="alert" hidden></div>${B('احفظ الوقت', 'tmSave')}${B('رجوع', 'close', '', 'o')}`;
};

/* ---------- الشاشات ---------- */
export const S = {
  auth() {
    const m = ui.auth, T = { login: ['هلا فيك', 'ادخل', 'login'], register: ['حساب جديد', 'أنشئ حسابي', 'register'], claim: ['اربط حسابك في البوت', 'اربط حسابي', 'claim'] }[m];
    return `${head(T[0])}${m === 'claim' ? '<p>أدخل الرمز اللي طلع لك من السيرفر، واختر اسم مستخدم وكلمة مرور. سجلك القديم كله بيكون هنا.</p>' : ''}
    ${m === 'claim' || (m === 'register' && ui.needCode) ? inp('code', m === 'claim' ? 'رمز الربط' : 'رمز الدعوة', { t: 1, ltr: 1 }) : ''}
    ${inp('username', 'اسم المستخدم', { t: 1, ltr: 1, ac: 'username', h: m === 'login' ? '' : 'حروف إنجليزية وأرقام' })}${inp('password', 'كلمة المرور', { t: 1, ltr: 1, type: 'password', ac: m === 'login' ? 'current-password' : 'new-password', h: m === 'login' ? '' : '8 خانات أو أكثر' })}
    ${problem()}${B(T[1], T[2])}${m === 'login' ? `${B('حساب جديد', 'authTab', 'register', 'o')}${B('عندي حساب في البوت', 'authTab', 'claim', 'o')}` : B('عندي حساب، أبغى أدخل', 'authTab', 'login', 'o')}`;
  },
  start() {
    const k = STEPS[ui.step][0], choose = (os) => `<div class="stack">${os.map(([v, t, s]) => `<button class="b o" data-a="obSet" data-v="${v}">${t}${s ? `<small>${s}</small>` : ''}</button>`).join('')}</div>`;
    const Q = {
      name: () => ['وش اسمك؟', `<p>كم سؤال سريع عشان أحسب سعراتك والبروتين والدهون والكارب.</p>${inp('name', 'اسم واحد', { t: 1 })}`],
      yob: () => ['متى انولدت؟', inp('yob', 'سنة الميلاد', { ph: '2003' })], h: () => ['كم طولك؟', inp('h', 'بالسنتيمتر', { ph: '173' })], w: () => ['كم وزنك؟', inp('w', 'بالكيلو', { ph: '79.5' })],
      gen: () => ['الجنس', choose(Object.entries(GENDER))], act: () => ['كم تتحرك؟', choose(Object.entries(ACT).map(([v, a]) => [v, a[0], a[1]]))], goal: () => ['وش هدفك؟', choose(Object.entries(GOAL))],
      start: () => ['متى يبدأ يومك الغذائي؟', sel('start', 'الساعة', HOURS, ui.f.start ?? 4) + DAY_HINT],
      t: () => { const c = calcTargets(ui.ob); return ['كيف نحدد أهدافك؟', `<div class="grade"><span>حسبتها لك من معلوماتك</span><b>${f0(c.cal)} سعرة</b>${macros(c)}</div>${problem()}${B('اعتمدها وابدأ', 'obAuto')}<h3>أو اكتبها بنفسك</h3>${macroFields()}${B('ابدأ بأرقامي', 'obManual', '', 'o')}`]; },
    }[k]();
    return `${head(Q[0])}${Q[1]}${['name', 'yob', 'h', 'w', 'start'].includes(k) ? B('التالي', 'obNext') : ''}${ui.step ? B('السؤال السابق', 'obBack', '', 'o') : B(D.ready ? 'إلغاء' : 'تسجيل خروج', D.ready ? 'obCancel' : 'logout', '', 'o')}`;
  },
  today() {
    const x = peek(), s = tot(x.e), n = notes(s, D.t), fr = frequent();
    return `<div class="h"><h2 tabindex="-1">هلا ${esc(D.p.name)}</h2><span class="dim">${fd(D.today)}</span></div>${tiles(s, D.t)}${n.length ? `<div class="note ${D.p.goal === 'bulk' ? '' : 'bad'}">${n.join('<br>')}</div>` : ''}
    ${fr.length ? `<section class="more"><h3>كرّر</h3><div class="chips">${fr.map((e) => `<button class="b o s" data-a="again" data-v="${esc(e.name)}">${esc(e.name)} ${f0(e.cal)}</button>`).join('')}</div></section>` : ''}
    <section><div class="h"><h3>وجبات اليوم</h3><button class="link" data-a="day" data-v="${D.today}" hidden>شوف الكل (${x.e.length})</button></div>${x.e.length ? entries(D.today, true) : `${info('صحنك فاضي. سجّل أول وجبة اليوم.')}<br>${B('سجّل وجبة', 'go', 'add')}`}</section>`;
  },
  add() {
    return `${head('وش نحط في الصحن؟')}<div class="pick">
    <button data-a="go" data-v="meals">${icon('bowl', 32)}<b>وجبة دائمة</b><small>${D.meals.length} محفوظة</small></button>
    <button data-a="go" data-v="items">${icon('scale', 32)}<b>صنف دائم</b><small>بالجرام أو الحصة، ${D.items.length} محفوظ</small></button>
    <button class="big" data-a="go" data-v="ai">${icon('chat', 32)}<b>قل للذكاء وش أكلت</b><small>اكتبها بكلامك، بالجرامات أو بدونها، ويحسبها لك</small></button>
    <button data-a="form" data-v="today">${icon('pen', 32)}<b>وجبة جديدة</b><small>تكتب معلوماتها كاملة</small></button>
    <button data-a="go" data-v="photo">${icon('cam', 32)}<b>صوّر الملصق</b><small>جدول القيم على المنتج</small></button></div>
    <h3>ما هي محفوظة عندك؟</h3><div class="two">${B('احفظ وجبة دائمة', 'form', 'meal', 'o')}${B('احفظ صنف دائم', 'form', 'item', 'o')}</div>`;
  },
  meals: () => `${head('وجباتي الدائمة', 'add', addB('جديدة', 'meal'))}${search('meals')}<p class="dim">اضغط الاسم لو تبغى نص الكمية أو ضعفها.</p><div id="lst">${savedList('meals', true)}</div>`,
  items: () => `${head('أصنافي الدائمة', 'add', addB('جديد', 'item'))}${search('items')}<div id="lst">${savedList('items', true)}</div>`,
  pick() {
    const k = ui.pick, ph = k.t === 'photo';
    return `${head(ph ? 'راجع أرقام الملصق' : k.v.name, { item: 'items', meal: 'meals', photo: 'photo' }[k.t])}${ph ? `${inp('name', 'اسم المنتج', { t: 1, ph: 'مثال: جرانولا' })}<div class="f"><b>الأرقام المكتوبة محسوبة على</b>${seg('basis', k.b, [['serv', 'حصة'], ['100', '100 جم']])}</div>${macroFields()}${inp('s', 'حجم الحصة بالجرام', { h: 'لازم إذا بتحسب بالجرام أو بتحفظه صنف دائم' })}` : `<p class="dim">${k.t === 'item' ? `${f0(k.v.cal)} سعرة لكل 100 جم، والحصة ${f0(k.v.s)} جم` : esc(k.v.desc)}</p>`}
    <div class="f"><b>كم أكلت؟</b>${k.t === 'meal' ? '' : seg('unit', k.u, [['s', 'بالحصة'], ['g', 'بالجرام']])}</div><div class="amt"><button data-a="step" data-v="1" aria-label="زد">+</button><input type="text" id="amt" inputmode="decimal" aria-label="الكمية" value="${esc(ui.f.amt)}"><button data-a="step" data-v="-1" aria-label="أنقص">−</button></div>
    ${k.u === 's' ? `<div class="chips wrap">${[[0.5, 'نص'], [1, 'وحدة'], [1.5, 'وحدة ونص'], [2, 'ثنتين']].map(([n, t]) => B(t, 'amt', n, 'o s')).join('')}</div>` : ''}<div id="live">${live()}</div>${ui.er.amt ? `<div class="er">${ui.er.amt}</div>` : ''}${problem()}${B('حط في الصحن', 'eatPick')}${ph ? B('احفظه صنف دائم', 'photoItem', '', 'o') : ''}`;
  },
  form() {
    const k = ui.k, it = k.startsWith('item'), K = KIND[k];
    return `${head(K[0], k === 'entry' && ui.day !== D.today ? 'day' : ui.back || K[2])}${k === 'today' ? `<div class="f"><label for="line">سطر واحد للمستعجل</label><input type="text" id="line" value="${esc(ui.f.line || '')}" placeholder="برجر دجاج 650 35 28 65" autocomplete="off"><small>الاسم، ثم السعرات والبروتين والدهون والكارب. الخانات تتعبى لحالها.</small></div>` : ''}
    ${inp('name', it ? 'اسم الصنف' : 'اسم الوجبة', { t: 1, ph: it ? 'مثال: رز أبيض مطبوخ' : 'مثال: كبسة دجاج' })}${it ? '' : inp('desc', 'الوصف أو المكونات (اختياري)', { t: 1, ph: 'مثال: 150 جم دجاج و200 جم رز' })}
    ${k === 'entry' || !D.aiOn ? '' : ui.busy ? steam('يحسب') : B(it ? 'خلّ الذكاء يعبّي قيم 100 جم' : 'خلّ الذكاء يحسبها من الاسم والوصف', 'aiFill', '', 'o')}${problem()}
    ${it ? '<b>القيم لكل 100 جم</b>' : ''}${macroFields()}${it ? inp('s', 'حجم الحصة بالجرام', { h: 'مثال: الموزة 120، والبيضة 50' }) : k.startsWith('meal') ? '' : inp('g', 'وزن الوجبة بالجرام (اختياري)')}<div id="live">${live()}</div>
    ${k === 'today' || k === 'meal' ? `<label class="ck"><input type="checkbox" id="also" ${ui.f.also ? 'checked' : ''}>${k === 'today' ? 'احفظها بعد في وجباتي الدائمة' : 'وحطها في صحن اليوم الحين'}</label>` : ''}${B(K[1], 'saveForm')}${k.endsWith('E') ? holdB('احذف', 'delFromForm', 800) : ''}`;
  },
  ai() {
    return `${head('قل للذكاء وش أكلت', 'add')}${D.aiOn ? '' : `<p class="note bad">الذكاء غير مفعّل. حط مفتاح xAI في ملف ‎.env‎ وشغّل السيرفر من جديد.</p>`}<div class="msg">اكتب وجبتك بكلامك وأحسبها. ولو فيه شيء مو مضبوط، قل لي وأعدله. تقدر تسألني بعد وش تاكل بالباقي.</div>
    ${ui.chat.map((m, i) => `<div class="msg ${m.r === 'u' ? 'u' : ''}">${esc(m.t)}</div>${m.meal ? `<div class="card"><h3>${esc(m.meal.name)}</h3>${m.meal.items.length ? `<ul>${m.meal.items.map((x) => `<li><span>${esc(x.name)}${x.grams ? ` <span class="dim">${f0(x.grams)} جم</span>` : ''}</span><b>${f0(x.cal)}</b></li>`).join('')}</ul>` : ''}${threeTiles(m.meal)}<p class="sum"><b>${f0(m.meal.cal)}</b> سعرة تقريبًا</p>${m.used ? info('انحطت في الصحن.') : B('حط في الصحن', 'eatAI', i)}<div class="two">${B('عدّل الأرقام', 'editAI', i, 'o s')}${B('احفظها دائمة', 'keepAI', i, 'o s')}</div></div>` : ''}`).join('')}
    ${ui.busy ? `${steam('يحسب')}${B('أوقف', 'stop', '', 'o s')}` : ''}${ui.chat.at(-1)?.err ? B('سجّلها يدوي', 'form', 'today', 'o') : ''}
    ${ui.chat.length ? '' : `<div class="chips wrap">${['دجاج مشوي 150 جرام مع رز 200 جرام وملعقة زيت زيتون', 'ساندوتش دجاج مع خس ومايونيز لايت بخبز شامي', 'وش آكل بالباقي لي اليوم؟'].map((t) => B(t, 'say', t, 'o s')).join('')}</div>`}
    ${aiLeft('text', 'مرات')}<form id="comp"><textarea id="msg" rows="1" maxlength="600" aria-label="وش أكلت؟" placeholder="وش أكلت؟">${esc(ui.f.msg || '')}</textarea><button class="b" ${ui.busy ? 'disabled' : ''}>أرسل</button></form>`;
  },
  photo: () => `${head('صوّر الملصق', 'add')}<p>صوّر جدول القيم الغذائية اللي على المنتج. خلّ الصورة قريبة وواضحة وبدون انعكاس.</p>${ui.img ? `<div class="scan ${ui.busy ? 'on' : ''}"><img src="${ui.img}" alt="الصورة المختارة"></div>` : ''}${ui.busy ? `${steam('يقرأ الأرقام من الصورة')}${B('أوقف', 'stop', '', 'o')}` : `<label class="b file">صوّر أو اختر صورة<input type="file" id="file" accept="image/*"></label>`}${problem()}${B('اكتب الأرقام بنفسك', 'photoManual', '', 'o')}${aiLeft('photo', 'صور')}`,
  foods() {
    const k = ui.lib;
    return `${head('أكلاتي', '', k === 'meals' ? addB('وجبة دائمة', 'meal') : addB('صنف دائم', 'item'))}${seg('libTab', k, [['meals', 'وجبات'], ['items', 'أصناف']])}<p class="dim">${k === 'meals' ? 'وجبة كاملة بسعراتها، تضيفها مثل ما هي.' : 'شيء تاكله بكميات مختلفة، تحفظ قيم 100 جم منه.'}</p>${search(k)}<div id="lst">${savedList(k)}</div>`;
  },
  progress: () => `${head('التقدم')}${seg('tab', ui.tab, [['week', 'الأسبوع'], ['history', 'السجل'], ['weight', 'الوزن'], ['month', 'الشهر']])}${TAB[ui.tab]()}`,
  day() {
    const d = ui.day, x = peek(d), s = tot(x.e);
    return `${head(d === D.today ? 'وجبات اليوم' : fd(d), d === D.today ? 'today' : 'progress')}<p class="lead"><b>${f0(s.cal)}</b> من ${f0(x.t.cal)} سعرة، ${status(x)[1]}</p>${tiles(s, x.t)}${entries(d)}`;
  },
  me() {
    const p = D.p, R = (a, b) => `<div class="row"><span>${a}</span><b>${b}</b></div>`;
    return `${head('حسابي')}<div class="grade"><span>هدفك اليومي</span><b>${f0(D.t.cal)} سعرة</b>${macros(D.t)}</div>${B('عدّل السعرات والماكروز', 'go', 'targets', 'o')}<section>${R('الاسم', esc(p.name))}${R('الجنس', GENDER[p.gen])}${R('سنة الميلاد', p.yob)}${R('الطول', `${p.h} سم`)}${R('الوزن', `${f1(p.w)} كجم`)}${R('النشاط', ACT[p.act][0])}${R('الهدف', GOAL[p.goal])}${R('بداية اليوم الغذائي', hr(p.start))}</section>${B('عدّل معلوماتي', 'go', 'profile', 'o')}${B('التذكيرات', 'go', 'reminders', 'o')}${B('تصدير البيانات', 'go', 'export', 'o')}<a class="b o" href="https://x.com/sayrawan2" target="_blank" rel="noopener">المساعدة والدعم</a>
    <h3>الحساب</h3><p class="dim">داخل باسم ${esc(D.username)}</p><div class="two">${B('أعد التسجيل من البداية', 'restart', '', 'o s')}${B('تسجيل خروج', 'logout', '', 'o s')}</div>${holdB('احذف حسابي', 'delAccount', 3000)}<p class="dim">استمر بالضغط 3 ثواني. تنحذف كل وجباتك وأوزانك وأكلاتك نهائيًا، وما تقدر ترجعها.</p>`;
  },
  export: () => `${head('تصدير البيانات', 'me')}<p>ملفات Excel فيها كل بياناتك من أول يوم.</p>
    <a class="b o" href="/api/export/history.xlsx" download>السجل اليومي<small>السعرات والماكروز لكل يوم مع هدفه</small></a>
    <a class="b o" href="/api/export/weight.xlsx" download>الأوزان<small>كل وزن سجلته مع تاريخه</small></a>`,
  profile: () => `${head('معلوماتي', 'me')}${inp('name', 'الاسم', { t: 1 })}<div class="three">${inp('yob', 'الميلاد')}${inp('h', 'الطول')}${inp('w', 'الوزن')}</div>${sel('gen', 'الجنس', Object.entries(GENDER), ui.f.gen)}${sel('act', 'مستوى النشاط', Object.entries(ACT).map(([k, v]) => [k, `${v[0]}: ${v[1]}`]), ui.f.act)}${sel('goal', 'الهدف', Object.entries(GOAL), ui.f.goal)}${sel('start', 'متى يبدأ يومك الغذائي؟', HOURS, ui.f.start)}${DAY_HINT}${problem()}${B('احفظ', 'saveProfile')}`,
  targets: () => `${head('السعرات والماكروز', 'me')}${B('احسبها لي من معلوماتي', 'autoTargets', '', 'o')}${macroFields()}${problem()}${B('احفظ أهدافي', 'saveTargets')}`,
  reminders() {
    return `${head('التذكيرات', 'me')}<div class="note ${ui.push === 'on' ? 'info' : ''}">${{ on: 'التنبيهات شغالة على هذا الجهاز.', off: 'التنبيهات مو مفعّلة على هذا الجهاز.', denied: 'المتصفح مانع التنبيهات. اسمح لها من إعدادات الموقع.', ios: 'على الآيفون: افتح الموقع في Safari، اضغط مشاركة، ثم "إضافة إلى الشاشة الرئيسية"، وفعّلها من هناك.', none: 'هذا المتصفح ما يدعم التنبيهات.' }[ui.push || 'off']}</div>${ui.push === 'on' ? B('أرسل لي تنبيه تجربة', 'pushTest', '', 'o') : ['off', undefined].includes(ui.push) ? B('فعّل التنبيهات هنا', 'pushOn') : ''}${problem()}
    <section>${REM.map(([k, n]) => remRow(k, n, n)).join('')}${remRow('w', 'الوزن', 'الوزن، مرة بالأسبوع')}</section>${B('أوقف كل التذكيرات', 'remOff', '', 'o')}`;
  },
};
