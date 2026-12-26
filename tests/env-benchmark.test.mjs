import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  classifyCssEffectValue,
  isHeavyBoxShadowValue,
  scanHostThemeCompositorCost,
  createIdleHeatProbe,
} from "../modules/idle-heat-probe.js";
import {
  computeEnvBenchmarkScore,
  createEnvBenchmark,
  formatEnvBenchmarkMarkdown,
  hasActiveChatContext,
} from "../modules/env-benchmark.js";

test("classifyCssEffectValue and isHeavyBoxShadowValue exclude disabled and zero-effect neutral values", () => {
  assert.equal(classifyCssEffectValue("none"), "disabled");
  assert.equal(classifyCssEffectValue("initial"), "disabled");
  assert.equal(classifyCssEffectValue("blur(0px)"), "neutral");
  assert.equal(classifyCssEffectValue("blur(0) brightness(100%) opacity(1)"), "neutral");
  assert.equal(classifyCssEffectValue("blur(12px)"), "effect");
  assert.equal(classifyCssEffectValue("var(--blur-amt)"), "unresolved");

  assert.equal(isHeavyBoxShadowValue("none"), false);
  assert.equal(isHeavyBoxShadowValue("0 0 0 1px rgba(255, 255, 255, 0.12), inset 0 0 0 1px rgba(0, 0, 0, 0.2)"), false);
  assert.equal(isHeavyBoxShadowValue("0 40px 100px rgba(0, 0, 0, 0.95)"), true);
});

