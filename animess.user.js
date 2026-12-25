// ==UserScript==
// @name         Animess
// @namespace    animesss.tv
// @version      2026.12.25
// @description  Всё в одном: рейтинг карт, док-панель, Radar дублей, Просветление, Лабиринт и клубный донатор (21:01–21:30 по Минску, лимит 800).
// @author       witherabbit, AnriAme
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
// @match        https://*.astars.club/*
// @match        https://*.asstars.club/*
// @match        https://*.asstars.tv/*
// @match        https://animesss.com/cards/*
// @match        https://animesss.tv/cards/*
// @match        https://asstars.tv/cards/*
// @match        https://*.asstars.tv/cards/*
// @match        https://astars.club/cards/*
// @match        https://*.astars.club/cards/*
// @match        https://animestars.org/cards/*
// @match        https://animesss.tv/labyrinth*
// @match        https://animesss.com/labyrinth*
// @match        https://astars.club/labyrinth*
// @match        https://*.astars.club/labyrinth*
// @match        https://asstars.club/labyrinth*
// @match        https://*.asstars.club/labyrinth*
// @match        https://asstars.tv/labyrinth*
// @match        https://*.asstars.tv/labyrinth*
// @match        https://animestars.org/labyrinth*
// @match        https://animesss.tv/clubs/boost*
// @match        https://animesss.com/clubs/boost*
// @match        https://asstars.tv/clubs/boost*
// @match        https://*.asstars.tv/clubs/boost*
// @match        https://astars.club/clubs/boost*
// @match        https://*.astars.club/clubs/boost*
// @match        https://animestars.org/clubs/boost*
// @run-at       document-start
// @noframes
// @license      MIT
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        unsafeWindow
// @connect      duckduckgo.com
// @connect      *.duckduckgo.com
// @connect      wikipedia.org
// @connect      *.wikipedia.org
// @connect      mojeek.com
// @connect      *.mojeek.com
// @connect      jikan.moe
// @connect      *.jikan.moe
// @connect      anilist.co
// @connect      *.anilist.co
// @connect      shikimori.one
// @connect      *.shikimori.one
// @connect      wikidata.org
// @connect      *.wikidata.org
// @connect      bing.com
// @connect      *.bing.com
// @connect      ecosia.org
// @connect      *.ecosia.org
// ==/UserScript==

(function () {
'use strict';
const __animessPageWin = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;
(function (window) {
'use strict';

/* ================= [1/7] Core.js ================= */
(() => {
'use strict';
if (window.__CH && window.__CH.version) return;
console.log('[CH Core] init v18.2.0');

// Нативный fetch снимаем СРАЗУ (document-start), до хуков Radar/Labyrinth.
// Иначе каждый наш запрос проходит через чужие обёртки — лишняя работа и риск рекурсии.
const nativeFetch = (typeof window.fetch === 'function') ? window.fetch.bind(window) : null;

const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
    remove(k) { try { localStorage.removeItem(k); } catch {} },
    getJSON(k, def = null) { try { const r = localStorage.getItem(k); return r == null ? def : JSON.parse(r); } catch { return def; } },
    setJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }
};

const waiters = {};

// netGuard: общий координатор сетевой вежливости.
// Любой модуль при получении 429/5xx вызывает stress(ms) — остальные ставят запросы на паузу до конца кулдоуна.
// API сохранён без изменений: на него завязан Club Booster (stress/isStressed/remaining/ok).
const netGuard = {
    until: 0,
    stress(ms = 60000) {
        this.until = Math.max(this.until, Date.now() + ms);
        console.warn(`[CH Core] netGuard: сервер под нагрузкой — глобальная пауза запросов на ${Math.round(ms / 1000)}с`);
    },
    isStressed() { return Date.now() < this.until; },
    remaining() { return Math.max(0, this.until - Date.now()); },
    ok() { this.until = 0; }
};

/* ── CH.net: единый планировщик запросов (v18.2.0) ────────────────────────
   Причина: 5 модулей били по /cards/users/ и /cards/page/N/ своим темпом,
   суммарная параллельность ничем не ограничивалась → бэкенд уходил в 502.
   Здесь: token bucket + семафор + приоритеты + backoff + circuit breaker.
   Все модули обязаны ходить в сеть ТОЛЬКО через CH.net.request(). */
const net = (() => {
    const CFG = {
        ratePerMin: 40,      // суммарный потолок запросов к сайту
        concurrency: 2,      // одновременно в полёте
        burst: 6,            // мгновенный запас токенов
        backoffMs: [2500],   // одна повторная попытка (2.5с) — дальше breaker
        timeoutMs: 15000,
        breakerMs: 90000     // пауза после первого же 429/5xx
    };
    let tokens = CFG.burst, lastRefill = Date.now();
    let running = 0, pumpTimer = null;
    let pausedUntil = 0, served = 0, failed = 0;
    const high = [], low = [];

    const refill = () => {
        const now = Date.now();
        const add = ((now - lastRefill) / 60000) * CFG.ratePerMin;
        if (add > 0) { tokens = Math.min(CFG.burst, tokens + add); lastRefill = now; }
    };
    const breakerOpen = () => Date.now() < pausedUntil;
    const openBreaker = (ms) => {
        pausedUntil = Math.max(pausedUntil, Date.now() + ms);
        netGuard.stress(pausedUntil - Date.now());   // синхронизируем старый фасад
        console.warn(`[CH net] breaker: пауза запросов ${Math.round((pausedUntil - Date.now()) / 1000)}с`);
    };
    const visible = () => { try { return !document.hidden; } catch { return true; } };

    function stressErr(status) {
        const e = new Error('Сервер под нагрузкой' + (status ? ' (HTTP ' + status + ')' : ''));
        e.chStress = true;
        e.status = status || 0;
        return e;
    }

    async function run(job) {
        for (let attempt = 0; attempt <= CFG.backoffMs.length; attempt++) {
            if (breakerOpen()) { job.reject(stressErr()); return; }
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), job.timeoutMs || CFG.timeoutMs);
            try {
                if (!nativeFetch) throw new Error('fetch недоступен');
                const resp = await nativeFetch(job.url, {
                    credentials: 'same-origin',
                    signal: ctrl.signal,
                    headers: job.headers || { Accept: 'text/html' }
                });
                clearTimeout(t);
                if (resp.status === 429 || resp.status >= 500) {
                    openBreaker(CFG.breakerMs);
                    failed++; job.reject(stressErr(resp.status)); return;
                }
                served++; job.resolve(resp); return;
            } catch (e) {
                clearTimeout(t);
                if (e && e.name === 'AbortError' && breakerOpen()) { job.reject(stressErr()); return; }
                if (attempt >= CFG.backoffMs.length) { failed++; job.reject(e); return; }
                const base = CFG.backoffMs[attempt];
                await new Promise(r => setTimeout(r, base + Math.floor(Math.random() * base * 0.4)));
            }
        }
    }

    function pump() {
        if (pumpTimer) return;
        const step = () => {
            pumpTimer = null;
            if (breakerOpen()) {
                // Пока пауза не истекла, держим очередь живой: по её окончании
                // отложенные задачи должны поехать сами, без внешнего пинка.
                if (high.length || (visible() && low.length)) {
                    pumpTimer = setTimeout(step, Math.min(5000, Math.max(250, pausedUntil - Date.now())));
                }
                return;
            }
            if (running >= CFG.concurrency) return;
            refill();
            // low-очередь (фоновые сканы) не крутим в скрытой вкладке и не при пустом балансе
            const q = high.length ? high : (visible() ? low : null);
            if (!q || !q.length) return;
            if (tokens < 1) {
                const wait = Math.max(80, Math.ceil(((1 - tokens) / CFG.ratePerMin) * 60000));
                pumpTimer = setTimeout(step, wait);
                return;
            }
            const job = q.shift();
            tokens -= 1; running += 1;
            Promise.resolve(run(job)).finally(() => { running -= 1; pump(); });
            if (high.length || low.length) pumpTimer = setTimeout(step, 40);
        };
        pumpTimer = setTimeout(step, 0);
    }

    try { document.addEventListener('visibilitychange', () => { if (visible()) pump(); }); } catch (e) { /* ignore */ }

    function request(url, opts = {}) {
        return new Promise((resolve, reject) => {
            if (breakerOpen()) { reject(stressErr()); return; }
            (opts.priority === 'high' ? high : low).push({
                url, resolve, reject,
                headers: opts.headers,
                timeoutMs: opts.timeoutMs
            });
            pump();
        });
    }

    /* Leader-лок: фоновые сканы крутит только одна вкладка сайта.
       Ключ живёт в localStorage — граница origin совпадает с границей бэкенда. */
    const LEADER_KEY = 'ch_net_leader_v1';
    const tabId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const beat = () => { try { localStorage.setItem(LEADER_KEY, JSON.stringify({ id: tabId, ts: Date.now() })); } catch (e) { /* ignore */ } };
    function isLeader() {
        try {
            const cur = JSON.parse(localStorage.getItem(LEADER_KEY) || '{}');
            if (!cur.id || !cur.ts || Date.now() - cur.ts > 30000) { beat(); return true; }
            return cur.id === tabId;
        } catch (e) { return true; }
    }
    beat();
    setInterval(() => { if (isLeader()) beat(); }, 10000);

    return {
        CFG, request, isLeader,
        isPaused: breakerOpen,
        pause(ms = CFG.breakerMs) { openBreaker(ms); },
        resume() { pausedUntil = 0; netGuard.ok(); },
        stats() { return { served, failed, queued: high.length + low.length, running, tokens: Math.floor(tokens) }; }
    };
})();

window.__CH = {
    version: '18.2.0',
    store,
    netGuard,
    net,
    features: {},
    register(name, api) {
        if (!name || !api) return false;
        if (Object.prototype.hasOwnProperty.call(this.features, name)) {
            // Идемпотентность: если регистрируют тот же API повторно — тихо игнорируем
            if (this.features[name] === api) return true;
            console.warn(`[CH Core] Повторная регистрация "${name}" проигнорирована`);
            return false;
        }
        this.features[name] = api;
        console.log(`[CH Core] Registered: ${name}`);
        (waiters[name] || []).forEach(w => w.run(api));
        waiters[name] = [];
        return true;
    },
    onReady(name, cb, timeoutMs = 30000) {
        const run = (api) => { try { cb(api); } catch (e) { console.error('[CH Core] onReady error:', e); } };
        if (this.features[name]) { run(this.features[name]); return () => {}; }
        const list = (waiters[name] = waiters[name] || []);
        const w = { run };
        list.push(w);
        const t = timeoutMs > 0 ? setTimeout(() => {
            const i = list.indexOf(w);
            if (i >= 0) { list.splice(i, 1); console.warn(`[CH Core] onReady("${name}") не дождался модуля`); }
        }, timeoutMs) : null;
        return () => { clearTimeout(t); const i = list.indexOf(w); if (i >= 0) list.splice(i, 1); };
    }
};
})();

/* ================= [2/7] Cards.js ================= */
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

