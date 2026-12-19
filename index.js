// Freesia Turbo · 加速侠 (v1.4.19) — SillyTavern 原生第三方扩展入口
import { createRegexShield } from "./modules/regex-shield.js";
import { createUiLoadBoost } from "./modules/ui-load-boost.js";
import { createEditorPerformanceController } from "./modules/editor-performance.js";
import { createLibraryPanelBoost } from "./modules/library-panel-boost.js";
import { createFrontendBoosts } from "./modules/frontend-boosts.js";
import { createDisabledExtensionsCleaner } from "./modules/disabled-extensions-cleaner.js";
import { createCharacterPreflightController } from "./modules/character-card-preflight.js";
import { createExtensionUpdater } from "./modules/extension-updater.js";
import { createTurboSuite } from "./modules/turbo-suite.js";

const EXT_KEY = "freesia_turbo";
const VERSION = "1.4.19";
const LEGACY_FAB_ID = "freesia-turbo-fab";
const MENU_ITEM_ID = "freesia_turbo_menu_item";
const DRAWER_ID = "freesia_turbo_drawer";

function getSTContext() {
  try {
    return window.SillyTavern?.getContext?.() || null;
  } catch (_) {
    return null;
  }
}

function createSettingsStore() {
  const localCache = Object.create(null);

  function ensureBucket() {
    const ctx = getSTContext();
    if (!ctx || !ctx.extensionSettings) return null;
    if (!ctx.extensionSettings[EXT_KEY] || typeof ctx.extensionSettings[EXT_KEY] !== "object") {
      ctx.extensionSettings[EXT_KEY] = {};
    }
    return ctx.extensionSettings[EXT_KEY];
  }

  return {
    get(key, fallback = undefined) {
      const bucket = ensureBucket();
      if (bucket && key in bucket) return bucket[key];
      if (key in localCache) return localCache[key];
      return fallback;
    },
    set(key, value) {
      localCache[key] = value;
      const bucket = ensureBucket();
      if (bucket) {
        bucket[key] = value;
        try {
          getSTContext()?.saveSettingsDebounced?.();
        } catch (_) {}
      }
    },
    syncPendingToExtensionSettings() {
      const bucket = ensureBucket();
      if (!bucket) return;
      let changed = false;
      for (const [k, v] of Object.entries(localCache)) {
        if (!(k in bucket)) {
          bucket[k] = v;
          changed = true;
        }
      }
      if (changed) {
        try { getSTContext()?.saveSettingsDebounced?.(); } catch (_) {}
      }
    },
  };
}

const settingsStore = createSettingsStore();
let suite = null;
let regexShield = null;
let uiBoost = null;
let editorPerf = null;
let libraryBoost = null;
let frontendBoosts = null;
let extCleaner = null;
let charPreflight = null;
let extUpdater = null;

// 当前扩展实例的入口生命周期。destroy 后，任何排队中的 UI 初始化任务都必须失效。
let instanceDestroyed = false;
let uiRetryTimer = null;
let uiMountGeneration = 0;
let domReadyHandler = null;
let appReadyEventSource = null;
let appReadyEventName = null;
let appReadyHandler = null;
let appReadyUnsubscribe = null;

function mountExtensionsMenuEntry() {
  if (instanceDestroyed) return false;
  if (document.getElementById(MENU_ITEM_ID)) return true;
  const menu = document.getElementById("extensionsMenu");
  if (!menu) return false;
  const item = document.createElement("div");
  item.id = MENU_ITEM_ID;
  item.className = "list-group-item flex-container flexGap5 interactable";
  item.tabIndex = 0;
  item.innerHTML = `<i class="fa-solid fa-bolt"></i><span>Freesia 加速侠</span>`;
  item.addEventListener("click", () => suite?.togglePanel());
  menu.appendChild(item);
  return true;
}