test("scanHostThemeCompositorCost catches ::before pseudo-element theme blur while ignoring disabled/neutral rules", () => {
  const mesTextChild = { nodeType: 1, nodeName: "DIV", closest: (s) => (s === ".mes_text" ? {} : null) };
  const sendForm = {
    nodeType: 1,
    nodeName: "FORM",
    id: "send_form",
    className: "",
    closest: () => null,
    getBoundingClientRect: () => ({ width: 390, height: 80 }),
    querySelectorAll: () => [],
  };
  const topBar = {
    nodeType: 1,
    nodeName: "DIV",
    id: "top-bar",
    className: "",
    closest: () => null,
    getBoundingClientRect: () => ({ width: 390, height: 48 }),
    querySelectorAll: () => [],
  };
  const win = {
    getComputedStyle(el, pseudo) {
      if (el === sendForm && pseudo === "::before") {
        return {
          content: '""',
          display: "block",
          visibility: "visible",
          opacity: "1",
          backdropFilter: "blur(18px)",
          filter: "none",
          boxShadow: "0 24px 60px rgba(0,0,0,0.8)",
        };
      }
      if (el === topBar && !pseudo) {
        return {
          display: "flex",
          visibility: "visible",
          opacity: "1",
          backdropFilter: "blur(0px)",
          filter: "brightness(1)",
          boxShadow: "none",
        };
      }
      return { content: "none", display: "block", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" };
    },
  };
  const doc = {
    body: { nodeType: 1, nodeName: "BODY", closest: () => null, getBoundingClientRect: () => ({ width: 390, height: 844 }) },
    styleSheets: [
      {
        ownerNode: { id: "custom-style" },
        cssRules: [
          { style: { backdropFilter: "none", filter: "blur(0px)", boxShadow: "none" } },
          { style: { backdropFilter: "blur(18px)", filter: "", boxShadow: "" } },
        ],
      },
    ],
    querySelector: (sel) => (sel === "#send_form" ? sendForm : sel === "#top-bar" ? topBar : null),
    querySelectorAll: () => [mesTextChild],
  };

  const res = scanHostThemeCompositorCost(win, doc, 390 * 844);
  assert.equal(res.backdropCount, 1);
  assert.equal(res.heavyShadowCount, 1);
  assert.equal(res.filterBlurCount, 0);
  assert.equal(res.styleAudit.disabledOrNeutralDecls, 3);
  assert.equal(res.styleAudit.activeEffectDecls, 1);
  assert.equal(res.styleAudit.customCssActiveDecls, 1);
  assert.equal(res.samples[0].target, "form#send_form::before");
});

test("computeEnvBenchmarkScore isolates pure-GPU outer theme scroll drops from clean card and ignores disabled declarations", () => {
  const scored = computeEnvBenchmarkScore({
    staticAudit: {
      charName: "测试轻卡",
      floorCount: 12,
      ttHost: true,
      renderSettings: { managed: true, helper: true, streaming: false, load: 10 },
      guardPrefs: { reduceCardEffects: true, freezeCardAnimations: true },
      buckets: {
        card: { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0 },
        theme: {
          backdropCount: 5,
          backdropViewportRatio: 0.65,
          heavyShadowCount: 8,
          filterBlurCount: 3,
          activeAreas: ["form#send_form", "div.mes"],
          styleAudit: { activeEffectDecls: 9, disabledOrNeutralDecls: 2, customCssActiveDecls: 4 },
        },
      },
      regexStats: { enabledTotal: 2, redosCount: 0 },
    },
    idleReport: {
      durationMs: 5000,
      frames: { avgFps: 59.8, totalFrames: 300, slowFrames: 3, jankFrames: 0, freezeFrames: 0, maxGapMs: 24 },
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      animations: { peakCssInfinite: 0, peakWaapiInfinite: 0 },
      domMutations: { totalRecords: 4, chatRecords: 0, frameRecords: 0, hostOverlayRecords: 4 },
      framesGrowth: { maxDeltaPx: 0 },
      media: { peakPlayingAudio: 0, peakPlayingVideo: 0 },
    },
    scrollResult: {
      status: "ok",
      durationMs: 8000,
      avgFps: 41.2,
      totalFrames: 330,
      slowFrames: 42,
      jankFrames: 18,
      freezeFrames: 2,
      maxGapMs: 145,
      scrollEvents: 64,
      scrollDomMutations: 0,
      scrollIframeLoads: 0,
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      loafScripts: [],
    },
    switchResult: { status: "skipped" },
  });

  assert.ok(scored.totalScore < 75);
  assert.equal(scored.partial, true);
  assert.equal(scored.dimensions.find((d) => d.key === "idle").score, 25);
  assert.equal(scored.dimensions.find((d) => d.key === "switch").status, "skipped");
  assert.ok(scored.attribution.card.some((n) => n.includes("干净")));
  assert.ok(scored.attribution.theme.some((n) => n.includes("外层 UI 主题的毛玻璃/大阴影")));

  // If theme effects are disabled/none, burden must stay full 20/20!
  const cleanScored = computeEnvBenchmarkScore({
    staticAudit: {
      charName: "清爽卡",
      floorCount: 10,
      ttHost: true,
      renderSettings: { managed: true, helper: true, streaming: false, load: 10 },
      buckets: {
        card: { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0 },
        theme: {
          backdropCount: 0,
          backdropViewportRatio: 0,
          heavyShadowCount: 0,
          filterBlurCount: 0,
          styleAudit: { activeEffectDecls: 0, disabledOrNeutralDecls: 12, customCssActiveDecls: 0 },
        },
      },
      regexStats: { enabledTotal: 2, redosCount: 0 },
    },
    idleReport: {
      durationMs: 5000,
      frames: { avgFps: 60, totalFrames: 300, slowFrames: 0, jankFrames: 0, freezeFrames: 0, maxGapMs: 17 },
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      animations: { peakCssInfinite: 0, peakWaapiInfinite: 0 },
      domMutations: { totalRecords: 0, chatRecords: 0, frameRecords: 0, hostOverlayRecords: 0 },
      framesGrowth: { maxDeltaPx: 0 },
      media: { peakPlayingAudio: 0, peakPlayingVideo: 0 },
    },
    scrollResult: {
      status: "ok",
      durationMs: 8000,
      avgFps: 59.5,
      totalFrames: 476,
      slowFrames: 4,
      jankFrames: 0,
      freezeFrames: 0,
      maxGapMs: 24,
      scrollEvents: 50,
      scrollDomMutations: 0,
      scrollIframeLoads: 0,
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      loafScripts: [],
    },
    switchResult: { status: "ok", kind: "chat", durationMs: 320, maxGapMs: 42, longTasks: { count: 0 } },
  });
  assert.equal(cleanScored.totalScore, 100);
  assert.equal(cleanScored.grade, "S");
  assert.ok(cleanScored.attribution.theme.some((n) => n.includes("已自动剔除 12 条主动关闭")));

  // Mega 1800-floor chat switching in ~2.2s should score >=20/25 (not penalized like a 10-floor chat)
  const megaSwitchScored = computeEnvBenchmarkScore({
    staticAudit: {
      floorCount: 1800,
      buckets: {
        card: { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0 },
        theme: {
          backdropCount: 0,
          backdropViewportRatio: 0,
          heavyShadowCount: 0,
          filterBlurCount: 0,
          styleAudit: { activeEffectDecls: 0, disabledOrNeutralDecls: 10, customCssActiveDecls: 0 },
        },
      },
      regexStats: { redosCount: 0 },
      renderSettings: { helper: true, streaming: false, managed: true },
    },
    idleReport: {
      durationMs: 5000,
      frames: { avgFps: 115, totalFrames: 575, slowFrames: 0, jankFrames: 0, freezeFrames: 0, maxGapMs: 16 },
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      animations: { peakCssInfinite: 0, peakWaapiInfinite: 0 },
      domMutations: { totalRecords: 0, chatRecords: 0, frameRecords: 0, hostOverlayRecords: 0 },
      framesGrowth: { maxDeltaPx: 0 },
      media: { peakPlayingAudio: 0, peakPlayingVideo: 0 },
    },
    scrollResult: {
      status: "ok",
      durationMs: 8000,
      avgFps: 118,
      totalFrames: 944,
      slowFrames: 0,
      jankFrames: 0,
      freezeFrames: 0,
      maxGapMs: 20,
      scrollEvents: 100,
      scrollDomMutations: 0,
      scrollIframeLoads: 0,
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      loafScripts: [],
    },
    switchResult: {
      status: "ok",
      kind: "chat",
      targetFloors: 1800,
      durationMs: 2270,
      maxGapMs: 1301,
      longTasks: { count: 1 },
    },
  });
  const megaSwitchDim = megaSwitchScored.dimensions.find((d) => d.key === "switch");
  assert.ok(megaSwitchDim.score >= 22, `1800-floor 2.27s switch should score >=22/25, got ${megaSwitchDim.score}`);
  assert.ok(megaSwitchScored.totalScore >= 90, `1800-floor fast switch total score should reach S, got ${megaSwitchScored.totalScore}`);
  assert.ok(megaSwitchScored.attribution.scripts.some((s) => s.includes("表现优秀") && s.includes("1800")));
});

test("createEnvBenchmark executes full 4-stage pipeline, supports skipStep, and tracks previousScore delta", async () => {
  const callbacks = new Map();
  let nextId = 1;
  let clockMs = 100;
  const eventSource = new EventEmitter();
  const scrollListeners = new Map();
  const storage = new Map();

  const chatEl = {
    nodeType: 1,
    id: "chat",
    addEventListener(ev, fn) {
      if (!scrollListeners.has(ev)) scrollListeners.set(ev, new Set());
      scrollListeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) { scrollListeners.get(ev)?.delete(fn); },
  };
  const win = {
    innerWidth: 390,
    innerHeight: 844,
    performance: { now: () => (clockMs += 16) },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    requestAnimationFrame: (cb) => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => callbacks.delete(id),
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" }),
    document: {
      documentElement: { nodeType: 1, children: [] },
      head: { nodeType: 1 },
      body: { nodeType: 1, children: [] },
      styleSheets: [],
      getElementById: (id) => (id === "chat" ? chatEl : null),
      getAnimations: () => [],
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    },
  };
  const ctx = {
    characterId: null,
    chat: [],
    characters: { 0: { name: "环境测试卡", data: {} } },
    eventSource,
    event_types: { CHAT_CHANGED: "chat_id_changed" },
  };

  assert.equal(hasActiveChatContext(ctx), false);
  assert.equal(hasActiveChatContext({ characterId: "", groupId: "", chatId: "", chat: [] }), false);
  assert.equal(hasActiveChatContext({ characterId: 0, chatId: undefined, chat: [] }), false);
  const idleHeatProbe = createIdleHeatProbe({ win, context: () => ctx });
  const bench = createEnvBenchmark({
    win,
    context: () => ctx,
    idleHeatProbe,
    scrollDurationSec: 2,
    switchTimeoutSec: 5,
  });

  // Should refuse to start on Welcome Screen when requireInChat=true
  const blocked = await bench.start({ includeSwitch: true, requireInChat: true });
  assert.equal(blocked?.blockedReason, "not_in_chat");

  // Enter an active chat
  ctx.characterId = 0;
  ctx.chat = [{}];
  assert.equal(hasActiveChatContext(ctx), true);

  const p = bench.start({ includeSwitch: true });
  // Advance idle step immediately
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "idle");
  bench.skipStep();

  // Gate 1: await_scroll -> confirmStep() enters scroll
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "await_scroll");
  assert.equal(bench.confirmStep(), true);

  // In scroll step, pump rAF frames & trigger scroll events, then skip early
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "scroll");
  for (let i = 0; i < 15; i++) {
    for (const [id, fn] of Array.from(callbacks.entries())) {
      callbacks.delete(id);
      fn(200 + i * 16);
    }
  }
  for (const fn of scrollListeners.get("scroll") || []) fn();
  bench.skipStep();

  // Gate 2: await_switch -> confirmStep() enters switch
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "await_switch");
  assert.equal(bench.confirmStep(), true);

  const pumpAllRafs = (ts) => {
    for (const [id, fn] of Array.from(callbacks.entries())) {
      callbacks.delete(id);
      fn(ts);
    }
  };

  // In switch step: close chat (rAF1 -> rAF2) + open target chat (rAF1 -> rAF2) forms a roundtrip
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "switch");
  // Even if characterId wasn't cleared yet, empty evChatId must classify as close and NOT finish early
  eventSource.emit("chat_id_changed", "");
  clockMs += 140;
  pumpAllRafs(clockMs); // rAF1 for close
  clockMs += 90;
  pumpAllRafs(clockMs); // rAF2 for close -> total close > 200ms (proving no 48ms truncation!)
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "switch");

  // Entering target chat finishes roundtrip measurement after two rAFs
  ctx.characterId = 0;
  ctx.chat = [{}];
  eventSource.emit("chat_id_changed", "next_chat.jsonl");
  clockMs += 180;
  pumpAllRafs(clockMs); // rAF1 for open
  clockMs += 150;
  pumpAllRafs(clockMs); // rAF2 for open

  const rep = await p;
  assert.ok(rep);
  assert.equal(rep.scrollResult.status, "ok");
  assert.equal(rep.switchResult.status, "ok");
  assert.equal(rep.switchResult.kind, "roundtrip");
  assert.ok(rep.switchResult.closeDurationMs >= 200, `expected closeDurationMs >= 200, got ${rep.switchResult.closeDurationMs}`);
  assert.ok(rep.switchResult.openDurationMs >= 300, `expected openDurationMs >= 300, got ${rep.switchResult.openDurationMs}`);
  assert.equal(rep.switchResult.durationMs, rep.switchResult.closeDurationMs + rep.switchResult.openDurationMs);
  assert.ok(rep.score.totalScore >= 85);
  const md = formatEnvBenchmarkMarkdown(rep, { version: "1.4.70" });
  assert.match(md, /Freesia Turbo 运行环境流畅度跑分报告/);
  assert.match(md, /开关回合/);
  assert.match(md, /三桶视觉负载对照/);

  // 181-floor roundtrip (~1985ms = 604ms close + 1381ms open) scores cleanly in 150~599 tier
  const rt181 = computeEnvBenchmarkScore({
    staticAudit: {
      floorCount: 181,
      buckets: {
        card: { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0 },
        theme: { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0, styleAudit: { disabledOrNeutralDecls: 0 } },
      },
      regexStats: { redosCount: 0 },
      renderSettings: { helper: true, streaming: false, managed: true },
    },
    idleReport: {
      durationMs: 5000,
      frames: { avgFps: 59.8, totalFrames: 299, slowFrames: 0, jankFrames: 0, freezeFrames: 0, maxGapMs: 20 },
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      animations: { peakCssInfinite: 0, peakWaapiInfinite: 0 },
      domMutations: { totalRecords: 0, chatRecords: 0, frameRecords: 0, hostOverlayRecords: 0 },
      framesGrowth: { maxDeltaPx: 0 },
      media: { peakPlayingAudio: 0, peakPlayingVideo: 0 },
    },
    scrollResult: {
      status: "ok",
      durationMs: 8000,
      avgFps: 59.5,
      totalFrames: 476,
      slowFrames: 0,
      jankFrames: 0,
      freezeFrames: 0,
      maxGapMs: 22,
      scrollEvents: 50,
      scrollDomMutations: 0,
      scrollIframeLoads: 0,
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      loafScripts: [],
    },
    switchResult: {
      status: "ok",
      kind: "roundtrip",
      targetFloors: 181,
      closeDurationMs: 604,
      openDurationMs: 1381,
      durationMs: 1985,
      maxGapMs: 248,
      longTasks: { count: 0 },
    },
  });
  assert.equal(rt181.dimensions.find((d) => d.key === "switch").score, 21);
  assert.ok(rt181.totalScore >= 90);

  // Second run without switch records previousScore delta
  const p2 = bench.start({ includeSwitch: false });
  await new Promise((r) => setTimeout(r, 20));
  bench.skipStep();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "await_scroll");
  bench.skipStep();
  const rep2 = await p2;
  assert.equal(rep2.previousScore, rep.score.totalScore);
  assert.equal(rep2.scrollResult.status, "skipped");
  assert.equal(rep2.switchResult.status, "skipped");

  bench.destroy();
  idleHeatProbe.destroy();
});