/* ================= [3/7] Master UI.js ================= */
(() => {
'use strict';
if (window.__CH_UI_V57) return;
window.__CH_UI_V57 = true;

const startApp = (CH) => {
    if (!CH.store) CH.store = { get: () => null, set: () => {}, remove: () => {} };
    const $ = (s, r = document) => r.querySelector(s);
    if (!CH.store.remove) CH.store.remove = k => { try { localStorage.removeItem(k); } catch {} };
    if (!CH.features) CH.features = {};
    if (!CH.onReady) CH.onReady = (name, cb) => {
        if (CH.features[name]) { try { cb(CH.features[name]); } catch {} return; }
        let n = 0;
        const iv = setInterval(() => {
            if (CH.features[name]) { clearInterval(iv); try { cb(CH.features[name]); } catch {} }
            else if (++n > 600) clearInterval(iv);
        }, 100);
    };

    const CARDS = '.remelt__inventory-item, .lootbox__card, .anime-cards__item, .trade__inventory-item, .trade__main-item, .card-filter-list__card, .deck__item, .history__body-item, .card-pack__card, .accshop__item, .accshop__card, .shop-item, .shop__item, .labyrinth-card, .labyrinth__item, .labyrinth-card-item, .acc-card, .acc__item, .accshop-card, [data-card-id], [data-owner-id], .trade__modal-card, .modal-card, .nix-dialog .card';
    let isScanning = false;
    const tick = (fn, ms) => setInterval(() => { if (!document.hidden) { try { fn(); } catch (e) { console.warn('[CH UI]', e); } } }, ms);
    const RANK_VALUES = { 'S': 5, 'A': 4, 'B': 3, 'C': 2, 'D': 1 };
    // v57.4: экранирование данных сайта при интерполяции в innerHTML (превентивно)
    const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    // v57.6: карты, перерисованные AJAX-фильтром обмена, теряют data-card-id (остаётся data-id инстанса).
    // Канонический id восстанавливаем по src картинки, накопленному из карт, где есть оба атрибута.
    const SRC_KEY = 'ch_src_map_v2';
    const srcMap = new Map();
    let srcSaveT = null;
    try {
        const o = JSON.parse(CH.store.get(SRC_KEY) || '{}');
        Object.keys(o).slice(0, 6000).forEach(k => srcMap.set(k, String(o[k])));
    } catch (e) { /* битый кэш — игнорируем */ }
    const saveSrcMapSoon = () => {
        if (srcSaveT) return;
        srcSaveT = setTimeout(() => {
            srcSaveT = null;
            try {
                const o = {}; let n = 0;
                for (const [k, v] of srcMap) { if (n++ > 6000) break; o[k] = v; }
                CH.store.set(SRC_KEY, JSON.stringify(o));
            } catch (e) { /* quota */ }
        }, 1500);
    };
    // v57.8.2: нормализуем арт к pathname — currentSrc даёт абсолютный URL, а в кэше храним относительный
    const normSrc = (s) => {
        try { const u = new URL(s, location.href); return u.pathname + (u.search || ''); } catch (e) { return String(s || ''); }
    };
    // v57.8.1: у ленивых картинок src = data:-плейсхолдер; настоящий арт берём из currentSrc/data-src
    const imgSrcOf = (el) => {
        const img = el?.querySelector?.('img');
        if (!img) return null;
        const cand = [img.currentSrc, img.getAttribute('data-src'), img.getAttribute('data-original'), img.getAttribute('src')];
        for (const c of cand) { if (c && !/^data:/i.test(c)) return normSrc(c); }
        return null;
    };
    const onTradePage = () => /\/trade(\/|$)/.test(location.pathname);

    // v57.8: кэш статистики по арту — мгновенный вывод спроса без сети и даже без id
    const STAT_KEY = 'ch_stat_cache_v2';
    const STAT_TTL = 6 * 3600 * 1000;
    const statMap = new Map();
    try {
        const o = JSON.parse(CH.store.get(STAT_KEY) || '{}');
        const alive = Date.now() - 7 * 24 * 3600 * 1000;
        Object.keys(o).forEach(k => { const v = o[k]; if (v && Number(v.ts) > alive) statMap.set(k, v); });
    } catch (e) { /* ignore */ }
    let statSaveT = null;
    const saveStatSoon = () => {
        if (statSaveT) return;
        statSaveT = setTimeout(() => {
            statSaveT = null;
            try {
                const o = {}; let n = 0;
                for (const [k, v] of statMap) { if (n++ > 4000) break; o[k] = v; }
                CH.store.set(STAT_KEY, JSON.stringify(o));
            } catch (e) { /* quota */ }
        }, 1500);
    };
    const statOf = (el) => {
        const s = imgSrcOf(el); if (!s) return null;
        const v = statMap.get(s);
        return v ? { data: { needCount: v.n, tradeCount: v.t, popularityCount: v.o }, ts: Number(v.ts) || 0 } : null;
    };
    const rememberStat = (el, data) => {
        const s = imgSrcOf(el); if (!s || !data) return;
        statMap.set(s, { n: data.needCount || 0, t: data.tradeCount || 0, o: data.popularityCount || 0, ts: Date.now() });
        saveStatSoon();
    };

    // v57.7: instance id (data-id у AJAX-карт обмена) → канонический id.
    // Источник: страницы своей коллекции, где data-owner-id = instance, а data-id = канонический.
    const INST_KEY = 'ch_inst_map_v1';
    const instMap = new Map();
    try { const o = JSON.parse(CH.store.get(INST_KEY) || '{}'); Object.keys(o).forEach(k => instMap.set(k, String(o[k]))); } catch (e) { /* ignore */ }
    const saveInstSoon = () => {
        clearTimeout(saveInstSoon.t);
        saveInstSoon.t = setTimeout(() => {
            try { const o = {}; let n = 0; for (const [k, v] of instMap) { if (n++ > 6000) break; o[k] = v; } CH.store.set(INST_KEY, JSON.stringify(o)); } catch (e) { /* quota */ }
        }, 1200);
    };
    const myNick = () => {
        try { const i = JSON.parse(CH.store.get('chd_index_v1') || '{}'); if (i.nick) return i.nick; } catch (e) { /* ignore */ }
        try { const s = JSON.parse(CH.store.get('chd_settings_v2') || '{}'); if (s.nick) return s.nick; } catch (e) { /* ignore */ }
        const a = [...document.querySelectorAll('a[href*="/user/"]')].map(x => (x.getAttribute('href') || '').match(/\/user\/([^\/?#]+)/)).find(Boolean);
        return a ? decodeURIComponent(a[1]) : '';
    };
    const pendingResolve = new Set();
    let resolveRun = false;
    // v57.7.2: скачанные страницы запоминаем, а не листаем один раз —
    // иначе после первого прохода новые карты получали мгновенный «miss».
    const scannedPages = new Set();
    let scanExhausted = false;
    // v57.7.1: негативный кэш — instance, которого нет в коллекции, не сканируем повторно 6 часов
    const MISS_KEY = 'ch_inst_miss_v1';
    const missMap = new Map();
    try {
        const o = JSON.parse(CH.store.get(MISS_KEY) || '{}');
        const fresh = Date.now() - 6 * 3600 * 1000;
        Object.keys(o).forEach(k => { if (Number(o[k]) > fresh) missMap.set(k, Number(o[k])); });
    } catch (e) { /* ignore */ }
    const saveMissSoon = () => {
        clearTimeout(saveMissSoon.t);
        saveMissSoon.t = setTimeout(() => {
            try { const o = {}; let n = 0; for (const [k, v] of missMap) { if (n++ > 3000) break; o[k] = v; } CH.store.set(MISS_KEY, JSON.stringify(o)); } catch (e) { /* quota */ }
        }, 1500);
    };
    const PAGE_TTL = 30 * 60 * 1000;   // страницу коллекции считаем свежей 30 минут
    const RUN_BUDGET = 6;              // v57.9: страниц за запуск (было 12 — слишком много)
    const WAVE = 2;                    // v57.9: параллельных запросов в волне (было 4)
    const SCAN_GAP = 1800;             // v57.9: пауза между волнами, мс (было 700)
    const MAX_SCAN_PAGES = 60;         // v57.9: предохранитель по глубине (было 200)
    const SCAN_KEY = 'ch_inst_scan_v1', PAGES_KEY = 'ch_inst_pages_v1';
    let scanPtr = 1;
    try { scanPtr = Math.max(1, Number(JSON.parse(CH.store.get(SCAN_KEY) || '{}').page) || 1); } catch (e) { /* ignore */ }
    const pageTs = new Map();
    try { const o = JSON.parse(CH.store.get(PAGES_KEY) || '{}'); Object.keys(o).forEach(k => pageTs.set(Number(k), Number(o[k]))); } catch (e) { /* ignore */ }
    const saveScan = () => {
        try {
            CH.store.set(SCAN_KEY, JSON.stringify({ page: scanPtr, ts: Date.now() }));
            const o = {}; let n = 0;
            for (const [k, v] of pageTs) { if (n++ > 400) break; o[k] = v; }
            CH.store.set(PAGES_KEY, JSON.stringify(o));
        } catch (e) { /* quota */ }
    };
    const reDecorate = () => document.querySelectorAll(CARDS).forEach(el => { if (!el.classList.contains('ch-glass-processed')) renderCard(el); });
    const resolveLoop = async (warm = false) => {
        if (resolveRun) return;
        if (!pendingResolve.size && !warm) return;
        const nick = myNick(); if (!nick) return;
        resolveRun = true;
        let budget = RUN_BUDGET;
        try {
            const consume = async (page) => {
                if (budget <= 0) return false;
                if (CH.netGuard?.isStressed?.()) return false;
                const seen = pageTs.get(page);
                if (seen && Date.now() - seen < PAGE_TTL) { scannedPages.add(page); return true; }
                budget--;
                const resp = await CH.net.request(`/user/cards/?name=${encodeURIComponent(nick)}&page=${page}`, { priority: 'low' });
                if (!resp.ok) return false;
                const doc = new DOMParser().parseFromString(await resp.text(), 'text/html');
                const rows = doc.querySelectorAll('[data-owner-id][data-id]');
                if (!rows.length) { scanExhausted = true; return false; }
                let found = 0;
                rows.forEach(el => {
                    const own = el.getAttribute('data-owner-id'), cid = el.getAttribute('data-id');
                    if (!/^\d+$/.test(own || '') || !/^\d+$/.test(cid || '')) return;
                    if (!instMap.has(own)) { instMap.set(own, cid); found++; }
                    const img = el.getAttribute('data-image');
                    if (img && !srcMap.has(img)) srcMap.set(img, cid);
                    pendingResolve.delete(own);
                });
                scannedPages.add(page); pageTs.set(page, Date.now());
                if (found) { saveInstSoon(); saveSrcMapSoon(); }
                await new Promise(res => setTimeout(res, SCAN_GAP));
                return true;
            };
            const pendingPages = [];
            for (const p of [1, 2]) { const seen = pageTs.get(p); if (!(seen && Date.now() - seen < PAGE_TTL)) pendingPages.push(p); }
            for (let p = scanPtr; p <= MAX_SCAN_PAGES && pendingPages.length < RUN_BUDGET; p++) {
                const seen = pageTs.get(p);
                if (seen && Date.now() - seen < PAGE_TTL) continue;
                if (!pendingPages.includes(p)) pendingPages.push(p);
            }
            for (let i = 0; i < pendingPages.length && (warm || pendingResolve.size) && !scanExhausted && budget > 0; i += WAVE) {
                if (CH.netGuard?.isStressed?.()) break;
                const chunk = pendingPages.slice(i, i + WAVE);
                const res = await Promise.all(chunk.map(p => consume(p).catch(() => false)));
                if (res.some(r => r === false)) break; // 5xx/битая страница — стоп, не долбим
                const maxP = Math.max.apply(null, chunk);
                if (maxP >= scanPtr) scanPtr = maxP + 1;
                await new Promise(r => setTimeout(r, SCAN_GAP));
            }
        } catch (e) { /* сеть/парсинг */ }
        resolveRun = false;
        saveScan();
        if (pendingResolve.size && (scanExhausted || scanPtr > MAX_SCAN_PAGES)) {
            const now = Date.now();
            pendingResolve.forEach(id => missMap.set(id, now));
            pendingResolve.clear();
            saveMissSoon();
        }
        reDecorate();
        if (pendingResolve.size) setTimeout(resolveLoop, 6000);
    };
    // v57.8.4: прогрев маппинга на странице обмена — к моменту клика по «Хочет» данные уже в кэше
    // v57.9: 90с вместо 15с и только в лидер-вкладке (иначе каждая вкладка грузила сервер).
    const warmTick = () => {
        setTimeout(warmTick, 90000);          // перепланируем ВСЕГДА: права лидера переходят между вкладками
        if (!onTradePage() || document.hidden || CH.net?.isLeader?.() === false) return;
        resolveLoop(true);
    };
    if (onTradePage()) setTimeout(warmTick, 2500);
    const queueResolve = (inst) => {
        if (missMap.has(inst)) return; // уже искали и не нашли — не тратим запросы
        pendingResolve.add(inst);
        if (!resolveRun) setTimeout(resolveLoop, 400);
    };

    const learnSrc = (el) => {
        const id = el?.getAttribute?.('data-card-id');
        if (!id || !/^\d+$/.test(id)) return;
        const s = imgSrcOf(el);
        if (!s) return;
        if (srcMap.get(s) !== id) { srcMap.set(s, id); saveSrcMapSoon(); }
    };

    const getCardId = (el) => {
        if (!el) return null;
        const link = el.querySelector?.('a[href*="cards"]') || el.closest?.('a[href*="cards"]') || (el.matches?.('a[href*="cards"]') ? el : null);
        if (link) {
            const href = link.getAttribute('href') || '';
            const m = href.match(/[?&]id=(\d+)/) || href.match(/\/cards\/(\d+)(?:\/|$|\?)/);
            if (m) return m[1];
        }
        const direct = el.getAttribute?.('data-card-id');
        if (direct && /^\d+$/.test(direct.trim())) return direct.trim();
        const s = imgSrcOf(el);
        if (s && srcMap.has(s)) return srcMap.get(s);
        for (const a of ['data-id', 'data-card']) {
            const v = el.getAttribute?.(a);
            if (!v || !/^\d+$/.test(v.trim())) continue;
            const raw = v.trim();
            const mapped = instMap.get(raw);
            if (mapped) return mapped;
            if (onTradePage()) { queueResolve(raw); return null; } // v57.7: data-id = инстанс, резолвим фоном
            return raw;
        }
        return null;
    };

    // v57.8: лупа справа + превью карты в 150% (hover — временно, клик — закрепить)
    const ZOOM_SCALE = 1.5;
    let zoomLayer = null, zoomPinned = false, zoomTarget = null, zoomHideT = null;
    const zoomLayerEl = () => {
        if (zoomLayer && zoomLayer.isConnected) return zoomLayer;
        zoomLayer = document.createElement('div');
        zoomLayer.id = 'chZoomLayer';
        zoomLayer.innerHTML = '<img alt="Превью карты">';
        document.body.appendChild(zoomLayer);
        return zoomLayer;
    };
    const cardArt = (el) => imgSrcOf(el);
    const showZoom = (el) => {
        const src = cardArt(el), r = el.getBoundingClientRect();
        if (!src || r.width < 20 || r.height < 20) return;
        const L = zoomLayerEl();
        const w = Math.min(Math.round(r.width * ZOOM_SCALE), innerWidth - 24);
        const h = Math.round(w * (r.height / r.width));
        L.querySelector('img').src = src;
        L.style.width = w + 'px'; L.style.height = h + 'px'; L.style.display = 'block';
        L.classList.toggle('ch-pinned', zoomPinned);
        let x = r.left - w - 10;                       // превью слева от карты
        if (x < 8) x = r.right + 10;                    // не влезло — справа
        if (x + w > innerWidth - 8) x = Math.max(8, innerWidth - w - 8);
        let y = r.top;
        if (y + h > innerHeight - 8) y = innerHeight - h - 8;
        if (y < 8) y = 8;
        L.style.left = x + 'px'; L.style.top = y + 'px';
        zoomTarget = el;
    };
    const hideZoom = (force = true) => {
        if (zoomPinned && !force) return;
        if (zoomLayer) { zoomLayer.style.display = 'none'; zoomLayer.classList.remove('ch-pinned'); }
        if (force) { zoomPinned = false; zoomTarget = null; }
    };
    const ensureZoom = (el) => {
        if (!el || el.querySelector(':scope > .ch-zoom-btn')) return;
        el.classList.add('ch-zoom-host');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ch-zoom-btn';
        btn.title = 'Увеличить карту (+150%)';
        btn.innerHTML = '<i class="fas fa-search-plus"></i>';
        const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
        btn.addEventListener('pointerdown', stop);
        btn.addEventListener('click', (e) => {
            stop(e);
            if (zoomPinned && zoomTarget === el) { hideZoom(true); return; }
            zoomPinned = true; showZoom(el);
        });
        btn.addEventListener('mouseenter', () => { clearTimeout(zoomHideT); showZoom(el); });
        const leave = () => { if (!zoomPinned) { clearTimeout(zoomHideT); zoomHideT = setTimeout(() => hideZoom(false), 250); } };
        btn.addEventListener('mouseleave', leave);
        el.addEventListener('mouseleave', leave);
        el.appendChild(btn);
    };
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideZoom(true); });
    window.addEventListener('scroll', () => { if (!zoomPinned) hideZoom(true); }, { passive: true });

    const showToast = (msg, color = '#4ade80') => {
        let wrap = document.getElementById('chToastWrap');
        if (!wrap) { wrap = document.createElement('div'); wrap.id = 'chToastWrap'; wrap.style.cssText = 'position:fixed; bottom:20px; right:20px; z-index:999999; display:flex; flex-direction:column; gap:8px; pointer-events:none;'; document.body.appendChild(wrap); }
        const t = document.createElement('div');
        t.style.cssText = `background:linear-gradient(165deg,rgba(13,19,41,0.94),rgba(7,10,22,0.96)); backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); color:#e8edf7; padding:8px 16px; border:1px solid rgba(255,255,255,0.08); border-left:4px solid ${color}; border-radius:10px; font-family:Inter, sans-serif; font-size:12px; box-shadow:0 12px 34px rgba(0,0,0,0.5); transform:translateX(20px); opacity:0; transition:all 0.3s; max-width:320px;`;
        t.textContent = msg; wrap.appendChild(t);
        requestAnimationFrame(() => { t.style.transform = 'translateX(0)'; t.style.opacity = '1'; });
        setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateX(20px)'; setTimeout(() => t.remove(), 300); }, 2500);
    };
    CH.register('masterUi', { showToast });

    const style = document.createElement('style');
    style.textContent = `
 .ch-container, #chUiContainer, .ch-hint { display: none !important; }
 .ch-glass-processed .anime-cards__quality, .ch-glass-processed [class*="rank-"], .ch-glass-processed .card-corner-top-left { display: none !important; }
 .ch-glass-host { position: relative !important; overflow: visible !important; isolation: isolate; border-radius: 8px; margin-bottom: 18px !important; }
 .ch-glass-host::after { content: ''; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 2px var(--ch-glow, transparent); pointer-events: none; z-index: 10; opacity: 0.5; transition: opacity 0.3s; }
 @keyframes chNebulaTwinkle { 0%, 100% { opacity: 0.4; box-shadow: inset 0 0 0 2px var(--ch-glow); } 50% { opacity: 0.8; box-shadow: inset 0 0 0 2px var(--ch-glow), inset 0 0 10px var(--ch-glow); } }
 .ch-rank-B::after { box-shadow: inset 0 0 0 2px var(--ch-glow), inset 0 0 15px rgba(255, 255, 255, 0.3) !important; opacity: 0.9 !important; }
 @keyframes chSupernova { 0%, 100% { box-shadow: inset 0 0 0 2px var(--ch-glow), inset 0 0 10px rgba(245, 158, 11, 0.3); opacity: 0.7; } 50% { box-shadow: inset 0 0 0 2px var(--ch-glow), inset 0 0 25px rgba(245, 158, 11, 0.8); opacity: 1; } }
 @keyframes chBlackHole { 0%, 100% { box-shadow: inset 0 0 0 2px #22d3ee, inset 0 0 15px #d946ef, 0 0 15px #22d3ee, 0 0 30px #d946ef; opacity: 0.9; } 50% { box-shadow: inset 0 0 0 3px #d946ef, inset 0 0 30px #22d3ee, 0 0 25px #d946ef, 0 0 50px #22d3ee; opacity: 1; filter: hue-rotate(20deg); } }
 .ch-rank-C::after { animation: chNebulaTwinkle 4s infinite ease-in-out; }
 .ch-rank-A::after { animation: chSupernova 3s infinite ease-in-out; }
 .ch-rank-S::after { animation: chBlackHole 2s infinite linear; }
 .ch-top-badge { position: absolute; top: 6px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 4px; background: rgba(10, 10, 15, 0.78); border: 1px solid var(--ch-glow); border-radius: 20px; padding: 2px 8px 2px 2px; z-index: 30; pointer-events: none; font-variant-numeric: tabular-nums; backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); box-shadow: 0 2px 6px rgba(0,0,0,0.6), 0 0 8px var(--ch-glow); }
 .ch-glass-host { --ch-frame-color: var(--ch-glow, #d68a3a); }
 .ch-hex-wrap { position: relative; width: 16px; height: 18px; display: flex; align-items: center; justify-content: center; }
 .ch-hex-svg { position: absolute; inset: 0; width: 100%; height: 100%; fill: var(--ch-glow); fill-opacity: 0.35; stroke: var(--ch-glow); stroke-width: 2px; stroke-linejoin: round; filter: drop-shadow(0 0 3px var(--ch-glow)); }
 .ch-hex-text { position: relative; z-index: 2; font-family: 'Inter', sans-serif; font-size: 11px; font-weight: 900; color: #fff; margin-top: 1px; -webkit-text-stroke: .5px rgba(0,0,0,.85); text-shadow: 0 0 2px #000, 0 1px 2px #000, 0 0 6px var(--ch-glow); }
 .ch-temp-val { font-family: 'Inter', sans-serif; font-size: 10px; font-weight: 800; color: var(--ch-frame-color, #fff); display: flex; align-items: center; gap: 2px; }
 .ch-temp-val i { color: currentColor; font-size: 8px; }
 .ch-bottom-stats { position: absolute; bottom: -14px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; justify-content: center; gap: 7px; background: rgba(10, 10, 15, 0.78); border: 1px solid color-mix(in srgb, var(--ch-frame-color, #fff) 55%, transparent); border-radius: 6px; padding: 3px 9px; z-index: 30; pointer-events: auto; cursor: help; font-family: 'Inter', sans-serif; font-size: 9px; font-weight: 600; color: #eee; white-space: nowrap; font-variant-numeric: tabular-nums; backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); box-shadow: 0 4px 8px rgba(0,0,0,0.8), 0 0 6px color-mix(in srgb, var(--ch-frame-color, #fff) 35%, transparent); transition: border-color .15s, box-shadow .15s; }
 .ch-pill-s { display: flex; align-items: center; gap: 2px; }
 .ch-pill-s i { font-size: 8px; opacity: 0.8; }
 .ch-pill-s.need { font-size: 11px; font-weight: 800; gap: 3px; color: #9ca3af; border: 1px solid color-mix(in srgb, var(--ch-frame-color, #d68a3a) 45%, transparent); border-radius: 4px; padding: 0 3px; }
 .ch-pill-s.trade, .ch-pill-s.owners { font-size: 8px; opacity: .62; }
 .ch-pill-s.need i { color: #ff4d4d; }
 .ch-pill-s.trade i { color: #4dff88; }
 .ch-pill-s.owners i { color: #4da6ff; }
 .ch-demand-t2 .ch-pill-s.need { color: #fbbf24; }
 .ch-demand-t3 .ch-pill-s.need { color: #fb7185; }
 .ch-demand-t3 { border-color: rgba(251,113,133,.6); }
 .ch-demand-t4 .ch-pill-s.need { color: #facc15; text-shadow: 0 0 6px rgba(250,204,21,.75); }
 .ch-demand-t4 { border-color: rgba(250,204,21,.85); box-shadow: 0 4px 8px rgba(0,0,0,.8), 0 0 10px rgba(250,204,21,.55); }

 #chDemandTip { position: fixed; transform: translate(-50%, -100%); z-index: 2147483600; pointer-events: none; display: none; background: rgba(10, 10, 15, .92); border: 1px solid rgba(255, 255, 255, .18); border-radius: 6px; padding: 4px 8px; font-family: 'Inter', sans-serif; font-size: 10px; color: #e5e7eb; white-space: nowrap; box-shadow: 0 6px 16px rgba(0, 0, 0, .6); }
 .ch-focus-demand .ch-pill-s.trade, .ch-focus-demand .ch-pill-s.owners, .ch-focus-demand .ch-top-badge .ch-temp-val { display: none; }
 .ch-demand-t2 .ch-pill-s.need i, .ch-demand-t3 .ch-pill-s.need i, .ch-demand-t4 .ch-pill-s.need i { color: currentColor; }
 .ch-need-bar { display: inline-block; width: 24px; height: 3px; border-radius: 2px; background: rgba(255,255,255,.18); overflow: hidden; margin-left: 1px; }
 .ch-need-bar > i { display: block; height: 100%; width: 0; border-radius: 2px; background: currentColor; }
 .ch-bottom-stats.ch-pending { color: #cbd5e1; opacity: .85; }
 .ch-bottom-stats.ch-pending i { font-size: 8px; opacity: .8; }
 @keyframes chHeartbeat { 0%, 100% { transform: scale(1); } 15% { transform: scale(1.18); } 30% { transform: scale(1); } 45% { transform: scale(1.12); } 60% { transform: scale(1); } }
 .ch-pill-s.need i { transform-origin: center; animation: chHeartbeat 2.2s ease-in-out infinite; }
 .ch-demand-t1 .ch-pill-s.need i, .ch-bottom-stats.ch-pending .ch-pill-s i { animation: none; }
 .ch-demand-t3 .ch-pill-s.need i { animation-duration: 1.6s; }
 .ch-demand-t4 .ch-pill-s.need i { animation-duration: 1.1s; }
 .ch-heat-bar { display: inline-block; width: 18px; height: 2px; border-radius: 1px; background: rgba(255,255,255,.15); overflow: hidden; }
 .ch-heat-bar > i { display: block; height: 100%; width: 0; border-radius: 1px; background: var(--ch-heat, #f59e0b); }
 .ch-fire-1 { --ch-heat: #b45309; }
 .ch-fire-2 { --ch-heat: #f59e0b; }
 .ch-fire-3 { --ch-heat: #fb923c; }
 .ch-fire-4 { --ch-heat: #fde047; }
 .ch-fire-1 .ch-temp-val, .ch-fire-2 .ch-temp-val, .ch-fire-3 .ch-temp-val, .ch-fire-4 .ch-temp-val { color: var(--ch-heat); }
 @keyframes chEmber { 0%, 100% { transform: scale(.96); opacity: .7; } 50% { transform: scale(1); opacity: .85; } }
 @keyframes chFlame { 0%, 100% { transform: scale(1) translateY(0); opacity: .85; } 25% { transform: scale(1.05) translateY(-.5px); opacity: 1; } 50% { transform: scale(.99); opacity: .85; } 75% { transform: scale(1.03) translateY(-.5px); opacity: .95; } }
 @keyframes chBlaze { 0%, 100% { transform: scale(1.04) rotate(-1deg); opacity: .9; filter: drop-shadow(0 0 2px currentColor); } 30% { transform: scale(1.1) rotate(1deg); opacity: 1; filter: drop-shadow(0 0 4px currentColor); } 60% { transform: scale(1.02) rotate(-.5deg); opacity: .88; } }
 .ch-fire-1 .ch-temp-val i { animation: chEmber 2.8s ease-in-out infinite; }
 .ch-fire-2 .ch-temp-val i { animation: chFlame 2.2s ease-in-out infinite; }
 .ch-fire-3 .ch-temp-val i { animation: chFlame 1.6s ease-in-out infinite; }
 .ch-fire-4 .ch-temp-val i { animation: chBlaze 1.1s ease-in-out infinite; }
 .ch-manual-btn { background: rgba(30,30,40,0.9); border: 1px solid #444; color: #aaa; font-family: 'Inter', sans-serif; font-size: 9px; font-weight: 700; padding: 2px 6px; border-radius: 4px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 4px; position: absolute; bottom: -14px; left: 50%; transform: translateX(-50%); z-index: 30; }
 .trade__modal-card, .modal-card, .nix-dialog .card { margin-bottom: 12px !important; }
 .ch-zoom-host { position: relative !important; }
 .ch-zoom-btn { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); width: 24px; height: 24px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: rgba(12,16,26,.85); border: 1px solid rgba(255,255,255,.28); color: #e5e7eb; font-size: 11px; padding: 0; cursor: zoom-in; z-index: 33; opacity: .55; transition: opacity .15s, background .15s; }
 .ch-zoom-host:hover .ch-zoom-btn { opacity: 1; background: rgba(37,99,235,.85); }
 .ch-zoom-btn:hover { background: rgba(37,99,235,.95) !important; }
 @media (hover: none) { .ch-zoom-btn { opacity: .9; } }
 #chZoomLayer { position: fixed; display: none; z-index: 2147483000; pointer-events: none; background: #0b1220; border: 1px solid rgba(255,255,255,.22); border-radius: 10px; box-shadow: 0 18px 50px rgba(0,0,0,.65); overflow: hidden; }
 #chZoomLayer img { display: block; width: 100%; height: 100%; object-fit: cover; }
 #chZoomLayer.ch-pinned { pointer-events: auto; cursor: zoom-out; border-color: #3b82f6; }
 .trade__modal-card .ch-top-badge, .modal-card .ch-top-badge, .nix-dialog .card .ch-top-badge { top: 2px; padding: 1px 4px 1px 1px; gap: 2px; }
 .trade__modal-card .ch-hex-wrap, .modal-card .ch-hex-wrap { width: 12px; height: 14px; }
 .trade__modal-card .ch-hex-text, .modal-card .ch-hex-text { font-size: 8px; }
 .trade__modal-card .ch-temp-val, .modal-card .ch-temp-val { font-size: 8px; }
 .trade__modal-card .ch-bottom-stats, .modal-card .ch-bottom-stats { bottom: -10px; padding: 1px 6px; font-size: 8px; gap: 4px; }
 #chDockToggle { position: fixed; top: 50%; right: 0; transform: translateY(-50%); width: 20px; height: 44px; background: linear-gradient(165deg, rgba(13, 19, 41, 0.92), rgba(7, 10, 22, 0.95)); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); border: 1px solid rgba(0, 229, 255, 0.28); border-right: none; border-radius: 12px 0 0 12px; color: #00e5ff; z-index: 100000; display: flex; align-items: center; justify-content: center; cursor: pointer; transition: right 0.3s cubic-bezier(0.4, 0, 0.2, 1), background 0.2s, box-shadow 0.2s; }
 #chDockToggle:hover { box-shadow: 0 0 12px rgba(0, 229, 255, 0.3); }
 #chDockToggle:active { background: rgba(30,30,40,0.95); }
 #chDockToggle i { font-size: 12px; animation: chPulseToggle 2s infinite; }
 @keyframes chPulseToggle { 0%, 100% { opacity: 0.6; transform: translateX(0); } 50% { opacity: 1; transform: translateX(-2px); } }
 #chMasterDock { position: fixed; top: 50%; right: -50px; transform: translateY(-50%); background: linear-gradient(165deg, rgba(13, 19, 41, 0.92) 0%, rgba(7, 10, 22, 0.94) 60%, rgba(10, 16, 32, 0.9) 100%); backdrop-filter: blur(12px) saturate(1.1); -webkit-backdrop-filter: blur(12px) saturate(1.1); border: 1px solid rgba(0, 229, 255, 0.2); border-right: none; border-radius: 14px 0 0 14px; padding: 8px 6px; display: flex; flex-direction: column; gap: 4px; z-index: 99999; transition: right 0.2s cubic-bezier(0.4, 0, 0.2, 1); max-height: 85vh; overflow-y: auto; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6), 0 0 24px rgba(0, 229, 255, 0.06); }
 #chMasterDock.ch-open { right: 0; }
 .ch-dock-btn { background: rgba(255,255,255,0.05); color: #aaa; border: 1px solid rgba(255,255,255,0.05); border-radius: 7px; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 14px; flex-shrink: 0; transition: background 0.2s, color 0.2s; }
 .ch-dock-btn:hover { background: rgba(0, 229, 255, 0.12); color: #fff; border-color: rgba(0, 229, 255, 0.45); box-shadow: 0 0 10px rgba(0, 229, 255, 0.2); transform: translateY(-1px); }
 .ch-dock-btn.active { color: #4ade80; border-color: #4ade80; background: rgba(74,222,128,0.1); }
 .ch-dock-btn.toggled { color: #00e5ff; border-color: #00e5ff; background: rgba(0,229,255,0.1); }
 .ch-dock-btn.completed { color: #a855f7 !important; border-color: #a855f7 !important; background: rgba(168, 85, 247, 0.15) !important; cursor: default; pointer-events: none; }
 .ch-dock-separator { width: 30px; height: 1px; background: linear-gradient(90deg, transparent, rgba(255,255,255,0.25), transparent); margin: 4px auto; flex-shrink: 0; }
 #chLegend { position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); background: linear-gradient(165deg, rgba(13, 19, 41, 0.96) 0%, rgba(7, 10, 22, 0.97) 100%); backdrop-filter: blur(16px) saturate(1.2); -webkit-backdrop-filter: blur(16px) saturate(1.2); border: 1px solid rgba(0, 229, 255, 0.25); border-radius: 16px; padding: 20px; z-index: 100000; color: #ddd; font-family: 'Inter', sans-serif; display: none; width: 90%; max-width: 400px; box-shadow: 0 24px 70px rgba(0, 0, 0, 0.7), 0 0 38px rgba(0, 229, 255, 0.09); }
 #chLegend h3 { margin: 0 0 15px 0; font-weight: 900; color: #d4af37; text-align: center; }
 #chLegend p { margin: 6px 0; font-size: 12px; display: flex; align-items: flex-start; line-height: 1.3;}
 #chLegend p span { margin-top: 2px; }
 .ch-legend-rank { display: inline-block; width: 24px; height: 26px; line-height: 26px; text-align: center; font-weight: 900; margin-right: 8px; flex-shrink: 0; }
 @media (max-width: 768px) { .ch-glass-host { margin-bottom: 16px !important; } .ch-top-badge { top: 4px; padding: 1px 6px 1px 1px; gap: 3px; } .ch-hex-wrap { width: 14px; height: 16px; } .ch-hex-text { font-size: 9px; } .ch-bottom-stats { font-size: 8px; padding: 2px 8px; bottom: -12px; gap: 6px; } .ch-pill-s.owners { display: none; } }
 @media (prefers-reduced-motion: reduce) {
   .ch-rank-S::after, .ch-rank-A::after, .ch-rank-C::after, #chDockToggle i, .ch-pill-s.need i, .ch-temp-val i { animation: none !important; }
   .ch-glass-host::after, #chMasterDock, #chDockToggle, .ch-dock-btn, .ch-sniper-modal-verdict, .ch-info-tooltip { transition: none !important; }
 }
 .ch-dock-btn:focus-visible, #chDockToggle:focus-visible, .ch-info-icon:focus-visible { outline: 2px solid #00e5ff; outline-offset: 2px; }
 @media (hover: none) { .ch-dock-btn::before { display: none !important; } }
 .ch-sniper-modal-verdict { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 6px 8px; border-radius: 6px; font-family: 'Inter', sans-serif; margin: 8px 0; text-transform: uppercase; letter-spacing: 0.5px; box-shadow: 0 2px 6px rgba(0,0,0,0.3); transition: all 0.3s ease; border: 1px solid transparent; position: relative; }
 .ch-sniper-verdict-title { font-size: 13px; font-weight: 900; display: flex; align-items: center; justify-content: center; gap: 6px;}
 .ch-sniper-verdict-detail { font-size: 11px; font-weight: 600; text-transform: none; letter-spacing: 0; text-align: center; line-height: 1.4; color: #ccc; display: flex; flex-direction: column; gap: 4px; align-items: center; width: 100%; }
 .ch-compare-line { display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap; width: 100%; margin-top: 2px;}
 .ch-compare-side { display: flex; align-items: center; gap: 4px; background: rgba(0,0,0,0.25); padding: 2px 6px; border-radius: 4px; font-size: 12px;}
 .ch-compare-label { font-size: 10px; font-weight: 800; text-transform: uppercase; margin-right: 2px;}
 .ch-rank-sniper-badge { display: inline-block; width: 16px; height: 16px; line-height: 16px; text-align: center; border-radius: 3px; font-weight: 900; font-size: 11px; text-shadow: 0 1px 2px #000;}
 .ch-temp-small { font-size: 11px; color: #ddd; font-weight: 700; display: flex; align-items: center; gap: 2px;}
 .ch-info-icon { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; background: rgba(255,255,255,0.1); color: #ccc; font-size: 11px; cursor: pointer; transition: 0.2s; text-transform: none; }
 .ch-info-icon:hover { background: rgba(255,255,255,0.2); color: #fff; }
 .ch-info-tooltip { position: absolute; bottom: 100%; left: 50%; transform: translateX(-50%) translateY(5px); background: rgba(15, 15, 20, 0.95); border: 1px solid #444; border-radius: 8px; padding: 10px 12px; width: 260px; font-size: 11px; color: #bbb; font-family: 'Inter', sans-serif; text-transform: none; letter-spacing: 0; text-align: left; line-height: 1.4; box-shadow: 0 4px 15px rgba(0,0,0,0.8); opacity: 0; pointer-events: none; transition: 0.2s; z-index: 100; }
 .ch-info-tooltip.show { opacity: 1; pointer-events: auto; transform: translateX(-50%) translateY(0); }
 .ch-info-tooltip b { color: #fff; }
 .ch-info-tooltip::after { content: ''; position: absolute; top: 100%; left: 50%; transform: translateX(-50%); border: 6px solid transparent; border-top-color: #444; }
 .ch-sniper-modal-verdict.good { background: rgba(34, 197, 94, 0.15); color: #4ade80; border-color: #4ade80; text-shadow: 0 0 8px rgba(74,222,128,0.5); }
 .ch-sniper-modal-verdict.bad { background: rgba(239, 68, 68, 0.15); color: #ef4444; border-color: #ef4444; text-shadow: 0 0 8px rgba(239,68,68,0.5); }
 .ch-sniper-modal-verdict.equal { background: rgba(234, 179, 8, 0.15); color: #facc15; border-color: #facc15; text-shadow: 0 0 8px rgba(250,204,21,0.5); }
 .ch-sniper-modal-verdict.loading { background: rgba(100, 100, 100, 0.15); color: #aaa; border-color: #666; }
 `;
    document.head.appendChild(style);

    // v57.5.1: не декорируем НАТИВНЫЕ контролы (кнопки «Купить» в магазинах несут data-card-id).
    // [role="button"] сюда НЕ входит: карты обмена — это div[role=button], их декорировать нужно.
    const CONTROL_SEL = 'button, input, select, textarea, .accshop__buy-btn, .accshop__reroll-btn';
    const isCardControl = (el) => !el || !el.matches ? false : (el.matches(CONTROL_SEL) || !!el.closest(CONTROL_SEL));

    // v2026.12.18: визуализация спроса (тиры, мини-бар, иерархия пилюль)
    const DEMAND_TIERS = [25, 75, 150];   // пороги спроса: t2 >= 25, t3 >= 75, t4 >= 150
    const DEMAND_BAR_MAX = 200;           // 100% мини-бара
    const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
    const fmtNum = (v) => { const n = num(v); return n >= 10000 ? (n / 1000).toFixed(1).replace('.', ',') + 'k' : n.toLocaleString('ru-RU'); };
    const fmtTemp = (t) => {
        if (t >= 1e6) return (t / 1e6).toFixed(1).replace('.', ',') + 'M';
        if (t >= 1e4) return Math.round(t / 1e3) + 'k';
        if (t >= 10) return String(Math.round(t));
        return t.toFixed(1);
    };
    const demandTier = (n) => (n >= DEMAND_TIERS[2] ? 4 : n >= DEMAND_TIERS[1] ? 3 : n >= DEMAND_TIERS[0] ? 2 : 1);
    const pendingStatsHtml = '<span class="ch-pill-s pending"><i class="fas fa-hourglass-half"></i>…</span>';
    // v2026.12.18: шкала «жара» огня относительно максимума температуры на странице
    let heatScaleT = null;
    const refreshHeatScale = () => {
        if (heatScaleT) return;
        heatScaleT = setTimeout(() => {
            heatScaleT = null;
            const badges = Array.from(document.querySelectorAll('.ch-top-badge[data-temp]'));
            if (!badges.length) return;
            const maxT = Math.max(...badges.map(b => Number(b.getAttribute('data-temp')) || 0), 1);
            badges.forEach(b => {
                const t = Number(b.getAttribute('data-temp')) || 0;
                const heat = maxT > 1 ? Math.max(0, Math.min(1, Math.log1p(t) / Math.log1p(maxT))) : 0; // доля от максимума, лог-шкала: температура тяжёлохвостая (до 1e6)
                const tier = heat >= 0.75 ? 4 : heat >= 0.5 ? 3 : heat >= 0.25 ? 2 : 1;
                b.classList.remove('ch-fire-1', 'ch-fire-2', 'ch-fire-3', 'ch-fire-4');
                b.classList.add('ch-fire-' + tier);
                const bar = b.querySelector('.ch-heat-bar > i');
                if (bar) bar.style.width = Math.round(heat * 100) + '%';
            });
        }, 300);
    };
    // v2026.12.18: общий тултип спроса (один DOM-узел на всю страницу)
    let demandTip = null;
    const showDemandTip = (el) => {
        const text = el.getAttribute('data-tip');
        if (!text) return;
        if (!demandTip) {
            demandTip = document.createElement('div');
            demandTip.id = 'chDemandTip';
            document.body.appendChild(demandTip);
        }
        demandTip.textContent = text;
        demandTip.style.display = 'block';
        const r = el.getBoundingClientRect();
        demandTip.style.left = Math.round(r.left + r.width / 2) + 'px';
        demandTip.style.top = Math.round(r.top - 8) + 'px';
    };
    const hideDemandTip = () => { if (demandTip) demandTip.style.display = 'none'; };
    document.addEventListener('mouseover', (e) => {
        const el = e.target && e.target.closest ? e.target.closest('.ch-bottom-stats[data-tip]') : null;
        if (el) showDemandTip(el);
    });
    document.addEventListener('mouseout', (e) => {
        if (e.target && e.target.closest && e.target.closest('.ch-bottom-stats')) hideDemandTip();
    });
    document.addEventListener('scroll', hideDemandTip, true);
    const PAINT_SEL = '.ch-top-badge, .ch-bottom-stats, .ch-owned-badge';
    const paintStats = (cardEl, data, fromCache) => {
        if (!CH.features.cards || !CH.features.cards.CardAPI) return;
        cardEl.classList.add('ch-glass-processed', 'ch-glass-host');
        cardEl.querySelectorAll(PAINT_SEL).forEach(el => el.remove());
        cardEl.classList.remove('ch-owned-active', 'ch-rank-S', 'ch-rank-A', 'ch-rank-B', 'ch-rank-C', 'ch-rank-D', 'is-demand-high', 'is-demand-top');
        const T = CH.features.cards.computeT(data);
        const rating = CH.features.cards.getSmartRating(data);
        cardEl.classList.add('ch-rank-' + rating.rank);
        cardEl.style.setProperty('--ch-glow', rating.glow);
        const topBadge = document.createElement('div'); topBadge.className = 'ch-top-badge';
        topBadge.setAttribute('data-temp', String(T));
        topBadge.innerHTML = `<div class="ch-hex-wrap"><svg class="ch-hex-svg" viewBox="0 0 24 26"><polygon points="12,1 23,7.5 23,18.5 12,25 1,18.5 1,7.5" /></svg><span class="ch-hex-text">${escapeHtml(rating.rank)}</span></div><span class="ch-temp-val" title="Температура (Ценность): ${T.toFixed(2)}"><i class="fas fa-fire"></i>${escapeHtml(fmtTemp(T))}</span><span class="ch-heat-bar"><i></i></span>`;
        cardEl.appendChild(topBadge);
        refreshHeatScale();
        const bottomStats = document.createElement('div'); bottomStats.className = 'ch-bottom-stats';
        if (fromCache) bottomStats.setAttribute('data-cache', '1');
        const need = num(data.needCount), trade = num(data.tradeCount), owners = num(data.popularityCount);
        if (!need && !trade && !owners) {
            // «ещё не посчитано»: не показываем ложный ноль
            bottomStats.classList.add('ch-pending');
            bottomStats.title = 'Данные ещё не посчитаны';
            bottomStats.innerHTML = pendingStatsHtml;
        } else {
            const tier = demandTier(need);
            bottomStats.classList.add('ch-demand-t' + tier);
            if (tier >= 3) cardEl.classList.add('is-demand-high');
            if (tier >= 4) cardEl.classList.add('is-demand-top');
            const share = owners > 0 ? Math.round(need / owners * 1000) / 10 : 0;
            const tipText = `Спрос: ${need} · Обмены: ${trade} · Владельцы: ${owners} · Доля: ${share.toLocaleString('ru-RU')}%`;
            bottomStats.setAttribute('aria-label', tipText);
            const barPct = Math.max(0, Math.min(100, Math.round(need / DEMAND_BAR_MAX * 100)));
            bottomStats.innerHTML = `<span class="ch-pill-s need" title="Спрос: сколько игроков хотят карту"><i class="fas fa-heart"></i>${fmtNum(need)}<span class="ch-need-bar"><i style="width:${barPct}%"></i></span></span><span class="ch-pill-s trade" title="Обменов: ${trade}"><i class="fas fa-sync-alt"></i>${fmtNum(trade)}</span><span class="ch-pill-s owners" title="Владельцев: ${owners}"><i class="fas fa-users"></i>${fmtNum(owners)}</span>`;
            bottomStats.setAttribute('data-need', String(need));
            bottomStats.setAttribute('data-tip', tipText);
            cardEl.__chNeed = need;
        }
        cardEl.appendChild(bottomStats);
    };

    const renderCard = async (cardEl, force = false) => {
        if (!cardEl || cardEl.nodeType !== 1) return;
        if (isCardControl(cardEl)) return;
        learnSrc(cardEl);
        ensureZoom(cardEl);
        if (!force && cardEl.classList.contains('ch-glass-processed')) return;
        if (cardEl.parentElement && cardEl.parentElement.closest('.ch-glass-processed')) return;

        const id = getCardId(cardEl);
        const stat = statOf(cardEl);
        const statFresh = !!stat && (Date.now() - stat.ts) < STAT_TTL;

        // v57.8: если по арту есть кэш — рисуем сразу, без сети (и даже без id)
        if (stat && (statFresh || !id)) paintStats(cardEl, stat.data, true);
        if (!id) return;
        if (!CH.features.cards || !CH.features.cards.CardAPI) return;
        if (statFresh && !force) return;

        const gen = (cardEl.__chGen = (cardEl.__chGen || 0) + 1);
        if (!stat) {
            cardEl.classList.add('ch-glass-processed', 'ch-glass-host');
            cardEl.querySelectorAll(PAINT_SEL).forEach(el => el.remove());
            cardEl.classList.remove('ch-owned-active', 'ch-rank-S', 'ch-rank-A', 'ch-rank-B', 'ch-rank-C', 'ch-rank-D', 'is-demand-high', 'is-demand-top');
        }

        try {
            const cached = CH.features.cards.CardAPI.readCache(id);
            const data = await CH.features.cards.CardAPI.get(id);
            if (cardEl.__chGen !== gen || !cardEl.isConnected) return;
            if (!data) throw new Error('no data');
            cardEl.__chFails = 0;
            rememberStat(cardEl, data);
            if (data.needCount === 0 && data.tradeCount === 0 && data.popularityCount === 0) {
                if (!stat) {
                    cardEl.querySelectorAll('.ch-bottom-stats').forEach(el => el.remove());
                    const sk = document.createElement('div'); sk.className = 'ch-bottom-stats ch-pending';
                    sk.title = 'Данные ещё не посчитаны';
                    sk.innerHTML = pendingStatsHtml;
                    cardEl.appendChild(sk);
                }
                return;
            }
            paintStats(cardEl, data, false);
        } catch (e) {
            if (cardEl.__chGen !== gen || !cardEl.isConnected) return;
            if (stat) return; // кэш уже показан — ошибку сети не рисуем
            cardEl.querySelectorAll('.ch-manual-btn').forEach(el => el.remove());
            const fails = (cardEl.__chFails = (cardEl.__chFails || 0) + 1);
            if (fails <= 3) {
                // v57.8.4: тихие ретраи вместо красного креста (10с / 30с / 60с)
                const delay = [10000, 30000, 60000][Math.min(fails - 1, 2)];
                setTimeout(() => {
                    if (cardEl.isConnected && !cardEl.querySelector('.ch-bottom-stats')) renderCard(cardEl, true);
                }, delay);
                return;
            }
            const badge = document.createElement('div'); badge.className = 'ch-manual-btn';
            badge.style.color = '#94a3b8'; badge.style.borderColor = '#475569';
            badge.innerHTML = `<i class="fas fa-redo"></i>`;
            badge.title = 'Не удалось загрузить данные. Клик — повторить.';
            badge.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); cardEl.__chFails = 0; renderCard(cardEl, true); };
            cardEl.appendChild(badge);
        }
    };

    const processTradeModal = async () => {
        const modal = document.getElementById('trade-card-modal');
        if (!modal) return;
        // Сброс «залипшего» вердикта: модалка скрыта или содержимое сделки изменилось
        const sig = Array.from(modal.querySelectorAll('a.trade__main-item')).map(a => a.getAttribute('href') || '').join(',');
        const cs = getComputedStyle(modal);
        const visible = cs.display !== 'none' && cs.visibility !== 'hidden';
        if (modal.dataset.chSniperSig !== sig || !visible) {
            modal.dataset.chSniperSig = sig;
            modal.classList.remove('ch-sniper-processed');
            modal.querySelectorAll('.ch-sniper-modal-verdict').forEach(el => el.remove());
            modal.style.border = '';
            modal.style.boxShadow = '';
            if (!visible) return;
        }
        if (modal.classList.contains('ch-sniper-processed')) return;
        if (!CH.features.cards || !CH.features.cards.CardAPI) return;
        const itemsContainers = modal.querySelectorAll('.trade__main > .trade__main-items');
        if (itemsContainers.length < 2) return;
        const getIds = (c) => c ? Array.from(c.querySelectorAll('a.trade__main-item')).map(a => { const h = a.getAttribute('href') || ''; const m = h.match(/[?&]id=(\d+)/) || h.match(/\/cards\/(\d+)(?:\/|$|\?)/); return m ? m[1] : null; }).filter(Boolean) : [];
        const receiveIds = getIds(itemsContainers[0]);
        const giveIds = getIds(itemsContainers[1]);
        if (!receiveIds.length || !giveIds.length) return;
        const controls = modal.querySelector('.trade__controls');
        if (!controls) return;
        modal.classList.add('ch-sniper-processed');
        const verdictBox = document.createElement('div'); verdictBox.className = 'ch-sniper-modal-verdict loading'; verdictBox.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Анализ...'; controls.parentNode.insertBefore(verdictBox, controls);
        let recData = [], givData = [], sumRecRank = 0, sumGivRank = 0, sumRecT = 0, sumGivT = 0;
        try {
            for (const id of receiveIds) { const d = await CH.features.cards.CardAPI.get(id); const t = CH.features.cards.computeT(d); const r = CH.features.cards.getSmartRating(d); recData.push({ t, r }); sumRecRank += (RANK_VALUES[r.rank] || 1); sumRecT += t; }
            for (const id of giveIds) { const d = await CH.features.cards.CardAPI.get(id); const t = CH.features.cards.computeT(d); const r = CH.features.cards.getSmartRating(d); givData.push({ t, r }); sumGivRank += (RANK_VALUES[r.rank] || 1); sumGivT += t; }
            let verdictTitle = '', verdictClass = '', detail = '';
            if (sumRecRank > sumGivRank) { verdictTitle = '✅ ВЫГОДНО'; verdictClass = 'good'; detail = 'Ранг выше.'; }
            else if (sumRecRank < sumGivRank) { verdictTitle = '❌ НЕВЫГОДНО'; verdictClass = 'bad'; detail = 'Ранг ниже.'; }
            else {
                const diff = sumRecT - sumGivT;
                if (diff > 0) { verdictTitle = `✅ ВЫГОДНО (+${Math.round(diff)} 🔥)`; verdictClass = 'good'; detail = 'Ранги равны.'; }
                else if (diff < 0) { verdictTitle = `❌ НЕВЫГОДНО (${Math.round(diff)} 🔥)`; verdictClass = 'bad'; detail = 'Ранги равны.'; }
                else { verdictTitle = `⚖️ РАВНОЦЕННО`; verdictClass = 'equal'; detail = 'Равные карты.'; }
            }
            const side = arr => arr.map(c => `<span class="ch-compare-side"><span class="ch-rank-sniper-badge" style="background:${escapeHtml(c.r.glow)}22; border:1px solid ${escapeHtml(c.r.glow)}; color:${escapeHtml(c.r.glow)};">${escapeHtml(c.r.rank)}</span><span class="ch-temp-small"><i class="fas fa-fire" style="color:#ff6b6b; font-size:8px;"></i>${escapeHtml(Math.round(c.t))}</span></span>`).join('');
            const showInfo = sumRecRank !== sumGivRank;
            const infoIconHtml = showInfo ? `<span class="ch-info-icon" id="chSniperInfoBtn">ⓘ</span>` : '';
            const tooltipHtml = showInfo ? `<div class="ch-info-tooltip" id="chSniperTooltip"><b>Приоритет: Ранг ➔ Огонь</b><br>Сначала система сравнивает Ранги (S, A, B), так как они учитывают реальную редкость и общий спрос. Огонь (🔥) — лишь математическое соотношение, которое часто ошибается на картах с малым тиражом.</div>` : '';
            verdictBox.className = `ch-sniper-modal-verdict ${verdictClass}`;
            verdictBox.innerHTML = `<div class="ch-sniper-verdict-title">${escapeHtml(verdictTitle)} ${infoIconHtml}</div><div class="ch-sniper-verdict-detail"><div class="ch-compare-line"><span class="ch-compare-label" style="color:#4ade80;"><i class="fas fa-arrow-down"></i> Вам:</span> ${side(recData)}<span style="color:#666; margin:0 4px;">|</span><span class="ch-compare-label" style="color:#ef4444;"><i class="fas fa-arrow-up"></i> Вы:</span> ${side(givData)}</div><div style="font-size:10px; color:#aaa;">${escapeHtml(detail)}</div></div>${tooltipHtml}`;
            if (showInfo) {
                const infoBtn = verdictBox.querySelector('#chSniperInfoBtn'), tooltip = verdictBox.querySelector('#chSniperTooltip');
                if (infoBtn && tooltip) {
                    infoBtn.onclick = (e) => { e.stopPropagation(); tooltip.classList.toggle('show'); };
                    modal.addEventListener('click', (e) => { if (!infoBtn.contains(e.target)) tooltip.classList.remove('show'); });
                }
            }
            if (verdictClass === 'good') { modal.style.border = '1px solid #4ade80'; modal.style.boxShadow = '0 0 10px rgba(74,222,128,0.2)'; }
            else if (verdictClass === 'bad') { modal.style.border = '1px solid #ef4444'; modal.style.boxShadow = '0 0 10px rgba(239,68,68,0.2)'; }
        } catch (e) {
            // Не снимаем ch-sniper-processed — пользователь явно кликает для повтора
            verdictBox.className = 'ch-sniper-modal-verdict bad';
            verdictBox.textContent = '⚠️ Ошибка — клик для повтора';
            verdictBox.style.cursor = 'pointer';
            verdictBox.onclick = () => {
                verdictBox.remove();
                modal.classList.remove('ch-sniper-processed');
                processTradeModal();
            };
        }
    };

    const setupDock = () => {
        if (document.getElementById('chMasterDock')) return;
        const toggleBtn = document.createElement('div'); toggleBtn.id = 'chDockToggle'; toggleBtn.setAttribute('role', 'button'); toggleBtn.setAttribute('tabindex', '0'); toggleBtn.setAttribute('aria-label', 'Открыть док CH'); toggleBtn.setAttribute('aria-expanded', 'false'); toggleBtn.innerHTML = '<i class="fas fa-chevron-left"></i>'; document.body.appendChild(toggleBtn);
        const dock = document.createElement('div'); dock.id = 'chMasterDock';
        toggleBtn.onclick = (e) => {
            e.stopPropagation(); dock.classList.toggle('ch-open');
            const open = dock.classList.contains('ch-open');
            toggleBtn.setAttribute('aria-expanded', String(open));
            toggleBtn.innerHTML = open ? '<i class="fas fa-chevron-right"></i>' : '<i class="fas fa-chevron-left"></i>';
            toggleBtn.style.right = open ? '58px' : '0';
        };
        // v57.4: индикатор состояния модулей в тултипе дока
        const updateDockTitle = () => {
            const feats = Object.keys(CH.features || {});
            toggleBtn.title = 'CH Suite: ' + (feats.length ? feats.join(', ') : 'загрузка модулей...');
        };
        updateDockTitle(); tick(updateDockTitle, 5000);
        const makeBtn = (icon, title, onclick, id = null) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'ch-dock-btn'; b.innerHTML = `<i class="fas ${icon}"></i>`; b.title = title; b.setAttribute('aria-label', title); b.onclick = onclick; if (id) b.id = id; dock.appendChild(b); return b; };
        const addSeparator = () => { const s = document.createElement('div'); s.className = 'ch-dock-separator'; dock.appendChild(s); };

        makeBtn('fa-box-open', 'Паки', () => location.href = '/cards/pack/');
        makeBtn('fa-compass', 'Лабиринт', () => location.href = '/labyrinth/');
        // v57.4: id клуба определяется Dynamically (ссылка «Мой клуб» на странице) + настройка в store, фолбэк 359
        const getClubId = () => {
            const mine = Array.from(document.querySelectorAll('a[href*="/clubs/"]')).find(a => /мой клуб/i.test(a.textContent || ''));
            const m = mine?.getAttribute('href')?.match(/\/clubs\/(\d+)/);
            if (m) { CH.store.set('ch_ui_club_id', m[1]); return m[1]; }
            const saved = CH.store.get('ch_ui_club_id');
            if (saved && /^\d+$/.test(String(saved))) return String(saved);
            return '359';
        };
        makeBtn('fa-users', 'Клубы (Буст)', () => location.href = `/clubs/boost/?id=${getClubId()}`);
        addSeparator();

        const btnScan = makeBtn('fa-search', 'Сканировать рейтинги', async () => {
            if (isScanning) return;
            if (CH.netGuard?.isStressed?.()) { showToast('⚠️ Сервер под нагрузкой — сканирование отложено', '#fbbf24'); return; }
            isScanning = true; btnScan.disabled = true; btnScan.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
            const all = Array.from(document.querySelectorAll(CARDS));
            const roots = all.filter(n => !all.some(o => o !== n && o.contains(n)));
            for (const c of roots) {
                if (CH.netGuard?.isStressed?.()) { showToast('⚠️ Сервер под нагрузкой — сканирование приостановлено', '#fbbf24'); break; }
                await renderCard(c, true);
            }
            btnScan.innerHTML = '<i class="fas fa-check"></i>'; showToast('Готово');
            setTimeout(() => { btnScan.innerHTML = '<i class="fas fa-search"></i>'; btnScan.disabled = false; isScanning = false; }, 2000);
        });
        addSeparator();

        const enlAnchor = document.createElement('div'); enlAnchor.style.display = 'none'; enlAnchor.id = 'chEnlAnchor'; dock.appendChild(enlAnchor);
        const ensureEnlButton = () => {
            if (!CH.features.enlightenment) return false;
            if (document.getElementById('chBtnEnl')) return true;
            const btnEnl = document.createElement('button'); btnEnl.className = 'ch-dock-btn'; btnEnl.id = 'chBtnEnl';
            btnEnl.innerHTML = '<i class="fas fa-sun"></i>';
            const updateEnlBtn = () => {
                if (!document.getElementById('chBtnEnl')) return;
                if (CH.features.enlightenment.isCompleted()) { btnEnl.classList.remove('active'); btnEnl.classList.add('completed'); btnEnl.innerHTML = '<i class="fas fa-check-circle"></i>'; btnEnl.title = '✅ Просветление выполнено (ПКМ = сброс)'; }
                else if (CH.features.enlightenment.isRunning()) { btnEnl.classList.remove('completed'); btnEnl.classList.add('active'); btnEnl.innerHTML = '<i class="fas fa-sun fa-spin"></i>'; btnEnl.title = 'Остановить'; }
                else { btnEnl.classList.remove('active', 'completed'); btnEnl.innerHTML = '<i class="fas fa-sun"></i>'; btnEnl.title = 'Запустить (ПКМ = отметить)'; }
            };
            btnEnl.onclick = async () => {
                if (CH.features.enlightenment.isCompleted()) { showToast('✅ Просветление уже получено', '#a855f7'); return; }
                const run = await CH.features.enlightenment.toggle();
                updateEnlBtn();
                showToast(run ? '☀️ Просветление запущено' : '⏹️ Просветление остановлено', run ? '#fbbf24' : '#ef4444');
            };
            btnEnl.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                if (CH.features.enlightenment.isCompleted()) { if (confirm('Сбросить флаг?')) { CH.features.enlightenment.resetEnl(); updateEnlBtn(); } }
                else if (confirm('Отметить просветление как выполненное?')) { CH.features.enlightenment.markEnlDone(); updateEnlBtn(); }
            });
            enlAnchor.parentNode.insertBefore(btnEnl, enlAnchor);
            updateEnlBtn();
            tick(updateEnlBtn, 2000);
            return true;
        };
        let enlAttempts = 0;
        const enlIv = setInterval(() => { if (ensureEnlButton() || ++enlAttempts > 200) clearInterval(enlIv); }, 300);

        const btnFarm = makeBtn('fa-robot', 'Neon Farm: автолут карт (ПКМ = База Аниме)', () => {
            const t = document.getElementById('nx-toggle-btn');
            if (!t) { showToast('Neon Farm не найден — нужен скрипт AnimeSSS AutoFarm и домен animesss.tv/.com', '#ef4444'); return; }
            t.click(); setTimeout(syncFarm, 400);
        });
        btnFarm.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const b = document.getElementById('nx-open-db');
            if (!b) { showToast('Neon Farm не найден', '#ef4444'); return; }
            b.click();
        });
        const syncFarm = () => {
            btnFarm.classList.toggle('active', !!document.querySelector('#nx-toggle-btn .nx-dot.nx-on'));
            const lim = document.getElementById('nx-limit-text')?.textContent || '';
            btnFarm.title = `Neon Farm: автолут карт${lim ? ` | Сегодня: ${lim}` : ''} | ПКМ = База Аниме | 💎 камни собираются автоматически`;
        };
        tick(syncFarm, 2000); syncFarm();
        addSeparator();

        makeBtn('fa-cogs', 'Настройки скриптов', () => {
            const panel = document.getElementById('chSettingsPanel');
            if (panel) { panel.style.display = panel.style.display === 'block' ? 'none' : 'block'; return; }
            buildSettingsPanel();
        });
        addSeparator();

        makeBtn('fa-trash', 'Очистить кэш рейтингов', () => {
            if (CH.features.cards?.CardAPI?.clearCache) CH.features.cards.CardAPI.clearCache();
            else Object.keys(localStorage).filter(k => k.startsWith('ch_card:')).forEach(k => localStorage.removeItem(k));
            document.querySelectorAll('.ch-top-badge, .ch-bottom-stats, .ch-manual-btn, .ch-owned-badge').forEach(el => el.remove());
            document.querySelectorAll('.ch-glass-processed').forEach(el => el.classList.remove('ch-glass-processed', 'ch-glass-host', 'ch-owned-active', 'ch-rank-S', 'ch-rank-A', 'ch-rank-B', 'ch-rank-C', 'ch-rank-D'));
            showToast('Кэш очищен');
        });
        makeBtn('fa-book', 'Легенда', () => { const l = document.getElementById('chLegend'); l.style.display = l.style.display === 'block' ? 'none' : 'block'; });
        document.body.appendChild(dock);

        const legend = document.createElement('div'); legend.id = 'chLegend';
        legend.innerHTML = `<h3 style="margin:0 0 10px 0; font-size:15px; color:#d4af37;">Ч Суть Рейтинг</h3><p style="margin:4px 0; font-size:12px; line-height:1.4;"><span class="ch-legend-rank" style="color:#b45309;">D</span> Метеорит — мусор, в переплавку.</p><p style="margin:4px 0; font-size:12px; line-height:1.4;"><span class="ch-legend-rank" style="color:#6366f1;">C</span> Туманность — обычная, размен 1 к 1.</p><p style="margin:4px 0; font-size:12px; line-height:1.4;"><span class="ch-legend-rank" style="color:#38bdf8;">B</span> Лунный свет — крепкая, хороший размен.</p><p style="margin:4px 0; font-size:12px; line-height:1.4;"><span class="ch-legend-rank" style="color:#f59e0b;">A</span> Сверхновая — дефицит, просить доплату.</p><p style="margin:4px 0; font-size:12px; line-height:1.4;"><span class="ch-legend-rank" style="color:#d946ef;">S</span> Черная дыра — грааль, только выгодный обмен.</p><hr style="border-color:#333;margin:8px 0;"><p style="margin:4px 0; font-size:12px; color:#ff6b6b;"><i class="fas fa-fire"></i> Огонь — ценность карты.</p><p style="margin:4px 0; font-size:12px;">♥ Спрос · ⟲ Обмены · 👤 Владельцы (в подсказке при наведении).</p><p style="margin:4px 0; font-size:11px; color:#888;">Дубли — отдельный скрипт Duplicates Radar.</p>`;
        document.body.appendChild(legend);
    };

    /* ═══ ПАНЕЛЬ НАСТРОЕК СКРИПТОВ ═══ */
    let settingsPanel = null;
    const buildSettingsPanel = () => {
        if (settingsPanel) { settingsPanel.style.display = 'block'; loadSettingsIntoPanel(settingsPanel); return; }
        settingsPanel = document.createElement('div');
        settingsPanel.id = 'chSettingsPanel';
        settingsPanel.style.cssText = `
            position:fixed; top:10%; left:10%; width:520px; max-height:85vh; overflow-y:auto;
            background:linear-gradient(165deg,rgba(13,19,41,0.97),rgba(7,10,22,0.98));
            backdrop-filter:blur(20px); -webkit-backdrop-filter:blur(20px);
            border:1px solid rgba(0,229,255,0.25); border-radius:14px; padding:16px;
            z-index:2147483700; color:#e8edf7; font-family:'Inter',sans-serif; font-size:12px;
            box-shadow:0 24px 70px rgba(0,0,0,0.7); display:block;`;
        settingsPanel.innerHTML = `
            <div style="display:flex; align-items:center; gap:8px; margin-bottom:14px; border-bottom:1px solid rgba(255,255,255,0.1); padding-bottom:10px;">
                <i class="fas fa-cogs" style="color:#00e5ff; font-size:15px;"></i>
                <div style="font-weight:800; color:#d4af37; font-size:14px;">Настройки скриптов CH</div>
                <button id="chSettingsClose" style="margin-left:auto; background:transparent; border:none; color:#aaa; cursor:pointer; font-size:15px;">✕</button>
            </div>

            <div style="margin-bottom:14px;">
                <div style="font-weight:700; color:#7fe9ff; margin-bottom:8px; font-size:12px;">🧨 Club Booster / Club Donator</div>
                <label style="display:block; margin:5px 0; color:#c3cbe0; font-size:11px;">
                    <input type="checkbox" id="chSetSkipEmpty" style="margin-right:6px;"> Пропускать карты без владельцев
                </label>
                <label style="display:block; margin:5px 0; color:#c3cbe0; font-size:11px;">
                    Задержка между картами (сек):
                    <input type="number" id="chSetDelay" value="0.2" step="0.1" min="0" style="width:55px; margin-left:6px; background:#0a0f1e; border:1px solid rgba(255,255,255,0.12); color:#e8edf7; border-radius:4px; padding:2px 4px;">
                </label>
                <label style="display:block; margin:5px 0; color:#c3cbe0; font-size:11px;">
                    Клубный лимит взносов:
                    <input type="number" id="chSetClubLimit" value="800" step="1" style="width:65px; margin-left:6px; background:#0a0f1e; border:1px solid rgba(255,255,255,0.12); color:#e8edf7; border-radius:4px; padding:2px 4px;">
                </label>
                <p style="font-size:9px; color:#6b7a96; margin:6px 0 0 0;">Оба скрипта нажимают одни и те же кнопки — используйте только один одновременно.</p>
            </div>

            <div style="margin-bottom:14px;">
                <div style="font-weight:700; color:#7fe9ff; margin-bottom:8px; font-size:12px;">🧬 Radar (дубли карт)</div>
                <label style="display:flex; align-items:center; gap:8px; margin:5px 0; color:#c3cbe0; font-size:11px; cursor:pointer;">
                    <input type="checkbox" id="chSetRadarEnabled" style="margin-right:0; width:auto;"> Затемнять имеющиеся карты
                </label>
                <div style="display:flex; align-items:center; gap:10px; margin:5px 0;">
                    <label style="color:#c3cbe0; font-size:11px; min-width:110px;">Сила затемнения:</label>
                    <input type="range" id="chSetRadarDim" min="5" max="90" step="1" style="flex:1; accent-color:#00e5ff;">
                    <output id="chSetRadarDimOut" style="min-width:30px; color:#00e5ff; font-weight:700; font-size:11px;"></output>
                </div>
                <label style="display:block; margin:5px 0; color:#c3cbe0; font-size:11px;">
                    Автосинк (мин):
                    <input type="number" id="chSetRadarAuto" value="180" step="5" min="0" style="width:55px; margin-left:6px; background:#0a0f1e; border:1px solid rgba(255,255,255,0.12); color:#e8edf7; border-radius:4px; padding:2px 4px;">
                </label>
                <label style="display:flex; align-items:center; gap:8px; margin:5px 0; color:#c3cbe0; font-size:11px; cursor:pointer;">
                    <input type="checkbox" id="chSetRadarLive" style="margin-right:0; width:auto;"> Live-перехват наград
                </label>
                <label style="display:block; margin:5px 0; color:#c3cbe0; font-size:11px;">
                    Ник аккаунта:
                    <input type="text" id="chSetRadarNick" placeholder="авто" style="width:100%; margin-top:2px; background:#0a0f1e; border:1px solid rgba(255,255,255,0.12); color:#e8edf7; border-radius:4px; padding:3px 6px;">
                </label>
                <button id="chSetRadarSync" style="margin-top:6px; width:100%; background:linear-gradient(90deg,rgba(0,229,255,0.2),rgba(139,92,246,0.2)); border:1px solid rgba(0,229,255,0.4); color:#bff6ff; border-radius:7px; padding:7px 12px; font-weight:700; font-size:11px; cursor:pointer;">🔄 Синхронизировать коллекцию</button>
                <div id="chSetRadarSyncBarWrap" style="margin-top:6px; width:100%; display:none;">
                    <div id="chSetRadarSyncBar" style="width:0%; height:5px; background:linear-gradient(90deg,#00e5ff,#8b5cf6); border-radius:3px; transition:width 0.3s ease;"></div>
                </div>
                <div id="chSetRadarSyncStatus" style="font-size:9px; color:#6b7a96; margin-top:4px;"></div>
                <p style="font-size:9px; color:#6b7a96; margin:6px 0 0 0;">Штриховка вместо сплошного затенения. При наведении карта возвращается к полной яркости.</p>
            </div>

            <div style="margin-bottom:14px;">
                <div style="font-weight:700; color:#7fe9ff; margin-bottom:8px; font-size:12px;">🎯 Labyrinth (викторины)</div>
                <label style="display:flex; align-items:center; gap:8px; margin:5px 0; color:#c3cbe0; font-size:11px; cursor:pointer;">
                    <input type="checkbox" id="chSetLabEnabled" style="margin-right:0; width:auto;"> Подсказки включены
                </label>
                <label style="display:flex; align-items:center; gap:8px; margin:5px 0; color:#c3cbe0; font-size:11px; cursor:pointer;">
                    <input type="checkbox" id="chSetLabWeb" style="margin-right:0; width:auto;"> Поиск в интернете (новые вопросы)
                </label>
                <label style="display:flex; align-items:center; gap:8px; margin:5px 0; color:#c3cbe0; font-size:11px; cursor:pointer;">
                    <input type="checkbox" id="chSetLabAuto" style="margin-right:0; width:auto;"> Авто-клик (только по базе)
                </label>
                <p style="font-size:9px; color:#6b7a96; margin:6px 0 0 0;">База учится сама после каждой попытки в викторине.</p>
            </div>

            <div style="margin-bottom:14px;">
                <div style="font-weight:700; color:#7fe9ff; margin-bottom:8px; font-size:12px;">🔔 Telegram уведомления (Club Booster)</div>
                <label style="display:block; margin:5px 0; color:#c3cbe0; font-size:11px;">
                    Токен бота:
                    <input type="text" id="chSetTgToken" style="width:100%; margin-top:2px; background:#0a0f1e; border:1px solid rgba(255,255,255,0.12); color:#e8edf7; border-radius:4px; padding:3px 6px;">
                </label>
                <label style="display:block; margin:5px 0; color:#c3cbe0; font-size:11px;">
                    ID чата:
                    <input type="text" id="chSetTgChat" style="width:100%; margin-top:2px; background:#0a0f1e; border:1px solid rgba(255,255,255,0.12); color:#e8edf7; border-radius:4px; padding:3px 6px;">
                </label>
                <p style="font-size:9px; color:#6b7a96; margin:6px 0 0 0;">Если не заполнено — работают только автовзносы без Telegram.</p>
            </div>

            <div style="display:flex; gap:10px; margin-top:18px;">
                <button id="chSettingsSave" style="flex:1; background:linear-gradient(90deg,rgba(0,229,255,0.2),rgba(139,92,246,0.2)); border:1px solid rgba(0,229,255,0.4); color:#bff6ff; border-radius:7px; padding:8px 12px; font-weight:700; font-size:12px; cursor:pointer;">Сохранить</button>
                <button id="chSettingsReset" style="flex:1; background:transparent; border:1px solid rgba(251,113,133,0.4); color:#fb7185; border-radius:7px; padding:8px 12px; font-weight:700; font-size:12px; cursor:pointer;">Сброс</button>
            </div>
        `;
        document.body.appendChild(settingsPanel);
        loadSettingsIntoPanel(settingsPanel);

        $('#chSettingsClose', settingsPanel)?.addEventListener('click', () => { settingsPanel.style.display = 'none'; });

        $('#chSetRadarDim', settingsPanel)?.addEventListener('input', (e) => {
            $('#chSetRadarDimOut', settingsPanel).textContent = e.target.value + '%';
        });

        $('#chSettingsSave', settingsPanel)?.addEventListener('click', () => {
            const skipEmpty = $('#chSetSkipEmpty', settingsPanel).checked;
            const delay = Number($('#chSetDelay', settingsPanel).value) || 0.2;
            const clubLimit = Number($('#chSetClubLimit', settingsPanel).value) || 800;
            const tgToken = $('#chSetTgToken', settingsPanel).value.trim();
            const tgChat = $('#chSetTgChat', settingsPanel).value.trim();

            const radarEnabled = $('#chSetRadarEnabled', settingsPanel).checked;
            const radarDim = Number($('#chSetRadarDim', settingsPanel).value) || 80;
            const radarAuto = Number($('#chSetRadarAuto', settingsPanel).value) || 180;
            const radarLive = $('#chSetRadarLive', settingsPanel).checked;
            const radarNick = $('#chSetRadarNick', settingsPanel).value.trim();

            const labEnabled = $('#chSetLabEnabled', settingsPanel).checked;
            const labWeb = $('#chSetLabWeb', settingsPanel).checked;
            const labAuto = $('#chSetLabAuto', settingsPanel).checked;

            try {
                // Club
                localStorage.setItem('ch_set_skip_empty', String(skipEmpty));
                localStorage.setItem('ch_set_delay', String(delay));
                localStorage.setItem('ch_set_delay_after_refresh', String(delay));
                localStorage.setItem('ch_set_club_limit', String(clubLimit));
                // Radar
                localStorage.setItem('ch_set_radar_enabled', String(radarEnabled));
                localStorage.setItem('ch_set_radar_dim', String(radarDim));
                localStorage.setItem('ch_set_radar_auto', String(radarAuto));
                localStorage.setItem('ch_set_radar_live', String(radarLive));
                localStorage.setItem('ch_set_radar_nick', radarNick);
                // also write to Radar's own key so it works on reload
                localStorage.setItem('chd_settings_v2', JSON.stringify({ enabled: radarEnabled, dimStrength: radarDim, autoSyncMin: radarAuto, liveCapture: radarLive, nick: radarNick }));
                // Labyrinth
                localStorage.setItem('ch_set_lab_enabled', String(labEnabled));
                localStorage.setItem('ch_set_lab_web', String(labWeb));
                localStorage.setItem('ch_set_lab_auto', String(labAuto));
                // also write to Labyrinth's own key
                localStorage.setItem('chq_settings_v1', JSON.stringify({ enabled: labEnabled, webSearch: labWeb, autoClick: labAuto }));
                // Telegram
                localStorage.setItem('ch_set_tg_token', tgToken);
                localStorage.setItem('ch_set_tg_chat', tgChat);

                // Apply Radar settings live if module is loaded
                try { CH.features.duplicates?.reloadSettings?.(); } catch {}
                showToast('✅ Настройки сохранены', '#4ade80');
            } catch (e) { showToast('❌ Ошибка сохранения: ' + e.message, '#fb7185'); }
            settingsPanel.style.display = 'none';
        });

        // Кнопка синхронизации коллекции Radar
        $('#chSetRadarSync', settingsPanel)?.addEventListener('click', async () => {
            const btn = $('#chSetRadarSync', settingsPanel);
            const bar = $('#chSetRadarSyncBar', settingsPanel);
            const wrap = $('#chSetRadarSyncBarWrap', settingsPanel);
            const status = $('#chSetRadarSyncStatus', settingsPanel);
            if (!CH.features?.duplicates) {
                status.textContent = 'Радар не загружен';
                status.style.color = '#fb7185';
                return;
            }
            btn.disabled = true;
            btn.textContent = '⏳ Синхронизация…';
            status.textContent = '';
            wrap.style.display = 'block';
            bar.style.width = '0%';

            // Анимация полосы прогресса во время синхронизации
            let anim = null;
            const startAnim = () => {
                let p = 0;
                anim = setInterval(() => {
                    p += Math.random() * 12;
                    if (p > 85) p = 85;
                    bar.style.width = p + '%';
                }, 250);
            };
            const stopAnim = (final = 100) => {
                if (anim) { clearInterval(anim); anim = null; }
                bar.style.width = final + '%';
            };
            startAnim();

            try {
                await CH.features.duplicates.sync(true);
                stopAnim(100);
                status.textContent = 'Готово — индекс обновлён';
                status.style.color = '#4ade80';
                showToast('✅ Радар: коллекция синхронизирована', '#4ade80');
            } catch (e) {
                stopAnim(0);
                status.textContent = 'Ошибка: ' + (e?.message || e);
                status.style.color = '#fb7185';
                showToast('❌ Ошибка синхронизации радара', '#fb7185');
            } finally {
                setTimeout(() => { wrap.style.display = 'none'; bar.style.width = '0%'; }, 600);
                btn.disabled = false;
                btn.textContent = '🔄 Синхронизировать коллекцию';
            }
        });

        $('#chSettingsReset', settingsPanel)?.addEventListener('click', () => {
            $('#chSetSkipEmpty', settingsPanel).checked = false;
            $('#chSetDelay', settingsPanel).value = '0.2';
            $('#chSetClubLimit', settingsPanel).value = '800';
            $('#chSetRadarEnabled', settingsPanel).checked = true;
            $('#chSetRadarDim', settingsPanel).value = '80';
            $('#chSetRadarDimOut', settingsPanel).textContent = '80%';
            $('#chSetRadarAuto', settingsPanel).value = '180';
            $('#chSetRadarLive', settingsPanel).checked = true;
            $('#chSetRadarNick', settingsPanel).value = '';
            $('#chSetRadarSync', settingsPanel).textContent = '🔄 Синхронизировать коллекцию';
            $('#chSetRadarSyncStatus', settingsPanel).textContent = '';
            $('#chSetRadarSyncBarWrap', settingsPanel).style.display = 'none';
            $('#chSetRadarSyncBar', settingsPanel).style.width = '0%';
            $('#chSetLabEnabled', settingsPanel).checked = true;
            $('#chSetLabWeb', settingsPanel).checked = true;
            $('#chSetLabAuto', settingsPanel).checked = false;
            $('#chSetTgToken', settingsPanel).value = '';
            $('#chSetTgChat', settingsPanel).value = '';
            showToast('↺ Настройки сброшены', '#fbbf24');
        });
    };

    const loadSettingsIntoPanel = (panel) => {
        const g = (id, def) => { try { const v = localStorage.getItem(id); return v !== null ? v : def; } catch { return def; }; };
        const gb = (id, def) => { try { const v = localStorage.getItem(id); return v !== null ? v === 'true' : def; } catch { return def; }; };
        const gn = (id, def) => { try { const raw = localStorage.getItem(id); if (raw === null || raw === '') return def; const v = Number(raw); return Number.isFinite(v) ? v : def; } catch { return def; }; };

        $('#chSetSkipEmpty', panel).checked = gb('ch_set_skip_empty', false);
        $('#chSetDelay', panel).value = gn('ch_set_delay', 0.2);
        $('#chSetClubLimit', panel).value = gn('ch_set_club_limit', 800);

        $('#chSetRadarEnabled', panel).checked = gb('ch_set_radar_enabled', true);
        $('#chSetRadarDim', panel).value = gn('ch_set_radar_dim', 80);
        $('#chSetRadarDimOut', panel).textContent = gn('ch_set_radar_dim', 80) + '%';
        $('#chSetRadarAuto', panel).value = gn('ch_set_radar_auto', 180);
        $('#chSetRadarLive', panel).checked = gb('ch_set_radar_live', true);
        $('#chSetRadarNick', panel).value = g('ch_set_radar_nick', '');

        $('#chSetLabEnabled', panel).checked = gb('ch_set_lab_enabled', true);
        $('#chSetLabWeb', panel).checked = gb('ch_set_lab_web', true);
        $('#chSetLabAuto', panel).checked = gb('ch_set_lab_auto', false);

        $('#chSetTgToken', panel).value = g('ch_set_tg_token', '');
        $('#chSetTgChat', panel).value = g('ch_set_tg_chat', '');
    };

    const setupObserver = () => {
        const pending = new Set();
        let flushTimer = null, modalTimer = null;
        const process = (node) => {
            if (!node || node.nodeType !== 1) return;
            if (!isCardControl(node) && node.matches?.(CARDS) && !node.closest('.ch-glass-processed')) pending.add(node);
            node.querySelectorAll?.(CARDS).forEach(c => { if (!isCardControl(c) && !c.closest('.ch-glass-processed')) pending.add(c); });
        };
        const flush = () => {
            flushTimer = null;
            const batch = [...pending]; pending.clear();
            for (const el of batch) if (el.isConnected) renderCard(el);
        };
        new MutationObserver(muts => {
            let dirty = false;
            for (const m of muts) for (const n of m.addedNodes) { if (n.nodeType === 1) { process(n); dirty = true; } }
            if (dirty && !flushTimer) flushTimer = setTimeout(flush, 150);
            const modal = document.getElementById('trade-card-modal');
            if (modal && !modal.classList.contains('ch-sniper-processed') && !modalTimer) {
                modalTimer = setTimeout(() => { modalTimer = null; processTradeModal(); }, 300);
            }
        }).observe(document.body, { childList: true, subtree: true });
        document.querySelectorAll(CARDS).forEach(c => { learnSrc(c); if (!c.closest('.ch-glass-processed')) renderCard(c); });
    };

    setupDock();
    setupObserver();
    CH.onReady('cards', () => {
        document.querySelectorAll(CARDS).forEach(c => { learnSrc(c); if (!c.closest('.ch-glass-processed')) renderCard(c); });
    });
    if (document.getElementById('trade-card-modal')) setTimeout(processTradeModal, 1000);
};

