// @ts-check
// 地图。镜头、路线、行走的小圆点都是同一个进度 p 的函数：0 是封面，1 是第一站，1.5 是走在第一站去第二站的路上。
// 抽屉拉起的程度 k（0–1）再把镜头推到露出来的那一条里。
import { CREDITS, RASTER, TONES, paints, rasterPaints, vectorStyle } from './basemap.js';
import { config } from './config.js';
import { wgs84ToGcj02 } from './data.js';
import { icon } from './icons.js';
import { SOFT, curtain, edge } from './sweep.js';

const CLOSE = 16.2; // 看单个站点时最多放大到这里
const FADE = { duration: 280, easing: 'ease-out' };
const FONTS = '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif'; // 中文标注用手机自带的字体现画，多大都清楚

/** 地图库有 1 MB，等卡片和路线先出来再加载。 @type {Promise<any> | null} */
let library = null;
const maplibre = () => (library ??= new Promise((ok, no) => {
  const tag = document.createElement('script');
  tag.src = 'vendor/maplibre/maplibre-gl.js';
  tag.onload = () => ok(/** @type {any} */ (globalThis).maplibregl);
  tag.onerror = () => { library = null; no(new Error('地图库没加载出来')); };
  document.head.append(tag);
}));

/** @typedef {{x: number, y: number, zoom: number}} Camera x、y 是墨卡托坐标，整个世界是 0 到 1 */
/** @typedef {{x: number, y: number}} Point */

const world = (/** @type {number} */ zoom) => 512 * 2 ** zoom;
/** @param {number[]} at [纬度, 经度] @returns {Point} */
const mercator = ([lat, lng]) => { const s = Math.sin((lat * Math.PI) / 180); return { x: (lng + 180) / 360, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) }; };
/** 高德的图用偏移过的坐标。 @param {number[]} at */
const shifted = (at) => mercator(wgs84ToGcj02(at));
/** 屏幕上现在用的是哪种底图；导出的图片跟着用同一种。 */
const ground = { at: mercator, credits: CREDITS, raster: false };
/** @param {Point} p @returns {[number, number]} [经度, 纬度] */
const lngLat = (p) => [p.x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * p.y))) * 180) / Math.PI];

/**
 * 从 a 飞到 b：先拉远、平移、再推近（van Wijk & Nuij 曲线，常见地图库的 flyTo 用的也是这条）。
 * 返回走到 t（0–1）时的镜头，以及这段路的长度，用来定飞行时间。
 * @param {Camera} a @param {Camera} b @param {number} view 视口边长
 */
function flight(a, b, view) {
  const k = world(a.zoom), u1 = Math.max(0.5, Math.hypot(b.x - a.x, b.y - a.y) * k);
  const w1 = view * 2 ** (a.zoom - b.zoom), rho = 1.42, r2 = rho * rho;
  const r = (/** @type {number} */ sign, /** @type {number} */ w) => {
    const q = (w1 * w1 - view * view + sign * r2 * r2 * u1 * u1) / (2 * w * r2 * u1);
    return Math.log(Math.max(1e-9, Math.sqrt(q * q + 1) - q));
  };
  const r0 = r(1, view), length = (r(-1, w1) - r0) / rho;
  return {
    length,
    /** @param {number} t @returns {Camera} */
    at(t) {
      if (t <= 0) return a;
      if (t >= 1) return b;
      const s = r0 + rho * length * t;
      const f = (view * (Math.cosh(r0) * Math.tanh(s) - Math.sinh(r0))) / r2 / u1;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, zoom: a.zoom + Math.log2(Math.cosh(s) / Math.cosh(r0)) };
    },
  };
}

/** 底图标注要让开的地方：每个点，和沿途每隔几米一小块。 @param {import('./data.js').Stop[]} stops */
const clearings = (stops) => stops.flatMap((s) => {
  const path = s.leg?.path ?? [], gap = Math.max(8, (s.leg?.m ?? 0) / 300) / 111000;
  return [[...s.at, 32], ...s.options.map((o) => [...o.at, 32]), ...path.slice(1).flatMap((b, i) => {
    const a = path[i], n = Math.ceil(Math.hypot(b[0] - a[0], (b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180)) / gap);
    return Array.from({ length: n }, (_, k) => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, 5]);
  })];
});
/** @param {import('./data.js').Trip} trip */
const labels = (trip) => ({ cn: !trip.world, names: trip.names, clear: clearings(trip.stops) });
/** 占位块用的透明图。 @param {any} map */
const blank = (map) => map.on('styleimagemissing', (/** @type {{id: string}} */ e) => map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) }));

