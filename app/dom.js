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
