// Freesia Turbo · modules/library-panel-boost.js (v1.3.10)
// 大型资源库面板加速（Large Library Panel Boost）：
//   - 角色卡管理面板加速（#rm_print_characters_block）：默认关闭；
//       * 复用共享 panel-image-observer.js（零重复观察、零重复统计、独立启停生命周期）
//       * 分别校准 .character_select（--ft-char-item-h）与 .group_select（--ft-group-item-h）实际可见行高，跳过离屏 content-visibility 占位高度；
//       * 支持宽度变化（局部 ResizeObserver / resize）与列表重渲染的节流重校准，不制造强制回流风暴
//   - 世界书管理面板加速（#WorldInfo / #world_popup_entries_list）：默认关闭；
//       * 折叠条目渲染隔离（展开/Select2/聚焦/拖拽全豁免），局部子树+属性观察器覆盖展开收起与容器替换
//       * 大规模世界书快速筛选助手：精准保存并还原每个原生 <option> 的原始 hidden 状态（绝不无条件显示原本隐藏的选项），debounce timer 与 AbortController 统一生命周期管理，支持选择器替换自愈
//       * 复用 turbo-suite.js 现有 /api/worldinfo/get 网络缓存，不重复建设第二份内容缓存、不覆盖酒馆私有函数
//   - 基准统计与安全页面内采集辅助（明确标注 samples < 20 时的 P95 小样本波动提示，API 不可用标 unavailable）

import { getSharedPanelImageObserver } from "./panel-image-observer.js";

