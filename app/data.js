// @ts-check
// 读取 trips/<id>/trip.json 并补全默认值。格式见 docs/SPEC.md。

/** @typedef {{icon: string, text: string | string[], todo?: boolean}} Note */
/** @typedef {{mode: string, m: number, min: number, indoor: boolean, via: string, path: number[][], real: boolean}} Leg */
/** @typedef {{name: string, at: number[]}} Look */
/** @typedef {{key: string, name: string, icon: string, at: number[], raw: number[], gid?: string, photo?: string, alt: string, notes: Note[]}} Place */
/** @typedef {Place & {i: number, day: Day, start: string, end: string, t0: number, t1: number, leg: Leg | null, look: Look[], options: Place[]}} Stop */
/** @typedef {{date: string, midnight: number, stops: Stop[]}} Day */
/** @typedef {{id: string, raw: any, title: string, city: string, cover?: string, notes: Note[], pack: {icon: string, name: string}[], world: boolean, nav: string, days: Day[], stops: Stop[], meters: number, minutes: number}} Trip */

/** @param {string} hhmm */
const minutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

/** @param {string} url */
export async function get(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.json();
}

// 从首页点进来时，数据随手带过来：第一帧就有封面，照片才能接着动。只用一次。
const HAND = 'handoff';
/** @param {string} id @param {any} raw */
export function handOver(id, raw) { try { sessionStorage.setItem(HAND, JSON.stringify({ id, raw })); } catch { /* 存不下就正常加载 */ } }
/** @param {string} id */
function handed(id) {
  if (typeof sessionStorage === 'undefined') return null;
  const box = sessionStorage.getItem(HAND);
  sessionStorage.removeItem(HAND);
  const got = box ? JSON.parse(box) : null;
  return got?.id === id ? got.raw : null;
}

/** @param {string} id @returns {Promise<Trip>} */
export async function loadTrip(id) {
  if (!/^[\w-]+$/.test(id)) throw new Error('bad trip id');
  const base = `trips/${id}/`;
  const raw = handed(id) ?? await get(`${base}trip.json`);
  const world = raw.region === 'world';
  const project = world ? (/** @type {number[]} */ p) => p : wgs84ToGcj02;
  const file = (/** @type {string|undefined} */ f) => (f ? base + f : undefined);

  /** @returns {Place} */
  const place = (/** @type {any} */ p, /** @type {string} */ key) => ({
    key, name: p.name, icon: p.icon ?? 'pin', raw: p.at, at: project(p.at), gid: p.gid,
    photo: file(p.photo), alt: p.alt ?? p.name, notes: p.notes ?? [],
  });

  /** @type {Stop[]} */
  const stops = [];
  /** @type {Day[]} */
  const days = raw.days.map((/** @type {any} */ d, /** @type {number} */ k) => {
    const midnight = Date.parse(`${d.date}T00:00:00${raw.tz ?? '+08:00'}`);
    /** @type {Day} */
    const day = { date: d.date, midnight, stops: [] };
    let clock = 0; // 只往前走：23:50 之后的 00:30 算第二天凌晨
    d.stops.forEach((/** @type {any} */ s, /** @type {number} */ j) => {
      const next = (/** @type {string} */ t) => { let m = minutes(t); while (m < clock) m += 1440; return (clock = m); };
      const [start, end] = s.time;
      const t0 = midnight + next(start) * 6e4;
      const t1 = end ? midnight + next(end) * 6e4 : t0 + 20 * 6e4;
      const prev = j > 0 ? day.stops[j - 1] : null;
      /** @type {Stop} */
      const stop = {
        ...place(s, `${k}-${j}`), i: stops.length, day, start, end: end ?? '', t0, t1, leg: null,
        look: (s.look ?? []).map((/** @type {any} */ l) => ({ name: l.name, at: project(l.at) })),
        options: (s.options ?? []).map((/** @type {any} */ o, /** @type {number} */ n) => place(o, `${k}-${j}-${n}`)),
      };
      if (prev && s.leg) {
        const { mode = 'walk', m = 0, min = 0, indoor = false, via = '', path } = s.leg;
        stop.leg = { mode, m, min, indoor, via, real: !!path, path: [prev.at, ...(path ?? []).map(project), stop.at] };
      }
      day.stops.push(stop);
      stops.push(stop);
    });
    return day;
  });

  const walks = stops.flatMap((s) => (s.leg?.mode === 'walk' ? [s.leg] : []));
  return {
    id, raw, world, days, stops, title: raw.title, city: raw.city ?? '', cover: file(raw.cover),
    notes: raw.notes ?? [], pack: raw.pack ?? [], nav: raw.nav ?? (world ? 'google' : 'amap'),
    meters: walks.reduce((a, l) => a + l.m, 0), minutes: walks.reduce((a, l) => a + l.min, 0),
  };
}

/** 此刻在行程的第几站；不在行程当天返回 -1。 @param {Trip} trip @param {number} now */
export function stopAt(trip, now) {
  for (const day of trip.days) {
    const last = day.stops[day.stops.length - 1];
    if (now < day.stops[0].t0 || now > last.t1 + 2 * 36e5) continue;
    return day.stops.reduce((hit, s) => (s.t0 <= now ? s.i : hit), day.stops[0].i);
  }
  return -1;
}

/** 导航链接。高德用 GCJ-02，Google 有 gid 时按地点 id 定位。 @param {Trip} trip @param {Place} p @param {string} mode */
export function navLink(trip, p, mode = 'walk') {
  if (trip.nav === 'google') {
    const q = new URLSearchParams({ api: '1', destination: p.at.map((v) => v.toFixed(6)).join(','), travelmode: { car: 'driving', bus: 'transit', train: 'transit', bike: 'bicycling' }[mode] ?? 'walking' });
    if (p.gid) q.set('destination_place_id', p.gid);
    return `https://www.google.com/maps/dir/?${q}`;
  }
  const q = new URLSearchParams({ to: `${p.at[1].toFixed(6)},${p.at[0].toFixed(6)},${p.name}`, mode: { car: 'car', bus: 'bus', train: 'bus', bike: 'ride' }[mode] ?? 'walk', coordinate: 'gaode', callnative: '1', src: 'itinerary-book' });
  return `https://uri.amap.com/navigation?${q}`;
}

/** 国内底图用 GCJ-02 坐标，数据里统一写 WGS-84。 @param {number[]} p */
export function wgs84ToGcj02([lat, lng]) {
  const a = 6378245, ee = 0.00669342162296594323, { PI, sin, cos, sqrt, abs } = Math;
  const x = lng - 105, y = lat - 35;
  const wave = (20 * sin(6 * x * PI) + 20 * sin(2 * x * PI)) * 2 / 3;
  let dLat = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * sqrt(abs(x)) + wave
    + (20 * sin(y * PI) + 40 * sin(y / 3 * PI)) * 2 / 3 + (160 * sin(y / 12 * PI) + 320 * sin(y * PI / 30)) * 2 / 3;
  let dLng = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * sqrt(abs(x)) + wave
    + (20 * sin(x * PI) + 40 * sin(x / 3 * PI)) * 2 / 3 + (150 * sin(x / 12 * PI) + 300 * sin(x / 30 * PI)) * 2 / 3;
  const r = lat / 180 * PI, magic = 1 - ee * sin(r) ** 2, root = sqrt(magic);
  dLat = dLat * 180 / ((a * (1 - ee)) / (magic * root) * PI);
  dLng = dLng * 180 / (a / root * cos(r) * PI);
  return [lat + dLat, lng + dLng];
}
