// ==UserScript==
// @name         CH Club Donator
// @namespace    hermes-anime
// @version      1.0.0
// @description  Клубный донатор: Обновить карту + Внести карту на /clubs/boost/. Окно работы 21:01–21:30 МСК. Клубный лимит 800. Стекло-UI в доке Master UI. Без пауз на 502.
// @author       Hermes-Anime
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
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  // Скрипт работает только на странице внесения вклада в клуб
  if (!/^\/clubs\/boost(?:\/|$)/.test(location.pathname)) return;

  // ═══ НАСТРОЙКИ ═══ (чтение из панели настроек Master UI, ключи ch_set_*)
  const _num = (k, d) => { try { const raw = localStorage.getItem(k); if (raw === null || raw === '') return d; const v = Number(raw); return Number.isFinite(v) ? v : d; } catch { return d; } };
  const _bool = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v === 'true'; } catch { return d; } };
  const CFG = {
    delayAfterRefreshSec: _num('ch_set_delay_after_refresh', 0.1),   // после «Обновить карту» → перед «Внести»
    delayBetweenCardsSec: _num('ch_set_delay', 0.2),   // пауза между картами
    clubLimitTotal: _num('ch_set_club_limit', 800),         // общий клубный лимит взносов
    workStart: { h: 21, m: 1 },  // начало работы (Минск)
    workEnd:   { h: 21, m: 30 }, // конец работы (Минск)
    skipEmpty: _bool('ch_set_skip_empty', false),            // пропускать карты без владельцев (кнопка «Пропустить»)
  };

  const LS_COUNT = 'chd_donator_count';
  const LS_CYCLE = 'chd_donator_cycle';

  const storage = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, String(v)); return true; } catch { return false; } },
  };

  // ═══ ВРЕМЯ ПО МИНСКУ ═══
  function getMinskTime() {
    const s = new Date().toLocaleString('en-US', { timeZone: 'Europe/Minsk', hour12: false });
    return new Date(s);
  }

  function getCycleKey() {
    const d = getMinskTime();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function isWorkTime(now = getMinskTime()) {
    const cur = now.getHours() * 60 + now.getMinutes();
    const start = CFG.workStart.h * 60 + CFG.workStart.m;
    const end = CFG.workEnd.h * 60 + CFG.workEnd.m;
    return cur >= start && cur < end;
  }

  function secondsUntilWorkStart() {
    const now = getMinskTime();
    const target = new Date(now);
    target.setHours(CFG.workStart.h, CFG.workStart.m, 0, 0);
    let diff = target - now;
    if (diff < 0) diff += 24 * 60 * 60 * 1000;
    return Math.floor(diff / 1000);
  }

  function secondsUntilWorkEnd() {
    const now = getMinskTime();
    const target = new Date(now);
    target.setHours(CFG.workEnd.h, CFG.workEnd.m, 0, 0);
    let diff = target - now;
    if (diff < 0) diff += 24 * 60 * 60 * 1000;
    return Math.floor(diff / 1000);
  }

  const sleep = s => new Promise(r => setTimeout(r, s * 1000));

  // ═══ СОСТОЯНИЕ ═══
  const cycle = getCycleKey();
  const savedCycle = storage.get(LS_CYCLE);
  const savedCount = storage.get(LS_COUNT);
  const state = {
    cycle,
    count: (savedCycle === cycle && savedCount != null) ? Number(savedCount) : 0,
    mode: 'wait', // wait | run | done | ended
    stopped: false,
  };

  // ═══ UI: СТЕКЛО-КНОПКА В ДОКЕ MASTER UI ═══
  let dockBtn = null;

  function injectStyle() {
    if (document.getElementById('chd-donator-style')) return;
    const st = document.createElement('style');
    st.id = 'chd-donator-style';
    st.textContent = `
.chd-donate-btn{width:auto;min-width:62px;padding:0 11px;gap:6px;font-size:12px;font-weight:800;border-radius:10px;pointer-events:none;cursor:default;display:flex;align-items:center;justify-content:center;backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,0.08);background:rgba(13,19,41,0.7);color:#7fe9ff;transition:all .2s;}
.chd-donate-btn.run{color:#4ade80;border-color:rgba(74,222,128,0.4);box-shadow:0 0 14px rgba(74,222,128,0.15);}
.chd-donate-btn.done{color:#a855f7;border-color:rgba(168,85,247,0.4);background:rgba(168,85,247,0.12);}
.chd-donate-btn.wait{color:#bbb;border-color:rgba(255,255,255,0.1);}
.chd-donate-btn.ended{color:#fb7185;border-color:rgba(251,113,133,0.4);}
.chd-donate-btn i{font-size:14px;line-height:1;}
@media(prefers-reduced-motion:reduce){.chd-donate-btn{transition:none}}
    `;
    document.head.appendChild(st);
  }

  function buildDock() {
    const dock = document.getElementById('chMasterDock');
    if (!dock || dockBtn) return;
    injectStyle();
    dockBtn = document.createElement('button');
    dockBtn.type = 'button';
    dockBtn.className = 'ch-dock-btn chd-donate-btn wait';
    dockBtn.id = 'chBtnClubDonator';
    dockBtn.setAttribute('role', 'button');
    dockBtn.setAttribute('aria-label', 'Клубный донатор: донат карт в клуб');
    dockBtn.innerHTML = '<i class="fas fa-donate"></i><span id="chdDonateCount">0</span>';
    dock.appendChild(dockBtn);
    updateUI();
  }

  function initDock() {
    let tries = 0;
    const iv = setInterval(() => {
      if (document.getElementById('chMasterDock')) { clearInterval(iv); buildDock(); }
      else if (++tries > 240) clearInterval(iv);
    }, 250);
  }

  function updateUI() {
    if (!dockBtn) return;
    const span = document.getElementById('chdDonateCount');
    if (span) span.textContent = state.count;
    dockBtn.className = 'ch-dock-btn chd-donate-btn ' + state.mode;
    let label = `Клубный донатор: ${state.count} / ${CFG.clubLimitTotal}`;
    if (state.mode === 'wait') label += ` · до 21:01 ${formatTimeLeft(secondsUntilWorkStart())}`;
    else if (state.mode === 'ended') label += ` · окно закрыто 21:30`;
    dockBtn.title = `${label}\nЗадержка: ${CFG.delayBetweenCardsSec}с · Клубный лимит: ${CFG.clubLimitTotal}\nСтраница: только /clubs/boost/`;
  }

  function formatTimeLeft(sec) {
    const m = Math.floor(sec / 60), s = sec % 60;
    return `${m} мин ${s} сек`;
  }

  function toast(msg, color = '#4ade80') {
    if (window.__CH?.features?.masterUi?.showToast)
      window.__CH.features.masterUi.showToast(msg, color);
    else console.log('[CH Club Donator]', msg);
  }

  // ═══ СЕЛЕКТОРЫ ═══
  const SEL_REFRESH = '.button.button--primary.club__boost__refresh-btn';
  const SEL_CONTRIBUTE = '.button.button--primary.club__boost-btn';
  const SEL_SKIP = '.club-boost__replace-btn, [class*="replace-btn"]';
  const SEL_PROGRESS = '#my-progress .pbar__track[role="progressbar"]';

  function isClubLimitReached() {
    const bar = document.querySelector(SEL_PROGRESS);
    if (!bar) return false;
    const cur = Number(bar.getAttribute('aria-valuenow'));
    const mx = Number(bar.getAttribute('aria-valuemax')) || CFG.clubLimitTotal;
    return cur >= mx || cur >= CFG.clubLimitTotal;
  }

  // ═══ ПОДТВЕРЖДЕНИЕ КЛИКА ═══
  async function waitForCardProcessed(prevCardId, maxWaitMs = 1200) {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      const btn = document.querySelector(SEL_CONTRIBUTE);
      if (!btn) return true; // кнопка исчезла — карта внесена
      const id = btn.dataset?.cardId || '';
      if (prevCardId && id !== prevCardId) return true; // карта сменилась
      await sleep(0.05);
    }
    return false; // таймаут — всё равно продолжаем
  }

  // ═══ ОСНОВНОЙ ЦИКЛ ДОНАТА ═══
  async function runDonate() {
    // В объединённом скрипте (document-start) ждём готовности DOM, чтобы не крутить цикл вхолостую
    if (document.readyState === 'loading') {
      await new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }));
    }
    initDock();

    // Если ещё не время — ждём начала окна 21:01
    if (!isWorkTime()) {
      state.mode = 'wait';
      updateUI();
      toast(`⏳ Ожидание 21:01 МСК (осталось ${formatTimeLeft(secondsUntilWorkStart())})`);
      return;
    }

    state.mode = 'run';
    updateUI();
    toast('🚀 Клубный донатор запущен (21:01–21:30 МСК)');

    let lastClick = { id: null, at: 0 };

    do {
      if (state.stopped) break;

      // Временное окно 21:01–21:30
      if (!isWorkTime()) {
        state.mode = 'ended';
        state.stopped = true;
        toast('🏁 Окно работы закрыто (21:30 МСК)');
        updateUI();
        break;
      }

      // Клубный лимит 800
      if (isClubLimitReached()) {
        state.mode = 'done';
        state.stopped = true;
        toast('🏁 Клубный лимит 800 достигнут');
        updateUI();
        break;
      }

      // 1. Обновить карту
      const refreshBtn = document.querySelector(SEL_REFRESH);
      if (refreshBtn) {
        refreshBtn.click();
        await sleep(CFG.delayAfterRefreshSec);
      } else if (!document.querySelector(SEL_CONTRIBUTE)) {
        // Кнопок ещё нет на странице — ждём, чтобы не крутить цикл вхолостую
        await sleep(0.15);
        continue;
      }

      // 2. Внести карту
      const contributeBtn = document.querySelector(SEL_CONTRIBUTE);
      if (contributeBtn) {
        const cardIdBefore = contributeBtn.dataset?.cardId || null;
        const id = contributeBtn.dataset?.cardId || '';
        const now = Date.now();

        // Мягкая защита от двойного клика (300 мс)
        if (id && lastClick.id === id && now - lastClick.at < 300) {
          await sleep(CFG.delayBetweenCardsSec);
          continue;
        }
        if (!id && now - lastClick.at < 300) {
          await sleep(CFG.delayBetweenCardsSec);
          continue;
        }
        lastClick = { id, at: now };

        contributeBtn.click();
        state.count++;
        storage.set(LS_COUNT, String(state.count));
        storage.set(LS_CYCLE, cycle);
        updateUI();
        toast(`💳 Карта внесена${id ? ': ' + id : ''} (#${state.count})`, '#4ade80');

        // Опциональный пропуск карт без владельцев
        if (CFG.skipEmpty) {
          const owners = document.querySelectorAll('.club-boost__user a[href^="/user/"]').length;
          if (owners === 0) {
            const skip = document.querySelector(SEL_SKIP);
            if (skip) skip.click();
          }
        }

        await waitForCardProcessed(cardIdBefore);
        await sleep(CFG.delayBetweenCardsSec);
      }
    } while (true);

    if (!state.stopped) {
      state.mode = 'done';
      toast('🏁 Цикл донатов завершён');
      updateUI();
    }
  }

  runDonate().catch(e => console.error('[CH Club Donator] Ошибка:', e));
})();
