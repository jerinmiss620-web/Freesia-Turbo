import test from "node:test";
import assert from "node:assert/strict";
import { createTurboSuite } from "../modules/turbo-suite.js";

function makeJQ(nodes = []) {
  const list = Array.isArray(nodes) ? nodes.slice() : nodes ? [nodes] : [];
  const obj = {
    length: list.length,
    find(selector) {
      if (selector === ".ui-sortable-handle") {
        const found = [];
        for (const n of list) {
          for (const ch of n?.children || []) {
            if (ch?.classList?.contains?.("ui-sortable-handle")) found.push(ch);
          }
        }
        return makeJQ(found);
      }
      return makeJQ(list);
    },
    get() {
      return list.slice();
    },
    [Symbol.iterator]() {
      return list[Symbol.iterator]();
    },
  };
  for (let i = 0; i < list.length; i++) {
    obj[i] = list[i];
  }
  return obj;
}

function createFakeHost({
  withContextPm = false,
  withRefreshPositions = true,
  externalSortable = false,
  asyncRender = false,
  syncReturnValue = undefined,
} = {}) {
  const docListeners = new Map();
  let intervalCalls = 0;
  let perfObsCalls = 0;
  let mutationObsCalls = 0;
  let listReads = 0;

  const eventSource = {
    events: {},
    on(ev, fn) {
      if (!this.events[ev]) this.events[ev] = [];
      this.events[ev].push(fn);
    },
    makeFirst(ev, fn) {
      if (!this.events[ev]) this.events[ev] = [];
      this.events[ev].unshift(fn);
    },
    off(ev, fn) {
      const arr = this.events[ev];
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    },
    removeListener(ev, fn) {
      this.off(ev, fn);
    },
    emit(ev, ...args) {
      const arr = (this.events[ev] || []).slice();
      for (const fn of arr) fn(...args);
    },
  };

  function makeElement(id = "", tagName = "DIV") {
    const classes = new Set();
    const attrs = new Map();
    const el = {
      id,
      tagName,
      nodeType: 1,
      children: [],
      dataset: {},
      style: {},
      textContent: "",
      parentElement: null,
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
        toggle: (c, force) => {
          if (force === undefined) {
            if (classes.has(c)) classes.delete(c);
            else classes.add(c);
          } else if (force) classes.add(c);
          else classes.delete(c);
        },
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      removeAttribute: (k) => attrs.delete(k),
      matches: (sel) => {
        if (sel === "li[data-pm-identifier]") {
          return tagName === "LI" && Boolean(el.dataset.pmIdentifier);
        }
        return false;
      },
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel === ":scope > li") return el.children.filter((c) => c.tagName === "LI");
        return [];
      },
      getElementsByTagName: () => [],
      appendChild(child) {
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
      remove() {
        if (!el.parentElement) return;
        const idx = el.parentElement.children.indexOf(el);
        if (idx !== -1) el.parentElement.children.splice(idx, 1);
        el.parentElement = null;
      },
    };
    return el;
  }

  const head = makeElement("head", "HEAD");
  const body = makeElement("body", "BODY");
  const docEl = makeElement("html", "HTML");
  const listEl = makeElement("completion_prompt_manager_list", "UL");
  const mgrEl = makeElement("completion_prompt_manager", "DIV");
  mgrEl.appendChild(listEl);
  body.appendChild(mgrEl);

  const selectEl = makeElement("settings_preset_openai", "SELECT");
  selectEl.options = [{ text: "PresetA" }, { text: "PresetB" }, { text: "PresetC" }];
  selectEl.selectedIndex = 0;
  body.appendChild(selectEl);

  const byId = new Map([
    ["completion_prompt_manager_list", listEl],
    ["completion_prompt_manager", mgrEl],
    ["settings_preset_openai", selectEl],
  ]);

  const doc = {
    head,
    body,
    documentElement: docEl,
    readyState: "complete",
    createElement(tag) {
      return makeElement("", String(tag).toUpperCase());
    },
    getElementById(id) {
      if (byId.has(id)) return byId.get(id);
      for (const ch of head.children) if (ch.id === id) return ch;
      for (const ch of body.children) if (ch.id === id) return ch;
      return null;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(type, fn, opts) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
      opts?.signal?.addEventListener?.("abort", () => {
        docListeners.get(type)?.delete(fn);
      });
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
  };

  let handleCallsNative = 0;
  let refreshPosCallsNative = 0;

  function SortableCtor() {}
  SortableCtor.prototype.widgetFullName = "ui-sortable";
  SortableCtor.prototype._addClass = function (jqEls, cls) {
    if (!jqEls) return;
    for (let i = 0; i < jqEls.length; i++) jqEls[i]?.classList?.add?.(cls);
  };
  SortableCtor.prototype._removeClass = function (jqEls, cls) {
    if (!jqEls) return;
    for (let i = 0; i < jqEls.length; i++) jqEls[i]?.classList?.remove?.(cls);
  };
  SortableCtor.prototype._setHandleClassName = externalSortable
    ? function externalUniqueSort() {
        // uniqueSort completion_prompt_manager_list
        handleCallsNative += 1;
      }
    : function nativeSetHandle() {
        handleCallsNative += 1;
      };
  if (withRefreshPositions) {
    SortableCtor.prototype.refreshPositions = function nativeRefreshPositions() {
      refreshPosCallsNative += 1;
      return this;
    };
  }

  const jQuery = (arr) => makeJQ(arr);
  jQuery.uniqueSort = (arr) => Array.from(new Set(arr));
  jQuery.ui = { version: "1.13.2", sortable: SortableCtor };

  const chatCompletionSettings = {
    prompt_order: [
      {
        character_id: 100001,
        order: [
          { identifier: "p1", enabled: true },
          { identifier: "p2", enabled: false },
        ],
      },
    ],
  };

  let selectedPresetName = "PresetA";
  const renderCalls = [];
  const asyncOrderLog = [];
  let shouldThrowOnNextRender = false;
  let asyncDelayMs = 10;

  function buildSortableInstance({ dragging = false, helper = null, currentItem = null } = {}) {
    const inst = new SortableCtor();
    inst.element = makeJQ([listEl]);
    inst.options = { handle: ".drag-handle", disabled: false };
    inst.items = listEl.children.map((node) => ({
      instance: inst,
      item: makeJQ([node]),
    }));
    inst.dragging = dragging;
    inst.helper = helper;
    inst.currentItem = currentItem;
    return inst;
  }

  function applyDomList() {
    listEl.children = [];
    const order = chatCompletionSettings.prompt_order[0].order;
    for (const entry of order) {
      const li = makeElement("", "LI");
      li.dataset.pmIdentifier = entry.identifier;
      if (!entry.enabled) li.classList.add("completion_prompt_manager_prompt_disabled");
      listEl.appendChild(li);
    }
    const inst = buildSortableInstance();
    inst._setHandleClassName();
    if (typeof inst.refreshPositions === "function") inst.refreshPositions(false);
  }

  applyDomList();
  let kids = listEl.children;
  Object.defineProperty(listEl, "children", { get() { listReads++; return kids; }, set(v) { kids = v; } });

  class SyncVoidPromptManager {
    render(afterTryGenerate = true, ...extra) {
      if (shouldThrowOnNextRender) {
        shouldThrowOnNextRender = false;
        throw new Error("simulated render failure");
      }
      renderCalls.push({
        afterTryGenerate,
        argCount: arguments.length,
        extra,
        preset: selectedPresetName,
      });
      applyDomList();
    }
  }

  class AsyncPromptManager {
    async render(afterTryGenerate = true, ...extra) {
      const seq = renderCalls.length + 1;
      const presetSnap = selectedPresetName;
      asyncOrderLog.push(`start:${seq}:${presetSnap}:${afterTryGenerate}`);
      if (shouldThrowOnNextRender) {
        shouldThrowOnNextRender = false;
        throw new Error("simulated async render failure");
      }
      await new Promise((r) => setTimeout(r, asyncDelayMs));
      renderCalls.push({
        afterTryGenerate,
        argCount: arguments.length,
        extra,
        preset: presetSnap,
      });
      applyDomList();
      asyncOrderLog.push(`end:${seq}:${presetSnap}:${afterTryGenerate}`);
      return { seq, preset: presetSnap, afterTryGenerate, count: listEl.children.length };
    }
  }

  class SyncValuePromptManager {
    render(afterTryGenerate = true) {
      renderCalls.push({ afterTryGenerate, argCount: arguments.length, extra: [], preset: selectedPresetName });
      applyDomList();
      return syncReturnValue;
    }
  }

  const promptManager = asyncRender
    ? new AsyncPromptManager()
    : syncReturnValue !== undefined
      ? new SyncValuePromptManager()
      : new SyncVoidPromptManager();

  const ctx = {
    eventSource,
    event_types: {
      OAI_PRESET_CHANGED_BEFORE: "oai_preset_changed_before",
      OAI_PRESET_CHANGED_AFTER: "oai_preset_changed_after",
      PRESET_CHANGED: "preset_changed",
      CHAT_CHANGED: "chat_id_changed",
    },
    chatCompletionSettings,
    getPresetManager: (api) => (api === "openai" ? { getSelectedPresetName: () => selectedPresetName } : null),
    ...(withContextPm ? { promptManager } : {}),
  };

  const storage = new Map();
  const win = {
    document: doc,
    location: { href: "http://127.0.0.1:8000/", origin: "http://127.0.0.1:8000" },
    performance: {
      now: () => performance.now(),
      timeOrigin: Date.now(),
      getEntriesByType: (t) =>
        t === "resource" ? [{ name: "http://127.0.0.1:8000/scripts/openai.js?v=1.19.0" }] : [],
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    jQuery,
    $: jQuery,
    AbortController,
    Response,
    Blob,
    TextEncoder,
    queueMicrotask,
    setTimeout: (...a) => setTimeout(...a),
    clearTimeout: (id) => clearTimeout(id),
    setInterval: (...a) => {
      intervalCalls += 1;
      return setInterval(...a);
    },
    clearInterval: (id) => clearInterval(id),
    requestAnimationFrame: (cb) => setTimeout(() => cb(performance.now()), 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    MutationObserver: class FakeMO {
      constructor(cb) {
        mutationObsCalls += 1;
        this.cb = cb;
      }
      observe() {}
      disconnect() {}
      takeRecords() { return []; }
    },
    PerformanceObserver: Object.assign(
      class FakePO {
        constructor(cb) {
          perfObsCalls += 1;
          this.cb = cb;
        }
        observe() {}
        disconnect() {}
        takeRecords() { return []; }
      },
      { supportedEntryTypes: ["longtask"] }
    ),
    SillyTavern: { getContext: () => ctx },
    fetch: async () => new Response("{}", { status: 200 }),
  };

  return {
    win,
    doc,
    ctx,
    eventSource,
    promptManager,
    SortableCtor,
    listEl,
    renderCalls,
    asyncOrderLog,
    buildSortableInstance,
    setThrowNextRender(v) {
      shouldThrowOnNextRender = Boolean(v);
    },
    setAsyncDelay(ms) {
      asyncDelayMs = ms;
    },
    setSelectedPreset(name, order) {
      selectedPresetName = name;
      chatCompletionSettings.prompt_order[0].order = order;
    },
    counters: () => ({
      handleCallsNative,
      refreshPosCallsNative,
      intervalCalls,
      perfObsCalls,
      mutationObsCalls,
      listReads,
    }),
  };
}

function withFakeGlobals(win, doc, fn) {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = win;
  globalThis.document = doc;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prevWin === undefined) delete globalThis.window;
      else globalThis.window = prevWin;
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
    });
}


