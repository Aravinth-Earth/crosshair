/* Crosshair — local profile (ch.v1): settings, records, run history, ranks, titles, unlocks.
   Everything stays in localStorage. No network, no ids, no cookies. */
window.CH = window.CH || {};
(function () {
  'use strict';

  var KEY = 'ch.v1';
  var MAX_RUNS = 20;

  // Difficulty tuning. Same numbers as the prototype: mode multipliers over the base rule set.
  var MODES = {
    warmup:   { speed: 0.82, swap: 15, ring: 1.08, drain: 0.86 },
    standard: { speed: 1.00, swap: 12, ring: 1.00, drain: 1.00 },
    hardcore: { speed: 1.28, swap: 9,  ring: 0.88, drain: 1.22 }
  };
  var MODE_IDS = ['warmup', 'standard', 'hardcore'];
  var MODE_EN = { warmup: 'Warm-up', standard: 'Standard', hardcore: 'Hardcore' };

  var PRACTICES = ['off', 'left', 'right', 'slowmo', 'mirror'];

  // Rank from the best single-run score. Score ≈ 50 × pairs². Thresholds are a first pass.
  var RANKS = [
    { id: 'rookie',    min: 0 },
    { id: 'drift',     min: 1500 },
    { id: 'steady',    min: 6000 },
    { id: 'locked',    min: 18000 },
    { id: 'twinflow',  min: 40000 },
    { id: 'onemind',   min: 85000 },
    { id: 'crosshair', min: 160000 }
  ];
  var RANK_EN = {
    rookie: 'Rookie', drift: 'Drift', steady: 'Steady', locked: 'Locked In',
    twinflow: 'Twin Flow', onemind: 'One Mind', crosshair: 'Crosshair'
  };

  // Single-run feats. Permanent once earned; practice runs never earn them.
  var TITLES = [
    { id: 'clean-hands', check: function (r) { return r.pairs >= 10 && r.leftOff < 0.2 && r.rightOff < 0.2; } },
    { id: 'iron-sync',   check: function (r) { return r.pairs >= 10 && r.avgSync >= 80; } },
    { id: 'swap-dancer', check: function (r) { return r.swapFastStreak >= 3; } },
    { id: 'no-red-zone', check: function (r) { return r.pairs >= 10 && r.redSec === 0; } },
    { id: 'heavy-brake', check: function (r) { return r.pairs >= 15 && r.entrySpeed > 0 && r.entrySpeed <= 90; } }
  ];
  var TITLE_IDS = {};
  TITLES.forEach(function (t) { TITLE_IDS[t.id] = true; });

  function num(v, d) {
    v = Number(v);
    return isFinite(v) ? v : (d == null ? 0 : d);
  }

  function blank() {
    var now = Date.now();
    return {
      v: 1,
      created: now,
      updated: now,
      settings: { lang: 'en', muted: false, mode: 'standard', practice: 'off' },
      records: { warmup: null, standard: null, hardcore: null },
      runs: [],
      titles: [],
      totals: { runs: 0, pairs: 0, syncSec: 0 }
    };
  }

  function sanitize(p) {
    var b = blank();
    if (!p || typeof p !== 'object') return b;
    var s = (p.settings && typeof p.settings === 'object') ? p.settings : {};
    b.settings.lang = s.lang === 'ta' ? 'ta' : 'en';
    b.settings.muted = !!s.muted;
    b.settings.mode = MODES[s.mode] ? s.mode : 'standard';
    b.settings.practice = PRACTICES.indexOf(s.practice) >= 0 ? s.practice : 'off';

    MODE_IDS.forEach(function (m) {
      var r = p.records && p.records[m];
      if (r && typeof r === 'object' && isFinite(Number(r.score))) {
        b.records[m] = {
          score: num(r.score), pairs: num(r.pairs), syncTime: num(r.syncTime),
          comboMax: Math.max(1, num(r.comboMax, 1)), at: num(r.at)
        };
      }
    });

    if (Array.isArray(p.runs)) {
      b.runs = p.runs.filter(function (r) { return r && typeof r === 'object' && MODES[r.mode]; })
        .slice(0, MAX_RUNS).map(function (r) {
          return {
            id: String(r.id || ''), at: num(r.at), mode: r.mode,
            score: num(r.score), pairs: num(r.pairs), syncTime: num(r.syncTime),
            comboMax: Math.max(1, num(r.comboMax, 1)), time: num(r.time),
            avgSync: num(r.avgSync), redSec: num(r.redSec), breaks: num(r.breaks),
            leftOff: num(r.leftOff), rightOff: num(r.rightOff),
            leftErrRatio: num(r.leftErrRatio), rightErrRatio: num(r.rightErrRatio),
            leftErrPx: num(r.leftErrPx), rightErrPx: num(r.rightErrPx),
            entrySpeed: num(r.entrySpeed), swapRecoveryMs: num(r.swapRecoveryMs),
            longestStreak: num(r.longestStreak), swapFastStreak: num(r.swapFastStreak),
            swaps: num(r.swaps)
          };
        });
    }

    if (Array.isArray(p.titles)) {
      var seen = {};
      b.titles = p.titles.filter(function (id) {
        if (typeof id !== 'string' || !TITLE_IDS[id] || seen[id]) return false;
        seen[id] = true;
        return true;
      });
    }

    var to = (p.totals && typeof p.totals === 'object') ? p.totals : {};
    b.totals = { runs: num(to.runs), pairs: num(to.pairs), syncSec: num(to.syncSec) };
    b.created = num(p.created, Date.now());
    b.updated = num(p.updated, Date.now());
    return b;
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return blank();
      return sanitize(JSON.parse(raw));
    } catch (e) {
      return blank();
    }
  }

  function save(p) {
    try {
      localStorage.setItem(KEY, JSON.stringify(p));
      return true;
    } catch (e) {
      return false;
    }
  }

  function reset() {
    try { localStorage.removeItem(KEY); } catch (e) {}
    return blank();
  }

  function rankIndexFor(score) {
    var idx = 0;
    for (var i = 0; i < RANKS.length; i++) {
      if (score >= RANKS[i].min) idx = i;
    }
    return idx;
  }
  function rankFor(score) { return RANKS[rankIndexFor(score)]; }
  function rankById(id) {
    for (var i = 0; i < RANKS.length; i++) if (RANKS[i].id === id) return RANKS[i];
    return RANKS[0];
  }

  function bestScore(p) {
    var b = 0;
    MODE_IDS.forEach(function (m) { var r = p.records[m]; if (r && r.score > b) b = r.score; });
    return b;
  }
  function bestPairs(p) {
    var b = 0;
    MODE_IDS.forEach(function (m) { var r = p.records[m]; if (r && r.pairs > b) b = r.pairs; });
    return b;
  }
  function bestCombo(p) {
    var b = 1;
    MODE_IDS.forEach(function (m) { var r = p.records[m]; if (r && r.comboMax > b) b = r.comboMax; });
    return b;
  }
  function bestSynced(p) {
    var b = 0;
    MODE_IDS.forEach(function (m) { var r = p.records[m]; if (r && r.syncTime > b) b = r.syncTime; });
    return b;
  }

  // Practice unlocks are earned by a normal run, never bought.
  function unlockInfo(p) {
    var bs = bestScore(p), bp = bestPairs(p);
    return { left: bp >= 5, right: bp >= 5, slowmo: bs >= 6000, mirror: bs >= 40000 };
  }

  function nextGoal(p) {
    var u = unlockInfo(p);
    if (!u.left) return { practice: 'left', needPairs: 5, cur: bestPairs(p) };
    if (!u.slowmo) return { practice: 'slowmo', needScore: 6000, cur: bestScore(p) };
    if (!u.mirror) return { practice: 'mirror', needScore: 40000, cur: bestScore(p) };
    return null;
  }

  // Record a normal run: update records, titles, history, totals. Returns what changed.
  function applyRun(p, run) {
    var prevBest = bestScore(p);
    var prevRank = rankFor(prevBest);
    var prevUnlocks = unlockInfo(p);
    var prevPairs = bestPairs(p);
    var prevSync = bestSynced(p);
    var prevCombo = bestCombo(p);
    var rec = p.records[run.mode];

    var recordScore = !rec || run.score > rec.score;
    if (recordScore) {
      p.records[run.mode] = {
        score: run.score, pairs: run.pairs, syncTime: run.syncTime,
        comboMax: run.comboMax, at: run.at
      };
    }

    var newTitles = [];
    TITLES.forEach(function (def) {
      if (p.titles.indexOf(def.id) >= 0) return;
      if (def.check(run)) { p.titles.push(def.id); newTitles.push(def.id); }
    });

    p.runs.unshift(run);
    if (p.runs.length > MAX_RUNS) p.runs.length = MAX_RUNS;
    p.totals.runs += 1;
    p.totals.pairs += run.pairs;
    p.totals.syncSec += run.syncTime;
    p.updated = Date.now();

    var newBest = bestScore(p);
    var nextRank = rankFor(newBest);
    var nextUnlocks = unlockInfo(p);
    var unlocked = [];
    Object.keys(nextUnlocks).forEach(function (k) {
      if (nextUnlocks[k] && !prevUnlocks[k]) unlocked.push(k);
    });
    var pbFields = [];
    if (newBest > prevBest) pbFields.push('score');
    if (run.pairs > prevPairs) pbFields.push('pairs');
    if (run.syncTime > prevSync) pbFields.push('sync');
    if (run.comboMax > prevCombo) pbFields.push('combo');

    var saved = save(p);
    return {
      prevBest: prevBest, newBest: newBest,
      prevRank: prevRank, nextRank: nextRank,
      newBestScore: newBest > prevBest,
      recordScore: recordScore,
      newTitles: newTitles,
      unlocked: unlocked,
      pbFields: pbFields,
      saved: saved
    };
  }

  function exportData(p) {
    return {
      format: 'crosshair-save',
      v: 1,
      exportedAt: new Date().toISOString(),
      profile: p
    };
  }

  function importText(text) {
    try {
      var parsed = JSON.parse(text);
      var obj = parsed && parsed.profile ? parsed.profile : parsed;
      if (!obj || typeof obj !== 'object') return null;
      var p = sanitize(obj);
      // A file that has none of our fields is not a save.
      if (parsed && parsed.format && parsed.format !== 'crosshair-save') return null;
      return p;
    } catch (e) {
      return null;
    }
  }

  function fmtTime(sec) {
    sec = Math.max(0, Math.round(sec));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  function shareLine(run) {
    return 'Crosshair · ' + (MODE_EN[run.mode] || run.mode) + ' · ' +
      Math.round(run.score).toLocaleString('en-US') + ' pts · ' +
      run.pairs + ' pairs · ' + fmtTime(run.syncTime) + ' in sync · ×' + run.comboMax +
      ' combo · ' + (RANK_EN[rankFor(run.score).id] || 'Rookie');
  }

  window.CH.store = {
    KEY: KEY,
    MAX_RUNS: MAX_RUNS,
    MODES: MODES,
    MODE_IDS: MODE_IDS,
    MODE_EN: MODE_EN,
    PRACTICES: PRACTICES,
    RANKS: RANKS,
    RANK_EN: RANK_EN,
    TITLES: TITLES,
    blank: blank,
    sanitize: sanitize,
    load: load,
    save: save,
    reset: reset,
    rankFor: rankFor,
    rankById: rankById,
    bestScore: bestScore,
    bestPairs: bestPairs,
    bestCombo: bestCombo,
    unlockInfo: unlockInfo,
    nextGoal: nextGoal,
    applyRun: applyRun,
    exportData: exportData,
    importText: importText,
    fmtTime: fmtTime,
    shareLine: shareLine
  };
})();
