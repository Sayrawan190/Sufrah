import { $, addDays, calcTargets, clock, esc, f0, f1, icon, num, r1, tot } from './util.js';
import { D, addEntry, addSaved, api, delEntry, delSaved, editEntry, editSaved, frequent, logged, peek, setD, ui } from './store.js';
import { drawPlate, garnish, headline, lay, pickUp, rim, serve, setTable } from './plate.js';
import { B, S, STEPS, amount, formVals, live, savedList, timeDialog } from './screens.js';

let undo = null, toastT = 0, ctl = null, locked = false;
const OB = 'sufrah-ob';

/* ---------- الصحن فوق ---------- */
const ghost = () => {
  if (ui.r === 'pick') { const x = amount(); return x.cal > 0 ? x : null; }
  if (ui.r === 'form' && (ui.k === 'today' || (ui.k === 'entry' && ui.day === D.today) || (ui.k === 'meal' && ui.f.also))) { const v = formVals(); return v.cal > 0 ? v : null; }
  if (ui.r === 'ai') { const m = ui.chat.at(-1); return m?.meal && !m.used ? m.meal : null; }
  return null;
};
const plateItems = () => peek().e.map((e, k) => ({ key: e.id, id: e.id, name: e.name, cal: e.cal, k }));
const drawTop = (delay = 0) => {
  if (ui.r === 'auth') { headline(() => 'يومك في صحن واحد', 0, true); $('#sub').textContent = 'سجّل أكلك، وشوف وش باقي لك'; rim(0); drawPlate([], 1, { label: 'شعار سفرة' }); return; }
  if (ui.r === 'start') { headline(() => 'خلنا نجهز صحنك', 0, true); $('#sub').textContent = `${ui.step + 1} من ${STEPS.length}`; rim(0); drawPlate(STEPS.slice(0, ui.step).map((s, k) => ({ key: s[0], name: s[1], cal: 1, k, plain: 1 })), STEPS.length, { rest: false, label: 'تقدم التسجيل' }); return; }
  const gh = ghost();
  let es = plateItems();
  if (ui.r === 'form' && ui.k === 'entry' && gh) es = es.filter((e) => e.id !== ui.id);
  if (gh) es = [...es, { key: 'ghost', name: gh.name, cal: gh.cal, gh: 1, k: 0 }];
  const goal = D.t.cal, cal = es.reduce((a, e) => a + e.cal, 0);
  headline((v) => (Math.round(v) >= 0 ? `${gh ? 'بيبقى' : 'باقي'} لك ${f0(v)} سعرة` : D.p.goal === 'bulk' ? `وصلت هدفك وزيادة ${f0(-v)}` : `${gh ? 'بتزيد' : 'زدت'} ${f0(-v)} سعرة`), goal - cal);
  $('#sub').textContent = `${gh ? 'بعد الإضافة: ' : 'أكلت '}${f0(cal)} من ${f0(goal)}`;
  rim(onTarget(cal) ? 1 : 0);
  drawPlate(es, goal, { delay, label: `صحن اليوم: ${es.map((e) => `${e.name} ${f0(e.cal)}`).join('، ') || 'فاضي'}` });
};
const onTarget = (cal) => { const q = cal / D.t.cal; return D.p.goal === 'cut' ? q >= 0.92 && q <= 1.0 : q >= 0.95 && q <= 1.05; };

/* ---------- الرسم والتنقل ---------- */
const TOP = { today: 'today', foods: 'foods', progress: 'progress', day: 'progress', me: 'me', profile: 'me', targets: 'me', reminders: 'me', export: 'me' };
const HASH = ['today', 'add', 'meals', 'items', 'ai', 'photo', 'foods', 'progress', 'me', 'profile', 'targets', 'reminders', 'export'];

