// Freesia Turbo: experimental *display-only* fake streaming.
// All provider requests remain SSE/stream:true. Default OFF; incompatible hosts fail closed.
// TT v2.5.1 has an instance-level writeMesText() seam: preserve the native
// per-frame state/reasoning path and suppress ONLY its expensive HTML preview.
const PREF = "fakeStreamDisplayExperiment";

export function createFakeStreamDisplay({ getContext, settingsStore, onStatusChange = () => {} }) {
  let enabled = settingsStore?.get(PREF, false) === true;
  let disposed = false, binding = null, active = null;
  let reason = "尚未检测流式处理器", lastResult = null;
  const seen = new WeakSet();

  const context = () => { try { return getContext?.() ?? null; } catch (_) { return null; } };
  const snapshot = () => ({ enabled, active: Boolean(active), reason, lastResult: lastResult && { ...lastResult } });
  const notify = () => { try { onStatusChange(snapshot()); } catch (_) {} };

  // Restore only the slots we still own. No prototype/fetch/DOM mutation.
  function restore() {
    if (!active) return;
    const h = active;
    active = null;
    if (h.reasoningPatch) {
      const { handler, original, wrapper, hadOwn } = h.reasoningPatch;
      if (handler.updateDom === wrapper) {
        try {
          if (hadOwn) handler.updateDom = original;
          else delete handler.updateDom;
        } catch (_) { /* best effort */ }
      }
    }
    for (const [key, old] of h.patches) {
      if (h.p[key] !== old.replacement) continue; // another extension took over
      try {
        if (old.hadOwn) h.p[key] = old.original;
        else delete h.p[key];
      } catch (_) { /* never overwrite a later plugin's patch */ }
    }
    lastResult = { ...h.stats };
    reason = h.stats.state === "completed" ? "本轮完成，等待下一次生成" :
      h.stats.state === "stopped" ? "本轮停止，已尝试恢复部分回复" :
      h.stats.state === "error" ? "发生传输异常，已交由原生流程收尾" :
      "已还原酒馆原生流式显示";
    notify();
  }

  function patch(p, overrides, stats, mode) {
    const patches = new Map();
    try {
      for (const [key, replacement] of Object.entries(overrides)) {
        const hadOwn = Object.prototype.hasOwnProperty.call(p, key);
        // writeMesText is the sole native TT instance property that we replace.
        if (hadOwn && key !== "writeMesText") throw Error("已有第三方处理器");
        const original = p[key];
        if (typeof original !== "function" || !Object.isExtensible(p)) throw Error("不可接管");
        p[key] = replacement;
        if (p[key] !== replacement) throw Error("不可写入");
        patches.set(key, { hadOwn, original, replacement });
      }
    } catch (_) {
      for (const [key, old] of patches) {
        if (p[key] !== old.replacement) continue;
        if (old.hadOwn) p[key] = old.original;
        else delete p[key];
      }
      reason = "无法安全接管（方法已占用或不可写），保留原生模式";
      notify();
      return false;
    }
    active = { p, patches, stats, mode };
    reason = mode === "tt" ? "TT 专用假流式生效：保留原生状态更新，仅暂停正文 HTML 预览" :
      "ST 假流式生效：后台正常收字，结束时渲染正文";
    notify();
    return true;
  }

  function attach() {
    if (!enabled || disposed || active) return;
    const ctx = context(), p = ctx?.streamingProcessor;
    if (!p || typeof p !== "object" || seen.has(p)) return;
    seen.add(p);
    const progressOriginal = p.onProgressStreaming;
    const stopOriginal = p.onStopStreaming;
    const errorOriginal = p.onErrorStreaming;
    const progressSource = typeof progressOriginal === "function" ? Function.prototype.toString.call(progressOriginal) : "";
    const id = p.messageId, chat = ctx?.chat, message = chat?.[id];
    const valid = p.type !== "impersonate" && Number.isInteger(id) && id >= 0 &&
      Boolean(message && ctx?.eventSource) &&
      typeof p.result === "string" &&
      typeof progressOriginal === "function" && progressOriginal.length >= 2 &&
      typeof stopOriginal === "function" && typeof errorOriginal === "function" &&
      typeof p.continueMessage === "string" &&
      !Object.prototype.hasOwnProperty.call(p, "onProgressStreaming") &&
      !Object.prototype.hasOwnProperty.call(p, "onStopStreaming") &&
      !Object.prototype.hasOwnProperty.call(p, "onErrorStreaming");
    if (!valid) {
      reason = "当前版本或第三方扩展方法结构不兼容，保留原生模式";
      notify(); return;
    }
    const sameMessage = (allowStopped = false) => {
      const now = context();
      const owner = now?.streamingProcessor;
      return (owner === p || (allowStopped && !owner)) &&
        now?.chat === chat && now.chat?.[id] === message &&
        (p.type !== "swipe" && p.type !== "continue" || message.swipe_id === originalSwipe);
    };
    const originalSwipe = message.swipe_id;
    const stats = {
      mode: "unknown", skippedFrames: 0, skippedReasoningDom: 0,
      finalReasoningDom: 0, finalPasses: 0, abnormalFlushes: 0, state: "running",
    };
    const getRaw = () => String(p.continueMessage || "") + String(p.result || "");
    let stoppedFlushed = false;
    const flushOnStop = () => {
      if (stoppedFlushed) return;
      stoppedFlushed = true;
      const text = getRaw();
      if (!p.result || !sameMessage(true)) return;
      stats.abnormalFlushes++;
      stats.finalPasses++;
      // The native onStopStreaming is synchronous. Do not change its signature.
      // Schedule a single final formatting pass with captured data; never
      // revive a switched-chat/swipe generation after the microtask boundary.
      void Promise.resolve().then(async () => {
        if (sameMessage(true)) await progressOriginal.call(p, id, text, true);
      }).catch(e => console.warn("[Freesia Turbo fake-stream] stop flush failed", e));
    };
    const commonStop = function (...args) {
      const wasFinished = Boolean(p.isFinished);
      const returnValue = stopOriginal.apply(this, args);
      if (!wasFinished) {
        stats.state = "stopped";
        flushOnStop();
        restore();
      }
      return returnValue;
    };

    // TT 2.5.1: intermediate onProgressStreaming() updates chat.mes, timing,
    // reasoning, swipe state; HTML writes go through this.writeMesText().
    // Hiding the DOM after render would NOT save the regex cost.
    const writerOriginal = p.writeMesText;
    const writerSource = typeof writerOriginal === "function" ? Function.prototype.toString.call(writerOriginal) : "";
    const isTT = typeof writerOriginal === "function" &&
      progressSource.includes("this.writeMesText(") &&
      progressSource.includes("replaceTransientMesTextHtmlWithRuntimePolicy(") &&
      progressSource.includes("messageFormatting(") &&
      writerSource.includes("writeStreamingMesText(") &&
      writerSource.includes("chatSurface.getMessageElement(");

    if (isTT) {
      stats.mode = "tt";
      const writer = function (messageId, text) {
        if (messageId !== id || !sameMessage()) {
          // A stale token must never render into a newly selected chat/swipe.
          restore();
          return undefined;
        }
        stats.skippedFrames++;
        // Intentionally no formatting or DOM mutation.
      };
      const progress = async function (messageId, text, isFinal) {
        if (!sameMessage() || messageId !== id) {
          restore();
          return undefined;
        }
        if (isFinal === true) {
          stats.finalPasses++;
          stats.state = "completed";
          try { return await progressOriginal.apply(this, arguments); }
          finally { restore(); }
        }
        // Keep TT's canonical chat state, reasoning processing and metadata.
        return progressOriginal.apply(this, arguments);
      };
      const error = async function (...args) {
        stats.state = "error";
        try {
          // The native TT error handler waits for chatSurface.finishContent.
          // If the throttled last chunk was not committed to chat.mes, apply
          // it through TT's own final progress before emitting finish events.
          const raw = getRaw();
          if (p.result && sameMessage() && message.mes !== raw) {
            try {
              stats.abnormalFlushes++; stats.finalPasses++;
              await progressOriginal.call(p, id, raw, true);
            } catch (e) {
              console.warn("[Freesia Turbo fake-stream] error partial flush failed", e);
            }
          }
          return await errorOriginal.apply(this, args);
        } finally { restore(); }
      };
      const attached = patch(p, { writeMesText: writer, onProgressStreaming: progress,
        onStopStreaming: commonStop, onErrorStreaming: error }, stats, "tt");
      if (!attached) return false;

      // TT's reasoning preview has its own Markdown/DOM writer. Deferring that
      // write is safe only if its method shape matches the inspected v2.5.1
      // implementation. Keep updateReasoning()/process() fully native:
      // those own canonical reasoning text, state and tool-call semantics.
      const handler = p.reasoningHandler;
      const originalReasoningDom = handler?.updateDom;
      const reasoningSource = typeof originalReasoningDom === "function"
        ? Function.prototype.toString.call(originalReasoningDom) : "";
      if (handler && typeof originalReasoningDom === "function" &&
          !Object.prototype.hasOwnProperty.call(handler, "updateDom") &&
          Object.isExtensible(handler) &&
          reasoningSource.includes("createStreamingMessageFormatter(") &&
          reasoningSource.includes("messageFormatting(") &&
          reasoningSource.includes("messageReasoningContentDom")) {
        const reasoningDom = function (messageId, options = {}) {
          if (options?.final === true) {
            stats.finalReasoningDom++;
            return originalReasoningDom.apply(this, arguments);
          }
          if (messageId !== id || !sameMessage()) {
            restore();
            return undefined;
          }
          stats.skippedReasoningDom++;
          // No reasoning Markdown formatting or DOM updates until final.
        };
        try {
          handler.updateDom = reasoningDom;
          if (handler.updateDom === reasoningDom && active?.p === p) {
            active.reasoningPatch = { handler, original: originalReasoningDom,
              wrapper: reasoningDom, hadOwn: false };
            reason = "TT 假流式生效：正文和思考预览均延迟（思考正则仍为原生）";
            notify();
          } else if (handler.updateDom === reasoningDom) {
            delete handler.updateDom;
          }
        } catch (_) {
          if (handler.updateDom === reasoningDom) delete handler.updateDom;
        }
      }
      return true;
    }

    // ST fallback: no instance writer, so we must skip intermediate
    // onProgressStreaming(). The saved native result remains in the generator.
    const isST = !writerOriginal && progressSource.includes("messageFormatting(") &&
      progressSource.includes("this.messageTextDom.innerHTML");
    if (!isST) {
      reason = "TT/ST 流式渲染实现无法识别，不做破坏性兼容";
      notify(); return;
    }
    stats.mode = "st";
    const progress = async function (messageId, text, isFinal) {
      if (!sameMessage() || messageId !== id) {
        restore();
        return undefined;
      }
      if (isFinal === true) {
        stats.finalPasses++; stats.state = "completed";
        try { return await progressOriginal.apply(this, arguments); }
        finally { restore(); }
      }
      stats.skippedFrames++;
      return undefined;
    };
    const error = function (...args) {
      const text = getRaw();
      stats.state = "error";
      restore();
      const result = errorOriginal.apply(this, args);
      if (p.result && sameMessage(true)) {
        stats.abnormalFlushes++; stats.finalPasses++;
        void Promise.resolve().then(async () => {
          if (sameMessage()) await progressOriginal.call(p, id, text, true);
        }).catch(e => console.warn("[Freesia Turbo fake-stream] partial render failed", e));
      }
      return result;
    };
    return patch(p, { onProgressStreaming: progress, onStopStreaming: commonStop,
      onErrorStreaming: error }, stats, "st");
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
  function boot() {
    if (!enabled || disposed) return false;
    const ctx = context(), emitter = ctx?.eventSource;
    const event = ctx?.eventTypes?.STREAM_TOKEN_RECEIVED ??
      ctx?.event_types?.STREAM_TOKEN_RECEIVED ?? "stream_token_received";
    if (!emitter?.on) {
      reason = "等待酒馆流式事件系统就绪"; notify(); return false;
    }
    if (binding?.emitter === emitter && binding.event === event) return true;
    unbind();
    const listener = () => {
      try { attach(); }
      catch (e) {
        if (active) restore();
        reason = "安全回退：" + String(e?.message || e); notify();
      }
    };
    try {
      const unsubscribe = emitter.on(event, listener);
      binding = { emitter, event, listener, unsubscribe };
      reason = "实验已开启，等待下一次流式生成";
      notify();
      return true;
    } catch (_) {
      reason = "订阅原生流式事件失败"; notify(); return false;
    }
  }
  function setEnabled(nextValue) {
    if (disposed) return false;
    const next = nextValue === true;
    if (next && !enabled && context()?.streamingProcessor) {
      reason = "当前正在生成，请结束后再开启"; notify(); return false;
    }
    enabled = next;
    settingsStore?.set(PREF, next);
    if (enabled) boot();
    else {
      unbind(); restore();
      reason = "已关闭，已恢复原生流式渲染"; notify();
    }
    return true;
  }
  function destroy() {
    disposed = true; enabled = false;
    unbind(); restore();
  }
  return { boot, setEnabled, snapshot, destroy };
}
