# MANIFEST — Animess (CH Suite)

Сгенерировано: 2026-12-25T12:24:42

| # | Файл | @name | @version | @match | @grant | Размер | SHA256 |
|---|---|---|---|---|---|---|---|
| 1 | `animess.user.js` | Animess | **2026.12.25** | 39 | GM_xmlhttpRequest, GM_setValue, GM_getValue, unsafeWindow | 217087 Б | `bc8c439692f5da167260a9339021ca70ced5f59a0e14bd25b6105e25bbc8ac24` |
| 2 | `core.user.js` | CH Core | **2026.12.18** | 13 | none | 11302 Б | `5c479c5579364e59c7063e6352cc47aafb0f0ff84b470ade948900936303d4ce` |
| 3 | `cards.user.js` | CH Cards | **2026.12.18** | 13 | none | 9164 Б | `510a7858569ef804e2aa7a15844537194de0164b458f3f72050c7f50442ae87a` |
| 4 | `master-ui.user.js` | CH Master UI | **2026.12.18** | 13 | none | 86842 Б | `82405dea0423574f215807d230d07448828f3716aaf68604bf15268a5d6ef7a8` |
| 5 | `radar.user.js` | CH Radar | **2026.12.18** | 12 | none | 39609 Б | `5b45a3d2c48eb69e7717f0805e4186cc68afb2075deeafc39acb0972e2d2570a` |
| 6 | `enlightenment.user.js` | CH Enlightenment | **2026.12.18** | 7 | none | 9751 Б | `6c68d3c8b0d0198f4d5594f71604dd81b6d454a46bd2d86108853be8ff291f3d` |
| 7 | `labyrinth.user.js` | CH Labyrinth | **2026.12.18** | 12 | GM_getValue, GM_setValue, GM_xmlhttpRequest | 55445 Б | `c4c048541147d453795eaf712efe351e4aa4791c631d478da5a42e7229d117ee` |
| 8 | `club-booster.user.js` | AnimeStars Club Booster (Clean v4) | **2026-12-18.2** | 7 | GM_registerMenuCommand, GM_unregisterMenuCommand, GM_xmlhttpRequest, unsafeWindow | 44739 Б | `9f99c6c9b532d7646be7c00401b438d01dec6b61f31174470129d843b26802ca` |
| 9 | `club-donator.user.js` | CH Club Donator | **1.0.0** | 7 | none | 11882 Б | `219105ff6ed969b74b78d25b0c5835d79c8c4a35ee3676f8ae357872b049f410` |

## Установка

**Обычным пользователям:** установите один файл — `animess.user.js`.
Он содержит всё: Core, Cards, Master UI, Radar, Enlightenment, Labyrinth и Club Donator.

## Отдельные модули (для разработки / продвинутого использования)

1. `core.user.js` — ядро `window.__CH`.
2. `cards.user.js` — данные карт.
3. `master-ui.user.js` — бейджи, док, снайпер обменов.
4. `radar.user.js` — индекс коллекции, затемнение дублей.
5. `enlightenment.user.js` — Просветление.
6. `labyrinth.user.js` — квиз-хелпер (GM_*).
7. `club-booster.user.js` — бустер взносов клуба (НЕ входит в animess.user.js и НЕ публикуется).
8. `club-donator.user.js` — клубный донатор (входит в animess.user.js, окно 21:01–21:30 МСК).
