// Freesia Turbo · modules/frontend-boosts.js (v1.3.16)
// 纯前端零侵入网络与渲染辅助引擎（零核心修改 · 默认全部关闭 · 关闭即还原原生行为）：
//   1) 头像模板预标记（#character_template / #user_avatar_template / #inline_avatar_template）：
//      克隆前直接标记 loading="lazy" 与 decoding="async"，减少观察器回调开销；关闭时按原属性精准还原
//   2) 设置保存串行队列（POST /api/settings/save）：严格 FIFO 排队，消除并发写盘竞态与配置互相覆盖
//   3) 背景列表与文件夹并发预取（POST /api/backgrounds/all <-> /api/backgrounds/folders）：打破串行瀑布流
//   4) MVU 框架外链脚本空闲 HTTP 预热：严格 HTTPS 白名单只读预热进浏览器缓存，绝不执行代码或修改角色卡
//   5) 柏宝箱离屏 Sortable 泄漏回收（可选兼容项）：仅在非拖拽期间回收已脱离 DOM 的旧预设 Sortable 实例
//   6) 同类优化扩展只读重叠检测：自动识别 TavernSprint / 柏宝箱 / 鸡尾酒 / 柏宝库 / 轻酒馆 / TauriTavern / 小白X 并给出温和避让建议

export const AVATAR_TEMPLATE_SELECTORS = Object.freeze([
  "#character_template img",
  "#user_avatar_template img",
  "#inline_avatar_template img",
]);

const MVU_ALLOWED_HOSTS = new Set([
  "cdn.jsdelivr.net",
  "testingcf.jsdelivr.net",
  "fastly.jsdelivr.net",
  "gcore.jsdelivr.net",
]);

const BG_PREFETCH_TTL_MS = 10_000;
const MVU_MAX_PREFETCH_URLS = 4;
const MVU_MAX_CONCURRENCY = 2;

export function normalizeAllowedMvuUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol !== "https:" || u.port || u.username || u.password || u.search || u.hash) {
      return null;
    }
    if (MVU_ALLOWED_HOSTS.has(u.hostname)) {
      if (/^\/gh\/MagicalAstrogy\/MagVarUpdate(?:@[^/]+)?\/artifact\/bundle\.js$/.test(u.pathname)) {
        return u.href;
      }
      return null;
    }
    if (
      u.hostname === "raw.githubusercontent.com" &&
      /^\/MagicalAstrogy\/MagVarUpdate\/[^/]+\/artifact\/bundle\.js$/.test(u.pathname)
    ) {
      return u.href;
    }
    return null;
  } catch (_) {
    return null;
  }
}

export function extractMvuUrlsFromScriptTrees(trees) {
  const found = new Set();
  const walk = (nodes, parentEnabled = true) => {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (!node || typeof node !== "object") continue;
      const isEnabled = node.enabled !== false && parentEnabled;
      if (!isEnabled) continue;
      if (node.type === "folder" || Array.isArray(node.scripts)) {
        walk(node.scripts || [], isEnabled);
      } else if (typeof node.content === "string" && node.content.includes("MagVarUpdate")) {
        // 仅提取静态字面量字符串中的白名单 URL，跳过注释与含 ${} 插值的模板字符串
        const cleaned = node.content
          .replace(/\/\*[\s\S]*?\*\//g, " ")
          .replace(/\/\/[^\n]*/g, " ");
        for (const m of cleaned.matchAll(/(?:"([^"\\]{12,300})"|'([^'\\]{12,300})'|`([^`$\\]{12,300})`)/g)) {
          const literal = m[1] || m[2] || m[3] || "";
          const valid = normalizeAllowedMvuUrl(literal);
          if (valid) found.add(valid);
        }
      }
    }
  };
  walk(trees, true);
  return Array.from(found);
}

