// @ts-check
// 底图用现成的：OpenFreeMap 的矢量瓦片和 positron 样式，免费、不用 key。这里主要改三处：
// 标注用中文名，补上地铁站、公园和商场，去掉道路编号牌；标注给我们自己的点和路线让位；按天色换一套颜色。

const STYLE = 'https://tiles.openfreemap.org/styles/positron';
/** 底图署名。这两个必须写，OpenStreetMap 还要能点过去看数据许可；OpenFreeMap 不要求，写在 README 里。 */
export const CREDITS = [['© OpenMapTiles', 'https://www.openmaptiles.org/'], ['© OpenStreetMap', 'https://www.openstreetmap.org/copyright']];

/** @typedef {Record<'bg'|'water'|'park'|'wood'|'res'|'building'|'edge'|'path'|'minor'|'casing'|'major'|'rail'|'text'|'soft'|'halo', string>} Tone */
/** 四档天色。白天是 positron 原来的颜色；入夜后路是一条柔和的亮带，不描边。 @type {Record<string, Tone>} */
export const TONES = {
  day: { bg: '#f2f3f0', water: '#c6d3d8', park: '#e3eadf', wood: '#dde4da', res: '#eaeae6', building: '#e8e9e4', edge: '#dbdbd8', path: '#e6e6e4', minor: '#ffffff', casing: '#d9dad7', major: '#ffffff', rail: '#d9d9d9', text: '#5f656b', soft: '#8a9096', halo: '#f7f8f6' },
  gold: { bg: '#f5e8d3', water: '#c6ccc0', park: '#e5e2c4', wood: '#dfdcbd', res: '#eedfc6', building: '#eddabc', edge: '#e0caa7', path: '#ead9bd', minor: '#fffaf0', casing: '#e0cba9', major: '#fffaf0', rail: '#dcc6a3', text: '#6a5439', soft: '#8a7250', halo: '#faf1e2' },
  dusk: { bg: '#35415f', water: '#2a3551', park: '#364a62', wood: '#34475e', res: '#37435f', building: '#3e4b6c', edge: '#3e4b6c', path: '#44527a', minor: '#4d5b82', casing: '#35415f', major: '#63739f', rail: '#4a5678', text: '#d5def5', soft: '#a3b1d6', halo: '#2f3a57' },
  night: { bg: '#171d2b', water: '#0f1420', park: '#1a2530', wood: '#19232d', res: '#181e2d', building: '#1f2638', edge: '#1f2638', path: '#252d42', minor: '#2b354d', casing: '#171d2b', major: '#3c4866', rail: '#2a334a', text: '#b9c4dc', soft: '#8190b0', halo: '#131826' },
};

/** 样式里每个图层用哪个颜色。 @param {Tone} t @returns {[string, string, string][]} */
export function paints(t) {
  const line = (/** @type {string} */ color, /** @type {string[]} */ ...ids) => ids.map((id) => /** @type {[string, string, string]} */ ([id, 'line-color', color]));
  return [
    ['background', 'background-color', t.bg], ['park', 'fill-color', t.park], ['water', 'fill-color', t.water], ['landcover_wood', 'fill-color', t.wood],
    ['landuse_residential', 'fill-color', t.res], ['building', 'fill-color', t.building], ['building', 'fill-outline-color', t.edge], ['road_area_pier', 'fill-color', t.bg], ['aeroway-area', 'fill-color', t.res],
    ...line(t.water, 'waterway'), ...line(t.bg, 'road_pier', 'railway_transit_dashline', 'railway_service_dashline', 'railway_dashline'),
    ...line(t.path, 'highway_path'), ...line(t.minor, 'highway_minor', 'highway_major_subtle', 'highway_motorway_subtle', 'aeroway-taxiway', 'aeroway-runway', 'aeroway-runway-casing'),
    ...line(t.casing, 'highway_major_casing', 'highway_motorway_casing', 'highway_motorway_bridge_casing', 'tunnel_motorway_casing'),
    ...line(t.major, 'highway_major_inner', 'highway_motorway_inner', 'highway_motorway_bridge_inner', 'tunnel_motorway_inner'),
    ...line(t.rail, 'railway_transit', 'railway_service', 'railway', 'boundary_3', 'boundary_2', 'boundary_disputed'),
  ];
}

/**
 * 取现成样式，改好标注。取不到就抛错，由地图改用高德。
 * @param {Tone} tone
 * @param {{cn: boolean, names: Record<string, string>, clear: number[][]}} o cn：国内用当地写法，海外先用中文名；names：底图上写错的地名改成什么；clear：[纬度, 经度, 边长]，标注要让开的地方
 */
