# HermesAnime — CH Suite Userscripts

Набор userscripts для AnimeStars / Animesss (CH Suite): рейтинг карт, док-панель, Radar дублей, Просветление, Лабиринт и клубные скрипты.

## Установка

1. Установите **CH Core** (`core.user.js`) — он обязателен для большинства скриптов.
2. Установите нужные скрипты в любом порядке.
3. Для клуба установите **только один** скрипт: `club-booster.user.js` **или** `club-donator.user.js` (они нажимают одни и те же кнопки).

## Скрипты

| Файл | Название | Требует CH Core | Описание |
|------|----------|-----------------|----------|
| `core.user.js` | CH Core | — | Ядро: хранилище, реестр модулей, планировщик запросов (защита от 502). |
| `cards.user.js` | CH Cards | Да | Умная оценка карт: температура, рейтинг S–D, кэш спроса/обменов/владельцев. |
| `master-ui.user.js` | CH Master UI | Да | Док-панель: рейтинги, снайпер обменов, Просветление, настройки всех скриптов (⚙️). |
| `radar.user.js` | CH Radar | Да | Индекс коллекции + затемнение дублей: сетка и красная контурная галочка ✓. |
| `enlightenment.user.js` | CH Enlightenment | Да | Модуль просветления с сохранением прогресса. |
| `labyrinth.user.js` | CH Labyrinth | Да | Хелпер викторин: база ответов, поиск в 11 источниках, подсветка. |
| `club-booster.user.js` | AnimeStars Club Booster | Рекомендуется | Авто-взнос карт в клуб на `/clubs/boost/`. Окно 21:01–21:30 по Минску, лимит 800, Telegram. |
| `club-donator.user.js` | CH Club Donator | Опционально | Клубный донатор: «Обновить карту» + «Внести карту». Окно 21:01–21:30 по Минску, лимит 800. |

## Важно

- **Без CH Core** скрипты Cards, Master UI, Radar, Enlightenment и Labyrinth не запустятся.
- **Club Booster / Club Donator** работают и без Core, но без тостов, кнопки в доке и общей панели настроек.
- **Radar**: после установки откройте панель настроек Master UI (⚙️) → раздел Radar → «🔄 Синхронизировать коллекцию».
- Все пользовательские настройки собраны в единой панели `⚙️ Настройки скриптов` в доке Master UI.

## Ссылки для импорта на GreasyFork (raw)

```
https://raw.githubusercontent.com/AnriAme/hermesanime-userscripts/main/core.user.js
https://raw.githubusercontent.com/AnriAme/hermesanime-userscripts/main/cards.user.js
https://raw.githubusercontent.com/AnriAme/hermesanime-userscripts/main/master-ui.user.js
https://raw.githubusercontent.com/AnriAme/hermesanime-userscripts/main/radar.user.js
https://raw.githubusercontent.com/AnriAme/hermesanime-userscripts/main/enlightenment.user.js
https://raw.githubusercontent.com/AnriAme/hermesanime-userscripts/main/labyrinth.user.js
https://raw.githubusercontent.com/AnriAme/hermesanime-userscripts/main/club-booster.user.js
https://raw.githubusercontent.com/AnriAme/hermesanime-userscripts/main/club-donator.user.js
```
