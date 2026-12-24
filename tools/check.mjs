// 检查行程数据：node tools/check.mjs。只用 Node 自带模块。
import { existsSync, readFileSync } from 'node:fs';
import { ICONS } from '../app/icons.js';

const root = new URL('../trips/', import.meta.url);
const problems = [], hints = []; // 错误要改，提醒是让人核对一下
const meters = ([a, b], [c, d]) => Math.hypot(c - a, (d - b) * Math.cos((a * Math.PI) / 180)) * 111320;
const isAt = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const isDate = (d) => /^\d{4}-\d\d-\d\d$/.test(d) && new Date(`${d}T00:00:00Z`).toJSON()?.slice(0, 10) === d;

for (const id of JSON.parse(readFileSync(new URL('index.json', root), 'utf8'))) {
  const say = (where, what) => problems.push(`${id} ${where}：${what}`);
  let trip;
  try { trip = JSON.parse(readFileSync(new URL(`${id}/trip.json`, root), 'utf8')); } catch (e) { say('trip.json', e.message); continue; }
  const file = (where, name) => { if (name && !existsSync(new URL(`${id}/${name}`, root))) say(where, `找不到照片 ${name}`); };
  const icons = (where, list = []) => list.forEach((n) => { if (!ICONS[n.icon]) say(where, `没有图标 ${n.icon}，可用的见 app/icons.js`); if (!(n.text ?? n.name)) say(where, '有一条没写内容'); });
  const focus = (where, f) => { if (f && !(Array.isArray(f) && f.length >= 2 && f.length <= 3 && f.slice(0, 2).every((n) => n >= 0 && n <= 100) && (f[2] ?? 1) >= 1)) say(where, 'focus 写成 [横 %, 竖 %]，要放大再加一个倍数，比如 [0, 30, 1.35]'); };
  /** 站点和备选地点都要有的东西 */
  const place = (where, p) => {
    if (!p.name) say(where, '没写 name');
    if (!ICONS[p.icon]) say(where, `没有图标 ${p.icon}，可用的见 app/icons.js`);
    file(where, p.photo); icons(where, p.brief); icons(where, p.notes);
    focus(where, p.focus);
  };

  if (!trip.title) say('title', '没写标题');
  if (trip.tz && !/^[+-](0\d|1[0-4]):(00|30|45)$/.test(trip.tz)) say('tz', `时区 ${trip.tz} 不对，要写成 +09:00`);
  if (trip.region && !['cn', 'world'].includes(trip.region)) say('region', '只能是 cn 或 world');
  if (trip.nav && !['amap', 'google'].includes(trip.nav)) say('nav', '只能是 amap 或 google');
  if (trip.names && (typeof trip.names !== 'object' || Array.isArray(trip.names) || Object.values(trip.names).some((x) => typeof x !== 'string'))) say('names', '写成 {"底图上的名字": "改成什么"}');
  file('cover', trip.cover); focus('focus', trip.focus);
  icons('notes', trip.notes); icons('pack', trip.pack);

  const stops = (trip.days ?? []).flatMap((d) => (Array.isArray(d.stops) ? d.stops : []));
  if (!stops.length) { say('days', '一站都没有'); continue; }
  // 经纬度写反时，点会飞到很远：和全程的中间点比一比
  const good = stops.map((s) => s.at).filter(isAt);
  const hub = good.length ? [middle(good.map((p) => p[0])), middle(good.map((p) => p[1]))] : null;
  const spot = (where, p) => {
    if (!isAt(p)) return say(where, `坐标 ${JSON.stringify(p)} 不对，要写成 [纬度, 经度]`);
    if (hub && meters(hub, p) > 8e5) say(where, `坐标 ${JSON.stringify(p)} 离其他站有 ${Math.round(meters(hub, p) / 1000)} 公里，是不是经纬度写反了`);
  };
  if (hub && (trip.region ?? 'cn') === 'cn' && !(hub[0] > 3 && hub[0] < 54 && hub[1] > 73 && hub[1] < 136)) say('days', `坐标 [${hub}] 不在国内：经纬度写反了，或者要加 "region": "world"`);

  for (const day of trip.days) {
    if (!isDate(day.date)) say(`days ${day.date}`, '日期不对，要写成 2026-12-26');
    if (!Array.isArray(day.stops) || !day.stops.length) { say(`days ${day.date}`, '这一天没有站点'); continue; }
    let clock = 0, prev = null;
    for (const s of day.stops) {
      const where = `${day.date} ${s.name ?? '（没写名字）'}`;
      place(where, s); spot(where, s.at);
      if (!Array.isArray(s.time) || !s.time.length) say(where, 'time 要写成 ["09:30", "10:15"]');
      else for (const t of s.time) {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) { say(where, `时间 ${t} 不对，要写成 09:30`); continue; }
        const m = Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
        if (m < clock && clock - m < 720) say(where, `时间 ${t} 比前面的早`);
        clock = m;
      }
      (s.look ?? []).forEach((l) => spot(`${where} look ${l.name}`, l.at));
      (s.options ?? []).forEach((o) => { place(`${where} 备选 ${o.name ?? '（没写名字）'}`, o); spot(`${where} 备选 ${o.name}`, o.at); });
      if (s.leg) {
        if (!ICONS[s.leg.mode ?? 'walk']) say(where, `没有交通方式 ${s.leg.mode}`);
        (s.leg.path ?? []).forEach((q) => spot(`${where} leg.path`, q));
        if (prev && isAt(s.at) && s.leg.m && meters(prev, s.at) > s.leg.m * 1.02 + 15) hints.push(`${id} ${where}：leg.m 写的 ${s.leg.m} 米，比两点直线 ${Math.round(meters(prev, s.at))} 米还短，核对坐标或距离`);
      }
      prev = isAt(s.at) ? s.at : null;
    }
  }
}
console.log([...problems, ...hints.map((h) => `提醒 ${h}`), problems.length ? '' : '数据没有错误'].filter(Boolean).join('\n'));
process.exitCode = problems.length ? 1 : 0;
