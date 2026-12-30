import { $, ACT, GENDER, GOAL, esc, f0, f1, fd, hr, num } from '/js/util.js';
import { api } from '/js/store.js';

let S = null, days = 30, q = '', sort = 'seen', only = 'all', open = null;
const KIND = { chat: 'قل للذكاء وش أكلت', fill: 'تعبئة الأرقام', report: 'تقرير الشهر' };
const REM = { b: 'الفطور', l: 'الغداء', d: 'العشاء', s: 'السناك', w: 'الوزن' };

const usd = (n) => {
  const t = n === 0 ? '$0' : n < 0.0001 ? '&lt;$0.0001' : `$${n.toLocaleString('en-US', n < 1 ? { maximumFractionDigits: 4 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `<bdi dir="ltr">${t}</bdi>`;
};
const day = (d) => fd(d, { day: 'numeric', month: 'long' });
const when = (t) => {
  if (!t) return 'ما دخل';
  const m = (Date.parse(S.now) - Date.parse(t)) / 60000;
  if (m < 11) return 'الآن';
  if (m < 60) return `قبل ${f0(m)} دقيقة`;
  if (m < 1440) return `قبل ${f0(m / 60)} ساعة`;
  if (m < 43200) return `قبل ${f0(m / 1440)} يوم`;
  return new Date(t).toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'short', year: 'numeric' });
};
const nameOf = (u) => u.name || u.email || `مستخدم ${u.id}`;
const kpi = (l, v, s = '', c = '') => `<div class="kpi ${c}"><span>${l}</span><b>${v}</b>${s ? `<small>${s}</small>` : ''}</div>`;

/* ---------- الرسوم ---------- */
const CHARTS = [
  ['entries', 'الوجبات المسجلة', 'وجبة', f0],
  ['people', 'مستخدمين سجلوا وجبة', 'مستخدم', f0],
  ['joined', 'حسابات جديدة', 'حساب', f0],
  ['cost', 'تكلفة الذكاء', '', usd],
];
/** سقف مرتب للمحور، عشان نصه بعد يكون رقم مرتب. */
const ceil = (m, whole) => {
  if (!m) return whole ? 2 : 0.01;
  const p = 10 ** Math.floor(Math.log10(m)), t = [1, 2, 3, 4, 5, 6, 8, 10].map((k) => k * p).find((v) => v >= m && (!whole || v % 2 === 0));
  return t;
};
const chart = ([k, title, unit, fmt]) => {
  const ds = S.daily.slice(-days), top = ceil(Math.max(...ds.map((d) => d[k])), k !== 'cost'), sum = ds.reduce((a, d) => a + d[k], 0);
  return `<div class="box"><h3>${title}<small>${k === 'people' ? 'كل يوم' : `المجموع ${fmt(sum)}`}</small></h3>
  <div class="plot"><div class="ticks"><span>${fmt(top)}</span><span>${fmt(top / 2)}</span><span>0</span></div>
  <div class="cols ${days > 30 ? 'dense' : ''}" data-chart="${k}" tabindex="0" role="img" aria-label="${title} لآخر ${days} يوم. استخدم الأسهم للتنقل بين الأيام.">${ds.map((d) => `<i style="height:${d[k] ? Math.max(1.5, d[k] / top * 100) : 0}%"></i>`).join('')}</div>
  <div class="ends"><span>${day(ds[0].day)}</span><span>اليوم</span></div></div>
  <details><summary>الأرقام كجدول</summary><div class="scroll"><table><thead><tr><th>اليوم</th><th>${title}</th></tr></thead><tbody>${ds.slice().reverse().map((d) => `<tr><td>${day(d.day)}</td><td>${fmt(d[k])}</td></tr>`).join('')}</tbody></table></div></details></div>`;
};
const rank = (title, rows, fmt = f0) => {
  const top = Math.max(...rows.map((r) => r[1]), 0);
  return `<div class="box"><h3>${title}</h3>${rows.length ? `<div class="rank">${rows.map(([n, v]) => `<div><span>${esc(n)}</span><b>${fmt(v)}</b><p><i style="width:${top ? v / top * 100 : 0}%"></i></p></div>`).join('')}</div>` : '<p class="dim">ما فيه بيانات للحين.</p>'}</div>`;
};
const spread = (k, names) => Object.entries(names).filter(([v]) => S.spread[k][v]).map(([v, n]) => [Array.isArray(n) ? n[0] : n, S.spread[k][v]]).sort((a, b) => b[1] - a[1]);

/* ---------- المستخدمون ---------- */
const SORT = { seen: 'آخر نشاط', created_at: 'الأحدث تسجيل', entries: 'الأكثر وجبات', cost: 'الأعلى تكلفة', calls: 'الأكثر استخدام للذكاء' };
const ONLY = { all: 'الكل', ai: 'الذكاء مفتوح له', active: 'فعال آخر 7 أيام', push: 'مفعّل التنبيهات', half: 'ما كمّل التسجيل' };
const key = (u) => (sort === 'seen' || sort === 'created_at' ? Date.parse(u[sort]) || 0 : u[sort]);
const people = () => {
  const s = q.trim().toLowerCase(), week = Date.parse(S.now) - 7 * 864e5;
  const ok = { all: () => true, ai: (u) => u.ai_on, active: (u) => u.seen && Date.parse(u.seen) > week, push: (u) => u.devices, half: (u) => !u.ready }[only];
  const us = S.list.filter((u) => ok(u) && (!s || `${u.name} ${u.email || ''} ${u.id}`.toLowerCase().includes(s))).sort((a, b) => key(b) - key(a));
  return us.length ? `<table><thead><tr><th>المستخدم</th><th>آخر نشاط</th><th>الوجبات</th><th>الأصناف</th><th>التنبيهات</th><th>الذكاء</th><th>استخدامه اليوم</th><th>مرات الذكاء</th><th>تكلفة الشهر</th><th>التكلفة كلها</th></tr></thead><tbody>${us.map((u) => `<tr data-a="user" data-v="${u.id}"><td><button class="who"><b>${esc(nameOf(u))}</b><small>${esc(u.email || 'ما ربط جوجل')}</small></button></td><td>${when(u.seen)}</td><td>${f0(u.entries)}</td><td>${f0(u.items)}</td><td>${u.devices ? '<span class="tag on">مفعّلة</span>' : '<span class="tag">لا</span>'}</td><td>${u.ai_on ? '<span class="tag on">مفتوح</span>' : '<span class="tag">مقفل</span>'}</td><td>${u.ai_on ? `${f0(u.ai_today)} من ${f0(u.ai_limit)}` : f0(u.ai_today)}</td><td>${f0(u.calls)}</td><td>${usd(u.cost_month)}</td><td>${usd(u.cost)}</td></tr>`).join('')}</tbody></table>` : '<p class="dim" style="padding:14px 0">ما فيه مستخدم بهذا البحث.</p>';
};
const opts = (o, cur) => Object.entries(o).map(([v, t]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${t}</option>`).join('');

