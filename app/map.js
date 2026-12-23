// @ts-check
// 地图。镜头、路线、行走的小圆点都是同一个进度 p 的函数：0 是封面，1 是第一站，1.5 是走在第一站去第二站的路上。
// 抽屉拉起的程度 k（0–1）再把镜头推到露出来的那一条里。
import { config } from './config.js';
import { icon } from './icons.js';
import { altitude, light } from './sun.js';

const L = /** @type {any} */ (globalThis).L;
const LABELS_FROM = 15;   // 比这更远就不叠标注
const NAMES = 0.62;       // 路名、地铁口和店名压淡一点，不和路线抢
const CLOSE = 17.3;       // 看单个站点时最多放大到这里
const EDGE = 110;         // 夜色边缘有多软，像素

/** @typedef {{x: number, y: number, zoom: number}} Camera x、y 是墨卡托坐标 */

/** 底图分两层：不带字的底，和单独一层标注。默认高德；region 为 world 时用 OpenStreetMap 数据。 @param {boolean} world */
function tiles(world) {
  const [clean, names, sub, credit] = world
    ? ['https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png', 'https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png', 'abcd', '© OpenStreetMap © CARTO']
    : [`https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scl=${L.Browser.retina ? 2 : 1}&style=8&ltype=3&x={x}&y={y}&z={z}`, 'https://webst0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scl=1&style=8&ltype=4&x={x}&y={y}&z={z}', '1234', '© 高德地图'];
  return [
    L.tileLayer(clean, { subdomains: sub, maxNativeZoom: 18, maxZoom: 20, attribution: credit }),
    L.tileLayer(names, { subdomains: sub, minZoom: LABELS_FROM, maxNativeZoom: 18, maxZoom: 20, pane: 'names' }),
  ];
}

/**
 * 从 a 飞到 b：先拉远、平移、再推近（van Wijk & Nuij 曲线，和 Leaflet flyTo、路书用的是同一条）。
 * 返回走到 t（0–1）时的镜头，以及这段路的长度，用来定飞行时间。
 * @param {Camera} a @param {Camera} b @param {number} view 视口边长
 */
