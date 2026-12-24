// @ts-check
// 读取 trips/<id>/trip.json 并补全默认值。格式见 docs/SPEC.md。

/** @typedef {{icon: string, text: string | string[], todo?: boolean}} Note */
/** @typedef {{mode: string, m: number, min: number, indoor: boolean, via: string, path: number[][], real: boolean}} Leg */
/** @typedef {{name: string, at: number[]}} Look */
/** @typedef {{key: string, name: string, icon: string, at: number[], gid?: string, photo?: string, focus: number[], alt: string, ref: boolean, brief: Note[], notes: Note[]}} Place */
/** @typedef {Place & {i: number, day: Day, start: string, end: string, t0: number, t1: number, leg: Leg | null, look: Look[], options: Place[]}} Stop */
/** @typedef {{date: string, midnight: number, stops: Stop[]}} Day */
/** @typedef {{id: string, raw: any, title: string, city: string, cover?: string, focus: number[], notes: Note[], pack: {icon: string, name: string}[], world: boolean, names: Record<string, string>, nav: string, days: Day[], stops: Stop[], meters: number, minutes: number}} Trip */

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
/** @param {string} id @param {any} raw @param {number} at 首页读到它的时间 */
export function handOver(id, raw, at) { try { sessionStorage.setItem(HAND, JSON.stringify({ id, raw, at })); } catch { /* 存不下就正常加载 */ } }
/** @param {string} id */
function handed(id) {
  try {
    const box = sessionStorage.getItem(HAND);
    sessionStorage.removeItem(HAND);
    const got = box ? JSON.parse(box) : null;
    return got?.id === id && Date.now() - got.at < 3e5 ? got.raw : null; // 首页开久了，行程可能已经改过
  } catch { return null; } // 有的浏览器设置会禁用存储，一读就报错
}

/** @param {string} id @returns {Promise<Trip>} */
export async function loadTrip(id) {
  if (!/^[\w-]+$/.test(id)) throw new Error('bad trip id');
  const base = `trips/${id}/`;
  const raw = handed(id) ?? await get(`${base}trip.json`);
  const world = raw.region === 'world';
  const file = (/** @type {string|undefined} */ f) => (f ? base + f : undefined);

  /** @returns {Place} */
  const place = (/** @type {any} */ p, /** @type {string} */ key) => ({
    key, name: p.name, icon: p.icon ?? 'pin', at: [...p.at], gid: p.gid,
    photo: file(p.photo), focus: p.focus ?? [], alt: p.alt ?? p.name, ref: !!p.ref, brief: p.brief ?? [], notes: p.notes ?? [],
  });

  /** @type {Stop[]} */
  const stops = [];
  /** @type {Day[]} */
  const days = raw.days.map((/** @type {any} */ d, /** @type {number} */ k) => {
    const midnight = Date.parse(`${d.date}T00:00:00${raw.tz ?? '+08:00'}`);
    if (Number.isNaN(midnight)) throw new Error(`日期或时区写错了：${d.date} ${raw.tz ?? ''}`);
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
        look: (s.look ?? []).map((/** @type {any} */ l) => ({ name: l.name, at: [...l.at] })),
        options: (s.options ?? []).map((/** @type {any} */ o, /** @type {number} */ n) => place(o, `${k}-${j}-${n}`)),
      };
      if (prev && s.leg) {
        const { mode = 'walk', m = 0, min = 0, indoor = false, via = '', path } = s.leg;
        stop.leg = { mode, m, min, indoor, via, real: !!path, path: soften([prev.at, ...(path ?? []), stop.at], indoor ? Infinity : 14) };
      }
      day.stops.push(stop);
      stops.push(stop);
    });
    return day;
  });

  if (!stops.length) throw new Error(`${id} 一站都没有`);
  const walks = stops.flatMap((s) => (s.leg?.mode === 'walk' ? [s.leg] : []));
  return {
    id, raw, world, days, stops, title: raw.title, city: raw.city ?? '', cover: file(raw.cover), focus: raw.focus ?? [],
    notes: raw.notes ?? [], pack: raw.pack ?? [], names: raw.names ?? {}, nav: raw.nav ?? (world ? 'google' : 'amap'),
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

/** 导航链接。国内地图都用 GCJ-02；Google 有 gid 时按地点 id 定位。 @param {Trip} trip @param {Place} p @param {string} mode */
export function navLink(trip, p, mode = 'walk') {
  const at = trip.world ? p.at : wgs84ToGcj02(p.at);
  if (trip.nav === 'google') {
    const q = new URLSearchParams({ api: '1', destination: at.map((v) => v.toFixed(6)).join(','), travelmode: { car: 'driving', bus: 'transit', train: 'transit', bike: 'bicycling' }[mode] ?? 'walking' });
    if (p.gid) q.set('destination_place_id', p.gid);
    return `https://www.google.com/maps/dir/?${q}`;
  }
  const q = new URLSearchParams({ to: `${at[1].toFixed(6)},${at[0].toFixed(6)},${p.name}`, mode: { car: 'car', bus: 'bus', train: 'bus', bike: 'ride' }[mode] ?? 'walk', coordinate: 'gaode', callnative: '1', src: 'itinerary-book' });
  return `https://uri.amap.com/navigation?${q}`;
}

/** 转角磨圆。户外沿街走，只磨一点；室内没有走廊数据，整段画成一条顺的弧线，拐点决定往哪边弯。 @param {number[][]} pts @param {number} r 圆角，米 */
function soften(pts, r) {
  const k = Math.cos((pts[0][0] * Math.PI) / 180), out = [pts[0]];
  const gap = (/** @type {number[]} */ a, /** @type {number[]} */ b) => Math.hypot(b[0] - a[0], (b[1] - a[1]) * k) * 111320;
  const mix = (/** @type {number[]} */ a, /** @type {number[]} */ b, /** @type {number} */ t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  for (let i = 1; i < pts.length - 1; i++) {
    const v = pts[i], whole = (/** @type {number} */ j) => (j === 0 || j === pts.length - 1 ? 1 : 0.5); // 两头的线段可以整段弯，中间的各让一半
    const cut = (/** @type {number} */ j) => { const d = gap(v, pts[j]); return d ? mix(v, pts[j], Math.min(whole(j), r / d)) : v; };
    const a = cut(i - 1), b = cut(i + 1);
    for (let t = 0; t <= 1; t += r === Infinity ? 0.04 : 0.25) out.push(mix(mix(a, v, t), mix(v, b, t), t));
  }
  out.push(pts[pts.length - 1]);
  return out;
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
