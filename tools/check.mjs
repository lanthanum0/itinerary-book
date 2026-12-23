// 检查行程数据：node tools/check.mjs。只用 Node 自带模块。
import { existsSync, readFileSync } from 'node:fs';
import { ICONS } from '../app/icons.js';

const root = new URL('../trips/', import.meta.url);
const problems = [];
const meters = ([a, b], [c, d]) => Math.hypot(c - a, (d - b) * Math.cos((a * Math.PI) / 180)) * 111320;
const isAt = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

for (const id of JSON.parse(readFileSync(new URL('index.json', root), 'utf8'))) {
  const say = (where, what) => problems.push(`${id} ${where}：${what}`);
  let trip;
  try { trip = JSON.parse(readFileSync(new URL(`${id}/trip.json`, root), 'utf8')); } catch (e) { say('trip.json', e.message); continue; }
  const file = (where, name) => { if (name && !existsSync(new URL(`${id}/${name}`, root))) say(where, `找不到照片 ${name}`); };
  const icons = (where, list = []) => list.forEach((n) => { if (!ICONS[n.icon]) say(where, `没有图标 ${n.icon}`); if (!(n.text ?? n.name)) say(where, '有一条没写内容'); });

  if (!trip.title) say('title', '没写标题');
  if (trip.tz && !/^[+-]\d\d:\d\d$/.test(trip.tz)) say('tz', '时区要写成 +09:00');
  if (trip.region && !['cn', 'world'].includes(trip.region)) say('region', '只能是 cn 或 world');
  file('cover', trip.cover);
  icons('notes', trip.notes); icons('pack', trip.pack);
  if (!trip.days?.length) say('days', '至少要有一天');
  for (const day of trip.days ?? []) {
    if (!/^\d{4}-\d\d-\d\d$/.test(day.date)) say(`days ${day.date}`, '日期要写成 2026-12-26');
    let clock = 0, prev = null;
    for (const s of day.stops) {
      const where = `${day.date} ${s.name ?? '（没写名字）'}`;
      if (!isAt(s.at)) { say(where, 'at 要写成 [纬度, 经度]，WGS-84'); continue; }
      if (!ICONS[s.icon]) say(where, `没有图标 ${s.icon}`);
      for (const t of s.time ?? []) {
        if (!/^\d\d:\d\d$/.test(t)) { say(where, `时间 ${t} 要写成 09:30`); continue; }
        const m = Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
        if (m < clock && clock - m < 720) say(where, `时间 ${t} 比前面的早`);
        clock = m;
      }
      if (!s.time?.length) say(where, '没写时间');
      file(where, s.photo); icons(where, s.notes);
      (s.look ?? []).forEach((l) => isAt(l.at) || say(where, `look ${l.name} 的坐标不对`));
      (s.options ?? []).forEach((o) => { if (!isAt(o.at)) say(where, `备选 ${o.name} 的坐标不对`); file(where, o.photo); icons(where, o.brief); icons(where, o.notes); });
      if (prev && s.leg?.m && meters(prev, s.at) > s.leg.m * 1.15 + 40) say(where, `leg.m 是 ${s.leg.m} 米，比直线距离 ${Math.round(meters(prev, s.at))} 米还短，检查坐标或距离`);
      if (s.leg && !ICONS[s.leg.mode ?? 'walk']) say(where, `没有交通方式 ${s.leg.mode}`);
      prev = s.at;
    }
  }
}
console.log(problems.length ? problems.join('\n') : '数据没问题');
process.exitCode = problems.length ? 1 : 0;