/* الرئيسية ما تنسحب: نعرض قد ما تسع الشاشة، والباقي ورا "شوف الكل". */
const fit = () => {
  const sheet = $('#sheet'), plate = $('#table'), over = () => sheet.scrollHeight > sheet.clientHeight + 1;
  const chips = [...document.querySelectorAll('.more .chips>*')], rows = [...document.querySelectorAll('#scr .l>li')], all = $('.link');
  chips.forEach((c, i) => { if (i && c.offsetTop > chips[0].offsetTop + 4) c.hidden = true; });
  const trim = (min) => { for (let n = rows.filter((r) => !r.hidden).length; n > min && over(); n--) { rows[n - 1].hidden = true; all.hidden = false; } };
  const drop = (s) => { const e = $(s); if (e && over()) e.hidden = true; };
  const shrink = (min) => { for (let w = $('#plate').getBoundingClientRect().width; w > min && over(); w -= 8) plate.style.setProperty('--plate', `${w - 8}px`); };
  plate.style.removeProperty('--plate');
  trim(3); drop('#scr>.note'); trim(2); drop('.more'); trim(1); shrink(140); trim(0); shrink(110);
  if (!over()) return;
  // شاشة قصيرة جدًا أو خط مكبّر: نرجع كل شيء ونسمح بالسحب
  document.body.classList.remove('home');
  plate.style.removeProperty('--plate');
  document.querySelectorAll('#scr [hidden]').forEach((e) => { e.hidden = e === all; });
};
const render = ({ top = false, enter = top, delay = 0 } = {}) => {
  if (!D) ui.r = 'auth';
  else if (!D.ready || ui.redo) ui.r = 'start';
  else if (ui.r === 'auth' || ui.r === 'start') ui.r = 'today';
  if (ui.r === 'start' && !ui.ob) { let d; try { d = JSON.parse(localStorage.getItem(OB)); } catch { /* مسودة تالفة */ } ui.ob = { start: 4, ...D.p, ...(D.ready ? {} : d?.ob) }; ui.step = D.ready ? 0 : d?.step || 0; ui.f = { ...ui.ob }; }
  if ((ui.r === 'pick' && !ui.pick) || (ui.r === 'form' && !ui.k)) ui.r = 'add';
  const a = document.activeElement, id = a?.id, k = a?.dataset?.a && [a.dataset.a, a.dataset.v || ''], pos = a?.selectionStart;
  const full = ['today', 'start', 'auth'].includes(ui.r);
  $('#app').className = full ? '' : 'mini';
  document.body.className = ui.r === 'start' || ui.r === 'auth' ? 'solo' : ui.r === 'today' ? 'home' : '';
  drawTop(delay);
  const scr = $('#scr');
  scr.className = '';
  scr.innerHTML = S[ui.r]();
  if (ui.r === 'today') fit();
  if (enter) scr.className = 'in';
  if (enter) [...scr.children].forEach((el, i) => el.style.setProperty('--i', Math.min(i, 8)));
  const cur = ui.r === 'form' && /meal|item/.test(ui.k) && !['add', 'ai', 'meals', 'items'].includes(ui.back) ? 'foods' : ui.r === 'day' && ui.day === D?.today ? 'today' : TOP[ui.r] || 'add';
  $('#nav').innerHTML = [['today', 'اليوم', 'plate'], ['foods', 'أكلاتي', 'book'], ['add', '', 'plus'], ['progress', 'التقدم', 'chart'], ['me', 'حسابي', 'user']].map(([r, t, i]) => `<button data-a="go" data-v="${r}" ${r === cur ? 'aria-current="page"' : ''} ${r === 'add' ? 'class="plus" aria-label="سجّل وجبة"' : ''}>${icon(i, r === 'add' ? 34 : 26)}${t}</button>`).join('');
  if (top) { scrollTo(0, 0); $('#scr h2')?.focus({ preventScroll: true }); } else if (id && document.getElementById(id)) {
    const e = document.getElementById(id); e.focus({ preventScroll: true }); try { e.setSelectionRange(pos, pos); } catch { /* مو حقل نص */ }
  } else if (k) [...document.querySelectorAll('[data-a]')].find((e) => e.dataset.a === k[0] && (e.dataset.v || '') === k[1])?.focus({ preventScroll: true });
};
const prefill = (r) => (r === 'profile' ? { ...D.p } : r === 'targets' ? { ...D.t } : {});
const go = (r, o = {}, f, opt = {}) => {
  ctl?.abort(); ctl = null; ui.busy = false;
  if (ui.img && r !== 'photo') { URL.revokeObjectURL(ui.img); ui.img = ''; }
  if (r !== 'today') ui.fresh = 0;
  $('#toast').hidden = true; undo = null;
  Object.assign(ui, { er: {}, f: f || prefill(r), page: 14 }, o, { r });
  if (r === 'reminders') pushState();
  const h = `#${HASH.includes(r) ? r : r === 'day' ? 'progress' : 'add'}`;
  if (location.hash !== h) history.pushState(null, '', h);
  render({ top: true, ...opt });
};
const fromHash = () => {
  const [r, tab] = location.hash.slice(1).split('-');
  if (r === 'progress' && ['week', 'history', 'weight', 'month'].includes(tab)) ui.tab = tab;
  return HASH.includes(r) ? r : 'today';
};
addEventListener('popstate', () => { if (!D?.ready || ui.redo) return; const r = fromHash(); ctl?.abort(); ui.busy = false; Object.assign(ui, { r, er: {}, f: prefill(r) }); if (r === 'reminders') pushState(); render({ top: true }); });

const toast = (m, fn) => {
  const t = $('#toast');
  undo = fn || null;
  t.innerHTML = `<span>${esc(m)}</span>${fn ? '<button data-a="undo">تراجع</button>' : ''}`;
  t.hidden = false; t.classList.remove('up'); void t.offsetWidth; t.classList.add('up');
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; undo = null; }, 7000);
};
const dlg = (h) => { $('#dlg>div').innerHTML = h; $('#dlg').showModal(); };
const fail = (er) => { ui.er = er; if (!Object.keys(er).length) return false; render(); $('[aria-invalid=true]')?.focus(); return true; };

