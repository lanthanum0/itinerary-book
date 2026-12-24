// @ts-check
// 太阳高度角 → 天色。整个界面的颜色都从这里来：同一条时间轴，换城市、换季节会自动变。
const RAD = Math.PI / 180;

/** 太阳高度角（度），误差约 0.1°。 @param {number} ms @param {number[]} at [纬度, 经度] */
export function altitude(ms, [lat, lng]) {
  const d = ms / 864e5 - 10957.5; // 距 J2000 的天数
  const g = RAD * (357.529 + 0.98560028 * d);
  const lon = RAD * (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const tilt = RAD * 23.439;
  const ra = Math.atan2(Math.cos(tilt) * Math.sin(lon), Math.cos(lon));
  const dec = Math.asin(Math.sin(tilt) * Math.sin(lon));
  const hour = RAD * ((18.697374558 + 24.06570982441908 * d) * 15 + lng) - ra;
  return Math.asin(Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(hour)) / RAD;
}

/** 当天日落时刻（毫秒）；极昼极夜返回 null。 @param {number} midnight 当地零点 @param {number[]} at */
export function sunset(midnight, at) {
  for (let m = 12 * 60; m < 24 * 60; m++) {
    const t = midnight + m * 6e4;
    const now = altitude(t, at) + 0.833, next = altitude(t + 6e4, at) + 0.833;
    if (now > 0 && next <= 0) return t + (6e4 * now) / (now - next);
  }
  return null;
}

/** @type {[number, number[]][]} 高度角 → 颜色 */
const SKY = [
  [-14, [10, 15, 30]], [-9, [20, 32, 70]], [-5.5, [38, 66, 132]], [-3, [92, 92, 158]],
  [-1, [214, 128, 104]], [2, [240, 176, 112]], [7, [232, 211, 180]], [14, [196, 216, 232]], [40, [150, 192, 226]],
];

/** @param {number} alt */
export function sky(alt) {
  if (alt <= SKY[0][0]) return `rgb(${SKY[0][1]})`;
  for (let i = 1; i < SKY.length; i++) {
    const [a1, c1] = SKY[i];
    if (alt > a1) continue;
    const [a0, c0] = SKY[i - 1];
    return `rgb(${c0.map((v, k) => Math.round(v + ((c1[k] - v) * (alt - a0)) / (a1 - a0)))})`;
  }
  return `rgb(${SKY[SKY.length - 1][1]})`;
}

/** 一段时间的天色渐变。 @param {number} t0 @param {number} t1 @param {number[]} at @param {string} [dir] */
export function skyGradient(t0, t1, at, dir = '90deg') {
  const stops = Array.from({ length: 7 }, (_, i) => sky(altitude(t0 + ((t1 - t0) * i) / 6, at)));
  return `linear-gradient(${dir}, ${stops.join(', ')})`;
}

/** 界面分四档光线。 @param {number} alt @returns {'day'|'gold'|'dusk'|'night'} */
export function light(alt) {
  return alt > 10 ? 'day' : alt > 0 ? 'gold' : alt > -7 ? 'dusk' : 'night';
}
