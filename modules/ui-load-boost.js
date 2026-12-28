// Freesia Turbo · modules/ui-load-boost.js (v1.3.1)
// 界面与切聊加速模块：
//   1) 人设头像墙懒加载：覆盖 innerHTML / setAttribute('src') / img.src 三条路径，兼容 User%20Avatars/ 编码与 TLE 抽屉容器；
//      抽屉折叠时拦截 #user_avatar_block 的 20MB+ 隐藏高清 PNG，借 IntersectionObserver 展开瞬间 1ms 无缝恢复
//   2) 最近聊天 /api/chats/recent 微任务缓存 + 空闲预热（专治关聊回主页 welcome-screen.js 755ms 卡顿）
//   3) 背景墙与角色列表渲染隔离（共享去重图片观察协调器，绝不与大型资源面板加速重复扫描）

import { getSharedPanelImageObserver } from "./panel-image-observer.js";

export function createUiLoadBoost({ settingsStore, win = window, doc = document } = {}) {
  let forcedLayoutReader = null;
  let virtualizerActiveReader = null;
  const WIN = win;
  const DOC = doc;
  const panelImageCoord = getSharedPanelImageObserver(WIN, DOC);
  const PANEL_IMG_CONSUMER = "uiLoadBoost";
  const STORAGE_KEY = "freesia-turbo-01-opt-ui-boost";
  const BLANK_GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  const RECENT_CACHE_TTL_MS = 120 * 1000;
  const USER_AVATAR_URL_RE = /User(?:%20|\s)Avatars\/|(?:^|\/)thumbnail\?[^"'\s>]*\btype=persona\b/i;

  const DEFAULTS = {
    enabled: false,
    personaLazy: true,
    recentChatsCache: true,
    bgPanelOpt: true,
    bgDefer: true,
    regexDefer: true,
    styleDedup: true,
  };

  function loadPrefs() {
    if (settingsStore) {
      const saved = settingsStore.get("uiLoadBoost");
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
    if (settingsStore) {
      settingsStore.set("uiLoadBoost", { ...prefs });
    }
    try {
      WIN.localStorage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  const stats = {
    deferredPersonaImgs: 0,
    restoredPersonaImgs: 0,
    skippedHiddenPersonaScrolls: 0,
    recentCacheHits: 0,
    recentCacheMisses: 0,
    recentPrewarms: 0,
    bgLazyTagged: 0,
    bgDeferredRuns: 0,
    bgDeferredScheduled: 0,
    bgDeferredExecuted: 0,
    bgDeferredCanceled: 0,
    bgDeferredErrors: 0,
    bgDeferFallbackCount: 0,
    dedupedStyleNodes: 0,
    hoistedStyleGroups: 0,
    regexDeferredScheduled: 0,
    regexDeferredExecuted: 0,
    regexDeferredCanceled: 0,
    regexDeferredErrors: 0,
    regexDeferFallbackCount: 0,
  };

  const state = {
    booted: false,
    cleaned: false,
    restoring: false,
    personaBlockVisible: null, // null | boolean (updated by IntersectionObserver, zero reflow)
    deferredPersonaScrollTop: null,
    listeners: new Set(),
    personaHooks: [], // [{ obj, key, desc, next, isAccessor }]
    drawerObserver: null,
    drawerSubObserver: null,
    visibilityObserver: null,
    observedTarget: null,
    bgObserver: null,
    bgObservedEl: null,
    bgPendingNodes: new Set(),
    bgBatchHandle: null,
    rmCharObserver: null,
    rmCharObservedEl: null,
    rmCharPendingNodes: new Set(),
    rmCharBatchHandle: null,
    clickAbort: null,
    stEventUnsubs: [],
    bgDeferHook: null, // { bucket, wrappedFn, origFn, index }
    bgDeferSeq: 0,
    bgDeferPendingJob: null,
    bgDeferRaf1: null,
    bgDeferRaf2: null,
    bgDeferTimer: null,
    bgDeferIdentified: {
      found: false,
      index: -1,
      fnName: "",
      matchedRule: "",
      sourceSnippet: "",
      failureReason: "未尝试安装",
    },
    bgDeferRuns: [],
    regexDeferHook: null, // { bucket, wrappedFn, origFn, index }
    regexDeferSeq: 0,
    regexDeferPendingJob: null,
    regexDeferRaf1: null,
    regexDeferRaf2: null,
    regexDeferTimer: null,
    regexDeferIdentified: {
      found: false,
      index: -1,
      fnName: "",
      matchedRule: "",
      sourceSnippet: "",
      failureReason: "未尝试安装",
    },
    regexDeferRuns: [],
    sharedStyles: new Map(), // hashKey -> { styleEl, cssText, count }
    removedMsgStyles: [], // [{ styleEl, parent, nextSibling, hashKey }]
    styleDedupObserver: null,
    styleDedupApplying: false,
    chatBurstTimer: null,
    chatBurstTargets: new Set(),
    prewarmTimer: null,
    recentCacheMap: new Map(),
    recentInFlight: new Map(),
    lastRecentRequest: null,
  };

  function notify() {
    for (const fn of state.listeners) {
      try { fn(); } catch (_) {}
    }
  }

  function getSTContext() {
    try { return WIN.SillyTavern?.getContext?.() || null; }
    catch (_) { return null; }
  }

  function hasHiddenAncestorZeroReflow(el) {
    let cur = el;
    let steps = 0;
    while (cur && cur.nodeType === 1 && steps++ < 10) {
      const cl = cur.classList;
      if (cl && (cl.contains("closedDrawer") || cl.contains("displayNone") || cl.contains("aum-native-hidden"))) {
        return true;
      }
      if (cur.hidden || cur.getAttribute("aria-hidden") === "true") {
        return true;
      }
      if (cur.style && cur.style.display === "none") {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isPersonaDrawerOpen(targetEl = null) {
    try {
      const block = DOC.getElementById("user_avatar_block");
      const nativeBlock = DOC.getElementById("persona-management-block");
      const drawer = DOC.getElementById("PersonaManagement");

      // 指定具体写入目标（innerHTML / setAttribute / img.src / scrollTop）时，按该目标真实可见性判定，
      // 兼容 Au-User管理器 等扩展将自身面板挂载在 #PersonaManagement 内并隐藏原生 #persona-management-block 的场景
      if (targetEl && targetEl.nodeType === 1) {
        if (hasHiddenAncestorZeroReflow(targetEl)) return false;
        const inNativeBlock =
          Boolean(block && (targetEl === block || block.contains?.(targetEl))) ||
          Boolean(nativeBlock && (targetEl === nativeBlock || nativeBlock.contains?.(targetEl)));

        if (!inNativeBlock && drawer && (targetEl === drawer || drawer.contains?.(targetEl))) {
          if (hasHiddenAncestorZeroReflow(drawer)) return false;
          if (drawer.classList?.contains("openDrawer")) return true;
          const cs = WIN.getComputedStyle(targetEl.isConnected ? targetEl : drawer);
          return cs.display !== "none" && cs.visibility !== "hidden";
        }
        if (inNativeBlock && block && hasHiddenAncestorZeroReflow(block)) {
          return false;
        }
      }

      const probe = block || drawer;
      if (!probe) return true;

      // 当 #PersonaManagement 展开且存在未被隐藏的自定义人设UI（如 #au-user-manager）时，视为抽屉已开启
      const aumPanel = DOC.getElementById("au-user-manager");
      const customUiVisible =
        Boolean(aumPanel && !hasHiddenAncestorZeroReflow(aumPanel)) &&
        Boolean(drawer && !hasHiddenAncestorZeroReflow(drawer)) &&
        (drawer.classList?.contains("openDrawer") ||
          (() => {
            const cs = WIN.getComputedStyle(aumPanel);
            return cs.display !== "none" && cs.visibility !== "hidden";
          })());
      if (customUiVisible && (!targetEl || !block?.contains?.(targetEl))) {
        return true;
      }

      // 1. 零回流优先判断：任一祖先存在 closedDrawer / displayNone / aum-native-hidden / hidden / style.display=none -> 肯定关闭
      if (hasHiddenAncestorZeroReflow(probe)) return false;

      // 2. 原生抽屉处于 openDrawer 且 probe 仍在 #PersonaManagement 内时，直接判定已打开（避免从 .aum-native-hidden 返回时等待下一帧 IntersectionObserver 滞后）
      if (drawer?.classList?.contains("openDrawer") && (probe === drawer || drawer.contains?.(probe))) {
        return true;
      }

      // 3. 若 IntersectionObserver 已回报过可见性，直接采用（兼容 TLE 移动或自定义折叠抽屉）
      if (state.personaBlockVisible !== null && state.observedTarget === probe) {
        return state.personaBlockVisible;
      }

      // 4. 回退 computedStyle.display（仅读 display 不触发布局重排）
      const cs = WIN.getComputedStyle(drawer || probe);
      return cs.display !== "none" && cs.visibility !== "hidden";
    } catch (_) {
      return true;
    }
  }

  function isPersonaWallImg(img) {
    if (!img || img.nodeType !== 1 || img.tagName !== "IMG") return false;
    // 绝对不触碰聊天消息楼层、放大预览弹窗、侧边栏当前角色/面具预览
    if (img.closest?.(".mes, #chat, #avatar_zoom_popup, .tle-mask-hero, .tle-sidebar-info, #persona_description")) {
      return false;
    }
    // 命中人设列表容器或其克隆模板（即使节点尚未插入文档也能准确识别 .avatar_container / [data-avatar-id]）
    if (img.closest?.("#user_avatar_block, #PersonaManagement, .avatar_container, .persona_item, [data-avatar-id]")) {
      return true;
    }
    return false;
  }

  function rewriteHiddenPersonaHtml(html) {
    let count = 0;
    const rewritten = html.replace(/<img\b([^>]*?)>/gi, (full, attrs) => {
      if (/data-ft-lazy-src\s*=/i.test(attrs)) return full;
      const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      if (!srcMatch) return full;
      const rawSrc = srcMatch[1] ?? srcMatch[2] ?? "";
      if (!rawSrc || rawSrc.startsWith("data:") || !USER_AVATAR_URL_RE.test(rawSrc)) {
        return full;
      }
      count += 1;
      let nextAttrs = attrs.replace(
        /\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/i,
        `src="${BLANK_GIF}" data-ft-lazy-src="${rawSrc}"`
      );
      if (!/\bloading\s*=/i.test(nextAttrs)) nextAttrs += ' loading="lazy"';
      if (!/\bdecoding\s*=/i.test(nextAttrs)) nextAttrs += ' decoding="async"';
      return `<img${nextAttrs}>`;
    });
    if (count > 0) {
      stats.deferredPersonaImgs += count;
      notify();
    }
    return rewritten;
  }

  function restoreDeferredPersonaImages(root = DOC, { forceAll = false } = {}) {
    state.restoring = true;
    try {
      const imgs = root.querySelectorAll("img[data-ft-lazy-src]");
      if (!imgs.length) return 0;
      let restored = 0;
      for (let i = 0; i < imgs.length; i++) {
        const img = imgs[i];
        if (!forceAll && hasHiddenAncestorZeroReflow(img)) continue;
        const realSrc = img.getAttribute("data-ft-lazy-src");
        if (realSrc) {
          img.loading = "lazy";
          img.decoding = "async";
          img.setAttribute("src", realSrc);
          img.removeAttribute("data-ft-lazy-src");
          restored += 1;
        }
      }
      if (state.deferredPersonaScrollTop !== null) {
        const block = DOC.getElementById("user_avatar_block");
        if (block && block.isConnected && (forceAll || !hasHiddenAncestorZeroReflow(block))) {
          const targetTop = state.deferredPersonaScrollTop;
          state.deferredPersonaScrollTop = null;
          try { block.scrollTop = targetTop; } catch (_) {}
        }
      }
      if (restored > 0) {
        stats.restoredPersonaImgs += restored;
        notify();
      }
      return restored;
    } catch (_) {
      return 0;
    } finally {
      state.restoring = false;
    }
  }

  function installPersonaLazyHooks() {
    if (state.personaHooks.length > 0) return;

    // 路径 A：Element.prototype.innerHTML（兼容明文 User Avatars/ 与编码 User%20Avatars/）
    try {
      const proto = WIN.Element?.prototype;
      const desc = proto && Object.getOwnPropertyDescriptor(proto, "innerHTML");
      if (desc && desc.configurable && typeof desc.set === "function") {
        const origSet = desc.set;
        const next = {
          configurable: true,
          enumerable: desc.enumerable,
          get: desc.get,
          set(val) {
            if (
              !state.restoring &&
              prefs.enabled &&
              prefs.personaLazy &&
              typeof val === "string" &&
              val.length > 32 &&
              (val.indexOf("Avatars/") !== -1 || val.indexOf("type=persona") !== -1) &&
              USER_AVATAR_URL_RE.test(val) &&
              val.indexOf("mes_block") === -1 &&
              val.indexOf("mes_text") === -1 &&
              (this?.id === "user_avatar_block" ||
                val.indexOf("avatar_container") !== -1 ||
                val.indexOf("data-avatar-id") !== -1 ||
                Boolean(this?.closest?.("#user_avatar_block, #PersonaManagement"))) &&
              !isPersonaDrawerOpen(this)
            ) {
              return origSet.call(this, rewriteHiddenPersonaHtml(val));
            }
            return origSet.call(this, val);
          },
        };
        Object.defineProperty(proto, "innerHTML", next);
        state.personaHooks.push({ obj: proto, key: "innerHTML", desc, next, isAccessor: true });
      }
    } catch (_) {}

    // 路径 B：Element.prototype.setAttribute（拦截 jQuery .attr('src', ...) 克隆模板赋值）
    try {
      const proto = WIN.Element?.prototype;
      const desc = proto && Object.getOwnPropertyDescriptor(proto, "setAttribute");
      if (desc && desc.configurable && typeof desc.value === "function") {
        const origSetAttr = desc.value;
        const wrappedSetAttr = function (name, value) {
          if (
            !state.restoring &&
            prefs.enabled &&
            prefs.personaLazy &&
            this?.tagName === "IMG" &&
            typeof name === "string" &&
            name.length === 3 &&
            (name === "src" || name.toLowerCase() === "src") &&
            typeof value === "string" &&
            !value.startsWith("data:") &&
            (value.indexOf("Avatars/") !== -1 || value.indexOf("type=persona") !== -1) &&
            USER_AVATAR_URL_RE.test(value) &&
            !isPersonaDrawerOpen(this) &&
            isPersonaWallImg(this)
          ) {
            origSetAttr.call(this, "data-ft-lazy-src", value);
            origSetAttr.call(this, "loading", "lazy");
            origSetAttr.call(this, "decoding", "async");
            stats.deferredPersonaImgs += 1;
            notify();
            return origSetAttr.call(this, name, BLANK_GIF);
          }
          return origSetAttr.call(this, name, value);
        };
        const next = { ...desc, value: wrappedSetAttr };
        Object.defineProperty(proto, "setAttribute", next);
        state.personaHooks.push({ obj: proto, key: "setAttribute", desc, next, isAccessor: false });
      }
    } catch (_) {}

    // 路径 C：HTMLImageElement.prototype.src（拦截原生 img.src = ... 直接赋值）
    try {
      const proto = WIN.HTMLImageElement?.prototype;
      const desc = proto && Object.getOwnPropertyDescriptor(proto, "src");
      if (desc && desc.configurable && typeof desc.set === "function") {
        const origSrcSet = desc.set;
        const next = {
          configurable: true,
          enumerable: desc.enumerable,
          get: desc.get,
          set(val) {
            if (
              !state.restoring &&
              prefs.enabled &&
              prefs.personaLazy &&
              typeof val === "string" &&
              !val.startsWith("data:") &&
              (val.indexOf("Avatars/") !== -1 || val.indexOf("type=persona") !== -1) &&
              USER_AVATAR_URL_RE.test(val) &&
              !isPersonaDrawerOpen(this) &&
              isPersonaWallImg(this)
            ) {
              this.setAttribute("data-ft-lazy-src", val);
              this.loading = "lazy";
              this.decoding = "async";
              stats.deferredPersonaImgs += 1;
              notify();
              return origSrcSet.call(this, BLANK_GIF);
            }
            return origSrcSet.call(this, val);
          },
        };
        Object.defineProperty(proto, "src", next);
        state.personaHooks.push({ obj: proto, key: "src", desc, next, isAccessor: true });
      }
    } catch (_) {}

    // 路径 D：Element.prototype.scrollTop（阻止隐藏态 #user_avatar_block 在 personas.js pagination.afterRender 触发 25.5ms 强制回流）
    try {
      const proto = WIN.Element?.prototype;
      const desc = proto && Object.getOwnPropertyDescriptor(proto, "scrollTop");
      if (desc && desc.configurable && typeof desc.set === "function") {
        const origScrollTopSet = desc.set;
        const next = {
          configurable: true,
          enumerable: desc.enumerable,
          get: desc.get,
          set(val) {
            if (
              this?.id === "user_avatar_block" &&
              !state.restoring &&
              prefs.enabled &&
              prefs.personaLazy &&
              !isPersonaDrawerOpen(this)
            ) {
              state.deferredPersonaScrollTop = Number(val) || 0;
              stats.skippedHiddenPersonaScrolls += 1;
              return;
            }
            return origScrollTopSet.call(this, val);
          },
        };
        Object.defineProperty(proto, "scrollTop", next);
        state.personaHooks.push({ obj: proto, key: "scrollTop", desc, next, isAccessor: true });
      }
    } catch (_) {}
  }

  function removePersonaLazyHooks() {
    for (let i = state.personaHooks.length - 1; i >= 0; i--) {
      const { obj, key, desc, next, isAccessor } = state.personaHooks[i];
      try {
        const cur = Object.getOwnPropertyDescriptor(obj, key);
        if (!cur) continue;
        if (isAccessor) {
          if (cur.set === next.set) Object.defineProperty(obj, key, desc);
        } else if (cur.value === next.value) {
          Object.defineProperty(obj, key, desc);
        }
      } catch (_) {}
    }
    state.personaHooks = [];
  }

  function ensureVisibilityObserver() {
    const target = DOC.getElementById("user_avatar_block") || DOC.getElementById("PersonaManagement");
    if (!target || typeof WIN.IntersectionObserver !== "function") return;
    if (state.observedTarget === target && state.visibilityObserver) return;

    if (state.visibilityObserver) {
      try { state.visibilityObserver.disconnect(); } catch (_) {}
      state.visibilityObserver = null;
    }
    state.observedTarget = target;
    state.visibilityObserver = new WIN.IntersectionObserver(
      (entries) => {
        const ent = entries[entries.length - 1];
        if (!ent) return;
        const vis = Boolean(ent.isIntersecting);
        state.personaBlockVisible = vis;
        if (vis) {
          restoreDeferredPersonaImages(DOC);
        }
      },
      { threshold: 0 }
    );
    state.visibilityObserver.observe(target);
  }

  function attachPersonaDrawerWatchers() {
    detachPersonaDrawerWatchers();
    state.clickAbort = new WIN.AbortController();
    const sig = { capture: true, passive: true, signal: state.clickAbort.signal };

    // 用户点击原生或 TLE 人设抽屉入口时第一时间同步恢复全部暂存头像
    DOC.addEventListener(
      "click",
      (e) => {
        const t = e.target;
        if (!t || t.nodeType !== 1) return;
        if (
          t.closest?.(
            '#persona-management-button, #PersonaManagement, [data-drawer="PersonaManagement"], [id*="persona" i], [data-tle*="persona" i]'
          )
        ) {
          ensureVisibilityObserver();
          WIN.setTimeout(() => {
            if (isPersonaDrawerOpen()) restoreDeferredPersonaImages(DOC);
          }, 0);
          WIN.setTimeout(() => {
            if (isPersonaDrawerOpen()) restoreDeferredPersonaImages(DOC);
          }, 120);
        }
      },
      sig
    );

    ensureVisibilityObserver();

    const syncSubDrawerObservers = () => {
      if (state.drawerSubObserver) {
        try { state.drawerSubObserver.disconnect(); } catch (_) {}
        state.drawerSubObserver = null;
      }
      if (typeof WIN.MutationObserver !== "function") return;
      const nativeBlock = DOC.getElementById("persona-management-block");
      const aumPanel = DOC.getElementById("au-user-manager");
      if (!nativeBlock && !aumPanel) return;
      state.drawerSubObserver = new WIN.MutationObserver(() => {
        if (isPersonaDrawerOpen()) {
          restoreDeferredPersonaImages(drawer || DOC);
        }
      });
      if (nativeBlock) {
        state.drawerSubObserver.observe(nativeBlock, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
      }
      if (aumPanel) {
        state.drawerSubObserver.observe(aumPanel, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
      }
    };

    const drawer = DOC.getElementById("PersonaManagement");
    if (drawer && typeof WIN.MutationObserver === "function") {
      state.drawerObserver = new WIN.MutationObserver((mutations) => {
        if (mutations.some((m) => m.type === "childList")) {
          syncSubDrawerObservers();
        }
        if (isPersonaDrawerOpen()) {
          restoreDeferredPersonaImages(drawer);
        }
      });
      state.drawerObserver.observe(drawer, {
        attributes: true,
        attributeFilter: ["class", "style", "hidden"],
        childList: true,
      });
      syncSubDrawerObservers();
    }
  }

  function detachPersonaDrawerWatchers() {
    if (state.drawerSubObserver) {
      try { state.drawerSubObserver.disconnect(); } catch (_) {}
      state.drawerSubObserver = null;
    }
    if (state.drawerObserver) {
      try { state.drawerObserver.disconnect(); } catch (_) {}
      state.drawerObserver = null;
    }
    if (state.visibilityObserver) {
      try { state.visibilityObserver.disconnect(); } catch (_) {}
      state.visibilityObserver = null;
    }
    state.observedTarget = null;
    state.personaBlockVisible = null;
    state.clickAbort?.abort();
    state.clickAbort = null;
  }

  function disconnectPanelImageObservers() {
    panelImageCoord.release("bg_menu_content", PANEL_IMG_CONSUMER);
    panelImageCoord.release("rm_print_characters_block", PANEL_IMG_CONSUMER);
    state.bgObserver = null;
    state.bgObservedEl = null;
    state.rmCharObserver = null;
    state.rmCharObservedEl = null;
  }

  function syncBgPanelOpt() {
    const active = Boolean(!state.cleaned && prefs.enabled && prefs.bgPanelOpt);
    DOC.documentElement?.classList?.toggle("ft-ui-panel-opt", active);

    if (!active) {
      disconnectPanelImageObservers();
      return;
    }

    const onTagged = (count) => {
      if (count > 0) stats.bgLazyTagged += count;
    };
    panelImageCoord.acquire("bg_menu_content", PANEL_IMG_CONSUMER, onTagged);
    panelImageCoord.acquire("rm_print_characters_block", PANEL_IMG_CONSUMER, onTagged);

    const bgSt = panelImageCoord.getContainerState("bg_menu_content");
    const rmSt = panelImageCoord.getContainerState("rm_print_characters_block");
    state.bgObservedEl = bgSt.observedEl;
    state.rmCharObservedEl = rmSt.observedEl;
  }

  /* ── 背景切换延迟：解除 backgrounds.js 在 CHAT_CHANGED 中 95ms+ 同步样式回流阻塞 ── */

  function clearBgDeferTimers() {
    if (state.bgDeferRaf1 !== null) {
      WIN.cancelAnimationFrame(state.bgDeferRaf1);
      state.bgDeferRaf1 = null;
    }
    if (state.bgDeferRaf2 !== null) {
      WIN.cancelAnimationFrame(state.bgDeferRaf2);
      state.bgDeferRaf2 = null;
    }
    if (state.bgDeferTimer !== null) {
      WIN.clearTimeout(state.bgDeferTimer);
      state.bgDeferTimer = null;
    }
  }

  function cancelPendingBgDefer(countAsCanceled = true) {
    state.bgDeferSeq += 1;
    clearBgDeferTimers();
    const prevJob = state.bgDeferPendingJob;
    state.bgDeferPendingJob = null;
    if (prevJob && countAsCanceled) {
      stats.bgDeferredCanceled += 1;
    }
    return prevJob;
  }

  function executeBgDeferJob(job, origFn, triggerMode = "deferred") {
    if (!job || typeof origFn !== "function") return;
    const tExec0 = WIN.performance.now();
    const flBefore = typeof forcedLayoutReader === "function" ? forcedLayoutReader() : null;
    let ok = true;
    let errorName = "";
    try {
      const ret = origFn.apply(job.self, job.savedArgs);
      if (ret && typeof ret.then === "function") {
        ret.catch(() => {
          stats.bgDeferredErrors += 1;
          notify();
        });
      }
    } catch (err) {
      ok = false;
      errorName = String(err?.name || "Error").slice(0, 80);
      stats.bgDeferredErrors += 1;
    }
    const tExecEnd = WIN.performance.now();
    const flAfter = typeof forcedLayoutReader === "function" ? forcedLayoutReader() : null;
    if (ok) {
      stats.bgDeferredExecuted += 1;
      stats.bgDeferredRuns = stats.bgDeferredExecuted;
    }
    const runRec = {
      seq: job.seq,
      triggerMode,
      scheduledAt: Number(job.scheduledAt.toFixed(1)),
      executedAt: Number(tExec0.toFixed(1)),
      delayMs: Number(Math.max(0, tExec0 - job.scheduledAt).toFixed(1)),
      execMs: Number(Math.max(0, tExecEnd - tExec0).toFixed(2)),
      forcedLayoutBeforeMs: Number.isFinite(flBefore) ? Number(flBefore.toFixed(2)) : null,
      forcedLayoutAfterMs: Number.isFinite(flAfter) ? Number(flAfter.toFixed(2)) : null,
      forcedLayoutDeltaMs:
        Number.isFinite(flBefore) && Number.isFinite(flAfter)
          ? Number(Math.max(0, flAfter - flBefore).toFixed(2))
          : null,
      ok,
      errorName,
    };
    state.bgDeferRuns.push(runRec);
    if (state.bgDeferRuns.length > 30) state.bgDeferRuns.shift();
    notify();
  }

  function inspectBackgroundsCandidate(fn) {
    if (typeof fn !== "function") return { matched: false };
    try {
      const realFn = typeof fn.__ftOriginalListener === "function" ? fn.__ftOriginalListener : fn;
      const src = Function.prototype.toString.call(realFn);
      const compact = src.replace(/\s+/g, " ").trim();

      if (/authors-note|extension_floating_prompt|checkCharEmbeddedRegexScripts|loadPersonaForCurrentChat|openWelcomeScreen|world_names\.includes|__TAVERN_LAYOUT_ENGINE/i.test(src)) {
        return { matched: false };
      }

      const hasBgMeta = /\bBG_METADATA_KEY\b|\bcustom_background\b|\bbg_custom\b/i.test(src);
      const hasBg1 = /#bg1\b/.test(src);
      const hasBgAction = /background-image|\bsetBackground\b|\bbg_load\b|\block_background\b|\bloadBackground\b|\blockedUrl\b/i.test(src);

      if (hasBgMeta && hasBg1 && hasBgAction) {
        return {
          matched: true,
          rule: "BG_METADATA_KEY+#bg1+bgAction",
          fnName: String(realFn.name || "onChatChanged"),
          snippet: compact.slice(0, 120),
        };
      }
      if (hasBg1 && /background-image/i.test(src) && /chat_metadata\b/i.test(src)) {
        return {
          matched: true,
          rule: "chat_metadata+#bg1+background-image",
          fnName: String(realFn.name || "onChatChanged"),
          snippet: compact.slice(0, 120),
        };
      }
      return { matched: false };
    } catch (_) {
      return { matched: false };
    }
  }

  function installBgDeferHook({ silentFallback = false } = {}) {
    if (state.bgDeferHook) {
      const { bucket, wrappedFn } = state.bgDeferHook;
      if (Array.isArray(bucket) && bucket.includes(wrappedFn)) {
        return true;
      }
      state.bgDeferHook = null;
    }

    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const et = ctx?.event_types || ctx?.eventTypes || {};
    const ccKey = et.CHAT_CHANGED || "chat_id_changed";
    const eventsObj = es?.events || es?._events;
    const bucket = eventsObj?.[ccKey];

    if (!es || !eventsObj) {
      if (!silentFallback) stats.bgDeferFallbackCount += 1;
      state.bgDeferIdentified = {
        found: false,
        index: -1,
        fnName: "",
        matchedRule: "",
        sourceSnippet: "",
        failureReason: "SillyTavern eventSource 尚未就绪",
      };
      notify();
      return false;
    }
    if (!Array.isArray(bucket) || bucket.length === 0) {
      if (!silentFallback) stats.bgDeferFallbackCount += 1;
      state.bgDeferIdentified = {
        found: false,
        index: -1,
        fnName: "",
        matchedRule: "",
        sourceSnippet: "",
        failureReason: `CHAT_CHANGED (${ccKey}) 监听数组为空`,
      };
      notify();
      return false;
    }

    for (let i = 0; i < bucket.length; i++) {
      const fn = bucket[i];
      if (typeof fn !== "function" || fn.__ftBgDeferred) continue;
      const check = inspectBackgroundsCandidate(fn);
      if (!check.matched) continue;

      const origFn = fn;
      const wrappedFn = function (...args) {
        if (!prefs.enabled || !prefs.bgDefer || state.cleaned) {
          return origFn.apply(this, args);
        }
        cancelPendingBgDefer(true);
        const mySeq = state.bgDeferSeq;
        const job = {
          seq: mySeq,
          self: this,
          savedArgs: args,
          scheduledAt: WIN.performance.now(),
        };
        state.bgDeferPendingJob = job;
        stats.bgDeferredScheduled += 1;
        notify();

        state.bgDeferRaf1 = WIN.requestAnimationFrame(() => {
          state.bgDeferRaf1 = null;
          if (state.cleaned || mySeq !== state.bgDeferSeq) return;
          state.bgDeferRaf2 = WIN.requestAnimationFrame(() => {
            state.bgDeferRaf2 = null;
            if (state.cleaned || mySeq !== state.bgDeferSeq) return;
            state.bgDeferTimer = WIN.setTimeout(() => {
              state.bgDeferTimer = null;
              if (state.cleaned || mySeq !== state.bgDeferSeq) return;
              const activeJob = state.bgDeferPendingJob;
              state.bgDeferPendingJob = null;
              executeBgDeferJob(activeJob || job, origFn, "deferred");
            }, 0);
          });
        });
      };

      try {
        Object.defineProperty(wrappedFn, "name", { value: origFn.name || "onChatChanged", configurable: true });
      } catch (_) {}
      wrappedFn.__ftBgDeferred = true;
      wrappedFn.__ftOriginalListener = origFn;

      bucket[i] = wrappedFn;
      state.bgDeferHook = { bucket, wrappedFn, origFn, index: i };
      state.bgDeferIdentified = {
        found: true,
        index: i + 1,
        fnName: check.fnName,
        matchedRule: check.rule,
        sourceSnippet: check.snippet,
        failureReason: "",
      };
      notify();
      return true;
    }

    if (!silentFallback) stats.bgDeferFallbackCount += 1;
    state.bgDeferIdentified = {
      found: false,
      index: -1,
      fnName: "",
      matchedRule: "",
      sourceSnippet: "",
      failureReason: `遍历 ${bucket.length} 个 CHAT_CHANGED 监听未命中 scripts/backgrounds.js（等待 APP_READY 后自动补挂）`,
    };
    notify();
    return false;
  }

  function removeBgDeferHook({ flushPending = false } = {}) {
    const pendingJob = cancelPendingBgDefer(false);
    const hook = state.bgDeferHook;
    if (hook) {
      const { bucket, wrappedFn, origFn } = hook;
      try {
        if (Array.isArray(bucket)) {
          const idx = bucket.indexOf(wrappedFn);
          if (idx !== -1) bucket[idx] = origFn;
        }
      } catch (_) {}
      state.bgDeferHook = null;
      if (flushPending && pendingJob && !state.cleaned) {
        executeBgDeferJob(pendingJob, origFn, "flushed-on-disable");
      }
    }
    notify();
  }

  function ensureBgDeferHook({ silentFallback = true } = {}) {
    if (state.cleaned || !prefs.enabled || !prefs.bgDefer) return false;
    return installBgDeferHook({ silentFallback });
  }

  /* ── 正则抽屉刷新延迟：解除 extensions/regex checkCharEmbeddedRegexScripts 在 CHAT_CHANGED 中 ~49ms 串行阻塞 ── */

  function clearRegexDeferTimers() {
    if (state.regexDeferRaf1 !== null) {
      WIN.cancelAnimationFrame(state.regexDeferRaf1);
      state.regexDeferRaf1 = null;
    }
    if (state.regexDeferRaf2 !== null) {
      WIN.cancelAnimationFrame(state.regexDeferRaf2);
      state.regexDeferRaf2 = null;
    }
    if (state.regexDeferTimer !== null) {
      WIN.clearTimeout(state.regexDeferTimer);
      state.regexDeferTimer = null;
    }
  }

  function cancelPendingRegexDefer(countAsCanceled = true) {
    state.regexDeferSeq += 1;
    clearRegexDeferTimers();
    const prevJob = state.regexDeferPendingJob;
    state.regexDeferPendingJob = null;
    if (prevJob && countAsCanceled) {
      stats.regexDeferredCanceled += 1;
    }
    return prevJob;
  }

  function executeRegexDeferJob(job, origFn, triggerMode = "deferred") {
    if (!job || typeof origFn !== "function") return;
    const tExec0 = WIN.performance.now();
    const flBefore = typeof forcedLayoutReader === "function" ? forcedLayoutReader() : null;
    let ok = true;
    let errorName = "";
    try {
      const ret = origFn.apply(job.self, job.savedArgs);
      if (ret && typeof ret.then === "function") {
        ret.catch(() => {
          stats.regexDeferredErrors += 1;
          notify();
        });
      }
    } catch (err) {
      ok = false;
      errorName = String(err?.name || "Error").slice(0, 80);
      stats.regexDeferredErrors += 1;
    }
    const tExecEnd = WIN.performance.now();
    const flAfter = typeof forcedLayoutReader === "function" ? forcedLayoutReader() : null;
    if (ok) {
      stats.regexDeferredExecuted += 1;
    }
    const runRec = {
      seq: job.seq,
      triggerMode,
      scheduledAt: Number(job.scheduledAt.toFixed(1)),
      executedAt: Number(tExec0.toFixed(1)),
      delayMs: Number(Math.max(0, tExec0 - job.scheduledAt).toFixed(1)),
      execMs: Number(Math.max(0, tExecEnd - tExec0).toFixed(2)),
      forcedLayoutBeforeMs: Number.isFinite(flBefore) ? Number(flBefore.toFixed(2)) : null,
      forcedLayoutAfterMs: Number.isFinite(flAfter) ? Number(flAfter.toFixed(2)) : null,
      forcedLayoutDeltaMs:
        Number.isFinite(flBefore) && Number.isFinite(flAfter)
          ? Number(Math.max(0, flAfter - flBefore).toFixed(2))
          : null,
      ok,
      errorName,
    };
    state.regexDeferRuns.push(runRec);
    if (state.regexDeferRuns.length > 30) state.regexDeferRuns.shift();
    notify();
  }

  function inspectRegexDeferCandidate(fn) {
    if (typeof fn !== "function") return { matched: false };
    try {
      const realFn = typeof fn.__ftOriginalListener === "function" ? fn.__ftOriginalListener : fn;
      const fnName = String(realFn.name || "");
      const src = Function.prototype.toString.call(realFn);
      const compact = src.replace(/\s+/g, " ").trim();

      if (/BG_METADATA_KEY|#bg1\b|authors-note|loadPersonaForCurrentChat|openWelcomeScreen|__TAVERN_LAYOUT_ENGINE/i.test(src)) {
        return { matched: false };
      }

      if (fnName === "checkCharEmbeddedRegexScripts") {
        return {
          matched: true,
          rule: "fnName:checkCharEmbeddedRegexScripts",
          fnName,
          snippet: compact.slice(0, 120),
        };
      }
      if (/allowed_regex_scripts|regex_scripts/i.test(src) && /reloadRegex|loadRegexScripts|scoped|embedded/i.test(src)) {
        return {
          matched: true,
          rule: "regex_scripts+scoped/embedded",
          fnName: fnName || "checkCharEmbeddedRegexScripts",
          snippet: compact.slice(0, 120),
        };
      }
      return { matched: false };
    } catch (_) {
      return { matched: false };
    }
  }

  function installRegexDeferHook({ silentFallback = false } = {}) {
    if (state.regexDeferHook) {
      const { bucket, wrappedFn } = state.regexDeferHook;
      if (Array.isArray(bucket) && bucket.includes(wrappedFn)) return true;
      state.regexDeferHook = null;
    }

    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const et = ctx?.event_types || ctx?.eventTypes || {};
    const ccKey = et.CHAT_CHANGED || "chat_id_changed";
    const eventsObj = es?.events || es?._events;
    const bucket = eventsObj?.[ccKey];

    if (!es || !eventsObj || !Array.isArray(bucket) || bucket.length === 0) {
      if (!silentFallback) stats.regexDeferFallbackCount += 1;
      state.regexDeferIdentified = {
        found: false,
        index: -1,
        fnName: "",
        matchedRule: "",
        sourceSnippet: "",
        failureReason: "CHAT_CHANGED 监听数组尚未就绪",
      };
      notify();
      return false;
    }

    for (let i = 0; i < bucket.length; i++) {
      const fn = bucket[i];
      if (typeof fn !== "function" || fn.__ftRegexDeferred) continue;
      const check = inspectRegexDeferCandidate(fn);
      if (!check.matched) continue;

      const origFn = fn;
      const wrappedFn = function (...args) {
        if (!prefs.enabled || !prefs.regexDefer || state.cleaned) {
          return origFn.apply(this, args);
        }
        cancelPendingRegexDefer(true);
        const mySeq = state.regexDeferSeq;
        const job = {
          seq: mySeq,
          self: this,
          savedArgs: args,
          scheduledAt: WIN.performance.now(),
        };
        state.regexDeferPendingJob = job;
        stats.regexDeferredScheduled += 1;
        notify();

        state.regexDeferRaf1 = WIN.requestAnimationFrame(() => {
          state.regexDeferRaf1 = null;
          if (state.cleaned || mySeq !== state.regexDeferSeq) return;
          state.regexDeferRaf2 = WIN.requestAnimationFrame(() => {
            state.regexDeferRaf2 = null;
            if (state.cleaned || mySeq !== state.regexDeferSeq) return;
            state.regexDeferTimer = WIN.setTimeout(() => {
              state.regexDeferTimer = null;
              if (state.cleaned || mySeq !== state.regexDeferSeq) return;
              const activeJob = state.regexDeferPendingJob;
              state.regexDeferPendingJob = null;
              executeRegexDeferJob(activeJob || job, origFn, "deferred");
            }, 12);
          });
        });
      };

      try {
        Object.defineProperty(wrappedFn, "name", { value: origFn.name || "checkCharEmbeddedRegexScripts", configurable: true });
      } catch (_) {}
      wrappedFn.__ftRegexDeferred = true;
      wrappedFn.__ftOriginalListener = origFn;

      bucket[i] = wrappedFn;
      state.regexDeferHook = { bucket, wrappedFn, origFn, index: i };
      state.regexDeferIdentified = {
        found: true,
        index: i + 1,
        fnName: check.fnName,
        matchedRule: check.rule,
        sourceSnippet: check.snippet,
        failureReason: "",
      };
      notify();
      return true;
    }

    if (!silentFallback) stats.regexDeferFallbackCount += 1;
    state.regexDeferIdentified = {
      found: false,
      index: -1,
      fnName: "",
      matchedRule: "",
      sourceSnippet: "",
      failureReason: `遍历 ${bucket.length} 个 CHAT_CHANGED 监听未命中 extensions/regex（等待 APP_READY 后自动补挂）`,
    };
    notify();
    return false;
  }

  function removeRegexDeferHook({ flushPending = false } = {}) {
    const pendingJob = cancelPendingRegexDefer(false);
    const hook = state.regexDeferHook;
    if (hook) {
      const { bucket, wrappedFn, origFn } = hook;
      try {
        if (Array.isArray(bucket)) {
          const idx = bucket.indexOf(wrappedFn);
          if (idx !== -1) bucket[idx] = origFn;
        }
      } catch (_) {}
      state.regexDeferHook = null;
      if (flushPending && pendingJob && !state.cleaned) {
        executeRegexDeferJob(pendingJob, origFn, "flushed-on-disable");
      }
    }
    notify();
  }

  function ensureDeferredHooks({ silentFallback = true } = {}) {
    const bgOk = ensureBgDeferHook({ silentFallback });
    const rxOk = !state.cleaned && prefs.enabled && prefs.regexDefer
      ? installRegexDeferHook({ silentFallback })
      : false;
    return bgOk || rxOk;
  }

  /* ── 楼层重复 <style> 去重提升：将 N 份完全相同的楼层内联样式合并为 <head> 唯一共享表 ── */

  function fnv1aHashHex(str) {
    let h = 0x811c9dc5;
    const len = str.length;
    for (let i = 0; i < len; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  }

  function isStyleDeduplicable(styleEl) {
    if (!styleEl || styleEl.nodeType !== 1 || styleEl.tagName !== "STYLE") return false;
    if (styleEl.hasAttribute("data-ft-shared-chat-style")) return false;
    if (styleEl.id || styleEl.hasAttribute("scoped")) return false;
    const raw = styleEl.textContent || "";
    const trimmed = raw.trim();
    if (trimmed.length < 64) return false;
    // 跳过隐式 @scope（依赖父节点作用域的样式不可提升到 <head>）
    if (/@scope\b/i.test(trimmed)) return false;
    return true;
  }

  function clearSharedChatStyles() {
    for (const rec of state.sharedStyles.values()) {
      try { rec.styleEl?.remove(); } catch (_) {}
    }
    state.sharedStyles.clear();
    state.removedMsgStyles = [];
    stats.hoistedStyleGroups = 0;
  }

  function restoreDedupedStyles() {
    state.styleDedupApplying = true;
    try {
      for (let i = state.removedMsgStyles.length - 1; i >= 0; i--) {
        const item = state.removedMsgStyles[i];
        try {
          if (item.parent && item.styleEl && !item.styleEl.parentNode) {
            if (item.nextSibling && item.nextSibling.parentNode === item.parent) {
              item.parent.insertBefore(item.styleEl, item.nextSibling);
            } else {
              item.parent.appendChild(item.styleEl);
            }
          }
        } catch (_) {}
      }
      clearSharedChatStyles();
      notify();
    } finally {
      state.styleDedupApplying = false;
    }
  }

  function dedupChatStyles(chatRoot = null, itemEls = null) {
    if (state.cleaned || state.styleDedupApplying || !prefs.enabled || !prefs.styleDedup) return 0;
    const chatEl = chatRoot || DOC.getElementById("chat");
    const hasExplicitItems = Array.isArray(itemEls) && itemEls.length > 0;
    if (!chatEl && !hasExplicitItems) return 0;

    // 若聊天已清空，顺手释放上一聊天的共享样式表防串场
    if (!hasExplicitItems && chatEl && !chatEl.querySelector(".mes")) {
      if (state.sharedStyles.size > 0) clearSharedChatStyles();
      return 0;
    }

    let styles = [];
    if (hasExplicitItems) {
      // 同时扫描已离屏(在内存中)与当前挂载的全部楼层节点：
      // 对离屏节点执行 el.remove() 不会惊动 document.body 的任何外部 MutationObserver！
      for (let i = 0; i < itemEls.length; i++) {
        const node = itemEls[i];
        if (!node || node.nodeType !== 1) continue;
        const found = node.getElementsByTagName("style");
        for (let j = 0; j < found.length; j++) {
          styles.push(found[j]);
        }
      }
    } else if (chatEl) {
      styles = chatEl.querySelectorAll(".mes style");
    }
    if (!styles || styles.length === 0) return 0;

    // 1. 按 (hash:len) 分组统计当前聊天中所有候选 <style>
    const groups = new Map(); // hashKey -> { cssText, hashHex, nodes: [] }
    for (let i = 0; i < styles.length; i++) {
      const el = styles[i];
      if (!isStyleDeduplicable(el)) continue;
      const cssText = el.textContent || "";
      const hashHex = fnv1aHashHex(cssText);
      const key = `${hashHex}:${cssText.length}`;
      let g = groups.get(key);
      if (!g) {
        g = { cssText, hashHex, nodes: [] };
        groups.set(key, g);
      }
      g.nodes.push(el);
    }

    // 2. 仅对「已提升过」或「本轮出现 >= 2 次」的重复样式进行去重提升，
    //    单楼独有样式原封不动保留在楼层内，确保 100% 视觉等价！
    let collapsedNow = 0;
    state.styleDedupApplying = true;
    try {
      const head = DOC.head || DOC.documentElement;
      for (const [key, g] of groups.entries()) {
        const alreadyShared = state.sharedStyles.get(key);
        if (!alreadyShared && g.nodes.length < 2) continue;

        let sharedRec = alreadyShared;
        if (!sharedRec) {
          const sharedEl = DOC.createElement("style");
          sharedEl.setAttribute("data-ft-shared-chat-style", g.hashHex);
          sharedEl.textContent = g.cssText;
          head.appendChild(sharedEl);
          sharedRec = { styleEl: sharedEl, cssText: g.cssText, count: 0 };
          state.sharedStyles.set(key, sharedRec);
        }

        for (let i = 0; i < g.nodes.length; i++) {
          const el = g.nodes[i];
          const parent = el.parentNode;
          if (!parent) continue;
          const nextSibling = el.nextSibling;
          el.remove();
          if (state.removedMsgStyles.length < 400) {
            state.removedMsgStyles.push({ styleEl: el, parent, nextSibling, hashKey: key });
          }
          sharedRec.count += 1;
          collapsedNow += 1;
        }
      }
    } finally {
      state.styleDedupApplying = false;
    }

    if (collapsedNow > 0) {
      stats.dedupedStyleNodes += collapsedNow;
      stats.hoistedStyleGroups = state.sharedStyles.size;
      notify();
    }
    return collapsedNow;
  }

  function syncStyleDedupObserver() {
    if (state.styleDedupObserver) {
      try { state.styleDedupObserver.disconnect(); } catch (_) {}
      state.styleDedupObserver = null;
    }
    if (state.cleaned || !prefs.enabled || !prefs.styleDedup) {
      if (state.sharedStyles.size > 0 || state.removedMsgStyles.length > 0) {
        restoreDedupedStyles();
      }
      return;
    }
    const chatEl = DOC.getElementById("chat");
    if (!chatEl || typeof WIN.MutationObserver !== "function") return;
    dedupChatStyles(chatEl);
    state.styleDedupObserver = new WIN.MutationObserver((mutations) => {
      if (state.styleDedupApplying || !prefs.enabled || !prefs.styleDedup) return;
      // 虚拟化开启时由虚拟化引擎在「零回流预卸载」之后统一调用去重，避免抢在卸载前改动 <head> 触发全量回流！
      if (typeof virtualizerActiveReader === "function" && virtualizerActiveReader()) return;
      let hasAdded = false;
      for (let i = 0; i < mutations.length; i++) {
        if (mutations[i].addedNodes.length > 0) {
          hasAdded = true;
          break;
        }
      }
      if (hasAdded) dedupChatStyles(chatEl);
    });
    state.styleDedupObserver.observe(chatEl, { childList: true });
  }

  /* ── 最近聊天 /api/chats/recent 微任务直出缓存 + 空闲预热 ── */

  function isRecentChatsCacheActive() {
    return Boolean(prefs.enabled && prefs.recentChatsCache);
  }

  function makeRecentKey(pathname, init) {
    const body = typeof init?.body === "string" ? init.body : "";
    return `${pathname}|${body.slice(0, 160)}`;
  }

  function invalidateRecentChats(hardClear = true) {
    if (hardClear) {
      state.recentCacheMap.clear();
      state.recentInFlight.clear();
    } else {
      for (const entry of state.recentCacheMap.values()) {
        entry.stale = true;
      }
    }
    notify();
  }

  function scheduleIdlePrewarm(nativeFetchFn) {
    if (!isRecentChatsCacheActive() || !state.lastRecentRequest || typeof nativeFetchFn !== "function") return;
    if (state.prewarmTimer !== null) WIN.clearTimeout(state.prewarmTimer);
    state.prewarmTimer = WIN.setTimeout(() => {
      state.prewarmTimer = null;
      if (!isRecentChatsCacheActive() || !state.lastRecentRequest) return;
      const { url, init, key } = state.lastRecentRequest;
      if (state.recentInFlight.has(key)) return;
      const p = nativeFetchFn(url, init)
        .then(async (res) => {
          if (res && res.ok) {
            const text = await res.text();
            state.recentCacheMap.set(key, {
              text,
              status: res.status,
              statusText: res.statusText,
              cachedAt: Date.now(),
              expiresAt: Date.now() + RECENT_CACHE_TTL_MS,
              stale: false,
            });
            stats.recentPrewarms += 1;
            notify();
          }
        })
        .catch(() => {})
        .finally(() => {
          state.recentInFlight.delete(key);
        });
      state.recentInFlight.set(key, p);
    }, 1800);
  }

  function handleFetch({ pathname, method, input, init, nativeFetch, makeFastJsonResponse }) {
    if (!isRecentChatsCacheActive() || method !== "POST") return null;

    if (
      pathname === "/api/chats/delete" ||
      pathname === "/api/chats/rename" ||
      pathname === "/api/chats/import" ||
      pathname === "/api/chats/duplicate" ||
      pathname === "/api/characters/delete" ||
      pathname === "/api/groups/delete"
    ) {
      invalidateRecentChats(true);
      return null;
    }

    if (pathname === "/api/chats/save") {
      invalidateRecentChats(false);
      scheduleIdlePrewarm(nativeFetch);
      return null;
    }

    if (pathname !== "/api/chats/recent") return null;

    const key = makeRecentKey(pathname, init);
    const reqUrl = typeof input === "string" ? input : input?.url || pathname;
    state.lastRecentRequest = {
      url: reqUrl,
      init: init ? { ...init } : { method: "POST" },
      key,
    };

    const nowMs = Date.now();
    const existing = state.recentCacheMap.get(key);
    if (existing && existing.expiresAt > nowMs) {
      stats.recentCacheHits += 1;
      notify();
      if (existing.stale) {
        scheduleIdlePrewarm(nativeFetch);
      }
      return Promise.resolve(makeFastJsonResponse(existing, "X-ST-RecentChats-Cache", "HIT"));
    }

    stats.recentCacheMisses += 1;
    let inFlight = state.recentInFlight.get(key);
    if (!inFlight) {
      inFlight = nativeFetch(input, init)
        .then(async (res) => {
          if (res && res.ok) {
            const text = await res.text();
            const entry = {
              text,
              status: res.status,
              statusText: res.statusText,
              cachedAt: Date.now(),
              expiresAt: Date.now() + RECENT_CACHE_TTL_MS,
              stale: false,
            };
            state.recentCacheMap.set(key, entry);
            notify();
            return makeFastJsonResponse(entry, "X-ST-RecentChats-Cache", "MISS-STORED");
          }
          return res;
        })
        .finally(() => {
          state.recentInFlight.delete(key);
        });
      state.recentInFlight.set(key, inFlight);
    }
    return inFlight.then((res) => (res && typeof res.clone === "function" ? res.clone() : res));
  }

  function bindSTEvents() {
    unbindSTEvents();
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const et = ctx?.event_types || ctx?.eventTypes || {};
    if (!es || typeof es.on !== "function") return;

    const bind = (ev, fn) => {
      if (!ev) return;
      es.on(ev, fn);
      state.stEventUnsubs.push([ev, fn]);
    };
    const markStale = () => {
      if (!isRecentChatsCacheActive()) return;
      invalidateRecentChats(false);
    };
    const hardReset = () => {
      if (!isRecentChatsCacheActive()) return;
      invalidateRecentChats(true);
    };

    const onAppReadyRetry = () => {
      ensureVisibilityObserver();
      syncStyleDedupObserver();
      if (prefs.enabled && prefs.bgDefer && !state.bgDeferHook) {
        installBgDeferHook({ silentFallback: false });
      }
      if (prefs.enabled && prefs.regexDefer && !state.regexDeferHook) {
        installRegexDeferHook({ silentFallback: false });
      }
    };
    const onChatChangedGuard = (newChatId) => {
      triggerChatBurstShield();
      // 若此时背景延迟/正则抽屉延迟尚未挂上钩子，在目标监听器执行前最后一次补挂！
      if (prefs.enabled && prefs.bgDefer && !state.bgDeferHook) {
        installBgDeferHook({ silentFallback: false });
      }
      if (prefs.enabled && prefs.regexDefer && !state.regexDeferHook) {
        installRegexDeferHook({ silentFallback: false });
      }
      if (!newChatId) {
        clearSharedChatStyles();
      } else if (prefs.enabled && prefs.styleDedup && !(typeof virtualizerActiveReader === "function" && virtualizerActiveReader())) {
        dedupChatStyles();
      }
    };

    bind(et.MESSAGE_SENT || "message_sent", markStale);
    bind(et.MESSAGE_RECEIVED || "message_received", markStale);
    bind(et.CHAT_CREATED || "chat_created", hardReset);
    bind(et.CHAT_DELETED || "chat_deleted", hardReset);
    bind(et.APP_READY || "app_ready", onAppReadyRetry);
    bind(et.SETTINGS_LOADED_AFTER || "settings_loaded_after", onAppReadyRetry);

    const ccEv = et.CHAT_CHANGED || "chat_id_changed";
    if (typeof es.makeFirst === "function") {
      es.makeFirst(ccEv, onChatChangedGuard);
      state.stEventUnsubs.push([ccEv, onChatChangedGuard]);
    } else {
      bind(ccEv, onChatChangedGuard);
    }
  }

  // Mark only the three regions affected by this transient shield; never flip
  // a class on html/body (which invalidates style across unrelated workspaces).
  function clearChatBurstShield() {
    if (state.chatBurstTimer !== null) {
      WIN.clearTimeout(state.chatBurstTimer);
      state.chatBurstTimer = null;
    }
    for (const el of state.chatBurstTargets) el.classList?.remove("ft-chat-switch-burst");
    state.chatBurstTargets.clear();
  }

  function triggerChatBurstShield() {
    if (state.cleaned || !prefs.enabled) return;
    const targets = new Set(["saved_scoped_scripts", "saved_preset_scripts", "chat"]
      .map(id => DOC.getElementById(id)).filter(el => el?.classList));
    for (const el of state.chatBurstTargets) {
      if (!targets.has(el)) el.classList.remove("ft-chat-switch-burst");
    }
    for (const el of targets) {
      if (!el.classList.contains("ft-chat-switch-burst")) el.classList.add("ft-chat-switch-burst");
    }
    state.chatBurstTargets = targets;
    if (state.chatBurstTimer !== null) WIN.clearTimeout(state.chatBurstTimer);
    state.chatBurstTimer = WIN.setTimeout(clearChatBurstShield, 280);
  }

  function unbindSTEvents() {
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const removeFn = es?.removeListener || es?.off;
    if (es && typeof removeFn === "function") {
      for (const [ev, fn] of state.stEventUnsubs) {
        try { removeFn.call(es, ev, fn); } catch (_) {}
      }
    }
    state.stEventUnsubs = [];
  }

  function syncHooks() {
    if (prefs.enabled && prefs.personaLazy) {
      installPersonaLazyHooks();
      attachPersonaDrawerWatchers();
    } else {
      removePersonaLazyHooks();
      detachPersonaDrawerWatchers();
      restoreDeferredPersonaImages(DOC, { forceAll: true });
    }
    syncBgPanelOpt();
    syncStyleDedupObserver();
    if (prefs.enabled && prefs.bgDefer) {
      installBgDeferHook({ silentFallback: true });
    } else {
      removeBgDeferHook({ flushPending: true });
    }
    if (prefs.enabled && prefs.regexDefer) {
      installRegexDeferHook({ silentFallback: true });
    } else {
      removeRegexDeferHook({ flushPending: true });
    }
    if (!isRecentChatsCacheActive()) {
      state.recentCacheMap.clear();
      state.recentInFlight.clear();
    }
    notify();
  }

  function boot() {
    if (state.booted) return;
    state.booted = true;
    state.cleaned = false;
    syncHooks();
    bindSTEvents();
    const retryInit = (isFinal = false) => {
      if (state.cleaned) return;
      if (state.stEventUnsubs.length === 0) bindSTEvents();
      ensureVisibilityObserver();
      if (prefs.enabled && prefs.bgPanelOpt) {
        syncBgPanelOpt();
      }
      if (!state.styleDedupObserver && prefs.enabled && prefs.styleDedup) {
        syncStyleDedupObserver();
      }
      if (prefs.enabled && prefs.bgDefer && !state.bgDeferHook) {
        installBgDeferHook({ silentFallback: !isFinal });
      }
      if (prefs.enabled && prefs.regexDefer && !state.regexDeferHook) {
        installRegexDeferHook({ silentFallback: !isFinal });
      }
    };
    WIN.setTimeout(() => retryInit(false), 1000);
    WIN.setTimeout(() => retryInit(false), 3000);
    WIN.setTimeout(() => retryInit(true), 6000);
  }

  function destroy() {
    if (state.cleaned) return;
    state.cleaned = true;
    state.booted = false;
    if (state.prewarmTimer !== null) {
      WIN.clearTimeout(state.prewarmTimer);
      state.prewarmTimer = null;
    }
    removePersonaLazyHooks();
    detachPersonaDrawerWatchers();
    restoreDeferredPersonaImages(DOC, { forceAll: true });
    DOC.documentElement?.classList.remove("ft-ui-panel-opt");
    disconnectPanelImageObservers();
    if (state.styleDedupObserver) {
      try { state.styleDedupObserver.disconnect(); } catch (_) {}
      state.styleDedupObserver = null;
    }
    clearChatBurstShield();
    restoreDedupedStyles();
    removeBgDeferHook({ flushPending: false });
    removeRegexDeferHook({ flushPending: false });
    unbindSTEvents();
    state.recentCacheMap.clear();
    state.recentInFlight.clear();
  }

  function setEnabled(val) {
    prefs.enabled = Boolean(val);
    if (!prefs.enabled) clearChatBurstShield();
    savePrefs();
    syncHooks();
  }

  function setPref(key, val) {
    if (!(key in DEFAULTS)) return;
    if (key === "enabled") { setEnabled(val); return; }
    prefs[key] = Boolean(val);
    savePrefs();
    syncHooks();
  }

  function clearRecentCache() {
    invalidateRecentChats(true);
  }

  function isOwnListener(fn) {
    return state.stEventUnsubs.some((x) => x[1] === fn);
  }

  return {
    boot,
    destroy,
    prefs,
    setEnabled,
    setPref,
    handleFetch,
    clearRecentCache,
    restoreDeferredPersonaImages,
    syncBgPanelOpt,
    getPanelObserverState: () => {
      const bgSt = panelImageCoord.getContainerState("bg_menu_content");
      const rmSt = panelImageCoord.getContainerState("rm_print_characters_block");
      return {
        bgObserverActive: bgSt.active,
        bgObservedEl: bgSt.observedEl,
        bgConsumers: bgSt.consumers,
        rmCharObserverActive: rmSt.active,
        rmCharObservedEl: rmSt.observedEl,
        rmCharConsumers: rmSt.consumers,
        rmCharTaggedTotal: rmSt.taggedCount,
        bgLazyTagged: stats.bgLazyTagged,
      };
    },
    ensureBgDeferHook,
    ensureDeferredHooks,
    dedupChatStyles,
    clearSharedChatStyles,
    restoreDedupedStyles,
    isRecentChatsCacheActive,
    isOwnListener,
    setForcedLayoutReader: (fn) => {
      forcedLayoutReader = typeof fn === "function" ? fn : null;
    },
    setVirtualizerActiveReader: (fn) => {
      virtualizerActiveReader = typeof fn === "function" ? fn : null;
    },
    getBgDeferDiagnostics: () => ({
      bgDeferEnabled: Boolean(prefs.enabled && prefs.bgDefer),
      bgDeferHookInstalled: Boolean(state.bgDeferHook),
      bgDeferredScheduled: stats.bgDeferredScheduled,
      bgDeferredExecuted: stats.bgDeferredExecuted,
      bgDeferredCanceled: stats.bgDeferredCanceled,
      bgDeferredErrors: stats.bgDeferredErrors,
      bgDeferFallbackCount: stats.bgDeferFallbackCount,
      identifiedListener: { ...state.bgDeferIdentified },
      lastRun: state.bgDeferRuns.length > 0 ? { ...state.bgDeferRuns[state.bgDeferRuns.length - 1] } : null,
      recentRuns: state.bgDeferRuns.slice(-10),
    }),
    getRegexDeferDiagnostics: () => ({
      regexDeferEnabled: Boolean(prefs.enabled && prefs.regexDefer),
      regexDeferHookInstalled: Boolean(state.regexDeferHook),
      regexDeferredScheduled: stats.regexDeferredScheduled,
      regexDeferredExecuted: stats.regexDeferredExecuted,
      regexDeferredCanceled: stats.regexDeferredCanceled,
      regexDeferredErrors: stats.regexDeferredErrors,
      regexDeferFallbackCount: stats.regexDeferFallbackCount,
      identifiedListener: { ...state.regexDeferIdentified },
      lastRun: state.regexDeferRuns.length > 0 ? { ...state.regexDeferRuns[state.regexDeferRuns.length - 1] } : null,
      recentRuns: state.regexDeferRuns.slice(-10),
    }),
    snapshotStats: () => ({
      ...stats,
      enabled: prefs.enabled,
      bgDeferHookInstalled: Boolean(state.bgDeferHook),
      regexDeferHookInstalled: Boolean(state.regexDeferHook),
      recentCacheEntries: state.recentCacheMap.size,
    }),
    getUiSnapshot: () => ({
      prefs: { ...prefs },
      stats: {
        ...stats,
        bgDeferHookInstalled: Boolean(state.bgDeferHook),
        regexDeferHookInstalled: Boolean(state.regexDeferHook),
        bgDeferFailureReason: state.bgDeferIdentified.failureReason || "",
        regexDeferFailureReason: state.regexDeferIdentified.failureReason || "",
        recentCacheEntries: state.recentCacheMap.size,
      },
    }),
    onChange: (fn) => {
      state.listeners.add(fn);
      return () => state.listeners.delete(fn);
    },
  };
}
