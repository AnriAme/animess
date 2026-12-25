// ==UserScript==
// @name         CH Master UI
// @namespace    animesss.tv
// @version      2026.12.18
// @description  Док: рейтинги карт, снайпер обменов, Просветление, мост к Neon Farm. Без дублей и мёртвых кнопок.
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