export function createLibraryPanelBoost({ settingsStore } = {}) {
  const WIN = window;
  const DOC = document;
  const STORAGE_KEY = "freesia-turbo-01-opt-library-boost";
  const panelImageCoord = getSharedPanelImageObserver(WIN, DOC);
  const CHAR_IMG_CONSUMER = "libraryPanelBoost";

  const DEFAULTS = {
    charPanelBoost: false,
    wiPanelBoost: false,
    wiQuickSearch: true,
  };

  function loadPrefs() {
    if (settingsStore) {
      const saved = settingsStore.get("libraryPanelBoost");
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
      settingsStore.set("libraryPanelBoost", { ...prefs });
    }
    try {
      WIN.localStorage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  const stats = {
    charLazyTagged: 0,
    charBatchesProcessed: 0,
    charMeasuredItemHeightPx: null,
    groupMeasuredItemHeightPx: null,
    charCalibrationCount: 0,
    groupCalibrationCount: 0,
    charRebinds: 0,
    wiObservedMutations: 0,
    wiMeasuredEntryHeightPx: null,
    wiCalibrationCount: 0,
    wiExpandedEntriesSeen: 0,
    wiSelectOptionsCount: 0,
    wiQuickFilterRuns: 0,
    wiQuickFilterRebinds: 0,
    wiRebinds: 0,
  };

  const state = {
    booted: false,
    cleaned: false,
    listeners: new Set(),

    // 角色卡面板自适应行高校准状态（图片观察器已统一委托给 panelImageCoord，杜绝重复观察）
    charObservedEl: null,
    charResizeObserver: null,
    charLastWidth: 0,
    charLastCalibratedAt: 0,
    charLastResizeCalibratedAt: 0,
    charCalibrateTimer: null,
    charResizeTimer: null,
    charResizeAbort: null,

    // 世界书面板观察器与快速筛选状态
    wiPanelObserver: null,
    wiPanelObservedEl: null,
    wiPanelSyncTimer: null,
    wiMutatingOwnDom: false,
    wiEntryObserver: null,
    wiEntryObservedEl: null,
    wiResizeObserver: null,
    wiResizeTimer: null,
    wiEntryLastWidth: 0,
    wiEntryLastCalibratedAt: 0,
    wiEntryLastResizeCalibratedAt: 0,
    wiBatchTimer: null,
    wiPendingWork: false,
    bootTimer: null,

    // 世界书快速筛选：严格保存原生 hidden 状态、集中管理 timer 与 AbortController
    wiFilterWrap: null,
    wiFilterInput: null,
    wiFilterStatSpan: null,
    wiFilterTargetSelect: null,
    wiFilterTimer: null,
    wiFilterAbort: null,
    wiFilterQuery: "",
    wiOrigOptionHidden: new WeakMap(), // HTMLOptionElement -> boolean (original hidden before we touched it)
    wiTrackedOptions: new Set(), // Set<HTMLOptionElement> modified or tracked on current select

    stEventUnsubs: [],
    clickAbort: null,
    lastBenchmark: null,
    benchmarks: [],
  };

  const RESERVED_PANELS = Object.freeze([
    {
      id: "preset-panel",
      name: "预设管理面板",
      status: "existing-engine-present",
      note: "加速侠已有「大预设提示词加速（Sortable 合批 + content-visibility + Tokenizer 缓存）」，不重复建设。",
    },
    {
      id: "regex-panel",
      name: "正则管理面板",
      status: "existing-engine-present",
      note: "加速侠已有「正则防卡死盾（列表渲染隔离 + 批量合并开关 + 排毒体检）」，不重复建设。",
    },
    {
      id: "persona-panel",
      name: "人设管理面板",
      status: "existing-engine-present",
      note: "加速侠已有「人设头像墙专属懒加载（#user_avatar_block）」与「人设头像缓存」，与角色卡管理严格分离，不重复建设。",
    },
    {
      id: "extensions-panel",
      name: "扩展管理面板",
      status: "reserved-p2",
      note: "预留研究方向：待大量第三方扩展抽屉实测后再决定是否需要局部按需渲染优化。",
    },
  ]);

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

  function safePerfNow() {
    try {
      if (typeof WIN.performance?.now === "function") return WIN.performance.now();
    } catch (_) {}
    return Date.now();
  }

  function scheduleBatch(fn) {
    if (typeof WIN.requestAnimationFrame === "function") {
      return { kind: "raf", id: WIN.requestAnimationFrame(fn) };
    }
    return { kind: "timeout", id: WIN.setTimeout(fn, 16) };
  }

  function cancelBatch(handle) {
    if (!handle) return;
    try {
      if (handle.kind === "raf") WIN.cancelAnimationFrame?.(handle.id);
      else WIN.clearTimeout?.(handle.id);
    } catch (_) {}
  }

  /* ══════════════════════════════════════════════════════════════════
     § 1. 角色卡管理面板加速（#rm_print_characters_block）
     - 任务 2：通过共享 panelImageCoord 复用单一图片观察器，绝不与 ui-load-boost 重复扫描
     - 任务 3：.character_select 与 .group_select 分别采样真实可见行高，写入独立 CSS 变量
  ══════════════════════════════════════════════════════════════════ */

  function getMeasurableVisibleRect(el, viewportRect = null) {
    if (!el || el.nodeType !== 1 || !el.isConnected) return null;
    if (el.style?.display === "none") return null;
    if (
      el.classList?.contains("ui-sortable-helper") ||
      el.classList?.contains("ui-sortable-placeholder")
    ) return null;

    // 每个候选节点只读取一次布局矩形，后续高度计算复用该结果。
    const rect = el.getBoundingClientRect?.();
    if (!rect || rect.height < 24 || rect.height > 460 || rect.width <= 0) return null;
    if (viewportRect) {
      if (rect.bottom <= viewportRect.top || rect.top >= viewportRect.bottom ||
          rect.right <= viewportRect.left || rect.left >= viewportRect.right) return null;
    }
    try {
      if (typeof WIN.getComputedStyle === "function") {
        const cs = WIN.getComputedStyle(el);
        if (cs && (cs.display === "none" || cs.visibility === "hidden" || cs.contentVisibility === "hidden")) return null;
      }
    } catch (_) {}
    return rect;
  }

  function collectVisibleSampleHeights(container, selector, maxSamples = 16, columns = 5, rows = 7) {
    if (!container || typeof container.querySelectorAll !== "function") return [];
    const heights = [];
    const seen = new Set();
    let containerRect = null;
    try { containerRect = container.getBoundingClientRect?.() || null; } catch (_) {}
    const viewport = {
      left: 0,
      top: 0,
      right: Number(WIN.innerWidth) || 0,
      bottom: Number(WIN.innerHeight) || 0,
    };
    const clip = containerRect ? {
      left: Math.max(viewport.left, containerRect.left),
      top: Math.max(viewport.top, containerRect.top),
      right: Math.min(viewport.right, containerRect.right),
      bottom: Math.min(viewport.bottom, containerRect.bottom),
    } : null;

    // 在当前可见容器区域做稀疏命中采样，不从 DOM 列表头部开始扫描；
    // 因此滚动到第几百/几千项时仍能采到当前视口中的真实项目。
    if (clip && clip.right > clip.left && clip.bottom > clip.top &&
        typeof DOC.elementsFromPoint === "function") {
      const width = clip.right - clip.left;
      const height = clip.bottom - clip.top;
      for (let r = 0; r < rows && heights.length < maxSamples; r++) {
        const y = clip.top + height * ((r + 0.5) / rows);
        for (let c = 0; c < columns && heights.length < maxSamples; c++) {
          const x = clip.left + width * ((c + 0.5) / columns);
          let stack = [];
          try { stack = DOC.elementsFromPoint(x, y) || []; } catch (_) {}
          for (const hit of stack) {
            const item = hit?.closest?.(selector);
            if (!item || seen.has(item) || !container.contains?.(item)) continue;
            seen.add(item);
            const rect = getMeasurableVisibleRect(item, clip);
            if (rect) heights.push(Math.round(rect.height));
            if (heights.length >= maxSamples) break;
          }
        }
      }
    }

    // 兼容不支持 elementsFromPoint 的测试环境/旧浏览器；限制最多检查 80 个候选，
    // 不在正式浏览器里对数千条目逐一读取布局。
    if (heights.length === 0 && typeof DOC.elementsFromPoint !== "function") {
      const items = container.querySelectorAll(selector);
      const scanCap = Math.min(items.length, 80);
      for (let i = 0; i < scanCap && heights.length < maxSamples; i++) {
        const rect = getMeasurableVisibleRect(items[i], viewport);
        if (rect) heights.push(Math.round(rect.height));
      }
    }
    return heights;
  }

  function medianOfHeights(heights) {
    if (!heights || heights.length === 0) return null;
    const sorted = heights.slice().sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  }

  function calibrateCharacterAndGroupHeights(container, force = false) {
    if (!container || typeof container.querySelectorAll !== "function") return;
    const now = safePerfNow();
    // 节流保护：非强制模式下 450ms 内不重复读取 getBoundingClientRect，防止强制回流风暴
    if (!force && now - state.charLastCalibratedAt < 450) return;
    state.charLastCalibratedAt = now;

    try {
      const charH = medianOfHeights(
        collectVisibleSampleHeights(container, ".character_select", 16, 5, 7)
      );
      if (charH !== null) {
        if (stats.charMeasuredItemHeightPx === null || Math.abs(charH - stats.charMeasuredItemHeightPx) >= 2) {
          stats.charMeasuredItemHeightPx = charH;
          DOC.documentElement?.style?.setProperty("--ft-char-item-h", `${charH}px`);
        }
        stats.charCalibrationCount += 1;
      }

      const groupH = medianOfHeights(
        collectVisibleSampleHeights(container, ".group_select", 16, 5, 7)
      );
      if (groupH !== null) {
        if (stats.groupMeasuredItemHeightPx === null || Math.abs(groupH - stats.groupMeasuredItemHeightPx) >= 2) {
          stats.groupMeasuredItemHeightPx = groupH;
          DOC.documentElement?.style?.setProperty("--ft-group-item-h", `${groupH}px`);
        }
        stats.groupCalibrationCount += 1;
      }
    } catch (_) {}
  }

  function scheduleCharCalibration(force = false) {
    if (state.cleaned || !prefs.charPanelBoost) return;
    if (state.charCalibrateTimer) {
      cancelBatch(state.charCalibrateTimer);
      state.charCalibrateTimer = null;
    }
    state.charCalibrateTimer = scheduleBatch(() => {
      state.charCalibrateTimer = null;
      if (state.cleaned || !prefs.charPanelBoost) return;
      const el = DOC.getElementById("rm_print_characters_block");
      if (el) calibrateCharacterAndGroupHeights(el, force);
    });
  }

  function detachCharResizeWatchers() {
    if (state.charCalibrateTimer) {
      cancelBatch(state.charCalibrateTimer);
      state.charCalibrateTimer = null;
    }
    if (state.charResizeTimer !== null) {
      WIN.clearTimeout(state.charResizeTimer);
      state.charResizeTimer = null;
    }
    if (state.charResizeObserver) {
      try { state.charResizeObserver.disconnect(); } catch (_) {}
      state.charResizeObserver = null;
    }
    if (state.charResizeAbort) {
      try { state.charResizeAbort.abort(); } catch (_) {}
      state.charResizeAbort = null;
    }
    state.charObservedEl = null;
    state.charLastWidth = 0;
  }

  function syncCharPanelBoost() {
    const active = Boolean(!state.cleaned && prefs.charPanelBoost);
    DOC.documentElement?.classList?.toggle("ft-char-lib-opt", active);

    if (!active) {
      panelImageCoord.release("rm_print_characters_block", CHAR_IMG_CONSUMER);
      detachCharResizeWatchers();
      DOC.documentElement?.style?.removeProperty?.("--ft-char-item-h");
      DOC.documentElement?.style?.removeProperty?.("--ft-group-item-h");
      stats.charMeasuredItemHeightPx = null;
      stats.groupMeasuredItemHeightPx = null;
      return;
    }

    // 委托共享协调器监听 #rm_print_characters_block 图片，并在列表变动批次后节流重校准行高
    panelImageCoord.acquire("rm_print_characters_block", CHAR_IMG_CONSUMER, (taggedCount, containerEl, didBind = false) => {
      if (taggedCount > 0) {
        stats.charLazyTagged += taggedCount;
        stats.charBatchesProcessed += 1;
      }
      if (containerEl && !state.cleaned && prefs.charPanelBoost) {
        if (didBind && containerEl !== state.charObservedEl) {
          // 容器被整体替换时重建本模块的局部 ResizeObserver；放到合批回调避免 acquire() 重入。
          if (!state.charCalibrateTimer) {
            state.charCalibrateTimer = scheduleBatch(() => {
              state.charCalibrateTimer = null;
              if (!state.cleaned && prefs.charPanelBoost) syncCharPanelBoost();
            });
          }
        } else {
          scheduleCharCalibration(false);
        }
      }
    });

    const container = DOC.getElementById("rm_print_characters_block");
    if (!container) {
      detachCharResizeWatchers();
      return;
    }

    if (state.charObservedEl === container) {
      return;
    }

    const wasBound = Boolean(state.charObservedEl);
    detachCharResizeWatchers();
    state.charObservedEl = container;
    if (wasBound) stats.charRebinds += 1;

    calibrateCharacterAndGroupHeights(container, true);

    // 仅在宽度真正发生变化（>=8px）时触发重校准
    const initRect = container.getBoundingClientRect?.();
    state.charLastWidth = Math.round(initRect?.width || 0);

    const onCharWidthChanged = (w) => {
      if (w <= 0 || Math.abs(w - state.charLastWidth) < 20) return;
      const nowTs = safePerfNow();
      if (nowTs - state.charLastResizeCalibratedAt < 1000) return;
      state.charLastWidth = w;
      if (state.charResizeTimer !== null) WIN.clearTimeout(state.charResizeTimer);
      state.charResizeTimer = WIN.setTimeout(() => {
        state.charResizeTimer = null;
        if (state.cleaned || !prefs.charPanelBoost) return;
        state.charLastResizeCalibratedAt = safePerfNow();
        scheduleCharCalibration(true);
      }, 250);
    };

    if (typeof WIN.ResizeObserver === "function") {
      state.charResizeObserver = new WIN.ResizeObserver((entries) => {
        if (state.cleaned || !prefs.charPanelBoost) return;
        onCharWidthChanged(Math.round(entries?.[0]?.contentRect?.width || 0));
      });
      try { state.charResizeObserver.observe(container); } catch (_) {}
    } else if (typeof WIN.AbortController === "function") {
      state.charResizeAbort = new WIN.AbortController();
      WIN.addEventListener(
        "resize",
        () => {
          if (state.cleaned || !prefs.charPanelBoost) return;
          const r = state.charObservedEl?.getBoundingClientRect?.();
          onCharWidthChanged(Math.round(r?.width || 0));
        },
        { signal: state.charResizeAbort.signal, passive: true }
      );
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     § 2. 世界书管理面板加速（#WorldInfo / #world_popup_entries_list）
     - 任务 5：精确保存并还原每个 <option> 原生 hidden 状态；统一管理 debounce timer 与监听清理
     - 任务 6：识别 #world_editor_select / #world_popup_entries_list 替换并自动重绑；
               条目观察器覆盖子树与属性变化（展开/折叠/Select2）并配合局部 ResizeObserver
  ══════════════════════════════════════════════════════════════════ */

  function isWiEntryExpanded(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.classList?.contains("open")) return true;
    const drawer = el.querySelector?.(".inline-drawer-content");
    if (drawer && drawer.style?.display && drawer.style.display !== "none") return true;
    if (el.querySelector?.(".select2-container--open")) return true;
    return false;
  }

  function calibrateWiEntryHeight(listEl, force = false) {
    if (!listEl || typeof listEl.querySelectorAll !== "function") return;
    const now = safePerfNow();
    if (!force && now - state.wiEntryLastCalibratedAt < 450) return;
    state.wiEntryLastCalibratedAt = now;

    try {
      const firstEntry = listEl.querySelector?.(".world_entry");
      if (!firstEntry) return;
      // 展开状态只检查当前视口命中的条目，避免扫描整本世界书。
      const visibleEntries = new Set();
      const listRect = listEl.getBoundingClientRect?.();
      if (listRect && typeof DOC.elementsFromPoint === "function") {
        const top = Math.max(0, listRect.top);
        const bottom = Math.min(Number(WIN.innerHeight) || 0, listRect.bottom);
        const x = Math.max(0, Math.min((Number(WIN.innerWidth) || 0) - 1, listRect.left + listRect.width / 2));
        const span = Math.max(0, bottom - top);
        for (let i = 0; i < 21 && span > 0; i++) {
          const y = top + span * ((i + 0.5) / 21);
          let stack = [];
          try { stack = DOC.elementsFromPoint(x, y) || []; } catch (_) {}
          for (const hit of stack) {
            const entry = hit?.closest?.(".world_entry");
            if (entry && listEl.contains?.(entry)) visibleEntries.add(entry);
          }
        }
      }
      if (visibleEntries.size === 0 && typeof DOC.elementsFromPoint !== "function") {
        const fallbackEntries = listEl.querySelectorAll(".world_entry");
        for (let i = 0; i < Math.min(fallbackEntries.length, 60); i++) visibleEntries.add(fallbackEntries[i]);
      }
      const sample = [];
      let expandedCount = 0;
      for (const el of visibleEntries) {
        if (isWiEntryExpanded(el)) {
          expandedCount += 1;
          continue;
        }
        const rect = getMeasurableVisibleRect(el, {
          left: Math.max(0, listRect?.left || 0),
          top: Math.max(0, listRect?.top || 0),
          right: Math.min(Number(WIN.innerWidth) || 0, listRect?.right || 0),
          bottom: Math.min(Number(WIN.innerHeight) || 0, listRect?.bottom || 0),
        });
        if (rect && rect.height >= 24 && rect.height <= 220) {
          sample.push(Math.round(rect.height));
        }
        if (sample.length >= 16) break;
      }
      stats.wiExpandedEntriesSeen = expandedCount;
      if (sample.length > 0) {
        sample.sort((a, b) => a - b);
        const medianH = sample[Math.floor(sample.length / 2)];
        if (medianH > 0 && medianH !== stats.wiMeasuredEntryHeightPx) {
          stats.wiMeasuredEntryHeightPx = medianH;
          DOC.documentElement?.style?.setProperty("--ft-wi-entry-h", `${medianH}px`);
        }
        stats.wiCalibrationCount += 1;
      }
    } catch (_) {}
  }

  function clearWiFilterTimer() {
    if (state.wiFilterTimer !== null) {
      WIN.clearTimeout(state.wiFilterTimer);
      state.wiFilterTimer = null;
    }
  }

  function restoreWiOptionsHiddenState(targetSelect = null) {
    const sel = targetSelect || state.wiFilterTargetSelect;
    // 优先还原当前追踪的每一个 option，精确恢复到我们介入前的原生 hidden 布尔值
    for (const opt of state.wiTrackedOptions) {
      try {
        if (state.wiOrigOptionHidden.has(opt)) {
          opt.hidden = Boolean(state.wiOrigOptionHidden.get(opt));
        }
      } catch (_) {}
    }
    if (sel && sel.options) {
      for (let i = 0; i < sel.options.length; i++) {
        const opt = sel.options[i];
        if (state.wiOrigOptionHidden.has(opt)) {
          try {
            opt.hidden = Boolean(state.wiOrigOptionHidden.get(opt));
          } catch (_) {}
        }
      }
    }
    state.wiTrackedOptions.clear();
    // 下一次启用时重新读取原生状态，避免沿用上一次筛选前的旧快照。
    state.wiOrigOptionHidden = new WeakMap();
  }

  function withWiOwnDomMutation(fn) {
    state.wiMutatingOwnDom = true;
    try {
      return fn();
    } finally {
      // 关键防死循环：主动排空我们自身插入/改文本产生的待分发 MutationRecord，绝不回流触发 wiPanelObserver！
      try { state.wiPanelObserver?.takeRecords?.(); } catch (_) {}
      state.wiMutatingOwnDom = false;
    }
  }

  function isOwnWiFilterMutation(m) {
    const wrap = state.wiFilterWrap;
    if (!wrap) return false;
    const isInsideWrap = (node) => {
      let cur = node;
      while (cur) {
        if (cur === wrap || cur.id === "ft-wi-quick-filter-wrap") return true;
        cur = cur.parentNode;
      }
      return false;
    };
    if (isInsideWrap(m?.target)) return true;
    const added = m?.addedNodes || [];
    const removed = m?.removedNodes || [];
    if (added.length > 0 || removed.length > 0) {
      let allOurs = true;
      for (let i = 0; i < added.length; i++) {
        if (!isInsideWrap(added[i])) { allOurs = false; break; }
      }
      if (allOurs) {
        for (let i = 0; i < removed.length; i++) {
          if (!isInsideWrap(removed[i])) { allOurs = false; break; }
        }
      }
      if (allOurs) return true;
    }
    return false;
  }

  function applyWiQuickFilterNow(sel, rawQuery) {
    if (!sel || !sel.options) return;
    withWiOwnDomMutation(() => {
      const q = String(rawQuery || "").trim().toLowerCase();
      state.wiFilterQuery = q;
      const options = sel.options;
      let visible = 0;
      let totalNativeVisible = 0;

      for (let i = 0; i < options.length; i++) {
        const opt = options[i];
        if (!opt) continue;
        // 首次遇到该 option 时记录其原生 hidden 状态（绝不覆写酒馆原本隐藏的选项）
        if (!state.wiOrigOptionHidden.has(opt)) {
          state.wiOrigOptionHidden.set(opt, Boolean(opt.hidden));
        }
        state.wiTrackedOptions.add(opt);
        const origHidden = Boolean(state.wiOrigOptionHidden.get(opt));
        if (origHidden) {
          if (!opt.hidden) opt.hidden = true;
          continue;
        }
        totalNativeVisible += 1;
        const text = String(opt.textContent || "").toLowerCase();
        const keep = !q || i === 0 || Boolean(opt.selected) || text.includes(q);
        const nextHidden = !keep;
        if (Boolean(opt.hidden) !== nextHidden) opt.hidden = nextHidden;
        if (keep) visible += 1;
      }

      stats.wiQuickFilterRuns += 1;
      stats.wiSelectOptionsCount = options.length;
      if (state.wiFilterStatSpan) {
        const nextStat = `${visible}/${totalNativeVisible}`;
        // 仅在文案真正变化时才更新 textContent，避免浏览器反复销毁重建 Text 节点
        if (state.wiFilterStatSpan.textContent !== nextStat) {
          state.wiFilterStatSpan.textContent = nextStat;
        }
      }
    });
  }

  function removeWiQuickFilterBar() {
    clearWiFilterTimer();
    if (state.wiFilterAbort) {
      try { state.wiFilterAbort.abort(); } catch (_) {}
      state.wiFilterAbort = null;
    }
    withWiOwnDomMutation(() => {
      restoreWiOptionsHiddenState(state.wiFilterTargetSelect);
      if (state.wiFilterWrap) {
        try { state.wiFilterWrap.remove(); } catch (_) {}
        state.wiFilterWrap = null;
        state.wiFilterInput = null;
        state.wiFilterStatSpan = null;
      }
    });
    state.wiFilterTargetSelect = null;
    state.wiFilterQuery = "";
  }

  function ensureWiQuickFilterBar() {
    if (!prefs.wiPanelBoost || !prefs.wiQuickSearch || state.cleaned) {
      removeWiQuickFilterBar();
      return;
    }
    const sel = DOC.getElementById("world_editor_select");
    if (!sel || !sel.parentNode) {
      removeWiQuickFilterBar();
      return;
    }

    const optCount = sel.options?.length || 0;
    stats.wiSelectOptionsCount = optCount;

    // 仅在世界书数量较多（>= 30 本）时挂载无侵入搜索优先筛选框
    if (optCount < 30) {
      removeWiQuickFilterBar();
      return;
    }

    // 严格核对：不仅检查 isConnected，还必须确认对应的是当前这个 #world_editor_select 元素且在同一父容器内！
    const alreadyBoundToCurrent = Boolean(
      state.wiFilterWrap &&
      state.wiFilterWrap.isConnected &&
      state.wiFilterTargetSelect === sel &&
      state.wiFilterWrap.parentNode === sel.parentNode
    );
    if (alreadyBoundToCurrent) {
      const nextPh = `⚡ 快速筛选世界书（共 ${optCount} 本）…`;
      if (state.wiFilterInput && state.wiFilterInput.placeholder !== nextPh) {
        withWiOwnDomMutation(() => {
          state.wiFilterInput.placeholder = nextPh;
        });
      }
      applyWiQuickFilterNow(sel, state.wiFilterQuery);
      return;
    }

    const prevQuery = state.wiFilterQuery;
    const hadPrevSelect = Boolean(state.wiFilterTargetSelect && state.wiFilterTargetSelect !== sel);
    removeWiQuickFilterBar();

    withWiOwnDomMutation(() => {
      const wrap = DOC.createElement("div");
      wrap.id = "ft-wi-quick-filter-wrap";
      wrap.className = "ft-wi-quick-filter-wrap";
      wrap.style.cssText = "display:flex;align-items:center;gap:6px;margin:4px 0;font-size:12px;";

      const input = DOC.createElement("input");
      input.type = "search";
      input.className = "text_pole ft-wi-quick-filter-input";
      input.placeholder = `⚡ 快速筛选世界书（共 ${optCount} 本）…`;
      input.value = prevQuery || "";
      input.style.cssText = "flex:1;min-width:140px;font-size:12px;padding:4px 8px;";

      const statSpan = DOC.createElement("span");
      statSpan.className = "ft-wi-quick-filter-stat";
      statSpan.style.cssText = "font-size:12px;opacity:.75;white-space:nowrap;";

      const abortCtrl = typeof WIN.AbortController === "function" ? new WIN.AbortController() : null;
      const sigOpts = abortCtrl ? { signal: abortCtrl.signal } : undefined;
      input.addEventListener(
        "input",
        () => {
          clearWiFilterTimer();
          state.wiFilterTimer = WIN.setTimeout(() => {
            state.wiFilterTimer = null;
            if (
              state.cleaned ||
              !prefs.wiPanelBoost ||
              state.wiFilterTargetSelect !== sel ||
              !sel.isConnected ||
              DOC.getElementById("world_editor_select") !== sel
            ) return;
            applyWiQuickFilterNow(sel, input.value);
          }, 80);
        },
        sigOpts
      );

      wrap.appendChild(input);
      wrap.appendChild(statSpan);
      sel.parentNode.insertBefore(wrap, sel);

      state.wiFilterWrap = wrap;
      state.wiFilterInput = input;
      state.wiFilterStatSpan = statSpan;
      state.wiFilterTargetSelect = sel;
      state.wiFilterAbort = abortCtrl;
      if (hadPrevSelect) stats.wiQuickFilterRebinds += 1;
    });

    // 首次挂载快照原生 hidden 状态并更新统计（不改动任何原生 hidden=true 项）
    applyWiQuickFilterNow(sel, state.wiFilterInput?.value || "");
  }

  function disconnectWiObservers() {
    if (state.wiBatchTimer !== null) {
      WIN.clearTimeout(state.wiBatchTimer);
      state.wiBatchTimer = null;
    }
    if (state.wiPanelSyncTimer !== null) {
      WIN.clearTimeout(state.wiPanelSyncTimer);
      state.wiPanelSyncTimer = null;
    }
    if (state.wiResizeTimer !== null) {
      WIN.clearTimeout(state.wiResizeTimer);
      state.wiResizeTimer = null;
    }
    state.wiPendingWork = false;
    if (state.wiEntryObserver) {
      try { state.wiEntryObserver.disconnect(); } catch (_) {}
      state.wiEntryObserver = null;
    }
    state.wiEntryObservedEl = null;
    if (state.wiResizeObserver) {
      try { state.wiResizeObserver.disconnect(); } catch (_) {}
      state.wiResizeObserver = null;
    }
    state.wiEntryLastWidth = 0;
    if (state.wiPanelObserver) {
      try { state.wiPanelObserver.disconnect(); } catch (_) {}
      state.wiPanelObserver = null;
    }
    state.wiPanelObservedEl = null;
  }

  function bindWiEntryObserver(listEl) {
    if (!listEl) {
      if (state.wiEntryObserver) {
        try { state.wiEntryObserver.disconnect(); } catch (_) {}
        state.wiEntryObserver = null;
      }
      if (state.wiResizeObserver) {
        try { state.wiResizeObserver.disconnect(); } catch (_) {}
        state.wiResizeObserver = null;
      }
      state.wiEntryObservedEl = null;
      return;
    }
    if (state.wiEntryObservedEl === listEl && state.wiEntryObserver) return;

    const wasBound = Boolean(state.wiEntryObservedEl);
    if (state.wiEntryObserver) {
      try { state.wiEntryObserver.disconnect(); } catch (_) {}
      state.wiEntryObserver = null;
    }
    if (state.wiResizeObserver) {
      try { state.wiResizeObserver.disconnect(); } catch (_) {}
      state.wiResizeObserver = null;
    }

    calibrateWiEntryHeight(listEl, true);
    state.wiEntryLastWidth = Math.round(listEl.getBoundingClientRect?.()?.width || 0);

    if (typeof WIN.MutationObserver === "function") {
      state.wiEntryObserver = new WIN.MutationObserver(() => {
        if (state.cleaned || !prefs.wiPanelBoost) return;
        stats.wiObservedMutations += 1;
        if (!state.wiPendingWork) {
          state.wiPendingWork = true;
          // 宏任务防抖，绝不阻塞主线程微任务队列
          state.wiBatchTimer = WIN.setTimeout(() => {
            state.wiBatchTimer = null;
            state.wiPendingWork = false;
            if (!state.cleaned && prefs.wiPanelBoost && state.wiEntryObservedEl) {
              calibrateWiEntryHeight(state.wiEntryObservedEl, false);
            }
          }, 150);
        }
      });
      state.wiEntryObserver.observe(listEl, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style"],
      });
      state.wiEntryObservedEl = listEl;
      if (wasBound) stats.wiRebinds += 1;
    }

    if (typeof WIN.ResizeObserver === "function") {
      state.wiResizeObserver = new WIN.ResizeObserver((entries) => {
        if (state.cleaned || !prefs.wiPanelBoost) return;
        const w = Math.round(entries?.[0]?.contentRect?.width || 0);
        if (w <= 0 || Math.abs(w - state.wiEntryLastWidth) < 20) return;
        const nowTs = safePerfNow();
        if (nowTs - state.wiEntryLastResizeCalibratedAt < 1000) return;
        state.wiEntryLastWidth = w;
        if (state.wiResizeTimer !== null) WIN.clearTimeout(state.wiResizeTimer);
        state.wiResizeTimer = WIN.setTimeout(() => {
          state.wiResizeTimer = null;
          if (state.cleaned || !prefs.wiPanelBoost) return;
          state.wiEntryLastResizeCalibratedAt = safePerfNow();
          calibrateWiEntryHeight(listEl, true);
        }, 250);
      });
      try { state.wiResizeObserver.observe(listEl); } catch (_) {}
    }
  }

  function syncWiPanelBoost() {
    const active = Boolean(!state.cleaned && prefs.wiPanelBoost);
    DOC.documentElement?.classList?.toggle("ft-wi-lib-opt", active);

    if (!active) {
      disconnectWiObservers();
      removeWiQuickFilterBar();
      DOC.documentElement?.style?.removeProperty?.("--ft-wi-entry-h");
      stats.wiMeasuredEntryHeightPx = null;
      return;
    }

    ensureWiQuickFilterBar();
    bindWiEntryObserver(DOC.getElementById("world_popup_entries_list"));

    // 局部观察 #WorldInfo 容器：严格过滤自身筛选栏变动并走宏任务防抖，彻底杜绝微任务死循环卡死！
    const panelEl = DOC.getElementById("WorldInfo");
    if (panelEl && state.wiPanelObservedEl !== panelEl && typeof WIN.MutationObserver === "function") {
      if (state.wiPanelObserver) {
        try { state.wiPanelObserver.disconnect(); } catch (_) {}
      }
      state.wiPanelObserver = new WIN.MutationObserver((mutations) => {
        if (state.cleaned || !prefs.wiPanelBoost || state.wiMutatingOwnDom) return;
        // 过滤全部由我们自身 #ft-wi-quick-filter-wrap 引起的 DOM 变动
        let hasExternalChange = false;
        for (let i = 0; i < (mutations || []).length; i++) {
          if (!isOwnWiFilterMutation(mutations[i])) {
            hasExternalChange = true;
            break;
          }
        }
        if (!hasExternalChange) return;
        if (state.wiPanelSyncTimer !== null) return;
        state.wiPanelSyncTimer = WIN.setTimeout(() => {
          state.wiPanelSyncTimer = null;
          if (state.cleaned || !prefs.wiPanelBoost) return;
          ensureWiQuickFilterBar();
          const curList = DOC.getElementById("world_popup_entries_list");
          if (curList !== state.wiEntryObservedEl) {
            bindWiEntryObserver(curList);
          }
        }, 120);
      });
      state.wiPanelObserver.observe(panelEl, { childList: true, subtree: true });
      state.wiPanelObservedEl = panelEl;
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     § 3. 大型资源库性能测试统计器与受控页面内采样辅助（任务 8 / 任务 10）
     - API 不可用标记 "unavailable"，绝不伪造 0
     - 样本量 < 20 时显式标注 lowSampleP95Warning，不夸大 P95 统计稳定性
  ══════════════════════════════════════════════════════════════════ */

  function computePercentile(values, p) {
    const arr = (values || []).filter((v) => typeof v === "number" && Number.isFinite(v)).slice().sort((a, b) => a - b);
    if (arr.length === 0) return null;
    if (arr.length === 1) return Number(arr[0].toFixed(2));
    const idx = Math.min(arr.length - 1, Math.max(0, Math.ceil((p / 100) * arr.length) - 1));
    return Number(arr[idx].toFixed(2));
  }

  function summarizeBenchmarkRuns({
    panel = "character",
    scaleLabel = "unknown",
    itemCount = 0,
    cacheState = "cold",
    boostEnabled = false,
    environment = {},
    runs = [],
  } = {}) {
    const metricKeys = [
      "actionMs",
      "firstVisibleMs",
      "stableMs",
      "searchMs",
      "sortMs",
      "pageMs",
      "domNodeCount",
      "imageRequestCount",
      "imageResourceMs",
      "imageDecodeMs",
      "imageDecodeCount",
      "longTaskCount",
      "longTaskTotalMs",
      "p95FrameGapMs",
      "heapDeltaMB",
    ];
    const summary = {};
    for (const k of metricKeys) {
      const vals = runs.map((r) => r?.[k]).filter((v) => typeof v === "number" && Number.isFinite(v));
      summary[k] = vals.length > 0
        ? {
            median: computePercentile(vals, 50),
            p95: computePercentile(vals, 95),
            samples: vals.length,
            lowSampleP95Warning: vals.length < 20,
          }
        : {
            median: "unavailable",
            p95: "unavailable",
            samples: 0,
            lowSampleP95Warning: true,
          };
    }
    const record = {
      panel,
      scaleLabel,
      itemCount,
      cacheState,
      boostEnabled: Boolean(boostEnabled),
      runCount: runs.length,
      meetsMinRuns: runs.length >= 3,
      lowSampleP95Note:
        runs.length < 20
          ? `当前样本量 n=${runs.length} (<20)，P95 存在小样本离散波动，仅供参考，不代表大样本稳定分位。`
          : "",
      environment: {
        userAgent: environment.userAgent || WIN.navigator?.userAgent || "unknown",
        platform: environment.platform || "unknown",
        stVersion: environment.stVersion || "unknown",
        sourceType: environment.sourceType || (environment.isSimulated ? "simulated" : "real-browser"),
        isSimulated: Boolean(environment.isSimulated),
      },
      summary,
      recordedAt: new Date().toISOString(),
    };
    state.lastBenchmark = record;
    state.benchmarks.push(record);
    if (state.benchmarks.length > 30) state.benchmarks.shift();
    return record;
  }

  function createPanelBenchCollector() {
    // 仅在自动化基准脚本主动调用期间临时运行；不安装常驻探针、不劫持全局原型。
    // 对搜索/排序/翻页，必须由调用方提供 waitForResult 才能声称测得真实结果响应时间。
    return {
      async measureAction(actionFn, {
        waitForResult = null,
        settleQuietMs = 180,
        maxWaitMs = 4000,
        containerId = "",
        firstVisibleSelector = ".character_select, .group_select, .world_entry, img",
        actionType = "action",
      } = {}) {
        if (typeof actionFn !== "function") throw new TypeError("measureAction 需要 actionFn 函数");

        const maxWait = Math.max(250, Math.min(30000, Number(maxWaitMs) || 4000));
        const quietMs = Math.max(50, Math.min(1500, Number(settleQuietMs) || 180));
        const tStart = safePerfNow();
        const deadline = tStart + maxWait;
        const heapBefore = WIN.performance?.memory?.usedJSHeapSize ?? null;
        const resCountBefore = (WIN.performance?.getEntriesByType?.("resource") || []).length;
        const initialContainer = containerId ? DOC.getElementById(containerId) : null;
        const initialVisible = isPanelContentVisible(initialContainer, firstVisibleSelector);

        const frameGaps = [];
        const longTasks = [];
        const decodeStarted = new Set();
        const decodeTasks = [];
        let imageDecodeStartAt = null;
        let rafId = null;
        let rafActive = false;
        let observer = null;
        let longTaskObserver = null;
        let sawMutation = false;
        let lastMutationAt = tStart;
        let firstVisibleAt = null;
        let actionCompletedAt = null;
        let resultCompletedAt = null;
        let stableCompletedAt = null;
        let imageDecodeFailedCount = "unavailable";
        let imageDecodeTimedOut = false;
        let lastVisibilityCheckAt = -Infinity;
        let timedOut = false;
        let stableReached = false;
        let imageDecodeMs = "unavailable";
        let imageDecodeCount = "unavailable";
        const abortController = typeof WIN.AbortController === "function" ? new WIN.AbortController() : null;

        const startImageDecode = (img) => {
          if (!img || img.nodeType !== 1 || img.tagName !== "IMG" || decodeStarted.has(img)) return;
          if (typeof img.decode !== "function") return;
          const src = img.currentSrc || img.src || img.getAttribute?.("src");
          if (!src) return;
          decodeStarted.add(img);
          if (imageDecodeStartAt === null) imageDecodeStartAt = safePerfNow();
          // 在图片新增或 src 变化时立即调用 decode()，让 Promise 等待实际解码完成；
          // 不等到 complete=true 后再调用，否则测到的通常只是已完成解码的快速缓存命中。
          const task = Promise.resolve().then(() => img.decode());
          decodeTasks.push(task);
        };

        const collectImages = (node) => {
          if (!node || node.nodeType !== 1) return;
          try {
            if (node.tagName === "IMG") startImageDecode(node);
            else if (typeof node.querySelectorAll === "function") {
              const imgs = node.querySelectorAll("img");
              for (let i = 0; i < imgs.length; i++) startImageDecode(imgs[i]);
            }
          } catch (_) {}
        };

        const activeContainer = () => containerId ? DOC.getElementById(containerId) : null;
        const markFirstVisible = () => {
          if (firstVisibleAt !== null || initialVisible) return;
          const now = safePerfNow();
          // 仅在基准采集期间每 50ms 检查一次可见性，避免每帧反复进行命中测试/布局读取。
          if (now - lastVisibilityCheckAt < 50) return;
          lastVisibilityCheckAt = now;
          const current = activeContainer();
          if (isPanelContentVisible(current, firstVisibleSelector)) firstVisibleAt = now;
        };

        const pumpRaf = (ts) => {
          if (!rafActive) return;
          const nowTs = Number.isFinite(ts) ? ts : safePerfNow();
          if (frameGaps.length > 0 || nowTs > tStart) frameGaps.push(Math.max(0, nowTs - (pumpRaf.lastAt || tStart)));
          pumpRaf.lastAt = nowTs;
          markFirstVisible();
          if (nowTs < deadline && typeof WIN.requestAnimationFrame === "function") {
            rafId = WIN.requestAnimationFrame(pumpRaf);
          } else {
            rafId = null;
          }
        };

        const waitWithinDeadline = async (promise, label) => {
          const remaining = Math.max(0, deadline - safePerfNow());
          if (remaining <= 0) return { timedOut: true };
          const timeoutToken = Symbol(`${label}-timeout`);
          let timer = null;
          try {
            const outcome = await Promise.race([
              Promise.resolve(promise).then((value) => ({ value })),
              new Promise((resolve) => {
                timer = WIN.setTimeout(() => resolve(timeoutToken), remaining);
              }),
            ]);
            if (outcome === timeoutToken) return { timedOut: true };
            return { timedOut: false, value: outcome.value };
          } finally {
            if (timer !== null) WIN.clearTimeout(timer);
          }
        };

        try {
          if (initialContainer && typeof WIN.MutationObserver === "function") {
            observer = new WIN.MutationObserver((mutations) => {
              if (!mutations || mutations.length === 0) return;
              sawMutation = true;
              lastMutationAt = safePerfNow();
              for (const mutation of mutations) {
                if (mutation.type === "attributes" && mutation.target?.tagName === "IMG" && mutation.attributeName === "src") {
                  startImageDecode(mutation.target);
                }
                for (const node of mutation.addedNodes || []) collectImages(node);
              }
              markFirstVisible();
            });
            observer.observe(initialContainer, {
              childList: true,
              subtree: true,
              attributes: true,
              attributeFilter: ["class", "style", "hidden", "src"],
            });
          }

          if (
            typeof WIN.PerformanceObserver === "function" &&
            (WIN.PerformanceObserver.supportedEntryTypes || []).includes("longtask")
          ) {
            try {
              longTaskObserver = new WIN.PerformanceObserver((list) => {
                for (const entry of list.getEntries()) longTasks.push(entry.duration);
              });
              longTaskObserver.observe({ type: "longtask", buffered: false });
            } catch (_) {
              longTaskObserver = null;
            }
          }

          if (typeof WIN.requestAnimationFrame === "function") {
            rafActive = true;
            rafId = WIN.requestAnimationFrame(pumpRaf);
          }

          const actionOutcome = await waitWithinDeadline(
            Promise.resolve().then(() => actionFn({ signal: abortController?.signal || null })),
            "action"
          );
          if (actionOutcome.timedOut) {
            timedOut = true;
            try { abortController?.abort(); } catch (_) {}
          } else {
            actionCompletedAt = safePerfNow();
            if (typeof waitForResult === "function") {
              const resultOutcome = await waitWithinDeadline(
                Promise.resolve().then(() => waitForResult({
                  signal: abortController?.signal || null,
                  container: activeContainer(),
                  deadline,
                })),
                "result"
              );
              if (resultOutcome.timedOut) {
                timedOut = true;
                try { abortController?.abort(); } catch (_) {}
              } else {
                resultCompletedAt = safePerfNow();
                if (!sawMutation) lastMutationAt = resultCompletedAt;
              }
            }
          }

          const actionMs = actionCompletedAt !== null
            ? Number(Math.max(0, actionCompletedAt - tStart).toFixed(2))
            : "unavailable";
          const resultMs = resultCompletedAt !== null
            ? Number(Math.max(0, resultCompletedAt - tStart).toFixed(2))
            : "unavailable";

          // 等待结果已确认后的 DOM 静默窗口；未提供结果等待器且没有 DOM 变化时不伪造稳定完成。
          if (!timedOut && observer && (sawMutation || resultCompletedAt !== null)) {
            while (safePerfNow() < deadline) {
              markFirstVisible();
              const quietFor = safePerfNow() - lastMutationAt;
              if (quietFor >= quietMs) {
                stableReached = true;
                stableCompletedAt = safePerfNow();
                break;
              }
              await new Promise((resolve) => WIN.setTimeout(resolve, Math.min(25, Math.max(1, quietMs - quietFor))));
            }
          }

          const decodeSupported = typeof WIN.HTMLImageElement?.prototype?.decode === "function" || decodeStarted.size > 0;
          if (!decodeSupported) {
            imageDecodeCount = "unavailable";
            imageDecodeMs = "unavailable";
          } else if (decodeStarted.size === 0) {
            imageDecodeCount = 0;
            imageDecodeMs = 0;
            imageDecodeFailedCount = 0;
          } else {
            imageDecodeCount = decodeStarted.size;
            const decodeOutcome = await waitWithinDeadline(Promise.allSettled(decodeTasks), "image-decode");
            imageDecodeTimedOut = Boolean(decodeOutcome.timedOut);
            if (decodeOutcome.timedOut || imageDecodeStartAt === null) {
              imageDecodeMs = "unavailable";
            } else {
              imageDecodeMs = Number(Math.max(0, safePerfNow() - imageDecodeStartAt).toFixed(2));
              imageDecodeFailedCount = decodeOutcome.value.filter((item) => item.status === "rejected").length;
            }
          }

          markFirstVisible();
          if (longTaskObserver?.takeRecords) {
            try {
              for (const entry of longTaskObserver.takeRecords()) longTasks.push(entry.duration);
            } catch (_) {}
          }

          const allRes = WIN.performance?.getEntriesByType?.("resource") || [];
          const newImgRes = allRes
            .slice(resCountBefore)
            .filter((r) => r.initiatorType === "img" || /\.(?:png|jpe?g|webp|gif|avif)(?:\?|$)|\/thumbnail\?/i.test(r.name || ""));
          const container = activeContainer();
          const domNodeCount = container && typeof container.querySelectorAll === "function"
            ? container.querySelectorAll("*").length
            : "unavailable";
          const heapAfter = WIN.performance?.memory?.usedJSHeapSize ?? null;
          const heapDeltaMB = typeof heapBefore === "number" && typeof heapAfter === "number"
            ? Number(((heapAfter - heapBefore) / (1024 * 1024)).toFixed(2))
            : "unavailable";
          const frameP95 = frameGaps.length > 0 ? computePercentile(frameGaps, 95) : "unavailable";
          const stableMs = stableCompletedAt !== null
            ? Number(Math.max(0, stableCompletedAt - tStart).toFixed(2))
            : "unavailable";
          const firstVisibleMs = firstVisibleAt !== null
            ? Number(Math.max(0, firstVisibleAt - tStart).toFixed(2))
            : "unavailable";
          const result = {
            actionMs,
            resultMs,
            actionType,
            firstVisibleMs,
            stableMs,
            stableObserved: stableReached,
            timedOut,
            domNodeCount,
            imageRequestCount: newImgRes.length,
            imageResourceMs: Number(newImgRes.reduce((acc, resource) => acc + (resource.duration || 0), 0).toFixed(2)),
            imageDecodeMs,
            imageDecodeCount,
            imageDecodeFailedCount,
            imageDecodeTimedOut,
            longTaskCount: longTaskObserver ? longTasks.length : "unavailable",
            longTaskTotalMs: longTaskObserver ? Number(longTasks.reduce((a, b) => a + b, 0).toFixed(2)) : "unavailable",
            p95FrameGapMs: frameP95,
            frameSampleCount: frameGaps.length,
            heapDeltaMB,
            mutationObserved: Boolean(observer),
            resultWaitObserved: typeof waitForResult === "function",
          };
          result.searchMs = actionType === "search" ? resultMs : "unavailable";
          result.sortMs = actionType === "sort" ? resultMs : "unavailable";
          result.pageMs = actionType === "page" ? resultMs : "unavailable";
          return result;
        } catch (error) {
          throw error;
        } finally {
          rafActive = false;
          if (rafId !== null) {
            try { WIN.cancelAnimationFrame?.(rafId); } catch (_) {}
          }
          try { observer?.disconnect(); } catch (_) {}
          try { longTaskObserver?.disconnect(); } catch (_) {}
          try { abortController?.abort(); } catch (_) {}
        }
      },
    };
  }

  function isPanelContentVisible(container, selector) {
    if (!container || !container.isConnected) return false;
    try {
      const rootRect = container.getBoundingClientRect?.();
      if (!rootRect || rootRect.width <= 0 || rootRect.height <= 0) return false;
      const rootStyle = WIN.getComputedStyle?.(container);
      if (rootStyle && (rootStyle.display === "none" || rootStyle.visibility === "hidden")) return false;
      if (typeof DOC.elementsFromPoint === "function") {
        const left = Math.max(0, rootRect.left);
        const top = Math.max(0, rootRect.top);
        const right = Math.min(Number(WIN.innerWidth) || 0, rootRect.right);
        const bottom = Math.min(Number(WIN.innerHeight) || 0, rootRect.bottom);
        if (right > left && bottom > top) {
          const cols = 3;
          const rows = 5;
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const x = left + (right - left) * ((c + 0.5) / cols);
              const y = top + (bottom - top) * ((r + 0.5) / rows);
              const stack = DOC.elementsFromPoint(x, y) || [];
              for (const hit of stack) {
                const item = hit?.closest?.(selector);
                if (!item || !container.contains?.(item)) continue;
                const rect = item.getBoundingClientRect?.();
                if (rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < (Number(WIN.innerHeight) || 0)) {
                  return true;
                }
              }
            }
          }
        }
      }
      const items = container.querySelectorAll?.(selector) || [];
      for (let i = 0; i < Math.min(items.length, 40); i++) {
        const rect = items[i].getBoundingClientRect?.();
        if (rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < (Number(WIN.innerHeight) || 0)) return true;
      }
    } catch (_) {}
    return false;
  }

  function measureCurrentPanelSnapshot(panel = "character") {
    const t0 = safePerfNow();
    const container =
      panel === "worldinfo"
        ? DOC.getElementById("world_popup_entries_list") || DOC.getElementById("WorldInfo")
        : DOC.getElementById("rm_print_characters_block");
    if (!container) {
      return { available: false, panel, reason: "目标面板容器当前未挂载" };
    }
    const domNodeCount = typeof container.querySelectorAll === "function" ? container.querySelectorAll("*").length : 0;
    const imgNodes = typeof container.querySelectorAll === "function" ? container.querySelectorAll("img") : [];
    let lazyCount = 0;
    let asyncCount = 0;
    for (let i = 0; i < imgNodes.length; i++) {
      if (imgNodes[i].getAttribute?.("loading") === "lazy" || imgNodes[i].loading === "lazy") lazyCount += 1;
      if (imgNodes[i].getAttribute?.("decoding") === "async" || imgNodes[i].decoding === "async") asyncCount += 1;
    }
    const heapMB =
      WIN.performance?.memory?.usedJSHeapSize >= 0
        ? Number((WIN.performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1))
        : "unavailable";
    const scanMs = Number(Math.max(0, safePerfNow() - t0).toFixed(2));
    return {
      available: true,
      panel,
      domNodeCount,
      imgCount: imgNodes.length,
      lazyImgCount: lazyCount,
      asyncDecodeImgCount: asyncCount,
      heapMB,
      scanMs,
      boostActive: panel === "worldinfo" ? Boolean(prefs.wiPanelBoost) : Boolean(prefs.charPanelBoost),
      measuredItemHeightPx: panel === "worldinfo" ? stats.wiMeasuredEntryHeightPx : stats.charMeasuredItemHeightPx,
      measuredGroupHeightPx: panel === "worldinfo" ? null : stats.groupMeasuredItemHeightPx,
      architectureLimits:
        panel === "worldinfo"
          ? "SillyTavern 原生 displayWorldEntries()/getDataArray() 属于核心私有全量筛选/排序/关键词汇总流程，本扩展遵守零核心修改原则，仅提供安全 DOM 渲染隔离、搜索优先筛选助手与复用 /api/worldinfo/get 网络缓存。"
          : "保留酒馆原生分页、搜索、排序、标签筛选、分组、多选与拖拽排序；不重复建设虚拟滚动或私有元数据副本。",
    };
  }

  /* ══════════════════════════════════════════════════════════════════
     § 4. 生命周期绑定与容器重建自愈
  ══════════════════════════════════════════════════════════════════ */

  function resyncAll() {
    syncCharPanelBoost();
    syncWiPanelBoost();
    notify();
  }

  function bindLifecycleWatchers() {
    if (state.clickAbort) {
      try { state.clickAbort.abort(); } catch (_) {}
    }
    if (typeof WIN.AbortController === "function") {
      state.clickAbort = new WIN.AbortController();
      const sig = { signal: state.clickAbort.signal, passive: true };
      DOC.addEventListener(
        "click",
        (e) => {
          if (state.cleaned) return;
          const target = e?.target;
          if (!target || typeof target.closest !== "function") return;
          if (prefs.charPanelBoost && target.closest("#rightNavHolder, #rm_button_characters, .rm_button_characters")) {
            WIN.setTimeout(() => { if (!state.cleaned) syncCharPanelBoost(); }, 60);
          }
          if (prefs.wiPanelBoost && target.closest("#WIDrawerIcon, #WorldInfo, #world_editor_select")) {
            WIN.setTimeout(() => { if (!state.cleaned) syncWiPanelBoost(); }, 60);
          }
        },
        sig
      );
    }

    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const et = ctx?.event_types || ctx?.eventTypes || {};
    if (es && typeof es.on === "function") {
      const bindEv = (evKey, handler) => {
        if (!evKey) return;
        es.on(evKey, handler);
        state.stEventUnsubs.push([evKey, handler]);
      };
      bindEv(et.APP_READY || "app_ready", () => {
        if (!state.cleaned) resyncAll();
      });
      bindEv(et.CHAT_CHANGED || "chat_id_changed", () => {
        if (!state.cleaned) {
          if (prefs.charPanelBoost) syncCharPanelBoost();
          if (prefs.wiPanelBoost) syncWiPanelBoost();
        }
      });
      bindEv(et.WORLDINFO_UPDATED || "worldinfo_updated", () => {
        if (!state.cleaned && prefs.wiPanelBoost) ensureWiQuickFilterBar();
      });
    }
  }

  function unbindLifecycleWatchers() {
    if (state.clickAbort) {
      try { state.clickAbort.abort(); } catch (_) {}
      state.clickAbort = null;
    }
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const removeFn = es?.removeListener || es?.off;
    if (es && typeof removeFn === "function") {
      for (const [evKey, fn] of state.stEventUnsubs) {
        try { removeFn.call(es, evKey, fn); } catch (_) {}
      }
    }
    state.stEventUnsubs = [];
  }

  function boot() {
    if (state.booted) return;
    state.booted = true;
    state.cleaned = false;
    bindLifecycleWatchers();
    // 延迟至首个宏任务再挂载面板观察器，绝不抢占酒馆早期启动主线程
    if (state.bootTimer !== null) WIN.clearTimeout(state.bootTimer);
    state.bootTimer = WIN.setTimeout(() => {
      state.bootTimer = null;
      if (!state.cleaned) resyncAll();
    }, 0);
  }

  function destroy() {
    if (state.cleaned) return;
    state.cleaned = true;
    state.booted = false;
    if (state.bootTimer !== null) {
      WIN.clearTimeout(state.bootTimer);
      state.bootTimer = null;
    }
    panelImageCoord.release("rm_print_characters_block", CHAR_IMG_CONSUMER);
    detachCharResizeWatchers();
    disconnectWiObservers();
    removeWiQuickFilterBar();
    unbindLifecycleWatchers();
    DOC.documentElement?.classList?.remove("ft-char-lib-opt", "ft-wi-lib-opt");
    DOC.documentElement?.style?.removeProperty?.("--ft-char-item-h");
    DOC.documentElement?.style?.removeProperty?.("--ft-group-item-h");
    DOC.documentElement?.style?.removeProperty?.("--ft-wi-entry-h");
  }

  function setPref(key, val) {
    if (!(key in DEFAULTS)) return;
    prefs[key] = Boolean(val);
    savePrefs();
    resyncAll();
  }

  function isOwnListener(fn) {
    return state.stEventUnsubs.some((x) => x[1] === fn);
  }

  return {
    boot,
    destroy,
    prefs,
    setPref,
    resyncAll,
    syncCharPanelBoost,
    syncWiPanelBoost,
    calibrateCharacterAndGroupHeights,
    calibrateWiEntryHeight,
    ensureWiQuickFilterBar,
    removeWiQuickFilterBar,
    measureCurrentPanelSnapshot,
    summarizeBenchmarkRuns,
    createPanelBenchCollector,
    isOwnListener,
    getReservedPanels: () => RESERVED_PANELS.slice(),
    getUiSnapshot: () => {
      const charImgSt = panelImageCoord.getContainerState("rm_print_characters_block");
      return {
        prefs: { ...prefs },
        stats: {
          ...stats,
          charObserverActive: charImgSt.active,
          charImageConsumers: charImgSt.consumers,
          charImageTaggedTotal: charImgSt.taggedCount,
          wiObserverActive: Boolean(state.wiEntryObserver),
          wiPanelObserverActive: Boolean(state.wiPanelObserver),
          wiQuickFilterMounted: Boolean(state.wiFilterWrap && state.wiFilterWrap.isConnected),
          wiFilterTargetSelect: state.wiFilterTargetSelect,
          wiFilterTimerActive: state.wiFilterTimer !== null,
        },
        reservedPanels: RESERVED_PANELS.slice(),
        lastBenchmark: state.lastBenchmark,
      };
    },
    onChange: (fn) => {
      state.listeners.add(fn);
      return () => state.listeners.delete(fn);
    },
  };
}
