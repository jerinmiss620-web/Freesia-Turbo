import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createInternalAnalyzers } from "../modules/internal-analyzers.js";

function environment() {
  const frames = new Map();
  let seq = 0;
  class IDBRequest { get onsuccess() { return this.handler; } set onsuccess(fn) { this.handler = fn; } }
  class IDBObjectStore { get() { return new IDBRequest(); } }
  class LocalForage { getItem() { return Promise.resolve("ok"); } }
  class HTMLImageElement { decode() { return Promise.resolve(); } }
  class Element { getBoundingClientRect() { return { width: 10 }; } querySelectorAll() { return []; } }
  const win = { performance: { now: () => 100, timeOrigin: 0 }, JSON: { parse: JSON.parse },
    IDBRequest, IDBObjectStore, HTMLImageElement, Element,
    localforage: new LocalForage(), getComputedStyle: () => ({ display: "block" }),
    requestAnimationFrame: fn => (frames.set(++seq, fn), seq),
    cancelAnimationFrame: id => frames.delete(id),
  };
  const doc = new EventTarget();
  const analyzer = createInternalAnalyzers({ win, doc, evidenceUrl: String, evidenceStack: () => [], evidenceTarget: () => "" });
  const targets = [
    [win.JSON, "parse"], [win.IDBRequest.prototype, "onsuccess"], [win.IDBObjectStore.prototype, "get"],
    [LocalForage.prototype, "getItem"], [win.HTMLImageElement.prototype, "decode"],
    [win.Element.prototype, "getBoundingClientRect"], [win.Element.prototype, "querySelectorAll"], [win, "getComputedStyle"],
  ];
  const baseline = targets.map(([object, key]) => Object.getOwnPropertyDescriptor(object, key));
  function unchanged() {
    targets.forEach(([object, key], i) => assert.deepEqual(Object.getOwnPropertyDescriptor(object, key), baseline[i], key));
    assert.equal(analyzer.getActiveHookCount(), 0);
  }
  return { win, analyzer, frames, unchanged };
}

test("native deep attribution preserves hot host APIs, direct virtualizer spans and honest availability", async () => {
  const { win, analyzer, frames, unchanged } = environment();
  analyzer.beginSession(100, true);
  unchanged();
  assert.equal(analyzer.getSessionStatsSnapshot().intrusive, false);
  assert.equal(analyzer.getCurrentForcedLayoutMs(), null);
  // Model the observed 70k selectors and 7k style reads; native functions stay identical.
  const el = new win.Element();
  for (let i = 0; i < 71000; i++) el.querySelectorAll(".mes");
  for (let i = 0; i < 7000; i++) win.getComputedStyle(el);
  assert.equal(await win.localforage.getItem("x"), "ok");
  assert.deepEqual(win.JSON.parse('{"ok":true}'), {ok:true});
  analyzer.vProf.recordStage("applyWindow", 110, 123, "native");
  const report = analyzer.finalizeSession({ t0:100,tEvent:130,tRaf1:140,tPaint:150,tEnd:160,preEmitMs:20,
    forensicEvidence:{longTasks:[],longFrames:[],fetches:[]},paintProbe:{},chatChangedListeners:[],chatLoadedListeners:[],rawEvents:[],resourceEntries:[] });
  assert.equal(report.chatLoad.mode, "deep-native");
  assert.equal(report.chatLoad.indexedDB.status, "disabled-safety");
  assert.equal(report.chatLoad.localForage.status, "disabled-safety");
  assert.equal(report.browserRender.forcedReflow.synchronousProbeStatus, "disabled-safety");
  assert.equal(report.virtualizer.active, true);
  assert.equal(report.virtualizer.stages.applyWindow.totalMs, 13);
  assert.equal(frames.size, 0);
  unchanged();
  // Repeated rounds, including switching back to standard, never wrap the APIs.
  for (const deep of [true, false, true]) {
    analyzer.beginSession(170, deep);
    unchanged();
    analyzer.discardSession();
    unchanged();
    assert.equal(frames.size, 0);
  }
});

test("production suite has no global DOM hook installer and starts native deep evidence", () => {
  const suite = readFileSync(new URL("../modules/turbo-suite.js", import.meta.url), "utf8");
  assert.doesNotMatch(suite, /function installDeepHooks\(|installDeepHooks\(\)/);
  assert.match(suite, /analyzers\.beginSession\(at, forensic\.deep\);/);
  assert.match(suite, /mode:p\.deep\?"deep-native":"standard"/);
});
