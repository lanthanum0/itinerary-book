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

$('.back').append(icon('back'));
$('.back').addEventListener('click', (e) => {
  if (!document.referrer.startsWith(new URL('./', location.href).href) || document.referrer.includes('trip.html')) return;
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
  const viewer = /** @type {HTMLDialogElement} */ ($('#viewer'));
  const wide = matchMedia('(min-width: 860px), (orientation: landscape) and (max-height: 520px)'), still = matchMedia('(prefers-reduced-motion: reduce)');

  // ── 勾选只存在本机 ──
  const store = `trip:${trip.id}`;
  /** @type {Set<string>} */
  const done = new Set(JSON.parse(localStorage.getItem(store) ?? '[]'));
  const toggle = (/** @type {string} */ key) => {
    if (!done.delete(key)) done.add(key);
    localStorage.setItem(store, JSON.stringify([...done]));
    return done.has(key);
  };

  // ── 内容 ──
  /** @param {Note} n @param {string} key */
  const fact = (n, key) => {
    const text = h('span', {}, [n.text].flat().map((t) => h('span', {}, t)));
    if (!n.todo) return h('p', { class: 'fact' }, icon(n.icon), text);
    const el = h('button', { class: 'fact todo', role: 'checkbox', 'aria-checked': String(done.has(key)) }, icon(done.has(key) ? 'check' : n.icon), text);
    el.addEventListener('click', () => {
      const yes = toggle(key), mark = icon(yes ? 'check' : n.icon);
      if (yes) { mark.classList.add('drawn'); mark.firstElementChild?.setAttribute('pathLength', '1'); }
      el.setAttribute('aria-checked', String(yes));
      el.firstChild.replaceWith(mark);
    });
    return el;
  };
  /** @param {Place} p @param {string} [label] @param {string} [mode] */
  const go = (p, label, mode) => h('a', { class: 'go', href: navLink(trip, p, mode), target: '_blank', rel: 'noopener', title: '导航', 'aria-label': `导航到${p.name}${label ? `，${label.replace('′', ' 分钟')}` : ''}` }, icon('go'), label && num(label));
  /** @param {{photo?: string, alt: string}} p */
  const photo = (p) => p.photo && h('img', { src: p.photo, alt: p.alt, loading: 'lazy', decoding: 'async', draggable: 'false', onerror: (/** @type {Event} */ e) => /** @type {Element} */ (e.target).remove() });

  /** @param {Stop} s */
  const stopCard = (s) => h('li', { class: 'slide' },
    h('div', { class: 'hero', style: `background:${skyGradient(s.t0, s.t1, s.at, '180deg')}` }, photo(s),
      h('div', { class: 'cap' }, h('time', { class: 'num' }, s.start, s.end && h('small', {}, s.end)), h('h2', {}, s.name)),
      go(s, s.leg ? `${s.leg.min}′` : '', s.leg?.mode)),
    h('div', { class: 'facts' },
      s.leg && h('p', { class: `fact leg-in ${s.leg.indoor ? 'in' : ''}` }, icon(s.leg.mode), h('span', {}, h('b', { class: 'num' }, dist(s.leg.m)), s.leg.via)),
      s.notes.map((n, k) => fact(n, `${s.key}#${k}`)),
      s.options.map((o, k) => h('section', { class: 'option', onclick: (/** @type {Event} */ e) => { if (!(/** @type {Element} */ (e.target).closest('a'))) { lower(); map.showOption(s.i, k); } } },
        photo(o) || h('i'), h('h3', {}, o.name), go(o, '', 'car'), h('div', { class: 'facts' }, o.notes.map((n) => fact(n, '')))))));

  /** @param {Stop} s */
  const row = (s) => [
    s.leg && h('div', { class: `hop ${s.leg.indoor ? 'in' : ''}` }, h('i'), num(`${s.leg.min}′`)),
    h('button', { class: 'row', onclick: () => { lower(); goTo(s.i); } }, num(s.start),
      h('span', { class: `dot ${dark(s) ? 'dark' : ''}`, style: `background:${sky(altitude(mid(s), s.at))}` }, icon(s.icon)), h('span', {}, s.name)),
  ];
  const coverCard = () => {
    const down = trip.days.length === 1 && sunset(trip.days[0].midnight, stops[0].at);
    const hhmm = (/** @type {number} */ t) => { const m = Math.round((t - trip.days[0].midnight) / 6e4); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
    const label = h('output', {});
    const img = trip.cover && photo({ photo: trip.cover, alt: trip.title });
    img?.style.setProperty('view-transition-name', 'cover');
    return h('li', { class: 'slide cover' },
      h('div', { class: 'hero', style: `background:${skyGradient(stops[0].t0, stops[stops.length - 1].t1, stops[0].at, '160deg')}` }, img,
        h('div', { class: 'cap' }, h('h1', {}, trip.title),
          h('p', {}, num(dates(trip)), trip.meters > 0 && h('span', {}, icon('walk'), num(dist(trip.meters))), down && h('span', { title: '日落' }, icon('sunset'), num(hhmm(down)))))),
      h('div', { class: 'facts' },
        trip.days.map((d) => h('div', { class: 'day' }, trip.days.length > 1 && h('h3', { class: 'num' }, shortDate(d.date)), d.stops.map(row))),
        trip.notes.length > 0 && h('div', { class: 'notes' }, trip.notes.map((n, k) => fact(n, `trip#${k}`))),
        trip.pack.length > 0 && h('div', { class: 'pack' }, trip.pack.map((p) => h('button', {
          role: 'checkbox', title: p.name, 'aria-label': p.name, 'aria-checked': String(done.has(`pack:${p.name}`)),
          onclick: (/** @type {Event} */ e) => { /** @type {Element} */ (e.currentTarget).setAttribute('aria-checked', String(toggle(`pack:${p.name}`))); label.textContent = p.name; },
        }, icon(p.icon))), label),
        h('button', { class: 'print', title: '打印或存为 PDF', 'aria-label': '打印或存为 PDF', onclick: () => print() }, icon('print'))));
  };

  const slides = [coverCard(), ...stops.map(stopCard)];
  deck.append(...slides);
  slides.slice(0, 3).forEach((s) => s.querySelector('img')?.setAttribute('loading', 'eager'));

  // ── 进度 p：卡片滑到哪，一切就到哪。0 是封面，k 是第 k 站 ──
  let cur = -2, p = 0, jumped = false, raf = 0, rest = 0;
  /** @type {import('./data.js').Day | null} */
  let day = null;
  /** @type {{l: number, r: number, c: number, i: number}[]} */
  let cells = [];
  const step = () => slides[1].offsetLeft - slides[0].offsetLeft;
  const peek = () => sheet.clientHeight - gap.offsetHeight;
  const lifted = () => !wide.matches && sheet.scrollTop > 40;
  const lower = () => { if (!wide.matches) sheet.scrollTo({ top: 0, behavior: 'smooth' }); };
  const openTop = () => gap.offsetHeight - parseFloat(getComputedStyle(body).scrollMarginTop);

  const map = createMap($('#map'), trip, {
    pick: (i) => goTo(i),
    empty: () => (lifted() ? lower() : goTo(-1)),
    inset: () => (wide.matches ? { top: 0, bottom: 0, left: sheet.offsetWidth, strip: 0 } : { top: 44, bottom: peek(), left: 0, strip: gap.offsetHeight - openTop() - 48 }),
  });

  const wake = () => { raf ||= requestAnimationFrame(frame); };
  function frame(/** @type {number} */ now) {
    raf = 0;
    p = clamp(deck.scrollLeft / step(), 0, slides.length - 1);
    const i = Math.round(p) - 1;
    if (i !== cur) arrive(i);
    paintLens();
    const k = wide.matches ? 0 : clamp(sheet.scrollTop / Math.max(1, openTop()), 0, 1);
    veil.style.opacity = String(k);
    document.body.classList.toggle('deep', sheet.scrollTop > (wide.matches ? 40 : openTop() + 24));
    const busy = config.fly ? map.follow(p, k, now, jumped) : map.follow(Math.round(p), Math.round(k), now, false);
    jumped = false;
    if (busy) wake();
  }

  /** 换到第 i 站时变的东西：天色、点、网址、卡片高度。 @param {number} i */
  function arrive(i) {
    const s = stops[i];
    cur = i;
    root.dataset.light = s ? light(altitude(mid(s), s.at)) : 'day';
    $('meta[name=theme-color]').setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim());
    map.mark(i);
    map.tint();
    drawRibbon(s);
    if (lifted() && sheet.scrollTop > openTop()) sheet.scrollTo({ top: openTop(), behavior: 'smooth' });
    deck.style.height = `${Math.max(deck.offsetHeight, slides[i + 1].offsetHeight)}px`;
    clearTimeout(rest);
    rest = setTimeout(() => {
      deck.style.height = `${slides[cur + 1].offsetHeight}px`;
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
    if (i === cur && Math.abs(deck.scrollLeft - left) < 1) { jumped = true; return wake(); }
    jumped = true;
    deck.scrollTo({ left, behavior: 'instant' });
    const card = slides[i + 1];
    card.classList.remove('swap'); void card.offsetWidth; card.classList.add('swap');
    wake();
  }

  // ── 天光轴 ──
  /** @param {Stop | undefined} s */
  function drawRibbon(s) {
    const byDay = trip.days.length > 1 && !s, want = byDay ? null : s?.day ?? trip.days[0];
    if (want !== day || !ribbon.childElementCount) {
      day = want;
      const strip = (/** @type {string} */ cls) => h('div', { class: `cells ${cls}`, 'aria-hidden': 'true', style: `--n:${(want?.stops ?? trip.days).length}` }, want
        ? want.stops.map((x) => h('i', { class: `cell ${dark(x) ? 'dark' : ''}`, 'data-i': x.i, style: `--w:${Math.max(1, (x.t1 - x.t0) / 6e4)};background:${skyGradient(x.t0, x.t1, x.at)}` }, icon(x.icon)))
        : trip.days.map((d) => h('i', { class: 'cell num', 'data-i': d.stops[0].i, style: `--w:1;background:${skyGradient(d.stops[0].t0, d.stops[d.stops.length - 1].t1, d.stops[0].at)}` }, d.date.slice(8).replace(/^0/, ''))));
      ribbon.replaceChildren(strip('dim'), strip('lit'));
      measure();
    }
    ribbon.setAttribute('aria-valuemax', String(stops.length));
    ribbon.setAttribute('aria-valuenow', String((s?.i ?? -1) + 1));
    ribbon.setAttribute('aria-valuetext', s ? `${s.start} ${s.name}` : trip.title);
  }
  function measure() {
    cells = [.../** @type {NodeListOf<HTMLElement>} */ (ribbon.querySelectorAll('.lit .cell'))].map((c) => ({ l: c.offsetLeft, r: c.offsetLeft + c.offsetWidth, c: c.offsetLeft + c.offsetWidth / 2, i: Number(c.dataset.i) }));
    paintNow();
  }
  /** 亮的那一格跟着手指走；封面时整条都亮。 */
  function paintLens() {
    const lit = /** @type {HTMLElement} */ (ribbon.lastElementChild?.classList.contains('now') ? ribbon.children[1] : ribbon.lastElementChild), w = ribbon.offsetWidth;
    if (!day) { lit.style.clipPath = 'none'; return; }
    const spot = (/** @type {number} */ k) => (k < 1 ? { l: 0, r: w } : cells.find((c) => c.i === k - 1) ?? (k - 1 < cells[0].i ? cells[0] : cells[cells.length - 1]));
    const k = Math.floor(p), t = p - k, a = spot(k), b = spot(Math.min(k + 1, slides.length - 1));
    const l = a.l + (b.l - a.l) * t, r = a.r + (b.r - a.r) * t;
    lit.style.clipPath = `inset(0 ${w - r}px 0 ${l}px round 9px)`;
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
  /** @type {{x: number, live: boolean} | null} */
  let drag = null;
  ribbon.addEventListener('pointerdown', (e) => { if (e.isPrimary) drag = { x: e.clientX, live: false }; });
  ribbon.addEventListener('pointermove', (e) => {
    if (!drag || !day) return;
    if (!drag.live) {
      if (Math.abs(e.clientX - drag.x) < 5) return;
      drag.live = true;
      ribbon.setPointerCapture(e.pointerId);
      deck.style.scrollSnapType = 'none';
      if (Math.abs(progressAt(e.clientX) - p) > 0.6) jumped = true;
    }
    deck.scrollLeft = progressAt(e.clientX) * step();
    wake();
  });
  const release = (/** @type {PointerEvent} */ e) => {
    if (!drag) return;
    if (drag.live) {
      deck.scrollTo({ left: Math.round(p) * step(), behavior: still.matches ? 'instant' : 'smooth' });
      setTimeout(() => { if (!drag) deck.style.scrollSnapType = ''; }, 420);
    } else if (e.type === 'pointerup') {
      const x = e.clientX - ribbon.getBoundingClientRect().left;
      goTo((cells.find((c) => x < c.r + 1) ?? cells[cells.length - 1]).i);
    }
    drag = null;
  };
  ribbon.addEventListener('pointerup', release);
  ribbon.addEventListener('pointercancel', release);

  deck.addEventListener('scroll', wake, { passive: true });
  sheet.addEventListener('scroll', wake, { passive: true });

  deck.addEventListener('click', (e) => {
    const t = /** @type {Element} */ (e.target), i = slides.findIndex((s) => s.contains(t)) - 1;
    if (t.closest('a, button, .option') || i < -1) return;
    if (i !== cur) return goTo(i);
    if (!lifted() && !wide.matches) return sheet.scrollTo({ top: openTop(), behavior: 'smooth' });
    const img = t.closest('.hero')?.querySelector('img');
    if (!img) return;
    /** @type {HTMLImageElement} */ (viewer.firstElementChild).src = img.src;
    /** @type {HTMLElement} */ (viewer.lastElementChild).textContent = img.alt;
    viewer.showModal();
  });
  viewer.addEventListener('click', () => viewer.close());
  addEventListener('keydown', (e) => {
    if (viewer.open || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowRight') goTo(cur + 1, true);
    else if (e.key === 'ArrowLeft') goTo(cur - 1, true);
    else if (e.key === 'ArrowUp' && !lifted() && !wide.matches) sheet.scrollTo({ top: openTop() });
    else if ((e.key === 'ArrowDown' || e.key === 'Escape') && lifted() && sheet.scrollTop <= openTop() + 1) sheet.scrollTo({ top: 0 });
    else return;
    e.preventDefault();
  });

  let size = '';
  new ResizeObserver(() => {
    const next = `${innerWidth}x${innerHeight}`;
    if (next === size) return;
    size = next;
    measure();
    deck.style.height = `${slides[Math.max(0, cur + 1)].offsetHeight}px`;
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
    if (!still.matches && !wide.matches && !localStorage.getItem('hinted')) { // 只提示一次：卡片可以往上拉
      localStorage.setItem('hinted', '1');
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
