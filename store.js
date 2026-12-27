// Хранилище на самом устройстве. Снимки лежат байтами (ArrayBuffer): Blob в базе Safari бывало терял.
let db;
const wait = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

export async function open() {
  const r = indexedDB.open('ramka', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('photos', { keyPath: 'id' });
    r.result.createObjectStore('full');
    r.result.createObjectStore('thumb');
  };
  db = await wait(r);
}

export async function all() {
  const list = await wait(db.transaction('photos').objectStore('photos').getAll());
  return list.sort((a, b) => a.added - b.added || a.n - b.n);
}

const done = (t) => new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });

/** Сведения, снимок и миниатюра пишутся вместе: либо все, либо ничего. */
export function add(photo, full, thumb) {
  const t = db.transaction(['photos', 'full', 'thumb'], 'readwrite');
  t.objectStore('photos').put(photo);
  t.objectStore('full').put(full, photo.id);
  t.objectStore('thumb').put(thumb, photo.id);
  return done(t);
}

export function remove(ids) {
  const t = db.transaction(['photos', 'full', 'thumb'], 'readwrite');
  for (const s of ['photos', 'full', 'thumb']) for (const id of ids) t.objectStore(s).delete(id);
  return done(t);
}

export async function url(kind, id) {
  const bytes = await wait(db.transaction(kind).objectStore(kind).get(id));
  if (!bytes) throw new Error('Снимка нет в хранилище');
  return URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
}

const KEY = 'ramka';
export const loadSettings = (base) => {
  try { return { ...base, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { ...base }; }
};
export const saveSettings = (s) => localStorage.setItem(KEY, JSON.stringify(s));