/** 折线上走了 t（0–1）的那部分。 @param {Point[]} pts @param {number} t */
function walk(pts, t) {
  const len = pts.slice(1).map((q, i) => Math.hypot(q.x - pts[i].x, q.y - pts[i].y));
  let left = t * len.reduce((a, b) => a + b, 0);
  const past = [pts[0]];
  for (let i = 0; i < len.length; i++) {
    if (left <= len[i]) {
      const k = len[i] ? left / len[i] : 0;
      past.push({ x: pts[i].x + (pts[i + 1].x - pts[i].x) * k, y: pts[i].y + (pts[i + 1].y - pts[i].y) * k });
      break;
    }
    left -= len[i];
    past.push(pts[i + 1]);
  }
  return past;
}

/**
 * 沿路每隔 gap 像素放一个点。离 taken 里已有的点太近就不放：两段路走同一条街时，不会叠成一串。
 * @param {Point[]} pts @param {number} gap @param {Point[]} taken @param {{w: number, h: number}} view
 * @returns {{x: number, y: number, d: number}[]} d：走到这里有多远
 */
function beads(pts, gap, taken, view) {
  /** @type {{x: number, y: number, d: number}[]} */
  const out = [], near = (gap * 0.75) ** 2;
  let d = 0, next = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], len = Math.hypot(b.x - a.x, b.y - a.y);
    for (; next <= d + len; next += gap) {
      const k = len ? (next - d) / len : 0, x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k;
      if (x < -9 || y < -9 || x > view.w + 9 || y > view.h + 9 || taken.some((o) => (o.x - x) * (o.x - x) + (o.y - y) * (o.y - y) < near)) continue;
      out.push({ x, y, d: next });
    }
    d += len;
  }
  taken.push(...out);
  return out;
}

/**
 * 画路线。屏幕上的地图和导出的图片共用。
 * @param {CanvasRenderingContext2D} g @param {import('./data.js').Stop[]} stops @param {(at: number[]) => Point} px
 * @param {{view: {w: number, h: number}, dots: number[][], p: number, intro: number, beam: string, lamp: string | CanvasGradient, sky: string | CanvasGradient, card: string | CanvasGradient}} o beam：视线光束的颜色 dots：户外圆点的几套画法，每套是 [间距, 深浅]
 */
export function paintRoute(g, stops, px, o) {
  const q = o.p - 1, on = Math.max(0, 1 - o.p); // on：封面时全亮，离开封面就淡下去
  for (const s of stops) for (const l of s.look) {
    const near = Math.max(0, 1 - Math.abs(q - s.i) * 1.6);
    if (!near) continue;
    const a = px(s.at), b = px(l.at), r = Math.hypot(b.x - a.x, b.y - a.y), dir = Math.atan2(b.y - a.y, b.x - a.x);
    const fill = g.createRadialGradient(a.x, a.y, 0, a.x, a.y, r);
    fill.addColorStop(0, o.beam); fill.addColorStop(1, 'transparent');
    g.globalAlpha = near * 0.5; g.fillStyle = fill;
    g.beginPath(); g.moveTo(a.x, a.y); g.arc(a.x, a.y, r, dir - 0.2, dir + 0.2); g.fill();
  }
  g.lineCap = g.lineJoin = 'round';
  const trace = (/** @type {Point[]} */ pts) => { g.beginPath(); pts.forEach((v, i) => (i ? g.lineTo(v.x, v.y) : g.moveTo(v.x, v.y))); g.stroke(); };
  const legs = stops.filter((s) => s.leg).length;
  /** @type {{at: Point, ink: string | CanvasGradient, a: number} | null} */
  let dot = null;
  let n = 0;
  /** @type {Point[][]} */
  const taken = o.dots.map(() => []);
  for (const s of stops) {
    const leg = s.leg;
    if (!leg) continue;
    const pts = leg.path.map(px), ink = leg.indoor ? o.lamp : o.sky, thin = leg.real ? 0 : 1;
    const t = o.intro < 1 ? Math.min(1, Math.max(0, o.intro * legs - n)) : Math.min(1, Math.max(0, q - s.i + 1)); // 走了多少
    const rest = o.intro < 1 ? 0 : 0.32 + 0.68 * on, past = t > 0 && t < 1 ? walk(pts, t) : t ? pts : [];
    if (leg.indoor) {
      const line = (/** @type {Point[]} */ part, /** @type {number} */ alpha) => {
        g.globalAlpha = alpha;
        g.strokeStyle = o.card; g.lineWidth = 7.5 - 2 * thin; trace(part);
        g.strokeStyle = ink; g.lineWidth = 4.5 - 2 * thin; trace(part);
      };
      if (t < 1 && rest) line(pts, rest);
      if (t > 0) line(past, 1);
    } else {
      const total = pts.slice(1).reduce((a, v, i) => a + Math.hypot(v.x - pts[i].x, v.y - pts[i].y), 0);
      o.dots.forEach(([gap, a], k) => {
        const all = beads(pts, gap, taken[k], o.view), fill = (/** @type {Point[]} */ list, /** @type {number} */ alpha) => {
          g.globalAlpha = alpha * a; g.fillStyle = ink; g.beginPath();
          for (const v of list) { g.moveTo(v.x + 2.5 - thin, v.y); g.arc(v.x, v.y, 2.5 - thin, 0, 7); }
          g.fill();
        };
        if (t < 1 && rest) fill(all.filter((v) => v.d > t * total), rest);
        if (t > 0) fill(all.filter((v) => v.d <= t * total), 1);
      });
    }
    if (t > 0 && t < 1) dot = { at: past[past.length - 1], ink, a: Math.min(1, 8 * t, 8 * (1 - t)) };
    n++;
  }
  if (dot) {
    g.globalAlpha = dot.a;
    g.beginPath(); g.arc(dot.at.x, dot.at.y, 7.5, 0, 7); g.fillStyle = '#fff'; g.fill();
    g.beginPath(); g.arc(dot.at.x, dot.at.y, 5, 0, 7); g.fillStyle = dot.ink; g.fill();
  }
  g.globalAlpha = 1;
}