/** يمنع الضغط المكرر، ويعرض الخطأ في مكانه. */
const run = async (fn, inline) => {
  if (locked) return;
  locked = true; document.body.classList.add('wait');
  try { await fn(); } catch (e) {
    if (e.status === 401 && D) { setD(null); ui.auth = 'login'; ui.er = { top: 'انتهت جلستك. ادخل من جديد.' }; ui.f = {}; render({ top: true }); } else if (inline) { ui.er = { ...ui.er, top: e.message }; render(); } else toast(e.message || 'صار خطأ. جرّب مرة ثانية.');
    if (!('status' in e)) console.error(e);
  } finally { locked = false; document.body.classList.remove('wait'); }
};

/** يحط وجبة في صحن اليوم مع حركة الملعقة. */
const eat = async (m, also) => {
  const before = tot(peek().e).cal, r = await addEntry(m), undos = [r.undo];
  if (also) undos.push((await addSaved('meals', m)).undo);
  ui.fresh = r.entry.id;
  go('today', {}, {}, { delay: 380 });
  const n = peek().e.length - 1, cal = tot(peek().e).cal, full = Math.max(D.t.cal, cal);
  serve(n, (before + r.entry.cal / 2) / full * 360);
  const hit = onTarget(cal) && !onTarget(before);
  if (hit) garnish();
  toast(hit ? 'صحة وعافية، ضبطت صحن اليوم!' : also ? 'انحطت في الصحن وانحفظت في وجباتك' : `انحطت في الصحن: ${m.name}`, async () => { for (const u of undos) await u(); });
};
const askTargets = () => {
  const n = calcTargets(D.p);
  if (n.cal === Math.round(D.t.cal) && n.p === D.t.p) return;
  dlg(`<h3>نعيد حسبة سعراتك؟</h3><p>معلوماتك تغيّرت. هدفك الحالي ${f0(D.t.cal)} سعرة، والحسبة الجديدة ${f0(n.cal)}.</p>${B('نعم، حدّثها', 'recalc')}${B('لا، خلها', 'close', '', 'o')}`);
};

/* ---------- التحقق ---------- */
const checkProfile = (keys, f) => {
  const e = {}, Y = new Date().getFullYear(), y = num(f.yob), h = num(f.h), w = num(f.w);
  if (keys.includes('name') && !(f.name || '').trim()) e.name = 'اكتب اسمك.';
  if (keys.includes('yob') && !(Number.isInteger(y) && y >= 1930 && y < Y)) e.yob = `بين 1930 و${Y - 1}`;
  if (keys.includes('h') && !(h >= 120 && h <= 230)) e.h = 'بين 120 و230';
  if (keys.includes('w') && !(w >= 30 && w <= 250)) e.w = 'بين 30 و250';
  return e;
};
const checkMacros = (it) => {
  const e = {}, R = (k, a, b) => { const n = num(ui.f[k]); if (!(n >= a && n <= b)) e[k] = `بين ${a} و${b}`; };
  R('cal', it ? 0 : 1, it ? 900 : 5000); R('p', 0, it ? 100 : 500); R('f', 0, it ? 100 : 500); R('c', 0, it ? 100 : 1000);
  return e;
};
const profileBody = (f) => ({ name: f.name.trim(), yob: num(f.yob), h: num(f.h), w: num(f.w), gen: f.gen, act: f.act, goal: f.goal, start: +f.start });

