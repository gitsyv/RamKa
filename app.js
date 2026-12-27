import { count, fit, frames, isNight, shuffle } from './logic.js';
import * as store from './store.js';
import * as remote from './remote.js';

const $ = (s) => document.querySelector(s);
const root = document.documentElement;
const BASE = { every: 15, shuffle: true, pairs: true, fill: false, zoom: true, clock: true, date: true, place: 'top', big: false, night: true, from: '23:00', to: '07:00' };
const VERSION = '1.2.0'; // та же, что в sw.js
const plain = (t) => String(t ?? '').replace(/[<>&"]/g, '');
const LONG = 2000; // длинная сторона копии: с запасом для экрана iPhone 11 (1792)

const s = store.loadSettings(BASE);
let photos = [];
let plan = [], at = -1;
let paused = false, night = false, lock = null, lockFails = false;
let peek = 0; // до этого времени ночь не включается: человек только что настраивал рамку и хочет увидеть результат
let timer = 0, sleepTimer = 0, turn = 0;

const wide = () => innerWidth > innerHeight;
const shown = (el) => !$(el).hidden;
const covered = () => shown('#settings') || shown('#photos') || shown('#busy');
const running = () => !paused && !night && !document.hidden && !covered();

/* ---------- Показ ---------- */

/** Новый круг. keep – снимок, с которого продолжить (после поворота экрана или настройки). */
function lay(keep, avoid) {
  const order = s.shuffle ? shuffle(photos, avoid) : photos;
  plan = frames(order, wide(), s.pairs);
  at = keep ? plan.findIndex((f) => f.includes(keep)) : -1;
}

async function picture(p) {
  const img = new Image();
  img.alt = '';
  img.src = await store.url('full', p.id);
  try { await img.decode(); } catch (e) { URL.revokeObjectURL(img.src); throw e; }
  return img;
}

// removeAttribute обязателен: без него Safari держит раскрытую картинку в памяти, около 28 МБ на каждую смену
const free = (el) => { el.querySelectorAll('img').forEach((i) => { URL.revokeObjectURL(i.src); i.removeAttribute('src'); }); el.remove(); };

/** Размер каждого снимка на экране: целиком или на весь экран, если снимок лежит вдоль. */
function sizes(list) {
  const W = innerWidth, H = innerHeight, gap = 14;
  if (list.length === 2) {
    const [a, b] = list.map((p) => p.w / p.h);
    if (wide()) { const h = Math.min(H, (W - gap) / (a + b)); return [[a * h, h], [b * h, h]]; }
    const w = Math.min(W, (H - gap) / (1 / a + 1 / b));
    return [[w, w / a], [w, w / b]];
  }
  const { w, h } = list[0];
  if (s.fill && (w >= h) === (W >= H)) return [[W, H]];
  const k = Math.min(W / w, H / h);
  return [[w * k, h * k]];
}

async function show(step) {
  clearTimeout(timer);
  const mine = ++turn;
  if (!photos.length) return;
  let pics, frame;
  // Испорченный снимок пропускаем, но не крутимся бесконечно, если испорчены все.
  for (let tries = 0; ; tries++) {
    const last = plan[at]?.at(-1);
    at += step;
    if (at < 0) at = plan.length - 1;
    if (at >= plan.length) { lay(null, last); at = 0; }
    frame = plan[at];
    try { pics = await Promise.all(frame.map(picture)); break; } catch (e) {
      console.warn(e);
      if (tries > plan.length) { toast('Не получилось открыть снимки'); return; }
      step ||= 1;
    }
    if (mine !== turn) return;
  }
  if (mine !== turn) { pics.forEach((i) => URL.revokeObjectURL(i.src)); return; }

  const el = document.createElement('div');
  el.className = `frame${s.zoom ? ' zoom' : ''}${at % 2 ? ' out' : ''}`;
  el.style.setProperty('--time', `${s.every + 3}s`);
  const box = sizes(frame);
  if (box.length > 1 || box[0][0] < innerWidth - 1 || box[0][1] < innerHeight - 1) {
    const back = new Image();
    back.className = 'back'; back.alt = '';
    back.src = await store.url('thumb', frame[0].id).catch(() => '');
    if (mine !== turn) { pics.forEach((i) => URL.revokeObjectURL(i.src)); URL.revokeObjectURL(back.src); return; }
    el.append(back);
  }
  const row = document.createElement('div');
  row.className = 'pics';
  row.style.flexDirection = wide() ? 'row' : 'column';
  pics.forEach((img, i) => {
    const cell = document.createElement('div');
    cell.className = 'pic';
    cell.style.width = `${box[i][0]}px`; cell.style.height = `${box[i][1]}px`;
    cell.append(img); row.append(cell);
    if (frame[i].caption) { const t = document.createElement('p'); t.textContent = frame[i].caption; cell.append(t); }
  });
  el.append(row);
  const old = [...$('#show').children];
  $('#show').append(el);
  el.offsetWidth; // чтобы появление прошло плавно, а не скачком
  el.classList.add('on');
  setTimeout(() => old.forEach(free), 1600);
  state();
}

/** Один общий рычаг: идет ли показ, что видно, когда следующий снимок. */
function state() {
  clearTimeout(timer);
  root.classList.toggle('paused', paused);
  root.classList.toggle('night', night && photos.length > 0 && !covered());
  $('#empty').hidden = photos.length > 0;
  $('#helloLink').hidden = !!remote.link;
  $('#helloText').textContent = remote.link
    ? `Рамка «${remote.link.name}» подключена. Отправь фото боту в Telegram, через пару минут оно появится здесь.`
    : 'Добавь фото с этого устройства или подключи рамку к боту в Telegram и присылай их издалека.';
  $('#show').classList.toggle('still', !running());
  $('#clock').hidden = !photos.length || !(night || s.clock) || covered();
  $('#clock').className = `${s.place}${s.big ? ' big' : ''}`;
  root.classList.toggle('low', s.place === 'top'); // кнопки – с другой стороны от часов
  $('#clock span').hidden = !s.date;
  if (running() && photos.length) timer = setTimeout(() => show(1), s.every * 1000);
}

function relay() { // снимок тот же, раскладка новая
  if (!photos.length) { $('#show').replaceChildren(); return state(); }
  const now = plan[at]?.find((p) => photos.includes(p));
  lay(now);
  show(at < 0 ? 1 : 0);
}

/* ---------- Часы и ночь ---------- */

function tick() {
  const now = new Date();
  const time = now.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  if ($('#clock b').textContent !== time) {
    $('#clock b').textContent = time;
    $('#clock span').textContent = now.toLocaleDateString('ru', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  const dark = s.night && now > peek && isNight(now, s.from, s.to);
  if (dark !== night) { night = dark; state(); }
}

const linger = () => { peek = Date.now() + 10 * 60e3; tick(); };

/* ---------- Экран не гаснет ---------- */

async function stayAwake() {
  if (lock || document.hidden) return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lockFails = false;
    lock.addEventListener('release', () => { lock = null; });
  } catch { lockFails = true; }
}

/* ---------- Добавление ---------- */

const toBytes = (canvas, q) => new Promise((ok, no) => canvas.toBlob((b) => (b ? b.arrayBuffer().then(ok, no) : no(new Error('toBlob'))), 'image/jpeg', q));

async function shrink(img, max, q) {
  const [w, h] = fit(img.naturalWidth, img.naturalHeight, max);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); // прозрачное в JPEG стало бы черным
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, w, h);
  const bytes = await toBytes(c, q);
  c.width = c.height = 0; // Safari сам долго не отдает память холста
  return { w, h, bytes };
}

/** Копия снимка в хранилище. extra – дополнительные сведения; id по содержимому, если не задан. known – чего не добавлять. */
async function keep(blob, extra, known) {
  const src = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const big = await shrink(img, LONG, .86);
    let { id } = extra;
    if (!id) {
      const hash = await crypto.subtle.digest('SHA-256', big.bytes);
      id = [...new Uint8Array(hash, 0, 12)].map((x) => x.toString(16).padStart(2, '0')).join('');
      if (known.has(id)) return null;
    }
    const small = await shrink(img, 320, .7);
    const photo = { ...extra, id, w: big.w, h: big.h, size: big.bytes.byteLength + small.bytes.byteLength };
    await store.add(photo, big.bytes, small.bytes);
    return photo;
  } finally { URL.revokeObjectURL(src); }
}

