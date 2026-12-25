// ==UserScript==
// @name         AnimeStars Club Booster (Clean v4)
// @namespace    hermes-anime
// @version      2026-12-18.2
// @description  Авто-взнос карт в клуб только на странице /clubs/boost/: механика AnimeStars Club Booster (refresh → взнос, лимит, пропуск карт без владельцев), Telegram-уведомления и пассивный индикатор «мои внесённые карты» в доке Master UI.
// @author       Anton Zelinsky (AnimeStars Club Booster), witherabbit (оригинал), Hermes-Animesss (интеграция)
// @match        https://animesss.tv/clubs/boost*
// @match        https://animesss.com/clubs/boost*
// @match        https://asstars.tv/clubs/boost*
// @match        https://*.asstars.tv/clubs/boost*
// @match        https://astars.club/clubs/boost*
// @match        https://*.astars.club/clubs/boost*
// @match        https://animestars.org/clubs/boost*
// @run-at       document-idle
// @noframes
// @license      MIT
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      api.telegram.org
// ==/UserScript==

// ═══════════════════════════════════════════════════════════════════════════
// v4 (2026-12-18.2) — только страница внесения вклада в клуб (/clubs/boost/):
//  1. Механика из AnimeStars Club Booster (Anton Zelinsky / @anzeky):
//     цикл handleBoost(): «Обновить карту» → пауза 0.3 с → «Внести карту» →
//     пауза 0.8 с → проверка лимита → пропуск карты без владельцев → повтор.
//     Старт в 21:01 по Минску, раз в 5 минут перезагрузка страницы для
//     обновления статистики (как в оригинальном скрипте).
//  2. Индикатор в доке Master UI показывает ТОЛЬКО мои внесённые карты
//     (счётчик кликов «Внести карту» за текущий цикл 21:01–21:01, хранится
//     в localStorage и переживает перезагрузки страницы). Общий/клубный
//     прогресс-бар для счётчика не используется (он нужен только для
//     определения достижения лимита).
//  3. Telegram-уведомления о текущей карте и её владельцах + ежедневные
//     переключатели в меню Violentmonkey/Tampermonkey.
//  4. Пропуск карт без владельцев (opt-in, по умолчанию выключен).
//  5. Поведение со страницы Колод карт (cards_progress) удалено из скрипта:
//     скрипт не запускается и ничего не отображает вне /clubs/boost/.
// ═══════════════════════════════════════════════════════════════════════════

/*
 * === КАК НАСТРОИТЬ УВЕДОМЛЕНИЯ В TELEGRAM (необязательно) ===
 *
 * Если ничего не заполнять, работает только автоматический взнос карт
 * (и индикатор моих карт в доке) — без Telegram.
 *
 * ⚠️ Уведомления должен включать только ОДИН человек в день (админ/модератор),
 *    иначе в чат будут дубли. Включение — через меню скрипта в Violentmonkey.
 * ⚠️ У обычных участников бывает баг сайта: при смене карты список владельцев
 *    не всегда обновляется, поэтому уведомления могут быть неполными.
 *
 * 1. Заполни RAW_USERNAME_MAPPING парами «username_на_сайте:@telegram»:
 *      AnimeStarsNews:@AnimeStarsNews
 *      admin:<a href="tg://user?id=123123123">AnimeStars Admin</a>
 *
 * 2. Заполни RAW_TELEGRAM_CHAT_ID — ID группы/канала для уведомлений.
 *    Ссылка на сообщение вида https://t.me/c/2664457239/316 →
 *    chat_id = 2664457239 (скрипт сам добавит префикс -100).
 *    Для суперчата с топиком укажи TELEGRAM_MESSAGE_TOPIC_ID = '36'.
 *
 * 3. Добавь бота @AnimeStarsClubBoosterBot в чат/канал (в канале — админом
 *    с правом «Публиковать сообщения») либо используй своего бота из @BotFather.
 */

// === НАСТРОЙКИ АВТОВЗНОСОВ (как в AnimeStars Club Booster) ===
// Значения можно переопределить в панели настроек Master UI (ключи ch_set_*)
const _num = (k, d) => { try { const v = Number(localStorage.getItem(k)); return Number.isFinite(v) ? v : d; } catch { return d; } };

// Задержка перед нажатием кнопки «Обновить карту» / после клика (в секундах)
let DELAY_RREFRESH_SEC = _num('ch_set_delay_after_refresh', 0.2);

// Задержка после обновления карты перед внесением (в секундах)
// Нужна, чтобы DOM успел полностью обновиться перед кликом «Внести карту»
let DELAY_BOOST_AFTER_REFRESH_SEC = _num('ch_set_delay', 0.1);

// Время сброса лимита взносов по Минску (UTC+3)
const START_HOUR = 21;
const START_MINUTE = 1;

// Время окончания работы по Минску (UTC+3) — скрипт работает только в этом окне
const WORK_END_HOUR = 21;
const WORK_END_MINUTE = 30;

// Общий клубный лимит взносов на карты (прогресс-бар сайта / хардкод)
let CLUB_LIMIT_TOTAL = _num('ch_set_club_limit', 800);

