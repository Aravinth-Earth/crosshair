// Node tests for the pure profile logic in js/store.js (no browser needed).
//   node --test test/store.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(resolve(root, "js/store.js"), "utf8");

function loadStore() {
    const mem = new Map();
    const localStorage = {
        getItem: (k) => (mem.has(k) ? mem.get(k) : null),
        setItem: (k, v) => mem.set(k, String(v)),
        removeItem: (k) => mem.delete(k),
    };
    const window = {};
    vm.runInNewContext(source, { window, localStorage, console });
    return { store: window.CH.store, mem };
}

function run(overrides = {}) {
    return {
        id: "r1",
        at: 1798220000000,
        mode: "standard",
        score: 1000,
        pairs: 4,
        syncTime: 6,
        comboMax: 4,
        time: 12,
        avgSync: 60,
        redSec: 0,
        breaks: 0,
        leftOff: 0,
        rightOff: 0,
        leftErrRatio: 0.2,
        rightErrRatio: 0.3,
        leftErrPx: 10,
        rightErrPx: 8,
        entrySpeed: 60,
        swapRecoveryMs: 700,
        longestStreak: 1.2,
        swapFastStreak: 0,
        swaps: 1,
        ...overrides,
    };
}

test("ranks follow the best single-run score", () => {
    const { store } = loadStore();
    assert.equal(store.rankFor(0).id, "rookie");
    assert.equal(store.rankFor(1499).id, "rookie");
    assert.equal(store.rankFor(1500).id, "drift");
    assert.equal(store.rankFor(6000).id, "steady");
    assert.equal(store.rankFor(18000).id, "locked");
    assert.equal(store.rankFor(40000).id, "twinflow");
    assert.equal(store.rankFor(85000).id, "onemind");
    assert.equal(store.rankFor(160000).id, "crosshair");
});

test("applyRun keeps per-mode records, history and totals", () => {
    const { store, mem } = loadStore();
    const p = store.blank();
    const res = store.applyRun(p, run());
    assert.equal(res.newBestScore, true);
    assert.deepEqual(Array.from(res.pbFields).sort(), ["combo", "pairs", "score", "sync"]);
    assert.equal(p.records.standard.score, 1000);
    assert.equal(p.records.warmup, null);
    assert.equal(p.runs.length, 1);
    assert.equal(p.totals.runs, 1);
    assert.equal(p.totals.pairs, 4);
    const again = store.applyRun(p, run({ id: "r2", score: 500, pairs: 2 }));
    assert.equal(again.newBestScore, false);
    assert.equal(p.records.standard.score, 1000);
    assert.equal(p.runs.length, 2);
    assert.ok(mem.get("ch.v1").includes("1000"));
});

test("history is capped at 20 runs and import sanitizes", () => {
    const { store } = loadStore();
    const p = store.blank();
    for (let i = 0; i < 25; i++) store.applyRun(p, run({ id: "r" + i, score: 100 + i }));
    assert.equal(p.runs.length, store.MAX_RUNS);
    assert.equal(p.runs[0].id, "r24");
    const imported = store.importText(JSON.stringify({ format: "crosshair-save", v: 1, profile: p }));
    assert.ok(imported);
    assert.equal(imported.runs.length, 20);
    assert.equal(store.importText("{\"format\":\"something-else\",\"profile\":{}}"), null);
    assert.equal(store.importText("not json"), null);
});

test("titles and unlocks come from one normal run", () => {
    const { store } = loadStore();
    const p = store.blank();
    const res = store.applyRun(p, run({ pairs: 10, avgSync: 82, leftOff: 0, rightOff: 0, score: 9000 }));
    assert.ok(res.newTitles.includes("clean-hands"));
    assert.ok(res.newTitles.includes("iron-sync"));
    assert.ok(res.newTitles.includes("no-red-zone"));
    assert.equal(res.unlocked.includes("left"), true);
    assert.equal(res.unlocked.includes("mirror"), false);
    const u = store.unlockInfo(p);
    assert.equal(u.left && u.right && u.slowmo, true);
    assert.equal(u.mirror, false);
});

test("share line is a fixed one-line summary", () => {
    const { store } = loadStore();
    const line = store.shareLine(run({ score: 8964, pairs: 12, syncTime: 17, comboMax: 13 }));
    assert.equal(line, "Crosshair · Standard · 8,964 pts · 12 pairs · 0:17 in sync · ×13 combo · Steady");
});

test("corrupt storage falls back to a blank profile", () => {
    const { store, mem } = loadStore();
    mem.set("ch.v1", "{broken");
    assert.equal(store.load().runs.length, 0);
    mem.set("ch.v1", JSON.stringify({ runs: [{ mode: "nope" }], titles: ["fake"] }));
    const p = store.load();
    assert.equal(p.runs.length, 0);
    assert.deepEqual(Array.from(p.titles), []);
});
