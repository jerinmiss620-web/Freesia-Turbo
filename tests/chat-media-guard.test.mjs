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

function makeEnv() {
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

  const doc = {
    head,
    getElementById: (id) => (id === "chat" ? chat : id === "ft-chat-media-guard-style" ? head.children.find((c) => c.id === id) || null : null),
    createElement: (tag) => makeElement(tag),
  };

  const win = {
    document: doc,
    HTMLAudioElement,
    MutationObserver: null,
  };

  const guard = createChatMediaGuard({
    win,
    context: () => ({ eventSource, event_types: { CHAT_CHANGED: "chat_id_changed" } }),
    settingsStore,
  });

  return {
    win,
    doc,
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
  assert.equal(suite.getEnabledBoostSummary().total >= 2, true);
  suite.cleanup();
  chatMediaGuard.destroy();
});
