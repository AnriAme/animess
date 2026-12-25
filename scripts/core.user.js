// ==UserScript==
// @name         CH Core
// @namespace    animesss.tv
// @version      2026.12.18
// @description  Ядро для скриптов CH: хранилище, реестр модулей, ожидание готовности, единый планировщик запросов.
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
// @run-at       document-start
// ==/UserScript==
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
