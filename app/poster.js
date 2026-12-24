// @ts-check
// 导出：一张长图，或一份 A4 PDF。版面用普通 HTML 排，html2canvas-pro 画成图，jsPDF 装订。
// 两个库和 poster.css 都在第一次导出时才加载。
import { dates, dist, h, num, shortDate, stay as stayText } from './dom.js';
import { icon } from './icons.js';
import { altitude, light, sky, skyGradient, sunset } from './sun.js';

/** @typedef {import('./data.js').Trip} Trip */
/** @typedef {import('./data.js').Day} Day */
/** @typedef {import('./data.js').Stop} Stop */
/** @typedef {import('./data.js').Place} Place */
/** @typedef {import('./data.js').Note} Note */
/** @typedef {{src: string, credit: string} | null} MapImage 全程地图和底图的署名 */
/** @typedef {{trip: Trip, map: MapImage, ok: Set<string>}} Job 要排的内容；ok 是确实能打开的图片 */

const MB = 1024 * 1024;
const LONG = { css: 432, px: 1080, area: 16e6, bytes: 3.8 * MB }; // iPhone 的画布最多 16,777,216 像素
const PAGE = { w: 794, h: 1123, scale: 3, bytes: 5.6 * MB };      // A4，96 dpi 的 3 倍

// ── 对外的三个函数 ──

/** 长图，JPEG，宽 1080；特别长的行程等比缩小。 @param {Trip} trip @param {MapImage} mapImage @returns {Promise<Blob>} */
export async function longImage(trip, mapImage) {
  const job = await prepare(trip, mapImage);
  return stage(async (host) => {
    const page = longPage(job);
    host.append(page);
    // 站多就先把照片压矮，再缩小整张图
    if (page.offsetHeight * LONG.css * (LONG.px / LONG.css) ** 2 > LONG.area) page.classList.add('po-tight');
    for (const el of /** @type {NodeListOf<HTMLElement>} */ (page.querySelectorAll('.po-sec'))) {
      const bg = (/** @type {Element} */ x) => getComputedStyle(x).getPropertyValue('--bg').trim();
      const next = el.nextElementSibling, tall = Math.ceil(el.offsetHeight / 2) * 2;
      el.style.height = `${tall}px`;
      // 底色在卡片背后换成下一站的。最后 1px 反正被下一段盖住，颜色回到开头：画布平铺渐变时首尾会互相渗一行
      if (next && bg(next) !== bg(el)) el.style.background = `linear-gradient(${bg(el)} 45%, ${bg(next)} ${tall - 8}px, ${bg(next)} ${tall - 1}px, ${bg(el)} ${tall - 1}px)`;
    }
    const scale = Math.min(LONG.px / LONG.css, Math.sqrt(LONG.area / (LONG.css * page.offsetHeight)));
    return encode(await shoot(page, scale), LONG.bytes);
  });
}

/** A4 PDF。一站不会断在两页上。 @param {Trip} trip @param {MapImage} mapImage @returns {Promise<Blob>} */
export async function pdfFile(trip, mapImage) {
  const [job, { jsPDF }] = await Promise.all([prepare(trip, mapImage), lib('../vendor/jspdf/jspdf.umd.min.js', 'jspdf')]);
  return stage(async (host) => {
    const pages = paginate(host, job);
    const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
    pdf.setProperties({ title: trip.title });
    const W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight();
    for (const [i, page] of pages.entries()) {
      const tall = page.offsetHeight, k = Math.min(1, PAGE.h / tall); // 单独一站就超过一页时，整页等比缩小
      const jpg = await encode(await shoot(page, PAGE.scale * k), PAGE.bytes / pages.length);
      if (i) pdf.addPage();
      pdf.addImage(new Uint8Array(await jpg.arrayBuffer()), 'JPEG', (W - W * k) / 2, 0, W * k, k < 1 ? H : (H * tall) / PAGE.h);
      page.remove();
    }
    return pdf.output('blob');
  });
}

/** 把文件交到用户手里。手机走系统分享面板，电脑下载，微信里长按保存。面板弹出或下载开始就算完成。
 * @param {Blob} blob @param {string} filename */
