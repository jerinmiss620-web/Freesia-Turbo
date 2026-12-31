import { historyMarkup, syncHistoryFields, bindHistoryFields } from "./hidden-floors.js";
import { startTailProbe, tailReport } from "./tail-probe.js";
import { createStreamTuning } from "./stream-tuning.js";
import { renderSettings, describeSettings, ttProfile, profileMarkup } from "./tt-profile.js";
import { observeStorage, unavailableWrites } from "./mobile-storage.js";
import { mobileTimeline } from "./mobile-timeline.js";
import { trackHelperOwners, localOwnerLabel } from "./mobile-owner.js";

// Keep changes to native settings explicit. A temporary write to power_user can
// leak into an unrelated settings snapshot while the request is in flight.
// Preserve stable visual settings and diagnostic history. Host changes and
// suite switches span both channels, so their original backups must also.
const KEY = "freesia-turbo-01-mobile-stable-v1";
const shared = "freesia-turbo-01-mobile-v1";
const prefKey = key => (key === "-stream-tuning" || key === "-tt-profile" ? shared : KEY) + key;
const phases = { read: "滑动", wait: "等待首块", stream: "流式", tail: "收尾" };
const caps = [15, 10, 5];
export const isTT = win => Boolean(win.__TAURITAVERN__ || win.__TAURITAVERN_HOST__);
const tryRead = (fn, fallback = null) => {
  try { return fn() ?? fallback; } catch { return fallback; }
};

export function managedChat(win) {
  return tryRead(() => win.__TAURITAVERN__?.api?.chatSurface?.isManagedOwnershipRequired?.()) === true ||
    win.document?.getElementById?.("chat")?.getAttribute?.("data-tt-chat-surface") === "bounded";
}

export function helperStreaming(ctx, managed) {
  const render = ctx?.extensionSettings?.tavern_helper?.render;
  return !managed && render?.enabled !== false && render?.allow_streaming === true;
}

// Counts describe observable DOM operations. Moving a previously seen frame,
// assigning its URL, and loading a document are three different events.
export function frameTracker(chat, stats, elapsed, timeline) {
  const seen = new WeakSet();
  const loaded = new WeakSet();
  for (const el of chat.getElementsByTagName("iframe")) seen.add(el);
  const add = el => {
    const p = stats();
    if (seen.has(el)) { p.iframeMoves++; timeline?.dirty(); }
    else { seen.add(el); p.iframeRebuilds++; timeline?.add(el); }
  };
  const load = e => {
    if (e.target?.tagName !== "IFRAME") return;
    const p = stats();
    if (!p) return;
    p.iframeLoads++;
    if (p.first2s && elapsed() <= 2000) p.first2s.iframeLoads++;
    timeline?.load(e.target);
    if (elapsed && p.firstIframeLoadAtMs == null) p.firstIframeLoadAtMs = elapsed();
    if (loaded.has(e.target)) p.repeatLoads++;
    loaded.add(e.target);
  };
  chat.addEventListener("load", load, true);
  return {
    record(m) {
      const p = stats();
      if (!p) return;
      if (m.type === "attributes") {
        if (m.target.tagName === "IFRAME") p.iframeWrites++;
        return;
      }
      if (timeline && m.removedNodes?.length) {
        for (const n of m.removedNodes) if (n.tagName === "IFRAME" || n.childElementCount) {
          timeline.dirty();
          break;
        }
      }
      for (const n of m.addedNodes) {
        if (n.tagName === "IFRAME") add(n);
        else if (n.childElementCount) for (const el of n.getElementsByTagName("iframe")) add(el);
      }
    },
    destroy() { chat.removeEventListener("load", load, true); },
  };
}
export const frameOptions = { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "srcdoc"] };
export function frameStats() {
  return { iframeRebuilds: 0, iframeMoves: 0, iframeWrites: 0, iframeLoads: 0, repeatLoads: 0 };
}

