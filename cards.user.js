// ==UserScript==
// @name         CH Cards
// @namespace    animesss.tv
// @version      2026.12.18
// @description  Умная система оценки карт. Без статистики паков. Сеть — через CH.net.
// @author       witherabbit
// @match        https://astars.club/*
// @match        https://asstars.club/*
// @match        https://asstars1.astars.club/*
// @match        https://animestars.org/*
// @match        https://as1.astars.club/*
// @match        https://asstars.tv/*
// @match        https://animesss.com/*
// @match        https://animesss.tv/*
// @match        https://ass.astars.club/*
// @match        https://as2.asstars.tv/*
// @match        https://labyrinth.animesss.com/*
// @match        https://labyrinth.animesss.tv/*
// @match        https://labyrinth.astars.club/*
// @license      MIT
// @grant        none
// ==/UserScript==
(() => {
'use strict';

const init = (CH) => {
    if (CH.features.cards) return;
    try {
        const { store } = CH;
        store.remove('ch_pack_stats');

        const computeT = (data) => {
            if (!data) return 0;
            const H = Number.isFinite(data.popularityCount) ? data.popularityCount : 0;
            const A = Number.isFinite(data.tradeCount) ? data.tradeCount : 0;
            const E = Number.isFinite(data.needCount) ? data.needCount : 0;
            const denom = (H + 1) * (1 + 0.5 * A);
            return denom > 0 ? 100000 * (E + 1) / denom : 0;
        };

        const getSmartRating = (data) => {
            if (!data) return { rank: 'D', color: '#78350f', glow: '#b45309' };
            const need = Number.isFinite(data.needCount) ? data.needCount : 0;
            const trade = Number.isFinite(data.tradeCount) ? data.tradeCount : 0;
            const owners = Number.isFinite(data.popularityCount) ? data.popularityCount : 0;
            const T = computeT(data);
            let score = 0;
            if (need >= 500) score += 50;
            else if (need >= 200) score += 35;
            else if (need >= 100) score += 25;
            else if (need >= 50) score += 15;
            else if (need >= 20) score += 5;
            else score -= 10;
            if (T >= 15000) score += 40;
            else if (T >= 8000) score += 30;
            else if (T >= 3000) score += 20;
            else if (T >= 1000) score += 10;
            if (trade === 0) score += 15;
            else if (trade < 10) score += 10;
            else if (trade < 30) score += 5;
            else if (trade > 100) score -= 20;
            if (trade > need && need > 0) score -= 30;
            if (owners < 100) score += 10;
            else if (owners > 3000) score -= 10;
            if (score >= 80) return { rank: 'S', color: '#d946ef', glow: '#d946ef' };
            if (score >= 55) return { rank: 'A', color: '#f59e0b', glow: '#f59e0b' };
            if (score >= 30) return { rank: 'B', color: '#bae6fd', glow: '#38bdf8' };
            if (score >= 10) return { rank: 'C', color: '#4338ca', glow: '#6366f1' };
            return { rank: 'D', color: '#78350f', glow: '#b45309' };
        };

        const CardAPI = (() => {
            const PREFIX = 'ch_card:', TTL = 21600000, NEG_TTL = 900000, REQ_GAP = 1500, MAX_PAR = 2, QUEUE_TIMEOUT = 60000;
            const queue = [], inflight = new Map();
            let running = 0, lastReq = 0, timer = null;

            const readCache = id => {
                try {
                    const raw = store.get(PREFIX + id);
                    if (!raw) return null;
                    const o = JSON.parse(raw);
                    if (!o || Date.now() > o.expires) return null;
                    // Возвращаем данные даже если они все нули (валидная запись)
                    return o.data != null ? o.data : null;
                } catch { return null; }
            };

            const fetchOnce = async (id) => {
                // v22.3: сеть — через CH.net (общий rate-limit + breaker). Ретраи и паузы снаружи.
                const resp = await CH.net.request(`${location.origin}/cards/users/?id=${id}`);
                if (resp.status === 404) {
                    const err = new Error('HTTP 404'); err.notFound = true;
                    throw err;
                }
                if (!resp.ok) throw new Error('HTTP ' + resp.status);
                const html = await resp.text();
                const doc = new DOMParser().parseFromString(html, 'text/html');
                // Нет разметки карты — это не «нули», а битая/перехваченная страница (502-заглушка и т.п.)
                if (!doc.querySelector('#owners-count')) {
                    const err = new Error('NoCardMarkup'); err.retryable = true;
                    throw err;
                }
                const num = sel => {
                    const el = doc.querySelector(sel);
                    if (!el) return 0;
                    const n = parseInt((el.textContent || '').replace(/[^\d]/g, ''), 10);
                    return Number.isFinite(n) ? n : 0;
                };
                return { popularityCount: num('#owners-count'), needCount: num('#owners-need'), tradeCount: num('#owners-trade') };
            };

            // v22.3: ретраи и backoff теперь внутри CH.net; здесь — один вызов.
            const fetchData = (id) => fetchOnce(id);

            const schedule = () => {
                if (timer) return;
                const wait = Math.max(50, REQ_GAP - (Date.now() - lastReq));
                timer = setTimeout(() => { timer = null; pump(); }, wait);
            };

            const pump = () => {
                if (running >= MAX_PAR || queue.length === 0) return;
                // v22.3: глобальная пауза берётся из CH.net (breaker); локальный порядок REQ_GAP остаётся.
                if (CH.net?.isPaused?.()) {
                    if (timer) { clearTimeout(timer); timer = null; }
                    timer = setTimeout(() => { timer = null; pump(); }, 5000);
                    return;
                }
                if (Date.now() - lastReq < REQ_GAP) { schedule(); return; }
                const item = queue.shift();
                running++; lastReq = Date.now();
                fetchData(item.id)
                    .then(data => { store.set(PREFIX + item.id, JSON.stringify({ data, expires: Date.now() + TTL })); item.resolve(data); })
                    .catch(e => {
                        if (e && e.notFound) {
                            const zero = { popularityCount: 0, needCount: 0, tradeCount: 0 };
                            store.set(PREFIX + item.id, JSON.stringify({ data: zero, expires: Date.now() + NEG_TTL, neg: true }));
                            item.resolve(zero);
                        } else item.reject(e);
                    })
                    .finally(() => { running--; inflight.delete(item.id); pump(); });
                pump();
            };

            const get = (id) => {
                id = String(id);
                const cached = readCache(id);
                if (cached) return Promise.resolve(cached);
                if (inflight.has(id)) return inflight.get(id);
                const p = new Promise((resolve, reject) => {
                    const item = { id, resolve, reject };
                    queue.push(item);
                    pump();
                    // Защита от «зависших» запросов в очереди
                    setTimeout(() => {
                        const i = queue.indexOf(item);
                        if (i >= 0) { queue.splice(i, 1); reject(new Error('Queue timeout')); }
                    }, QUEUE_TIMEOUT);
                });
                inflight.set(id, p);
                const cleanup = () => { if (inflight.get(id) === p) inflight.delete(id); };
                p.then(cleanup, cleanup);
                return p;
            };

            const clearCache = () => {
                try {
                    Object.keys(localStorage).filter(k => k.startsWith(PREFIX)).forEach(k => store.remove(k));
                } catch (e) { console.error('[CH Cards] clearCache:', e); }
            };

            return { get, readCache, clearCache };
        })();

        CH.register('cards', { CardAPI, computeT, getSmartRating });
    } catch (err) {
        console.error('[CH Cards] Ошибка инициализации:', err);
    }
};

if (window.__CH) { init(window.__CH); }
else {
    let n = 0;
    const iv = setInterval(() => {
        if (window.__CH) { clearInterval(iv); init(window.__CH); }
        else if (++n > 600) clearInterval(iv);
    }, 50);
    document.addEventListener('DOMContentLoaded', () => { if (window.__CH) init(window.__CH); });
}
})();