/* ---------- الصفحة ---------- */
const login = (er = '') => {
  S = null; $('#user').close();
  $('#page').innerHTML = `<form class="login" id="login"><img src="/img/logo.svg" alt=""><h2>لوحة تحكم سفرة</h2><div class="f"><label for="pw">كلمة السر</label><input type="password" id="pw" dir="ltr" autocomplete="current-password" required></div>${er ? `<p class="note bad" role="alert">${esc(er)}</p>` : ''}<button class="b">ادخل</button></form>`;
  $('#pw').focus();
};
const page = () => {
  const { users: u, food: f, push: p, ai: a } = S;
  $('#page').innerHTML = `<header class="bar1"><img src="/img/logo.svg" alt=""><h1>لوحة تحكم سفرة<small>آخر تحديث ${new Date(S.now).toLocaleTimeString('ar-SA-u-nu-latn', { hour: 'numeric', minute: '2-digit' })}</small></h1><button class="b o s" data-a="refresh">حدّث</button><button class="b o s" data-a="logout">خروج</button></header>
  <section><h2>المستخدمين</h2><div class="kpis">${kpi('كل المستخدمين', f0(u.all), `${f0(u.new7)} جديد آخر 7 أيام، ${f0(u.new30)} آخر 30 يوم`, 'main')}${kpi('الفعالين آخر 7 أيام', f0(u.active7), `فتحوا الموقع أو سجلوا وجبة. آخر 30 يوم: ${f0(u.active30)}`)}${kpi('الفعالين اليوم', f0(u.today))}${kpi('كمّلوا التسجيل', f0(u.ready), `${f0(u.all - u.ready)} ما كمّلوا، و${f0(u.google)} دخلوا بجوجل`)}</div></section>
  <section><h2>الأكل</h2><div class="kpis">${kpi('الوجبات المسجلة', f0(f.entries), `اليوم ${f0(f.entries_today)}، وآخر 7 أيام ${f0(f.entries_week)}`)}${kpi('الأصناف الدائمة', f0(f.items))}${kpi('الوجبات الدائمة', f0(f.meals))}${kpi('قراءات الوزن', f0(f.weights))}</div></section>
  <section><h2>الذكاء والتنبيهات</h2>${a.key ? '' : '<p class="note bad">مفتاح XAI_API_KEY ناقص في ملف .env، فالذكاء ما يظهر لأي أحد.</p>'}<div class="kpis">${kpi('تكلفة الذكاء هذا الشهر', usd(a.month), `من البداية ${usd(a.cost)}`)}${kpi('مرات استخدام الذكاء', f0(a.calls), a.calls ? `متوسط المرة ${usd(a.cost / Math.max(1, a.calls - a.unknown))}، و${f0(a.tokens)} توكن` : 'ينحسب من يوم إضافة اللوحة')}${kpi('الذكاء مفتوح لهم', f0(a.on), `من ${f0(u.all)} مستخدم، واستخدموه اليوم ${f0(a.today)} مرة`)}${kpi('مفعّلين التنبيهات', f0(p.on), `على ${f0(p.devices)} جهاز، و${f0(p.reminded)} عندهم تذكيرات`)}</div>${a.unknown ? `<p class="note">فيه ${f0(a.unknown)} طلب ما رجّع xAI تكلفته، فالمجموع أقل من الفعلي.</p>` : ''}</section>
  <section><div class="bar1"><h2>يوم بيوم</h2><div class="seg" role="group" aria-label="المدة">${[7, 30, 90].map((n) => `<button data-a="days" data-v="${n}" aria-pressed="${n === days}">${n === 7 ? '7 أيام' : `${n} يوم`}</button>`).join('')}</div></div><div class="cards" id="charts">${CHARTS.map(chart).join('')}</div></section>
  <section><h2>المستخدمين واحد واحد</h2><p class="dim">اضغط على المستخدم عشان تشوف تفاصيله وتفتح له الذكاء.</p><div class="filters"><div class="f"><label for="q">ابحث بالاسم أو البريد</label><input type="text" id="q" autocomplete="off" value="${esc(q)}"></div><div class="f"><label for="only">اعرض</label><select id="only">${opts(ONLY, only)}</select></div><div class="f"><label for="sort">الترتيب</label><select id="sort">${opts(SORT, sort)}</select></div></div><div class="people" id="people">${people()}</div></section>
  <section><h2>وش يستخدمون</h2><div class="cards">${rank('أكثر الوجبات تسجيل', S.foods.map((x) => [x.name, x.n]))}${rank('التذكيرات المفعّلة', Object.entries(REM).filter(([k]) => p.kinds[k]).map(([k, n]) => [n, p.kinds[k]]).sort((x, y) => y[1] - x[1]))}${rank('الأهداف', spread('goal', GOAL))}${rank('مستوى النشاط', spread('activity', ACT))}${rank('الجنس', spread('gender', GENDER))}${rank('تكلفة الذكاء حسب الاستخدام', a.kinds.map((x) => [`${KIND[x.kind] || x.kind} (${f0(x.n)})`, x.cost]), usd)}</div></section>`;
};
const row = (l, v) => `<div class="row"><span>${l}</span><b>${v}</b></div>`;
const details = (u, msg = '') => {
  $('#user>div').innerHTML = `<div class="h"><h2 tabindex="-1">${esc(nameOf(u))}</h2><button class="b o s" data-a="close">إغلاق</button></div><p class="dim">${esc(u.email || 'ما ربط حساب جوجل')}</p>
  <form class="aibox" id="aiform"><div class="line2"><label for="aion"><b>يظهر له الذكاء</b></label><input type="checkbox" class="sw" id="aion" ${u.ai_on ? 'checked' : ''}></div>
  <div class="f n"><label for="ailimit">كم مرة في اليوم</label><input type="text" inputmode="numeric" id="ailimit" value="${u.ai_limit}"><small>استخدم اليوم ${f0(u.ai_today)}</small></div><div id="aimsg" role="status">${msg}</div><button class="b">احفظ</button></form>
  <section><h3>تكلفة الذكاء</h3>${row('هذا الشهر', usd(u.cost_month))}${row('من البداية', usd(u.cost))}${row('عدد المرات', f0(u.calls))}${u.kinds.map((k) => row(KIND[k.kind] || esc(k.kind), `${f0(k.n)}، ${usd(k.cost)}`)).join('')}</section>
  <section><h3>النشاط</h3>${row('آخر نشاط', when(u.seen))}${row('انضم', day(u.created_at.slice(0, 10)))}${row('الوجبات المسجلة', `${f0(u.entries)}، آخر 7 أيام ${f0(u.entries_week)}`)}${row('الأيام المسجلة آخر 30 يوم', f0(u.days30))}${u.cal30 ? row('متوسط سعراته في اليوم', f0(u.cal30)) : ''}${row('الأصناف الدائمة', f0(u.items))}${row('الوجبات الدائمة', f0(u.meals))}${row('قراءات الوزن', f0(u.weights))}${row('التنبيهات', u.devices ? `مفعّلة على ${f0(u.devices)} جهاز` : 'غير مفعّلة')}${row('التذكيرات', f0(u.reminders))}</section>
  ${u.ready ? `<section><h3>معلوماته</h3>${row('الجنس', GENDER[u.gender] || '')}${row('سنة الميلاد', u.birth_year ?? '')}${row('الطول', `${u.height ?? ''} سم`)}${row('الوزن', `${f1(u.weight ?? 0)} كجم`)}${row('النشاط', ACT[u.activity]?.[0] || '')}${row('الهدف', GOAL[u.goal] || '')}${row('هدف السعرات', f0(u.t_cal))}${row('بداية اليوم الغذائي', hr(u.day_start))}</section>` : '<p class="note">ما كمّل التسجيل.</p>'}`;
};

