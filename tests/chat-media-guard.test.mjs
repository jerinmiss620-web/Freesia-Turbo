import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createChatMediaGuard } from "../modules/chat-media-guard.js";
import { createTurboSuite } from "../modules/turbo-suite.js";

function makeElement(nodeName, attrs = {}) {
  const map = new Map(Object.entries(attrs));
  const children = [];
  const listeners = new Map();
  let parent = null;
  const el = {
    nodeType: 1,
    nodeName: nodeName.toUpperCase(),
    tagName: nodeName.toUpperCase(),
    isConnected: true,
    children,
    style: {},
    set parentElement(v) { parent = v; },
    get parentElement() { return parent; },
    appendChild(c) { c.parentElement = el; children.push(c); return c; },
    remove() {
      if (parent?.children) {
        const idx = parent.children.indexOf(el);
        if (idx >= 0) parent.children.splice(idx, 1);
      }
      parent = null;
      el.isConnected = false;
    },
    hasAttribute(k) { return map.has(k); },
    getAttribute(k) { return map.has(k) ? map.get(k) : null; },
    setAttribute(k, v) { map.set(k, String(v)); },
    removeAttribute(k) { map.delete(k); },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) { listeners.get(ev)?.delete(fn); },
    contains(target) {
      if (target === el) return true;
      for (const c of children) if (c.contains?.(target)) return true;
      return false;
    },
    closest(sel) {
      let cur = el;
      const cls = sel.startsWith(".") ? sel.slice(1) : null;
      const id = sel.startsWith("#") ? sel.slice(1) : null;
      const tag = !cls && !id ? sel.toUpperCase() : null;
      while (cur) {
        if (id && cur.id === id) return cur;
        if (cls && String(cur.className || "").split(/\s+/).includes(cls)) return cur;
        if (tag && cur.nodeName === tag) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const visit = (node) => {
        for (const c of node.children || []) {
          if (sel === "audio" && c.nodeName === "AUDIO") out.push(c);
          else if (sel === "source" && c.nodeName === "SOURCE") out.push(c);
          else if (sel === "iframe" && c.nodeName === "IFRAME") out.push(c);
          else if (sel === ".mes_text" && String(c.className || "").split(/\s+/).includes("mes_text")) out.push(c);
          else if (sel.startsWith("[") && sel.endsWith("]")) {
            const inner = sel.slice(1, -1);
            const [k, rawV] = inner.split("=");
            if (rawV ? c.getAttribute(k) === rawV.replace(/"/g, "") : c.hasAttribute(k)) out.push(c);
          }
          visit(c);
        }
      };
      visit(el);
      return out;
    },
  };
  return el;
}

function makeAudio(attrs = {}) {
  const el = makeElement("audio", attrs);
  el.autoplay = Boolean("autoplay" in attrs);
  el.muted = Boolean("muted" in attrs);
  el.preload = attrs.preload ?? "";
  el.paused = false;
  el.loads = 0;
  el.pauses = 0;
  el.plays = 0;
  Object.defineProperty(el, "currentSrc", { get: () => el.getAttribute("src") || "" });
  el.pause = () => { el.paused = true; el.pauses++; };
  el.load = () => { el.loads++; };
  return el;
}

function makeAnim(name, iterations, playState, target) {
  return {
    animationName: name,
    playState,
    effect: { target, getTiming: () => ({ iterations }) },
    pause() { this.playState = "paused"; },
    play() { this.playState = "running"; },
  };
}

function makeEnv(winOverrides = {}) {
  const settings = new Map();
  const settingsStore = {
    get: (k, f) => (settings.has(k) ? settings.get(k) : f),
    set: (k, v) => settings.set(k, v),
  };
  const eventSource = new EventEmitter();
  const chat = makeElement("div");
  chat.id = "chat";
  const outsideAudio = makeAudio({ id: "audio_message_sound", src: "/sounds/blank.mp3", preload: "auto" });
  const head = makeElement("head");
  const listeners = new Map();

  class HTMLAudioElement {}
  let nativePlayCalls = 0;
  HTMLAudioElement.prototype.play = function () {
    nativePlayCalls++;
    this.plays = (this.plays || 0) + 1;
    return Promise.resolve("native");
  };

  const body = makeElement("body");
  const doc = {
    head,
    body,
    getElementById: (id) => (id === "chat" ? chat : id === "ft-chat-media-guard-style" ? head.children.find((c) => c.id === id) || null : null),
    createElement: (tag) => makeElement(tag),
  };

  const win = {
    innerHeight: 800,
    location: { origin: "http://localhost:8000" },
    document: doc,
    HTMLAudioElement,
    MutationObserver: null,
    ...winOverrides,
  };

  const guard = createChatMediaGuard({
    win,
    context: () => ({ eventSource, event_types: { CHAT_CHANGED: "chat_id_changed" } }),
    settingsStore,
  });

  return {
    win,
    doc,
    body,
    chat,
    head,
    outsideAudio,
    settings,
    guard,
    listeners,
    getNativePlayCalls: () => nativePlayCalls,
    HTMLAudioElement,
  };
}

test("chatMediaGuard defaults to off with zero side effects", () => {
  const env = makeEnv();
  const cardAudio = makeAudio({ src: "https://cdn.example/bgm.mp3", autoplay: "" });
  const msg = makeElement("div");
  msg.className = "mes_text";
  msg.appendChild(cardAudio);
  env.chat.appendChild(msg);

  env.guard.boot();
  assert.equal(env.guard.prefs.blockCardAudio, false);
  assert.equal(env.guard.prefs.freezeCardAnimations, false);
  assert.equal(cardAudio.getAttribute("src"), "https://cdn.example/bgm.mp3");
  assert.equal(env.head.children.length, 0);
  env.guard.destroy();
});

test("blockCardAudio strips src/autoplay in #chat and same-origin iframes, skips outside audio and cross-origin iframes, and restores cleanly", async () => {
  const env = makeEnv();
  const msg = makeElement("div");
  msg.className = "mes_text";
  const cardAudio = makeAudio({ src: "https://cdn.example/bgm.mp3", autoplay: "", preload: "auto" });
  const sourceAudio = makeAudio({ preload: "metadata" });
  const sourceChild = makeElement("source", { src: "https://cdn.example/se.ogg" });
  sourceAudio.appendChild(sourceChild);
  msg.appendChild(cardAudio);
  msg.appendChild(sourceAudio);
  env.chat.appendChild(msg);

  // Same-origin iframe with Audio, AudioContext, and <audio>
  const iframeHead = makeElement("head");
  const iframeRoot = makeElement("html");
  const iframeAudio = makeAudio({ src: "https://cdn.example/theme.mp3", autoplay: "" });
  iframeRoot.appendChild(iframeHead);
  iframeRoot.appendChild(iframeAudio);

  let nativeFrameAudioCtorCalls = 0;
  let nativeFrameAudioContextCalls = 0;
  class NativeIframeAudio { constructor(s) { nativeFrameAudioCtorCalls++; this.src = s; } }
  class NativeAudioContext { constructor() { nativeFrameAudioContextCalls++; } }
  class FrameHTMLAudio {}
  FrameHTMLAudio.prototype.play = function () { return Promise.resolve("frame-native"); };

  const iframeDoc = {
    head: iframeHead,
    documentElement: iframeRoot,
    createElement: (tag) => (tag === "audio" ? makeAudio() : makeElement(tag)),
    querySelector: (sel) => iframeRoot.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel) => iframeRoot.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
  };
  const iframeWin = {
    Audio: NativeIframeAudio,
    AudioContext: NativeAudioContext,
    webkitAudioContext: NativeAudioContext,
    HTMLAudioElement: FrameHTMLAudio,
  };
  const sameOriginFrame = makeElement("iframe");
  sameOriginFrame.contentDocument = iframeDoc;
  sameOriginFrame.contentWindow = iframeWin;
  msg.appendChild(sameOriginFrame);

  // Cross-origin iframe throws on access and must not break guard
  const crossOriginFrame = makeElement("iframe");
  Object.defineProperty(crossOriginFrame, "contentDocument", { get() { throw new Error("SecurityError"); } });
  msg.appendChild(crossOriginFrame);

  env.guard.boot();
  env.guard.setPref("blockCardAudio", true);

  assert.equal(cardAudio.hasAttribute("src"), false);
  assert.equal(cardAudio.hasAttribute("autoplay"), false);
  assert.equal(cardAudio.preload, "none");
  assert.equal(cardAudio.muted, true);
  assert.equal(cardAudio.getAttribute("data-ft-audio-blocked"), "1");
  assert.equal(sourceChild.hasAttribute("src"), false);
  assert.equal(iframeAudio.hasAttribute("src"), false);

  // Calling play on host chat audio is blocked; calling play on outside audio still runs native play
  await env.HTMLAudioElement.prototype.play.call(cardAudio);
  assert.equal(env.getNativePlayCalls(), 0);
  await env.HTMLAudioElement.prototype.play.call(env.outsideAudio);
  assert.equal(env.getNativePlayCalls(), 1);
  assert.equal(env.outsideAudio.getAttribute("src"), "/sounds/blank.mp3");

  // Same-origin iframe JS audio APIs are neutralized silently
  const stubAudio = new iframeWin.Audio("https://cdn.example/js-bgm.mp3");
  await stubAudio.play();
  const stubAc = new iframeWin.AudioContext();
  const gain = stubAc.createGain();
  gain.connect(stubAc.destination);
  await stubAc.resume();
  assert.equal(nativeFrameAudioCtorCalls, 0);
  assert.equal(nativeFrameAudioContextCalls, 0);

  // Detached document.createElement("audio") inside iframe never assigns live src network load
  const createdAudio = iframeDoc.createElement("audio");
  createdAudio.src = "https://cdn.example/detached.mp3";
  assert.equal(createdAudio.src, "");
  assert.equal(createdAudio.getAttribute("data-ft-audio-blocked"), "1");

  const snap = env.guard.getUiSnapshot();
  assert.ok(snap.stats.blockedAudioCount >= 4);
  assert.equal(snap.stats.guardedFrameCount, 1);

  // Turning off restores DOM audio attributes and iframe constructors
  env.guard.setPref("blockCardAudio", false);
  assert.equal(cardAudio.getAttribute("src"), "https://cdn.example/bgm.mp3");
  assert.equal(cardAudio.hasAttribute("autoplay"), true);
  assert.equal(cardAudio.preload, "auto");
  assert.equal(cardAudio.muted, false);
  assert.equal(cardAudio.hasAttribute("data-ft-audio-blocked"), false);
  assert.equal(sourceChild.getAttribute("src"), "https://cdn.example/se.ogg");
  assert.equal(iframeAudio.getAttribute("src"), "https://cdn.example/theme.mp3");
  assert.equal(iframeWin.Audio, NativeIframeAudio);
  assert.equal(iframeWin.AudioContext, NativeAudioContext);
});

test("freezeCardAnimations pauses only infinite CSS animations in .mes_text and same-origin iframes and resumes cleanly", () => {
  const env = makeEnv();
  const msg = makeElement("div");
  msg.className = "mes_text";
  const snowNode = makeElement("div");
  const fadeNode = makeElement("div");
  const outsideNode = makeElement("div");
  msg.appendChild(snowNode);
  msg.appendChild(fadeNode);
  env.chat.appendChild(msg);
  env.chat.appendChild(outsideNode);

  const infRunning = makeAnim("snowfall", Infinity, "running", snowNode);
  const infAlreadyPaused = makeAnim("pulse", Infinity, "paused", snowNode);
  const oneShotFade = makeAnim("fadeIn", 1, "running", fadeNode);
  const outsideAnim = makeAnim("spinner", Infinity, "running", outsideNode);
  msg.getAnimations = () => [infRunning, infAlreadyPaused, oneShotFade, outsideAnim];

  const iframeInfNode = makeElement("div");
  const iframeInfAnim = makeAnim("glow", Infinity, "running", iframeInfNode);
  const iframeDoc = {
    documentElement: Object.assign(makeElement("html"), { contains: () => true }),
    getAnimations: () => [iframeInfAnim],
  };
  iframeDoc.documentElement.appendChild(iframeInfNode);
  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = {};
  msg.appendChild(frame);

  env.guard.boot();
  env.guard.setPref("freezeCardAnimations", true);

  assert.equal(infRunning.playState, "paused");
  assert.equal(iframeInfAnim.playState, "paused");
  assert.equal(infAlreadyPaused.playState, "paused");
  assert.equal(oneShotFade.playState, "running");
  assert.equal(outsideAnim.playState, "running");
  assert.equal(env.guard.getUiSnapshot().stats.frozenAnimationCount, 2);

  env.guard.setPref("freezeCardAnimations", false);
  assert.equal(infRunning.playState, "running");
  assert.equal(iframeInfAnim.playState, "running");
  assert.equal(infAlreadyPaused.playState, "paused");
  env.guard.destroy();
});

test("createTurboSuite boots cleanly with chatMediaGuard, mounts 4 tabs, and avoids stale root references", (t) => {
  const elems = new Map();
  const makeUiEl = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      _id: "",
      get id() { return this._id; },
      set id(v) { this._id = v; if (v) elems.set(v, this); },
      className: "",
      innerHTML: "",
      textContent: "",
      value: "",
      checked: false,
      disabled: false,
      hidden: false,
      options: [{ value: "auto", selected: true }],
      dataset: {},
      style: { display: "", setProperty(k, v) { this[k] = v; }, removeProperty() {} },
      children: [],
      classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
      setAttribute() {},
      getAttribute: () => null,
      hasAttribute: () => false,
      removeAttribute() {},
      querySelector: () => makeUiEl("div"),
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      remove() {},
      appendChild(c) { this.children.push(c); return c; },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 500 }),
      attachShadow() { return makeUiEl("shadow"); },
    };
    return el;
  };

  const eventSource = new EventEmitter();
  const ctx = {
    extensionSettings: {},
    event_types: { APP_READY: "app_ready", CHAT_CHANGED: "chat_id_changed" },
    eventSource,
    saveSettingsDebounced() {},
  };
  const win = {
    location: { href: "http://localhost/" },
    AbortController,
    SillyTavern: { getContext: () => ctx },
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener() {},
    removeEventListener() {},
    performance: { now: () => 0 },
    visualViewport: { width: 1280, height: 800, addEventListener() {}, removeEventListener() {} },
    innerWidth: 1280,
    innerHeight: 800,
    document: null,
    HTMLAudioElement: class {},
  };
  const doc = (win.document = {
    readyState: "complete",
    head: makeUiEl("head"),
    body: makeUiEl("body"),
    getElementById: (id) => elems.get(id) || null,
    createElement: makeUiEl,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  });
  globalThis.window = win;
  globalThis.document = doc;
  t.after(() => { delete globalThis.window; delete globalThis.document; });

  const settings = new Map();
  const settingsStore = { get: (k, f) => (settings.has(k) ? settings.get(k) : f), set: (k, v) => settings.set(k, v) };
  const chatMediaGuard = createChatMediaGuard({ win, context: () => ctx, settingsStore });
  const suite = createTurboSuite({ chatMediaGuard, settingsStore });

  chatMediaGuard.boot();
  suite.boot();
  suite.openPanel();
  for (const tab of ["boost", "bench", "tools", "tle"]) {
    suite.setActiveTab(tab, false);
  }
  assert.equal(suite.getSummaryState().blockCardAudio, false);
  assert.equal(suite.getSummaryState().freezeCardAnimations, false);
  assert.equal(suite.getSummaryState().stabilizeCardLayout, false);
  assert.equal(suite.getEnabledBoostSummary().total >= 3, true);
  suite.cleanup();
  chatMediaGuard.destroy();
});

