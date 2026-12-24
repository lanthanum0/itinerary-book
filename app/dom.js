// @ts-check
/** 建元素。文字一律走文本节点，数据里的内容不会被当成 HTML。
 * @param {string} tag @param {Record<string, any>} [props] @param {...any} kids @returns {any} */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter((k) => k != null && k !== false && k !== ''));
  return el;
}
export const num = (/** @type {any} */ v) => h('span', { class: 'num' }, String(v));
export const dist = (/** @type {number} */ m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);
export const shortDate = (/** @type {string} */ d) => d.slice(5).replace('-', '.').replace(/^0/, '');
/** @param {{days: {date: string}[]}} trip */
export function dates({ days }) {
  const a = days[0].date, b = days[days.length - 1].date;
  return a === b ? shortDate(a) : `${shortDate(a)}–${a.slice(0, 7) === b.slice(0, 7) ? b.slice(8).replace(/^0/, '') : shortDate(b)}`;
}
/** 停留多久；坐车那种站点写在路上多久。清单里一列都是时长，就不写「停」。 @param {import('./data.js').Stop} s @param {boolean} [bare] */
export function stay(s, bare) {
  if (!s.end) return '';
  const m = Math.round((s.t1 - s.t0) / 6e4), h = Math.floor(m / 60);
  return `${['train', 'bus', 'car', 'bike', 'plane', 'ship'].includes(s.icon) ? '路上 ' : bare ? '' : '停 '}${h ? `${h} 小时` : ''}${h && m % 60 ? ' ' : ''}${m % 60 || !h ? `${m % 60} 分` : ''}`;
}
