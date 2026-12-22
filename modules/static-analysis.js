// Only source-dependent facts live here. No card, script tree, live status or chat references.
import {
  analyzeMutationObservers, analyzeSetIntervals, analyzeBackdropFilters, analyzeExternalFonts,
  analyzeAnimationLoops, analyzeRenderResources, verifyHotPathEvidence,
} from "./blackhole-risk-classifier.js";

const clone = value => typeof structuredClone === "function"
  ? structuredClone(value) : JSON.parse(JSON.stringify(value));

// Keys are short tuples of primitives. Exact comparison also covers same-length edits.
export function sourceCache(limit, maxChars) {
  const rows = [];
  let chars = 0;
  return {
    get(key) {
      const i = rows.findIndex(row => key.length === row.key.length && key.every((x, j) => x === row.key[j]));
      if (i < 0) return;
      const [hit] = rows.splice(i, 1);
      rows.push(hit);
      return clone(hit.value);
    },
    put(key, value) {
      const size = key.reduce((n, x) => n + (typeof x === "string" ? x.length : 0), 0);
      if (size > maxChars || !limit) return value;
      while (rows.length >= limit || chars + size > maxChars) chars -= rows.shift().size;
      rows.push({ key, value: clone(value), size });
      chars += size;
      return value;
    },
  };
}

const scripts = sourceCache(64, 3 * 1024 * 1024);

export function analyzeSource(text, enabled, parentDoc) {
  const hotPathEvidence = verifyHotPathEvidence(text, { hostEnabled: enabled });
  // Expanded callback bodies are temporary inputs, never needed by report consumers.
  for (const sub of hotPathEvidence.subscriptions) delete sub.code;
  return {
    hotPathEvidence,
    moAnalysis: analyzeMutationObservers(text, { hasSeparateParentDoc: parentDoc }),
    intervalAnalysis: analyzeSetIntervals(text),
    backdropAnalysis: analyzeBackdropFilters(text),
    fontAnalysis: analyzeExternalFonts(text),
    rafAnalysis: analyzeAnimationLoops(text),
    renderResources: analyzeRenderResources(text),
  };
}

export function readSource(text, enabled = true, parentDoc = false) {
  const key = [text, enabled, parentDoc];
  return scripts.get(key) ?? scripts.put(key, analyzeSource(...key));
}

// Sequential pass. Spawn at most one worker, only for large misses, and release on completion.
export function analysisPass(win, signal) {
  let worker;
  let unavailable = typeof win?.Worker !== "function";
  function close() {
    worker?.terminate();
    worker = null;
  }
  function request(key) {
    return new Promise((resolve, reject) => {
      const finish = (fn, value) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        fn(value);
      };
      const abort = () => finish(reject, signal.reason || new Error("cancelled"));
      const timer = setTimeout(() => finish(reject, new Error("脚本静态分析超时")), 30000);
      signal?.addEventListener("abort", abort, { once: true });
      worker.onmessage = ({data}) => data.error ? finish(reject, new Error(data.error)) : finish(resolve, data.result);
      worker.onerror = worker.onmessageerror = event => {
        event.preventDefault?.();
        finish(resolve, null);
      };
      try { worker.postMessage(key); } catch { finish(resolve, null); }
    });
  }
  async function read(text, enabled = true, parentDoc = false) {
    if (signal?.aborted) throw signal.reason;
    const key = [text, enabled, parentDoc];
    const hit = scripts.get(key);
    if (hit) return hit;
    if (!unavailable && text.length >= 65536) {
      try {
        worker ??= new win.Worker(new URL("./static-analysis-worker.js", import.meta.url), { type: "module" });
      } catch { unavailable = true; }
      if (worker) {
        const result = await request(key);
        if (signal?.aborted) throw signal.reason;
        if (result) return scripts.put(key, result);
        // A host can expose Worker but refuse module loading.
        unavailable = true;
        close();
      }
    }
    return scripts.put(key, analyzeSource(...key));
  }
  return { read, close };
}