/**
 * @param {HTMLElement} el
 * @param {import('./data.js').Trip} trip
 * @param {{
 *   pick: (i: number) => void, option: (i: number, k: number) => void, empty: () => void, credit: (names: string[][]) => void,
 *   inset: (high: boolean) => {top: number, bottom: number, left: number}, tone: (card: number) => string | undefined,
 *   sweep: (tone: string, s: {to: string, side: number, e: number} | null) => void,
 * }} on inset：地图四周被挡住多少，high 是卡片拉起时；tone：第几张卡是什么天色；sweep：天色刷到哪了，让页面其他地方跟上
 */
export function createMap(el, trip, on) {
  const { stops } = trip, calm = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => calm.matches || !config.fly;
  let tone = on.tone(0) ?? 'day'; // 底图现在的天色
  /** @type {any} */
  let map = null; // 底图来之前是空的，路线和点照样能看能滑

  // ── 盖在底图上的一层：路线画布、图标点、视线标签。位置全由自己的镜头算，和底图同一帧更新 ──
  const over = document.createElement('div'), canvas = document.createElement('canvas');
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  over.className = 'over';
  over.append(canvas);
  el.append(over);
  on.credit(ground.credits);
  /** @type {Record<string, {lamp: string, sky: string, card: string}>} */
  const inks = {};
  /** 这档天色里，线用什么颜色。从 CSS 令牌里读，读一次就记住。 @param {string} name */
  const ink = (name) => {
    if (inks[name]) return inks[name];
    const probe = document.createElement('i');
    probe.className = 'probe'; probe.dataset.light = name;
    over.append(probe);
    const { color, outlineColor, backgroundColor } = getComputedStyle(probe);
    probe.remove();
    return (inks[name] = { lamp: color, sky: outlineColor, card: backgroundColor });
  };
  /** @type {{at: number[], el: HTMLElement}[]} */
  const placed = [];
  /** @param {number[]} at @param {HTMLElement} node */
  const place = (at, node) => { over.append(node); placed.push({ at, el: node }); return node; };
  /** @param {import('./data.js').Place} spot @param {string} cls @param {() => void} tap */
  const pin = (spot, cls, tap) => {
    const hit = document.createElement('button'), dot = document.createElement('span'), face = document.createElement('span');
    hit.className = `pin-hit ${cls}`; hit.title = spot.name; hit.setAttribute('aria-label', spot.name);
    dot.className = 'pin'; dot.append(icon(spot.icon));
    face.className = 'face';
    if (spot.photo) face.style.setProperty('--photo', `url("${new URL(spot.photo, document.baseURI)}")`);
    else face.append(icon(spot.icon));
    hit.append(dot, face);
    hit.addEventListener('click', (e) => { e.stopPropagation(); tap(); });
    return place(spot.at, hit);
  };
  const sights = stops.map((s) => s.look.map((l) => {
    const tag = document.createElement('span');
    tag.className = 'sight';
    tag.append(icon('view'), l.name);
    return place(l.at, tag);
  }));
  const options = stops.map((s) => s.options.map((o, k) => pin(o, 'opt', () => on.option(s.i, k))));
  const pins = stops.map((s) => pin(s, '', () => on.pick(s.i)));

  // ── 镜头 ──
  /** @type {Camera} */
  let cam = { ...mercator(stops[0].at), zoom: 13 };
  const box = { w: el.clientWidth, h: el.clientHeight }, view = () => Math.max(box.w, box.h);
  /** 把这些点放进没被挡住的那块地图。 @param {number[][]} points @param {boolean} high 卡片拉起时 @param {number} [most] 最多放大到多少 @param {number} [drop] 往下让多少 @returns {Camera} */
  function fit(points, high, most = CLOSE, drop = 0) {
    const inset = on.inset(high), top = inset.top + drop, { bottom, left } = inset, { w, h } = box, pts = points.map(ground.at);
    const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x)), y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
    const zoom = Math.min(most, Math.log2(Math.max(60, w - left - 116) / 512 / Math.max(1e-9, x1 - x0)), Math.log2(Math.max(60, h - top - bottom - (high ? 72 : 84)) / 512 / Math.max(1e-9, y1 - y0)));
    const c = { x: (x0 + x1) / 2 - left / 2 / world(zoom), y: (y0 + y1) / 2 + (bottom - top) / 2 / world(zoom), zoom };
    // 拉起后地图矮，四角的点可能钻到返回和菜单按钮底下：碰上了就整体往下挪一点
    const under = high && !drop && pts.some((p) => Math.abs(p.x - c.x) * world(zoom) > w / 2 - 92 && (p.y - c.y) * world(zoom) + h / 2 < 74);
    return under ? fit(points, high, most, 34) : c;
  }
  const everything = () => stops.flatMap((s) => [s.at, ...(s.leg?.path ?? [])]);
  /** 正在看的备选地点。 */
  const alt = { i: -1, k: -1 };
  /** 每张卡的镜头：cams 是卡片收着时，tops 是拉起时。 @type {Camera[]} */
  let cams = [];
  /** @type {Camera[]} */
  let tops = [];
  const aim = () => {
    const plain = stops.map((s) => [s.at, ...(s.leg?.path ?? []), ...s.look.map((l) => l.at)]), scenes = plain.map((pts, i) => (i === alt.i ? [stops[i].at, stops[i].options[alt.k].at] : pts));
    // 路段有长有短，各取各的缩放，滑一张卡地图就推近拉远一次。所以大家用同一个缩放，只有放不下的才拉远
    [cams, tops] = [false, true].map((high) => {
      const wide = fit(everything(), high), each = plain.map((pts) => fit(pts, high).zoom).sort((a, b) => a - b), most = Math.max(wide.zoom, each[(each.length - 1) >> 1] - 0.3);
      return [wide, ...scenes.map((pts) => fit(pts, high, most))];
    });
  };
  /** @param {number} p @param {number} k @returns {Camera} */
  function cameraAt(p, k) {
    const i = Math.min(Math.floor(p), cams.length - 1);
    const along = (/** @type {Camera[]} */ list) => (list[i + 1] && p > i ? flight(list[i], list[i + 1], view()).at(p - i) : list[i]);
    const low = along(cams);
    if (!k) return low;
    const high = along(tops);
    return { x: low.x + (high.x - low.x) * k, y: low.y + (high.y - low.y) * k, zoom: low.zoom + (high.zoom - low.zoom) * k };
  }

  const state = { p: 0, k: 0, intro: 1 };
  let ours = false;
  /** 底图和上面那层在同一帧里一起动，不会错开。 @param {Camera} c */
  function put(c) {
    const moved = c.x !== cam.x || c.y !== cam.y || c.zoom !== cam.zoom;
    cam = c;
    if (map) {
      ours = true;
      if (moved) map.jumpTo({ center: lngLat(c), zoom: c.zoom }); // 没变就别摆：jumpTo 会打断手指正在拖的地图
      map.redraw();
      ours = false;
    }
    chase();
    paint();
  }
  /** 上面那张跟着底图走。 */
  const chase = () => { if (brush && twin?.style) { twin.jumpTo({ center: lngLat(cam), zoom: cam.zoom }); twin.redraw(); } };

  // ── 天色：两站不同时，另一站的颜色跟着手指横着刷过来 ──
  const veil = curtain();
  /** 叠在上面的那张地图，颜色是另一站的。平时藏着；只在刷的时候才画。 @type {any} */
  let twin = null;
  let twinTone = '', idle = 0;
  /** 正在刷：刷成什么天色、露出哪一边、交界在哪。 @type {{to: string, side: number, e: number} | null} */
  let brush = null;
  /** 跳到远处时没有手指可跟，按时间刷：从 k0 刷到 k1（1 是刷满，0 是退回去）。wait：上面那张还没换好色，换好了再开始计时。 @type {{to: string, side: number, since: number, ms: number, k0: number, k1: number, wait: boolean} | null} */
  let wipe = null;
  /** 刷到几成了。 @param {number} now */
  const swept = (now) => (wipe ? wipe.k0 + (wipe.k1 - wipe.k0) * (1 - (1 - Math.min(1, (now - wipe.since) / wipe.ms)) ** 2.2) : 0);
  /** 给一张地图换天色。 @param {any} m @param {string} name */
  const dye = (m, name) => {
    if (!m?.style) return; // 显卡资源被系统收走时，样式暂时是空的
    const t = TONES[name];
    if (m.getLayer('raster')) { for (const [id, prop, value] of rasterPaints(name)) m.setPaintProperty(id, prop, value); return; }
    for (const [id, prop, value] of paints(t)) if (m.getLayer(id)) m.setPaintProperty(id, prop, value);
    for (const l of m.getStyle()?.layers ?? []) if (l.type === 'symbol') { m.setPaintProperty(l.id, 'text-color', l.id === 'place-soft' ? t.soft : t.text); m.setPaintProperty(l.id, 'text-halo-color', t.halo); }
  };
  const ready = () => !!twin?.style && !still(); // 缺几块瓦片不要紧，先露底色
  /** 底图换成这个天色。刚刷完的话，上面那层正好整个盖着，看不出换；没刷过就淡入一下。 @param {string} name */
  const turn = (name) => {
    if (tone === name) return;
    if (!brush) map?.getCanvas().animate([{ opacity: 0.2 }, { opacity: 1 }], FADE);
    dye(map, (tone = name));
  };
  /** 算这一帧天色刷到哪。 @param {number} p @param {number} now */
  function shade(p, now) {
    const at = Math.round(p);
    /** @type {typeof brush} */
    let next = null;
    if (wipe) {
      if (wipe.wait) { wipe.since = now; wipe.wait = twinTone !== wipe.to; }
      const k = swept(now), done = now - wipe.since >= wipe.ms, goal = wipe.k1 ? wipe.to : tone;
      const same = [Math.floor(p + 0.01), Math.ceil(p - 0.01)].every((n) => (on.tone(n) ?? goal) === goal); // 又往隔壁滑，只要天色一样就接着刷
      if (!done && same) next = { to: wipe.to, side: wipe.side, e: edge(wipe.side > 0 ? k : 1 - k, box.w) };
      else {
        if (!done) brush = null; // 滑向别的天色：不刷了，按刷过的多少算，淡入一下
        if (done ? wipe.k1 : k > 0.5) turn(wipe.to);
        wipe = null;
      }
    }
    if (!wipe) {
      const rest = Math.abs(p - at) < 0.01, i = rest ? at : Math.floor(p), a = on.tone(i) ?? tone, b = rest ? a : on.tone(i + 1) ?? a;
      if (a === b) turn(a);
      else {
        if (tone !== a && tone !== b) turn(on.tone(at) ?? a); // 没停稳就连着滑过了好几站
        const t = tone === a ? p - i : 1 - p + i; // 这一刷走了多少。刚起步才开始刷，不半路冒出来
        if (twin && (brush || (ready() && t < 0.35))) next = { to: tone === a ? b : a, side: tone === a ? 1 : -1, e: edge(p - i, box.w) };
      }
    }
    if (next && next.to !== twinTone) dye(twin, (twinTone = next.to));
    brush = next;
    veil.draw(next?.e ?? 0, next?.side ?? 0, box.w);
    on.sweep(tone, next);
  }
  /** 停下来以后，让藏着的那张先换好邻站的天色、载好附近的瓦片，刷的时候就不用等。 */
  const prepare = () => {
    if (!twin?.style || brush) return;
    const i = Math.round(state.p), next = [on.tone(i + 1), on.tone(i - 1)].find((t) => t && t !== tone);
    if (!next) return;
    if (next !== twinTone) dye(twin, (twinTone = next));
    twin.jumpTo({ center: lngLat(cam), zoom: cam.zoom });
  };

  /** 户外圆点：停在哪一站都是同样疏密。圆点钉在地面上，不会沿着线乱跑；两站缩放不同，就在半路换一套，交叉淡化。 */
  const dots = () => {
    const i = Math.min(Math.floor(state.p), cams.length - 1), a = cams[i].zoom, b = (cams[i + 1] ?? cams[i]).zoom;
    const t = Math.min(1, Math.max(0, (state.p - i - 0.3) / 0.4)), w = a === b ? 0 : t * t * (3 - 2 * t);
    return [[a, 1 - w], [b, w]].filter((d) => d[1] > 0).map(([zoom, alpha]) => { const off = cam.zoom - zoom; return [9.5 * 2 ** (off - Math.round(off)), alpha]; });
  };
  function paint() {
    const { w, h } = box, dpr = Math.min(3, devicePixelRatio || 1), S = world(cam.zoom);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const px = (/** @type {number[]} */ at) => { const m = ground.at(at); return { x: (m.x - cam.x) * S + w / 2, y: (m.y - cam.y) * S + h / 2 }; };
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const c = ink(tone), to = brush ? ink(brush.to) : c, [l, r] = brush && brush.side < 0 ? [to, c] : [c, to];
    /** 刷的时候，线的颜色在交界处慢慢过渡，和底图一样软。 @param {'lamp' | 'sky' | 'card'} k */
    const wash = (k) => {
      if (!brush) return c[k];
      const s = g.createLinearGradient(brush.e - SOFT / 2, 0, brush.e + SOFT / 2, 0);
      s.addColorStop(0, l[k]); s.addColorStop(1, r[k]);
      return s;
    };
    paintRoute(g, stops, px, { view: box, dots: dots(), p: state.p, intro: state.intro, beam: brush && (brush.side > 0) === (brush.e < w / 2) ? to.lamp : c.lamp, lamp: wash('lamp'), sky: wash('sky'), card: wash('card') });
    for (const m of placed) { const q = px(m.at); m.el.style.transform = `translate(${q.x}px, ${q.y}px)`; }
  }
  /** 跳转：从此刻看到的画面飞过去。飞到一半改主意，就从半路接着飞。 @type {{from: Camera, since: number, ms: number} | null} */
  let trek = null;
  /** free：用户自己动过地图，在下一次滑卡或上拉之前，镜头归用户。grip：手指正按着地图，这时再摆镜头会打断手势。 */
  let free = false, grip = false, begun = false;
  /** 把镜头放到进度 p、拉起程度 k。返回 true 表示还没停稳，下一帧接着来。 @param {number} p @param {number} k @param {number} now @param {boolean} jump */
  function follow(p, k, now, jump) {
    const moving = p !== state.p || k !== state.k;
    if (!jump && ((grip && config.fly) || (free && !moving))) { // 镜头归用户，但没刷完的天色要刷完
      free = true;
      state.p = p; state.k = k;
      if (!moving && !wipe && !brush) return false;
      shade(p, now);
      if (!brush) map?.redraw(); // 刚刷完：底图要在收幕布的同一帧换好颜色，不然会闪一下旧的
      chase();
      paint();
      return !!wipe;
    }
    const goal = cameraAt(p, k);
    // 关掉 fly-to：直接换到新地方，淡入一下
    if (begun && !config.fly && (jump || p !== state.p || k !== state.k)) (map?.getCanvasContainer() ?? over).animate([{ opacity: 0 }, { opacity: 1 }], FADE);
    if (begun && (jump || free)) trek = still() ? null : { from: cam, since: now, ms: Math.min(1200, Math.max(420, flight(cam, goal, view()).length * 800)) };
    const to = on.tone(Math.round(p));
    if (begun && jump) {
      const base = { since: now, ms: trek?.ms ?? 500 };
      if (wipe && (to === wipe.to || to === tone)) wipe = { ...wipe, ...base, k0: swept(now), k1: to === wipe.to ? 1 : 0 }; // 刷到一半改主意：颜色一样就接着刷，要回去就掉头
      else {
        if (brush && (brush.side > 0) === (brush.e < box.w / 2)) turn(brush.to); // 已经刷过半屏的，就从那个颜色开始
        wipe = to && to !== tone && ready() ? { ...base, to, side: p >= state.p ? 1 : -1, k0: 0, k1: 1, wait: true } : null;
      }
    }
    begun = true;
    free = false;
    let c = goal;
    if (trek) {
      const t = (now - trek.since) / trek.ms;
      if (t >= 1) trek = null;
      else c = flight(trek.from, goal, view()).at(1 - (1 - t) ** 2.2);
    }
    state.p = p; state.k = k;
    over.classList.toggle('tight', c.zoom < cams[0].zoom - 0.3);
    shade(p, now);
    put(c);
    clearTimeout(idle);
    if (!trek && !wipe) idle = setTimeout(prepare, 350);
    return !!trek || !!wipe;
  }
  let tap = 0, down = 0, twice = false; // 双击是放大：单击等 360 毫秒才算数，期间再碰一下就作废，第二下也不算单击
  // 手指一碰到地图，镜头就停在原处，后面怎么拖怎么捏都听用户的
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { grip = false; }, { capture: true });
  el.addEventListener('pointerdown', (e) => { grip = true; clearTimeout(tap); twice = e.timeStamp - down < 360; down = e.timeStamp; if (trek) { trek = null; free = true; } }, { passive: true, capture: true });
  const single = () => { if (!twice) tap = setTimeout(() => { tap = setTimeout(on.empty, 40); }, 320); }; // 分两段等：页面刚卡过一下的话，让排着队的第二下先进来
  el.addEventListener('click', () => { if (!map) single(); }); // 底图没来或起不来时，点空白处也管用
  // ── 底图：先有底色，样式到了再换上 ──
  const recolor = () => dye(map, tone);
  /** 连不上，或者连上了但瓦片一直不来：换成高德的图片瓦片。 @param {any} why */
  const backup = (why) => {
    console.warn('矢量底图用不了，改用高德', why);
    if (trip.world) return;
    Object.assign(ground, { at: shifted, credits: [['© 高德地图']], raster: true });
    on.credit(ground.credits);
    map.setStyle(RASTER);
    map.once('styledata', recolor);
    aim(); put(cameraAt(state.p, state.k));
  };
  /** 邻站天色不全一样，才需要第二张。它只在刷的时候露一下，清晰度两倍就够。 @param {any} ml */
  const pair = async (ml) => {
    if (twin || !config.sweep || still() || new Set([0, ...stops.map((s) => s.i + 1)].map(on.tone)).size < 2) return;
    const m = new ml.Map({
      container: veil.hold, style: ground.raster ? RASTER : await vectorStyle(TONES[tone], labels(trip)), center: lngLat(cam), zoom: cam.zoom, minZoom: 0, maxZoom: 19,
      interactive: false, attributionControl: false, trackResize: false, fadeDuration: 200, pixelRatio: Math.min(2, devicePixelRatio || 1), localIdeographFontFamily: FONTS, // 淡入时长不能设 0：设了 0，每一帧都会把标注全部重排
    });
    blank(m);
    const adopt = () => { m.resize(); twin = m; twinTone = ''; prepare(); };
    m.once('idle', adopt);
    // 显卡资源被系统收走时先不刷，停稳再换色；还回来了再接着用
    m.on('webglcontextlost', () => {
      twin = brush = wipe = null;
      veil.draw(0, 0, box.w);
      turn(on.tone(Math.round(state.p)) ?? tone);
      on.sweep(tone, null);
      paint();
    });
    m.on('webglcontextrestored', () => m.once('idle', adopt));
  };
  (async () => {
    const ml = await maplibre();
    map = new ml.Map({
      container: el, center: lngLat(cam), zoom: cam.zoom, minZoom: 0, maxZoom: 19, attributionControl: false, trackResize: false, localIdeographFontFamily: FONTS,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, maxPitch: 0, keyboard: false, fadeDuration: 200,
      style: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': TONES[tone].bg } }] },
    });
    map.touchZoomRotate.disableRotation();
    blank(map);
    map.getCanvasContainer().append(veil.out, over);
    map.on('move', () => {
      if (ours) return;
      const c = map.getCenter();
      cam = { ...mercator([c.lat, c.lng]), zoom: map.getZoom() };
      trek = null; free = true;
      chase();
      paint();
    });
    map.on('click', single);
    map.on('webglcontextrestored', () => map.once('styledata', recolor)); // 切回前台时重画，颜色按现在的来
    if (!trip.world) {
      backup('国内默认高德');
      setTimeout(() => pair(ml).catch(console.warn), 500);
    } else {
      try {
        map.setStyle(await vectorStyle(TONES[tone], labels(trip)), { diff: false });
        map.once('styledata', recolor);
        let waited = 0; // 页面在后台时不算
        const watch = setInterval(() => {
          const come = !!map.style && map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' }).length > 0;
          if (come || (!document.hidden && ++waited > 10)) clearInterval(watch);
          if (!come && waited > 10) backup('瓦片没来');
          if (come || waited > 10) setTimeout(() => pair(ml).catch(console.warn), 500);
        }, 1000);
      } catch (e) { backup(e); pair(ml).catch(console.warn); }
    }
  })().catch((e) => {
    console.warn('没有底图，只显示路线', e);
    if (!map) for (const x of el.querySelectorAll('.maplibregl-canvas-container, .maplibregl-control-container')) x.remove(); // 不留空画布挡着图钉
  });

  aim();
  let shown = -1;
  /** 点亮正在看的那个点。 */
  const glow = () => {
    pins.forEach((p, k) => { p.classList.toggle('on', k === shown && k !== alt.i); p.classList.toggle('far', shown >= 0 && k !== shown); });
    sights.forEach((list, k) => list.forEach((s) => s.classList.toggle('on', k === shown)));
    options.forEach((list, k) => list.forEach((o, n) => { o.classList.toggle('show', k === shown); o.classList.toggle('on', k === alt.i && n === alt.k); }));
  };
  return {
    follow,
    /** 视口变了，重新算每一站的取景。 */
    resize() { box.w = el.clientWidth; box.h = el.clientHeight; map?.resize(); twin?.resize(); aim(); trek = null; wipe = null; free = false; begun = false; },
    /** 标出第 i 站；-1 是封面。 @param {number} i */
    mark(i) { shown = i; glow(); },
    /** 改看第 i 站的第 k 个备选地点；k 为 -1 时回到站点本身。 @param {number} i @param {number} k */
    option(i, k) { alt.i = k < 0 ? -1 : i; alt.k = k; glow(); aim(); },
    /** 开场：路线从头走一遍，点依次落下。 @param {number} ms */
    play(ms) {
      if (calm.matches) return;
      const ease = (/** @type {number} */ t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
      const legs = Math.max(1, stops.filter((s) => s.leg).length);
      let n = 0;
      stops.forEach((s, i) => {
        if (s.leg) n++;
        let t = 0;
        while (t < 1 && ease(t) < n / legs - 0.001) t += 0.02;
        pins[i].style.setProperty('--d', `${Math.round(t * ms)}ms`);
        pins[i].classList.add('drop');
      });
      const t0 = performance.now();
      state.intro = 0;
      const loop = () => {
        if (state.intro >= 1) return;
        const t = Math.min(1, (performance.now() - t0) / ms);
        state.intro = state.p > 0.02 ? 1 : ease(t); // 一滑动就让位
        paint();
        if (state.intro < 1) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    },
  };
}

/** 导出用的全程地图：另开一张看不见的地图，画好底图、路线和点。返回图片和底图的署名。 @param {import('./data.js').Trip} trip */
export async function snapshot(trip, w = 432, h = 344, ratio = 3) { // 按长图里的大小画，字才和屏幕上一样大
  const { stops } = trip, box = document.createElement('div');
  box.style.cssText = `position:fixed;left:-9999px;top:0;width:${w}px;height:${h}px`;
  document.body.append(box);
  const { at, credits, raster } = ground, pts = stops.flatMap((s) => [s.at, ...(s.leg?.path ?? [])]).map(at);
  const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x)), y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
  const zoom = Math.min(CLOSE, Math.log2((w - 72) / 512 / Math.max(1e-9, x1 - x0)), Math.log2((h - 104) / 512 / Math.max(1e-9, y1 - y0))), mid = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 - 14 / world(zoom) }; // 顶上多留一点，长图里天光轴会盖住一条
  /** @type {any} */
  let map = null;
  try {
    const ml = await maplibre();
    map = new ml.Map({
      container: box, style: raster ? RASTER : await vectorStyle(TONES.day, labels(trip)), center: lngLat(mid), zoom, interactive: false, attributionControl: false, pixelRatio: ratio, fadeDuration: 0,
      localIdeographFontFamily: FONTS, canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
    });
    blank(map);
    await Promise.race([map.once('idle'), new Promise((_, no) => { setTimeout(() => no(new Error('底图超时')), 15000); })]);
    const out = document.createElement('canvas'), g = /** @type {CanvasRenderingContext2D} */ (out.getContext('2d'));
    out.width = w * ratio; out.height = h * ratio;
    g.scale(ratio, ratio);
    g.drawImage(map.getCanvas(), 0, 0, w, h);
    const px = (/** @type {number[]} */ p) => { const m = at(p); return { x: (m.x - mid.x) * world(zoom) + w / 2, y: (m.y - mid.y) * world(zoom) + h / 2 }; };
    paintRoute(g, stops, px, { view: { w, h }, dots: [[9.5, 1]], p: 0, intro: 1, beam: '#cb7618', lamp: '#cb7618', sky: '#2b74c4', card: '#fff' });
    for (const s of stops) {
      const q = px(s.at), pic = icon(s.icon), img = new Image();
      pic.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      for (const [k, v] of Object.entries({ width: '64', height: '64', fill: 'none', stroke: '#101821', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) pic.setAttribute(k, v);
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(pic))}`;
      await img.decode();
      g.save(); g.shadowColor = 'rgba(16, 24, 33, .3)'; g.shadowBlur = 8; g.shadowOffsetY = 2;
      g.beginPath(); g.arc(q.x, q.y, 12, 0, 7); g.fillStyle = '#fff'; g.fill(); g.restore();
      g.drawImage(img, q.x - 7, q.y - 7, 14, 14);
    }
    return { src: out.toDataURL('image/jpeg', 0.92), credit: credits.map((c) => c[0]).join(' ') };
  } finally { map?.remove(); box.remove(); }
}