const boot = () => {
    if (window.__CH) { startApp(window.__CH); return; }
    let n = 0;
    const iv = setInterval(() => {
        if (window.__CH) { clearInterval(iv); startApp(window.__CH); }
        else if (++n > 600) clearInterval(iv);
    }, 50);
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
})();

/* ================= [4/7] Radar.js ================= */
(() => {
'use strict';
if (window.top !== window.self) return;
if (window.__CH_DUP_RADAR__) return;
window.__CH_DUP_RADAR__ = true;

const LS_SET   = 'chd_settings_v2';
const LS_INDEX = 'chd_index_v1';
const LS_OPEN  = 'chd_dock_open_v1';

const DEF = { enabled: true, dimStrength: 80, autoSyncMin: 180, liveCapture: true, nick: '' };

const CARD_SEL = [
    '.anime-cards__item', '.trade__inventory-item', '.trade__main-item',
    '.card-pack__card', '.lootbox__card', '.labyrinth-card', '.labyrinth__item',
    '.labyrinth-card-item', '.accshop__item', '.accshop__card', '.accshop-card',
    '.shop-item', '.shop__item', '.deck__item', '.remelt__inventory-item',
    '.card-filter-list__card', '.history__body-item', '.trade__modal-card',
    '.modal-card', '.nix-dialog .card', '[data-card-id]', '.acc-card', '.acc__item'
].join(',');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const rnd = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

let settings = { ...DEF, ...load(LS_SET, {}) };
let owned = new Set();
let instMap = {};
let indexMeta = { ts: 0, nick: '', pages: 0 };
let indexVersion = 0;
let syncing = false, abort = null, syncTimer = null, scanTimer = null;

function load(k, d) { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : d; } catch { return d; } }
function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
function saveSet() { save(LS_SET, settings); }
function loadIndex() {
    const d = load(LS_INDEX, null);
    owned = new Set((d?.ids || []).map(String));
    indexMeta = { ts: d?.ts || 0, nick: d?.nick || '', pages: d?.pages || 0 };
    indexVersion++;
}
function saveIndex() {
    indexVersion++;
    save(LS_INDEX, { ids: [...owned], ts: indexMeta.ts, nick: indexMeta.nick, pages: indexMeta.pages });
}

function detectNick() {
    if (settings.nick.trim()) return settings.nick.trim();
    for (const s of ['.header__ava a[href*="/user/"]', '.header__group-menu a[href*="/user/"]']) {
        for (const a of $$(s)) {
            const m = (a.getAttribute('href') || '').match(/\/user\/([^\/?#]+)/);
            if (m && m[1] !== 'cards') return decodeURIComponent(m[1]);
        }
    }
    const q = new URLSearchParams(location.search).get('name');
    if (q) return q;
    const m = location.pathname.match(/\/user\/([^\/?#]+)/);
    if (m && m[1] !== 'cards') return decodeURIComponent(m[1]);
    return indexMeta.nick || '';
}
function onOwnCollection() {
    const my = detectNick().toLowerCase();
    const m = location.pathname.match(/\/user\/([^\/?#]+)\/cards/);
    if (m) return !my || decodeURIComponent(m[1]).toLowerCase() === my;
    if (location.pathname === '/user/cards/' && location.search.includes('name=')) {
        const n = new URLSearchParams(location.search).get('name') || '';
        return !my || n.toLowerCase() === my;
    }
    return false;
}

function onTradePage() {
    // v2.2.2: на странице обмена метка «у меня есть» бессмысленна — все карты в списке свои.
    // Только по pathname: класс .trade__inventory-item встречается и на чужих страницах коллекций.
    return /\/trade(\/|$)/.test(location.pathname);
}

function extractId(el) {
    if (!el || el.nodeType !== 1) return null;
    for (const a of ['data-canonical-id', 'data-card-id']) {
        const v = el.getAttribute?.(a);
        if (v && /^\d+$/.test(v.trim())) return v.trim();
    }
    const link = el.matches?.('a[href*="cards"]') ? el
        : (el.querySelector?.('a[href*="cards"]') || el.closest?.('a[href*="cards"]'));
    if (link) {
        const h = link.getAttribute('href') || '';
        const m = h.match(/\/cards\/(\d+)(?:\/|$|\?)/) || h.match(/[?&]id=(\d+)/);
        if (m) return m[1];
    }
    const d = el.getAttribute?.('data-id');
    if (d && /^\d+$/.test(d.trim())) return instMap[d.trim()] || d.trim();
    for (const a of ['data-owner-id', 'data-instance-id', 'data-item-id']) {
        const v = el.getAttribute?.(a);
        if (v && instMap[v]) return instMap[v];
    }
    return null;
}
function collectIds(root) {
    const out = [];
    const els = $$(CARD_SEL, root);
    if (root.matches?.(CARD_SEL)) els.unshift(root);
    for (const el of els) { const id = extractId(el); if (id) out.push(id); }
    return out;
}
function mergeExtensionData() {
    try {
        const data = JSON.parse(localStorage.getItem('animeCardsData') || '{}');
        const my = detectNick().toLowerCase();
        for (const key in data) {
            if (!Array.isArray(data[key])) continue;
            for (const c of data[key]) {
                if (!c.canonicalCardId) continue;
                if (c.itemInstanceId) instMap[String(c.itemInstanceId)] = String(c.canonicalCardId);
                if (!my || !c.ownerId || c.ownerId.toLowerCase() === my) owned.add(String(c.canonicalCardId));
            }
        }
        indexVersion++;
    } catch {}
}

function discoverPages(doc) {
    const map = new Map();
    $$('a[href]', doc).forEach(a => {
        const h = a.getAttribute('href') || '';
        if (!h.includes('/cards')) return;
        const m = h.match(/\/cards\/page\/(\d+)/) || h.match(/[?&]page=(\d+)/);
        if (!m) return;
        const n = parseInt(m[1], 10);
        if (n < 2) return;
        map.set(n, new URL(h, location.origin).href);
    });
    return [...map.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]);
}
async function probeCollection(nick, signal) {
    const candidates = [
        `${location.origin}/user/cards/?name=${encodeURIComponent(nick)}`,
        `${location.origin}/user/${encodeURIComponent(nick)}/cards/`,
        `${location.origin}/cards/?name=${encodeURIComponent(nick)}`
    ];
    let sawGuest = false;
    for (const url of candidates) {
        try {
            const resp = await window.__CH.net.request(url, { priority: 'low' });
            if (!resp.ok) continue;
            const html = await resp.text();
            const guest = /name=["']login_password["']/i.test(html) && !/action=logout|do=logout|\/logout/i.test(html);
            if (guest) { sawGuest = true; continue; }
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const ids = collectIds(doc);
            if (ids.length) return { url, doc, ids };
        } catch (e) { if (e.name === 'AbortError' || e.chStress) throw e; }
    }
    if (sawGuest) throw new Error('нужен вход в аккаунт');
    return null;
}
async function syncIndex(manual = false) {
    if (syncing) { if (manual && abort) abort.abort(); return; }
    const g = window.__CH?.netGuard;
    if (g?.isStressed?.()) {
        toast(`⚠️ Сервер под нагрузкой — пауза ещё ${Math.ceil(g.remaining() / 1000)}с`, 'warn');
        return;
    }
    const nick = detectNick();
    if (!nick) { toast('Впишите ник в поле «Ник аккаунта»', 'warn'); return; }
    syncing = true; abort = new AbortController();
    setSyncUI(true); setLog('Поиск страницы коллекции…');
    const fresh = new Set(); let pages = 0;
    try {
        const found = await probeCollection(nick, abort.signal);
        if (!found) throw new Error('коллекция не найдена. Откройте свою коллекцию и нажмите синк снова');
        let doc = found.doc, ids = found.ids, extra = discoverPages(doc), lastSig = '', page = 1, url = found.url;
        while (page <= 60 && !abort.signal.aborted) {
            setLog(`Страница ${page} · собрано ${fresh.size}`);
            if (page > 1) {
                const resp = await window.__CH.net.request(url, { priority: 'low' });
                if (!resp.ok) break;
                doc = new DOMParser().parseFromString(await resp.text(), 'text/html');
                ids = collectIds(doc);
                if (!ids.length) break;
                const sig = ids.join(',');
                if (sig === lastSig) break;
            }
            lastSig = ids.join(',');
            ids.forEach(id => fresh.add(id)); pages++;
            if (extra.length) url = extra.shift();
            else {
                const u = new URL(url);
                if (u.searchParams.has('name')) { u.searchParams.set('page', String(page + 1)); url = u.href; }
                else url = url.replace(/\/?$/, '/') + 'page/' + (page + 1) + '/';
            }
            page++;
            await sleep(rnd(1200, 1800));   // v2.3: было 550-900 мс — слишком частый обход
        }
        if (abort.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (!fresh.size) throw new Error('карты не найдены — проверьте ник');
        owned = fresh; indexMeta = { ts: Date.now(), nick, pages };
        mergeExtensionData(); saveIndex(); applyAll(); updateStats();
        setLog(`Индекс готов: ${owned.size} карт · ${pages} стр.`);
        toast(`✅ Коллекция: ${owned.size} карт (${pages} стр.)`, 'ok');
    } catch (e) {
        if (e.name === 'AbortError') { setLog('Синхронизация остановлена'); toast('Синхронизация остановлена', 'warn'); }
        else { setLog('Ошибка: ' + e.message); toast('Ошибка синхронизации: ' + e.message, 'err'); }
    } finally { syncing = false; abort = null; setSyncUI(false); }
}
function scheduleSync(delay = 5000) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { if (!syncing) syncIndex(false); }, delay);
}

const AWARD_RE = /card_for_watch|kodik_watched|reward|grant|gift|pack|lootbox|open|buy|purchase|labyrinth/i;
const TRADE_RE = /trade|exchange/i;
function addIds(ids, source) {
    let added = 0;
    for (let id of ids) { id = String(id); if (/^\d+$/.test(id) && !owned.has(id)) { owned.add(id); added++; } }
    if (added) {
        indexMeta.ts = Date.now(); saveIndex(); applyAll(); updateStats();
        setLog(`+${added} карт в индексе (${source})`);
        toast(`✨ Новых карт: ${added}`, 'ok');
    }
}
function handlePayload(url, text, method) {
    if (!settings.liveCapture) return;
    url = String(url || ''); method = String(method || 'GET').toUpperCase();
    let data; try { data = JSON.parse(text); } catch { return; }
    if (!data || typeof data !== 'object') return;
    if (TRADE_RE.test(url)) { if (method === 'POST') scheduleSync(4500); return; }
    if (method !== 'POST' || !AWARD_RE.test(url)) return;
    const found = [];
    const scan = c => {
        if (!c || typeof c !== 'object') return;
        const id = c.id ?? c.card_id ?? c.cardId;
        if (/^\d+$/.test(String(id)) && (c.name || c.rank || c.image || c.news_id)) found.push(String(id));
    };
    const pools = [data.cards, data.card, data.data?.cards, data.data?.card, data.result?.cards, data.result?.card];
    for (const p of pools) { if (Array.isArray(p)) p.forEach(scan); else scan(p); }
    if (found.length) addIds(found, 'награда');
    else if (/ok|success|card/i.test(text)) scheduleSync(6500);
}
function installHooks() {
    const of = window.fetch;
    if (typeof of === 'function' && !of.__chdHooked) {
        const hooked = function (resource, init) {
            const p = of.apply(this, arguments);
            let url = '', method = 'GET';
            try { url = typeof resource === 'string' ? resource : resource.url; method = init?.method || resource?.method || 'GET'; } catch {}
            if (!settings.liveCapture || !/card|reward|trade|pack|loot|shop|labyrinth|grant|gift/i.test(url)) return p;
            try { p.then(r => { if (!r || !r.ok || !r.body) return; r.clone().text().then(t => handlePayload(url, t, method)).catch(() => {}); }).catch(() => {}); } catch {}
            return p;
        };
        hooked.__chdHooked = true; window.fetch = hooked;
    }
    const XHR = window.XMLHttpRequest;
    if (XHR?.prototype && !XHR.prototype.__chdHooked) {
        const oOpen = XHR.prototype.open, oSend = XHR.prototype.send;
        XHR.prototype.open = function (m, url) { this.__chd = { m, url }; return oOpen.apply(this, arguments); };
        XHR.prototype.send = function () {
            this.addEventListener('loadend', () => {
                try { if (!this.responseType || this.responseType === 'text') handlePayload(this.__chd?.url, this.responseText || '', this.__chd?.m); } catch {}
            });
            return oSend.apply(this, arguments);
        };
        XHR.prototype.__chdHooked = true;
    }
}

function applyVars() {
    const d = settings.dimStrength / 100;
    document.documentElement.style.setProperty('--chd-dimval', String(1 - d));
    document.documentElement.style.setProperty('--chd-hatch', `repeating-linear-gradient(45deg, rgba(0,0,0,${d}) 0, rgba(0,0,0,${d}) 2px, transparent 2px, transparent 4px), repeating-linear-gradient(135deg, rgba(0,0,0,${d}) 0, rgba(0,0,0,${d}) 2px, transparent 2px, transparent 4px)`);
}
function decorate(el) {
    // v2.2.2: не затемняем нативные контролы (кнопки «Купить» несут data-card-id) и не метим карты на обмене
    if (el.matches?.('button, input, select, textarea, .accshop__buy-btn, .accshop__reroll-btn')) return;
    if (onTradePage()) return;
    const id = extractId(el); if (!id) return;
    const dim = settings.enabled && owned.has(id) && !onOwnCollection();
    const sig = `${indexVersion}|${id}|${dim ? 1 : 0}|${settings.dimStrength}`;
    if (el.dataset.chdSig === sig) return;
    el.dataset.chdSig = sig;
    el.classList.toggle('chd-owned-dim', dim);
}
function applyAll() {
    applyVars();
    const els = $$(CARD_SEL);
    const roots = els.filter(el => {
        if (!extractId(el)) return false;
        let p = el.parentElement;
        while (p) { if (p.matches?.(CARD_SEL) && extractId(p)) return false; p = p.parentElement; }
        return true;
    });
    for (const el of roots) decorate(el);
    updateTradeNote();
}
function queueScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => { scanTimer = null; applyAll(); }, 160);
}
function updateTradeNote() {
    const modal = $('#trade-card-modal');
    if (!modal) return;
    const boxes = modal.querySelectorAll('.trade__main > .trade__main-items');
    if (boxes.length < 2) return;
    const ids = [...boxes[0].querySelectorAll('a.trade__main-item')].map(a => extractId(a)).filter(Boolean);
    if (!ids.length) return;
    const dups = ids.filter(id => owned.has(id)).length;
    const controls = modal.querySelector('.trade__controls');
    if (!controls) return;
    let note = modal.querySelector('.chd-trade-note');
    if (!note) { note = document.createElement('div'); note.className = 'chd-trade-note'; controls.parentNode.insertBefore(note, controls); }
    note.className = 'chd-trade-note ' + (dups ? 'chd-note-warn' : 'chd-note-ok');
    note.textContent = dups ? `⚠️ Вам предлагают дублей: ${dups} из ${ids.length}` : `✨ Дублей нет — обмен пополнит коллекцию (${ids.length})`;
}

let passiveTimer = null;
function passiveIndex() {
    if (!onOwnCollection() || passiveTimer) return;
    passiveTimer = setTimeout(() => {
        passiveTimer = null;
        const ids = collectIds(document);
        let changed = false;
        ids.forEach(id => { if (!owned.has(id)) { owned.add(id); changed = true; } });
        if (changed) { indexMeta.ts = Date.now(); saveIndex(); applyAll(); }
    }, 1800);
}
function installEvents() {
    document.addEventListener('click', e => {
        const b = e.target.closest?.('button, .button, a');
        if (!b) return;
        const t = (b.textContent || '').toLowerCase();
        if (/обмен|принять|подтверд/.test(t) && b.closest('[class*="trade"], #trade-card-modal')) scheduleSync(4500);
        else if (/купить|обменять/.test(t) && b.closest('[class*="labyrinth"], [class*="shop"]')) scheduleSync(5000);
        else if (/открыть/.test(t) && b.closest('[class*="pack"], [class*="lootbox"]')) scheduleSync(7000);
    }, true);
    const start = () => {
        if (!document.body) return;
        let noteTimer = null;
        new MutationObserver(muts => {
            let need = false;
            for (const m of muts) for (const n of m.addedNodes) {
                if (n.nodeType !== 1) continue;
                if (n.matches?.(CARD_SEL) || n.querySelector?.(CARD_SEL)) { need = true; break; }
            }
            if (need) queueScan();
            if (need && !noteTimer) noteTimer = setTimeout(() => { noteTimer = null; updateTradeNote(); }, 250);
            passiveIndex();
        }).observe(document.body, { childList: true, subtree: true });
        applyAll(); passiveIndex();
    };
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
    // Реже (30с) — снижаем нагрузку на DOM
    setInterval(() => { if (!document.hidden) applyAll(); }, 30000);
}

function injectStyles() {
    if ($('#chd-styles')) return;
    const st = document.createElement('style');
    st.id = 'chd-styles';
    st.textContent = `
:root{--chd-dimval:.2;--chd-hatch:repeating-linear-gradient(45deg, rgba(0,0,0,0.8) 0, rgba(0,0,0,0.8) 2px, transparent 2px, transparent 4px), repeating-linear-gradient(135deg, rgba(0,0,0,0.8) 0, rgba(0,0,0,0.8) 2px, transparent 2px, transparent 4px);}
.ch-owned-badge{display:none!important;}
.chd-owned-dim{position:relative!important;opacity:1!important;transition:opacity .18s ease;}
.chd-owned-dim::before{content:'✓';position:absolute!important;top:6px!important;right:12px!important;color:transparent!important;-webkit-text-stroke:2px #ff4444!important;text-stroke:2px #ff4444!important;font-weight:900!important;font-size:16px!important;z-index:1001!important;pointer-events:none!important;line-height:1!important;text-shadow:none!important;}
.chd-owned-dim::after{content:'';position:absolute!important;inset:0!important;background:var(--chd-hatch), rgba(0,0,0,0.4)!important;background-repeat:repeat!important;background-blend-mode:multiply!important;border-radius:inherit!important;z-index:1000!important;pointer-events:none!important;transition:opacity .18s ease;}
.chd-owned-dim:hover::before{opacity:0!important;}
.chd-owned-dim:hover::after{opacity:0!important;}
.chd-trade-note{margin:8px 0;padding:8px 10px;border-radius:8px;font:600 12px/1.4 'Inter',sans-serif;text-align:center;}
.chd-note-warn{background:rgba(251,191,36,.12);border:1px solid rgba(251,191,36,.5);color:#fbbf24;}
.chd-note-ok{background:rgba(52,211,153,.12);border:1px solid rgba(52,211,153,.5);color:#34d399;}
#chBtnDuplicates{position:relative;}
#chdDockShell{position:fixed;right:66px;top:50%;z-index:99998;width:306px;max-height:88vh;
 display:flex;flex-direction:column;
 background:linear-gradient(165deg,rgba(13,19,41,.9) 0%,rgba(7,10,22,.92) 60%,rgba(10,16,32,.9) 100%);
 backdrop-filter:blur(16px) saturate(1.2);-webkit-backdrop-filter:blur(16px) saturate(1.2);
 border:1px solid rgba(0,229,255,.26);border-radius:16px;overflow:hidden;color:#e8edf7;
 font-family:'Inter',system-ui,sans-serif;box-shadow:0 24px 70px rgba(0,0,0,.65),0 0 38px rgba(0,229,255,.09);
 opacity:0;visibility:hidden;pointer-events:none;transform:translateY(-50%) translateX(18px) scale(.97);
 transition:opacity .26s cubic-bezier(.2,.9,.25,1),transform .26s cubic-bezier(.2,.9,.25,1),visibility .26s;}
#chdDockShell.chd-shell-open{opacity:1;visibility:visible;pointer-events:auto;transform:translateY(-50%) translateX(0) scale(1);}
.chd-shell-top{display:flex;align-items:center;gap:8px;padding:11px 12px;flex-shrink:0;
 background:linear-gradient(90deg,rgba(0,229,255,.13),rgba(139,92,246,.1),transparent);border-bottom:1px solid rgba(255,255,255,.08);}
.chd-shell-top b{flex:1;font-size:10px;font-weight:900;letter-spacing:1.3px;color:#7fe9ff;text-transform:uppercase;}
.chd-shell-close{width:22px;height:22px;border-radius:6px;cursor:pointer;line-height:1;font-size:13px;
 background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);color:#8b96b8;}
.chd-shell-close:hover{background:rgba(251,113,133,.18);border-color:rgba(251,113,133,.5);color:#fb7185;}
.chd-shell-hint{padding:7px 12px;font-size:9.5px;line-height:1.45;color:#8b96b8;flex-shrink:0;
 background:rgba(0,229,255,.05);border-bottom:1px solid rgba(255,255,255,.05);}
.chd-shell-hint b{color:#00e5ff;}
.chd-shell-body{flex:1;min-height:0;overflow-y:auto;padding:11px 12px 13px;
 scrollbar-width:thin;scrollbar-color:#00e5ff rgba(255,255,255,.05);}
.chd-shell-body::-webkit-scrollbar{width:7px;}
.chd-shell-body::-webkit-scrollbar-track{background:rgba(255,255,255,.04);border-radius:10px;}
.chd-shell-body::-webkit-scrollbar-thumb{background:linear-gradient(180deg,#00e5ff,#8b5cf6);border-radius:10px;}
.chd-shell-body::-webkit-scrollbar-thumb:hover{background:linear-gradient(180deg,#5eeaff,#a78bfa);}
.chd-stats{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-bottom:9px;}
.chd-stat{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:10px;padding:8px 5px;text-align:center;}
.chd-stat b{display:block;font-size:15px;font-weight:900;color:#fff;}
.chd-stat span{display:block;font-size:8px;color:#8b96b8;text-transform:uppercase;letter-spacing:.5px;margin-top:2px;}
.chd-warn{background:rgba(251,191,36,.11);border:1px solid rgba(251,191,36,.4);color:#fbbf24;border-radius:9px;
 padding:8px 9px;font-size:10px;line-height:1.45;margin-bottom:9px;}
.chd-prog{height:4px;border-radius:4px;background:rgba(255,255,255,.06);overflow:hidden;margin-bottom:6px;opacity:0;transition:.2s;}
.chd-prog.busy{opacity:1;}
.chd-prog i{display:block;height:100%;width:34%;background:linear-gradient(90deg,#00e5ff,#8b5cf6,#d946ef);}
.chd-prog.busy i{animation:chdSweep 1.1s ease-in-out infinite;}
@keyframes chdSweep{0%{transform:translateX(-100%)}100%{transform:translateX(320%)}}
.chd-log{font-size:9.5px;color:#8b96b8;min-height:13px;margin-bottom:9px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.chd-switch{display:flex;align-items:center;gap:8px;cursor:pointer;margin-bottom:8px;font-size:11px;color:#c3cbe0;}
.chd-switch input{display:none;}
.chd-switch i{width:32px;height:17px;border-radius:20px;background:rgba(255,255,255,.12);position:relative;transition:.2s;flex-shrink:0;}
.chd-switch i::after{content:'';position:absolute;top:2px;left:2px;width:13px;height:13px;border-radius:50%;background:#8b96b8;transition:.2s;}
.chd-switch input:checked+i{background:rgba(0,229,255,.35);box-shadow:0 0 10px rgba(0,229,255,.25);}
.chd-switch input:checked+i::after{left:17px;background:#00e5ff;box-shadow:0 0 8px #00e5ff;}
.chd-row{display:flex;align-items:center;gap:8px;margin-bottom:8px;}
.chd-row label{flex:1;font-size:11px;color:#c3cbe0;}
.chd-row output{font-size:10px;font-weight:800;color:#00e5ff;min-width:30px;text-align:right;}
.chd-row input[type="range"]{flex:1.3;accent-color:#00e5ff;height:4px;cursor:pointer;}
.chd-row input[type="text"]{background:#0a0f1e;border:1px solid rgba(255,255,255,.12);color:#e8edf7;border-radius:7px;
 padding:5px 7px;font-size:11px;font-family:inherit;outline:none;max-width:130px;}
.chd-row input[type="text"]:focus{border-color:#00e5ff;box-shadow:0 0 0 2px rgba(0,229,255,.15);}
.chd-actions{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-top:10px;}
.chd-btn{border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.05);color:#e8edf7;border-radius:9px;
 padding:8px 6px;font:700 11px 'Inter',sans-serif;cursor:pointer;transition:.16s;text-align:center;}
.chd-btn:hover{background:rgba(255,255,255,.12);transform:translateY(-1px);}
.chd-btn-primary{grid-column:1/-1;background:linear-gradient(90deg,rgba(0,229,255,.25),rgba(139,92,246,.25));
 border-color:rgba(0,229,255,.5);color:#bff6ff;}
.chd-btn-primary:hover{box-shadow:0 0 18px rgba(0,229,255,.25);}
.chd-btn-danger{grid-column:1/-1;border-color:rgba(251,113,133,.4);color:#fb7185;}
.chd-btn.busy{background:rgba(251,113,133,.15);border-color:#fb7185;color:#fb7185;}
.chd-foot{font-size:8.5px;color:#5d6884;text-align:center;margin-top:10px;line-height:1.45;}
#chd-toasts{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483001;display:flex;
 flex-direction:column;gap:8px;align-items:center;pointer-events:none;font-family:'Inter',sans-serif;}
.chd-toast{pointer-events:auto;display:flex;align-items:center;gap:10px;background:rgba(7,10,22,.96);
 border:1px solid rgba(255,255,255,.12);border-left:3px solid #00e5ff;color:#e8edf7;padding:9px 13px;border-radius:10px;
 font-size:12px;box-shadow:0 12px 34px rgba(0,0,0,.5);animation:chdTin .3s cubic-bezier(.2,.9,.3,1.3);max-width:min(430px,90vw);}
.chd-toast.ok{border-left-color:#34d399}.chd-toast.warn{border-left-color:#fbbf24}.chd-toast.err{border-left-color:#fb7185}
.chd-toast button{background:rgba(0,229,255,.15);border:1px solid rgba(0,229,255,.5);color:#00e5ff;border-radius:6px;
 padding:3px 8px;font-size:11px;font-weight:700;cursor:pointer;}
@keyframes chdTin{from{opacity:0;transform:translateY(14px) scale(.95)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion: reduce){
 .chd-owned-dim{transition:none!important;}
 #chdDockShell,.chd-btn,.chd-prog i{transition:none!important;animation:none!important;}
 .chd-toast{animation:none!important;}
}
.chd-btn:focus-visible,#chdDockShell button:focus-visible,.chd-switch input:focus-visible+i{outline:2px solid #00e5ff;outline-offset:2px;}
@media(max-width:768px){
 #chdDockShell{right:8px!important;left:8px;width:auto;top:auto;bottom:8px;max-height:60vh;transform:translateY(18px) scale(.98);}
 #chdDockShell.chd-shell-open{transform:translateY(0) scale(1);}
}
`;
    document.head.appendChild(st);
}

function panelHTML() {
    return `
<div class="chd-shell-top"><b>🧬 Дубли карт</b><button class="chd-shell-close" type="button" title="Закрыть">✕</button></div>
<div class="chd-shell-hint">Нажмите <b>🔄 Синхронизировать</b> — индекс соберётся сам. После этого имеющиеся у вас карты будут затемнены в трейдах, паках, лабиринте и чужих коллекциях.</div>
<div class="chd-shell-body">
 <div class="chd-stats">
  <div class="chd-stat"><b id="chd-stat-index">0</b><span>в индексе</span></div>
  <div class="chd-stat"><b id="chd-stat-time">—</b><span>синк</span></div>
 </div>
 <div id="chd-index-warn"></div>
 <div class="chd-prog" id="chd-prog"><i></i></div>
 <div class="chd-log" id="chd-log">Готов к работе</div>
 <label class="chd-switch"><input type="checkbox" id="chd-enabled"><i></i><span>Затемнять имеющиеся</span></label>
 <div class="chd-row"><label>Сила затемнения</label><input type="range" id="chd-strength" min="5" max="90" step="1"><output id="chd-strength-out"></output></div>
 <div class="chd-row"><label>Ник аккаунта</label><input type="text" id="chd-nick" placeholder="авто"></div>
 <div class="chd-row"><label>Автосинк, мин</label><input type="range" id="chd-auto" min="5" max="120" step="5"><output id="chd-auto-out"></output></div>
 <label class="chd-switch"><input type="checkbox" id="chd-live"><i></i><span>Live-перехват наград</span></label>
 <div class="chd-actions">
  <button class="chd-btn chd-btn-primary" id="chd-sync">🔄 Синхронизировать коллекцию</button>
  <button class="chd-btn" id="chd-export">⬇ Экспорт</button>
  <button class="chd-btn" id="chd-import">⬆ Импорт</button>
  <button class="chd-btn chd-btn-danger" id="chd-clear">🗑 Очистить индекс</button>
  <input type="file" id="chd-file" accept=".json" hidden>
 </div>
 <div class="chd-foot">При наведении карта возвращается к полной яркости.<br>Свою коллекцию скрипт не трогает.</div>
</div>`;
}

let shell = null, dockBtn = null, shellOpen = false;

function buildDockUI() {
    injectStyles();
    const dock = $('#chMasterDock');
    if (!dock || shell) return;

    shell = document.createElement('div');
    shell.id = 'chdDockShell';
    shell.innerHTML = panelHTML();
    document.body.appendChild(shell);
    shellOpen = localStorage.getItem(LS_OPEN) === '1';

    dockBtn = document.createElement('button');
    dockBtn.id = 'chBtnDuplicates';
    dockBtn.className = 'ch-dock-btn';
    dockBtn.innerHTML = '<i class="fas fa-eye-slash"></i>';
    dockBtn.title = 'Дубли: затемнение имеющихся карт';
    const trash = dock.querySelector('.ch-dock-btn[title*="кэш"]');
    if (trash) dock.insertBefore(dockBtn, trash); else dock.appendChild(dockBtn);
    dockBtn.addEventListener('click', () => setOpen(!shellOpen));
    $('.chd-shell-close', shell).addEventListener('click', () => setOpen(false));

    const set = (id, v) => { const e = $('#' + id, shell); if (e) e.type === 'checkbox' ? e.checked = !!v : e.value = v; };
    set('chd-enabled', settings.enabled); set('chd-strength', settings.dimStrength);
    set('chd-auto', settings.autoSyncMin); set('chd-live', settings.liveCapture); set('chd-nick', settings.nick);
    outs();

    const bind = (id, key, ev, fn) => $('#' + id, shell)?.addEventListener(ev, e => {
        settings[key] = fn ? fn(e.target) : e.target.value;
        saveSet(); applyAll(); updateStats(); outs();
    });
    bind('chd-enabled', 'enabled', 'change', t => t.checked);
    bind('chd-strength', 'dimStrength', 'input', t => +t.value);
    bind('chd-auto', 'autoSyncMin', 'input', t => +t.value);
    bind('chd-live', 'liveCapture', 'change', t => t.checked);
    $('#chd-nick', shell)?.addEventListener('change', e => { settings.nick = e.target.value.trim(); saveSet(); });

    $('#chd-sync', shell)?.addEventListener('click', () => syncIndex(true));
    $('#chd-export', shell)?.addEventListener('click', exportIndex);
    $('#chd-import', shell)?.addEventListener('click', () => $('#chd-file', shell)?.click());
    $('#chd-file', shell)?.addEventListener('change', importIndex);
    $('#chd-clear', shell)?.addEventListener('click', clearIndex);

    new MutationObserver(renderOpen).observe(dock, { attributes: true, attributeFilter: ['class'] });
    $('#chDockToggle')?.addEventListener('click', () => setTimeout(renderOpen, 0));
    renderOpen(); updateStats();
}
function setOpen(v) {
    shellOpen = !!v;
    try { localStorage.setItem(LS_OPEN, shellOpen ? '1' : '0'); } catch {}
    if (shellOpen && !$('#chMasterDock')?.classList.contains('ch-open')) $('#chDockToggle')?.click();
    renderOpen();
}
function renderOpen() {
    if (!shell) return;
    const dockOpen = !!$('#chMasterDock')?.classList.contains('ch-open');
    shell.classList.toggle('chd-shell-open', shellOpen && dockOpen);
    dockBtn?.classList.toggle('toggled', shellOpen);
    dockBtn?.classList.toggle('active', settings.enabled);
}
function outs() {
    const o = (id, v) => { const e = $('#' + id, shell); if (e) e.textContent = v; };
    o('chd-strength-out', settings.dimStrength + '%');
    o('chd-auto-out', settings.autoSyncMin + 'м');
}
function setSyncUI(on) {
    const b = $('#chd-sync', shell), p = $('#chd-prog', shell);
    if (b) { b.textContent = on ? '⏹ Остановить' : '🔄 Синхронизировать коллекцию'; b.classList.toggle('busy', on); }
    p?.classList.toggle('busy', on);
}
function setLog(t) { const e = $('#chd-log', shell); if (e) e.textContent = t; }
function fmtAgo(ts) {
    if (!ts) return '—';
    const m = Math.floor((Date.now() - ts) / 60000);
    if (m < 1) return 'сейчас';
    if (m < 60) return m + 'м';
    const h = Math.floor(m / 60);
    return h < 24 ? h + 'ч' : Math.floor(h / 24) + 'д';
}
function updateStats() {
    const si = $('#chd-stat-index', shell), st = $('#chd-stat-time', shell), w = $('#chd-index-warn', shell);
    if (si) si.textContent = owned.size;
    if (st) st.textContent = fmtAgo(indexMeta.ts);
    if (w) {
        w.textContent = '';
        if (!owned.size) {
            const d = document.createElement('div');
            d.className = 'chd-warn';
            d.textContent = 'Индекс пуст. Нажмите «Синхронизировать коллекцию» — иначе затемнение не будет работать.';
            w.appendChild(d);
        } else if (indexMeta.ts && settings.autoSyncMin > 0 && Date.now() - indexMeta.ts > settings.autoSyncMin * 2 * 60000) {
            // v2.2: предупреждение об устаревшем индексе
            const d = document.createElement('div');
            d.className = 'chd-warn';
            d.textContent = `Индекс устарел (обновлялся ${fmtAgo(indexMeta.ts)} назад). Автосинк скоро обновит его.`;
            w.appendChild(d);
        }
    }
    renderOpen();
}

function exportIndex() {
    const blob = new Blob([JSON.stringify({ version: 1, nick: indexMeta.nick || detectNick(), ts: indexMeta.ts, ids: [...owned] }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `chd-index-${(indexMeta.nick || 'collection').replace(/[^\w.-]/g, '_')}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click(); URL.revokeObjectURL(a.href);
    toast('Индекс экспортирован', 'ok');
}
function importIndex(e) {
    const f = e.target.files?.[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => {
        try {
            const data = JSON.parse(r.result);
            if (!Array.isArray(data.ids)) throw new Error('нет массива ids');
            owned = new Set(data.ids.map(String).filter(id => /^\d+$/.test(id)));
            indexMeta = { ts: Date.now(), nick: data.nick || detectNick(), pages: 0 };
            saveIndex(); applyAll(); updateStats();
            toast(`Импортировано: ${owned.size} карт`, 'ok');
        } catch (err) { toast('Ошибка импорта: ' + err.message, 'err'); }
        e.target.value = '';
    };
    r.readAsText(f);
}
function clearIndex() {
    if (!owned.size) return toast('Индекс уже пуст', 'warn');
    const backup = new Set(owned), meta = { ...indexMeta };
    owned.clear(); indexMeta = { ts: 0, nick: '', pages: 0 };
    saveIndex(); applyAll(); updateStats();
    toast(`Индекс очищен (${backup.size} карт)`, 'warn', { label: 'Вернуть', fn: () => { owned = backup; indexMeta = meta; saveIndex(); applyAll(); updateStats(); toast('Индекс восстановлен', 'ok'); } });
}

function toast(msg, type = 'ok', action = null) {
    if (!document.body) return;
    let wrap = $('#chd-toasts');
    if (!wrap) { wrap = document.createElement('div'); wrap.id = 'chd-toasts'; document.body.appendChild(wrap); }
    const t = document.createElement('div');
    t.className = 'chd-toast ' + type;
    const span = document.createElement('span'); span.textContent = msg; t.appendChild(span);
    if (action) {
        const b = document.createElement('button'); b.textContent = action.label;
        b.onclick = () => { action.fn(); t.remove(); };
        t.appendChild(b);
    }
    wrap.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateY(10px)'; setTimeout(() => t.remove(), 250); }, action ? 8000 : 4200);
}

loadIndex();
mergeExtensionData();
installHooks();

function boot() {
    installEvents();
    applyAll();
    let tries = 0;
    const iv = setInterval(() => {
        if ($('#chMasterDock')) { clearInterval(iv); buildDockUI(); }
        else if (++tries > 240) clearInterval(iv);
    }, 250);

    setTimeout(() => { if (!owned.size) syncIndex(false); }, rnd(3000, 20000));
    setInterval(() => {
        updateStats();
        if (settings.autoSyncMin > 0 && owned.size && Date.now() - indexMeta.ts > settings.autoSyncMin * 60000 && !syncing && !window.__CH?.netGuard?.isStressed?.() && window.__CH?.net?.isLeader?.() !== false) {
            // Случайный джиттер — чтобы несколько вкладок не синкались одновременно
            // v2.2: повторная проверка актуальности внутри callback — иначе накопление дублей синков при джиттере до 90с
            setTimeout(() => { if (!syncing && !window.__CH?.netGuard?.isStressed?.() && window.__CH?.net?.isLeader?.() !== false && owned.size && Date.now() - indexMeta.ts > settings.autoSyncMin * 60000) syncIndex(false); }, rnd(0, 90000));
        }
    }, 60000);
    setInterval(passiveIndex, 12000);
    // Ядро может ещё не загрузиться (document-start) — ждём регистрацию с таймаутом 30с
    const regDup = (n = 0) => {
        if (window.__CH?.register) {
            window.__CH.register('duplicates', {
    sync: () => syncIndex(true),
    isOwned: id => owned.has(String(id)),
    getCount: () => owned.size,
    reloadSettings: () => { settings = { ...DEF, ...load(LS_SET, {}) }; applyVars(); applyAll(); updateStats(); },
    getSettings: () => ({ ...settings }),
});
            return;
        }
        if (++n < 600) setTimeout(() => regDup(n), 50);
        else console.warn('[CH Duplicates] Ядро CH Core не найдено за 30с — API модуля не зарегистрирован');
    };
    regDup();
}
if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
})();

/* ================= [5/7] Enlightenment.js ================= */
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

/* ================= [6/7] Labyrinth.js ================= */
(() => {
'use strict';
if (window.top !== window.self && !/lm_engine=1/.test(location.search)) return;
if (window.__CH_QUIZ_HELPER__) return;
window.__CH_QUIZ_HELPER__ = true;

/* ═══════════ НАСТРОЙКИ / БАЗА ═══════════ */
const LS_DB       = 'chq_db_v1';
const LS_DB_BAK   = 'chq_db_v1_backup';
const LS_SET      = 'chq_settings_v1';
const LEGACY_KEYS = ['chq_db', 'quiz_db', 'quizdb', 'ch_quiz_db'];

const DEF = { enabled: true, webSearch: true, autoClick: false };
const CFG = {
    searchBudgetMs: 13000,   // v1.8: worst-case ~13с + детекция ~1.5с = ~14.5с < 20с SLA
    wave1Ms: 3500,
    wave2Ms: 5000,
    wave3Ms: 4000,
    cooldownMs: 20000,       // v1.8: кулдаун полного пайплайна (wave2/3)
    wave1MinGapMs: 2500,     // v1.8: мин. зазор между wave1-поисками
    guessMinScore: 0.25      // v1.8: порог best-effort ответа
};

/* ═══ Безопасные load / save / миграция ═══ */
function load(k, d) {
    try {
        const r = localStorage.getItem(k);
        if (!r) return d;
        const parsed = JSON.parse(r);
        if (parsed == null || typeof parsed !== 'object') return d;
        return parsed;
    } catch (e) {
        console.warn('[Quiz] load failed for', k, e?.message || e);
        return d;
    }
}

function save(k, v) {
    const json = JSON.stringify(v);
    if (k === LS_DB) {
        // Rolling backup: сохраняем предыдущее состояние ПЕРЕД перезаписью
        try {
            const prev = localStorage.getItem(LS_DB);
            if (prev && prev !== json) {
                try { localStorage.setItem(LS_DB_BAK, prev); } catch {}
            }
        } catch {}
    }
    try {
        localStorage.setItem(k, json);
        return true;
    } catch (e) {
        console.error('[Quiz] save failed:', e?.name || e);
        if (k === LS_DB) {
            // Освобождаем место и пробуем ещё раз
            try { localStorage.removeItem(LS_DB_BAK); } catch {}
            try {
                localStorage.setItem(k, json);
                return true;
            } catch (e2) {
                console.error('[Quiz] save retry failed:', e2?.name || e2);
                return false;
            }
        }
        return false;
    }
}

function saveSet() { save(LS_SET, settings); }

function saveDb() {
    const ok = save(LS_DB, db);
    gmMirrorSave(); // v1.8: зеркалируем в GM-хранилище (кросс-доменно)
    if (!ok) {
        // Отложенный вызов — setLog определён ниже, а db может обновиться до этого
        setTimeout(() => setLog('⚠️ Не удалось сохранить базу (переполнение?). Срочно сделайте экспорт!'), 0);
    }
    return ok;
}

function loadDb() {
    // 1. Основной ключ
    try {
        const raw = localStorage.getItem(LS_DB);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
        }
    } catch (e) {
        // Повреждён — сохраняем копию для ручного восстановления
        try {
            const raw = localStorage.getItem(LS_DB);
            if (raw) {
                const bk = LS_DB + '_corrupt_' + Date.now();
                localStorage.setItem(bk, raw);
                console.error('[Quiz] DB corrupted. Backup saved to', bk);
            }
        } catch {}
    }

    // 2. Rolling backup
    try {
        const rawB = localStorage.getItem(LS_DB_BAK);
        if (rawB) {
            const parsedB = JSON.parse(rawB);
            if (parsedB && typeof parsedB === 'object' && Object.keys(parsedB).length) {
                console.info('[Quiz] Auto-recovered from backup:', Object.keys(parsedB).length, 'entries');
                return parsedB;
            }
        }
    } catch {}

    // 3. Legacy-ключи (миграция со старых версий)
    for (const key of LEGACY_KEYS) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) continue;
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object' && Object.keys(parsed).length) {
                console.info('[Quiz] Migrated from legacy key:', key, '→', LS_DB, Object.keys(parsed).length, 'entries');
                return parsed;
            }
        } catch {}
    }

    return {};
}

let settings = { ...DEF, ...load(LS_SET, {}) };
// Переопределение из панели настроек Master UI (ключи ch_set_lab_*)
try {
    const v = localStorage.getItem('ch_set_lab_enabled'); if (v !== null) settings.enabled = v === 'true';
    const w = localStorage.getItem('ch_set_lab_web');     if (w !== null) settings.webSearch = w === 'true';
    const a = localStorage.getItem('ch_set_lab_auto');    if (a !== null) settings.autoClick = a === 'true';
} catch {}
{
    settings.enabled   = !!settings.enabled;
    settings.webSearch = !!settings.webSearch;
    settings.autoClick = !!settings.autoClick;
}

let db = loadDb();

/* v1.8: кросс-доменное зеркалирование базы через GM-хранилище (общее для всех доменов скрипта).
   localStorage per-origin → база на labyrinth.animesss.tv не видела ответов с animesss.tv. */
const GM_DB_KEY = 'chq_db_mirror_v1';
let gmMirrorTimer = null;
function gmMirrorSave() {
    if (typeof GM_setValue !== 'function') return;
    clearTimeout(gmMirrorTimer);
    gmMirrorTimer = setTimeout(() => {
        try { GM_setValue(GM_DB_KEY, JSON.stringify(db)); } catch (e) { console.warn('[Quiz] GM mirror save failed:', e?.message || e); }
    }, 800);
}
function gmMirrorLoad(cb) {
    if (typeof GM_getValue !== 'function') return cb(null);
    try {
        const raw = GM_getValue(GM_DB_KEY, null);
        if (!raw) return cb(null);
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        cb(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null);
    } catch (e) { cb(null); }
}
// слияние: сайт-подтверждения приоритетнее; поиск-ответы только если нет сайт-ответа
function mergeDb(primary, secondary) {
    if (!secondary) return false;
    let changed = false;
    for (const k in secondary) {
        const s = secondary[k];
        if (!s || !s.a) continue;
        const p = primary[k];
        if (!p) { primary[k] = s; changed = true; }
        else if (p.src !== 'site' && s.src === 'site') { primary[k] = s; changed = true; }
    }
    return changed;
}
gmMirrorLoad(mirrored => {
    if (mirrored && mergeDb(db, mirrored)) {
        saveDb(); updatePanel();
        setLog('База объединена с зеркалом других доменов (GM-хранилище)');
    }
});

let current = null;
let searchToken = 0;
/* v1.8: два кулдауна — wave1 почти всегда (зазор 2.5с), полный пайплайн (wave2/3) раз в 20с */
let lastWave1At = 0;
let lastWebSearchAt = 0;
const WEB_COOLDOWN_MS = CFG.cooldownMs;

const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-zа-яё0-9]+/gi, ' ').replace(/\s+/g, ' ').trim();
const dbCount = () => Object.keys(db).length;

function answersToList(answers) {
    if (Array.isArray(answers)) return answers.map((t, i) => ({ key: String(i), text: String(t) }));
    if (answers && typeof answers === 'object') return Object.keys(answers).sort((a, b) => (+a) - (+b)).map(k => ({ key: k, text: String(answers[k]) }));
    return [];
}
function matchOption(list, targetText) {
    const nt = norm(targetText);
    if (!nt) return null;
    for (const o of list) if (norm(o.text) === nt) return o;
    const st = coreTokens(targetText).join(' ');
    if (st) {
        for (const o of list) if (coreTokens(o.text).join(' ') === st) return o;
        for (const o of list) {
            const os = coreTokens(o.text).join(' ');
            if (os.length >= 6 && (os.includes(st) || st.includes(os))) return o;
        }
    }
    for (const o of list) {
        const no = norm(o.text);
        if (no.length >= 6 && (no.includes(nt) || nt.includes(no))) return o;
    }
    return null;
}

/* ═══════════ СЕТЬ ═══════════ */
function gmGet(url, timeout = 4000, headers = null) {
    return new Promise(resolve => {
        if (typeof GM_xmlhttpRequest !== 'function') return resolve(null);
        let done = false;
        const fin = v => { if (!done) { done = true; resolve(v); } };
        const t = setTimeout(() => fin(null), timeout);
        try {
            GM_xmlhttpRequest({
                method: 'GET', url, timeout, headers: headers || {},
                onload: r => { clearTimeout(t); fin(r && r.status >= 200 && r.status < 300 ? (r.responseText || '') : null); },
                onerror: () => { clearTimeout(t); fin(null); },
                ontimeout: () => { clearTimeout(t); fin(null); }
            });
        } catch (e) { clearTimeout(t); fin(null); }
    });
}
function gmPost(url, body, headers, timeout = 6000) {
    return new Promise(resolve => {
        if (typeof GM_xmlhttpRequest !== 'function') return resolve(null);
        let done = false;
        const fin = v => { if (!done) { done = true; resolve(v); } };
        const t = setTimeout(() => fin(null), timeout);
        try {
            GM_xmlhttpRequest({
                method: 'POST', url, timeout, headers: headers || {}, data: body,
                onload: r => { clearTimeout(t); fin(r && r.status >= 200 && r.status < 300 ? (r.responseText || '') : null); },
                onerror: () => { clearTimeout(t); fin(null); },
                ontimeout: () => { clearTimeout(t); fin(null); }
            });
        } catch (e) { clearTimeout(t); fin(null); }
    });
}
function stripHtml(html) {
    return String(html || '')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
        .replace(/&#?\w{2,6};/g, ' ');
}
/* ═══════════ ЯДРО ПОИСКА (без изменений) ═══════════ */
const STOP_RU = new Set(('и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая много разве три эту моя впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им более всегда конечно всю между это который которая которые является была'.split(' ')));
const STOP_EN = new Set(('the a an of in on and or to is are was were for with by at from as that this it its be been being has have had do does did not but if then than so such into over under about which who whom whose what when where why how'.split(' ')));
const GENERIC_RU = new Set(('автор авторство манга манги аниме фильм сериал персонаж персонажи герой героиня герои имя зовут называется название год году сколько какой какая какое стране страна студия режиссер режиссёр озвучивает озвучил озвучили сэйю сейю роль ролью часть части сезон сезоне серия эпизод эпизоде вышел вышло вышла выпущен выпущена создан создана создатель создал создала является стал стала стало главный главная главный'.split(' ')));
const RU_SUFFIX = ['иями', 'ями', 'ами', 'ов', 'ев', 'ей', 'ой', 'ый', 'ий', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ом', 'ем', 'ах', 'ях', 'ам', 'ям', 'а', 'я', 'ы', 'и', 'у', 'ю', 'ь', 'й']
    .sort((a, b) => b.length - a.length);

function coreNorm(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function punctNorm(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}
function stemWord(w) {
    if (!w) return '';
    if (/^[0-9]+$/.test(w)) return w;
    if (/^[a-z]+$/.test(w)) return w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
    for (const suf of RU_SUFFIX) if (w.length - suf.length >= 2 && w.endsWith(suf)) return w.slice(0, -suf.length);
    return w;
}
function coreTokens(text) {
    const out = [];
    for (const w of coreNorm(text).split(' ')) if (w) out.push(stemWord(w));
    return out;
}
for (const set of [STOP_RU, STOP_EN, GENERIC_RU]) for (const w of [...set]) set.add(stemWord(w));

function splitSentences(text) {
    return String(text || '').split(/[.!?…]+\s+|\n+/).map(s => s.trim()).filter(s => s.length >= 12);
}
function makeDoc(text, weight, kind) {
    const stems = coreTokens(text);
    const counts = new Map();
    for (const s of stems) counts.set(s, (counts.get(s) || 0) + 1);
    return { text: String(text || ''), weight, kind, stems, counts };
}
function phraseAt(stems, i, needle) {
    for (let j = 0; j < needle.length; j++) if (stems[i + j] !== needle[j]) return false;
    return true;
}
function phraseCount(stems, needle) {
    if (!needle.length || stems.length < needle.length) return 0;
    let n = 0;
    for (let i = 0; i + needle.length <= stems.length; i++) if (phraseAt(stems, i, needle)) n++;
    return n;
}
function proximityScore(stems, needle, anchors) {
    if (!anchors.size || !needle.length || stems.length < needle.length) return 0;
    let best = Infinity;
    for (let i = 0; i + needle.length <= stems.length; i++) {
        if (!phraseAt(stems, i, needle)) continue;
        for (let j = 0; j < stems.length; j++) if (anchors.has(stems[j])) best = Math.min(best, Math.abs(j - i));
    }
    return best === Infinity ? 0 : Math.max(0, 1 - best / 24);
}
function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function answerPatterns(optionText) {
    const o = coreNorm(optionText);
    if (!o) return null;
    const e = escapeRe(o);
    const edge = '[^a-zа-я0-9]';
    return {
        before: new RegExp(`(^|${edge})${e}\\s*[-—–:]`),
        after:  new RegExp(`[-—–:]\\s*${e}($|${edge})`),
        quoted: new RegExp(`[«"„]${e}[»"”]`)
    };
}
function patternScore(pats, text) {
    if (!pats) return 0;
    const n = punctNorm(text);
    let b = 0;
    if (pats.before.test(n)) b += 0.4;
    if (pats.after.test(n))  b += 1;
    if (pats.quoted.test(n)) b += 0.5;
    return b;
}
function scoreDocs(docs, options, question) {
    const qTokens = coreTokens(question);
    const nouns = qTokens.filter(t => t.length > 2 && !STOP_RU.has(t) && !STOP_EN.has(t));
    const entities = new Set(nouns.filter(t => !GENERIC_RU.has(t)));
    const anchors = entities.size ? entities : new Set(nouns);

    const rows = [];
    for (const o of options) {
        const needle = coreTokens(o.text);
        if (!needle.length) { rows.push({ text: o.text, score: 0, df: 0, near: 0 }); continue; }
        const pats = answerPatterns(o.text);
        const multi = needle.length > 1;
        let total = 0, df = 0, near = 0;
        for (const d of docs) {
            const occ = multi ? phraseCount(d.stems, needle) : (d.counts.get(needle[0]) || 0);
            if (!occ) continue;
            df++;
            let local = Math.min(occ, 3) * 0.45;
            if (multi) local += 0.5;
            if (d.kind === 'title') local += 0.9;
            else if (d.kind === 'api') local += 0.55;
            const prox = proximityScore(d.stems, needle, anchors);
            near = Math.max(near, prox);
            local += prox * 1.1;
            local += patternScore(pats, d.text) * 0.45;
            total += local * d.weight;
        }
        rows.push({ text: o.text, score: total, df, near });
    }
    rows.sort((a, b) => (b.score - a.score) || (b.df - a.df));
    const best = rows[0], second = rows[1];
    const enough = !!(best && best.score >= 0.55);
    const margin = !!(best && (!second || best.score - second.score >= Math.max(0.3, best.score * 0.2)));
    const spread = !!(best && second && best.df >= second.df + 2 && best.score > second.score);
    const confident = enough && (margin || spread);
    const confidence = best && best.score > 0 ? best.score / (best.score + (second ? second.score : 0)) : 0;
    return { best: confident ? best : null, scores: rows, empty: docs.length === 0, confidence };
}

/* ═══════════ ВОЛНЫ ПОИСКА (без изменений) ═══════════ */
function htmlDocs(html, weight) {
    if (!html) return [];
    const out = [];
    const m = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(html);
    if (m) out.push(makeDoc(stripHtml(m[1]), 1.5 * weight, 'title'));
    for (const s of splitSentences(stripHtml(html)).slice(0, 240)) out.push(makeDoc(s, 0.5 * weight, 'body'));
    return out;
}
function wikiDocs(raw, weight) {
    try {
        const j = JSON.parse(raw);
        return (j?.query?.search || []).map(r => makeDoc((r.title || '') + '. ' + stripHtml(r.snippet || ''), 1.05 * weight, 'api'));
    } catch { return []; }
}
// v1.8: запрос по ядру сущности — убираем вопросительные слова и generic-лексику,
// ищем само имя/термин. Резкий рост точности на «Кто такой X?» → «X».
const Q_WORDS = new Set(('кто что какой какая какое какие сколько когда где почему зачем можно ли уже ещё еще если как этот эта этом эти такой такая такие таковой те каком коим'.split(' ')));
const ANIME_GENERIC = new Set(('аниме персонаж герой героиня имя зовут называется название студия режиссер режиссёр озвучка озвучивает сейю сэйю роль ролью часть сезон серии серий манга ранобэ фильм сериал год году'.split(' ')));
function entityQuery(question) {
    const words = coreNorm(question).split(' ').filter(w => w && !Q_WORDS.has(w) && !ANIME_GENERIC.has(w) && !GENERIC_RU.has(w) && w.length > 2);
    const core = words.join(' ').trim();
    return core.length >= 3 ? core : coreNorm(question);
}

async function wave1(q, ms) {
    // v1.9: было 5 параллельных источников (вкл. en.wikipedia) — сокращено до 4.
    // Внешние API не бьют по animesss, но лишний параллелизм даёт лишние таймауты и шум.
    const [a, b, c, d] = await Promise.all([
        gmGet('https://lite.duckduckgo.com/lite/?q=' + q, ms),
        gmGet('https://html.duckduckgo.com/html/?q=' + q, ms),
        gmGet('https://www.mojeek.com/search?q=' + q, ms),
        gmGet('https://ru.wikipedia.org/w/api.php?action=query&list=search&srlimit=5&format=json&origin=*&srsearch=' + q, ms)
    ]);
    return [...htmlDocs(a, 1), ...htmlDocs(b, 1), ...htmlDocs(c, 1), ...wikiDocs(d, 1)];
}
async function wave2(qRaw, ms) {
    const q = encodeURIComponent(qRaw);
    const anilistQ = JSON.stringify({
        query: 'query($s:String){Page(perPage:5){media(search:$s,type:ANIME){title{romaji english native} description(asHtml:false)} characters(search:$s,perPage:5){name{full native}}}}',
        variables: { s: qRaw }
    });
    const [jikanA, jikanC, anilist, shikiA, shikiC, wikidata, bing, ecosia] = await Promise.all([
        gmGet('https://api.jikan.moe/v4/anime?q=' + q + '&limit=5', ms),
        gmGet('https://api.jikan.moe/v4/characters?q=' + q + '&limit=5', ms),
        gmPost('https://graphql.anilist.co', anilistQ, { 'Content-Type': 'application/json', 'Accept': 'application/json' }, ms),
        gmGet('https://shikimori.one/api/animes?search=' + q + '&limit=5', ms, { 'User-Agent': 'CHQuizHelper/1.5 userscript', 'Accept': 'application/json' }),
        gmGet('https://shikimori.one/api/characters?search=' + q + '&limit=5', ms, { 'User-Agent': 'CHQuizHelper/1.5 userscript', 'Accept': 'application/json' }),
        gmGet('https://www.wikidata.org/w/api.php?action=query&list=search&srlimit=5&format=json&origin=*&srsearch=' + q, ms),
        gmGet('https://www.bing.com/search?q=' + q, ms),
        gmGet('https://www.ecosia.org/search?q=' + q, ms)
    ]);
    const docs = [];
    try {
        const ja = JSON.parse(jikanA || 'null');
        for (const x of (ja?.data || [])) docs.push(makeDoc(((x.titles || []).map(t => t.title).join(' ') + ' ' + (x.synopsis || '')), 1.3, 'api'));
        const jc = JSON.parse(jikanC || 'null');
        for (const x of (jc?.data || [])) docs.push(makeDoc((x.name || '') + ' ' + (x.nicknames || []).join(' '), 1.3, 'api'));
    } catch {}
    try {
        const al = JSON.parse(anilist || 'null');
        const page = al?.data?.Page || {};
        for (const m of (page.media || [])) docs.push(makeDoc([m.title?.romaji, m.title?.english, m.title?.native, stripHtml(m.description || '')].join(' '), 1.3, 'api'));
        for (const c of (page.characters || [])) docs.push(makeDoc([c.name?.full, c.name?.native].join(' '), 1.3, 'api'));
    } catch {}
    try {
        const sa = JSON.parse(shikiA || 'null');
        if (Array.isArray(sa)) for (const x of sa) docs.push(makeDoc([x.name, x.russian, x.english].join(' '), 1.1, 'api'));
        const sc = JSON.parse(shikiC || 'null');
        if (Array.isArray(sc)) for (const x of sc) docs.push(makeDoc([x.name, x.russian].join(' '), 1.1, 'api'));
    } catch {}
    docs.push(...wikiDocs(wikidata, 1));
    docs.push(...htmlDocs(bing, 1), ...htmlDocs(ecosia, 1));
    return docs;
}
async function wave3(qRaw, ms) {
    const v1 = encodeURIComponent(qRaw + ' ответ');
    const v2 = encodeURIComponent(qRaw + ' это');
    const v3 = encodeURIComponent(qRaw + ' аниме');
    const [a, b, c] = await Promise.all([
        gmGet('https://lite.duckduckgo.com/lite/?q=' + v1, ms),
        gmGet('https://www.mojeek.com/search?q=' + v2, ms),
        gmGet('https://www.bing.com/search?q=' + v3, ms)
    ]);
    return [...htmlDocs(a, 1), ...htmlDocs(b, 1), ...htmlDocs(c, 1)];
}
async function searchOnline(question, options, onWave, fastOnly = false) {
    const deadline = Date.now() + CFG.searchBudgetMs;
    const rem = () => Math.max(1200, deadline - Date.now());
    const docs = [];
    const seen = new Set();
    const push = list => {
        for (const d of list) {
            if (docs.length >= 900) return;
            const key = coreNorm(d.text);
            if (seen.has(key)) continue;
            seen.add(key);
            docs.push(d);
        }
    };
    onWave('волна 1/3');
    // v1.8: wave1 ищет по ядру сущности (точнее), wave2/3 — по полному вопросу
    push(await wave1(encodeURIComponent(entityQuery(question)), Math.min(CFG.wave1Ms, rem())));
    let res = scoreDocs(docs, options, question);
    if (res.best) return { ...res, wave: 1 };
    if (fastOnly || Date.now() >= deadline) return { ...bestEffort(res, options), wave: 1, expired: !res.best && !fastOnly };
    onWave('волна 2/3');
    push(await wave2(question, Math.min(CFG.wave2Ms, rem())));
    res = scoreDocs(docs, options, question);
    if (res.best) return { ...res, wave: 2 };
    if (Date.now() >= deadline) return { ...bestEffort(res, options), wave: 2, expired: true };
    onWave('волна 3/3');
    push(await wave3(question, Math.min(CFG.wave3Ms, rem())));
    res = scoreDocs(docs, options, question);
    return bestEffort(res, options);
}

// v1.8: best-effort — если уверенного ответа нет, но есть кандидат выше порога,
// показываем его как «предположение» (оранжевый баннер, без авто-клика и без записи в базу).
function bestEffort(res, options) {
    if (res.best) return res;
    const top = res.scores[0];
    if (top && top.score >= CFG.guessMinScore) {
        const opt = options.find(o => norm(o.text) === norm(top.text)) || { text: top.text, key: top.text };
        return { ...res, best: opt, guess: true };
    }
    return res;
}

/* ═══════════ UI ВИКТОРИНЫ ═══════════ */
if (typeof window !== 'undefined' && window.__CHQ_TEST__) {
    window.__CHQ_TEST__.api = { scoreDocs, searchOnline, wave1, wave2, wave3, makeDoc, coreTokens, matchOption, entityQuery, bestEffort, mergeDb, norm, answersToList, CFG };
}
function quizBox() { return document.getElementById('labyrinthQuiz'); }
function clearQuizUi() {
    document.querySelectorAll('.chq-correct, .chq-dim').forEach(el => el.classList.remove('chq-correct', 'chq-dim'));
    document.querySelectorAll('.chq-banner').forEach(el => el.remove());
}
function buttons() { return [...document.querySelectorAll('#labyrinthQuiz .labyrinth__quiz-btn')]; }
function escapeHtml(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function highlight(option, source, confirms) {
    const box = quizBox();
    if (!box) return false;
    clearQuizUi();
    const btns = buttons();
    const nt = norm(option.text);
    let target = null;
    for (const b of btns) if (norm(b.textContent) === nt) { target = b; break; }
    if (!target) for (const b of btns) { const nb = norm(b.textContent); if (nb.length >= 6 && (nb.includes(nt) || nt.includes(nb))) { target = b; break; } }
    if (!target) return false;
    target.classList.add('chq-correct');
    btns.forEach(b => { if (b !== target) b.classList.add('chq-dim'); });
    const src = source === 'site' ? `база · подтверждено ${confirms || 1}×`
        : source === 'dbsearch' ? 'база · найдено поиском'
        : source === 'guess' ? 'предположение · не уверен'
        : 'поиск в интернете';
    const banner = document.createElement('div');
    banner.className = 'chq-banner' + (source === 'site' || source === 'dbsearch' ? '' : ' chq-banner-web') + (source === 'guess' ? ' chq-banner-guess' : '');
    banner.innerHTML = `<b>💡 Ответ:</b> <span>${escapeHtml(option.text)}</span><em>${src}</em>`;
    box.insertBefore(banner, box.firstChild);
    if (settings.autoClick && source === 'site') {
        setTimeout(() => { if (target.isConnected) target.click(); }, 350);
    }
    return true;
}

function remember(key, qText, answerText, src, conf) {
    const prev = db[key];
    if (prev && prev.src === 'site' && src === 'search') return;
    // v1.8 feedback: сайт сообщил правильный ответ — если поиск ошибался ≥2 раз,
    // помечаем запись ненадёжной (dead), чтобы не показывать заведомо неверный ответ
    if (src === 'site' && prev && prev.src === 'search' && prev.a !== answerText) {
        prev.wrong = (prev.wrong || 0) + 1;
        if (prev.wrong >= 2) prev.dead = true;
    }
    db[key] = {
        q: qText, a: answerText, src,
        conf: conf == null ? (prev && prev.a === answerText ? prev.conf : undefined) : Math.round(conf * 100) / 100,
        hits: prev && prev.a === answerText ? (prev.hits || 1) + 1 : 1,
        updated: Date.now()
    };
    if (db[key].conf == null) delete db[key].conf;
    saveDb();
    updatePanel();
}

function onQuiz(quiz) {
    if (!settings.enabled) return;
    const list = answersToList(quiz?.answers);
    const qText = String(quiz?.text || quiz?.question || '').trim();
    if (!list.length || !qText) return;
    const key = norm(qText);
    current = { key, q: qText, list };
    clearQuizUi();
    setLog('Вопрос: ' + qText.slice(0, 60));
    const hit = db[key] && !db[key].dead ? db[key] : null; // v1.8: мёртвые записи не показываем
    if (hit) {
        const opt = matchOption(list, hit.a);
        if (opt) {
            highlight(opt, hit.src === 'site' ? 'site' : 'dbsearch', hit.hits);
            setLog(`База (${hit.src === 'site' ? 'сайт' : 'поиск'}): ${hit.a}`);
            return;
        }
    }
    if (!settings.webSearch) { setLog('Новый вопрос — поиск выключен'); return; }
    const nowMs = Date.now();
    const sinceW1 = nowMs - lastWave1At;
    const sinceFull = nowMs - lastWebSearchAt;
    if (sinceW1 < CFG.wave1MinGapMs) {
        setLog(`Кулдаун wave1: ${Math.ceil((CFG.wave1MinGapMs - sinceW1) / 1000)}с`);
        return;
    }
    const fastOnly = sinceFull < WEB_COOLDOWN_MS; // внутри 20с-окна — только быстрая wave1
    lastWave1At = nowMs;
    if (!fastOnly) lastWebSearchAt = nowMs;
    const token = ++searchToken;
    searchOnline(qText, list, w => setLog('🔎 ' + w + '…'), fastOnly).then(res => {
        if (token !== searchToken) return;
        const top = res.scores.slice(0, 2).map(s => `«${s.text.slice(0, 22)}» ${s.score.toFixed(2)}/df${s.df}`).join(', ');
        const stillOpen = current && current.key === key;
        if (!res.best) {
            setLog(res.empty ? 'Поиск: источники не ответили' : `Поиск (${res.wave} волн): нет уверенного ответа (${top || 'пусто'})`);
            return;
        }
        const opt = matchOption(list, res.best.text) || res.best;
        const conf = Math.round(res.confidence * 100);
        if (res.guess) {
            // v1.8: предположение — показываем, но НЕ запоминаем (сайт сам сообщит правильный ответ)
            if (stillOpen) {
                if (highlight(opt, 'guess')) setLog(`⚠️ Предположение (волна ${res.wave}, ${conf}%): ${opt.text} · ${top}`);
                else setLog(`Поиск: кандидат «${opt.text}», но кнопка не найдена · ${top}`);
            }
            return;
        }
        if (stillOpen) {
            remember(key, qText, opt.text, 'search', res.confidence);
            if (highlight(opt, 'search')) setLog(`Поиск (волна ${res.wave}, ${conf}%): ${opt.text} · ${top}`);
            else setLog(`Поиск нашёл «${opt.text}», но кнопка не найдена · ${top}`);
        } else {
            remember(key, qText, opt.text, 'search', res.confidence);
            setLog(`Поиск доучил базу постфактум: ${opt.text}`);
        }
    }).catch(e => {
        if (token !== searchToken) return;
        setLog('Поиск: ошибка — ' + (e?.message || e));
    });
}

function onResult(resp) {
    if (!current) return;
    const opt = current.list.find(o => o.key === String(resp.correct_answer));
    if (opt) {
        remember(current.key, current.q, opt.text, 'site');
        setLog(`✅ Запомнено: ${opt.text}`);
    }
    setTimeout(clearQuizUi, 1200);
    current = null;
}

function handleGameJson(json) {
    if (!json || typeof json !== 'object') return;
    chqHookSeen = true; // v1.7: хук работает — частоту fallback-поллинга можно снизить
    if (json.event === 'quiz_result' && json.correct_answer != null) { onResult(json); return; }
    if (json.quiz && json.quiz.answers && json.event !== 'quiz_result') {
        onQuiz({ id: json.quiz.id, text: json.text || json.quiz.text || json.quiz.question, answers: json.quiz.answers });
    }
}
let lastSeenFallback = '';
let chqHookSeen = false;   // v1.7: хуки XHR/fetch уже доставили quiz — поллинг можно замедлить
let chqIdlePolls = 0;      // v1.7: счётчик idle-поллингов (cap)
function installHooks() {
    const XHR = window.XMLHttpRequest;
    if (XHR?.prototype && !XHR.prototype.__chqHooked) {
        const oOpen = XHR.prototype.open, oSend = XHR.prototype.send;
        XHR.prototype.open = function (m, url) { this.__chqUrl = String(url || ''); return oOpen.apply(this, arguments); };
        XHR.prototype.send = function (body) {
            if (this.__chqUrl.includes('animesss_game') || this.__chqUrl.includes('mod=notifications')) {
                this.addEventListener('load', function () {
                    try { handleGameJson(JSON.parse(this.responseText)); } catch {}
                });
            }
            return oSend.apply(this, arguments);
        };
        XHR.prototype.__chqHooked = true;
    }
    const of = window.fetch;
    if (typeof of === 'function' && !of.__chqHooked) {
        const hooked = function (resource, init) {
            let url = '';
            try { url = typeof resource === 'string' ? resource : resource.url; } catch {}
            const p = of.apply(this, arguments);
            if (url.includes('animesss_game')) {
                p.then(r => { r.clone().text().then(t => { try { handleGameJson(JSON.parse(t)); } catch {} }).catch(() => {}); }).catch(() => {});
            }
            return p;
        };
        hooked.__chqHooked = true;
        window.fetch = hooked;
    }
    // v1.7: адаптивный fallback-поллинг вместо вечного setInterval 1500мс.
    // Частота: 1.5с пока хуки молчат; 5с после первого .quiz через хуки; 15с после ~10 мин idle (cap).
    const pollFallback = () => {
        const q = window.labyrinthData?.quiz;
        if (q && q.answers && !current) {
            const key = norm(q.text || q.question || '');
            if (key && key !== lastSeenFallback) { lastSeenFallback = key; onQuiz(q); }
        } else if (!chqHookSeen) {
            chqIdlePolls++;
        }
        // v1.8: cap 4с вместо 15с — SLA 20с не позволяет долгих пауз fallback-поллинга
        const delay = chqHookSeen ? 3000 : (chqIdlePolls > 400 ? 4000 : 1500);
        setTimeout(pollFallback, delay);
    };
    setTimeout(pollFallback, 1500);
}

/* ═══════════ ПАНЕЛЬ ═══════════ */
function injectStyles() {
    if (document.getElementById('chq-styles')) return;
    const st = document.createElement('style');
    st.id = 'chq-styles';
    st.textContent = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
#labyrinthQuiz .labyrinth__quiz-btn.chq-correct{
  outline:2px solid #34d399 !important; outline-offset:2px;
  box-shadow:0 0 0 4px rgba(52,211,153,.14), 0 10px 28px -8px rgba(52,211,153,.5) !important;
  position:relative;
}
#labyrinthQuiz .labyrinth__quiz-btn.chq-correct::after{
  content:'✓'; position:absolute; top:-9px; right:-7px; width:20px; height:20px; border-radius:50%;
  background:#34d399; color:#04140d; font:800 12px/20px 'Inter',system-ui,sans-serif; text-align:center;
  box-shadow:0 2px 10px rgba(52,211,153,.55);
}
#labyrinthQuiz .labyrinth__quiz-btn.chq-dim{ opacity:.4; filter:grayscale(.35); transition:opacity .18s ease, filter .18s ease; }
#labyrinthQuiz .labyrinth__quiz-btn.chq-dim:hover{ opacity:1; filter:none; }
.chq-banner{
  display:flex; align-items:center; gap:8px; flex-wrap:wrap;
  margin:0 0 10px; padding:10px 12px; border-radius:12px;
  background:#101418; border:1px solid rgba(52,211,153,.25); border-left:3px solid #34d399;
  color:#d6f5e8; font:600 12.5px/1.4 'Inter',system-ui,sans-serif;
  box-shadow:0 12px 28px -12px rgba(0,0,0,.85);
  animation:chqIn .22s ease-out;
}
.chq-banner span{ color:#5eead4; font-weight:700; }
.chq-banner em{ margin-left:auto; font-style:normal; font-size:9.5px; font-weight:600; color:#7d8b9c; text-transform:uppercase; letter-spacing:.7px; }
.chq-banner-web{ border-color:rgba(251,191,36,.22); border-left-color:#fbbf24; background:#14120c; color:#f7e8c6; box-shadow:0 12px 28px -12px rgba(0,0,0,.85); }
.chq-banner-web span{ color:#fcd34d; }
.chq-banner-web em{ color:#a89368; }
.chq-banner-guess{ border-color:rgba(251,146,60,.3); border-left-color:#fb923c; background:#171008; color:#fde8d7; }
.chq-banner-guess span{ color:#fdba74; }
.chq-banner-guess em{ margin-left:auto; font-style:normal; font-size:9.5px; font-weight:600; color:#b08a6a; text-transform:uppercase; letter-spacing:.7px; }
@keyframes chqIn{from{opacity:0;transform:translateY(-6px) scale(.985)}to{opacity:1;transform:none}}
#chq-panel{
  position:fixed; left:16px; bottom:16px; z-index:99997; width:280px;
  color:#e6edf6; font-family:'Inter',system-ui,-apple-system,'Segoe UI',sans-serif;
  background:linear-gradient(165deg,rgba(13,19,41,.92) 0%,rgba(7,10,22,.95) 100%);
  border:1px solid rgba(0,229,255,.2); border-radius:18px; overflow:hidden;
  box-shadow:0 28px 70px -18px rgba(0,0,0,.92), 0 0 0 1px rgba(0,0,0,.45), 0 0 38px rgba(0,229,255,.08), inset 0 1px 0 rgba(255,255,255,.06);
  backdrop-filter:blur(16px) saturate(1.15); -webkit-backdrop-filter:blur(16px) saturate(1.15);
  animation:chqIn .3s cubic-bezier(.2,.9,.3,1.1);
}
#chq-panel::before{content:''; position:absolute; inset:0; pointer-events:none;
  background:radial-gradient(120% 85% at 12% -12%,rgba(0,229,255,.10),transparent 56%),
             radial-gradient(95% 75% at 108% 112%,rgba(139,92,246,.10),transparent 56%);}
#chq-panel>*{position:relative;z-index:1;}
.chq-head{display:flex;align-items:center;gap:9px;padding:12px 13px;cursor:grab;user-select:none;
  background:rgba(255,255,255,.02); border-bottom:1px solid rgba(255,255,255,.06);}
.chq-head:active{cursor:grabbing;}
.chq-head b{flex:1;min-width:0;font-size:10.5px;font-weight:800;letter-spacing:1.4px;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  background:linear-gradient(90deg,#00e5ff,#8b5cf6 55%,#d946ef);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;}
.chq-badge{font:700 10px/1 'Inter',system-ui,sans-serif;color:#7fe9ff;background:rgba(0,229,255,.1);
  border:1px solid rgba(0,229,255,.22);border-radius:999px;padding:4px 7px;min-width:14px;text-align:center;}
.chq-min{width:24px;height:24px;flex-shrink:0;display:grid;place-items:center;border-radius:8px;cursor:pointer;
  font:700 14px/1 'Inter',system-ui,sans-serif;padding:0;color:#93a1b3;
  background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);
  transition:background .16s ease,color .16s ease,border-color .16s ease,transform .12s ease;}
.chq-min:hover{background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.16);color:#fff;}
.chq-min:active{transform:scale(.94);}
.chq-body{padding:13px;max-height:56vh;overflow-y:auto;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.16) transparent;}
.chq-body::-webkit-scrollbar{width:8px;}
.chq-body::-webkit-scrollbar-track{background:transparent;}
.chq-body::-webkit-scrollbar-thumb{background:rgba(255,255,255,.14);border-radius:999px;border:2px solid transparent;background-clip:padding-box;}
.chq-body::-webkit-scrollbar-thumb:hover{background:rgba(255,255,255,.24);background-clip:padding-box;}
#chq-panel.chq-minimized{width:auto;min-width:220px;}
#chq-panel.chq-minimized .chq-head{border-bottom-color:transparent;padding:9px 11px;}
#chq-panel.chq-minimized .chq-body{display:none;}
.chq-stats{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;}
.chq-stat{background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.06);border-radius:12px;padding:9px 6px;text-align:center;
  transition:background .16s ease,border-color .16s ease;}
.chq-stat:hover{background:rgba(255,255,255,.055);border-color:rgba(255,255,255,.1);}
.chq-stat b{display:block;font-size:16px;font-weight:800;color:#00e5ff;line-height:1.1;}
.chq-stat span{display:block;font-size:8px;font-weight:600;color:#7c8a9c;text-transform:uppercase;letter-spacing:.6px;margin-top:4px;}
.chq-switch{display:flex;align-items:center;gap:10px;cursor:pointer;margin-bottom:9px;font-size:11.5px;font-weight:500;color:#c3cfdd;transition:color .16s ease;}
.chq-switch:hover{color:#eef4fb;}
.chq-switch input{position:absolute;opacity:0;pointer-events:none;}
.chq-switch i{width:34px;height:19px;border-radius:999px;background:rgba(255,255,255,.1);position:relative;flex-shrink:0;
  box-shadow:inset 0 1px 2px rgba(0,0,0,.45); transition:background .2s ease;}
.chq-switch i::after{content:'';position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;background:#8b98a9;
  transition:transform .2s cubic-bezier(.4,1.4,.6,1),background .2s ease;}
.chq-switch input:checked+i{background:linear-gradient(90deg,#00e5ff,#8b5cf6);}
.chq-switch input:checked+i::after{transform:translateX(15px);background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.45);}
.chq-switch input:focus-visible+i{outline:2px solid rgba(0,229,255,.6);outline-offset:2px;}
.chq-log{font:500 10px/1.5 ui-monospace,'SF Mono',Consolas,monospace;color:#8fa0b3;min-height:34px;margin:8px 0 10px;
  background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.05);border-radius:10px;padding:8px 9px;word-break:break-word;}
.chq-actions{display:grid;grid-template-columns:1fr 1fr;gap:7px;}
.chq-btn{border:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.04);color:#dbe6f3;border-radius:10px;
  padding:8px 6px;font:600 10.5px 'Inter',system-ui,sans-serif;cursor:pointer;text-align:center;
  transition:background .16s ease,border-color .16s ease,transform .16s ease;}
.chq-btn:hover{background:rgba(255,255,255,.09);border-color:rgba(255,255,255,.16);transform:translateY(-1px);}
.chq-btn:active{transform:none;}
.chq-btn-danger{border-color:rgba(248,113,113,.24);background:rgba(248,113,113,.06);color:#fca5a5;}
.chq-btn-danger:hover{background:rgba(248,113,113,.14);border-color:rgba(248,113,113,.4);color:#fecaca;}
.chq-foot{font-size:8.5px;line-height:1.5;color:#637181;text-align:center;margin-top:10px;}
.chq-foot .chq-origin-warn{display:block;margin-top:6px;color:#fbbf24;font-weight:600;}
@media(max-width:640px){ #chq-panel{left:8px;right:8px;bottom:8px;width:auto;} }
@media (hover: none), (prefers-reduced-motion: reduce){
  .chq-banner{animation:none!important;} #chq-panel{animation:none!important;}
  .chq-btn,.chq-min,.chq-switch i,.chq-switch i::after,.chq-stat{transition:none!important;}
}
`;
    (document.head || document.documentElement).appendChild(st);
}

let panel = null;
function setLog(t) { const e = document.getElementById('chq-log'); if (e) e.textContent = t; }
function updatePanel() {
    const c = document.getElementById('chq-count');
    const s = document.getElementById('chq-src');
    const b = document.getElementById('chq-badge');
    if (c) c.textContent = dbCount();
    if (s) s.textContent = Object.values(db).filter(v => v.src === 'site').length;
    if (b) b.textContent = dbCount();
}
function buildPanel() {
    if (panel || !document.body) return;
    injectStyles();
    panel = document.createElement('aside');
    panel.id = 'chq-panel';
    panel.className = 'chq-minimized';
    panel.innerHTML = `
<div class="chq-head" id="chq-drag"><b>🎯 QUIZ HELPER</b><span class="chq-badge" id="chq-badge">0</span><button class="chq-min" id="chq-min" title="Развернуть" aria-label="Развернуть панель">+</button></div>
<div class="chq-body">
  <div class="chq-stats">
    <div class="chq-stat"><b id="chq-count">0</b><span>вопросов в базе</span></div>
    <div class="chq-stat"><b id="chq-src">0</b><span>подтверждено сайтом</span></div>
  </div>
  <label class="chq-switch"><input type="checkbox" id="chq-on"><i></i><span>Подсказки включены</span></label>
  <label class="chq-switch"><input type="checkbox" id="chq-web"><i></i><span>Поиск в интернете (новые)</span></label>
  <label class="chq-switch"><input type="checkbox" id="chq-auto"><i></i><span>Авто-клик (только база)</span></label>
  <div class="chq-log" id="chq-log">Готов. Зайдите в комнату с викториной.</div>
  <div class="chq-actions">
    <button class="chq-btn" id="chq-export">⬇ Экспорт базы</button>
    <button class="chq-btn" id="chq-import">⬆ Импорт</button>
    <button class="chq-btn chq-btn-danger" id="chq-clear" style="grid-column:1/-1">🗑 Очистить базу</button>
    <input type="file" id="chq-file" accept=".json" hidden>
  </div>
  <div class="chq-foot">
    База учится сама: сайт сообщает ответ после каждой попытки.<br>
    Поиск: 3 волны, 11 источников, взвешенная оценка.<br>
    <span class="chq-origin-warn">⚠️ База хранится отдельно для каждого домена (${location.hostname}). Перед сменой домена — экспорт/импорт.</span>
  </div>
</div>`;
    document.body.appendChild(panel);

    const set = (id, v) => { const e = document.getElementById(id); if (e) e.checked = !!v; };
    set('chq-on', settings.enabled); set('chq-web', settings.webSearch); set('chq-auto', settings.autoClick);
    const bind = (id, key) => document.getElementById(id)?.addEventListener('change', e => {
        settings[key] = e.target.checked; saveSet();
        if (!settings.enabled) clearQuizUi();
        setLog(settings.enabled ? 'Подсказки включены' : 'Подсказки выключены');
    });
    bind('chq-on', 'enabled'); bind('chq-web', 'webSearch'); bind('chq-auto', 'autoClick');

    const minBtn = document.getElementById('chq-min');
    const syncMinBtn = () => {
        const min = panel.classList.contains('chq-minimized');
        minBtn.textContent = min ? '+' : '−';
        minBtn.title = min ? 'Развернуть' : 'Свернуть';
        minBtn.setAttribute('aria-label', min ? 'Развернуть панель' : 'Свернуть панель');
        minBtn.setAttribute('aria-expanded', String(!min));
    };
    syncMinBtn();
    minBtn.addEventListener('click', () => { panel.classList.toggle('chq-minimized'); syncMinBtn(); });

    // ─── Clear с подтверждением и undo ─────────────────────────────
    document.getElementById('chq-clear').addEventListener('click', () => {
        if (!dbCount()) { setLog('База уже пуста'); return; }
        if (!confirm(`Удалить ${dbCount()} вопросов из базы? Это действие можно будет отменить.`)) return;

        const backup = { ...db };
        // Прямой бэкап в отдельный ключ — на случай, если пользователь закроет вкладку
        try { localStorage.setItem(LS_DB_BAK, JSON.stringify(backup)); } catch {}

        db = {}; saveDb(); updatePanel();
        setLog(`База очищена (${Object.keys(backup).length}). Нажмите «Восстановить», чтобы вернуть.`);

        const actions = document.querySelector('.chq-actions');
        let undoBtn = document.getElementById('chq-undo');
        if (!undoBtn) {
            undoBtn = document.createElement('button');
            undoBtn.id = 'chq-undo';
            undoBtn.className = 'chq-btn';
            undoBtn.style.gridColumn = '1/-1';
            undoBtn.style.borderColor = 'rgba(251,191,36,.4)';
            undoBtn.style.color = '#fbbf24';
            actions.insertBefore(undoBtn, actions.firstChild);
        }
        undoBtn.textContent = `↩ Восстановить (${Object.keys(backup).length})`;
        undoBtn.onclick = () => {
            db = backup; saveDb(); updatePanel();
            setLog('База восстановлена');
            undoBtn.remove();
        };
    });

    document.getElementById('chq-export').addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `quiz-db-${location.hostname}-${new Date().toISOString().slice(0, 10)}.json`;
        a.click(); URL.revokeObjectURL(a.href);
    });
    document.getElementById('chq-import').addEventListener('click', () => document.getElementById('chq-file').click());
    document.getElementById('chq-file').addEventListener('change', e => {
        const f = e.target.files?.[0]; if (!f) return;
        const r = new FileReader();
        r.onload = () => {
            try {
                const data = JSON.parse(r.result);
                if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('bad json');
                const before = dbCount();
                let n = 0;
                for (const k in data) if (data[k]?.a) { db[k] = data[k]; n++; }
                saveDb(); updatePanel();
                setLog(`Импортировано: +${n} (было ${before}, стало ${dbCount()})`);
            } catch { setLog('Ошибка импорта: невалидный JSON'); }
            e.target.value = '';
        };
        r.readAsText(f);
    });

    const head = document.getElementById('chq-drag');
    let drag = false, sx = 0, sy = 0, ox = 0, oy = 0;
    head.addEventListener('pointerdown', e => {
        if (e.target.closest('button') || window.innerWidth <= 640) return;
        drag = true; sx = e.clientX; sy = e.clientY;
        const r = panel.getBoundingClientRect(); ox = r.left; oy = r.top;
        try { head.setPointerCapture(e.pointerId); } catch {}
        e.preventDefault();
    });
    head.addEventListener('pointermove', e => {
        if (!drag) return;
        panel.style.left = Math.min(Math.max(6, ox + e.clientX - sx), innerWidth - panel.offsetWidth - 6) + 'px';
        panel.style.top = Math.min(Math.max(6, oy + e.clientY - sy), innerHeight - panel.offsetHeight - 6) + 'px';
        panel.style.right = 'auto'; panel.style.bottom = 'auto';
    });
    head.addEventListener('pointerup', () => { drag = false; });

    updatePanel();
}

/* ═══════════ СТАРТ ═══════════ */
function boot() {
    buildPanel();
    installHooks();

    // Диагностика старта: если обнаружены бэкапы — сообщаем об этом в лог
    setTimeout(() => {
        try {
            const corrupt = Object.keys(localStorage).filter(k => k.startsWith(LS_DB + '_corrupt_'));
            if (corrupt.length && !dbCount()) {
                setLog(`⚠️ Найдены повреждённые данные (${corrupt.length} файлов в localStorage). Основная база пуста.`);
                return;
            }
            if (!dbCount()) {
                setLog('База пуста. Для этого домена ответы ещё не собирались. Экспорт/импорт — внизу.');
            }
        } catch {}
    }, 800);

    const q = window.labyrinthData?.quiz;
    if (q && q.answers) onQuiz(q);
}
if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
})();

/* ================= [7/7] Club Donator.js ================= */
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

})(__animessPageWin);
})();