function fpsOf(ctx) {
  const n = Number(ctx?.powerUserSettings?.streaming_fps);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function nativeFps(win, context) {
  const slider = () => win.document.getElementById("streaming_fps");
  const key = shared + "-fps";
  const saved = () => tryRead(() => JSON.parse(win.localStorage.getItem(key)));
  const valid = (n, el) => Number.isInteger(n) && n >= Number(el.min || 5) &&
    n <= Number(el.max || 100) && (n - Number(el.min || 5)) % Number(el.step || 1) === 0;
  const current = () => fpsOf(context());
  let sync;
  function disconnect() {
    sync?.disconnect();
    sync = null;
  }
  // TT parks #user-settings-block-content outside the document when closed.
  // Refresh only the two displayed values when it returns. Never open a drawer
  // or send another input event that could overwrite a more recent setting.
  function syncOnReturn() {
    const host = win.document.getElementById("user-settings-block");
    if (!host || sync || !win.MutationObserver) return;
    sync = new win.MutationObserver(() => {
      const el = slider();
      if (!el) return;
      disconnect();
      const n = current();
      if (el.disabled || !valid(n, el)) return;
      el.value = String(n);
      const counter = win.document.getElementById("streaming_fps_counter");
      if (counter) counter.value = String(n);
    });
    sync.observe(host, { childList: true, subtree: true });
  }
  function change(target) {
    const ctx = context(), el = slider(), before = fpsOf(ctx), backup = saved();
    const restore = target === "restore";
    if (ctx?.streamingProcessor || win.document.body?.dataset?.generating === "true")
      return "请等生成结束后再调整。";
    if (!el && (!isTT(win) || win.document.getElementById("user-settings-block-content")))
      return "未找到原生流式帧率滑杆，请在用户设置中检查。";
    if (!el && typeof ctx?.saveSettingsDebounced !== "function")
      return "TT 设置面板已收起，保存接口不可用。请在用户设置中调整流式帧率。";
    const range = el || { min: 5, max: 100, step: 5 };
    if (!valid(before, range)) return "读取原生流式帧率失败或数值超出范围。";
    if (el?.disabled) return "酒馆已禁用帧率滑杆，未改动。";
    if (el && Number(el.value) !== before)
      return "原生滑杆为 " + el.value + "，设置为 " + before + " FPS，请检查其他限帧扩展。";
    if (restore && (!backup || before !== backup.applied)) return "帧率已被改动，保留当前设置。";
    const next = restore ? backup.original : Number(target);
    if (!valid(next, range) || (!restore && !caps.includes(next))) return "当前酒馆不支持此档位。";
    if (!restore && next >= before) return "当前帧率已等于或低于此档，保持不变。";
    const original = backup?.applied === before && valid(backup.original, range) ? backup.original : before;
    if (!restore && !tryRead(() => {
      win.localStorage.setItem(key, JSON.stringify({ original, applied: next }));
      return true;
    })) return "无法记录原值，未改帧率。";
    const applied = tryRead(() => {
      if (el) {
        el.value = String(next);
        el.dispatchEvent(new win.Event("input", { bubbles: true }));
      } else {
        // Same preference and save request as TT 2.5.1's native input handler.
        ctx.powerUserSettings.streaming_fps = next;
        if (current() !== next) return false;
        ctx.saveSettingsDebounced();
      }
      return current() === next;
    }, false);
    if (!applied) {
      if (el) el.value = String(current() ?? before);
      else if (ctx.powerUserSettings.streaming_fps === next)
        tryRead(() => { ctx.powerUserSettings.streaming_fps = before; });
      if (!restore) tryRead(() => backup ? win.localStorage.setItem(key, JSON.stringify(backup)) : win.localStorage.removeItem(key));
      return "应用 " + next + " FPS 失败，回读 " + (current() ?? "未知") + " FPS，请检查原生设置。";
    }
    if (!el) tryRead(syncOnReturn);
    if (restore) tryRead(() => win.localStorage.removeItem(key));
    return (restore ? "已恢复 " : "已应用 ") + next + " FPS，下次生成生效。";
  }
  return { current, saved, change, destroy: disconnect };
}

// Bounded, read-only samples. Never read src, srcdoc, text, pixels or URLs.
export function sampleCard(win, chat) {
  const out = { frames: 0, inaccessible: 0, images: 0, maxImagePixels: 0, canvases: 0,
    maxCanvasPixels: 0, runningAnimations: 0, hostAnimations: 0, iframeAnimations: 0, limited: false, runtime: null };
  const frames = chat.getElementsByTagName("iframe");
  out.frames = frames.length;
  const roots = [chat];
  for (let i = 0; i < Math.min(frames.length, 6); i++) {
    const doc = tryRead(() => frames[i].contentDocument);
    if (doc) roots.push(doc);
    else out.inaccessible++;
  }
  if (frames.length > 6) out.limited = true;
  for (const root of roots) {
    for (const tag of ["img", "canvas"]) {
      const els = root.getElementsByTagName(tag);
      const img = tag === "img", key = img ? "maxImagePixels" : "maxCanvasPixels";
      out[img ? "images" : "canvases"] += els.length;
      if (els.length > 40) out.limited = true;
      for (let i = 0; i < Math.min(40, els.length); i++) {
        const el = els[i];
        const area = img ? el.naturalWidth * el.naturalHeight : el.width * el.height;
        if (Number.isFinite(area)) out[key] = Math.max(out[key], area);
      }
    }
    const animations = tryRead(() => root === chat ? root.getAnimations({ subtree: true }) : root.getAnimations());
    if (animations) {
      for (const animation of animations) {
        if (animation.playState !== "running") continue;
        out.runningAnimations++;
        if (root === chat) out.hostAnimations++;
        else out.iframeAnimations++;
      }
    } else out.animationsUnavailable = true;
  }
  const snap = tryRead(() => win.__TAURITAVERN_EMBEDDED_RUNTIME__?.getPerfSnapshot?.());
  if (snap) {
    out.runtime = {};
    for (const k of ["active", "activeIframes", "parked", "hydrate", "dehydrate", "budgetDeny"]) {
      const n = snap[k] ?? snap.counters?.[k];
      if (Number.isFinite(n)) out.runtime[k] = n;
    }
  }
  return out;
}

export function suggestCap(history) {
  const last = history.find(h => h.reason === "complete" && h.parts.stream?.tokens && !h.background);
  if (!last) return 10;
  const s = last.parts.stream;
  return s.maxGap >= 500 || s.repeatLoads >= 5 ? 5 : s.maxGap >= 150 || s.repeatLoads ? 10 : 15;
}

export const mobileFoldMarkup = `
<div class="lt-box lt-boost-box lt-mobile-fold">
  ${historyMarkup}
</div>`;

export const mobileBoostCoreMarkup = `
${profileMarkup()}
<div class="lt-box lt-boost-box lt-mobile">
  <div class="lt-row"><b>聊天显示 · ST / TT</b><span class="lt-badge-pill" data-m="fps"></span></div>
  <div class="lt-sub-status" data-m="config" style="white-space:pre-line"></div>
  <div class="lt-sub-status">重卡起点 · 模型流式开，助手深度 2、忽略隐藏开、折叠仅前端、Blob 关、跳过前端高亮开、允许流式关。普通分页加载 10 条。</div>
  <div class="lt-sub-section">
    <label class="lt-switch-label"><input type="checkbox" data-m="fake">🌊 假流式显示 · 减少流式期间反复重绘</label>
    <div class="lt-sub-status" data-m="fakeStatus"></div>
    <div class="lt-sub-status">开启时联动加载 10 条、10 FPS、助手深度 2，保留更低值。忽略隐藏、仅折叠前端、跳过高亮，关闭助手流式与 Blob。关掉假流式可保留设置做对照。</div>
    <div class="lt-row"><button type="button" class="lt-btn" data-m="tune">补齐联动设置</button>
      <button type="button" class="lt-btn" data-m="undoTune">恢复联动前设置</button></div>
    <div class="lt-sub-status" role="status" data-m="tuneStatus"></div>
  </div>
  <div class="lt-sub-section">
    <div class="lt-row">
      <select data-m="target" aria-label="流式传输帧速率">
        <option value="auto">根据上次测试建议</option>
        <option value="15">轻度 · 15 FPS</option><option value="10" selected>稳定 · 10 FPS</option><option value="5">保守 · 5 FPS</option>
      </select>
      <button type="button" class="lt-btn" data-m="apply">应用并保存</button>
      <button type="button" class="lt-btn" data-m="restore">恢复原值</button>
    </div>
    <div class="lt-sub-status">会更改酒馆原生流式帧率，测试后请恢复。不会提高已有的低帧率。其他限帧扩展请先关闭。</div>
  </div>
  <div class="lt-sub-section">
    <label class="lt-switch-label"><input type="checkbox" data-m="visual">滑动和流式期间减少动效（保留主题毛玻璃）</label>
    <label class="lt-switch-label"><input type="checkbox" data-m="extend">回复结束后再减效 2 秒（仅聊天外层）</label>
    <div class="lt-sub-status" data-m="applyMessage"></div>
  </div>
</div>`;

export const mobileBoostMarkup = `${mobileBoostCoreMarkup}\n${mobileFoldMarkup}`;

export const mobileMarkup = `
<div class="lt-box lt-mobile-tests">
  <div class="lt-row"><b>流式与滑动对照</b><span class="lt-sub-status" data-m="modes"></span></div>
  <div class="lt-sub-status" data-m="attempt" role="status"></div>
  <div class="lt-sub-status" data-m="shield"></div>
  <div class="lt-row">
    <button type="button" class="lt-btn primary" data-m="trace">联动设置并排查收尾</button>
    <button type="button" class="lt-btn" data-m="lastTrace">免生成自检并复制</button>
  </div>
  <div class="lt-sub-status" data-m="receipt" role="status"></div>
  <textarea data-m="output" aria-label="本次导出原文，长按可手动复制" rows="4" readonly hidden></textarea>
  <div class="lt-sub-status">自检不会请求模型或修改设置。联动排查会开启假流式并适配酒馆加载、帧率和助手渲染。手动发一条消息，回复结束再等 5 秒。仅测试当前配置请选「测下一次生成」。</div>
  <label class="lt-switch-label" data-m="ownerLine"><input type="checkbox" data-m="owner">本次定位酒馆助手子脚本（含详细追踪，打开角色前勾选）</label>
  <div class="lt-sub-status" data-m="ownerStatus"></div>
  <label class="lt-switch-label" data-m="ttHint"><input type="checkbox" data-m="detail">本次详细追踪 TT 刷新（ChatSurface）与监听器，可能影响计时</label>
  <div class="lt-sub-status" data-m="detailHint">详细追踪会临时观察 iframe 创建、监听器和收尾 5 秒的 TT 刷新完成日志，不保存日志原文。日常使用无需勾选。</div>
  <label class="lt-switch-label"><input type="checkbox" data-m="storage">本次测试统计存储读写（含已有写入包装，可能影响计时）</label>
  <div class="lt-sub-status" data-m="coverage"></div>
  <label class="lt-switch-label"><input type="checkbox" data-m="series">跟测接下来的 3 次生成（每次最多等待 15 分钟，不会自动发送）</label>
  <div class="lt-row">
    <button type="button" class="lt-btn" data-m="read">测滑动 20 秒</button>
    <button type="button" class="lt-btn primary" data-m="stream">测下一次生成</button>
    <button type="button" class="lt-btn" data-m="stop">停止测试</button>
  </div>
  <div class="lt-sub-status" data-m="how">在「性能优化」只改一项，同一聊天各测一轮。假流式选「测下一次生成」，保持原生流式开启。TLE 渐隐侠开关、助手深度 2 和 1 或折叠开关选「测滑动 20 秒」，两次滑过同一段历史。</div>
  <div class="lt-sub-status" data-m="readComparison" style="white-space:pre-line"></div>
  <div class="lt-sub-status" data-m="comparison" style="white-space:pre-line"></div>
  <div class="lt-sub-status" data-m="tip" role="status"></div>
  <div class="lt-sub-status" data-m="recent" style="white-space:pre-line"></div>
  <div class="lt-row"><button type="button" class="lt-btn" data-m="copy">复制本版对照记录</button>
    <button type="button" class="lt-btn" data-m="clear">清空记录</button></div>

</div>`;

function visualGuard(win, context) {
  const doc = win.document;
  let style, scrolling, watchdog, abort, hold, visualChat, active = false, extend = false;
  const marker = "ft-visual-guard-active";
  const unbind = [];
  const on = () => {
    const chat = doc.getElementById("chat");
    if (chat === visualChat) return;
    visualChat?.classList?.remove(marker);
    visualChat = chat;
    if (visualChat && !visualChat.classList?.contains(marker)) visualChat.classList?.add(marker);
  };
  const reset = () => {
    win.clearTimeout(scrolling);
    win.clearTimeout(watchdog);
    win.clearTimeout(hold);
    hold = null;
    active = false;
    visualChat?.classList?.remove(marker);
    visualChat = null;
  };
  function disable() {
    reset();
    abort?.abort();
    while (unbind.length) unbind.pop()();
    style?.remove();
    style = null;
  }
  function enable() {
    disable();
    const ctx = context(), es = ctx?.eventSource;
    if (!es?.on) return false;
    style = doc.createElement("style");
    // Only host message surfaces. Do not change iframe contents or script timers.
    style.textContent = `
      #chat.ft-visual-guard-active > .mes, #chat.ft-visual-guard-active > .mes .mes_block, #chat.ft-visual-guard-active > .mes .mes_text {
        transition: none !important;
      }
      #chat.ft-visual-guard-active > .mes:not(.last_mes), #chat.ft-visual-guard-active > .mes .mes_text, #chat.ft-visual-guard-active > .mes .avatar {
        animation-play-state: paused !important;
      }`;
    // Install once while opted in; only the chat-local marker changes at scroll boundaries.
    doc.head.appendChild(style);
    abort = new win.AbortController();
    const signal = abort.signal;
    doc.addEventListener("scroll", e => {
      if (active || !e.target?.closest?.("#chat")) return;
      on();
      win.clearTimeout(scrolling);
      scrolling = win.setTimeout(() => { if (!active) reset(); }, 280);
    }, { capture: true, passive: true, signal });
    win.addEventListener("pagehide", reset, { signal });
    const begin = () => {
      if (hold != null) {
        win.clearTimeout(hold);
        hold = null;
        active = false;
      }
      if (active) { on(); return; }
      win.clearTimeout(watchdog);
      active = true;
      on();
      watchdog = win.setTimeout(reset, 600000);
    };
    const end = () => {
      if (!active || !extend) return reset();
      if (hold == null) hold = win.setTimeout(reset, 2000);
    };
    unbind.push(listen(ctx, "STREAM_TOKEN_RECEIVED", begin), listen(ctx, "GENERATION_ENDED", end),
      listen(ctx, "GENERATION_STOPPED", reset), listen(ctx, "CHAT_CHANGED", reset));
    return true;
  }
  return { enable, disable, enabled: () => Boolean(style), extended: () => Boolean(style && extend),
    setExtend(value) { extend = value; if (!value && hold != null) reset(); } };
}

function eventKey(ctx, name) {
  return (ctx.event_types || ctx.eventTypes)?.[name] || (name === "CHAT_CHANGED" ? "chat_id_changed" : name.toLowerCase());
}
function listen(ctx, name, fn, method = "on") {
  const es = ctx.eventSource;
  const key = eventKey(ctx, name);
  const off = es[method](key, fn);
  return () => {
    if (typeof off === "function") off();
    else (es.removeListener || es.off)?.call(es, key, fn);
  };
}

function ioSummary(h, stage) {
  if (!h.storage) return "";
  const io = stage?.io;
  const partial = h.storage.skipped.length || h.storage.displaced || !h.storage.local || !h.storage.session;
  const missing = ["setItem", "put", "add"].filter(k => !h.storage.methods.includes(k));
  const suffix = (missing.length ? " · 写入未覆盖 " + missing.join("/") : "") +
    (h.storage.chained?.length ? " · 已跟踪现有写入包装" : "") + (partial ? " · 部分接口不可测" : "");
  if (!io) return "未观察到存储调用" + suffix;
  const { local, session, idb, mostWritten: top } = io;
  const growth = top && top.writes > 1 ? " · 累计写入最多项 " + top.writes + " 次（首末 " +
    top.firstChars + " → " + top.lastChars + " 字符）" : "";
  const errors = local.errors + session.errors + idb.errors;
  const count = (n, ...keys) => keys.every(k => h.storage.methods.includes(k)) && !h.storage.displaced
    ? n : n ? "至少 " + n : "未知";
  return "网页存储读 " + count(local.reads + session.reads, "getItem") + "（含事件检查 " + io.traceReads + "）写 " +
    count(local.writes + session.writes, "setItem") +
    (io.blackBoxWrites ? "（含黑匣子心跳 " + io.blackBoxWrites + "）" : "") + " · 数据库读 " + count(idb.reads, "get", "getAll", "openCursor") +
    " 写 " + count(idb.writes, "put", "add") + growth +
    (errors ? " · 同步异常 " + errors + " 次" : "") + suffix;
}

function listenerSummary(tail) {
  const rows = tail?.listeners?.received;
  if (!rows?.length) return "";
  const peak = key => rows.reduce((a,b) => (a[key] ?? -1) >= (b[key] ?? -1) ? a : b);
  const sync = peak("syncMs"), gap = peak("afterReturnMs");
  const matched = [...rows, ...(tail.listeners.rendered || [])].filter(r => r.scriptSlot && localOwnerLabel(r));
  const names = new Map(matched.map(r => [r.scriptSlot, localOwnerLabel(r)]));
  const labels = Array.from(names).slice(0,8).map(([slot,name]) => slot + "「" + name + "」").join(" · ");
  return "消息接收 · 同步最长 #" + sync.index + " " + sync.syncMs + " ms" +
    (gap.afterReturnMs != null ? " · 返回后间隔最长 #" + gap.index + " " + gap.afterReturnMs + " ms" : "") +
    (gap.afterReturnFrames != null ? "（期间 " + gap.afterReturnFrames + " 次帧回调）" : "") +
    (gap.scriptSlot ? " · 脚本 " + gap.scriptSlot :
      gap.origin === "helper" ? " · 酒馆助手，子脚本未定位" : "") +
    (labels ? "\n本机脚本编号 · " + labels : "");
}

// Snapshot bucket lengths at phase boundaries, never per token. Keep the
// same test markers installed throughout so the deltas are comparable.
function listenerCounts(ctx) {
  return tryRead(() => {
    const events = ctx.eventSource.events;
    if (!events || typeof events !== "object") return null;
    const count = key => {
      const bucket = events[eventKey(ctx, key)];
      return Array.isArray(bucket) ? bucket.length : bucket == null ? 0 : null;
    };
    return { chunk: count("STREAM_TOKEN_RECEIVED"), received: count("MESSAGE_RECEIVED"),
      rendered: count("CHARACTER_MESSAGE_RENDERED") };
  });
}

function listenerChanges(counts) {
  if (!counts?.start || !counts.finish) return "";
  const labels = { chunk: "流式", received: "接收", rendered: "渲染" };
  const changes = Object.keys(labels).filter(k => Number.isInteger(counts.start[k]) &&
    Number.isInteger(counts.finish[k]) && counts.start[k] !== counts.finish[k]);
  return changes.length ? "监听器数量变化 · " + changes.map(k => labels[k] + " " +
    counts.start[k] + " → " + counts.finish[k]).join(" · ") : "";
}

function previewSummary(h) {
  const p = h.preview;
  if (!p) return "";
  if (p.mode === "unavailable") return "正文预览未能完整测量，本轮不作假流式对照。";
  const s = h.parts.stream;
  if (!s) return "";
  const st = p.scope === "st-progress";
  return [
    st ? (p.requested ? "ST 假流式开 · 跳过中间进度 " + p.skipped + " 次" :
      "ST 假流式关 · 中间进度 " + p.calls + " 次，累计 " + p.elapsedMs + " ms（含等待）") :
    p.requested ? "假流式开 · 跳过正文 " + p.skipped + " 次 · 跳过思考预览 " + p.reasoningSkipped + " 次" :
      "假流式关 · 正文预览执行 " + p.calls + " 次，累计 " + p.syncMs + " ms，单次最长 " + p.maxMs + " ms",
    "末块前正文变动 " + s.beforeLastChunk + " 批 · 末块起 " + (s.tailBatches - s.beforeLastChunk) +
      " 批 · 收尾 " + (h.parts.tail?.tailBatches ?? "—") + " 批",
  ].join("\n");
}

// Use adjacent samples only. A missing measurement is never a zero.
// Keep chat identity in memory, never attach it to a saved or copied report.
export function previewComparison(history) {
  const [latest, prev] = history.filter(h => h.kind === "stream");
  if (!latest?.preview) return "";
  const hint = "请在同一聊天保持流式开启，只切换「假流式显示」，再测一次。";
  if (!prev?.preview) return hint;
  const pair = [latest, prev];
  if (pair.some(h => h.reason !== "complete" || h.background || !h.parts.stream?.tokens ||
      !h.parts.tail || !["native", "deferred"].includes(h.preview.mode)))
    return "最近两轮有未完整测量或切后台的记录，暂不对比。";
  if (latest.preview.mode === prev.preview.mode) return hint;
  const [off, on] = latest.preview.requested ? [prev, latest] : [latest, prev];
  if (latest.settingsChanged || prev.settingsChanged || JSON.stringify(latest.settings) !== JSON.stringify(prev.settings))
    return "两轮宿主或助手渲染设置不一致，请固定配置再测。";
  if (latest.fadeClass !== prev.fadeClass || latest.fadeChanged || prev.fadeChanged ||
      latest.tt !== prev.tt || latest.preview.scope !== prev.preview.scope ||
      latest.historyMode !== prev.historyMode || latest.foldEnabled !== prev.foldEnabled || latest.foldChanged || prev.foldChanged ||
      latest.previousStreamAt !== prev.at || pair.some(h => h.shieldChanged || h.fps == null ||
      h.activeFpsAtFirstChunk !== h.fps) || off.fps !== on.fps || off.visual !== on.visual ||
      off.extendVisual !== on.extendVisual || off.helperConfigured !== on.helperConfigured ||
      off.shield?.enabled !== on.shield?.enabled || off.shield?.hooked !== on.shield?.hooked ||
      !!off.timeline !== !!on.timeline || !!off.storage !== !!on.storage || !!off.helperTracking !== !!on.helperTracking)
    return "两轮聊天、会话或测试设置不同，暂不对比。" + hint;
  if (!off.preview.calls || !on.preview.skipped || pair.some(h => h.parts.stream.tokens < 2)) return "中间预览样本不足，建议换较长的回复再测。";
  const a = off.parts.stream, b = on.parts.stream;
  const per100 = (n, s) => (100 * n / s.tokens).toFixed(1);
  const gap = h => {
    const { stream, tail } = h.parts;
    if (!stream.frames && !tail.frames && tail.entryGapMs == null) return "—";
    return Math.max(stream.maxGap, tail.entryGapMs || 0, tail.maxGap);
  };
  const end = h => h.parts.tail.lastChunkBeforeEndMs ?? "—";
  const mismatch = (x,y) => Math.max(x,y) > 1.25 * Math.min(x,y);
  const x = off.preview.chars, y = on.preview.chars;
  return [
    "最近两轮 · 假流式关 → 开",
    off.preview.scope === "st-progress" ?
      "ST 中间进度 " + off.preview.calls + " 次，累计 " + off.preview.elapsedMs + " ms（含等待） · 开启后跳过 " + on.preview.skipped + " 次" :
    "原生预览 " + off.preview.calls + " 次，累计 " + off.preview.syncMs + " ms · 开启后跳过 " + on.preview.skipped + " 次",
    "末块前正文变动 " + a.beforeLastChunk + " → " + b.beforeLastChunk + " 批",
    "折合每百块 " + per100(a.beforeLastChunk, a) + " → " + per100(b.beforeLastChunk, b) + " 批",
    "末块起至收尾结束 " + (a.tailBatches - a.beforeLastChunk + off.parts.tail.tailBatches) +
      " → " + (b.tailBatches - b.beforeLastChunk + on.parts.tail.tailBatches) + " 批",
    "末块到生成结束 " + end(off) + " → " + end(on) + " ms",
    "流式至收尾最长帧间隔 " + gap(off) + " → " + gap(on) + " ms",
    "分块 " + a.tokens + " → " + b.tokens + " · 正文长度 " + (x ?? "—") + " → " + (y ?? "—"),
    (mismatch(a.tokens,b.tokens) || !x || !y || mismatch(x,y) || mismatch(a.ms,b.ms))
      ? "两轮长度、分块数或时长差异较大，耗时仅供参考。" : "",
  ].filter(Boolean).join("\n");
}

export function readComparison(history) {
  const [h, prev] = history.filter(x => x.kind === "read");
  if (!h?.floors || !prev?.floors) return "";
  if ([h, prev].some(x => x.reason !== "complete" || x.background || x.foldChanged))
    return "最近两轮有中断、切后台或测试中改动折叠的记录，暂不对比。";
  const styleTest = h.floors.enabled && prev.floors.enabled && h.historyMode !== prev.historyMode;
  const foldTest = styleTest || h.floors.enabled !== prev.floors.enabled;
  const depthTest = h.settings && prev.settings && h.settings.depth != null &&
    prev.settings.depth != null && h.settings.depth !== prev.settings.depth;
  const fadeTest = typeof h.fadeClass === "boolean" && typeof prev.fadeClass === "boolean" && h.fadeClass !== prev.fadeClass;
  if (h.fadeChanged || prev.fadeChanged) return "采样期间渐隐标记发生变化，请先等聊天区稳定。";
  if (!foldTest && !depthTest && !fadeTest) return "未观察到渐隐侠、折叠或助手深度切换。只改其中一项，再测相同路段。";
  if (fadeTest && (foldTest || depthTest || h.totalFloors !== prev.totalFloors ||
      h.shieldChanged || prev.shieldChanged || h.shield?.enabled !== prev.shield?.enabled))
    return "渐隐之外的设置或楼数也有变化，暂不对比。";
  if (h.settingsChanged || prev.settingsChanged || Boolean(h.settings) !== Boolean(prev.settings) ||
      (h.settings && Object.keys(h.settings).some(k => (foldTest || k !== "depth") && h.settings[k] !== prev.settings[k])))
    return "宿主或助手设置同时变化，请一次只测一项。";
  const [off, on] = !foldTest || (styleTest ? h.historyMode === "light" : h.floors.enabled) ? [prev, h] : [h, prev];
  if (h.previousReadAt !== prev.at || h.tt !== prev.tt || h.visual !== prev.visual ||
      [h, prev].some(x => !x.parts.read?.scrolls || !x.parts.read.frames))
    return "滑动对照需在同一聊天保持前台和减效设置一致，两轮都要实际滑动。";
  if (depthTest && !h.settings.helper) return "未确认酒馆助手渲染已启用，无法比较深度。";
  if (foldTest && (!on.foldPeak || (styleTest && !off.foldPeak))) return "未观察到折叠楼层，请滑过包含隐藏消息的历史区域再测。";
  const a = off.parts.read, b = on.parts.read;
  return [fadeTest ? "最近两轮 · TLE 渐隐标记 " + (prev.fadeClass ? "开 → 关" : "关 → 开") :
    styleTest ? "最近两轮 · 仅折叠 → 轻量化" :
    foldTest ? "最近两轮 · 隐藏楼层折叠关 → 开" :
      "最近两轮 · 助手渲染深度 " + prev.settings.depth + " → " + h.settings.depth,
    foldTest ? "最多同时观察到 " + on.foldPeak + " 个折叠楼层" :
      "iframe 新增 " + a.iframeRebuilds + " → " + b.iframeRebuilds + " · 加载 " + a.iframeLoads + " → " + b.iframeLoads,
    "最长帧间隔 " + a.maxGap + " → " + b.maxGap + " ms · ≥250 ms " + a.stalls + " → " + b.stalls + " 次",
    ...(fadeTest ? ["平均回调帧率 " + (a.frames*1000/a.ms).toFixed(1) + " → " + (b.frames*1000/b.ms).toFixed(1) +
      " · ≥50 ms 间隔 " + (a.slowFrames ?? 0) + " → " + (b.slowFrames ?? 0) + " 次"] : []),
    "滚动事件 " + a.scrolls + " → " + b.scrolls + " 次 · 路径和速度不同会影响结果"].join("\n");
}

// Include intervals starting in the first 2 s, even if the next frame arrives
// later. Intervals crossing the generation boundary are reported separately.
function earlyTail(tail) {
  const e = tail?.first2s;
  if (!e) return "";
  const overlaps = [];
  if (e.stalls) for (const [event, rows] of Object.entries(tail.listeners || {})) {
    for (const r of rows) {
      const end = r.atMs + r.syncMs;
      const sync = r.atMs < e.toMs && end > e.fromMs && r.syncMs > 0;
      const after = end < e.toMs && end + r.afterReturnMs > e.fromMs;
      if (sync || after) overlaps.push((event === "received" ? "接收" : "渲染") + "#" +
        r.index + (r.scriptSlot ? " " + r.scriptSlot : "") + (sync ? "同步 " + r.syncMs + "ms" : "返回后"));
    }
  }
  return "收尾前 2 秒" + (tail.ms < 2000 ? "（未满）" : "") +
    (e.frames ? " · 最长 " + e.maxGap + " ms（+" + e.fromMs + "～" + e.toMs + " ms） · ≥250 ms " + e.stalls + " 次" : " · 无完整帧间隔") +
    " · 正文 " + e.tailBatches + " 批 · iframe 新增 " + e.iframeRebuilds + " / 加载 " + e.iframeLoads +
    (tail.firstIframeAddAtMs != null ? " · 首次新增 +" + tail.firstIframeAddAtMs + " ms" : "") +
    (overlaps.length ? "\n与最长停顿重叠（仅时间相关） · " + overlaps.slice(0, 4).join(" · ") : "");
}

function summary(h) {
  const stage = h.parts.stream || h.parts.read || h.parts.wait;
  const result = { complete: "完成", interrupted: "上次未正常收尾，原因未知", stopped: "已停止",
    next: "下一轮开始，收尾提前结束", timeout: "超时", noStream: "未收到流式块", changed: "切换聊天", mixed: "测试中开始生成", exit: "页面离开" };
  const second = stage?.ms > 0 ? stage.ms / 1000 : null;
  const detail = h.parts.stream && second
    ? "末楼正文变动 " + (stage.tailBatches / second).toFixed(1) + " 批/秒" +
      (stage.dispatchSamples ? " · 监听组最长 " + stage.maxDispatchMs + " ms" : "")
    : h.parts.read ? "聊天区滚动事件 " + stage.scrolls + " 次" + (!stage.scrolls ? "（未观察到，可能在卡片内滚动）" : "") : "";
  return [
    (h.kind === "read" ? "滑动" : (h.fps ?? "?") + " FPS") + (h.visual ? " · 减效开" : " · 减效关") +
      " · " + (result[h.reason] || "未完成") + (h.background ? " · 曾切后台" : ""),
    stage ? "最长帧间隔 " + stage.maxGap + " ms · ≥250 ms " + stage.stalls + " 次 · iframe 加载 " + stage.iframeLoads +
      " 次" + (h.parts.stream ? " · " + stage.tokens + " 块" : "") +
      (h.parts.tail?.entryGapMs != null ? " · 跨结束事件 " + h.parts.tail.entryGapMs + " ms" : "") +
      (h.parts.tail ? (h.version ? " · 收尾段内最长 " : " · 旧版收尾最长 ") + h.parts.tail.maxGap + " ms" : "") : "",
    h.activeFpsAtFirstChunk != null && h.activeFpsAtFirstChunk !== h.fps ?
      "首块时设置变为 " + h.activeFpsAtFirstChunk + " FPS，本轮不宜对照。" : "",
    h.floors ? "隐藏楼层折叠" + (h.floors.enabled ? "开" : "关") + " · 开始挂载 " +
      h.floors.mounted + " 楼 · 折叠观测峰值 " + h.foldPeak + " 楼" : "",
    h.settings ? "开测时 · " + (h.tt ? "TT 虚拟化" + (h.settings.managed == null ? "未知" : h.settings.managed ? "开" : "关") + " · " : "") +
      "加载 " + (h.settings.load ?? "?") + " · 助手深度 " + (h.settings.depth ?? "?") : "",
    h.fadeClass != null ? "TLE 渐隐标记" + (h.fadeClass ? "开" : "关") +
      (h.fadeChanged ? "（测试中变化）" : "") : "",
    h.settingsChanged ? "测试期间渲染设置发生变化。" : "",
    h.mountedPeak != null ? "实装楼层采样峰值 " + h.mountedPeak + " / " + (h.totalFloors ?? "?") +
      " · 聊天区 style 采样峰值 " + (h.stylePeak ?? "?") : "",
    earlyTail(h.parts.tail),
    tailReport(h),
    previewSummary(h),
    detail,
    stage?.iframeTimeline?.[0]?.progress ? "首次新增 iframe +" + stage.iframeTimeline[0].observedAtMs +
      " ms · 已收 " + stage.iframeTimeline[0].progress.chunks + " 块 · " +
      ({ last: "末楼", earlier: "历史楼层" }[stage.iframeTimeline[0].position] || "楼层未知") : "",
    h.parts.tail?.iframePeakObserved != null ? "收尾聊天区 iframe · 观测峰值 " + h.parts.tail.iframePeakObserved +
      " · 结束 " + h.parts.tail.iframeLastObserved + (h.extendVisual ? " · 延长减效已选" : "") : "",
    h.shield ? "加速侠正则盾" + (h.shield.enabled ? (h.shield.hooked ? "已挂载" : "已开，挂载未确认") : "关闭") +
      " · 开测前已熔断 " + h.shield.tripped + " 条 · 本轮新增 " + (h.newTrips || 0) + " 条，拦截 " + (h.blocks || 0) + " 次" +
      (h.shieldChanged ? " · 盾状态变化，不宜对照" : "") : "",
    ioSummary(h, stage),
    listenerSummary(h.parts.tail),
    listenerChanges(h.listenerCounts),
    h.after?.iframeAnimations != null && h.before?.iframeAnimations != null ?
      "运行动画 · 聊天区 " + h.before.hostAnimations + " → " + h.after.hostAnimations +
      " · 可读 iframe " + h.before.iframeAnimations + " → " + h.after.iframeAnimations +
      (h.before.animationsUnavailable || h.after.animationsUnavailable || h.before.inaccessible || h.after.inaccessible ||
       h.before.limited || h.after.limited ? "（部分可见）" : "") : "",
    h.parts.tail?.events?.length ? h.parts.tail.events.map(e =>
      ({ ended: "结束", received: "消息接收", rendered: "渲染通知" })[e.name] + " +" + e.atMs + "ms" +
      (e.listenersMs != null ? "（监听 " + e.listenersMs + "ms）" : "")).join(" · ") : "",
  ].filter(Boolean).join("\n");
}

export function createMobileGuard({ win, quietWrites = () => false, suiteProfile, fakeStream, hiddenFloors, refreshOptions, context, copy, close, version, regexShield, listenerSource, blackBoxKey }) {
  const doc = win.document, clock = () => win.performance.now();
  const fps = nativeFps(win, context), visual = visualGuard(win, context);
  const read = key => tryRead(() => JSON.parse(win.localStorage.getItem(prefKey(key))));
  const store = (key, data) => tryRead(() => {
    if (data === null) win.localStorage.removeItem(prefKey(key));
    else win.localStorage.setItem(prefKey(key), JSON.stringify(data));
    return true;
  }, false);
  let history = read("-history");
  if (!Array.isArray(history)) history = [];
  history = history.filter(h => h?.parts && h.kind).slice(0, 8);
  let endPreview, lastStream, lastRead, currentChat;
  let root, run, part, since, last, raf, pulse, deadline, tracker, observer, chat, startDispatch;
  let armed = false, saved = true, stopped = false, mounted = false;
  let requested = null, applyMessage = "";
  let probe, timeline, storageProbe, owners, ownerExpiry, remaining = 0, lastChunk = null, baseline, lastTextMutation, lastTextChunks;
  // Track the latest attempt separately: an aborted wait has no generation
  // sample. A previous successful test must not become that attempt's result.
  let attempt = read("-attempt");
  if (!attempt || attempt.version !== version) attempt = null;
  const currentHistory = () => history.filter(item => item.version === version);
  const latest = () => currentHistory().find(h => h.kind === "stream" &&
    (!attempt || (attempt.status === "saved" && h.at === attempt.sampleAt)));
  const reasons = {
    unavailable:"聊天或事件接口未就绪", generating:"生成尚未结束", conflict:"助手流式设置冲突",
    setup:"联动未完成", busy:"有其他测试运行中", fps:"帧率与目标不符", timeout:"等待超时",
    stopped:"已手动停止", changed:"切换聊天", exit:"页面离开", interrupted:"上次采集未正常结束",
    mixed:"测试期间又开始生成", noStream:"未收到流式块", complete:"已完成", next:"下一轮已开始",
    subscribe:"事件监听未能启动", missing:"未找到对应样本",
  };
  function mark(status, reason, sampleAt) {
    if (!attempt) return;
    attempt.status = status;
    attempt.reason = reason;
    if (sampleAt != null) attempt.sampleAt = sampleAt;
    saved = store("-attempt",attempt) && saved;
  }
  function newAttempt(linked) {
    const at = Date.now();
    attempt = {version,at,linked,quiet:0,dry:0,unmatchedChunks:0};
    mark("preparing");
    clearExport();
  }
  function clearExport() {
    if (!root) return;
    el("output").hidden = true;
    el("output").value = "";
    el("receipt").textContent = "";
  }
  function attemptLabel() {
    const sample = latest();
    const label = "v" + version + " · ";
    if (armed) return label + "已待命，等待发送 · " + ((attempt?.waitSeconds === 900) ? "15 分钟" : "90 秒") + "内有效";
    if (run?.kind === "stream") return label + "采集中 · " + phases[run.phase];
    if (sample) return label + new Date(sample.at).toLocaleTimeString() + " · " +
      (reasons[sample.reason] || "未完成") + " · " + (sample.parts.stream?.tokens ?? 0) + " 块";
    const old = history.filter(h=>h.version!==version).length;
    return label + (reasons[attempt?.reason] || "本版尚无生成样本") +
      (old ? " · 已排除 " + old + " 条旧版记录" : "") + " · 可直接自检，无需生成";
  }
  const settings = () => renderSettings(win, context());
  const activeTest = () => run ? { at: run.at, kind: run.kind, phase: run.phase } : null;
  const generating = () => context()?.streamingProcessor || doc.body?.dataset?.generating === "true";
  const refreshTuning = () => { refreshOptions?.(); render(); };
  const tuning = createStreamTuning({win, context, fps, read, store, settings, tt:()=>isTT(win), refresh:refreshTuning});
  let tuneWarning = "";
  function tune(action) {
    tuneWarning = "";
    if (stopped || armed || run || generating() || suiteProfile?.busy?.()) {
      tuneWarning = "请等测试和生成结束再调整。";
    } else if (action === "restore") {
      if (fakeStream?.snapshot?.()?.enabled) tuneWarning = "请先关闭假流式再恢复。";
      else tuning.change(true);
    } else if (action === "off") {
      fakeStream?.setEnabled(false);
    } else if (action === "on" || fakeStream?.snapshot?.()?.enabled) {
      const old = settings();
      if (old.helper !== false && old.streaming && !tuning.canLink())
        tuneWarning = "助手流式已开，无法联动。请先关闭助手「允许流式渲染」。";
      else {
        tuning.change();
        const next = settings();
        if (next.helper !== false && next.streaming) tuneWarning = "助手流式仍开启，请先关闭后再试。";
        else if (action === "on" && !fakeStream?.snapshot?.()?.enabled && fakeStream?.setEnabled(true) !== true)
          tuneWarning = "假流式未开启，联动设置可单独恢复。";
      }
    }
    requested = null;
    refreshTuning();
    return !tuneWarning;
  }
  const tuneStatus = () => ({message:tuneWarning || tuning.message(), backup:tuning.hasBackup()});
  const profile = ttProfile({ read, store, fps, fakeStream, visual, settings, tuning,
    suite: suiteProfile, host: () => isTT(win), busy: () => stopped || armed || run,
    generating });
  function bindProfile(node, place = "drawer") {
    profile.bind(node, place, () => {
      tuneWarning = "";
      requested = null;
      applyMessage = "";
      refreshOptions?.();
      render();
    });
  }
  function stopOwners() {
    if (!owners) return;
    win.clearTimeout(ownerExpiry);
    owners.stop();
    owners = null;
    win.removeEventListener("pagehide", stopOwners);
  }
  const elapsed = () => Math.round(clock() - since);
  function shield() {
    const s = tryRead(() => regexShield?.snapshotStats?.());
    return s ? { enabled: !!s.enabled, hooked: !!s.hooked, protection: !!s.redosGuard,
      tripped: s.trippedCount, blocked: s.trippedBlocks, newTrips: s.newTrips,
      cacheBytes: s.cacheBytes, workerQueued: s.workerQueued, workerPending: s.workerPending,
      workerResults: s.workerResults, workerResultBytes: s.workerResultBytes } : null;
  }
  function updateStats() {
    part.ms = elapsed();
    if (run.fadeClass !== chat?.classList?.contains?.("tle-chat-fade-active")) run.fadeChanged = true;
    const current = settings();
    if (JSON.stringify(run.settings) !== JSON.stringify(current)) {
      run.settingsChanged = true;
      run.settingsLatest = current;
    }
    const mounted = chat?.getElementsByClassName?.("mes")?.length;
    if (mounted != null) run.mountedPeak = Math.max(mounted, run.mountedPeak ?? 0);
    const styles = chat?.getElementsByTagName?.("style")?.length;
    if (styles != null) run.stylePeak = Math.max(styles, run.stylePeak ?? 0);
    if (hiddenFloors && (run.foldEnabled !== hiddenFloors.enabled() || run.historyMode !== hiddenFloors.currentMode?.())) run.foldChanged = true;
    if (run.floors && run.foldEnabled) {
      const sample = tryRead(() => hiddenFloors.snapshot());
      if (sample) run.foldPeak = Math.max(run.foldPeak, sample.folded);
    }
    const s = shield();
    if (s && run.shield && baseline) {
      run.newTrips = Math.max(0, s.newTrips - run.shield.newTrips);
      part.newTrips = Math.max(0, s.newTrips - baseline.newTrips);
      part.peakQueuedSample = Math.max(part.peakQueuedSample || 0, s.workerQueued || 0);
      run.shieldLatest = s;
      run.blocks = Math.max(0, s.blocked - run.shield.blocked);
      part.blocks = Math.max(0, s.blocked - baseline.blocked);
      if (s.enabled !== run.shield.enabled || s.hooked !== run.shield.hooked || s.protection !== run.shield.protection)
        run.shieldChanged = true;
    }
  }
  const boundaries = [];
  const unbind = [];
  const el = k => root?.querySelector('[data-m="' + k + '"]');
  function render(msg) {
    if (!root) return;
    const quiet = quietWrites();
    function put(target,key,value) {
      if (!quiet || target[key] !== value) target[key] = value;
    }
    const busy = Boolean(armed || run);
    const rx = shield();
    put(el("shield"),"textContent",rx?.enabled ?
      "加速侠正则盾已开启 · 当前会话已熔断 " + rx.tripped + " 条。报告会区分开测前与测试中拦截。" :
      isTT(win) ? "TT 原生正则优先 · 加速侠正则盾关闭" : "");
    profile.refresh();
    put(el("config"),"textContent",describeSettings(settings(), isTT(win)));
    put(el("stream"),"textContent",el("series").checked ? "开始跟测" :
      isTT(win) && managedChat(win) && el("detail").checked ? "测下一次生成 · ChatSurface" : "测下一次生成");
    put(el("fps"),"textContent","当前 " + (fps.current() ?? "未知") + " FPS");
    put(el("target").options[0],"textContent","建议 · " + suggestCap(history) + " FPS");
    const backup = fps.saved();
    put(el("restore"),"textContent","恢复原值" + (backup?.applied === fps.current() ? " " + backup.original : ""));
    put(el("restore"),"disabled",busy || !backup || backup.applied !== fps.current());
    for (const k of ["read", "stream", "apply", "visual", "target", "clear", "series", "storage", "owner", "detail"]) put(el(k),"disabled",busy);
    put(el("visual"),"checked",visual.enabled());
    put(el("extend"),"disabled",busy || !visual.enabled());
    put(el("extend"),"checked",visual.extended());
    put(el("ownerLine").style,"display",isTT(win) ? "" : "none");
    put(el("owner"),"checked",Boolean(owners));
    put(el("ownerStatus"),"textContent",owners ? "仅追踪新加载脚本，已关联 " + owners.status.linked +
      " 次注册。名称仅在本页显示，复制时用编号。结束或 15 分钟后停止。" : "");
    let coverage = "";
    if (!busy && el("storage").checked) {
      const missing = unavailableWrites(win);
      coverage = missing.length ? "预计无法监测写入 " + missing.join("/") :
        "3 个写入接口均可尝试监测，实际覆盖见报告。";
    }
    put(el("coverage"),"textContent",coverage);
    put(el("stop").style,"display",busy ? "" : "none");
    put(el("attempt"),"textContent",attemptLabel());
    put(el("copy"),"disabled",busy || !currentHistory().length);
    put(el("trace"),"disabled",busy);
    put(el("lastTrace"),"disabled",false);
    put(el("lastTrace"),"textContent",latest() ? "复制本轮排查" : "免生成自检并复制");
    const fake = fakeStream?.snapshot?.();
    const folded = hiddenFloors?.enabled?.() === true;
    put(el("fake"),"checked",!!fake?.enabled);
    put(el("tune"),"disabled",busy || !fake?.enabled);
    put(el("undoTune"),"disabled",busy || !tuning.hasBackup() || Boolean(fake?.enabled));
    put(el("tuneStatus"),"textContent",tuneStatus().message);
    syncHistoryFields(root,hiddenFloors,busy);
    put(el("fake"),"disabled",busy);
    put(el("fakeStatus"),"textContent",(fake?.reason || "保留流式传输，延迟正文显示。") + (fake?.lastResult?.finalMs != null ? " · 原生末次更新 " + fake.lastResult.finalMs + " ms" : ""));
    put(el("applyMessage"),"textContent",applyMessage);
    put(el("ttHint").style,"display",isTT(win) ? "" : "none");
    el("detailHint").hidden = !isTT(win) || !el("detail").checked;
    put(el("modes"),"textContent",(isTT(win) ? "TT" : "ST") + " · 假流式" +
      (fake?.enabled ? "开" : "关") + " · 折叠" + (folded ? "开" : "关"));
    const current = currentHistory();
    put(el("readComparison"),"textContent",readComparison(current));
    put(el("comparison"),"textContent",previewComparison(current));
    put(el("recent"),"textContent",current.slice(0, 2).map(summary).join("\n"));
    put(el("tip"),"textContent",(msg || (armed ? (remaining ? "跟测中 · 剩余 " + remaining + " 次。可正常聊天或停止测试。" : "等待发送一条消息，" + attempt.waitSeconds + " 秒后取消等待。") : run ?
      "采集中 · " + phases[run.phase] : applyMessage || "测试会关闭面板，完成后重新打开本页查看结果。")) +
      (saved ? "" : " 本地存储不可写，当前结果可能无法恢复。"));
  }
  function archive(h) {
    history = [h, ...history.filter(x => x.at !== h.at)].slice(0, 8);
    saved = store("-history", history) && saved;
  }
  function boot() {
    if (mounted) return;
    mounted = true;
    const previous = read("-pending");
    if (previous?.parts && previous.kind && !history.some(h => h.at === previous.at)) {
      archive({ ...previous, reason: "interrupted" });
    }
    if (previous && saved) store("-pending", null);
    if (attempt && !["saved","failed"].includes(attempt.status)) {
      const recovered = currentHistory().find(h=>h.kind==="stream" && h.at===attempt.sampleAt);
      mark(recovered ? "saved" : "failed", recovered?.reason || "interrupted");
    }
    if (attempt?.status==="saved" && !latest()) mark("failed","missing");
    if (read("-visual") === true) visual.enable();
    visual.setExtend(read("-extend") === true);
  }

  function checkpoint() {
    if (!run) return;
    updateStats();
    if (saved) saved = store("-pending", run);
  }
  function switchPhase(name) {
    if (part) {
      if (observer) mutations(observer.takeRecords());
      timeline?.flush();
      updateStats();
    }
    since = clock();
    if (run.listenerCounts) run.listenerCounts[name] = listenerCounts(context());
    timeline?.phase(since, name);
    baseline = shield();
    lastTextMutation = null;
    run.phase = name;
    const transition = Boolean(part);
    part = run.parts[name] = { ...frameStats(), ms: 0, frames: 0, maxGap: 0, maxGapAtMs: null, stalls: 0,
      tokens: 0, scrolls: 0, changes: 0, tailBatches: 0, resizes: 0, dispatchSamples: 0, dispatchMs: 0, maxDispatchMs: 0 };
    timeline?.flush();
    if (name === "tail") {
      probe = tryRead(() => startTailProbe(win,chat,part,since,clock,Boolean(timeline && run.managed)));
      part.first2s = { frames: 0, maxGap: 0, stalls: 0, tailBatches: 0, iframeRebuilds: 0, iframeLoads: 0 };
      part.events = [{ name: "ended", atMs: 0 }];
      if (lastChunk != null) part.lastChunkBeforeEndMs = Math.round(since - lastChunk);
    }
    if (transition && last !== null && last < since) boundaries.push({ part, at: since });
    checkpoint();
    render();
  }
  function frame() {
    if (!run) return;
    const now = clock();
    timeline?.frame(now);
    if (!doc.hidden && last !== null) {
      const gap = Math.round(now - last);
      if (boundaries.length) {
        // A single interval can span both first chunk and generation end.
        for (const edge of boundaries) {
          edge.part.entryGapMs = gap;
          edge.part.entryBeforeMs = Math.round(edge.at - last);
          edge.part.entryAfterMs = Math.round(now - edge.at);
        }
      } else {
        probe?.frame(last,now);
        const early = part.first2s;
        if (early && last - since < 2000) {
          early.frames++;
          if (early.frames === 1 || gap > early.maxGap) {
            early.maxGap = gap;
            early.fromMs = Math.round(last - since);
            early.toMs = Math.round(now - since);
          }
          if (gap >= 250) early.stalls++;
        }
        part.frames++;
        if (gap > part.maxGap) {
          part.maxGap = gap;
          part.maxGapAtMs = Math.round(now - since);
          part.maxGapFromMs = Math.round(last - since);
        }
        if (gap >= 50 && run.kind === "read") part.slowFrames = (part.slowFrames || 0) + 1;
        if (gap >= 250) part.stalls++;
      }
    }
    boundaries.length = 0;
    last = doc.hidden ? null : now;
    raf = win.requestAnimationFrame(frame);
  }
  function mutations(list) {
    if (!part) return;
    let tail = false;
    const early = part.first2s && elapsed() <= 2000 ? part.first2s : null;
    const before = part.iframeRebuilds;
    for (const m of list) {
      tracker.record(m);
      if (m.type !== "attributes") {
        part.changes++;
        const node = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        if (!tail && node?.closest?.(".last_mes .mes_text")) tail = true;
      }
    }
    probe?.batch(list,tail,part.iframeRebuilds-before);
    if (early) {
      early.iframeRebuilds += part.iframeRebuilds - before;
      if (tail) early.tailBatches++;
    }
    if (tail) {
      part.tailBatches++;
      const at = elapsed();
      if (part.firstTextAtMs == null) part.firstTextAtMs = at;
      if (lastTextMutation != null && at - lastTextMutation > (part.maxTextGapMs || 0)) {
        part.maxTextGapMs = at - lastTextMutation;
        part.maxTextGapFromMs = lastTextMutation;
        part.maxTextGapToMs = at;
        part.chunksDuringTextGap = part.tokens - lastTextChunks;
      }
      lastTextChunks = part.tokens;
      part.lastTextAtMs = lastTextMutation = at;
    }
    if (part.iframeRebuilds && part.firstIframeAddAtMs == null)
      part.firstIframeAddAtMs = Math.round(clock() - since);
  }
  function closePreview() {
    if (!endPreview) return;
    const stop = endPreview;
    endPreview = null;
    const result = tryRead(stop);
    if (run) run.preview = result || { mode: "unavailable" };
  }
  function finish(reason) {
    closePreview();
    if (deadline != null) win.clearTimeout(deadline);
    if (pulse != null) win.clearInterval(pulse);
    if (raf != null) win.cancelAnimationFrame(raf);
    if (observer) mutations(observer.takeRecords());
    if (run?.listenerCounts) run.listenerCounts.finish = listenerCounts(context());
    timeline?.flush();
    probe?.stop();
    probe = null;
    timeline?.stop();
    timeline = null;
    storageProbe?.stop();
    storageProbe = null;
    observer?.disconnect();
    tracker?.destroy();
    while (unbind.length) unbind.pop()();
    const again = remaining > 1 && (reason === "complete" || reason === "next") && run?.parts.stream && !stopped;
    if (!again) stopOwners();
    if (run) {
      if (run.helperTracking) run.helperTracking = { ...run.helperTracking };
      updateStats();
      run.reason = reason;
      if (reason === "complete" && run.kind === "stream" && !run.parts.stream) run.reason = "noStream";
      if (reason === "complete") run.after = tryRead(() => sampleCard(win, chat));
      if (run.kind === "stream") {
        if (currentChat && currentChat === lastStream?.chat) run.previousStreamAt = lastStream.at;
        lastStream = { chat: currentChat, at: run.at };
      } else if (run.kind === "read") {
        if (currentChat && currentChat === lastRead?.chat) run.previousReadAt = lastRead.at;
        lastRead = { chat: currentChat, at: run.at };
      }
      currentChat = null;
      archive(run);
      if (run.kind==="stream") mark("saved",run.reason,run.at);
      if (saved) store("-pending", null);
    }
    if (armed && !run) mark("failed",reason);
    if (armed || run) clearExport();
    deadline = pulse = run = part = observer = tracker = chat = startDispatch = last = raf = null;
    boundaries.length = 0;
    armed = false;
    lastChunk = null;
    remaining = again ? remaining - 1 : 0;
    if (again) {
      start("stream", true);
      if (!armed) { remaining = 0; stopOwners(); }
      return;
    }
    if (!stopped) {
      if (root) { el("series").checked = false; el("storage").checked = false; el("detail").checked = false; }
      render(reason === "timeout" ? "测试已超时，未改动生成。" : "测试已结束，请查看上方采样状态。");
      if (reason === "complete") win.toastr?.info?.("采集结束，可回到测速诊断查看报告。", "加速侠");
    }
  }
  function limit(ms, reason) {
    if (deadline != null) win.clearTimeout(deadline);
    deadline = win.setTimeout(() => finish(reason), ms);
  }
  function begin(kind) {
    clearExport();
    armed = false;
    const managed = managedChat(win);
    run = { version, kind, shield: shield(), at: Date.now(), fps: fps.current(), visual: visual.enabled(), managed,
      settings: settings(), tuning: tuning.report(), totalFloors: context()?.chat?.length ?? null,
      helperConfigured: helperStreaming(context(), false),
      activeFpsAtFirstChunk: null,
      tt: isTT(win),
      background: Boolean(doc.hidden), parts: {}, before: tryRead(() => sampleCard(win, chat)) };
    if (kind === "stream") mark("sampling",null,run.at);
    run.fadeClass = chat.classList?.contains?.("tle-chat-fade-active");
    run.foldEnabled = hiddenFloors?.enabled?.() === true;
    run.historyMode = hiddenFloors?.currentMode?.();
    if (kind === "read" && hiddenFloors) {
      run.floors = tryRead(() => hiddenFloors.snapshot());
      run.foldPeak = run.floors?.folded || 0;
    }
    currentChat = tryRead(() => {
      const c = context();
      const id = c.chatId ?? c.getCurrentChatId?.();
      return id == null || id === "" ? null : JSON.stringify([c.groupId, c.characterId, id]);
    });
    last = clock();
    switchPhase(kind === "read" ? "read" : "wait");
    if (regexShield?.observeTimings) {
      let previous, total = 0;
      unbind.push(regexShield.observeTimings(ms => {
        if (!part) return;
        if (previous !== part) { previous = part; total = 0; }
        const timing = part.shieldTiming ??= { calls: 0, syncMs: 0, maxMs: 0 };
        timing.calls++;
        total += ms;
        timing.syncMs = Math.round(total * 100) / 100;
        timing.maxMs = Math.max(timing.maxMs, Math.round(ms * 100) / 100);
        if (run.phase === "tail") timing.lastAtMs = elapsed();
      }));
    }
    if (run.tt && kind === "stream") run.extendVisual = visual.extended();
    if (run.tt && kind === "stream" && (el("detail")?.checked || owners)) {
      const start = listenerCounts(context());
      if (start) run.listenerCounts = { start };
      if (owners) run.helperTracking = owners.status;
      timeline = mobileTimeline(doc, () => part, clock, listenerSource, owners, chat, () => {
        const mes = context()?.chat?.at(-1)?.mes;
        return typeof mes === "string" ? mes.length : null;
      });
      timeline.phase(since, run.phase);
      timeline.flush();
      run.timeline = timeline.coverage;
    }
    tracker = frameTracker(chat, () => part, elapsed, timeline);
    observer = new win.MutationObserver(mutations);
    observer.observe(chat, { ...frameOptions, characterData: true });
    const scroll = () => { if (part) part.scrolls++; };
    chat.addEventListener("scroll", scroll, { passive: true, capture: true });
    const node = chat;
    unbind.push(() => node.removeEventListener("scroll", scroll, true));
    if (win.ResizeObserver) {
      const resize = new win.ResizeObserver(entries => { if (part) part.resizes += entries.length; });
      const frames = chat.getElementsByTagName("iframe");
      for (let i = 0; i < Math.min(frames.length, 6); i++) resize.observe(frames[i]);
      unbind.push(() => resize.disconnect());
    }
    raf = win.requestAnimationFrame(frame);
    pulse = win.setInterval(checkpoint, 1500);
    if (kind === "read") limit(20000, "complete");
    else limit(600000, "timeout");
    if (el("storage")?.checked) {
      storageProbe = observeStorage(win, () => part, KEY + "-", blackBoxKey);
      run.storage = storageProbe.coverage;
    }
  }
  function start(kind, follow = false, linked = false) {
    if (run || armed || stopped) return;
    if (!linked) saved = true;
    if (kind === "stream" && !linked) newAttempt(false);
    const reject = (code,msg) => {
      if (kind === "stream") mark("failed",code);
      render(msg);
    };
    const ctx = context();
    chat = doc.getElementById("chat");
    if (!chat || !ctx?.eventSource?.on || !win.MutationObserver) return reject("unavailable","请在酒馆就绪后打开聊天。");
    if (!follow && (ctx.streamingProcessor || doc.body?.dataset?.generating === "true")) return reject("generating","请等当前生成结束。");
    if (kind === "stream" && requested !== null && fps.current() !== requested)
      return reject("fps","未开始测试。目标 " + requested + " FPS，当前 " + (fps.current() ?? "未知") +
        " FPS。请重新应用，或重新选择档位以按当前设置测试。");
    applyMessage = "";
    const watch = (name, fn, method) => unbind.push(listen(ctx, name, fn, method));
    const exit = () => finish("exit");
    const visibility = () => {
      probe?.visibility();
      last = null;
      boundaries.length = 0;
      if (run && doc.hidden) run.background = true;
      checkpoint();
    };
    win.addEventListener("pagehide", exit);
    doc.addEventListener("visibilitychange", visibility);
    unbind.push(() => win.removeEventListener("pagehide", exit), () => doc.removeEventListener("visibilitychange", visibility));
    watch("CHAT_CHANGED", () => finish("changed"));
    watch("GENERATION_STARTED", (type, opts, dry) => {
      if (dry || type === "quiet") {
        if (armed) attempt[dry ? "dry" : "quiet"]++;
        return;
      }
      if (run?.phase === "tail" && remaining > 1 && run.parts.stream) {
        // A user may send again before the 5 s tail expires. A fresh listener
        // does not receive this already-dispatched event.
        finish("next");
        if (armed) begin("stream");
        return;
      }
      if (kind === "read" || run) finish("mixed");
      else if (armed) begin("stream");
    });
    if (kind === "read") begin(kind);
    else {
      armed = true;
      if (!follow) remaining = el("series")?.checked ? 3 : 0;
      attempt.waitSeconds = (linked || remaining) ? 900 : 90;
      mark("armed");
      limit(attempt.waitSeconds*1000, "timeout");
      const canTime = ctx.eventSource.makeFirst && ctx.eventSource.makeLast;
      // Bracket the listener group using the public bus, never wrap callbacks.
      watch("STREAM_TOKEN_RECEIVED", () => {
        if (armed && !run) attempt.unmatchedChunks++;
        if (!run || run.phase === "tail") return;
        if (run.phase === "wait") {
          run.activeFpsAtFirstChunk = fps.current();
          if (fakeStream?.measurePreview) {
            endPreview = tryRead(() => fakeStream.measurePreview(clock));
            if (!endPreview) run.preview = { mode: "unavailable" };
          }
          switchPhase("stream");
        }
        // Only batches already observed by the next chunk count as mid-stream.
        // Final formatting can precede GENERATION_ENDED, so isolate it here.
        part.beforeLastChunk = part.tailBatches;
        part.tokens++;
        lastChunk = startDispatch = clock();
      }, canTime ? "makeFirst" : "on");
      if (canTime) watch("STREAM_TOKEN_RECEIVED", () => {
        if (startDispatch == null || !part) return;
        const ms = clock() - startDispatch;
        startDispatch = null;
        part.dispatchSamples++;
        part.dispatchMs = Math.round((part.dispatchMs + ms) * 100) / 100;
        part.maxDispatchMs = Math.max(part.maxDispatchMs, Math.round(ms));
      }, "makeLast");
      watch("GENERATION_STOPPED", () => { if (run) finish("stopped"); });
      // TT emits GENERATION_ENDED without awaiting its listeners. Preserve
      // overlapping listener windows instead of summing unrelated durations.
      const open = new Map();
      const groups = [];
      const first = canTime ? "makeFirst" : "on";
      watch("GENERATION_ENDED", () => {
        if (!run || run.phase === "tail") return;
        closePreview();
        switchPhase("tail");
        timeline?.tail(ctx.eventSource, groups);
        open.set("ended", part.events[0]);
        limit(5000, "complete");
      }, first);
      for (const [event, name] of [["GENERATION_ENDED", "ended"], ["MESSAGE_RECEIVED", "received"],
          ["CHARACTER_MESSAGE_RENDERED", "rendered"]]) {
        const enter = () => {
          if (run?.phase !== "tail" || part.events.length >= 9 || open.has(name)) return;
          const e = { name, atMs: elapsed() };
          timeline?.enter(name);
          part.events.push(e);
          open.set(name, e);
          if (part.events.length <= 3) checkpoint();
        };
        const leave = () => {
          const e = open.get(name);
          if (!e || run?.phase !== "tail") return;
          e.listenersMs = Math.max(0, elapsed() - e.atMs);
          open.delete(name);
        };
        if (name !== "ended") watch(event, enter, first);
        if (canTime) {
          watch(event, leave, "makeLast");
          if (name !== "ended") groups.push({ key: eventKey(ctx, event), name, first: enter, last: leave });
        }
      }
      render();
    }
    if (follow) return;
    close();
    win.toastr?.info?.(kind === "read" ? "请上下滑动聊天 20 秒。" :
      "当前 " + (fps.current() ?? "未知") + " FPS，请发送或重新生成，结束后再等 5 秒。", "加速侠");
  }
  function selfCheck() {
    // Test the observer on a detached node and the storage round trip on a
    // temporary key. Never dispatch synthetic model events to other plugins.
    const ctx = context(), bus = ctx?.eventSource;
    const observerOK = tryRead(() => {
      const box = doc.createElement("div");
      const mo = new win.MutationObserver(()=>{});
      try {
        mo.observe(box,{childList:true});
        box.appendChild(doc.createElement("span"));
        return mo.takeRecords().length > 0;
      } finally { mo.disconnect(); }
    }, false);
    const key = "-selfcheck-" + Date.now();
    const storageOK = store(key,1) && read(key) === 1;
    store(key,null);
    const snapshot = fakeStream?.snapshot?.();
    return { type:"preflight", version, checkedAt:Date.now(), tt:isTT(win), status:attemptLabel(),
      attempt, phase:run?.phase || null, armed, historyCount:currentHistory().length,
      excludedOlder:history.filter(h=>h.version!==version).length,
      fadeClass:doc.getElementById("chat")?.classList?.contains?.("tle-chat-fade-active"),
      settings:settings(), tuning:tuning.report(), fakeEnabled:!!snapshot?.enabled,
      readiness:{chat:!!doc.getElementById("chat"), subscription:typeof bus?.on==="function",
        groupedTiming:!!(bus?.makeFirst && bus?.makeLast), observerOK, storageOK,
        generating:!!generating(), suiteBusy:!!suiteProfile?.busy?.(), background:!!doc.hidden,
        activeProcessor:!!ctx?.streamingProcessor, sampledHistorySaved:saved},
      samples:[] };
  }
  async function exportReport(data, title) {
    const txt=JSON.stringify(data,null,2);
    const area=el("output");
    area.value=txt; area.hidden=false; area.scrollTop=0;
    const receipt=el("receipt");
    receipt.textContent = "正在复制" + title;
    try {
      await copy(txt);
      if (area.value===txt) receipt.textContent = "已请求复制" + title + " · 首行标识 " + data.type + "。若粘贴不符，请长按下方原文复制。";
    } catch {
      if (area.value===txt) {
        receipt.textContent = "自动复制失败，请长按下方原文复制。";
        area.select?.();
      }
    }
  }
  function mount(node) {
    root = node;
    bindProfile(node, "panel");
    el("fake").onchange = () => tune(el("fake").checked ? "on" : "off");
    el("tune").onclick = () => tune("apply");
    el("undoTune").onclick = () => tune("restore");
    bindHistoryFields(root,hiddenFloors,() => { refreshOptions?.(); render(); });
    el("series").onchange = () => render();
    el("storage").onchange = () => render();
    el("detail").onchange = () => render();
    el("owner").onchange = () => {
      stopOwners();
      if (!el("owner").checked || !isTT(win)) return render();
      owners = tryRead(() => trackHelperOwners(win, context()?.eventSource));
      if (!owners) return render("当前酒馆助手不支持脚本定位，仍可正常测试。");
      win.addEventListener("pagehide", stopOwners);
      ownerExpiry = win.setTimeout(() => { stopOwners(); render(); }, 900000);
      render("请在脚本加载后点「测下一次生成」。已加载的脚本可能无法定位。");
    };
    el("extend").onchange = () => {
      visual.setExtend(el("extend").checked);
      saved = store("-extend", el("extend").checked);
      render();
    };
    el("target").onchange = () => { requested = null; applyMessage = ""; render(); };
    el("apply").onclick = () => {
      const target = el("target").value === "auto" ? suggestCap(history) : Number(el("target").value);
      const before = fps.current();
      requested = before != null && before < target ? before : target;
      applyMessage = fps.change(target);
      render();
    };
    el("restore").onclick = () => {
      requested = null;
      applyMessage = fps.change("restore");
      render();
    };
    el("visual").onchange = () => {
      if (el("visual").checked) visual.enable();
      else visual.disable();
      saved = store("-visual", visual.enabled());
      render();
    };
    el("trace").onclick = () => {
      if (armed || run || stopped) return;
      saved=true;
      newAttempt(true);
      try {
        if (!doc.getElementById("chat") || !context()?.eventSource?.on || !win.MutationObserver) {
          mark("failed","unavailable");
          return render("请在酒馆就绪后打开聊天。");
        }
        if (!tune("on")) {
          mark("failed",generating() ? "generating" : suiteProfile?.busy?.() ? "busy" :
            settings().streaming ? "conflict" : "setup");
          return render(tuneWarning);
        }
        el("series").checked = false;
        start("stream",false,true);
      } catch {
        finish("subscribe");
        mark("failed","subscribe");
        render("开测失败，可直接复制自检。");
      }
    };
    el("lastTrace").onclick = () => {
      const h = latest();
      if (!h) return exportReport(selfCheck(),"自检报告");
      return exportReport({type:"trace",version,summary:tailReport(h),samples:[h]},"本轮排查");
    };
    el("read").onclick = () => start("read");
    el("stream").onclick = () => start("stream");
    el("stop").onclick = () => finish("stopped");
    el("clear").onclick = () => {
      history = [];
      attempt=null;
      store("-attempt",null);
      clearExport();
      lastRead = lastStream = null;
      saved = store("-history", []) && store("-pending", null);
      render("已清空测试记录。");
    };
    el("copy").onclick = () => {
      const samples=currentHistory();
      if (!samples.length) return exportReport(selfCheck(),"自检报告");
      return exportReport({type:"comparison",version,attempt,comparison:previewComparison(samples),
        readComparison:readComparison(samples),samples},"本版对照记录");
    };
    render();
  }
  return { boot, mount, render, start, activeTest, settings, tune, tuneStatus, bindProfile, refreshProfile: profile.refresh, results: () => history,
    destroy() { stopped = true; tuning.destroy(); profile.destroy(); fps.destroy(); visual.disable(); finish("exit"); root = null; } };
}