test("blockCardAudio intercepts host-escaped players on document.body without touching native ST audio, and restores cleanly", async () => {
  const env = makeEnv();
  const escapedAudio = makeAudio({
    id: "ins-persistent-audio-v2",
    src: "https://cdn.example/escaped-bgm.mp3",
    preload: "auto",
  });
  escapedAudio.style.display = "none";
  env.body.appendChild(escapedAudio);
  env.win.__insMp3PersistentV2 = { audio: escapedAudio, wanted: true };

  // A hidden external audio directly under body without known id must also be caught
  const genericBodyAudio = makeAudio({
    src: "https://music.163.com/song/media/outer/url?id=123.mp3",
  });
  genericBodyAudio.style.display = "none";
  env.body.appendChild(genericBodyAudio);

  // Native ST sound under body must remain untouched
  env.body.appendChild(env.outsideAudio);

  env.guard.boot();
  env.guard.setPref("blockCardAudio", true);

  assert.equal(escapedAudio.hasAttribute("src"), false);
  assert.equal(escapedAudio.getAttribute("data-ft-audio-blocked"), "1");
  assert.equal(genericBodyAudio.hasAttribute("src"), false);
  assert.equal(env.outsideAudio.getAttribute("src"), "/sounds/blank.mp3");

  // Re-assigning src and calling play on escaped audio must stay silent
  escapedAudio.src = "https://cdn.example/next-song.mp3";
  assert.equal(escapedAudio.src, "");
  await env.HTMLAudioElement.prototype.play.call(escapedAudio);
  assert.equal(env.getNativePlayCalls(), 0);

  // Native outsideAudio play still works
  await env.HTMLAudioElement.prototype.play.call(env.outsideAudio);
  assert.equal(env.getNativePlayCalls(), 1);

  // Turning off restores the latest escaped src and native setAttribute cleanly
  env.guard.setPref("blockCardAudio", false);
  assert.equal(escapedAudio.getAttribute("src"), "https://cdn.example/next-song.mp3");
  assert.equal(escapedAudio.hasAttribute("data-ft-audio-blocked"), false);
  env.guard.destroy();
});

test("freezeCardAnimations throttles runaway rAF loops inside same-origin iframes and resumes on toggle off", () => {
  const env = makeEnv();
  const msg = makeElement("div");
  msg.className = "mes_text";
  env.chat.appendChild(msg);

  let nextId = 1;
  const scheduled = new Map();
  const iListeners = new Map();
  const iframeDoc = {
    hidden: false,
    documentElement: Object.assign(makeElement("html"), { contains: () => true }),
    getAnimations: () => [],
    addEventListener(ev, fn) {
      if (!iListeners.has(ev)) iListeners.set(ev, new Set());
      iListeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) {
      iListeners.get(ev)?.delete(fn);
    },
  };
  const iframeWin = {
    requestAnimationFrame(cb) {
      const id = nextId++;
      scheduled.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      scheduled.delete(id);
    },
  };
  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = iframeWin;
  msg.appendChild(frame);

  env.guard.boot();
  env.guard.setPref("freezeCardAnimations", true);

  let runs = 0;
  function refresh() {
    runs++;
    iframeWin.requestAnimationFrame(refresh);
  }
  iframeWin.requestAnimationFrame(refresh);

  // Drain native scheduled frames until the burst limit freezes the infinite loop
  for (let i = 0; i < 100 && scheduled.size > 0; i++) {
    const [[id, fn]] = Array.from(scheduled.entries());
    scheduled.delete(id);
    fn(i * 16);
  }
  assert.equal(runs, 40);
  assert.equal(scheduled.size, 0);
  assert.equal(env.guard.getUiSnapshot().stats.frozenAnimationCount, 1);

  // Turning off restores requestAnimationFrame and resumes held callbacks
  env.guard.setPref("freezeCardAnimations", false);
  assert.equal(scheduled.size, 1);
  assert.equal(env.guard.getUiSnapshot().stats.frozenAnimationCount, 0);
  env.guard.destroy();
});

