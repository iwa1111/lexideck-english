(() => {
  'use strict';

  /* ======================== CONSTANTS & DECK METADATA ======================== */
  const DB_NAME = 'LexiDeckDB_v1';
  const DB_STORE = 'kv';
  const DAY_MS = 86400000;
  const MIN_MS = 60000;

  const DECKS = [
    { id: 'all',       name: '全デッキ統合復習', desc: '期限到来カード＋優先・新規バランス出題', group: 'core', featured: true },
    { id: 'priority',  name: '★ 優先・苦手リスト', desc: '長文・ドリルから追加＆ミスが多いカード', group: 'core' },
    { id: 'grammar',   name: '英文法コア（15単元＋補講）', desc: '基本15大単元＋補講・構文＆穴埋め', group: 'core' },
    { id: 'phrasal',   name: '必須ビジネス・技術句動詞', desc: 'ビジネス・技術実務の頻出50選', group: 'supplement' },
    { id: 'markers',   name: '長文読解 論理マーカー', desc: '追加補強・接続副詞＆群前置詞30選', group: 'supplement' },
    { id: 'listening', name: '聴解チャンク＆音声変化', desc: '音声変化・連結・ビジネス聴解ルール', group: 'core' },
    { id: 'band1',     name: '英単語 Band 1（基礎コア語彙）', desc: 'コア基礎語彙', group: 'vocab' },
    { id: 'band2',     name: '英単語 Band 2（ビジネス実務語彙）', desc: 'ビジネス・実務頻出語彙', group: 'vocab' },
    { id: 'band3',     name: '英単語 Band 3（IT・プログラミング基礎）', desc: 'プログラミング基礎英語', group: 'vocab' },
    { id: 'band4',     name: '英単語 Band 4（AI・クラウド・設計）', desc: 'AI・クラウド・システム設計仕様', group: 'vocab' },
    { id: 'band5',     name: '英単語 Band 5（上級読解・抽象語彙）', desc: '上級読解・抽象語彙', group: 'vocab' },
    { id: 'band6',     name: '英単語 Band 6（論文・カンファレンス）', desc: '高度コロケーション・技術論説', group: 'vocab' },
    { id: 'custom',    name: 'マイカード（自作・インポート）', desc: '自分で追加したカード＆TSV取込分', group: 'custom' }
  ];

  const DEFAULT_SETTINGS = {
    theme: 'auto', // auto | light | dark
    accent: 'en-US', // en-US | en-GB
    speechRate: 0.95,
    autoPlayAudio: false,
    dailyNewLimit: 20,
    dailyGoal: 30,
    scheduler: 'fsrs',       // fsrs | sm2
    targetRetention: 0.90,   // 0.85 | 0.90 | 0.95
    studyMode: 'en2ja',      // en2ja | cloze | ja2en
    voicePreset: 'standard', // standard | asmr_husky | asmr_whisper | soft_female
    voiceName: '',           // '' = auto female/best voice for preset
    voicePitch: 0.78,        // husky low female register for ASMR presets (0.65..1.15)
    voiceVolume: 0.56,       // gentle bedtime volume for ASMR presets (0.2..1.0)
    asmrAmbience: 'breath',  // off | breath | rain | brown | warm
    asmrAmbienceVol: 0.26,   // 0.05..0.60
    sleepTimerMin: 15,       // 0 | 5 | 10 | 15 | 30
    sleepMode: 'en_repeat',  // en_repeat | en_ja_en | en_chunk
    sleepSource: 'today'     // today | priority | reading | band1
  };

  /* ======================== APP STATE ======================== */
  const app = {
    bundle: null,
    cards: [],          // normalized card objects
    cardMap: new Map(), // id -> card
    dictMap: new Map(), // lowercase headword -> card (for reading tap lookup)
    state: {
      cardStates: {},   // id -> { status, reps, interval, ease, due, lapses, step, starred, firstSeenAt, lastReviewedAt, totalStudyMs, totalReviews, graduatedAt, studyMsToGrad, elapsedMsToGrad, repsToGrad, retained7At, studyMsTo7d, elapsedMsTo7d, masteredAt, studyMsToMaster, elapsedMsToMaster, lapseDelays }
      dailyLogs: {},    // 'YYYY-MM-DD' -> { reviewed, again, hard, good, easy, newSeen, drills, readings, studyMs }
      reviewEvents: [], // [{ cid, dk, ts, r, dur, ps, ns, el, lp, hr, dow, hol }]
      drillStates: {},  // qid -> { answered, correct, attempts }
      readingStates: {},// rid -> { status, reps, interval, ease, due, bestScore, totalQ, answers:{} }
      customCards: [],  // array of compact cards
      settings: { ...DEFAULT_SETTINGS },
      lastSavedAt: null
    },
    storageMode: 'IndexedDB',
    persisted: false,

    // UI transient state
    tab: 'anki',
    study: null, // { deckId, queue: [], current: null, flipped: false, undoStack: [], doneInSession: 0, totalInitial: 0 }
    timer: { startedAt: 0, accMs: 0, intervalId: null },
    statsSub: 'overview', // overview | lab
    labWordSort: 'studyTime', // studyTime | lapses | elapsed | recent
    labWordLimit: 20,

    grammarSub: 'drill', // drill | ref
    grammarUnitFilter: 'all',
    grammarOnlyUnmastered: false,
    grammarDrillIdx: 0,
    grammarChoicePicked: null,
    openRefUnits: new Set(['g01']),

    readingLevel: 'すべて',
    readingCat: 'すべて',
    activeReadingId: null,
    readingShowRuby: true,
    readingShowSlash: true,
    readingShowNote: true,
    readingFocusMode: false,
    readingFocusIdx: 0,
    readingPrelearnOpen: true,
    readingClearedWords: new Set(),
    readingEvidence: null, // "docIdx-sentIdx"
    speakingKey: null,
    speechSeqId: 0,

    sleepPlayer: {
      open: false,
      playing: false,
      idx: 0,
      list: [],
      timerEndAt: 0,
      timerIntervalId: null,
      wakeLock: null
    },

    browseQuery: '',
    browseDeck: 'all',
    browseStatus: 'all',
    browseLimit: 50
  };

  /* ======================== HELPERS ======================== */
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  function todayStr(offsetDays = 0) {
    const d = new Date(Date.now() + offsetDays * DAY_MS);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function getTodayLog() {
    const key = todayStr();
    if (!app.state.dailyLogs[key]) {
      app.state.dailyLogs[key] = { reviewed: 0, again: 0, hard: 0, good: 0, easy: 0, newSeen: 0, drills: 0, readings: 0, studyMs: 0 };
    }
    return app.state.dailyLogs[key];
  }

  function calcStreak() {
    let streak = 0;
    const hasToday = (app.state.dailyLogs[todayStr()]?.reviewed || 0) + (app.state.dailyLogs[todayStr()]?.drills || 0) + (app.state.dailyLogs[todayStr()]?.readings || 0) > 0;
    let offset = hasToday ? 0 : -1;
    while (true) {
      const log = app.state.dailyLogs[todayStr(offset)];
      if (log && ((log.reviewed || 0) + (log.drills || 0) + (log.readings || 0)) > 0) {
        streak++;
        offset--;
      } else {
        break;
      }
    }
    return streak;
  }

  let toastTimer = null;
  function showToast(msg) {
    const root = $('#toastRoot');
    root.innerHTML = `<div class="toast">${esc(msg)}</div>`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { root.innerHTML = ''; }, 2400);
  }

  function formatInterval(days, mins = 0) {
    if (mins > 0 && days === 0) {
      return mins <= 1 ? '<1分' : `${mins}分`;
    }
    if (days < 1) return '今日';
    if (days < 30) return `${Math.round(days)}日`;
    if (days < 365) return `${(days / 30).toFixed(1)}ヶ月`;
    return `${(days / 365).toFixed(1)}年`;
  }

  function formatStudyMs(ms) {
    if (!ms || ms <= 0) return '0秒';
    const sec = Math.round(ms / 1000);
    if (sec < 60) return `${sec}秒`;
    const mins = Math.floor(sec / 60);
    const remSec = sec % 60;
    if (mins < 60) return remSec > 0 ? `${mins}分${remSec}秒` : `${mins}分`;
    const hrs = Math.floor(mins / 60);
    const remMin = mins % 60;
    return remMin > 0 ? `${hrs}時間${remMin}分` : `${hrs}時間`;
  }

  function formatDaysHours(ms) {
    if (ms === null || ms === undefined || ms < 0) return '—';
    const totalMins = Math.round(ms / MIN_MS);
    if (totalMins < 60) return `${Math.max(1, totalMins)}分`;
    const totalHrs = Math.floor(totalMins / 60);
    const remMins = totalMins % 60;
    if (totalHrs < 24) return remMins > 0 ? `${totalHrs}時間${remMins}分` : `${totalHrs}時間`;
    const days = Math.floor(totalHrs / 24);
    const remHrs = totalHrs % 24;
    return `${days}日 ${remHrs}時間`;
  }

  // Japanese national holidays + weekend classifier (for weekday vs holiday memory analysis)
  function isJapanesePublicHoliday(dateObj) {
    const y = dateObj.getFullYear();
    const m = dateObj.getMonth() + 1;
    const d = dateObj.getDate();
    const dow = dateObj.getDay();
    const nthMon = (month, nth) => m === month && dow === 1 && Math.ceil(d / 7) === nth;
    const vernal = Math.floor(20.8431 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
    const autumnal = Math.floor(23.2488 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
    const fixed = [
      [1, 1], [2, 11], [2, 23], [3, vernal], [4, 29],
      [5, 3], [5, 4], [5, 5], [8, 11], [9, autumnal], [11, 3], [11, 23]
    ];
    if (fixed.some(([fm, fd]) => fm === m && fd === d)) return true;
    if (nthMon(1, 2) || nthMon(7, 3) || nthMon(9, 3) || nthMon(10, 2)) return true;
    // Substitute holiday (Furikae Kyujitsu) when a fixed holiday falls on Sunday
    if (dow === 1) {
      const prev = new Date(dateObj.getTime() - DAY_MS);
      const pm = prev.getMonth() + 1, pd = prev.getDate();
      if (fixed.some(([fm, fd]) => fm === pm && fd === pd)) return true;
    }
    return false;
  }

  function isHolidayOrWeekend(dateObj) {
    const dow = dateObj.getDay();
    return dow === 0 || dow === 6 || isJapanesePublicHoliday(dateObj);
  }

  /* ======================== ACTIVE CARD STUDY TIMER ======================== */
  function stopCardTimer() {
    if (app.timer.intervalId) {
      clearInterval(app.timer.intervalId);
      app.timer.intervalId = null;
    }
    app.timer.startedAt = 0;
    app.timer.accMs = 0;
  }

  function pauseCardTimer() {
    if (app.timer.startedAt > 0) {
      app.timer.accMs += Math.max(0, Date.now() - app.timer.startedAt);
      app.timer.startedAt = 0;
    }
  }

  function resumeCardTimer() {
    if (app.tab === 'anki' && app.study && app.study.current && app.timer.startedAt === 0 && document.visibilityState === 'visible') {
      app.timer.startedAt = Date.now();
    }
  }

  function getElapsedCardMs() {
    const live = app.timer.startedAt > 0 ? Math.max(0, Date.now() - app.timer.startedAt) : 0;
    return Math.min(120000, Math.max(300, app.timer.accMs + live));
  }

  function updateLiveTimerUI() {
    const el = $('#liveCardTimer');
    if (!el || !app.study || !app.study.current) return;
    const ms = app.timer.accMs + (app.timer.startedAt > 0 ? Math.max(0, Date.now() - app.timer.startedAt) : 0);
    const sec = Math.min(120, Math.floor(ms / 1000));
    const m = Math.floor(sec / 60);
    const s = String(sec % 60).padStart(2, '0');
    el.textContent = `⏱ ${m}:${s}`;
  }

  function resetCardTimer() {
    stopCardTimer();
    if (app.tab === 'anki' && app.study && app.study.current) {
      app.timer.startedAt = Date.now();
      app.timer.accMs = 0;
      app.timer.intervalId = setInterval(updateLiveTimerUI, 1000);
    }
  }

  /* ======================== STORAGE (IndexedDB + localStorage fallback) ======================== */
  function openDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('No IDB'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function loadUserState() {
    let loaded = null;
    try {
      const db = await openDB();
      loaded = await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const req = tx.objectStore(DB_STORE).get('userState');
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      app.storageMode = 'IndexedDB';
      if (navigator.storage && navigator.storage.persist) {
        try { app.persisted = await navigator.storage.persist(); } catch (_) {}
      }
    } catch (_) {
      app.storageMode = 'localStorage';
      try {
        const raw = localStorage.getItem(DB_NAME);
        if (raw) loaded = JSON.parse(raw);
      } catch (_) {}
    }
    if (loaded) {
      app.state = {
        cardStates: loaded.cardStates || {},
        dailyLogs: loaded.dailyLogs || {},
        reviewEvents: Array.isArray(loaded.reviewEvents) ? loaded.reviewEvents : [],
        drillStates: loaded.drillStates || {},
        readingStates: loaded.readingStates || {},
        customCards: loaded.customCards || [],
        settings: { ...DEFAULT_SETTINGS, ...(loaded.settings || {}) },
        lastSavedAt: loaded.lastSavedAt || null
      };
    }
  }

  let saveTimer = null;
  function scheduleSave(immediate = false) {
    clearTimeout(saveTimer);
    if (immediate) {
      persistUserState();
    } else {
      saveTimer = setTimeout(persistUserState, 250);
    }
  }

  async function persistUserState() {
    app.state.lastSavedAt = new Date().toISOString();
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put(app.state, 'userState');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      try {
        localStorage.setItem(DB_NAME, JSON.stringify(app.state));
      } catch (e) {
        showToast('保存容量の上限に近づいています。JSONバックアップを推奨します');
      }
    }
  }

  /* ======================== DATA LOADING ======================== */
  async function loadBundle() {
    if (window.__LEXIDECK_BUNDLE__) {
      return window.__LEXIDECK_BUNDLE__;
    }
    if (window.__LEXIDECK_GZ_B64__) {
      const binStr = atob(window.__LEXIDECK_GZ_B64__);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
      const ds = new DecompressionStream('gzip');
      const stream = new Blob([bytes]).stream().pipeThrough(ds);
      const text = await new Response(stream).text();
      return JSON.parse(text);
    }
    const resp = await fetch('./data/bundle.json');
    if (!resp.ok) throw new Error('Failed to fetch bundle.json');
    return await resp.json();
  }

  function hydrateCards() {
    app.cards = [];
    app.cardMap.clear();
    app.dictMap.clear();

    const rawAll = [...(app.bundle.cards || []), ...(app.state.customCards || [])];
    for (const row of rawAll) {
      const card = Array.isArray(row)
        ? { id: row[0], deck: row[1], front: row[2], meaning: row[3], ipa: row[4], phonetics: row[5], procedure: row[6], audio: row[7], tags: row[8] || '' }
        : row;
      app.cards.push(card);
      app.cardMap.set(card.id, card);
      // Index vocab / phrasal / markers for tap-to-lookup dictionary
      const cleanKey = card.front.toLowerCase().replace(/\s*\([^)]*\)/g, '').trim();
      if (cleanKey && !cleanKey.startsWith('[') && cleanKey.length <= 42) {
        if (!app.dictMap.has(cleanKey)) app.dictMap.set(cleanKey, card);
      }
    }
  }

  function lookupWordInDict(rawWord) {
    const w = rawWord.toLowerCase().replace(/^[^a-z]+|[^a-z-]+$/g, '');
    if (!w || w.length < 2) return null;
    if (app.dictMap.has(w)) return app.dictMap.get(w);
    // Lemmatization heuristics
    const cands = [];
    if (w.endsWith('ies') && w.length > 4) cands.push(w.slice(0, -3) + 'y');
    if (w.endsWith('ied') && w.length > 4) cands.push(w.slice(0, -3) + 'y');
    if (w.endsWith('es') && w.length > 3) cands.push(w.slice(0, -2), w.slice(0, -1));
    if (w.endsWith('s') && w.length > 3) cands.push(w.slice(0, -1));
    if (w.endsWith('ing') && w.length > 5) {
      const stem = w.slice(0, -3);
      cands.push(stem, stem + 'e');
      if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
        cands.push(stem.slice(0, -1));
      }
    }
    if (w.endsWith('ed') && w.length > 4) {
      const stem = w.slice(0, -2);
      cands.push(stem, stem + 'e');
      if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
        cands.push(stem.slice(0, -1));
      }
    }
    if (w.endsWith('ly') && w.length > 4) cands.push(w.slice(0, -2), w.slice(0, -2) + 'e');
    if (w.endsWith('er') && w.length > 4) cands.push(w.slice(0, -2), w.slice(0, -1));
    if (w.endsWith('est') && w.length > 5) cands.push(w.slice(0, -3), w.slice(0, -2));
    for (const c of cands) {
      if (app.dictMap.has(c)) return app.dictMap.get(c);
    }
    return null;
  }

  /* ======================== RT x CONFIDENCE MASTERY & FSRS ENGINE ======================== */
  function getCardState(id) {
    return app.state.cardStates[id] || {
      status: 'new', // new | learning | review | relearning
      reps: 0,
      interval: 0,   // days
      ease: 2.5,
      due: 0,        // timestamp ms
      lapses: 0,
      step: 0,
      starred: false,
      fsrsS: 0,      // Memory Stability (days)
      fsrsD: 5.0,    // Item Difficulty (1..10)
      masteryScore: 0, // 0..100 fluency/mastery score
      autoStreak: 0
    };
  }

  // ARTS (Mettler, Massey & Kellman, 2011/2016): classify retrieval speed relative to prompt complexity
  function classifySpeedTier(card, rtMs, mode = 'en2ja') {
    const isComplex = mode !== 'en2ja' || (card && (card.front.length > 26 || card.front.startsWith('[')));
    const fastCut = isComplex ? 5000 : 2500;
    const normCut = isComplex ? 10500 : 6000;
    if (rtMs <= fastCut) return 'fast';
    if (rtMs <= normCut) return 'normal';
    return 'slow';
  }

  // Combines Response Time (RT) x Pre-flip Confidence x Outcome (ARTS + Butterfield & Metcalfe 2001/2006)
  function evaluateRTConfidence(card, rtMs, conf, rating, mode = 'en2ja') {
    const speedTier = classifySpeedTier(card, rtMs || 3500, mode);
    const c = conf || 2; // 3=High, 2=Mid, 1=Low
    const speedJp = speedTier === 'fast' ? '高速' : speedTier === 'normal' ? '標準' : '低速';

    if (rating === 1) {
      if (c === 3) {
        return {
          speedTier, speedJp, quadrant: 'hyper_err',
          quadLabel: '🔥 高自信エラー（超修正チャンス）',
          ivlMult: 1.0, scoreDelta: -22, isHyperErr: true, badgeCls: 'badge-hard'
        };
      }
      return {
        speedTier, speedJp, quadrant: 'lapsed',
        quadLabel: '🔴 未習得・忘却',
        ivlMult: 1.0, scoreDelta: -18, isHyperErr: false, badgeCls: 'badge-muted'
      };
    }

    // Recalled (rating 2, 3, or 4)
    if (c === 3 && speedTier === 'fast') {
      return {
        speedTier, speedJp, quadrant: 'auto',
        quadLabel: '🟢 自動化（瞬時習得）',
        ivlMult: 1.25, scoreDelta: rating === 4 ? 30 : 25, isHyperErr: false, badgeCls: 'badge-good'
      };
    }
    if ((c === 3 && speedTier === 'normal') || (c === 2 && speedTier === 'fast')) {
      return {
        speedTier, speedJp, quadrant: 'solid',
        quadLabel: '🔵 安定習得',
        ivlMult: 1.05, scoreDelta: 16, isHyperErr: false, badgeCls: 'badge-primary'
      };
    }
    if (speedTier === 'slow') {
      return {
        speedTier, speedJp, quadrant: 'effortful',
        quadLabel: '🟡 努力想起（速度要強化）',
        ivlMult: 0.78, scoreDelta: 6, isHyperErr: false, badgeCls: 'badge-hard'
      };
    }
    if (c === 1) {
      return {
        speedTier, speedJp, quadrant: 'guess',
        quadLabel: '🟠 偶然正解・勘（不安定）',
        ivlMult: 0.65, scoreDelta: 3, isHyperErr: false, badgeCls: 'badge-hard'
      };
    }
    return {
      speedTier, speedJp, quadrant: 'solid',
      quadLabel: '🔵 安定習得',
      ivlMult: 1.0, scoreDelta: 12, isHyperErr: false, badgeCls: 'badge-primary'
    };
  }

  function getMasteryStage(st) {
    const score = st?.masteryScore || 0;
    if (!st || st.status === 'new') return { code: 'new', label: '未学習', cls: 'badge-muted', score: 0 };
    if (score >= 85 || ((st.autoStreak || 0) >= 2 && (st.interval || 0) >= 7)) {
      return { code: 'auto', label: '🟢 自動化', cls: 'badge-good', score };
    }
    if (score >= 60) return { code: 'solid', label: '🔵 安定習得', cls: 'badge-primary', score };
    if (score >= 30) return { code: 'effort', label: '🟡 努力想起', cls: 'badge-hard', score };
    return { code: 'fragile', label: '🟠 定着途上', cls: 'badge-muted', score };
  }

  // FSRS Power-law Retrievability: R(t, S) = (1 + t / (9 * S))^-1 (Ye et al., KDD 2022)
  function computeRetrievability(st, now = Date.now()) {
    const S = st?.fsrsS || st?.interval || 0;
    if (!st || st.status === 'new' || S <= 0 || !st.lastReviewedAt) return null;
    const elapsedDays = Math.max(0, (now - st.lastReviewedAt) / DAY_MS);
    return Math.pow(1 + elapsedDays / (9 * S), -1);
  }

  function intervalFromStability(S, targetR) {
    const r = Math.min(0.97, Math.max(0.75, targetR || 0.90));
    return Math.max(1, Math.round(9 * S * (1 / r - 1)));
  }

  // Build contextual Cloze deletion prompt from example sentence (Nation 2007 / Roediger & Karpicke 2006)
  function buildClozePrompt(card) {
    if (!card || !card.audio || card.front.startsWith('[')) return null;
    const baseWord = card.front.replace(/\s*\([^)]*\)/g, '').trim();
    if (!baseWord || baseWord.length < 3) return null;
    const escRe = baseWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Match exact word/phrase or simple inflections (-s, -es, -ed, -d, -ing)
    const stem = baseWord.endsWith('e') && baseWord.length > 4 ? baseWord.slice(0, -1) : baseWord;
    const stemEsc = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pat = baseWord.includes(' ')
      ? new RegExp(`\\b${escRe}\\b`, 'i')
      : new RegExp(`\\b(${escRe}(?:s|es|ed|d|ing|ly)?|${stemEsc}(?:ed|ing|ies|ied))\\b`, 'i');
    if (!pat.test(card.audio)) return null;
    const hint = `${baseWord[0]}${'_'.repeat(Math.min(6, Math.max(3, baseWord.length - 1)))}`;
    return esc(card.audio).replace(pat, `<span class="cloze-blank">${esc(hint)}</span>`);
  }

  // Returns { nextState, label } without mutating original (Supports FSRS DSR + SM-2 + ARTS RT x Confidence multiplier)
  function computeNextSM2(st, rating, rtMeta = null) {
    const now = Date.now();
    const s = { ...st };
    const useFSRS = (app.state.settings.scheduler || 'fsrs') === 'fsrs';
    const targetR = Number(app.state.settings.targetRetention || 0.90);
    const mult = rtMeta && rating >= 2 ? (rtMeta.ivlMult || 1.0) : 1.0;

    if (useFSRS) {
      const prevD = s.fsrsD || 5.0;
      const prevS = s.fsrsS || (s.interval > 0 ? s.interval : 0);

      if (s.status === 'new' || s.status === 'learning' || s.status === 'relearning') {
        if (rating === 1) {
          s.status = s.reps > 0 ? 'relearning' : 'learning';
          s.step = 0;
          s.interval = 0;
          s.fsrsD = Math.min(10, prevD + 0.8);
          s.fsrsS = Math.max(0.4, prevS > 0 ? prevS * 0.35 : 0.4);
          s.due = now + 1 * MIN_MS;
          return { nextState: s, label: '<1分' };
        }
        if (rating === 2) {
          s.status = s.reps > 0 ? 'relearning' : 'learning';
          const mins = s.step === 0 ? 5 : 10;
          s.fsrsD = Math.min(10, prevD + 0.25);
          s.fsrsS = Math.max(0.8, prevS || 1.2);
          s.due = now + mins * MIN_MS;
          return { nextState: s, label: `${mins}分` };
        }
        if (rating === 3) {
          if (s.step === 0 && s.status !== 'relearning') {
            s.status = 'learning';
            s.step = 1;
            s.fsrsD = Math.max(1, prevD - 0.1);
            s.fsrsS = Math.max(1.5, prevS || 2.4);
            s.due = now + 10 * MIN_MS;
            return { nextState: s, label: '10分' };
          }
          s.status = 'review';
          s.reps = (s.reps || 0) + 1;
          const baseS = s.status === 'relearning' ? Math.max(1.2, prevS * 0.6) : 2.6;
          s.fsrsS = Math.max(1.0, baseS * mult);
          s.fsrsD = Math.max(1, prevD - 0.15);
          s.interval = Math.max(1, intervalFromStability(s.fsrsS, targetR));
          s.due = now + s.interval * DAY_MS;
          return { nextState: s, label: formatInterval(s.interval) };
        }
        // Easy (4)
        s.status = 'review';
        s.reps = (s.reps || 0) + 1;
        s.fsrsD = Math.max(1, prevD - 0.7);
        s.fsrsS = Math.max(3.0, 5.5 * mult);
        s.interval = Math.max(2, intervalFromStability(s.fsrsS, targetR));
        s.due = now + s.interval * DAY_MS;
        return { nextState: s, label: formatInterval(s.interval) };
      }

      // FSRS Review state
      const elapsedDays = s.lastReviewedAt ? Math.max(0.1, (now - s.lastReviewedAt) / DAY_MS) : Math.max(1, s.interval || 1);
      const S = Math.max(0.8, prevS || s.interval || 1);
      const R = Math.pow(1 + elapsedDays / (9 * S), -1);

      if (rating === 1) {
        s.status = 'relearning';
        s.lapses = (s.lapses || 0) + 1;
        s.fsrsD = Math.min(10, prevD + 0.9);
        s.fsrsS = Math.max(0.5, 0.32 * Math.pow(S, 0.65) * Math.exp(0.35 * (1 - R)));
        s.interval = Math.max(1, Math.round(s.fsrsS));
        s.step = 0;
        s.due = now + 10 * MIN_MS;
        if (s.lapses >= 3) s.starred = true;
        return { nextState: s, label: '10分' };
      }

      const dDelta = rating === 2 ? 0.35 : rating === 3 ? -0.15 : -0.6;
      const newD = Math.min(10, Math.max(1, prevD + dDelta));
      const ratingMod = rating === 2 ? 0.78 : rating === 3 ? 1.0 : 1.32;
      // Stability growth increases when recalled near the forgetting edge (low R = Desirable Difficulty)
      const growth = 1 + 0.95 * (11 - newD) * Math.pow(S, -0.16) * (Math.exp(1.05 * (1 - R)) - 1) * ratingMod * mult;
      const newS = Math.max(S + 0.5, S * Math.max(1.05, growth));
      s.fsrsD = newD;
      s.fsrsS = newS;
      s.reps = (s.reps || 0) + 1;
      s.interval = Math.max(1, intervalFromStability(newS, targetR));
      s.due = now + s.interval * DAY_MS;
      return { nextState: s, label: formatInterval(s.interval) };
    }

    // Legacy SM-2 scheduler (also modulated by ARTS RT x Confidence multiplier)
    if (s.status === 'new' || s.status === 'learning' || s.status === 'relearning') {
      if (rating === 1) {
        s.status = s.reps > 0 ? 'relearning' : 'learning';
        s.step = 0;
        s.interval = 0;
        s.due = now + 1 * MIN_MS;
        return { nextState: s, label: '<1分' };
      }
      if (rating === 2) {
        s.status = s.reps > 0 ? 'relearning' : 'learning';
        const mins = s.step === 0 ? 5 : 10;
        s.due = now + mins * MIN_MS;
        return { nextState: s, label: `${mins}分` };
      }
      if (rating === 3) {
        if (s.step === 0 && s.status !== 'relearning') {
          s.status = 'learning';
          s.step = 1;
          s.due = now + 10 * MIN_MS;
          return { nextState: s, label: '10分' };
        }
        s.status = 'review';
        s.reps = (s.reps || 0) + 1;
        s.interval = Math.max(1, Math.round((st.status === 'relearning' ? Math.max(1, (st.interval || 1) * 0.5) : 1) * mult));
        s.due = now + s.interval * DAY_MS;
        return { nextState: s, label: formatInterval(s.interval) };
      }
      s.status = 'review';
      s.reps = (s.reps || 0) + 1;
      s.interval = Math.max(2, Math.round(4 * mult));
      s.ease = Math.min(3.0, (s.ease || 2.5) + 0.15);
      s.due = now + s.interval * DAY_MS;
      return { nextState: s, label: formatInterval(s.interval) };
    }

    const ivl = Math.max(1, s.interval || 1);
    const ef = Math.max(1.3, s.ease || 2.5);
    if (rating === 1) {
      s.status = 'relearning';
      s.lapses = (s.lapses || 0) + 1;
      s.ease = Math.max(1.3, ef - 0.2);
      s.interval = Math.max(1, Math.round(ivl * 0.25));
      s.step = 0;
      s.due = now + 10 * MIN_MS;
      if (s.lapses >= 3) s.starred = true;
      return { nextState: s, label: '10分' };
    }
    if (rating === 2) {
      s.ease = Math.max(1.3, ef - 0.15);
      s.interval = Math.max(ivl + 1, Math.round(ivl * 1.2 * mult));
      s.reps = (s.reps || 0) + 1;
      s.due = now + s.interval * DAY_MS;
      return { nextState: s, label: formatInterval(s.interval) };
    }
    if (rating === 3) {
      s.interval = Math.max(ivl + 1, Math.round((ivl === 1 ? 6 : ivl * ef) * mult));
      s.reps = (s.reps || 0) + 1;
      s.due = now + s.interval * DAY_MS;
      return { nextState: s, label: formatInterval(s.interval) };
    }
    s.ease = Math.min(3.0, ef + 0.15);
    s.interval = Math.max(ivl + 2, Math.round(ivl * ef * 1.3 * mult));
    s.reps = (s.reps || 0) + 1;
    s.due = now + s.interval * DAY_MS;
    return { nextState: s, label: formatInterval(s.interval) };
  }

  // Paul Nation (2007) Four Strands balance across recent 7 days
  function computeFourStrands() {
    const cutoff = Date.now() - 7 * DAY_MS;
    const events = (app.state.reviewEvents || []).filter((e) => e.ts >= cutoff);
    let inputPts = 0, formPts = 0, outputPts = 0, fluencyPts = 0;

    for (const ev of events) {
      if (ev.dk === 'listening') inputPts += 1.5;
      else formPts += 1;
      if (ev.md === 'cloze' || ev.md === 'ja2en') outputPts += 1.5;
      if (ev.al) outputPts += 1.0; // Production effect (reading aloud)
      if (ev.mq === 'auto' || ev.sp === 'fast') fluencyPts += 1.5;
    }
    for (let i = 0; i < 7; i++) {
      const l = app.state.dailyLogs[todayStr(-i)];
      if (!l) continue;
      inputPts += (l.readings || 0) * 6;
      formPts += (l.drills || 0) * 1.2;
      fluencyPts += (l.readings || 0) * 2;
    }
    const total = Math.max(1, inputPts + formPts + outputPts + fluencyPts);
    const hasData = (inputPts + formPts + outputPts + fluencyPts) > 0;
    const strands = [
      { id: 'input',   name: '① 意味インプット', sub: '長文読解・聴解', pct: hasData ? Math.round((inputPts / total) * 100) : 0, tip: '「長文読解」を1本読んで意味理解を増やしましょう' },
      { id: 'form',    name: '② 言語形式学習',   sub: '単語・文法ドリル', pct: hasData ? Math.round((formPts / total) * 100) : 0, tip: '「復習」または「英文法ドリル」で語彙・文法を補強しましょう' },
      { id: 'output',  name: '③ 産出アウトプット', sub: '文脈穴埋め・日→英・音読', pct: hasData ? Math.round((outputPts / total) * 100) : 0, tip: '復習画面を「🧩文脈穴埋め」か「🔁日→英」にし、声に出して音読しましょう' },
      { id: 'fluency', name: '④ 流暢さ・自動化', sub: '2.5秒以内の瞬時想起', pct: hasData ? Math.round((fluencyPts / total) * 100) : 0, tip: '既知単語を高速(2.5秒以内)で想起して「🟢自動化」を増やしましょう' }
    ];
    const weakest = [...strands].sort((a, b) => a.pct - b.pct)[0];
    return { strands, weakest, hasData };
  }

  function cardsForDeck(deckId) {
    if (deckId === 'all') return app.cards;
    if (deckId === 'priority') {
      return app.cards.filter((c) => {
        const st = app.state.cardStates[c.id];
        return st && (st.starred || (st.lapses || 0) >= 2);
      });
    }
    return app.cards.filter((c) => c.deck === deckId);
  }

  function getDeckCounts(deckId) {
    const now = Date.now();
    const list = cardsForDeck(deckId);
    let newCnt = 0, learnCnt = 0, dueCnt = 0, masteredCnt = 0;
    for (const c of list) {
      const st = app.state.cardStates[c.id];
      if (!st || st.status === 'new') {
        newCnt++;
      } else if (st.status === 'learning' || st.status === 'relearning') {
        learnCnt++;
      } else if (st.status === 'review') {
        if (st.due <= now) dueCnt++;
        if (st.interval >= 21) masteredCnt++;
      }
    }
    const todayLog = getTodayLog();
    const remainingNewAllowance = Math.max(0, (app.state.settings.dailyNewLimit || 20) - (todayLog.newSeen || 0));
    const displayNew = deckId === 'priority' ? newCnt : Math.min(newCnt, remainingNewAllowance);
    return { total: list.length, newRaw: newCnt, newToday: displayNew, learn: learnCnt, due: dueCnt, mastered: masteredCnt };
  }

  function startStudyDeck(deckId) {
    const now = Date.now();
    const list = cardsForDeck(deckId);
    const learnQ = [];
    const dueQ = [];
    const newQ = [];
    const useFSRS = (app.state.settings.scheduler || 'fsrs') === 'fsrs';
    const targetR = Number(app.state.settings.targetRetention || 0.90);

    for (const c of list) {
      const st = app.state.cardStates[c.id];
      if (!st || st.status === 'new') {
        newQ.push(c);
      } else if (st.status === 'learning' || st.status === 'relearning') {
        learnQ.push({ c, due: st.due || 0 });
      } else if (st.status === 'review' && st.due <= now) {
        const rEst = computeRetrievability(st, now);
        // FSRS Desirable Difficulty ordering: prioritize cards closest to / below target retention
        const urgency = useFSRS && rEst !== null ? Math.abs(rEst - targetR) - (rEst < targetR ? 0.5 : 0) : (st.due || 0);
        dueQ.push({ c, due: st.due || 0, urgency });
      }
    }
    learnQ.sort((a, b) => a.due - b.due);
    dueQ.sort((a, b) => useFSRS ? (a.urgency - b.urgency) : (a.due - b.due));

    const todayLog = getTodayLog();
    const remainingNew = deckId === 'priority'
      ? newQ.length
      : Math.max(0, (app.state.settings.dailyNewLimit || 20) - (todayLog.newSeen || 0));

    // Interleaving (Kornell & Bjork 2008): round-robin across grammar/phrasal/markers/listening/bands when studying 'all'
    let pickedNew = newQ.slice(0, remainingNew);
    if (deckId === 'all' && remainingNew > 0) {
      const priorityDecks = ['grammar', 'phrasal', 'markers', 'listening', 'band1', 'band2', 'band3', 'band4', 'band5', 'band6'];
      const buckets = priorityDecks.map((dk) => newQ.filter((c) => c.deck === dk));
      pickedNew = [];
      let round = 0;
      while (pickedNew.length < remainingNew) {
        let addedAny = false;
        for (const b of buckets) {
          if (b[round] && pickedNew.length < remainingNew) {
            pickedNew.push(b[round]);
            addedAny = true;
          }
        }
        if (!addedAny) break;
        round++;
      }
    }

    const queue = [...learnQ.map((x) => x.c), ...dueQ.map((x) => x.c), ...pickedNew];
    if (queue.length === 0) {
      if (newQ.length > 0) {
        const extra = newQ.slice(0, 10);
        app.study = { deckId, queue: extra.slice(1), current: extra[0], flipped: false, confidence: null, rtMs: null, aloudDone: false, undoStack: [], doneInSession: 0, totalInitial: extra.length, extraMode: true };
        resetCardTimer();
        showToast('本日の新規上限に達していたため、追加10枚モードで開始します');
        render();
        return;
      }
      showToast('このデッキの復習予定カードはありません');
      return;
    }

    app.study = {
      deckId,
      queue: queue.slice(1),
      current: queue[0],
      flipped: false,
      confidence: null,
      rtMs: null,
      aloudDone: false,
      undoStack: [],
      doneInSession: 0,
      totalInitial: queue.length,
      extraMode: false
    };
    resetCardTimer();
    render();
  }

  function rateCurrentCard(rating) {
    if (!app.study || !app.study.current) return;
    const now = Date.now();
    const nowDate = new Date(now);
    const durMs = getElapsedCardMs();
    const rtMs = app.study.rtMs || durMs;
    const conf = app.study.confidence || 2;
    const mode = app.state.settings.studyMode || 'en2ja';
    const aloud = app.study.aloudDone ? 1 : 0;
    const card = app.study.current;
    const prevState = app.state.cardStates[card.id]
      ? { ...app.state.cardStates[card.id], lapseDelays: [...(app.state.cardStates[card.id].lapseDelays || [])] }
      : null;
    const curState = getCardState(card.id);
    const wasNew = !prevState || prevState.status === 'new';
    const prevReviewedAt = curState.lastReviewedAt || null;
    const elapsedMs = prevReviewedAt ? Math.max(0, now - prevReviewedAt) : null;

    // Evaluate Response Time x Confidence mastery (ARTS + Hypercorrection Effect)
    const rtMeta = evaluateRTConfidence(card, rtMs, conf, rating, mode);
    const { nextState } = computeNextSM2(curState, rating, rtMeta);

    // Per-card memory & RT x Confidence mastery tracking
    nextState.firstSeenAt = curState.firstSeenAt || now;
    nextState.lastReviewedAt = now;
    nextState.totalStudyMs = (curState.totalStudyMs || 0) + durMs;
    nextState.totalReviews = (curState.totalReviews || 0) + 1;
    nextState.lapseDelays = [...(curState.lapseDelays || [])];
    nextState.lastRTMs = rtMs;
    nextState.lastConf = conf;
    nextState.lastQuadrant = rtMeta.quadrant;
    nextState.masteryScore = Math.max(0, Math.min(100, (curState.masteryScore || 0) + rtMeta.scoreDelta));
    nextState.autoStreak = rtMeta.quadrant === 'auto' ? (curState.autoStreak || 0) + 1 : 0;
    if (rtMeta.isHyperErr) {
      nextState.hyperErrors = (curState.hyperErrors || 0) + 1;
      nextState.starred = true; // Auto-prioritize high-confidence errors for hypercorrection reinforcement
    }

    // Milestones: Graduated (1d+), Mid-term (7d+), Long-term (21d+)
    if (nextState.status === 'review' && !nextState.graduatedAt) {
      nextState.graduatedAt = now;
      nextState.studyMsToGrad = nextState.totalStudyMs;
      nextState.elapsedMsToGrad = Math.max(0, now - nextState.firstSeenAt);
      nextState.repsToGrad = nextState.totalReviews;
    }
    if (nextState.status === 'review' && nextState.interval >= 7 && !nextState.retained7At) {
      nextState.retained7At = now;
      nextState.studyMsTo7d = nextState.totalStudyMs;
      nextState.elapsedMsTo7d = Math.max(0, now - nextState.firstSeenAt);
    }
    if (nextState.status === 'review' && nextState.interval >= 21 && !nextState.masteredAt) {
      nextState.masteredAt = now;
      nextState.studyMsToMaster = nextState.totalStudyMs;
      nextState.elapsedMsToMaster = Math.max(0, now - nextState.firstSeenAt);
    }

    // Forgetting (lapse) detection
    const hadPriorMemory = (curState.status === 'review') || (curState.status === 'learning' && curState.step >= 1) || ((curState.reps || 0) > 0);
    const isLapse = (rating === 1) && hadPriorMemory && (elapsedMs !== null && elapsedMs > 0);
    if (isLapse) {
      nextState.lapseDelays.push(elapsedMs);
      if (nextState.lapseDelays.length > 25) nextState.lapseDelays.shift();
    }

    const eventObj = {
      cid: card.id,
      dk: card.deck,
      ts: now,
      r: rating,
      dur: durMs,
      rt: rtMs,
      cf: conf,
      sp: rtMeta.speedTier,
      mq: rtMeta.quadrant,
      ms: nextState.masteryScore,
      md: mode,
      al: aloud,
      fs: Number((nextState.fsrsS || 0).toFixed(2)),
      fd: Number((nextState.fsrsD || 5).toFixed(2)),
      ps: curState.status,
      ns: nextState.status,
      ivl: nextState.interval || 0,
      el: elapsedMs,
      lp: isLapse ? 1 : 0,
      hr: nowDate.getHours(),
      dow: nowDate.getDay(),
      hol: isHolidayOrWeekend(nowDate) ? 1 : 0
    };

    app.study.undoStack.push({
      card,
      prevState,
      wasNew,
      rating,
      durMs,
      eventTs: now,
      prevQueue: [...app.study.queue]
    });
    if (app.study.undoStack.length > 20) app.study.undoStack.shift();

    app.state.cardStates[card.id] = nextState;
    if (!Array.isArray(app.state.reviewEvents)) app.state.reviewEvents = [];
    app.state.reviewEvents.push(eventObj);

    const log = getTodayLog();
    log.reviewed++;
    log.studyMs = (log.studyMs || 0) + durMs;
    if (wasNew) log.newSeen = (log.newSeen || 0) + 1;
    if (rating === 1) log.again++;
    else if (rating === 2) log.hard++;
    else if (rating === 3) log.good++;
    else log.easy++;

    if (rtMeta.isHyperErr) {
      showToast('🔥 高自信エラー検出！超修正効果で記憶定着UP（★優先登録済）');
    } else if (rtMeta.quadrant === 'auto') {
      showToast(`🟢 自動化判定（${(rtMs / 1000).toFixed(1)}秒 × 高自信）間隔最適化！`);
    }

    if (nextState.status === 'learning' || nextState.status === 'relearning') {
      const pos = rating === 1 ? Math.min(2, app.study.queue.length) : Math.min(6, app.study.queue.length);
      app.study.queue.splice(pos, 0, card);
    } else {
      app.study.doneInSession++;
    }

    app.study.current = app.study.queue.shift() || null;
    app.study.flipped = false;
    app.study.confidence = null;
    app.study.rtMs = null;
    app.study.aloudDone = false;
    stopSpeech();
    resetCardTimer();
    scheduleSave();
    render();
  }

  function undoLastRating() {
    if (!app.study || !app.study.undoStack.length) return;
    const snap = app.study.undoStack.pop();
    if (snap.prevState) {
      app.state.cardStates[snap.card.id] = snap.prevState;
    } else {
      delete app.state.cardStates[snap.card.id];
    }
    if (Array.isArray(app.state.reviewEvents) && app.state.reviewEvents.length) {
      const lastIdx = app.state.reviewEvents.length - 1;
      if (app.state.reviewEvents[lastIdx].ts === snap.eventTs && app.state.reviewEvents[lastIdx].cid === snap.card.id) {
        app.state.reviewEvents.pop();
      }
    }
    const log = getTodayLog();
    log.reviewed = Math.max(0, log.reviewed - 1);
    log.studyMs = Math.max(0, (log.studyMs || 0) - (snap.durMs || 0));
    if (snap.wasNew) log.newSeen = Math.max(0, (log.newSeen || 1) - 1);
    if (snap.rating === 1) log.again = Math.max(0, log.again - 1);
    else if (snap.rating === 2) log.hard = Math.max(0, log.hard - 1);
    else if (snap.rating === 3) log.good = Math.max(0, log.good - 1);
    else log.easy = Math.max(0, log.easy - 1);

    app.study.current = snap.card;
    app.study.queue = snap.prevQueue;
    app.study.flipped = false;
    app.study.confidence = null;
    app.study.rtMs = null;
    app.study.aloudDone = false;
    app.study.doneInSession = Math.max(0, app.study.doneInSession - 1);
    resetCardTimer();
    scheduleSave();
    showToast('直前の評価を取り消しました');
    render();
  }

  function toggleStarCard(cardId) {
    const st = getCardState(cardId);
    st.starred = !st.starred;
    app.state.cardStates[cardId] = st;
    scheduleSave();
    showToast(st.starred ? '★ 優先・苦手リストに追加しました' : '優先リストから解除しました');
  }

  /* ======================== ASMR WEB AUDIO & HUSKY WHISPER SPEECH ENGINE ======================== */
  const VOICE_PRESETS = {
    standard:     { id: 'standard',     label: '🔊 標準クリア',       desc: '昼間学習向けの明瞭な発音' },
    asmr_husky:   { id: 'asmr_husky',   label: '🌙 女性ハスキー囁き', desc: '低めトーン×ゆっくり×微細な囁きエア（ASMR）' },
    asmr_whisper: { id: 'asmr_whisper', label: '🍃 極柔ウィスパー',   desc: '超スロー×小音量×長めの呼吸ポーズ（入眠用）' },
    soft_female:  { id: 'soft_female',  label: '🎀 柔らか女性ボイス', desc: '環境音なし・落ち着いた低め女性トーン' }
  };

  const AMBIENCE_MODES = [
    { id: 'breath', label: '🌬️ 囁きエア' },
    { id: 'rain',   label: '🌧️ 静かな雨音' },
    { id: 'brown',  label: '🌊 ブラウンノイズ' },
    { id: 'warm',   label: '✨ 夜パッド' },
    { id: 'off',    label: '🔇 なし' }
  ];

  // Ranked natural female English voices across mobile and desktop speech engines
  const FEMALE_VOICE_RANK = [
    'ava', 'zoe', 'serena', 'moira', 'fiona', 'tessa', 'stephanie',
    'samantha', 'karen', 'martha', 'allison', 'susan', 'nicky',
    'shelley', 'sandy', 'flo', 'jenny', 'aria', 'sonia', 'libby',
    'google uk english female', 'google us english', 'zira', 'victoria', 'kate'
  ];
  const MALE_VOICE_RE = /\b(daniel|alex|fred|ralph|albert|junior|aaron|arthur|oliver|gordon|rishi|david|mark|george|ryan|guy|male)\b/i;

  const asmrAudio = {
    ctx: null,
    masterGain: null,
    nodes: [],
    activeMode: null,
    tempOwned: false,
    baseVol: 0.25,

    ensureCtx() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!this.ctx) this.ctx = new AC();
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    },

    makeNoiseBuffer(ctx, type) {
      const sr = ctx.sampleRate;
      const len = sr * 3;
      const buf = ctx.createBuffer(2, len, sr);
      for (let ch = 0; ch < 2; ch++) {
        const out = buf.getChannelData(ch);
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          if (type === 'brown') {
            last = (last + 0.02 * w) / 1.02;
            out[i] = last * 3.2;
          } else {
            // Paul Kellet pink noise approximation
            b0 = 0.99886 * b0 + w * 0.0555179;
            b1 = 0.99332 * b1 + w * 0.0750759;
            b2 = 0.96900 * b2 + w * 0.1538520;
            b3 = 0.86650 * b3 + w * 0.3104856;
            b4 = 0.55000 * b4 + w * 0.5329522;
            b5 = -0.7616 * b5 - w * 0.0168980;
            out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.055;
            b6 = w * 0.115926;
          }
          // Smooth crossfade at loop edges to avoid clicks
          if (i < 2400) out[i] *= i / 2400;
          else if (i > len - 2400) out[i] *= (len - i) / 2400;
        }
      }
      return buf;
    },

    start(mode, vol = 0.26, isTemp = false) {
      if (!mode || mode === 'off') { this.stop(0.3); return; }
      const ctx = this.ensureCtx();
      if (!ctx) return;
      if (this.activeMode === mode && this.masterGain) {
        this.baseVol = vol;
        if (!isTemp) this.tempOwned = false;
        this.setVolume(vol);
        return;
      }
      this.stopNow();
      this.activeMode = mode;
      this.tempOwned = isTemp;
      this.baseVol = vol;

      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, ctx.currentTime);
      master.gain.linearRampToValueAtTime(Math.max(0.01, vol * 0.35), ctx.currentTime + 0.7);
      master.connect(ctx.destination);
      this.masterGain = master;
      this.nodes = [];

      if (mode === 'warm') {
        const freqs = [174, 261.63, 329.63];
        const lpf = ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency.value = 460;
        lpf.connect(master);
        freqs.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = f;
          g.gain.value = idx === 0 ? 0.22 : 0.11;
          osc.connect(g).connect(lpf);
          osc.start();
          this.nodes.push(osc);
        });
        // Slow calming breathing LFO
        const lfo = ctx.createOscillator();
        const lfoG = ctx.createGain();
        lfo.frequency.value = 0.12;
        lfoG.gain.value = 0.03;
        lfo.connect(lfoG).connect(master.gain);
        lfo.start();
        this.nodes.push(lfo);
      } else {
        const src = ctx.createBufferSource();
        src.buffer = this.makeNoiseBuffer(ctx, mode === 'brown' ? 'brown' : 'pink');
        src.loop = true;

        if (mode === 'breath') {
          // Close-mic ASMR breath-air texture: warm whisper band + slow breathing swell
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 1850;
          bp.Q.value = 0.75;
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 3400;
          src.connect(bp).connect(lp).connect(master);

          const lfo = ctx.createOscillator();
          const lfoG = ctx.createGain();
          lfo.frequency.value = 0.16;
          lfoG.gain.value = Math.max(0.005, vol * 0.07);
          lfo.connect(lfoG).connect(master.gain);
          lfo.start();
          this.nodes.push(lfo);
        } else if (mode === 'rain') {
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 1500;
          const hs = ctx.createBiquadFilter();
          hs.type = 'highshelf';
          hs.frequency.value = 2800;
          hs.gain.value = -5;
          src.connect(lp).connect(hs).connect(master);
        } else {
          // Deep brown noise
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 340;
          src.connect(lp).connect(master);
        }
        src.start();
        this.nodes.push(src);
      }
    },

    setVolume(vol) {
      this.baseVol = vol;
      if (this.ctx && this.masterGain) {
        try {
          this.masterGain.gain.setTargetAtTime(Math.max(0.001, vol * 0.35), this.ctx.currentTime, 0.25);
        } catch (_) {}
      }
    },

    pulseBreath(speaking) {
      if (!this.ctx || !this.masterGain || this.activeMode !== 'breath') return;
      const target = this.baseVol * (speaking ? 0.44 : 0.28);
      try {
        this.masterGain.gain.setTargetAtTime(Math.max(0.001, target), this.ctx.currentTime, 0.18);
      } catch (_) {}
    },

    stopNow() {
      for (const n of this.nodes) {
        try { n.stop(); } catch (_) {}
        try { n.disconnect(); } catch (_) {}
      }
      this.nodes = [];
      if (this.masterGain) {
        try { this.masterGain.disconnect(); } catch (_) {}
        this.masterGain = null;
      }
      this.activeMode = null;
      this.tempOwned = false;
    },

    stop(fadeSec = 0.5) {
      if (!this.ctx || !this.masterGain) { this.stopNow(); return; }
      const g = this.masterGain;
      const now = this.ctx.currentTime;
      try {
        g.gain.cancelScheduledValues(now);
        g.gain.setValueAtTime(g.gain.value, now);
        g.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      } catch (_) {}
      setTimeout(() => {
        if (this.masterGain === g) this.stopNow();
      }, Math.round(fadeSec * 1000) + 60);
    }
  };

  function getEnglishVoices() {
    if (!('speechSynthesis' in window)) return [];
    const all = window.speechSynthesis.getVoices() || [];
    return all.filter((v) => v.lang && v.lang.toLowerCase().startsWith('en'));
  }

  function pickVoice(lang, preset = null) {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    const p = preset || app.state.settings.voicePreset || 'standard';
    const isJa = lang.toLowerCase().startsWith('ja');

    if (isJa) {
      const jaList = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith('ja'));
      const jaFemale = jaList.find((v) => /kyoko|o-ren|haruka|nanami|google 日本語|enhanced|premium/i.test(v.name));
      return jaFemale || jaList[0] || null;
    }

    // Respect explicit user-selected English voice
    const chosenName = app.state.settings.voiceName;
    if (chosenName) {
      const hit = voices.find((v) => v.name === chosenName);
      if (hit) return hit;
    }

    const target = lang.toLowerCase();
    const enAll = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith('en'));
    const exact = enAll.filter((v) => v.lang.toLowerCase().replace('_', '-') === target);
    const pool = exact.length ? exact : enAll;

    // For ASMR / soft female presets, strongly prefer warm natural female voices
    if (p === 'asmr_husky' || p === 'asmr_whisper' || p === 'soft_female') {
      // First check exact locale pool, then any English female voice
      for (const searchPool of [exact, enAll]) {
        for (const nameKey of FEMALE_VOICE_RANK) {
          const enhanced = searchPool.find((v) => v.name.toLowerCase().includes(nameKey) && /premium|enhanced/i.test(v.name));
          if (enhanced) return enhanced;
        }
        for (const nameKey of FEMALE_VOICE_RANK) {
          const found = searchPool.find((v) => v.name.toLowerCase().includes(nameKey));
          if (found) return found;
        }
        const nonMale = searchPool.find((v) => !MALE_VOICE_RE.test(v.name));
        if (nonMale) return nonMale;
      }
    }

    const preferred = pool.find((v) => /ava|zoe|samantha|serena|moira|daniel|karen|martha|enhanced|premium/i.test(v.name));
    return preferred || pool[0] || null;
  }

  function getActiveProsody(lang = null, volScale = 1.0) {
    const s = app.state.settings;
    const preset = s.voicePreset || 'standard';
    const baseRate = Number(s.speechRate || 0.95);
    const basePitch = Number(s.voicePitch ?? 0.78);
    const baseVol = Number(s.voiceVolume ?? 0.56);
    const isJa = (lang || '').toLowerCase().startsWith('ja');

    if (preset === 'asmr_husky') {
      return {
        preset,
        rate: isJa ? 0.85 : Math.max(0.62, Math.min(0.84, baseRate * 0.80)),
        pitch: Math.max(0.65, Math.min(1.15, basePitch)),
        volume: Math.max(0.05, Math.min(1.0, baseVol * volScale)),
        pauseMs: 260,
        useAmbience: true
      };
    }
    if (preset === 'asmr_whisper') {
      return {
        preset,
        rate: isJa ? 0.78 : Math.max(0.58, Math.min(0.74, baseRate * 0.72)),
        pitch: Math.max(0.68, Math.min(1.15, basePitch + 0.08)),
        volume: Math.max(0.05, Math.min(1.0, baseVol * 0.80 * volScale)),
        pauseMs: 420,
        useAmbience: true
      };
    }
    if (preset === 'soft_female') {
      return {
        preset,
        rate: Math.max(0.72, Math.min(0.92, baseRate * 0.90)),
        pitch: 0.90,
        volume: Math.max(0.1, Math.min(1.0, 0.82 * volScale)),
        pauseMs: 0,
        useAmbience: false
      };
    }
    return {
      preset: 'standard',
      rate: baseRate,
      pitch: 1.0,
      volume: Math.max(0.1, Math.min(1.0, 1.0 * volScale)),
      pauseMs: 0,
      useAmbience: false
    };
  }

  function stopSpeech(keepAmbience = false) {
    app.speechSeqId++;
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    app.speakingKey = null;
    if (!keepAmbience && !app.sleepPlayer.playing && asmrAudio.tempOwned) {
      asmrAudio.stop(0.45);
    }
  }

  function splitIntoBreathPhrases(text) {
    // Split on punctuation for calm ASMR whisper pacing
    const parts = String(text || '').split(/(?<=[,;:.!?—])\s+/).map((x) => x.trim()).filter(Boolean);
    return parts.length ? parts : [String(text || '').trim()];
  }

  function speakText(text, key = null, onEnd = null, opts = {}) {
    if (!('speechSynthesis' in window)) {
      showToast('このブラウザは音声読み上げに未対応です');
      return;
    }
    const clean = String(text || '').trim();
    if (!clean) { if (onEnd) onEnd(); return; }

    const keepAmb = Boolean(opts.keepAmbience || app.sleepPlayer.playing);
    stopSpeech(keepAmb);
    const seq = app.speechSeqId;
    const lang = opts.lang || app.state.settings.accent || 'en-US';
    const prosody = getActiveProsody(lang, opts.volScale ?? 1.0);
    const voice = pickVoice(lang, prosody.preset);
    const phrases = (prosody.pauseMs > 0 && !opts.noSplit && clean.length > 28)
      ? splitIntoBreathPhrases(clean)
      : [clean];

    // Gently engage ASMR breath/ambience bed when an ASMR preset is selected
    const ambMode = app.state.settings.asmrAmbience || 'breath';
    if (prosody.useAmbience && ambMode !== 'off' && !app.sleepPlayer.playing) {
      asmrAudio.start(ambMode, Number(app.state.settings.asmrAmbienceVol ?? 0.26), true);
    }

    app.speakingKey = key;
    let idx = 0;

    const finish = () => {
      if (seq !== app.speechSeqId) return;
      if (app.speakingKey === key) app.speakingKey = null;
      asmrAudio.pulseBreath(false);
      if (!keepAmb && !app.sleepPlayer.playing && asmrAudio.tempOwned) {
        asmrAudio.stop(0.6);
      }
      if (onEnd) onEnd();
    };

    const nextPhrase = () => {
      if (seq !== app.speechSeqId) return;
      if (idx >= phrases.length) { finish(); return; }
      const part = phrases[idx++];
      const utter = new SpeechSynthesisUtterance(part);
      utter.lang = lang;
      utter.rate = opts.rate ?? prosody.rate;
      utter.pitch = opts.pitch ?? prosody.pitch;
      utter.volume = prosody.volume;
      if (voice) utter.voice = voice;
      utter.onstart = () => asmrAudio.pulseBreath(true);
      utter.onend = () => {
        if (seq !== app.speechSeqId) return;
        asmrAudio.pulseBreath(false);
        if (idx < phrases.length && prosody.pauseMs > 0) {
          setTimeout(nextPhrase, prosody.pauseMs);
        } else {
          nextPhrase();
        }
      };
      utter.onerror = () => finish();
      window.speechSynthesis.speak(utter);
    };

    nextPhrase();
  }

  // Hijikata (2005): Speak chunks with deliberate cognitive-integration pauses between chunks
  function speakChunksWithPauses(chunksStr, key = null, onEnd = null, pauseMs = 560) {
    if (!('speechSynthesis' in window)) {
      showToast('このブラウザは音声読み上げに未対応です');
      return;
    }
    const parts = String(chunksStr || '')
      .split(/\s*\/\s*/)
      .map((c) => c.replace(/^\[|\]$/g, '').trim())
      .filter(Boolean);
    if (!parts.length) { if (onEnd) onEnd(); return; }

    stopSpeech(app.sleepPlayer.playing);
    const seq = app.speechSeqId;
    const lang = app.state.settings.accent || 'en-US';
    const prosody = getActiveProsody(lang, 1.0);
    const voice = pickVoice(lang, prosody.preset);
    app.speakingKey = key;
    let idx = 0;

    const next = () => {
      if (seq !== app.speechSeqId) return;
      if (idx >= parts.length) {
        if (app.speakingKey === key) app.speakingKey = null;
        if (onEnd) onEnd();
        return;
      }
      const utter = new SpeechSynthesisUtterance(parts[idx++]);
      utter.lang = lang;
      utter.rate = Math.min(prosody.rate, 0.90);
      utter.pitch = prosody.pitch;
      utter.volume = prosody.volume;
      if (voice) utter.voice = voice;
      utter.onend = () => {
        if (seq !== app.speechSeqId) return;
        if (idx < parts.length) setTimeout(next, pauseMs);
        else next();
      };
      utter.onerror = () => {
        if (app.speakingKey === key) app.speakingKey = null;
        if (onEnd) onEnd();
      };
      window.speechSynthesis.speak(utter);
    };
    next();
  }

  // Chang & Millett (2015): Assisted Reading (Listening-While-Reading with live sentence highlight)
  function playReadingSequentially(passage, startIdx = 0) {
    const flat = [];
    passage.docs.forEach((doc, dIdx) => {
      doc.sentences.forEach((s, sIdx) => {
        flat.push({ dIdx, sIdx, skey: `${dIdx}-${sIdx}`, fullKey: `r-${passage.id}-${dIdx}-${sIdx}`, s });
      });
    });
    if (!flat.length) return;
    let cur = Math.max(0, Math.min(startIdx, flat.length - 1));
    const runId = app.speechSeqId + 1;

    const step = () => {
      if (cur >= flat.length || app.activeReadingId !== passage.id) {
        app.speakingKey = null;
        render();
        return;
      }
      const item = flat[cur];
      if (app.readingFocusMode) app.readingFocusIdx = cur;
      app.speakingKey = item.fullKey;
      render();
      const el = document.getElementById(`sent-${item.skey}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });

      speakText(item.s.en, item.fullKey, () => {
        if (app.activeReadingId !== passage.id) return;
        cur++;
        if (cur < flat.length) {
          const pause = app.state.settings.voicePreset.startsWith('asmr') ? 680 : 420;
          const expectSeq = app.speechSeqId;
          setTimeout(() => {
            if (app.speechSeqId === expectSeq) step();
          }, pause);
        } else {
          app.speakingKey = null;
          render();
          showToast('音声同時読みが完了しました');
        }
      }, { keepAmbience: app.state.settings.voicePreset.startsWith('asmr') });
    };
    if (runId) step();
  }

  /* ======================== THEME ======================== */
  function applyTheme() {
    const mode = app.state.settings.theme || 'auto';
    const isDark = mode === 'dark' || (mode === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', isDark);
    const btn = $('#btnTheme');
    if (btn) btn.textContent = isDark ? '☀' : '☾';
    const accBtn = $('#btnAccent');
    if (accBtn) accBtn.textContent = app.state.settings.accent === 'en-GB' ? 'UK' : 'US';
    const asmrBtn = $('#btnSleepAsmr');
    if (asmrBtn) {
      const isAsmr = (app.state.settings.voicePreset || 'standard').startsWith('asmr') || app.sleepPlayer.playing;
      asmrBtn.classList.toggle('asmr-on', isAsmr);
      asmrBtn.textContent = isAsmr ? '🌙' : '🎧';
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isDark ? '#0F1216' : '#0F766E');
  }

  /* ======================== RENDER: TAB 1 SRS STUDY ======================== */
  function renderAnkiHome() {
    const log = getTodayLog();
    const streak = calcStreak();
    const goal = app.state.settings.dailyGoal || 30;
    const doneToday = (log.reviewed || 0) + (log.drills || 0) + (log.readings || 0) * 5;
    const pct = Math.min(100, Math.round((doneToday / goal) * 100));
    const dashOffset = 150.8 * (1 - pct / 100);

    let autoTotal = 0;
    let studiedTotal = 0;
    for (const k in app.state.cardStates) {
      const s = app.state.cardStates[k];
      if (s.status !== 'new') studiedTotal++;
      if (getMasteryStage(s).code === 'auto') autoTotal++;
    }

    const fs = computeFourStrands();
    const schedLabel = (app.state.settings.scheduler || 'fsrs') === 'fsrs'
      ? `FSRS適応 (目標${Math.round((app.state.settings.targetRetention || 0.9) * 100)}%)`
      : 'SM-2 + RT補正';

    const deckCardHtml = (d) => {
      const c = getDeckCounts(d.id);
      if (d.id === 'custom' && c.total === 0) return '';
      return `
        <button class="deck-card ${d.featured ? 'featured' : ''}" data-start-deck="${d.id}">
          <div class="deck-info">
            <div class="deck-name">${esc(d.name)}</div>
            <div class="deck-desc">${esc(d.desc)} ・ 全${c.total.toLocaleString()}枚</div>
          </div>
          <div class="deck-counts">
            ${c.newToday > 0 ? `<span class="cnt-pill cnt-new" title="新規">${c.newToday}</span>` : ''}
            ${c.learn > 0 ? `<span class="cnt-pill cnt-learn" title="学習中">${c.learn}</span>` : ''}
            ${c.due > 0 ? `<span class="cnt-pill cnt-due" title="復習">${c.due}</span>` : ''}
            ${c.newToday === 0 && c.learn === 0 && c.due === 0 ? `<span class="cnt-pill cnt-zero">完了</span>` : ''}
          </div>
        </button>
      `;
    };

    const coreDecks = DECKS.filter((d) => d.group === 'core').map(deckCardHtml).join('');
    const suppDecks = DECKS.filter((d) => d.group === 'supplement').map(deckCardHtml).join('');
    const vocabDecks = DECKS.filter((d) => d.group === 'vocab').map(deckCardHtml).join('');
    const customDeck = DECKS.filter((d) => d.group === 'custom').map(deckCardHtml).join('');

    return `
      <section class="summary-hero">
        <div class="hero-metrics">
          <div class="metric-item">
            <span class="metric-val">${log.reviewed}</span>
            <span class="metric-lbl">今日の復習</span>
          </div>
          <div class="metric-item">
            <span class="metric-val">${streak}日</span>
            <span class="metric-lbl">連続学習</span>
          </div>
          <div class="metric-item">
            <span class="metric-val">${studiedTotal.toLocaleString()}</span>
            <span class="metric-lbl">学習済カード</span>
          </div>
          <div class="metric-item">
            <span class="metric-val">${autoTotal.toLocaleString()}</span>
            <span class="metric-lbl">🟢 自動化</span>
          </div>
        </div>
        <div class="ring-wrap" title="今日の学習目標 ${doneToday}/${goal}">
          <svg width="60" height="60" viewBox="0 0 60 60">
            <circle cx="30" cy="30" r="24" fill="none" stroke="var(--surface-2)" stroke-width="6"></circle>
            <circle cx="30" cy="30" r="24" fill="none" stroke="var(--primary)" stroke-width="6"
              stroke-linecap="round" stroke-dasharray="150.8" stroke-dashoffset="${dashOffset.toFixed(1)}"></circle>
          </svg>
          <span class="ring-label">${pct}%</span>
        </div>
      </section>

      <section class="panel" style="padding:12px 14px;margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <span style="font-size:12.5px;font-weight:800;">⚖️ 最短習得 4 Strands（直近7日・理想25%均等）</span>
          <span class="badge badge-primary">${schedLabel}</span>
        </div>
        <div class="strands-grid">
          ${fs.strands.map((st) => `
            <div class="strand-card">
              <div style="display:flex;justify-content:space-between;font-size:11px;font-weight:700;margin-bottom:4px;">
                <span>${st.name}</span>
                <span>${st.pct}%</span>
              </div>
              <div class="bar-track" style="height:5px;"><div class="bar-fill" style="width:${Math.min(100, st.pct * 2.5)}%;background:${st.pct >= 18 ? 'var(--good)' : 'var(--primary)'};"></div></div>
            </div>
          `).join('')}
        </div>
        <div style="font-size:11.5px;color:var(--text-2);margin-top:8px;">
          💡 <strong>次のおすすめ：</strong>${fs.hasData ? esc(fs.weakest.tip) : 'まずは「全デッキ統合復習（交互学習）」で10枚解いてみましょう'}
        </div>
      </section>

      <div style="display:flex;gap:6px;align-items:center;font-size:11px;color:var(--text-3);margin:0 2px 10px;flex-wrap:wrap;">
        <span class="cnt-pill cnt-new" style="font-size:10px;padding:1px 6px;">青=新規</span>
        <span class="cnt-pill cnt-learn" style="font-size:10px;padding:1px 6px;">黄=学習中</span>
        <span class="cnt-pill cnt-due" style="font-size:10px;padding:1px 6px;">緑=復習</span>
        <span style="margin-left:auto;">交互学習＋回答時間×自信度で自動最適化</span>
      </div>

      <div class="deck-list">${coreDecks}</div>

      <div class="section-label">句動詞・論理マーカーデッキ</div>
      <div class="deck-list">${suppDecks}</div>

      <div class="section-label">英単語 6レベル（基礎〜上級・技術）</div>
      <div class="deck-list">${vocabDecks}</div>

      ${customDeck ? `<div class="section-label">マイデッキ</div><div class="deck-list">${customDeck}</div>` : ''}
    `;
  }

  function renderAnkiSession() {
    const s = app.study;
    const deck = DECKS.find((d) => d.id === s.deckId) || { name: '復習' };

    if (!s.current) {
      return `
        <div class="panel empty-state">
          <div style="font-size:38px;margin-bottom:8px;">✓</div>
          <h3>このセッションを完了しました！</h3>
          <p style="font-size:13px;margin:6px 0 18px;">「${esc(deck.name)}」の復習が終わりました。回答時間・自信度・記憶ログはすべて端末内へ保存されています。</p>
          <div class="btn-row" style="justify-content:center;">
            <button class="btn-primary" style="width:auto;padding:12px 24px;" id="btnExitStudy">デッキ一覧へ戻る</button>
          </div>
        </div>
      `;
    }

    const c = s.current;
    const st = getCardState(c.id);
    const mode = app.state.settings.studyMode || 'en2ja';
    const isSentence = c.front.length > 26 || c.front.includes(' ');
    const pct = Math.min(100, Math.round((s.doneInSession / Math.max(1, s.totalInitial)) * 100));
    const mastery = getMasteryStage(st);
    const estR = computeRetrievability(st);

    // Build prompt according to studyMode (en2ja / cloze / ja2en)
    let frontHtml = `<div class="card-front-word ${isSentence ? 'sentence-mode' : ''}">${esc(c.front)}</div>`;
    let modeNote = '';
    if (mode === 'cloze') {
      const clozeHtml = buildClozePrompt(c);
      if (clozeHtml) {
        const shortJa = (c.meaning || '').split('\n')[0];
        frontHtml = `
          <div class="card-front-word sentence-mode" style="font-family:var(--font-serif);font-size:18px;margin:14px 0 10px;">${clozeHtml}</div>
          <div style="font-size:12.5px;color:var(--text-2);background:var(--surface-2);padding:8px 11px;border-radius:9px;">
            <strong>ヒント：</strong>${esc(shortJa)}
          </div>
        `;
      } else {
        modeNote = '※このカードは通常形式で表示しています';
      }
    } else if (mode === 'ja2en' && !c.front.startsWith('[')) {
      const shortJa = (c.meaning || '').split('\n')[0];
      frontHtml = `
        <div style="font-size:11px;font-weight:800;color:var(--primary);text-align:center;margin-top:6px;">日本語 → 英語を想起（産出トレーニング）</div>
        <div class="card-front-word sentence-mode" style="text-align:center;margin:12px 0;">${esc(shortJa)}</div>
      `;
    }

    // Compute RT x Confidence preview diagnostics when flipped
    const conf = s.confidence || 2;
    const rtMs = s.rtMs || 3500;
    const previewGood = evaluateRTConfidence(c, rtMs, conf, 3, mode);
    const previewEasy = evaluateRTConfidence(c, rtMs, conf, 4, mode);
    const previewHard = evaluateRTConfidence(c, rtMs, conf, 2, mode);
    const previewAgain = evaluateRTConfidence(c, rtMs, conf, 1, mode);

    const p1 = computeNextSM2(st, 1, previewAgain).label;
    const p2 = computeNextSM2(st, 2, previewHard).label;
    const p3 = computeNextSM2(st, 3, previewGood).label;
    const p4 = computeNextSM2(st, 4, previewEasy).label;

    const confLabel = conf === 3 ? '⚡ 自信あり' : conf === 2 ? '🤔 あやふや' : '❓ わからない';
    const deckLabel = DECKS.find((d) => d.id === c.deck)?.name.split('（')[0] || c.deck;

    return `
      <div class="study-header">
        <button class="btn-secondary" id="btnExitStudy">← 終了</button>
        <div style="font-size:12px;font-weight:700;color:var(--text-2);text-align:center;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
          ${esc(deck.name)} ・ 残り ${s.queue.length + 1}
        </div>
        <button class="icon-btn" id="btnUndo" ${s.undoStack.length ? '' : 'disabled style="opacity:.4"'}>戻す</button>
      </div>

      <div class="mode-strip" role="group" aria-label="出題モード">
        <button class="mode-pill ${mode === 'en2ja' ? 'active' : ''}" data-smode="en2ja">英→日 認識</button>
        <button class="mode-pill ${mode === 'cloze' ? 'active' : ''}" data-smode="cloze">🧩 文脈穴埋め</button>
        <button class="mode-pill ${mode === 'ja2en' ? 'active' : ''}" data-smode="ja2en">🔁 日→英 産出</button>
      </div>

      <div class="study-progress-bar">
        <div class="study-progress-fill" style="width:${pct}%"></div>
      </div>

      <article class="flashcard" id="flashcardBox">
        <div>
          <div class="card-meta-row">
            <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
              <span class="badge badge-primary">${esc(deckLabel)}</span>
              ${st.status !== 'new' ? `<span class="badge ${mastery.cls}">${mastery.label} ${mastery.score}</span>` : ''}
              ${estR !== null ? `<span class="badge badge-muted" title="FSRS予想記憶保持率">R ${Math.round(estR * 100)}%</span>` : ''}
              <span class="timer-pill" id="liveCardTimer" title="回答時間の計測">⏱ 0:00</span>
            </div>
            <button class="icon-btn ${st.starred ? 'active' : ''}" id="btnStarCur" title="優先リストに登録">
              ${st.starred ? '★' : '☆'}
            </button>
          </div>

          ${frontHtml}
          ${modeNote ? `<div style="text-align:center;font-size:11px;color:var(--text-3);">${modeNote}</div>` : ''}

          ${!s.flipped && mode === 'en2ja' && c.audio && !c.front.startsWith('[') ? `
            <div class="audio-bar">
              <button class="audio-btn" data-speak="${esc(c.front)}">🔊 単語を発音</button>
            </div>
          ` : ''}

          ${s.flipped ? `
            ${mode !== 'en2ja' ? `<div style="text-align:center;font-size:22px;font-weight:800;color:var(--primary);margin-top:10px;">${esc(c.front)}</div>` : ''}
            ${c.ipa ? `<div class="card-ipa">${esc(c.ipa)}</div>` : ''}
            <hr class="card-divider" />

            <div class="rt-conf-strip">
              <span><strong>${(rtMs / 1000).toFixed(1)}秒</strong>（${previewGood.speedJp}）× ${confLabel}</span>
              <span class="badge ${previewGood.badgeCls}">正解時：${previewGood.quadLabel}</span>
            </div>

            ${conf === 3 ? `
              <div class="hyper-alert">
                <strong>💡 高自信チェック：</strong>もし意味・用法がズレていたら迷わず「もう一度」を押してください。高自信エラー直後の修正は最も記憶に定着します（超修正効果）。
              </div>
            ` : ''}

            <div class="card-meaning">${esc(c.meaning)}</div>

            <div class="card-detail-box">
              ${c.audio ? `<div class="card-detail-row"><strong>例文：</strong>${esc(c.audio)}</div>` : ''}
              ${c.phonetics ? `<div class="card-detail-row"><strong>音声変化：</strong>${esc(c.phonetics)}</div>` : ''}
              ${c.procedure ? `<div class="card-detail-row"><strong>聴解手順：</strong>${esc(c.procedure)}</div>` : ''}
            </div>

            <div class="audio-bar">
              ${!c.front.startsWith('[') ? `<button class="audio-btn" data-speak="${esc(c.front)}">🔊 単語</button>` : ''}
              ${c.audio ? `<button class="audio-btn" data-speak="${esc(c.audio)}">▶ 例文 (${app.state.settings.accent === 'en-GB' ? 'UK' : 'US'})</button>` : ''}
              <button class="aloud-btn ${s.aloudDone ? 'checked' : ''}" id="btnToggleAloud" title="声に出して音読すると記憶定着率が上がります（プロダクション効果）">
                ${s.aloudDone ? '🗣️ 音読済 ✓' : '🗣️ 声に出して音読'}
              </button>
            </div>
          ` : `
            <div style="text-align:center;margin-top:26px;font-size:12px;color:var(--text-3);">
              頭の中で思い出してから、下の<strong>「自信度」</strong>を選んで答え合わせ
            </div>
          `}
        </div>
      </article>

      <div class="study-actions">
        ${!s.flipped ? `
          <div class="conf-prompt">答えを見る前に今の自信度を選択（回答時間も同時確定）</div>
          <div class="conf-grid">
            <button class="conf-btn conf-low"  data-flip-conf="1"><span>❓ わからない</span><span class="sub">当てずっぽう</span></button>
            <button class="conf-btn conf-mid"  data-flip-conf="2"><span>🤔 あやふや</span><span class="sub">たぶん合ってる</span></button>
            <button class="conf-btn conf-high" data-flip-conf="3"><span>⚡ 自信あり</span><span class="sub">即答できた</span></button>
          </div>
        ` : `
          <div class="srs-grid">
            <button class="srs-btn srs-again" data-rate="1"><span>もう一度</span><span class="ivl">${p1}</span></button>
            <button class="srs-btn srs-hard"  data-rate="2"><span>難しい</span><span class="ivl">${p2}</span></button>
            <button class="srs-btn srs-good"  data-rate="3"><span>普通</span><span class="ivl">${p3}</span></button>
            <button class="srs-btn srs-easy"  data-rate="4"><span>簡単</span><span class="ivl">${p4}</span></button>
          </div>
          <div style="text-align:center;font-size:11px;color:var(--text-3);margin-top:8px;">
            間隔は回答速度(${previewGood.speedJp})×自信度(${confLabel.split(' ')[1]})で自動補正済（×${previewGood.ivlMult}）
          </div>
        `}
      </div>
    `;
  }

  /* ======================== RENDER: TAB 2 GRAMMAR ======================== */
  function renderGrammarTab() {
    const drills = app.bundle.grammarDrills || [];
    const refs = app.bundle.grammarRef || [];
    const solvedCount = Object.values(app.state.drillStates).filter((x) => x.correct).length;

    const seg = `
      <div class="seg-tabs">
        <button class="seg-btn ${app.grammarSub === 'drill' ? 'active' : ''}" data-gsub="drill">実践4択ドリル (${solvedCount}/${drills.length})</button>
        <button class="seg-btn ${app.grammarSub === 'ref' ? 'active' : ''}" data-gsub="ref">体系リファレンス (${refs.length}単元)</button>
      </div>
    `;

    if (app.grammarSub === 'ref') {
      const refHtml = refs.map((ch) => {
        const isOpen = app.openRefUnits.has(ch.id);
        return `
          <div class="accordion-item">
            <button class="accordion-trigger" data-toggle-ref="${ch.id}">
              <span>${ch.num}. ${esc(ch.title)}</span>
              <span style="color:var(--text-3);">${isOpen ? '−' : '+'}</span>
            </button>
            ${isOpen ? `
              <div class="accordion-body">
                ${ch.sections.map((sec) => `
                  <div class="ref-section">
                    <h4 class="ref-heading">${esc(sec.heading)}</h4>
                    <ul class="ref-ul">
                      ${sec.items.map((it) => `<li>${esc(it)}</li>`).join('')}
                    </ul>
                  </div>
                `).join('')}
                <div class="btn-row" style="margin-top:14px;">
                  <button class="btn-secondary" data-jump-drill="${ch.id}">この単元の4択ドリルへ →</button>
                  <button class="btn-secondary" data-start-deck="grammar">文法SRSカード復習</button>
                </div>
              </div>
            ` : ''}
          </div>
        `;
      }).join('');
      return seg + `<div style="font-size:12px;color:var(--text-3);margin-bottom:10px;">英文法 全15大単元＋補講の体系リファレンスを収録</div>` + refHtml;
    }

    // Sub-tab: 4-Choice Drills
    let filtered = drills.filter((q) => app.grammarUnitFilter === 'all' || q.unitId === app.grammarUnitFilter);
    if (app.grammarOnlyUnmastered) {
      filtered = filtered.filter((q) => !app.state.drillStates[q.id]?.correct);
    }

    const chips = `
      <div class="chip-strip">
        <button class="chip ${app.grammarUnitFilter === 'all' ? 'active' : ''}" data-gunit="all">全単元 (${drills.length})</button>
        <button class="chip ${app.grammarOnlyUnmastered ? 'active' : ''}" id="btnToggleUnmastered">未正解のみ</button>
        ${refs.map((r) => `<button class="chip ${app.grammarUnitFilter === r.id ? 'active' : ''}" data-gunit="${r.id}">${r.num}. ${esc(r.title.split('（')[0])}</button>`).join('')}
      </div>
    `;

    if (filtered.length === 0) {
      return seg + chips + `
        <div class="panel empty-state">
          <h3>対象の問題はすべて正解済みです！</h3>
          <p style="font-size:13px;">フィルタを解除すると全問を復習できます。</p>
          <button class="btn-secondary" id="btnResetDrillFilter">フィルタを解除</button>
        </div>
      `;
    }

    if (app.grammarDrillIdx >= filtered.length) app.grammarDrillIdx = 0;
    const q = filtered[app.grammarDrillIdx];
    const picked = app.grammarChoicePicked;
    const isAnswered = picked !== null;
    const letters = ['A', 'B', 'C', 'D'];
    const blankFill = isAnswered ? q.choices[q.answer] : '_____';
    const sentenceHtml = esc(q.sentence).replace('_____', `<span class="quiz-blank">${esc(blankFill)}</span>`);

    return seg + chips + `
      <div class="panel">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <div style="display:flex;gap:6px;align-items:center;">
            <span class="badge badge-primary">${esc(q.unitName)}</span>
            <span class="badge badge-muted">${esc(q.level)}</span>
          </div>
          <span style="font-size:12px;font-weight:700;color:var(--text-3);">${app.grammarDrillIdx + 1} / ${filtered.length}</span>
        </div>

        <div class="quiz-sentence">${sentenceHtml}</div>

        <div class="choice-list">
          ${q.choices.map((ch, idx) => {
            let cls = '';
            if (isAnswered) {
              if (idx === q.answer) cls = 'correct';
              else if (idx === picked) cls = 'wrong';
            }
            return `
              <button class="choice-btn ${cls}" data-pick-choice="${idx}" ${isAnswered ? 'disabled' : ''}>
                <span class="choice-letter">${letters[idx]}</span>
                <span>${esc(ch)}</span>
              </button>
            `;
          }).join('')}
        </div>

        ${isAnswered ? `
          <div class="explain-box">
            <div style="font-weight:800;margin-bottom:4px;color:${picked === q.answer ? 'var(--good)' : 'var(--again)'};">
              ${picked === q.answer ? '✓ 正解！' : `✗ 不正解（正解：${letters[q.answer]}. ${esc(q.choices[q.answer])}）`}
            </div>
            <div>${esc(q.explanation)}</div>
            <div style="margin-top:6px;color:var(--text-3);"><strong>和訳：</strong>${esc(q.translation)}</div>
          </div>
          <div class="btn-row" style="margin-top:12px;justify-content:space-between;">
            <button class="audio-btn" data-speak="${esc(q.audio)}">🔊 音声</button>
            <button class="btn-secondary" id="btnAddDrillToAnki">★ 復習カードに登録</button>
            <button class="btn-primary" style="width:auto;padding:10px 18px;font-size:14px;" id="btnNextDrill">次の問題 →</button>
          </div>
        ` : `
          <div style="display:flex;justify-content:space-between;margin-top:14px;">
            <button class="btn-secondary" id="btnPrevDrill">← 前へ</button>
            <button class="btn-secondary" id="btnNextDrill">スキップ →</button>
          </div>
        `}
      </div>
    `;
  }

  /* ======================== RENDER: TAB 3 READING (VOCAB & GRAMMAR WALL-BREAKER) ======================== */
  const CORE_BASIC_WORDS = new Set([
    'a','an','the','and','or','but','so','if','as','at','by','for','from','in','into','of','off','on','onto','out','over','to','up','with','about','after','before','under','near','next','then','than','that','this','these','those',
    'i','you','he','she','it','we','they','me','him','her','us','them','my','your','his','its','our','their','mine','yours','who','what','when','where','why','how','which',
    'be','am','is','are','was','were','been','being','have','has','had','do','does','did','will','would','can','could','may','might','must','shall','should','not','no','yes',
    'all','any','both','each','every','few','many','more','most','much','other','some','such','only','own','same','too','very','just','now','also','here','there','well','still','back','even','new','old','good','bad','big','small','long','short','high','low','first','last','one','two','three','four','five','six','seven','eight','nine','ten','twenty','thirty','forty','fifty','hundred',
    'go','get','make','take','see','come','think','look','want','give','use','find','tell','ask','work','seem','feel','try','leave','call','keep','let','begin','help','talk','turn','start','show','hear','play','run','move','live','read','write','sit','walk','drink','eat','open','close','sleep','wake','check','enjoy','smile','choose','finish','stay','need','know','say','said','went','got','made','took','came','saw','knew','chose','asked','walked','smiled','opened','checked','enjoyed',
    'day','time','year','week','month','hour','minute','minutes','morning','afternoon','evening','night','noon','today','sunday','monday','tuesday','wednesday','thursday','friday','saturday',
    'people','man','woman','friend','room','home','house','desk','window','water','coffee','phone','book','word','words','way','part','list','plan','task','tasks','work','life','mind','body','light','air','music','cup','glass','seat','drink','news','email','emails','team','clerk','cafe','station'
  ]);

  const GRAMMAR_CUES = new Set([
    'however','although','though','because','since','unless','until','while','whereas','whether','instead','therefore','moreover','furthermore','nevertheless','otherwise','provided','prior','before','after','during','without','within','through','between','against','despite','which','whose','whom','whereby'
  ]);

  function extractShortGloss(meaning) {
    if (!meaning) return '';
    let s = String(meaning).split('\n')[0];
    s = s.replace(/^(意味|訳|解説|構造|語法|コア|ポイント|用法)\s*[:：]\s*/i, '');
    s = s.replace(/【[^】]*】/g, '').replace(/\([^)]*\)|（[^）]*）/g, '').trim();
    const first = s.split(/[、,・;；。\/／]/)[0].trim();
    return first.length > 7 ? first.slice(0, 7) + '…' : first;
  }

  function isWordMasteredByUser(rawWord, card) {
    const lw = rawWord.toLowerCase();
    if (lw.length <= 2 || CORE_BASIC_WORDS.has(lw)) return true;
    if (app.readingClearedWords.has(lw)) return true;
    if (!card) return true;
    const st = app.state.cardStates[card.id];
    if (!st) return false;
    return st.status === 'review' || (st.reps || 0) >= 2 || (st.masteryScore || 0) >= 60;
  }

  // Hu & Nation (2000), Schmitt et al. (2011): Personal Lexical Coverage analyzer (95-98% target)
  function analyzePassageVocab(p) {
    let totalTokens = 0;
    let knownTokens = 0;
    const unknownMap = new Map();

    for (const doc of p.docs || []) {
      for (const s of doc.sentences || []) {
        const words = (s.en || '').match(/[A-Za-z][A-Za-z'-]*/g) || [];
        for (const w of words) {
          const lw = w.toLowerCase();
          totalTokens++;
          if (lw.length <= 2 || CORE_BASIC_WORDS.has(lw)) {
            knownTokens++;
            continue;
          }
          const card = lookupWordInDict(w);
          if (!card || isWordMasteredByUser(w, card)) {
            knownTokens++;
          } else {
            if (!unknownMap.has(card.id)) {
              unknownMap.set(card.id, {
                word: w,
                lw,
                card,
                gloss: extractShortGloss(card.meaning)
              });
            }
          }
        }
      }
    }

    const coveragePct = totalTokens ? Math.round((knownTokens / totalTokens) * 100) : 100;
    return {
      totalTokens,
      knownTokens,
      coveragePct,
      unknowns: Array.from(unknownMap.values())
    };
  }

  // Classify chunk role for visual syntax scaffolding (骨格 vs 接続・条件 vs 修飾)
  function classifyChunkRole(chunkText, idx) {
    const clean = chunkText.trim();
    const firstWord = (clean.replace(/^["'“”(\[]+/, '').split(/\s+/)[0] || '').toLowerCase().replace(/[^a-z]/g, '');
    if (/^(and|but|or|so|however|although|though|because|when|while|if|unless|whether|provided|before|after|since|which|who|that|instead|therefore|first|second|next|finally)$/i.test(firstWord)
      || /^after which|^prior to|^as of|^instead of/i.test(clean)) {
      return { cls: 'chunk-link', tag: '接続・流れ' };
    }
    if (/^(in|on|at|to|for|from|with|by|of|through|within|during|without|near|under|over|into|between|among|about)$/i.test(firstWord)) {
      return { cls: 'chunk-mod', tag: '修飾' };
    }
    if (idx === 0 || /\b(is|are|was|were|am|will|must|can|could|should|may|have|has|had|do|does|did|make|makes|take|takes|help|helps|start|starts|feel|feels|keep|keeps|reply|focus|read|wake|walk|walked|asked|chose|reviewed|submit|upload)\b/i.test(clean)) {
      return { cls: 'chunk-core', tag: '骨格' };
    }
    return { cls: 'chunk-mod', tag: '補足' };
  }

  function renderChunkChips(chunksStr) {
    const parts = String(chunksStr || '')
      .split(/\s*\/\s*/)
      .map((c) => c.replace(/^\[|\]$/g, '').trim())
      .filter(Boolean);
    if (!parts.length) return '';
    return `
      <div class="chunk-chips">
        ${parts.map((ck, idx) => {
          const role = classifyChunkRole(ck, idx);
          return `<span class="chunk-chip ${role.cls}"><span class="ck-tag">${role.tag}</span><span>${esc(ck)}</span></span>`;
        }).join('')}
      </div>
    `;
  }

  // Yanagisawa et al. (2020) & Abraham (2008): Smart L1 inline ruby glossing on unmastered words only
  function tokenizeSentence(text, opts = {}) {
    const showRuby = Boolean(opts.showRuby);
    const showGrammar = Boolean(opts.showGrammar);
    return text.split(/([A-Za-z][A-Za-z'-]*)/g).map((part) => {
      if (/^[A-Za-z][A-Za-z'-]*$/.test(part)) {
        const lw = part.toLowerCase();
        const hit = lookupWordInDict(part);
        const isCue = showGrammar && GRAMMAR_CUES.has(lw);
        if (showRuby && hit && !isWordMasteredByUser(part, hit)) {
          const gloss = extractShortGloss(hit.meaning);
          if (gloss) {
            return `<ruby class="word-tok in-dict has-ruby ${isCue ? 'gram-cue' : ''}" data-lookup="${esc(part)}"><rb>${esc(part)}</rb><rt>${esc(gloss)}</rt></ruby>`;
          }
        }
        return `<span class="word-tok ${hit ? 'in-dict' : ''} ${isCue ? 'gram-cue' : ''}" data-lookup="${esc(part)}">${esc(part)}</span>`;
      }
      return esc(part);
    }).join('');
  }

  function renderReadingTab() {
    const passages = app.bundle.readingPassages || [];
    if (app.activeReadingId) {
      const p = passages.find((x) => x.id === app.activeReadingId);
      if (p) return renderReadingDetail(p);
    }

    const levels = ['すべて', '超入門', '初級', '中級', '上級'];
    const cats = ['すべて', '超入門ストーリー', 'ビジネス実務', 'ダブルパッセージ', '技術・設計仕様', '上級論説'];

    const filtered = passages.filter((p) =>
      (app.readingLevel === 'すべて' || p.level === app.readingLevel) &&
      (app.readingCat === 'すべて' || p.category === app.readingCat)
    );

    const now = Date.now();
    return `
      <div class="insight-banner" style="margin-bottom:10px;">
        <strong>🧱 単語と文法の壁を消す4段階読解（論文準拠）：</strong><br>
        ① あなたの既知語から<strong>語彙カバー率（目安95〜98%）</strong>を自動診断 → ② 未習得語だけ<strong>自動ルビ</strong>＆事前プレ学習 → ③ <strong>色分けチャンク＆1文集中モード</strong> → ④ <strong>音声同時読み</strong>で負荷ゼロから段階ステップアップ。
      </div>

      <div class="btn-row" style="margin-bottom:10px;">
        <button class="btn-secondary" style="flex:1;display:flex;align-items:center;justify-content:center;gap:6px;" id="btnOpenSleepFromReading">
          🌙 寝る前 ASMR 女性ハスキー囁きリスニング
        </button>
      </div>

      <div class="chip-strip">
        ${levels.map((lv) => `<button class="chip ${app.readingLevel === lv ? 'active' : ''}" data-rlv="${esc(lv)}">${esc(lv)}</button>`).join('')}
      </div>
      <div class="chip-strip" style="margin-top:-2px;">
        ${cats.map((c) => `<button class="chip ${app.readingCat === c ? 'active' : ''}" data-rcat="${esc(c)}">${esc(c)}</button>`).join('')}
      </div>

      <div class="deck-list">
        ${filtered.map((p) => {
          const rs = app.state.readingStates[p.id];
          const isDue = rs && rs.due && rs.due <= now;
          const cov = analyzePassageVocab(p);
          const covCls = cov.coveragePct >= 95 ? 'badge-good' : cov.coveragePct >= 88 ? 'badge-primary' : 'badge-hard';
          const badge = !rs ? `<span class="cnt-pill cnt-new">未読</span>`
            : isDue ? `<span class="cnt-pill cnt-due">再読予定</span>`
            : `<span class="cnt-pill cnt-zero">${rs.bestScore}/${p.questions.length}問正解</span>`;
          return `
            <button class="deck-card ${p.level === '超入門' ? 'featured' : ''}" data-open-reading="${p.id}">
              <div class="deck-info">
                <div style="display:flex;gap:5px;margin-bottom:4px;flex-wrap:wrap;">
                  <span class="badge ${p.level === '超入門' ? 'badge-good' : 'badge-primary'}">${esc(p.level)}</span>
                  <span class="badge ${covCls}">語彙 ${cov.coveragePct}%${cov.unknowns.length ? ` (未知${cov.unknowns.length})` : ' ✓'}</span>
                  <span class="badge badge-muted">${p.wordCount}語・約${p.targetMinutes}分</span>
                </div>
                <div class="deck-name">${esc(p.title)}</div>
                <div class="deck-desc">${esc(p.enTitle)}</div>
              </div>
              <div class="deck-counts">${badge}</div>
            </button>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderReadingDetail(p) {
    const rs = app.state.readingStates[p.id] || { answers: {}, bestScore: 0, reps: 0, interval: 0, ease: 2.5, status: 'new', due: 0 };
    const letters = ['A', 'B', 'C', 'D'];
    const cov = analyzePassageVocab(p);
    const covOk = cov.coveragePct >= 95;

    // Flatten sentences for 1-sentence Focus Mode
    const flatSents = [];
    p.docs.forEach((doc, dIdx) => {
      doc.sentences.forEach((s, sIdx) => {
        flatSents.push({ doc, dIdx, sIdx, skey: `${dIdx}-${sIdx}`, fullKey: `r-${p.id}-${dIdx}-${sIdx}`, s });
      });
    });
    const fIdx = Math.max(0, Math.min(app.readingFocusIdx, Math.max(0, flatSents.length - 1)));
    app.readingFocusIdx = fIdx;

    // Determine active scaffold preset
    const activeScaffold = app.readingFocusMode ? 'focus'
      : (app.readingShowRuby && app.readingShowSlash) ? 'full'
      : (!app.readingShowRuby && app.readingShowSlash) ? 'chunk'
      : (!app.readingShowRuby && !app.readingShowSlash && !app.readingShowNote) ? 'raw'
      : 'custom';

    // Pre-reading Vocabulary Warm-up panel (Webb 2009 + Hu & Nation 2000)
    const prelearnHtml = `
      <section class="coverage-box">
        <div class="coverage-head">
          <div>
            <div style="font-size:12.5px;font-weight:800;">
              🧱 Step 1：単語の壁チェック（語彙カバー率 <span style="color:${covOk ? 'var(--good)' : 'var(--hard)'};">${cov.coveragePct}%</span>）
            </div>
            <div style="font-size:11px;color:var(--text-3);">
              ${covOk
                ? '論文基準（95〜98%）クリア！このままスムーズに読めます'
                : `目標95%まであと ${Math.max(1, cov.unknowns.length)}語 — 自動ルビONまたは下で30秒プレ確認すると一気に読めます`}
            </div>
          </div>
          ${cov.unknowns.length ? `
            <button class="mini-pill-btn" id="btnTogglePrelearn">${app.readingPrelearnOpen ? '閉じる ▲' : `未知語 ${cov.unknowns.length}語 ▼`}</button>
          ` : '<span class="badge badge-good">準備OK</span>'}
        </div>
        <div class="bar-track" style="height:6px;">
          <div class="bar-fill" style="width:${cov.coveragePct}%;background:${covOk ? 'var(--good)' : cov.coveragePct >= 88 ? 'var(--primary)' : 'var(--hard)'};"></div>
        </div>
        ${cov.unknowns.length && app.readingPrelearnOpen ? `
          <div class="prelearn-grid">
            ${cov.unknowns.slice(0, 12).map((u) => {
              const st = app.state.cardStates[u.card.id];
              const isStarred = Boolean(st?.starred);
              return `
                <div class="prelearn-chip">
                  <div class="prelearn-word-row">
                    <span class="prelearn-word" data-lookup="${esc(u.word)}" style="cursor:pointer;">${esc(u.word)}</span>
                    <button class="mini-pill-btn" data-speak="${esc(u.word)}" title="発音">🔊</button>
                  </div>
                  <div class="prelearn-gloss">${esc(u.gloss || u.card.meaning)}</div>
                  <div class="prelearn-mini-actions">
                    <button class="mini-pill-btn" data-clear-word="${esc(u.lw)}" title="この単語を知っているものとしてルビを外す">✓ 知ってる</button>
                    <button class="mini-pill-btn ${isStarred ? 'active' : ''}" data-star-word="${esc(u.card.id)}">${isStarred ? '★ 済' : '☆ 優先'}</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
          ${cov.unknowns.length > 12 ? `<div style="font-size:11px;color:var(--text-3);margin-top:6px;">ほか ${cov.unknowns.length - 12}語（本文上の自動ルビで即確認できます）</div>` : ''}
          <div class="btn-row" style="margin-top:8px;">
            <button class="btn-secondary" style="flex:1;padding:7px 10px;font-size:12px;" id="btnStarAllUnknown">★ 未知語 ${cov.unknowns.length}語をまとめて優先復習に登録</button>
          </div>
        ` : ''}
      </section>
    `;

    // Either 1-Sentence Focus Reader OR Full Passage Reader
    let bodyHtml = '';
    if (app.readingFocusMode && flatSents.length) {
      const cur = flatSents[fIdx];
      const isSp = app.speakingKey === cur.fullKey || app.speakingKey === `ck-${cur.fullKey}`;
      bodyHtml = `
        <section class="focus-reader-card ${isSp ? 'speaking' : ''}" id="sent-${cur.skey}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
            <span class="badge badge-primary">🎯 1文集中モード (${fIdx + 1} / ${flatSents.length}文)</span>
            <span style="font-size:11px;color:var(--text-3);">${esc(cur.doc.label)}</span>
          </div>
          <div class="sent-en ${app.readingShowRuby ? 'ruby-on' : ''}" style="font-size:18px;">
            ${tokenizeSentence(cur.s.en, { showRuby: app.readingShowRuby, showGrammar: true })}
          </div>

          <div class="btn-row" style="margin-top:12px;">
            <button class="audio-btn" data-speak-sent="${esc(cur.s.en)}" data-skey="${cur.fullKey}">🔊 この1文を聞く</button>
            <button class="audio-btn" data-speak-chunks="${esc(cur.s.chunks)}" data-skey="ck-${cur.fullKey}" title="チャンクの切れ目で間を置いて再生（Hijikata 2005）">⏸ チャンク間ポーズ朗読</button>
          </div>

          <div style="margin-top:12px;">
            <div style="font-size:11px;font-weight:800;color:var(--text-3);margin-bottom:4px;">🧩 文法の壁を分解（チャンク構造）</div>
            ${renderChunkChips(cur.s.chunks)}
          </div>

          <div class="sent-ja" style="margin-top:10px;padding:10px 12px;background:var(--surface-2);border-radius:10px;">
            <strong>和訳：</strong>${esc(cur.s.ja)}
          </div>
          ${cur.s.note ? `<div class="sent-note" style="margin-top:8px;">💡 文法ポイント：${esc(cur.s.note)}</div>` : ''}

          <div class="focus-nav">
            <button class="btn-secondary" id="btnFocusPrev" ${fIdx === 0 ? 'disabled style="opacity:.4"' : ''}>← 前の文</button>
            <span style="font-size:12px;font-weight:700;color:var(--text-2);">${fIdx + 1} / ${flatSents.length}</span>
            <button class="btn-primary" style="width:auto;padding:9px 18px;font-size:13.5px;" id="btnFocusNext" ${fIdx >= flatSents.length - 1 ? 'disabled style="opacity:.4"' : ''}>次の文 →</button>
          </div>
        </section>
      `;
    } else {
      bodyHtml = p.docs.map((doc, dIdx) => `
        <section class="reading-doc">
          <div class="doc-header">
            <div class="doc-label">${esc(doc.label)}</div>
            <div class="doc-meta">${esc(doc.meta)}</div>
          </div>
          ${doc.sentences.map((s, sIdx) => {
            const skey = `${dIdx}-${sIdx}`;
            const isEv = app.readingEvidence === skey;
            const isSp = app.speakingKey === `r-${p.id}-${skey}` || app.speakingKey === `ck-r-${p.id}-${skey}`;
            return `
              <div class="sent-block ${isEv ? 'evidence-hit' : ''} ${isSp ? 'speaking' : ''}" id="sent-${skey}">
                <div class="sent-en ${app.readingShowRuby ? 'ruby-on' : ''}">
                  ${tokenizeSentence(s.en, { showRuby: app.readingShowRuby, showGrammar: app.readingShowSlash || app.readingShowNote })}
                  <button class="icon-btn" style="height:24px;min-width:24px;padding:0 6px;font-size:11px;vertical-align:middle;margin-left:4px;"
                    data-speak-sent="${esc(s.en)}" data-skey="r-${p.id}-${skey}" title="この1文を再生">🔊</button>
                  ${app.readingShowSlash ? `
                    <button class="icon-btn" style="height:24px;min-width:24px;padding:0 6px;font-size:10px;vertical-align:middle;margin-left:2px;"
                      data-speak-chunks="${esc(s.chunks)}" data-skey="ck-r-${p.id}-${skey}" title="チャンク区切りポーズ再生">⏸</button>
                  ` : ''}
                </div>
                ${app.readingShowSlash ? `
                  ${renderChunkChips(s.chunks)}
                  <div class="sent-ja">${esc(s.ja)}</div>
                ` : ''}
                ${app.readingShowNote && s.note ? `<div class="sent-note">💡 ${esc(s.note)}</div>` : ''}
              </div>
            `;
          }).join('')}
        </section>
      `).join('');
    }

    const answeredCount = Object.keys(rs.answers || {}).length;
    const correctNow = p.questions.reduce((acc, q, idx) => acc + ((rs.answers || {})[idx] === q.answer ? 1 : 0), 0);

    const questionsHtml = p.questions.map((q, qIdx) => {
      const picked = (rs.answers || {})[qIdx];
      const done = picked !== undefined;
      return `
        <div class="panel">
          <div style="font-size:13px;font-weight:800;color:var(--primary);margin-bottom:4px;">Q${qIdx + 1}</div>
          <div style="font-weight:700;font-size:15px;margin-bottom:10px;">${esc(q.q)}</div>
          <div class="choice-list">
            ${q.choices.map((ch, cIdx) => {
              let cls = '';
              if (done) {
                if (cIdx === q.answer) cls = 'correct';
                else if (cIdx === picked) cls = 'wrong';
              }
              return `
                <button class="choice-btn ${cls}" data-r-ans="${qIdx}:${cIdx}">
                  <span class="choice-letter">${letters[cIdx]}</span>
                  <span>${esc(ch)}</span>
                </button>
              `;
            }).join('')}
          </div>
          ${done ? `
            <div class="explain-box">
              <div style="font-weight:800;margin-bottom:4px;color:${picked === q.answer ? 'var(--good)' : 'var(--again)'};">
                ${picked === q.answer ? '✓ 正解' : `✗ 不正解（正解：${letters[q.answer]}）`}
              </div>
              <div>${esc(q.explanation)}</div>
              ${q.evidence ? `<button class="btn-secondary" style="margin-top:8px;padding:6px 10px;font-size:12px;" data-show-evidence="${q.evidence[0]}-${q.evidence[1]}">根拠文をハイライト ↑</button>` : ''}
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    const r1 = computeNextSM2(rs, 1).label;
    const r2 = computeNextSM2(rs, 2).label;
    const r3 = computeNextSM2(rs, 3).label;
    const r4 = computeNextSM2(rs, 4).label;
    const curVoiceLbl = (VOICE_PRESETS[app.state.settings.voicePreset || 'standard'] || VOICE_PRESETS.standard).label;

    return `
      <div class="study-header">
        <button class="btn-secondary" id="btnCloseReading">← 一覧</button>
        <div style="font-size:12px;font-weight:700;color:var(--text-2);">${esc(p.level)} ・ ${esc(p.category)}</div>
        <button class="audio-btn" style="padding:6px 11px;font-size:12px;" id="btnPlayAssisted">▶ 音声同時読み</button>
      </div>

      <h2 style="margin:0 0 4px;font-size:18px;font-weight:800;">${esc(p.title)}</h2>
      <div style="font-size:11.5px;color:var(--text-3);margin-bottom:10px;">
        単語タップで即辞書引き ／ 現在の声質：<strong>${curVoiceLbl}</strong>
      </div>

      <div class="scaffold-bar" role="group" aria-label="読解補助レベル">
        <button class="scaffold-pill ${activeScaffold === 'full' ? 'active' : ''}" data-scaffold="full">🛟 フル補助<br><span style="font-size:9.5px;font-weight:600;">ルビ+文法</span></button>
        <button class="scaffold-pill ${activeScaffold === 'chunk' ? 'active' : ''}" data-scaffold="chunk">🧱 文法補助<br><span style="font-size:9.5px;font-weight:600;">チャンク色分</span></button>
        <button class="scaffold-pill ${activeScaffold === 'focus' ? 'active' : ''}" data-scaffold="focus">🎯 1文集中<br><span style="font-size:9.5px;font-weight:600;">ステップ読解</span></button>
        <button class="scaffold-pill ${activeScaffold === 'raw' ? 'active' : ''}" data-scaffold="raw">📖 本番素読み<br><span style="font-size:9.5px;font-weight:600;">補助なし</span></button>
      </div>

      <div class="btn-row" style="margin-bottom:10px;">
        <button class="chip ${app.readingShowRuby ? 'active' : ''}" id="btnToggleRuby">自動ルビ</button>
        <button class="chip ${app.readingShowSlash ? 'active' : ''}" id="btnToggleSlash">チャンク＆和訳</button>
        <button class="chip ${app.readingShowNote ? 'active' : ''}" id="btnToggleNote">文法解説</button>
        <button class="chip" id="btnCycleSpeed">速度 ${app.state.settings.speechRate}x</button>
        <button class="chip" id="btnStopAudio">■ 停止</button>
      </div>

      ${prelearnHtml}
      ${bodyHtml}

      <div class="section-label">理解度チェック（${answeredCount}/${p.questions.length}問回答・${correctNow}問正解）</div>
      ${questionsHtml}

      <div class="panel">
        <div class="panel-header" style="margin-bottom:6px;">
          <h3 class="panel-title">精読・音声同時読み SRS評価</h3>
          <button class="btn-secondary" style="padding:5px 10px;font-size:11px;" id="btnResetReadingQ">設問をリセット</button>
        </div>
        <div style="font-size:12px;color:var(--text-3);margin-bottom:12px;">次回の再読・シャドーイング予定を間隔反復アルゴリズムで記録します</div>
        <div class="srs-grid">
          <button class="srs-btn srs-again" data-rate-reading="1"><span>もう一度</span><span class="ivl">${r1}</span></button>
          <button class="srs-btn srs-hard"  data-rate-reading="2"><span>難しい</span><span class="ivl">${r2}</span></button>
          <button class="srs-btn srs-good"  data-rate-reading="3"><span>普通</span><span class="ivl">${r3}</span></button>
          <button class="srs-btn srs-easy"  data-rate-reading="4"><span>簡単</span><span class="ivl">${r4}</span></button>
        </div>
      </div>
    `;
  }

  /* ======================== RENDER: TAB 4 BROWSE & DICTIONARY ======================== */
  function renderBrowseTab() {
    const q = app.browseQuery.trim().toLowerCase();
    const matched = [];
    for (const c of app.cards) {
      if (app.browseDeck !== 'all') {
        if (app.browseDeck === 'priority') {
          const st = app.state.cardStates[c.id];
          if (!st || (!st.starred && (st.lapses || 0) < 2)) continue;
        } else if (c.deck !== app.browseDeck) {
          continue;
        }
      }
      if (app.browseStatus !== 'all') {
        const st = app.state.cardStates[c.id];
        if (app.browseStatus === 'new' && st && st.status !== 'new') continue;
        if (app.browseStatus === 'learning' && (!st || (st.status !== 'learning' && st.status !== 'relearning' && !(st.status === 'review' && st.interval < 21)))) continue;
        if (app.browseStatus === 'mastered' && (!st || st.status !== 'review' || st.interval < 21)) continue;
        if (app.browseStatus === 'starred' && (!st || !st.starred)) continue;
      }
      if (q && !c.front.toLowerCase().includes(q) && !c.meaning.toLowerCase().includes(q)) {
        continue;
      }
      matched.push(c);
    }

    const slice = matched.slice(0, app.browseLimit);
    return `
      <div class="search-bar">
        <input class="text-input" id="browseSearchInput" type="search" placeholder="英単語・日本語訳を検索（全${app.cards.length.toLocaleString()}枚）" value="${esc(app.browseQuery)}" />
      </div>

      <div class="btn-row" style="margin-bottom:10px;">
        <button class="btn-secondary" id="btnOpenAddCard">＋ マイカード追加</button>
        <button class="btn-secondary" id="btnOpenTsvImport">📥 TSV取込</button>
      </div>

      <div class="chip-strip">
        ${[
          ['all', 'すべて'], ['starred', '★ 優先'], ['learning', '学習中'], ['mastered', '定着済'], ['new', '未学習']
        ].map(([id, lbl]) => `<button class="chip ${app.browseStatus === id ? 'active' : ''}" data-bstatus="${id}">${lbl}</button>`).join('')}
      </div>

      <div class="chip-strip" style="margin-top:-2px;">
        ${DECKS.map((d) => `<button class="chip ${app.browseDeck === d.id ? 'active' : ''}" data-bdeck="${d.id}">${esc(d.name.split('（')[0])}</button>`).join('')}
      </div>

      <div style="font-size:12px;color:var(--text-3);margin-bottom:8px;">
        該当：<strong>${matched.length.toLocaleString()}</strong>件（表示中 ${slice.length}件）
      </div>

      ${slice.map((c) => {
        const st = app.state.cardStates[c.id];
        const statusTxt = !st || st.status === 'new' ? '未学習' : st.interval >= 21 ? `定着 ${st.interval}日` : st.status === 'review' ? `復習 ${st.interval}日` : '学習中';
        return `
          <div class="word-row" data-inspect-card="${c.id}" style="cursor:pointer;">
            <div class="word-row-main">
              <div class="word-row-title">
                <span>${esc(c.front)}</span>
                ${c.ipa ? `<span style="font-family:var(--font-mono);font-size:12px;color:var(--primary);font-weight:500;">${esc(c.ipa)}</span>` : ''}
                ${st?.starred ? `<span style="color:var(--hard);">★</span>` : ''}
              </div>
              <div class="word-row-sub">${esc(c.meaning)}</div>
            </div>
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0;">
              <span class="badge badge-muted">${statusTxt}</span>
              <button class="icon-btn" style="height:28px;min-width:28px;padding:0 7px;font-size:12px;" data-speak-stop="${esc(c.front.startsWith('[') ? c.audio : c.front)}">🔊</button>
            </div>
          </div>
        `;
      }).join('')}

      ${matched.length > slice.length ? `
        <button class="btn-secondary" style="width:100%;margin-top:8px;" id="btnLoadMoreBrowse">さらに50件を表示（残り ${(matched.length - slice.length).toLocaleString()}件）</button>
      ` : ''}
    `;
  }

  /* ======================== MEMORY RESEARCH ANALYTICS ENGINE ======================== */
  function computeMemoryAnalytics() {
    const events = Array.isArray(app.state.reviewEvents) ? app.state.reviewEvents : [];
    const states = app.state.cardStates || {};

    // 1. Per-word acquisition cost (active study time + elapsed calendar time + reps)
    const gradStudy = [], gradElapsed = [], gradReps = [];
    const ret7Study = [], ret7Elapsed = [];
    const mastStudy = [], mastElapsed = [];
    const allStudiedStudy = [];
    const wordRows = [];
    let totalActiveStudyMs = 0;

    for (const cid in states) {
      const st = states[cid];
      if (!st || st.status === 'new') continue;
      const card = app.cardMap.get(cid);
      const studyMs = st.totalStudyMs || 0;
      totalActiveStudyMs += studyMs;
      if (studyMs > 0) allStudiedStudy.push(studyMs);

      if (st.graduatedAt) {
        if (st.studyMsToGrad > 0) gradStudy.push(st.studyMsToGrad);
        if (st.elapsedMsToGrad >= 0) gradElapsed.push(st.elapsedMsToGrad);
        if (st.repsToGrad > 0) gradReps.push(st.repsToGrad);
      }
      if (st.retained7At) {
        if (st.studyMsTo7d > 0) ret7Study.push(st.studyMsTo7d);
        if (st.elapsedMsTo7d >= 0) ret7Elapsed.push(st.elapsedMsTo7d);
      }
      if (st.masteredAt) {
        if (st.studyMsToMaster > 0) mastStudy.push(st.studyMsToMaster);
        if (st.elapsedMsToMaster >= 0) mastElapsed.push(st.elapsedMsToMaster);
      }

      if (card) {
        const lapses = st.lapseDelays || [];
        const avgForgetMs = lapses.length ? lapses.reduce((a, b) => a + b, 0) / lapses.length : null;
        const elapsedSinceFirst = st.firstSeenAt ? Math.max(0, (st.lastReviewedAt || Date.now()) - st.firstSeenAt) : null;
        wordRows.push({
          cid,
          front: card.front,
          deck: card.deck,
          status: st.status,
          interval: st.interval || 0,
          studyMs,
          reps: st.totalReviews || st.reps || 0,
          lapses: st.lapses || 0,
          elapsedToGrad: st.elapsedMsToGrad ?? null,
          elapsedSinceFirst,
          avgForgetMs,
          lastReviewedAt: st.lastReviewedAt || 0,
          graduated: Boolean(st.graduatedAt)
        });
      }
    }

    const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
    const median = (arr) => {
      if (!arr.length) return null;
      const s = [...arr].sort((a, b) => a - b);
      const mid = Math.floor(s.length / 2);
      return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    };

    // 2. Forgetting time (days & hours until lapse) + empirical forgetting curve by elapsed bucket
    const lapseDelaysAll = [];
    const curveBuckets = [
      { id: 'b0', lbl: '<1時間', maxMs: 3600000, total: 0, ok: 0 },
      { id: 'b1', lbl: '1-12h',  maxMs: 12 * 3600000, total: 0, ok: 0 },
      { id: 'b2', lbl: '12-24h', maxMs: 24 * 3600000, total: 0, ok: 0 },
      { id: 'b3', lbl: '1-3日',  maxMs: 3 * DAY_MS, total: 0, ok: 0 },
      { id: 'b4', lbl: '3-7日',  maxMs: 7 * DAY_MS, total: 0, ok: 0 },
      { id: 'b5', lbl: '7-14日', maxMs: 14 * DAY_MS, total: 0, ok: 0 },
      { id: 'b6', lbl: '14日+',  maxMs: Infinity, total: 0, ok: 0 }
    ];

    // Pair consecutive events per card to compute "Next-Review Stickiness" (真の翌回定着率)
    // i.e., when you studied a card in the morning vs night, did you STILL remember it on the VERY NEXT review?
    const nextOutcomeByEventIdx = new Array(events.length).fill(null);
    const lastIdxByCard = new Map();
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (lastIdxByCard.has(ev.cid)) {
        const prevIdx = lastIdxByCard.get(ev.cid);
        nextOutcomeByEventIdx[prevIdx] = ev.r >= 2 ? 1 : 0; // remembered on next encounter
      }
      lastIdxByCard.set(ev.cid, i);
    }

    // Time-of-day bands (local iPhone time)
    const timeSlots = [
      { id: 'morning', lbl: '🌅 朝 (5:00〜10:59)',   test: (h) => h >= 5 && h <= 10, count: 0, ok: 0, durSum: 0, nextTot: 0, nextOk: 0 },
      { id: 'midday',  lbl: '☀️ 昼 (11:00〜15:59)',  test: (h) => h >= 11 && h <= 15, count: 0, ok: 0, durSum: 0, nextTot: 0, nextOk: 0 },
      { id: 'evening', lbl: '🌇 夕 (16:00〜19:59)',  test: (h) => h >= 16 && h <= 19, count: 0, ok: 0, durSum: 0, nextTot: 0, nextOk: 0 },
      { id: 'night',   lbl: '🌙 夜 (20:00〜23:59)',  test: (h) => h >= 20 && h <= 23, count: 0, ok: 0, durSum: 0, nextTot: 0, nextOk: 0 },
      { id: 'late',    lbl: '🌌 深夜 (0:00〜4:59)',  test: (h) => h >= 0 && h <= 4,   count: 0, ok: 0, durSum: 0, nextTot: 0, nextOk: 0 }
    ];

    const dayType = {
      weekday: { count: 0, ok: 0, durSum: 0, nextTot: 0, nextOk: 0, days: new Set() },
      holiday: { count: 0, ok: 0, durSum: 0, nextTot: 0, nextOk: 0, days: new Set() }
    };

    const dowNames = ['日', '月', '火', '水', '木', '金', '土'];
    const byDow = dowNames.map((name, idx) => ({ idx, name, count: 0, ok: 0, durSum: 0 }));

    // 3x3 RT x Confidence Matrix (Confidence 3/2/1 x Speed fast/normal/slow) + Production Effect (Aloud vs Silent)
    const rtConfMatrix = {};
    for (const cf of [3, 2, 1]) {
      for (const sp of ['fast', 'normal', 'slow']) {
        rtConfMatrix[`${cf}_${sp}`] = { total: 0, ok: 0 };
      }
    }
    const aloudStats = {
      aloud: { count: 0, nextTot: 0, nextOk: 0 },
      silent: { count: 0, nextTot: 0, nextOk: 0 }
    };
    let rtSum = 0, rtCnt = 0, highConfTot = 0, highConfErr = 0, autoEvtCnt = 0;

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const remembered = ev.r >= 2 ? 1 : 0; // rating 1 = Again (forgot), 2/3/4 = recalled
      const nextOk = nextOutcomeByEventIdx[i];

      if (ev.lp && ev.el > 0) {
        lapseDelaysAll.push(ev.el);
      }
      if (ev.el !== null && ev.el !== undefined && ev.el > 0) {
        for (const b of curveBuckets) {
          if (ev.el <= b.maxMs) {
            b.total++;
            b.ok += remembered;
            break;
          }
        }
      }

      // RT x Confidence tracking
      const rtVal = ev.rt || ev.dur || 0;
      if (rtVal > 0) { rtSum += rtVal; rtCnt++; }
      const cf = ev.cf || null;
      const sp = ev.sp || (rtVal > 0 ? (rtVal <= 2500 ? 'fast' : rtVal <= 6000 ? 'normal' : 'slow') : null);
      if (cf && sp && rtConfMatrix[`${cf}_${sp}`]) {
        rtConfMatrix[`${cf}_${sp}`].total++;
        rtConfMatrix[`${cf}_${sp}`].ok += remembered;
      }
      if (cf === 3) {
        highConfTot++;
        if (ev.r === 1) highConfErr++;
      }
      if (ev.mq === 'auto') autoEvtCnt++;

      // Production effect (aloud vs silent)
      const alKey = ev.al ? 'aloud' : 'silent';
      aloudStats[alKey].count++;
      if (nextOk !== null) {
        aloudStats[alKey].nextTot++;
        aloudStats[alKey].nextOk += nextOk;
      }

      const slot = timeSlots.find((s) => s.test(ev.hr)) || timeSlots[0];
      slot.count++;
      slot.ok += remembered;
      slot.durSum += (ev.dur || 0);
      if (nextOk !== null) { slot.nextTot++; slot.nextOk += nextOk; }

      const dtKey = ev.hol ? 'holiday' : 'weekday';
      const dObj = new Date(ev.ts);
      const dayIso = `${dObj.getFullYear()}-${dObj.getMonth() + 1}-${dObj.getDate()}`;
      dayType[dtKey].count++;
      dayType[dtKey].ok += remembered;
      dayType[dtKey].durSum += (ev.dur || 0);
      dayType[dtKey].days.add(dayIso);
      if (nextOk !== null) { dayType[dtKey].nextTot++; dayType[dtKey].nextOk += nextOk; }

      if (ev.dow >= 0 && ev.dow <= 6) {
        byDow[ev.dow].count++;
        byDow[ev.dow].ok += remembered;
        byDow[ev.dow].durSum += (ev.dur || 0);
      }
    }

    // Mastery distribution across studied words
    const masteryCounts = { auto: 0, solid: 0, effort: 0, fragile: 0 };
    let masteryScoreSum = 0;
    for (const cid in states) {
      const st = states[cid];
      if (!st || st.status === 'new') continue;
      const m = getMasteryStage(st);
      if (masteryCounts[m.code] !== undefined) masteryCounts[m.code]++;
      masteryScoreSum += (st.masteryScore || 0);
    }

    const dowMonFirst = [byDow[1], byDow[2], byDow[3], byDow[4], byDow[5], byDow[6], byDow[0]];

    return {
      eventCount: events.length,
      studiedWords: wordRows.length,
      totalActiveStudyMs,
      avgStudyPerStudiedWordMs: avg(allStudiedStudy),
      gradCount: gradStudy.length,
      avgGradStudyMs: avg(gradStudy),
      avgGradElapsedMs: avg(gradElapsed),
      avgGradReps: avg(gradReps),
      ret7Count: ret7Study.length,
      avg7dStudyMs: avg(ret7Study),
      avg7dElapsedMs: avg(ret7Elapsed),
      mastCount: mastStudy.length,
      avgMasterStudyMs: avg(mastStudy),
      avgMasterElapsedMs: avg(mastElapsed),
      lapseCount: lapseDelaysAll.length,
      avgForgetMs: avg(lapseDelaysAll),
      medianForgetMs: median(lapseDelaysAll),
      minForgetMs: lapseDelaysAll.length ? Math.min(...lapseDelaysAll) : null,
      maxForgetMs: lapseDelaysAll.length ? Math.max(...lapseDelaysAll) : null,
      avgRTMs: rtCnt ? rtSum / rtCnt : null,
      highConfTot,
      highConfErr,
      autoEvtCnt,
      rtConfMatrix,
      aloudStats,
      masteryCounts,
      avgMasteryScore: wordRows.length ? Math.round(masteryScoreSum / wordRows.length) : 0,
      curveBuckets,
      timeSlots,
      dayType,
      dowMonFirst,
      wordRows
    };
  }

  function renderMemoryLabTab() {
    const a = computeMemoryAnalytics();

    const pctStr = (ok, tot) => (tot > 0 ? `${Math.round((ok / tot) * 100)}%` : '—');
    const secStr = (durSum, cnt) => (cnt > 0 ? `${(durSum / cnt / 1000).toFixed(1)}秒` : '—');

    // Auto insight sentence (morning vs night + weekday vs holiday + RT x Confidence)
    const insights = [];
    const morn = a.timeSlots[0];
    const night = a.timeSlots[3];
    if (morn.count >= 5 && night.count >= 5) {
      const mRate = morn.nextTot >= 3 ? Math.round((morn.nextOk / morn.nextTot) * 100) : Math.round((morn.ok / morn.count) * 100);
      const nRate = night.nextTot >= 3 ? Math.round((night.nextOk / night.nextTot) * 100) : Math.round((night.ok / night.count) * 100);
      const metricLbl = (morn.nextTot >= 3 && night.nextTot >= 3) ? '翌回定着率' : '想起率';
      if (mRate > nRate + 2) {
        insights.push(`<strong>朝型優位：</strong>朝の${metricLbl}（${mRate}%）が夜（${nRate}%）より <strong>+${mRate - nRate}pt</strong> 高い傾向です。`);
      } else if (nRate > mRate + 2) {
        insights.push(`<strong>夜型優位：</strong>夜の${metricLbl}（${nRate}%）が朝（${mRate}%）より <strong>+${nRate - mRate}pt</strong> 高い傾向です。`);
      } else {
        insights.push(`<strong>朝・夜ほぼ互角：</strong>朝（${mRate}%）と夜（${nRate}%）の${metricLbl}に大きな差はありません。`);
      }
    }
    const wd = a.dayType.weekday, hd = a.dayType.holiday;
    if (wd.count >= 5 && hd.count >= 5) {
      const wdR = Math.round((wd.ok / wd.count) * 100);
      const hdR = Math.round((hd.ok / hd.count) * 100);
      if (wdR !== hdR) {
        insights.push(hdR > wdR
          ? `<strong>休日の方が高保持：</strong>休日（${hdR}%）が平日（${wdR}%）を +${hdR - wdR}pt 上回っています。`
          : `<strong>平日の方が高保持：</strong>平日（${wdR}%）が休日（${hdR}%）を +${wdR - hdR}pt 上回っています。`);
      }
    }
    if (a.highConfTot >= 5) {
      const overconf = Math.round((a.highConfErr / a.highConfTot) * 100);
      insights.push(`<strong>メタ認知精度：</strong>「自信あり」の正答率は <strong>${100 - overconf}%</strong>（高自信エラー率 ${overconf}%）。`);
    }
    if (a.medianForgetMs) {
      insights.push(`<strong>忘却半減期（中央値）：</strong>覚えた単語を忘れるまでの典型時間は <strong>${formatDaysHours(a.medianForgetMs)}</strong> です。`);
    }
    const insightHtml = insights.length
      ? `<div class="insight-banner">${insights.join('<br>')}</div>`
      : `<div class="insight-banner"><strong>記憶研究データ収集中（現在 ${a.eventCount}件）：</strong>自信度を選んで復習を重ねると、回答時間×自信度の習熟マトリクスや最適時間帯が自動で解析されます。</div>`;

    const baseWordMs = a.avgGradStudyMs || a.avgStudyPerStudiedWordMs;
    const per100Hrs = baseWordMs ? `${((baseWordMs * 100) / 3600000).toFixed(1)}時間` : '—';
    const per1000Hrs = baseWordMs ? `${((baseWordMs * 1000) / 3600000).toFixed(1)}時間` : '—';

    let bestSlotId = null, bestSlotScore = -1;
    for (const sl of a.timeSlots) {
      if (sl.count >= 3) {
        const sc = sl.nextTot >= 3 ? sl.nextOk / sl.nextTot : sl.ok / sl.count;
        if (sc > bestSlotScore) { bestSlotScore = sc; bestSlotId = sl.id; }
      }
    }

    const wdRate = wd.count ? wd.ok / wd.count : -1;
    const hdRate = hd.count ? hd.ok / hd.count : -1;
    const wdWin = wd.count >= 3 && hd.count >= 3 && wdRate > hdRate;
    const hdWin = wd.count >= 3 && hd.count >= 3 && hdRate > wdRate;

    const sortedWords = [...a.wordRows].sort((x, y) => {
      if (app.labWordSort === 'lapses') return (y.lapses - x.lapses) || (y.studyMs - x.studyMs);
      if (app.labWordSort === 'elapsed') return ((y.elapsedToGrad ?? y.elapsedSinceFirst ?? 0) - (x.elapsedToGrad ?? x.elapsedSinceFirst ?? 0));
      if (app.labWordSort === 'recent') return (y.lastReviewedAt - x.lastReviewedAt);
      return (y.studyMs - x.studyMs);
    });
    const wordSlice = sortedWords.slice(0, app.labWordLimit);

    // 3x3 RT x Confidence Matrix renderer
    const confRows = [
      { cf: 3, lbl: '⚡ 自信あり' },
      { cf: 2, lbl: '🤔 あやふや' },
      { cf: 1, lbl: '❓ 不明' }
    ];
    const matrixHtml = `
      <div class="matrix-grid">
        <div class="matrix-hdr"></div>
        <div class="matrix-hdr">高速 (≤2.5s)</div>
        <div class="matrix-hdr">標準 (≤6s)</div>
        <div class="matrix-hdr">低速 (>6s)</div>
        ${confRows.map((row) => `
          <div class="matrix-row-lbl">${row.lbl}</div>
          ${['fast', 'normal', 'slow'].map((sp) => {
            const cell = a.rtConfMatrix[`${row.cf}_${sp}`];
            const p = cell.total ? Math.round((cell.ok / cell.total) * 100) : null;
            const cls = p === null ? '' : p >= 80 ? 'm-good' : p >= 50 ? 'm-mid' : 'm-bad';
            return `
              <div class="matrix-cell ${cls}">
                <span class="m-pct">${p !== null ? `${p}%` : '—'}</span>
                <span class="m-cnt">${cell.total}件</span>
              </div>
            `;
          }).join('')}
        `).join('')}
      </div>
    `;

    const highConfAcc = a.highConfTot ? Math.round(((a.highConfTot - a.highConfErr) / a.highConfTot) * 100) : null;

    return `
      ${insightHtml}

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">🎯 回答時間(RT) × 自信度 習熟マトリクス</h3>
          <span class="badge badge-primary">平均習熟 ${a.avgMasteryScore}点</span>
        </div>
        <div class="lab-kpi-grid">
          <div class="lab-kpi">
            <span class="lab-kpi-lbl">🟢 自動化（高速×高自信）</span>
            <span class="lab-kpi-val">${a.masteryCounts.auto}語</span>
            <span class="lab-kpi-sub">安定 ${a.masteryCounts.solid} ／ 努力 ${a.masteryCounts.effort} ／ 途上 ${a.masteryCounts.fragile}</span>
          </div>
          <div class="lab-kpi">
            <span class="lab-kpi-lbl">平均回答時間 (RT)</span>
            <span class="lab-kpi-val">${a.avgRTMs ? `${(a.avgRTMs / 1000).toFixed(1)}秒` : '—'}</span>
            <span class="lab-kpi-sub">高自信正答率：${highConfAcc !== null ? `${highConfAcc}%` : '—'}（過信エラー ${a.highConfErr}回）</span>
          </div>
        </div>
        ${matrixHtml}
        <div style="font-size:11px;color:var(--text-3);margin-top:8px;line-height:1.5;">
          <strong>ARTS × 超修正モデル：</strong>高速＋高自信＝自動化(間隔×1.25)、低速想起＝間隔×0.78、低自信正解(勘)＝間隔×0.65、高自信エラー＝優先復習へ自動登録。
        </div>
        <div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border);display:flex;justify-content:space-between;gap:8px;font-size:12px;flex-wrap:wrap;">
          <span>🗣️ <strong>音読あり</strong> 翌回定着：<strong>${pctStr(a.aloudStats.aloud.nextOk, a.aloudStats.aloud.nextTot)}</strong> (${a.aloudStats.aloud.count}回)</span>
          <span>🤫 <strong>黙読</strong> 翌回定着：<strong>${pctStr(a.aloudStats.silent.nextOk, a.aloudStats.silent.nextTot)}</strong> (${a.aloudStats.silent.count}回)</span>
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">1単語を覚えるのにかかる時間・日数</h3>
          <span class="badge badge-primary">累計 ${formatStudyMs(a.totalActiveStudyMs)}</span>
        </div>
        <div class="lab-kpi-grid">
          <div class="lab-kpi">
            <span class="lab-kpi-lbl">1単語の実学習時間（習得平均）</span>
            <span class="lab-kpi-val">${a.avgGradStudyMs ? formatStudyMs(a.avgGradStudyMs) : (a.avgStudyPerStudiedWordMs ? formatStudyMs(a.avgStudyPerStudiedWordMs) : '—')}</span>
            <span class="lab-kpi-sub">100語換算：${per100Hrs} ／ 1,000語：${per1000Hrs}</span>
          </div>
          <div class="lab-kpi">
            <span class="lab-kpi-lbl">初回→習得の経過日数・時間</span>
            <span class="lab-kpi-val">${a.avgGradElapsedMs !== null ? formatDaysHours(a.avgGradElapsedMs) : '—'}</span>
            <span class="lab-kpi-sub">対象：初回習得済 ${a.gradCount}語</span>
          </div>
          <div class="lab-kpi">
            <span class="lab-kpi-lbl">中期定着（間隔7日+）まで</span>
            <span class="lab-kpi-val">${a.avg7dElapsedMs !== null ? formatDaysHours(a.avg7dElapsedMs) : '—'}</span>
            <span class="lab-kpi-sub">実学習：${a.avg7dStudyMs ? formatStudyMs(a.avg7dStudyMs) : '—'}（${a.ret7Count}語）</span>
          </div>
          <div class="lab-kpi">
            <span class="lab-kpi-lbl">長期定着（間隔21日+）まで</span>
            <span class="lab-kpi-val">${a.avgMasterElapsedMs !== null ? formatDaysHours(a.avgMasterElapsedMs) : '—'}</span>
            <span class="lab-kpi-sub">実学習：${a.avgMasterStudyMs ? formatStudyMs(a.avgMasterStudyMs) : '—'}（${a.mastCount}語）</span>
          </div>
        </div>
        <div style="font-size:11.5px;color:var(--text-3);line-height:1.5;">
          平均復習回数（初回習得まで）：<strong>${a.avgGradReps ? `${a.avgGradReps.toFixed(1)}回` : '—'}</strong> ／ 画面オフ・放置時は自動で計測一時停止（1回上限2分）
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">忘却分析（何日・何時間で忘れるか）</h3>
          <span class="badge badge-hard">忘却記録 ${a.lapseCount}回</span>
        </div>
        <div class="lab-kpi-grid">
          <div class="lab-kpi">
            <span class="lab-kpi-lbl">平均忘却時間（前回正解→忘却）</span>
            <span class="lab-kpi-val">${a.avgForgetMs ? formatDaysHours(a.avgForgetMs) : '—'}</span>
            <span class="lab-kpi-sub">最短 ${a.minForgetMs ? formatDaysHours(a.minForgetMs) : '—'} 〜 最長 ${a.maxForgetMs ? formatDaysHours(a.maxForgetMs) : '—'}</span>
          </div>
          <div class="lab-kpi">
            <span class="lab-kpi-lbl">中央値（典型的な忘却ライン）</span>
            <span class="lab-kpi-val">${a.medianForgetMs ? formatDaysHours(a.medianForgetMs) : '—'}</span>
            <span class="lab-kpi-sub">一度覚えた後に「もう一度」を押した経過時間</span>
          </div>
        </div>
        <div style="font-size:12px;font-weight:700;color:var(--text-2);margin-top:6px;">経過時間別の実測記憶保持率（あなたの忘却曲線）</div>
        <div class="curve-chart">
          ${a.curveBuckets.map((b) => {
            const pct = b.total > 0 ? Math.round((b.ok / b.total) * 100) : null;
            const h = pct !== null ? Math.max(8, Math.round((pct / 100) * 68)) : 4;
            const col = pct === null ? 'var(--border-strong)' : pct >= 80 ? 'var(--good)' : pct >= 60 ? 'var(--hard)' : 'var(--again)';
            return `
              <div class="curve-col" title="${b.lbl}: ${b.ok}/${b.total}件">
                <span class="curve-pct">${pct !== null ? `${pct}%` : '—'}</span>
                <div class="curve-bar-wrap"><div class="curve-bar" style="height:${h}px;background:${col};"></div></div>
                <span class="curve-lbl">${b.lbl}</span>
                <span style="font-size:9px;color:var(--text-3);">(${b.total})</span>
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">時間帯別 記憶効率（朝 vs 昼 vs 夕 vs 夜）</h3>
          <span style="font-size:11px;color:var(--text-3);">翌回定着率＝次回忘れなかった率</span>
        </div>
        ${a.timeSlots.map((sl) => {
          const rPct = sl.count ? Math.round((sl.ok / sl.count) * 100) : 0;
          const nPct = sl.nextTot ? Math.round((sl.nextOk / sl.nextTot) * 100) : null;
          const isBest = sl.id === bestSlotId;
          return `
            <div class="slot-row">
              <div class="slot-head">
                <span>${sl.lbl} ${isBest ? '<span class="badge badge-good">最高効率</span>' : ''}</span>
                <span style="font-variant-numeric:tabular-nums;">${sl.count > 0 ? `${rPct}%` : '—'}</span>
              </div>
              <div class="bar-track">
                <div class="bar-fill" style="width:${sl.count ? rPct : 0}%;background:${isBest ? 'var(--good)' : 'var(--primary)'};"></div>
              </div>
              <div class="slot-stats">
                <span>復習 ${sl.count}回</span>
                <span>翌回定着率 ${nPct !== null ? `<strong>${nPct}%</strong>(${sl.nextTot})` : '計測待ち'}</span>
                <span>平均 ${secStr(sl.durSum, sl.count)}/枚</span>
              </div>
            </div>
          `;
        }).join('')}
      </section>

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">平日 vs 休日（土日・日本の祝日）</h3>
        </div>
        <div class="compare-2col">
          <div class="compare-box ${wdWin ? 'winner' : ''}">
            <div style="font-size:13px;font-weight:800;margin-bottom:6px;">💼 平日 ${wdWin ? '<span class="badge badge-good">優位</span>' : ''}</div>
            <div style="font-size:22px;font-weight:800;font-variant-numeric:tabular-nums;">${pctStr(wd.ok, wd.count)}</div>
            <div style="font-size:11px;color:var(--text-3);margin-bottom:6px;">想起率（${wd.count}回・${wd.days.size}日）</div>
            <div style="font-size:11.5px;color:var(--text-2);">
              翌回定着：<strong>${pctStr(wd.nextOk, wd.nextTot)}</strong><br>
              平均速度：${secStr(wd.durSum, wd.count)}/枚<br>
              総学習：${formatStudyMs(wd.durSum)}
            </div>
          </div>
          <div class="compare-box ${hdWin ? 'winner' : ''}">
            <div style="font-size:13px;font-weight:800;margin-bottom:6px;">🌿 休日（土日祝） ${hdWin ? '<span class="badge badge-good">優位</span>' : ''}</div>
            <div style="font-size:22px;font-weight:800;font-variant-numeric:tabular-nums;">${pctStr(hd.ok, hd.count)}</div>
            <div style="font-size:11px;color:var(--text-3);margin-bottom:6px;">想起率（${hd.count}回・${hd.days.size}日）</div>
            <div style="font-size:11.5px;color:var(--text-2);">
              翌回定着：<strong>${pctStr(hd.nextOk, hd.nextTot)}</strong><br>
              平均速度：${secStr(hd.durSum, hd.count)}/枚<br>
              総学習：${formatStudyMs(hd.durSum)}
            </div>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:6px;align-items:end;height:84px;margin-top:14px;">
          ${a.dowMonFirst.map((d) => {
            const p = d.count ? Math.round((d.ok / d.count) * 100) : null;
            const h = p !== null ? Math.max(8, Math.round((p / 100) * 46)) : 4;
            const isWknd = d.idx === 0 || d.idx === 6;
            return `
              <div class="curve-col">
                <span class="curve-pct">${p !== null ? `${p}%` : '—'}</span>
                <div style="width:100%;max-width:22px;height:${h}px;border-radius:5px;background:${p === null ? 'var(--surface-2)' : isWknd ? 'var(--accent)' : 'var(--primary)'};"></div>
                <span class="curve-lbl" style="${isWknd ? 'color:var(--accent);font-weight:700;' : ''}">${d.name}(${d.count})</span>
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">単語別の記憶コスト・忘却ログ</h3>
          <select class="select-sm" id="setLabWordSort">
            <option value="studyTime" ${app.labWordSort === 'studyTime' ? 'selected' : ''}>実学習時間が長い順</option>
            <option value="lapses" ${app.labWordSort === 'lapses' ? 'selected' : ''}>忘却が多い順</option>
            <option value="elapsed" ${app.labWordSort === 'elapsed' ? 'selected' : ''}>経過日数が長い順</option>
            <option value="recent" ${app.labWordSort === 'recent' ? 'selected' : ''}>最近学習した順</option>
          </select>
        </div>
        ${wordSlice.length === 0 ? `
          <div style="font-size:12.5px;color:var(--text-3);padding:12px 0;text-align:center;">
            まだ学習記録がありません。「復習」タブでカードを1枚解くとここに記録されます。
          </div>
        ` : wordSlice.map((w) => {
          const stObj = app.state.cardStates[w.cid];
          const m = getMasteryStage(stObj);
          return `
            <div class="mem-word-row" data-inspect-card="${w.cid}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong style="font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(w.front)}</strong>
                <span class="badge ${m.cls}">${m.label} ${m.score}点</span>
              </div>
              <div class="slot-stats">
                <span>実学習 <strong>${formatStudyMs(w.studyMs)}</strong></span>
                <span>経過 ${w.elapsedToGrad !== null ? `習得まで ${formatDaysHours(w.elapsedToGrad)}` : formatDaysHours(w.elapsedSinceFirst)}</span>
                <span>復習 ${w.reps}回</span>
                ${w.lapses > 0 ? `<span style="color:var(--again);">忘却 ${w.lapses}回${w.avgForgetMs ? `（平均 ${formatDaysHours(w.avgForgetMs)}）` : ''}</span>` : ''}
              </div>
            </div>
          `;
        }).join('')}
        ${sortedWords.length > wordSlice.length ? `
          <button class="btn-secondary" style="width:100%;margin-top:8px;" id="btnMoreLabWords">さらに20語を表示（全${sortedWords.length}語）</button>
        ` : ''}
      </section>

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">研究用データ書き出し（CSV）</h3>
          <span class="badge badge-muted">Excel / Python対応</span>
        </div>
        <div style="font-size:12px;color:var(--text-2);margin-bottom:10px;line-height:1.55;">
          全レビューの時系列ログ（時刻・曜日・祝日・回答時間RT・自信度・習熟象限・音読有無・FSRS安定性）や単語別サマリーを CSV で出力できます。
        </div>
        <div class="btn-row">
          <button class="btn-primary" style="flex:1;padding:11px 12px;font-size:13px;" id="btnExportEventsCsv">📊 全レビューログ CSV (${a.eventCount}行)</button>
          <button class="btn-secondary" id="btnExportWordsCsv">📄 単語別サマリー CSV</button>
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">📚 採用している根拠論文（エビデンス）</h3>
        </div>
        <ul class="ref-ul" style="font-size:12px;">
          <li><strong>FSRS / DSRモデル (Ye et al., ACM KDD 2022)：</strong>記憶安定性S・難易度D・想起確率Rから最短復習間隔を算出。</li>
          <li><strong>ARTS 回答時間適応型シーケンシング (Mettler, Massey & Kellman, 2011/2016)：</strong>正誤に加え回答速度(RT)で記憶強度を判定し間隔を最適化。</li>
          <li><strong>高自信エラーの超修正効果 (Butterfield & Metcalfe, 2001/2006)：</strong>回答前の自信度申告により過信エラーを検出し修正定着を最大化。</li>
          <li><strong>語彙カバー率95〜98%の法則 & 事前語彙学習 (Hu & Nation, 2000; Schmitt et al., 2011; Webb, 2009)：</strong>未知語を事前に減らしカバー率95%以上にすることで読解崩壊を防止。</li>
          <li><strong>母語(L1)グロス・自動ルビ効果 (Yanagisawa, Webb & Uchihara, 2020; Abraham, 2008)：</strong>未習得語のみ即座に日本語注釈を添えることで作動記憶を守り読解と語彙習得を同時促進。</li>
          <li><strong>チャンク間ポーズ読解 & 音声同時読み (Hijikata, 2005; Chang & Millett, 2015)：</strong>日本人学習者においてチャンク間の休止と音声同時聴取が構文統合と読解速度を有意に改善。</li>
          <li><strong>就寝前の言語聴取と睡眠記憶定着 (Schreiner & Rasch, 2015; Mazza et al., 2016)：</strong>入眠直前の穏やかな既習語インプットが夜間NREM睡眠中の記憶再活性化を後押し。</li>
          <li><strong>Four Strands / プロダクション効果 / 交互学習 (Nation, 2007; MacLeod et al., 2010; Kornell & Bjork, 2008)：</strong>4技能均衡・音読発話・混合出題で長期保持を最大化。</li>
        </ul>
      </section>
    `;
  }

  /* ======================== RENDER: TAB 5 STATS & BACKUP ======================== */
  function renderStatsTab() {
    const seg = `
      <div class="seg-tabs">
        <button class="seg-btn ${app.statsSub === 'overview' ? 'active' : ''}" data-ssub="overview">📊 履歴＆バックアップ</button>
        <button class="seg-btn ${app.statsSub === 'lab' ? 'active' : ''}" data-ssub="lab">🧬 記憶研究ラボ</button>
      </div>
    `;

    if (app.statsSub === 'lab') {
      return seg + renderMemoryLabTab();
    }

    const streak = calcStreak();
    let totalReviews = 0, totalGoodEasy = 0, totalStudyMs = 0;
    for (const k in app.state.dailyLogs) {
      const l = app.state.dailyLogs[k];
      totalReviews += (l.reviewed || 0);
      totalGoodEasy += (l.good || 0) + (l.easy || 0);
      totalStudyMs += (l.studyMs || 0);
    }
    const accuracy = totalReviews > 0 ? Math.round((totalGoodEasy / totalReviews) * 100) : 0;

    // 84-day (12-week) heatmap
    const hmCells = [];
    for (let i = 83; i >= 0; i--) {
      const dayKey = todayStr(-i);
      const l = app.state.dailyLogs[dayKey];
      const cnt = l ? (l.reviewed || 0) + (l.drills || 0) + (l.readings || 0) * 5 : 0;
      const lvl = cnt === 0 ? '' : cnt < 10 ? 'hm-1' : cnt < 25 ? 'hm-2' : cnt < 50 ? 'hm-3' : 'hm-4';
      hmCells.push(`<div class="hm-cell ${lvl}" title="${dayKey}: ${cnt}件"></div>`);
    }

    // 7-day forecast
    const now = Date.now();
    const forecast = [0, 0, 0, 0, 0, 0, 0];
    for (const k in app.state.cardStates) {
      const s = app.state.cardStates[k];
      if (s.status === 'review' && s.due) {
        const diffDays = Math.floor((s.due - now) / DAY_MS);
        if (diffDays <= 0) forecast[0]++;
        else if (diffDays < 7) forecast[diffDays]++;
      }
    }
    const maxF = Math.max(1, ...forecast);

    // Band progress
    const progressDecks = ['grammar', 'phrasal', 'markers', 'listening', 'band1', 'band2', 'band3', 'band4', 'band5', 'band6'];
    const barsHtml = progressDecks.map((dk) => {
      const d = DECKS.find((x) => x.id === dk);
      const list = cardsForDeck(dk);
      let studied = 0;
      for (const c of list) {
        const st = app.state.cardStates[c.id];
        if (st && st.status !== 'new') studied++;
      }
      const p = list.length ? Math.round((studied / list.length) * 100) : 0;
      return `
        <div class="bar-row">
          <div class="bar-meta">
            <span>${esc(d.name.split('（')[0])}</span>
            <span style="color:var(--text-3);">${studied} / ${list.length} (${p}%)</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${p}%"></div></div>
        </div>
      `;
    }).join('');

    const savedTime = app.state.lastSavedAt
      ? new Date(app.state.lastSavedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      : '未保存（学習開始で自動保存）';

    const s = app.state.settings;

    return seg + `
      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">学習サマリー</h3>
          <span class="badge badge-primary">${streak}日連続</span>
        </div>
        <div class="hero-metrics" style="justify-content:space-between;">
          <div class="metric-item"><span class="metric-val">${totalReviews.toLocaleString()}</span><span class="metric-lbl">累計復習回数</span></div>
          <div class="metric-item"><span class="metric-val">${accuracy}%</span><span class="metric-lbl">正答率(普通以上)</span></div>
          <div class="metric-item"><span class="metric-val">${formatStudyMs(totalStudyMs)}</span><span class="metric-lbl">累計実学習時間</span></div>
          <div class="metric-item"><span class="metric-val">${Object.keys(app.state.readingStates).length}/${(app.bundle.readingPassages || []).length}</span><span class="metric-lbl">長文読了</span></div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">学習ヒートマップ（直近12週間）</h3>
          <span style="font-size:11px;color:var(--text-3);">毎日1枚でも記録</span>
        </div>
        <div class="heatmap-grid">${hmCells.join('')}</div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">今後7日間の復習予定</h3>
        </div>
        <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:8px;align-items:end;height:96px;padding-top:10px;">
          ${forecast.map((cnt, i) => {
            const h = Math.max(8, Math.round((cnt / maxF) * 68));
            const lbl = i === 0 ? '今日' : `+${i}日`;
            return `
              <div style="display:flex;flex-direction:column;align-items:center;gap:4px;">
                <span style="font-size:11px;font-weight:700;color:var(--text-2);">${cnt}</span>
                <div style="width:100%;max-width:26px;height:${h}px;border-radius:6px;background:${i === 0 ? 'var(--primary)' : 'var(--accent-soft)'};border:1px solid ${i === 0 ? 'var(--primary)' : 'var(--accent)'};"></div>
                <span style="font-size:10px;color:var(--text-3);">${lbl}</span>
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">端末内 学習履歴の管理・バックアップ</h3>
          <span class="badge badge-good">${app.storageMode}${app.persisted ? ' 永続化済' : ''}</span>
        </div>
        <div style="font-size:12.5px;color:var(--text-2);margin-bottom:12px;line-height:1.6;">
          サーバー通信なしで端末内ブラウザに自動保存されます（最終保存：${esc(savedTime)}）。<br>
          記憶研究ログ（${(app.state.reviewEvents || []).length}件）もバックアップJSONに丸ごと含まれます。
        </div>
        <div class="btn-row">
          <button class="btn-primary" style="flex:1;padding:12px 14px;font-size:14px;" id="btnExportBackup">📤 ファイルへバックアップ保存</button>
          <button class="btn-secondary" id="btnCopyBackup">📋 JSONコピー</button>
        </div>
        <div class="btn-row" style="margin-top:8px;">
          <label class="btn-secondary" style="flex:1;text-align:center;cursor:pointer;">
            📥 バックアップから復元（ファイル選択）
            <input type="file" id="inputRestoreFile" accept=".json,application/json" style="display:none;" />
          </label>
          <button class="btn-secondary" id="btnPasteRestore">貼付で復元</button>
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">学習設定</h3>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">間隔反復アルゴリズム</div><div class="setting-sub">FSRSは忘却曲線(DSR)で復習回数を最小化</div></div>
          <select class="select-sm" id="setScheduler">
            <option value="fsrs" ${(s.scheduler || 'fsrs') === 'fsrs' ? 'selected' : ''}>FSRS適応（論文推奨・最短）</option>
            <option value="sm2" ${s.scheduler === 'sm2' ? 'selected' : ''}>従来SM-2 + RT補正</option>
          </select>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">FSRS 目標記憶保持率</div><div class="setting-sub">90%が学習時間と定着率の最効率点</div></div>
          <select class="select-sm" id="setTargetRetention">
            <option value="0.85" ${Number(s.targetRetention || 0.9) === 0.85 ? 'selected' : ''}>85%（復習少なめ）</option>
            <option value="0.9" ${Number(s.targetRetention || 0.9) === 0.9 ? 'selected' : ''}>90%（推奨バランス）</option>
            <option value="0.95" ${Number(s.targetRetention || 0.9) === 0.95 ? 'selected' : ''}>95%（高定着重視）</option>
          </select>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">読み上げ声質・ASMR設定</div><div class="setting-sub">女性ハスキー囁き・寝る前プレイヤー切替</div></div>
          <select class="select-sm" id="setVoicePreset">
            ${Object.values(VOICE_PRESETS).map((vp) => `<option value="${vp.id}" ${(s.voicePreset || 'standard') === vp.id ? 'selected' : ''}>${vp.label}</option>`).join('')}
          </select>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">寝る前 ASMR リスニング</div><div class="setting-sub">スリープタイマー・囁き環境音・声質微調整</div></div>
          <button class="btn-secondary" style="padding:7px 12px;font-size:12px;" id="btnOpenSleepFromSettings">🌙 開く</button>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">1日の新規カード上限</div><div class="setting-sub">毎日新しく覚える枚数</div></div>
          <select class="select-sm" id="setNewLimit">
            ${[10, 20, 30, 50, 100].map((v) => `<option value="${v}" ${s.dailyNewLimit === v ? 'selected' : ''}>${v}枚</option>`).join('')}
          </select>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">1日の学習目標</div><div class="setting-sub">ホーム画面の進捗リング基準</div></div>
          <select class="select-sm" id="setDailyGoal">
            ${[15, 30, 50, 100].map((v) => `<option value="${v}" ${s.dailyGoal === v ? 'selected' : ''}>${v}件</option>`).join('')}
          </select>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">英語音声アクセント</div><div class="setting-sub">英音リスニング練習はUKに切替</div></div>
          <select class="select-sm" id="setAccent">
            <option value="en-US" ${s.accent === 'en-US' ? 'selected' : ''}>アメリカ英語 (US)</option>
            <option value="en-GB" ${s.accent === 'en-GB' ? 'selected' : ''}>イギリス英語 (UK)</option>
          </select>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">読み上げ速度</div><div class="setting-sub">シャドーイング用速度調整</div></div>
          <select class="select-sm" id="setRate">
            ${[0.75, 0.85, 0.95, 1.0, 1.15].map((v) => `<option value="${v}" ${Number(s.speechRate) === v ? 'selected' : ''}>${v}x</option>`).join('')}
          </select>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">裏返し時に自動で例文再生</div><div class="setting-sub">イヤホン学習時に便利</div></div>
          <input type="checkbox" id="setAutoPlay" ${s.autoPlayAudio ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--primary);" />
        </div>
      </section>

      <section class="panel">
        <div class="panel-header"><h3 class="panel-title">カテゴリ別 学習着手率</h3></div>
        ${barsHtml}
      </section>
    `;
  }

  /* ======================== BOTTOM SHEETS (Sleep ASMR / Dictionary / Add Card / Import / Restore) ======================== */
  function openSheet(innerHtml, extraClass = '') {
    $('#sheetRoot').innerHTML = `
      <div class="sheet-backdrop" id="sheetBackdrop">
        <div class="sheet-panel ${extraClass}">
          <div class="sheet-handle"></div>
          ${innerHtml}
        </div>
      </div>
    `;
    $('#sheetBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'sheetBackdrop') closeSheet();
    });
  }

  function closeSheet() {
    app.sleepPlayer.open = false;
    $('#sheetRoot').innerHTML = '';
  }

  /* ======================== BEDTIME ASMR WHISPER SLEEP PLAYER ======================== */
  function buildSleepPlaylist(source) {
    const src = source || app.state.settings.sleepSource || 'today';
    const items = [];
    const seen = new Set();
    const pushItem = (word, en, ja, chunks = '') => {
      const cleanEn = String(en || '').trim();
      if (!cleanEn || cleanEn.length < 6 || seen.has(cleanEn)) return;
      seen.add(cleanEn);
      items.push({
        word: word || 'Example',
        en: cleanEn,
        ja: String(ja || '').split('\n')[0].trim(),
        chunks: chunks || ''
      });
    };

    if (src === 'reading') {
      for (const p of (app.bundle?.readingPassages || [])) {
        for (const d of (p.docs || [])) {
          for (const s of (d.sentences || [])) {
            pushItem(`${p.level}・${p.title}`, s.en, s.ja, s.chunks);
          }
        }
      }
      return items.slice(0, 60);
    }

    if (src === 'today') {
      const todayKey = todayStr();
      const recentEvents = [...(app.state.reviewEvents || [])].reverse();
      for (const ev of recentEvents) {
        const d = new Date(ev.ts);
        const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (k !== todayKey && items.length >= 12) break;
        const c = app.cardMap.get(ev.cid);
        if (c && c.audio) pushItem(c.front, c.audio, c.meaning);
        if (items.length >= 40) break;
      }
    }

    if (src === 'priority' || !items.length) {
      for (const c of app.cards) {
        const st = app.state.cardStates[c.id];
        if (st && (st.starred || (st.lapses || 0) >= 1) && c.audio) {
          pushItem(c.front, c.audio, c.meaning);
          if (items.length >= 40) break;
        }
      }
    }

    // Fallback to gentle starter reading sentences + Band 1 examples so bedtime player ALWAYS has cozy content
    if (items.length < 15) {
      for (const p of (app.bundle?.readingPassages || []).slice(0, 4)) {
        for (const d of (p.docs || [])) {
          for (const s of (d.sentences || [])) {
            pushItem(`${p.level}・${p.title}`, s.en, s.ja, s.chunks);
          }
        }
      }
      const b1 = cardsForDeck('band1').filter((c) => c.audio && c.audio.includes(' '));
      for (let i = 0; i < b1.length && items.length < 40; i += 7) {
        pushItem(b1[i].front, b1[i].audio, b1[i].meaning);
      }
    }
    return items;
  }

  function formatSleepRemaining(ms) {
    if (!ms || ms <= 0) return '連続再生';
    const sec = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(sec / 60);
    const s = String(sec % 60).padStart(2, '0');
    return `残り ${m}:${s}`;
  }

  function releaseWakeLock() {
    if (app.sleepPlayer.wakeLock) {
      try { app.sleepPlayer.wakeLock.release(); } catch (_) {}
      app.sleepPlayer.wakeLock = null;
    }
  }

  function stopSleepPlayback(silentToast = false) {
    app.sleepPlayer.playing = false;
    app.sleepPlayer.timerEndAt = 0;
    if (app.sleepPlayer.timerIntervalId) {
      clearInterval(app.sleepPlayer.timerIntervalId);
      app.sleepPlayer.timerIntervalId = null;
    }
    stopSpeech(false);
    asmrAudio.stop(1.1);
    releaseWakeLock();
    applyTheme();
    if (app.sleepPlayer.open) updateSleepPlayerUI();
    if (!silentToast) showToast('おやすみ再生を停止しました');
  }

  function getSleepFadeScale() {
    if (!app.sleepPlayer.timerEndAt) return 1.0;
    const rem = app.sleepPlayer.timerEndAt - Date.now();
    if (rem <= 0) return 0;
    if (rem < 20000) return Math.max(0.08, rem / 20000);
    return 1.0;
  }

  function playSleepCurrentTrack() {
    const sp = app.sleepPlayer;
    if (!sp.playing || !sp.list.length) return;
    if (sp.timerEndAt && Date.now() >= sp.timerEndAt) {
      stopSleepPlayback(true);
      showToast('🌙 スリープタイマー終了 — おやすみなさい');
      return;
    }

    const item = sp.list[sp.idx % sp.list.length];
    const mode = app.state.settings.sleepMode || 'en_repeat';
    const scale = getSleepFadeScale();
    if (sp.open) updateSleepPlayerUI();

    const advance = () => {
      if (!app.sleepPlayer.playing) return;
      const expectSeq = app.speechSeqId;
      setTimeout(() => {
        if (!app.sleepPlayer.playing || app.speechSeqId !== expectSeq) return;
        app.sleepPlayer.idx = (app.sleepPlayer.idx + 1) % app.sleepPlayer.list.length;
        playSleepCurrentTrack();
      }, 1350);
    };

    if (mode === 'en_chunk' && item.chunks) {
      speakChunksWithPauses(item.chunks, `sleep-${sp.idx}`, advance, 650);
    } else if (mode === 'en_ja_en' && item.ja) {
      speakText(item.en, `sleep-${sp.idx}-1`, () => {
        if (!app.sleepPlayer.playing) return;
        const seq1 = app.speechSeqId;
        setTimeout(() => {
          if (!app.sleepPlayer.playing || app.speechSeqId !== seq1) return;
          speakText(item.ja, `sleep-${sp.idx}-ja`, () => {
            if (!app.sleepPlayer.playing) return;
            const seq2 = app.speechSeqId;
            setTimeout(() => {
              if (!app.sleepPlayer.playing || app.speechSeqId !== seq2) return;
              speakText(item.en, `sleep-${sp.idx}-2`, advance, { keepAmbience: true, volScale: getSleepFadeScale() });
            }, 650);
          }, { lang: 'ja-JP', keepAmbience: true, volScale: getSleepFadeScale() * 0.85, noSplit: true });
        }, 700);
      }, { keepAmbience: true, volScale: scale });
    } else {
      // en_repeat: calm English x2 with quiet breath pause in between
      speakText(item.en, `sleep-${sp.idx}-a`, () => {
        if (!app.sleepPlayer.playing) return;
        const seq1 = app.speechSeqId;
        setTimeout(() => {
          if (!app.sleepPlayer.playing || app.speechSeqId !== seq1) return;
          speakText(item.en, `sleep-${sp.idx}-b`, advance, { keepAmbience: true, volScale: getSleepFadeScale() });
        }, 900);
      }, { keepAmbience: true, volScale: scale });
    }
  }

  function startSleepPlayback() {
    const s = app.state.settings;
    // Automatically switch from standard to husky ASMR when starting bedtime player if user hasn't picked a soft voice
    if ((s.voicePreset || 'standard') === 'standard') {
      s.voicePreset = 'asmr_husky';
      scheduleSave(true);
    }
    if (!app.sleepPlayer.list.length) {
      app.sleepPlayer.list = buildSleepPlaylist(s.sleepSource);
      app.sleepPlayer.idx = 0;
    }
    if (!app.sleepPlayer.list.length) {
      showToast('再生できる例文がありません');
      return;
    }

    app.sleepPlayer.playing = true;
    const min = Number(s.sleepTimerMin || 0);
    app.sleepPlayer.timerEndAt = min > 0 ? Date.now() + min * MIN_MS : 0;
    if (app.sleepPlayer.timerIntervalId) clearInterval(app.sleepPlayer.timerIntervalId);
    app.sleepPlayer.timerIntervalId = setInterval(() => {
      if (!app.sleepPlayer.playing) return;
      if (app.sleepPlayer.timerEndAt) {
        const rem = app.sleepPlayer.timerEndAt - Date.now();
        if (rem <= 0) {
          stopSleepPlayback(true);
          showToast('🌙 スリープタイマー終了 — おやすみなさい');
          return;
        }
        if (rem < 20000) {
          asmrAudio.setVolume(Number(s.asmrAmbienceVol ?? 0.26) * Math.max(0.05, rem / 20000));
        }
      }
      const badge = $('#sleepTimerLabel');
      if (badge) badge.textContent = formatSleepRemaining(app.sleepPlayer.timerEndAt ? app.sleepPlayer.timerEndAt - Date.now() : 0);
    }, 1000);

    // Start continuous bedtime ASMR ambience
    if ((s.asmrAmbience || 'breath') !== 'off') {
      asmrAudio.start(s.asmrAmbience || 'breath', Number(s.asmrAmbienceVol ?? 0.26), false);
    }
    if (navigator.wakeLock && navigator.wakeLock.request) {
      navigator.wakeLock.request('screen').then((wl) => { app.sleepPlayer.wakeLock = wl; }).catch(() => {});
    }

    applyTheme();
    playSleepCurrentTrack();
  }

  function stepSleepTrack(delta) {
    if (!app.sleepPlayer.list.length) return;
    const len = app.sleepPlayer.list.length;
    app.sleepPlayer.idx = (app.sleepPlayer.idx + delta + len) % len;
    if (app.sleepPlayer.playing) {
      playSleepCurrentTrack();
    } else if (app.sleepPlayer.open) {
      updateSleepPlayerUI();
    }
  }

  function updateSleepPlayerUI() {
    if (!app.sleepPlayer.open) return;
    const sp = app.sleepPlayer;
    const cur = sp.list[sp.idx] || { word: 'LexiDeck', en: 'Close your eyes and listen gently to the rhythm of English.', ja: '目を閉じて、英語の穏やかなリズムを聞き流しましょう。' };
    if ($('#sleepWordTag')) $('#sleepWordTag').textContent = `${cur.word} (${sp.list.length ? sp.idx + 1 : 0}/${sp.list.length})`;
    if ($('#sleepNowEn')) $('#sleepNowEn').textContent = cur.en;
    if ($('#sleepNowJa')) $('#sleepNowJa').textContent = cur.ja;
    if ($('#btnSleepToggle')) $('#btnSleepToggle').textContent = sp.playing ? '⏸' : '▶';
    if ($('#sleepTimerLabel')) {
      $('#sleepTimerLabel').textContent = sp.playing
        ? formatSleepRemaining(sp.timerEndAt ? sp.timerEndAt - Date.now() : 0)
        : (app.state.settings.sleepTimerMin ? `タイマー ${app.state.settings.sleepTimerMin}分` : '連続再生');
    }
  }

  function openSleepPlayerSheet() {
    const s = app.state.settings;
    if (!app.sleepPlayer.list.length) {
      app.sleepPlayer.list = buildSleepPlaylist(s.sleepSource);
      app.sleepPlayer.idx = 0;
    }
    app.sleepPlayer.open = true;
    const sp = app.sleepPlayer;
    const cur = sp.list[sp.idx] || { word: 'LexiDeck', en: 'Every morning, I wake up and take a deep breath.', ja: '毎朝、私は目を覚まして深呼吸をします。' };
    const enVoices = getEnglishVoices();
    const activeVoice = pickVoice(s.accent || 'en-US', s.voicePreset || 'asmr_husky');

    openSheet(`
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <div>
          <h3 style="margin:0;font-size:17px;font-weight:800;color:#F2D69B;">🌙 寝る前 ASMR リスニング</h3>
          <div style="font-size:11px;color:#9C96B0;margin-top:2px;">女性ハスキー囁き調 × 睡眠記憶定着モード（全タブの例文再生にも反映）</div>
        </div>
        <button class="sleep-pill" id="btnCloseSleep">閉じる</button>
      </div>

      <div class="sleep-now-card">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#9C96B0;margin-bottom:6px;">
          <span class="sleep-word-tag" id="sleepWordTag" style="margin:0;">${esc(cur.word)} (${sp.list.length ? sp.idx + 1 : 0}/${sp.list.length})</span>
          <span id="sleepTimerLabel">${sp.playing ? formatSleepRemaining(sp.timerEndAt ? sp.timerEndAt - Date.now() : 0) : (s.sleepTimerMin ? `タイマー ${s.sleepTimerMin}分` : '連続再生')}</span>
        </div>
        <div class="sleep-en" id="sleepNowEn">${esc(cur.en)}</div>
        <div class="sleep-ja" id="sleepNowJa">${esc(cur.ja)}</div>
        <div class="sleep-controls">
          <button class="sleep-ctrl-btn" id="btnSleepPrev" title="前の例文">⏮</button>
          <button class="sleep-play-btn" id="btnSleepToggle" title="再生/停止">${sp.playing ? '⏸' : '▶'}</button>
          <button class="sleep-ctrl-btn" id="btnSleepNext" title="次の例文">⏭</button>
        </div>
      </div>

      <div class="sleep-sec-lbl">声質プリセット（カード・長文の読み上げにも連動）</div>
      <div class="sleep-pill-row">
        ${Object.values(VOICE_PRESETS).map((vp) => `
          <button class="sleep-pill ${(s.voicePreset || 'standard') === vp.id ? 'active' : ''}" data-vpreset="${vp.id}">${vp.label}</button>
        `).join('')}
      </div>

      <div class="sleep-sec-lbl">ASMR 囁き・入眠環境音（Web Audio リアルタイム生成）</div>
      <div class="sleep-pill-row">
        ${AMBIENCE_MODES.map((am) => `
          <button class="sleep-pill ${(s.asmrAmbience || 'breath') === am.id ? 'active' : ''}" data-amb="${am.id}">${am.label}</button>
        `).join('')}
      </div>

      <div class="sleep-sec-lbl">再生リスト &amp; パターン &amp; スリープタイマー</div>
      <div class="sleep-pill-row">
        ${[
          ['today', '今日復習した文'],
          ['priority', '★ 優先・苦手'],
          ['reading', '超入門・長文'],
          ['band1', '基礎例文']
        ].map(([id, lbl]) => `<button class="sleep-pill ${(s.sleepSource || 'today') === id ? 'active' : ''}" data-ssrc="${id}">${lbl}</button>`).join('')}
      </div>
      <div class="sleep-pill-row" style="margin-top:6px;">
        ${[
          ['en_repeat', '英語×2回'],
          ['en_ja_en', '英→日→英'],
          ['en_chunk', 'チャンク間ポーズ']
        ].map(([id, lbl]) => `<button class="sleep-pill ${(s.sleepMode || 'en_repeat') === id ? 'active' : ''}" data-slmode="${id}">${lbl}</button>`).join('')}
      </div>
      <div class="sleep-pill-row" style="margin-top:6px;">
        ${[5, 10, 15, 30, 0].map((m) => `<button class="sleep-pill ${Number(s.sleepTimerMin ?? 15) === m ? 'active' : ''}" data-stimer="${m}">${m === 0 ? '連続' : `${m}分`}</button>`).join('')}
      </div>

      <div class="sleep-sec-lbl">ハスキー度・囁き声の微調整</div>
      <div style="font-size:11px;color:#A8A3B8;">使用ボイス：${esc(activeVoice ? `${activeVoice.name} (${activeVoice.lang})` : '端末デフォルト音声')}</div>
      <select class="sleep-select" id="sleepVoiceSelect">
        <option value="" ${!s.voiceName ? 'selected' : ''}>✨ 自動選択（女性ハスキー最適ボイス優先）</option>
        ${enVoices.map((v) => `<option value="${esc(v.name)}" ${s.voiceName === v.name ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`).join('')}
      </select>

      <div class="sleep-slider-row">
        <span style="min-width:96px;">声の低さ(ハスキー)</span>
        <input type="range" id="sleepPitchRange" min="0.65" max="1.15" step="0.02" value="${Number(s.voicePitch ?? 0.78)}" />
        <span id="sleepPitchVal" style="min-width:34px;text-align:right;">${Number(s.voicePitch ?? 0.78).toFixed(2)}</span>
      </div>
      <div class="sleep-slider-row">
        <span style="min-width:96px;">囁き声の音量</span>
        <input type="range" id="sleepVolRange" min="0.20" max="1.00" step="0.04" value="${Number(s.voiceVolume ?? 0.56)}" />
        <span id="sleepVolVal" style="min-width:34px;text-align:right;">${Math.round(Number(s.voiceVolume ?? 0.56) * 100)}%</span>
      </div>
      <div class="sleep-slider-row">
        <span style="min-width:96px;">ASMR環境音量</span>
        <input type="range" id="sleepAmbVolRange" min="0.05" max="0.60" step="0.03" value="${Number(s.asmrAmbienceVol ?? 0.26)}" />
        <span id="sleepAmbVolVal" style="min-width:34px;text-align:right;">${Math.round(Number(s.asmrAmbienceVol ?? 0.26) * 100)}%</span>
      </div>

      <div class="btn-row" style="margin-top:12px;">
        <button class="sleep-pill active" style="flex:1;padding:10px;text-align:center;" id="btnTestAsmrVoice">🎧 今の声質で例文を試し聞き</button>
      </div>

      <div class="sleep-tip-box">
        <strong>💡 さらにリアルな女性ハスキー囁き声にする無料設定：</strong><br>
        端末の「設定 → アクセシビリティ → 読み上げコンテンツ → 声 → 英語」で、<strong>Ava (プレミアム)</strong> / <strong>Zoe (プレミアム)</strong> / <strong>Serena (拡張)</strong> / <strong>Moira (拡張)</strong> を無料ダウンロードすると、ブラウザ標準音声が劇的に滑らかな低め女性ボイスに進化します。
      </div>
    `, 'sleep-sheet');

    $('#btnCloseSleep').onclick = closeSheet;
    $('#btnSleepToggle').onclick = () => {
      if (app.sleepPlayer.playing) stopSleepPlayback();
      else startSleepPlayback();
    };
    $('#btnSleepPrev').onclick = () => stepSleepTrack(-1);
    $('#btnSleepNext').onclick = () => stepSleepTrack(1);

    document.querySelectorAll('[data-vpreset]').forEach((el) => {
      el.onclick = () => {
        app.state.settings.voicePreset = el.dataset.vpreset;
        applyTheme();
        scheduleSave(true);
        openSleepPlayerSheet();
      };
    });
    document.querySelectorAll('[data-amb]').forEach((el) => {
      el.onclick = () => {
        app.state.settings.asmrAmbience = el.dataset.amb;
        scheduleSave(true);
        if (app.sleepPlayer.playing) {
          if (el.dataset.amb === 'off') asmrAudio.stop(0.4);
          else asmrAudio.start(el.dataset.amb, Number(app.state.settings.asmrAmbienceVol ?? 0.26), false);
        }
        openSleepPlayerSheet();
      };
    });
    document.querySelectorAll('[data-ssrc]').forEach((el) => {
      el.onclick = () => {
        app.state.settings.sleepSource = el.dataset.ssrc;
        app.sleepPlayer.list = buildSleepPlaylist(el.dataset.ssrc);
        app.sleepPlayer.idx = 0;
        scheduleSave(true);
        if (app.sleepPlayer.playing) playSleepCurrentTrack();
        openSleepPlayerSheet();
      };
    });
    document.querySelectorAll('[data-slmode]').forEach((el) => {
      el.onclick = () => {
        app.state.settings.sleepMode = el.dataset.slmode;
        scheduleSave(true);
        openSleepPlayerSheet();
      };
    });
    document.querySelectorAll('[data-stimer]').forEach((el) => {
      el.onclick = () => {
        const m = Number(el.dataset.stimer);
        app.state.settings.sleepTimerMin = m;
        if (app.sleepPlayer.playing) {
          app.sleepPlayer.timerEndAt = m > 0 ? Date.now() + m * MIN_MS : 0;
        }
        scheduleSave(true);
        openSleepPlayerSheet();
      };
    });
    if ($('#sleepVoiceSelect')) {
      $('#sleepVoiceSelect').onchange = (e) => {
        app.state.settings.voiceName = e.target.value;
        scheduleSave(true);
      };
    }
    if ($('#sleepPitchRange')) {
      $('#sleepPitchRange').oninput = (e) => {
        app.state.settings.voicePitch = Number(e.target.value);
        if ($('#sleepPitchVal')) $('#sleepPitchVal').textContent = Number(e.target.value).toFixed(2);
        scheduleSave();
      };
    }
    if ($('#sleepVolRange')) {
      $('#sleepVolRange').oninput = (e) => {
        app.state.settings.voiceVolume = Number(e.target.value);
        if ($('#sleepVolVal')) $('#sleepVolVal').textContent = `${Math.round(Number(e.target.value) * 100)}%`;
        scheduleSave();
      };
    }
    if ($('#sleepAmbVolRange')) {
      $('#sleepAmbVolRange').oninput = (e) => {
        const v = Number(e.target.value);
        app.state.settings.asmrAmbienceVol = v;
        if ($('#sleepAmbVolVal')) $('#sleepAmbVolVal').textContent = `${Math.round(v * 100)}%`;
        asmrAudio.setVolume(v);
        scheduleSave();
      };
    }
    if ($('#btnTestAsmrVoice')) {
      $('#btnTestAsmrVoice').onclick = () => {
        const sample = (app.sleepPlayer.list[app.sleepPlayer.idx]?.en) || 'Close your eyes, take a slow breath, and let each English phrase sink in gently.';
        speakText(sample, 'asmr-test');
      };
    }
  }

  function openWordLookupSheet(rawWord) {
    const card = lookupWordInDict(rawWord);
    if (!card) {
      openSheet(`
        <h3 style="margin:0 0 6px;">${esc(rawWord)}</h3>
        <p style="font-size:13px;color:var(--text-2);margin:0 0 14px;">内蔵辞書に完全一致する見出し語がありませんでした。発音確認やマイカード登録ができます。</p>
        <div class="btn-row">
          <button class="audio-btn" id="shSpeakRaw">🔊 発音を聞く</button>
          <button class="btn-primary" style="flex:1;padding:11px;font-size:14px;" id="shAddRaw">＋ マイカードに登録</button>
        </div>
      `);
      $('#shSpeakRaw').onclick = () => speakText(rawWord);
      $('#shAddRaw').onclick = () => { closeSheet(); openAddCardSheet(rawWord); };
      return;
    }
    openCardDetailSheet(card);
  }

  function openCardDetailSheet(card) {
    const st = getCardState(card.id);
    const mastery = getMasteryStage(st);
    const deckName = DECKS.find((d) => d.id === card.deck)?.name || card.deck;
    openSheet(`
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:8px;">
        <div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
            <span class="badge badge-primary">${esc(deckName.split('（')[0])}</span>
            ${st.status !== 'new' ? `<span class="badge ${mastery.cls}">${mastery.label} ${mastery.score}点</span>` : ''}
          </div>
          <h3 style="margin:6px 0 2px;font-size:21px;font-weight:800;">${esc(card.front)}</h3>
          ${card.ipa ? `<div style="font-family:var(--font-mono);font-size:13px;color:var(--primary);">${esc(card.ipa)}</div>` : ''}
        </div>
        <button class="icon-btn ${st.starred ? 'active' : ''}" id="shStarBtn">${st.starred ? '★ 優先中' : '☆ 優先登録'}</button>
      </div>
      <div style="font-size:15.5px;font-weight:700;margin:10px 0;white-space:pre-line;">${esc(card.meaning)}</div>
      <div class="card-detail-box" style="margin-bottom:14px;">
        ${card.audio ? `<div><strong>例文：</strong>${esc(card.audio)}</div>` : ''}
        ${card.phonetics ? `<div><strong>音声変化：</strong>${esc(card.phonetics)}</div>` : ''}
        ${card.procedure ? `<div><strong>聴解手順：</strong>${esc(card.procedure)}</div>` : ''}
        <div><strong>学習状況：</strong>${st.status === 'new' ? '未学習' : `${st.status} / 間隔 ${st.interval}日 / 復習 ${st.totalReviews || st.reps}回`}</div>
        ${st.status !== 'new' ? `
          <div><strong>習熟＆FSRS：</strong>${mastery.label}（${mastery.score}点）${st.lastRTMs ? ` ／ 直近RT ${(st.lastRTMs / 1000).toFixed(1)}秒` : ''}${st.fsrsS ? ` ／ 安定性S ${Number(st.fsrsS).toFixed(1)}日・難易度D ${Number(st.fsrsD || 5).toFixed(1)}` : ''}${st.hyperErrors ? ` ／ 高自信エラー ${st.hyperErrors}回` : ''}</div>
        ` : ''}
        ${st.firstSeenAt ? `
          <div style="border-top:1px dashed var(--border-strong);padding-top:6px;margin-top:2px;">
            <strong>記憶ログ：</strong>
            実学習 ${formatStudyMs(st.totalStudyMs || 0)}
            ${st.elapsedMsToGrad !== undefined ? ` ／ 初回→習得 ${formatDaysHours(st.elapsedMsToGrad)}` : ` ／ 初回から ${formatDaysHours(Date.now() - st.firstSeenAt)}`}
            ${(st.lapseDelays && st.lapseDelays.length) ? ` ／ 忘却 ${st.lapses}回（平均 ${formatDaysHours(st.lapseDelays.reduce((a, b) => a + b, 0) / st.lapseDelays.length)}で忘却）` : ''}
          </div>
        ` : ''}
      </div>
      <div class="btn-row">
        <button class="audio-btn" id="shSpeakWord">🔊 単語</button>
        ${card.audio ? `<button class="audio-btn" id="shSpeakEx">▶ 例文</button>` : ''}
        <button class="btn-secondary" style="margin-left:auto;" id="shClose">閉じる</button>
      </div>
    `);
    $('#shSpeakWord').onclick = () => speakText(card.front.startsWith('[') ? card.audio : card.front);
    if (card.audio && $('#shSpeakEx')) $('#shSpeakEx').onclick = () => speakText(card.audio);
    $('#shStarBtn').onclick = () => {
      toggleStarCard(card.id);
      openCardDetailSheet(card);
    };
    $('#shClose').onclick = closeSheet;
  }

  function openAddCardSheet(prefillFront = '', prefillMeaning = '', prefillAudio = '') {
    openSheet(`
      <h3 style="margin:0 0 12px;">マイカードを追加</h3>
      <div style="display:flex;flex-direction:column;gap:10px;">
        <input class="text-input" id="addFront" placeholder="表面（英単語・フレーズ・文法問題）" value="${esc(prefillFront)}" />
        <textarea class="text-input" id="addMeaning" rows="3" placeholder="裏面（日本語訳・解説）">${esc(prefillMeaning)}</textarea>
        <input class="text-input" id="addIpa" placeholder="発音記号 IPA（任意）" />
        <input class="text-input" id="addAudio" placeholder="英語例文・読み上げ文（任意）" value="${esc(prefillAudio)}" />
        <div class="btn-row">
          <button class="btn-primary" style="flex:1;padding:12px;font-size:14px;" id="btnSaveCustomCard">保存して復習リストに追加</button>
          <button class="btn-secondary" id="btnCancelSheet">キャンセル</button>
        </div>
      </div>
    `);
    $('#btnCancelSheet').onclick = closeSheet;
    $('#btnSaveCustomCard').onclick = () => {
      const front = $('#addFront').value.trim();
      const meaning = $('#addMeaning').value.trim();
      const ipa = $('#addIpa').value.trim();
      const audio = $('#addAudio').value.trim() || front;
      if (!front || !meaning) {
        showToast('表面と裏面を入力してください');
        return;
      }
      const id = `c_${Date.now()}`;
      const row = [id, 'custom', front, meaning, ipa, '', '', audio, 'Custom'];
      app.state.customCards.push(row);
      app.state.cardStates[id] = { status: 'new', reps: 0, interval: 0, ease: 2.5, due: 0, lapses: 0, step: 0, starred: true };
      hydrateCards();
      scheduleSave(true);
      closeSheet();
      showToast('マイカードを追加しました（★優先リストにも登録済）');
      render();
    };
  }

  function openTsvImportSheet() {
    openSheet(`
      <h3 style="margin:0 0 6px;">パイプ区切り TSV インポート</h3>
      <p style="font-size:12.5px;color:var(--text-2);margin:0 0 10px;">
        パイプ区切り4列（<code>Front|Back|Audio_EN|Tags</code>）形式のテキストを貼り付けるかファイルを選択すると追加登録できます。
      </p>
      <textarea class="text-input" id="tsvPasteArea" rows="6" placeholder="word|意味：...|Example sentence.|Vocab_Band1 Business"></textarea>
      <div class="btn-row" style="margin-top:10px;">
        <button class="btn-primary" style="flex:1;padding:12px;font-size:14px;" id="btnRunTsvImport">インポート実行</button>
        <button class="btn-secondary" id="btnCancelSheet">閉じる</button>
      </div>
    `);
    $('#btnCancelSheet').onclick = closeSheet;
    $('#btnRunTsvImport').onclick = () => {
      const raw = $('#tsvPasteArea').value.trim();
      if (!raw) return;
      const lines = raw.split(/\r?\n/);
      let added = 0;
      for (const ln of lines) {
        const parts = ln.split('|');
        if (parts.length < 2) continue;
        const front = parts[0].trim();
        const back = parts[1].replace(/<br\s*\/?>/gi, '\n').trim();
        const audio = (parts[2] || front).trim();
        const tags = (parts[3] || 'Imported').trim();
        if (!front || !back || front.startsWith('※')) continue;
        const id = `imp_${Date.now()}_${added}`;
        app.state.customCards.push([id, 'custom', front, back, '', '', '', audio, tags]);
        added++;
      }
      if (added > 0) {
        hydrateCards();
        scheduleSave(true);
        showToast(`${added}枚のカードをインポートしました`);
        closeSheet();
        render();
      } else {
        showToast('有効なパイプ区切り行が見つかりませんでした');
      }
    };
  }

  /* ======================== BACKUP, RESTORE & RESEARCH CSV EXPORT ======================== */
  function buildBackupPayload() {
    return JSON.stringify({
      app: 'LexiDeck',
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      state: app.state
    }, null, 2);
  }

  async function shareOrDownloadFile(content, fname, mime, shareTitle) {
    const file = new File([content], fname, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: shareTitle });
        showToast('共有シートから保存しました');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`${fname} をダウンロードしました`);
  }

  async function exportBackupFile() {
    await shareOrDownloadFile(buildBackupPayload(), `lexideck-backup-${todayStr()}.json`, 'application/json', 'LexiDeck 学習履歴バックアップ');
  }

  function csvCell(v) {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  async function exportReviewEventsCsv() {
    const events = app.state.reviewEvents || [];
    if (!events.length) {
      showToast('まだ出力できるレビューログがありません');
      return;
    }
    const dowJp = ['日', '月', '火', '水', '木', '金', '土'];
    const header = [
      'timestamp_iso', 'local_date', 'hour', 'time_band', 'weekday', 'is_holiday',
      'card_id', 'word', 'deck', 'rating', 'recalled', 'study_sec', 'rt_sec',
      'confidence', 'speed_tier', 'mastery_quadrant', 'mastery_score', 'study_mode', 'aloud',
      'elapsed_hours', 'is_lapse', 'prev_status', 'next_status', 'next_interval_days',
      'fsrs_stability', 'fsrs_difficulty'
    ];
    const rows = [header.join(',')];
    for (const ev of events) {
      const d = new Date(ev.ts);
      const localDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const band = ev.hr >= 5 && ev.hr <= 10 ? 'morning' : ev.hr <= 15 ? 'midday' : ev.hr <= 19 ? 'evening' : ev.hr <= 23 ? 'night' : 'late_night';
      const card = app.cardMap.get(ev.cid);
      rows.push([
        d.toISOString(),
        localDate,
        ev.hr,
        band,
        dowJp[ev.dow] || '',
        ev.hol ? 1 : 0,
        ev.cid,
        card ? card.front : '',
        ev.dk || '',
        ev.r,
        ev.r >= 2 ? 1 : 0,
        ((ev.dur || 0) / 1000).toFixed(2),
        ev.rt ? (ev.rt / 1000).toFixed(2) : '',
        ev.cf ?? '',
        ev.sp || '',
        ev.mq || '',
        ev.ms ?? '',
        ev.md || 'en2ja',
        ev.al ? 1 : 0,
        ev.el !== null && ev.el !== undefined ? (ev.el / 3600000).toFixed(2) : '',
        ev.lp ? 1 : 0,
        ev.ps || '',
        ev.ns || '',
        ev.ivl ?? '',
        ev.fs ?? '',
        ev.fd ?? ''
      ].map(csvCell).join(','));
    }
    await shareOrDownloadFile('\uFEFF' + rows.join('\r\n'), `lexideck-review-log-${todayStr()}.csv`, 'text/csv;charset=utf-8', 'LexiDeck 記憶研究レビューログCSV');
  }

  async function exportWordSummaryCsv() {
    const a = computeMemoryAnalytics();
    if (!a.wordRows.length) {
      showToast('まだ出力できる単語ログがありません');
      return;
    }
    const header = [
      'card_id', 'word', 'deck', 'status', 'mastery_stage', 'mastery_score',
      'interval_days', 'total_reviews', 'total_study_sec', 'total_study_hours',
      'last_rt_sec', 'hours_to_graduate', 'days_to_graduate', 'lapses', 'hyper_errors',
      'avg_forget_hours', 'avg_forget_days', 'fsrs_stability', 'fsrs_difficulty'
    ];
    const rows = [header.join(',')];
    for (const w of a.wordRows) {
      const st = app.state.cardStates[w.cid] || {};
      const m = getMasteryStage(st);
      rows.push([
        w.cid,
        w.front,
        w.deck,
        w.status,
        m.code,
        m.score,
        w.interval,
        w.reps,
        (w.studyMs / 1000).toFixed(1),
        (w.studyMs / 3600000).toFixed(4),
        st.lastRTMs ? (st.lastRTMs / 1000).toFixed(2) : '',
        w.elapsedToGrad !== null ? (w.elapsedToGrad / 3600000).toFixed(2) : '',
        w.elapsedToGrad !== null ? (w.elapsedToGrad / DAY_MS).toFixed(2) : '',
        w.lapses,
        st.hyperErrors || 0,
        w.avgForgetMs !== null ? (w.avgForgetMs / 3600000).toFixed(2) : '',
        w.avgForgetMs !== null ? (w.avgForgetMs / DAY_MS).toFixed(2) : '',
        st.fsrsS ? Number(st.fsrsS).toFixed(2) : '',
        st.fsrsD ? Number(st.fsrsD).toFixed(2) : ''
      ].map(csvCell).join(','));
    }
    await shareOrDownloadFile('\uFEFF' + rows.join('\r\n'), `lexideck-word-memory-${todayStr()}.csv`, 'text/csv;charset=utf-8', 'LexiDeck 単語別記憶サマリーCSV');
  }

  function applyBackupJson(rawText) {
    try {
      const parsed = JSON.parse(rawText);
      const st = parsed.state || parsed;
      if (!st || typeof st.cardStates !== 'object') throw new Error('Invalid format');
      // Merge reviewEvents without duplicates
      const existingEvents = Array.isArray(app.state.reviewEvents) ? app.state.reviewEvents : [];
      const incomingEvents = Array.isArray(st.reviewEvents) ? st.reviewEvents : [];
      const evKeySet = new Set(existingEvents.map((e) => `${e.ts}_${e.cid}`));
      const mergedEvents = [...existingEvents];
      for (const ev of incomingEvents) {
        const k = `${ev.ts}_${ev.cid}`;
        if (!evKeySet.has(k)) { evKeySet.add(k); mergedEvents.push(ev); }
      }
      mergedEvents.sort((a, b) => a.ts - b.ts);

      app.state = {
        cardStates: { ...app.state.cardStates, ...st.cardStates },
        dailyLogs: { ...app.state.dailyLogs, ...st.dailyLogs },
        reviewEvents: mergedEvents,
        drillStates: { ...app.state.drillStates, ...st.drillStates },
        readingStates: { ...app.state.readingStates, ...st.readingStates },
        customCards: st.customCards || app.state.customCards,
        settings: { ...DEFAULT_SETTINGS, ...(st.settings || {}) },
        lastSavedAt: new Date().toISOString()
      };
      hydrateCards();
      applyTheme();
      scheduleSave(true);
      showToast('学習履歴・記憶研究データを復元しました！');
      render();
    } catch (e) {
      showToast('バックアップJSONの形式が正しくありません');
    }
  }

  /* ======================== MAIN RENDER & EVENT BINDING ======================== */
  function render() {
    // Update top subtitle
    const sub = $('#topSub');
    if (sub && app.bundle) {
      sub.textContent = `単語・文法 ${app.cards.length.toLocaleString()}枚 / 長文 ${(app.bundle.readingPassages || []).length}本`;
    }

    // Update active nav item
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === app.tab);
    });

    const view = $('#mainView');
    if (app.tab === 'anki') {
      view.innerHTML = app.study ? renderAnkiSession() : renderAnkiHome();
    } else if (app.tab === 'grammar') {
      view.innerHTML = renderGrammarTab();
    } else if (app.tab === 'reading') {
      view.innerHTML = renderReadingTab();
    } else if (app.tab === 'browse') {
      view.innerHTML = renderBrowseTab();
    } else if (app.tab === 'stats') {
      view.innerHTML = renderStatsTab();
    }

    bindViewEvents();
    updateLiveTimerUI();
  }

  function bindViewEvents() {
    const view = $('#mainView');

    // Start deck buttons (home or grammar ref)
    view.querySelectorAll('[data-start-deck]').forEach((el) => {
      el.onclick = () => {
        app.tab = 'anki';
        startStudyDeck(el.dataset.startDeck);
      };
    });

    // SRS session controls
    if ($('#btnExitStudy')) {
      $('#btnExitStudy').onclick = () => { stopSpeech(); stopCardTimer(); app.study = null; render(); };
    }
    if ($('#btnUndo')) $('#btnUndo').onclick = undoLastRating;
    if ($('#btnStarCur') && app.study?.current) {
      $('#btnStarCur').onclick = () => { toggleStarCard(app.study.current.id); render(); };
    }
    view.querySelectorAll('[data-flip-conf]').forEach((el) => {
      el.onclick = () => flipCurrentCard(Number(el.dataset.flipConf));
    });
    view.querySelectorAll('[data-smode]').forEach((el) => {
      el.onclick = () => {
        const nextMode = el.dataset.smode;
        if (!['en2ja', 'cloze', 'ja2en'].includes(nextMode)) return;
        app.state.settings.studyMode = nextMode;
        if (app.study && !app.study.flipped) resetCardTimer();
        scheduleSave(true);
        render();
      };
    });
    if ($('#btnToggleAloud') && app.study) {
      $('#btnToggleAloud').onclick = (e) => {
        e.stopPropagation();
        app.study.aloudDone = !app.study.aloudDone;
        render();
      };
    }
    const fcBox = $('#flashcardBox');
    if (fcBox && app.study?.current) {
      let sx = 0, sy = 0;
      fcBox.addEventListener('touchstart', (e) => {
        if (e.touches.length === 1) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }
      }, { passive: true });
      fcBox.addEventListener('touchend', (e) => {
        if (!app.study?.flipped) return;
        const dx = e.changedTouches[0].clientX - sx;
        const dy = e.changedTouches[0].clientY - sy;
        if (Math.abs(dx) > 65 && Math.abs(dy) < 55) {
          rateCurrentCard(dx < 0 ? 1 : 3);
        }
      }, { passive: true });
      fcBox.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        if (!app.study.flipped) flipCurrentCard(2);
      });
    }
    view.querySelectorAll('[data-rate]').forEach((el) => {
      el.onclick = () => rateCurrentCard(Number(el.dataset.rate));
    });
    view.querySelectorAll('[data-speak]').forEach((el) => {
      el.onclick = (e) => { e.stopPropagation(); speakText(el.dataset.speak); };
    });

    // Grammar tab controls
    view.querySelectorAll('[data-gsub]').forEach((el) => {
      el.onclick = () => { app.grammarSub = el.dataset.gsub; render(); };
    });
    view.querySelectorAll('[data-toggle-ref]').forEach((el) => {
      el.onclick = () => {
        const id = el.dataset.toggleRef;
        if (app.openRefUnits.has(id)) app.openRefUnits.delete(id);
        else app.openRefUnits.add(id);
        render();
      };
    });
    view.querySelectorAll('[data-jump-drill]').forEach((el) => {
      el.onclick = () => {
        app.grammarSub = 'drill';
        app.grammarUnitFilter = el.dataset.jumpDrill;
        app.grammarOnlyUnmastered = false;
        app.grammarDrillIdx = 0;
        app.grammarChoicePicked = null;
        render();
      };
    });
    view.querySelectorAll('[data-gunit]').forEach((el) => {
      el.onclick = () => {
        app.grammarUnitFilter = el.dataset.gunit;
        app.grammarDrillIdx = 0;
        app.grammarChoicePicked = null;
        render();
      };
    });
    if ($('#btnToggleUnmastered')) {
      $('#btnToggleUnmastered').onclick = () => {
        app.grammarOnlyUnmastered = !app.grammarOnlyUnmastered;
        app.grammarDrillIdx = 0;
        app.grammarChoicePicked = null;
        render();
      };
    }
    if ($('#btnResetDrillFilter')) {
      $('#btnResetDrillFilter').onclick = () => {
        app.grammarUnitFilter = 'all';
        app.grammarOnlyUnmastered = false;
        app.grammarDrillIdx = 0;
        app.grammarChoicePicked = null;
        render();
      };
    }
    view.querySelectorAll('[data-pick-choice]').forEach((el) => {
      el.onclick = () => {
        const drills = (app.bundle.grammarDrills || []).filter((q) =>
          (app.grammarUnitFilter === 'all' || q.unitId === app.grammarUnitFilter) &&
          (!app.grammarOnlyUnmastered || !app.state.drillStates[q.id]?.correct)
        );
        const q = drills[app.grammarDrillIdx];
        if (!q) return;
        const idx = Number(el.dataset.pickChoice);
        app.grammarChoicePicked = idx;
        const prev = app.state.drillStates[q.id] || { attempts: 0 };
        app.state.drillStates[q.id] = { answered: true, correct: idx === q.answer, attempts: prev.attempts + 1 };
        getTodayLog().drills++;
        scheduleSave();
        render();
      };
    });
    if ($('#btnNextDrill')) {
      $('#btnNextDrill').onclick = () => { app.grammarDrillIdx++; app.grammarChoicePicked = null; render(); };
    }
    if ($('#btnPrevDrill')) {
      $('#btnPrevDrill').onclick = () => { app.grammarDrillIdx = Math.max(0, app.grammarDrillIdx - 1); app.grammarChoicePicked = null; render(); };
    }
    if ($('#btnAddDrillToAnki')) {
      $('#btnAddDrillToAnki').onclick = () => {
        const drills = (app.bundle.grammarDrills || []).filter((q) =>
          (app.grammarUnitFilter === 'all' || q.unitId === app.grammarUnitFilter) &&
          (!app.grammarOnlyUnmastered || !app.state.drillStates[q.id]?.correct)
        );
        const q = drills[app.grammarDrillIdx];
        if (!q) return;
        const id = `dr_${q.id}`;
        if (!app.cardMap.has(id)) {
          app.state.customCards.push([
            id, 'custom', `[文法4択・${q.unitName}] ${q.sentence}`,
            `正解：${q.choices[q.answer]}\n${q.explanation}\n和訳：${q.translation}`,
            '', '', '', q.audio, 'Grammar_Drill'
          ]);
          hydrateCards();
        }
        const st = getCardState(id);
        st.starred = true;
        app.state.cardStates[id] = st;
        scheduleSave(true);
        showToast('この文法問題を優先復習リストに追加しました');
      };
    }

    // Reading tab controls
    if ($('#btnOpenSleepFromReading')) {
      $('#btnOpenSleepFromReading').onclick = () => openSleepPlayerSheet();
    }
    view.querySelectorAll('[data-rcat]').forEach((el) => {
      el.onclick = () => { app.readingCat = el.dataset.rcat; render(); };
    });
    view.querySelectorAll('[data-rlv]').forEach((el) => {
      el.onclick = () => { app.readingLevel = el.dataset.rlv; render(); };
    });
    view.querySelectorAll('[data-open-reading]').forEach((el) => {
      el.onclick = () => {
        app.activeReadingId = el.dataset.openReading;
        app.readingEvidence = null;
        app.readingFocusIdx = 0;
        const p = (app.bundle?.readingPassages || []).find((x) => x.id === app.activeReadingId);
        const cov = p ? analyzePassageVocab(p) : { coveragePct: 100 };
        // Automatically open helpful scaffolding when passage coverage is below 95%
        app.readingShowRuby = true;
        app.readingShowSlash = true;
        app.readingShowNote = true;
        app.readingFocusMode = false;
        app.readingPrelearnOpen = cov.coveragePct < 95;
        window.scrollTo({ top: 0, behavior: 'instant' });
        render();
      };
    });
    if ($('#btnCloseReading')) {
      $('#btnCloseReading').onclick = () => { stopSpeech(); app.activeReadingId = null; render(); };
    }
    view.querySelectorAll('[data-scaffold]').forEach((el) => {
      el.onclick = () => {
        const lv = el.dataset.scaffold;
        if (lv === 'full') {
          app.readingFocusMode = false;
          app.readingShowRuby = true;
          app.readingShowSlash = true;
          app.readingShowNote = true;
        } else if (lv === 'chunk') {
          app.readingFocusMode = false;
          app.readingShowRuby = false;
          app.readingShowSlash = true;
          app.readingShowNote = true;
        } else if (lv === 'focus') {
          app.readingFocusMode = true;
          app.readingShowRuby = true;
          app.readingShowSlash = true;
          app.readingShowNote = true;
        } else if (lv === 'raw') {
          app.readingFocusMode = false;
          app.readingShowRuby = false;
          app.readingShowSlash = false;
          app.readingShowNote = false;
        }
        render();
      };
    });
    if ($('#btnToggleRuby')) {
      $('#btnToggleRuby').onclick = () => { app.readingShowRuby = !app.readingShowRuby; render(); };
    }
    if ($('#btnToggleSlash')) {
      $('#btnToggleSlash').onclick = () => { app.readingShowSlash = !app.readingShowSlash; render(); };
    }
    if ($('#btnToggleNote')) {
      $('#btnToggleNote').onclick = () => { app.readingShowNote = !app.readingShowNote; render(); };
    }
    if ($('#btnTogglePrelearn')) {
      $('#btnTogglePrelearn').onclick = () => { app.readingPrelearnOpen = !app.readingPrelearnOpen; render(); };
    }
    view.querySelectorAll('[data-clear-word]').forEach((el) => {
      el.onclick = () => {
        app.readingClearedWords.add(el.dataset.clearWord);
        showToast(`「${el.dataset.clearWord}」を既知語にしてルビを解除しました`);
        render();
      };
    });
    view.querySelectorAll('[data-star-word]').forEach((el) => {
      el.onclick = () => {
        toggleStarCard(el.dataset.starWord);
        render();
      };
    });
    if ($('#btnStarAllUnknown')) {
      $('#btnStarAllUnknown').onclick = () => {
        const p = (app.bundle?.readingPassages || []).find((x) => x.id === app.activeReadingId);
        if (!p) return;
        const cov = analyzePassageVocab(p);
        let added = 0;
        for (const u of cov.unknowns) {
          const st = getCardState(u.card.id);
          if (!st.starred) {
            st.starred = true;
            app.state.cardStates[u.card.id] = st;
            added++;
          }
        }
        scheduleSave(true);
        showToast(added > 0 ? `未知語 ${added}語を★優先復習リストに登録しました` : '未知語はすべて登録済みです');
        render();
      };
    }
    if ($('#btnPlayAssisted')) {
      $('#btnPlayAssisted').onclick = () => {
        const p = (app.bundle?.readingPassages || []).find((x) => x.id === app.activeReadingId);
        if (p) playReadingSequentially(p, app.readingFocusMode ? app.readingFocusIdx : 0);
      };
    }
    if ($('#btnFocusPrev')) {
      $('#btnFocusPrev').onclick = () => {
        stopSpeech();
        app.readingFocusIdx = Math.max(0, app.readingFocusIdx - 1);
        render();
      };
    }
    if ($('#btnFocusNext')) {
      $('#btnFocusNext').onclick = () => {
        stopSpeech();
        app.readingFocusIdx++;
        render();
      };
    }
    if ($('#btnCycleSpeed')) {
      $('#btnCycleSpeed').onclick = () => {
        const speeds = [0.75, 0.9, 1.0, 1.15];
        const cur = Number(app.state.settings.speechRate || 0.95);
        const next = speeds.find((v) => v > cur + 0.01) || speeds[0];
        app.state.settings.speechRate = next;
        scheduleSave();
        showToast(`読み上げ速度：${next}x`);
        render();
      };
    }
    if ($('#btnStopAudio')) {
      $('#btnStopAudio').onclick = () => { stopSpeech(); render(); };
    }
    view.querySelectorAll('[data-speak-sent]').forEach((el) => {
      el.onclick = () => {
        speakText(el.dataset.speakSent, el.dataset.skey, () => render());
        render();
      };
    });
    view.querySelectorAll('[data-speak-chunks]').forEach((el) => {
      el.onclick = () => {
        speakChunksWithPauses(el.dataset.speakChunks, el.dataset.skey, () => render(), 560);
        render();
      };
    });
    view.querySelectorAll('[data-lookup]').forEach((el) => {
      el.onclick = () => openWordLookupSheet(el.dataset.lookup);
    });
    view.querySelectorAll('[data-r-ans]').forEach((el) => {
      el.onclick = () => {
        const [qIdx, cIdx] = el.dataset.rAns.split(':').map(Number);
        const p = app.bundle.readingPassages.find((x) => x.id === app.activeReadingId);
        if (!p) return;
        const rs = app.state.readingStates[p.id] || { answers: {}, bestScore: 0, reps: 0, interval: 0, ease: 2.5, status: 'new', due: 0 };
        rs.answers = rs.answers || {};
        rs.answers[qIdx] = cIdx;
        const score = p.questions.reduce((acc, q, i) => acc + (rs.answers[i] === q.answer ? 1 : 0), 0);
        rs.bestScore = Math.max(rs.bestScore || 0, score);
        app.state.readingStates[p.id] = rs;
        scheduleSave();
        render();
      };
    });
    view.querySelectorAll('[data-show-evidence]').forEach((el) => {
      el.onclick = () => {
        app.readingFocusMode = false;
        app.readingEvidence = el.dataset.showEvidence;
        render();
        const target = document.getElementById(`sent-${app.readingEvidence}`);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      };
    });
    if ($('#btnResetReadingQ')) {
      $('#btnResetReadingQ').onclick = () => {
        const rs = app.state.readingStates[app.activeReadingId];
        if (rs) { rs.answers = {}; scheduleSave(); render(); }
      };
    }
    view.querySelectorAll('[data-rate-reading]').forEach((el) => {
      el.onclick = () => {
        const rating = Number(el.dataset.rateReading);
        const pid = app.activeReadingId;
        const prev = app.state.readingStates[pid] || { answers: {}, bestScore: 0, reps: 0, interval: 0, ease: 2.5, status: 'new', due: 0 };
        const { nextState, label } = computeNextSM2(prev, rating);
        app.state.readingStates[pid] = { ...prev, ...nextState };
        getTodayLog().readings++;
        scheduleSave(true);
        showToast(`長文の次回再読を「${label}後」に設定しました`);
        app.activeReadingId = null;
        render();
      };
    });

    // Browse tab controls
    if ($('#browseSearchInput')) {
      const inp = $('#browseSearchInput');
      inp.oninput = (e) => {
        app.browseQuery = e.target.value;
        app.browseLimit = 50;
        const pos = inp.selectionStart;
        render();
        const fresh = $('#browseSearchInput');
        if (fresh) { fresh.focus(); fresh.setSelectionRange(pos, pos); }
      };
    }
    view.querySelectorAll('[data-bstatus]').forEach((el) => {
      el.onclick = () => { app.browseStatus = el.dataset.bstatus; app.browseLimit = 50; render(); };
    });
    view.querySelectorAll('[data-bdeck]').forEach((el) => {
      el.onclick = () => { app.browseDeck = el.dataset.bdeck; app.browseLimit = 50; render(); };
    });
    view.querySelectorAll('[data-inspect-card]').forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest('button')) return;
        const c = app.cardMap.get(el.dataset.inspectCard);
        if (c) openCardDetailSheet(c);
      };
    });
    view.querySelectorAll('[data-speak-stop]').forEach((el) => {
      el.onclick = (e) => { e.stopPropagation(); speakText(el.dataset.speakStop); };
    });
    if ($('#btnLoadMoreBrowse')) {
      $('#btnLoadMoreBrowse').onclick = () => { app.browseLimit += 50; render(); };
    }
    if ($('#btnOpenAddCard')) $('#btnOpenAddCard').onclick = () => openAddCardSheet();
    if ($('#btnOpenTsvImport')) $('#btnOpenTsvImport').onclick = openTsvImportSheet;

    // Stats, Memory Research Lab & Settings controls
    view.querySelectorAll('[data-ssub]').forEach((el) => {
      el.onclick = () => { app.statsSub = el.dataset.ssub; render(); };
    });
    if ($('#setLabWordSort')) {
      $('#setLabWordSort').onchange = (e) => { app.labWordSort = e.target.value; app.labWordLimit = 20; render(); };
    }
    if ($('#btnMoreLabWords')) {
      $('#btnMoreLabWords').onclick = () => { app.labWordLimit += 20; render(); };
    }
    if ($('#btnExportEventsCsv')) $('#btnExportEventsCsv').onclick = exportReviewEventsCsv;
    if ($('#btnExportWordsCsv')) $('#btnExportWordsCsv').onclick = exportWordSummaryCsv;

    if ($('#btnExportBackup')) $('#btnExportBackup').onclick = exportBackupFile;
    if ($('#btnCopyBackup')) {
      $('#btnCopyBackup').onclick = async () => {
        try {
          await navigator.clipboard.writeText(buildBackupPayload());
          showToast('学習履歴JSONをクリップボードにコピーしました');
        } catch (_) {
          showToast('コピーに失敗しました。「ファイルへ保存」をご利用ください');
        }
      };
    }
    if ($('#inputRestoreFile')) {
      $('#inputRestoreFile').onchange = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => applyBackupJson(reader.result);
        reader.readAsText(file);
      };
    }
    if ($('#btnPasteRestore')) {
      $('#btnPasteRestore').onclick = () => {
        openSheet(`
          <h3 style="margin:0 0 8px;">JSONを貼り付けて履歴を復元</h3>
          <textarea class="text-input" id="restoreJsonArea" rows="6" placeholder='{"app":"LexiDeck",...}'></textarea>
          <div class="btn-row" style="margin-top:10px;">
            <button class="btn-primary" style="flex:1;padding:12px;font-size:14px;" id="btnDoPasteRestore">復元を実行</button>
            <button class="btn-secondary" id="btnCancelSheet">キャンセル</button>
          </div>
        `);
        $('#btnCancelSheet').onclick = closeSheet;
        $('#btnDoPasteRestore').onclick = () => {
          applyBackupJson($('#restoreJsonArea').value);
          closeSheet();
        };
      };
    }
    if ($('#setScheduler')) {
      $('#setScheduler').onchange = (e) => {
        app.state.settings.scheduler = e.target.value;
        scheduleSave(true);
        showToast(e.target.value === 'fsrs' ? 'FSRS適応アルゴリズムに切替ました' : 'SM-2 + RT補正に切替ました');
        render();
      };
    }
    if ($('#setTargetRetention')) {
      $('#setTargetRetention').onchange = (e) => {
        app.state.settings.targetRetention = Number(e.target.value);
        scheduleSave(true);
        showToast(`目標記憶保持率を ${Math.round(Number(e.target.value) * 100)}% に設定しました`);
        render();
      };
    }
    if ($('#setVoicePreset')) {
      $('#setVoicePreset').onchange = (e) => {
        app.state.settings.voicePreset = e.target.value;
        applyTheme();
        scheduleSave(true);
        const lbl = (VOICE_PRESETS[e.target.value] || VOICE_PRESETS.standard).label;
        showToast(`声質プリセット：${lbl}`);
      };
    }
    if ($('#btnOpenSleepFromSettings')) {
      $('#btnOpenSleepFromSettings').onclick = () => openSleepPlayerSheet();
    }
    if ($('#setNewLimit')) {
      $('#setNewLimit').onchange = (e) => { app.state.settings.dailyNewLimit = Number(e.target.value); scheduleSave(true); showToast('設定を保存しました'); };
    }
    if ($('#setDailyGoal')) {
      $('#setDailyGoal').onchange = (e) => { app.state.settings.dailyGoal = Number(e.target.value); scheduleSave(true); showToast('設定を保存しました'); };
    }
    if ($('#setAccent')) {
      $('#setAccent').onchange = (e) => { app.state.settings.accent = e.target.value; applyTheme(); scheduleSave(true); };
    }
    if ($('#setRate')) {
      $('#setRate').onchange = (e) => { app.state.settings.speechRate = Number(e.target.value); scheduleSave(true); };
    }
    if ($('#setAutoPlay')) {
      $('#setAutoPlay').onchange = (e) => { app.state.settings.autoPlayAudio = e.target.checked; scheduleSave(true); };
    }
  }

  function flipCurrentCard(conf = 2) {
    if (!app.study || !app.study.current || app.study.flipped) return;
    app.study.confidence = [1, 2, 3].includes(conf) ? conf : 2;
    app.study.rtMs = getElapsedCardMs();
    app.study.flipped = true;
    render();
    if (app.state.settings.autoPlayAudio && app.study.current.audio) {
      speakText(app.study.current.audio);
    }
  }

  /* ======================== GLOBAL SHELL EVENTS & BOOTSTRAP ======================== */
  function bindShellEvents() {
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.onclick = () => {
        stopSpeech(app.sleepPlayer.playing);
        app.tab = btn.dataset.tab;
        if (app.tab !== 'anki') { stopCardTimer(); app.study = null; }
        window.scrollTo({ top: 0, behavior: 'instant' });
        render();
      };
    });

    if ($('#btnSleepAsmr')) {
      $('#btnSleepAsmr').onclick = () => openSleepPlayerSheet();
    }

    $('#btnTheme').onclick = () => {
      const isDark = document.documentElement.classList.contains('dark');
      app.state.settings.theme = isDark ? 'light' : 'dark';
      applyTheme();
      scheduleSave(true);
    };

    $('#btnAccent').onclick = () => {
      app.state.settings.accent = app.state.settings.accent === 'en-US' ? 'en-GB' : 'en-US';
      applyTheme();
      scheduleSave(true);
      showToast(app.state.settings.accent === 'en-GB' ? '発音アクセント：イギリス英語 (UK)' : '発音アクセント：アメリカ英語 (US)');
    };

    // Preload speech voices on browsers that populate getVoices() asynchronously
    if ('speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
      window.speechSynthesis.onvoiceschanged = () => {
        if (app.sleepPlayer.open) openSleepPlayerSheet();
      };
    }

    // Keyboard shortcuts (for desktop/tablet external keyboard)
    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (app.tab === 'anki' && app.study && app.study.current) {
        if (e.code === 'Space') { e.preventDefault(); if (!app.study.flipped) flipCurrentCard(2); }
        else if (!app.study.flipped && ['1', '2', '3'].includes(e.key)) flipCurrentCard(Number(e.key));
        else if (app.study.flipped && ['1', '2', '3', '4'].includes(e.key)) rateCurrentCard(Number(e.key));
        else if (e.key.toLowerCase() === 'r' && app.study.current.audio) speakText(app.study.current.audio);
        else if (e.key.toLowerCase() === 'z') undoLastRating();
      }
    });

    // Pause active timer & save safely on app switch / screen lock
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        pauseCardTimer();
        persistUserState();
      } else {
        resumeCardTimer();
      }
    });
  }

  async function init() {
    await loadUserState();
    applyTheme();
    bindShellEvents();

    // Register Service Worker for offline PWA (skip on file:// or sandboxed preview)
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    try {
      app.bundle = await loadBundle();
      hydrateCards();
      render();
    } catch (err) {
      $('#mainView').innerHTML = `
        <div class="panel empty-state">
          <h3>データの読み込みに失敗しました</h3>
          <p style="font-size:13px;">${esc(err.message)}</p>
        </div>
      `;
    }
  }

  init();
})();
