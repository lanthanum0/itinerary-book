# 行程本

个人 Citywalk 行程单合集，主要在手机上看。

在线预览：<https://lanthanum0.github.io/itinerary-book/>

## 怎么看

左右滑换站，往上拉看详情，点地图空白处看全程。行程当天打开，会直接停在此刻这一站。

## 加一个行程

1. 新建 `trips/<英文短名>/`，放 `trip.json` 和照片。字段说明见 [docs/SPEC.md 第 5 节](docs/SPEC.md#5-加一个行程)，可以照着[国贸冬日](trips/beijing-guomao-winter/trip.json)改。
2. 把短名加进 `trips/index.json`。
3. 运行 `node tools/check.mjs` 检查数据。写着「提醒」的只是请你核对，不影响使用。

页面不用改，也不用构建，推送后 GitHub Pages 直接生效。

## 本地预览

页面要通过网址打开，直接双击文件不行：

```bash
python3 -m http.server 8000
```

然后访问 <http://localhost:8000/>。

## 第三方

[Leaflet](https://leafletjs.com/)（BSD-2）、[Tabler Icons](https://tabler.io/icons)（MIT）、Barlow Condensed 数字子集（OFL 1.1），都放在仓库里。底图来自高德地图，海外行程用 CARTO（OpenStreetMap 数据）。户外路线贴街时参考了 [OpenStreetMap](https://www.openstreetmap.org/copyright)（经 Overture Maps）的道路数据。