test("createEnvBenchmark supports reverse open->close roundtrip and panel-switch (persona -> character card)", async () => {
  const callbacks = new Map();
  let nextId = 1;
  let clockMs = 100;
  const eventSource = new EventEmitter();
  const storage = new Map();
  const mutObservers = [];

  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      contains: (c) => set.has(c),
      add: (c) => set.add(c),
      remove: (c) => set.delete(c),
    };
  };
  const personaDrawer = {
    nodeType: 1,
    id: "PersonaManagement",
    classList: makeClassList(["closedDrawer"]),
    style: { display: "none" },
    getBoundingClientRect: () => ({
      width: personaDrawer.classList.contains("openDrawer") ? 360 : 0,
      height: personaDrawer.classList.contains("openDrawer") ? 600 : 0,
    }),
  };
  const charBlock = {
    nodeType: 1,
    id: "rm_print_characters_block",
    classList: makeClassList([]),
    style: { display: "none" },
    getBoundingClientRect: () => ({
      width: charBlock.style.display === "block" ? 360 : 0,
      height: charBlock.style.display === "block" ? 600 : 0,
    }),
  };
  const topSettingsHolder = { nodeType: 1, id: "top-settings-holder" };

  const win = {
    innerWidth: 390,
    innerHeight: 844,
    performance: { now: () => (clockMs += 10) },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    requestAnimationFrame: (cb) => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => callbacks.delete(id),
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    MutationObserver: class {
      constructor(cb) { this.cb = cb; mutObservers.push(this); }
      observe(target) { this.target = target; }
      disconnect() {}
    },
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: (el) => {
      if (el === personaDrawer) {
        const open = personaDrawer.classList.contains("openDrawer");
        return { display: open ? "block" : "none", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" };
      }
      if (el === charBlock) {
        const open = charBlock.style.display === "block";
        return { display: open ? "block" : "none", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" };
      }
      return { display: "block", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" };
    },
    document: {
      documentElement: { nodeType: 1, children: [] },
      head: { nodeType: 1 },
      body: { nodeType: 1, children: [] },
      styleSheets: [],
      getElementById: (id) => {
        if (id === "PersonaManagement") return personaDrawer;
        if (id === "rm_print_characters_block") return charBlock;
        if (id === "top-settings-holder") return topSettingsHolder;
        return null;
      },
      getAnimations: () => [],
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    },
  };

  const ctx = {
    characterId: 0,
    chat: [{}],
    characters: { 0: { name: "虞清晖", data: {} } },
    eventSource,
    event_types: { CHAT_CHANGED: "chat_id_changed" },
  };
  const idleHeatProbe = createIdleHeatProbe({ win, context: () => ctx });
  const bench = createEnvBenchmark({
    win,
    context: () => ctx,
    idleHeatProbe,
    scrollDurationSec: 2,
    switchTimeoutSec: 5,
    panelTimeoutSec: 5,
  });

  const pumpAllRafs = (ts) => {
    for (const [id, fn] of Array.from(callbacks.entries())) {
      callbacks.delete(id);
      fn(ts);
    }
  };

  const p = bench.start({ includeSwitch: true, includePanel: true });
  await new Promise((r) => setTimeout(r, 20));
  bench.skipStep(); // skip idle
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "await_scroll");
  bench.skipStep(); // skip scroll

  // Simulate user closing chat BEFORE pressing 测开关回合
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "await_switch");
  ctx.characterId = undefined;
  ctx.chat = [];
  assert.equal(bench.confirmStep(), true);

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "switch");
  // Step 1: open chat
  ctx.characterId = 0;
  ctx.chat = [{}];
  eventSource.emit("chat_id_changed", "yu_chat.jsonl");
  clockMs += 150;
  pumpAllRafs(clockMs);
  clockMs += 120;
  pumpAllRafs(clockMs);
  // Still in switch waiting for close!
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "switch");

  // Step 2: close chat -> completes reverse open->close roundtrip
  ctx.characterId = undefined;
  ctx.chat = [];
  eventSource.emit("chat_id_changed", "");
  clockMs += 90;
  pumpAllRafs(clockMs);
  clockMs += 60;
  pumpAllRafs(clockMs);

  // Gate 3: await_panel -> confirmStep() enters panel phase
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "await_panel");
  assert.equal(bench.confirmStep(), true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "panel");

  // Panel Step 1: open User Persona management drawer
  personaDrawer.classList.remove("closedDrawer");
  personaDrawer.classList.add("openDrawer");
  personaDrawer.style.display = "block";
  for (const mo of mutObservers) if (mo.target === personaDrawer) mo.cb([]);
  clockMs += 110;
  pumpAllRafs(clockMs);
  clockMs += 80;
  pumpAllRafs(clockMs);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "panel");

  // Panel Step 2: switch to Character Card management drawer
  personaDrawer.classList.remove("openDrawer");
  personaDrawer.classList.add("closedDrawer");
  personaDrawer.style.display = "none";
  charBlock.style.display = "block";
  for (const mo of mutObservers) if (mo.target === charBlock) mo.cb([]);
  clockMs += 130;
  pumpAllRafs(clockMs);
  clockMs += 90;
  pumpAllRafs(clockMs);

  const rep = await p;
  assert.ok(rep);
  assert.equal(rep.switchResult.status, "ok");
  assert.equal(rep.switchResult.kind, "roundtrip");
  assert.ok(rep.switchResult.openDurationMs >= 250);
  assert.ok(rep.switchResult.closeDurationMs >= 140);
  assert.equal(rep.panelResult.status, "ok");
  assert.equal(rep.panelResult.kind, "panel-switch");
  assert.ok(rep.panelResult.personaOpenMs >= 180);
  assert.ok(rep.panelResult.charSwitchMs >= 200);
  assert.equal(rep.panelResult.durationMs, rep.panelResult.personaOpenMs + rep.panelResult.charSwitchMs);

  const switchDim = rep.score.dimensions.find((d) => d.key === "switch");
  const panelDim = rep.score.dimensions.find((d) => d.key === "panel");
  assert.equal(switchDim.label, "切聊开关回合");
  assert.equal(panelDim.label, "面板切换响应");
  assert.equal(panelDim.max, 20);
  assert.ok(panelDim.score >= 17);

  const md = formatEnvBenchmarkMarkdown(rep, { version: "1.4.74" });
  assert.doesNotMatch(md, /切聊\/面板响应/);
  assert.match(md, /切聊开关回合 \(开关回合/);
  assert.match(md, /面板切换响应 \(人设 → 角色卡\)/);

  bench.destroy();
  idleHeatProbe.destroy();
});

