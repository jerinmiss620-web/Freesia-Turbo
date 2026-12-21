// Keep changes to native settings explicit. A temporary write to power_user can
// leak into an unrelated settings snapshot while the request is in flight.
const KEY = "freesia-turbo-01-mobile-v1";
const phases = { read: "滑动", wait: "等待首块", stream: "流式", tail: "收尾" };
const caps = [15, 10, 5];
const isTT = win => Boolean(win.__TAURITAVERN__ || win.__TAURITAVERN_HOST__);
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
export function frameTracker(chat, stats) {
  const seen = new WeakSet();
  const loaded = new WeakSet();
  for (const el of chat.getElementsByTagName("iframe")) seen.add(el);
  const add = el => {
    const p = stats();
    if (seen.has(el)) p.iframeMoves++;
    else { seen.add(el); p.iframeRebuilds++; }
  };
  const load = e => {
    if (e.target?.tagName !== "IFRAME") return;
    const p = stats();
    if (!p) return;
    p.iframeLoads++;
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
  const key = KEY + "-fps";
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
    maxCanvasPixels: 0, runningAnimations: 0, limited: false, runtime: null };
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
    if (animations) out.runningAnimations += animations.filter(a => a.playState === "running").length;
    else out.animationsUnavailable = true;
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

export const mobileMarkup = `
<div class="lt-box lt-boost-box lt-mobile">
  <div class="lt-row"><b>移动端闪退防护 · 实验</b><span class="lt-badge-pill" data-m="fps"></span></div>
  <div class="lt-row">
    <select data-m="target" aria-label="流式传输帧速率">
      <option value="auto">根据上次测试建议</option>
      <option value="15">轻度 · 15 FPS</option><option value="10" selected>稳定 · 10 FPS</option><option value="5">保守 · 5 FPS</option>
    </select>
    <button type="button" class="lt-btn" data-m="apply">应用并保存</button>
    <button type="button" class="lt-btn" data-m="restore">恢复原值</button>
  </div>
  <div class="lt-sub-status">会更改酒馆原生流式帧率，测试后请恢复。不会提高已有的低帧率。其他限帧扩展请先关闭。</div>
  <label class="lt-switch-label"><input type="checkbox" data-m="visual">滑动和流式期间减少动效与毛玻璃</label>
  <div class="lt-row">
    <button type="button" class="lt-btn" data-m="read">测滑动 20 秒</button>
    <button type="button" class="lt-btn primary" data-m="stream">测下一次生成</button>
    <button type="button" class="lt-btn" data-m="stop">停止测试</button>
  </div>
  <div class="lt-sub-status" data-m="tip" role="status"></div>
  <div class="lt-sub-status" data-m="recent" style="white-space:pre-line"></div>
  <div class="lt-row"><button type="button" class="lt-btn" data-m="copy">复制对照报告</button>
    <button type="button" class="lt-btn" data-m="clear">清空记录</button></div>
  <textarea data-m="output" aria-label="手动复制报告" rows="5" readonly hidden></textarea>
</div>`;

function visualGuard(win, context) {
  const doc = win.document;
  let style, scrolling, watchdog, abort, active = false;
  const unbind = [];
  const on = () => { if (style && !style.isConnected) doc.head.appendChild(style); };
  const reset = () => {
    win.clearTimeout(scrolling);
    win.clearTimeout(watchdog);
    active = false;
    style?.remove();
  };
  function disable() {
    reset();
    abort?.abort();
    while (unbind.length) unbind.pop()();
    style = null;
  }
  function enable() {
    disable();
    const ctx = context(), es = ctx?.eventSource;
    if (!es?.on) return false;
    style = doc.createElement("style");
    // Only host message surfaces. Do not change iframe contents or script timers.
    style.textContent = `
      #chat > .mes, #chat > .mes .mes_block, #chat > .mes .mes_text {
        transition: none !important; backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
      #chat > .mes:not(.last_mes), #chat > .mes .mes_text, #chat > .mes .avatar {
        animation-play-state: paused !important;
      }`;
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
      if (active) return;
      active = true;
      on();
      watchdog = win.setTimeout(reset, 600000);
    };
    for (const name of ["STREAM_TOKEN_RECEIVED", "GENERATION_ENDED", "GENERATION_STOPPED", "CHAT_CHANGED"]) {
      unbind.push(listen(ctx, name, name === "STREAM_TOKEN_RECEIVED" ? begin : reset));
    }
    return true;
  }
  return { enable, disable, enabled: () => Boolean(style) };
}

