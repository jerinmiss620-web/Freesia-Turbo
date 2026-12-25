import test from "node:test";
import assert from "node:assert/strict";
import { createBlackholeRadar } from "../modules/blackhole-radar.js";
import { analyzeMutationObservers, verifyHotPathEvidence } from "../modules/blackhole-risk-classifier.js";
import {
  formatSingleScriptBlackholeMarkdown,
  formatSingleRegexBlackholeMarkdown,
  formatSingleTrippedRegexMarkdown,
} from "../modules/turbo-suite.js";

const hiddenMultiEntryFixture = [
  ";(() => { function render() { checkbox(); } function checkbox() { return true; } })();",
  ";(() => {",
  "const host = window.parent;",
  "const doc = host.document;",
  "const listId = \"completion_prompt_manager_list\";",
  "let list = null, observer = null, frame = 0, stopped = false, sorting = false;",
  "let runs = [];",
  "const headers = new Set();",
  "function relevant(record) {",
  "  const target = record.target;",
  "  if (target === list || target.id === listId) return true;",
  "  if (record.type === \"attributes\") return Boolean(list?.contains(target));",
  "  for (const node of [...record.addedNodes, ...record.removedNodes]) {",
  "    if (node.nodeType !== 1) continue;",
  "    if (node.id === listId || node.querySelector?.(\"#\" + listId)) return true;",
  "  }",
  "  return false;",
  "}",
  "function schedule() { if (!frame) frame = host.requestAnimationFrame(render); }",
  "function clearView() { for (const header of headers) header.remove(); headers.clear(); }",
  "function addHeader(group) { const header = doc.createElement(\"li\"); function toggle() { save(); } header.addEventListener(\"click\", toggle); header.addEventListener(\"dblclick\", () => save()); eventOn(\"CHAT_CHANGED\", () => save()); group.items[0].row.before(header); headers.add(header); }",
  "function save() { return JSON.stringify(runs); }",
  "function readItems() { return [...list.children].filter(row => row.matches(\"li[data-pm-identifier]\")); }",
  "function buildGroups(items) { return items.map(item => ({ items: [item] })); }",
  "function paint() { for (const group of runs) for (const item of group.items) item.row.classList.toggle(\"hidden\", false); }",
  "function render() {",
  "  frame = 0;",
  "  if (stopped || sorting) return;",
  "  observer?.disconnect();",
  "  try {",
  "    clearView();",
  "    list = doc.getElementById(listId);",
  "    if (!list) return;",
  "    runs = buildGroups(readItems());",
  "    for (const group of runs) addHeader(group);",
  "    paint();",
  "  } finally { if (!stopped) observe(); }",
  "}",
  "function observe() { observer.observe(doc.documentElement, { subtree: true, childList: true, attributes: true }); }",
  "function mount() { observer = new host.MutationObserver(records => { if (records.some(relevant)) schedule(); }); observe(); }",
  "function cleanup() { stopped = true; observer?.disconnect(); }",
  "const c = context();",
  "const es = c.eventSource;",
  "const events = c.eventTypes || c.event_types;",
  "es.on(events.CHAT_CHANGED, onChat);",
  "es.on(events.OAI_PRESET_CHANGED_AFTER, onPreset);",
  "window.addEventListener(\"CHAT_CHANGED\", onChat);",
  "function onChat() { syncBinding(); }",
  "function onPreset() { syncBinding(); }",
  "function syncBinding() { captureConfig(); applyLive(); }",
  "function captureConfig() { return JSON.stringify(context().settings || {}); }",
  "function applyLive() { return true; }",
  "const importHost = host.Function(\"url\", \"return import(url)\");",
  ";(async () => { await importHost(\"/scripts/openai.js\"); })();",
  ";(() => { if (doc.body) mount(); })();",
  ";(async () => { cleanup(); })();",
  "})();",
].join("\n");

