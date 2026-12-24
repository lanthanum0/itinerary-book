// @ts-check
// 后台开关，页面上没有对应按钮。改这里对所有人生效；只想自己对比时，在行程网址后面加 &fly=0 或 &fly=1。
export const config = {
  /** 换站时地图飞过去、跟着手指走。关掉后等卡片停稳，地图再淡入到那一站。 */
  fly: true,
};

const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('fly');
if (asked) config.fly = asked !== '0';