const wait = ms => new Promise(r => setTimeout(r, ms));

test("native render and geometry untouched, actual 1.19 preset events and rapid switches", async () => {
  const h = createFakeHost({ withContextPm: true });
  await withFakeGlobals(h.win,h.doc,async () => {
    const suite = createTurboSuite(), api = suite._lifecycleTestApi;
    const render = h.promptManager.render, refresh = h.SortableCtor.prototype.refreshPositions;
    suite.setPresetBoostEnabled(true);
    try {
      assert.equal(h.promptManager.render, render);
      assert.equal(h.SortableCtor.prototype.refreshPositions, refresh);
      assert.equal(h.counters().perfObsCalls, 0);
      h.eventSource.emit("preset_changed", {apiId:"textgenerationwebui",name:"other"});
      assert.equal(api.getPresetBoostState().currentSwitch,null);
      h.eventSource.emit("oai_preset_changed_before",{preset:{prompts:[]},presetName:"PresetB"});
      h.setSelectedPreset("PresetB",[{identifier:"b",enabled:true}]);
      h.eventSource.emit("oai_preset_changed_after");
      h.eventSource.emit("preset_changed",{apiId:"openai",name:"PresetB"});
      h.eventSource.emit("oai_preset_changed_before",{preset:{prompts:[]},presetName:"PresetC"});
      h.setSelectedPreset("PresetC",[{identifier:"c",enabled:false}]);
      h.eventSource.emit("oai_preset_changed_after");
      assert.equal(api.getPresetBoostState().currentSwitch.presetName,"PresetC");
      h.promptManager.render(false);
      h.promptManager.render(true,{custom:1});
      assert.deepEqual(h.renderCalls.map(c => c.afterTryGenerate),[false,true]);
      assert.ok(h.counters().refreshPosCallsNative >= 3);
      await wait(650);
      assert.equal(api.getPresetBoostState().lastSwitch.presetName,"PresetC");
      assert.equal(api.getPresetBoostState().lastSwitch.domSynced,true);
    } finally { suite.cleanup(); }
  });
});

