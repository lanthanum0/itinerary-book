// @ts-check
// 天色像一道滤镜横着刷过来。做法是在原来那层上面叠一层换好颜色的，只露出刷过的那一边。
// 外层带一道渐变边，左右移动；里层反着移动，内容就留在原地。全程只动位移，不重画。

export const SOFT = 120; // 交界处多宽，要和 trip.css 里 .sweep 的渐变一致

/** 走到 t（0–1）时，交界在哪：0 在屏幕右边外面，1 在左边外面。 @param {number} t @param {number} w */
export const edge = (t, w) => w + SOFT / 2 - t * (w + SOFT);

/** 一块能横着拉开的幕布，内容放进 hold。 */
export function curtain() {
  const out = document.createElement('div'), hold = document.createElement('div');
  out.className = 'sweep'; hold.className = 'hold';
  out.append(hold);
  return {
    out, hold,
    /** @param {number} e 交界的横坐标 @param {number} side 1 露出右边，-1 露出左边，0 收起 @param {number} w 屏幕宽 */
    draw(e, side, w) {
      out.classList.toggle('open', side !== 0);
      if (!side) return;
      out.classList.toggle('left', side < 0);
      const x = Math.round(side > 0 ? e - SOFT / 2 : e - w - SOFT / 2); // 取整，不然边上会露出一条细线
      out.style.transform = `translateX(${x}px)`;
      hold.style.transform = `translateX(${-x}px)`;
    },
  };
}
