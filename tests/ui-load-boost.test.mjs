import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createUiLoadBoost } from "../modules/ui-load-boost.js";

function createFakeDomEnv() {
  const BLANK_RE = /^data:image\/gif;base64/;

  class FakeClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    _syncAttr() {}
    add(...tokens) { tokens.forEach((t) => t && this.set.add(t)); }
    remove(...tokens) { tokens.forEach((t) => this.set.delete(t)); }
    contains(t) { return this.set.has(t); }
    toggle(t, force) {
      if (force === undefined) {
        if (this.set.has(t)) { this.set.delete(t); return false; }
        this.set.add(t); return true;
      }
      if (force) this.set.add(t); else this.set.delete(t);
      return Boolean(force);
    }
  }

  class FakeElement {
    constructor(tagName, id = "") {
      this.nodeType = 1;
      this.tagName = String(tagName).toUpperCase();
      this.id = id;
      this.children = [];
      this.parentElement = null;
      this.attrs = new Map();
      this.style = {};
      this.hidden = false;
      this.classList = new FakeClassList(this);
      this._innerHTML = "";
      this.isConnected = false;
      this.loading = "";
      this.decoding = "";
    }
    append(...nodes) {
      for (const n of nodes) {
        n.parentElement = this;
        n.isConnected = this.isConnected;
        const propagate = (el) => {
          el.isConnected = this.isConnected;
          for (const ch of el.children) propagate(ch);
        };
        propagate(n);
        this.children.push(n);
      }
    }
    before(node) {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      node.parentElement = this.parentElement;
      node.isConnected = this.parentElement.isConnected;
      this.parentElement.children.splice(idx, 0, node);
    }
    setAttribute(k, v) {
      this.attrs.set(String(k), String(v));
      if (k === "hidden") this.hidden = true;
    }
    getAttribute(k) {
      return this.attrs.has(String(k)) ? this.attrs.get(String(k)) : null;
    }
    removeAttribute(k) {
      this.attrs.delete(String(k));
      if (k === "hidden") this.hidden = false;
    }
    closest(selector) {
      const parts = selector.split(",").map((s) => s.trim()).filter(Boolean);
      let cur = this;
      while (cur) {
        for (const sel of parts) {
          if (sel.startsWith("#") && cur.id === sel.slice(1)) return cur;
          if (sel.startsWith(".") && cur.classList.contains(sel.slice(1))) return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (selector === "img[data-ft-lazy-src]") {
            if (ch.tagName === "IMG" && ch.attrs.has("data-ft-lazy-src")) out.push(ch);
          } else if (selector === "img") {
            if (ch.tagName === "IMG") out.push(ch);
          }
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    set innerHTML(val) {
      this._innerHTML = String(val);
      this.children = [];
      const re = /<img\b([^>]*?)>/gi;
      let m;
      while ((m = re.exec(this._innerHTML)) !== null) {
        const img = new FakeElement("IMG");
        const attrs = m[1];
        for (const am of attrs.matchAll(/([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
          img.attrs.set(am[1], am[2] ?? am[3] ?? "");
        }
        this.append(img);
      }
    }
    get innerHTML() {
      return this._innerHTML;
    }
  }

  class FakeHTMLImageElement extends FakeElement {
    set src(val) { this.setAttribute("src", val); }
    get src() { return this.getAttribute("src") || ""; }
  }

  const moInstances = [];
  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.targets = [];
      moInstances.push(this);
    }
    observe(target, opts) { this.targets.push({ target, opts }); }
    disconnect() { this.targets = []; }
    trigger(target, type = "attributes") {
      this.cb([{ target, type }]);
    }
  }

  const ioInstances = [];
  class FakeIntersectionObserver {
    constructor(cb) {
      this.cb = cb;
      this.targets = [];
      ioInstances.push(this);
    }
    observe(t) { this.targets.push(t); }
    disconnect() { this.targets = []; }
    emit(isIntersecting) { this.cb([{ isIntersecting }]); }
  }

  const rootEl = new FakeElement("HTML");
  rootEl.isConnected = true;
  const drawer = new FakeElement("DIV", "PersonaManagement");
  drawer.classList.add("closedDrawer");
  const nativeBlock = new FakeElement("DIV", "persona-management-block");
  const avatarBlock = new FakeElement("DIV", "user_avatar_block");
  nativeBlock.append(avatarBlock);
  drawer.append(nativeBlock);
  rootEl.append(drawer);

  const byId = new Map([
    ["PersonaManagement", drawer],
    ["persona-management-block", nativeBlock],
    ["user_avatar_block", avatarBlock],
  ]);

  const doc = {
    documentElement: rootEl,
    getElementById: (id) => byId.get(id) || null,
    querySelectorAll: (sel) => rootEl.querySelectorAll(sel),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const win = {
    Element: FakeElement,
    HTMLImageElement: FakeHTMLImageElement,
    MutationObserver: FakeMutationObserver,
    IntersectionObserver: FakeIntersectionObserver,
    AbortController,
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
    setTimeout,
    clearTimeout,
    addEventListener: () => {},
    removeEventListener: () => {},
    performance: { now: () => Date.now() },
  };

  return {
    BLANK_RE,
    FakeElement,
    FakeHTMLImageElement,
    drawer,
    nativeBlock,
    avatarBlock,
    byId,
    moInstances,
    ioInstances,
    doc,
    win,
  };
}

test("uiLoadBoost personaLazy stays active while closed and restores Au-User avatars when PersonaManagement opens even if native block is .aum-native-hidden", () => {
  const env = createFakeDomEnv();
  const storeMap = new Map([
    ["uiLoadBoost", { enabled: true, personaLazy: true, bgPanelOpt: false, bgDefer: false, regexDefer: false, styleDedup: false, recentChatsCache: false }],
  ]);
  const settingsStore = {
    get: (k) => storeMap.get(k),
    set: (k, v) => storeMap.set(k, v),
  };

  const uiBoost = createUiLoadBoost({ settingsStore, win: env.win, doc: env.doc });
  uiBoost.boot();

  // Simulate Au-User管理器-18 mounting before native block and hiding native block
  const aumRoot = new env.FakeElement("SECTION", "au-user-manager");
  aumRoot.hidden = true;
  env.byId.set("au-user-manager", aumRoot);
  env.nativeBlock.before(aumRoot);
  for (const mo of env.moInstances) {
    if (mo.targets.some((t) => t.target === env.drawer && t.opts?.childList)) {
      mo.trigger(env.drawer, "childList");
    }
  }

  // Native user_avatar_block receives IntersectionObserver false because nativeBlock gets .aum-native-hidden
  env.nativeBlock.classList.add("aum-native-hidden");
  for (const io of env.ioInstances) {
    if (io.targets.includes(env.avatarBlock)) io.emit(false);
  }

  // While drawer is closed, both native wall and Au-User wall defer thumbnails (saving startup bandwidth)
  env.avatarBlock.innerHTML = `<div class="avatar_container"><img src="/thumbnail?type=persona&file=native1.png"></div>`;
  aumRoot.innerHTML = `<div class="aum-list"><button><img src="/thumbnail?type=persona&file=aum1.png"></button></div>`;
  const closedNativeImg = env.avatarBlock.querySelectorAll("img")[0];
  const closedAumImg = aumRoot.querySelectorAll("img")[0];
  assert.match(closedNativeImg.getAttribute("src"), env.BLANK_RE);
  assert.equal(closedNativeImg.getAttribute("data-ft-lazy-src"), "/thumbnail?type=persona&file=native1.png");
  assert.match(closedAumImg.getAttribute("src"), env.BLANK_RE);
  assert.equal(closedAumImg.getAttribute("data-ft-lazy-src"), "/thumbnail?type=persona&file=aum1.png");

  // User opens #PersonaManagement with Au-User管理器 visible (!aumRoot.hidden) while native block stays .aum-native-hidden
  env.drawer.classList.remove("closedDrawer");
  env.drawer.classList.add("openDrawer");
  aumRoot.hidden = false;
  for (const mo of env.moInstances) {
    if (mo.targets.some((t) => t.target === env.drawer)) mo.trigger(env.drawer, "attributes");
  }

  // Au-User avatar is immediately restored, while hidden native block stays lazy
  assert.equal(closedAumImg.getAttribute("src"), "/thumbnail?type=persona&file=aum1.png");
  assert.equal(closedAumImg.getAttribute("data-ft-lazy-src"), null);
  assert.match(closedNativeImg.getAttribute("src"), env.BLANK_RE);

  // When Au-User re-renders innerHTML on filter/search while open (even though #user_avatar_block is still hidden),
  // avatars must NOT be replaced with BLANK_GIF!
  aumRoot.innerHTML = `<div class="aum-list"><button><img src="/thumbnail?type=persona&file=aum2.png"></button></div>`;
  const openAumImg = aumRoot.querySelectorAll("img")[0];
  assert.equal(openAumImg.getAttribute("src"), "/thumbnail?type=persona&file=aum2.png");
  assert.equal(openAumImg.getAttribute("data-ft-lazy-src"), null);

  // Clicking "返回" unhides #persona-management-block -> native wall avatars restore immediately
  aumRoot.hidden = true;
  env.nativeBlock.classList.remove("aum-native-hidden");
  for (const mo of env.moInstances) {
    if (mo.targets.some((t) => t.target === env.nativeBlock)) mo.trigger(env.nativeBlock, "attributes");
  }
  assert.equal(closedNativeImg.getAttribute("src"), "/thumbnail?type=persona&file=native1.png");
  assert.equal(closedNativeImg.getAttribute("data-ft-lazy-src"), null);

  uiBoost.destroy();
});


test("chat switch shield never mutates html and cleans only its own local markers", t => {
  const env = createFakeDomEnv();
  const eventSource = new EventEmitter();
  env.win.SillyTavern = { getContext: () => ({ eventSource }) };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  env.win.setTimeout = setTimeout; env.win.clearTimeout = clearTimeout;
  const roots = ["chat", "saved_scoped_scripts", "saved_preset_scripts"].map(id => {
    const el = new env.FakeElement("DIV", id);
    env.byId.set(id, el); env.doc.documentElement.append(el);
    return el;
  });
  let rootWrites = 0;
  const root = env.doc.documentElement.classList;
  const add = root.add.bind(root), remove = root.remove.bind(root);
  root.add = (...xs) => { if (xs.includes("ft-chat-switch-burst")) rootWrites++; add(...xs); };
  root.remove = (...xs) => { if (xs.includes("ft-chat-switch-burst")) rootWrites++; remove(...xs); };
  const ui = createUiLoadBoost({ settingsStore: { get: () => ({ enabled: true, personaLazy: false, bgPanelOpt: false, bgDefer: false, regexDefer: false, styleDedup: false, recentChatsCache: false }), set() {} }, win: env.win, doc: env.doc });
  try {
    ui.boot();
    eventSource.emit("chat_id_changed", "chat-a");
    assert.ok(roots.every(el => el.classList.contains("ft-chat-switch-burst")));
    eventSource.emit("chat_id_changed", "chat-b");
    t.mock.timers.tick(280);
    assert.ok(roots.every(el => !el.classList.contains("ft-chat-switch-burst")));
    eventSource.emit("chat_id_changed", "chat-c");
    ui.setEnabled(false);
    assert.ok(roots.every(el => !el.classList.contains("ft-chat-switch-burst")));
    assert.equal(rootWrites, 0);
  } finally { ui.destroy(); }
  assert.equal(rootWrites, 0);
});