test("stabilizeCardLayout neutralizes 100vh CSS feedback loops and trips runaway iframe height breaker cleanly", () => {
  const env = makeEnv();
  const msg = makeElement("div");
  msg.className = "mes_text";
  env.chat.appendChild(msg);

  const bodyRule = {
    selectorText: "body",
    style: { minHeight: "100vh", padding: "12px" },
  };
  const mediaCardRule = {
    selectorText: ".card-container",
    style: { height: "100vh" },
  };
  const mediaRule = {
    cssRules: [mediaCardRule],
  };
  const inlineBox = makeElement("div");
  inlineBox.style = { height: "50vh" };

  const iframeDoc = {
    documentElement: Object.assign(makeElement("html"), { style: {} }),
    body: Object.assign(makeElement("body"), { style: {} }),
    styleSheets: [{ cssRules: [bodyRule, mediaRule] }],
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === "[style]" ? [inlineBox] : []),
    addEventListener() {},
    removeEventListener() {},
  };
  const frame = makeElement("iframe");
  frame.style = { height: "600px" };
  frame.contentDocument = iframeDoc;
  frame.contentWindow = {};
  msg.appendChild(frame);

  let roCallback = null;
  env.win.ResizeObserver = class {
    constructor(cb) { roCallback = cb; }
    observe() {}
    disconnect() {}
  };

  env.guard.boot();
  env.guard.setPref("stabilizeCardLayout", true);

  // 1) CSS 100vh rules & inline vh converted to bounded pixel / 0px
  assert.equal(bodyRule.style.minHeight, "0px");
  assert.equal(mediaCardRule.style.height, "656px"); // Math.round(800 * 0.82)
  assert.equal(inlineBox.style.height, "328px");
  assert.equal(env.guard.getUiSnapshot().stats.stabilizedLayoutCount, 1);

  // 2) Runaway monotonic frame height growth trips outer circuit breaker
  for (let i = 1; i <= 6; i++) {
    frame.style.height = `${600 + i * 24}px`;
    roCallback?.();
  }
  assert.equal(frame.getAttribute("data-ft-layout-guarded"), "1");
  assert.equal(frame.style.overflowY, "auto");
  assert.equal(frame.style.maxHeight, "600px");
  assert.equal(frame.style.height, "600px");

  // 3) Turning off restores both inner CSS rules and outer iframe box
  env.guard.setPref("stabilizeCardLayout", false);
  assert.equal(bodyRule.style.minHeight, "100vh");
  assert.equal(mediaCardRule.style.height, "100vh");
  assert.equal(inlineBox.style.height, "50vh");
  assert.equal(frame.hasAttribute("data-ft-layout-guarded"), false);
  assert.equal(frame.style.maxHeight, "");
  assert.equal(frame.style.overflowY, "");
  assert.equal(frame.style.height, "744px");
  env.guard.destroy();
});

test("blockCardAudio intercepts TavernHelper.playAudio and restores original function when disabled", async () => {
  const env = makeEnv();
  const thCalls = [];
  const pauseCalls = [];
  function nativePlayAudio(slot, track) {
    thCalls.push({ slot, track });
    return Promise.resolve("played");
  }
  env.win.TavernHelper = {
    playAudio: nativePlayAudio,
    pauseAudio: (slot) => pauseCalls.push(slot),
  };

  env.guard.boot();
  env.guard.setPref("blockCardAudio", true);

  await env.win.TavernHelper.playAudio("bgm", { title: "B", url: "https://x.test/a.mp3" });
  assert.equal(thCalls.length, 0);
  assert.deepEqual(pauseCalls, ["bgm"]);
  assert.equal(env.guard.getUiSnapshot().stats.blockedAudioCount, 1);

  env.guard.setPref("blockCardAudio", false);
  assert.equal(env.win.TavernHelper.playAudio, nativePlayAudio);
  await env.win.TavernHelper.playAudio("bgm", { title: "B", url: "https://x.test/a.mp3" });
  assert.equal(thCalls.length, 1);
  env.guard.destroy();
});

test("freezeCardAnimations pauses infinite WAAPI (.animate) loops in iframes and host ShadowDOM overlays and restores cleanly", () => {
  const env = makeEnv();
  class MockElement {}
  const waapiCreated = [];
  MockElement.prototype.animate = function (keyframes, options) {
    const anim = makeAnim("", options?.iterations ?? 1, "running", this);
    waapiCreated.push(anim);
    return anim;
  };
  env.win.Element = MockElement;

  const shadowEl = makeElement("div");
  const shadowWaapi = makeAnim(null, Infinity, "running", shadowEl);
  const shadowRoot = {
    children: [],
    appendChild(c) { this.children.push(c); return c; },
    getAnimations: () => [shadowWaapi],
  };
  const overlay = makeElement("div");
  overlay.id = "ns-drawer";
  overlay.shadowRoot = shadowRoot;
  shadowEl.getRootNode = () => ({ host: overlay });
  env.body.appendChild(overlay);

  const iframeAnimList = [];
  class FrameElement {}
  FrameElement.prototype.animate = function (kf, opts) {
    const anim = makeAnim("", opts?.iterations ?? 1, "running", this);
    iframeAnimList.push(anim);
    return anim;
  };
  const iframeDoc = {
    documentElement: makeElement("html"),
    head: makeElement("head"),
    body: makeElement("body"),
    getAnimations: () => iframeAnimList,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const msg = makeElement("div");
  msg.className = "mes_text";
  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = { Element: FrameElement };
  msg.appendChild(frame);
  env.chat.appendChild(msg);

  env.guard.boot();
  env.guard.setPref("freezeCardAnimations", true);

  assert.equal(shadowWaapi.playState, "paused");

  // New infinite WAAPI inside iframe & host ShadowDOM overlay are paused immediately
  const frameTarget = Object.assign(new FrameElement(), {});
  const newFrameAnim = env.chat.querySelectorAll("iframe")[0].contentWindow.Element.prototype.animate.call(
    frameTarget,
    [{ transform: "translateX(0)" }, { transform: "translateX(-50%)" }],
    { duration: 18000, iterations: Infinity }
  );
  assert.equal(newFrameAnim.playState, "paused");

  const hostTarget = Object.assign(new MockElement(), { getRootNode: () => ({ host: overlay }) });
  const newHostAnim = env.win.Element.prototype.animate.call(
    hostTarget,
    [{ opacity: 0.4 }, { opacity: 1 }],
    { duration: 2000, iterations: Infinity }
  );
  assert.equal(newHostAnim.playState, "paused");

  // Toggle off restores WAAPI loops & prototype descriptors
  env.guard.setPref("freezeCardAnimations", false);
  assert.equal(shadowWaapi.playState, "running");
  assert.equal(newFrameAnim.playState, "running");
  assert.equal(newHostAnim.playState, "running");
  env.guard.destroy();
});

test("reduceCardEffects neutralizes backdrop-filter in card iframes and host ShadowDOM overlays cleanly", () => {
  const env = makeEnv();
  const shadowChildren = [];
  const overlay = makeElement("div");
  overlay.id = "kz-line-root";
  overlay.style = { position: "fixed" };
  overlay.shadowRoot = {
    appendChild(c) { shadowChildren.push(c); return c; },
  };
  env.body.appendChild(overlay);

  const iframeHead = makeElement("head");
  const iframeDoc = {
    documentElement: makeElement("html"),
    head: iframeHead,
    body: makeElement("body"),
    querySelector: (sel) => (sel === '[data-ft-cmg-style="effects"]' ? iframeHead.children.find((c) => c.getAttribute("data-ft-cmg-style") === "effects") || null : null),
    querySelectorAll: (sel) => (sel === '[data-ft-cmg-style="effects"]' ? iframeHead.children.filter((c) => c.getAttribute("data-ft-cmg-style") === "effects") : []),
    createElement: (tag) => makeElement(tag),
    addEventListener() {},
    removeEventListener() {},
  };
  const msg = makeElement("div");
  msg.className = "mes_text";
  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = {};
  msg.appendChild(frame);
  env.chat.appendChild(msg);

  env.guard.boot();
  env.guard.setPref("reduceCardEffects", true);

  assert.equal(overlay.getAttribute("data-ft-card-overlay"), "1");
  assert.equal(shadowChildren.length, 1);
  assert.match(shadowChildren[0].textContent, /backdrop-filter:none !important/);
  assert.equal(iframeHead.children.length, 1);
  const iframeStyleEl = iframeHead.children[0];
  assert.ok(env.head.children.some((s) => s.textContent.includes("backdrop-filter:none !important")));
  assert.ok(env.guard.getUiSnapshot().stats.reducedEffectCount >= 1);

  env.guard.setPref("reduceCardEffects", false);
  assert.equal(overlay.hasAttribute("data-ft-card-overlay"), false);
  assert.equal(shadowChildren[0].isConnected, false);
  assert.equal(iframeStyleEl.isConnected, false);
  assert.equal(iframeHead.children.length, 0);
  env.guard.destroy();
});

test("blockCardAudio reversibly restores cached new Audio() instances and detached createElement('audio') after UI snapshot polling", async () => {
  const env = makeEnv();
  const msg = makeElement("div");
  msg.className = "mes_text";
  env.chat.appendChild(msg);

  let nativeCtorCount = 0;
  let nativePlayCount = 0;
  let nativeLoadCount = 0;
  class RealIframeAudio {
    constructor(s = "") {
      nativeCtorCount++;
      this._src = s;
      this.loop = false;
      this.volume = 1;
      this.muted = false;
      this.preload = "";
      this.autoplay = false;
      this.paused = true;
      this.currentTime = 0;
      this.listeners = new Map();
    }
    get src() { return this._src; }
    set src(v) { this._src = String(v || ""); }
    getAttribute(k) { return k === "src" && this._src ? this._src : null; }
    removeAttribute(k) { if (k === "src") this._src = ""; }
    addEventListener(ev, fn) {
      if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
      this.listeners.get(ev).add(fn);
    }
    removeEventListener(ev, fn) { this.listeners.get(ev)?.delete(fn); }
    load() { nativeLoadCount++; }
    pause() { this.paused = true; }
    play() {
      nativePlayCount++;
      this.paused = false;
      for (const fn of this.listeners.get("playing") || []) fn();
      return Promise.resolve("played");
    }
  }

  const iframeHead = makeElement("head");
  const iframeRoot = makeElement("html");
  iframeRoot.appendChild(iframeHead);
  const detachedCreated = [];
  const iframeDoc = {
    head: iframeHead,
    documentElement: iframeRoot,
    createElement: (tag) => {
      if (tag === "audio") {
        const a = makeAudio();
        a.isConnected = false; // detached, never appended to DOM
        detachedCreated.push(a);
        return a;
      }
      return makeElement(tag);
    },
    querySelector: (sel) => iframeRoot.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel) => iframeRoot.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
  };
  const iframeWin = {
    Audio: RealIframeAudio,
    HTMLAudioElement: class {},
  };
  iframeWin.HTMLAudioElement.prototype.play = function () { return Promise.resolve("proto-native"); };

  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = iframeWin;
  msg.appendChild(frame);

  env.guard.boot();
  env.guard.setPref("blockCardAudio", true);

  // Card script caches `new Audio()` and detached `document.createElement("audio")` while muted
  const cachedNewAudio = new iframeWin.Audio();
  let playingEvents = 0;
  cachedNewAudio.addEventListener("playing", () => { playingEvents++; });
  cachedNewAudio.loop = true;
  cachedNewAudio.volume = 0.6;
  cachedNewAudio.src = "https://cdn.example/cached-bgm.mp3";
  await cachedNewAudio.play();

  const detachedAudio = iframeDoc.createElement("audio");
  detachedAudio.src = "https://cdn.example/detached-bgm.mp3";
  await detachedAudio.play();

  assert.equal(nativeCtorCount, 0);
  assert.equal(nativePlayCount, 0);

  // Polling UI snapshot must NOT prune detachedAudio from blockedAudioSet
  const snap = env.guard.getUiSnapshot();
  assert.ok(snap.stats.blockedAudioCount >= 2);

  // Turn OFF blockCardAudio without reloading the page: cached players must now work!
  env.guard.setPref("blockCardAudio", false);
  assert.equal(nativeCtorCount, 1);
  assert.equal(cachedNewAudio.src, "https://cdn.example/cached-bgm.mp3");
  assert.equal(cachedNewAudio.loop, true);
  assert.equal(cachedNewAudio.volume, 0.6);
  await cachedNewAudio.play();
  assert.equal(nativePlayCount, 1);
  assert.equal(playingEvents, 1);

  assert.equal(detachedAudio.getAttribute("src"), "https://cdn.example/detached-bgm.mp3");
  assert.equal(detachedAudio.muted, false);
  assert.equal(detachedAudio.hasAttribute("data-ft-audio-blocked"), false);

  // Re-enabling suspends the promoted real instance, and disabling again restores it
  env.guard.setPref("blockCardAudio", true);
  assert.equal(cachedNewAudio.paused, true);
  await cachedNewAudio.play();
  assert.equal(nativePlayCount, 1);

  env.guard.setPref("blockCardAudio", false);
  assert.equal(cachedNewAudio.src, "https://cdn.example/cached-bgm.mp3");
  await cachedNewAudio.play();
  assert.equal(nativePlayCount, 2);

  env.guard.destroy();
});

