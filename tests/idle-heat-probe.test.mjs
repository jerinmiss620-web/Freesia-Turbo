import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeProbeDurationSec,
  createIdleHeatProbe,
  formatIdleHeatMarkdown,
} from "../modules/idle-heat-probe.js";

test("normalizeProbeDurationSec constrains durations to 5, 10, or 20 seconds", () => {
  assert.equal(normalizeProbeDurationSec(5), 5);
  assert.equal(normalizeProbeDurationSec(10), 10);
  assert.equal(normalizeProbeDurationSec(20), 20);
  assert.equal(normalizeProbeDurationSec(15), 10);
  assert.equal(normalizeProbeDurationSec("invalid"), 10);
});

test("idleHeatProbe captures WAAPI infinite loops, backdrop-filter area, idle DOM churn, and excludes Freesia UI", async () => {
  const callbacks = new Map();
  let nextId = 1;
  let clockMs = 100;
  let perfObsCb = null;
  const mutObservers = [];

  const selfPanel = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    id: "freesia-turbo-01-panel",
    className: "",
    closest: (sel) => (sel === "#freesia-turbo-01-panel" ? selfPanel : null),
  };
  const selfPillChild = {
    nodeType: 1,
    nodeName: "SPAN",
    tagName: "SPAN",
    id: "",
    className: "lt-pill-count",
    closest: (sel) => (sel === "#freesia-turbo-01-min-pill" ? { id: "freesia-turbo-01-min-pill" } : null),
  };
  const cardOverlay = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    id: "ns-drawer",
    className: "",
    children: [],
    closest: () => null,
    getBoundingClientRect: () => ({ width: 390, height: 844 }),
    querySelectorAll: () => [],
  };
  const iframeTarget = {
    nodeType: 1,
    nodeName: "I",
    tagName: "I",
    id: "",
    className: "bob-icon",
    closest: () => null,
  };
  const cardFrame = {
    nodeType: 1,
    nodeName: "IFRAME",
    tagName: "IFRAME",
    id: "",
    getAttribute: (k) => (k === "title" ? "状态栏" : null),
    closest: () => ({ getAttribute: () => "2" }),
    getBoundingClientRect: () => ({ width: 360, height: 500 }),
    style: { height: "500px" },
    contentWindow: {
      getComputedStyle: () => ({
        display: "block",
        visibility: "visible",
        opacity: "1",
        backdropFilter: "none",
        filter: "none",
        boxShadow: "none",
      }),
    },
    contentDocument: {
      documentElement: { nodeType: 1, nodeName: "HTML" },
      body: { nodeType: 1, nodeName: "BODY" },
      getAnimations: () => [
        {
          animationName: "bob",
          playState: "running",
          effect: { target: iframeTarget, getTiming: () => ({ iterations: Infinity }) },
        },
      ],
      querySelectorAll: (sel) => (sel === "*" ? [iframeTarget] : []),
    },
  };
  const chatEl = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    id: "chat",
    contains: (n) => n === cardFrame,
  };
  const hostBody = {
    nodeType: 1,
    nodeName: "BODY",
    children: [selfPanel, cardOverlay, chatEl],
  };

  const selfIgnoredAnim = {
    animationName: "",
    playState: "running",
    effect: { target: selfPanel, getTiming: () => ({ iterations: Infinity }) },
  };
  const cardWaapiAnim = {
    animationName: "",
    playState: "running",
    effect: { target: cardOverlay, getTiming: () => ({ iterations: Infinity }) },
  };

  const win = {
    innerWidth: 390,
    innerHeight: 844,
    performance: { now: () => (clockMs += 16) },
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
    PerformanceObserver: class {
      constructor(cb) { perfObsCb = cb; }
      observe() {}
      disconnect() {}
    },
    MutationObserver: class {
      constructor(cb) {
        this.cb = cb;
        mutObservers.push(this);
      }
      observe(target) { this.target = target; }
      disconnect() {}
    },
    getComputedStyle: (el) => {
      if (el === cardOverlay) {
        return {
          display: "block",
          visibility: "visible",
          opacity: "1",
          backdropFilter: "blur(20px)",
          filter: "none",
          boxShadow: "none",
        };
      }
      return { display: "block", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" };
    },
    document: {
      documentElement: { nodeType: 1, nodeName: "HTML", children: [hostBody] },
      head: { nodeType: 1, nodeName: "HEAD" },
      body: hostBody,
      getElementById: (id) => (id === "chat" ? chatEl : null),
      getAnimations: () => [selfIgnoredAnim, cardWaapiAnim],
      querySelectorAll: (sel) => (sel === "#chat iframe" ? [cardFrame] : []),
    },
  };

  const ctx = {
    characterId: 0,
    chat: [{}, {}, {}],
    characters: {
      0: {
        name: "幸福的家",
        data: {
          extensions: {
            tavern_helper: {
              scripts: [{ name: "家族-前端", enabled: true, content: "setInterval(() => {}, 800); new MutationObserver(() => {});" }],
            },
          },
        },
      },
    },
  };

  const probe = createIdleHeatProbe({ win, context: () => ctx });
  const promise = probe.start({ durationSec: 5 });

  // Simulate rAF ticks, 2 long tasks, and idle DOM churn (plus an ignored Freesia-Turbo UI mutation)
  for (let i = 0; i < 4; i++) {
    for (const [id, fn] of Array.from(callbacks.entries())) {
      callbacks.delete(id);
      fn(100 + i * 60);
    }
  }
  perfObsCb?.({ getEntries: () => [{ duration: 92 }, { duration: 118 }] });

  const bodyObs = mutObservers.find((o) => o.target === hostBody);
  bodyObs?.cb([
    { target: selfPanel, addedNodes: [{}], removedNodes: [] }, // must be ignored
    { target: selfPillChild, addedNodes: [{}], removedNodes: [] }, // must be ignored
    { target: cardOverlay, addedNodes: [{}, {}], removedNodes: [] },
    { target: cardOverlay, addedNodes: [{}], removedNodes: [] },
  ]);

  // Simulate iframe 100vh stretch growth while idling
  cardFrame.getBoundingClientRect = () => ({ width: 360, height: 640 });
  cardFrame.style.height = "640px";

  assert.equal(probe.stop(), true);
  const report = await promise;

  assert.equal(report.cancelled, true);
  assert.equal(report.animations.peakCssInfinite, 1);
  assert.equal(report.animations.peakWaapiInfinite, 1);
  assert.equal(report.compositor.peakBackdropCount, 1);
  assert.equal(report.compositor.peakBackdropViewportRatio, 1);
  assert.equal(report.domMutations.totalRecords, 2);
  assert.equal(report.domMutations.hostOverlayRecords, 2);
  assert.equal(report.longTasks.count, 2);
  assert.equal(report.framesGrowth.maxDeltaPx, 140);
  assert.equal(report.verdict.level, "critical");
  assert.ok(report.verdict.recommendations.some((r) => r.key === "freezeCardAnimations"));
  assert.ok(report.verdict.recommendations.some((r) => r.key === "reduceCardEffects"));
  assert.ok(report.verdict.recommendations.some((r) => r.key === "stabilizeCardLayout"));

  const md = formatIdleHeatMarkdown(report, { version: "1.4.55" });
  assert.match(md, /Freesia Turbo 静置热负载实时取证报告/);
  assert.match(md, /WAAPI `.animate\(\)` \*\*1\*\* 个/);
  assert.match(md, /家族-前端/);
  probe.destroy();
});