function flight(a, b, view) {
  const k = 2 ** a.zoom, u1 = Math.max(0.5, Math.hypot(b.x - a.x, b.y - a.y) * k);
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

/** 折线上走了 t（0–1）的位置，以及走过的部分。 @param {{x: number, y: number}[]} pts @param {number} t */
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

/** @template T @param {T[]} list @returns {T} */
const tip = (list) => list[list.length - 1];

/**
 * @param {HTMLElement} el
 * @param {import('./data.js').Trip} trip
 * @param {{pick: (i: number) => void, option: (i: number, k: number) => void, empty: () => void, inset: () => {top: number, bottom: number, left: number, strip: number}}} on
 */
export function createMap(el, trip, on) {
  const { stops } = trip, calm = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => calm.matches || !config.fly;
  const everything = stops.flatMap((s) => [s.at, ...(s.leg?.path ?? [])]);
  const map = L.map(el, { zoomControl: false, attributionControl: false, zoomSnap: 0, maxZoom: 20 });
  map.fitBounds(everything);
  L.control.attribution({ prefix: false, position: 'topright' }).addTo(map);
  // 夜色：三层幕布，反色、拉开明暗、垫底色，盖到哪，哪里就入夜。高德没有公开的夜间瓦片，所以用白天的瓦片现调
  // 最底下垫一层地面色：瓦片还没到的地方，白天是地面，夜里也跟着变暗，不会露白
  const floor = L.DomUtil.create('div', 'floor', map.createPane('floor'));
  const names = map.createPane('names');
  const shades = ['shade', 'gain', 'tint'].map((name) => L.DomUtil.create('div', 'shade', map.createPane(name)));
  const layers = tiles(trip.world);
  layers.forEach((t) => t.addTo(map));

  // ── 图标点 ──
  /** @param {import('./data.js').Place} place @param {string} cls */
  const pin = (place, cls) => {
    const dot = document.createElement('span');
    dot.className = 'pin';
    dot.append(icon(place.icon));
    const face = document.createElement('span');
    face.className = 'face';
    if (place.photo) face.style.setProperty('--photo', `url("${new URL(place.photo, document.baseURI)}")`);
    else face.append(icon(place.icon));
    const both = document.createElement('div');
    both.append(dot, face);
    return L.marker(place.at, { icon: L.divIcon({ className: `pin-hit ${cls}`, html: both, iconSize: [44, 44] }), title: place.name, alt: place.name }).addTo(map);
  };
  const pins = stops.map((s) => pin(s, '').on('click', () => on.pick(s.i)).getElement());
  const options = stops.map((s) => s.options.map((o, k) => pin(o, 'opt').on('click', () => on.option(s.i, k)).getElement()));
  const sights = stops.map((s) => s.look.map((l) => {
    const tag = document.createElement('span');
    tag.className = 'sight';
    tag.append(icon('view'), l.name);
    L.marker(l.at, { interactive: false, keyboard: false, icon: L.divIcon({ className: '', html: tag, iconSize: [0, 0] }) }).addTo(map);
    return tag;
  }));
  // 双击是放大，等一下再判断是不是单击
  let tap = 0;
  map.on('click', () => { clearTimeout(tap); tap = setTimeout(on.empty, 260); });
  map.on('dblclick', () => clearTimeout(tap));

  // ── 镜头 ──
  /** 把这些点放进没被挡住的那块地图。 @param {number[][]} points @returns {Camera} */
  function fit(points) {
    const { top, bottom, left } = on.inset(), box = L.latLngBounds(points);
    const zoom = Math.min(map.getBoundsZoom(box, false, L.point(left + 116, top + bottom + 76)), CLOSE), k = 2 ** zoom;
    const c = map.project(box.getCenter(), zoom).add([-left / 2, (bottom - top) / 2]);
    return { x: c.x / k, y: c.y / k, zoom };
  }
  /** 抽屉拉起后只剩顶上一条：点放在正中。 @param {number[]} at @param {number} zoom @returns {Camera} */
  function peekAt(at, zoom) {
    const k = 2 ** zoom, c = map.project(at, zoom).add([0, map.getSize().y / 2 - on.inset().strip]);
    return { x: c.x / k, y: c.y / k, zoom };
  }
  /** 正在看的备选地点。 */
  const alt = { i: -1, k: -1 };
  const nights = [0, ...stops.map((s) => (['dusk', 'night'].includes(light(altitude((s.t0 + s.t1) / 2, s.at))) ? 1 : 0))];
  /** @type {Camera[]} */
  let cams = [];
  /** @type {Camera[]} */
  let tops = [];
  const aim = () => {
    const other = (/** @type {import('./data.js').Stop} */ s) => (s.i === alt.i ? s.options[alt.k] : null);
    cams = [fit(everything), ...stops.map((s) => { const o = other(s); return fit(o ? [s.at, o.at] : [s.at, ...(s.leg?.path ?? []), ...s.look.map((l) => l.at)]); })];
    tops = [peekAt(L.latLngBounds(everything).getCenter(), cams[0].zoom), ...stops.map((s, i) => peekAt((other(s) ?? s).at, other(s) ? 16.6 : Math.max(16.6, cams[i + 1].zoom)))];
  };
  aim();

  const view = () => Math.max(map.getSize().x, map.getSize().y);
  /** @param {number} p @param {number} k @returns {Camera} */
  function cameraAt(p, k) {
    const i = Math.min(Math.floor(p), cams.length - 1);
    const along = (/** @type {Camera[]} */ list) => (list[i + 1] && p > i ? flight(list[i], list[i + 1], view()).at(p - i) : list[i]);
    const low = along(cams);
    if (!k) return low;
    const high = along(tops);
    return { x: low.x + (high.x - low.x) * k, y: low.y + (high.y - low.y) * k, zoom: low.zoom + (high.zoom - low.zoom) * k };
  }
  const here = () => { const zoom = map.getZoom(), c = map.project(map.getCenter(), zoom), k = 2 ** zoom; return { x: c.x / k, y: c.y / k, zoom }; };

  /** 跳转：从此刻看到的画面飞过去。飞到一半改主意，就从半路接着飞。 @type {{from: Camera, night: number, since: number, ms: number} | null} */
  let trek = null;
  let night = 0; // 夜色盖住了多少
  /** @type {Camera | null} */
  let last = null;
  let moving = false, idle = 0, flip = 0;
  /** @param {Camera} c @param {any} [data] */
  const put = (c, data) => map._move(map.unproject(L.point(c.x, c.y).multiplyBy(2 ** c.zoom), c.zoom), c.zoom + (flip ^= 1) * 1e-7, data);
  function settle() {
    clearTimeout(idle);
    if (!moving) return;
    moving = false;
    if (last) put(last);
    map._moveEnd(true);
  }

  const state = { at: 0, p: 0, k: 0 };
  /** 用户自己动过地图：在下一次滑卡或上拉之前，镜头归用户。 */
  let free = false;
  /** 把镜头放到进度 p、拉起程度 k。返回 true 表示还没停稳，下一帧接着来。 @param {number} p @param {number} k @param {number} now @param {boolean} jump */
  function follow(p, k, now, jump) {
    if (free && !jump && p === state.p && k === state.k) return false;
    const goal = cameraAt(p, k), cur = moving ? last : here();
    if (last && cur && (jump || free)) trek = still() ? null : { from: cur, night, since: now, ms: Math.min(1200, Math.max(420, flight(cur, goal, view()).length * 800)) };
    free = false;
    const i = Math.min(Math.floor(p), nights.length - 1);
    let c = goal;
    night = nights[i] + ((nights[i + 1] ?? nights[i]) - nights[i]) * (p - i);
    if (trek) {
      const t = (now - trek.since) / trek.ms, e = 1 - (1 - t) ** 2.2;
      if (t >= 1) trek = null;
      else { c = flight(trek.from, goal, view()).at(e); night = trek.night + (night - trek.night) * e; }
    }
    if (!moving) { moving = true; map._stop(); map._moveStart(true, true); }
    state.p = p; state.k = k;
    last = c;
    put(c, { flyTo: true });
    if (now - state.at > 90) { state.at = now; map.fire('moveend'); } // 一直在动时也补瓦片
    clearTimeout(idle);
    idle = setTimeout(settle, 120);
    return !!trek;
  }
  // 手指一碰到地图，飞行就停在原处，后面怎么拖怎么捏都听用户的
  el.addEventListener('pointerdown', () => { if (trek || moving) { trek = null; settle(); free = true; } }, { passive: true, capture: true });
  map.on('dragstart zoomstart', () => { if (!moving) { trek = null; free = true; } });

  // ── 路线画在画布上：线宽不随缩放变形，走到哪亮到哪 ──
  const canvas = /** @type {HTMLCanvasElement} */ (L.DomUtil.create('canvas', 'leaflet-zoom-animated route', map.getPane('overlayPane')));
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const probe = L.DomUtil.create('i', 'probe', el); // 借 CSS 过渡让线的颜色跟着天色变
  let intro = 1;
  /** @param {{x: number, y: number}[]} pts */
  const trace = (pts) => { g.beginPath(); pts.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y))); g.stroke(); };
  function draw() {
    const { x: w, y: h } = map.getSize(), dpr = Math.min(3, devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    }
    const origin = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setTransform(canvas, origin, 1);
    floor.style.width = `${w}px`; floor.style.height = `${h}px`;
    L.DomUtil.setPosition(floor, origin);
    // 看全程时不带字；离开封面，或者自己放大了，字才出来
    names.style.opacity = String(NAMES * Math.min(1, Math.max(state.p, (map.getZoom() - 16.4) / 0.8, 0)));
    for (const s of shades) {
      s.style.display = night ? '' : 'none'; // 白天不占绘制
      s.style.width = `${w + EDGE + 20}px`; s.style.height = `${h}px`;
      L.DomUtil.setPosition(s, origin.add([(1 - night) * (w + 20) - night * EDGE, 0]));
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const css = getComputedStyle(probe), lamp = css.color, sky = css.outlineColor, card = css.backgroundColor;
    const px = (/** @type {number[]} */ ll) => map.latLngToContainerPoint(ll);
    const q = state.p - 1, on = Math.max(0, 1 - state.p); // on：封面时全亮，离开封面就淡下去

    stops.forEach((s) => s.look.forEach((l) => {
      const near = Math.max(0, 1 - Math.abs(q - s.i) * 1.6);
      if (!near) return;
      const a = px(s.at), b = px(l.at), r = Math.hypot(b.x - a.x, b.y - a.y), dir = Math.atan2(b.y - a.y, b.x - a.x);
      const fill = g.createRadialGradient(a.x, a.y, 0, a.x, a.y, r);
      fill.addColorStop(0, lamp); fill.addColorStop(1, 'transparent');
      g.globalAlpha = near * 0.6; g.fillStyle = fill;
      g.beginPath(); g.moveTo(a.x, a.y); g.arc(a.x, a.y, r, dir - 0.2, dir + 0.2); g.fill();
    }));

    g.lineCap = g.lineJoin = 'round';
    const total = stops.reduce((n, s) => n + (s.leg ? 1 : 0), 0);
    /** @type {{at: {x: number, y: number}, ink: string, a: number} | null} */
    let dot = null;
    let n = 0;
    for (const s of stops) {
      if (!s.leg) continue;
      const pts = s.leg.path.map(px), ink = s.leg.indoor ? lamp : sky;
      const line = (/** @type {{x: number, y: number}[]} */ part, /** @type {number} */ alpha) => {
        g.globalAlpha = alpha;
        if (s.leg?.indoor) { g.setLineDash([]); g.strokeStyle = card; g.lineWidth = 8; trace(part); g.lineWidth = 4.5; } else { g.setLineDash([0.01, 9]); g.lineWidth = 5; }
        if (!s.leg?.real) g.lineWidth = 3;
        g.strokeStyle = ink; trace(part);
      };
      if (intro < 1) {
        const t = Math.min(1, Math.max(0, intro * total - n));
        if (t > 0) line(walk(pts, t), 1);
        if (t > 0 && t < 1) dot = { at: tip(walk(pts, t)), ink, a: 1 };
      } else {
        const t = Math.min(1, Math.max(0, q - s.i + 1)), rest = 0.3 + 0.7 * on;
        if (t < 1) line(pts, rest);
        if (t > 0) line(t < 1 ? walk(pts, t) : pts, 1);
        if (t > 0 && t < 1) dot = { at: tip(walk(pts, t)), ink, a: Math.min(1, 8 * t, 8 * (1 - t)) };
      }
      n++;
    }
    if (dot) {
      g.globalAlpha = dot.a; g.setLineDash([]);
      g.beginPath(); g.arc(dot.at.x, dot.at.y, 7.5, 0, 7); g.fillStyle = '#fff'; g.fill();
      g.beginPath(); g.arc(dot.at.x, dot.at.y, 5, 0, 7); g.fillStyle = dot.ink; g.fill();
    }
    g.globalAlpha = 1;
  }
  map.on('move viewreset resize', draw);
  map.on('zoomanim', (/** @type {any} */ e) => L.DomUtil.setTransform(canvas, map._latLngBoundsToNewLayerBounds(map.getBounds(), e.zoom, e.center).min, map.getZoomScale(e.zoom)));
  map.on('zoomend', draw);
  draw();

  let playing = 0;
  /** @type {Set<string>} */
  const seen = new Set();
  return {
    follow,
    /** 视口变了，重新算每一站的取景。 */
    resize() { map.invalidateSize({ pan: false }); aim(); trek = null; last = null; free = false; },
    /** 天色变化期间持续重画，让线的颜色跟着过渡。 */
    tint() {
      cancelAnimationFrame(playing);
      const end = performance.now() + 650;
      const loop = () => { draw(); if (performance.now() < end) playing = requestAnimationFrame(loop); };
      loop();
    },
    /** 标出第 i 站；-1 是封面。 @param {number} i */
    mark(i) {
      pins.forEach((el, k) => { el.classList.toggle('on', k === i); el.classList.toggle('far', i >= 0 && k !== i); });
      sights.forEach((list, k) => list.forEach((s) => s.classList.toggle('on', k === i)));
      options.forEach((list, k) => list.forEach((o) => { o.classList.toggle('show', k === i); o.classList.remove('on'); }));
      if (alt.i >= 0) { alt.i = -1; aim(); }
    },
    /** 改看第 i 站的第 k 个备选地点；k 为 -1 时回到站点本身。 @param {number} i @param {number} k */
    option(i, k) {
      alt.i = k < 0 ? -1 : i; alt.k = k;
      pins[i]?.classList.toggle('on', k < 0);
      options[i]?.forEach((o, n) => o.classList.toggle('on', n === k));
      aim();
    },
    /** 提前把第 i 站的瓦片放进浏览器缓存，滑过去不见白块。 @param {number} i */
    warm(i) {
      const c = cams[i + 1], conn = /** @type {any} */ (navigator).connection;
      if (!c || conn?.saveData) return;
      const z = Math.min(18, Math.round(c.zoom)), size = map.getSize().multiplyBy(2 ** (z - c.zoom) / 2), mid = L.point(c.x, c.y).multiplyBy(2 ** z);
      const min = mid.subtract(size).divideBy(256).floor(), max = mid.add(size).divideBy(256).floor();
      /** @type {string[]} */
      const urls = [];
      for (let x = min.x; x <= max.x; x++) for (let y = min.y; y <= max.y; y++) urls.push(L.Util.template(layers[0]._url, { s: layers[0]._getSubdomain({ x, y }), x, y, z, r: L.Browser.retina ? '@2x' : '' }));
      const next = () => { const u = urls.shift(); if (u && !seen.has(u)) { seen.add(u); const img = new Image(); img.onload = img.onerror = next; img.src = u; } else if (u) next(); };
      for (let n = 0; n < 4; n++) next();
    },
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
      intro = 0;
      const loop = () => {
        const t = Math.min(1, (performance.now() - t0) / ms);
        if (intro >= 1) return;
        intro = state.p > 0.02 ? 1 : ease(t); // 一滑动就让位
        draw();
        if (intro < 1) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    },
  };
}
