// Freesia Turbo · modules/disabled-extensions-cleaner.js
// 清理已卸载旧扩展遗留在 settings.json -> extension_settings.disabledExtensions 中的历史残留
// 严格遵循：
//   1) 默认关闭后台自动清理（零启动额外请求）；提供手动「扫描 / 一键清理」按需使用
//   2) 仅基于 SillyTavern 原生 GET /api/extensions/discover 实时清单精确比对，清单为空或请求失败时一律中止，绝不误删
//   3) 绝不删除当前仍安装在硬盘上（哪怕处于关闭状态）的扩展，也不触碰 extension_settings 中其他插件配置键

function getSTContext(win) {
  try {
    return win?.SillyTavern?.getContext?.() || null;
  } catch (_) {
    return null;
  }
}

export function collectDomInstalledExtensionNames(doc) {
  const names = [];
  try {
    const blocks = doc?.querySelectorAll?.("#extensions_list .extension_block[data-name]") || [];
    for (let i = 0; i < blocks.length; i++) {
      const name = blocks[i]?.getAttribute?.("data-name");
      if (typeof name === "string" && name.trim()) {
        names.push(name);
      }
    }
  } catch (_) {}
  return names;
}

export function extractDiscoveredExtensionNames(discoveredExtensions) {
  const names = new Set();
  if (!Array.isArray(discoveredExtensions)) return names;
  for (const item of discoveredExtensions) {
    const rawName = typeof item === "string" ? item : item?.name;
    if (typeof rawName === "string" && rawName.trim()) {
      names.add(rawName);
    }
  }
  return names;
}

/**
 * 对比 disabledExtensions 原始数组与实时已安装扩展列表，精确区分：
 *   - kept: 仍存在于硬盘上的合法禁用项（去重保留首条）
 *   - stale: 已卸载 / 目录或 manifest.json 不存在的历史残留
 *   - duplicates: 同名重复残留
 *   - invalid: 空字符串或非字符串脏数据
 */
export function analyzeDisabledExtensions(rawDisabledExtensions, discoveredExtensions, domInstalledNames = []) {
  if (!Array.isArray(rawDisabledExtensions)) {
    return {
      valid: false,
      reason: "missing_or_invalid_array",
      totalRaw: 0,
      installedCount: 0,
      kept: [],
      stale: [],
      duplicates: [],
      invalid: [],
      cleaned: [],
      removableCount: 0,
      changed: false,
    };
  }

  const discoveredNames = extractDiscoveredExtensionNames(discoveredExtensions);
  if (discoveredNames.size === 0) {
    return {
      valid: false,
      reason: "discovery_empty",
      totalRaw: rawDisabledExtensions.length,
      installedCount: 0,
      kept: [],
      stale: [],
      duplicates: [],
      invalid: [],
      cleaned: [],
      removableCount: 0,
      changed: false,
    };
  }

  const installedNames = new Set(discoveredNames);
  if (Array.isArray(domInstalledNames)) {
    for (const domName of domInstalledNames) {
      if (typeof domName === "string" && domName.trim()) {
        installedNames.add(domName);
      }
    }
  }

  // 仅用于生成人类可读的残留原因说明，绝不放宽精确匹配条件
  const installedLowerMap = new Map();
  for (const name of installedNames) {
    const lower = name.toLowerCase();
    if (!installedLowerMap.has(lower)) installedLowerMap.set(lower, name);
  }

  const seenKept = new Set();
  const kept = [];
  const stale = [];
  const duplicates = [];
  const invalid = [];
  const cleaned = [];

  for (let i = 0; i < rawDisabledExtensions.length; i++) {
    const entry = rawDisabledExtensions[i];
    if (typeof entry !== "string" || entry.trim() === "") {
      invalid.push({
        index: i,
        raw: entry,
        reason: "非字符串或空白无效条目",
      });
      continue;
    }

    if (installedNames.has(entry)) {
      if (seenKept.has(entry)) {
        duplicates.push({
          index: i,
          name: entry,
          reason: "重复记录（保留首条）",
        });
      } else {
        seenKept.add(entry);
        kept.push(entry);
        cleaned.push(entry);
      }
      continue;
    }

    const trimmed = entry.trim();
    let reason = "已卸载（当前扩展目录与 manifest.json 中不存在）";
    if (trimmed !== entry && installedNames.has(trimmed)) {
      reason = `包含首尾空白的无效记录（对应已安装项：${trimmed}）`;
    } else if (installedNames.has(`third-party/${trimmed}`)) {
      reason = `历史前缀残留（缺少 third-party/ 前缀，当前存在 third-party/${trimmed}）`;
    } else if (installedLowerMap.has(trimmed.toLowerCase())) {
      reason = `大小写不匹配残留（当前已安装项：${installedLowerMap.get(trimmed.toLowerCase())}）`;
    }

    stale.push({
      index: i,
      name: entry,
      reason,
    });
  }

  const removableCount = stale.length + duplicates.length + invalid.length;
  return {
    valid: true,
    reason: "ok",
    totalRaw: rawDisabledExtensions.length,
    installedCount: discoveredNames.size,
    installedNames: Array.from(discoveredNames),
    kept,
    stale,
    duplicates,
    invalid,
    cleaned,
    removableCount,
    changed: removableCount > 0,
  };
}