async function add(files) {
  if (!files.length) return;
  const busy = $('#busy'), bar = $('#busy progress'), known = new Set(photos.map((p) => p.id));
  busy.hidden = false; bar.max = files.length;
  state();
  const added = Date.now();
  let fresh = 0, same = 0, bad = 0, full = false;
  for (const [n, file] of files.entries()) {
    $('#busy p').textContent = `Добавляю ${n + 1} из ${files.length}`;
    bar.value = n;
    try {
      const photo = await keep(file, { added, n }, known);
      if (!photo) { same++; continue; }
      known.add(photo.id); photos.push(photo); fresh++;
    } catch (e) {
      console.warn(e);
      if (e?.name === 'QuotaExceededError') { full = true; break; }
      bad++;
    }
  }
  busy.hidden = true;
  linger();
  navigator.storage?.persist?.().catch(() => {});
  const say = [fresh ? `Добавлено: ${fresh}` : 'Новых снимков нет'];
  if (same) say.push(`уже были: ${same}`);
  if (bad) say.push(`не открылись: ${bad}`);
  if (full) say.push('место закончилось');
  toast(say.join(', '));
  if (shown('#settings')) rows();
  if (fresh) relay(); else state();
}

/* ---------- Фото издалека ---------- */

let syncing = false, full = false;