test("createEnvBenchmark handles in-chat 3-step panel switch (persona -> character profile -> character list) and virtualizer-aware scroll attribution", async () => {
  const callbacks = new Map();
  let nextId = 1;
  let clockMs = 100;
  const eventSource = new EventEmitter();
  const storage = new Map();
  const mutObservers = [];

  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      contains: (c) => set.has(c),
      add: (c) => set.add(c),
      remove: (c) => set.delete(c),
    };
  };
  const personaDrawer = {
    nodeType: 1,
    id: "PersonaManagement",
    classList: makeClassList(["closedDrawer"]),
    style: { display: "none" },
  };
  const charProfileBlock = {
    nodeType: 1,
    id: "rm_ch_create_block",
    classList: makeClassList([]),
    style: { display: "none" },
  };
  const charListBlock = {
    nodeType: 1,
    id: "rm_print_characters_block",
    classList: makeClassList([]),
    style: { display: "none" },
  };

  const win = {
    innerWidth: 390,
    innerHeight: 844,
    performance: { now: () => (clockMs += 10) },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    requestAnimationFrame: (cb) => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => callbacks.delete(id),
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    MutationObserver: class {
      constructor(cb) { this.cb = cb; mutObservers.push(this); }
      observe(target) { this.target = target; }
      disconnect() {}
    },
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: (el) => {
      if (el === personaDrawer) {
        const open = personaDrawer.classList.contains("openDrawer");
        return { display: open ? "block" : "none", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" };
      }
      if (el === charProfileBlock) {
        const open = charProfileBlock.style.display === "block";
        return { display: open ? "block" : "none", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" };
      }
      if (el === charListBlock) {
        const open = charListBlock.style.display === "block";
        return { display: open ? "block" : "none", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" };
      }
      return { display: "block", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" };
    },
    document: {
      documentElement: { nodeType: 1, children: [] },
      head: { nodeType: 1 },
      body: { nodeType: 1, children: [] },
      styleSheets: [],
      getElementById: (id) => {
        if (id === "PersonaManagement") return personaDrawer;
        if (id === "rm_ch_create_block") return charProfileBlock;
        if (id === "rm_print_characters_block") return charListBlock;
        return null;
      },
      getAnimations: () => [],
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    },
  };

  const ctx = {
    characterId: 0,
    chat: [{}],
    characters: { 0: { name: "虞清晖", data: {} } },
    eventSource,
    event_types: { CHAT_CHANGED: "chat_id_changed" },
  };
  const idleHeatProbe = createIdleHeatProbe({ win, context: () => ctx });
  const bench = createEnvBenchmark({
    win,
    context: () => ctx,
    idleHeatProbe,
    getTurboVList: () => ({ active: true, reason: "TT 原生虚拟化已关，加速侠接管对照中" }),
    scrollDurationSec: 2,
    switchTimeoutSec: 5,
    panelTimeoutSec: 5,
  });

  const pumpAllRafs = (ts) => {
    for (const [id, fn] of Array.from(callbacks.entries())) {
      callbacks.delete(id);
      fn(ts);
    }
  };

  const p = bench.start({ includeSwitch: false, includePanel: true });
  await new Promise((r) => setTimeout(r, 20));
  bench.skipStep(); // skip idle
  await new Promise((r) => setTimeout(r, 20));
  bench.skipStep(); // skip scroll

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "await_panel");
  assert.equal(bench.confirmStep(), true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "panel");

  // 1) Open User Persona panel
  personaDrawer.classList.remove("closedDrawer");
  personaDrawer.classList.add("openDrawer");
  personaDrawer.style.display = "block";
  for (const mo of mutObservers) if (mo.target === personaDrawer) mo.cb([]);
  clockMs += 50;
  pumpAllRafs(clockMs);
  clockMs += 40;
  pumpAllRafs(clockMs);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "panel");

  // 2) Inside chat -> clicking character drawer opens profile (#rm_ch_create_block) first, NOT list!
  personaDrawer.classList.remove("openDrawer");
  personaDrawer.classList.add("closedDrawer");
  personaDrawer.style.display = "none";
  charProfileBlock.style.display = "block";
  for (const mo of mutObservers) if (mo.target === charProfileBlock) mo.cb([]);
  clockMs += 70;
  pumpAllRafs(clockMs);
  clockMs += 50;
  pumpAllRafs(clockMs);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bench.getState().stage, "panel");
  assert.match(bench.getState().hintText, /已进资料页.*返回角色卡列表/);

  // 3) Click back arrow -> character list (#rm_print_characters_block) opens and finishes measurement!
  charProfileBlock.style.display = "none";
  charListBlock.style.display = "block";
  for (const mo of mutObservers) if (mo.target === charListBlock) mo.cb([]);
  clockMs += 90;
  pumpAllRafs(clockMs);
  clockMs += 60;
  pumpAllRafs(clockMs);

  const rep = await p;
  assert.ok(rep);
  assert.equal(rep.panelResult.status, "ok");
  assert.ok(rep.panelResult.personaOpenMs >= 80);
  assert.ok(rep.panelResult.charProfileMs >= 100);
  assert.ok(rep.panelResult.charListMs >= 130);
  assert.equal(rep.panelResult.charSwitchMs, rep.panelResult.charProfileMs + rep.panelResult.charListMs);
  assert.equal(rep.panelResult.durationMs, rep.panelResult.personaOpenMs + rep.panelResult.charSwitchMs);

  const md = formatEnvBenchmarkMarkdown(rep, { version: "1.4.76" });
  assert.match(md, /虚拟化=加速侠vEngine/);
  assert.match(md, /资料页 \d+ms \+ 角色卡列表 \d+ms/);

  // When virtualization is active and iframeLoads=0, 43 scroll DOM mutations must NOT emit "确认开启 DOM 虚拟化"
  const virtScrollScored = computeEnvBenchmarkScore({
    staticAudit: {
      floorCount: 181,
      renderSettings: { managed: true, helper: true, streaming: false },
      turboVList: { active: false },
      buckets: {
        card: { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0 },
        theme: { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0, styleAudit: { disabledOrNeutralDecls: 0 } },
      },
      regexStats: { redosCount: 0 },
    },
    scrollResult: {
      status: "ok",
      durationMs: 8000,
      avgFps: 57.2,
      totalFrames: 458,
      slowFrames: 12,
      jankFrames: 2,
      freezeFrames: 2,
      maxGapMs: 175,
      scrollEvents: 1316,
      scrollDomMutations: 43,
      scrollIframeLoads: 0,
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      loafScripts: [],
    },
  });
  assert.ok(!virtScrollScored.attribution.scripts.some((s) => s.includes("确认开启 DOM 虚拟化")));
  assert.ok(virtScrollScored.attribution.scripts.some((s) => s.includes("动态换窗挂载 43 次")));

  bench.destroy();
  idleHeatProbe.destroy();
});

