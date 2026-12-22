import { liveRender } from "./stream-tuning.js";
// Only include known settings in shareable results. Treat absent settings as
// unknown, never as "off" or as zero (unlimited).
const flag = value => typeof value === "boolean" ? value : null;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const collapse = { none: "关", frontend_only: "仅前端", all: "全部" };
const yes = value => value == null ? "未知" : value ? "开" : "关";
const limit = value => value === 0 ? "0（全部）" : value ?? "未知";

export function renderSettings(win, ctx) {
  let managed = null;
  try {
    managed = flag(win.__TAURITAVERN__?.api?.chatSurface?.isManagedOwnershipRequired?.());
  } catch { /* Surface may not have initialized yet. */ }
  if (win.document?.getElementById?.("chat")?.getAttribute?.("data-tt-chat-surface") === "bounded") managed = true;
  const r = liveRender(win) ?? ctx?.extensionSettings?.tavern_helper?.render;
  const p = ctx?.powerUserSettings;
  return {
    managed, load: count(p?.chat_truncation), fps: count(p?.streaming_fps),
    helper: flag(r?.enabled), depth: count(r?.depth), ignoreHidden: flag(r?.depth_ignore_hidden),
    collapse: typeof r?.collapse_code_block === "string" && Object.hasOwn(collapse, r.collapse_code_block)
      ? r.collapse_code_block : null,
    blob: flag(r?.use_blob_url), skipHighlight: flag(r?.optimize_hljs), streaming: flag(r?.allow_streaming),
  };
}

export function describeSettings(s, tt) {
  if (!s) return "";
  return [
    tt ? "TT 原生聊天 DOM 虚拟化 · " + (s.managed === true ? "已接管" :
      s.managed === false ? "当前关闭，按酒馆加载条数分页" : "未确认，请检查 TT 设置") : "",
    "酒馆加载 " + limit(s.load) + " · " + (s.fps ?? "未知") + " FPS" + (s.managed ? " · 当前由 TT 管理挂载" : ""),
    "助手渲染 " + yes(s.helper) + " · 深度 " + limit(s.depth) + " · 忽略隐藏 " + yes(s.ignoreHidden) +
    " · 代码折叠 " + (collapse[s.collapse] || "未知") + " · Blob " + yes(s.blob) +
    " · 跳过前端高亮 " + yes(s.skipHighlight) + " · 允许流式 " + yes(s.streaming),
    s.helper !== false && s.streaming ? "请先关闭酒馆助手「允许流式渲染」，保留模型流式传输。" : "",
  ].filter(Boolean).join("\n");
}

const labels = {
  avatar: "人设头像缓存", wi: "世界书读取缓存", preset: "大预设加速",
  editorPerf: "大文本与粘贴", charPanelBoost: "角色卡列表", wiPanelBoost: "世界书列表",
  sortableLeakCleanup: "柏宝箱离屏拖拽实例回收",
  fake: "假流式", visual: "聊天减效", extend: "延长减效 2 秒",
  vlist: "DOM 虚拟化", regex: "正则盾", uiBoost: "界面与切聊",
  saveQueue: "保存队列", parallelBackgrounds: "背景预取", avatarTemplateHints: "头像预标记",
  mvuPreload: "MVU 预热", fold: "隐藏楼层折叠",
};
const names = keys => keys.map(k => labels[k]).join("、");

