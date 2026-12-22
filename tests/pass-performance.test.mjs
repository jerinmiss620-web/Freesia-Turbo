import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Worker } from "node:worker_threads";
import { listenerIndexForScan } from "../modules/turbo-suite.js";
import { analysisPass, analyzeSource, sourceCache } from "../modules/static-analysis.js";
import { createCharacterPreflightController, inspectRegexEntryRisk } from "../modules/character-card-preflight.js";
import { createBlackholeRadar } from "../modules/blackhole-radar.js";

test("listener attribution builds at most once per scan, including an empty tree", () => {
  let builds = 0;
  const build = () => (++builds, []);
  const read = listenerIndexForScan(build);
  assert.equal(builds, 0);
  for (let i = 0; i < 22; i++) assert.equal(read(), read());
  assert.equal(builds, 1);
  listenerIndexForScan(build)();
  assert.equal(builds, 2);
});

test("source cache limits both count and size and returns independent facts", () => {
  const cache = sourceCache(2, 5);
  const row = { tags: ["here"] };
  cache.put(["abc", true], row);
  row.tags.pop();
  cache.get(["abc", true]).tags.pop();
  assert.deepEqual(cache.get(["abc", true]).tags, ["here"]);
  assert.equal(cache.get(["abc", false]), undefined);
  cache.put(["b"], {});
  cache.get(["abc", true]);
  cache.put(["c"], {});
  assert.equal(cache.get(["b"]), undefined);
  cache.put(["long"], {});
  assert.equal(cache.get(["abc", true]), undefined);
  cache.put(["longer"], {});
  assert.equal(cache.get(["longer"]), undefined);
});

test("same-length edits, regex flags and renamed scopes do not leak cached results", () => {
  const rule = { scriptName: "first", markdownOnly: true, replaceString: "<iframe src='demo.ttf'></iframe>" };
  const first = inspectRegexEntryRisk(rule, "global");
  assert.ok(first.heavyHtml.broadHtml);
  first.tags.push("mutated");
  rule.scriptName = "renamed";
  const next = inspectRegexEntryRisk(rule, "character");
  assert.equal(next.name, "renamed");
  assert.equal(next.scope, "character");
  assert.ok(!next.tags.includes("mutated"));
  assert.ok(!inspectRegexEntryRisk({...rule, maxDepth: 0}).heavyHtml?.broadHtml);
  assert.ok(!inspectRegexEntryRisk({...rule, markdownOnly: false}).heavyHtml?.broadHtml);
  assert.equal(inspectRegexEntryRisk({...rule, disabled: true}).riskLevel, "none");
  assert.equal(inspectRegexEntryRisk({...rule, replaceString: "x".repeat(rule.replaceString.length)}).heavyHtml, null);
});

test("real module worker matches inline analysis and only processes large uncached inputs", async () => {
  let starts = 0, requests = 0, stops = 0;
  class ModuleWorker {
    constructor(url) {
      starts++;
      const entry = `import { parentPort } from "node:worker_threads";
        globalThis.self = {postMessage: data => parentPort.postMessage(data)};
        await import(${JSON.stringify(url.href)});
        parentPort.on("message", data => self.onmessage({data}));`;
      this.thread = new Worker(new URL("data:text/javascript," + encodeURIComponent(entry)));
      this.thread.on("message", data => this.onmessage({data}));
      this.thread.on("error", error => this.onerror(error));
    }
    postMessage(key) { requests++; this.thread.postMessage(key); }
    terminate() { stops++; this.thread.terminate(); }
  }
  const pass = analysisPass({ Worker: ModuleWorker });
  const text = "/*" + "x".repeat(66000) + "*/ setInterval(() => refresh(), 1000);";
  try {
    await pass.read("small");
    assert.equal(starts, 0);
    const facts = await pass.read(text);
    assert.deepEqual(facts, analyzeSource(text, true, false));
    facts.intervalAnalysis.declaredTotal = 99;
    assert.equal((await pass.read(text)).intervalAnalysis.declaredTotal, 1);
    await pass.read(text, false);
    await pass.read(text, true, true);
    const changed = await pass.read(text.replace("setInterval", "notInterval"));
    assert.equal(changed.intervalAnalysis.declaredTotal, 0);
    assert.equal(requests, 4);
  } finally {
    pass.close();
  }
  assert.equal(starts, 1);
  assert.equal(stops, 1);
});

test("host module loading failures fall back once per pass", async () => {
  let attempts = 0, closed = 0;
  const pass = analysisPass({ Worker: class {
    postMessage() { attempts++; this.onerror({}); }
    terminate() { closed++; }
  }});
  const source = "/*blocked" + "x".repeat(66000) + "*/";
  try {
    for (const text of [source, source + ";"]) {
      assert.deepEqual(await pass.read(text), analyzeSource(text, true, false));
    }
  } finally { pass.close(); }
  assert.equal(attempts, 1);
  assert.equal(closed, 1);
});

test("changing chat or unloading aborts manual card preflight even with automatic warnings off", async () => {
  let closed = 0;
  const content = "/*cancel" + "x".repeat(66000) + "*/";
  const ctx = { characterId: 0, eventSource: new EventEmitter(),
    characters: [{name: "A", data: {extensions: {tavern_helper: {scripts: [{content}]}}}}] };
  const win = { SillyTavern: {getContext: () => ctx}, Worker: class {
    postMessage() {}
    terminate() { closed++; }
  }};
  const ctrl = createCharacterPreflightController({ win, doc: {} });
  ctrl.boot();
  const first = ctrl.scanCurrentCharacterAsync();
  ctx.eventSource.emit("chat_id_changed");
  assert.equal(await first, null);
  const second = ctrl.scanCurrentCharacterAsync();
  ctrl.destroy();
  assert.equal(await second, null);
  assert.equal(closed, 2);
  assert.equal(ctrl.getUiSnapshot().lastReport, null);
});

test("Radar recomputes live names, execution state and source identity on a cache hit", async () => {
  const radar = createBlackholeRadar();
  const script = { name: "before", enabled: true, content: "setInterval(()=>refresh(),1200)" };
  const options = { scriptTrees: [script], verifiedAssessmentsOverride: [] };
  const [first] = (await radar.scanBlackholes(options)).allScriptReports;
  first.intervalAnalysis.declaredTotal = 999;
  script.name = "renamed";
  const [next] = (await radar.scanBlackholes(options)).allScriptReports;
  assert.equal(next.name, "renamed");
  assert.equal(next.intervalAnalysis.declaredTotal, 1);
  script.enabled = false;
  const [last] = (await radar.scanBlackholes(options)).allScriptReports;
  assert.equal(last.executionState.hostEnabled, false);
  assert.equal(last.sourceSha256, first.sourceSha256);
});
