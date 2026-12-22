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
  const r = ctx?.extensionSettings?.tavern_helper?.render;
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
      s.managed === false ? "当前关闭，请在 TT 开启后重载" : "未确认，请检查 TT 设置") : "",
    "酒馆加载 " + limit(s.load) + " · " + (s.fps ?? "未知") + " FPS" + (s.managed ? " · 当前由 TT 管理挂载" : ""),
    "助手渲染 " + yes(s.helper) + " · 深度 " + limit(s.depth) + " · 忽略隐藏 " + yes(s.ignoreHidden) +
    " · 代码折叠 " + (collapse[s.collapse] || "未知") + " · Blob " + yes(s.blob) +
    " · 跳过前端高亮 " + yes(s.skipHighlight) + " · 允许流式 " + yes(s.streaming),
    s.helper !== false && s.streaming ? "请先关闭酒馆助手「允许流式渲染」，保留模型流式传输。" : "",
  ].filter(Boolean).join("\n");
}

// Save exactly the options we turn on. Do not acquire ownership of an existing
// manual FPS backup or overwrite settings a player changed after applying.
export function ttProfile({ read, store, fps, fakeStream, visual, settings, busy }) {
  const key = "-tt-profile";
  const backup = () => read(key);
  const controls = {
    fake: [() => fakeStream?.snapshot()?.enabled, value => fakeStream.setEnabled(value)],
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
  const labels = { fake: "假流式", visual: "减效", extend: "延长减效" };
  function change(undo) {
    if (busy()) return "请等测试或生成结束后再操作。";
    const prev = backup(), s = settings();
    if (undo && !prev) return "没有可恢复的推荐设置。";
    if (!undo && prev) return "已应用过推荐，可先恢复再应用。";
    if (!undo && s.helper !== false && s.streaming)
      return "请先关闭酒馆助手「允许流式渲染」再应用。当前设置未改动。";
    const plan = undo ? { ...prev } : {};
    if (!undo) {
      for (const [k, [get]] of Object.entries(controls)) if (get() === false) plan[k] = true;
      if (fps.current() > 10 && !fps.saved()) plan.fps = fps.current();
    }
    const notes = [];
    if (!undo && fps.current() > 10 && !plan.fps) notes.push("保留已有帧率备份，请单独调整帧率");
    if (!Object.keys(plan).length) return notes.join("。") || "当前无需调整，请核对下方宿主设置。";
    if (!undo && !store(key, plan)) return "无法备份，未修改设置。";
    for (const [k, [get, set]] of Object.entries(controls)) {
      if (!plan[k]) continue;
      if (get() === !undo) { delete plan[k]; continue; }
      if ((k === "extend" && !undo && !visual.enabled()) || set(!undo) === false || get() !== !undo) {
        notes.push(labels[k] + "未成功");
        if (!undo) delete plan[k];
      } else {
        notes.push(labels[k] + (undo ? "已恢复" : "已开启"));
        if (undo) delete plan[k];
      }
    }
    if (plan.fps) {
      const saved = fps.saved();
      if (undo && (fps.current() !== 10 || saved?.applied !== 10 || saved.original !== plan.fps)) {
        notes.push("帧率已变动，保留当前值");
        delete plan.fps;
      } else {
        notes.push(fps.change(undo ? "restore" : 10));
        if (undo ? fps.current() === plan.fps : fps.current() !== 10) delete plan.fps;
      }
    }
    if (!store(key, Object.keys(plan).length ? plan : null)) notes.push("备份状态更新失败");
    return notes.join(" · ") || "已保留手动调整的设置。";
  }
  return { backup, change };
}