test("idle-heat-probe detects open ShadowDOM audio, infinite animations, blur, and DOM mutations inside #chat", async () => {
  const callbacks = new Map();
  let nextId = 1;
  const mutObservers = [];
  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; mutObservers.push(this); }
    observe(target, opts) { this.target = target; this.opts = opts; }
    disconnect() {}
  }

  const glassEl = {
    nodeType: 1,
    tagName: "DIV",
    className: "glass",
    getBoundingClientRect: () => ({ width: 200, height: 150 }),
    getAnimations: () => [],
  };
  const shadowAudio = {
    nodeType: 1,
    nodeName: "AUDIO",
    tagName: "AUDIO",
    paused: false,
    ended: false,
    currentSrc: "https://771553.xyz/file/studio/lxAP2Il9v61mu9lm.mp3",
  };
  const shadowAnim = {
    playState: "running",
    animationName: "spin",
    effect: { target: glassEl, getTiming: () => ({ iterations: Infinity }) },
  };
  const openSr = {
    getAnimations: () => [shadowAnim],
    querySelectorAll: (sel) => {
      if (sel === "*") return [glassEl, shadowAudio];
      if (sel === "audio, video") return [shadowAudio];
      return [];
    },
  };
  const slotHost = {
    nodeType: 1,
    tagName: "DIV",
    className: "night-cover-slot",
    shadowRoot: openSr,
  };
  const mesText = {
    nodeType: 1,
    tagName: "DIV",
    className: "mes_text",
  };
  const chatEl = {
    nodeType: 1,
    tagName: "DIV",
    id: "chat",
    contains: (t) => t === chatEl || t === mesText || t === slotHost,
  };
  const hostBody = { nodeType: 1, nodeName: "BODY", id: "", children: [chatEl] };

  const win = {
    innerWidth: 390,
    innerHeight: 844,
    performance: { now: () => 5000 },
    MutationObserver: FakeMutationObserver,
    setInterval: () => 1,
    clearInterval() {},
    setTimeout: () => 1,
    clearTimeout() {},
    requestAnimationFrame: (fn) => {
      const id = nextId++;
      callbacks.set(id, fn);
      return id;
    },
    cancelAnimationFrame: (id) => callbacks.delete(id),
    getComputedStyle: (el) => {
      if (el === glassEl) {
        return {
          display: "block",
          visibility: "visible",
          opacity: "1",
          backdropFilter: "blur(8px)",
          filter: "none",
          boxShadow: "none",
        };
      }
      return { display: "block", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" };
    },
    document: {
      documentElement: { nodeType: 1, nodeName: "HTML", children: [hostBody] },
      head: { nodeType: 1, nodeName: "HEAD" },
      body: hostBody,
      getElementById: (id) => (id === "chat" ? chatEl : null),
      getAnimations: () => [],
      querySelectorAll: (sel) => {
        if (sel === "#chat .mes_text, #chat .mes_text *") return [mesText, slotHost];
        return [];
      },
    },
  };

  const probe = createIdleHeatProbe({ win, context: () => ({ characterId: 0, chat: [{}], characters: { 0: { name: "谈天序", data: {} } } }) });
  const promise = probe.start({ durationSec: 5 });

  const srObs = mutObservers.find((o) => o.target === openSr);
  assert.ok(srObs);
  srObs.cb([{ target: glassEl, addedNodes: [{}], removedNodes: [] }]);

  assert.equal(probe.stop(), true);
  const report = await promise;

  assert.equal(report.animations.peakCssInfinite, 1);
  assert.equal(report.media.peakPlayingAudio, 1);
  assert.equal(report.compositor.peakBackdropCount, 1);
  assert.equal(report.domMutations.chatRecords, 1);
  assert.ok(report.verdict.recommendations.some((r) => r.key === "blockCardAudio"));
  probe.destroy();
});

