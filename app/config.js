// @ts-check
// 后台开关，页面上没有对应按钮。改这里对所有人生效；只想自己对比时，在行程网址后面加 &fly=0、&sweep=0 这样的参数。
export const config = {
  /** 换站时地图飞过去、跟着手指走。关掉后等卡片停稳，地图再淡入到那一站。 */
  fly: true,
  /** 两站天色不同时，下一站的天色跟着手指横着刷过来。关掉后等卡片停稳再换。 */
  sweep: true,
};

const asked = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
for (const k of /** @type {(keyof typeof config)[]} */ (Object.keys(config))) if (asked.has(k)) config[k] = asked.get(k) !== '0';
