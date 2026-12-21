// Experimental: receive native SSE normally, defer only message display formatting.
// SillyTavern's StreamingProcessor is an internal API. Fail closed on unknown forks.
const PREF = "fakeStreamDisplayExperiment";

export function createFakeStreamDisplay({ getContext, settingsStore, onStatusChange = () => {} }) {
  let enabled = settingsStore?.get(PREF, false) === true;
  let disposed = false, binding = null, active = null;
  let reason = "尚未检测流式处理器", lastResult = null;
  const seen = new WeakSet();
  const context = () => { try { return getContext?.() ?? null; } catch (_) { return null; } };
  const snapshot = () => ({ enabled, active: Boolean(active), reason, lastResult: lastResult && { ...lastResult } });
  const notify = () => { try { onStatusChange(snapshot()); } catch (_) {} };

  function restore() {
    if (!active) return;
    const h = active; active = null;
    if (h.p.onProgressStreaming === h.progress) {
      if (h.ownProgress) h.p.onProgressStreaming = h.originalProgress;
      else delete h.p.onProgressStreaming;
    }
    if (h.p.onErrorStreaming === h.error) {
      if (h.ownError) h.p.onErrorStreaming = h.originalError;
      else delete h.p.onErrorStreaming;
    }
    lastResult = { ...h.stats };
    reason = h.stats.state === "completed" ? "本轮完成，等待下一次流式生成" :
             h.stats.state === "error" ? "生成异常：已尝试显示接收的部分回复" :
             "已恢复酒馆原生显示";
    notify();
  }
  function unbind() {
    if (!binding) return;
    const { emitter, event, listener, unsubscribe } = binding;
    binding = null;
    try {
      if (typeof unsubscribe === "function") unsubscribe();
      else if (typeof emitter.removeListener === "function") emitter.removeListener(event, listener);
      else emitter.off?.(event, listener);
    } catch (_) {}
  }
  function attach() {
    if (!enabled || disposed || active) return;
    const ctx = context(), p = ctx?.streamingProcessor;
    if (!p || typeof p !== "object" || active?.p === p || seen.has(p)) return;
    seen.add(p);
    const originalProgress = p.onProgressStreaming, originalError = p.onErrorStreaming;
    // Guarded signature from current ST. Don't patch an unknown TT implementation,
    // other extension's own override, or impersonation textarea generation.
    if (p.type === "impersonate" || !Number.isInteger(p.messageId) || p.messageId < 0 ||
        typeof originalProgress !== "function" || originalProgress.length < 2 ||
        typeof originalError !== "function" || typeof p.result !== "string" ||
        !String(originalProgress).includes("messageFormatting(") ||
        Object.hasOwn(p, "onProgressStreaming") || Object.hasOwn(p, "onErrorStreaming") ||
        !Object.isExtensible(p)) {
      reason = "内部接口不匹配或已被其他扩展接管，已回退原生显示";
      notify();
      return;
    }
    const id = p.messageId, chat = ctx.chat, msg = chat?.[id];
    if (!msg || !ctx.eventSource) {
      reason = "消息尚未就绪，已回退原生显示";
      notify();
      return;
    }
    const sameMessage = () => {
      const now = context();
      return now?.chat === chat && now.chat?.[id] === msg;
    };
    const stats = { skippedFrames: 0, finalPasses: 0, abnormalFlushes: 0, state: "running" };
    const progress = async function (messageId, text, isFinal) {
      if (isFinal === true) {
        stats.finalPasses++;
        stats.state = "completed";
        try { return await originalProgress.apply(this, arguments); }
        finally { if (active?.p === p) restore(); }
      }
      // Native generator still consumes every chunk, maintains result/reasoning/
      // tool calls, and emits STREAM_TOKEN_RECEIVED. We suppress only the heavy
      // intermediate message-formatting call (including its DOM replacement).
      stats.skippedFrames++;
      return undefined;
    };
    const error = function (...args) {
      // On failure preserve synchronous native abort/unlock semantics. Render
      // the partial response once afterwards, only if chat/message still match.
      const raw = String(p.continueMessage || "") + String(p.result || "");
      const flush = raw.length > 0 && sameMessage();
      stats.state = "error";
      if (flush) stats.abnormalFlushes++;
      if (active?.p === p) restore();
      let result;
      try { result = originalError.apply(this, args); }
      finally {
        if (flush) void Promise.resolve().then(() => {
          if (sameMessage()) return originalProgress.call(p, id, raw, true);
        }).catch(e => console.warn("[Freesia Turbo fake-stream] partial render failed", e));
      }
      return result;
    };
    const ownProgress = Object.hasOwn(p, "onProgressStreaming");
    const ownError = Object.hasOwn(p, "onErrorStreaming");
    try {
      p.onProgressStreaming = progress;
      p.onErrorStreaming = error;
      if (p.onProgressStreaming !== progress || p.onErrorStreaming !== error) throw Error("not writable");
    } catch (_) {
      if (p.onProgressStreaming === progress) {
        if (ownProgress) p.onProgressStreaming = originalProgress;
        else delete p.onProgressStreaming;
      }
      if (p.onErrorStreaming === error) {
        if (ownError) p.onErrorStreaming = originalError;
        else delete p.onErrorStreaming;
      }
      reason = "无法安全替换本轮处理器，已回退原生显示";
      notify();
      return;
    }
    active = { p, originalProgress, originalError, progress, error, ownProgress, ownError, stats };
    reason = "假流式已接管：后台继续收字，完成后一次性渲染";
    notify();
  }
  function boot() {
    if (!enabled || disposed) return false;
    const ctx = context(), emitter = ctx?.eventSource;
    const event = ctx?.eventTypes?.STREAM_TOKEN_RECEIVED ??
                  ctx?.event_types?.STREAM_TOKEN_RECEIVED ?? "stream_token_received";
    if (!emitter?.on) {
      reason = "等待酒馆事件系统就绪"; notify(); return false;
    }
    if (binding?.emitter === emitter && binding.event === event) return true;
    unbind();
    const listener = () => {
      try { attach(); }
      catch (e) {
        if (active) restore();
        reason = "接管异常，已回退原生显示：" + String(e?.message || e);
        notify();
      }
    };
    try {
      const unsubscribe = emitter.on(event, listener);
      binding = { emitter, event, listener, unsubscribe };
      reason = "已开启实验，等待下次流式生成";
      notify();
      return true;
    } catch (_) {
      reason = "无法订阅流式事件，已回退原生显示"; notify(); return false;
    }
  }
  function setEnabled(nextValue) {
    if (disposed) return false;
    const next = nextValue === true;
    if (next && !enabled && context()?.streamingProcessor) {
      reason = "请在本轮生成结束后开启，避免中途接管";
      notify();
      return false;
    }
    enabled = next;
    settingsStore?.set(PREF, next);
    if (enabled) boot();
    else {
      unbind(); restore();
      reason = "已关闭，已还原酒馆原生显示"; notify();
    }
    return true;
  }
  function destroy() {
    disposed = true; enabled = false;
    unbind(); restore();
  }
  return { boot, setEnabled, snapshot, destroy };
}