test("chatMediaGuard blocks ShadowDOM audio/animations/blur inside #chat and detached host external audio, restoring cleanly", async () => {
  const env = makeEnv();
  const makeShadowAwareEl = (tag) => {
    const el = makeElement(tag);
    el.attachShadow = function (init) {
      const sr = makeElement("#shadow-root");
      sr.host = el;
      sr.isConnected = el.isConnected;
      sr.getRootNode = () => sr;
      const origAppend = sr.appendChild.bind(sr);
      sr.appendChild = (child) => {
        const setTreeConn = (node) => {
          node.isConnected = el.isConnected;
          node.getRootNode = () => sr;
          for (const ch of node.children || []) setTreeConn(ch);
        };
        setTreeConn(child);
        return origAppend(child);
      };
      sr.getAnimations = () => sr._anims || [];
      if (init?.mode === "open") el.shadowRoot = sr;
      return sr;
    };
    return el;
  };
  env.win.Element = class {};
  env.win.Element.prototype.attachShadow = function (init) {
    return this.attachShadow(init);
  };
  env.win.Element.prototype.animate = function (keyframes, options) {
    return {
      animationName: "",
      playState: "running",
      effect: { target: this, getTiming: () => ({ iterations: options?.iterations ?? 1 }) },
      pause() { this.playState = "paused"; },
      play() { this.playState = "running"; },
    };
  };

  const msg = makeElement("div");
  msg.className = "mes_text";
  env.chat.appendChild(msg);

  // Existing open ShadowRoot inside #chat .mes_text (like <night-cover-ty>)
  const slot = makeShadowAwareEl("div");
  msg.appendChild(slot);
  const openSr = slot.attachShadow({ mode: "open" });
  const shadowAudio = makeAudio({ preload: "none" });
  shadowAudio.getRootNode = () => openSr;
  openSr.appendChild(shadowAudio);
  const glassNode = makeElement("div");
  glassNode.className = "glass";
  openSr.appendChild(glassNode);
  const shadowInfAnim = makeAnim("spin", Infinity, "running", glassNode);
  openSr._anims = [shadowInfAnim];

  // Detached host audio outside #chat (like doc.createElement("audio") in 小天鹅日记)
  const detachedCardAudio = makeAudio();
  detachedCardAudio.isConnected = false;
  detachedCardAudio.src = "https://music-api.gdstudio.xyz/track.mp3";
  detachedCardAudio.setAttribute("src", "https://music-api.gdstudio.xyz/track.mp3");

  const detachedNativeAudio = makeAudio({ src: "/sounds/notify.mp3" });
  detachedNativeAudio.isConnected = false;

  env.guard.boot();
  env.guard.setPref("blockCardAudio", true);
  env.guard.setPref("freezeCardAnimations", true);
  env.guard.setPref("reduceCardEffects", true);

  // 1) Lazy src + play on ShadowDOM <audio> inside #chat must be intercepted
  shadowAudio.src = "https://771553.xyz/file/studio/theme.mp3";
  assert.equal(shadowAudio.src, "");
  await env.win.HTMLAudioElement.prototype.play.call(shadowAudio);
  assert.equal(env.getNativePlayCalls(), 0);

  // 2) Infinite CSS animation + WAAPI .animate() + backdrop-filter inside ShadowDOM are paused/guarded
  assert.equal(shadowInfAnim.playState, "paused");
  const shadowWaapi = env.win.Element.prototype.animate.call(glassNode, [], { iterations: Infinity });
  assert.equal(shadowWaapi.playState, "paused");
  assert.ok(openSr.children.some((c) => c.getAttribute?.("data-ft-cmg-style") === "shadow" && /backdrop-filter:none/.test(c.textContent || "")));

  // 3) Late closed attachShadow inside #chat via Element.prototype.attachShadow hook
  const closedSlot = makeShadowAwareEl("div");
  msg.appendChild(closedSlot);
  const closedSr = env.win.Element.prototype.attachShadow.call(closedSlot, { mode: "closed" });
  const closedAudio = makeAudio({ src: "https://cdn.example/closed-bgm.mp3", autoplay: "" });
  closedSr.appendChild(closedAudio);
  await Promise.resolve();
  assert.equal(closedAudio.hasAttribute("src"), false);
  await env.win.HTMLAudioElement.prototype.play.call(closedAudio);
  assert.equal(env.getNativePlayCalls(), 0);

  // 4) Detached host external audio blocked, detached native /sounds/ audio unaffected
  await env.win.HTMLAudioElement.prototype.play.call(detachedCardAudio);
  assert.equal(env.getNativePlayCalls(), 0);
  assert.equal(detachedCardAudio.hasAttribute("src"), false);
  await env.win.HTMLAudioElement.prototype.play.call(detachedNativeAudio);
  assert.equal(env.getNativePlayCalls(), 1);

  // 5) Turning all toggles OFF restores shadow/detached audio src, resumes animation, and cleans shadow style
  env.guard.setPref("blockCardAudio", false);
  env.guard.setPref("freezeCardAnimations", false);
  env.guard.setPref("reduceCardEffects", false);

  assert.equal(shadowAudio.getAttribute("src"), "https://771553.xyz/file/studio/theme.mp3");
  assert.equal(detachedCardAudio.getAttribute("src"), "https://music-api.gdstudio.xyz/track.mp3");
  assert.equal(shadowInfAnim.playState, "running");
  assert.equal(shadowWaapi.playState, "running");
  assert.equal(openSr.children.some((c) => c.getAttribute?.("data-ft-cmg-style") === "shadow"), false);

  await env.win.HTMLAudioElement.prototype.play.call(shadowAudio);
  await env.win.HTMLAudioElement.prototype.play.call(detachedCardAudio);
  assert.equal(env.getNativePlayCalls(), 3);

  env.guard.destroy();
});