test("createIdleHeatProbe omits freezeCardAnimations recommendation when guard is already active and infinite anims are zero", async () => {
  const mutObservers = [];
  const win = {
    innerWidth: 390,
    innerHeight: 844,
    performance: { now: () => 100 },
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 2,
    clearTimeout: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    MutationObserver: class {
      constructor(cb) { this.cb = cb; mutObservers.push(this); }
      observe(target) { this.target = target; }
      disconnect() {}
    },
  };
  const iframeSpan = { nodeType: 1, nodeName: "SPAN", id: "world-desc-text", className: "" };
  const iframeDoc = {
    URL: "about:srcdoc",
    documentElement: {},
    getAnimations: () => [],
    querySelectorAll: () => [],
  };
  const iframeEl = {
    nodeType: 1,
    nodeName: "IFRAME",
    contentDocument: iframeDoc,
    contentWindow: win,
    getBoundingClientRect: () => ({ height: 300 }),
  };
  win.document = {
    getElementById: (id) => (id === "chat" ? { nodeType: 1, id: "chat" } : null),
    documentElement: { children: [] },
    body: { children: [] },
    getAnimations: () => [],
    querySelectorAll: (sel) => (sel === "#chat iframe" ? [iframeEl] : []),
  };

  const probe = createIdleHeatProbe({
    win,
    context: () => ({ characterId: 0, chat: [{}], characters: { 0: { name: "世事一场大梦", data: {} } } }),
    getGuardPrefs: () => ({ freezeCardAnimations: true, reduceCardEffects: true }),
  });
  const promise = probe.start({ durationSec: 5 });

  const iframeObs = mutObservers.find((o) => o.target === iframeDoc.documentElement);
  assert.ok(iframeObs);
  const muts = Array.from({ length: 30 }, () => ({ target: iframeSpan, addedNodes: [], removedNodes: [] }));
  iframeObs.cb(muts);

  assert.equal(probe.stop(), true);
  const report = await promise;
  assert.equal(report.domMutations.frameRecords, 30);
  assert.equal(report.verdict.recommendations.some((r) => r.key === "freezeCardAnimations"), false);
  assert.ok(report.verdict.findings.some((f) => f.includes("setInterval")));
  probe.destroy();
});