test("indirect callbacks reveal the full-page Observer work chain", () => {
  const result = analyzeMutationObservers(hiddenMultiEntryFixture);
  assert.equal(result.declaredCount, 1);
  assert.equal(result.observeCallCount, 1);
  assert.equal(result.instances[0].scope, "full_page_subtree");
  assert.equal(result.instances[0].callbackCost.hasGlobalMutationRecordFilter, true);
  assert.equal(result.instances[0].scheduling.hasBatching, true);
  assert.ok(result.instances[0].calledNames.includes("relevant"));
  assert.ok(result.instances[0].calledNames.includes("render"));
  assert.ok(result.instances[0].calledNames.includes("clearView"));
  assert.ok(result.instances[0].calledNames.includes("addHeader"));
  assert.equal(result.instances[0].calledNames.includes("toggle"), false);
  assert.equal(result.instances[0].calledNames.includes("checkbox"), false);
  assert.equal(result.instances[0].calledNames.includes("save"), false);
  assert.equal(result.instances[0].riskLevel, "medium");
  assert.equal(result.overallRisk, "medium");
});

test("inline function callbacks on immediate array methods are traced", () => {
  const source = [
    "let observer;",
    "function processRecord(record) { return normalizeRecord(record); }",
    "function normalizeRecord(record) { return record.target; }",
    "observer = new MutationObserver(function(records) {",
    "  records.forEach(function(record) { processRecord(record); });",
    "});",
    "observer.observe(document.documentElement, { subtree: true, childList: true });",
  ].join("\n");
  const result = analyzeMutationObservers(source);
  assert.ok(result.instances[0].calledNames.includes("processRecord"));
  assert.ok(result.instances[0].calledNames.includes("normalizeRecord"));
});

test("nested length loops in a global Observer callback are high risk", () => {
  const source = [
    "let observer;",
    "function relevant(record) { return record.target.id === \"target\"; }",
    "function schedule() { requestAnimationFrame(render); }",
    "function render() { buildGroups(items); }",
    "function buildGroups(items) { for (let i = 0; i < items.length; i++) { for (let j = i + 1; j < items.length; j++) { if (items[i] === items[j]) return true; } } }",
    "observer = new MutationObserver(records => { if (records.some(relevant)) schedule(); });",
    "observer.observe(document.documentElement, { subtree: true, childList: true });",
  ].join("\n");
  const result = analyzeMutationObservers(source);
  assert.equal(result.instances[0].callbackCost.hasNestedLengthLoops, true);
  assert.equal(result.instances[0].riskLevel, "high");
});

test("event-source aliases and aliased event constants are traced", () => {
  const source = [
    "const { CHAT_CHANGED: chatChangedEvent } = context().eventTypes;",
    "const es = context().eventSource;",
    "es.on(chatChangedEvent, handleChat);",
    "function handleChat() { refreshPreset(); }",
    "function refreshPreset() { return true; }",
  ].join("\n");
  const result = verifyHotPathEvidence(source);
  assert.equal(result.listensChatChanged, true);
  assert.equal(result.eventSubscriptionCount, 1);
  assert.ok(result.subscriptions[0].calledNames.includes("refreshPreset"));
});

test("radar reports multi-IIFE and dynamic Function behavior without a name-specific rule", async () => {
  const radar = createBlackholeRadar();
  const report = await radar.scanBlackholes({
    scriptTrees: [{ id: "fixture-1", name: "Synthetic multi-entry fixture", enabled: true, content: hiddenMultiEntryFixture }],
    verifiedAssessmentsOverride: [],
  });
  const script = report.allScriptReports[0];
  assert.equal(report.totalScriptsScanned, 1);
  assert.equal(report.sourceCoverageMode, "explicit");
  assert.equal(report.sourceCoverageComplete, false);
  assert.ok(script.bundleInfo.iifeCount >= 2);
  assert.equal(script.executionState.isCompositeScript, true);
  assert.equal(script.eventSubscriptionCount, 3);
  assert.equal(script.performanceRisk.level, "medium");
  assert.ok(script.performanceRisk.facts.some((x) => x.includes("回调链") && x.includes("render")));
  assert.ok(script.securityRisk.tags.includes("动态 Function 代码执行"));
  assert.ok(report.activeLightNotices.some((x) => x.name === script.name));
  assert.ok(report.compatibilityAndSecurityRisks.some((x) => x.name === script.name));
  assert.ok(report.unknownOrPendingVerification.some((x) => x.name === script.name));
});