export function createDisabledExtensionsCleaner({ settingsStore, win = window, doc = document } = {}) {
  const WIN = win;
  const DOC = doc;
  const STORAGE_KEY = "freesia-turbo-01-opt-ext-cleaner";

  const DEFAULTS = {
    autoCleanOnBoot: false,
  };

  function loadPrefs() {
    if (settingsStore) {
      const saved = settingsStore.get("disabledExtensionsCleaner");
      if (saved && typeof saved === "object") return { ...DEFAULTS, ...saved };
    }
    try {
      const raw = WIN.localStorage?.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") return { ...DEFAULTS, ...parsed };
      }
    } catch (_) {}
    return { ...DEFAULTS };
  }

  const prefs = loadPrefs();

  function savePrefs() {
    if (settingsStore) settingsStore.set("disabledExtensionsCleaner", { ...prefs });
    try {
      WIN.localStorage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  const state = {
    booted: false,
    cleaned: false,
    autoRanThisBoot: false,
    inFlightPromise: null,
    autoTimer: null,
    stEventUnsubs: [],
    listeners: new Set(),
    lastScan: null,
    lastClean: null,
    lastError: null,
  };

  function notify() {
    for (const fn of state.listeners) {
      try { fn(getUiSnapshot()); } catch (_) {}
    }
  }

  function resolveExtensionSettings() {
    const ctx = getSTContext(WIN);
    const extSettings = ctx?.extensionSettings || WIN.extension_settings || null;
    return { ctx, extSettings };
  }

  async function fetchDiscoveredExtensions() {
    const fetchFn = typeof WIN.fetch === "function" ? WIN.fetch.bind(WIN) : null;
    if (!fetchFn) {
      throw new Error("当前环境不支持 fetch，无法获取已安装扩展列表");
    }
    const resp = await fetchFn("/api/extensions/discover", {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!resp || !resp.ok) {
      const code = resp ? resp.status : "unknown";
      throw new Error(`GET /api/extensions/discover 请求失败（HTTP ${code}）`);
    }
    const data = await resp.json();
    if (!Array.isArray(data)) {
      throw new Error("GET /api/extensions/discover 返回格式异常（非数组）");
    }
    return data;
  }

  async function scan() {
    if (state.inFlightPromise) return state.inFlightPromise;
    state.inFlightPromise = (async () => {
      state.lastError = null;
      const { extSettings } = resolveExtensionSettings();
      if (!extSettings || !Array.isArray(extSettings.disabledExtensions)) {
        const res = {
          ok: false,
          reason: "missing_disabled_extensions",
          message: "未读取到 SillyTavern 的 extension_settings.disabledExtensions（可能酒馆尚未完成初始化）。",
          scannedAt: Date.now(),
        };
        state.lastError = res.message;
        state.lastScan = res;
        notify();
        return res;
      }

      let discovered;
      try {
        discovered = await fetchDiscoveredExtensions();
      } catch (err) {
        const msg = err?.message || "获取已安装扩展列表失败";
        const res = {
          ok: false,
          reason: "discover_failed",
          message: `${msg}；为防误删，已取消本次检查。`,
          scannedAt: Date.now(),
        };
        state.lastError = res.message;
        state.lastScan = res;
        notify();
        return res;
      }

      const domNames = collectDomInstalledExtensionNames(DOC);
      const analysis = analyzeDisabledExtensions(extSettings.disabledExtensions, discovered, domNames);
      if (!analysis.valid) {
        const msg = analysis.reason === "discovery_empty"
          ? "已安装扩展列表返回为空，为防误删，已禁止执行清理。"
          : "disabledExtensions 数据结构异常，无法检查。";
        const res = {
          ok: false,
          reason: analysis.reason,
          message: msg,
          scannedAt: Date.now(),
        };
        state.lastError = msg;
        state.lastScan = res;
        notify();
        return res;
      }

      const { ctx } = resolveExtensionSettings();
      const discoveredMetaMap = new Map();
      for (const item of discovered) {
        const nm = typeof item === "string" ? item : item?.name;
        if (typeof nm === "string" && nm.trim()) {
          discoveredMetaMap.set(nm, typeof item === "object" && item?.type ? String(item.type) : "");
        }
      }
      const keptDetails = analysis.kept.map((nm) => {
        let displayName = "";
        try {
          displayName = String(ctx?.getExtensionManifest?.(nm)?.display_name || "").trim();
        } catch (_) {}
        return {
          name: nm,
          type: discoveredMetaMap.get(nm) || "",
          displayName,
        };
      });
      const installedDetails = analysis.installedNames.map((nm) => ({
        name: nm,
        type: discoveredMetaMap.get(nm) || "",
      }));

      const res = {
        ok: true,
        ...analysis,
        keptDetails,
        installedDetails,
        scannedAt: Date.now(),
      };
      state.lastScan = res;
      notify();
      return res;
    })();

    try {
      return await state.inFlightPromise;
    } finally {
      state.inFlightPromise = null;
    }
  }

  async function clean({ source = "manual" } = {}) {
    const scanRes = await scan();
    if (!scanRes.ok) {
      return {
        ok: false,
        cleaned: false,
        source,
        reason: scanRes.reason,
        message: scanRes.message,
      };
    }

    if (!scanRes.changed) {
      const noOp = {
        ok: true,
        cleaned: false,
        source,
        removedCount: 0,
        keptCount: scanRes.kept.length,
        stale: [],
        duplicates: [],
        invalid: [],
        cleanedAt: Date.now(),
        message: `disabledExtensions 很干净（已保留 ${scanRes.kept.length} 条当前已安装但关闭的扩展，0 条残留）。`,
      };
      state.lastClean = noOp;
      notify();
      return noOp;
    }

    const { ctx, extSettings } = resolveExtensionSettings();
    const arr = extSettings?.disabledExtensions;
    if (!Array.isArray(arr)) {
      return {
        ok: false,
        cleaned: false,
        source,
        reason: "missing_disabled_extensions",
        message: "写入前未能定位到 disabledExtensions 数组，清理已取消。",
      };
    }

    // 原地替换数组内容，保留 SillyTavern 内外对 extension_settings.disabledExtensions 的引用一致性
    arr.splice(0, arr.length, ...scanRes.cleaned);

    let savedTriggered = false;
    try {
      if (typeof ctx?.saveSettingsDebounced === "function") {
        ctx.saveSettingsDebounced();
        savedTriggered = true;
      } else if (typeof WIN.saveSettingsDebounced === "function") {
        WIN.saveSettingsDebounced();
        savedTriggered = true;
      }
    } catch (_) {}

    const result = {
      ok: true,
      cleaned: true,
      source,
      removedCount: scanRes.removableCount,
      keptCount: scanRes.kept.length,
      stale: scanRes.stale,
      duplicates: scanRes.duplicates,
      invalid: scanRes.invalid,
      savedTriggered,
      cleanedAt: Date.now(),
      message: savedTriggered
        ? `已清理 ${scanRes.removableCount} 条历史残留（保留 ${scanRes.kept.length} 条已安装禁用扩展），并已触发 settings.json 保存。`
        : `已从当前内存清理 ${scanRes.removableCount} 条历史残留，但未检测到 saveSettingsDebounced，请手动在酒馆中触发一次保存。`,
    };
    state.lastClean = result;
    // 更新最近扫描快照，反映清理后的干净状态
    state.lastScan = {
      ok: true,
      valid: true,
      reason: "ok",
      totalRaw: scanRes.kept.length,
      installedCount: scanRes.installedCount,
      installedNames: scanRes.installedNames || [],
      installedDetails: scanRes.installedDetails || [],
      kept: scanRes.kept,
      keptDetails: scanRes.keptDetails || [],
      stale: [],
      duplicates: [],
      invalid: [],
      cleaned: scanRes.kept,
      removableCount: 0,
      changed: false,
      scannedAt: result.cleanedAt,
    };
    notify();
    return result;
  }

  function clearAutoTimer() {
    if (state.autoTimer !== null) {
      WIN.clearTimeout?.(state.autoTimer);
      state.autoTimer = null;
    }
  }

  function scheduleAutoClean(delayMs = 900) {
    if (state.cleaned || !prefs.autoCleanOnBoot || state.autoRanThisBoot) return;
    clearAutoTimer();
    state.autoTimer = WIN.setTimeout(() => {
      state.autoTimer = null;
      if (state.cleaned || !prefs.autoCleanOnBoot || state.autoRanThisBoot) return;
      state.autoRanThisBoot = true;
      void clean({ source: "auto" });
    }, Math.max(0, Number(delayMs) || 0));
  }

  function bindSTEvents() {
    unbindSTEvents();
    const ctx = getSTContext(WIN);
    const es = ctx?.eventSource;
    const et = ctx?.event_types || ctx?.eventTypes || {};
    if (!es || typeof es.on !== "function") return;
    const ev = et.APP_READY || "app_ready";
    const onAppReady = () => {
      if (state.cleaned) return;
      if (prefs.autoCleanOnBoot) {
        scheduleAutoClean(900);
      }
    };
    const unsub = es.on(ev, onAppReady);
    state.stEventUnsubs.push([ev, onAppReady, unsub]);
  }

  function unbindSTEvents() {
    const ctx = getSTContext(WIN);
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

  function boot() {
    if (state.booted) return;
    state.booted = true;
    state.cleaned = false;
    state.autoRanThisBoot = false;
    bindSTEvents();
    // 若开启了启动自动清理且 extension_settings 已就绪（例如热重载插件时），延后小段窗口温和触发
    if (prefs.autoCleanOnBoot) {
      const { extSettings } = resolveExtensionSettings();
      if (Array.isArray(extSettings?.disabledExtensions)) {
        scheduleAutoClean(900);
      }
    }
  }

  function destroy() {
    if (state.cleaned) return;
    state.cleaned = true;
    state.booted = false;
    clearAutoTimer();
    unbindSTEvents();
    state.listeners.clear();
  }

  function setPref(key, value) {
    if (!(key in DEFAULTS)) return;
    const next = Boolean(value);
    prefs[key] = next;
    savePrefs();
    if (key === "autoCleanOnBoot") {
      if (next) {
        // 勾选时仅做一次只读扫描展示明细，不擅自直接清理，仅在后续酒馆启动 APP_READY 时自动清理
        state.autoRanThisBoot = false;
        void scan();
      } else {
        clearAutoTimer();
      }
    }
    notify();
  }

  function getUiSnapshot() {
    const { extSettings } = resolveExtensionSettings();
    const currentRawCount = Array.isArray(extSettings?.disabledExtensions)
      ? extSettings.disabledExtensions.length
      : null;
    return {
      prefs: { ...prefs },
      currentRawCount,
      lastScan: state.lastScan,
      lastClean: state.lastClean,
      lastError: state.lastError,
    };
  }

  function subscribe(fn) {
    if (typeof fn !== "function") return () => {};
    state.listeners.add(fn);
    return () => state.listeners.delete(fn);
  }

  function isOwnListener(fn) {
    return state.stEventUnsubs.some((x) => x[1] === fn);
  }

  return {
    boot,
    destroy,
    prefs,
    setPref,
    scan,
    clean,
    getUiSnapshot,
    subscribe,
    isOwnListener,
  };
}