function listen(ctx, name, fn, method = "on") {
  const es = ctx.eventSource;
  const key = (ctx.event_types || ctx.eventTypes)?.[name] || (name === "CHAT_CHANGED" ? "chat_id_changed" : name.toLowerCase());
  const off = es[method](key, fn);
  return () => {
    if (typeof off === "function") off();
    else (es.removeListener || es.off)?.call(es, key, fn);
  };
}

function summary(h) {
  const stage = h.parts.stream || h.parts.read || h.parts.wait;
  const result = { complete: "完成", interrupted: "上次未正常收尾，原因未知", stopped: "已停止",
    timeout: "超时", noStream: "未收到流式块", changed: "切换聊天", mixed: "测试中开始生成", exit: "页面离开" };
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
    detail,
  ].filter(Boolean).join("\n");
}

export function createMobileGuard({ win, context, copy, close, version }) {
  const doc = win.document, clock = () => win.performance.now();
  const fps = nativeFps(win, context), visual = visualGuard(win, context);
  const read = key => tryRead(() => JSON.parse(win.localStorage.getItem(KEY + key)));
  const store = (key, data) => tryRead(() => {
    if (data === null) win.localStorage.removeItem(KEY + key);
    else win.localStorage.setItem(KEY + key, JSON.stringify(data));
    return true;
  }, false);
  let history = read("-history");
  if (!Array.isArray(history)) history = [];
  history = history.filter(h => h?.parts && h.kind).slice(0, 8);
  let root, run, part, since, last, raf, pulse, deadline, tracker, observer, chat, startDispatch;
  let armed = false, saved = true, stopped = false, mounted = false;
  let requested = null, applyMessage = "";
  const boundaries = [];
  const unbind = [];
  const el = k => root?.querySelector('[data-m="' + k + '"]');
  function render(msg) {
    if (!root) return;
    const busy = Boolean(armed || run);
    el("fps").textContent = "当前 " + (fps.current() ?? "未知") + " FPS";
    el("target").options[0].textContent = "建议 · " + suggestCap(history) + " FPS";
    const backup = fps.saved();
    el("restore").textContent = "恢复原值" + (backup?.applied === fps.current() ? " " + backup.original : "");
    el("restore").disabled = busy || !backup || backup.applied !== fps.current();
    for (const k of ["read", "stream", "apply", "visual", "target", "clear"]) el(k).disabled = busy;
    el("visual").checked = visual.enabled();
    el("stop").style.display = busy ? "" : "none";
    el("copy").disabled = !history.length;
    el("recent").textContent = history.slice(0, 2).map(summary).join("\n");
    el("tip").textContent = (msg || (armed ? "等待发送一条消息，90 秒后取消等待。" : run ?
      "采集中 · " + phases[run.phase] : applyMessage || "先按原设置测试，再只改一项复测。点测试会关闭面板，完成后重新打开看结果。")) +
      (saved ? "" : " 本地存储不可写，当前结果可能无法恢复。");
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
    if (read("-visual") === true) visual.enable();
  }

  function checkpoint() {
    if (!run) return;
    part.ms = Math.round(clock() - since);
    if (saved) saved = store("-pending", run);
  }
  function switchPhase(name) {
    if (part) {
      if (observer) mutations(observer.takeRecords());
      part.ms = Math.round(clock() - since);
    }
    since = clock();
    run.phase = name;
    const transition = Boolean(part);
    part = run.parts[name] = { ...frameStats(), ms: 0, frames: 0, maxGap: 0, maxGapAtMs: null, stalls: 0,
      tokens: 0, scrolls: 0, changes: 0, tailBatches: 0, resizes: 0, dispatchSamples: 0, dispatchMs: 0, maxDispatchMs: 0 };
    if (transition && last !== null && last < since) boundaries.push({ part, at: since });
    checkpoint();
    render();
  }
  function frame() {
    if (!run) return;
    const now = clock();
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
        part.frames++;
        if (gap > part.maxGap) {
          part.maxGap = gap;
          part.maxGapAtMs = Math.round(now - since);
        }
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
    for (const m of list) {
      tracker.record(m);
      if (m.type !== "attributes") {
        part.changes++;
        const node = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        if (!tail && node?.closest?.(".last_mes .mes_text")) tail = true;
      }
    }
    if (tail) part.tailBatches++;
    if (part.iframeRebuilds && part.firstIframeAddAtMs == null)
      part.firstIframeAddAtMs = Math.round(clock() - since);
  }
  function finish(reason) {
    if (deadline != null) win.clearTimeout(deadline);
    if (pulse != null) win.clearInterval(pulse);
    if (raf != null) win.cancelAnimationFrame(raf);
    if (observer) mutations(observer.takeRecords());
    observer?.disconnect();
    tracker?.destroy();
    while (unbind.length) unbind.pop()();
    if (run) {
      part.ms = Math.round(clock() - since);
      run.reason = reason;
      if (reason === "complete" && run.kind === "stream" && !run.parts.stream) run.reason = "noStream";
      if (reason === "complete") run.after = tryRead(() => sampleCard(win, chat));
      archive(run);
      store("-pending", null);
    }
    deadline = pulse = run = part = observer = tracker = chat = startDispatch = last = raf = null;
    boundaries.length = 0;
    armed = false;
    if (!stopped) {
      render(reason === "timeout" ? "测试已超时，未改动生成。" : "测试已结束，可查看或复制对照报告。");
      if (reason === "complete") win.toastr?.info?.("采集结束，可回到性能优化查看报告。", "加速侠");
    }
  }
  function limit(ms, reason) {
    if (deadline != null) win.clearTimeout(deadline);
    deadline = win.setTimeout(() => finish(reason), ms);
  }
  function begin(kind) {
    armed = false;
    const managed = managedChat(win);
    run = { version, kind, at: Date.now(), fps: fps.current(), visual: visual.enabled(), managed,
      helperConfigured: helperStreaming(context(), false),
      activeFpsAtFirstChunk: null,
      tt: isTT(win),
      background: Boolean(doc.hidden), parts: {}, before: tryRead(() => sampleCard(win, chat)) };
    last = clock();
    switchPhase(kind === "read" ? "read" : "wait");
    tracker = frameTracker(chat, () => part);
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
  }
  function start(kind) {
    if (run || armed || stopped) return;
    saved = true;
    const ctx = context();
    chat = doc.getElementById("chat");
    if (!chat || !ctx?.eventSource?.on || !win.MutationObserver) return render("请在酒馆就绪后打开聊天。");
    if (ctx.streamingProcessor || doc.body?.dataset?.generating === "true") return render("请等当前生成结束。");
    if (kind === "stream" && requested !== null && fps.current() !== requested)
      return render("未开始测试。目标 " + requested + " FPS，当前 " + (fps.current() ?? "未知") +
        " FPS。请重新应用，或重新选择档位以按当前设置测试。");
    applyMessage = "";
    const watch = (name, fn, method) => unbind.push(listen(ctx, name, fn, method));
    const exit = () => finish("exit");
    const visibility = () => {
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
      if (dry || type === "quiet") return;
      if (kind === "read" || run) finish("mixed");
      else if (armed) begin("stream");
    });
    if (kind === "read") begin(kind);
    else {
      armed = true;
      limit(90000, "timeout");
      const canTime = ctx.eventSource.makeFirst && ctx.eventSource.makeLast;
      // Bracket the listener group using the public bus, never wrap callbacks.
      watch("STREAM_TOKEN_RECEIVED", () => {
        if (!run || run.phase === "tail") return;
        if (run.phase === "wait") {
          run.activeFpsAtFirstChunk = fps.current();
          switchPhase("stream");
        }
        part.tokens++;
        startDispatch = clock();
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
      watch("GENERATION_ENDED", () => {
        if (!run || run.phase === "tail") return;
        switchPhase("tail");
        limit(5000, "complete");
      });
      render();
    }
    close();
    win.toastr?.info?.(kind === "read" ? "请上下滑动聊天 20 秒。" :
      "当前 " + (fps.current() ?? "未知") + " FPS，请发送或重新生成，结束后再等 5 秒。", "加速侠");
  }
  function mount(node) {
    root = node;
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
    el("read").onclick = () => start("read");
    el("stream").onclick = () => start("stream");
    el("stop").onclick = () => finish("stopped");
    el("clear").onclick = () => {
      history = [];
      saved = store("-history", []) && store("-pending", null);
      el("output").value = "";
      el("output").hidden = true;
      render("已清空测试记录。");
    };
    el("copy").onclick = async () => {
      const txt = JSON.stringify({ version, samples: history }, null, 2);
      const area = el("output");
      try { await copy(txt); area.hidden = true; render("已复制最近 " + history.length + " 次测试。"); }
      catch { area.hidden = false; area.value = txt; area.select(); render("请在下方手动复制。"); }
    };
    render();
  }
  return { boot, mount, render, start, results: () => history,
    destroy() { stopped = true; fps.destroy(); visual.disable(); finish("exit"); root = null; } };
}