export async function deliver(blob, filename) {
  await style();
  const pdf = blob.type === 'application/pdf';
  if (/MicroMessenger/i.test(navigator.userAgent)) {
    if (pdf) return sheet({ hint: '点右上角 ··· 在浏览器里下载' });
    return sheet({ src: await dataURL(blob), hint: '长按图片保存' }); // 微信长按认 data:，不认 blob:
  }
  const data = { files: [new File([blob], filename, { type: blob.type })] };
  if (!navigator.canShare?.(data)) return download(blob, filename);
  const share = async () => {
    try {
      await navigator.share(data);
    } catch (e) {
      const why = /** @type {Error} */ (e).name;
      if (why === 'AbortError') return true; // 用户自己关掉的
      if (why === 'NotAllowedError') return false;
      download(blob, filename);
    }
    return true;
  };
  if (await share()) return;
  // 生成花的时间太长，浏览器不再认刚才那一下点击：给一个按钮再点一次
  const src = pdf ? undefined : URL.createObjectURL(blob);
  sheet({ src, name: pdf ? filename : '', act: async () => { if (!await share()) download(blob, filename); }, bye: () => src && URL.revokeObjectURL(src) });
}

// ── 准备 ──

/** @type {Record<string, number>} */
const miss = {}; // Safari 会记住没下载成的文件，换个地址才肯重新下载
/** @param {string} path @param {string} name 库挂在全局的名字 */
async function lib(path, name) {
  const url = new URL(path, import.meta.url);
  if (miss[path]) url.search = `again=${miss[path]}`;
  await import(url.href).catch((e) => { miss[path] = (miss[path] ?? 0) + 1; throw e; });
  return /** @type {any} */ (globalThis)[name];
}

/** @type {Promise<void> | undefined} */
let styled;
const style = () => (styled ??= new Promise((yes, no) => {
  const fail = () => { styled = undefined; no(new Error('poster.css')); };
  document.head.append(h('link', { rel: 'stylesheet', href: new URL('poster.css', import.meta.url).href, onload: () => yes(), onerror: fail }));
}));

/** @param {Trip} trip @param {MapImage} map @returns {Promise<Job>} */
async function prepare(trip, map) {
  const ok = new Set();
  const urls = new Set([trip.cover, map?.src, ...trip.stops.flatMap((s) => [s.photo, ...s.options.map((o) => o.photo)])]);
  const load = async (/** @type {string} */ src) => {
    const img = new Image();
    img.src = src;
    try { await img.decode(); ok.add(src); } catch { /* 打不开的照片当作没有，版面跟着变 */ }
  };
  await Promise.all([style(), document.fonts.load('500 20px Numerals', '0123').catch(() => {}), ...[...urls].map((u) => u && load(u))]);
  return { trip, map: map && ok.has(map.src) ? map : null, ok };
}

/** 在屏幕外搭版面，用完就拆。 @template T @param {(host: HTMLElement) => Promise<T>} work */
async function stage(work) {
  const host = h('div', { class: 'po', 'aria-hidden': 'true', inert: true });
  document.body.append(host);
  try { return await work(host); } finally { host.remove(); }
}

/** @param {HTMLElement} el @param {number} scale @returns {Promise<HTMLCanvasElement>} */
async function shoot(el, scale) {
  const html2canvas = await lib('../vendor/html2canvas-pro/html2canvas-pro.min.js', 'html2canvas');
  // 只复制这一块，不带上地图和卡片
  const other = (/** @type {Element} */ x) => document.body.contains(x) && !x.contains(el) && !el.contains(x);
  return html2canvas(el, { scale, backgroundColor: null, logging: false, ignoreElements: other });
}

/** 压到限定大小以内：先降质量，再缩小。 @param {HTMLCanvasElement} canvas @param {number} bytes @returns {Promise<Blob>} */
async function encode(canvas, bytes) {
  const jpeg = (/** @type {number} */ q) => new Promise((/** @type {(b: Blob | null) => void} */ yes) => canvas.toBlob(yes, 'image/jpeg', q));
  for (;;) {
    for (const q of [0.92, 0.86, 0.8, 0.72]) {
      const blob = await jpeg(q);
      if (!blob) throw new Error('画布太大，导不出来');
      if (blob.size > bytes) continue;
      canvas.width = 0; // iPhone 不会马上回收画布，主动清空
      return blob;
    }
    const small = document.createElement('canvas');
    small.width = Math.round(canvas.width * 0.85);
    small.height = Math.round(canvas.height * 0.85);
    /** @type {CanvasRenderingContext2D} */ (small.getContext('2d')).drawImage(canvas, 0, 0, small.width, small.height);
    canvas.width = 0;
    canvas = small;
  }
}

