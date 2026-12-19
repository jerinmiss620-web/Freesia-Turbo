import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeDisabledExtensions,
  createDisabledExtensionsCleaner,
} from "../modules/disabled-extensions-cleaner.js";

function createMockEnv({
  disabledExtensions = [],
  discovered = [],
  discoverStatus = 200,
  discoverThrow = false,
  initialPref = undefined,
} = {}) {
  const listeners = new Map();
  let saveCalls = 0;
  let fetchCalls = 0;
  const storage = new Map();
  if (initialPref) {
    storage.set("freesia-turbo-01-opt-ext-cleaner", JSON.stringify(initialPref));
  }

  const context = {
    extensionSettings: {
      disabledExtensions,
      memory: { enabled: true },
      unrelated_old_key: { keepMe: true },
    },
    event_types: { APP_READY: "app_ready" },
    eventSource: {
      on(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
        return () => listeners.get(ev)?.delete(fn);
      },
      off(ev, fn) {
        listeners.get(ev)?.delete(fn);
      },
      emit(ev) {
        for (const fn of listeners.get(ev) || []) fn();
      },
    },
    saveSettingsDebounced() {
      saveCalls += 1;
    },
  };

  const win = {
    SillyTavern: { getContext: () => context },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    setTimeout,
    clearTimeout,
    async fetch(url) {
      fetchCalls += 1;
      assert.equal(url, "/api/extensions/discover");
      if (discoverThrow) throw new Error("network down");
      return {
        ok: discoverStatus >= 200 && discoverStatus < 300,
        status: discoverStatus,
        async json() {
          return discovered;
        },
      };
    },
  };

  const doc = {
    querySelectorAll: () => [],
  };

  return {
    context,
    win,
    doc,
    listeners,
    getSaveCalls: () => saveCalls,
    getFetchCalls: () => fetchCalls,
  };
}