test("computeEnvBenchmarkScore calibrates 30Hz iPhone pacing fairly while still catching 60Hz drops", () => {
  const ios30Hz = computeEnvBenchmarkScore({
    staticAudit: {
      floorCount: 65,
      renderSettings: { managed: true, helper: true, streaming: false },
      buckets: {
        card: { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0 },
        theme: { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0, styleAudit: { disabledOrNeutralDecls: 25 } },
      },
      regexStats: { redosCount: 0 },
    },
    idleReport: {
      durationMs: 5000,
      frames: { avgFps: 29.9, totalFrames: 150, slowFrames: 1, jankFrames: 0, freezeFrames: 0, maxGapMs: 42, budgetMs: 33.3, nominalHz: 30 },
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      animations: { peakCssInfinite: 0, peakWaapiInfinite: 0 },
      domMutations: { totalRecords: 0, chatRecords: 0, frameRecords: 0, hostOverlayRecords: 0 },
      framesGrowth: { maxDeltaPx: 0 },
      media: { peakPlayingAudio: 0, peakPlayingVideo: 0 },
    },
    scrollResult: {
      status: "ok",
      durationMs: 8000,
      avgFps: 29.7,
      totalFrames: 238,
      slowFrames: 4,
      jankFrames: 0,
      freezeFrames: 0,
      maxGapMs: 71,
      budgetMs: 33.3,
      nominalHz: 30,
      scrollEvents: 776,
      scrollDomMutations: 0,
      scrollIframeLoads: 0,
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      loafScripts: [],
    },
  });
  assert.equal(ios30Hz.dimensions.find((d) => d.key === "idle").score, 25);
  assert.equal(ios30Hz.dimensions.find((d) => d.key === "scroll").score, 30);
  assert.equal(ios30Hz.totalScore, 100);

  const lagging60Hz = computeEnvBenchmarkScore({
    staticAudit: {
      floorCount: 65,
      renderSettings: { managed: true, helper: true, streaming: false },
      buckets: {
        card: { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0 },
        theme: { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0, styleAudit: { disabledOrNeutralDecls: 0 } },
      },
      regexStats: { redosCount: 0 },
    },
    idleReport: {
      durationMs: 5000,
      frames: { avgFps: 59.8, totalFrames: 299, slowFrames: 0, jankFrames: 0, freezeFrames: 0, maxGapMs: 20, budgetMs: 16.7, nominalHz: 60 },
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      animations: { peakCssInfinite: 0, peakWaapiInfinite: 0 },
      domMutations: { totalRecords: 0, chatRecords: 0, frameRecords: 0, hostOverlayRecords: 0 },
      framesGrowth: { maxDeltaPx: 0 },
      media: { peakPlayingAudio: 0, peakPlayingVideo: 0 },
    },
    scrollResult: {
      status: "ok",
      durationMs: 8000,
      avgFps: 29.7,
      totalFrames: 238,
      slowFrames: 200,
      jankFrames: 12,
      freezeFrames: 0,
      maxGapMs: 71,
      budgetMs: 16.7,
      nominalHz: 60,
      scrollEvents: 776,
      scrollDomMutations: 0,
      scrollIframeLoads: 0,
      longTasks: { count: 0, tbtMs: 0, maxDurationMs: 0 },
      loafScripts: [],
    },
  });
  assert.ok(lagging60Hz.dimensions.find((d) => d.key === "scroll").score <= 12);
});