export async function vectorStyle(tone, { cn, names, clear }) {
  const stop = new AbortController(), late = setTimeout(() => stop.abort(), 7000);
  // 连内容一起限时：弱网下可能只来一半就卡住
  const style = await fetch(STYLE, { signal: stop.signal }).then((res) => { if (!res.ok) throw new Error(`底图 ${res.status}`); return res.json(); }).finally(() => clearTimeout(late));
  const said = ['to-string', ['coalesce', ...(cn ? ['name', 'name:zh'] : ['name:zh', 'name']).map((k) => ['get', k])]], fixed = Object.entries(names).flat();
  const name = fixed.length ? ['match', said, ...fixed, said] : said;
  delete style.sources.ne2_shaded;
  style.layers = style.layers.filter((/** @type {any} */ l) => l.source !== 'ne2_shaded' && !/shield|oneway/.test(l.id));
  style.transition = { duration: 0, delay: 0 }; // 换色一步到位，过渡交给 sweep.js
  for (const l of style.layers) {
    if (l.type !== 'symbol') continue;
    if (l.layout?.['text-field']) l.layout['text-field'] = name;
    if (l.layout?.['text-font']) l.layout['text-font'] = ['Noto Sans Regular'];
    l.paint = { ...l.paint, 'text-color': tone.text, 'text-halo-color': tone.halo, 'text-halo-width': 1.4 };
  }
  const places = (/** @type {string} */ id, /** @type {any} */ filter, /** @type {any} */ text, /** @type {number} */ minzoom, /** @type {number} */ size, /** @type {string} */ color) => ({
    id, type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom, filter,
    layout: { 'text-field': text, 'text-font': ['Noto Sans Regular'], 'text-size': size, 'text-max-width': 7, 'text-padding': 6, 'text-variable-anchor': ['center', 'top', 'bottom', 'left', 'right'], 'text-radial-offset': 2.8, 'text-justify': 'auto', 'symbol-sort-key': ['get', 'rank'] },
    paint: { 'text-color': color, 'text-halo-color': tone.halo, 'text-halo-width': 1.4 },
  });
  // 路线正好压着路名时，路名挪到路旁。它紧挨着原来的位置，所以原来那个能显示，这个就自动不出现
  style.layers = style.layers.flatMap((/** @type {any} */ l) => (/^highway-name/.test(l.id) ? [{ ...l, id: `${l.id}-beside`, layout: { ...l.layout, 'text-offset': [0, -1.15], 'text-padding': 0 } }, l] : [l]));
  const station = cn ? ['case', ['==', ['slice', name, -1], '站'], name, ['concat', name, '站']] : name;
  style.sources.clear = { type: 'geojson', data: { type: 'FeatureCollection', features: clear.map(([lat, lng, size]) => ({ type: 'Feature', properties: { size }, geometry: { type: 'Point', coordinates: [lng, lat] } })) } };
  style.layers.push(
    places('place-soft', ['all', ['has', 'name'], ['<', ['get', 'rank'], 13], ['any', ['==', ['get', 'subclass'], 'mall'], ['in', ['get', 'class'], ['literal', ['park', 'attraction', 'museum', 'stadium']]]]], name, 14.6, 11, tone.soft),
    places('place-metro', ['==', ['get', 'class'], 'railway'], station, 12.5, 12, tone.text),
    // 看不见的占位块，放在最上层，地图库就会先给它们留地方。图片是 1 像素透明图，由 map.js 补上
    { id: 'clear', type: 'symbol', source: 'clear', layout: { 'icon-image': 'clear', 'icon-size': ['get', 'size'], 'icon-padding': 1, 'icon-allow-overlap': true } },
  );
  for (const [id, prop, value] of paints(tone)) { const l = style.layers.find((/** @type {any} */ x) => x.id === id); if (l) l.paint = { ...l.paint, [prop]: value }; }
  return style;
}

/** 连不上 OpenFreeMap 时的备用：高德的图片瓦片，坐标要跟着偏移。 */
export const RASTER = {
  version: 8, transition: { duration: 0, delay: 0 },
  sources: { amap: { type: 'raster', tileSize: 256, maxzoom: 18, attribution: '© 高德地图', tiles: [1, 2, 3, 4].map((n) => `https://webrd0${n}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scl=2&style=8&ltype=3&x={x}&y={y}&z={z}`) } },
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eeeeee' } }, { id: 'raster', type: 'raster', source: 'amap', paint: { 'raster-saturation': -1 } }],
};
/** 图片瓦片没法换色，入夜时把明暗反过来，再透出夜色。 @param {string} tone @returns {[string, string, any][]} */
export function rasterPaints(tone) {
  const dark = tone === 'dusk' || tone === 'night';
  return [['background', 'background-color', TONES[tone].bg], ['raster', 'raster-opacity', dark ? 0.55 : tone === 'gold' ? 0.8 : 1], ['raster', 'raster-brightness-min', dark ? 0.75 : 0], ['raster', 'raster-brightness-max', dark ? 0.05 : 1]];
}
