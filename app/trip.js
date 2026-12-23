// @ts-check
import { config } from './config.js';
import { loadTrip, navLink, stopAt } from './data.js';
import { dates, dist, h, num, shortDate } from './dom.js';
import { icon } from './icons.js';
import { createMap } from './map.js';
import { altitude, light, sky, skyGradient, sunset } from './sun.js';

/** @typedef {import('./data.js').Stop} Stop */
/** @typedef {import('./data.js').Place} Place */
/** @typedef {import('./data.js').Note} Note */

const $ = (/** @type {string} */ q) => /** @type {HTMLElement} */ (document.querySelector(q));
const root = document.documentElement;
const mid = (/** @type {Stop} */ s) => (s.t0 + s.t1) / 2;
const dark = (/** @type {Stop} */ s) => altitude(mid(s), s.at) < 0;
const clamp = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => Math.min(b, Math.max(a, v));
const still = matchMedia('(prefers-reduced-motion: reduce)');
// 有的浏览器会禁用本地存储，存不了也要能看
const memo = {
  get(/** @type {string} */ k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(/** @type {string} */ k, /** @type {string} */ v) { try { localStorage.setItem(k, v); } catch { /* 下次重新勾 */ } },
};
const glide = () => /** @type {ScrollBehavior} */ (still.matches ? 'instant' : 'smooth');

$('.back').append(icon('back'));
$('.back').addEventListener('click', (e) => {
  const from = document.referrer && new URL(document.referrer);
  if (!from || from.origin !== location.origin || from.pathname.replace(/index\.html$/, '') !== new URL('./', location.href).pathname) return;
  e.preventDefault();
  history.back(); // 从首页来的就退回去，封面照片会原路收回
});
loadTrip(new URLSearchParams(location.search).get('id') ?? '').then(start, (e) => {
  console.error(e);
  document.body.append(h('a', { class: 'missing', href: './' }, icon('route'), '没有找到这个行程'));
});

/** @param {import('./data.js').Trip} trip */
function start(trip) {
  document.title = `${trip.title} · 行程本`;
  const { stops } = trip;
  const sheet = $('#sheet'), body = $('.body'), gap = $('.gap'), deck = $('#deck'), ribbon = $('#ribbon'), veil = $('.veil');
  const wide = matchMedia('(min-width: 860px), (orientation: landscape) and (max-height: 520px)');

  // ── 勾选只存在本机 ──
  const store = `trip:${trip.id}`;
  /** @type {Set<string>} */
  const done = new Set(JSON.parse(memo.get(store) ?? '[]'));
  const toggle = (/** @type {string} */ key) => {
    if (!done.delete(key)) done.add(key);
    memo.set(store, JSON.stringify([...done]));
    return done.has(key);
  };

  // ── 内容 ──
  /** @param {Note} n @param {string} [key] */
  const fact = (n, key) => {
    const text = h('span', {}, [n.text].flat().map((t) => h('span', {}, t)));
    if (!n.todo || !key) return h('p', { class: 'fact' }, icon(n.icon), text);
    const el = h('button', { class: 'fact todo', role: 'checkbox', 'aria-checked': String(done.has(key)) }, icon(done.has(key) ? 'check' : n.icon), text);
    el.addEventListener('click', () => {
      const yes = toggle(key), mark = icon(yes ? 'check' : n.icon);
      if (yes) { mark.classList.add('drawn'); mark.firstElementChild?.setAttribute('pathLength', '1'); }
      el.setAttribute('aria-checked', String(yes));
      el.firstChild.replaceWith(mark);
    });
    return el;
  };
  /** @param {Place} p @param {import('./data.js').Leg | null} [leg] */
  const go = (p, leg) => h('a', { class: 'go', href: navLink(trip, p, leg === undefined ? 'car' : leg?.mode), target: '_blank', rel: 'noopener', title: '导航', 'aria-label': `导航到${p.name}${leg ? `，${leg.min} 分钟` : ''}` }, icon('go'), leg && leg.min > 0 && [num(leg.min), h('small', {}, '分')]);
  /** @param {{photo?: string, alt: string}} p */
  const photo = (p) => p.photo && h('img', { src: p.photo, alt: p.alt, loading: 'lazy', decoding: 'async', draggable: 'false', onerror: (/** @type {Event} */ e) => /** @type {Element} */ (e.target).remove() });

  /** 不是实地拍的照片要说一声。 @param {Place} p */
  const mark = (p) => p.ref && p.photo && h('span', { class: 'ref' }, '参考图');

  /** 备选地点：平时一行，点开看详情，地图同时对准它。 @param {Stop} s @param {Place} o @param {number} k */
  const option = (s, o, k) => {
    const open = h('button', { 'aria-expanded': 'false', 'aria-label': o.name },
      h('span', { class: 'pic' }, photo(o) || h('i'), mark(o)), h('span', {}, h('h3', {}, o.name), h('span', { class: 'brief' }, o.brief.map((n) => h('span', {}, icon(n.icon), n.text)))));
    const el = h('section', { class: 'option' }, h('div', { class: 'head' }, open, go(o)), h('div', { class: 'fold' }, h('div', {}, o.notes.map((n, j) => fact(n, `${o.key}#${j}`)))));
    open.addEventListener('click', () => {
      const yes = !el.classList.contains('open');
      closeOptions(s.i + 1);
      el.classList.toggle('open', yes);
      open.setAttribute('aria-expanded', String(yes));
      map.option(s.i, yes ? k : -1);
      jumped = true;
      wake();
    });
    return el;
  };
  const closeOptions = (/** @type {number} */ at) => slides[at]?.querySelectorAll('.option.open').forEach((/** @type {Element} */ x) => { x.classList.remove('open'); x.querySelector('button')?.setAttribute('aria-expanded', 'false'); });

  /** @param {Stop} s */
  const stopCard = (s) => h('li', { class: 'slide' },
    h('div', { class: 'hero', style: `background:${skyGradient(s.t0, s.t1, s.at, '180deg')}` }, photo(s), mark(s),
      h('div', { class: 'cap' }, h('time', { class: 'num' }, s.start, s.end && h('small', {}, s.end)), h('h2', {}, s.name)),
      go(s, s.leg)),
    h('div', { class: 'facts' },
      s.leg && h('p', { class: `fact leg-in ${s.leg.indoor ? 'in' : ''}` }, icon(s.leg.mode), h('span', {}, s.leg.m > 0 && h('b', { class: 'num' }, dist(s.leg.m)), s.leg.via)),
      s.notes.map((n, k) => fact(n, `${s.key}#${k}`)),
      s.options.map((o, k) => option(s, o, k))));

  /** @param {Stop} s @param {number} k @param {Stop[]} list */
  const row = (s, k, list) => h('button', { class: `row ${list[k + 1] ? 'next' : ''} ${list[k + 1]?.leg?.indoor ? 'in' : ''}`, onclick: () => { goTo(s.i); requestAnimationFrame(lower); } }, num(s.start),
    h('span', { class: `dot ${dark(s) ? 'dark' : ''}`, style: `background:${sky(altitude(mid(s), s.at))}` }, icon(s.icon)), h('span', {}, s.name));
  /** 按下就显示名字，松手才算勾；按久了只看名字，不勾。 @param {{icon: string, name: string}} p @param {HTMLElement} label */
  const packed = (p, label) => {
    let since = 0;
    const key = `pack:${p.name}`;
    const el = h('button', { role: 'checkbox', title: p.name, 'aria-label': p.name, 'aria-checked': String(done.has(key)) }, icon(p.icon));
    el.addEventListener('pointerdown', () => { since = performance.now(); label.textContent = p.name; });
    el.addEventListener('click', () => {
      const held = since && performance.now() - since > 450;
      since = 0;
      label.textContent = p.name;
      if (!held) el.setAttribute('aria-checked', String(toggle(key)));
    });
    return el;
  };
  const coverCard = () => {
    const down = trip.days.length === 1 && sunset(trip.days[0].midnight, stops[0].at);
    const hhmm = (/** @type {number} */ t) => { const m = Math.round((t - trip.days[0].midnight) / 6e4); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
    const label = h('output', {}), img = trip.cover && photo({ photo: trip.cover, alt: trip.title });
    img?.style.setProperty('view-transition-name', 'cover');
    return h('li', { class: 'slide cover' },
      h('div', { class: 'hero', style: `background:${skyGradient(stops[0].t0, stops[stops.length - 1].t1, stops[0].at, '160deg')}` }, img,
        h('div', { class: 'cap' }, h('h1', {}, trip.title),
          h('p', {}, num(dates(trip)), trip.meters > 0 && h('span', {}, icon('walk'), num(dist(trip.meters))), down && h('span', { title: '日落' }, icon('sunset'), num(hhmm(down)))))),
      h('div', { class: 'facts' },
        trip.days.map((d) => h('div', { class: 'day' }, trip.days.length > 1 && h('h3', { class: 'num' }, shortDate(d.date)), d.stops.map(row))),
        trip.notes.length > 0 && h('div', { class: 'notes' }, trip.notes.map((n, k) => fact(n, `trip#${k}`))),
        trip.pack.length > 0 && h('div', { class: 'pack' }, trip.pack.map((p) => packed(p, label)), label)));
  };

  // ── 进度 p：卡片滑到哪，一切就到哪。0 是封面，k 是第 k 站 ──
  let cur = -2, p = 0, jumped = false, raf = 0, rest = 0;
  /** @type {import('./data.js').Day | null} */
  let day = null;
  /** @type {{l: number, r: number, c: number, i: number}[]} */
  let cells = [];
  const slides = [coverCard(), ...stops.map(stopCard)];
  deck.append(...slides);
  slides.slice(0, 3).forEach((s) => s.querySelector('img')?.setAttribute('loading', 'eager'));

  const step = () => slides[1].offsetLeft - slides[0].offsetLeft;
  const peek = () => sheet.clientHeight - gap.offsetHeight;
  const lifted = () => !wide.matches && sheet.scrollTop > 40;
  const openTop = () => gap.offsetHeight - parseFloat(getComputedStyle(body).scrollMarginTop);
  const lower = () => { if (!wide.matches) sheet.scrollTo({ top: 0, behavior: glide() }); };
  const lift = () => sheet.scrollTo({ top: openTop(), behavior: glide() });
  const fit = () => { deck.style.height = `${slides[Math.max(0, cur + 1)].offsetHeight}px`; };

  const map = createMap($('#map'), trip, {
    pick: (i) => goTo(i),
    option: (i, k) => {
      const el = slides[i + 1].querySelectorAll('.option')[k];
      if (!el.classList.contains('open')) el.querySelector('button')?.click();
      if (!wide.matches) lift();
    },
    empty: () => (lifted() ? lower() : goTo(-1)),
    inset: () => (wide.matches ? { top: 0, bottom: 0, left: sheet.offsetWidth, strip: 0 } : { top: 44, bottom: peek(), left: 0, strip: gap.offsetHeight - openTop() - 48 }),
  });

  const wake = () => { raf ||= requestAnimationFrame(frame); };
  function frame(/** @type {number} */ now) {
    raf = 0;
    p = clamp(deck.scrollLeft / step(), 0, slides.length - 1);
    const i = Math.round(p) - 1, k = wide.matches ? 0 : clamp(sheet.scrollTop / Math.max(1, openTop()), 0, 1);
    if (i !== cur) arrive(i);
    veil.style.opacity = String(k);
    document.body.classList.toggle('deep', sheet.scrollTop > (wide.matches ? 40 : openTop() + 24));
    document.body.classList.toggle('home', cur < 0);
    ribbon.style.opacity = String(clamp(1 - 1.2 * k * clamp(1 - p, 0, 1), 0, 1)); // 封面拉起来后下面就是一天的走势，不用再来一遍
    ribbon.style.visibility = Number(ribbon.style.opacity) < 0.02 ? 'hidden' : '';
    paintLens();
    const busy = config.fly ? map.follow(p, k, now, jumped) : map.follow(Math.round(p), Math.round(k), now, jumped);
    jumped = false;
    if (busy) wake();
  }

  /** 换到第 i 站时变的东西：天色、点、网址、卡片高度。 @param {number} i */
  function arrive(i) {
    const s = stops[i];
    closeOptions(cur + 1);
    cur = i;
    root.dataset.light = s ? light(altitude(mid(s), s.at)) : 'day';
    $('meta[name=theme-color]').setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim());
    map.mark(i);
    map.tint();
    drawRibbon(s);
    if (lifted() && sheet.scrollTop > openTop()) lift();
    deck.style.height = `${Math.max(deck.offsetHeight, slides[i + 1].offsetHeight)}px`;
    clearTimeout(rest);
    rest = setTimeout(() => {
      fit();
      history.replaceState(history.state, '', s ? `#${i + 1}` : location.pathname + location.search);
      map.warm(i + 1);
      map.warm(i - 1);
    }, 260);
  }

  /** 直接去第 i 站。隔壁就滑过去，远的就飞过去。 @param {number} i @param {boolean} [snap] */
  function goTo(i, snap) {
    i = clamp(i, -1, stops.length - 1);
    const left = (i + 1) * step();
    if (!snap && Math.abs(i - cur) === 1 && !still.matches) return deck.scrollTo({ left, behavior: 'smooth' });
    jumped = true;
    if (i !== cur || Math.abs(deck.scrollLeft - left) >= 1) {
      deck.scrollTo({ left, behavior: 'instant' });
      const card = slides[i + 1];
      card.classList.remove('swap'); void card.offsetWidth; card.classList.add('swap');
    }
    wake();
  }

  // ── 天光轴 ──
  const lens = h('b', { class: 'lens' });
  /** @param {Stop | undefined} s */
  function drawRibbon(s) {
    const byDay = trip.days.length > 1 && !s, want = byDay ? null : s?.day ?? trip.days[0];
    if (want !== day || !ribbon.childElementCount) {
      day = want;
      ribbon.replaceChildren(h('div', { class: 'cells', 'aria-hidden': 'true', style: `--n:${(want?.stops ?? trip.days).length}` }, want
        ? want.stops.map((x) => h('i', { class: `cell ${dark(x) ? 'dark' : ''}`, 'data-i': x.i, style: `--w:${Math.max(1, (x.t1 - x.t0) / 6e4)};background:${skyGradient(x.t0, x.t1, x.at)}` }, icon(x.icon)))
        : trip.days.map((d) => h('i', { class: 'cell num', 'data-i': d.stops[0].i, style: `--w:1;background:${skyGradient(d.stops[0].t0, d.stops[d.stops.length - 1].t1, d.stops[0].at)}` }, d.date.slice(8).replace(/^0/, '')))), lens);
      measure();
    }
    ribbon.setAttribute('aria-valuemin', '0');
    ribbon.setAttribute('aria-valuemax', String(stops.length));
    ribbon.setAttribute('aria-valuenow', String((s?.i ?? -1) + 1));
    ribbon.setAttribute('aria-valuetext', s ? `${s.start} ${s.name}` : trip.title);
  }
  function measure() {
    cells = [.../** @type {NodeListOf<HTMLElement>} */ (ribbon.querySelectorAll('.cell'))].map((c) => ({ l: c.offsetLeft, r: c.offsetLeft + c.offsetWidth, c: c.offsetLeft + c.offsetWidth / 2, i: Number(c.dataset.i) }));
    paintNow();
  }
  /** 框跟着手指在格子之间滑；封面时没有框。 */
  function paintLens() {
    lens.style.opacity = day ? String(clamp(p * 2 - 0.4, 0, 1)) : '0';
    if (!day) return;
    const spot = (/** @type {number} */ k) => (k < 1 ? { l: 0, r: ribbon.offsetWidth } : cells.find((c) => c.i === k - 1) ?? (k - 1 < cells[0].i ? cells[0] : cells[cells.length - 1]));
    const k = Math.floor(p), t = p - k, a = spot(k), b = spot(Math.min(k + 1, slides.length - 1));
    lens.style.transform = `translateX(${a.l + (b.l - a.l) * t}px)`;
    lens.style.width = `${a.r - a.l + (b.r - b.l - a.r + a.l) * t}px`;
  }
  function paintNow() {
    ribbon.querySelector('.now')?.remove();
    const now = Date.now(), s = stops[stopAt(trip, now)], c = s && s.day === day && cells.find((x) => x.i === s.i);
    if (c) ribbon.append(h('b', { class: 'now', style: `left:${c.l + (c.r - c.l) * clamp((now - s.t0) / (s.t1 - s.t0), 0, 1)}px` }));
  }
  /** 手指在天光轴上的位置 → 进度。格子中心对应整数站。 @param {number} x */
  const progressAt = (x) => {
    x -= ribbon.getBoundingClientRect().left;
    const k = cells.findIndex((c) => x < c.c);
    if (k === 0) return cells[0].i + 1;
    if (k < 0) return cells[cells.length - 1].i + 1;
    const a = cells[k - 1], b = cells[k];
    return a.i + 1 + ((x - a.c) / (b.c - a.c)) * (b.i - a.i);
  };
  /** @type {{x: number, live: boolean, far: boolean} | null} */
  let drag = null;
  let snapBack = 0;
  ribbon.addEventListener('pointerdown', (e) => { if (e.isPrimary) drag = { x: e.clientX, live: false, far: false }; });
  ribbon.addEventListener('pointermove', (e) => {
    if (!drag || !e.isPrimary) return;
    if (!drag.live) {
      if (Math.abs(e.clientX - drag.x) < 5) return;
      drag.far = true;
      if (!day) return; // 多天的封面上一格是一天，只能点
      drag.live = true;
      clearTimeout(snapBack);
      ribbon.setPointerCapture(e.pointerId);
      deck.style.scrollSnapType = 'none';
      if (Math.abs(progressAt(e.clientX) - p) > 0.6) jumped = true;
    }
    deck.scrollLeft = progressAt(e.clientX) * step();
    wake();
  });
  const release = (/** @type {PointerEvent} */ e) => {
    if (!drag || !e.isPrimary) return;
    if (drag.live) {
      deck.scrollTo({ left: Math.round(deck.scrollLeft / step()) * step(), behavior: glide() });
      snapBack = setTimeout(() => { deck.style.scrollSnapType = ''; }, 420);
    } else if (e.type === 'pointerup' && !drag.far) {
      const x = e.clientX - ribbon.getBoundingClientRect().left;
      goTo((cells.find((c) => x < c.r + 1) ?? cells[cells.length - 1]).i);
    }
    drag = null;
  };
  ribbon.addEventListener('pointerup', release);
  ribbon.addEventListener('pointercancel', release);

  deck.addEventListener('scroll', wake, { passive: true });
  sheet.addEventListener('scroll', wake, { passive: true });

  // ── 大图：从卡片里放大出来，往下一甩就收回去 ──
  const viewer = /** @type {HTMLDialogElement} */ ($('#viewer'));
  const big = /** @type {HTMLImageElement} */ (viewer.firstElementChild);
  /** @type {HTMLImageElement | null} */
  let shown = null;
  /** @param {() => void} change @param {HTMLElement} from @param {HTMLElement} to */
  const morph = (change, from, to) => {
    const name = from.style.viewTransitionName, swap = () => { from.style.viewTransitionName = ''; to.style.viewTransitionName = 'photo'; change(); };
    if (!document.startViewTransition || still.matches) return change();
    from.style.viewTransitionName = 'photo';
    document.startViewTransition(swap).finished.finally(() => { to.style.viewTransitionName = ''; from.style.viewTransitionName = name === 'photo' ? '' : name; });
  };
  /** @param {HTMLImageElement} img */
  async function openPhoto(img) {
    big.src = img.src;
    /** @type {HTMLElement} */ (viewer.lastElementChild).textContent = img.alt;
    await big.decode().catch(() => {});
    shown = img;
    morph(() => viewer.showModal(), img, big);
  }
  function closePhoto() {
    if (!viewer.open || !shown) return;
    const img = shown, name = img.style.viewTransitionName;
    shown = null;
    morph(() => { viewer.close(); big.style.transform = ''; }, big, img);
    if (name) setTimeout(() => { img.style.viewTransitionName = name; }, 420);
  }
  viewer.addEventListener('cancel', (e) => { e.preventDefault(); closePhoto(); });
  /** @type {{y: number, t: number, dy: number} | null} */
  let pull = null;
  let pulled = false;
  viewer.addEventListener('pointerdown', (e) => { if (!e.isPrimary) return; pulled = false; pull = { y: e.clientY, t: performance.now(), dy: 0 }; viewer.classList.add('held'); });
  viewer.addEventListener('pointermove', (e) => { if (!pull || !e.isPrimary) return; pull.dy = e.clientY - pull.y; big.style.transform = `translateY(${pull.dy}px) scale(${1 - Math.min(0.2, Math.abs(pull.dy) / 1600)})`; });
  const letGo = (/** @type {PointerEvent} */ e) => {
    if (!e.isPrimary) return;
    viewer.classList.remove('held');
    if (!pull) return;
    const { dy, t } = pull;
    pull = null;
    pulled = Math.abs(dy) > 6;
    if (!pulled) return; // 点一下关闭，交给 click，不然收起后这次点按会落到卡片上又打开
    if (e.type === 'pointerup' && (Math.abs(dy) > 90 || Math.abs(dy) / (performance.now() - t) > 0.4)) closePhoto();
    else big.style.transform = '';
  };
  viewer.addEventListener('pointerup', letGo);
  viewer.addEventListener('pointercancel', letGo);
  viewer.addEventListener('click', () => { if (!pulled) closePhoto(); });

  deck.addEventListener('click', (e) => {
    const t = /** @type {Element} */ (e.target), i = slides.findIndex((s) => s.contains(t)) - 1;
    if (t.closest('a, button, .option') || i < -1) return;
    if (i !== cur) return goTo(i);
    if (!lifted() && !wide.matches) return lift();
    const img = t.closest('.hero')?.querySelector('img');
    if (img && 'showModal' in viewer) openPhoto(img);
  });
  addEventListener('keydown', (e) => {
    if (viewer.open || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowRight') goTo(cur + 1, true);
    else if (e.key === 'ArrowLeft') goTo(cur - 1, true);
    else if (e.key === 'ArrowUp' && !lifted() && !wide.matches) sheet.scrollTo({ top: openTop() });
    else if ((e.key === 'ArrowDown' || e.key === 'Escape') && lifted() && sheet.scrollTop <= openTop() + 1) sheet.scrollTo({ top: 0 });
    else return;
    e.preventDefault();
  });

  const grown = new ResizeObserver(fit); // 备选地点展开时，卡片变高
  slides.forEach((s) => grown.observe(s));
  let size = '';
  new ResizeObserver(() => {
    const next = `${innerWidth}x${innerHeight}`;
    if (next === size) return;
    size = next;
    measure();
    fit();
    deck.scrollTo({ left: Math.max(0, cur + 1) * step(), behavior: 'instant' });
    map.resize();
    wake();
  }).observe(sheet);

  // ── 打开：行程当天直接到此刻这一站，否则从封面开始 ──
  let live = stopAt(trip, Date.now());
  const first = live >= 0 ? live : clamp(Number(location.hash.slice(1)) || 0, 0, stops.length) - 1;
  deck.scrollTo({ left: (first + 1) * step(), behavior: 'instant' });
  frame(performance.now());
  if (first < 0) {
    map.play(1500);
    if (!still.matches) ribbon.animate([{ clipPath: 'inset(0 100% 0 0 round 13px)' }, { clipPath: 'inset(0 0 0 0 round 13px)' }], { duration: 1500, easing: 'cubic-bezier(.65, 0, .35, 1)' });
    if (!still.matches && !wide.matches && !memo.get('hinted')) { // 只提示一次：卡片可以往上拉
      memo.set('hinted', '1');
      body.animate([{ transform: 'none' }, { transform: 'translateY(-26px)', offset: 0.4 }, { transform: 'none' }], { duration: 900, delay: 1900, easing: 'cubic-bezier(.45, 0, .3, 1)' });
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    paintNow();
    const n = stopAt(trip, Date.now());
    if (n !== live && n >= 0) goTo(n);
    live = n;
  });
}