export function createFrontendBoosts({ settingsStore, win = window, doc = document } = {}) {
  const WIN = win;
  const DOC = doc;
  const STORAGE_KEY = "freesia-turbo-01-opt-frontend-boosts";

  const DEFAULTS = {
    avatarTemplateHints: false,
    saveQueue: false,
    parallelBackgrounds: false,
    mvuPreload: false,
    sortableLeakCleanup: false,
  };

  function loadPrefs() {
    if (settingsStore) {
      const saved = settingsStore.get("frontendBoosts");
      if (saved && typeof saved === "object") return { ...DEFAULTS, ...saved };
    }
    try {
      const raw = WIN.localStorage?.getItem(STORAGE_KEY);
      if (raw) {
        const obj = JSON.parse(raw);
        if (obj && typeof obj === "object") return { ...DEFAULTS, ...obj };
      }
    } catch (_) {}
    return { ...DEFAULTS };
  }

  const prefs = loadPrefs();

  function savePrefs() {
    if (settingsStore) settingsStore.set("frontendBoosts", { ...prefs });
    try {
      WIN.localStorage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  const stats = {
    avatarTemplatesTagged: 0,
    saveQueuedTotal: 0,
    saveWaitedCount: 0,
    saveCompletedTotal: 0,
    bgPrefetchFired: 0,
    bgPrefetchHits: 0,
    mvuDiscovered: 0,
    mvuPreloaded: 0,
    mvuFailed: 0,
    mvuPhase: "idle",
    sortablesReclaimed: 0,
  };

  const state = {
    booted: false,
    cleaned: false,
    listeners: new Set(),

    // 1. 头像模板预标记
    tplReadyHandler: null,
    tplApplied: false,

    // 2. 设置保存串行队列
    saveQueueItems: [],
    saveQueueRunning: false,

    // 3. 背景并发预取槽（单次消费 + 10s TTL）
    bgPrefetchSlots: new Map(), // pathname -> { promise, expiresAt, headerSig }

    // 4. MVU 空闲预热
    mvuAbort: null,
    mvuTimer: null,
    mvuIdleId: null,
    mvuPreloadedUrls: new Set(),
    stEventUnsubs: [],

    // 5. 柏宝箱离屏 Sortable 回收
    sortableObserver: null,
    sortablePending: new Set(),
    sortableTimer: null,
    sortableReleaseAbort: null,
  };

  function notify() {
    for (const fn of state.listeners) {
      try { fn(); } catch (_) {}
    }
  }

  function getSTContext() {
    try {
      return WIN.SillyTavern?.getContext?.() || null;
    } catch (_) {
      return null;
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     § 1. 头像 <template> 级预标记（零 MutationObserver 负担）
  ══════════════════════════════════════════════════════════════════ */

  function applyAvatarTemplateHintsNow() {
    if (state.cleaned || !prefs.avatarTemplateHints) return false;
    if (!("loading" in (WIN.HTMLImageElement?.prototype || {}))) return false;
    const selector = AVATAR_TEMPLATE_SELECTORS.join(",");
    const imgs = DOC.querySelectorAll?.(selector) || [];
    if (imgs.length === 0) return false;

    let tagged = 0;
    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i];
      if (!img || img.nodeType !== 1) continue;
      if (!img.hasAttribute("data-ft-tpl-img-orig")) {
        const orig = [img.getAttribute("loading"), img.getAttribute("decoding")];
        img.setAttribute("data-ft-tpl-img-orig", JSON.stringify(orig));
      }
      if (!img.getAttribute("loading")) img.setAttribute("loading", "lazy");
      if (!img.getAttribute("decoding")) img.setAttribute("decoding", "async");
      tagged += 1;
    }
    state.tplApplied = tagged > 0;
    stats.avatarTemplatesTagged = tagged;
    return state.tplApplied;
  }

  function restoreAvatarTemplateHints() {
    if (state.tplReadyHandler) {
      try { DOC.removeEventListener("readystatechange", state.tplReadyHandler); } catch (_) {}
      try { DOC.removeEventListener("DOMContentLoaded", state.tplReadyHandler); } catch (_) {}
      state.tplReadyHandler = null;
    }
    const imgs = DOC.querySelectorAll?.("[data-ft-tpl-img-orig]") || [];
    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i];
      try {
        const orig = JSON.parse(img.getAttribute("data-ft-tpl-img-orig") || "[null,null]");
        if (img.getAttribute("loading") === "lazy") {
          if (orig[0] === null || orig[0] === undefined) img.removeAttribute("loading");
          else img.setAttribute("loading", orig[0]);
        }
        if (img.getAttribute("decoding") === "async") {
          if (orig[1] === null || orig[1] === undefined) img.removeAttribute("decoding");
          else img.setAttribute("decoding", orig[1]);
        }
      } catch (_) {}
      img.removeAttribute("data-ft-tpl-img-orig");
    }
    state.tplApplied = false;
    stats.avatarTemplatesTagged = 0;
  }

  function syncAvatarTemplateHints() {
    if (state.cleaned || !prefs.avatarTemplateHints) {
      restoreAvatarTemplateHints();
      return;
    }
    if (applyAvatarTemplateHintsNow()) {
      if (state.tplReadyHandler) {
        try { DOC.removeEventListener("readystatechange", state.tplReadyHandler); } catch (_) {}
        try { DOC.removeEventListener("DOMContentLoaded", state.tplReadyHandler); } catch (_) {}
        state.tplReadyHandler = null;
      }
      return;
    }
    if (!state.tplReadyHandler && DOC.readyState === "loading") {
      state.tplReadyHandler = () => {
        if (state.cleaned || !prefs.avatarTemplateHints) return;
        const allPresent = AVATAR_TEMPLATE_SELECTORS.every((s) => DOC.querySelector?.(s));
        if (allPresent || DOC.readyState !== "loading") {
          applyAvatarTemplateHintsNow();
          try { DOC.removeEventListener("readystatechange", state.tplReadyHandler); } catch (_) {}
          try { DOC.removeEventListener("DOMContentLoaded", state.tplReadyHandler); } catch (_) {}
          state.tplReadyHandler = null;
          notify();
        }
      };
      DOC.addEventListener("readystatechange", state.tplReadyHandler);
      DOC.addEventListener("DOMContentLoaded", state.tplReadyHandler, { once: true });
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     § 2. 设置保存串行队列 + § 3. 背景列表与文件夹并发预取（接入统一 Fetch 调度器）
  ══════════════════════════════════════════════════════════════════ */

  function pumpSaveQueue() {
    if (state.saveQueueRunning || state.saveQueueItems.length === 0) return;
    state.saveQueueRunning = true;
    const job = state.saveQueueItems.shift();
    Promise.resolve()
      .then(() => job.run())
      .then(
        (res) => {
          stats.saveCompletedTotal += 1;
          job.resolve(res);
        },
        (err) => {
          job.reject(err);
        }
      )
      .finally(() => {
        state.saveQueueRunning = false;
        notify();
        if (state.saveQueueItems.length > 0) pumpSaveQueue();
      });
  }

  function enqueueSettingsSave(runFn) {
    stats.saveQueuedTotal += 1;
    if (state.saveQueueRunning || state.saveQueueItems.length > 0) {
      stats.saveWaitedCount += 1;
    }
    notify();
    return new Promise((resolve, reject) => {
      state.saveQueueItems.push({ run: runFn, resolve, reject });
      pumpSaveQueue();
    });
  }

  function clearBgPrefetchSlots() {
    state.bgPrefetchSlots.clear();
  }

  function isEmptyJsonBody(init) {
    const body = init?.body;
    if (body === undefined || body === null || body === "") return true;
    if (typeof body !== "string") return false;
    const t = body.trim();
    return t === "" || t === "{}";
  }

  function headerSignature(init) {
    try {
      if (!init?.headers) return "";
      if (typeof WIN.Headers === "function") {
        return Array.from(new WIN.Headers(init.headers).entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${k}:${v}`)
          .join("|");
      }
      if (typeof init.headers === "object") {
        return Object.entries(init.headers)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${k.toLowerCase()}:${v}`)
          .join("|");
      }
    } catch (_) {}
    return "";
  }

  function handleFetch({ pathname, method, input, init, nativeFetch }) {
    if (state.cleaned || typeof nativeFetch !== "function") return null;

    // 账号切换时立即清空预取槽
    if (pathname === "/api/users/login" || pathname === "/api/users/logout") {
      clearBgPrefetchSlots();
      return null;
    }

    // 2A. 设置保存串行队列（保留每次调用与真实返回结果）
    if (prefs.saveQueue && method === "POST" && pathname === "/api/settings/save") {
      const clonedInit = init ? { ...init } : undefined;
      return enqueueSettingsSave(() => nativeFetch(input, clonedInit));
    }

    // 2B. 背景列表与文件夹并发预取
    if (prefs.parallelBackgrounds && method === "POST" && pathname.startsWith("/api/backgrounds/")) {
      const isAll = pathname === "/api/backgrounds/all";
      const isFolders = pathname === "/api/backgrounds/folders";
      if (!isAll && !isFolders) {
        // 任何背景写操作（上传/删除/改名/建目录）立刻作废预取槽
        clearBgPrefetchSlots();
        return null;
      }
      if (!isEmptyJsonBody(init)) return null;

      const sig = headerSignature(init);
      const now = Date.now();
      const existing = state.bgPrefetchSlots.get(pathname);
      if (existing) {
        state.bgPrefetchSlots.delete(pathname);
        if (existing.expiresAt > now && existing.headerSig === sig) {
          stats.bgPrefetchHits += 1;
          notify();
          return existing.promise.then((res) => (res && typeof res.clone === "function" ? res.clone() : res));
        }
      }

      // 发出当前请求的同时，提前并发预取另一个配对端点
      const companionPath = isAll ? "/api/backgrounds/folders" : "/api/backgrounds/all";
      if (!state.bgPrefetchSlots.has(companionPath)) {
        const companionInit = {
          ...(init || {}),
          method: "POST",
          body: typeof init?.body === "string" ? init.body : "{}",
        };
        delete companionInit.signal;
        const p = Promise.resolve()
          .then(() => nativeFetch(companionPath, companionInit))
          .catch((err) => {
            state.bgPrefetchSlots.delete(companionPath);
            throw err;
          });
        // 防止未消费时触发 unhandledRejection
        p.catch(() => {});
        state.bgPrefetchSlots.set(companionPath, {
          promise: p,
          expiresAt: now + BG_PREFETCH_TTL_MS,
          headerSig: sig,
        });
        stats.bgPrefetchFired += 1;
        notify();
      }
      return null;
    }

    return null;
  }

  function needsFetchHook() {
    return Boolean(!state.cleaned && (prefs.saveQueue || prefs.parallelBackgrounds));
  }

  /* ══════════════════════════════════════════════════════════════════
     § 4. MVU 框架外链脚本空闲 HTTP 预热（纯只读缓存预热，零代码执行）
  ══════════════════════════════════════════════════════════════════ */

  function collectEnabledScriptTrees() {
    const ctx = getSTContext();
    const out = [];
    const pushArr = (arr) => { if (Array.isArray(arr) && arr.length > 0) out.push(...arr); };
    try { pushArr(ctx?.extensionSettings?.tavern_helper?.scripts); } catch (_) {}
    try { pushArr(ctx?.chatCompletionSettings?.extensions?.tavern_helper?.scripts); } catch (_) {}
    try {
      const getTrees = WIN.TavernHelper?.getScriptTrees || WIN.getScriptTrees;
      if (typeof getTrees === "function") {
        pushArr(getTrees({ type: "global" }));
        try { pushArr(getTrees({ type: "preset" })); } catch (_) {}
      }
    } catch (_) {}
    return out;
  }

  function cancelMvuPreload() {
    if (state.mvuTimer !== null) {
      WIN.clearTimeout(state.mvuTimer);
      state.mvuTimer = null;
    }
    if (state.mvuIdleId !== null && typeof WIN.cancelIdleCallback === "function") {
      try { WIN.cancelIdleCallback(state.mvuIdleId); } catch (_) {}
      state.mvuIdleId = null;
    }
    if (state.mvuAbort) {
      try { state.mvuAbort.abort(); } catch (_) {}
      state.mvuAbort = null;
    }
    if (stats.mvuPhase === "scheduled" || stats.mvuPhase === "preloading") {
      stats.mvuPhase = "idle";
    }
  }

  async function runMvuPreloadNow({ explicitTrees = null, fetchImpl = null } = {}) {
    if (state.cleaned || !prefs.mvuPreload) return { discovered: 0, preloaded: 0, failed: 0 };
    const fetchFn = fetchImpl || WIN.fetch?.bind(WIN);
    if (typeof fetchFn !== "function") return { discovered: 0, preloaded: 0, failed: 0 };

    cancelMvuPreload();
    const trees = Array.isArray(explicitTrees) ? explicitTrees : collectEnabledScriptTrees();
    const urls = extractMvuUrlsFromScriptTrees(trees)
      .filter((u) => !state.mvuPreloadedUrls.has(u))
      .slice(0, MVU_MAX_PREFETCH_URLS);

    stats.mvuDiscovered = urls.length + state.mvuPreloadedUrls.size;
    if (urls.length === 0) {
      stats.mvuPhase = state.mvuPreloadedUrls.size > 0 ? "done" : "no-mvu-found";
      notify();
      return { discovered: stats.mvuDiscovered, preloaded: 0, failed: 0 };
    }

    const ctrl = typeof WIN.AbortController === "function" ? new WIN.AbortController() : null;
    state.mvuAbort = ctrl;
    stats.mvuPhase = "preloading";
    notify();

    let okCount = 0;
    let failCount = 0;
    let cursor = 0;

    const worker = async () => {
      while (cursor < urls.length) {
        if (state.cleaned || !prefs.mvuPreload || ctrl?.signal?.aborted) return;
        const url = urls[cursor++];
        try {
          const res = await fetchFn(url, {
            method: "GET",
            mode: "cors",
            credentials: "omit",
            cache: "default",
            ...(ctrl ? { signal: ctrl.signal } : {}),
          });
          if (res && res.ok) {
            // 读完响应体确保落入浏览器 HTTP 缓存，但绝不 eval 或执行脚本
            try { await res.arrayBuffer(); } catch (_) {}
            state.mvuPreloadedUrls.add(url);
            stats.mvuPreloaded += 1;
            okCount += 1;
          } else {
            stats.mvuFailed += 1;
            failCount += 1;
          }
        } catch (_) {
          if (ctrl?.signal?.aborted) return;
          stats.mvuFailed += 1;
          failCount += 1;
        }
      }
    };

    const workers = Array.from({ length: Math.min(MVU_MAX_CONCURRENCY, urls.length) }, () => worker());
    await Promise.all(workers);

    if (state.mvuAbort === ctrl) state.mvuAbort = null;
    stats.mvuPhase = "done";
    notify();
    return { discovered: stats.mvuDiscovered, preloaded: okCount, failed: failCount };
  }

  function scheduleMvuPreload() {
    cancelMvuPreload();
    if (state.cleaned || !prefs.mvuPreload) return;
    stats.mvuPhase = "scheduled";
    state.mvuTimer = WIN.setTimeout(() => {
      state.mvuTimer = null;
      if (state.cleaned || !prefs.mvuPreload) return;
      if (typeof WIN.requestIdleCallback === "function") {
        state.mvuIdleId = WIN.requestIdleCallback(
          () => {
            state.mvuIdleId = null;
            void runMvuPreloadNow();
          },
          { timeout: 4000 }
        );
      } else {
        void runMvuPreloadNow();
      }
    }, 2200);
  }

  /* ══════════════════════════════════════════════════════════════════
     § 5. 柏宝箱离屏 Sortable 内存回收（仅监听局部 #completion_prompt_manager）
  ══════════════════════════════════════════════════════════════════ */

  const BAIBAI_LIST_SEL = "#completion_prompt_manager_list.bai-bai-toolkit-preset-drag-ready, .bai-bai-preset-group-list";
  const RELEASE_EVENTS = ["pointerup", "pointercancel", "mouseup", "touchend", "touchcancel", "dragend", "drop"];

  function getDetachedBaibaiSortable(el) {
    try {
      const ctor = el?.__draggable_component__?.sortableInstance?.constructor;
      if (typeof ctor?.get !== "function") return null;
      const inst = ctor.get(el);
      if (!inst || inst.el !== el || typeof inst.destroy !== "function" || typeof inst.option !== "function") {
        return null;
      }
      const groupName = inst.option("group")?.name;
      if (groupName === "bai-bai-preset-prompts" || groupName === "bai-bai-global-library") {
        return { inst, ctor };
      }
    } catch (_) {}
    return null;
  }

  function flushSortableReclaim() {
    state.sortableTimer = null;
    if (state.cleaned || !prefs.sortableLeakCleanup) {
      state.sortablePending.clear();
      return;
    }
    const candidates = [];
    for (const el of Array.from(state.sortablePending)) {
      if (el.isConnected) {
        state.sortablePending.delete(el);
        continue;
      }
      const hit = getDetachedBaibaiSortable(el);
      if (!hit) {
        state.sortablePending.delete(el);
      } else {
        candidates.push({ el, ...hit });
      }
    }
    // 拖拽进行中绝不 destroy，防止清空 SortableJS 全局拖拽态
    if (candidates.some(({ ctor }) => Boolean(ctor.active || ctor.dragged))) return;
    let reclaimed = 0;
    for (const { el, inst } of candidates) {
      state.sortablePending.delete(el);
      try {
        inst.destroy();
        reclaimed += 1;
      } catch (_) {}
    }
    if (reclaimed > 0) {
      stats.sortablesReclaimed += reclaimed;
      notify();
    }
  }

  function scheduleSortableReclaim() {
    if (state.cleaned || !prefs.sortableLeakCleanup || state.sortablePending.size === 0) return;
    if (state.sortableTimer !== null) return;
    state.sortableTimer = WIN.setTimeout(flushSortableReclaim, 0);
  }

  function stopSortableLeakCleanup() {
    if (state.sortableTimer !== null) {
      WIN.clearTimeout(state.sortableTimer);
      state.sortableTimer = null;
    }
    if (state.sortableObserver) {
      try { state.sortableObserver.disconnect(); } catch (_) {}
      state.sortableObserver = null;
    }
    if (state.sortableReleaseAbort) {
      try { state.sortableReleaseAbort.abort(); } catch (_) {}
      state.sortableReleaseAbort = null;
    }
    state.sortablePending.clear();
  }

  function syncSortableLeakCleanup() {
    if (state.cleaned || !prefs.sortableLeakCleanup) {
      stopSortableLeakCleanup();
      return;
    }
    if (state.sortableObserver) return;
    const root = DOC.getElementById("completion_prompt_manager");
    if (!root || typeof WIN.MutationObserver !== "function") return;

    state.sortableObserver = new WIN.MutationObserver((records) => {
      if (state.cleaned || !prefs.sortableLeakCleanup) return;
      for (let i = 0; i < records.length; i++) {
        const removed = records[i].removedNodes || [];
        for (let j = 0; j < removed.length; j++) {
          const node = removed[j];
          if (!node || node.nodeType !== 1) continue;
          if (node.matches?.(BAIBAI_LIST_SEL)) state.sortablePending.add(node);
          const nested = node.querySelectorAll?.(BAIBAI_LIST_SEL) || [];
          for (let k = 0; k < nested.length; k++) state.sortablePending.add(nested[k]);
        }
      }
      scheduleSortableReclaim();
    });
    state.sortableObserver.observe(root, { childList: true, subtree: true });

    if (typeof WIN.AbortController === "function") {
      state.sortableReleaseAbort = new WIN.AbortController();
      const sig = { capture: true, passive: true, signal: state.sortableReleaseAbort.signal };
      for (const ev of RELEASE_EVENTS) {
        DOC.addEventListener(ev, scheduleSortableReclaim, sig);
      }
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     § 6. 同类优化扩展只读重叠检测（绝不修改第三方开关，仅给温和避让提示）
  ══════════════════════════════════════════════════════════════════ */

  function detectOverlappingExtensions() {
    const ctx = getSTContext();
    const extSettings = ctx?.extensionSettings || WIN.extension_settings || {};
    const disabled = Array.isArray(extSettings.disabledExtensions) ? extSettings.disabledExtensions : [];
    const isDisabled = needle => disabled.some(d => {
      const dir = String(d || "").toLowerCase().split("/").filter(Boolean).pop();
      return dir === needle.toLowerCase() || dir === needle.toLowerCase() + "-main";
    });
    let scripts;
    const hasScript = (re) => {
      try {
        scripts ??= DOC.querySelectorAll?.("script[src]") || [];
        for (let i = 0; i < scripts.length; i++) {
          if (re.test(scripts[i].getAttribute("src") || "")) return true;
        }
      } catch (_) {}
      return false;
    };

    const detected = [];

    // 1. TavernSprint
    if (
      !isDisabled("tavern-sprint") && (typeof WIN.__tavernSprintConsentAccepted === "boolean" ||
      Boolean(WIN.__tavernSprintAssetCache) || hasScript(/tavern-sprint/i))
    ) {
      detected.push({
        id: "tavern-sprint",
        name: "TavernSprint",
        overlapAreas: ["头像懒加载", "设置保存队列", "世界书缓存", "背景并发预取", "MVU 预热"],
        advice: "若在 TavernSprint 中已开启头像懒加载、世界书缓存或保存队列，建议在加速侠中保持对应项关闭，避免重复接管。",
      });
    }

    // 2. 柏宝箱 (ST-BaiBai-Tools)
    if (
      (Boolean(WIN.__baiBaiToolkitExtensionInstalled) || DOC.querySelector?.(BAIBAI_LIST_SEL) ||
       hasScript(/(?:^|\/)ST-BaiBai-Tools(?:-main)?\//i)) &&
      !isDisabled("ST-BaiBai-Tools")
    ) {
      detected.push({
        id: "baibaixiang",
        name: "柏宝箱 (ST-BaiBai-Tools)",
        overlapAreas: ["角色头像懒加载", "长聊天 DOM 优化", "预设拖拽列表", "编辑器", "世界书列表"],
        advice: "建议避开头像、长聊天、预设、编辑器和世界书列表的重复优化。离屏拖拽实例回收只处理柏宝箱已移出页面的列表。",
      });
    }

    // Prefer a mounted drawer or extension entry over stale saved settings.
    if (!isDisabled("cocktail") && (DOC.getElementById?.("cocktail_settings_root") ||
        DOC.getElementById?.("cocktail_drawer") || hasScript(/(?:^|\/)cocktail(?:-main)?\/index\.js(?:[?#]|$)/i))) {
      detected.push({
        id: "cocktail", name: "鸡尾酒 (Cocktail)",
        overlapAreas: ["启动预取", "聊天渲染", "正则刷新", "预设拖拽", "世界书面板"],
        advice: "建议避开头像和背景预取、聊天虚拟化、正则、预设拖拽与世界书列表的重复优化。",
      });
    }

    // 3. 柏宝库 (Early Bridge)
    if (WIN.__baibaokuEarlyBridge?.installed === true) {
      detected.push({
        id: "baibaoku",
        name: "柏宝库 (Early Bridge)",
        overlapAreas: ["设置保存队列", "设置与角色读取加速"],
        advice: "如柏宝库已接管设置保存，建议保持加速侠的「设置保存串行队列」关闭，避免双层排队。",
      });
    }

    // 4. 轻酒馆 (LightTavern)
    if (Boolean(WIN.__ltNativeSurface?.active) || Boolean(WIN.__ltNativeSurfaceStatus?.enabled)) {
      detected.push({
        id: "lighttavern",
        name: "轻酒馆 (LightTavern)",
        overlapAreas: ["聊天 DOM 虚拟化"],
        advice: "加速侠的「聊天 DOM 虚拟化」会在检测到轻酒馆原生聊天接管时自动避让，其余优化可按需使用。",
      });
    }

    // 5. TauriTavern (TT)
    if (Boolean(WIN.__TAURITAVERN__ || WIN.__TAURITAVERN_HOST__ || WIN.__TAURI_RUNNING__)) {
      detected.push({
        id: "tauritavern",
        name: "TauriTavern (TT)",
        overlapAreas: ["聊天 DOM 虚拟化", "正则引擎"],
        advice: "TT 内置底层虚拟化与优化，建议关闭加速侠的「聊天 DOM 虚拟化」与「正则防卡死盾」，其余按需实机验证。",
      });
    }

    // 6. 小白X (LittleWhiteBox)
    if (
      (Boolean(extSettings.LittleWhiteBox) || hasScript(/LittleWhiteBox/i)) &&
      !isDisabled("LittleWhiteBox")
    ) {
      detected.push({
        id: "littlewhitebox",
        name: "小白X (LittleWhiteBox)",
        overlapAreas: ["角色卡内 HTML 渲染"],
        advice: "若同时启用酒馆助手 HTML 渲染，建议关闭小白X的 HTML 渲染以免同楼层出现双份状态栏。",
      });
    }

    return detected;
  }

  /* ══════════════════════════════════════════════════════════════════
     § 7. 生命周期管理
  ══════════════════════════════════════════════════════════════════ */

  function bindSTEvents() {
    unbindSTEvents();
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const et = ctx?.event_types || ctx?.eventTypes || {};
    if (!es || typeof es.on !== "function") return;
    const ev = et.APP_READY || "app_ready";
    const onAppReady = () => {
      if (state.cleaned) return;
      if (prefs.avatarTemplateHints) syncAvatarTemplateHints();
      if (prefs.sortableLeakCleanup) syncSortableLeakCleanup();
      if (prefs.mvuPreload) scheduleMvuPreload();
    };
    const unsub = es.on(ev, onAppReady);
    state.stEventUnsubs.push([ev, onAppReady, unsub]);
  }

  function unbindSTEvents() {
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const off = es?.removeListener || es?.off;
    for (const [ev, fn, unsub] of state.stEventUnsubs) {
      if (typeof unsub === "function") {
        try { unsub(); } catch (_) {}
      } else if (es && typeof off === "function") {
        try { off.call(es, ev, fn); } catch (_) {}
      }
    }
    state.stEventUnsubs = [];
  }

  function syncAll() {
    syncAvatarTemplateHints();
    if (!prefs.parallelBackgrounds) clearBgPrefetchSlots();
    if (prefs.mvuPreload) scheduleMvuPreload();
    else cancelMvuPreload();
    syncSortableLeakCleanup();
    notify();
  }

  function boot() {
    if (state.booted) return;
    state.booted = true;
    state.cleaned = false;
    // 头像模板预标记尽早在解析期同步介入，不错过首批克隆
    if (prefs.avatarTemplateHints) syncAvatarTemplateHints();
    bindSTEvents();
    if (prefs.sortableLeakCleanup) syncSortableLeakCleanup();
    if (prefs.mvuPreload) scheduleMvuPreload();
  }

  function destroy() {
    if (state.cleaned) return;
    state.cleaned = true;
    state.booted = false;
    restoreAvatarTemplateHints();
    clearBgPrefetchSlots();
    cancelMvuPreload();
    stopSortableLeakCleanup();
    unbindSTEvents();
  }

  function setPref(key, value) {
    if (!(key in DEFAULTS)) return;
    prefs[key] = Boolean(value);
    savePrefs();
    syncAll();
  }

  function isOwnListener(fn) {
    return state.stEventUnsubs.some((x) => x[1] === fn);
  }

  return {
    boot,
    destroy,
    prefs,
    setPref,
    handleFetch,
    needsFetchHook,
    runMvuPreloadNow,
    detectOverlappingExtensions,
    isOwnListener,
    getUiSnapshot: () => ({
      prefs: { ...prefs },
      stats: {
        ...stats,
        tplApplied: state.tplApplied,
        saveQueuePending: state.saveQueueItems.length,
        saveQueueRunning: state.saveQueueRunning,
        bgPrefetchSlotCount: state.bgPrefetchSlots.size,
        sortableObserverActive: Boolean(state.sortableObserver),
      },
      overlaps: detectOverlappingExtensions(),
    }),
    onChange: (fn) => {
      state.listeners.add(fn);
      return () => state.listeners.delete(fn);
    },
  };
}