test("parenthesized callback expressions are not mistaken for invoked IIFEs", async () => {
  const radar = createBlackholeRadar();
  const source = [
    "const firstHandler = (() => { return true; });",
    "const secondHandler = (async () => { return true; });",
    "const thirdHandler = (function () { return true; });",
  ].join("\n");
  const report = await radar.scanBlackholes({
    scriptTrees: [{ id: "callbacks-only", name: "Callbacks only", enabled: true, content: source }],
    verifiedAssessmentsOverride: [],
  });
  assert.equal(report.allScriptReports[0].bundleInfo.iifeCount, 0);
  assert.equal(report.allScriptReports[0].executionState.isCompositeScript, false);
});

test("enabled scripts with no current risk hit remain visible", async () => {
  const radar = createBlackholeRadar();
  const report = await radar.scanBlackholes({
    scriptTrees: [{ id: "clean-1", name: "Plain script", enabled: true, content: "function init() { return true; }" }],
    verifiedAssessmentsOverride: [],
  });
  assert.equal(report.totalScriptsScanned, 1);
  assert.equal(report.unflaggedScripts.length, 1);
  assert.equal(report.unflaggedScripts[0].name, "Plain script");
  assert.equal(report.allScriptReports.length, 1);
});

test("sync callback index tolerates an unavailable script-tree API", () => {
  const previousContext = Object.getOwnPropertyDescriptor(globalThis, "SillyTavern");
  const previousTrees = Object.getOwnPropertyDescriptor(globalThis, "getScriptTrees");
  const previousHelper = Object.getOwnPropertyDescriptor(globalThis, "TavernHelper");
  try {
    globalThis.SillyTavern = {
      getContext: () => ({
        chatCompletionSettings: {
          extensions: {
            tavern_helper: {
              scripts: [{ id: "preset-callback", name: "Preset callback", enabled: true, content: "function refreshPreset() { return true; }" }],
            },
          },
        },
        extensionSettings: { tavern_helper: { scripts: [] } },
      }),
    };
    delete globalThis.getScriptTrees;
    delete globalThis.TavernHelper;
    const index = createBlackholeRadar().buildSyncScriptSearchIndex();
    assert.equal(index.length, 1);
    assert.equal(index[0].name, "Preset callback");
  } finally {
    if (previousContext) Object.defineProperty(globalThis, "SillyTavern", previousContext);
    else delete globalThis.SillyTavern;
    if (previousTrees) Object.defineProperty(globalThis, "getScriptTrees", previousTrees);
    else delete globalThis.getScriptTrees;
    if (previousHelper) Object.defineProperty(globalThis, "TavernHelper", previousHelper);
    else delete globalThis.TavernHelper;
  }
});

test("same-name folders without IDs keep distinct child scripts", async () => {
  const previousContext = Object.getOwnPropertyDescriptor(globalThis, "SillyTavern");
  const previousTrees = Object.getOwnPropertyDescriptor(globalThis, "getScriptTrees");
  try {
    globalThis.SillyTavern = {
      getContext: () => ({
        extensionSettings: { tavern_helper: { scripts: [] } },
        chatCompletionSettings: { extensions: { tavern_helper: { scripts: [] } } },
      }),
    };
    globalThis.getScriptTrees = ({ type }) => type === "global"
      ? [
          { type: "folder", name: "重复名称", scripts: [{ name: "First", content: "function first() {}" }] },
          { type: "folder", name: "重复名称", scripts: [{ name: "Second", content: "function second() {}" }] },
        ]
      : [];
    const report = await createBlackholeRadar().scanBlackholes({ verifiedAssessmentsOverride: [] });
    assert.equal(report.totalScriptsScanned, 2);
    assert.deepEqual(report.allScriptReports.map((x) => x.name).sort(), ["First", "Second"]);
  } finally {
    if (previousContext) Object.defineProperty(globalThis, "SillyTavern", previousContext);
    else delete globalThis.SillyTavern;
    if (previousTrees) Object.defineProperty(globalThis, "getScriptTrees", previousTrees);
    else delete globalThis.getScriptTrees;
  }
});