test("same identifiers but different enabled state and inactive profile must not settle", async () => {
  const h = createFakeHost();
  await withFakeGlobals(h.win,h.doc,async () => {
    const suite = createTurboSuite(), api = suite._lifecycleTestApi;
    suite.setPresetBoostEnabled(true);
    try {
      h.eventSource.emit("oai_preset_changed_before",{presetName:"PresetB",preset:{}});
      h.ctx.chatCompletionSettings.prompt_order.push({character_id:99,order:[{identifier:"p1",enabled:true},{identifier:"p2",enabled:false}]});
      h.setSelectedPreset("PresetB",[{identifier:"p1",enabled:false},{identifier:"p2",enabled:true}]);
      h.eventSource.emit("oai_preset_changed_after");
      assert.equal(api.readPresetGroundTruth().isSynced,false);
      assert.equal(api.readPresetGroundTruth().enabledCount,1);
      await wait(510);
      assert.equal(api.getPresetBoostState().lastSwitch,null);
      h.promptManager.render(false);
      await wait(650);
      assert.equal(api.getPresetBoostState().lastSwitch.domSynced,true);
      assert.equal(api.getPresetBoostState().lastSwitch.longTaskCount,null);
      assert.match(api.buildPresetDiagMarkdown(), /未采集/);
    } finally { suite.cleanup(); }
  });
});