test("createIdleHeatProbe stays cool when 20s idle only sees <=1.5/s hostOverlay theme syncs and <5% mobile VSync jitter", async () => {
  const callbacks = new Map();
  let nextId = 1;
  const mutObservers = [];
  let fakeNow = 1000;
  const hostBody = { nodeType: 1, nodeName: "BODY", children: [] };
  const extSpan = { nodeType: 1, nodeName: "SPAN", id: "", className: "" };

  const win = {
    innerWidth: 390,
    innerHeight: 844,
    performance: { now: () => fakeNow },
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
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" }),
    document: {
      documentElement: { nodeType: 1, nodeName: "HTML", children: [hostBody] },
      head: { nodeType: 1, nodeName: "HEAD" },
      body: hostBody,
      getElementById: () => null,
      getAnimations: () => [],
      querySelectorAll: () => [],
    },
  };

  const probe = createIdleHeatProbe({ win, context: () => ({ characterId: 0, chat: [{}], characters: { 0: { name: "朴清野", data: {} } } }) });
  const promise = probe.start({ durationSec: 20 });

  // Simulate 1200 frames over 20s with 20 mild slow frames (1.67% < 5%) and 1 jank frame (65ms)
  let ts = 100;
  for (let i = 0; i < 1200; i++) {
    const gap = i === 500 ? 65 : (i % 60 === 0 ? 24 : 16.6);
    ts += gap;
    fakeNow += gap;
    for (const [id, fn] of Array.from(callbacks.entries())) {
      callbacks.delete(id);
      fn(ts);
    }
  }

  // Simulate 25 low-frequency hostOverlay theme/UI mutations over 20s (1.25/s), #chat 0, iframe 0
  const bodyObs = mutObservers.find((o) => o.target === hostBody);
  assert.ok(bodyObs);
  bodyObs.cb(Array.from({ length: 25 }, () => ({ target: extSpan, addedNodes: [], removedNodes: [] })));

  assert.equal(probe.stop(), true);
  const report = await promise;
  assert.equal(report.verdict.level, "cool");
  assert.match(report.verdict.label, /凉爽极低/);
  const md = formatIdleHeatMarkdown(report, { version: "1.4.68" });
  assert.match(md, /少量外层 UI 变动位置/);
  assert.doesNotMatch(md, /仍在狂改 DOM/);
  probe.destroy();
});