/* ---------- الذكاء ---------- */
const ai = async (path, body, after) => {
  if (ui.busy) return;
  const c = ctl = new AbortController();
  ui.busy = true; ui.er = {}; render();
  try {
    const r = await api('POST', `ai/${path}`, body, { signal: c.signal });
    D.ai = r.left; if (c.signal.aborted) return; ui.busy = false; after(r);
  } catch (e) {
    if (c.signal.aborted) return;
    ui.busy = false;
    if (path === 'chat') { ui.chat.push({ r: 'a', err: 1, t: e.message }); render(); } else { ui.er = { top: e.message }; render(); }
  } finally { if (ctl === c) ctl = null; }
};
const say = (t) => {
  t = (t || '').trim();
  if (!t || ui.busy) return;
  ui.chat.push({ r: 'u', t }); ui.f.msg = '';
  const ms = [];
  for (const m of ui.chat.filter((x) => !x.err).slice(-9)) {
    const role = m.r === 'u' ? 'user' : 'assistant';
    const content = m.r === 'u' ? m.t : JSON.stringify({ reply: m.t, meal: m.meal ? { title: m.meal.name, items: m.meal.items, calories: m.meal.cal, protein_g: m.meal.p, fat_g: m.meal.f, carb_g: m.meal.c } : null }).slice(0, 2000);
    if (ms.at(-1)?.role === role) ms.at(-1).content = `${ms.at(-1).content}\n${content}`.slice(-2000); else ms.push({ role, content });
  }
  while (ms[0].role !== 'user') ms.shift();
  ai('chat', { messages: ms }, (r) => {
    ui.chat.push({ r: 'a', t: r.reply, meal: r.meal && { ...r.meal, desc: t.slice(0, 200) } });
    render(); [...document.querySelectorAll('.msg.u')].at(-1)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
};
const readPhoto = async (file) => {
  let blob;
  try {
    const im = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement('canvas');
    c.width = im.width * k; c.height = im.height * k; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  } catch { ui.er = { top: 'ما قدرت أفتح الصورة. جرّب JPG أو PNG.' }; render(); return; }
  if (ui.img) URL.revokeObjectURL(ui.img);
  ui.img = URL.createObjectURL(blob);
  ai('label', blob, (r) => openLabel({ name: r.name, cal: r.cal, p: r.p, f: r.f, c: r.c, s: r.s ?? '' }, r.basis));
};
const openLabel = (f, b) => go('pick', { pick: { t: 'photo', u: b === '100' ? 'g' : 's', b } }, { ...f, amt: b === '100' ? '100' : '1' });

/* ---------- الإشعارات ---------- */
const pushState = async () => {
  const ios = /iPhone|iPad/.test(navigator.userAgent) && !matchMedia('(display-mode: standalone)').matches;
  let s = ios ? 'ios' : !('serviceWorker' in navigator && 'PushManager' in window) ? 'none' : Notification.permission === 'denied' ? 'denied' : 'off';
  if (s === 'off') { const reg = await navigator.serviceWorker.getRegistration(); if (await reg?.pushManager.getSubscription()) s = 'on'; }
  if (ui.push !== s) { ui.push = s; if (ui.r === 'reminders') render(); }
};
const pushOn = async () => {
  if (await Notification.requestPermission() !== 'granted') { ui.push = Notification.permission === 'denied' ? 'denied' : 'off'; render(); return; }
  const reg = await navigator.serviceWorker.ready, key = Uint8Array.from(atob(D.pushKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  let sub;
  try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); } catch { throw Object.assign(new Error('المتصفح ما قدر يفعّل التنبيهات. جرّب متصفح ثاني.'), { status: 0 }); }
  const j = sub.toJSON();
  await api('POST', 'push', { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } });
  ui.push = 'on'; ui.er = {}; render(); toast('تفعّلت التنبيهات على هذا الجهاز');
};
const putReminder = async (k, r) => { if (r) await api('PUT', `reminders/${k}`, r); else await api('DELETE', `reminders?kind=${k}`); if (r) D.rem[k] = r; else delete D.rem[k]; render(); };

/* ---------- الدخول ---------- */
const enter = (path) => run(async () => {
  const f = ui.f, e = {};
  if (!/^[A-Za-z0-9_.]{3,30}$/.test((f.username || '').trim())) e.username = 'من 3 إلى 30 خانة: حروف إنجليزية وأرقام.';
  if ((f.password || '').length < (path === 'login' ? 1 : 8)) e.password = path === 'login' ? 'اكتب كلمة المرور.' : '8 خانات أو أكثر.';
  if ($('#code') && !(f.code || '').trim()) e.code = 'اكتب الرمز.';
  if (fail(e)) return;
  const d = await api('POST', path, { username: f.username.trim(), password: f.password, ...(path === 'login' ? {} : { code: (f.code || '').trim() }) });
  setD(d); Object.assign(ui, { r: 'today', f: {}, er: {}, chat: [], ob: null, redo: false, noOlder: false });
  if (d.ready) go(fromHash()); else render({ top: true });
}, true);
const leave = () => { setD(null); try { localStorage.removeItem(OB); } catch { /* لا يوجد تخزين */ } Object.assign(ui, { auth: 'login', f: {}, er: {}, chat: [], ob: null, redo: false }); history.replaceState(null, '', '/'); render({ top: true }); };
const finish = (targets) => run(async () => {
  setD(await api('POST', 'onboard', { profile: profileBody(ui.ob), targets }));
  try { localStorage.removeItem(OB); } catch { /* لا يوجد تخزين */ }
  Object.assign(ui, { ob: null, redo: false, step: 0 }); go('today'); garnish(); toast('صحنك جاهز');
}, true);
const nextStep = () => { ui.er = {}; ui.step++; if (!D.ready) try { localStorage.setItem(OB, JSON.stringify({ ob: ui.ob, step: ui.step })); } catch { /* لا يوجد تخزين */ } render({ top: true }); };

/* ---------- الأوامر ---------- */
const A = {
  go: (v) => go(v),
  close: () => $('#dlg').close(),
  undo: () => run(async () => { const f = undo; $('#toast').hidden = true; undo = null; if (f) { await f(); render(); } }),
  login: () => enter('login'), register: () => enter('register'), claim: () => enter('claim'),
  authTab(v) { ui.auth = v; ui.er = {}; ui.f = { username: ui.f.username || '' }; render({ top: true }); },
  logout: () => run(async () => { await api('POST', 'logout'); leave(); }),

  again: (v) => run(async () => { const e = frequent().find((x) => x.name === v); if (e) await eat(e); }),
  eatMeal: (v) => run(async () => { const m = D.meals.find((x) => x.id === +v); if (m) await eat(m); }),
  edit(v, b) { const d = b.dataset.d || D.today, e = peek(d).e.find((x) => x.id === +v); if (e) go('form', { k: 'entry', id: e.id, day: d, back: '' }, { ...e, g: e.g || '' }); },
  del: (v, b) => run(async () => { const d = b.dataset.d, e = peek(d).e.find((x) => x.id === +v); if (!e) return; const { undo: u } = await delEntry(e.id, d); if (d === D.today) pickUp(); render(); toast(`انحذفت: ${e.name}`, u); }),
  form(v) { go('form', { k: v, id: 0, day: D.today, back: ['add', 'meals', 'items', 'ai', 'photo'].includes(ui.r) ? ui.r : '' }, {}); },

  pick(v, b) { const t = b.dataset.k === 'items' ? 'item' : 'meal', x = D[b.dataset.k].find((y) => y.id === +v); if (x) go('pick', { pick: { t, v: x, u: 's' } }, { amt: '1' }); },
  unit(v) { const k = ui.pick, a = num(ui.f.amt) || 0, s = k.t === 'item' ? k.v.s : num(ui.f.s) || 0; if (k.u !== v) { k.u = v; ui.f.amt = String(v === 'g' ? Math.round(a * s) || 100 : s ? r1(a / s) || 1 : 1); } render(); },
  basis(v) { ui.pick.b = v; render(); },
  amt(v) { ui.f.amt = v; render(); },
  step(v) { const s = ui.pick.u === 'g' ? 10 : 0.5; ui.f.amt = String(Math.max(s, r1((num(ui.f.amt) || 0) + v * s))); render(); },
  eatPick: () => run(async () => {
    const k = ui.pick, x = amount(), a = num(ui.f.amt), e = {};
    if (k.t === 'photo') {
      Object.assign(e, checkMacros(false));
      if (x.name.length < 2) e.name = 'اكتب اسم المنتج.';
      if ((k.b === '100') === (k.u === 's') && !(num(ui.f.s) > 0)) e.s = 'اكتب حجم الحصة عشان أحسبها.';
    }
    if (!(a > 0 && a <= (k.u === 'g' ? 5000 : 50))) e.amt = k.u === 'g' ? 'اكتب جرامات بين 1 و5000.' : 'اكتب عدد حصص بين 0.5 و50.';
    else if (!Object.keys(e).length && (x.cal < 0.1 || x.cal > 5000)) e.amt = 'الناتج خارج المعقول. راجع الكمية.';
    if (!fail(e)) await eat(x);
  }, true),
  photoItem: () => run(async () => {
    const e = checkMacros(false), s = num(ui.f.s), name = (ui.f.name || '').trim(), k = ui.pick.b === '100' ? 1 : 100 / s, q = (i) => r1(num(ui.f[i]) * k);
    if (name.length < 2) e.name = 'اكتب اسم المنتج.';
    if (!(s > 0 && s <= 2000)) e.s = 'اكتب حجم الحصة بالجرام.';
    if (fail(e)) return;
    const { undo: u } = await addSaved('items', { name, cal: q('cal'), p: q('p'), f: q('f'), c: q('c'), s }); toast(`انحفظ في أصنافك: ${name}`, u);
  }, true),
  photoManual: () => openLabel({}, 'serv'),

  editSaved(v, b) { const k = b.dataset.k, x = D[k].find((y) => y.id === +v); if (x) go('form', { k: k === 'items' ? 'itemE' : 'mealE', id: x.id, back: '' }, { ...x }); },
  delSaved: (v, b) => run(async () => { const k = b.dataset.k, x = D[k].find((y) => y.id === +v); if (!x) return; const { undo: u } = await delSaved(k, x.id); render(); toast(`انحذف من أكلاتك: ${x.name}. سجلك ما تغيّر.`, u); }),
  delFromForm: () => run(async () => { const k = ui.k === 'itemE' ? 'items' : 'meals', x = D[k].find((y) => y.id === ui.id), { undo: u } = await delSaved(k, x.id); go('foods'); toast(`انحذف من أكلاتك: ${x.name}. سجلك ما تغيّر.`, u); }),
  libTab(v) { ui.lib = v; ui.f.q = ''; render({ enter: true }); },
  tab(v) { ui.tab = v; ui.page = 14; ui.er = {}; render({ enter: true }); },
  day(v) { go('day', { day: v }); },
  more: () => run(async () => {
    ui.page += 14;
    if (ui.tab === 'history' && logged().length < ui.page && !ui.noOlder) { const o = await api('GET', `days?before=${Object.keys(D.days).sort()[0] || addDays(D.today, -100)}`); if (Object.keys(o).length) Object.assign(D.days, o); else ui.noOlder = true; }
    render();
  }),
  saveForm: () => run(async () => {
    const k = ui.k, it = k.startsWith('item'), v = formVals(), e = checkMacros(it), also = ui.f.also;
    if (v.name.length < 2) e.name = 'اكتب اسم من حرفين أو أكثر.';
    if (it && !(v.s > 0 && v.s <= 2000)) e.s = 'بين 1 و2000 جم';
    if (!it && ui.f.g && !(num(ui.f.g) >= 0 && num(ui.f.g) <= 5000)) e.g = 'بين 0 و5000 جم';
    if (fail(e)) return;
    if (k === 'today' || (k === 'meal' && also)) { await eat(v, k === 'meal' || also); return; }
    if (k === 'entry') { const d = ui.day, { undo: u } = await editEntry(ui.id, d, v); if (d === D.today) go('today'); else go('day', { day: d }); toast('انحفظ التعديل', u); return; }
    const L = it ? 'items' : 'meals', { undo: u } = await (ui.id ? editSaved(L, ui.id, v) : addSaved(L, v)), b = ui.back, old = ui.id;
    if (b === 'ai') go('ai'); else if (['add', 'meals', 'items'].includes(b)) go(L); else go('foods', { lib: L });
    toast(old ? 'انحفظ التعديل' : `انحفظ في أكلاتك: ${v.name}`, u);
  }, true),
  aiFill() {
    const it = ui.k.startsWith('item'), n = (ui.f.name || '').trim();
    if (n.length < 2) { fail({ name: 'اكتب الاسم أول.' }); return; }
    ai('fill', { text: [n, (ui.f.desc || '').trim()].filter(Boolean).join(': ').slice(0, 400), per100: it }, (r) => {
      Object.assign(ui.f, { cal: r.cal, p: r.p, f: r.f, c: r.c, ...(it ? { s: r.s } : {}) }); render(); toast('عبّيتها لك. راجع الأرقام قبل الحفظ.');
    });
  },
  say, stop() { ctl?.abort(); ctl = null; ui.busy = false; render(); },
  eatAI: (v) => run(async () => { const m = ui.chat[v]; await eat(m.meal); m.used = 1; }),
  editAI(v) { go('form', { k: 'today', id: 0, day: D.today, back: 'ai' }, { ...ui.chat[v].meal }); },
  keepAI(v) { go('form', { k: 'meal', id: 0, day: D.today, back: 'ai' }, { ...ui.chat[v].meal }); },
  report: () => ai('report', null, (r) => { D.reports[r.month] = r.body; render(); }),

  saveWeight: () => run(async () => {
    const kg = num(ui.f.nw);
    if (!(kg >= 30 && kg <= 250)) { fail({ nw: 'اكتب وزن بين 30 و250.' }); return; }
    const had = D.w.some((x) => x.d === D.today); setD(await api('POST', 'weights', { kg }));
    const o = D.w.filter((x) => x.d <= addDays(D.today, -7)).at(-1), df = o ? kg - o.w : null; ui.f.nw = ''; ui.er = {}; render({ enter: true });
    toast(`${had ? 'تحدّث وزن اليوم' : 'تسجّل وزنك'}${o ? (Math.abs(df) < 0.05 ? '. ثابت عن الأسبوع الماضي' : `. ${df < 0 ? 'نزل' : 'زاد'} ${f1(Math.abs(df))} كجم عن الأسبوع الماضي`) : ''}`); askTargets();
  }, true),
  saveProfile: () => run(async () => { if (fail(checkProfile(['name', 'yob', 'h', 'w'], ui.f))) return; setD(await api('PUT', 'profile', profileBody(ui.f))); go('me'); toast('انحفظت معلوماتك'); askTargets(); }, true),
  autoTargets() { Object.assign(ui.f, calcTargets(D.p)); ui.er = {}; render(); toast('حسبتها لك. اضغط احفظ عشان تعتمدها.'); },
  saveTargets: () => run(async () => { if (fail(checkMacros())) return; const { cal, p, f, c } = formVals(); setD(await api('PUT', 'targets', { targets: { cal, p, f, c } })); go('me'); toast('انحفظت أهدافك'); }, true),
  recalc: () => run(async () => { $('#dlg').close(); setD(await api('PUT', 'targets', {})); render(); toast('تحدّثت أهدافك'); }),
  pushOn: () => run(pushOn, true),
  pushTest: () => run(async () => { const { sent } = await api('POST', 'push/test'); toast(sent ? 'أرسلناه، بيوصلك الحين' : 'ما وصل لخدمة التنبيهات. عطّل التنبيهات وفعّلها من جديد.'); }),
  remOff: () => run(async () => { await api('DELETE', 'reminders'); D.rem = {}; render(); toast('توقفت كل التذكيرات'); }),

  restart: () => dlg(`<h3>تعيد التسجيل من البداية؟</h3><p>بنسألك عن معلوماتك من جديد. وجباتك وسجلك يبقون.</p>${B('ابدأ من جديد', 'doRestart')}${B('رجوع', 'close', '', 'o')}`),
  doRestart() { $('#dlg').close(); ui.redo = true; ui.ob = null; ui.er = {}; render({ top: true }); },
  obCancel() { ui.redo = false; ui.ob = null; go('me'); },
  obNext() { const k = STEPS[ui.step][0], v = ui.f[k]; if (k !== 'start' && fail(checkProfile([k], ui.f))) return; ui.ob[k] = k === 'name' ? v.trim() : k === 'start' ? +(v ?? 4) : num(v); nextStep(); },
  obSet(v) { ui.ob[STEPS[ui.step][0]] = v; nextStep(); },
  obBack() { ui.er = {}; ui.step--; render({ top: true }); },
  obAuto: () => finish(null),
  obManual() { if (fail(checkMacros())) return; const { cal, p, f, c } = formVals(); finish({ cal, p, f, c }); },
  time(v) { const r = D.rem[v]; ui.tm = { k: v, h: r.hour % 12 || 12, m: r.minute || 0, pm: r.hour >= 12, wd: r.weekday }; dlg(timeDialog(ui.tm)); },
  tick(v) {
    const i = $(`#${v.slice(0, 3)}`), up = v.endsWith('+'), n = num(i.value), hour = i.id === 'tmh';
    if (hour) i.value = n >= 1 && n <= 12 ? (up ? n % 12 + 1 : (n + 10) % 12 + 1) : 12;
    else i.value = String(n >= 0 && n <= 59 ? (up ? Math.floor(n / 5) * 5 + 5 : Math.ceil(n / 5) * 5 + 55) % 60 : 0).padStart(2, '0');
  },
  tmDay(v) { ui.tm.wd = +v; pressed('tmDay', v); },
  tmHalf(v) { ui.tm.pm = v === 'pm'; pressed('tmHalf', v); },
  tmSave: () => run(async () => {
    const h = num($('#tmh').value), m = num($('#tmm').value), e = $('#tme');
    const bad = !(Number.isInteger(h) && h >= 1 && h <= 12) ? ['#tmh', 'الساعة بين 1 و12.'] : !(Number.isInteger(m) && m >= 0 && m <= 59) ? ['#tmm', 'الدقيقة بين 0 و59.'] : null;
    if (bad) { e.textContent = bad[1]; e.hidden = false; $(bad[0]).focus(); return; }
    const r = { hour: h % 12 + (ui.tm.pm ? 12 : 0), minute: m, weekday: ui.tm.wd ?? null };
    $('#dlg').close(); await putReminder(ui.tm.k, r); toast(`بنذكرك ${clock(r)}`);
  }),
  delAccount: () => run(async () => { await api('DELETE', 'account'); leave(); toast('انحذف حسابك'); }),
};

const pressed = (a, v) => document.querySelectorAll(`[data-a=${a}]`).forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === v));