// Как в оригинале: раз в 5 минут страница перезагружается для обновления статистики
const RELOAD_EVERY_MIN = 5;

// === НАСТРОЙКИ УВЕДОМЛЕНИЙ В TELEGRAM ===

// 1. Соответствие username на сайте : Telegram username / ID (одна пара на строку)
const RAW_USERNAME_MAPPING = `

`.trim();

// 2. ID чата или канала, куда отправляются уведомления
const RAW_TELEGRAM_CHAT_ID = '';

// 2.a. ID топика в суперчате (если нужно отправлять в топик, иначе null)
const TELEGRAM_MESSAGE_TOPIC_ID = null;

// 3. Токен Telegram-бота, через которого будут отправляться уведомления
// По умолчанию используется https://t.me/AnimeStarsClubBoosterBot
const TELEGRAM_BOT_TOKEN = '8144505785:AAEgVSP_HFcjWm8VxZOYHXLI7dy6XMpqGmw';

// Задержка перед отправкой уведомления в Telegram (в секундах)
const DELAY_SEND_MESSAGE__SEC = 4;

const USERNAME_MAPPING = (() => {
  const entries = RAW_USERNAME_MAPPING
    .split('\n')
    .map(line => {
      const match = line.trim().match(/^([^:]+):(.*)$/);
      return match ? [match[1].trim().toLowerCase(), match[2].trim()] : null;
    })
    .filter(Boolean);

  return entries.length > 0 ? Object.fromEntries(entries) : null;
})();

// Пустой chat_id оставляем пустым (иначе «-100» прошёл бы проверку «настроено»)
const TELEGRAM_CHAT_ID = (() => {
  const raw = String(RAW_TELEGRAM_CHAT_ID || '').trim();
  if (!raw) return '';
  return raw.startsWith('-100') ? raw : `-100${raw}`;
})();