test("script-tree coverage reads global, preset, and character sources and reports partial failures", async () => {
  const previousContext = Object.getOwnPropertyDescriptor(globalThis, "SillyTavern");
  const previousTrees = Object.getOwnPropertyDescriptor(globalThis, "getScriptTrees");
  try {
    globalThis.SillyTavern = {
      getContext: () => ({
        chatCompletionSettings: { extensions: { tavern_helper: { scripts: [{ id: "preset-1", name: "Preset", enabled: true, content: "" }] } } },
        extensionSettings: { tavern_helper: { scripts: [{ id: "global-1", name: "Global", enabled: true, content: "" }] } },
      }),
    };
    globalThis.getScriptTrees = ({ type }) => {
      if (type === "global") return [{ id: "global-1", name: "Global API", enabled: true, content: "" }];
      if (type === "preset") return [{ id: "preset-1", name: "Preset API", enabled: true, content: "" }];
      if (type === "character") return [{ id: "character-1", name: "Character", enabled: true, content: "" }];
      return [];
    };
    const radar = createBlackholeRadar();
    const callbackIndex = radar.buildSyncScriptSearchIndex();
    assert.equal(callbackIndex.some((x) => x.name === "Character"), false);
    const complete = await radar.scanBlackholes({ verifiedAssessmentsOverride: [] });
    assert.equal(complete.sourceCoverageComplete, true);
    assert.equal(complete.totalScriptsScanned, 3);
    assert.equal(complete.sourceDuplicateCount, 2);
    assert.ok(complete.sourceDiagnostics.some((x) => x.source === "当前角色脚本树" && x.status === "read" && x.scriptCount === 1));

    globalThis.getScriptTrees = ({ type }) => {
      if (type === "preset") throw new Error("fixture preset read failure");
      return [];
    };
    const partial = await radar.scanBlackholes({ verifiedAssessmentsOverride: [] });
    assert.equal(partial.sourceCoverageComplete, false);
    assert.ok(partial.sourceDiagnostics.some((x) => x.source === "当前预设脚本树" && x.status === "error"));
  } finally {
    if (previousContext) Object.defineProperty(globalThis, "SillyTavern", previousContext);
    else delete globalThis.SillyTavern;
    if (previousTrees) Object.defineProperty(globalThis, "getScriptTrees", previousTrees);
    else delete globalThis.getScriptTrees;
  }
});

test("static scenes and dynamic source boundaries are explicit, not runtime proof", async () => {
 const radar=createBlackholeRadar();
 const report=await radar.scanBlackholes({scriptTrees:[{type:"folder",name:"Folder",scripts:[{id:"scene",name:"Scene",enabled:true,content:hiddenMultiEntryFixture}]}],verifiedAssessmentsOverride:[]});
 assert.equal(report.sourceDiagnostics[0].count,1);
 assert.equal(report.sourceDiagnostics[0].scriptCount,1);
 const entry=report.allScriptReports[0];
 assert.ok(entry.staticRiskScenes.includes("切换聊天"));
 assert.ok(entry.staticRiskScenes.includes("预设操作"));
 assert.equal(entry.dynamicSourceClues,true);
 assert.equal(entry.moRuntimeActiveCount,"unknown");
});