// Manual selections add exclusions. They cannot cancel a detected conflict.
export function recommend({ tt, ids, mode, settings, canLink = false }) {
  const has = id => ids.includes(id);
  const bai = has("baibaixiang") || mode === "bai" || mode === "both";
  const cocktail = has("cocktail") || mode === "cocktail" || mode === "both";
  const sprint = has("tavern-sprint");
  const other = mode === "other" || has("unknown");
  const lite = mode === "lite" || (tt && mode === "auto" && settings.managed === false);
  const streamConflict = settings.helper !== false && settings.streaming && !canLink;
  const title = [tt ? "TT" : "ST", lite && "轻量", bai && "柏宝箱", cocktail && "鸡尾酒",
    sprint && "TavernSprint", has("baibaoku") && "柏宝库", other && "保守模式"].filter(Boolean).join(" + ");
  const blocked = new Set();
  const avoid = (...keys) => keys.forEach(k => blocked.add(k));
  if (tt || has("lighttavern")) avoid("vlist");
  if (tt) avoid("regex");
  if (bai || cocktail) avoid("avatar","preset","wiPanelBoost","uiBoost","vlist","regex","saveQueue","fold");
  if (bai) avoid("editorPerf","charPanelBoost","avatarTemplateHints");
  if (cocktail) avoid("parallelBackgrounds");
  if (has("baibaoku")) avoid("saveQueue","avatar","charPanelBoost","uiBoost");
  if (sprint) avoid("avatar","wi","uiBoost","charPanelBoost","avatarTemplateHints","saveQueue","parallelBackgrounds","mvuPreload");
  if (streamConflict) avoid("fake");
  if (other) avoid("avatar","wi","preset","wiPanelBoost","uiBoost","charPanelBoost","vlist","regex",
    "saveQueue","parallelBackgrounds","mvuPreload","avatarTemplateHints","fake","editorPerf","sortableLeakCleanup","fold");
  if (lite) {
    avoid("avatar","wi","preset","wiPanelBoost","uiBoost","charPanelBoost","vlist","regex","saveQueue",
      "parallelBackgrounds","avatarTemplateHints","mvuPreload","sortableLeakCleanup","fake","fold","visual","extend");
    return { title, lite, blocked:[...blocked], keys:blocked.has("editorPerf") ? [] : ["editorPerf"], fps:false };
  }
  const keys = ["avatar","wi","preset","editorPerf","charPanelBoost","wiPanelBoost"];
  if (bai) keys.push("sortableLeakCleanup");
  if (tt) keys.push("fake");
  keys.push("visual","extend");
  return { title, blocked: [...blocked], keys: keys.filter(k => !blocked.has(k)), fps: tt && !other };
}

export function profileMarkup(drawer = false) {
  const row = drawer ? "ft-drawer-row" : "lt-row";
  const btn = drawer ? "menu_button" : "lt-btn";
  return `<div class="${drawer ? 'ft-profile' : 'lt-box lt-boost-box'}" data-m="ttProfile">
    <div class="${row}"><b>加速侠 · 一键适配</b>
      <select data-m="profileMode" aria-label="适配方案或已有扩展">
        <option value="auto">自动识别</option><option value="standard">常规推荐</option><option value="lite">轻量（面板卡顿时）</option><option value="bai">柏宝箱</option>
        <option value="cocktail">鸡尾酒</option><option value="both">柏宝箱 + 鸡尾酒</option>
        <option value="other">其他优化扩展（保守）</option>
      </select>
    </div>
    <div class="lt-sub-status" data-m="profilePreview" style="white-space:pre-line"></div>
    <div class="${row}">
      <button type="button" class="${btn} primary" data-m="recommend">一键应用推荐</button>
      <button type="button" class="${btn}" data-m="undoProfile">恢复推荐前设置</button>
    </div>
    <div class="lt-sub-status" data-m="profileMessage" role="status"></div>
  </div>`;
}