(function () {
  'use strict';

  // Скрипт работает и что-либо отображает ТОЛЬКО на странице внесения вклада в клуб
  if (!/^\/clubs\/boost(?:\/|$)/.test(location.pathname)) return;

  /* Доступ к странице через unsafeWindow (нужен для DLEPush/jQuery и fetch-фолбэка Telegram) */
  const pageWin = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;

  /* Флаг на window страницы, чтобы его видели и другие копии скрипта */
  try {
    if (pageWin.__CH_CLUB_BOOSTER_V2__) return;
    pageWin.__CH_CLUB_BOOSTER_V2__ = true;
  } catch {
    if (window.__CH_CLUB_BOOSTER_V2__) return;
    window.__CH_CLUB_BOOSTER_V2__ = true;
  }

  const LOG = '[Club Booster v4]';

  /**
   * Асинхронная задержка на заданное количество секунд
   * @param {number} seconds
   * @returns {Promise<boolean>}
   */
  const sleep = seconds => new Promise(resolve => setTimeout(() => resolve(true), seconds * 1000));

  const storage = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, String(v)); return true; } catch { return false; } },
    remove(k) { try { localStorage.removeItem(k); } catch {} }
  };

  /* ═══ ВРЕМЯ ПО МИНСКУ ═══ */
  function getMinskNowParts() {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Minsk',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(new Date());
    const out = {};
    for (const p of parts) if (p.type !== 'literal') out[p.type] = p.value;
    return out;
  }

  /**
   * Текущая дата по Минску в формате YYYY-MM-DD (для ежедневных переключателей)
   * @returns {string}
   */
  function getTodayKey() {
    const p = getMinskNowParts();
    return `${p.year}-${p.month}-${p.day}`;
  }

  /**
   * Текущее время по Минску как Date (локальные геттеры = настенное время Минска)
   * @returns {Date}
   */
  function getMinskTime() {
    const p = getMinskNowParts();
    return new Date(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`);
  }

  /**
   * Ключ цикла взносов (сброс в 21:01 по Минску): цикл 21:01–21:01
   * @returns {string} YYYY-MM-DD
   */
  function getBoostCycleKey() {
    const t = getMinskTime();
    t.setMinutes(t.getMinutes() - (START_HOUR * 60 + START_MINUTE));
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  }

  /**
   * Количество секунд до 21:01 по Минску
   * @returns {number}
   */
  function getUntil2101MinskSeconds() {
    const now = getMinskTime();
    const target = new Date(now);
    target.setHours(START_HOUR, START_MINUTE, 0, 2);
    const diffMs = target - now;
    return diffMs > 0 ? Math.floor(diffMs / 1000) : 0;
  }

  /**
   * Преобразует количество секунд в строку вида "X ч Y мин Z сек"
   * @param {number} seconds
   * @returns {string}
   */
  function formatTimeLeft(seconds) {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    const parts = [];
    if (hrs > 0) parts.push(`${hrs} ч`);
    if (mins > 0) parts.push(`${mins} мин`);
    if (secs > 0 || parts.length === 0) parts.push(`${secs} сек`);
    return parts.join(' ');
  }

  /* ═══ ОКНО РАБОТЫ 21:01–21:30 МИНСК ═══ */
  /**
   * Текущее время по Минску
   * @returns {Date}
   */
  function getMinskTime() {
    const minskTimeString = new Date().toLocaleString('en-US', {
      timeZone: 'Europe/Minsk',
      hour12: false,
    });
    return new Date(minskTimeString);
  }

  /**
   * Является ли текущее время внутри рабочего окна 21:01–21:30 по Минску
   * @returns {boolean}
   */
  function isWorkTimeMinsk() {
    const now = getMinskTime();
    const cur = now.getHours() * 60 + now.getMinutes();
    const start = START_HOUR * 60 + START_MINUTE;
    const end = WORK_END_HOUR * 60 + WORK_END_MINUTE;
    return cur >= start && cur < end;
  }

  /**
   * Секунды до начала рабочего окна 21:01 по Минску
   * @returns {number}
   */
  function secondsUntilWorkStartMinsk() {
    const now = getMinskTime();
    const target = new Date(now);
    target.setHours(START_HOUR, START_MINUTE, 0, 0);
    let diff = target - now;
    if (diff < 0) diff += 24 * 60 * 60 * 1000;
    return Math.floor(diff / 1000);
  }

  /**
   * Секунды до конца рабочего окна 21:30 по Минску
   * @returns {number}
   */
  function secondsUntilWorkEndMinsk() {
    const now = getMinskTime();
    const target = new Date(now);
    target.setHours(WORK_END_HOUR, WORK_END_MINUTE, 0, 0);
    let diff = target - now;
    if (diff < 0) diff += 24 * 60 * 60 * 1000;
    return Math.floor(diff / 1000);
  }

  /* ═══ КЛУБНЫЙ ЛИМИТ 800 ═══ */
  /**
   * Проверяет, достигнут ли клубный лимит взносов (прогресс-бар лимита или хардкод 800).
   * @returns {boolean}
   */
  function isClubLimitReached() {
    const progressBar = document.querySelector('#my-progress .pbar__track[role="progressbar"]');

    if (progressBar) {
      const currentValue = Number(progressBar.getAttribute('aria-valuenow'));
      const maxValue = Number(progressBar.getAttribute('aria-valuemax')) || CLUB_LIMIT_TOTAL;
      if (currentValue >= maxValue) {
        console.info(`${LOG} 💳 Клубный лимит исчерпан (прогресс-бар): ${currentValue}/${maxValue}.`);
        pushInfo(`💳 Клубный лимит исчерпан: ${currentValue}/${maxValue}.`);
        return true;
      }
    }

    // Фолбэк: если прогресс-бара нет, ориентируемся на хардкод 800 и личный счётчик
    if (state.contributed >= CLUB_LIMIT_TOTAL) {
      console.info(`${LOG} 💳 Клубный лимит исчерпан (хардкод 800): ${state.contributed}/${CLUB_LIMIT_TOTAL}.`);
      pushInfo(`💳 Клубный лимит исчерпан: ${state.contributed}/${CLUB_LIMIT_TOTAL}.`);
      return true;
    }

    return false;
  }

  /**
   * Всплывающее уведомление сайта (DLEPush.info), если доступно
   */
  function pushInfo(message, title) {
    try {
      const dp = pageWin.DLEPush || (typeof DLEPush !== 'undefined' ? DLEPush : null);
      if (dp && typeof dp.info === 'function') dp.info(message, title);
    } catch { /* не критично */ }
  }

  /* ═════════════════════════════════════════════════════════════════════════
     СЧЁТЧИК «МОИ ВНЕСЁННЫЕ КАРТЫ» (ТОЛЬКО ЛИЧНЫЕ ВЗНОСЫ)
     Считаем клики по кнопке «Внести карту», которые сделал этот скрипт.
     Значение хранится в localStorage с привязкой к циклу 21:01–21:01,
     поэтому переживает перезагрузку страницы раз в 5 минут.
     ═════════════════════════════════════════════════════════════════════════ */
  const KEY_OWN_CONTRIBUTED = 'chb_own_contributed';
  const KEY_LAST_TG_CARD = 'chb_last_tg_card';

  function loadOwnContributed() {
    try {
      const raw = storage.get(KEY_OWN_CONTRIBUTED);
      if (!raw) return 0;
      const data = JSON.parse(raw);
      if (!data || data.cycle !== getBoostCycleKey()) return 0;
      return Math.max(0, Number(data.count) || 0);
    } catch { return 0; }
  }

  function saveOwnContributed(count) {
    try {
      storage.set(KEY_OWN_CONTRIBUTED, JSON.stringify({ cycle: getBoostCycleKey(), count }));
    } catch { /* не критично */ }
  }

  const state = {
    mode: 'run',                       // run | wait | done
    stopped: false,
    contributed: loadOwnContributed(), // только мои внесённые карты за текущий цикл
    counterCycle: getBoostCycleKey(),
    clicks: 0
  };

  function registerOwnContribution() {
    const cycle = getBoostCycleKey();
    if (state.counterCycle !== cycle) {
      // Начался новый цикл взносов — личный счётчик обнуляется
      state.counterCycle = cycle;
      state.contributed = 0;
    }
    state.contributed++;
    state.clicks++;
    saveOwnContributed(state.contributed);
    updateUI();
  }

  /* Защита от двойного клика по одной и той же карте (наблюдатель + цикл) */
  let lastContributeClick = { id: null, at: 0 };

  /**
   * Клик по кнопке «Внести карту» + учёт личной внесённой карты
   * @param {Element} btn — кнопка .button.button--primary.club__boost-btn
   * @param {string} source — откуда клик (цикл / наблюдатель)
   * @returns {boolean} — был ли выполнен клик
   */
  /**
   * Ждёт, пока кнопка «Внести карту» исчезнет или сменится data-card-id —
   * подтверждение, что клик реально сработал и карта ушла.
   * @param {string|null} prevCardId — id карты до клика
   * @param {number} maxWaitMs — максимальное время ожидания
   * @returns {Promise<boolean>}
   */
  async function waitForCardProcessed(prevCardId, maxWaitMs = 1200) {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      const btn = document.querySelector('.button.button--primary.club__boost-btn');
      if (!btn) return true; // кнопка исчезла — карта внесена
      const id = btn.dataset?.cardId || '';
      if (prevCardId && id !== prevCardId) return true; // карта сменилась
      await sleep(0.05);
    }
    return false; // таймаут — всё равно продолжаем
  }

  function clickContribute(btn, source) {
    if (!btn) return false;
    const id = btn.dataset?.cardId || '';
    const now = Date.now();
    // Мягкая защита: не кликать ту же кнопку чаще раза в 300 мс (было 1500 / 800 мс)
    if (id && lastContributeClick.id === id && now - lastContributeClick.at < 300) return false;
    if (!id && now - lastContributeClick.at < 300) return false;
    lastContributeClick = { id, at: now };
    btn.click();
    registerOwnContribution();
    console.info(`${LOG} 💳 Внесена карта (${source}): ${id || 'без id'}. ${new Date().toLocaleTimeString('ru-RU', { hour12: false })}`);
    return true;
  }

  /* ═════════════════════════════════════════════════════════════════════════
     TELEGRAM-УВЕДОМЛЕНИЯ
     ═════════════════════════════════════════════════════════════════════════ */
  const TELEGRAM_API_URL = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}`;

  const KEY_TG_ON_DATE = 'chb_tg_notif_date';
  const KEY_SKIP_ON_DATE = 'chb_skip_card_date';

  const flags = {
    isOn(key) { return storage.get(key) === getTodayKey(); },
    enable(key) { storage.set(key, getTodayKey()); },
    disable(key) { storage.remove(key); }
  };

  const isTelegramConfigured = () => !!(USERNAME_MAPPING && TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID);
  const isTelegramOnToday = () => isTelegramConfigured() && flags.isOn(KEY_TG_ON_DATE);
  const isSkipOnToday = () => flags.isOn(KEY_SKIP_ON_DATE);

  let menuTgId = null;
  let menuSkipId = null;
  let menuPingId = null;

  function safeUnregister(id) {
    if (id == null) return;
    try { if (typeof GM_unregisterMenuCommand === 'function') GM_unregisterMenuCommand(id); } catch {}
  }

  function registerMenu(title, fn) {
    try {
      if (typeof GM_registerMenuCommand !== 'function') return null;
      return GM_registerMenuCommand(title, fn);
    } catch (e) {
      console.warn(`${LOG} Меню недоступно (нет GM_registerMenuCommand):`, e);
      return null;
    }
  }

  /**
   * Перерегистрирует пункты меню с актуальными подписями (вкл/выкл на сегодня)
   */
  function refreshMenuCommands() {
    safeUnregister(menuTgId); menuTgId = null;
    safeUnregister(menuSkipId); menuSkipId = null;
    safeUnregister(menuPingId); menuPingId = null;

    if (isTelegramConfigured()) {
      menuTgId = registerMenu(
        flags.isOn(KEY_TG_ON_DATE)
          ? '⏹ Выключить уведомления в Telegram (сегодня вкл)'
          : '▶ Включить уведомления в Telegram (сегодня выкл)',
        toggleTelegramNotifications
      );
      menuPingId = registerMenu('📣 Призвать членов клуба в Telegram-чате', notificationAllTelegramUsers);
    }

    menuSkipId = registerMenu(
      flags.isOn(KEY_SKIP_ON_DATE)
        ? '⏹ Выключить пропуск карт без владельцев (сегодня вкл)'
        : '▶ Включить пропуск карт без владельцев (сегодня выкл)',
      toggleSkipEmptyCard
    );
  }

  function toggleTelegramNotifications() {
    if (!isTelegramConfigured()) return;

    if (flags.isOn(KEY_TG_ON_DATE)) {
      flags.disable(KEY_TG_ON_DATE);
      stopBoostObserver();
      console.log(`${LOG} 🔕 Telegram-уведомления выключены на сегодня.`);
    } else {
      flags.enable(KEY_TG_ON_DATE);
      console.log(`${LOG} 🔔 Telegram-уведомления включены на сегодня.`);
      observeBoostOwners();
    }

    refreshMenuCommands();
    updateUI();
  }

  function toggleSkipEmptyCard() {
    if (flags.isOn(KEY_SKIP_ON_DATE)) {
      flags.disable(KEY_SKIP_ON_DATE);
      console.log(`${LOG} ⏹ Пропуск карт без владельцев выключен на сегодня.`);
    } else {
      flags.enable(KEY_SKIP_ON_DATE);
      console.log(`${LOG} ⏭ Пропуск карт без владельцев включён на сегодня.`);
    }

    refreshMenuCommands();
    updateUI();
  }

  function notificationAllTelegramUsers() {
    if (!isTelegramConfigured()) return;
    sendTelegramMessage(RAW_USERNAME_MAPPING);
    console.log(`${LOG} 📣 Призыв членов клуба отправлен в Telegram.`);
    pushInfo('Члены клуба призваны в Telegram-чате.');
  }

  /**
   * ID текущей карты: кнопка обновления → кнопка взноса → любой data-card-id
   * @returns {string|null}
   */
  function getCurrentCardId() {
    const refresh = document.querySelector('.button.button--primary.club__boost__refresh-btn');
    if (refresh?.dataset?.cardId) return String(refresh.dataset.cardId);

    const contribute = document.querySelector('.button.button--primary.club__boost-btn');
    if (contribute?.dataset?.cardId) return String(contribute.dataset.cardId);

    const any = document.querySelector('.club-boost--content [data-card-id], .club-boost__inner [data-card-id]');
    return any?.dataset?.cardId ? String(any.dataset.cardId) : null;
  }

  /**
   * Владельцы текущей карты (username из ссылок /user/<ник>/)
   * @returns {string[]}
   */
  function getUsersWithCard() {
    const out = [];
    document.querySelectorAll('.club-boost__user').forEach(user => {
      const link = user.querySelector('a[href^="/user/"]');
      const href = link?.getAttribute('href') || '';
      const match = href.match(/^\/user\/([^/?#]+)/);
      if (!match) return;
      try { out.push(decodeURIComponent(match[1])); } catch { out.push(match[1]); }
    });
    return out;
  }

  function getCardImageUrl() {
    try {
      const img = document.querySelector('.club-boost__image.anime-cards__item img');
      const src = img?.getAttribute('src');
      return src ? new URL(src, location.origin).href : null;
    } catch { return null; }
  }

  /**
   * Запрос к Telegram Bot API (GM_xmlhttpRequest, иначе fetch)
   */
  function tgApiRequest(endpoint, payload) {
    const url = `${TELEGRAM_API_URL}/${endpoint}`;
    const body = JSON.stringify(payload);

    const done = (status, text) => {
      if (status < 200 || status >= 300) {
        console.error(`${LOG} ❌ Telegram HTTP ${status}: ${String(text || '').slice(0, 200)}`);
        return;
      }
      try {
        const data = JSON.parse(text);
        if (data && data.ok === false) console.error(`${LOG} ❌ Telegram error:`, data);
        else console.log(`${LOG} 📨 Telegram: отправлено (${endpoint})`);
      } catch { /* не JSON — не критично */ }
    };

    if (typeof GM_xmlhttpRequest === 'function') {
      try {
        GM_xmlhttpRequest({
          method: 'POST',
          url,
          headers: { 'Content-Type': 'application/json' },
          data: body,
          onload: r => done(r.status, r.responseText),
          onerror: e => console.error(`${LOG} ❌ Telegram network error:`, e?.error || e),
          ontimeout: () => console.error(`${LOG} ❌ Telegram timeout`)
        });
        return;
      } catch (e) {
        console.warn(`${LOG} GM_xmlhttpRequest недоступен, используем fetch:`, e);
      }
    }

    pageWin.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
      .then(r => r.text().then(t => done(r.status, t)))
      .catch(err => console.error(`${LOG} ❌ Telegram fetch error:`, err));
  }

  /**
   * Отправляет сообщение и/или фото в Telegram
   * @param {string} text — текст (HTML)
   * @param {string|null} imageUrl — (опц.) URL картинки
   */
  function sendTelegramMessage(text, imageUrl = null) {
    if (!isTelegramConfigured()) return;

    const base = { chat_id: TELEGRAM_CHAT_ID, parse_mode: 'HTML' };
    if (TELEGRAM_MESSAGE_TOPIC_ID != null && TELEGRAM_MESSAGE_TOPIC_ID !== '') {
      const topicId = Number(TELEGRAM_MESSAGE_TOPIC_ID);
      if (Number.isFinite(topicId)) base.message_thread_id = topicId;
    }

    if (imageUrl) tgApiRequest('sendPhoto', { ...base, photo: imageUrl, caption: text });
    else tgApiRequest('sendMessage', { ...base, text });
  }

  function tgCardWasSentToday(cardId) {
    return storage.get(KEY_LAST_TG_CARD) === `${getTodayKey()}|${cardId}`;
  }

  /**
   * Уведомление о карте и её владельцах (только если владельцы есть)
   * @returns {boolean} — true, если сообщение отправлено
   */
  function notifyTelegramAboutCard(cardId) {
    if (!isTelegramOnToday()) return false;
    if (tgCardWasSentToday(cardId)) return false;

    const users = getUsersWithCard();
    if (users.length === 0) return false;

    const names = users.map(name => USERNAME_MAPPING[name.toLowerCase()] || name);
    const text = `Карта <code>${cardId}</code>: ${names.join(', ')}`;

    sendTelegramMessage(text, getCardImageUrl());
    storage.set(KEY_LAST_TG_CARD, `${getTodayKey()}|${cardId}`);
    console.log(`${LOG} 📨 В Telegram: карта ${cardId} — ${names.join(', ')}`);
    pushInfo(text, 'Отправлено в Telegram:');
    return true;
  }

  function notifyAboutCurrentCard() {
    if (!isTelegramOnToday()) return;
    const cardId = getCurrentCardId();
    if (cardId) notifyTelegramAboutCard(cardId);
  }

  /* ═════════════════════════════════════════════════════════════════════════
     НАБЛЮДАТЕЛЬ ЗА КАРТОЙ (механика оригинала Anton Zelinsky)
     Следит за .club-boost--content: кликает «Внести карту» / «Пропустить»,
     а при смене карты отправляет уведомление в Telegram через 4 секунды.
     Запускается при включённых на сегодня Telegram-уведомлениях.
     ═════════════════════════════════════════════════════════════════════════ */
  let observerInstance = null;
  let boostChangeTimeoutId = null;

  function observeBoostOwners() {
    if (!isTelegramOnToday()) return;
    if (observerInstance) return;

    const target = document.querySelector('.club-boost--content');
    if (!target) return;

    // Отправка уведомления о текущей карте при первом запуске наблюдателя
    notifyAboutCurrentCard();

    observerInstance = new MutationObserver(() => {
      // Очистка таймера для отмены отправки уведомления о предыдущей карте
      clearTimeout(boostChangeTimeoutId);

      // Наблюдатель НЕ кликает — только уведомляет о смене карты (клики только в handleBoost).
      boostChangeTimeoutId = setTimeout(notifyAboutCurrentCard, DELAY_SEND_MESSAGE__SEC * 1000);
    });

    observerInstance.observe(target, { childList: true, subtree: false });
  }

  function stopBoostObserver() {
    if (observerInstance) {
      clearTimeout(boostChangeTimeoutId);
      observerInstance.disconnect();
      observerInstance = null;
    }
  }

  /* ═════════════════════════════════════════════════════════════════════════
     МЕХАНИКА ВНЕСЕНИЯ ВКЛАДОВ (из AnimeStars Club Booster)
     ═════════════════════════════════════════════════════════════════════════ */

  /**
   * Проверяет, достигнут ли лимит внесённых карт (прогресс-бар лимита).
   * Используется только как условие остановки, НЕ для счётчика моих карт.
   * @returns {boolean}
   */
  function isBoostLimitReached() {
    const progressBar = document.querySelector('#my-progress .pbar__track[role="progressbar"]');

    if (!progressBar) {
      console.warn(`${LOG} Не удалось найти progressbar лимита пожертвований карт.`);
      return false;
    }

    const currentValue = Number(progressBar.getAttribute('aria-valuenow'));
    const maxValue = Number(progressBar.getAttribute('aria-valuemax'));

    if (currentValue >= maxValue) {
      console.info(`${LOG} 💳 Лимит карт исчерпан: ${currentValue}/${maxValue}. ${new Date().toLocaleTimeString()}.`);
      pushInfo(`💳 Лимит карт исчерпан: ${currentValue}/${maxValue}.`);
      return true;
    }

    return false;
  }

  /**
   * Основной цикл внесения вкладов (оптимизированный):
   * «Обновить карту» → 0.1 с → «Внести карту» → подтверждение смены карты → 0.2 с → лимит → окно 21:01–21:30 →repeat
   * @returns {Promise<void>}
   */
  async function handleBoost() {
    console.log(`${LOG} Внесение вкладов начато. Окно работы: 21:01–21:30 МСК. Клубный лимит: 800.`);
    console.log(`${LOG} Последняя карта: ${storage.get(KEY_LAST_TG_CARD)}`);

    do {
      // Окно работы 21:01–21:30 по Минску — стоп после 21:30
      if (!isWorkTimeMinsk()) {
        state.mode = 'done';
        state.stopped = true;
        console.log(`${LOG} 🏁 Окно работы закрыто (после 21:30 МСК).`);
        pushInfo('Окно работы бустера закрыто (21:30 МСК).');
        break;
      }

      // Клубный лимит 800 — стоп если достигнут
      if (isClubLimitReached()) {
        clearTimeout(boostChangeTimeoutId);
        stopBoostObserver();
        state.mode = 'done';
        state.stopped = true;
        break;
      }

      const refreshBtn = document.querySelector('.button.button--primary.club__boost__refresh-btn');
      if (refreshBtn) {
        const beforeId = refreshBtn.dataset?.cardId || null;
        refreshBtn.click();
        console.log(`${LOG} 🔄 Обновлена карта: ${beforeId}.`);
        await sleep(DELAY_BOOST_AFTER_REFRESH_SEC);
      }

      const contributeBtn = document.querySelector('.button.button--primary.club__boost-btn');
      if (contributeBtn) {
        const cardIdBefore = contributeBtn.dataset?.cardId || null;
        clickContribute(contributeBtn, 'цикл');

        // Подтверждение клика: ждём исчезновения кнопки или смены карты (макс 1.2 с)
        await waitForCardProcessed(cardIdBefore);

        await sleep(DELAY_RREFRESH_SEC);
      }

      if (isBoostLimitReached()) {
        clearTimeout(boostChangeTimeoutId);
        stopBoostObserver();
        state.mode = 'done';
        state.stopped = true;
        break;
      }

      if (isClubLimitReached()) {
        clearTimeout(boostChangeTimeoutId);
        stopBoostObserver();
        state.mode = 'done';
        state.stopped = true;
        break;
      }

      if (getUsersWithCard().length === 0 && isSkipOnToday()) {
        console.info(`${LOG} 💳 Нет владельцев карты: ${refreshBtn?.dataset?.cardId || ''} в цикле.`);
        const skipBtn = document.querySelector('.club-boost__replace-btn');
        if (skipBtn) {
          skipBtn.click();
          console.info(`${LOG} 💳 Пропущена в цикле карта без владельцев: ${refreshBtn?.dataset?.cardId || ''}.`);
        }
      }
    } while (true);
  }

  /* ═══ СЧЁТЧИК В DOCK MASTER UI ═══
     Пассивный индикатор МОИХ внесённых карт в доке Master UI (паттерн Radar).
     ЛКМ/ПКМ не перехватываются. Показывает только личный счётчик, не общий. */
  let dockBtn = null;
  let dockTimer = null;

  function injectCounterStyle() {
    if (document.getElementById('chb-dock-style')) return;
    const st = document.createElement('style');
    st.id = 'chb-dock-style';
    st.textContent = `
.ch-dock-btn.chb-dock-count{width:auto;min-width:46px;padding:0 9px;gap:4px;font-size:13px;font-weight:800;color:#7fe9ff;border-radius:10px;pointer-events:none;cursor:default;}
.ch-dock-btn.chb-dock-count i{font-size:14px;line-height:1;}
.ch-dock-btn.chb-dock-count.done{color:#a855f7;border-color:#a855f7;background:rgba(168,85,247,.14);}
@media (prefers-reduced-motion: reduce){.ch-dock-btn.chb-dock-count{transition:none;}}`;
    document.head.appendChild(st);
  }

  function buildDockCounter() {
    const dock = document.getElementById('chMasterDock');
    if (!dock || dockBtn) return;
    injectCounterStyle();
    dockBtn = document.createElement('button');
    dockBtn.type = 'button';
    dockBtn.id = 'chBtnBooster';
    dockBtn.className = 'ch-dock-btn chb-dock-count';
    dockBtn.innerHTML = '<i class="fas fa-fire"></i><span id="chbDockCount">0</span>';
    dock.appendChild(dockBtn);
    updateUI();
    console.log(`${LOG} 🧷 Счётчик моих внесённых карт закреплён внизу дока Master UI (пассивный).`);
  }

  function initDockCounter() {
    /* Dock Master UI может строиться чуть позже (document-idle) — ждём до 60с (как Radar) */
    let tries = 0;
    dockTimer = setInterval(() => {
      if (document.getElementById('chMasterDock')) { clearInterval(dockTimer); buildDockCounter(); }
      else if (++tries > 240) { clearInterval(dockTimer); console.warn(`${LOG} ⚠️ Dock Master UI не найден — счётчик не отображается (включи Master UI).`); }
    }, 250);
  }

  function updateUI() {
    if (!dockBtn) return;
    const span = document.getElementById('chbDockCount');
    if (span) span.textContent = state.contributed;
    const done = state.stopped || state.mode === 'done';
    dockBtn.classList.toggle('done', done);
    dockBtn.classList.remove('paused');

    let label = '💳 Мои внесённые карты: ' + state.contributed;
    if (done) {
      label = '🏁 ' + label;
    } else if (state.mode === 'wait') {
      label = '⏳ ' + label + ' · до 21:01 МСК: ' + formatTimeLeft(getUntil2101MinskSeconds());
    } else if (state.mode === 'run') {
      label = '🚀 ' + label;
    }

    const tgNote = isTelegramConfigured()
      ? (isTelegramOnToday() ? 'Telegram: вкл' : 'Telegram: выкл')
      : 'Telegram: не настроен';
    const skipNote = isSkipOnToday() ? 'пропуск пустых: вкл' : 'пропуск пустых: выкл';
    dockBtn.title = `${label}\n${tgNote} · ${skipNote}\nИндикатор работы бустера — неактивен (только мои внесённые карты)`;
  }

  /* ═══ ОФОРМЛЕНИЕ (из оригинала) ═══ */
  function fixStyle() {
    try {
      if (document.getElementById('chb-dlepush-style')) return;
      const style = document.createElement('style');
      style.id = 'chb-dlepush-style';
      style.textContent = `.DLEPush-notification a { color: #333 !important; }`;
      document.head.appendChild(style);
    } catch { /* не критично */ }
  }

  function fixJs() {
    try {
      const dp = pageWin.DLEPush || (typeof DLEPush !== 'undefined' ? DLEPush : null);
      const jq = pageWin.jQuery || pageWin.$ || (typeof $ !== 'undefined' ? $ : null);
      if (!dp || !jq || typeof jq.jGrowl !== 'function') return;

      // Уменьшает задержку отображения предупреждений до 1 секунды (как в оригинале)
      dp.warning = function (message, title, life) {
        return jq.jGrowl(message, {
          header: title ? title : '',
          theme: 'push-warning',
          icon: `
            <svg width="28" height="28" fill="currentColor" viewBox="0 0 28 28">
              <path d="M16 21.484v-2.969c0-0.281-0.219-0.516-0.5-0.516h-3c-0.281 0-0.5 0.234-0.5
              0.516v2.969c0 0.281 0.219 0.516 0.5 0.516h3c0.281 0 0.5-0.234 0.5-0.516zM15.969
              15.641l0.281-7.172c0-0.094-0.047-0.219-0.156-0.297-0.094-0.078-0.234-0.172-0.375-
              0.172h-3.437c-0.141 0-0.281 0.094-0.375 0.172-0.109 0.078-0.156 0.234-0.156
              0.328l0.266 7.141c0 0.203 0.234 0.359 0.531 0.359h2.891c0.281 0 0.516-0.156
              0.531-0.359zM15.75 1.047l12 22c0.344 0.609 0.328 1.359-0.031 1.969s-1.016
              0.984-1.719 0.984h-24c-0.703 0-1.359-0.375-1.719-0.984s-0.375-1.359-0.031-
              1.969l12-22c0.344-0.641 1.016-1.047 1.75-1.047s1.406 0.406 1.75 1.047z">
              </path>
            </svg>`.trim(),
          life: life ? life : 1000
        });
      };
    } catch { /* не критично */ }
  }

  /**
   * Перезагружает страницу через 5 минут (для обновления статистики) — как в оригинале
   */
  function reloadPageAfter5min() {
    pushInfo('Страница перезагрузится через 5 минут.');
    setTimeout(() => {
      location.reload();
    }, RELOAD_EVERY_MIN * 60 * 1000);
  }

  /**
   * Запуск автоматизации вкладов: окно 21:01–21:30 по Минску, клубный лимит 800
   * @returns {Promise<void>}
   */
  async function runBoost() {
    console.log(`${LOG} ✅ Загружен. Окно работы: 21:01–21:30 МСК. Клубный лимит: 800. Быстрый цикл без пауз на 502.`);

    initDockCounter();
    refreshMenuCommands();
    updateUI();

    if (isTelegramConfigured()) {
      console.log(`${LOG} 🔔 Telegram настроен. Участников в маппинге: ${Object.keys(USERNAME_MAPPING).length}. Включение на сегодня — в меню скрипта.`);
    } else {
      console.log(`${LOG} ℹ️ Telegram не настроен (пустой маппинг/чат) — работают только автовзносы.`);
    }

    // Если ещё не наступило 21:01 — ждём начала окна работы
    const now = getMinskTime();
    const cur = now.getHours() * 60 + now.getMinutes();
    const start = START_HOUR * 60 + START_MINUTE;
    const end = WORK_END_HOUR * 60 + WORK_END_MINUTE;

    if (cur < start) {
      const secondsLeft = secondsUntilWorkStartMinsk();
      const hh = String(START_HOUR).padStart(2, '0');
      const mm = String(START_MINUTE).padStart(2, '0');
      state.mode = 'wait';
      console.log(`${LOG} ⏳ До ${hh}:${mm} по Минску осталось ${formatTimeLeft(secondsLeft)}. Ждём начала окна работы.`);
      updateUI();
      while (cur < start) {
        updateUI();
        await sleep(Math.min(secondsUntilWorkStartMinsk() || 1, 10));
        const n = getMinskTime();
        cur = n.getHours() * 60 + n.getMinutes();
      }
      updateUI();
      await sleep(2);
      pushInfo(`${hh}:${mm} МСК — окно работы открыто, начинаю взносы.`);
      console.log(`${LOG} 🕘 ${hh}:${mm} МСК — окно работы открыто.`);
    } else if (cur >= end) {
      state.mode = 'done';
      state.stopped = true;
      console.log(`${LOG} ℹ️ Окно работы уже закрыто (после 21:30 МСК). Сброс — 21:01 МСК.`);
      updateUI();
      return;
    }

    if (isClubLimitReached()) {
      state.mode = 'done';
      state.stopped = true;
      console.log(`${LOG} ℹ️ Клубный лимит 800 уже достигнут — работа не требуется.`);
      updateUI();
      return;
    }

    if (isBoostLimitReached()) {
      state.mode = 'done';
      state.stopped = true;
      console.log(`${LOG} ℹ️ Лимит карт уже достигнут — работа не требуется. Сброс — 21:01 МСК.`);
      updateUI();
      return;
    }

    if (isTelegramConfigured() && isTelegramOnToday()) {
      observeBoostOwners();
    }

    fixStyle();
    fixJs();

    state.mode = 'run';
    updateUI();

    await handleBoost();
    state.mode = 'done';
    state.stopped = true;
    console.log(`${LOG} 🏁 Внесение вкладов завершено. Моих внесённых карт за цикл: ${state.contributed}.`);
    updateUI();
  }

  runBoost().catch(e => console.error(`${LOG} ❌ Ошибка запуска:`, e));
})();