function syncSettingsDrawer() {
  const drawer = document.getElementById(DRAWER_ID);
  if (!drawer || !suite) return;
  const st = suite.getSummaryState();
  const setChk = (cls, val) => {
    const el = drawer.querySelector(cls);
    if (el) el.checked = Boolean(val);
  };
  setChk(".ft-d-avatar", st.avatar);
  setChk(".ft-d-wi", st.wi);
  setChk(".ft-d-vlist", st.vlist);
  setChk(".ft-d-preset", st.preset);
  setChk(".ft-d-regex", st.regex);
  setChk(".ft-d-uiboost", st.uiBoost);
  setChk(".ft-d-editor", st.editorPerf);
  setChk(".ft-d-lib-char", st.charPanelBoost);
  setChk(".ft-d-lib-wi", st.wiPanelBoost);
  setChk(".ft-d-tpl-hints", st.avatarTemplateHints);
  setChk(".ft-d-save-queue", st.saveQueue);
  setChk(".ft-d-bg-parallel", st.parallelBackgrounds);
  setChk(".ft-d-mvu-preload", st.mvuPreload);
  setChk(".ft-d-extclean", st.autoCleanDisabledExtensions);
  setChk(".ft-d-charpf", st.charPreflightAutoWarn);
  setChk(".ft-d-blackbox", st.blackbox);

  const onCount = [
    st.avatar,
    st.wi,
    st.vlist,
    st.preset,
    st.regex,
    st.uiBoost,
    st.editorPerf,
    st.charPanelBoost,
    st.wiPanelBoost,
    Boolean(st.avatarTemplateHints || st.saveQueue || st.parallelBackgrounds || st.mvuPreload || st.sortableLeakCleanup),
  ].filter(Boolean).length;
  const statusEl = drawer.querySelector(".ft-drawer-status");
  if (statusEl) {
    const rxSnap = regexShield?.getUiSnapshot?.();
    const wasmTag = rxSnap?.wasmReady ? " · 🦀WASM就绪" : "";
    const bbTag = st.blackbox ? " · 🛫崩溃监测中" : "";
    statusEl.textContent = `已启用 ${onCount}/10 项性能加速${bbTag}${wasmTag} · 测速记录 ${st.records} 条`;
  }
}

async function copyDrawerTextSafe(text) {
  const str = String(text || "");
  if (!str) return false;
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(str);
      return true;
    }
  } catch (_) {}
  try {
    const ta = document.createElement("textarea");
    ta.value = str;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return Boolean(ok);
  } catch (_) {
    return false;
  }
}

