/* Crosshair — the game, run lifecycle, metrics and personal-dashboard wiring. */
(() => {
  'use strict';

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const $ = (id) => document.getElementById(id);

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const t = (k, v) => CH.i18n.t(k, v);
  const MODES = CH.store.MODES;
  const fmtTime = CH.store.fmtTime;

  const DWELL_NEED = 1.2;
  const FILL = 11;
  const DWELL_DECAY = 2.2;
  const COMBO_LINE = 25; // sync % below this breaks the combo

  // ---- profile ------------------------------------------------------------
  let profile = CH.store.load();
  let modeKey = profile.settings.mode;
  let practiceKey = profile.settings.practice;
  let muted = !!profile.settings.muted;
  let lang = profile.settings.lang;
  CH.i18n.setLang(lang);

  // ---- loop / screen state ------------------------------------------------
  let W = 0, H = 0, S = 1;
  const phase = { value: 'idle' }; // idle | playing | over
  let paused = false;
  let statsOpen = false;
  let lastRun = null;

  const keys = new Set();
  const mouse = { x: 0, y: 0, active: false };

  const state = {
    time: 0,
    pins: 0,
    score: 0,
    combo: 1,
    comboMax: 1,
    syncTime: 0,
    sync: 100,
    dwell: 0,
    dwellBoth: false,
    nextSwap: 12,
    swapFlash: 0,
    banner: 0,
    shake: 0,
    comboLost: 0,
    offField: [0, 0],
    m: null
  };

  // cursor 0 = left half (cyan), cursor 1 = right half (orange).
  // Normal: 0 is WASD (inertia), 1 is the mouse. Mirror swaps the two drivers.
  const cursors = [
    { x: 0, y: 0, vx: 0, vy: 0, inRing: false, flash: 0 },
    { x: 0, y: 0, vx: 0, vy: 0, inRing: false, flash: 0 }
  ];

  let rings = [];
  let particles = [];
  let popups = [];

  // ---- helpers ------------------------------------------------------------
  function cfg() { return MODES[modeKey]; }
  function isDrill() { return practiceKey === 'left' || practiceKey === 'right'; }
  function controlSwap() { return practiceKey === 'mirror'; }
  function wasdIdx() { return controlSwap() ? 1 : 0; }
  function mouseIdx() { return controlSwap() ? 0 : 1; }

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    S = Math.max(0.62, Math.min(1.6, Math.min(W / 1280, H / 720)));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);

  function halfRect(i) {
    const x0 = i === 0 ? 0 : W / 2;
    const x1 = i === 0 ? W / 2 : W;
    return { x0, x1, cx: (x0 + x1) / 2 };
  }
  const topPad = () => 96 * S;
  const bottomPad = () => 58 * S;
  const sidePad = () => 46 * S;

  function boundsFor(half, r) {
    const h = halfRect(half);
    return {
      x0: h.x0 + sidePad() + r,
      x1: h.x1 - sidePad() - r,
      y0: topPad() + r,
      y1: H - bottomPad() - r
    };
  }

  function baseRingRadius() { return 64 * S * cfg().ring; }
  function speedMul() { return practiceKey === 'slowmo' ? 0.75 : (isDrill() ? 0.8 : 1); }
  function driftSpeed() { return Math.min(460 * S, 92 * S * cfg().speed * speedMul() * Math.pow(1.085, state.pins)); }
  function drainRate() { return 13 * cfg().drain * (practiceKey === 'slowmo' ? 0.75 : 1); }
  function bestForMode() { const r = profile.records[modeKey]; return r ? r.score : 0; }

  function randomTarget(half, r, speed) {
    const b = boundsFor(half, r);
    const x = b.x0 + Math.random() * Math.max(1, b.x1 - b.x0);
    const y = b.y0 + Math.random() * Math.max(1, b.y1 - b.y0);
    const a = Math.random() * Math.PI * 2;
    return { half, x, y, r, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, born: 0.25 };
  }

  function resetMetrics() {
    state.m = {
      errSum: [0, 0], errN: [0, 0], pxSum: [0, 0], off: [0, 0],
      syncSum: 0, syncT: 0, red: 0, breaks: 0,
      streak: 0, longest: 0,
      entrySum: 0, entryN: 0, wasIn: [false, false],
      recoverT: -1, recSum: 0, recN: 0,
      awaitSwap: false, sinceSwap: 0, swapFastStreak: 0, swapCount: 0
    };
  }

  function resetScene() {
    const r = baseRingRadius();
    state.time = 0; state.pins = 0; state.score = 0;
    state.combo = 1; state.comboMax = 1; state.syncTime = 0;
    state.sync = 100; state.dwell = 0; state.dwellBoth = false;
    state.nextSwap = cfg().swap; state.swapFlash = 0; state.banner = 0;
    state.shake = 0; state.comboLost = 0; state.offField = [0, 0];
    resetMetrics();

    const mI = mouseIdx();
    cursors.forEach((c, i) => {
      c.vx = 0; c.vy = 0; c.inRing = false; c.flash = 0;
      c.x = halfRect(i).cx; c.y = H * 0.58;
    });
    if (mouse.active) { cursors[mI].x = mouse.x; cursors[mI].y = mouse.y; }

    const speed = driftSpeed();
    if (practiceKey === 'left') rings = [randomTarget(0, r, speed)];
    else if (practiceKey === 'right') rings = [randomTarget(1, r, speed)];
    else rings = [randomTarget(0, r, speed), randomTarget(1, r, speed)];

    particles = [];
    popups = [];
  }

  // ---- audio (tiny WebAudio synth) ---------------------------------------
  let actx = null;
  function audio() {
    if (muted) return null;
    if (!actx) {
      try { actx = new (window.AudioContext || window.webkitAudioContext)(); }
      catch (e) { return null; }
    }
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    return actx;
  }
  function blip(freq, dur, type = 'sine', gain = 0.06, slide = 0) {
    const a = audio(); if (!a) return;
    const o = a.createOscillator(); const g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, a.currentTime);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), a.currentTime + dur);
    g.gain.setValueAtTime(0.0001, a.currentTime);
    g.gain.exponentialRampToValueAtTime(gain, a.currentTime + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
    o.connect(g).connect(a.destination);
    o.start(); o.stop(a.currentTime + dur + 0.02);
  }
  function sndCapture(combo) { blip(440 + Math.min(combo, 12) * 28, 0.16, 'triangle', 0.07, 260); setTimeout(() => blip(690 + Math.min(combo, 12) * 34, 0.2, 'sine', 0.05, 140), 70); }
  function sndSwap() { blip(240, 0.22, 'sawtooth', 0.035, 160); }
  function sndBreak() { blip(180, 0.18, 'square', 0.035, -60); }
  function sndFail() { blip(220, 0.5, 'sawtooth', 0.07, -150); }

  // ---- clipboard ----------------------------------------------------------
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (e) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch (e2) { return false; }
    }
  }

  // ---- analytics -----------------------------------------------------------
  // Optional first-party counts (the /e.js tracker is absent in local dev, so
  // every call is a no-op there). Bounded values only: fixed codes, capped
  // ordinals, percentages. No text, no timers finer than a second.
  function track(name, value) {
    try { if (typeof window.insights === 'function') window.insights(name, value); } catch (e) {}
  }
  function modeCode(m) { return m === 'warmup' ? 'w' : m === 'hardcore' ? 'h' : 's'; }
  function cap(n, max) { n = Math.floor(Number(n) || 0); return Math.max(0, Math.min(max, n)); }
  let gameId = '';
  function mintGameId() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
    return 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function setGameId(id) {
    gameId = id || '';
    try { window.__insightsGameId = gameId; } catch (e) {}
  }
  function saveProfile() {
    const ok = CH.store.save(profile);
    if (!ok) track('twin:save_failed', 'profile');
    return ok;
  }

  // ---- flow ---------------------------------------------------------------
  function clearKeys() { keys.clear(); }
  function blurActive() {
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) {}
  }

  function startRun() {
    if (statsOpen) closeStats();
    if (phase.value === 'playing' && practiceKey === 'off') {
      track('twin:abandon', modeCode(modeKey) + ':' + cap(state.pins, 99) + ':' + cap(state.time, 999));
    }
    paused = false;
    $('startOverlay').hidden = true;
    $('overOverlay').hidden = true;
    $('pauseOverlay').hidden = true;
    resetScene();
    phase.value = 'playing';
    clearKeys();
    blurActive();
    setGameId(mintGameId());
    track('twin:start', modeCode(modeKey) + ':' + lang + ':' + (muted ? 'off' : 'on') + ':' + practiceKey);
    audio();
  }

  function toIdle() {
    if (phase.value === 'playing' && practiceKey === 'off') {
      track('twin:abandon', modeCode(modeKey) + ':' + cap(state.pins, 99) + ':' + cap(state.time, 999));
    }
    setGameId('');
    paused = false;
    $('pauseOverlay').hidden = true;
    $('overOverlay').hidden = true;
    phase.value = 'idle';
    resetScene();
    updateStartUI();
    $('startOverlay').hidden = false;
  }

  function setPaused(v) {
    if (phase.value !== 'playing') return;
    paused = !!v;
    $('pauseOverlay').hidden = !paused;
    if (paused) {
      clearKeys();
      try { $('resumeBtn').focus(); } catch (e) {}
    } else {
      blurActive();
    }
  }

  function endRun() {
    state.banner = 0; state.swapFlash = 0;
    paused = false;
    phase.value = 'over';
    $('pauseOverlay').hidden = true;
    clearKeys();

    const m = state.m;
    const run = {
      id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      at: Date.now(), mode: modeKey,
      score: Math.floor(state.score), pairs: state.pins,
      syncTime: +state.syncTime.toFixed(1), comboMax: state.comboMax,
      time: +state.time.toFixed(1),
      avgSync: m.syncT > 0 ? Math.round(m.syncSum / m.syncT) : 0,
      redSec: +m.red.toFixed(1), breaks: m.breaks,
      leftOff: +m.off[0].toFixed(2), rightOff: +m.off[1].toFixed(2),
      leftErrRatio: m.errN[0] ? +(m.errSum[0] / m.errN[0]).toFixed(2) : 0,
      rightErrRatio: m.errN[1] ? +(m.errSum[1] / m.errN[1]).toFixed(2) : 0,
      leftErrPx: m.errN[0] ? +(m.pxSum[0] / m.errN[0]).toFixed(1) : 0,
      rightErrPx: m.errN[1] ? +(m.pxSum[1] / m.errN[1]).toFixed(1) : 0,
      entrySpeed: m.entryN ? +(m.entrySum / m.entryN).toFixed(0) : 0,
      swapRecoveryMs: m.recN ? Math.round((m.recSum / m.recN) * 1000) : 0,
      longestStreak: +m.longest.toFixed(1),
      swapFastStreak: m.swapFastStreak, swaps: m.swapCount
    };

    const practiced = practiceKey !== 'off';
    const res = practiced ? null : CH.store.applyRun(profile, run);
    lastRun = { run, res, practiced };

    const mc = modeCode(run.mode);
    if (practiced) {
      track('twin:practice', practiceKey + ':' + cap(run.pairs, 99) + ':' + cap(run.comboMax, 99) + ':' + cap(run.time, 999));
    } else {
      const rankId = CH.store.rankFor(run.score).id;
      track('twin:end', mc + ':' + cap(run.pairs, 99) + ':' + cap(run.comboMax, 99) + ':' + cap(run.syncTime, 999) + ':' + cap(run.time, 999) + ':' + cap(run.breaks, 99) + ':' + rankId);
      track('twin:hands', mc + ':' + cap(run.leftErrPx, 999) + ':' + cap(run.rightErrPx, 999) + ':' + Math.min(999, run.leftOff).toFixed(1) + ':' + Math.min(999, run.rightOff).toFixed(1));
      track('twin:sync', mc + ':' + cap(run.avgSync, 100) + ':' + Math.min(999, run.redSec).toFixed(1) + ':' + cap(run.breaks, 99) + ':' + cap(run.swapRecoveryMs, 9999) + ':' + cap(run.swaps, 99));
      if (res) {
        res.pbFields.forEach(function (f) { track('twin:pb', mc + ':' + f); });
        if (!res.saved) track('twin:save_failed', 'profile');
      }
    }
    setGameId('');

    renderEnd();
    sndFail();
    state.shake = reduceMotion ? 0 : 1;
    $('overOverlay').hidden = false;
  }

  function renderEnd() {
    if (!lastRun) return;
    const { run, res, practiced } = lastRun;

    $('overEyebrow').textContent = t('e.eyebrow') + ' · ' + t('s.mode.' + run.mode);
    $('overTitle').textContent = t('e.title');
    $('overScore').textContent = run.score.toLocaleString('en-US');
    $('overPairs').textContent = String(run.pairs);
    $('overSync').textContent = fmtTime(run.syncTime);
    $('overCombo').textContent = '×' + run.comboMax;
    $('overTime').textContent = fmtTime(run.time);
    $('overPractice').hidden = !practiced;

    const rank = CH.store.rankFor(run.score);
    $('overRankName').textContent = t('rank.' + rank.id);
    const promoted = !!(res && res.nextRank.id !== res.prevRank.id);
    $('overRankUp').hidden = !promoted;

    const bestNow = CH.store.bestScore(profile);
    $('overMeta').textContent = practiced
      ? ''
      : (res && res.newBestScore ? t('e.newBest') : t('e.best', { n: bestNow.toLocaleString('en-US') }));

    if (res && res.newTitles.length) {
      $('overNewTitles').textContent = t('e.newTitle', { names: res.newTitles.map((id) => t('title.' + id)).join(', ') });
      $('overNewTitles').hidden = false;
    } else {
      $('overNewTitles').hidden = true;
    }

    const goal = CH.store.nextGoal(profile);
    if (goal) {
      const req = goal.needPairs ? t('s.unlockReq.left') : t('s.unlockReq.' + goal.practice);
      $('overNext').textContent = t('e.nextUnlock', { name: t('s.practice.' + goal.practice), req });
    } else {
      $('overNext').textContent = t('e.allUnlocked');
    }
    $('overNext').hidden = false;
    $('copyNote').textContent = '';
  }

  async function copyResult() {
    if (!lastRun) return;
    const ok = await copyText(CH.store.shareLine(lastRun.run));
    const note = $('copyNote');
    note.textContent = ok ? t('e.copied') : t('e.copyFail');
    if (ok) setTimeout(() => { if (note.textContent === t('e.copied')) note.textContent = ''; }, 1800);
  }

  // ---- stats overlay ------------------------------------------------------
  function renderStatsBody() {
    const body = $('statsBody');
    body.innerHTML = CH.stats.render(profile);
    CH.i18n.apply(body);
  }
  function statsMsg(text) {
    const el = $('stMsg');
    if (el) el.textContent = text || '';
  }
  function openStats() {
    if (phase.value === 'playing') return;
    statsOpen = true;
    clearKeys();
    renderStatsBody();
    $('statsOverlay').hidden = false;
    try { $('statsCloseBtn').focus(); } catch (e) {}
  }
  function closeStats() {
    statsOpen = false;
    $('statsOverlay').hidden = true;
    blurActive();
  }

  function exportSave() {
    try {
      const data = JSON.stringify(CH.store.exportData(profile), null, 2);
      const blob = new Blob([data], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'crosshair-save-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      statsMsg('Export failed');
    }
  }

  async function shareBest() {
    const runs = profile.runs.filter((r) => !r.practice);
    if (!runs.length) { statsMsg(t('st.noShare')); return; }
    let best = runs[0];
    runs.forEach((r) => { if (r.score > best.score) best = r; });
    const ok = await copyText(CH.store.shareLine(best));
    statsMsg(ok ? t('st.shared') : t('e.copyFail'));
  }

  function resetData() {
    if (!window.confirm(t('st.resetConfirm'))) return;
    profile = CH.store.reset();
    applyProfileSettings();
    renderStatsBody();
    updateStartUI();
  }

  function applyProfileSettings() {
    modeKey = profile.settings.mode;
    practiceKey = profile.settings.practice;
    muted = !!profile.settings.muted;
    lang = profile.settings.lang;
    CH.i18n.setLang(lang);
    CH.i18n.apply(document);
    updateSoundBtn();
    updateStartUI();
    if (phase.value === 'idle') resetScene();
  }

  // ---- start-screen state -------------------------------------------------
  function updateSoundBtn() {
    const b = $('soundBtn');
    b.textContent = muted ? t('s.soundOff') : t('s.soundOn');
    b.setAttribute('aria-pressed', String(!muted));
  }

  function updateStartUI() {
    document.querySelectorAll('.chip[data-mode]').forEach((b) => {
      b.setAttribute('aria-pressed', b.dataset.mode === modeKey ? 'true' : 'false');
    });
    $('modeNote').textContent = t('s.modeNote.' + modeKey);

    const u = CH.store.unlockInfo(profile);
    document.querySelectorAll('.chip[data-practice]').forEach((b) => {
      const k = b.dataset.practice;
      const locked = k !== 'off' && !u[k];
      b.disabled = locked;
      b.setAttribute('aria-pressed', k === practiceKey ? 'true' : 'false');
      if (locked) b.setAttribute('title', t('s.unlockReq.' + k));
      else b.removeAttribute('title');
    });
    $('practiceNote').textContent = t('s.practiceNote.' + practiceKey);

    const anyLocked = !u.left || !u.slowmo || !u.mirror;
    $('unlockNote').hidden = !anyLocked;
    $('unlockNote').textContent = t('s.unlockNote');

    $('langBtn').textContent = t('lang.switch');
    $('langBtn').setAttribute('aria-label', t('lang.aria'));
    updateSoundBtn();
  }

  function setMode(k, persist) {
    if (!MODES[k]) return;
    modeKey = k;
    profile.settings.mode = k;
    if (persist) saveProfile();
    updateStartUI();
    if (phase.value === 'idle') resetScene();
  }

  function setPractice(k) {
    if (CH.store.PRACTICES.indexOf(k) < 0) return;
    const u = CH.store.unlockInfo(profile);
    if (k !== 'off' && !u[k]) return;
    practiceKey = k;
    profile.settings.practice = k;
    saveProfile();
    updateStartUI();
    if (phase.value === 'idle') resetScene();
  }

  function toggleLang() {
    if (phase.value === 'playing') return;
    lang = lang === 'en' ? 'ta' : 'en';
    profile.settings.lang = lang;
    saveProfile();
    CH.i18n.setLang(lang);
    CH.i18n.apply(document);
    updateStartUI();
    if (phase.value === 'over') renderEnd();
    if (statsOpen) renderStatsBody();
  }

  function setMuted(v) {
    muted = !!v;
    profile.settings.muted = muted;
    saveProfile();
    updateSoundBtn();
  }

  function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        if (document.documentElement.requestFullscreen) {
          const p = document.documentElement.requestFullscreen();
          if (p && p.catch) p.catch(() => {});
        }
      } else if (document.exitFullscreen) {
        document.exitFullscreen();
      }
    } catch (e) {}
  }

  // ---- chips & buttons ----------------------------------------------------
  document.querySelectorAll('.chip[data-mode]').forEach((b) => {
    b.addEventListener('click', (e) => { e.stopPropagation(); setMode(b.dataset.mode, true); if (e.detail > 0) b.blur(); });
  });
  document.querySelectorAll('.chip[data-practice]').forEach((b) => {
    b.addEventListener('click', (e) => { e.stopPropagation(); setPractice(b.dataset.practice); if (e.detail > 0) b.blur(); });
  });

  $('startBtn').addEventListener('click', (e) => { e.stopPropagation(); startRun(); });
  $('statsBtn').addEventListener('click', (e) => { e.stopPropagation(); openStats(); });
  $('retryBtn').addEventListener('click', (e) => { e.stopPropagation(); startRun(); });
  $('overStatsBtn').addEventListener('click', (e) => { e.stopPropagation(); openStats(); });
  $('menuBtn').addEventListener('click', (e) => { e.stopPropagation(); toIdle(); });
  $('copyBtn').addEventListener('click', (e) => { e.stopPropagation(); copyResult(); });
  $('resumeBtn').addEventListener('click', (e) => { e.stopPropagation(); setPaused(false); });
  $('pauseRestartBtn').addEventListener('click', (e) => { e.stopPropagation(); startRun(); });
  $('pauseHomeBtn').addEventListener('click', (e) => { e.stopPropagation(); toIdle(); });
  $('statsCloseBtn').addEventListener('click', (e) => { e.stopPropagation(); closeStats(); });
  $('langBtn').addEventListener('click', (e) => { e.stopPropagation(); toggleLang(); });
  $('soundBtn').addEventListener('click', (e) => { e.stopPropagation(); setMuted(!muted); });
  $('fsBtn').addEventListener('click', (e) => { e.stopPropagation(); toggleFullscreen(); });

  $('statsBody').addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('[data-action]');
    if (!btn) return;
    const act = btn.dataset.action;
    if (act === 'export') exportSave();
    else if (act === 'import') $('importFile').click();
    else if (act === 'share') shareBest();
    else if (act === 'reset') resetData();
  });

  $('importFile').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const p = CH.store.importText(String(reader.result || ''));
      if (!p) { statsMsg(t('st.importFail')); }
      else {
        profile = p;
        saveProfile();
        applyProfileSettings();
        renderStatsBody();
        statsMsg(t('st.imported'));
      }
      e.target.value = '';
    };
    reader.readAsText(f);
  });

  // ---- input --------------------------------------------------------------
  const LEFT_KEYS = { KeyW: [0, -1], KeyA: [-1, 0], KeyS: [0, 1], KeyD: [1, 0] };
  const WASD = ['KeyW', 'KeyA', 'KeyS', 'KeyD'];

  window.addEventListener('keydown', (e) => {
    const c = e.code;
    const onButton = !!(e.target && e.target.closest && e.target.closest('button, a, summary, input'));
    if (['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].indexOf(c) >= 0) e.preventDefault();

    if (WASD.indexOf(c) >= 0) keys.add(c);
    if (e.repeat) return;

    if (c === 'KeyM') { setMuted(!muted); return; }
    if (c === 'KeyF') { toggleFullscreen(); return; }
    if (c === 'KeyL') { toggleLang(); return; }

    if (statsOpen) {
      if (c === 'Escape' || c === 'KeyS') closeStats();
      return;
    }

    if (phase.value === 'playing') {
      if (paused) {
        if (c === 'KeyP' || c === 'Escape') setPaused(false);
        else if (c === 'KeyR') startRun();
        return;
      }
      if (c === 'KeyP' || c === 'Escape') setPaused(true);
      return;
    }

    // idle or over
    if (c === 'KeyS') { openStats(); return; }
    if (c === 'KeyR') { if (phase.value === 'over') startRun(); return; }
    if (c === 'Escape') { if (phase.value === 'over') toIdle(); return; }
    if ((c === 'Space' || c === 'Enter') && !onButton) startRun();
  });

  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => {
    clearKeys();
    if (phase.value === 'playing' && !paused) setPaused(true);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && phase.value === 'playing' && !paused) setPaused(true);
  });
  window.addEventListener('pagehide', () => { setGameId(''); });

  window.addEventListener('mousemove', (e) => {
    mouse.x = Math.max(0, Math.min(W, e.clientX));
    mouse.y = Math.max(0, Math.min(H, e.clientY));
    mouse.active = true;
  });

  // Click on the dim backdrop behind a card starts/retries. Clicks inside a card do nothing.
  window.addEventListener('pointerdown', (e) => {
    const tgt = e.target;
    if (!tgt || !tgt.classList || !tgt.classList.contains('overlay')) return;
    if (tgt.id === 'startOverlay' || tgt.id === 'overOverlay') {
      if (phase.value === 'idle' || phase.value === 'over') startRun();
    }
  }, { passive: true });

  // ---- update -------------------------------------------------------------
  function sampleMetrics(dt, bothIn, wI) {
    const m = state.m;
    // Precision is sampled only while the cursor is inside its ring: how close to
    // the centre it sits, as a fraction of the ring radius. Outside the ring is
    // already measured by SYNC, so it is not counted twice.
    for (let i = 0; i < rings.length; i++) {
      const ring = rings[i];
      const c = cursors[ring.half];
      if (!c.inRing) continue;
      const dp = Math.hypot(c.x - ring.x, c.y - ring.y);
      const ratio = Math.min(1, dp / ring.r);
      m.errSum[ring.half] += ratio;
      m.pxSum[ring.half] += dp / S;
      m.errN[ring.half] += 1;
    }
    if (cursors[0].x > W / 2) m.off[0] += dt;
    if (cursors[1].x < W / 2) m.off[1] += dt;

    const wIn = cursors[wI].inRing;
    if (wIn && !m.wasIn[wI]) {
      const sp = Math.hypot(cursors[wI].vx, cursors[wI].vy) / S;
      m.entrySum += sp;
      m.entryN += 1;
    }
    m.wasIn[wI] = wIn;

    m.syncSum += state.sync * dt;
    m.syncT += dt;
    if (state.sync < COMBO_LINE) m.red += dt;
    if (bothIn) { m.streak += dt; if (m.streak > m.longest) m.longest = m.streak; }
    else m.streak = 0;

    if (m.recoverT >= 0) {
      m.recoverT += dt;
      if (bothIn) { m.recSum += m.recoverT; m.recN += 1; m.recoverT = -1; }
      else if (m.recoverT > 5) m.recoverT = -1;
    }
    if (m.awaitSwap) {
      m.sinceSwap += dt;
      if (bothIn) { m.awaitSwap = false; m.swapFastStreak += 1; }
      else if (m.sinceSwap > 0.8) { m.awaitSwap = false; m.swapFastStreak = 0; }
    }
  }

  function step(dt) {
    const playing = phase.value === 'playing' && !paused;

    // WASD-driven cursor: inertia
    const wI = wasdIdx();
    const wc = cursors[wI];
    {
      let ax = 0, ay = 0;
      for (const code of keys) {
        const d = LEFT_KEYS[code];
        if (d) { ax += d[0]; ay += d[1]; }
      }
      const len = Math.hypot(ax, ay);
      if (len > 0) { ax /= len; ay /= len; }
      const ACCEL = 2600 * S, DRAG = 5.2;
      if (playing) {
        wc.vx += ax * ACCEL * dt;
        wc.vy += ay * ACCEL * dt;
      }
      wc.vx *= Math.exp(-DRAG * dt);
      wc.vy *= Math.exp(-DRAG * dt);
      const maxV = 560 * S;
      const sp = Math.hypot(wc.vx, wc.vy);
      if (sp > maxV) { wc.vx = wc.vx / sp * maxV; wc.vy = wc.vy / sp * maxV; }
      wc.x += wc.vx * dt;
      wc.y += wc.vy * dt;
      if (wc.x < 0) { wc.x = 0; wc.vx = Math.abs(wc.vx) * 0.3; }
      if (wc.x > W) { wc.x = W; wc.vx = -Math.abs(wc.vx) * 0.3; }
      if (wc.y < 0) { wc.y = 0; wc.vy = Math.abs(wc.vy) * 0.3; }
      if (wc.y > H) { wc.y = H; wc.vy = -Math.abs(wc.vy) * 0.3; }
    }

    // mouse-driven cursor: 1:1
    const mI = mouseIdx();
    const mc = cursors[mI];
    if (mouse.active) {
      mc.x = mouse.x; mc.y = mouse.y;
    } else {
      mc.x = halfRect(mI).cx; mc.y = H * 0.58;
    }
    mc.vx = 0; mc.vy = 0;

    // rings drift
    const speedScale = phase.value === 'idle' ? 0.38 : (paused ? 0 : 1);
    for (const ring of rings) {
      ring.born = Math.max(0, ring.born - dt);
      const b = boundsFor(ring.half, ring.r);
      const sp = driftSpeed() * speedScale;
      const cur = Math.hypot(ring.vx, ring.vy) || 1;
      ring.vx = ring.vx / cur * sp;
      ring.vy = ring.vy / cur * sp;
      ring.x += ring.vx * dt;
      ring.y += ring.vy * dt;
      if (ring.x < b.x0) { ring.x = b.x0; ring.vx = Math.abs(ring.vx); }
      if (ring.x > b.x1) { ring.x = b.x1; ring.vx = -Math.abs(ring.vx); }
      if (ring.y < b.y0) { ring.y = b.y0; ring.vy = Math.abs(ring.vy); }
      if (ring.y > b.y1) { ring.y = b.y1; ring.vy = -Math.abs(ring.vy); }
    }

    // ring membership — the cursor that owns that half
    for (const c of cursors) c.inRing = false;
    for (const ring of rings) {
      const c = cursors[ring.half];
      const d = Math.hypot(c.x - ring.x, c.y - ring.y);
      if (d <= ring.r * 0.94) c.inRing = true;
    }
    // drills: the dormant hand is "held" for you
    if (practiceKey === 'left') cursors[1].inRing = true;
    else if (practiceKey === 'right') cursors[0].inRing = true;
    const bothIn = cursors[0].inRing && cursors[1].inRing;

    if (playing) {
      state.time += dt;
      state.swapFlash = Math.max(0, state.swapFlash - dt);
      state.banner = Math.max(0, state.banner - dt);
      state.shake = Math.max(0, state.shake - dt * 4);
      state.comboLost = Math.max(0, state.comboLost - dt);

      const off0 = cursors[0].x > W / 2;
      const off1 = cursors[1].x < W / 2;
      state.offField[0] = off0 ? state.offField[0] + dt : 0;
      state.offField[1] = off1 ? state.offField[1] + dt : 0;
      const offPenalty = (off0 && state.offField[0] > 0.4) || (off1 && state.offField[1] > 0.4);

      if (bothIn) {
        state.sync = Math.min(100, state.sync + FILL * dt);
        state.dwell += dt;
        state.syncTime += dt;
        state.score += 10 * state.combo * dt;
      } else {
        state.sync -= (drainRate() + (offPenalty ? 9 * cfg().drain : 0)) * dt;
        state.dwell = Math.max(0, state.dwell - DWELL_DECAY * dt);
      }
      state.dwellBoth = bothIn;

      if (state.sync < COMBO_LINE && state.combo > 1) {
        state.combo = 1;
        state.comboLost = 0.9;
        state.m.breaks += 1;
        if (practiceKey === 'off') {
          track('twin:break', modeCode(modeKey) + ':' + cap(state.pins, 99) + ':' + cap(state.sync, 100) + ':' + cap(state.time, 999));
        }
        sndBreak();
      }

      if (state.dwell >= DWELL_NEED) capture();
      sampleMetrics(dt, bothIn, wI);
      if (state.sync <= 0) { state.sync = 0; endRun(); return; }

      if (!isDrill() && state.time >= state.nextSwap) {
        state.nextSwap += cfg().swap;
        swapRings();
      }
    }

    // particles
    for (const p of particles) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= Math.exp(-2.4 * dt); p.vy *= Math.exp(-2.4 * dt);
      p.life -= dt;
    }
    particles = particles.filter((p) => p.life > 0);

    // floating score popups
    for (const p of popups) p.life -= dt;
    popups = popups.filter((p) => p.life > 0);
  }

  function capture() {
    const gain = 100 * state.combo;
    state.pins += 1;
    state.score += gain;
    const gainedCombo = state.combo;
    state.combo = Math.min(99, state.combo + 1);
    state.comboMax = Math.max(state.comboMax, state.combo);
    state.dwell = 0;
    state.sync = Math.min(100, state.sync + 9);
    if (practiceKey === 'off') {
      track('twin:pair', modeCode(modeKey) + ':' + cap(state.pins, 99) + ':' + cap(gainedCombo, 99) + ':' + cap(state.time, 999) + ':' + cap(state.sync, 100));
    }

    const newR = Math.max(30 * S, baseRingRadius() * Math.pow(0.955, state.pins));
    const speed = driftSpeed();
    rings = rings.map((ring) => {
      const tgt = randomTarget(ring.half, newR, speed);
      tgt.born = 0.35;
      return tgt;
    });
    rings.forEach((ring) => {
      burst(ring);
      popups.push({
        x: ring.x, y: ring.y - ring.r * 0.7,
        text: '+' + gain.toLocaleString('en-US'),
        life: 0.9, max: 0.9,
        color: ring.half === 0 ? LEFT : RIGHT
      });
    });
    if (!reduceMotion) state.shake = Math.min(1, state.shake + 0.55);
    cursors.forEach((c) => { c.flash = 1; });
    sndCapture(gainedCombo);
  }

  function swapRings() {
    const newR = Math.max(30 * S, baseRingRadius() * Math.pow(0.955, state.pins));
    const speed = driftSpeed();
    rings = rings.map((ring) => {
      const other = ring.half === 0 ? 1 : 0;
      const tgt = randomTarget(other, newR, speed);
      tgt.born = 0.4;
      return tgt;
    });
    state.swapFlash = 1;
    state.banner = 1.3;
    state.dwell = 0;
    const m = state.m;
    m.recoverT = 0;
    m.awaitSwap = true;
    m.sinceSwap = 0;
    m.swapCount += 1;
    if (practiceKey === 'off') track('twin:swap', modeCode(modeKey) + ':' + cap(state.pins, 99) + ':' + cap(state.time, 999));
    sndSwap();
  }

  function burst(ring) {
    if (reduceMotion) return;
    const n = 16;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
      const sp = (90 + Math.random() * 190) * S;
      particles.push({
        x: ring.x + Math.cos(a) * ring.r * 0.9,
        y: ring.y + Math.sin(a) * ring.r * 0.9,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.45 + Math.random() * 0.25, max: 0.7,
        color: ring.half === 0 ? LEFT : RIGHT,
        size: (2 + Math.random() * 3) * S
      });
    }
  }

  // ---- render -------------------------------------------------------------
  const LEFT = '#55d6ff', RIGHT = '#ffb454', DANGER = '#ff4d5e', GOOD = '#8ef0a5';
  const AMBER = '#f0c674';
  function accentFor(half) { return half === 0 ? LEFT : RIGHT; }
  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function draw() {
    ctx.save();
    if (state.shake > 0 && !reduceMotion) {
      const m = state.shake * 5 * S;
      ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m);
    }

    ctx.fillStyle = '#07090d';
    ctx.fillRect(-10, -10, W + 20, H + 20);
    const g = ctx.createRadialGradient(W / 2, H * 0.45, H * 0.1, W / 2, H * 0.45, Math.max(W, H) * 0.7);
    g.addColorStop(0, 'rgba(28,40,58,0.55)');
    g.addColorStop(1, 'rgba(7,9,13,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    const flashL = state.swapFlash;
    ctx.fillStyle = 'rgba(85,214,255,' + (0.028 + flashL * 0.05) + ')';
    ctx.fillRect(0, 0, W / 2, H);
    ctx.fillStyle = 'rgba(255,180,84,' + (0.028 + flashL * 0.05) + ')';
    ctx.fillRect(W / 2, 0, W / 2, H);

    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke();

    drawSyncBar();

    // target rings
    for (const ring of rings) {
      const accent = accentFor(ring.half);
      const c = cursors[ring.half];
      const pinned = c.inRing;
      const pop = 1 + ring.born * 0.6;
      const r = ring.r * pop;

      ctx.beginPath();
      ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
      ctx.fillStyle = hexA(accent, pinned ? 0.12 : 0.045);
      ctx.fill();

      ctx.save();
      ctx.shadowColor = hexA(accent, pinned ? 0.85 : 0.35);
      ctx.shadowBlur = (pinned ? 26 : 14) * S;
      ctx.strokeStyle = hexA(accent, pinned ? 1 : 0.62);
      ctx.lineWidth = 8 * S;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // dwell progress arc (shared value, shown on every ring)
      const frac = Math.min(1, state.dwell / DWELL_NEED);
      if (frac > 0.001) {
        ctx.save();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 9 * S;
        ctx.lineCap = 'round';
        ctx.shadowColor = hexA(accent, 0.9);
        ctx.shadowBlur = 16 * S;
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();
        ctx.restore();
      }

      ctx.fillStyle = hexA(accent, 0.85);
      ctx.beginPath(); ctx.arc(ring.x, ring.y, 4 * S, 0, Math.PI * 2); ctx.fill();
    }

    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;

    for (const p of popups) {
      const a = Math.max(0, p.life / p.max);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '800 ' + Math.round(20 * S) + 'px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = p.color;
      ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 10 * S;
      ctx.fillText(p.text, p.x, p.y - (1 - a) * 40 * S);
      ctx.restore();
    }

    if (practiceKey === 'left') drawCursor(0, LEFT);
    else if (practiceKey === 'right') drawCursor(1, RIGHT);
    else { drawCursor(0, LEFT); drawCursor(1, RIGHT); }

    drawHud();

    if (state.banner > 0) {
      const bn = 1 - Math.abs(state.banner - 0.65) / 0.65;
      const a = Math.max(0, Math.min(1, bn));
      ctx.save();
      ctx.globalAlpha = a;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '800 ' + Math.round(64 * S) + 'px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 24 * S;
      ctx.fillText(t('hud.swap'), W / 2, H * 0.5);
      ctx.font = '600 ' + Math.round(20 * S) + 'px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillText(t('hud.swapSub'), W / 2, H * 0.5 + 54 * S);
      ctx.restore();
    }

    ctx.restore();
  }

  function drawCursor(owner, color) {
    const c = cursors[owner];
    const pinned = c.inRing;
    const r = 13 * S;
    const tickIn = 19 * S, tickOut = pinned ? 30 * S : 35 * S;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 3 * S;
    ctx.shadowColor = hexA(color, pinned ? 0.9 : 0.45);
    ctx.shadowBlur = (pinned ? 18 : 8) * S;

    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tickIn, 0); ctx.lineTo(tickOut, 0);
    ctx.moveTo(-tickIn, 0); ctx.lineTo(-tickOut, 0);
    ctx.moveTo(0, tickIn); ctx.lineTo(0, tickOut);
    ctx.moveTo(0, -tickIn); ctx.lineTo(0, -tickOut);
    ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 2.6 * S, 0, Math.PI * 2); ctx.fill();

    if (c.flash > 0) {
      ctx.globalAlpha = c.flash;
      ctx.lineWidth = 5 * S;
      ctx.beginPath(); ctx.arc(0, 0, r + (1 - c.flash) * 26 * S, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
      c.flash = Math.max(0, c.flash - 0.05);
    }
    ctx.restore();
  }

  function roundRect(x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawSyncBar() {
    const barW = Math.min(W * 0.42, 640 * S);
    const barH = 14 * S;
    const x = (W - barW) / 2;
    const y = 22 * S;
    const frac = Math.max(0, Math.min(1, state.sync / 100));
    const danger = frac < 0.3;

    ctx.save();
    ctx.font = '700 ' + Math.round(12 * S) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = danger ? DANGER : 'rgba(230,238,248,0.75)';
    ctx.textAlign = 'right';
    ctx.fillText(t('hud.sync'), x - 12 * S, y + barH / 2);

    ctx.textAlign = 'left';
    ctx.fillStyle = danger ? DANGER : 'rgba(230,238,248,0.75)';
    ctx.fillText(Math.round(state.sync) + '%', x + barW + 12 * S, y + barH / 2);

    roundRect(x, y, barW, barH, barH / 2);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fill();

    if (frac > 0) {
      ctx.save();
      if (danger) {
        const pulse = 0.65 + 0.35 * Math.sin(performance.now() / 110);
        ctx.shadowColor = DANGER; ctx.shadowBlur = 18 * S * pulse;
        ctx.fillStyle = DANGER;
      } else {
        const grad = ctx.createLinearGradient(x, 0, x + barW, 0);
        grad.addColorStop(0, LEFT);
        grad.addColorStop(0.5, '#dff6ff');
        grad.addColorStop(1, RIGHT);
        ctx.fillStyle = grad;
        ctx.shadowColor = 'rgba(160,220,255,0.5)'; ctx.shadowBlur = 12 * S;
      }
      roundRect(x, y, Math.max(barH, barW * frac), barH, barH / 2);
      ctx.fill();
      ctx.restore();
    }

    const mx = x + barW * (COMBO_LINE / 100);
    ctx.strokeStyle = 'rgba(255,77,94,0.7)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(mx, y - 4 * S); ctx.lineTo(mx, y + barH + 4 * S); ctx.stroke();
    ctx.restore();
  }

  function drawHud() {
    const pad = 28 * S;
    ctx.save();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '700 ' + Math.round(11 * S) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(230,238,248,0.5)';
    ctx.fillText(t('hud.score'), pad, 24 * S);
    ctx.font = '800 ' + Math.round(30 * S) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = '#f2f5f9';
    ctx.fillText(Math.floor(state.score).toLocaleString('en-US'), pad, 56 * S);
    ctx.font = '600 ' + Math.round(12.5 * S) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(230,238,248,0.55)';
    ctx.fillText(t('hud.pairs') + ' ' + String(state.pins).padStart(2, '0') + '  ·  ' + t('hud.inSync') + ' ' + fmtTime(state.syncTime), pad, 76 * S);

    ctx.textAlign = 'right';
    ctx.font = '700 ' + Math.round(11 * S) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(230,238,248,0.5)';
    ctx.fillText(t('hud.best'), W - pad, 24 * S);
    ctx.font = '800 ' + Math.round(30 * S) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(242,245,249,0.78)';
    ctx.fillText(bestForMode().toLocaleString('en-US'), W - pad, 56 * S);
    if (state.comboLost > 0) {
      ctx.font = '800 ' + Math.round(13 * S) + 'px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = hexA(DANGER, Math.min(1, state.comboLost / 0.4));
      ctx.fillText(t('hud.comboLost'), W - pad, 76 * S);
    } else {
      ctx.font = '700 ' + Math.round(13 * S) + 'px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = state.combo > 1 ? GOOD : 'rgba(230,238,248,0.55)';
      ctx.fillText(t('hud.combo') + ' ×' + state.combo, W - pad, 76 * S);
    }

    if (phase.value === 'playing' && !paused) {
      ctx.textAlign = 'center';
      ctx.font = '700 ' + Math.round(12 * S) + 'px ui-sans-serif, system-ui, sans-serif';
      if (practiceKey !== 'off') {
        let txt = t('hud.practice') + ' · ' + t('s.practice.' + practiceKey);
        if (!isDrill()) txt += '  ·  ' + t('hud.swapIn', { t: Math.max(0, state.nextSwap - state.time).toFixed(1) });
        ctx.fillStyle = hexA(AMBER, 0.9);
        ctx.fillText(txt, W / 2, 52 * S);
      } else if (state.pins === 0) {
        ctx.fillStyle = 'rgba(230,238,248,0.7)';
        ctx.fillText(t('hud.firstHint'), W / 2, 52 * S);
      } else {
        const remain = Math.max(0, state.nextSwap - state.time);
        ctx.font = '600 ' + Math.round(12 * S) + 'px ui-sans-serif, system-ui, sans-serif';
        ctx.fillStyle = remain < 3 ? hexA(DANGER, 0.95) : 'rgba(230,238,248,0.42)';
        ctx.fillText(t('hud.swapIn', { t: remain.toFixed(1) }), W / 2, 52 * S);
      }
    }

    ctx.font = '600 ' + Math.round(12 * S) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(230,238,248,0.4)';
    ctx.textAlign = 'center';
    let leftL, rightL;
    if (practiceKey === 'left') { leftL = t('hud.left'); rightL = ''; }
    else if (practiceKey === 'right') { leftL = ''; rightL = t('hud.right'); }
    else if (practiceKey === 'mirror') { leftL = t('hud.leftMouse'); rightL = t('hud.rightKeys'); }
    else { leftL = t('hud.left'); rightL = t('hud.right'); }
    if (leftL) ctx.fillText(leftL, W * 0.25, H - 24 * S);
    if (rightL) ctx.fillText(rightL, W * 0.75, H - 24 * S);
    ctx.restore();
  }

  // ---- boot ---------------------------------------------------------------
  CH.i18n.setLang(lang);
  CH.i18n.apply(document);
  resize();
  updateStartUI();
  resetScene();

  const STEP = 1 / 120;
  let acc = 0, last = performance.now();
  function frame(now) {
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.1) dt = 0.1;
    acc += dt;
    let guard = 0;
    while (acc >= STEP && guard < 12) { step(STEP); acc -= STEP; guard++; }
    if (guard >= 12) acc = 0;
    draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // exposed for the headless tests / debugging; nothing else reads it.
  window.__ch = { state, cursors, rings: () => rings, phase, getMode: () => modeKey, getPractice: () => practiceKey };
})();