// ── 两种版面共用的零件 ──

const mid = (/** @type {Stop} */ s) => altitude((s.t0 + s.t1) / 2, s.at);
const shade = (/** @type {number} */ alt) => (alt < 0 ? 'po-dark' : '');
const week = (/** @type {string} */ d) => `周${'日一二三四五六'[new Date(`${d}T00:00Z`).getUTCDay()]}`;
const walked = (/** @type {Day} */ d) => d.stops.reduce((a, s) => a + (s.leg?.mode === 'walk' ? s.leg.m : 0), 0);
const last = (/** @type {Day} */ d) => d.stops[d.stops.length - 1];

const stay = (/** @type {Stop} */ s) => s.end && h('span', { class: 'po-stay' }, stayText(s).split(/(\d+)/).map((t, i) => (i % 2 ? num(t) : t)));
const time = (/** @type {Stop} */ s) => h('div', { class: 'po-time num' }, s.start, s.end && [h('i', {}, '–'), h('small', {}, s.end)]);
const dot = (/** @type {Stop} */ s) => h('i', { class: `po-dot ${shade(mid(s))}`, style: `background:${sky(mid(s))}` }, icon(s.icon));

/** 走了多少、几点日落 @param {Day[]} days */
function sums(days) {
  const m = days.reduce((a, d) => a + walked(d), 0), down = days.length === 1 && sunset(days[0].midnight, days[0].stops[0].at);
  const hhmm = (/** @type {number} */ t) => { const k = Math.round((t - days[0].midnight) / 6e4); return `${Math.floor(k / 60)}:${String(k % 60).padStart(2, '0')}`; };
  return [m > 0 && h('span', {}, icon('walk'), num(dist(m))), down && h('span', {}, icon('sunset'), num(hhmm(down)))];
}

/** @param {Job} job @param {{photo?: string}} p */
const photo = ({ ok }, p) => p.photo && ok.has(p.photo) && h('img', { src: p.photo, alt: '' });
/** @param {Job} job @param {Place} p */
const mark = (job, p) => p.ref && photo(job, p) && h('span', { class: 'po-ref' }, '参考图');

/** SKP-S 这样的词不在连字符处换行。 @param {string} t */
const whole = (t) => t.split(/([A-Za-z0-9]+(?:-[A-Za-z0-9]+)+)/).map((x, i) => (i % 2 ? h('span', { class: 'po-word' }, x) : x));
/** @param {Note[]} list */
const notes = (list) => list.length > 0 && h('div', { class: 'po-notes' }, list.map((n) => h('p', { class: n.todo ? 'po-todo' : '' }, h('i', {}, icon(n.icon)), h('span', {}, [n.text].flat().map((t) => h('span', {}, whole(t)))))));

/** 封面：照片、标题、一行数字。没有照片就画一片天。 @param {Job} job */
function cover(job) {
  const { trip } = job, img = photo(job, { photo: trip.cover }), night = mid(trip.stops[0]) < 0;
  const air = (night ? [-14, -7, -4] : [40, 14, 7]).map(sky);
  return h('header', { class: `po-cover ${img ? '' : `po-plain ${shade(night ? -1 : 1)}`}`, style: `background:linear-gradient(165deg, ${air})` }, img, img && h('b', { class: 'po-dim' }),
    h('div', {}, h('h1', {}, trip.title),
      h('p', {}, trip.city && h('span', {}, trip.city), h('span', {}, num(dates(trip)), trip.days.length === 1 && week(trip.days[0].date)), sums(trip.days))));
}

