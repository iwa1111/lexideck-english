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
    dailyGoal: 30
  };

  /* ======================== APP STATE ======================== */
  const app = {
    bundle: null,
    cards: [],          // normalized card objects
    cardMap: new Map(), // id -> card
    dictMap: new Map(), // lowercase headword -> card (for reading tap lookup)
    state: {
      cardStates: {},   // id -> { status, reps, interval, ease, due, lapses, step, starred }
      dailyLogs: {},    // 'YYYY-MM-DD' -> { reviewed, again, hard, good, easy, newSeen, drills, readings }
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
    grammarSub: 'drill', // drill | ref
    grammarUnitFilter: 'all',
    grammarOnlyUnmastered: false,
    grammarDrillIdx: 0,
    grammarChoicePicked: null,
    openRefUnits: new Set(['g01']),

    readingLevel: 'すべて',
    readingCat: 'すべて',
    activeReadingId: null,
    readingShowSlash: false,
    readingShowNote: false,
    readingEvidence: null, // "docIdx-sentIdx"
    speakingKey: null,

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
      app.state.dailyLogs[key] = { reviewed: 0, again: 0, hard: 0, good: 0, easy: 0, newSeen: 0, drills: 0, readings: 0 };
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

  /* ======================== SM-2 SPACED REPETITION ENGINE ======================== */
  function getCardState(id) {
    return app.state.cardStates[id] || {
      status: 'new', // new | learning | review | relearning
      reps: 0,
      interval: 0,   // days
      ease: 2.5,
      due: 0,        // timestamp ms
      lapses: 0,
      step: 0,
      starred: false
    };
  }

  // Returns { nextState, label } without mutating original
  function computeNextSM2(st, rating) {
    // rating: 1=Again, 2=Hard, 3=Good, 4=Easy
    const now = Date.now();
    const s = { ...st };

    if (s.status === 'new' || s.status === 'learning' || s.status === 'relearning') {
      if (rating === 1) {
        s.status = s.reps > 0 ? 'relearning' : 'learning';
        s.step = 0;
        s.interval = 0;
        s.due = now + 1 * MIN_MS;
        if (st.status === 'review') s.lapses = (s.lapses || 0) + 1;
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
        // Graduate to review
        s.status = 'review';
        s.reps = (s.reps || 0) + 1;
        s.interval = s.status === 'relearning' ? Math.max(1, Math.round((st.interval || 1) * 0.5)) : 1;
        s.due = now + s.interval * DAY_MS;
        return { nextState: s, label: formatInterval(s.interval) };
      }
      // Easy (4) -> graduate immediately with 4 days
      s.status = 'review';
      s.reps = (s.reps || 0) + 1;
      s.interval = 4;
      s.ease = Math.min(3.0, (s.ease || 2.5) + 0.15);
      s.due = now + 4 * DAY_MS;
      return { nextState: s, label: '4日' };
    }

    // Status === 'review'
    const ivl = Math.max(1, s.interval || 1);
    const ef = Math.max(1.3, s.ease || 2.5);
    if (rating === 1) {
      s.status = 'relearning';
      s.lapses = (s.lapses || 0) + 1;
      s.ease = Math.max(1.3, ef - 0.2);
      s.interval = Math.max(1, Math.round(ivl * 0.25));
      s.step = 0;
      s.due = now + 10 * MIN_MS;
      if (s.lapses >= 3) s.starred = true; // Auto-star leech cards
      return { nextState: s, label: '10分' };
    }
    if (rating === 2) {
      s.ease = Math.max(1.3, ef - 0.15);
      s.interval = Math.max(ivl + 1, Math.round(ivl * 1.2));
      s.reps = (s.reps || 0) + 1;
      s.due = now + s.interval * DAY_MS;
      return { nextState: s, label: formatInterval(s.interval) };
    }
    if (rating === 3) {
      s.interval = ivl === 1 ? 6 : Math.max(ivl + 1, Math.round(ivl * ef));
      s.reps = (s.reps || 0) + 1;
      s.due = now + s.interval * DAY_MS;
      return { nextState: s, label: formatInterval(s.interval) };
    }
    // Easy (4)
    s.ease = Math.min(3.0, ef + 0.15);
    s.interval = Math.max(ivl + 2, Math.round(ivl * ef * 1.3));
    s.reps = (s.reps || 0) + 1;
    s.due = now + s.interval * DAY_MS;
    return { nextState: s, label: formatInterval(s.interval) };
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

    for (const c of list) {
      const st = app.state.cardStates[c.id];
      if (!st || st.status === 'new') {
        newQ.push(c);
      } else if (st.status === 'learning' || st.status === 'relearning') {
        learnQ.push({ c, due: st.due || 0 });
      } else if (st.status === 'review' && st.due <= now) {
        dueQ.push({ c, due: st.due || 0 });
      }
    }
    learnQ.sort((a, b) => a.due - b.due);
    dueQ.sort((a, b) => a.due - b.due);

    const todayLog = getTodayLog();
    const remainingNew = deckId === 'priority'
      ? newQ.length
      : Math.max(0, (app.state.settings.dailyNewLimit || 20) - (todayLog.newSeen || 0));

    // If 'all', sample balanced across priority/grammar/phrasal/markers/listening/band1-6
    let pickedNew = newQ.slice(0, remainingNew);
    if (deckId === 'all' && remainingNew > 0) {
      const priorityDecks = ['grammar', 'phrasal', 'markers', 'listening', 'band1', 'band2', 'band3', 'band4', 'band5', 'band6'];
      pickedNew = [];
      const perBucket = Math.max(2, Math.ceil(remainingNew / 6));
      for (const dk of priorityDecks) {
        for (const c of newQ) {
          if (c.deck === dk && pickedNew.length < remainingNew) {
            pickedNew.push(c);
            if (pickedNew.filter((x) => x.deck === dk).length >= perBucket) break;
          }
        }
      }
    }

    const queue = [...learnQ.map((x) => x.c), ...dueQ.map((x) => x.c), ...pickedNew];
    if (queue.length === 0) {
      // Offer extra study (cram 10 new cards if available)
      if (newQ.length > 0) {
        const extra = newQ.slice(0, 10);
        app.study = { deckId, queue: extra.slice(1), current: extra[0], flipped: false, undoStack: [], doneInSession: 0, totalInitial: extra.length, extraMode: true };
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
      undoStack: [],
      doneInSession: 0,
      totalInitial: queue.length,
      extraMode: false
    };
    render();
  }

  function rateCurrentCard(rating) {
    if (!app.study || !app.study.current) return;
    const card = app.study.current;
    const prevState = app.state.cardStates[card.id] ? { ...app.state.cardStates[card.id] } : null;
    const curState = getCardState(card.id);
    const wasNew = !prevState || prevState.status === 'new';
    const { nextState } = computeNextSM2(curState, rating);

    // Save undo snapshot
    app.study.undoStack.push({
      card,
      prevState,
      wasNew,
      rating,
      prevQueue: [...app.study.queue]
    });
    if (app.study.undoStack.length > 20) app.study.undoStack.shift();

    app.state.cardStates[card.id] = nextState;

    const log = getTodayLog();
    log.reviewed++;
    if (wasNew) log.newSeen = (log.newSeen || 0) + 1;
    if (rating === 1) log.again++;
    else if (rating === 2) log.hard++;
    else if (rating === 3) log.good++;
    else log.easy++;

    // Re-insert into current session queue if still learning/relearning
    if (nextState.status === 'learning' || nextState.status === 'relearning') {
      const pos = rating === 1 ? Math.min(2, app.study.queue.length) : Math.min(6, app.study.queue.length);
      app.study.queue.splice(pos, 0, card);
    } else {
      app.study.doneInSession++;
    }

    app.study.current = app.study.queue.shift() || null;
    app.study.flipped = false;
    stopSpeech();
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
    const log = getTodayLog();
    log.reviewed = Math.max(0, log.reviewed - 1);
    if (snap.wasNew) log.newSeen = Math.max(0, (log.newSeen || 1) - 1);
    if (snap.rating === 1) log.again = Math.max(0, log.again - 1);
    else if (snap.rating === 2) log.hard = Math.max(0, log.hard - 1);
    else if (snap.rating === 3) log.good = Math.max(0, log.good - 1);
    else log.easy = Math.max(0, log.easy - 1);

    app.study.current = snap.card;
    app.study.queue = snap.prevQueue;
    app.study.flipped = false;
    app.study.doneInSession = Math.max(0, app.study.doneInSession - 1);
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

  /* ======================== WEB SPEECH API (iPhone Safari Friendly) ======================== */
  function stopSpeech() {
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    app.speakingKey = null;
  }

  function pickVoice(lang) {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    const target = lang.toLowerCase();
    // Prefer high-quality native English voices
    const exact = voices.filter((v) => v.lang && v.lang.toLowerCase().replace('_', '-') === target);
    const preferred = exact.find((v) => /samantha|daniel|alex|martha|karen|enhanced|premium/i.test(v.name));
    if (preferred) return preferred;
    if (exact.length) return exact[0];
    return voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('en')) || null;
  }

  function speakText(text, key = null, onEnd = null) {
    if (!('speechSynthesis' in window)) {
      showToast('このブラウザは音声読み上げに未対応です');
      return;
    }
    stopSpeech();
    const clean = String(text || '').trim();
    if (!clean) return;
    const utter = new SpeechSynthesisUtterance(clean);
    const lang = app.state.settings.accent || 'en-US';
    utter.lang = lang;
    utter.rate = Number(app.state.settings.speechRate || 0.95);
    const voice = pickVoice(lang);
    if (voice) utter.voice = voice;
    app.speakingKey = key;
    utter.onend = () => {
      if (app.speakingKey === key) app.speakingKey = null;
      if (onEnd) onEnd();
    };
    utter.onerror = () => {
      if (app.speakingKey === key) app.speakingKey = null;
    };
    window.speechSynthesis.speak(utter);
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
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isDark ? '#0F1216' : '#0F766E');
  }

  /* ======================== RENDER: TAB 1 ANKI ======================== */
  function renderAnkiHome() {
    const log = getTodayLog();
    const streak = calcStreak();
    const goal = app.state.settings.dailyGoal || 30;
    const doneToday = (log.reviewed || 0) + (log.drills || 0) + (log.readings || 0) * 5;
    const pct = Math.min(100, Math.round((doneToday / goal) * 100));
    const dashOffset = 150.8 * (1 - pct / 100);

    let masteredTotal = 0;
    let studiedTotal = 0;
    for (const k in app.state.cardStates) {
      const s = app.state.cardStates[k];
      if (s.status !== 'new') studiedTotal++;
      if (s.status === 'review' && s.interval >= 21) masteredTotal++;
    }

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
            <span class="metric-val">${masteredTotal.toLocaleString()}</span>
            <span class="metric-lbl">定着(21日+)</span>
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

      <div style="display:flex;gap:6px;align-items:center;font-size:11px;color:var(--text-3);margin:0 2px 10px;">
        <span class="cnt-pill cnt-new" style="font-size:10px;padding:1px 6px;">青=新規</span>
        <span class="cnt-pill cnt-learn" style="font-size:10px;padding:1px 6px;">黄=学習中</span>
        <span class="cnt-pill cnt-due" style="font-size:10px;padding:1px 6px;">緑=復習</span>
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
          <p style="font-size:13px;margin:6px 0 18px;">「${esc(deck.name)}」の復習が終わりました。学習履歴は自動的に端末内へ保存されています。</p>
          <div class="btn-row" style="justify-content:center;">
            <button class="btn-primary" style="width:auto;padding:12px 24px;" id="btnExitStudy">デッキ一覧へ戻る</button>
          </div>
        </div>
      `;
    }

    const c = s.current;
    const st = getCardState(c.id);
    const isSentence = c.front.length > 26 || c.front.includes(' ');
    const pct = Math.min(100, Math.round((s.doneInSession / Math.max(1, s.totalInitial)) * 100));

    const p1 = computeNextSM2(st, 1).label;
    const p2 = computeNextSM2(st, 2).label;
    const p3 = computeNextSM2(st, 3).label;
    const p4 = computeNextSM2(st, 4).label;

    const deckLabel = DECKS.find((d) => d.id === c.deck)?.name.split('（')[0] || c.deck;

    return `
      <div class="study-header">
        <button class="btn-secondary" id="btnExitStudy">← 終了</button>
        <div style="font-size:12px;font-weight:700;color:var(--text-2);text-align:center;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
          ${esc(deck.name)} ・ 残り ${s.queue.length + 1}
        </div>
        <button class="icon-btn" id="btnUndo" ${s.undoStack.length ? '' : 'disabled style="opacity:.4"'}>戻す</button>
      </div>

      <div class="study-progress-bar">
        <div class="study-progress-fill" style="width:${pct}%"></div>
      </div>

      <article class="flashcard" id="flashcardBox">
        <div>
          <div class="card-meta-row">
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <span class="badge badge-primary">${esc(deckLabel)}</span>
              ${c.tags ? `<span class="badge badge-muted">${esc(c.tags.replace(',', ' / '))}</span>` : ''}
              ${st.lapses >= 2 ? `<span class="badge badge-hard">苦手 (${st.lapses})</span>` : ''}
            </div>
            <button class="icon-btn ${st.starred ? 'active' : ''}" id="btnStarCur" title="優先リストに登録">
              ${st.starred ? '★' : '☆'}
            </button>
          </div>

          <div class="card-front-word ${isSentence ? 'sentence-mode' : ''}">${esc(c.front)}</div>

          ${!s.flipped && c.audio && !c.front.startsWith('[') ? `
            <div class="audio-bar">
              <button class="audio-btn" data-speak="${esc(c.front)}">🔊 単語を発音</button>
            </div>
          ` : ''}

          ${s.flipped ? `
            ${c.ipa ? `<div class="card-ipa">${esc(c.ipa)}</div>` : ''}
            <hr class="card-divider" />
            <div class="card-meaning">${esc(c.meaning)}</div>

            <div class="card-detail-box">
              ${c.audio ? `<div class="card-detail-row"><strong>例文：</strong>${esc(c.audio)}</div>` : ''}
              ${c.phonetics ? `<div class="card-detail-row"><strong>音声変化：</strong>${esc(c.phonetics)}</div>` : ''}
              ${c.procedure ? `<div class="card-detail-row"><strong>聴解手順：</strong>${esc(c.procedure)}</div>` : ''}
            </div>

            <div class="audio-bar">
              ${!c.front.startsWith('[') ? `<button class="audio-btn" data-speak="${esc(c.front)}">🔊 単語</button>` : ''}
              ${c.audio ? `<button class="audio-btn" data-speak="${esc(c.audio)}">▶ 例文を再生 (${app.state.settings.accent === 'en-GB' ? 'UK' : 'US'})</button>` : ''}
            </div>
          ` : `
            <div style="text-align:center;margin-top:32px;font-size:12px;color:var(--text-3);">
              カードをタップして答えを表示
            </div>
          `}
        </div>
      </article>

      <div class="study-actions">
        ${!s.flipped ? `
          <button class="btn-primary" id="btnFlip">答えを表示</button>
        ` : `
          <div class="srs-grid">
            <button class="srs-btn srs-again" data-rate="1"><span>もう一度</span><span class="ivl">${p1}</span></button>
            <button class="srs-btn srs-hard"  data-rate="2"><span>難しい</span><span class="ivl">${p2}</span></button>
            <button class="srs-btn srs-good"  data-rate="3"><span>普通</span><span class="ivl">${p3}</span></button>
            <button class="srs-btn srs-easy"  data-rate="4"><span>簡単</span><span class="ivl">${p4}</span></button>
          </div>
          <div style="text-align:center;font-size:11px;color:var(--text-3);margin-top:8px;">
            左スワイプ=もう一度 ／ 右スワイプ=普通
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

  /* ======================== RENDER: TAB 3 READING ======================== */
  function tokenizeSentence(text) {
    // Split into words and punctuation while preserving spacing
    return text.split(/([A-Za-z][A-Za-z'-]*)/g).map((part) => {
      if (/^[A-Za-z][A-Za-z'-]*$/.test(part)) {
        const hit = lookupWordInDict(part);
        return `<span class="word-tok ${hit ? 'in-dict' : ''}" data-lookup="${esc(part)}">${esc(part)}</span>`;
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

    const levels = ['すべて', '初級', '中級', '上級'];
    const cats = ['すべて', 'ビジネス実務', 'ダブルパッセージ', '技術・設計仕様', '上級論説'];

    const filtered = passages.filter((p) =>
      (app.readingLevel === 'すべて' || p.level === app.readingLevel) &&
      (app.readingCat === 'すべて' || p.category === app.readingCat)
    );

    const now = Date.now();
    return `
      <div style="font-size:12px;color:var(--text-3);margin-bottom:8px;">
        全パッセージで<strong>任意の英単語をタップして即辞書引き＆優先登録</strong>が可能（全6,696語辞書連携）
      </div>

      <div class="chip-strip">
        ${cats.map((c) => `<button class="chip ${app.readingCat === c ? 'active' : ''}" data-rcat="${esc(c)}">${esc(c)}</button>`).join('')}
      </div>
      <div class="chip-strip" style="margin-top:-2px;">
        ${levels.map((lv) => `<button class="chip ${app.readingLevel === lv ? 'active' : ''}" data-rlv="${esc(lv)}">${esc(lv)}</button>`).join('')}
      </div>

      <div class="deck-list">
        ${filtered.map((p) => {
          const rs = app.state.readingStates[p.id];
          const isDue = rs && rs.due && rs.due <= now;
          const badge = !rs ? `<span class="cnt-pill cnt-new">未読</span>`
            : isDue ? `<span class="cnt-pill cnt-due">再読予定</span>`
            : `<span class="cnt-pill cnt-zero">${rs.bestScore}/${p.questions.length}問正解</span>`;
          return `
            <button class="deck-card" data-open-reading="${p.id}">
              <div class="deck-info">
                <div style="display:flex;gap:6px;margin-bottom:4px;flex-wrap:wrap;">
                  <span class="badge badge-primary">${esc(p.category)}</span>
                  <span class="badge badge-muted">${esc(p.level)}</span>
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
    const fullAudio = p.docs.map((d) => d.sentences.map((s) => s.en).join(' ')).join(' ');
    const letters = ['A', 'B', 'C', 'D'];

    const docsHtml = p.docs.map((doc, dIdx) => `
      <section class="reading-doc">
        <div class="doc-header">
          <div class="doc-label">${esc(doc.label)}</div>
          <div class="doc-meta">${esc(doc.meta)}</div>
        </div>
        ${doc.sentences.map((s, sIdx) => {
          const skey = `${dIdx}-${sIdx}`;
          const isEv = app.readingEvidence === skey;
          const isSp = app.speakingKey === `r-${p.id}-${skey}`;
          return `
            <div class="sent-block ${isEv ? 'evidence-hit' : ''} ${isSp ? 'speaking' : ''}" id="sent-${skey}">
              <div class="sent-en">
                ${tokenizeSentence(s.en)}
                <button class="icon-btn" style="height:24px;min-width:24px;padding:0 6px;font-size:11px;vertical-align:middle;margin-left:4px;"
                  data-speak-sent="${esc(s.en)}" data-skey="r-${p.id}-${skey}" title="この1文を再生">🔊</button>
              </div>
              ${app.readingShowSlash ? `
                <div class="sent-slash">${esc(s.chunks)}</div>
                <div class="sent-ja">${esc(s.ja)}</div>
              ` : ''}
              ${app.readingShowNote ? `<div class="sent-note">💡 ${esc(s.note)}</div>` : ''}
            </div>
          `;
        }).join('')}
      </section>
    `).join('');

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

    return `
      <div class="study-header">
        <button class="btn-secondary" id="btnCloseReading">← 一覧</button>
        <div style="font-size:12px;font-weight:700;color:var(--text-2);">${esc(p.category)} ・ ${esc(p.level)}</div>
        <button class="audio-btn" style="padding:6px 12px;font-size:12px;" data-speak-sent="${esc(fullAudio)}" data-skey="r-full-${p.id}">▶ 全文音声</button>
      </div>

      <h2 style="margin:0 0 4px;font-size:18px;font-weight:800;">${esc(p.title)}</h2>
      <div style="font-size:12px;color:var(--text-3);margin-bottom:10px;">点線のある単語（および全単語）をタップすると即辞書引きできます</div>

      <div class="btn-row" style="margin-bottom:12px;">
        <button class="chip ${app.readingShowSlash ? 'active' : ''}" id="btnToggleSlash">スラッシュ＆和訳</button>
        <button class="chip ${app.readingShowNote ? 'active' : ''}" id="btnToggleNote">文法ポイント</button>
        <button class="chip" id="btnCycleSpeed">速度 ${app.state.settings.speechRate}x</button>
        <button class="chip" id="btnStopAudio">■ 停止</button>
      </div>

      ${docsHtml}

      <div class="section-label">理解度チェック（${answeredCount}/${p.questions.length}問回答・${correctNow}問正解）</div>
      ${questionsHtml}

      <div class="panel">
        <div class="panel-header" style="margin-bottom:6px;">
          <h3 class="panel-title">精読・シャドーイング SRS評価</h3>
          <button class="btn-secondary" style="padding:5px 10px;font-size:11px;" id="btnResetReadingQ">設問をリセット</button>
        </div>
        <div style="font-size:12px;color:var(--text-3);margin-bottom:12px;">SM-2間隔反復アルゴリズムで次回の再読・音読スケジュールを記録します</div>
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

  /* ======================== RENDER: TAB 5 STATS & iPhone BACKUP ======================== */
  function renderStatsTab() {
    const streak = calcStreak();
    let totalReviews = 0, totalGoodEasy = 0;
    for (const k in app.state.dailyLogs) {
      const l = app.state.dailyLogs[k];
      totalReviews += (l.reviewed || 0);
      totalGoodEasy += (l.good || 0) + (l.easy || 0);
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

    return `
      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">学習サマリー</h3>
          <span class="badge badge-primary">${streak}日連続</span>
        </div>
        <div class="hero-metrics" style="justify-content:space-between;">
          <div class="metric-item"><span class="metric-val">${totalReviews.toLocaleString()}</span><span class="metric-lbl">累計復習回数</span></div>
          <div class="metric-item"><span class="metric-val">${accuracy}%</span><span class="metric-lbl">正答率(普通以上)</span></div>
          <div class="metric-item"><span class="metric-val">${Object.values(app.state.drillStates).filter((x) => x.correct).length}/${(app.bundle.grammarDrills || []).length}</span><span class="metric-lbl">文法4択正解</span></div>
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
          Safariのデータ削除や機種変更に備え、定期的に<strong>クラウドストレージや端末のファイル保存先</strong>へJSONバックアップを保存できます。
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

  /* ======================== BOTTOM SHEETS (Dictionary / Add Card / Import / Restore) ======================== */
  function openSheet(innerHtml) {
    $('#sheetRoot').innerHTML = `
      <div class="sheet-backdrop" id="sheetBackdrop">
        <div class="sheet-panel">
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
    $('#sheetRoot').innerHTML = '';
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
    const deckName = DECKS.find((d) => d.id === card.deck)?.name || card.deck;
    openSheet(`
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:8px;">
        <div>
          <span class="badge badge-primary">${esc(deckName.split('（')[0])}</span>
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
        <div><strong>学習状況：</strong>${st.status === 'new' ? '未学習' : `${st.status} / 間隔 ${st.interval}日 / 復習 ${st.reps}回`}</div>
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

  /* ======================== BACKUP & RESTORE (iPhone Friendly) ======================== */
  function buildBackupPayload() {
    return JSON.stringify({
      app: 'LexiDeck',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      state: app.state
    }, null, 2);
  }

  async function exportBackupFile() {
    const json = buildBackupPayload();
    const fname = `lexideck-backup-${todayStr()}.json`;
    const file = new File([json], fname, { type: 'application/json' });

    // On iPhone Safari, navigator.share lets user save directly to iCloud Drive / Files app!
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'LexiDeck 学習履歴バックアップ' });
        showToast('共有シートからバックアップを保存しました');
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

  function applyBackupJson(rawText) {
    try {
      const parsed = JSON.parse(rawText);
      const st = parsed.state || parsed;
      if (!st || typeof st.cardStates !== 'object') throw new Error('Invalid format');
      app.state = {
        cardStates: { ...app.state.cardStates, ...st.cardStates },
        dailyLogs: { ...app.state.dailyLogs, ...st.dailyLogs },
        drillStates: { ...app.state.drillStates, ...st.drillStates },
        readingStates: { ...app.state.readingStates, ...st.readingStates },
        customCards: st.customCards || app.state.customCards,
        settings: { ...DEFAULT_SETTINGS, ...(st.settings || {}) },
        lastSavedAt: new Date().toISOString()
      };
      hydrateCards();
      applyTheme();
      scheduleSave(true);
      showToast('学習履歴を正常に復元・統合しました！');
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

    // Anki session controls
    if ($('#btnExitStudy')) {
      $('#btnExitStudy').onclick = () => { stopSpeech(); app.study = null; render(); };
    }
    if ($('#btnUndo')) $('#btnUndo').onclick = undoLastRating;
    if ($('#btnStarCur') && app.study?.current) {
      $('#btnStarCur').onclick = () => { toggleStarCard(app.study.current.id); render(); };
    }
    if ($('#btnFlip')) {
      $('#btnFlip').onclick = flipCurrentCard;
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
        if (!app.study.flipped) flipCurrentCard();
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
        window.scrollTo({ top: 0, behavior: 'instant' });
        render();
      };
    });
    if ($('#btnCloseReading')) {
      $('#btnCloseReading').onclick = () => { stopSpeech(); app.activeReadingId = null; render(); };
    }
    if ($('#btnToggleSlash')) {
      $('#btnToggleSlash').onclick = () => { app.readingShowSlash = !app.readingShowSlash; render(); };
    }
    if ($('#btnToggleNote')) {
      $('#btnToggleNote').onclick = () => { app.readingShowNote = !app.readingShowNote; render(); };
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

    // Stats & Settings controls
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

  function flipCurrentCard() {
    if (!app.study || !app.study.current || app.study.flipped) return;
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
        stopSpeech();
        app.tab = btn.dataset.tab;
        if (app.tab !== 'anki') app.study = null;
        window.scrollTo({ top: 0, behavior: 'instant' });
        render();
      };
    });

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

    // Keyboard shortcuts (for desktop/iPad external keyboard)
    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (app.tab === 'anki' && app.study && app.study.current) {
        if (e.code === 'Space') { e.preventDefault(); if (!app.study.flipped) flipCurrentCard(); }
        else if (app.study.flipped && ['1', '2', '3', '4'].includes(e.key)) rateCurrentCard(Number(e.key));
        else if (e.key.toLowerCase() === 'r' && app.study.current.audio) speakText(app.study.current.audio);
        else if (e.key.toLowerCase() === 'z') undoLastRating();
      }
    });

    // Save safely on iOS app switch / backgrounding
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') persistUserState();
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
