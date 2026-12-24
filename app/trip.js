// @ts-check
import { config } from './config.js';
import { loadTrip, navLink, stopAt } from './data.js';
import { dates, dist, h, num, shortDate, stay } from './dom.js';
import { icon } from './icons.js';
import { createMap, snapshot } from './map.js';
import { altitude, light, sky, skyGradient, sunset } from './sun.js';
import { curtain } from './sweep.js';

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
  // 新标签页里打开的没有上一页，就让链接照常去首页
  if (history.length < 2 || !from || from.origin !== location.origin || from.pathname.replace(/index\.html$/, '') !== new URL('./', location.href).pathname) return;
  e.preventDefault();
  history.back(); // 从首页来的就退回去，封面照片会原路收回
});
loadTrip(new URLSearchParams(location.search).get('id') ?? '').then(start, (e) => {
  console.error(e);
  const gone = /( 404|bad trip id)$/.test(e.message);
  document.body.append(h('a', { class: 'missing', href: gone ? './' : location.href }, icon('route'), gone ? '没有找到这个行程' : '行程没打开，点这里重试'));
});

/** @param {import('./data.js').Trip} trip */
function start(trip) {
  document.title = `${trip.title} · 行程本`;
  const { stops } = trip;
  const sheet = $('#sheet'), body = $('.body'), gap = $('.gap'), shelf = $('#shelf'), deck = $('#deck'), ribbon = $('#ribbon');
  const wide = matchMedia('(min-width: 860px), (orientation: landscape) and (max-height: 520px)');

  /** 每张卡片是什么天色：封面算白天，站点看停留到一半时太阳多高。 */
  const tones = ['day', ...stops.map((s) => light(altitude(mid(s), s.at)))];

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
  const go = (p, leg) => h('a', { class: 'go', href: navLink(trip, p, leg === undefined ? 'car' : leg?.mode), target: '_blank', rel: 'noopener', title: '导航', 'aria-label': `导航到${p.name}` }, icon('go'));
  /** @param {{photo?: string, focus?: number[], alt: string}} p */
  const photo = (p) => p.photo && h('img', { src: p.photo, alt: p.alt, style: p.focus?.length ? `--focus:${p.focus[0]}% ${p.focus[1]}%;--zoom:${p.focus[2] ?? 1}` : false, loading: 'lazy', decoding: 'async', draggable: 'false', onerror: (/** @type {Event} */ e) => /** @type {Element} */ (e.target).remove() });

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
      // 详情在屏幕外的话往上带一段，地图还要看得到那家店，所以最多带 100。等展开完、高度不再变了再滚，不然会被打断
      const bring = (/** @type {number} */ tall) => setTimeout(() => {
        if (!el.classList.contains('open') || held) return;
        if (el.offsetHeight !== tall) return bring(el.offsetHeight);
        const over = el.getBoundingClientRect().bottom - sheet.clientHeight + 14;
        if (over > 0) sheet.scrollTo({ top: sheet.scrollTop + Math.min(over, 100), behavior: glide() });
      }, 100);
      if (yes) bring(-1);
    });
    return el;
  };
  /** 收起第 n 张卡里点开的备选。返回有没有收。 @param {number} n */
  const closeOptions = (n) => {
    const open = slides[n]?.querySelectorAll('.option.open') ?? [];
    open.forEach((/** @type {Element} */ x) => { x.classList.remove('open'); x.querySelector('button')?.setAttribute('aria-expanded', 'false'); });
    return open.length > 0;
  };

  /** 怎么从上一站过来：走几分钟、多少米。 @param {import('./data.js').Leg} l */
  const way = (l) => [icon(l.mode), l.min > 0 && [num(l.min), ' 分'], l.min > 0 && l.m > 0 && ' · ', l.m > 0 && num(dist(l.m))];

  /** @param {Stop} s */
  const stopCard = (s) => h('li', { class: 'slide', 'data-light': tones[s.i + 1] },
    h('div', { class: 'hero' }, photo(s), mark(s),
      h('div', { class: 'cap' },
        h('p', { class: 'when' }, h('time', { class: 'num' }, s.start), s.end && [h('i', {}, '–'), h('time', { class: 'num' }, s.end)], s.end && h('b', {}, stay(s))),
        h('h2', {}, s.name), s.leg && h('p', { class: `how ${s.leg.indoor ? 'in' : ''}` }, way(s.leg))),
      go(s, s.leg)),
    h('div', { class: 'facts' },
      s.leg?.via && h('p', { class: `fact leg-in ${s.leg.indoor ? 'in' : ''}` }, icon(s.leg.mode), h('span', {}, s.leg.via)),
      s.notes.map((n, k) => fact(n, `${s.key}#${k}`)),
      s.options.map((o, k) => option(s, o, k))));

  /** @param {Stop} s */
  const row = (s) => [
    s.leg && h('p', { class: `hop ${s.leg.indoor ? 'in' : ''}` }, h('i'), h('span', {}, way(s.leg))),
    h('button', { class: 'row', onclick: () => { goTo(s.i, true); requestAnimationFrame(lower); } }, num(s.start),
      h('span', { class: `dot ${dark(s) ? 'dark' : ''}`, style: `background:${sky(altitude(mid(s), s.at))}` }, icon(s.icon)), h('span', {}, s.name), h('small', {}, stay(s, true))),
  ];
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
    const label = h('output', {}), img = trip.cover && photo({ photo: trip.cover, focus: trip.focus, alt: trip.title });
    img?.style.setProperty('view-transition-name', 'cover');
    return h('li', { class: 'slide cover', 'data-light': tones[0] },
      h('div', { class: 'hero' }, img,
        h('div', { class: 'cap' }, h('h1', {}, trip.title),
          h('p', {}, num(dates(trip)), trip.meters > 0 && h('span', {}, icon('walk'), num(dist(trip.meters))), down && h('span', { title: '日落' }, icon('sunset'), num(hhmm(down)))))),
      h('div', { class: 'facts' },
        trip.days.map((d) => h('div', { class: 'day' }, trip.days.length > 1 && h('h3', { class: 'num' }, shortDate(d.date)), d.stops.map(row))),
        trip.notes.length > 0 && h('div', { class: 'notes' }, trip.notes.map((n, k) => fact(n, `trip#${k}`))),
        trip.pack.length > 0 && h('div', { class: 'pack' }, trip.pack.map((p) => packed(p, label)), label)));
  };

  // ── 进度 p：卡片滑到哪，一切就到哪。0 是封面，k 是第 k 站 ──
  let cur = -2, p = 0, jumped = true, raf = 0, rest = 0, last = 0, held = false;
  /** @type {import('./data.js').Day | null} */
  let day = null;
  /** @type {{l: number, r: number, c: number, i: number}[]} */
  let cells = [];
  const slides = [coverCard(), ...stops.map(stopCard)];
  deck.append(...slides);
  slides.slice(0, 3).forEach((s) => s.querySelector('img')?.setAttribute('loading', 'eager'));

  /** 一张卡占多宽，带小数。 */
  const step = () => slides[1].getBoundingClientRect().left - slides[0].getBoundingClientRect().left;
  const peek = () => sheet.clientHeight - gap.offsetHeight;
  const lifted = () => !wide.matches && sheet.scrollTop > 40;
  /** 拉起后，地图留多高；再往上推，天光轴最多到离顶多远。 */
  const strip = () => parseFloat(getComputedStyle(body).scrollMarginTop), rim = () => parseFloat(getComputedStyle(/** @type {HTMLElement} */ (ribbon.parentElement)).paddingTop);
  const openTop = () => gap.offsetHeight - strip();
  const lower = () => { if (!wide.matches) sheet.scrollTo({ top: 0, behavior: glide() }); };
  const lift = () => sheet.scrollTo({ top: openTop(), behavior: glide() });
  const base = () => (wide.matches ? 0 : openTop());
  /** 露出多高的卡片，正好滚到第 n 张的末尾。卡片组本身一直是最高那张的高度，横滑途中不变，iPhone 就没有机会重新吸附。 @param {number} n */
  const reach = (n) => {
    const card = slides[n], tall = [...card.children].reduce((a, x) => a + /** @type {HTMLElement} */ (x).offsetHeight, 0) + parseFloat(getComputedStyle(card).paddingBottom);
    if (wide.matches) return tall + 28;
    const room = peek() + openTop() - shelf.offsetTop, over = tall - room, full = strip() - rim();
    return room + (over > full - 52 ? Math.max(over, full) : Math.max(0, over)); // 别停在正好压着两个按钮的位置，索性让天光轴到顶
  };
  /** @param {number} px */
  const fit = (px) => { if (shelf.style.height !== `${px}px`) shelf.style.height = `${px}px`; };
  let seat = 0, home = 0, raised = 0, off = false, seen = 0; // seat：现在坐着的那张卡；home：上次真正停稳的那张；off：离开座位了；seen：上一帧抽屉滚到哪
  /** 往下看过之后横滑：隔壁的卡垫高同样多，滑进来时头图正好对着眼睛。离开座位那一刻垫一次，途中不再变，坐下就撤。 @param {number} px */
  const level = (px) => {
    if (px === raised) return;
    raised = px;
    slides.forEach((s, n) => { s.style.translate = px && n !== seat ? `0 ${px}px` : ''; });
  };
  /** 坐下：垫高多少就往回滚多少，在同一帧里抵掉，看不出跳；途中又往上推的部分留着。天光轴自己滑回原位。 */
  const land = () => {
    const bar = /** @type {HTMLElement} */ (ribbon.parentElement), was = bar.getBoundingClientRect().top;
    if (cur + 1 !== seat) {
      seat = cur + 1;
      if (raised) sheet.scrollTop -= raised;
    }
    level(0);
    fit(reach(seat));
    const gone = was - bar.getBoundingClientRect().top;
    if (Math.abs(gone) > 2 && !still.matches) bar.animate([{ transform: `translateY(${gone}px)` }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.32, .72, 0, 1)' });
  };
  /** 整页换天色：天光轴、菜单、浏览器顶栏。卡片本来就是自己的颜色，地图边滑边刷，都不用管。 */
  const dress = () => {
    const tone = tones[cur + 1];
    if (root.dataset.light !== tone) root.dataset.light = tone;
    $('meta[name=theme-color]').setAttribute('content', getComputedStyle(root).getPropertyValue('--ground').trim());
  };
  /** 停下来了，但没停在整站或整档上：自己补到位。iPhone 上点一下、或者别的打断，都会让系统的吸附停在半路。 */
  let tries = 0;
  const nudge = () => {
    const q = deck.scrollLeft / step(), way = Math.sign(q - home), to = clamp(Math.round(q + way * 0.3), 0, slides.length - 1); // 朝滑的方向，过两成就算换
    const extra = to === seat ? 0 : raised, top = sheet.scrollTop - extra, high = base(), half = !wide.matches && top > 2 && top < high - 2; // 垫高的部分坐下时会退掉，先不算
    if (drag?.live) return false; // 鼠标还拖着天光轴
    if ((Math.abs(q - to) < 0.01 && !half) || tries > 4) { tries = 0; deck.style.scrollSnapType = ''; return false; } // 拖天光轴时关掉的系统吸附，到位了才打开，不然会硬跳过去
    tries++;
    const behavior = tries > 2 ? 'instant' : glide();
    if (Math.abs(q - to) >= 0.01) deck.scrollTo({ left: to * step(), behavior });
    if (half) sheet.scrollTo({ top: (top > high / 2 ? high : 0) + extra, behavior });
    rest = setTimeout(check, 420);
    return true;
  };
  /** 坐稳：收起别的卡里点开的备选，换天色，改网址。改布局的事都在这时做；滑动途中一动布局，iPhone 就会断掉吸附，停在半路。 */
  const sit = () => {
    clearTimeout(rest);
    if (nudge()) return;
    land();
    home = seat;
    slides.forEach((_, n) => { if (n !== seat && closeOptions(n)) map.option(n - 1, -1); });
    dress();
    const hash = stops[cur] ? `#${cur + 1}` : '';
    if (location.hash !== hash) history.replaceState(history.state, '', location.pathname + location.search + hash);
    wake();
  };
  /** 140 毫秒没有动静才算停下；手指按着的时候不算。 */
  const settle = () => { clearTimeout(rest); if (!held) rest = setTimeout(check, 140); };
  /** 手机忙着画地图时也会一时没有动静，卡片其实还在滑。所以再看两帧，位置真没变才坐稳。 */
  const check = () => {
    const x = deck.scrollLeft, y = sheet.scrollTop, mine = rest;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (mine !== rest || held) return; // 期间又动了，那边会重新计时
      if (x === deck.scrollLeft && y === sheet.scrollTop) sit(); else settle();
    }));
  };

  const map = createMap($('#map'), trip, {
    pick: (i) => goTo(i),
    option: (i, k) => {
      const el = slides[i + 1].querySelectorAll('.option')[k];
      if (!el.classList.contains('open')) el.querySelector('button')?.click();
      if (!wide.matches) lift();
    },
    empty: () => (lifted() ? lower() : goTo(-1)),
    inset: (high) => (wide.matches ? { top: 44, bottom: 0, left: sheet.offsetWidth } : high ? { top: rim() + 6, bottom: sheet.clientHeight - strip() + 8, left: 0 } : { top: 44, bottom: peek() + 8, left: 0 }),
    credit: (names) => $('#credit').replaceChildren(...names.flatMap(([text, url], i) => [i ? ' ' : '', url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, text) : text])),
    tone: (i) => tones[i],
    sweep: (tone, s) => {
      const node = shade.hold.firstElementChild ?? shade.hold.appendChild(h('i'));
      if (s && node.dataset.light !== s.to) node.dataset.light = s.to;
      shade.draw(s?.e ?? 0, s?.side ?? 0, sheet.offsetWidth);
      // 天色刷过谁，谁就换
      for (const { el, x } of [...floats, bar, { el: $('#shade'), x: NaN }]) { const t = s && (s.side > 0 ? x > s.e : x < s.e) ? s.to : tone; if (el.dataset.light !== t) el.dataset.light = t; }
      $('#credit').classList.toggle('gone', !!s);
    },
  });
  const shade = curtain();
  $('#shade').append(shade.out);
  /** 浮在地图上的东西，天色刷到它们各自的中点就换。 */
  const floats = [$('.back'), $('#credit'), $('#more')].map((el) => ({ el, x: 0 }));
  const bar = { el: /** @type {HTMLElement} */ (ribbon.parentElement), x: 0 }; // 天光轴看「总览」那一格
  const place = () => { for (const f of floats) { const r = f.el.getBoundingClientRect(); f.x = r.x + r.width / 2; } bar.x = ribbon.getBoundingClientRect().x + 23; };
  place();

  const wake = () => { raf ||= requestAnimationFrame(frame); };
  function frame(/** @type {number} */ now) {
    raf = requestAnimationFrame(frame); // 先排好下一帧，排在地图库自己的绘制前面：它的那次就会取消，一帧只画一遍
    const want = clamp(deck.scrollLeft / step(), 0, slides.length - 1);
    // 滚动事件来得不匀，直接照搬会一顿一顿；让进度很快地追上去，看起来就是匀的
    const dt = Math.min(50, now - last);
    last = now;
    p = jumped || Math.abs(want - p) < 0.0015 ? want : p + (want - p) * (1 - Math.exp(-dt / 45));
    const i = Math.round(want) - 1, k = wide.matches ? 0 : clamp(sheet.scrollTop / Math.max(1, openTop()), 0, 1);
    if (i !== cur) arrive(i);
    const top = sheet.scrollTop, away = Math.abs(want - seat) > 0.01; // 一格宽常带小数，滚动位置却是整数，停稳了也会差一点点
    if (away && !off) level(Math.max(0, top - base()));
    // 刚滑到位、还没坐稳，手指就往上推了：马上坐下，不然能推多高还是按上一张卡算的
    if (held && away && top !== seen && Math.abs(want - cur - 1) < 0.01 && !wide.matches) land();
    off = Math.abs(want - seat) > 0.01;
    seen = sheet.scrollTop;
    document.body.classList.toggle('deep', sheet.scrollTop > (wide.matches ? 40 : openTop() + strip() - rim() - 52)); // 天光轴快碰到两个按钮了
    paintLens();
    // 关掉 fly-to 时，地图等卡片坐稳了再换，中途不动
    const busy = config.fly ? map.follow(p, k, now, jumped) : map.follow(seat, Math.round(k), now, jumped);
    jumped = false;
    if (!busy && p === want) { cancelAnimationFrame(raf); raf = 0; }
  }

  /** 滑过一半：换点和天光轴的读数，重的事留给 sit。 @param {number} i */
  function arrive(i) {
    const first = cur === -2;
    cur = i;
    map.mark(i);
    drawRibbon(stops[i]);
    if (first) { home = seat = i + 1; dress(); }
    settle();
  }

  /** 直接去第 i 站。隔壁就滑过去，远的就飞过去。 @param {number} i @param {boolean} [snap] */
  function goTo(i, snap) {
    i = clamp(i, -1, stops.length - 1);
    const left = (i + 1) * step();
    if (!snap && Math.abs(i - cur) === 1 && !still.matches) return deck.scrollTo({ left, behavior: 'smooth' });
    jumped = true;
    if (i !== cur || Math.abs(deck.scrollLeft - left) >= 1) {
      level(Math.max(0, sheet.scrollTop - base()));
      deck.scrollTo({ left, behavior: 'instant' });
      const card = slides[i + 1];
      card.classList.remove('swap'); void card.offsetWidth; card.classList.add('swap');
      arrive(i);
      sit();
    }
    wake();
  }

  // ── 天光轴 ──
  /** @type {{x: number, live: boolean, far: boolean} | null} */
  let drag = null;
  const lens = h('b', { class: 'lens' });
  /** @param {Stop | undefined} s */
  function drawRibbon(s) {
    const byDay = trip.days.length > 1 && !s, want = byDay ? null : s?.day ?? trip.days[0];
    if ((want !== day && !drag?.live) || !ribbon.childElementCount) { // 拖着的时候不换天，不然手指下的格子会变
      day = want;
      ribbon.replaceChildren(h('div', { class: 'cells', 'aria-hidden': 'true', style: `--n:${(want?.stops ?? trip.days).length}` }, h('i', { class: 'cell all', 'data-i': -1 }, '总览'), want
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
  /** 框跟着手指在格子之间滑。 */
  function paintLens() {
    const spot = (/** @type {number} */ k) => cells.find((c) => c.i === k - 1) ?? (day ? (k - 1 < day.stops[0].i ? cells[k ? 1 : 0] : cells[cells.length - 1]) : cells[0]);
    const k = Math.floor(p), t = p - k, a = spot(k), b = spot(Math.min(k + 1, slides.length - 1));
    const l = a.l + (b.l - a.l) * t, w = a.r - a.l + (b.r - b.l - a.r + a.l) * t, span = Math.max(w, 30); // 太窄的格子框放宽一点，不顶着图标
    lens.style.transform = `translateX(${clamp(l - (span - w) / 2, 0, ribbon.clientWidth - span)}px)`;
    lens.style.width = `${span}px`;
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
    if (b.i - a.i > 1) return (x < (a.c + b.c) / 2 ? a : b).i + 1; // 总览和第二天之间隔着别的天，不从中间扫过
    return a.i + 1 + ((x - a.c) / (b.c - a.c)) * (b.i - a.i);
  };
  ribbon.addEventListener('pointerdown', (e) => { if (e.isPrimary) drag = { x: e.clientX, live: false, far: false }; });
  ribbon.addEventListener('pointermove', (e) => {
    if (!drag || !e.isPrimary) return;
    if (!e.buttons) { drag = null; return; } // 鼠标在别处松开了
    if (!drag.live) {
      if (Math.abs(e.clientX - drag.x) < 5) return;
      drag.far = true;
      if (!day) return; // 多天的封面上一格是一天，只能点
      drag.live = true;
      ribbon.setPointerCapture(e.pointerId);
      deck.style.scrollSnapType = 'none';
    }
    const to = progressAt(e.clientX);
    if (Math.abs(to - p) > 0.6) jumped = true;
    deck.scrollLeft = to * step();
    wake();
  });
  const release = (/** @type {PointerEvent} */ e) => {
    if (!drag || !e.isPrimary) return;
    if (drag.live) {
      deck.scrollTo({ left: Math.round(deck.scrollLeft / step()) * step(), behavior: glide() });
      settle();
    } else if (e.type === 'pointerup' && !drag.far) {
      const x = e.clientX - ribbon.getBoundingClientRect().left;
      goTo((cells.find((c) => x < c.r + 1) ?? cells[cells.length - 1]).i);
    }
    drag = null;
    drawRibbon(stops[cur]);
  };
  ribbon.addEventListener('pointerup', release);
  ribbon.addEventListener('pointercancel', release);

  deck.addEventListener('scroll', () => { settle(); wake(); }, { passive: true });
  for (const type of ['touchstart', 'touchend', 'touchcancel']) document.addEventListener(type, (e) => {
    held = /** @type {TouchEvent} */ (e).touches.length > 0;
    // 上一张往下看过，刚滑到位、还没坐稳就又按下：趁手指还没推，先坐下。还在半路上就不动布局
    const q = deck.scrollLeft / step();
    if (type === 'touchstart' && raised && cur + 1 !== seat && Math.abs(q - Math.round(q)) < 0.01) land();
    settle();
  }, { passive: true, capture: true });
  sheet.addEventListener('scroll', () => { settle(); wake(); }, { passive: true });

  // ── 右上角菜单：分享、长截图、PDF ──
  const more = $('#more'), actions = $('#actions'), away = $('#away'), toast = $('#toast');
  let hush = 0;
  const say = (/** @type {string} */ text) => { toast.textContent = text; toast.classList.add('show'); clearTimeout(hush); hush = setTimeout(() => toast.classList.remove('show'), 2200); };
  const menu = (/** @type {boolean} */ open) => { for (const el of [actions, away]) el.classList.toggle('open', open); more.setAttribute('aria-expanded', String(open)); };
  /** 全程地图只画一次，两种导出共用；没画成就下次重画。 @type {ReturnType<typeof snapshot> | null} */
  let shot = null;
  let miss = 0; // Safari 会记住没下载成的模块，换个地址才肯重新下载
  const exportAs = (/** @type {'longImage' | 'pdfFile'} */ kind, /** @type {string} */ name) => async () => {
    /** @type {typeof import('./poster.js')} */
    const poster = await import(miss ? `./poster.js?again=${miss}` : './poster.js').catch((e) => { miss++; throw e; });
    // 微信里存不了 PDF，不白等，直接告诉人去浏览器
    if (kind === 'pdfFile' && /MicroMessenger/i.test(navigator.userAgent)) return poster.deliver(new Blob([], { type: 'application/pdf' }), name);
    const image = await (shot ??= snapshot(trip)).catch((e) => { console.warn('导出时没有地图', e); shot = null; return null; });
    await poster.deliver(await poster[kind](trip, image), name);
  };
  const share = async () => {
    const url = `${location.origin}${location.pathname}?id=${encodeURIComponent(trip.id)}`; // 停在哪一站、后台开关都不带出去
    if (navigator.share) {
      try { return await navigator.share({ title: trip.title, url }); } catch (e) { if (/** @type {Error} */ (e).name === 'AbortError') return; }
    }
    const box = h('textarea', { readonly: true, style: 'position:fixed;top:0;opacity:0;font-size:16px' }); // 小于 16px，iPhone 会放大页面
    box.value = url;
    document.body.append(box);
    box.select();
    box.setSelectionRange(0, url.length);
    const ok = document.execCommand('copy'); // 局域网预览是 http，剪贴板接口用不了，走老办法
    box.remove();
    say(ok ? '链接已复制' : url);
  };
  actions.prepend(...[['share', '分享页面', share], ['image', '下载长截图', exportAs('longImage', `${trip.title}.jpg`)], ['pdf', '下载 PDF', exportAs('pdfFile', `${trip.title}.pdf`)]].map(([pic, text, run]) => {
    const el = h('button', { role: 'menuitem' }, icon(String(pic)), h('span', {}, text));
    el.addEventListener('click', async () => {
      for (const x of [el, more]) x.classList.add('busy'); // 菜单收起来也看得到还在做
      actions.setAttribute('aria-busy', 'true');
      try { await /** @type {() => Promise<void>} */ (run)(); menu(false); } catch (e) { console.error(e); say('没做成，再试一次'); }
      for (const x of [el, more]) x.classList.remove('busy');
      actions.removeAttribute('aria-busy');
    });
    return el;
  }));
  more.append(icon('menu'));
  more.addEventListener('click', () => menu(!actions.classList.contains('open')));
  for (const type of ['click', 'touchmove']) away.addEventListener(type, () => menu(false), { passive: true }); // 点别处只收菜单，不碰到下面的地图

  // ── 大图：从卡片里放大出来，往下一甩就收回去 ──
  const viewer = /** @type {HTMLDialogElement} */ ($('#viewer'));
  const big = /** @type {HTMLImageElement} */ (viewer.firstElementChild);
  /** @type {HTMLImageElement | null} */
  let shown = null;
  /** 平时的过渡名：封面照片要和首页接上，别的没有。 @param {HTMLElement} el */
  const idle = (el) => (el.closest('.cover') ? 'cover' : '');
  /** @param {() => void} change @param {HTMLElement} from @param {HTMLElement} to */
  const morph = (change, from, to) => {
    if (!document.startViewTransition || still.matches) return change();
    from.style.viewTransitionName = 'photo';
    document.startViewTransition(() => { from.style.viewTransitionName = ''; to.style.viewTransitionName = 'photo'; change(); })
      .finished.finally(() => { for (const el of [from, to]) el.style.viewTransitionName = idle(el); });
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
    const img = shown;
    shown = null;
    morph(() => { viewer.close(); big.style.transform = ''; }, big, img);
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
    if (e.key === 'Escape' && actions.classList.contains('open')) return menu(false);
    if (e.key === 'ArrowRight') goTo(cur + 1, true);
    else if (e.key === 'ArrowLeft') goTo(cur - 1, true);
    else if (e.key === 'ArrowUp' && !lifted() && !wide.matches) sheet.scrollTo({ top: openTop() });
    else if ((e.key === 'ArrowDown' || e.key === 'Escape') && lifted() && sheet.scrollTop <= openTop() + 1) sheet.scrollTo({ top: 0 });
    else return;
    e.preventDefault();
  });

  // 备选地点展开时，卡片变高
  const grown = new ResizeObserver(() => fit(Math.max(reach(seat), reach(cur + 1))));
  slides.forEach((s) => grown.observe(/** @type {Element} */ (s.lastElementChild)));
  let size = '';
  const room = new ResizeObserver(() => {
    const next = `${innerWidth}x${innerHeight}`;
    if (next === size) return;
    size = next;
    measure();
    fit(reach(seat));
    deck.scrollTo({ left: Math.max(0, cur + 1) * step(), behavior: 'instant' });
    map.resize();
    place();
    wake();
  });
  for (const el of [sheet, $('#map')]) room.observe(el);

  // ── 打开：行程当天直接到此刻这一站，否则从封面开始 ──
  let live = stopAt(trip, Date.now());
  const first = live >= 0 ? live : clamp(Number(location.hash.slice(1)) || 0, 0, stops.length) - 1;
  deck.scrollTo({ left: (first + 1) * step(), behavior: 'instant' });
  frame(performance.now());
  fit(reach(seat));
  // 高度定了再开吸附：早一点开，Safari 会把抽屉吸到拉起的位置
  requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add('live')));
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