test("578 token activity notifications do not scan 578-row prompt list per request", async () => {
  const h = createFakeHost();
  await withFakeGlobals(h.win,h.doc,async () => {
    const suite = createTurboSuite(), api = suite._lifecycleTestApi;
    suite.setPresetBoostEnabled(true);
    try {
      h.eventSource.emit("oai_preset_changed_before",{presetName:"large",preset:{}});
      h.setSelectedPreset("large",Array.from({length:578},(_,i)=>({identifier:"p"+i,enabled:i%2===0})));
      h.eventSource.emit("oai_preset_changed_after");
      h.promptManager.render(false);
      const before=h.counters().listReads;
      for(let i=0;i<578;i++) api.notePresetTokenForTest(true);
      assert.equal(h.counters().listReads,before);
      await wait(75);
      assert.ok(h.counters().listReads-before < 15);
      await wait(600);
      assert.equal(api.getPresetBoostState().lastSwitch.tokTotal,578);
      assert.equal(api.getPresetBoostState().lastSwitch.promptCount,578);
    } finally { suite.cleanup(); }
  });
});

test("preserves async or throwing third-party renders unchanged", async () => {
  const h = createFakeHost({withContextPm:true,asyncRender:true});
  await withFakeGlobals(h.win,h.doc,async () => {
    const suite=createTurboSuite();
    suite.setPresetBoostEnabled(true);
    try {
      h.eventSource.emit("oai_preset_changed_before",{presetName:"B",preset:{}});
      const [a,b]=await Promise.all([h.promptManager.render(false),h.promptManager.render(true)]);
      assert.equal(a.afterTryGenerate,false); assert.equal(b.afterTryGenerate,true);
      h.setThrowNextRender(true);
      await assert.rejects(h.promptManager.render(false),/simulated async render failure/);
    } finally {suite.cleanup();}
  });
});

test("tracks companion reloadCurrentChat and settings save counts, calibrates row height, and restores cleanly", async () => {
  const h = createFakeHost({ withContextPm: true });
  let reloadRuns = 0;
  const origReload = async () => { reloadRuns += 1; return "reloaded"; };
  h.ctx.reloadCurrentChat = origReload;
  const origQsa = h.listEl.querySelectorAll.bind(h.listEl);
  h.listEl.querySelectorAll = (sel) => {
    if (sel === "li:not(.pfg-heading)") {
      return h.listEl.children.map((li) => ({ getBoundingClientRect: () => ({ height: 42 }) }));
    }
    return origQsa(sel);
  };
  const props = new Map();
  h.doc.documentElement.style.setProperty = (k, v) => props.set(k, v);
  h.doc.documentElement.style.removeProperty = (k) => props.delete(k);

  await withFakeGlobals(h.win, h.doc, async () => {
    const suite = createTurboSuite();
    const api = suite._lifecycleTestApi;
    suite.setPresetBoostEnabled(true);
    try {
      assert.notEqual(h.ctx.reloadCurrentChat, origReload);
      h.eventSource.emit("oai_preset_changed_before", { presetName: "PresetB", preset: {} });
      h.setSelectedPreset("PresetB", [{ identifier: "b1", enabled: true }, { identifier: "b2", enabled: true }]);
      h.eventSource.emit("oai_preset_changed_after");
      const ret = await h.ctx.reloadCurrentChat();
      assert.equal(ret, "reloaded");
      assert.equal(reloadRuns, 1);
      await h.win.fetch("/api/settings/save", { method: "POST", body: "{}" });
      h.promptManager.render(false);
      await wait(620);
      const last = api.getPresetBoostState().lastSwitch;
      assert.equal(last.reloadChatCalls, 1);
      assert.equal(last.settingsSaveCalls, 1);
      assert.equal(props.get("--ft-pm-item-h"), "42px");
      assert.match(api.buildPresetDiagMarkdown(), /reloadCurrentChat 1 次/);
    } finally {
      suite.cleanup();
    }
    assert.equal(h.ctx.reloadCurrentChat, origReload);
    assert.equal(props.has("--ft-pm-item-h"), false);
  });
});