/* ---------- الحذف بالضغط المستمر ---------- */
let hold = null, tipT = 0;
const tip = (b) => {
  const t = $('#tip'), r = b.getBoundingClientRect();
  t.textContent = 'استمر بالضغط عشان تحذف'; t.hidden = false;
  t.style.top = `${Math.max(8, r.top - t.offsetHeight - 6)}px`;
  t.style.left = `${Math.min(innerWidth - t.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - t.offsetWidth / 2))}px`;
  clearTimeout(tipT); tipT = setTimeout(() => { t.hidden = true; }, 1800);
};
const holdStart = (b) => {
  holdEnd();
  b.classList.add('holding'); $('#tip').hidden = true;
  hold = { b, t: setTimeout(() => { hold = null; b.classList.remove('holding'); navigator.vibrate?.(25); A[b.dataset.a](b.dataset.v, b); }, +b.dataset.hold) };
};
const holdEnd = (hint) => { if (!hold) return; clearTimeout(hold.t); hold.b.classList.remove('holding'); if (hint) tip(hold.b); hold = null; };
document.addEventListener('pointerdown', (e) => { const b = e.target.closest('.hold'); if (b && e.isPrimary && e.button === 0) { holdStart(b); } });
document.addEventListener('pointerup', () => holdEnd(true));
document.addEventListener('pointercancel', () => holdEnd());
document.addEventListener('pointermove', (e) => { if (hold && e.pointerType === 'mouse' && !hold.b.contains(e.target)) holdEnd(); });
document.addEventListener('contextmenu', (e) => { if (e.target.closest('.hold')) e.preventDefault(); });
addEventListener('blur', () => holdEnd());
for (const type of ['keydown', 'keyup']) document.addEventListener(type, (e) => {
  const b = e.target.closest?.('.hold');
  if (!b || !['Enter', ' '].includes(e.key)) return;
  e.preventDefault();
  if (type === 'keyup') holdEnd(true); else if (!e.repeat) holdStart(b);
});

