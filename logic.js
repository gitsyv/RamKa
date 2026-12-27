// Чистые правила рамки: без экрана и хранилища, чтобы их можно было проверить тестами.

/** Перемешивает копию списка. Первым не станет avoid: иначе снимок покажется дважды подряд на стыке кругов. */
export function shuffle(list, avoid, random = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  if (a.length > 1 && a[0] === avoid) a.push(a.shift());
  return a;
}

/** Снимок лежит поперек экрана: вертикальный на горизонтальном или наоборот. Квадратный – не поперек. */
const across = (p, wide) => (wide ? p.h > p.w * 1.1 : p.w > p.h * 1.1);

/** Раскладывает снимки по кадрам: каждый кадр – один снимок или два «поперечных» рядом. */
export function frames(photos, wide, pairs) {
  const out = [];
  let waiting = -1;
  for (const p of photos) {
    if (!pairs || !across(p, wide)) out.push([p]);
    else if (waiting < 0) waiting = out.push([p]) - 1;
    else { out[waiting].push(p); waiting = -1; }
  }
  return out;
}

/** «HH:MM» → минуты от полуночи. */
export const minutes = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

/** Идет ли ночь. Промежуток может переходить через полночь; одинаковые границы – ночи нет. */
export function isNight(now, from, to) {
  const t = now.getHours() * 60 + now.getMinutes(), a = minutes(from), b = minutes(to);
  return a <= b ? t >= a && t < b : t >= a || t < b;
}

/** Размер копии: длинная сторона не больше max, маленькие снимки не растягиваются. */
export function fit(w, h, max) {
  const k = Math.min(1, max / Math.max(w, h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/** 1 снимок, 2 снимка, 5 снимков. */
export function count(n, one, few, many) {
  const d = n % 10, h = n % 100;
  return `${n} ${d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many}`;
}
