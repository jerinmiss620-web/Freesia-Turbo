// Freesia Turbo · 加速侠 (v1.0.0) — SillyTavern 原生第三方扩展入口
import { createRegexShield } from "./modules/regex-shield.js";
import { createUiLoadBoost } from "./modules/ui-load-boost.js";
import { createEditorPerformanceController } from "./modules/editor-performance.js";
import { createTurboSuite } from "./modules/turbo-suite.js";

const EXT_KEY = "freesia_turbo";
const VERSION = "1.2.7";
const FAB_ID = "freesia-turbo-fab";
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

function isFabVisible() {
  const v = settingsStore.get("uiShowFab");
  return v === undefined ? true : Boolean(v);
}

function syncFabVisibility() {
  let fab = document.getElementById(FAB_ID);
  if (isFabVisible()) {
    if (!fab) {
      fab = document.createElement("button");
      fab.id = FAB_ID;
      fab.type = "button";
      fab.title = "打开 Freesia Turbo · 加速侠";
      fab.textContent = "⚡";
      fab.addEventListener("click", () => suite?.togglePanel());
      document.body.appendChild(fab);
    }
    fab.style.display = "flex";
  } else if (fab) {
    fab.style.display = "none";
  }
}

function mountExtensionsMenuEntry() {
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
  setChk(".ft-d-fab", isFabVisible());

  const onCount = [st.avatar, st.wi, st.vlist, st.preset, st.regex, st.uiBoost, st.editorPerf].filter(Boolean).length;
  const statusEl = drawer.querySelector(".ft-drawer-status");
  if (statusEl) {
    const rxSnap = regexShield?.getUiSnapshot?.();
    const wasmTag = rxSnap?.wasmReady ? " · 🦀WASM就绪" : "";
    statusEl.textContent = `已启用 ${onCount}/7 项性能加速${wasmTag} · 测速记录 ${st.records} 条`;
  }
}

function mountExtensionsSettingsDrawer() {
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
            <button type="button" class="menu_button ft-d-open-panel" style="flex:1;">打开悬浮控制面板（测速 / 加速 / 排毒）</button>
          </div>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-avatar"><span>⚡ 人设头像微任务缓存</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-wi"><span>📚 世界书微任务缓存</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-vlist"><span>🧬 聊天 DOM 虚拟化</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-preset"><span>🎛️ 大预设 Sortable 合批与渲染隔离</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-regex"><span>🛡️ 正则防卡死与加速盾（含开关合并）</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-uiboost"><span>🖼️ 界面与切聊加速（人设懒加载 · 近聊缓存 · 背景延迟）</span></label>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-editor"><span>📝 大文本编辑器防卡顿（≥16KB 禁折行/拼检）</span></label>
          <hr>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-fab"><span>显示右下角 ⚡ 快捷悬浮按钮</span></label>
        </div>
      </div>
    </div>
  `;
  host.appendChild(wrap);

  wrap.querySelector(".ft-d-open-panel")?.addEventListener("click", () => suite?.openPanel());
  wrap.querySelector(".ft-d-avatar")?.addEventListener("change", (e) => suite?.setAvatarCacheEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-wi")?.addEventListener("change", (e) => suite?.setWiCacheEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-vlist")?.addEventListener("change", (e) => suite?.setVListEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-preset")?.addEventListener("change", (e) => suite?.setPresetBoostEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-regex")?.addEventListener("change", (e) => regexShield?.setEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-uiboost")?.addEventListener("change", (e) => uiBoost?.setEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-editor")?.addEventListener("change", (e) => editorPerf?.setEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-fab")?.addEventListener("change", (e) => {
    settingsStore.set("uiShowFab", Boolean(e.currentTarget.checked));
    syncFabVisibility();
  });

  syncSettingsDrawer();
  return true;
}

function mountUiWithRetry() {
  syncFabVisibility();
  let tries = 0;
  const tick = () => {
    const okMenu = mountExtensionsMenuEntry();
    const okDrawer = mountExtensionsSettingsDrawer();
    settingsStore.syncPendingToExtensionSettings();
    if ((!okMenu || !okDrawer) && ++tries < 25) {
      window.setTimeout(tick, 400);
    }
  };
  tick();
}

async function main() {
  if (window.FreesiaTurbo && typeof window.FreesiaTurbo.destroy === "function") {
    try { window.FreesiaTurbo.destroy(); } catch (_) {}
  }

  regexShield = createRegexShield({
    settingsStore,
    baseUrl: import.meta.url,
  });

  uiBoost = createUiLoadBoost({ settingsStore });
  editorPerf = createEditorPerformanceController({ settingsStore });

  suite = createTurboSuite({
    regexShield,
    uiBoost,
    editorPerf,
    settingsStore,
    onStateChange: syncSettingsDrawer,
  });

  // 尽早挂载网络、界面懒加载、大文本编辑防护与正则拦截层，不错过启动后的早期请求
  uiBoost.boot();
  editorPerf.boot();
  suite.boot();
  void regexShield.boot();

  const ctx = getSTContext();
  const appReadyEv = ctx?.event_types?.APP_READY || "app_ready";
  if (ctx?.eventSource?.on) {
    ctx.eventSource.on(appReadyEv, () => {
      settingsStore.syncPendingToExtensionSettings();
      uiBoost?.ensureDeferredHooks?.({ silentFallback: false });
      mountUiWithRetry();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountUiWithRetry, { once: true });
  } else {
    mountUiWithRetry();
  }

  window.FreesiaTurbo = {
    version: VERSION,
    open: () => suite?.openPanel(),
    close: () => suite?.closePanel(),
    toggle: () => suite?.togglePanel(),
    regexShield,
    uiBoost,
    editorPerf,
    suite,
    destroy: () => {
      editorPerf?.destroy();
      uiBoost?.destroy();
      regexShield?.destroy();
      suite?.cleanup();
      document.getElementById(FAB_ID)?.remove();
      document.getElementById(MENU_ITEM_ID)?.remove();
      document.getElementById(DRAWER_ID)?.remove();
    },
  };

  console.log(`[Freesia Turbo · 加速侠 v${VERSION}] 原生扩展已加载`);
}

void main();