test("createIdleHeatProbe stays cool on 5s when hostOverlay only emits a one-time burst, and distinguishes sustained multi-second churn and warmupMs", async () => {
  const callbacks = new Map();
  let nextId = 1;
  const mutObservers = [];
  let fakeNow = 1000;
  const hostBody = { nodeType: 1, nodeName: "BODY", children: [] };
  const extSpan = { nodeType: 1, nodeName: "SPAN", id: "", className: "" };

  const win = {
    innerWidth: 390,
    innerHeight: 844,
    performance: { now: () => fakeNow },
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
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" }),
    document: {
      documentElement: { nodeType: 1, nodeName: "HTML", children: [hostBody] },
      head: { nodeType: 1, nodeName: "HEAD" },
      body: hostBody,
      getElementById: () => null,
      getAnimations: () => [],
      querySelectorAll: () => [],
    },
  };

  // 1) 5s run with warmupMs=400: initial minimize burst + 55ms minimize frame ignored; single-second 21-mutation burst still stays cool
  const probe = createIdleHeatProbe({ win, context: () => ({ characterId: 0, chat: [{}], characters: { 0: { name: "虞清晖", data: {} } } }) });
  const p1 = probe.start({ durationSec: 5, warmupMs: 400 });
  const bodyObs1 = mutObservers.at(-1);
  // During warmup (0..400ms): panel minimize transition burst & slow frame should be ignored
  fakeNow = 1150;
  bodyObs1.cb(Array.from({ length: 12 }, () => ({ target: extSpan, addedNodes: [], removedNodes: [] })));
  for (const [id, fn] of Array.from(callbacks.entries())) { callbacks.delete(id); fn(1050); }
  fakeNow = 1220;
  for (const [id, fn] of Array.from(callbacks.entries())) { callbacks.delete(id); fn(1220); } // 170ms gap inside warmup -> ignored

  // Post-warmup: 21 hostOverlay mutations in one single second -> still a burst, NOT sustained
  fakeNow = 1500;
  for (const [id, fn] of Array.from(callbacks.entries())) { callbacks.delete(id); fn(1500); }
  bodyObs1.cb(Array.from({ length: 21 }, () => ({ target: extSpan, addedNodes: [], removedNodes: [] })));
  for (let i = 1; i <= 290; i++) {
    fakeNow += 16.6;
    for (const [id, fn] of Array.from(callbacks.entries())) { callbacks.delete(id); fn(fakeNow); }
  }
  assert.equal(probe.stop(), true);
  const r1 = await p1;
  assert.equal(r1.domMutations.totalRecords, 21);
  assert.equal(r1.frames.jankFrames, 0);
  assert.equal(r1.verdict.level, "cool");
  assert.match(formatIdleHeatMarkdown(r1), /少量外层 UI 变动位置/);

  // 2) 5s run with sustained multi-second hostOverlay churn (>=4/s across 4 distinct seconds) still flags hot
  fakeNow = 10000;
  const p2 = probe.start({ durationSec: 5, warmupMs: 0 });
  const bodyObs2 = mutObservers.at(-1);
  for (let sec = 0; sec < 4; sec++) {
    fakeNow = 10200 + sec * 1000;
    bodyObs2.cb(Array.from({ length: 6 }, () => ({ target: extSpan, addedNodes: [], removedNodes: [] })));
  }
  fakeNow = 15000;
  assert.equal(probe.stop(), true);
  const r2 = await p2;
  assert.equal(r2.domMutations.totalRecords, 24);
  assert.equal(r2.domMutations.activeHostSeconds, 4);
  assert.equal(r2.verdict.level, "hot");
  assert.match(formatIdleHeatMarkdown(r2), /仍在狂改 DOM/);

  probe.destroy();
});




test("createIdleHeatProbe adapts frame thresholds for 30Hz iOS WKWebView pacing without false-flagging 33ms frames as hot", async () => {
  const callbacks = new Map();
  let nextId = 1;
  let fakeNow = 1000;
  const hostBody = { nodeType: 1, nodeName: "BODY", children: [] };

  const win = {
    innerWidth: 390,
    innerHeight: 763,
    performance: { now: () => fakeNow },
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
      observe() {}
      disconnect() {}
    },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", backdropFilter: "none", filter: "none", boxShadow: "none" }),
    document: {
      documentElement: { nodeType: 1, nodeName: "HTML", children: [hostBody] },
      head: { nodeType: 1, nodeName: "HEAD" },
      body: hostBody,
      getElementById: () => null,
      getAnimations: () => [],
      querySelectorAll: () => [],
    },
  };

  const probe = createIdleHeatProbe({ win, context: () => ({ characterId: 0, chat: [{}], characters: { 0: { name: "花语境", data: {} } } }) });
  const promise = probe.start({ durationSec: 20 });

  let ts = 1000;
  for (let i = 0; i < 600; i++) {
    const gap = i > 0 && i % 110 === 0 ? 58 : i === 300 ? 62 : 33.4;
    ts += gap;
    fakeNow += gap;
    for (const [id, fn] of Array.from(callbacks.entries())) {
      callbacks.delete(id);
      fn(ts);
    }
  }

  assert.equal(probe.stop(), true);
  const report = await promise;
  assert.equal(report.frames.nominalHz, 30);
  assert.equal(report.frames.slowThresholdMs, 45);
  assert.equal(report.frames.jankThresholdMs, 83);
  assert.equal(report.frames.jankFrames, 0);
  assert.ok(report.frames.slowFrames <= 6);
  assert.equal(report.verdict.level, "cool");
  assert.match(formatIdleHeatMarkdown(report, { version: "1.4.77" }), /基准约 30Hz\/33\.3ms/);
  probe.destroy();
});