/** 天光轴：一格一站，宽度按停留时长，颜色是那段时间的天色。 @param {Day} d */
const ribbon = (d) => h('div', { class: 'po-ribbon', style: `--n:${d.stops.length}` }, d.stops.map((s) => h('i', { class: shade(mid(s)), style: `flex-grow:${Math.max(1, (s.t1 - s.t0) / 6e4)};background:${skyGradient(s.t0, s.t1, s.at)}` }, d.stops.length < 18 && icon(s.icon))));

/** 出发前要看的：提醒和要带的东西。 @param {Trip} trip */
const before = (trip) => (trip.notes.length > 0 || trip.pack.length > 0) && h('div', { class: 'po-before' }, notes(trip.notes),
  trip.pack.length > 0 && h('div', { class: 'po-pack' }, trip.pack.map((p) => h('span', {}, icon(p.icon), p.name))));

/** @param {Day} d */
const dayHead = (d) => h('div', { class: 'po-day' }, h('h2', {}, num(shortDate(d.date)), h('small', {}, week(d.date)), h('p', {}, sums([d]))), ribbon(d));

/** 路上：线和地图上的画法一致，室内实线、户外圆点。 @param {Stop} s */
function way(s) {
  if (!s.leg) return null;
  const { mode, min, m, indoor, via } = s.leg;
  const line = icon('');
  line.removeAttribute('viewBox');
  line.setAttribute('class', 'po-line');
  line.innerHTML = '<line x1="4" y1="4" x2="4" y2="100%"/>';
  return h('div', { class: `po-way ${indoor ? 'po-in' : ''}` }, line, h('div', {},
    h('p', {}, icon(mode), min > 0 && h('b', {}, num(min), ' 分'), m > 0 && h('b', {}, num(dist(m)))),
    via && h('p', { class: 'po-via' }, via)));
}

/** @param {Job} job @param {Stop} s */
const options = (job, s) => s.options.length > 0 && h('div', { class: 'po-options' }, s.options.map((o) => {
  const where = o.notes.find((n) => n.icon === 'pin');
  return h('div', {}, h('div', { class: 'po-thumb' }, photo(job, o) || h('i', {}, icon(o.icon)), mark(job, o)),
    h('div', {}, h('h4', {}, o.name), where && h('p', {}, h('span', {}, icon('pin'), [where.text].flat().join(' '))),
      h('p', {}, o.brief.map((n) => h('span', {}, icon(n.icon), [n.text].flat().join(' '))))));
}));

const foot = (/** @type {any[]} */ ...kids) => h('footer', { class: 'po-foot' }, kids);

// ── 长图：从早到晚往下翻，底色跟着天色走 ──

/** @param {Job} job */
function longPage(job) {
  const { trip, map } = job, one = trip.days.length === 1;
  const sec = (/** @type {number} */ alt, /** @type {any[]} */ ...kids) => h('section', { class: 'po-sec', 'data-light': light(alt) }, kids);
  const card = (/** @type {Stop} */ s) => {
    const img = photo(job, s);
    return h('article', {},
      h('div', { class: `po-hero ${img ? '' : 'po-plain'}` }, img || h('b', { class: 'po-sky', style: `background:${skyGradient(s.t0, s.t1, s.at)}` }), img && h('b', { class: 'po-dim' }), mark(job, s),
        h('div', {}, h('div', {}, time(s), h('h3', {}, s.name)), stay(s))),
      (s.notes.length > 0 || s.options.length > 0) && h('div', { class: 'po-body' }, notes(s.notes), options(job, s)));
  };
  return h('div', { class: 'po-long' },
    h('section', { class: 'po-sec po-top', 'data-light': light(mid(trip.stops[0])) }, cover(job), one && ribbon(trip.days[0]), map && h('img', { class: 'po-map', src: map.src, alt: '' }), before(trip)),
    trip.days.map((d) => d.stops.map((s, j) => sec(mid(s), j === 0 && !one && dayHead(d), way(s), card(s)))),
    h('section', { class: 'po-sec', 'data-light': light(mid(trip.stops[trip.stops.length - 1])) }, foot(map?.credit)));
}

// ── PDF：左边时间，中间一条线串到底，右边照片 ──

