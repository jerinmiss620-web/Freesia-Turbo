// The helper stores a cloned settings object in extensionSettings. Updating
// that clone alone never notifies its renderer. Use only the known live store.
const defaults = {
  allow_streaming: false, depth: 2, depth_ignore_hidden: true,
  collapse_code_block: "frontend_only", use_blob_url: false, optimize_hljs: true,
};
const valid = (k,v) => k === "depth" ? Number.isSafeInteger(v) && v >= 0 :
  k === "collapse_code_block" ? ["none","frontend_only","all"].includes(v) : typeof v === "boolean";
const safe = (fn, fallback = null) => { try { return fn() ?? fallback; } catch { return fallback; } };

function helperStore(win) {
  return safe(() => {
    const app = win.document.getElementById("tavern_helper")?.__vue_app__;
    const store = app?.config?.globalProperties?.$pinia?._s?.get("global_settings");
    if (store?.$id === "global_settings" && typeof store.$patch === "function" &&
        typeof store.settings?.render?.enabled === "boolean") return store;
  });
}
export const liveRender = win => helperStore(win)?.settings.render;

export function createStreamTuning({ win, context, fps, read, store, settings, tt, refresh }) {
  const key = "-stream-tuning";
  const saved = () => read(key) || {};
  let message = "", observer, stopped = false, revision = 0;
  const doc = win.document;
  const element = id => doc.getElementById(id);
  const canLink = () => typeof liveRender(win)?.allow_streaming === "boolean";
  function syncLoad() {
    const el = element("chat_truncation");
    if (!el) return;
    observer?.disconnect();
    observer = null;
    const value = context()?.powerUserSettings?.chat_truncation;
    if (!Number.isInteger(value) || el.disabled) return;
    el.value = String(value);
    const counter = element("chat_truncation_counter");
    if (counter) counter.value = el.value;
  }
  function writeLoad(value, before) {
    const ctx = context(), prefs = ctx?.powerUserSettings;
    if (prefs?.chat_truncation !== before || !Number.isInteger(value) || value < 0 || value > 1000) return false;
    const el = element("chat_truncation");
    if (el) {
      if (el.disabled || Number(el.value) !== before || value > Number(el.max || 1000) ||
          value < Number(el.min || 0) || (value - Number(el.min || 0)) % Number(el.step || 1)) return false;
      el.value = String(value);
      el.dispatchEvent(new win.Event("input", { bubbles:true }));
      syncLoad();
    } else {
      if (!tt() || element("user-settings-block-content") || typeof ctx.saveSettingsDebounced !== "function") return false;
      prefs.chat_truncation = value;
      try { ctx.saveSettingsDebounced(); }
      catch { prefs.chat_truncation = before; return false; }
      const host = element("user-settings-block");
      if (host && !observer && win.MutationObserver) {
        observer = new win.MutationObserver(syncLoad);
        observer.observe(host, {childList:true,subtree:true});
      }
    }
    return prefs.chat_truncation === value;
  }
  function change(undo = false, profile = false) {
    const id = ++revision;
    const original = saved(), plan = { ...original }, s = settings();
    const helper = helperStore(win), r = helper?.settings.render;
    const notes = [], pending = {};
    const record = (k, before, after) => {
      if (undo) {
        const entry = original[k];
        if (!entry || (profile && !entry.profile)) return;
        if (before == null) { notes.push("有设置暂不可读，可稍后恢复"); return; }
        if (before !== entry.after) { delete plan[k]; notes.push("保留手动改动"); return; }
        if (k === "allow_streaming" && entry.before && s.managed) {
          notes.push("TT 托管不支持助手流式，保持关闭");
          delete plan[k];
          return;
        }
        pending[k] = entry.before;
      } else if (original[k] && original[k].after !== before) {
        notes.push("保留手动改动");
      } else if (before !== after && before != null && !original[k]) {
        plan[k] = {before, after, profile};
        pending[k] = after;
      }
    };
    if (!profile && (undo || (s.fps > 10 && !fps.saved()))) record("fps", s.fps, 10);
    if (undo || s.load === 0 || s.load > 10) record("load", s.load, 10);
    if (!undo && s.load == null) notes.push("未读到酒馆加载条数");
    if (!undo && s.fps == null) notes.push("未读到预览帧率");
    if (!undo && r?.enabled && Object.keys(defaults).some(k=>!valid(k,r[k])))
      notes.push("助手部分选项不可用，已跳过");
    if (!undo && s.fps > 10 && !profile && fps.saved()) notes.push("保留已有帧率备份");
    if (undo || r?.enabled) {
      for (const [k,v] of Object.entries(defaults)) {
        if (!undo && (!valid(k,r[k]) || (k === "depth" && r.depth === 1))) continue;
        record(k, r?.[k], v);
      }
    }
    if (!undo && !r && s.helper !== false) notes.push("未连接助手实时设置，请核对助手");
    if (!undo && r && !r.enabled) notes.push("助手渲染器保持关闭");
    if (!undo && Object.keys(pending).length && !store(key,plan)) {
      message = "联动备份失败，未改设置。";
      return false;
    }
    const check = (k, ok, label) => {
      if (ok) { if (undo) delete plan[k]; }
      else {
        if (!undo) delete plan[k];
        notes.push(label + "未确认");
      }
    };
    if ("fps" in pending) {
      const old = fps.saved();
      if (undo && (old?.applied !== 10 || old.original !== pending.fps)) {
        delete plan.fps;
        notes.push("保留当前帧率");
      } else {
        fps.change(undo ? "restore" : 10);
        check("fps",fps.current() === pending.fps,"帧率");
      }
    }
    if ("load" in pending) check("load",safe(()=>writeLoad(pending.load,s.load),false),"加载条数");
    const keys = Object.keys(defaults).filter(k => Object.hasOwn(pending,k) && valid(k,pending[k]));
    if (keys.length) {
      safe(() => helper.$patch(state => {
        for (const k of keys) state.settings.render[k] = pending[k];
      }));
      for (const k of keys) check(k,r[k] === pending[k],"助手设置");
    }
    if ((undo || Object.keys(pending).length) && !store(key,Object.keys(plan).length ? plan : null))
      notes.push("备份状态更新失败");
    const actual = settings();
    message = (undo ? "恢复后" : "联动后") + " · 加载 " + (actual.load ?? "?") +
      " · " + (actual.fps ?? "?") + " FPS · 助手深度 " + (actual.depth ?? "?") +
      (notes.length ? " · " + [...new Set(notes)].join("、") : "");
    // Pinia's deep watcher publishes a copy on the next Vue tick. Distinguish
    // a live update from a host snapshot that has yet to catch up.
    if (keys.length) queueMicrotask(() => {
      if (id !== revision || stopped) return;
      const copy = context()?.extensionSettings?.tavern_helper?.render;
      if (keys.some(k=>copy?.[k] !== pending[k])) message += " · 助手保存未确认，请重新核对";
      refresh();
    });
    return true;
  }
  return { change, canLink,
    changePageSize:(value,before)=>safe(()=>writeLoad(value,before),false),
    message:()=>message, hasBackup:()=>Boolean(read(key)),
    report:()=>({liveHelper:Boolean(helperStore(win)), backup:Boolean(read(key)), status:message}),
    destroy(){ stopped=true; observer?.disconnect(); } };
}