function mountExtensionsSettingsDrawer() {
  if (instanceDestroyed) return false;
  if (document.getElementById(DRAWER_ID)) {
    syncSettingsDrawer();
    return true;
  }
  const host =
    document.getElementById("extensions_settings2") ||
    document.getElementById("extensions_settings");
  if (!host) return false;

  const wrap = document.createElement("div");
  wrap.id = DRAWER_ID;
  wrap.className = "extension_container";
  wrap.innerHTML = `
    <div class="inline-drawer">
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>⚡ Freesia Turbo · 加速侠 <small style="opacity:.7;font-weight:400;">v${VERSION}</small></b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content">
        <div class="ft-drawer-body">
          <div class="ft-drawer-status">加载中…</div>
          <div class="ft-drawer-row">
            <button type="button" class="menu_button ft-d-open-panel" style="flex:1;min-width:140px;">打开悬浮控制面板（测速 / 加速 / 排毒）</button>
            <button type="button" class="menu_button ft-d-check-update" style="flex:0 0 auto;white-space:nowrap;" title="检查 GitHub 最新版本并尝试通过酒馆 Git 接口更新">🔄 检查/更新</button>
          </div>
          <div class="ft-d-update-box" style="display:none;font-size:12px;line-height:1.45;padding:6px 8px;border-radius:8px;border:1px solid var(--SmartThemeBorderColor,rgba(127,127,127,.28));background:rgba(127,127,127,.08);">
            <div class="ft-d-update-msg"></div>
            <div class="ft-d-update-actions" style="display:none;gap:6px;flex-wrap:wrap;margin-top:5px;"></div>
          </div>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-avatar"><span>⚡ 人设头像微任务缓存</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-wi"><span>📚 世界书微任务缓存</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-vlist"><span>🧬 聊天 DOM 虚拟化</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-preset"><span>🎛️ 大预设 Sortable 合批与渲染隔离</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-regex"><span>🛡️ 正则防卡死与加速盾（含开关合并）</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-uiboost"><span>🖼️ 界面与切聊加速（人设懒加载 · 近聊缓存 · 背景延迟）</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-editor"><span>📝 大文本与底栏粘贴防卡顿（4千字保换行 · ≥32KB极速防冻）</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-lib-char"><span>🃏 角色卡管理面板加速（大型资源库懒加载 · 渲染隔离）</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-lib-wi"><span>📖 世界书管理面板加速（折叠隔离）</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-tpl-hints"><span>🏷️ 头像模板预标记（克隆前即懒加载）</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-save-queue"><span>📦 设置保存串行队列（防并发写盘覆盖）</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-bg-parallel"><span>🚀 背景与文件夹并发预取</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-mvu-preload"><span>🔥 MVU 框架外链空闲预热（纯缓存不执行）</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-extclean"><span>🧹 启动时自动清理已卸载扩展残留（disabledExtensions）</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-charpf"><span>🚨 切角色卡自动预检高危黑洞并弹窗提醒</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-blackbox"><span>🛫 流式崩溃监测（极轻量 · 仅抓凶手）</span></label>
        </div>
      </div>
    </div>
  `;
  host.appendChild(wrap);

  wrap.querySelector(".ft-d-open-panel")?.addEventListener("click", () => suite?.openPanel());
  const updateBtn = wrap.querySelector(".ft-d-check-update");
  const updateBox = wrap.querySelector(".ft-d-update-box");
  const updateMsg = wrap.querySelector(".ft-d-update-msg");
  const updateActions = wrap.querySelector(".ft-d-update-actions");
  updateBtn?.addEventListener("click", async () => {
    if (!extUpdater || !updateBox || !updateMsg || !updateActions) return;
    const oldText = updateBtn.textContent;
    updateBtn.disabled = true;
    updateBtn.textContent = "检查中…";
    updateBox.style.display = "block";
    updateMsg.textContent = "正在查询远端最新版本与本地扩展仓库状态…";
    updateActions.innerHTML = "";
    updateActions.style.display = "none";
    try {
      const res = await extUpdater.checkAndUpdate({ autoUpdate: true });
      updateMsg.textContent = res.message || "检查完成";
      const acts = Array.isArray(res.actions) ? res.actions : [];
      if (acts.length > 0) {
        updateActions.style.display = "flex";
        if (acts.includes("reload")) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "menu_button";
          btn.textContent = "🔄 刷新酒馆页面";
          btn.addEventListener("click", () => window.location.reload());
          updateActions.appendChild(btn);
        }
        if (acts.includes("copy_git")) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "menu_button";
          btn.textContent = "📋 复制 Git 安装链接";
          btn.addEventListener("click", async () => {
            const ok = await copyDrawerTextSafe(extUpdater.repoUrl);
            if (ok) {
              const prev = btn.textContent;
              btn.textContent = "已复制链接 ✔";
              window.setTimeout(() => { if (btn.isConnected) btn.textContent = prev; }, 1500);
            }
          });
          updateActions.appendChild(btn);
        }
        if (acts.includes("download_zip")) {
          const a = document.createElement("a");
          a.href = extUpdater.zipUrl;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.className = "menu_button";
          a.style.textDecoration = "none";
          a.textContent = "⬇️ 下载最新 ZIP";
          updateActions.appendChild(a);
        }
      }
      if (res.status === "updated") {
        window.toastr?.success?.("Freesia Turbo 已更新，刷新酒馆即可生效", "Freesia 加速侠");
      } else if (res.status === "up_to_date") {
        window.toastr?.info?.(`当前已是最新版 v${VERSION}`, "Freesia 加速侠");
      } else if (res.status === "not_git_repo") {
        window.toastr?.warning?.("当前目录非 Git 仓库，请查看扩展面板中的更新指引", "Freesia 加速侠");
      }
    } catch (err) {
      updateMsg.textContent = `检查更新异常：${String(err?.message || err)}`;
    } finally {
      updateBtn.disabled = false;
      if (updateBtn.isConnected) updateBtn.textContent = oldText;
    }
  });
  wrap.querySelector(".ft-d-avatar")?.addEventListener("change", (e) => suite?.setAvatarCacheEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-wi")?.addEventListener("change", (e) => suite?.setWiCacheEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-vlist")?.addEventListener("change", (e) => suite?.setVListEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-preset")?.addEventListener("change", (e) => suite?.setPresetBoostEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-regex")?.addEventListener("change", (e) => regexShield?.setEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-uiboost")?.addEventListener("change", (e) => uiBoost?.setEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-editor")?.addEventListener("change", (e) => editorPerf?.setEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-lib-char")?.addEventListener("change", (e) => libraryBoost?.setPref("charPanelBoost", e.currentTarget.checked));
  wrap.querySelector(".ft-d-lib-wi")?.addEventListener("change", (e) => libraryBoost?.setPref("wiPanelBoost", e.currentTarget.checked));
  wrap.querySelector(".ft-d-tpl-hints")?.addEventListener("change", (e) => frontendBoosts?.setPref("avatarTemplateHints", e.currentTarget.checked));
  wrap.querySelector(".ft-d-save-queue")?.addEventListener("change", (e) => frontendBoosts?.setPref("saveQueue", e.currentTarget.checked));
  wrap.querySelector(".ft-d-bg-parallel")?.addEventListener("change", (e) => frontendBoosts?.setPref("parallelBackgrounds", e.currentTarget.checked));
  wrap.querySelector(".ft-d-mvu-preload")?.addEventListener("change", (e) => frontendBoosts?.setPref("mvuPreload", e.currentTarget.checked));
  wrap.querySelector(".ft-d-extclean")?.addEventListener("change", (e) => extCleaner?.setPref("autoCleanOnBoot", e.currentTarget.checked));
  wrap.querySelector(".ft-d-charpf")?.addEventListener("change", (e) => charPreflight?.setPref("autoWarnOnSwitch", e.currentTarget.checked));
  wrap.querySelector(".ft-d-blackbox")?.addEventListener("change", (e) => suite?.setBlackBoxEnabled(e.currentTarget.checked));

  syncSettingsDrawer();
  return true;
}

