// Freesia Turbo · 加速侠 (v1.5.13) — SillyTavern 原生第三方扩展入口
import { profileMarkup } from "./modules/tt-profile.js";
import { createRegexShield } from "./modules/regex-shield.js";
import { createUiLoadBoost } from "./modules/ui-load-boost.js";
import { createEditorPerformanceController } from "./modules/editor-performance.js";
import { createLibraryPanelBoost } from "./modules/library-panel-boost.js";
import { createFrontendBoosts } from "./modules/frontend-boosts.js";
import { createDisabledExtensionsCleaner } from "./modules/disabled-extensions-cleaner.js";
import { createCharacterPreflightController } from "./modules/character-card-preflight.js";
import { CHANNELS, createExtensionUpdater } from "./modules/extension-updater.js";
import { createTurboSuite } from "./modules/turbo-suite.js";
import { createHiddenFloors } from "./modules/hidden-floors.js";
import { createFakeStreamDisplay } from "./modules/fake-stream-display.js";
import { createThirdPartyPanelEffects } from "./modules/thirdparty-panel-effects.js";
import { createNativeCssRelief } from "./modules/native-css-relief.js";
import { createThemeEffects } from "./modules/theme-effects.js";
import { createChatMediaGuard } from "./modules/chat-media-guard.js";
import { createSideStoryIsolation, STORY_INTERCEPTOR } from "./modules/sidestory-isolation.js";
import { createSideStoryReader } from "./modules/sidestory-reader.js";
import { createOrbDock } from "./modules/orb-dock.js";

const EXT_KEY = "freesia_turbo";
const CHANNEL = "main";
const OTHER_CHANNEL = CHANNEL === "main" ? "tt-mobile-guard" : "main";
const VERSION = "1.5.13";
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
let fakeStream = null;
let hiddenFloors = null;
let chatMediaGuard = null;
let nativeCssRelief = null;
let themeEffects = null;
let thirdPartyPanelEffects = null;
let sideStory = null;
let sideStoryReader = null;
let orbDock = null;
let storyInterceptor = null;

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

function streamSummary(snap) {
  const prior = snap?.lastResult;
  return (snap?.reason || "尚未初始化") + (prior ? ` · 正文跳过 ${prior.skippedFrames} 次 · 思考预览跳过 ${prior.skippedReasoningDom ?? 0} 次 · 正文收尾 ${prior.finalPasses} 次` : "") +
    (prior?.finalMs != null ? " · 原生末次更新 " + prior.finalMs + " ms" : "");
}

function syncSettingsDrawer() {
  const drawer = document.getElementById(DRAWER_ID);
  if (!drawer || !suite) return;
  const st = suite.getSummaryState();
  const setChk = (cls, val) => {
    const el = drawer.querySelector(cls);
    if (el && el.checked !== Boolean(val)) el.checked = Boolean(val);
  };
  setChk(".ft-d-avatar", st.avatar);
  setChk(".ft-d-wi", st.wi);
  setChk(".ft-d-vlist", st.vlist);
  setChk(".ft-d-preset", st.preset);
  setChk(".ft-d-regex", st.regex);
  setChk(".ft-d-hidden", hiddenFloors?.enabled());
  setChk(".ft-d-lite", st.regexLite);
  setChk(".ft-d-fakestream", fakeStream?.snapshot()?.enabled);
  setChk(".ft-d-uiboost", st.uiBoost);
  setChk(".ft-d-editor", st.editorPerf);
  setChk(".ft-d-lib-char", st.charPanelBoost);
  setChk(".ft-d-lib-wi", st.wiPanelBoost);
  setChk(".ft-d-cmg-audio", st.blockCardAudio);
  setChk(".ft-d-cmg-anim", st.freezeCardAnimations);
  setChk(".ft-d-cmg-layout", st.stabilizeCardLayout);
  setChk(".ft-d-cmg-effects", st.reduceCardEffects);
  setChk(".ft-d-native-css", st.nativeCssRelief);
  setChk(".ft-d-theme-effects", st.reduceUiThemeEffects);
  setChk(".ft-d-panel-effects", st.reduceThirdPartyPanelEffects);
  setChk(".ft-d-tpl-hints", st.avatarTemplateHints);
  setChk(".ft-d-save-queue", st.saveQueue);
  setChk(".ft-d-bg-parallel", st.parallelBackgrounds);
  setChk(".ft-d-mvu-preload", st.mvuPreload);
  setChk(".ft-d-sortable", st.sortableLeakCleanup);
  setChk(".ft-d-extclean", st.autoCleanDisabledExtensions);
  setChk(".ft-d-charpf", st.charPreflightAutoWarn);
  setChk(".ft-d-blackbox", st.blackbox);

  const fakeStatus = drawer.querySelector(".ft-d-fakestream-status");
  if (fakeStatus) {
    const snap = fakeStream?.snapshot();
    const linked = suite.tuneStatus();
    drawer.querySelector(".ft-d-tune").disabled = !snap?.enabled;
    drawer.querySelector(".ft-d-undo-tune").disabled = !!snap?.enabled || !linked.backup;
    drawer.querySelector(".ft-d-tune-status").textContent = linked.message;
    const value = streamSummary(snap);
    if (fakeStatus.textContent !== value) fakeStatus.textContent = value;
  }
  const status = suite.virtualizerStatus();
  const vline = drawer.querySelector(".ft-d-vlist-note");
  if (vline) {
    const label = status.paused ? status.reason + " · 关闭再开启可重试" :
      status.nativeTail ? `历史虚拟化运行中 · 末段原生连续滚动 ${status.nativeTailFloors} 楼` :
      status.reason ? status.reason + " · 加速侠已避让" :
      status.active ? "加速侠虚拟化运行中" : st.vlist ? "等待聊天挂载" : "";
    if (vline.textContent !== label) vline.textContent = label;
    vline.hidden = !label;
  }
  syncBoostSummary(drawer);
}