// Keep the v1.4.38 key. Legacy entries own only the previous chat switches.
// Store only changes we make, and never take ownership of a manual FPS backup.
export function ttProfile({ read, store, fps, fakeStream, visual, settings, busy, generating, host, tuning, suite = {} }) {
  const key = "-tt-profile";
  const backup = () => read(key);
  const controls = {
    ...suite.controls,
    fake: [() => fakeStream?.snapshot?.()?.enabled, value => fakeStream.setEnabled(value)],
    visual: [visual.enabled, value => {
      if (!store("-visual", value)) return false;
      if (!value) visual.disable();
      else if (!visual.enable()) { store("-visual", false); return false; }
      return true;
    }],
    extend: [() => read("-extend") === true, value => {
      if (!store("-extend", value)) return false;
      visual.setExtend(value);
      return true;
    }],
  };
  let ids = [], mode = backup()?.mode ?? "auto", message = "", writing = false;
  const views = new Map();
  function detect() {
    try { ids = suite.detect?.().map(o => o.id) ?? []; }
    catch { ids = ["unknown"]; }
  }
  function preview() {
    const s = settings(), tt = host(), prev = backup();
    const requestedMode = prev?.suite && mode === "auto" ? "standard" : mode;
    const r = recommend({ tt, ids, mode:requestedMode, settings:s, canLink:tuning.canLink() });
    const pageSize = r.lite && tt && s.managed === false && !prev?.suite &&
      (s.load === 0 || s.load > 10) && s.load <= 1000 ? s.load : null;
    const additions = r.keys.filter(k => controls[k]?.[0]() === false && !prev?.[k]);
    const lower = r.fps && fps.current() > 10 && !prev?.fps && !fps.saved();
    const active = suite.state?.() || {};
    const conflicts = r.blocked.filter(k => controls[k] ? controls[k][0]() : active[k]);
    const summary = [
      r.title + (prev?.suite ? " · 已有推荐备份" : prev ? " · 可补齐旧版推荐" : " · 可手选补充漏检的扩展"),
      prev?.suite && "推荐记录 · " + [names(Object.keys(controls).filter(k => prev[k] === true)), prev.fps && "10 FPS",prev.pageSize != null && "分页 10 条"].filter(Boolean).join("、"),
      !prev?.suite && ("将开启 · " + ([names(additions),lower && "限至 10 FPS",pageSize != null && "分页 10 条"].filter(Boolean).join("、") || "无需新增")),
      r.lite && "不新增面板优化、缓存、假流式或减效。已手动开启的选项保持原样。",
      !r.lite && r.blocked.length && "避开 · " + names(r.blocked),
      conflicts.length && (r.lite ? "仍已开启 · " : "这些重叠项已手动开启，请核对 · ") + names(conflicts),
      tt && (s.managed === true ? "TT 原生聊天 DOM 虚拟化已接管" :
        s.managed === false ? "TT 虚拟化已关 · 普通分页 " + limit(s.load) + " · 加速侠不接管 TT 聊天接口" :
        "TT 原生虚拟化状态未知，请核对 TT 设置。"),
      tt && prev?.suite && ("当前 · 假流式 " + yes(controls.fake[0]()) + " · 加载 " + limit(s.load) +
        " · " + (s.fps ?? "未知") + " FPS · 助手深度 " + limit(s.depth)),
      tt && !r.lite && prev?.suite && s.helper === true && (s.streaming !== false || s.depth === 0 || s.depth > 2 || s.ignoreHidden !== true) &&
        "助手设置仍需核对。可在性能优化 → 聊天显示补齐联动设置。",
      tt && !r.lite && s.helper !== false && s.streaming && !tuning.canLink() && "助手允许流式，跳过假流式。请先关闭助手流式再启用假流式。",
      prev?.suite && !r.lite && tt && "如面板卡顿，可先恢复推荐前设置，再选轻量。",
      !prev?.suite && (additions.includes("fake") ? "开启假流式会联动酒馆加载条数和助手渲染设置，可恢复。" : "保留已开项。"),
    ].filter(Boolean).join("\n");
    return { prev, additions, lower, summary, title:r.title, lite:r.lite, pageSize };
  }
  function refresh(scan = false) {
    if (!views.size || writing) return;
    if (scan) detect();
    const { prev, summary } = preview();
    for (const el of views.values()) {
      el("profileMode").value = mode;
      el("profileMode").disabled = Boolean(prev?.suite);
      if (el("profilePreview").textContent !== summary) el("profilePreview").textContent = summary;
      el("recommend").disabled = Boolean(busy() || prev?.suite);
      el("recommend").textContent = prev?.suite ? "已应用推荐" : prev ? "补齐全局推荐" : "一键应用推荐";
      el("undoProfile").disabled = Boolean(busy() || !prev);
      if (el("profileMessage").textContent !== message) el("profileMessage").textContent = message;
    }
  }
  function change(undo) {
    if (busy() || generating() || suite.busy?.()) return "请等测试或生成结束后再操作。";
    detect();
    const { prev, additions, lower, title, lite, pageSize } = preview();
    if (undo && !prev) return "没有可恢复的推荐设置。";
    if (!undo && prev?.suite) return "切换方案前可先恢复。";
    if (!undo && !additions.length && !lower && pageSize == null) return "无需新增，已保留原设置。";
    const plan = { ...prev };
    if (!undo) {
      plan.suite = true;
      plan.mode = lite ? "lite" : mode;
      if (pageSize != null) plan.pageSize = pageSize;
      for (const k of additions) plan[k] = true;
      if (lower) plan.fps = fps.current();
      if (!store(key, plan)) return "无法备份，未修改设置。";
    }
    const done = [], failed = [], notes = [];
    for (const k of undo ? Object.keys(controls).reverse() : additions) {
      if (plan[k] !== true) continue;
      const [get, set] = controls[k];
      try {
        if (get() === !undo) { delete plan[k]; continue; }
        if ((k === "extend" && !undo && !visual.enabled()) || set(!undo) === false || get() !== !undo)
          throw Error("not applied");
        done.push(k);
        if (undo) delete plan[k];
      } catch {
        failed.push(k);
        if (!undo && get() === false) delete plan[k];
      }
    }
    if (plan.pageSize != null) {
      const before = undo ? 10 : plan.pageSize;
      const after = undo ? plan.pageSize : 10;
      const current = settings().load;
      if (current != null && current !== before) {
        delete plan.pageSize;
        notes.push("保留手动调整的加载条数");
      } else if (current === before && tuning.changePageSize(after,before)) {
        notes.push("酒馆加载 " + limit(after) + "，下次打开聊天生效");
        if (undo) delete plan.pageSize;
      } else {
        if (!undo && settings().load === before) delete plan.pageSize;
        notes.push("加载条数未确认，请核对酒馆设置");
      }
    }
    if (undo ? plan.fps : lower) {
      const saved = fps.saved();
      if (undo && (fps.current() !== 10 || saved?.applied !== 10 || saved.original !== plan.fps)) {
        notes.push("帧率已变动，保留当前值");
        delete plan.fps;
      } else {
        notes.push(fps.change(undo ? "restore" : 10));
        if (undo ? fps.current() === plan.fps : fps.current() !== 10) delete plan.fps;
      }
    }
    if ((!undo && done.includes("fake")) || (undo && prev.fake && !plan.fake)) {
      tuning.change(undo, true);
      notes.push(tuning.message());
      if (!undo && settings().streaming && settings().helper !== false) {
        if (controls.fake[1](false) !== false) delete plan.fake;
        done.splice(done.indexOf("fake"),1);
        failed.push("fake");
      }
    }
    const pending = plan.pageSize != null || Boolean(plan.fps) || Object.keys(controls).some(k => plan[k] === true);
    if (!store(key, pending ? plan : null)) notes.push("备份状态更新失败");
    else if (!undo && pending) mode = plan.mode;
    if (done.length) notes.unshift((undo ? "已恢复" : title + " 已开启") + " · " + names(done));
    if (failed.length) notes.push("未成功 · " + names(failed));
    return notes.join(" · ") || "已保留手动调整的设置。";
  }
  function bind(root, place, onChange) {
    const el = k => root.querySelector('[data-m="' + k + '"]');
    if (!views.has(place)) root.addEventListener?.("change", event => {
      if (event.target?.type === "checkbox") refresh();
    });
    views.set(place, el);
    el("profileMode").onchange = () => {
      mode = el("profileMode").value;
      message = "";
      refresh(true);
    };
    for (const [k, undo] of [["recommend",false],["undoProfile",true]]) {
      el(k).onclick = () => {
        if (writing) return;
        writing = true;
        try { message = change(undo); }
        finally { writing = false; }
        refresh();
        onChange();
      };
    }
    refresh(true);
  }
  return { bind, refresh, destroy: () => views.clear() };
}
