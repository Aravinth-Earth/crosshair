/* Crosshair — personal dashboard renderer (pure HTML string from the local profile). */
window.CH = window.CH || {};
(function () {
  'use strict';

  function t(k, v) { return CH.i18n.t(k, v); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function fmtNum(n) { return Math.round(Number(n) || 0).toLocaleString('en-US'); }
  function fmtTime(sec) { return CH.store.fmtTime(sec); }

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(at) {
    var d = new Date(at || 0);
    if (isNaN(d.getTime())) return '—';
    return d.getDate() + ' ' + MONTHS[d.getMonth()];
  }
  function fmtDateTime(at) {
    var d = new Date(at || 0);
    if (isNaN(d.getTime())) return '—';
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' · ' + hh + ':' + mm;
  }

  function rankName(id) { return t('rank.' + id); }
  function modeName(m) { return t('s.mode.' + m); }

  // Each skill is 0–100 from the last normal runs. Formulas are simple on purpose
  // so the number can be explained on the page.
  function skillSummary(runs) {
    var n = runs.length;
    if (!n) return null;
    var le = 0, re = 0, lp = 0, rp = 0, lo = 0, ro = 0, as = 0, red = 0, combo = 1, swap = 0, swapN = 0;
    runs.forEach(function (r) {
      le += r.leftErrRatio || 0; re += r.rightErrRatio || 0;
      lp += r.leftErrPx || 0; rp += r.rightErrPx || 0;
      lo += r.leftOff || 0; ro += r.rightOff || 0;
      as += r.avgSync || 0; red += r.redSec || 0;
      if ((r.comboMax || 1) > combo) combo = r.comboMax;
      if ((r.swapRecoveryMs || 0) > 0) { swap += r.swapRecoveryMs; swapN++; }
    });
    le /= n; re /= n; lp /= n; rp /= n; lo /= n; ro /= n; as /= n; red /= n;

    // Meter: 100 = perfectly centred inside the ring; off-field time subtracts a little.
    var left = clamp(100 * (1 - le) - Math.min(20, lo * 3), 0, 100);
    var right = clamp(100 * (1 - re) - Math.min(20, ro * 3), 0, 100);
    var sync = clamp(as, 0, 100);
    return {
      left: left, right: right, sync: sync,
      raw: { le: le, re: re, lp: lp, rp: rp, lo: lo, ro: ro, as: as, red: red, combo: combo, swap: swapN ? swap / swapN : 0 }
    };
  }

  function meter(label, value, raw, color) {
    var v = clamp(Math.round(value), 0, 100);
    return '<div class="meter">' +
      '<div class="meter-head"><span>' + esc(label) + '</span><strong>' + v + '</strong></div>' +
      '<div class="meter-track" role="img" aria-label="' + esc(label + ': ' + v + ' / 100') + '">' +
        '<i style="width:' + v + '%;background:' + color + '"></i>' +
      '</div>' +
      '<p class="meter-raw">' + esc(raw) + '</p>' +
    '</div>';
  }

  function spark(values, color, label) {
    var w = 232, h = 58, pad = 8;
    var n = values.length;
    var min = Math.min.apply(null, values);
    var max = Math.max.apply(null, values);
    var span = (max - min) || 1;
    var pts = values.map(function (v, i) {
      var x = n === 1 ? w / 2 : pad + (i * (w - pad * 2)) / (n - 1);
      var y = h - pad - ((v - min) / span) * (h - pad * 2);
      return [x, y];
    });
    var line = pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ');
    var dots = pts.map(function (p, i) {
      return '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + (i === n - 1 ? 3.4 : 2.2) + '" fill="' + color + '"></circle>';
    }).join('');
    return '<svg class="spark-svg" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" role="img" aria-label="' + esc(label) + '">' +
      '<polyline fill="none" stroke="' + color + '" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" points="' + line + '"></polyline>' +
      dots + '</svg>';
  }

  function recordCard(mode, rec) {
    if (!rec) {
      return '<div class="rec-card rec-card--empty">' +
        '<span class="rec-mode">' + esc(modeName(mode)) + '</span>' +
        '<strong class="rec-empty">' + esc(t('st.noRecord')) + '</strong>' +
      '</div>';
    }
    return '<div class="rec-card">' +
      '<span class="rec-mode">' + esc(modeName(mode)) + '</span>' +
      '<strong class="rec-score">' + fmtNum(rec.score) + '</strong>' +
      '<span class="rec-meta">' + rec.pairs + ' ' + esc(t('st.col.pairs')) + ' · ' + fmtTime(rec.syncTime) +
        ' · ×' + rec.comboMax + ' ' + esc(t('st.col.combo')) + '</span>' +
      '<span class="rec-date">' + esc(fmtDate(rec.at)) + '</span>' +
    '</div>';
  }

  function titleCard(def, earned) {
    return '<div class="tcard' + (earned ? ' tcard--earned' : '') + '">' +
      '<div class="tcard-top"><span class="tcard-name">' + esc(t('title.' + def.id)) + '</span>' +
      '<span class="tcard-flag">' + esc(t(earned ? 'st.earned' : 'st.locked')) + '</span></div>' +
      '<p class="tcard-req">' + esc(t('title.' + def.id + '.req')) + '</p>' +
    '</div>';
  }

  function recentTable(profile) {
    var runs = profile.runs;
    if (!runs.length) return '';
    var rows = runs.slice(0, 20).map(function (r) {
      return '<tr>' +
        '<td>' + esc(fmtDateTime(r.at)) + '</td>' +
        '<td>' + esc(modeName(r.mode)) + '</td>' +
        '<td class="num">' + fmtNum(r.score) + '</td>' +
        '<td class="num">' + r.pairs + '</td>' +
        '<td class="num">' + fmtTime(r.syncTime) + '</td>' +
        '<td class="num">×' + r.comboMax + '</td>' +
        '<td>' + esc(rankName(CH.store.rankFor(r.score).id)) + '</td>' +
      '</tr>';
    }).join('');
    return '<div class="st-section st-full">' +
      '<h3 class="st-h">' + esc(t('st.recent')) + '</h3>' +
      '<div class="runs-wrap"><table class="runs-table">' +
        '<thead><tr>' +
          '<th>' + esc(t('st.col.when')) + '</th>' +
          '<th>' + esc(t('st.col.mode')) + '</th>' +
          '<th class="num">' + esc(t('st.col.score')) + '</th>' +
          '<th class="num">' + esc(t('st.col.pairs')) + '</th>' +
          '<th class="num">' + esc(t('st.col.sync')) + '</th>' +
          '<th class="num">' + esc(t('st.col.combo')) + '</th>' +
          '<th>' + esc(t('st.col.rank')) + '</th>' +
        '</tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>' +
    '</div>';
  }

  function toolsRow() {
    return '<div class="st-section st-full st-tools">' +
      '<h3 class="st-h">' + esc(t('st.tools')) + '</h3>' +
      '<div class="tools-row">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-action="export" data-e="twin:export">' + esc(t('st.export')) + '</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-action="import" data-e="twin:import">' + esc(t('st.import')) + '</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-action="share" data-e="twin:share">' + esc(t('st.share')) + '</button>' +
        '<button type="button" class="btn btn-ghost btn-sm btn-danger" data-action="reset" data-e="twin:reset">' + esc(t('st.reset')) + '</button>' +
        '<span class="hint" id="stMsg" aria-live="polite"></span>' +
      '</div>' +
    '</div>';
  }

  function render(profile) {
    var normalRuns = profile.runs.filter(function (r) { return !r.practice; });
    var best = CH.store.bestScore(profile);
    var rank = CH.store.rankFor(best);
    var rankIdx = CH.store.RANKS.indexOf(rank);
    var nextRank = CH.store.RANKS[rankIdx + 1] || null;

    if (!normalRuns.length) {
      return '<div class="st-empty">' + esc(t('st.empty')) + '</div>' + toolsRow();
    }

    var last = normalRuns[0];
    var hero = '<div class="st-hero st-full">' +
      '<div class="st-rankbox">' +
        '<span class="st-k">' + esc(t('st.rank')) + '</span>' +
        '<strong class="st-rankname">' + esc(rankName(rank.id)) + '</strong>' +
        (nextRank
          ? '<span class="st-ranknext">' + esc(t('st.nextRank', { name: rankName(nextRank.id), n: fmtNum(nextRank.min) })) + '</span>'
          : '<span class="st-ranknext">' + esc(t('st.maxRank')) + '</span>') +
      '</div>' +
      '<div class="st-kpis">' +
        '<div class="st-kpi"><span>' + esc(t('st.bestScore')) + '</span><strong>' + fmtNum(best) + '</strong></div>' +
        '<div class="st-kpi"><span>' + esc(t('st.runs')) + '</span><strong>' + fmtNum(profile.totals.runs) + '</strong></div>' +
        '<div class="st-kpi"><span>' + esc(t('st.bestCombo')) + '</span><strong>×' + CH.store.bestCombo(profile) + '</strong></div>' +
        '<div class="st-kpi"><span>' + esc(t('st.bestPairs')) + '</span><strong>' + CH.store.bestPairs(profile) + '</strong></div>' +
      '</div>' +
      '<p class="st-lastrun">' + esc(t('st.lastRunLine', {
        score: fmtNum(last.score), mode: modeName(last.mode), when: fmtDate(last.at)
      })) + '</p>' +
    '</div>';

    var records = '<div class="st-section">' +
      '<h3 class="st-h">' + esc(t('st.records')) + '</h3>' +
      '<div class="rec-grid">' +
        CH.store.MODE_IDS.map(function (m) { return recordCard(m, profile.records[m]); }).join('') +
      '</div>' +
    '</div>';

    var trends = '<div class="st-section">' +
      '<h3 class="st-h">' + esc(t('st.trends')) + '</h3>' +
      (function () {
        var recent = normalRuns.slice(0, 10).reverse();
        if (recent.length < 2) {
          return '<p class="st-small">' + esc(t('st.trend.empty')) + '</p>';
        }
        var scoreVals = recent.map(function (r) { return r.score; });
        var syncVals = recent.map(function (r) { return r.avgSync; });
        var comboVals = recent.map(function (r) { return r.comboMax; });
        function fig(label, vals, color) {
          return '<figure class="spark">' +
            '<figcaption>' + esc(label) + '</figcaption>' +
            spark(vals, color, label + ': ' + vals.join(', ')) +
            '<p class="spark-range">' + fmtNum(Math.min.apply(null, vals)) + ' – ' + fmtNum(Math.max.apply(null, vals)) + '</p>' +
          '</figure>';
        }
        return '<div class="spark-row">' +
          fig(t('st.trend.score'), scoreVals, '#7dd3fc') +
          fig(t('st.trend.sync'), syncVals, '#8ef0a5') +
          fig(t('st.trend.combo'), comboVals, '#ffb454') +
        '</div>';
      })() +
    '</div>';

    var skills = (function () {
      var s = skillSummary(normalRuns.slice(0, 20));
      if (!s) return '';
      var swapText = s.raw.swap > 0 ? ' · ' + t('st.raw.swap', { ms: Math.round(s.raw.swap) }) : '';
      return '<div class="st-section">' +
        '<h3 class="st-h">' + esc(t('st.skills')) + '</h3>' +
        meter(t('st.skill.left'), s.left, t('st.raw.hand', { px: Math.round(s.raw.lp), off: s.raw.lo.toFixed(1) }), '#55d6ff') +
        meter(t('st.skill.right'), s.right, t('st.raw.hand', { px: Math.round(s.raw.rp), off: s.raw.ro.toFixed(1) }) + swapText, '#ffb454') +
        meter(t('st.skill.sync'), s.sync, t('st.raw.sync', { a: Math.round(s.raw.as), red: s.raw.red.toFixed(1), c: s.raw.combo }), '#8ef0a5') +
      '</div>';
    })();

    var titles = '<div class="st-section">' +
      '<h3 class="st-h">' + esc(t('st.titles')) + '</h3>' +
      '<div class="title-grid">' +
        CH.store.TITLES.map(function (def) { return titleCard(def, profile.titles.indexOf(def.id) >= 0); }).join('') +
      '</div>' +
    '</div>';

    return '<div class="st-grid">' +
      hero +
      records +
      skills +
      trends +
      titles +
      recentTable(profile) +
      toolsRow() +
    '</div>';
  }

  window.CH.stats = { render: render, skillSummary: skillSummary };
})();
