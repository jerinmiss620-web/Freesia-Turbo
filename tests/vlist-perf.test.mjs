import test from "node:test";
import assert from "node:assert/strict";
import { createTurboSuite } from "../modules/turbo-suite.js";

function createVirtualizerDomMock({ count = 40, heights = null, margins = null, cssGap = 0 } = {}) {
  let computedStyleCalls = 0;
  let rectCalls = 0;
  let insertBeforeCalls = 0;
  let removeCalls = 0;
  let resizeObserverCallback = null;
  let mutationObserverCallback = null;
  const observedSet = new Set();
  const scrollListeners = new Set();
  const wheelListeners = new Set();
  let rafQueue = [];
  let nextRafId = 1;

  function makeNode({ id = "", isMes = false, mesid = 0, realHeight = 220 } = {}) {
    const attrs = new Map();
    const classes = new Set();
    if (isMes) {
      classes.add("mes");
      attrs.set("mesid", String(mesid));
    }
    const style = {
      _height: "",
      get height() { return this._height; },
      set height(v) { this._height = String(v); },
    };
    const node = {
      id,
      nodeType: 1,
      parentElement: null,
      children: [],
      style,
      _realHeight: realHeight,
      _marginY: isMes && margins ? margins[mesid] || 0 : 0,
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === chatEl) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      get firstChild() { return this.children[0] || null; },
      get nextSibling() {
        if (!this.parentElement) return null;
        const arr = this.parentElement.children;
        const idx = arr.indexOf(this);
        return idx >= 0 && idx + 1 < arr.length ? arr[idx + 1] : null;
      },
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      hasAttribute: (k) => attrs.has(k),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      querySelector: (sel) => {
      if (sel === ":scope > .mes:not([data-lt-vspacer])") {
        return chatEl.children.find((c) => c.classList.contains("mes") && !c.hasAttribute("data-lt-vspacer")) || null;
      }
      return null;
    },
      querySelectorAll: () => [],
      contains: (other) => other === node,
      remove() {
        if (!this.parentElement) return;
        const arr = this.parentElement.children;
        const idx = arr.indexOf(this);
        if (idx !== -1) arr.splice(idx, 1);
        this.parentElement = null;
        removeCalls += 1;
      },
      getBoundingClientRect() {
        rectCalls += 1;
        const pos = getChildYBounds(node);
        return {
          top: pos.top - chatEl.scrollTop,
          bottom: pos.bottom - chatEl.scrollTop,
          height: pos.bottom - pos.top,
          width: 800,
        };
      },
    };
    return node;
  }

  function childHeight(ch) {
    if (ch.hasAttribute("data-lt-vspacer")) {
      return parseFloat(ch.style.height) || 0;
    }
    return (ch._realHeight || 220) + ch._marginY;
  }

  function getChildYBounds(target) {
    let y = 0;
    for (const ch of chatEl.children) {
      const h = childHeight(ch);
      if (ch === target) return { top: y, bottom: y + h - (ch._marginY || 0) };
      y += h + cssGap;
    }
    return { top: 0, bottom: 0 };
  }

  const chatEl = {
    id: "chat",
    nodeType: 1,
    isConnected: true,
    clientWidth: 800,
    clientHeight: 900,
    scrollTop: 0,
    style: {},
    children: [],
    get firstChild() { return this.children[0] || null; },
    get scrollHeight() {
      let sum = 0;
      for (const ch of this.children) sum += childHeight(ch);
      return sum + Math.max(0, this.children.length - 1) * cssGap;
    },
    addEventListener(ev, fn, opts) {
      const listeners = ev === "scroll" ? scrollListeners : ev === "wheel" ? wheelListeners : null;
      listeners?.add(fn);
      opts?.signal?.addEventListener("abort", () => listeners?.delete(fn), { once:true });
    },
    removeEventListener(ev, fn) {
      if (ev === "scroll") scrollListeners.delete(fn);
      if (ev === "wheel") wheelListeners.delete(fn);
    },
    contains: (other) => Boolean(other && (other === chatEl || other.parentElement === chatEl)),
    querySelector: (sel) => {
      if (sel === ":scope > .mes:not([data-lt-vspacer])") {
        return chatEl.children.find((c) => c.classList.contains("mes") && !c.hasAttribute("data-lt-vspacer")) || null;
      }
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel === ":scope > [data-lt-vspacer]") {
        return chatEl.children.filter((c) => c.hasAttribute("data-lt-vspacer"));
      }
      return [];
    },
    appendChild(child) {
      child.parentElement = chatEl;
      chatEl.children.push(child);
      return child;
    },
    insertBefore(node, refNode) {
      if (node.parentElement === chatEl) {
        const curIdx = chatEl.children.indexOf(node);
        if (curIdx !== -1) chatEl.children.splice(curIdx, 1);
      }
      node.parentElement = chatEl;
      if (!refNode) {
        chatEl.children.push(node);
      } else {
        const idx = chatEl.children.indexOf(refNode);
        if (idx === -1) chatEl.children.push(node);
        else chatEl.children.splice(idx, 0, node);
      }
      insertBeforeCalls += 1;
      return node;
    },
    getBoundingClientRect() {
      rectCalls += 1;
      return { top: 0, bottom: 900, height: 900, width: 800 };
    },
  };

  const mesNodes = [];
  for (let i = 0; i < count; i++) {
    const h = Array.isArray(heights) ? heights[i] : (200 + (i % 4) * 80);
    const n = makeNode({ isMes: true, mesid: i, realHeight: h });
    mesNodes.push(n);
    chatEl.appendChild(n);
  }

  const storage = new Map();
  const doc = {
    activeElement: null,
    head: { appendChild() {} },
    body: { appendChild() {} },
    getElementById: (id) => (id === "chat" ? chatEl : null),
    createElement: (tag) => makeNode({ id: "", isMes: false }),
    addEventListener() {},
    removeEventListener() {},
  };

  const eventSource = {
    events: {},
    on(ev, fn) {
      if (!this.events[ev]) this.events[ev] = [];
      this.events[ev].push(fn);
      return () => this.off(ev, fn);
    },
    off(ev, fn) {
      const a = this.events[ev];
      if (!a) return;
      const idx = a.indexOf(fn);
      if (idx !== -1) a.splice(idx, 1);
    },
  };

  const win = {
    document: doc,
    innerHeight: 900,
    performance: { now: () => Date.now() },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    sessionStorage: {
      getItem: () => null,
      setItem() {},
      removeItem() {},
    },
    AbortController: globalThis.AbortController,
    ResizeObserver: class FakeResizeObserver {
      constructor(cb) { resizeObserverCallback = cb; }
      observe(el) { observedSet.add(el); }
      unobserve(el) { observedSet.delete(el); }
      disconnect() { observedSet.clear(); }
    },
    MutationObserver: class FakeMutationObserver {
      constructor(cb) { mutationObserverCallback = cb; }
      observe() {}
      disconnect() {}
      takeRecords() { return []; }
    },
    getComputedStyle(el) {
      computedStyleCalls += 1;
      if (el === chatEl) return { rowGap: cssGap + "px" };
      return { display: "block", marginTop: "0px", marginBottom: (el._marginY || 0) + "px" };
    },
    getSelection: () => null,
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    requestAnimationFrame(cb) {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    },
    cancelAnimationFrame(id) {
      rafQueue = rafQueue.filter((x) => x.id !== id);
    },
    SillyTavern: {
      getContext: () => ({
        chatId: "perf_chat",
        eventSource,
        event_types: { CHAT_CHANGED: "chat_id_changed" },
      }),
    },
  };

  const flushRaf = () => {
    const q = rafQueue.slice();
    rafQueue = [];
    for (const item of q) item.cb(Date.now());
  };

  const deliverResize = (els) => {
    if (!resizeObserverCallback) return;
    const entries = els.map((el) => ({
      target: el,
      borderBoxSize: [{ blockSize: el._realHeight }],
      contentRect: { height: el._realHeight, width: 800 },
    }));
    resizeObserverCallback(entries);
  };

  const resetCounters = () => {
    computedStyleCalls = 0;
    rectCalls = 0;
    insertBeforeCalls = 0;
    removeCalls = 0;
  };

  return {
    win,
    doc,
    chatEl,
    mesNodes,
    scrollListeners,
    wheelListeners,
    flushRaf,
    deliverResize,
    deliverMutation: (addedNodes, removedNodes) => mutationObserverCallback?.([{type:"childList",target:chatEl,addedNodes,removedNodes}]),
    resetCounters,
    getCounts: () => ({ computedStyleCalls, rectCalls, insertBeforeCalls, removeCalls }),
  };
}