document.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (b && !b.disabled && !b.dataset.hold) A[b.dataset.a](b.dataset.v, b); });
document.addEventListener('submit', (e) => { e.preventDefault(); if (e.target.id === 'comp') say(ui.f.msg); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing || e.shiftKey) return;
  const t = e.target;
  if (t.id === 'msg') { e.preventDefault(); say(ui.f.msg); return; }
  if (t.id === 'tmh' || t.id === 'tmm') { e.preventDefault(); A.tmSave(); return; }
  if (!t.matches('#scr input:not([type=checkbox]):not([type=file])') || t.id === 'q') return;
  const a = { form: 'saveForm', pick: 'eatPick', profile: 'saveProfile', targets: 'saveTargets', progress: 'saveWeight', auth: ui.auth }[ui.r] || (ui.r === 'start' && STEPS[ui.step][0] !== 't' ? 'obNext' : '');
  if (a) A[a]();
});
const clearError = (k) => { if (ui.er[k]) { delete ui.er[k]; $(`#${k}`)?.removeAttribute('aria-invalid'); $(`#${k}-e`)?.remove(); } };
document.addEventListener('input', (e) => {
  const t = e.target;
  if (!t.id || t.dataset.c || t.type === 'file' || t.closest('dialog')) return;
  ui.f[t.id] = t.type === 'checkbox' ? t.checked : t.value;
  clearError(t.id);
  if (t.id === 'q') { $('#lst').innerHTML = savedList(ui.r === 'foods' ? ui.lib : ui.r, ui.r !== 'foods'); return; }
  if (t.id === 'line') {
    const m = t.value.trim().split(/\s+/), n = m.slice(-4).map(num);
    if (m.length > 4 && n.every((x) => !Number.isNaN(x))) { Object.assign(ui.f, { name: m.slice(0, -4).join(' '), cal: n[0], p: n[1], f: n[2], c: n[3] }); for (const k of ['name', 'cal', 'p', 'f', 'c']) { $(`#${k}`).value = ui.f[k]; clearError(k); } }
  }
  if (ui.r === 'form' || ui.r === 'pick') { $('#live').innerHTML = live(); drawTop(); }
});
document.addEventListener('change', (e) => {
  const t = e.target, c = t.dataset.c, v = t.dataset.v;
  if (t.id === 'file') { if (t.files[0]) readPhoto(t.files[0]); return; }
  if (!c) return;
  const hour = { b: 8, l: 13, d: 20, s: 17, w: 9 }[v];
  const next = t.checked ? { hour, minute: 0, weekday: v === 'w' ? 5 : null } : null;
  run(() => putReminder(v, next)).then(() => render());
});