test("short 1-2 char minified call chains and for-of event loops are traced", () => {
  const source = [
    "function se(e) { const w = document.createTreeWalker(e, 4, null); return w.nextNode(); }",
    "function pe() { for (const m of document.querySelectorAll('#chat .mes[mesid]')) { se(m); } }",
    "function ce() { setTimeout(() => { pe(); }, 180); }",
    "const H = new MutationObserver(() => { ce(); });",
    "H.observe(document.getElementById('chat'), { childList: true, subtree: true });",
    "for (const ev of ['CHARACTER_MESSAGE_RENDERED', 'MESSAGE_UPDATED']) bindEv(events[ev], () => ce());",
  ].join("\n");
  const mo = analyzeMutationObservers(source);
  assert.ok(mo.instances[0].calledNames.includes("ce"));
  assert.ok(mo.instances[0].calledNames.includes("pe"));
  assert.ok(mo.instances[0].calledNames.includes("se"));
  assert.equal(mo.instances[0].callbackCost.costLevel, "heavy");
  const hot = verifyHotPathEvidence(source);
  assert.equal(hot.listensHotMessageEvents, true);
  assert.ok(hot.subscriptions.some((s) => s.calledNames.includes("se")));
});

test("continuous self-rescheduling rAF loops are detected while bounded tweens are ignored", async () => {
  const radar = createBlackholeRadar();
  const continuousSrc = [
    "let active = true;",
    "function animateLoop(now) {",
    "  if (!active) return;",
    "  requestAnimationFrame(animateLoop);",
    "  if (document.hidden) return;",
    "  node.setAttribute('data-angle', String(now));",
    "}",
    "requestAnimationFrame(animateLoop);",
  ].join("\n");
  const boundedSrc = [
    "function tween() {",
    "  let t = 0;",
    "  function step() { t += 0.1; if (t < 1) requestAnimationFrame(step); }",
    "  requestAnimationFrame(step);",
    "}",
  ].join("\n");
  const rep = await radar.scanBlackholes({
    scriptTrees: [
      { id: "raf-loop", name: "Continuous rAF", enabled: true, content: continuousSrc },
      { id: "raf-tween", name: "Bounded tween", enabled: true, content: boundedSrc },
    ],
    verifiedAssessmentsOverride: [],
  });
  const loopRep = rep.allScriptReports.find((x) => x.id === "raf-loop");
  const tweenRep = rep.allScriptReports.find((x) => x.id === "raf-tween");
  assert.equal(loopRep.rafAnalysis.highImpactCount, 1);
  assert.equal(loopRep.performanceRisk.level, "medium");
  assert.equal(tweenRep.rafAnalysis.loopCount, 0);
  assert.equal(tweenRep.performanceRisk.level, "none");
});

test("one-shot mount interval waits and adapter subscribe declarations are not over-counted", async () => {
  const radar = createBlackholeRadar();
  const source = [
    "class Adapter {",
    "  subscribe(callback) {",
    "    for (const name of ['CHAT_CHANGED', 'PRESET_CHANGED']) {",
    "      const ev = this.types[name];",
    "      if (ev) this.es.on(ev, callback);",
    "    }",
    "  }",
    "}",
    "class Manager {",
    "  mount() {",
    "    const waitId = setInterval(() => {",
    "      if (document.querySelectorAll('#extensionsMenu').length > 0) { clearInterval(waitId); }",
    "    }, 200);",
    "    this.adapter.subscribe(() => this.refresh());",
    "  }",
    "  refresh() { if (!this.visible) return; }",
    "}",
  ].join("\n");
  const rep = await radar.scanBlackholes({
    scriptTrees: [{ id: "clean-adapter", name: "Adapter Script", enabled: true, content: source }],
    verifiedAssessmentsOverride: [],
  });
  const item = rep.allScriptReports[0];
  assert.equal(item.intervalAnalysis.declaredTotal, 0);
  assert.equal(item.bundleInfo.chatChangedHooks, 1);
  assert.equal(item.performanceRisk.level, "none");
});