const guard = async (fn, show) => { try { await fn(); } catch (e) { if (e.status === 401) login(S ? 'انتهت الجلسة. ادخل من جديد.' : ''); else { if (!('status' in e)) console.error(e); show(e.message); } } };
const problem = (m) => { $('#page').innerHTML = `<div class="login"><h2>ما قدرت أفتح اللوحة</h2><p>${esc(m)}</p><button class="b" data-a="refresh">جرّب مرة ثانية</button></div>`; };
const load = () => guard(async () => { S = await api('GET', 'admin'); page(); }, problem);

const A = {
  refresh: load,
  logout: () => guard(async () => { await api('POST', 'admin/logout'); login(); }, problem),
  close: () => $('#user').close(),
  days(v) { days = +v; document.querySelectorAll('[data-a=days]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === v)); $('#charts').innerHTML = CHARTS.map(chart).join(''); },
  user: (v) => guard(async () => { hide(); open = await api('GET', `admin/users/${v}`); details(open); $('#user').showModal(); $('#user').scrollTop = 0; $('#user h2').focus(); }, problem),
};
document.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (b) A[b.dataset.a](b.dataset.v); });
document.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'login') {
    api('POST', 'admin/login', { password: $('#pw').value }).then(load, (x) => login(x.message));
    return;
  }
  const say = (t, bad) => { $('#aimsg').innerHTML = `<p class="note ${bad ? 'bad' : ''}">${esc(t)}</p>`; }, limit = num($('#ailimit').value);
  if (!(Number.isInteger(limit) && limit >= 0 && limit <= 1000)) { say('اكتب رقم صحيح بين 0 و1000.', 1); return; }
  guard(async () => {
    const u = await api('PUT', `admin/users/${open.id}/ai`, { on: $('#aion').checked, limit });
    Object.assign(open, u); Object.assign(S.list.find((x) => x.id === u.id), u); S.ai.on = S.list.filter((x) => x.ai_on).length;
    const y = scrollY; page(); scrollTo(0, y);
    say(u.ai_on ? `انحفظ. الذكاء مفتوح له، ${f0(u.ai_limit)} مرة في اليوم.` : 'انحفظ. الذكاء مقفل عنه.');
  }, (m) => say(m, 1));
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'q') q = e.target.value; else if (e.target.id === 'only') only = e.target.value; else if (e.target.id === 'sort') sort = e.target.value; else return;
  $('#people').innerHTML = people();
});