/** @param {HTMLElement} host @param {Job} job @returns {HTMLElement[]} */
function paginate(host, job) {
  const { trip, map } = job, one = trip.days.length === 1;
  /** @type {HTMLElement[]} */
  const pages = [];
  let left = 0, body = h('div');
  const open = (/** @type {any[]} */ ...top) => {
    body = h('div', { class: 'po-flow' });
    const page = h('div', { class: 'po-page' }, top, body, foot(h('span', {}, pages.length ? trip.title : map?.credit), h('span', { class: 'num' })));
    host.append(page);
    pages.push(page);
    left = body.clientHeight - parseFloat(getComputedStyle(body).paddingTop);
  };
  const tips = before(trip);
  open(cover(job), one && ribbon(trip.days[0]), (map || tips) && h('div', { class: `po-intro ${map ? '' : 'po-wide'}` }, map && h('img', { class: 'po-map', src: map.src, alt: '' }), tips));
  const row = (/** @type {Stop} */ s) => {
    const img = photo(job, s);
    return h('article', { class: img ? '' : 'po-plain' }, way(s),
      h('div', { class: 'po-row' }, h('div', { class: 'po-when' }, time(s), stay(s)), dot(s),
        h('div', { class: 'po-what' }, h('h3', {}, s.name), notes(s.notes), options(job, s)),
        img && h('div', { class: 'po-pic' }, img, mark(job, s))));
  };
  for (const d of trip.days) for (const [j, s] of d.stops.entries()) {
    const block = h('div', { class: `po-block ${s === last(d) ? 'po-end' : ''}` }, j === 0 && !one && dayHead(d), row(s));
    body.append(block);
    const tall = block.offsetHeight;
    if (tall > left && (body.childElementCount > 1 || pages.length === 1)) { block.remove(); open(); body.append(block); }
    left -= tall;
  }
  pages.forEach((page, i) => {
    const flow = /** @type {HTMLElement} */ (page.querySelector('.po-flow')), n = flow.childElementCount;
    const used = [...flow.children].reduce((a, b) => a + /** @type {HTMLElement} */ (b).offsetHeight, 0);
    const spare = flow.clientHeight - parseFloat(getComputedStyle(flow).paddingTop) - used;
    // 页尾空一截时，把空隙匀给每一站
    if (n > 1 && i < pages.length - 1 && spare > 0) page.style.setProperty('--air', `${Math.min(34, spare / n)}px`);
    /** @type {HTMLElement} */ (page.querySelector('.po-foot .num')).textContent = pages.length > 1 ? `${i + 1} / ${pages.length}` : '';
  });
  return pages;
}

// ── 交付 ──

/** @param {Blob} blob @param {string} filename */
function download(blob, filename) {
  const href = URL.createObjectURL(blob), a = h('a', { href, download: filename, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 6e4);
}

/** @param {Blob} blob @returns {Promise<string>} */
const dataURL = (blob) => new Promise((yes, no) => {
  const r = new FileReader();
  r.onload = () => yes(String(r.result));
  r.onerror = () => no(r.error);
  r.readAsDataURL(blob);
});

/** Tabler Icons 的 x，icons.js 里没有。 */
const cross = () => { const svg = icon(''); svg.innerHTML = '<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>'; return svg; };

/** 有图就盖满屏幕看图，没图就是屏幕中间一条。点空白处也能关。
 * @param {{src?: string, name?: string, hint?: string, act?: () => Promise<void>, bye?: () => void}} o */
function sheet({ src, name, hint, act, bye }) {
  const box = h('dialog', { class: `po-sheet ${src ? '' : 'po-bar'}`, tabindex: '-1' },
    src ? h('img', { src, alt: '' }) : icon('pdf'), name && h('p', {}, name), hint && h('p', { class: 'po-hint' }, hint),
    act && h('button', { class: 'po-share', 'aria-label': '保存', onclick: async () => { await act(); box.close(); } }, icon('share')),
    h('button', { class: 'po-close', 'aria-label': '关闭', onclick: () => box.close() }, cross()));
  box.addEventListener('click', (/** @type {Event} */ e) => { if (e.target === box) box.close(); });
  box.addEventListener('close', () => { box.remove(); bye?.(); });
  document.body.append(box);
  box.showModal();
  box.focus({ preventScroll: true }); // 不然一打开就给按钮画焦点框
}