test("freezeCardAnimations catches late async host overlay animationstart (tanuki-phone-float) & nested overlay ShadowDOM and restores cleanly", async () => {
  const env = makeEnv();
  const docListeners = new Map();
  env.doc.addEventListener = (ev, fn) => {
    if (!docListeners.has(ev)) docListeners.set(ev, new Set());
    docListeners.get(ev).add(fn);
  };
  env.doc.removeEventListener = (ev, fn) => {
    docListeners.get(ev)?.delete(fn);
  };
  env.win.getComputedStyle = (el) => ({
    position: el.id === "tanuki-phone-ball" || el.id === "tanuki-phone-panel" ? "fixed" : "static",
  });
  env.win.Element = class {};
  env.win.Element.prototype.attachShadow = function (init) {
    return this.attachShadow(init);
  };

  env.guard.boot();
  env.guard.setPref("freezeCardAnimations", true);
  env.guard.setPref("reduceCardEffects", true);
  assert.equal((docListeners.get("animationstart")?.size || 0), 1);

  // Async overlay ball mounted after toggles were already active (like tanuki-phone loader)
  const ball = makeElement("div");
  ball.id = "tanuki-phone-ball";
  const svg = makeElement("svg");
  ball.appendChild(svg);
  env.body.appendChild(ball);

  const floatAnim = makeAnim("tanuki-phone-float", Infinity, "running", svg);
  svg.getAnimations = () => [floatAnim];

  // Dispatch capture animationstart on doc as Chrome does on first rendered frame
  for (const fn of docListeners.get("animationstart") || []) {
    fn({ target: svg });
  }
  assert.equal(floatAnim.playState, "paused");

  // ST autocomplete popups & unknown body nodes must never trigger synchronous getComputedStyle in MutationObserver
  let syncStyleReads = 0;
  env.win.getComputedStyle = () => {
    syncStyleReads += 1;
    return { position: "fixed" };
  };
  const ac = makeElement("ul");
  ac.className = "autoComplete_list";
  env.body.appendChild(ac);
  const unknownPopup = makeElement("div");
  unknownPopup.className = "custom-temp-popup";
  env.body.appendChild(unknownPopup);
  assert.equal(syncStyleReads, 0);

  // Nested ShadowRoot inside #tanuki-phone-panel (.tk-xpage)
  const panel = makeElement("div");
  panel.id = "tanuki-phone-panel";
  const xpage = makeElement("div");
  xpage.className = "tk-xpage";
  panel.appendChild(xpage);
  env.body.appendChild(panel);

  const xpageSr = makeElement("#shadow-root");
  xpageSr.host = xpage;
  xpageSr.getRootNode = () => xpageSr;
  const innerAnimNode = makeElement("div");
  xpageSr.appendChild(innerAnimNode);
  const haloAnim = makeAnim("tanuki-phone-halo", Infinity, "running", innerAnimNode);
  xpageSr.getAnimations = () => [haloAnim];
  xpage.attachShadow = () => {
    xpage.shadowRoot = xpageSr;
    return xpageSr;
  };
  env.win.Element.prototype.attachShadow.call(xpage, { mode: "open" });
  await Promise.resolve();

  assert.equal(haloAnim.playState, "paused");
  assert.ok(xpageSr.children.some((c) => c.getAttribute?.("data-ft-cmg-style") === "effects"));

  // Disabling restores all animations, removes nested shadow style, and unbinds doc listener
  env.guard.setPref("freezeCardAnimations", false);
  env.guard.setPref("reduceCardEffects", false);
  assert.equal(floatAnim.playState, "running");
  assert.equal(haloAnim.playState, "running");
  assert.equal(xpageSr.children.some((c) => c.getAttribute?.("data-ft-cmg-style") === "effects"), false);
  assert.equal((docListeners.get("animationstart")?.size || 0), 0);

  env.guard.destroy();
});

test("blockCardAudio prevents error/retry DOM mutation storm on iframe audio#bgm-player & <source> and restores cleanly", () => {
  const env = makeEnv();
  const msg = makeElement("div");
  msg.className = "mes_text";
  const iframeHead = makeElement("head");
  const iframeRoot = makeElement("html");
  iframeRoot.appendChild(iframeHead);

  const bgm = makeAudio({ id: "bgm-player", src: "https://cdn.example/bgm1.mp3", preload: "auto" });
  const srcChild = makeElement("source", { src: "https://cdn.example/alt1.mp3" });
  bgm.appendChild(srcChild);
  iframeRoot.appendChild(bgm);

  let rawDomMutWrites = 0;
  let retryHandlerRuns = 0;
  const rawSetAttr = bgm.setAttribute.bind(bgm);
  const rawRemAttr = bgm.removeAttribute.bind(bgm);
  bgm.setAttribute = function (k, v) {
    rawDomMutWrites++;
    return rawSetAttr(k, v);
  };
  bgm.removeAttribute = function (k) {
    rawDomMutWrites++;
    return rawRemAttr(k);
  };

  let srcRawMutWrites = 0;
  const rawSrcSetAttr = srcChild.setAttribute.bind(srcChild);
  srcChild.setAttribute = function (k, v) {
    srcRawMutWrites++;
    return rawSrcSetAttr(k, v);
  };

  const origLoad = bgm.load;
  bgm.load = function () {
    origLoad();
    // Simulate browser firing error/abort during load(), causing card JS to retry backup URLs in a tight loop
    if (retryHandlerRuns < 100) {
      retryHandlerRuns++;
      bgm.src = "https://cdn.example/bgm2.mp3";
      bgm.setAttribute("src", "https://cdn.example/bgm2.mp3");
      bgm.setAttribute("preload", "auto");
      srcChild.src = "https://cdn.example/alt2.mp3";
      srcChild.setAttribute("src", "https://cdn.example/alt2.mp3");
      bgm.load();
    }
  };

  const iframeDoc = {
    head: iframeHead,
    documentElement: iframeRoot,
    createElement: (tag) => makeElement(tag),
    querySelector: (sel) => iframeRoot.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel) => iframeRoot.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
  };
  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = { HTMLAudioElement: class {} };
  frame.contentWindow.HTMLAudioElement.prototype.play = () => Promise.resolve();
  msg.appendChild(frame);
  env.chat.appendChild(msg);

  env.guard.boot();
  env.guard.setPref("blockCardAudio", true);

  // Neutralization only triggers 1 abort load(), and retries must cause ZERO further DOM writes or load() recursion
  assert.equal(retryHandlerRuns, 1);
  assert.equal(bgm.loads, 1);
  const writesRightAfterEnable = rawDomMutWrites;
  const srcWritesRightAfterEnable = srcRawMutWrites;

  // Simulate aggressive card retry timer/listener hammering attributes and properties
  for (let i = 0; i < 50; i++) {
    bgm.src = `https://cdn.example/loop-${i}.mp3`;
    bgm.setAttribute("src", `https://cdn.example/loop-${i}.mp3`);
    bgm.setAttribute("preload", "auto");
    bgm.removeAttribute("src");
    srcChild.setAttribute("src", `https://cdn.example/src-loop-${i}.mp3`);
    bgm.load();
  }
  assert.equal(rawDomMutWrites, writesRightAfterEnable);
  assert.equal(srcRawMutWrites, srcWritesRightAfterEnable);
  assert.equal(bgm.loads, 1);

  // Restoring cleans instance hooks and restores media cleanly
  env.guard.setPref("blockCardAudio", false);
  assert.equal(bgm.hasAttribute("data-ft-audio-blocked"), false);
  assert.ok(bgm.getAttribute("src"));
  assert.equal(bgm.preload, "auto");
  assert.ok(srcChild.getAttribute("src"));
  env.guard.destroy();
});