test("single script and single regex Blackhole Radar Markdown formatters export standalone details", async () => {
  const radar = createBlackholeRadar();
  const rep = await radar.scanBlackholes({
    scriptTrees: [
      {
        id: "demo-heavy",
        name: "自定义小手机",
        enabled: true,
        content: "const mo = new MutationObserver(() => { document.querySelectorAll('*'); }); mo.observe(document.body, { childList: true, subtree: true });",
      },
    ],
    verifiedAssessmentsOverride: [],
  });
  const s = rep.allScriptReports[0];
  const scriptMd = formatSingleScriptBlackholeMarkdown(s, { version: "1.4.18", radarVersion: rep.radarVersion });
  assert.match(scriptMd, /Freesia Turbo 单项脚本黑洞报告/);
  assert.match(scriptMd, /自定义小手机/);
  assert.match(scriptMd, /Observer=1/);

  const rxMd = formatSingleRegexBlackholeMarkdown(
    {
      scope: "全局正则",
      name: "bgm卡片",
      riskLevel: "high",
      findLength: 42,
      replaceLength: 20480,
      runOnEdit: true,
      tags: ["adjacent_wildcards", "backdrop-filter"],
      reasons: ["多段非锚定通配"],
      redos: { kind: "adjacent_wildcards", reason: "3处通配" },
      heavyHtml: { moCount: 1, backdropCount: 4, rafLoopCount: 1, intervalCount: 0, externalFontUrls: [] },
    },
    { version: "1.4.18", radarVersion: "2.0.0" }
  );
  assert.match(rxMd, /Freesia Turbo 单条正则检测报告/);
  assert.match(rxMd, /全局正则 → bgm卡片/);
  assert.match(rxMd, /rAF循环 1/);

  const tripMd = formatSingleTrippedRegexMarkdown(
    { label: "必开-状态栏", reason: "高危回溯熔断", trips: 3, isMarkedMandatory: true, detail: "Worker timeout 150ms" },
    { version: "1.4.18" }
  );
  assert.match(tripMd, /Freesia Turbo 单条熔断正则报告/);
  assert.match(tripMd, /必开-状态栏/);
  assert.match(tripMd, /拦截 3 次/);
});

test("scanBlackholes resolves async character script trees and falls back to character card tavern_helper scripts when API unavailable", async () => {
  const previousContext = Object.getOwnPropertyDescriptor(globalThis, "SillyTavern");
  const previousTrees = Object.getOwnPropertyDescriptor(globalThis, "getScriptTrees");
  try {
    globalThis.SillyTavern = {
      getContext: () => ({
        characterId: 0,
        characters: {
          0: {
            name: "测试重卡",
            data: {
              extensions: {
                tavern_helper: {
                  scripts: [
                    {
                      id: "char-front",
                      name: "家族-前端",
                      enabled: true,
                      content: "setInterval(() => { document.getElementById('chat'); }, 800);",
                    },
                  ],
                },
              },
            },
          },
        },
        extensionSettings: { tavern_helper: { scripts: [] } },
        chatCompletionSettings: { extensions: { tavern_helper: { scripts: [] } } },
      }),
    };

    // 1) API unavailable -> falls back to direct character tavern_helper scripts read
    delete globalThis.getScriptTrees;
    const radar = createBlackholeRadar();
    const fallbackRep = await radar.scanBlackholes({ verifiedAssessmentsOverride: [] });
    assert.ok(fallbackRep.allScriptReports.some((s) => s.name === "家族-前端"));
    assert.ok(fallbackRep.sourceDiagnostics.some((x) => x.source === "当前角色脚本树" && x.status === "read"));

    // 2) Async getScriptTrees -> awaits Promise properly
    globalThis.getScriptTrees = ({ type }) => {
      if (type === "character") {
        return Promise.resolve([{ id: "async-char", name: "异步角色脚本", enabled: true, content: "function x(){}" }]);
      }
      return Promise.resolve([]);
    };
    const asyncRep = await radar.scanBlackholes({ verifiedAssessmentsOverride: [] });
    assert.ok(asyncRep.allScriptReports.some((s) => s.name === "异步角色脚本"));
    assert.equal(asyncRep.sourceCoverageComplete, true);
  } finally {
    if (previousContext) Object.defineProperty(globalThis, "SillyTavern", previousContext);
    else delete globalThis.SillyTavern;
    if (previousTrees) Object.defineProperty(globalThis, "getScriptTrees", previousTrees);
    else delete globalThis.getScriptTrees;
  }
});