/* ---------- تلميح الرسوم: بالمؤشر أو بالأسهم ---------- */
const hide = () => { $('#tt').hidden = true; document.querySelectorAll('.hot').forEach((i) => i.classList.remove('hot')); };
const point = (box, i) => {
  hide();
  const ds = S.daily.slice(-days), [k, , unit, fmt] = CHARTS.find((c) => c[0] === box.dataset.chart), d = ds[i], t = $('#tt'), bar = box.children[i];
  box.dataset.i = i; bar.classList.add('hot');
  t.innerHTML = `<b>${fmt(d[k])} ${unit}</b>${fd(d.day)}`; t.hidden = false;
  const r = bar.getBoundingClientRect(), top = box.getBoundingClientRect().top;
  t.style.left = `${Math.min(innerWidth - t.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - t.offsetWidth / 2))}px`;
  t.style.top = `${Math.max(8, top - t.offsetHeight - 6)}px`;
};
document.addEventListener('pointermove', (e) => {
  const box = e.target.closest?.('.cols');
  if (!box) { if (!document.activeElement?.matches('.cols')) hide(); return; }
  const r = box.getBoundingClientRect(), n = box.children.length;
  point(box, Math.min(n - 1, Math.max(0, Math.floor((r.right - e.clientX) / r.width * n))));  // من اليمين لليسار
});
document.addEventListener('focusin', (e) => { if (e.target.matches('.cols:focus-visible')) point(e.target, e.target.children.length - 1); });
document.addEventListener('focusout', (e) => { if (e.target.matches('.cols')) hide(); });
document.addEventListener('keydown', (e) => {
  if (!e.target.matches?.('.cols') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  const n = e.target.children.length;
  point(e.target, Math.min(n - 1, Math.max(0, +(e.target.dataset.i ?? n - 1) + (e.key === 'ArrowLeft' ? 1 : -1))));
});
addEventListener('scroll', hide, { passive: true });
load();