function syncBoostSummary(drawer = document.getElementById(DRAWER_ID)) {
  if(!drawer||!suite||instanceDestroyed)return;
  const st=suite.getSummaryState();
  const { onCount, total, enabledNames }=suite.getEnabledBoostSummary();
  const names = drawer.querySelector(".ft-d-boost-names");
  if (names) {
    const value = "计入项目 · " + (enabledNames.join("、") || "无") + "。自动清理和黑匣子单独统计。";
    if (names.textContent !== value) names.textContent = value;
  }
  const statusEl = drawer.querySelector(".ft-drawer-status");
  if (statusEl) {
    const rxSnap = regexShield?.getUiSnapshot?.();
    const wasmTag = rxSnap?.wasmReady ? " · 🦀WASM就绪" : "";
    const bbTag = st.blackbox ? " · 🛫崩溃监测中" : "";
    const text = `已启用 ${onCount}/${total} 项性能加速${bbTag}${wasmTag} · 测速记录 ${st.records} 条`;
    if(statusEl.textContent!==text)statusEl.textContent=text;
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

function appendChangelogContent(container, releaseNotes, targetLabel) {
  container.textContent = "";
  const rawBody = String(releaseNotes?.body || "").trim();
  if (!rawBody) {
    const p = document.createElement("p");
    p.textContent = `发现新版本 ${targetLabel}。点击下方「更新」将直接调用酒馆扩展更新接口原地拉取最新版本，完成后刷新页面即可生效。`;
    container.appendChild(p);
    return;
  }
  const lines = rawBody.split(/\r?\n/);
  let currentList = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      currentList = null;
      continue;
    }
    if (/^#{1,4}\s+/.test(line)) {
      currentList = null;
      const h = document.createElement("h4");
      h.textContent = line.replace(/^#{1,4}\s+/, "");
      container.appendChild(h);
      continue;
    }
    if (/^[-*•]\s+/.test(line)) {
      if (!currentList) {
        currentList = document.createElement("ul");
        container.appendChild(currentList);
      }
      const li = document.createElement("li");
      li.textContent = line.replace(/^[-*•]\s+/, "");
      currentList.appendChild(li);
      continue;
    }
    currentList = null;
    const p = document.createElement("p");
    p.textContent = line;
    container.appendChild(p);
  }
}

function showUpdateConfirmModal({ targetLabel, releaseNotes, onConfirm, action = "更新" }) {
  document.getElementById("ft-update-modal-backdrop")?.remove();
  const backdrop = document.createElement("div");
  backdrop.id = "ft-update-modal-backdrop";

  const card = document.createElement("div");
  card.id = "ft-update-modal-card";

  const title = document.createElement("div");
  title.className = "ft-um-title";
  title.textContent = releaseNotes?.version ? `${releaseNotes.version}` : `${targetLabel}`;

  const body = document.createElement("div");
  body.className = "ft-um-body";
  appendChangelogContent(body, releaseNotes, targetLabel);

  const actions = document.createElement("div");
  actions.className = "ft-um-actions";

  const confirmBtn = document.createElement("button");
  confirmBtn.type = "button";
  confirmBtn.className = "menu_button";
  confirmBtn.textContent = action;

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "menu_button";
  cancelBtn.textContent = "取消";

  const close = () => backdrop.remove();
  cancelBtn.addEventListener("click", close);
  backdrop.addEventListener("click", (ev) => {
    if (ev.target === backdrop && !confirmBtn.disabled) close();
  });
  confirmBtn.addEventListener("click", async () => {
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    confirmBtn.textContent = action + "中…";
    try {
      await onConfirm();
      close();
    } catch (_) {
      confirmBtn.disabled = false;
      cancelBtn.disabled = false;
      confirmBtn.textContent = "重试" + action;
    }
  });

  actions.appendChild(confirmBtn);
  actions.appendChild(cancelBtn);
  card.appendChild(title);
  card.appendChild(body);
  card.appendChild(actions);
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);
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
          <details><summary class="ft-drawer-status">加载中…</summary><div class="ft-d-boost-names"></div></details>
          ${profileMarkup(true)}
          <div class="ft-drawer-row">
            <span>更新渠道 · ${CHANNELS[CHANNEL]}</span>
            <button type="button" class="menu_button ft-d-switch-channel">切换到${CHANNELS[OTHER_CHANNEL]}</button>
          </div>
          <div class="ft-d-update-banner">
            <span class="ft-d-update-banner-text">发现新版本</span>
            <div class="ft-d-update-banner-btns">
              <button type="button" class="menu_button ft-d-banner-update">更新</button>
              <button type="button" class="menu_button ft-d-banner-dismiss" title="关闭本次提示">✕</button>
            </div>
          </div>
          <div class="ft-drawer-row">
            <button type="button" class="menu_button ft-d-open-panel" style="flex:1 1 auto;">打开悬浮控制面板（测速 / 加速 / 排毒）</button>
            <button type="button" class="menu_button ft-d-check-update" style="flex:0 0 auto;white-space:nowrap;" title="检查 GitHub 最新版本并在支持 Git 时一键原地更新">🔄 检查更新</button>
          </div>
          <div class="ft-d-update-box" style="display:none;font-size:12px;line-height:1.45;padding:6px 8px;border-radius:8px;border:1px solid var(--SmartThemeBorderColor,rgba(127,127,127,.28));background:rgba(127,127,127,.08);">
            <div class="ft-d-update-msg"></div>
            <div class="ft-d-update-actions" style="display:none;gap:6px;flex-wrap:wrap;margin-top:5px;"></div>
          </div>
          <div class="ft-drawer-group-title">⚡ 常用性能优化</div>
          <label class="checkbox_label" title="聊天 DOM 虚拟化：长聊天时只渲染当前屏幕附近的楼层，滑动不掉帧"><input type="checkbox" class="ft-d-vlist"><span>🧬 长聊天滑动提速</span></label>
          <div class="ft-d-vlist-note lt-sub-status" hidden></div>
          <label class="checkbox_label" title="保留网络流式，延迟正文预览，兼容时也延迟思考预览。当前 ST/TT 不兼容时自动保留原生行为。"><input type="checkbox" class="ft-d-fakestream"><span>🌊 假流式显示（默认关闭）</span></label>
          <div class="ft-d-fakestream-status" role="status" style="font-size:.83em;opacity:.75;overflow-wrap:anywhere;padding-inline:5px;">尚未启用</div>
          <div class="ft-drawer-status">开启联动加载 10 条、10 FPS 和助手深度 2，保留更低值。关闭助手流式与 Blob，忽略隐藏，仅折叠前端，跳过高亮。关掉假流式后可恢复。</div>
          <div class="ft-drawer-row">
            <button type="button" class="menu_button ft-d-tune">补齐联动设置</button>
            <button type="button" class="menu_button ft-d-undo-tune">恢复联动前设置</button>
          </div>
          <div class="ft-d-tune-status" role="status"></div>
          <label class="checkbox_label" title="微任务直出缓存人设头像接口，减少切聊与打开面板卡顿"><input type="checkbox" class="ft-d-avatar"><span>⚡ 人设头像加载加速</span></label>
          <label class="checkbox_label" title="微任务直出缓存世界书读取接口，切换聊天/查看世界书更快"><input type="checkbox" class="ft-d-wi"><span>📚 世界书读取加速</span></label>
          <label class="checkbox_label" title="人设抽屉懒加载、最近聊天缓存与背景墙渲染隔离"><input type="checkbox" class="ft-d-uiboost"><span>🖼️ 界面与切聊流畅优化</span></label>
          <label class="checkbox_label" title="4千字输入框保换行防回流，≥32KB 代码框极速防冻"><input type="checkbox" class="ft-d-editor"><span>📝 大文本与粘贴防卡顿</span></label>
          <label class="checkbox_label" title="大预设 Sortable 合批与渲染隔离：几百条预设切换、拖动不卡顿"><input type="checkbox" class="ft-d-preset"><span>🎛️ 大预设切换与拖动加速</span></label>
          <label class="checkbox_label" title="正则防卡死与加速盾：拦截高危回溯正则并合并频繁开关"><input type="checkbox" class="ft-d-regex"><span>🛡️ 正则防卡死保护</span></label>
          <label class="checkbox_label" title="100 行起按需还原管理控件，请先关闭独立轻量版和对照脚本"><input type="checkbox" class="ft-d-lite"><span>📋 局部正则列表轻量化</span></label>
          <label class="checkbox_label" title="大型角色卡管理面板懒加载与渲染隔离"><input type="checkbox" class="ft-d-lib-char"><span>🃏 角色卡列表加速</span></label>
          <label class="checkbox_label" title="世界书管理面板折叠条目渲染隔离"><input type="checkbox" class="ft-d-lib-wi"><span>📖 世界书列表加速</span></label>
          <label class="checkbox_label" title="彻底拦截聊天正文、同源卡片、宿主页逃逸播放器以及 TavernHelper.playAudio 内的角色卡音乐加载与发声"><input type="checkbox" class="ft-d-cmg-audio"><span>🔇 禁止角色卡音乐加载与发声</span></label>
          <label class="checkbox_label" title="暂停消息、同源内嵌卡片与逃逸浮层里的无限循环 CSS / WAAPI 动画，并冻结持续空转的 requestAnimationFrame 帧循环"><input type="checkbox" class="ft-d-cmg-anim"><span>🧊 冻结无限动画与帧循环</span></label>
          <label class="checkbox_label" title="固化同源内嵌卡片中的 100vh 高度并熔断无休止撑高循环，防止消息气泡无限延申与重排发烫"><input type="checkbox" class="ft-d-cmg-layout"><span>📐 阻止卡片无限撑高</span></label>
          <label class="checkbox_label" title="切聊稳定后分批降级正文内部卡片、同源 iframe 与已识别卡片浮层的高耗特效，不改动主题外壳及全局样式"><input type="checkbox" class="ft-d-cmg-effects"><span>🫥 降级角色卡毛玻璃与重阴影</span></label>
          <div class="ft-drawer-status">重卡降负提示：可按需独立开启禁音（含 TavernHelper.playAudio）、冻无限动画（CSS + WAAPI + rAF）、防 100vh 撑高与降级毛玻璃特效，全部支持随时关闭即时还原。</div>

          <div class="ft-drawer-group-title">酒馆原生界面</div>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-native-css"><span>酒馆原生 CSS 减负</span></label>
          <div class="ft-drawer-status">${nativeCssRelief.description}</div>

          <div class="ft-drawer-group-title">界面视觉降级</div>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-theme-effects"><span>降级 UI 主题高耗特效</span></label>
          <div class="ft-drawer-status">默认关闭。开启后去除 UI 主题毛玻璃、CSS 动画与过渡（保留 .fa-spin / .fa-spinner），降级重盒阴影、重文字阴影与重滤镜，保留轻阴影及常规色彩滤镜。会改变 UI 主题视觉效果，关闭恢复；与角色卡降级独立。</div>
          <label class="checkbox_label"><input type="checkbox" class="ft-d-panel-effects"><span>降级第三方面板高耗特效</span></label>
          <div class="ft-drawer-status">默认关闭。针对可识别的扩展、酒馆助手脚本独立面板，去除毛玻璃，CSS 动画及过渡缩为近瞬时、循环限一轮（保留加载旋转图标），降级重盒/文字阴影及重滤镜。会改变第三方面板外观；保留原功能、轻阴影与常规色彩滤镜。与 UI 主题和角色卡降级独立，不处理聊天正文。</div>

          <div class="ft-drawer-group-title">🔧 进阶网络与协同</div>
          <label class="checkbox_label" title="头像模板预标记：克隆前即启用浏览器原生懒加载"><input type="checkbox" class="ft-d-tpl-hints"><span>🏷️ 角色头像懒加载优化</span></label>
          <label class="checkbox_label" title="设置保存串行队列：多扩展同时保存时防止互相覆盖丢配置"><input type="checkbox" class="ft-d-save-queue"><span>📦 设置保存防丢队列</span></label>
          <label class="checkbox_label" title="打开背景面板时并发预取文件夹列表"><input type="checkbox" class="ft-d-bg-parallel"><span>🚀 背景图库预加载</span></label>
          <label class="checkbox_label" title="空闲时只读预热 MVU 外链进 HTTP 缓存，不执行代码"><input type="checkbox" class="ft-d-mvu-preload"><span>🔥 MVU 框架提前预热</span></label>
          <label class="checkbox_label" title="仅回收已脱离页面的柏宝箱预设拖拽列表"><input type="checkbox" class="ft-d-sortable"><span>🧹 柏宝箱离屏拖拽实例回收</span></label>

          <div class="ft-drawer-group-title">🔍 检测预警</div>
          <label class="checkbox_label" title="切换角色时检查源码线索，仅提示，不修改正则或脚本"><input type="checkbox" class="ft-d-charpf"><span>🔎 切换角色时自动静态体检</span></label>
          <label class="checkbox_label" title="从点击发送开始记录同一聊天重载，生成及收尾 5 秒内记录卡顿与中断线索"><input type="checkbox" class="ft-d-blackbox"><span>🛫 崩溃记录监测（极轻量）</span></label>

          <div class="ft-drawer-group-title">🧰 整理与显示（非直接提速）</div>
          <label class="checkbox_label" title="自动清理已卸载旧扩展遗留在 disabledExtensions 的残留记录"><input type="checkbox" class="ft-d-extclean"><span>🧹 自动清理已卸载旧扩展残留</span></label>
          <label class="checkbox_label" title="仅折叠已隐藏的历史消息方便点击查看，对楼层 DOM 提速无直接帮助"><input type="checkbox" class="ft-d-hidden"><span>🙈 隐藏楼层按需展开</span></label>
        </div>
      </div>
    </div>
  `;
  host.appendChild(wrap);
  suite.bindProfile(wrap);

  wrap.querySelector(".ft-d-open-panel")?.addEventListener("click", () => suite?.openPanel());
  const updateBtn = wrap.querySelector(".ft-d-check-update");
  const channelBtn = wrap.querySelector(".ft-d-switch-channel");
  const updateBox = wrap.querySelector(".ft-d-update-box");
  const updateMsg = wrap.querySelector(".ft-d-update-msg");
  const updateActions = wrap.querySelector(".ft-d-update-actions");
  const updateBanner = wrap.querySelector(".ft-d-update-banner");
  const updateBannerText = wrap.querySelector(".ft-d-update-banner-text");
  const bannerUpdateBtn = wrap.querySelector(".ft-d-banner-update");
  const bannerDismissBtn = wrap.querySelector(".ft-d-banner-dismiss");
  let pendingUpdate = null;
  let bannerDismissed = false;
  let lazyCheckedOnce = false;
  let checkEpoch = 0;

  const renderUpdateActions = (acts = []) => {
    if (!updateActions) return;
    updateActions.innerHTML = "";
    if (!acts.length) {
      updateActions.style.display = "none";
      return;
    }
    updateActions.style.display = "flex";
    if (acts.includes("update_now") && pendingUpdate) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "menu_button";
      btn.textContent = "立即更新";
      btn.addEventListener("click", () => openPendingUpdateModal());
      updateActions.appendChild(btn);
    }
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
  };

  const applyCheckResult = (res, { showBox = true } = {}) => {
    if (!res) return;
    if (res.status === "update_available") {
      pendingUpdate = res;
      const targetLabel = res.remoteVersion ? `v${res.remoteVersion}` : "新版本";
      if (updateBanner && updateBannerText && !bannerDismissed) {
        updateBannerText.textContent = `发现新版本：${targetLabel}`;
        updateBanner.style.display = "flex";
      }
      if (showBox && updateBox && updateMsg) {
        updateBox.style.display = "block";
        updateMsg.textContent = res.message || `发现新版本 ${targetLabel}`;
        renderUpdateActions(["update_now"]);
      }
      return;
    }
    pendingUpdate = null;
    if (updateBanner) updateBanner.style.display = "none";
    if (!showBox || !updateBox || !updateMsg) return;
    updateBox.style.display = "block";
    updateMsg.textContent = res.message || "检查完成";
    renderUpdateActions(Array.isArray(res.actions) ? res.actions : []);
  };

  const openPendingUpdateModal = () => {
    if (!pendingUpdate || !extUpdater) return;
    const candidate = pendingUpdate;
    const targetLabel = pendingUpdate.remoteVersion ? `v${pendingUpdate.remoteVersion}` : "新版本";
    showUpdateConfirmModal({
      targetLabel,
      releaseNotes: pendingUpdate.releaseNotes,
      onConfirm: async () => {
        const res = await extUpdater.performUpdate(candidate.extInfo);
        if (updateBox && updateMsg) {
          updateBox.style.display = "block";
          updateMsg.textContent = res.message || (res.ok ? "更新完成" : "更新失败");
          renderUpdateActions(Array.isArray(res.actions) ? res.actions : []);
        }
        if (res.status === "updated") {
          checkEpoch++;
          channelBtn.disabled = updateBtn.disabled = true;
          pendingUpdate = null;
          if (updateBanner) updateBanner.style.display = "none";
          window.toastr?.success?.("Freesia Turbo 已原地更新，刷新酒馆即可生效", "Freesia 加速侠");
        } else {
          window.toastr?.warning?.(res.error || "原地更新失败，请查看扩展面板提示", "Freesia 加速侠");
        }
      },
    });
  };

  channelBtn?.addEventListener("click", () => {
    if (!extUpdater) return;
    showUpdateConfirmModal({
      action: "切换",
      targetLabel: "切换到" + CHANNELS[OTHER_CHANNEL] + "？",
      releaseNotes: { body: (CHANNEL === "main"
        ? "实验通道版本可能低于正式版。日常使用和 TT 一键适配均可留在正式版。"
        : "切回正式版后将不再加载实验功能。如果调整过流式帧率，请先恢复原值。") +
        "酒馆会在当前安装目录切换分支，以后跟随所选渠道更新。切换后请刷新页面。" },
      onConfirm: async () => {
        checkEpoch++;
        channelBtn.disabled = updateBtn.disabled = true;
        applyCheckResult({ message: "正在切换渠道并核对安装结果…" });
        let refresh = false;
        try {
          const result = await extUpdater.switchChannel(OTHER_CHANNEL);
          refresh = result.actions?.includes("reload");
          applyCheckResult(result);
        } catch (err) {
          applyCheckResult({ message: "未能确认切换结果，请刷新核对。" + String(err?.message || err), actions: ["reload"] });
          refresh = true;
        } finally {
          channelBtn.disabled = updateBtn.disabled = Boolean(refresh);
        }
      },
    });
  });

  bannerUpdateBtn?.addEventListener("click", () => openPendingUpdateModal());
  bannerDismissBtn?.addEventListener("click", () => {
    bannerDismissed = true;
    if (updateBanner) updateBanner.style.display = "none";
  });

  // 零启动请求：仅在用户首次展开折叠面板时静默检查一次是否有新版本
  wrap.querySelector(".inline-drawer-toggle")?.addEventListener("click", () => {
    suite?.refreshProfile(true);
    if (lazyCheckedOnce || !extUpdater) return;
    lazyCheckedOnce = true;
    const epoch = ++checkEpoch;
    extUpdater.checkForUpdate()
      .then((res) => {
        if (epoch === checkEpoch && res?.status === "update_available") {
          applyCheckResult(res, { showBox: false });
        }
      })
      .catch(() => {});
  });

  updateBtn?.addEventListener("click", async () => {
    if (!extUpdater || !updateBox || !updateMsg || !updateActions) return;
    bannerDismissed = false;
    checkEpoch++;
    channelBtn.disabled = true;
    const oldText = updateBtn.textContent;
    updateBtn.disabled = true;
    updateBtn.textContent = "检查中…";
    updateBox.style.display = "block";
    updateMsg.textContent = "正在查询最新版本与本地扩展仓库状态…";
    renderUpdateActions([]);
    try {
      const res = await extUpdater.checkForUpdate();
      applyCheckResult(res, { showBox: true });
      if (res.status === "update_available") {
        openPendingUpdateModal();
      } else if (res.status === "up_to_date" && !res.gitCheckFailed) {
        window.toastr?.info?.(`当前已是最新版 v${VERSION}`, "Freesia 加速侠");
      } else if (res.status === "up_to_date" && res.gitCheckFailed) {
        window.toastr?.warning?.("远端未见新版，但本地 Git 检查失败，请查看面板说明", "Freesia 加速侠");
      } else if (res.status === "not_git_repo") {
        window.toastr?.warning?.("当前目录非 Git 仓库，无法原地 git 更新", "Freesia 加速侠");
      } else if (res.status === "path_error" || res.status === "permission_error" || res.status === "update_check_failed") {
        window.toastr?.warning?.("本地更新状态检查异常，请查看扩展面板中的具体原因", "Freesia 加速侠");
      }
    } catch (err) {
      updateMsg.textContent = `检查更新异常：${String(err?.message || err)}`;
    } finally {
      channelBtn.disabled = updateBtn.disabled = false;
      if (updateBtn.isConnected) updateBtn.textContent = oldText;
    }
  });
  wrap.querySelector(".ft-d-avatar")?.addEventListener("change", (e) => suite?.setAvatarCacheEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-wi")?.addEventListener("change", (e) => suite?.setWiCacheEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-vlist")?.addEventListener("change", (e) => suite?.setVListEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-preset")?.addEventListener("change", (e) => suite?.setPresetBoostEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-regex")?.addEventListener("change", (e) => regexShield?.setEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-lite")?.addEventListener("change", e => suite?.setRegexLiteEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-hidden")?.addEventListener("change", e => {
    hiddenFloors?.setEnabled(e.currentTarget.checked);
    syncSettingsDrawer();
    suite?.refreshExperiments?.();
  });
  wrap.querySelector(".ft-d-fakestream")?.addEventListener("change", (e) => {
    suite.tune(e.currentTarget.checked ? "on" : "off");
  });
  wrap.querySelector(".ft-d-tune").onclick = () => suite.tune("apply");
  wrap.querySelector(".ft-d-undo-tune").onclick = () => suite.tune("restore");
  wrap.querySelector(".ft-d-uiboost")?.addEventListener("change", (e) => uiBoost?.setEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-editor")?.addEventListener("change", (e) => editorPerf?.setEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-lib-char")?.addEventListener("change", (e) => libraryBoost?.setPref("charPanelBoost", e.currentTarget.checked));
  wrap.querySelector(".ft-d-lib-wi")?.addEventListener("change", (e) => libraryBoost?.setPref("wiPanelBoost", e.currentTarget.checked));
  wrap.querySelector(".ft-d-cmg-audio")?.addEventListener("change", (e) => chatMediaGuard?.setPref("blockCardAudio", e.currentTarget.checked));
  wrap.querySelector(".ft-d-cmg-anim")?.addEventListener("change", (e) => chatMediaGuard?.setPref("freezeCardAnimations", e.currentTarget.checked));
  wrap.querySelector(".ft-d-cmg-layout")?.addEventListener("change", (e) => chatMediaGuard?.setPref("stabilizeCardLayout", e.currentTarget.checked));
  wrap.querySelector(".ft-d-cmg-effects")?.addEventListener("change", (e) => chatMediaGuard?.setPref("reduceCardEffects", e.currentTarget.checked));
  wrap.querySelector(".ft-d-native-css")?.addEventListener("change", (e) => nativeCssRelief.setEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-theme-effects")?.addEventListener("change", (e) => themeEffects?.setEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-panel-effects")?.addEventListener("change", (e) => thirdPartyPanelEffects?.setEnabled(e.currentTarget.checked));
  wrap.querySelector(".ft-d-tpl-hints")?.addEventListener("change", (e) => frontendBoosts?.setPref("avatarTemplateHints", e.currentTarget.checked));
  wrap.querySelector(".ft-d-save-queue")?.addEventListener("change", (e) => frontendBoosts?.setPref("saveQueue", e.currentTarget.checked));
  wrap.querySelector(".ft-d-bg-parallel")?.addEventListener("change", (e) => frontendBoosts?.setPref("parallelBackgrounds", e.currentTarget.checked));
  wrap.querySelector(".ft-d-mvu-preload")?.addEventListener("change", (e) => frontendBoosts?.setPref("mvuPreload", e.currentTarget.checked));
  wrap.querySelector(".ft-d-sortable")?.addEventListener("change", e => frontendBoosts?.setPref("sortableLeakCleanup", e.currentTarget.checked));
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
    const okStory = sideStoryReader?.mountDrawer();
    settingsStore.syncPendingToExtensionSettings();
    if ((!okMenu || !okDrawer || !okStory) && ++tries < 25) {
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
  cleanup(() => orbDock?.destroy());
  cleanup(() => sideStoryReader?.destroy());
  cleanup(() => sideStory?.destroy());
  cleanup(() => { if(window[STORY_INTERCEPTOR] === storyInterceptor) delete window[STORY_INTERCEPTOR]; });
  cleanup(() => hiddenFloors?.destroy());
  cleanup(() => chatMediaGuard?.destroy());
  cleanup(() => nativeCssRelief?.destroy());
  cleanup(() => themeEffects?.destroy());
  cleanup(() => thirdPartyPanelEffects?.destroy());
  cleanup(() => fakeStream?.destroy());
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
  cleanup(() => document.getElementById("ft-update-modal-backdrop")?.remove());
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
  extUpdater = createExtensionUpdater({ currentVersion: VERSION, channel: CHANNEL, moduleUrl: import.meta.url });
  hiddenFloors = createHiddenFloors({ win: window, context: getSTContext, settingsStore });
  sideStory = createSideStoryIsolation({ win: window, context: getSTContext, settingsStore, regexShield, onChange: () => sideStoryReader?.syncStatus() });
  sideStoryReader = createSideStoryReader({ win: window, context: getSTContext, isolation: sideStory, settingsStore,
    loadHost: () => import("../../../../script.js"),
    onControlChange: (current, previous) => {
      const countChanged = !previous || current.active !== previous.active;
      suite?.refreshSideStoryControl(countChanged);
      if(countChanged) syncBoostSummary();
    },
  });
  orbDock = createOrbDock({win:window,settingsStore,context:getSTContext,onChange:()=>suite?.refreshOrbDockControl()});
  storyInterceptor = (chat) => sideStory?.promptInterceptor(chat);
  window[STORY_INTERCEPTOR] = storyInterceptor;
  thirdPartyPanelEffects = createThirdPartyPanelEffects({ win: window, settingsStore, onChange: syncSettingsDrawer });
  nativeCssRelief = createNativeCssRelief({ win: window, settingsStore, onChange: () => {
    suite?.refreshNativeCssControl();
    syncSettingsDrawer();
  } });
  themeEffects = createThemeEffects({ win: window, settingsStore, nativeCssRelief, onChange: syncSettingsDrawer });
  chatMediaGuard = createChatMediaGuard({ win: window, context: getSTContext, settingsStore });
  fakeStream = createFakeStreamDisplay({ getContext: getSTContext, settingsStore, onStatusChange: snapshot => {
    if (snapshot.enabled && (snapshot.active || snapshot.lastResult)) {
      // A stream only changes the status line. Avoid syncing every setting.
      const status = document.querySelector("#" + DRAWER_ID + " .ft-d-fakestream-status");
      if (status) status.textContent = streamSummary(snapshot);
    } else syncSettingsDrawer();
  } });
  charPreflight = createCharacterPreflightController({
    settingsStore,
    getVListEnabled: () => Boolean(suite?.virtualizerStatus()?.active),
    setVListEnabled: (v) => suite?.setVListEnabled?.(v),
    getRegexShieldEnabled: () => Boolean(regexShield?.prefs?.enabled),
    setRegexShieldEnabled: (v) => regexShield?.setEnabled?.(v),
    onOpenRadar: () => suite?.openPanel?.(),
  });

  suite = createTurboSuite({
    fakeStream, hiddenFloors,
    openSideStory: () => { if(!sideStory?.snapshot().requested)return false;suite?.closePanel();return sideStoryReader?.open({tab:"settings"}); },
    sideStoryState: () => sideStoryReader?.getControlState(),
    setSideStoryEnabled: value => sideStoryReader?.setEnabled(value),
    orbDockState:()=>orbDock?.snapshot(),
    setOrbDockEnabled:value=>orbDock?.setEnabled(value),
    openOrbDock:()=>{if(!orbDock?.snapshot().enabled)return false;suite?.closePanel();return orbDock.open();},
    regexShield,
    uiBoost,
    editorPerf,
    libraryBoost,
    frontendBoosts,
    chatMediaGuard,
    nativeCssRelief,
    themeEffects,
    thirdPartyPanelEffects,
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
  chatMediaGuard.boot();
  nativeCssRelief.boot();
  themeEffects.boot();
  thirdPartyPanelEffects.boot();
  suite.boot();
  fakeStream.boot();
  hiddenFloors.boot();
  orbDock.boot();
  const storyBoot = Promise.resolve(regexShield.boot()).then(() => sideStory?.boot()).catch(() => {});

  const ctx = getSTContext();
  const appReadyEv = ctx?.event_types?.APP_READY || "app_ready";
  if (ctx?.eventSource?.on) {
    appReadyEventSource = ctx.eventSource;
    appReadyEventName = appReadyEv;
    appReadyHandler = () => {
      if (instanceDestroyed) return;
      settingsStore.syncPendingToExtensionSettings();
      fakeStream?.boot();
      hiddenFloors?.boot();
      orbDock?.boot();
      void storyBoot.then(() => sideStory?.boot());
      chatMediaGuard?.boot();
      nativeCssRelief?.boot();
      themeEffects?.boot();
      thirdPartyPanelEffects?.boot();
      suite?.restoreRegexLite();
      suite?.restoreRenderBudget();
      uiBoost?.ensureDeferredHooks?.({ silentFallback: false });
      mountUiWithRetry();
    };
    const unsubscribe = ctx.eventSource.on(appReadyEv, appReadyHandler);
    if (typeof unsubscribe === "function") appReadyUnsubscribe = unsubscribe;
  }

  if (document.readyState === "loading") {
    domReadyHandler = () => {
      domReadyHandler = null;
      orbDock?.boot();
      mountUiWithRetry();
    };
    document.addEventListener("DOMContentLoaded", domReadyHandler, { once: true });
  } else {
    mountUiWithRetry();
  }

  window.FreesiaTurbo = {
    version: VERSION,
    fakeStream,
    sideStory: { snapshot: () => sideStory?.snapshot(), open: () => sideStoryReader?.open() },
    orbDock: {snapshot:()=>orbDock?.snapshot(),open:()=>orbDock?.open()},
    open: () => instanceDestroyed ? false : suite?.openPanel(),
    close: () => instanceDestroyed ? false : suite?.closePanel(),
    toggle: () => instanceDestroyed ? false : suite?.togglePanel(),
    regexShield,
    uiBoost,
    editorPerf,
    libraryBoost,
    frontendBoosts,
    chatMediaGuard,
    nativeCssRelief,
    themeEffects,
    thirdPartyPanelEffects,
    extCleaner,
    charPreflight,
    suite,
    destroy: destroyInstance,
  };

  console.log(`[Freesia Turbo · 加速侠 v${VERSION}] 原生扩展已加载`);
}

void main();
