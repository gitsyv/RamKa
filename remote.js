// Фото издалека: рамка сама спрашивает почтовый ящик на сервере, нет ли нового.
const HOST = 'https://ramka.yulana.org';
const KEY = 'ramka-remote';

export let link = null; // { key, bot, last } – null, если рамка не подключена
try { link = JSON.parse(localStorage.getItem(KEY)); } catch { /* испорчено – подключат заново */ }
const save = (v) => { link = v; if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); };

/** Ошибка с кодом ответа; 0 – сервер недоступен. */
class Refused extends Error { constructor(code) { super(`Сервер: ${code}`); this.code = code; } }

async function ask(path, body, wait = 30000) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), wait);
  try {
    const r = await fetch(HOST + path, {
      method: body ? 'POST' : 'GET', signal: stop.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { ...(link && { Authorization: `Bearer ${link.key}` }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    }).catch(() => { throw new Refused(0); });
    if (r.status === 401) save(null); // подключили другую рамку
    if (!r.ok) throw new Refused(r.status);
    return path.startsWith('/photo/') ? await r.blob() : await r.json();
  } finally { clearTimeout(t); }
}

export async function pair(code) { save({ ...await ask('/pair', { code }), last: Date.now() }); }
let said = ''; // последний отчет, чтобы не слать одинаковые

export async function leave() { await ask('/leave', {}).catch(() => {}); save(null); }

/**
 * Забирает новое и убирает лишнее. take(id, blob, caption) кладет снимок в рамку: false – снимок не открылся,
 * исключение – место кончилось, снимок остается ждать на сервере. drop(ids) убирает снимки.
 * about() – что сейчас на рамке: сколько снимков, версия, часовой пояс, какие из присланных.
 */
export async function sync(take, drop, about) {
  const news = await ask('/feed');
  for (const { id, caption } of news.photos) {
    const ok = await take(id, await ask(`/photo/${id}`, null, 120000), caption);
    await ask('/done', ok ? { photos: [id] } : { failed: [id] }); // по одному: обрыв не заставит качать все заново
  }
  if (news.remove.length) { await drop(news.remove); await ask('/done', { removed: news.remove }); }
  const now = JSON.stringify(about());
  if (now !== said) { await ask('/report', JSON.parse(now)); said = now; }
  if (link) save({ ...link, last: Date.now() });
}