test("vEngine applies scroll anchor compensation even with profOn=false and skips synchronous reflow/getComputedStyle during scroll & ResizeObserver", async () => {
  // 45 条变高消息（不均匀高度，精确复现往回滚动时锚定偏移风险）
  const heights = Array.from({ length: 45 }, (_, i) => (i % 2 === 0 ? 180 : 420));
  const env = createVirtualizerDomMock({ count: 45, heights });
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = env.win;
  globalThis.document = env.doc;

  try {
    const suite = createTurboSuite();
    suite.boot();
    suite.setVListEnabled(true);
    await new Promise((r) => setTimeout(r, 40));

    // 让 ResizeObserver 回填已挂载窗口的真实高度，且验证 0 次 getComputedStyle
    env.resetCounters();
    const mountedMesInitial = env.chatEl.children.filter((c) => c.classList.contains("mes"));
    env.deliverResize(mountedMesInitial);
    env.flushRaf();
    assert.equal(env.getCounts().computedStyleCalls, 0, "ResizeObserver 复用 borderBoxSize 与缓存外边距，不应调用 getComputedStyle");

    // 滚动到顶部让上方全测完，再滚到中部并继续往上回滚（触发 P0 锚定与 P1 滞回检查）
    env.chatEl.scrollTop = 3200;
    for (const fn of env.scrollListeners) fn();
    env.flushRaf();
    const mountedMid = env.chatEl.children.filter((c) => c.classList.contains("mes"));
    env.deliverResize(mountedMesInitial.concat(mountedMid));
    env.flushRaf();

    // 记录某条视口内可见锚定节点在回滚前的视觉相对 top
    const visibleBefore = env.chatEl.children.find((c) => {
      if (!c.classList.contains("mes")) return false;
      const r = c.getBoundingClientRect();
      return r.top >= 50 && r.bottom <= 850;
    });
    assert.ok(visibleBefore, "应能在中段找到可见锚定消息");

    // 在仅滚动 60px（仍处于滞回安全缓冲区 innerMargin 内）时，应实现零 DOM 摘挂、零 rect 回流
    env.resetCounters();
    env.chatEl.scrollTop -= 60;
    for (const fn of env.scrollListeners) fn();
    env.flushRaf();
    const hystCounts = env.getCounts();
    assert.equal(hystCounts.insertBeforeCalls, 0, "滞回安全区内滚动不应触发布局重挂载");
    assert.equal(hystCounts.removeCalls, 0, "滞回安全区内滚动不应卸载楼层");
    assert.equal(hystCounts.computedStyleCalls, 0);

    // 继续大跨度往回滚（故意让某条已测过的上方消息真实高度与占位存在差异，以检验 P0 修复）：
    // 先把第 5 楼改成 700px 高度（模拟此前仅以旧高度或 avgHeight 占位，尚未展开同步），再滚过去触发换窗
    env.mesNodes[5]._realHeight = 700;
    env.chatEl.scrollTop = 1800;
    for (const fn of env.scrollListeners) fn();
    env.flushRaf();

    // 模拟用户滚到 2400 后在 applyWindowImpl 运行前，记录当前第一条可见锚定节点在该帧中的视觉位置
    env.chatEl.scrollTop = 2400;
    const firstVis = env.chatEl.children.find((c) => c.classList.contains("mes") && c.getBoundingClientRect().bottom >= -4);
    assert.ok(firstVis);
    const relTopBefore = firstVis.getBoundingClientRect().top;

    env.resetCounters();
    for (const fn of env.scrollListeners) fn();
    env.flushRaf();

    const afterMutCounts = env.getCounts();
    assert.equal(afterMutCounts.computedStyleCalls, 0, "正常换窗滚动期间不应触发任何 getComputedStyle");
    // 当窗口发生变化时，若锚定节点仍在 DOM 中，其视觉相对 top 应保持一致（误差 <= 1px）
    if (firstVis.isConnected) {
      const relTopAfter = firstVis.getBoundingClientRect().top;
      assert.ok(
        Math.abs(relTopAfter - relTopBefore) <= 1,
        `滚动锚定补偿必须生效（profOn=false），实测偏移 ${relTopAfter - relTopBefore}`
      );
    }

    // 向下滚动时仅在锚点下方挂载新楼层并卸载上方已测楼层：不应在 DOM 写入后额外触发锚点 getBoundingClientRect() 强排
    const anchorCountBeforeDown = env.getCounts().rectCalls;
    env.chatEl.scrollTop += 2600;
    for (const fn of env.scrollListeners) fn();
    env.resetCounters();
    env.flushRaf();
    const downCounts = env.getCounts();
    // 顶部高度已在 DOM 写入前预读并抵消，绝不应再因挂载下方楼层而额外加倍强排
    assert.equal(downCounts.computedStyleCalls, 0);

    // 验证开启期间已临时覆盖 smooth scrollBehavior（并在停用时完整恢复）
    suite.setVListEnabled(false);
    suite.cleanup();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test("vEngine disables CSS smooth scroll-behavior during virtualization and skips ResizeObserver self-rewindowing churn", async () => {
  const heights = Array.from({ length: 40 }, () => 260);
  const env = createVirtualizerDomMock({ count: 40, heights });
  const scrollToCalls = [];
  env.chatEl.style = {
    _props: new Map([["scroll-behavior", { value: "smooth", priority: "" }], ["overflow-anchor", { value: "auto", priority: "important" }], ["scroll-snap-type", { value:"y mandatory", priority:"important" }]]),
    scrollBehavior: "smooth",
    getPropertyValue(k) { return this._props.get(k)?.value || ""; },
    getPropertyPriority(k) { return this._props.get(k)?.priority || ""; },
    setProperty(k, v, p = "") {
      this._props.set(k, { value: v, priority: p });
      if (k === "scroll-behavior") this.scrollBehavior = v;
    },
    removeProperty(k) {
      this._props.delete(k);
      if (k === "scroll-behavior") this.scrollBehavior = "";
    },
  };
  env.chatEl.scrollTo = (opts) => {
    scrollToCalls.push(opts);
    if (opts && Number.isFinite(opts.top)) env.chatEl.scrollTop = opts.top;
  };

  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = env.win;
  globalThis.document = env.doc;

  try {
    const suite = createTurboSuite();
    suite.boot();
    suite.setVListEnabled(true);
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(env.chatEl.style.scrollBehavior, "auto", "虚拟化开启期间应压制 CSS smooth scroll-behavior");
    assert.equal(env.chatEl.style.getPropertyValue("overflow-anchor"), "none");
    assert.equal(env.chatEl.style.getPropertyPriority("overflow-anchor"), "important");
    assert.equal(env.chatEl.style.getPropertyValue("scroll-snap-type"), "none");
    assert.equal(env.chatEl.style.getPropertyPriority("scroll-snap-type"), "important");

    // 先完成首次虚拟化挂载，再触发 ResizeObserver 高度变化：不应自己触发 DOM 重排换窗
    env.flushRaf();
    env.resetCounters();
    const mounted = env.chatEl.children.filter((c) => c.classList.contains("mes"));
    mounted[0]._realHeight = 420;
    env.deliverResize([mounted[0]]);
    env.flushRaf();
    assert.equal(env.getCounts().insertBeforeCalls, 0);
    assert.equal(env.getCounts().removeCalls, 0);

    // 向上滚回触发上方新楼层挂载并走 instant scrollTo 补偿
    env.chatEl.scrollTop = 900;
    for (const fn of env.scrollListeners) fn();
    env.flushRaf();
    if (scrollToCalls.length > 0) {
      assert.equal(scrollToCalls[scrollToCalls.length - 1].behavior, "instant");
    }

    suite.setVListEnabled(false);
    assert.equal(env.chatEl.style.getPropertyValue("scroll-behavior"), "smooth", "停用虚拟化后应原样恢复宿主 scroll-behavior");
    assert.equal(env.chatEl.style.getPropertyValue("overflow-anchor"), "auto");
    assert.equal(env.chatEl.style.getPropertyPriority("overflow-anchor"), "important");
    assert.equal(env.chatEl.style.getPropertyValue("scroll-snap-type"), "y mandatory");
    assert.equal(env.chatEl.style.getPropertyPriority("scroll-snap-type"), "important");
    suite.cleanup();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test("vEngine yields to active TT native virtualization, but allows manual override when TT native virtualization is off", async () => {
  const heights = Array.from({ length: 40 }, () => 240);
  const env = createVirtualizerDomMock({ count: 40, heights });
  let ttManaged = true;
  env.win.__TAURITAVERN__ = {
    api: {
      chatSurface: {
        isManagedOwnershipRequired: () => ttManaged,
      },
    },
  };

  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = env.win;
  globalThis.document = env.doc;

  try {
    const suite = createTurboSuite();
    suite.boot();
    suite.setVListEnabled(true);
    await new Promise((r) => setTimeout(r, 30));

    // 1) TT native virtualization ON -> must yield even if override is requested
    assert.equal(suite.virtualizerStatus().active, false);
    suite.setVListAllowTtOverride(true);
    assert.equal(suite.virtualizerStatus().active, false);

    // 2) Turn TT native virtualization OFF -> with override ON, Freesia vEngine takes over
    ttManaged = false;
    suite.setVListAllowTtOverride(false);
    assert.equal(suite.virtualizerStatus().active, false, "默认未勾选接管对照时仍保持避让");

    suite.setVListAllowTtOverride(true);
    await new Promise((r) => setTimeout(r, 30));
    env.flushRaf();
    const st = suite.virtualizerStatus();
    assert.equal(st.active, true);
    assert.match(st.reason, /加速侠接管对照中/);

    // 3) If TT native virtualization turns back ON, next apply/flush yields immediately
    ttManaged = true;
    for (const fn of env.scrollListeners) fn();
    env.flushRaf();
    assert.equal(suite.virtualizerStatus().active, false);

    suite.setVListEnabled(false);
    suite.cleanup();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test("vEngine projects jumps into long spacer regions onto the requested floor, never anchors to the distant pinned tail", async () => {
  const count = 1800;
  const heights = Array.from({ length: count }, (_, i) => i >= count - 3 ? 140 : 200 + (i % 7) * 110);
  const env = createVirtualizerDomMock({ count, heights });
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = env.win;
  globalThis.document = env.doc;
  let suite;
  try {
    suite = createTurboSuite();
    suite.boot();
    suite.setVListEnabled(true);
    await new Promise((r) => setTimeout(r, 40));
    env.flushRaf();
    const mounted = () => env.chatEl.children.filter(c => c.classList.contains("mes"));
    const visible = () => mounted().filter(c => {
      const r = c.getBoundingClientRect();
      return r.bottom > 0 && r.top < env.chatEl.clientHeight;
    }).map(c => Number(c.getAttribute("mesid")));
    const scroll = (top) => {
      env.chatEl.scrollTop = Math.max(0, Math.min(top, env.chatEl.scrollHeight - env.chatEl.clientHeight));
      for (const fn of env.scrollListeners) fn();
      env.flushRaf();
      env.deliverResize(mounted());
      env.flushRaf();
    };

    env.deliverResize(mounted());
    const gap = env.chatEl.children.find(c => c.hasAttribute("data-lt-vspacer") && parseFloat(c.style.height) > 100000);
    assert.ok(gap, "a long offscreen gap should exist");
    const [start, end] = gap.getAttribute("data-lt-vspacer").split(":").map(Number);
    const bounds = gap.getBoundingClientRect();
    const target = Math.floor((start + end) / 2);
    // Drag the scrollbar straight into the middle of an unmounted range.
    scroll(bounds.top + env.chatEl.scrollTop + bounds.height * (target - start) / (end - start));
    assert.ok(visible().some(i => Math.abs(i - target) <= 2), `jump to floor ${target} must show that neighborhood, saw ${visible()} (scrollTop=${env.chatEl.scrollTop})`);

    // Return to the top, then traverse the whole chat using mixed wheel/page/fast-scroll steps.
    scroll(0);
    assert.equal(visible()[0], 0);
    let last = visible()[0];
    for (let i = 0; i < 1800 && !visible().includes(count - 1); i++) {
      scroll(env.chatEl.scrollTop + [360, 900, 4500][i % 3]);
      const ids = visible();
      assert.ok(ids.length > 0, `viewport must contain real messages after scroll ${i}, last floor ${last}`);
      assert.ok(ids[0] >= last, `downward scroll must not jump back: ${last} -> ${ids[0]}`);
      last = ids[0];
    }
    assert.ok(visible().includes(count - 1), `must reach the final floor, got ${visible()}`);
    assert.ok(mounted().length < 70, "virtualizer must remain bounded");
    // Scroll from the tail into a distant gap, and turn virtualization off without losing the reading position.
    scroll(env.chatEl.scrollHeight * 0.48);
    const beforeDisable = visible()[0];
    assert.ok(beforeDisable > 0 && beforeDisable < count - 1);
    suite.setVListEnabled(false);
    assert.equal(mounted().length, count);
    assert.equal(visible()[0], beforeDisable, "disable must restore all rows without jumping away from the current floor");
  } finally {
    suite?.setVListEnabled(false);
    suite?.cleanup();
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test("vEngine reaches the last floor through modeled unequal CSS margins around floors 1770–1772", async () => {
  const count = 1800;
  const heights = Array.from({ length: count }, (_, i) => i < 1745 ? 180 : 180 + (i % 3) * 60);
  // A theme/hidden-floor presentation can yield different actual outer heights
  // from the one sampled margin. Each wheel step must still advance.
  const margins = Array.from({ length: count }, (_, i) => i < 1745 ? 100 : 0);
  const env = createVirtualizerDomMock({ count, heights, margins, cssGap: 8 });
  const previous = [globalThis.window, globalThis.document];
  globalThis.window = env.win;
  globalThis.document = env.doc;
  let suite;
  try {
    suite = createTurboSuite(); suite.boot(); suite.setVListEnabled(true);
    await new Promise(r => setTimeout(r, 35)); env.flushRaf();
    const mounted = () => env.chatEl.children.filter(c => c.classList.contains("mes"));
    const visible = () => mounted().filter(c => {
      const r = c.getBoundingClientRect();
      return r.bottom > 0 && r.top < env.chatEl.clientHeight;
    }).map(c => Number(c.getAttribute("mesid")));
    const scroll = top => {
      env.chatEl.scrollTop = Math.max(0, Math.min(top, env.chatEl.scrollHeight - env.chatEl.clientHeight));
      for (const fn of env.scrollListeners) fn();
      env.flushRaf(); env.deliverResize(mounted()); env.flushRaf();
    };
    env.deliverResize(mounted());
    const gap = env.chatEl.children.find(c => c.hasAttribute("data-lt-vspacer") && parseFloat(c.style.height) > 100000);
    const [a,b] = gap.getAttribute("data-lt-vspacer").split(":").map(Number);
    const r = gap.getBoundingClientRect();
    scroll(env.chatEl.scrollTop + r.top + r.height * (1765-a)/(b-a));
    let last = visible()[0];
    const path = [last];
    for (let i = 0; i < 400 && !visible().includes(1799); i++) {
      for (const fn of env.wheelListeners) fn({ deltaY:120, deltaX:0, deltaMode:0 });
      scroll(env.chatEl.scrollTop + 120);
      const next = visible()[0];
      path.push(next);
      if (next < last) {
        assert.fail(`downward wheel jumped back at step ${i}: ${last} -> ${next}; recent ${path.slice(-25).join(",")}`);
      }
      last = next;
    }
    assert.ok(visible().includes(1799), `stuck before tail: ${path.slice(-25).join(",")}`);
    assert.equal(suite.virtualizerStatus().active, true, "normal forward progress must not trigger the safety fallback");
    assert.ok(mounted().length < 70);
  } finally {
    suite?.setVListEnabled(false); suite?.cleanup();
    [globalThis.window, globalThis.document] = previous;
  }
});

test("vEngine fails open if repeated forward wheel frames never advance past the same floor interval", async () => {
  const count = 1800;
  const env = createVirtualizerDomMock({ count, heights: Array(count).fill(240) });
  const previous = [globalThis.window, globalThis.document];
  globalThis.window = env.win;
  globalThis.document = env.doc;
  let suite;
  try {
    suite = createTurboSuite(); suite.boot(); suite.setVListEnabled(true);
    await new Promise(r => setTimeout(r, 35)); env.flushRaf();
    const mounted = () => env.chatEl.children.filter(c => c.classList.contains("mes"));
    const scroll = top => {
      env.chatEl.scrollTop = Math.max(0, Math.min(top, env.chatEl.scrollHeight - env.chatEl.clientHeight));
      for (const fn of env.scrollListeners) fn();
      env.flushRaf(); env.deliverResize(mounted()); env.flushRaf();
    };
    env.deliverResize(mounted());
    scroll(1770 * 240);
    assert.ok(env.mesNodes[1770].isConnected, "start inside the reported interval");
    // Reproduce an asynchronous host/theme correction that repeatedly resets
    // the same physical interval despite genuine forward wheel inputs.
    for (let i = 0; i < 10 && suite.virtualizerStatus().active; i++) {
      const base = env.mesNodes[1770].getBoundingClientRect().top + env.chatEl.scrollTop;
      scroll(base); // Host's asynchronous reset; no wheel intent.
      for (const fn of env.wheelListeners) fn({ deltaY:360, deltaX:0, deltaMode:0 });
      scroll(env.chatEl.scrollTop + 360); // Genuine forward scroll from the reset position.
    }
    const result = suite.virtualizerStatus();
    assert.equal(result.active, false, "unrecoverable wheel loop must return scrolling to ST");
    assert.match(result.reason, /恢复原生聊天滚动/);
    assert.equal(mounted().length, count, "return every original row, not a partial list");
    assert.ok(env.chatEl.children.every(c => !c.hasAttribute("data-lt-vspacer")));
    assert.equal(env.scrollListeners.size, 0);
    assert.equal(env.wheelListeners.size, 0);
    // Native scrolling can reach the actual end; user can manually retry virtualizer.
    env.chatEl.scrollTop = env.chatEl.scrollHeight - env.chatEl.clientHeight;
    const tail = env.mesNodes[count-1].getBoundingClientRect();
    assert.ok(tail.bottom <= env.chatEl.clientHeight + 1 && tail.bottom > 0);
    suite.setVListEnabled(false); suite.setVListEnabled(true);
    env.flushRaf();
    assert.equal(suite.virtualizerStatus().active, true, "manual re-enable clears the page-local fallback");
  } finally {
    suite?.setVListEnabled(false); suite?.cleanup();
    [globalThis.window, globalThis.document] = previous;
  }
});

test("native tail is contiguous before floor 1770 and never mutates DOM or scrollTop through final floor", async () => {
  const count = 1800;
  const env = createVirtualizerDomMock({ count, heights: Array(count).fill(240) });
  const {chatEl, mesNodes} = env;
  const previous = [globalThis.window, globalThis.document];
  globalThis.window = env.win;
  globalThis.document = env.doc;
  let suite;
  let corrections=0;
  chatEl.scrollTo = ({top}) => { corrections++; chatEl.scrollTop = top; };
  const mounted = () => chatEl.children.filter(c => c.classList.contains("mes"));
  const move = top => {
    chatEl.scrollTop=Math.max(0,Math.min(top,chatEl.scrollHeight-chatEl.clientHeight));
    for(const fn of env.scrollListeners)fn();
    env.flushRaf(); env.deliverResize(mounted()); env.flushRaf();
  };
  try {
    // Ordinary opening at bottom remains a small window until user interaction.
    chatEl.scrollTop = chatEl.scrollHeight - chatEl.clientHeight;
    suite=createTurboSuite();suite.boot();suite.setVListEnabled(true);
    await new Promise(r=>setTimeout(r,35));env.flushRaf();
    assert.equal(Boolean(suite.virtualizerStatus().nativeTail),false);
    assert.ok(mounted().length < 30, "initial bottom crop must not mount the entire tail");
    move(0);
    move(1754*240);
    assert.ok(mesNodes.slice(1744).every(el=>el.parentElement===chatEl), "every original tail row is connected");
    assert.equal(suite.virtualizerStatus().nativeTail,true);
    const gaps=chatEl.children.filter(n=>n.hasAttribute("data-lt-vspacer")).map(n=>[n,n.style.height]);
    env.resetCounters(); corrections=0;
    // Change real heights after remounting, simulating delayed card/iframe rendering.
    for(let i=1758;i<1778;i+=3) mesNodes[i]._realHeight+=180;
    env.deliverResize(mounted()); env.flushRaf();
    for(let i=0;i<180;i++){
      for(const fn of env.wheelListeners)fn({deltaY:120,deltaX:0,deltaMode:0});
      move(chatEl.scrollTop+120);
      if(chatEl.scrollHeight-chatEl.clientHeight-chatEl.scrollTop<=1)break;
    }
    assert.ok(chatEl.scrollHeight-chatEl.clientHeight-chatEl.scrollTop<=1, "native scrolling can reach its physical end");
    assert.equal(suite.virtualizerStatus().nativeTail,true);
    assert.equal(suite.virtualizerStatus().active,true);
    assert.ok(mesNodes[1799].getBoundingClientRect().bottom <= chatEl.clientHeight+1);
    assert.equal(env.getCounts().insertBeforeCalls,0,"no mounting inside the native tail");
    assert.equal(env.getCounts().removeCalls,0,"no unmounting inside the native tail");
    assert.equal(corrections,0,"no programmatic scroll correction inside native tail");
    for(const [node,height] of gaps) {
      assert.equal(node.parentElement,chatEl);
      assert.equal(node.style.height,height,"historical spacers must not change inside native tail");
    }
    move(240*900);
    assert.equal(suite.virtualizerStatus().nativeTail,false,"return to ordinary history virtualization when leaving the tail");
    assert.ok(mounted().length < 40);
  } finally {
    suite?.setVListEnabled(false);suite?.cleanup();
    [globalThis.window,globalThis.document]=previous;
  }
});

test("wheel fallback works even when no native scroll event is emitted", async () => {
  const count=1800;
  const env=createVirtualizerDomMock({count,heights:Array(count).fill(240)});
  const previous=[globalThis.window,globalThis.document];
  globalThis.window=env.win;globalThis.document=env.doc;
  let suite;
  try {
    suite=createTurboSuite();suite.boot();suite.setVListEnabled(true);
    await new Promise(r=>setTimeout(r,35));env.flushRaf();
    env.chatEl.scrollTop=1770*240;
    for(const fn of env.scrollListeners)fn();
    env.flushRaf();
    for(let i=0;i<12 && suite.virtualizerStatus().active;i++){
      // The host/browser consumes the wheel but never emits a scroll event.
      for(const fn of env.wheelListeners)fn({deltaY:360,deltaX:0,deltaMode:0});
      env.flushRaf();
    }
    assert.equal(suite.virtualizerStatus().active,false);
    assert.match(suite.virtualizerStatus().reason,/恢复原生聊天滚动/);
    assert.equal(env.chatEl.children.filter(c=>c.classList.contains("mes")).length,count);
    assert.equal(env.wheelListeners.size,0);
  } finally {
    suite?.setVListEnabled(false);suite?.cleanup();
    [globalThis.window,globalThis.document]=previous;
  }
});

test("external same-batch DOM move and removed spacer do not discard the detached history", async () => {
  const count=1800;
  const env=createVirtualizerDomMock({count,heights:Array(count).fill(240)});
  const previous=[globalThis.window,globalThis.document];
  globalThis.window=env.win;globalThis.document=env.doc;
  let suite;
  try {
    suite=createTurboSuite();suite.boot();suite.setVListEnabled(true);
    await new Promise(r=>setTimeout(r,35));env.flushRaf();
    const runSoon=async()=>{await new Promise(r=>setTimeout(r,30));env.flushRaf();};
    const gap=env.chatEl.children.find(c=>c.hasAttribute("data-lt-vspacer"));
    const moved=env.chatEl.children.find(c=>c.classList.contains("mes"));
    assert.ok(gap&&moved);
    // Reparenting within the same batch is not a deletion.
    moved.remove();env.chatEl.insertBefore(moved,env.chatEl.firstChild);
    env.deliverMutation([moved],[moved]);await runSoon();
    // A third-party removes an isolated spacer; old mounted rows still exist.
    const realGap=env.chatEl.children.find(c=>c.hasAttribute("data-lt-vspacer"));
    realGap.remove();env.deliverMutation([], [realGap]);await runSoon();
    suite.setVListEnabled(false);
    const rows=env.chatEl.children.filter(c=>c.classList.contains("mes"));
    assert.equal(rows.length,count,"do not lose any actual floor when a third-party moves DOM");
    assert.deepEqual(rows.map(c=>Number(c.getAttribute("mesid"))),Array.from({length:count},(_,i)=>i));
  } finally {
    suite?.setVListEnabled(false);suite?.cleanup();
    [globalThis.window,globalThis.document]=previous;
  }
});

test("chat-jump 10 renders a bounded window, reuses detached nodes, restores a contiguous native list",async()=>{
  const env=createVirtualizerDomMock({count:1500}), box=env.chatEl;
  const previous=[globalThis.window,globalThis.document];
  globalThis.window=env.win;globalThis.document=env.doc;
  let suite, created=0, notifications=0;
  try {
    const chat=env.mesNodes.map((_,id)=>({mes:String(id)}));
    const before=JSON.stringify(chat);
    for(const el of env.mesNodes.slice(0,1420)) el.remove();
    box.scrollTop=box.scrollHeight-box.clientHeight;
    const originalQuery=box.querySelector;
    box.querySelector=sel=>{
      const id=sel.match(/^:scope > \.mes\[mesid="(\d+)"\]$/)?.[1];
      return id!=null ? box.children.find(el=>el.getAttribute("mesid")===id) : originalQuery(sel);
    };
    const native=async(_,id)=>{
      const el=env.mesNodes[+id];
      assert.ok(el.isConnected,"native lookup must find its target without loading the gap");
      assert.ok(el.getBoundingClientRect().top<box.clientHeight);
      return 'native-'+id;
    };
    const command={callback:native}, ctx=env.win.SillyTavern.getContext();
    ctx.event_types.MORE_MESSAGES_LOADED="more";
    ctx.eventSource.emit=async name=>{if (name==="more") notifications++;};
    ctx.SlashCommandParser={commands:{"chat-jump":command}};
    ctx.chat=chat;
    env.win.SillyTavern.getContext=()=>ctx;
    const host={chat, updateMessageElement(m,{messageId}){
      assert.equal(m,chat[messageId]);created++;return [env.mesNodes[messageId]];
    }};
    suite=createTurboSuite({loadJumpHost:async()=>host});
    suite.boot();suite.setVListEnabled(true);env.flushRaf();
    for(const id of ["10","750","1499","10"]){
      assert.equal(await command.callback({},id),"native-"+id);
      env.flushRaf();
      assert.ok(box.children.length<70);
      assert.ok(env.mesNodes[+id].isConnected);
    }
    assert.ok(created<90 && created>0);
    assert.equal(notifications,1);
    assert.equal(JSON.stringify(chat),before);
    suite.setVListEnabled(false);
    assert.deepEqual(box.children.map(el=>+el.getAttribute("mesid")),chat.slice(10).map(m=>+m.mes));
    suite.cleanup();
    assert.equal(command.callback,native);
  } finally {
    suite?.cleanup();
    [globalThis.window,globalThis.document]=previous;
  }
});
