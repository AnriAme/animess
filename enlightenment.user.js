// ==UserScript==
// @name         CH Enlightenment
// @namespace    http://tampermonkey.net/
// @version      2026.12.18
// @description  Модуль просветления с сохранением состояния между страницами. Сеть — через CH.net, только на страницах карт.
// @author       test (оригинал), witherabbit (интеграция)
// @match        https://animesss.com/cards/*
// @match        https://animesss.tv/cards/*
// @match        https://asstars.tv/cards/*
// @match        https://*.asstars.tv/cards/*
// @match        https://astars.club/cards/*
// @match        https://*.astars.club/cards/*
// @match        https://animestars.org/cards/*
// @grant        none
// @license      MIT
// ==/UserScript==

(() => {
'use strict';

const init = (CH) => {
    console.log('[CH Enlightenment] init');
    const currentDomain = window.location.origin;
    const STORAGE_PAGE_KEY = 'ch_enlightenment_page';
    const STORAGE_RUNNING_KEY = 'ch_enlightenment_running'; // НОВОЕ

    let isRunning = false;
    let isCompleted = false;
    let currentPage = parseInt(localStorage.getItem(STORAGE_PAGE_KEY) || '1', 10);
    let abortController = null;
    let pageFailStreak = 0; // v4.3: защита от вечного цикла при недоступном сервере

    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
    const getRandomDelay = (min, max) => Math.floor(Math.random() * (max - min + 1) + min);

    async function checkEnlightenment() {
        try {
            const profileLinkElement = document.querySelector('.header__ava a[href*="/user/"]') || document.querySelector('a[href*="/user/"]');
            if (!profileLinkElement) return false;
            const profileUrl = profileLinkElement.href.split('?')[0];
            const response = await window.__CH.net.request(profileUrl);   // v5.0: через планировщик
            const html = await response.text();
            const doc = new DOMParser().parseFromString(html, "text/html");
            const questItems = doc.querySelectorAll(".shop__get-coins li");
            let isDone = false;
            questItems.forEach(item => { if (item.textContent.includes("Познать просветление") && item.classList.contains("reward-activated")) isDone = true; });

            if (isDone) {
                isCompleted = true;
                localStorage.setItem(STORAGE_RUNNING_KEY, 'false'); // Сбрасываем фарм
            }
            return isDone;
        } catch (error) { console.error("Ошибка проверки профиля:", error); return false; }
    }

    // v5.0: сеть — через CH.net (общий rate-limit, одна повторная попытка, circuit breaker).
    // Собственный retry-цикл убран: именно он добивал сервер в 502 (3 попытки × паузы 10-60с на каждую карту).
    async function fetchSilent(url) {
        if (!isRunning) return null;
        try {
            const resp = await window.__CH.net.request(url, { priority: 'low' });
            return resp;
        } catch (error) {
            if (error?.chStress || error?.name === 'AbortError') return null;
            console.error('[CH Enlightenment] сеть:', error);
            return null;
        }
    }

    async function processPages() {
        while (isRunning) {
            const pageUrl = `${currentDomain}/cards/page/${currentPage}/`;
            try {
                const response = await fetchSilent(pageUrl);
                if (!response) {
                    if (!isRunning) return;
                    pageFailStreak++;
                    if (pageFailStreak >= 5) {
                        console.error('⛔ 5 страниц подряд недоступны — останавливаю фарм просветления.');
                        stopScript();
                        window.__CH?.features?.masterUi?.showToast?.('⛔ Просветление: сервер недоступен, фарм остановлен', '#ef4444');
                        return;
                    }
                    console.warn(`⚠️ Страница ${currentPage}: сервер недоступен. Пауза 30с, попытка ${pageFailStreak}/5.`);
                    await sleep(30000);
                    continue;
                }
                if (!response.ok) break; // 404/403 и иное — конец пагинации
                pageFailStreak = 0;
                const text = await response.text();
                const doc = new DOMParser().parseFromString(text, "text/html");
                const cards = doc.querySelectorAll(".anime-cards__item");
                const cardIds = Array.from(cards).map(card => card.getAttribute("data-id"));
                if (cardIds.length === 0) { console.log('🏁 Конец пагинации.'); stopScript(); currentPage = 1; localStorage.setItem(STORAGE_PAGE_KEY, '1'); return; }
                for (let i = 0; i < cardIds.length; i++) {
                    if (!isRunning) return;
                    if (document.hidden) {            // v5.0: не грузим сервер из скрытой вкладки
                        while (document.hidden && isRunning) await sleep(2000);
                        if (!isRunning) return;
                    }
                    // v5.0: один запрос на карту вместо трёх — /cards/users/ отдаёт все счётчики
                    // (#owners-count / #owners-need / #owners-trade), отдельные trade/need не нужны.
                    await fetchSilent(`${currentDomain}/cards/users/?id=${cardIds[i]}/`);
                    await sleep(getRandomDelay(900, 1500));
                }
                currentPage++;
                localStorage.setItem(STORAGE_PAGE_KEY, String(currentPage));
                await sleep(3000);   // v5.0: было 2000 — пауза между страницами пагинации
            } catch (error) {
                if (error.name === 'AbortError') return;
                console.error(`Ошибка на странице ${currentPage}:`, error);
                await sleep(5000);
            }
        }
    }

    function startScript() {
        if (isRunning) return false;
        if (isCompleted) return false;
        isRunning = true;
        localStorage.setItem(STORAGE_RUNNING_KEY, 'true'); // Сохраняем флаг
        abortController = new AbortController();
        console.log('▶️ Просветление: запуск. Стр. ' + currentPage);
        processPages();
        return true;
    }

    function stopScript() {
        if (!isRunning) return false;
        isRunning = false;
        localStorage.setItem(STORAGE_RUNNING_KEY, 'false'); // Сохраняем флаг
        if (abortController) abortController.abort();
        console.log('⏹️ Просветление: остановлено.');
        return true;
    }

    async function toggle() {
        if (isCompleted) { window.__CH.features.masterUi?.showToast?.('✅ Просветление уже получено!', '#a855f7'); return false; }
        if (isRunning) { stopScript(); return false; }
        else {
            const isDone = await checkEnlightenment();
            if (isDone) { window.__CH.features.masterUi?.showToast?.('✅ Просветление уже получено!', '#a855f7'); return false; }
            startScript(); return true;
        }
    }

    window.__CH.register('enlightenment', {
        toggle, start: startScript, stop: stopScript,
        isRunning: () => isRunning,
        isCompleted: () => isCompleted,
        getPage: () => currentPage,
        resetPage: () => { currentPage = 1; localStorage.setItem(STORAGE_PAGE_KEY, '1'); },
        // Вызываются из Master UI по правому клику (контекстное меню кнопки)
        markEnlDone: () => { isCompleted = true; localStorage.setItem(STORAGE_RUNNING_KEY, 'false'); },
        resetEnl: () => { isCompleted = false; }
    });

    // === АВТОВОЗОБНОВЛЕНИЕ ПРИ ЗАГРУЗКЕ СТРАНИЦЫ ===
    // Проверяем: если в localStorage был флаг "запущено" - стартуем заново
    const wasRunning = localStorage.getItem(STORAGE_RUNNING_KEY) === 'true';

    // v5.0: авто-возобновление только в лидер-вкладке (иначе каждая вкладка крутила свой цикл).
    const isLeaderTab = () => window.__CH?.net?.isLeader?.() !== false;

    if (wasRunning && isLeaderTab()) {
        console.log('[CH Enlightenment] Обнаружено, что фарм был запущен. Возобновляем...');
        // Проверяем на всякий случай, не получено ли уже просветление
        checkEnlightenment().then(done => {
            if (done) {
                console.log('[CH Enlightenment] Просветление уже получено, не возобновляем.');
                return;
            }
            startScript();
        });
    }
};

if (window.__CH) return init(window.__CH);
let n = 0; const iv = setInterval(() => { if (window.__CH) { clearInterval(iv); init(window.__CH); } else if (++n > 300) clearInterval(iv); }, 50);
})();