function mountUiWithRetry() {
  if (instanceDestroyed) return;
  document.getElementById(LEGACY_FAB_ID)?.remove();
  if (uiRetryTimer !== null) {
    window.clearTimeout(uiRetryTimer);
    uiRetryTimer = null;
  }
  const generation = ++uiMountGeneration;
  let tries = 0;
  const tick = () => {
    if (instanceDestroyed || generation !== uiMountGeneration) return;
    const okMenu = mountExtensionsMenuEntry();
    const okDrawer = mountExtensionsSettingsDrawer();
    settingsStore.syncPendingToExtensionSettings();
    if ((!okMenu || !okDrawer) && ++tries < 25) {
      uiRetryTimer = window.setTimeout(() => {
        uiRetryTimer = null;
        tick();
      }, 400);
    }
  };
  tick();
}

function removeAppReadyListener() {
  if (typeof appReadyUnsubscribe === "function") {
    try { appReadyUnsubscribe(); } catch (_) {}
    appReadyUnsubscribe = null;
  } else if (appReadyEventSource && appReadyEventName && appReadyHandler) {
    const removeFn = appReadyEventSource.removeListener || appReadyEventSource.off;
    if (typeof removeFn === "function") {
      try { removeFn.call(appReadyEventSource, appReadyEventName, appReadyHandler); } catch (_) {}
    }
  }
  appReadyEventSource = null;
  appReadyEventName = null;
  appReadyHandler = null;
}