async function take(rid, blob, caption) {
  const id = `r-${rid}`;
  if (photos.some((p) => p.id === id)) return true; // уже есть, просто сервер не узнал об этом
  let photo;
  try { photo = await keep(blob, { id, caption, added: Date.now(), n: 0 }); } catch (e) {
    console.warn(e);
    if (e?.name === 'QuotaExceededError') { full = true; throw e; }
    return false;
  }
  photos.push(photo);
  return photo;
}

async function drop(rids) {
  const ids = new Set(rids.map((r) => `r-${r}`));
  await store.remove([...ids]);
  photos = photos.filter((p) => !ids.has(p.id));
}

async function sync() {
  if (!remote.link || syncing || full || covered() || document.hidden) return;
  syncing = true;
  const had = photos.length, fresh = [];
  let gone = false;
  try {
    await remote.sync(
      async (...a) => { const p = await take(...a); if (p?.id) fresh.push(p); return !!p; },
      async (r) => { await drop(r); gone = true; },
      () => ({ count: photos.length, version: VERSION, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, have: photos.filter((p) => p.id.startsWith('r-')).map((p) => p.id.slice(2)).slice(-3000) }),
    );
  } catch (e) { console.warn(e); }
  syncing = false;
  if (covered()) return; // открыли настройки: при закрытии показ разложится заново
  if (!had || gone) relay();
  if (!had || !fresh.length) return;
  plan.splice(at + 1, 0, ...fresh.filter((p) => photos.includes(p)).map((p) => [p])); // новое – сразу следующим
  show(1);
}

async function pair() {
  const code = $('#codeInput').value.replace(/\D/g, '');
  if (code.length !== 8) { $('#codeError').textContent = 'В коде 8 цифр'; return; }
  $('[data-do=pair]').disabled = true;
  $('#codeError').textContent = '';
  try {
    await remote.pair(code);
    $('#code').hidden = true;
    toast('Рамка подключена');
    linger();
    if (shown('#settings')) rows(); else { state(); sync(); }
  } catch (e) { $('#codeError').textContent = e.code === 403 ? 'Код не подошел или устарел. Набери у бота /code' : 'Нет связи с сервером'; }
  $('[data-do=pair]').disabled = false;
}

/* ---------- Настройки ---------- */

const EVERY = [[5, '5 секунд'], [10, '10 секунд'], [15, '15 секунд'], [30, '30 секунд'], [60, '1 минута'], [300, '5 минут'], [900, '15 минут'], [3600, '1 час']];

