// ==UserScript==
// @name         CH Radar
// @namespace    animesss.tv
// @version      2026.12.18
// @description  Индекс коллекции + затемнение имеющихся карт. Панель встроена в док, без отдельного окна и мигания.
// @author       witherabbit
// @match        https://astars.club/*
// @match        https://*.astars.club/*
// @match        https://asstars.club/*
// @match        https://*.asstars.club/*
// @match        https://animestars.org/*
// @match        https://asstars.tv/*
// @match        https://*.asstars.tv/*
// @match        https://animesss.com/*
// @match        https://animesss.tv/*
// @match        https://labyrinth.animesss.com/*
// @match        https://labyrinth.animesss.tv/*
// @match        https://labyrinth.astars.club/*
// @license      MIT
// @grant        none
// @run-at       document-start
// @noframes
// ==/UserScript==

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