test("analyzeDisabledExtensions classifies uninstalled, duplicate, prefix/case mismatch, and invalid entries while keeping installed ones", () => {
  const raw = [
    "assets",
    "third-party/Freesia-Turbo",
    "third-party/uninstalled-ext",
    "assets",
    "MyHelper",
    "Third-Party/Freesia-Turbo",
    "  ",
    null,
  ];
  const discovered = [
    { type: "system", name: "assets" },
    { type: "local", name: "third-party/Freesia-Turbo" },
    { type: "local", name: "third-party/MyHelper" },
  ];

  const res = analyzeDisabledExtensions(raw, discovered);
  assert.equal(res.valid, true);
  assert.equal(res.totalRaw, 8);
  assert.deepEqual(res.kept, ["assets", "third-party/Freesia-Turbo"]);
  assert.deepEqual(res.cleaned, ["assets", "third-party/Freesia-Turbo"]);
  assert.equal(res.stale.length, 3);
  assert.equal(res.stale[0].name, "third-party/uninstalled-ext");
  assert.equal(res.stale[1].name, "MyHelper");
  assert.match(res.stale[1].reason, /third-party\//);
  assert.equal(res.stale[2].name, "Third-Party/Freesia-Turbo");
  assert.match(res.stale[2].reason, /大小写/);
  assert.equal(res.duplicates.length, 1);
  assert.equal(res.duplicates[0].name, "assets");
  assert.equal(res.invalid.length, 2);
  assert.equal(res.removableCount, 6);
  assert.equal(res.changed, true);
});

test("analyzeDisabledExtensions refuses to mark entries stale when discovery list is empty", () => {
  const res = analyzeDisabledExtensions(["third-party/foo"], []);
  assert.equal(res.valid, false);
  assert.equal(res.reason, "discovery_empty");
  assert.equal(res.changed, false);
});

test("cleaner boots silently by default, scans read-only, and cleans stale entries in-place while preserving array reference & other settings", async () => {
  const originalArr = [
    "expressions",
    "third-party/ghost-deleted-ext",
    "third-party/still-installed-disabled",
    "third-party/ghost-deleted-ext",
  ];
  const env = createMockEnv({
    disabledExtensions: originalArr,
    discovered: [
      { type: "system", name: "expressions" },
      { type: "local", name: "third-party/still-installed-disabled" },
    ],
  });

  const cleaner = createDisabledExtensionsCleaner({ win: env.win, doc: env.doc });
  cleaner.boot();

  assert.equal(cleaner.prefs.autoCleanOnBoot, false);
  assert.equal(env.getFetchCalls(), 0);
  assert.equal(env.getSaveCalls(), 0);

  const scanRes = await cleaner.scan();
  assert.equal(scanRes.ok, true);
  assert.equal(scanRes.removableCount, 2);
  // 扫描严格只读：原数组与设置保存次数均未改动
  assert.equal(originalArr.length, 4);
  assert.equal(env.getSaveCalls(), 0);

  const cleanRes = await cleaner.clean({ source: "manual" });
  assert.equal(cleanRes.ok, true);
  assert.equal(cleanRes.cleaned, true);
  assert.equal(cleanRes.removedCount, 2);
  assert.equal(cleanRes.keptCount, 2);
  assert.equal(env.context.extensionSettings.disabledExtensions, originalArr);
  assert.deepEqual(originalArr, ["expressions", "third-party/still-installed-disabled"]);
  assert.deepEqual(env.context.extensionSettings.unrelated_old_key, { keepMe: true });
  assert.equal(env.getSaveCalls(), 1);

  // 再次清理应零副作用，不重复触发 saveSettingsDebounced
  const second = await cleaner.clean({ source: "manual" });
  assert.equal(second.ok, true);
  assert.equal(second.cleaned, false);
  assert.equal(second.removedCount, 0);
  assert.equal(env.getSaveCalls(), 1);

  cleaner.destroy();
});

test("cleaner aborts safely on discovery HTTP error or empty discovery response", async () => {
  const arr1 = ["third-party/maybe-installed"];
  const envErr = createMockEnv({
    disabledExtensions: arr1,
    discoverStatus: 500,
    discovered: [],
  });
  const cleanerErr = createDisabledExtensionsCleaner({ win: envErr.win, doc: envErr.doc });
  const r1 = await cleanerErr.clean();
  assert.equal(r1.ok, false);
  assert.equal(r1.cleaned, false);
  assert.deepEqual(arr1, ["third-party/maybe-installed"]);
  assert.equal(envErr.getSaveCalls(), 0);
  cleanerErr.destroy();

  const arr2 = ["third-party/maybe-installed"];
  const envEmpty = createMockEnv({
    disabledExtensions: arr2,
    discoverStatus: 200,
    discovered: [],
  });
  const cleanerEmpty = createDisabledExtensionsCleaner({ win: envEmpty.win, doc: envEmpty.doc });
  const r2 = await cleanerEmpty.clean();
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, "discovery_empty");
  assert.deepEqual(arr2, ["third-party/maybe-installed"]);
  assert.equal(envEmpty.getSaveCalls(), 0);
  cleanerEmpty.destroy();
});

test("autoCleanOnBoot runs once on APP_READY and destroy cancels pending timers and listeners", async () => {
  const arr = ["assets", "third-party/old-deleted"];
  const env = createMockEnv({
    disabledExtensions: arr,
    discovered: [{ type: "system", name: "assets" }],
    initialPref: { autoCleanOnBoot: true },
  });

  const cleaner = createDisabledExtensionsCleaner({ win: env.win, doc: env.doc });
  cleaner.boot();
  env.context.eventSource.emit("app_ready");

  await new Promise((resolve) => setTimeout(resolve, 1050));
  assert.deepEqual(arr, ["assets"]);
  assert.equal(env.getSaveCalls(), 1);

  cleaner.destroy();
  assert.equal(env.listeners.get("app_ready")?.size || 0, 0);
});

test("toggling autoCleanOnBoot ON in UI only performs read-only scan without silently deleting entries", async () => {
  const arr = ["assets", "third-party/should-be-reviewed-first"];
  const env = createMockEnv({
    disabledExtensions: arr,
    discovered: [{ type: "system", name: "assets" }],
  });

  const cleaner = createDisabledExtensionsCleaner({ win: env.win, doc: env.doc });
  cleaner.boot();
  cleaner.setPref("autoCleanOnBoot", true);

  await new Promise((resolve) => setTimeout(resolve, 60));
  const snap = cleaner.getUiSnapshot();
  assert.equal(snap.lastScan?.ok, true);
  assert.equal(snap.lastScan?.removableCount, 1);
  // 勾选只做只读扫描预览，原数组不该被偷偷改写
  assert.deepEqual(arr, ["assets", "third-party/should-be-reviewed-first"]);
  assert.equal(env.getSaveCalls(), 0);
  cleaner.destroy();
});