function destroyInstance() {
  if (instanceDestroyed) return;
  instanceDestroyed = true;
  uiMountGeneration += 1;

  if (uiRetryTimer !== null) {
    window.clearTimeout(uiRetryTimer);
    uiRetryTimer = null;
  }
  if (domReadyHandler) {
    document.removeEventListener("DOMContentLoaded", domReadyHandler);
    domReadyHandler = null;
  }
  removeAppReadyListener();

  const cleanup = (fn) => {
    try { fn?.(); } catch (error) {
      console.warn("[Freesia Turbo] 子系统清理异常：", error);
    }
  };
  cleanup(() => charPreflight?.destroy());
  cleanup(() => extCleaner?.destroy());
  cleanup(() => frontendBoosts?.destroy());
  cleanup(() => libraryBoost?.destroy());
  cleanup(() => editorPerf?.destroy());
  cleanup(() => uiBoost?.destroy());
  cleanup(() => regexShield?.destroy());
  cleanup(() => suite?.cleanup());
  cleanup(() => document.getElementById(LEGACY_FAB_ID)?.remove());
  cleanup(() => document.getElementById(MENU_ITEM_ID)?.remove());
  cleanup(() => document.getElementById(DRAWER_ID)?.remove());
}

async function main() {
  if (instanceDestroyed) return;
  if (window.FreesiaTurbo && typeof window.FreesiaTurbo.destroy === "function") {
    try { window.FreesiaTurbo.destroy(); } catch (_) {}
  }

  regexShield = createRegexShield({
    settingsStore,
    baseUrl: import.meta.url,
  });

  uiBoost = createUiLoadBoost({ settingsStore });
  editorPerf = createEditorPerformanceController({ settingsStore });
  libraryBoost = createLibraryPanelBoost({ settingsStore });
  frontendBoosts = createFrontendBoosts({ settingsStore });
  extCleaner = createDisabledExtensionsCleaner({ settingsStore });
  extUpdater = createExtensionUpdater({ currentVersion: VERSION, moduleUrl: import.meta.url });
  charPreflight = createCharacterPreflightController({
    settingsStore,
    getVListEnabled: () => Boolean(suite?.getSummaryState?.()?.vlist),
    setVListEnabled: (v) => suite?.setVListEnabled?.(v),
    getRegexShieldEnabled: () => Boolean(regexShield?.prefs?.enabled),
    setRegexShieldEnabled: (v) => regexShield?.setEnabled?.(v),
    onOpenRadar: () => suite?.openPanel?.(),
  });

  suite = createTurboSuite({
    regexShield,
    uiBoost,
    editorPerf,
    libraryBoost,
    frontendBoosts,
    extCleaner,
    charPreflight,
    settingsStore,
    onStateChange: syncSettingsDrawer,
  });

  frontendBoosts.boot();
  extCleaner.boot();
  charPreflight.boot();
  uiBoost.boot();
  editorPerf.boot();
  libraryBoost.boot();
  suite.boot();
  void regexShield.boot();

  const ctx = getSTContext();
  const appReadyEv = ctx?.event_types?.APP_READY || "app_ready";
  if (ctx?.eventSource?.on) {
    appReadyEventSource = ctx.eventSource;
    appReadyEventName = appReadyEv;
    appReadyHandler = () => {
      if (instanceDestroyed) return;
      settingsStore.syncPendingToExtensionSettings();
      uiBoost?.ensureDeferredHooks?.({ silentFallback: false });
      mountUiWithRetry();
    };
    const unsubscribe = ctx.eventSource.on(appReadyEv, appReadyHandler);
    if (typeof unsubscribe === "function") appReadyUnsubscribe = unsubscribe;
  }

  if (document.readyState === "loading") {
    domReadyHandler = () => {
      domReadyHandler = null;
      mountUiWithRetry();
    };
    document.addEventListener("DOMContentLoaded", domReadyHandler, { once: true });
  } else {
    mountUiWithRetry();
  }

  window.FreesiaTurbo = {
    version: VERSION,
    open: () => instanceDestroyed ? false : suite?.openPanel(),
    close: () => instanceDestroyed ? false : suite?.closePanel(),
    toggle: () => instanceDestroyed ? false : suite?.togglePanel(),
    regexShield,
    uiBoost,
    editorPerf,
    libraryBoost,
    frontendBoosts,
    extCleaner,
    charPreflight,
    suite,
    destroy: destroyInstance,
  };

  console.log(`[Freesia Turbo · 加速侠 v${VERSION}] 原生扩展已加载`);
}

void main();
