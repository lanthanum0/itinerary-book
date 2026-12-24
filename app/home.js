// @ts-check
import { get, handOver, loadTrip } from './data.js';
import { dates, dist, h, num } from './dom.js';
import { icon } from './icons.js';
import { skyGradient } from './sun.js';

/** 每个行程的路线缩成一枚线条，当作它的标志。 @param {import('./data.js').Trip} trip */
function emblem(trip) {
  const k = Math.cos((trip.stops[0].at[0] * Math.PI) / 180);
  const xy = (/** @type {number[]} */ [lat, lng]) => [lng * k, -lat];
  const line = trip.stops.flatMap((s) => (s.leg ? s.leg.path : [s.at])).map(xy);
  const min = [0, 1].map((a) => Math.min(...line.map((q) => q[a]))), max = [0, 1].map((a) => Math.max(...line.map((q) => q[a])));
  const scale = 100 / (Math.max(max[0] - min[0], max[1] - min[1]) || 1), off = [0, 1].map((a) => (100 - (max[a] - min[a]) * scale) / 2);
  const at = (/** @type {number[]} */ q) => [0, 1].map((a) => ((q[a] - min[a]) * scale + off[a]).toFixed(1));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('class', 'route');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<path pathLength="1" d="M${line.map((q) => at(q).join(' ')).join('L')}"/>${trip.stops.map((s, i) => { const [x, y] = at(xy(s.at)); return `<circle cx="${x}" cy="${y}" r="3" style="--d:${Math.round(150 + (1500 * i) / trip.stops.length)}ms"/>`; }).join('')}`;
  return svg;
}

const shelf = /** @type {HTMLElement} */ (document.getElementById('shelf'));
const read = Date.now(), ids = /** @type {string[]} */ (await get('trips/index.json'));
const trips = (await Promise.all(ids.map((id) => loadTrip(id).catch((e) => console.error(e))))).filter((t) => t != null);
trips.sort((a, b) => b.days[0].date.localeCompare(a.days[0].date));

shelf.append(...trips.map((trip) => {
  const img = trip.cover && h('img', { src: trip.cover, alt: '' });
  return h('a', {
    class: 'book', href: `trip.html?id=${trip.id}`,
    style: `background:${skyGradient(trip.stops[0].t0, trip.stops[trip.stops.length - 1].t1, trip.stops[0].at, '160deg')}`,
    onclick: () => { handOver(trip.id, trip.raw, read); shelf.querySelectorAll('img').forEach((x) => x.style.removeProperty('view-transition-name')); img?.style.setProperty('view-transition-name', 'cover'); },
  }, img, emblem(trip), h('h2', {}, trip.title), h('p', {}, trip.city && h('span', {}, trip.city), num(dates(trip)), trip.meters > 0 && h('span', {}, icon('walk'), num(dist(trip.meters)))));
}));