function rows() {
  const box = $('#rows');
  const card = (title, list, note) => {
    const d = document.createElement('div');
    d.className = 'set';
    d.innerHTML = `<h3>${title}</h3>`;
    d.append(...list.filter(Boolean));
    const out = [d];
    if (note) { const p = document.createElement('p'); p.className = 'note'; p.textContent = note; out.push(p); }
    return out;
  };
  const row = (tag, title, html, sub) => {
    const r = document.createElement(tag);
    r.className = 'row';
    r.innerHTML = `<span>${title}${sub ? `<small>${sub}</small>` : ''}</span>${html}`;
    return r;
  };
  const save = (key, v) => {
    s[key] = v; store.saveSettings(s);
    tick();
    if (key === 'night') rows();
  };
  const sw = (key, title, sub) => {
    const r = row('label', title, `<input type="checkbox" role="switch"${s[key] ? ' checked' : ''}><i class="sw"></i>`, sub);
    r.querySelector('input').onchange = (e) => save(key, e.target.checked);
    return r;
  };
  const pick = (key, title, list) => {
    const r = row('label', title, `<select>${list.map(([v, t], i) => `<option value="${i}"${v === s[key] ? ' selected' : ''}>${t}</option>`).join('')}</select>`);
    r.querySelector('select').onchange = (e) => save(key, list[e.target.value][0]);
    return r;
  };
  const time = (key, title) => {
    const r = row('label', title, `<input type="time" value="${s[key]}" required>`);
    r.querySelector('input').onchange = (e) => { if (e.target.value) save(key, e.target.value); else e.target.value = s[key]; };
    return r;
  };
  const act = (title, what, value = '') => { const r = row('button', title, value && `<em>${value}</em>`); r.dataset.do = what; return r; };

  const mb = photos.reduce((a, p) => a + p.size, 0) / 1048576;
  box.replaceChildren(
    ...card('Снимки', [
      act('Добавить фото', 'add'),
      photos.length && act('Посмотреть и убрать', 'photos', count(photos.length, 'снимок', 'снимка', 'снимков')),
    ], photos.length ? `Копии занимают ${mb < 1 ? 'меньше 1' : Math.round(mb)} МБ и хранятся только на этом устройстве. Если удалить значок рамки, они удалятся тоже.` : ''),
    ...card('Фото издалека', remote.link ? [
      row('div', `Рамка «${plain(remote.link.name)}»`, `<em>${new Date(remote.link.last).toLocaleString('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</em>`, 'Последняя связь'),
      act('Отключить', 'leave'),
    ] : [act('Подключить', 'link')],
    full ? 'Место на устройстве закончилось: новые снимки ждут на сервере. Убери лишние и открой рамку заново.' : 'Снимки, отправленные боту в Telegram, появляются на рамке сами. Можно подключить несколько рамок: снимок придет на все.'),
    ...card('Показ', [
      pick('every', 'Менять снимок', EVERY),
      sw('shuffle', 'Вперемешку'),
      sw('pairs', 'По два рядом', 'Вертикальные – парой'),
      sw('fill', 'На весь экран', 'Края снимка обрежутся'),
      sw('zoom', 'Медленное приближение'),
    ]),
    ...card('Часы', [
      sw('clock', 'Показывать часы'),
      sw('date', 'Дата'),
      sw('big', 'Крупные'),
      pick('place', 'Где', [['top', 'Сверху'], ['bottom', 'Снизу'], ['left', 'Снизу слева'], ['right', 'Снизу справа']]),
    ]),
    ...card('Ночь', [
      sw('night', 'Темный экран ночью'),
      s.night && time('from', 'С'),
      s.night && time('to', 'До'),
    ], 'Ночью вместо снимков видны только тусклые часы.'),
    ...(lockFails ? card('Экран', [row('div', 'Может погаснуть сам')], 'Это устройство не дает рамке держать экран включенным. Помогает автоблокировка «Никогда» в настройках.') : []),
  );
}

/* ---------- Список снимков ---------- */

const marked = () => [...document.querySelectorAll('#grid [aria-pressed=true]')];
let seen;

function grid() {
  const g = $('#grid');
  seen?.disconnect();
  g.querySelectorAll('img').forEach((i) => URL.revokeObjectURL(i.src));
  // Миниатюры читаются, только когда до них долистали: снимков могут быть сотни.
  seen = new IntersectionObserver((list) => list.forEach(async (e) => {
    if (!e.isIntersecting) return;
    seen.unobserve(e.target);
    const img = new Image();
    img.alt = '';
    img.src = await store.url('thumb', e.target.dataset.id).catch(() => '');
    e.target.append(img);
  }), { root: $('#photos .scroll'), rootMargin: '300px' });
  g.replaceChildren(...photos.map((p, i) => {
    const b = document.createElement('button');
    b.dataset.id = p.id;
    b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', `Снимок ${i + 1}`);
    b.onclick = () => { b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'); marks(); };
    seen.observe(b);
    return b;
  }));
  marks();
}

function marks() {
  const n = marked().length, b = $('[data-do=remove]');
  b.disabled = !n;
  b.textContent = n ? `Убрать: ${n}` : 'Убрать';
  $('[data-do=all]').textContent = n && n === photos.length ? 'Снять' : 'Все';
}

let answer;
function ask(text, yes) {
  $('#askText').textContent = text; $('[data-do=yes]').textContent = yes;
  $('#ask').hidden = false;
  return new Promise((ok) => { answer = (v) => { $('#ask').hidden = true; ok(v); }; });
}

let toastTimer;
function toast(text) {
  $('#toast').textContent = text; $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 4000);
}

/* ---------- Касания ---------- */

function wake() {
  root.classList.add('awake');
  clearTimeout(sleepTimer);
  sleepTimer = setTimeout(() => root.classList.remove('awake'), 5000);
}
const hush = () => { clearTimeout(sleepTimer); root.classList.remove('awake'); };