test("freezeCardAnimations locks initially-paused infinite CSS rules (.vinyl-icon + .playing) without blocking finite fades, and restores cleanly", () => {
  const env = makeEnv();
  const makeStyleObj = (initial = {}) => {
    const map = new Map();
    for (const [k, v] of Object.entries(initial)) map.set(k, { value: v, priority: "" });
    return {
      getPropertyValue: (k) => map.get(k)?.value || "",
      getPropertyPriority: (k) => map.get(k)?.priority || "",
      setProperty: (k, v, p = "") => { if (v) map.set(k, { value: String(v), priority: String(p) }); else map.delete(k); },
      removeProperty: (k) => map.delete(k),
    };
  };

  const vinylRule = {
    selectorText: ".vinyl-icon",
    style: makeStyleObj({
      "animation": "spin 3s linear infinite",
      "animation-iteration-count": "infinite",
      "animation-play-state": "paused",
    }),
  };
  const playingRule = {
    selectorText: ".vinyl-icon.playing",
    style: makeStyleObj({ "animation-play-state": "running" }),
  };
  const fadeRule = {
    selectorText: ".page.active",
    style: makeStyleObj({ "animation": "fadeIn 0.5s ease" }),
  };

  const msg = makeElement("div");
  msg.className = "mes_text";
  const iframeDoc = {
    documentElement: makeElement("html"),
    styleSheets: [{ cssRules: [vinylRule, playingRule, fadeRule] }],
    getAnimations: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = {};
  msg.appendChild(frame);
  env.chat.appendChild(msg);

  env.guard.boot();
  env.guard.setPref("freezeCardAnimations", true);

  assert.equal(vinylRule.style.getPropertyValue("animation-play-state"), "paused");
  assert.equal(vinylRule.style.getPropertyPriority("animation-play-state"), "important");
  assert.equal(playingRule.style.getPropertyValue("animation-play-state"), "paused");
  assert.equal(playingRule.style.getPropertyPriority("animation-play-state"), "important");
  // Finite animation rule stays completely untouched
  assert.equal(fadeRule.style.getPropertyValue("animation-play-state"), "");

  // Toggling OFF restores exact original play-states & priorities
  env.guard.setPref("freezeCardAnimations", false);
  assert.equal(vinylRule.style.getPropertyValue("animation-play-state"), "paused");
  assert.equal(vinylRule.style.getPropertyPriority("animation-play-state"), "");
  assert.equal(playingRule.style.getPropertyValue("animation-play-state"), "running");
  assert.equal(playingRule.style.getPropertyPriority("animation-play-state"), "");
  env.guard.destroy();
});

test("freezeCardAnimations allows external resize/layout rAFs (ResizeObserver / hidden->visible) even while runaway loops are held", () => {
  const env = makeEnv();
  const msg = makeElement("div");
  msg.className = "mes_text";
  env.chat.appendChild(msg);

  let nextId = 1;
  const scheduled = new Map();
  const iListeners = new Map();
  const iframeDoc = {
    hidden: true,
    documentElement: Object.assign(makeElement("html"), { contains: () => true }),
    getAnimations: () => [],
    addEventListener(ev, fn) {
      if (!iListeners.has(ev)) iListeners.set(ev, new Set());
      iListeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) {
      iListeners.get(ev)?.delete(fn);
    },
  };
  const iframeWin = {
    requestAnimationFrame(cb) {
      const id = nextId++;
      scheduled.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      scheduled.delete(id);
    },
  };
  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = iframeWin;
  msg.appendChild(frame);

  env.guard.boot();
  env.guard.setPref("freezeCardAnimations", true);

  // 1) Non-chained ResizeObserver rAF passes through immediately even if hidden; recursive loop inside hidden rAF pauses until visible
  let resizeRuns = 0;
  let hiddenLoopRuns = 0;
  function hiddenLoop() {
    hiddenLoopRuns++;
    iframeWin.requestAnimationFrame(hiddenLoop);
  }
  iframeWin.requestAnimationFrame(() => {
    resizeRuns++;
    iframeWin.requestAnimationFrame(hiddenLoop);
  });
  assert.equal(scheduled.size, 1);
  for (const [id, fn] of Array.from(scheduled.entries())) {
    scheduled.delete(id);
    fn(16);
  }
  assert.equal(resizeRuns, 1);
  assert.equal(hiddenLoopRuns, 0);
  assert.equal(scheduled.size, 0);
  iframeDoc.hidden = false;
  for (const fn of iListeners.get("visibilitychange") || []) fn();
  assert.equal(scheduled.size, 1);
  for (const [id, fn] of Array.from(scheduled.entries())) {
    scheduled.delete(id);
    fn(32);
  }
  assert.equal(hiddenLoopRuns, 1);

  // 2) Park a runaway rAF loop into heldQueue
  let loopRuns = 0;
  function spin() {
    loopRuns++;
    iframeWin.requestAnimationFrame(spin);
  }
  iframeWin.requestAnimationFrame(spin);
  for (let i = 0; i < 60 && scheduled.size > 0; i++) {
    const [[id, fn]] = Array.from(scheduled.entries());
    scheduled.delete(id);
    fn(i * 16);
  }
  assert.equal(scheduled.size, 0);
  assert.ok(env.guard.getUiSnapshot().stats.frozenAnimationCount >= 1);

  // 3) External layout resize rAF from ResizeObserver/img.onload still executes cleanly without getting trapped behind heldQueue
  iframeWin.requestAnimationFrame(() => { resizeRuns++; });
  assert.equal(scheduled.size, 1);
  for (const [id, fn] of Array.from(scheduled.entries())) {
    scheduled.delete(id);
    fn(999);
  }
  assert.equal(resizeRuns, 2);
  env.guard.destroy();
});

test("patchFrameRaf never collides with pre-patch native requestAnimationFrame IDs on cancelAnimationFrame", () => {
  const env = makeEnv();
  const msg = makeElement("div");
  msg.className = "mes_text";
  env.chat.appendChild(msg);

  let nextId = 1;
  const scheduled = new Map();
  const iframeDoc = {
    hidden: false,
    documentElement: Object.assign(makeElement("html"), { contains: () => true }),
    getAnimations: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const iframeWin = {
    requestAnimationFrame(cb) {
      const id = nextId++;
      scheduled.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      scheduled.delete(id);
    },
  };
  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = iframeWin;
  msg.appendChild(frame);

  // Schedule a native rAF (id=1) BEFORE guard patches iframeWin
  let preRan = false;
  const preId = iframeWin.requestAnimationFrame(() => { preRan = true; });
  assert.equal(preId, 1);

  env.guard.boot();
  env.guard.setPref("freezeCardAnimations", true);

  // Schedule resize rAF AFTER guard patches iframeWin, then cancel preId
  let resizeRan = false;
  const resizeId = iframeWin.requestAnimationFrame(() => { resizeRan = true; });
  assert.notEqual(resizeId, preId);
  iframeWin.cancelAnimationFrame(preId);

  for (const [id, fn] of Array.from(scheduled.entries())) {
    scheduled.delete(id);
    fn(16);
  }
  assert.equal(preRan, false);
  assert.equal(resizeRan, true);
  env.guard.destroy();
});

test("patchFrameRaf rebinds seamlessly when about:blank transitions to srcdoc before load event fires", () => {
  const env = makeEnv();
  const msg = makeElement("div");
  msg.className = "mes_text";
  env.chat.appendChild(msg);

  let nextId = 1;
  const scheduled = new Map();
  const doc0 = {
    URL: "about:blank",
    hidden: false,
    documentElement: Object.assign(makeElement("html"), { contains: () => true }),
    getAnimations: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const doc1 = {
    URL: "about:srcdoc",
    hidden: false,
    documentElement: Object.assign(makeElement("html"), { contains: () => true }),
    getAnimations: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const iframeWin = {
    requestAnimationFrame(cb) {
      const id = nextId++;
      scheduled.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      scheduled.delete(id);
    },
  };
  const frame = makeElement("iframe");
  frame.contentDocument = doc0;
  frame.contentWindow = iframeWin;
  msg.appendChild(frame);

  env.guard.boot();
  env.guard.setPref("freezeCardAnimations", true);

  // Navigate frame from initial about:blank (now detached hidden=true) to srcdoc (doc1) BEFORE onLoad fires
  doc0.hidden = true;
  frame.contentDocument = doc1;

  let resizeRan = false;
  iframeWin.requestAnimationFrame(() => { resizeRan = true; });
  assert.equal(scheduled.size, 1);
  for (const [id, fn] of Array.from(scheduled.entries())) {
    scheduled.delete(id);
    fn(16);
  }
  assert.equal(resizeRan, true);
  assert.equal(env.guard.getUiSnapshot().stats.frozenAnimationCount, 0);
  env.guard.destroy();
});

function makeCssStyleDecl(initial = {}) {
  const map = new Map();
  const camelToCss = (k) => (k === "webkitBackdropFilter" ? "-webkit-backdrop-filter" : k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`));
  for (const [k, v] of Object.entries(initial)) {
    const css = camelToCss(k);
    const pr = String(v).includes("!important") ? "important" : "";
    const clean = String(v).replace(/\s*!important\s*$/i, "").trim();
    map.set(css, { value: clean, priority: pr });
  }
  return {
    getPropertyValue(prop) { return map.get(prop)?.value || ""; },
    getPropertyPriority(prop) { return map.get(prop)?.priority || ""; },
    setProperty(prop, val, priority = "") {
      if (!val) map.delete(prop);
      else map.set(prop, { value: String(val), priority: String(priority || "") });
    },
    removeProperty(prop) { map.delete(prop); },
  };
}

test("reduceCardEffects downgrades iframe backdrop-filter, heavy box-shadow, and blur/drop-shadow filter while preserving thin rings and brightness, and restores cleanly", () => {
  const env = makeEnv();
  const msg = makeElement("div");
  msg.className = "mes_text";
  env.chat.appendChild(msg);

  const iframeHead = makeElement("head");
  const iframeRoot = makeElement("html");
  iframeRoot.appendChild(iframeHead);

  const courtRule = {
    selectorText: ".court-container",
    style: makeCssStyleDecl({
      backdropFilter: "blur(15px) !important",
      webkitBackdropFilter: "blur(15px)",
      boxShadow: "0 40px 100px rgba(0,0,0,0.95)",
    }),
  };
  const cardMultiLayerRule = {
    selectorText: ".glass-panel",
    style: makeCssStyleDecl({
      boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.08), inset 0 0 0 1px rgba(255, 255, 255, 0.3)",
      filter: "blur(10px) brightness(0.4)",
    }),
  };
  const subtleBtnRule = {
    selectorText: ".small-btn",
    style: makeCssStyleDecl({
      boxShadow: "0 1px 2px rgba(0,0,0,0.2)",
      filter: "brightness(0.65) contrast(1.1)",
    }),
  };
  const inlineEl = makeElement("div");
  inlineEl.style = makeCssStyleDecl({
    backdropFilter: "blur(8px) !important",
    filter: "drop-shadow(0 6px 14px rgba(0,0,0,0.6))",
  });
  iframeRoot.appendChild(inlineEl);

  const iframeDoc = {
    head: iframeHead,
    documentElement: iframeRoot,
    styleSheets: [{ cssRules: [courtRule, cardMultiLayerRule, subtleBtnRule] }],
    createElement: (tag) => makeElement(tag),
    querySelector: (sel) => iframeRoot.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel) => (sel === "[style]" ? [inlineEl] : iframeRoot.querySelectorAll(sel)),
    addEventListener() {},
    removeEventListener() {},
  };
  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = {};
  msg.appendChild(frame);

  env.guard.boot();
  env.guard.setPref("reduceCardEffects", true);

  assert.equal(courtRule.style.getPropertyValue("backdrop-filter"), "none");
  assert.equal(courtRule.style.getPropertyPriority("backdrop-filter"), "important");
  assert.equal(courtRule.style.getPropertyValue("-webkit-backdrop-filter"), "none");
  assert.equal(courtRule.style.getPropertyValue("box-shadow"), "none");

  assert.equal(
    cardMultiLayerRule.style.getPropertyValue("box-shadow"),
    "inset 0 0 0 1px rgba(255, 255, 255, 0.3)"
  );
  assert.equal(cardMultiLayerRule.style.getPropertyValue("filter"), "brightness(0.4)");

  // Subtle shadow and pure brightness/contrast filter remain untouched
  assert.equal(subtleBtnRule.style.getPropertyValue("box-shadow"), "0 1px 2px rgba(0,0,0,0.2)");
  assert.equal(subtleBtnRule.style.getPropertyValue("filter"), "brightness(0.65) contrast(1.1)");

  assert.equal(inlineEl.style.getPropertyValue("backdrop-filter"), "none");
  assert.equal(inlineEl.style.getPropertyValue("filter"), "none");

  // Unchecking restores everything verbatim
  env.guard.setPref("reduceCardEffects", false);
  assert.equal(courtRule.style.getPropertyValue("backdrop-filter"), "blur(15px)");
  assert.equal(courtRule.style.getPropertyPriority("backdrop-filter"), "important");
  assert.equal(courtRule.style.getPropertyValue("box-shadow"), "0 40px 100px rgba(0,0,0,0.95)");
  assert.equal(
    cardMultiLayerRule.style.getPropertyValue("box-shadow"),
    "0 25px 50px -12px rgba(0, 0, 0, 0.08), inset 0 0 0 1px rgba(255, 255, 255, 0.3)"
  );
  assert.equal(cardMultiLayerRule.style.getPropertyValue("filter"), "blur(10px) brightness(0.4)");
  assert.equal(inlineEl.style.getPropertyValue("filter"), "drop-shadow(0 6px 14px rgba(0,0,0,0.6))");
  env.guard.destroy();
});

test("reduceCardEffects recovers cleanly after iframe document.open() rewrite and frame MutationObserver style removal", async () => {
  const settings = new Map();
  const settingsStore = {
    get: (k, f) => (settings.has(k) ? settings.get(k) : f),
    set: (k, v) => settings.set(k, v),
  };
  const eventSource = new EventEmitter();
  const chat = makeElement("div");
  chat.id = "chat";
  const head = makeElement("head");
  const body = makeElement("body");
  const doc = {
    head,
    body,
    getElementById: (id) => (id === "chat" ? chat : head.children.find((c) => c.id === id) || null),
    createElement: (tag) => makeElement(tag),
  };

  const observers = [];
  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this); }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
  }
  const win = {
    innerHeight: 800,
    location: { origin: "http://localhost:8000" },
    document: doc,
    MutationObserver: FakeMutationObserver,
    setTimeout,
    clearTimeout,
  };
  const guard = createChatMediaGuard({
    win,
    context: () => ({
      eventSource,
      event_types: {
        CHAT_CHANGED: "chat_id_changed",
        CHARACTER_MESSAGE_RENDERED: "character_message_rendered",
      },
    }),
    settingsStore,
  });

  const msg = makeElement("div");
  msg.className = "mes_text";
  chat.appendChild(msg);

  let iframeHead = makeElement("head");
  let iframeRoot = makeElement("html");
  iframeRoot.appendChild(iframeHead);
  let openCalls = 0;
  const iframeDoc = {
    get head() { return iframeHead; },
    get documentElement() { return iframeRoot; },
    styleSheets: [],
    open() {
      openCalls++;
      // Simulate document.open() wiping head and replacing documentElement while keeping same Document ref
      iframeHead = makeElement("head");
      iframeRoot = makeElement("html");
      iframeRoot.appendChild(iframeHead);
      return iframeDoc;
    },
    createElement: (tag) => makeElement(tag),
    querySelector: (sel) => iframeRoot.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel) => iframeRoot.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
  };
  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = {};
  msg.appendChild(frame);

  guard.boot();
  guard.setPref("reduceCardEffects", true);

  assert.equal(iframeHead.children.filter((c) => c.getAttribute("data-ft-cmg-style") === "effects").length, 1);

  // Simulate script calling document.open() inside iframe (wipes <style> and replaces documentElement)
  iframeDoc.open();
  assert.equal(openCalls, 1);
  assert.equal(iframeHead.children.length, 0);

  await new Promise((r) => setTimeout(r, 60));
  assert.equal(iframeHead.children.filter((c) => c.getAttribute("data-ft-cmg-style") === "effects").length, 1);

  // Simulate frameMo noticing injected <style> removal and restoring it
  const injected = iframeHead.children.find((c) => c.getAttribute("data-ft-cmg-style") === "effects");
  injected.remove();
  const liveFrameMo = observers.find((o) => !o.disconnected && o.target === iframeRoot);
  assert.ok(liveFrameMo);
  liveFrameMo.cb([{ type: "childList", removedNodes: [injected], addedNodes: [] }]);
  assert.equal(iframeHead.children.filter((c) => c.getAttribute("data-ft-cmg-style") === "effects").length, 1);

  // Late iframe added after CHARACTER_MESSAGE_RENDERED is caught automatically
  const lateHead = makeElement("head");
  const lateRoot = makeElement("html");
  lateRoot.appendChild(lateHead);
  const lateFrame = makeElement("iframe");
  lateFrame.contentDocument = {
    head: lateHead,
    documentElement: lateRoot,
    styleSheets: [],
    createElement: (tag) => makeElement(tag),
    querySelector: (sel) => lateRoot.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel) => lateRoot.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
  };
  lateFrame.contentWindow = {};
  msg.appendChild(lateFrame);
  eventSource.emit("character_message_rendered");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(lateHead.children.filter((c) => c.getAttribute("data-ft-cmg-style") === "effects").length, 1);

  guard.destroy();
});

test("reduceCardEffects catches CSS-variable or cross-origin backdrop-filter/heavy shadow via getComputedStyle sweep and restores cleanly", () => {
  const env = makeEnv();
  const msg = makeElement("div");
  msg.className = "mes_text";
  env.chat.appendChild(msg);

  const iframeHead = makeElement("head");
  const iframeRoot = makeElement("html");
  iframeRoot.appendChild(iframeHead);
  const cardEl = makeElement("div");
  cardEl.style = makeCssStyleDecl({});
  iframeRoot.appendChild(cardEl);

  const inaccessibleSheet = {
    get cssRules() {
      throw new Error("SecurityError");
    },
  };
  const iframeDoc = {
    head: iframeHead,
    documentElement: iframeRoot,
    styleSheets: [inaccessibleSheet],
    createElement: (tag) => makeElement(tag),
    querySelector: (sel) => iframeRoot.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel) => iframeRoot.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
  };
  const iframeWin = {
    getComputedStyle(el) {
      if (el !== cardEl) return { backdropFilter: "none", boxShadow: "none", filter: "none" };
      return {
        backdropFilter: el.style.getPropertyValue("backdrop-filter") || "blur(15px)",
        webkitBackdropFilter: el.style.getPropertyValue("-webkit-backdrop-filter") || "blur(15px)",
        boxShadow: el.style.getPropertyValue("box-shadow") || "0 40px 100px rgba(0, 0, 0, 0.95)",
        filter: el.style.getPropertyValue("filter") || "blur(10px) brightness(0.5)",
      };
    },
  };
  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = iframeWin;
  msg.appendChild(frame);

  env.guard.boot();
  env.guard.setPref("reduceCardEffects", true);

  assert.equal(cardEl.style.getPropertyValue("backdrop-filter"), "none");
  assert.equal(cardEl.style.getPropertyValue("box-shadow"), "none");
  assert.equal(cardEl.style.getPropertyValue("filter"), "brightness(0.5)");

  env.guard.setPref("reduceCardEffects", false);
  assert.equal(cardEl.style.getPropertyValue("backdrop-filter"), "");
  assert.equal(cardEl.style.getPropertyValue("box-shadow"), "");
  assert.equal(cardEl.style.getPropertyValue("filter"), "");
  env.guard.destroy();
});

test("freezeCardAnimations sleeps idle card-iframe setInterval polling after grace, wakes on interaction or MESSAGE_UPDATED, and restores cleanly", () => {
  const settings = new Map();
  const settingsStore = {
    get: (k, f) => (settings.has(k) ? settings.get(k) : f),
    set: (k, v) => settings.set(k, v),
  };
  const eventSource = new EventEmitter();
  const chat = makeElement("div");
  chat.id = "chat";
  const head = makeElement("head");
  const body = makeElement("body");
  const doc = {
    head,
    body,
    getElementById: (id) => (id === "chat" ? chat : null),
    createElement: (tag) => makeElement(tag),
  };
  const win = {
    innerHeight: 800,
    location: { origin: "http://localhost:8000" },
    document: doc,
    MutationObserver: null,
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout() {},
  };

  let nextId = 1;
  const intervals = new Map();
  const iframeListeners = new Map();
  const iframeDoc = {
    hidden: false,
    documentElement: makeElement("html"),
    getAnimations: () => [],
    addEventListener(ev, fn) {
      if (!iframeListeners.has(ev)) iframeListeners.set(ev, new Set());
      iframeListeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) { iframeListeners.get(ev)?.delete(fn); },
  };
  const iframeWin = {
    setInterval(fn, delay) {
      const id = nextId++;
      intervals.set(id, { fn, delay });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
  };

  const msg = makeElement("div");
  msg.className = "mes_text";
  const frame = makeElement("iframe");
  frame.contentDocument = iframeDoc;
  frame.contentWindow = iframeWin;
  msg.appendChild(frame);
  chat.appendChild(msg);

  const origNow = Date.now;
  let fakeNow = 10000;
  Date.now = () => fakeNow;
  try {
    const guard = createChatMediaGuard({
      win,
      context: () => ({
        eventSource,
        event_types: {
          CHAT_CHANGED: "chat_id_changed",
          MESSAGE_UPDATED: "message_updated",
        },
      }),
      settingsStore,
    });
    guard.boot();
    guard.setPref("freezeCardAnimations", true);

    let uiTicks = 0;
    const vid = iframeWin.setInterval(() => { uiTicks++; }, 2000);
    assert.equal(intervals.size, 1);

    // Within 2.5s grace window, interval fires normally
    fakeNow = 11500;
    for (const item of Array.from(intervals.values())) item.fn();
    assert.equal(uiTicks, 1);
    assert.equal(guard.getUiSnapshot().stats.frozenAnimationCount, 0);

    // Past 2.5s idle grace window, next tick puts interval to sleep and cancels native timer
    fakeNow = 14000;
    for (const item of Array.from(intervals.values())) item.fn();
    assert.equal(uiTicks, 1);
    assert.equal(intervals.size, 0);
    assert.equal(guard.getUiSnapshot().stats.frozenAnimationCount, 1);

    // MESSAGE_UPDATED wakes the paused status-bar timer and runs one catch-up tick
    eventSource.emit("message_updated");
    assert.equal(uiTicks, 2);
    assert.equal(intervals.size, 1);
    assert.equal(guard.getUiSnapshot().stats.frozenAnimationCount, 0);

    // After another 4s idle, pauses again; clicking wakes it without losing timer registration
    fakeNow = 20000;
    for (const item of Array.from(intervals.values())) item.fn();
    assert.equal(intervals.size, 0);
    assert.equal(guard.getUiSnapshot().stats.frozenAnimationCount, 1);

    for (const fn of iframeListeners.get("click") || []) fn();
    assert.equal(intervals.size, 1);
    assert.equal(guard.getUiSnapshot().stats.frozenAnimationCount, 0);

    // Toggling off restores native interval cleanly
    guard.setPref("freezeCardAnimations", false);
    assert.equal(intervals.size, 1);
    for (const item of Array.from(intervals.values())) item.fn();
    assert.equal(uiTicks, 3);

    // clearInterval on virtual ID while enabled cleans up cleanly
    guard.setPref("freezeCardAnimations", true);
    const beforeClear = intervals.size;
    const vid2 = iframeWin.setInterval(() => {}, 2000);
    assert.equal(intervals.size, beforeClear + 1);
    iframeWin.clearInterval(vid2);
    assert.equal(intervals.size, beforeClear);
    guard.destroy();
  } finally {
    Date.now = origNow;
  }
});












test("card GPU degradation preserves theme message shells and only reduces card descendants", () => {
  const env = makeEnv();
  const outer = makeElement("div"); outer.className = "mes";
  const avatar = makeElement("div"); avatar.className = "mesAvatarWrapper";
  const block = makeElement("div"); block.className = "mes_block";
  const body = makeElement("div"); body.className = "mes_text";
  const card = makeElement("div"); card.className = "card";
  env.chat.appendChild(outer); outer.appendChild(avatar); outer.appendChild(block); block.appendChild(body); body.appendChild(card);
  for (const el of [outer, avatar, block, body, card]) {
    el.style = makeCssStyleDecl({ backdropFilter: "blur(15px)", boxShadow: "0 0 40px 20px #000" });
  }
  env.win.getComputedStyle = el => ({ backdropFilter: el.style?.getPropertyValue?.("backdrop-filter") || "none", boxShadow: el.style?.getPropertyValue?.("box-shadow") || "none", filter: "none" });
  env.guard.boot(); env.guard.setPref("reduceCardEffects", true);
  for (const el of [outer, avatar, block, body]) {
    assert.equal(el.style.getPropertyValue("backdrop-filter"), "blur(15px)");
    assert.equal(el.style.getPropertyValue("box-shadow"), "0 0 40px 20px #000");
  }
  assert.equal(card.style.getPropertyValue("backdrop-filter"), "none");
  assert.equal(card.style.getPropertyValue("box-shadow"), "none");
  const css = env.head.children.find(el => el.id === "ft-chat-media-guard-style").textContent;
  assert.doesNotMatch(css, /#chat \.mes_text[,\{]|html>:/);
  env.guard.setPref("reduceCardEffects", false);
  assert.equal(card.style.getPropertyValue("backdrop-filter"), "blur(15px)");
  env.guard.destroy();
});

test("GPU degradation does no computed-style work during native 1800-floor insertion and batches only surviving mounted card content", () => {
  const jobs = new Map(), observers = [];
  let nextId = 0;
  const env = makeEnv({
    requestAnimationFrame: () => 1,
    setTimeout: (fn, delay) => { const id = ++nextId; jobs.set(id, {fn, delay}); return id; },
    clearTimeout: id => jobs.delete(id),
    MutationObserver: class {
      constructor(fn) { this.fn = fn; observers.push(this); }
      observe(target) { this.target = target; }
      disconnect() { this.target = null; }
    },
  });
  let reads = 0, writes = 0;
  const readsBeforeWrite = [];
  const shells = [];
  env.win.getComputedStyle = (el, pseudo) => {
    reads++;
    assert.ok(!shells.includes(el), "theme shells are not read by GPU guard");
    if (pseudo) return {content:"none", backdropFilter:"none"};
    return {backdropFilter: el.style?.getPropertyValue?.("backdrop-filter") || "none",
      boxShadow: el.style?.getPropertyValue?.("box-shadow") || "none", filter:"none"};
  };
  function message(i) {
    const mes = makeElement("div"); mes.className = "mes";
    const body = makeElement("div"); body.className = "mes_text";
    const card = makeElement("div"); card.id = "card-" + i;
    for (const el of [mes, body, card]) el.style = makeCssStyleDecl({backdropFilter:"blur(15px)", boxShadow:"0 0 40px 20px #000"});
    shells.push(mes, body);
    const original = card.style.setProperty;
    card.style.setProperty = (...args) => { writes++; readsBeforeWrite.push(reads); original(...args); };
    mes.appendChild(body); body.appendChild(card);
    return {mes, body, card};
  }
  const unknown = makeElement("div"); unknown.id = "theme-floating-tools";
  unknown.style = makeCssStyleDecl({backdropFilter:"blur(8px)"});
  env.body.appendChild(unknown);
  env.guard.boot();
  env.guard.setPref("reduceCardEffects", true);
  const all = Array.from({length:1800}, (_, i) => message(i));
  for (const m of all) env.chat.appendChild(m.mes);
  const chatObserver = observers.find(o => o.target === env.chat);
  assert.ok(chatObserver);
  chatObserver.fn([{type:"childList",target:env.chat,addedNodes:all.map(m=>m.mes),removedNodes:[]}]);
  env.guard.rescan();
  assert.equal(reads, 0, "zero synchronous computed-style reads before native crop");
  assert.equal(writes, 0, "zero synchronous writes before native crop");
  const sheet = env.head.children.find(x=>x.id==="ft-chat-media-guard-style");
  assert.ok(sheet);
  assert.doesNotMatch(sheet.textContent, /#chat|\.mes_text|:not\(|\]\s+\*/);
  // Simulate the host/virtualizer immediately trimming the initial bulk insert.
  for (const m of all.slice(0,-8)) m.mes.remove();
  chatObserver.fn([{type:"childList",target:env.chat,addedNodes:[],removedNodes:all.slice(0,-8).map(m=>m.mes)}]);
  assert.equal(reads, 0);
  assert.equal(writes, 0);
  assert.ok([...jobs.values()].some(j=>j.delay>=200), "wait until the insertion quiet period");
  const last = all.at(-1);
  for (let i=0;i<40;i++) {
    const extra=makeElement("div"); extra.style=makeCssStyleDecl({backdropFilter:"blur(6px)"});
    last.body.appendChild(extra);
  }
  for (let i=0;jobs.size && i<100;i++) {
    const [id,job]=jobs.entries().next().value; jobs.delete(id);
    const before=reads; job.fn();
    assert.ok(reads-before <= 72, "no more than 24 node reads (normal plus two pseudos) per task");
  }
  assert.equal(jobs.size, 0, "no resident periodic scan");
  assert.ok(reads>0 && reads<200, "only mounted card nodes are evaluated");
  for (const m of all.slice(0,-8)) assert.equal(m.card.style.getPropertyValue("backdrop-filter"),"blur(15px)");
  for (const m of all.slice(-8)) {
    assert.equal(m.card.style.getPropertyValue("backdrop-filter"),"none");
    assert.equal(m.card.style.getPropertyValue("box-shadow"),"none");
    assert.equal(m.body.style.getPropertyValue("backdrop-filter"),"blur(15px)");
    assert.equal(m.mes.style.getPropertyValue("box-shadow"),"0 0 40px 20px #000");
  }
  assert.equal(unknown.style.getPropertyValue("backdrop-filter"),"blur(8px)");
  assert.ok(readsBeforeWrite.length > 0);
  const before = reads;
  // Turbo's own style writes are delivered after this task; they cannot start another computed sweep.
  chatObserver.fn(all.slice(-8).map(m=>({type:"attributes",attributeName:"style",target:m.card})));
  assert.equal(jobs.size, 0);
  assert.equal(reads, before);
  env.guard.setPref("reduceCardEffects", false);
  assert.equal(jobs.size, 0);
  assert.equal(env.head.children.length, 0);
  for (const m of all.slice(-8)) assert.equal(m.card.style.getPropertyValue("backdrop-filter"),"blur(15px)");
  env.guard.destroy();
});

test("GPU downgrade applies all computed reads before card writes in each batch, and marks only actual backdrop pseudos", () => {
  const env=makeEnv();
  const body=makeElement("div"); body.className="mes_text"; env.chat.appendChild(body);
  const a=makeElement("div"), b=makeElement("div"); body.appendChild(a); body.appendChild(b);
  const log=[];
  for (const el of [a,b]) {
    el.style=makeCssStyleDecl({backdropFilter:"blur(8px)"});
    const original=el.style.setProperty;
    el.style.setProperty=(...args)=>{log.push("write"); original(...args);};
  }
  env.win.getComputedStyle=(el,pseudo)=>{
    log.push("read");
    if (pseudo) return {content:el===a && pseudo==="::before"?'"card"':"none",backdropFilter:"blur(4px)"};
    return {backdropFilter:el.style.getPropertyValue("backdrop-filter"),boxShadow:"none",filter:"none"};
  };
  env.guard.boot(); env.guard.setPref("reduceCardEffects",true);
  assert.equal(log.lastIndexOf("read") < log.indexOf("write"),true);
  assert.equal(a.getAttribute("data-ft-cmg-blur-before"),"1");
  assert.equal(a.hasAttribute("data-ft-cmg-blur-after"),false);
  assert.equal(b.hasAttribute("data-ft-cmg-blur-before"),false);
  env.guard.setPref("reduceCardEffects",false);
  assert.equal(a.hasAttribute("data-ft-cmg-blur-before"),false);
  assert.equal(a.style.getPropertyValue("backdrop-filter"),"blur(8px)");
  env.guard.destroy();
});