/* ---------- البداية ---------- */
const refresh = async () => { setD(await api('GET', 'state')); ui.noOlder = false; };
// رجعت للصفحة بعد مدة: حدّث البيانات، ويمكن بدأ يوم جديد
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (D?.ready && !ui.busy && !locked && Date.now() - hiddenAt > 60000 && !['form', 'pick', 'profile', 'targets', 'start'].includes(ui.r)) refresh().then(() => render()).catch(() => {});
});
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.go && D?.ready) { const [r, tab] = e.data.go.split('-'); go(HASH.includes(r) ? r : 'today', tab ? { tab } : {}); } });
}
// العناصر المعروضة في الرئيسية تعتمد على مقاس الشاشة
let sized = 0;
addEventListener('resize', () => { cancelAnimationFrame(sized); sized = requestAnimationFrame(() => { if (D?.ready && ui.r === 'today') render(); }); });
document.fonts?.ready.then(() => { if (D?.ready && ui.r === 'today') render(); });
setTable();
const boot = async () => {
  try { await refresh(); } catch (e) {
    if (e.status !== 401) {
      document.body.className = 'solo'; $('#hl').textContent = 'ما قدرت أفتح صحنك'; $('#sub').textContent = '';
      $('#scr').innerHTML = `<h2>${esc(e.message)}</h2>${B('جرّب مرة ثانية', 'retry')}`; return;
    }
    ui.needCode = (await api('GET', 'config').catch(() => ({}))).signupCode;
  }
  if (D?.ready) { ui.r = fromHash(); ui.f = prefill(ui.r); if (ui.r === 'reminders') pushState(); }
  render({ enter: true }); lay();
};
A.retry = boot;
boot();
