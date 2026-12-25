// ==UserScript==
// @name         CH Labyrinth
// @namespace    animesss.tv01
// @version      2026.12.18
// @description  Подсказки викторин: самообучающаяся база + многоволновой поиск (11 источников) + подсветка ответа. Safe-storage v1.5
// @author       witherabbit
// @match        https://animesss.tv/labyrinth*
// @match        https://animesss.com/labyrinth*
// @match        https://labyrinth.animesss.tv/*
// @match        https://labyrinth.animesss.com/*
// @match        https://labyrinth.astars.club/*
// @match        https://astars.club/labyrinth*
// @match        https://*.astars.club/labyrinth*
// @match        https://asstars.club/labyrinth*
// @match        https://*.asstars.club/labyrinth*
// @match        https://asstars.tv/labyrinth*
// @match        https://*.asstars.tv/labyrinth*
// @match        https://animestars.org/labyrinth*
// @run-at       document-idle
// @license      MIT
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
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