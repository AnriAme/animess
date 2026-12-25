# Animess

Набор userscript'ов для AnimeStars / Animesss. В репозитории два варианта:

- **`animess.user.js`** — единый скрипт «всё в одном» для публикации на GreasyFork: ядро, рейтинг карт, док-панель, Radar дублей, Просветление, Лабиринт и клубный донатор. **Рекомендуется для обычной установки.**
- **`scripts/`** — 7 отдельных скриптов (модулей) для продвинутых пользователей и разработки.

## Установка (единый скрипт)

Установите один файл — `animess.user.js`. Больше ничего ставить не нужно: внутри уже есть ядро, все модули и клубный донатор.

- **GreasyFork:** ссылка появится после публикации единого скрипта
- **Raw-файл:** `https://raw.githubusercontent.com/AnriAme/animess/main/animess.user.js`
- Откройте raw-ссылку в браузере с установленным Tampermonkey или Violentmonkey — менеджер скриптов предложит установку.

## Что умеет единый скрипт

| Модуль | Что делает |
|--------|------------|
| **CH Core** | Ядро: хранилище, реестр модулей, планировщик запросов с защитой от ошибок 502. |
| **CH Cards** | Оценка карт: температура, рейтинг S–D, кэш спроса, обменов и владельцев. |
| **CH Master UI** | Док-панель: рейтинги, снайпер обменов, Просветление, панель настроек ⚙️. |
| **CH Radar** | Индекс коллекции и затемнение дублей: сетка (45° в обе стороны) и красная контурная галочка ✓. |
| **CH Enlightenment** | Просветление с сохранением прогресса между перезагрузками. |
| **CH Labyrinth** | Хелпер викторин: база ответов, поиск в 11 источниках, подсветка, авто-клик. |
| **CH Club Donator** | Взнос карт в клуб на `/clubs/boost/`: «Обновить карту» → «Внести карту». Окно 21:01–21:30 по Минску, лимит 800 карт. |

Club Booster в набор не входит: для взноса карт используется только **Club Donator** (кнопка в доке со счётчиком внесённых карт).

## Настройки

Все настройки собраны в одном месте: док **CH Master UI** → кнопка **⚙️**.

- **Club** — лимит карт, задержки, пропуск пустых карт;
- **Radar** — включение, сила затемнения (по умолчанию 80%), авто-синхронизация, live-режим, ник, кнопка «🔄 Синхронизировать коллекцию» с индикатором прогресса;
- **Labyrinth** — включение, веб-поиск, авто-ответ;
- **Telegram** — токен и чат для уведомлений.

## Radar — как пользоваться

1. Откройте док → **⚙️** → раздел **Radar**.
2. Нажмите **«🔄 Синхронизировать коллекцию»** и дождитесь окончания прогресса.
3. Откройте чужую коллекцию, трейд, пак или лабиринт — карты, которые уже есть в вашей коллекции, будут затенены сеткой и помечены красной контурной галочкой ✓ справа сверху.
4. Наведите мышь на карту — затемнение и галочка скрываются, карта видна полностью.

## Взнос карт в клуб

Клубный донатор работает на странице `/clubs/boost/` в окне **21:01–21:30 по Минску**, клубный лимит — **800** карт. Кнопка донатора находится в доке Master UI и показывает счётчик внесённых карт.

## Отдельные скрипты (`scripts/`)

Эти 7 файлов не нужны для обычной установки — они лежат для разработки и для тех, кто хочет ставить модули по отдельности.

| Файл | Название | Требует CH Core |
|------|----------|-----------------|
| `scripts/core.user.js` | CH Core | — |
| `scripts/cards.user.js` | CH Cards | Да |
| `scripts/master-ui.user.js` | CH Master UI | Да |
| `scripts/radar.user.js` | CH Radar (нужен ещё Master UI для синхронизации) | Да |
| `scripts/enlightenment.user.js` | CH Enlightenment | Да |
| `scripts/labyrinth.user.js` | CH Labyrinth | Да |
| `scripts/club-donator.user.js` | CH Club Donator | Нет (работает и без Core) |

При установке по отдельности сначала ставьте **CH Core**, затем остальные модули. Единый `animess.user.js` уже содержит всё это вместе.

## Требования

- Браузер с менеджером userscript'ов: **Tampermonkey** или **Violentmonkey**.
- При установке из GreasyFork разрешите скрипту доступ к доменам `animesss.tv`, `animesss.com`, `asstars.tv`, `astars.club`, `asstars.club`, `animestars.org` и к внешним источникам для поиска в Лабиринте.