const actions = {
  prev: () => { wake(); show(-1); },
  next: () => { wake(); show(1); },
  pause: () => { wake(); paused = !paused; state(); },
  add: () => $('#pick').click(),
  settings: () => { hush(); $('#settings').hidden = false; rows(); state(); },
  close: () => { $('#settings').hidden = true; relay(); sync(); },
  link: () => { $('#code').hidden = false; $('#codeInput').value = ''; $('#codeError').textContent = ''; $('#codeInput').focus(); },
  pair,
  unlink: () => { $('#code').hidden = true; },
  leave: async () => { if (await ask('Отключить рамку от бота? Снимки на ней останутся.', 'Отключить')) { await remote.leave(); rows(); } },
  photos: () => { $('#photos').hidden = false; grid(); },
  back: () => { $('#photos').hidden = true; rows(); },
  all: () => { const on = marked().length < photos.length; document.querySelectorAll('#grid button').forEach((b) => b.setAttribute('aria-pressed', on)); marks(); },
  remove: async () => {
    const ids = new Set(marked().map((b) => b.dataset.id));
    if (!await ask(`Убрать из рамки ${count(ids.size, 'снимок', 'снимка', 'снимков')}? В галерее ничего не удалится.`, 'Убрать')) return;
    try { await store.remove([...ids]); } catch (e) { console.warn(e); toast('Не получилось убрать'); return; }
    photos = photos.filter((p) => !ids.has(p.id));
    if (photos.length) grid(); else { actions.back(); actions.close(); }
  },
  yes: () => answer(true),
  no: () => answer(false),
};

document.addEventListener('click', (e) => {
  stayAwake(); // Safari иногда разрешает это только после касания
  const b = e.target.closest('[data-do]');
  if (b) return actions[b.dataset.do]();
  if (e.target.closest('#show')) touch();
});

function touch() {
  if (covered() || !photos.length) return;
  if (root.classList.contains('awake')) hush(); else wake();
}

// Касания по снимку разбираем сами: Safari не всегда превращает их в click.
let from = null;
$('#show').addEventListener('touchstart', (e) => { const t = e.touches[0]; from = e.touches.length === 1 ? [t.clientX, t.clientY] : null; }, { passive: true });
$('#show').addEventListener('touchend', (e) => {
  if (!from) return;
  const t = e.changedTouches[0], dx = t.clientX - from[0], dy = t.clientY - from[1];
  from = null;
  e.preventDefault(); // чтобы следом не пришел еще и click
  stayAwake();
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) { if (photos.length) show(dx < 0 ? 1 : -1); }
  else if (Math.hypot(dx, dy) < 12) touch();
});
addEventListener('keydown', (e) => {
  if (shown('#ask')) { if (e.key === 'Escape') answer(false); return; }
  if (shown('#code')) { if (e.key === 'Escape') actions.unlink(); if (e.key === 'Enter') pair(); return; }
  if (e.key === 'Escape') { if (shown('#photos')) actions.back(); else if (shown('#settings')) actions.close(); }
  if (covered() || !photos.length || night) return;
  if (e.key === 'ArrowRight') show(1);
  if (e.key === 'ArrowLeft') show(-1);
});

$('#pick').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; add(f); };

let resizing;
addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(() => { if (photos.length && !covered()) relay(); }, 250); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { stayAwake(); tick(); sync(); } state(); });
addEventListener('online', sync);

/* ---------- Запуск ---------- */

function updates() {
  if (!('serviceWorker' in navigator)) return;
  const had = navigator.serviceWorker.controller;
  let fresh = false;
  navigator.serviceWorker.register('sw.js').then((r) => setInterval(() => r.update().catch(() => {}), 6 * 3600e3)).catch(console.warn);
  navigator.serviceWorker.addEventListener('controllerchange', () => { fresh = !!had; });
  // Новая версия включается сама, но не посреди добавления или настройки.
  setInterval(() => { if (fresh && !covered()) location.reload(); }, 5000);
}

async function start() {
  // На iPhone у Safari и у значка раздельные хранилища: добавленное в Safari в рамку не попадет.
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches) { $('#hello').hidden = true; $('#install').hidden = false; }
  updates();
  try { await store.open(); photos = await store.all(); } catch (e) { console.error(e); toast('Не получилось открыть хранилище снимков'); }
  tick();
  setInterval(tick, 1000);
  state();
  stayAwake();
  if (photos.length) { lay(); show(1); }
  sync();
  setInterval(sync, 120e3);
  root.dataset.ready = '1';
}
start();