## Для разработчиков

Единый `animess.user.js` собирается из исходников скриптом `release/build-release.py` (функция `build_suite`). Отдельные модули в `scripts/` — готовые сборки для справки.

## Лицензия

MIT

---

# Animess (English)

A collection of userscripts for AnimeStars / Animesss. The repository has two variants:

- **`animess.user.js`** — the all-in-one script for publishing on GreasyFork: core, card rating, dock panel, duplicate Radar, Enlightenment, Labyrinth and the club donator. **Recommended for regular installation.**
- **`scripts/`** — 7 standalone scripts (modules) for advanced users and development.

## Installation (single script)

Install one file — `animess.user.js`. Nothing else is needed: the core, all modules and the club donator are already inside.

- **GreasyFork:** link will be added after the single script is published
- **Raw file:** `https://raw.githubusercontent.com/AnriAme/animess/main/animess.user.js`
- Open the raw link in a browser with Tampermonkey or Violentmonkey installed — the userscript manager will offer to install it.

## What the single script does

| Module | What it does |
|--------|--------------|
| **CH Core** | Core: storage, module registry, request scheduler with 502 error protection. |
| **CH Cards** | Card evaluation: temperature, S–D rating, cache of demand, trades and owners. |
| **CH Master UI** | Dock panel: ratings, trade sniper, Enlightenment, settings panel ⚙️. |
| **CH Radar** | Collection index and duplicate dimming: grid (45° both ways) and a red outlined checkmark ✓. |
| **CH Enlightenment** | Enlightenment with progress saved between page reloads. |
| **CH Labyrinth** | Quiz helper: answer base, search across 11 sources, highlighting, auto-click. |
| **CH Club Donator** | Card donation to the club on `/clubs/boost/`: "Refresh card" → "Donate card". Work window 21:01–21:30 Minsk time, limit 800 cards. |

Club Booster is not included: only **Club Donator** is used for card donation (a dock button with a counter of donated cards).

## Settings

All settings are collected in one place: the **CH Master UI** dock → **⚙️** button.

- **Club** — card limit, delays, skip empty cards;
- **Radar** — enable/disable, dim strength (80% by default), auto-sync, live mode, nick, the "🔄 Sync collection" button with a progress bar;
- **Labyrinth** — enable/disable, web search, auto-answer;
- **Telegram** — token and chat for notifications.

## Radar — how to use

1. Open the dock → **⚙️** → **Radar** section.
2. Click **"🔄 Sync collection"** and wait for the progress to finish.
3. Open someone else's collection, trade, pack or labyrinth — cards that are already in your collection will be dimmed with a grid and marked with a red outlined checkmark ✓ in the top-right corner.
4. Hover the mouse over a card — the dimming and the checkmark disappear and the card becomes fully visible.

## Card donation to the club

The club donator works on the `/clubs/boost/` page within the **21:01–21:30 Minsk time** window, with a club limit of **800** cards. The donator button is in the Master UI dock and shows a counter of donated cards.

## Standalone scripts (`scripts/`)

These 7 files are not needed for regular installation — they exist for development and for those who want to install modules separately.

| File | Name | Requires CH Core |
|------|------|------------------|
| `scripts/core.user.js` | CH Core | — |
| `scripts/cards.user.js` | CH Cards | Yes |
| `scripts/master-ui.user.js` | CH Master UI | Yes |
| `scripts/radar.user.js` | CH Radar (also needs Master UI for sync) | Yes |
| `scripts/enlightenment.user.js` | CH Enlightenment | Yes |
| `scripts/labyrinth.user.js` | CH Labyrinth | Yes |
| `scripts/club-donator.user.js` | CH Club Donator | No (works without Core) |

When installing separately, install **CH Core** first, then the other modules. The single `animess.user.js` already contains all of them together.

## Requirements

- A browser with a userscript manager: **Tampermonkey** or **Violentmonkey**.
- When installing from GreasyFork, allow the script access to the domains `animesss.tv`, `animesss.com`, `asstars.tv`, `astars.club`, `asstars.club`, `animestars.org` and to external sources for Labyrinth search.

## For developers

The single `animess.user.js` is built from the sources by the `release/build-release.py` script (`build_suite` function). The standalone modules in `scripts/` are ready-made builds for reference.

## License

MIT
