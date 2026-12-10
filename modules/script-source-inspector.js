// Freesia Turbo · modules/script-source-inspector.js (v1.2.3)
// 零侵入原始脚本偏移取证器（仅在测速结束后异步运行，不修改酒馆任何核心文件，零加载期开销）
// 用于自动核查浏览器实际加载的 /lib.js（及任意同源热点脚本）：
//   - 计算精确字节数、字符数、SHA-256 哈希（方便直接与本地 public/lib.js 比对）
//   - 检查 HTTP SourceMap 头与文件末尾 //# sourceMappingURL=
//   - 直接基于未格式化原始文本定位 charPosition 与 line:col 偏移，截取上下文并推导所属函数/事件监听器

export function createScriptSourceInspector({ win = window, getNativeFetch } = {}) {
  const fileCache = new Map();

  async function sha256Hex(buffer) {
    try {
      if (!win.crypto?.subtle) return "unavailable";
      const hashBuf = await win.crypto.subtle.digest("SHA-256", buffer);
      const arr = new Uint8Array(hashBuf);
      let hex = "";
      for (let i = 0; i < arr.length; i++) hex += arr[i].toString(16).padStart(2, "0");
      return hex;
    } catch (_) {
      return "unavailable";
    }
  }

  function buildLineStarts(text) {
    const starts = [0];
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) starts.push(i + 1);
    }
    return starts;
  }

  function offsetToLineCol(lineStarts, offset) {
    const clamped = Math.max(0, offset);
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= clamped) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, col: clamped - lineStarts[lo] + 1 };
  }

  function lineColToOffset(lineStarts, textLen, line, col) {
    if (!Number.isFinite(line) || line < 1) return null;
    const idx = line - 1;
    if (idx >= lineStarts.length) return null;
    const base = lineStarts[idx];
    const c = Number.isFinite(col) && col >= 1 ? col - 1 : 0;
    return Math.min(textLen, base + c);
  }

  function inferNearbySymbol(text, offset) {
    const lookBack = text.slice(Math.max(0, offset - 600), offset);
    const patterns = [
      /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
      /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function|\([^)]*\)\s*=>)/g,
      /([A-Za-z_$][\w$.]{1,40})\s*=\s*(?:async\s+)?function\s*\(/g,
      /\.prototype\.([A-Za-z_$][\w$]*)\s*=/g,
      /([A-Za-z_$][\w$]*)\s*:\s*(?:async\s+)?function\s*\(/g,
    ];
    let best = { name: "", dist: Infinity };
    for (const re of patterns) {
      let m;
      while ((m = re.exec(lookBack)) !== null) {
        const dist = lookBack.length - m.index;
        if (dist < best.dist) best = { name: m[1], dist };
      }
    }
    const windowStr = text.slice(Math.max(0, offset - 180), Math.min(text.length, offset + 220));
    const hints = [];
    if (/onsuccess|onerror|oncomplete|IDB|indexedDB/i.test(windowStr)) hints.push("IndexedDB回调/事务");
    if (/localforage/i.test(text.slice(Math.max(0, offset - 2500), Math.min(text.length, offset + 2500)))) {
      hints.push("localForage库区间");
    }
    if (/addEventListener|dispatchEvent/i.test(windowStr)) hints.push("DOM事件监听");
    if (/innerHTML|appendChild|querySelector|createElement/i.test(windowStr)) hints.push("DOM操作");
    if (/Promise|resolve|reject|then\(/i.test(windowStr)) hints.push("Promise微任务链路");
    return {
      nearestFunction: best.name || "(anonymous/minified)",
      nearestFuncDistanceChars: Number.isFinite(best.dist) ? best.dist : null,
      contextHints: hints,
    };
  }

  async function loadScriptRaw(urlPath) {
    const raw = String(urlPath || "").trim();
    if (!raw || /^(?:blob:|data:|chrome-extension:|\[)/i.test(raw)) {
      return { status: "skipped-non-http", url: raw };
    }
    let resolved;
    try {
      const u = new URL(raw, win.location.href);
      if (u.origin !== win.location.origin) {
        return { status: "skipped-cross-origin", url: u.href };
      }
      resolved = u.pathname + u.search;
    } catch (_) {
      return { status: "invalid-url", url: raw };
    }

    if (fileCache.has(resolved)) return fileCache.get(resolved);

    const fetchFn = (typeof getNativeFetch === "function" && getNativeFetch()) || win.fetch.bind(win);
    try {
      const res = await fetchFn(resolved, { cache: "force-cache", credentials: "same-origin" });
      if (!res || !res.ok) {
        const fail = { status: `http-${res?.status || "error"}`, url: resolved };
        fileCache.set(resolved, fail);
        return fail;
      }
      const buf = await res.arrayBuffer();
      const dec = new win.TextDecoder("utf-8", { fatal: false });
      const text = dec.decode(buf);
      const sha256 = await sha256Hex(buf);
      const headerMap = res.headers?.get?.("SourceMap") || res.headers?.get?.("X-SourceMap") || "";
      const tail = text.slice(-512);
      const tailMatch = tail.match(/\/\/[#@]\s*sourceMappingURL\s*=\s*(\S+)/);
      const sourceMappingUrl = headerMap || (tailMatch ? tailMatch[1] : "");
      const lineStarts = buildLineStarts(text);
      const record = {
        status: "ok",
        url: resolved,
        byteLength: buf.byteLength,
        charLength: text.length,
        lineCount: lineStarts.length,
        sha256,
        hasSourceMap: Boolean(sourceMappingUrl),
        sourceMappingUrl: sourceMappingUrl || null,
        text,
        lineStarts,
      };
      fileCache.set(resolved, record);
      return record;
    } catch (err) {
      const fail = {
        status: "fetch-error",
        url: resolved,
        errorName: String(err?.name || "Error"),
        errorReason: String(err?.message || err).slice(0, 120),
      };
      fileCache.set(resolved, fail);
      return fail;
    }
  }

  function sliceAtOffset(fileRec, { charPos = null, line = null, col = null, label = "" }) {
    if (!fileRec || fileRec.status !== "ok") {
      return { label, status: fileRec?.status || "unavailable", charPos, line, col };
    }
    const offset =
      Number.isFinite(charPos) && charPos >= 0
        ? Math.min(fileRec.charLength, Math.floor(charPos))
        : lineColToOffset(fileRec.lineStarts, fileRec.charLength, line, col);
    if (offset === null) {
      return { label, status: "offset-out-of-range", charPos, line, col };
    }
    const lc = offsetToLineCol(fileRec.lineStarts, offset);
    const before = fileRec.text.slice(Math.max(0, offset - 220), offset).replace(/\r?\n/g, "\\n");
    const after = fileRec.text.slice(offset, Math.min(fileRec.charLength, offset + 260)).replace(/\r?\n/g, "\\n");
    const sym = inferNearbySymbol(fileRec.text, offset);
    return {
      label,
      status: "resolved",
      rawCharOffset: offset,
      line: lc.line,
      col: lc.col,
      nearestFunction: sym.nearestFunction,
      nearestFuncDistanceChars: sym.nearestFuncDistanceChars,
      contextHints: sym.contextHints,
      snippetBefore: before,
      snippetAfter: after,
    };
  }

  async function inspectUrlOffsets(url, specs = []) {
    const fileRec = await loadScriptRaw(url);
    const slices = specs.map((sp) => sliceAtOffset(fileRec, sp));
    const distances = [];
    for (let i = 0; i < slices.length; i++) {
      for (let j = i + 1; j < slices.length; j++) {
        if (Number.isFinite(slices[i].rawCharOffset) && Number.isFinite(slices[j].rawCharOffset)) {
          const diff = slices[j].rawCharOffset - slices[i].rawCharOffset;
          if (Math.abs(diff) <= 2000) {
            distances.push({
              from: slices[i].label || `@${slices[i].rawCharOffset}`,
              to: slices[j].label || `@${slices[j].rawCharOffset}`,
              charDelta: diff,
              sameLine: slices[i].line === slices[j].line,
            });
          }
        }
      }
    }
    return {
      url: fileRec.url || url,
      status: fileRec.status,
      byteLength: fileRec.byteLength ?? null,
      charLength: fileRec.charLength ?? null,
      lineCount: fileRec.lineCount ?? null,
      sha256: fileRec.sha256 ?? null,
      hasSourceMap: Boolean(fileRec.hasSourceMap),
      sourceMappingUrl: fileRec.sourceMappingUrl || null,
      offsets: slices,
      nearbyOffsetRelations: distances,
    };
  }

  function parseStackLine(line) {
    const m = String(line || "").match(/(\/[^\s):]+?\.m?js):(\d+):(\d+)/i);
    if (!m) return null;
    return { url: m[1], line: Number(m[2]), col: Number(m[3]) };
  }

  async function inspectDiagnosticsAsync(diag) {
    if (!diag) return null;
    const targets = new Map();
    const addTarget = (url, spec) => {
      if (!url || !url.startsWith("/") || /\/Freesia-Turbo\//i.test(url)) return;
      let m = targets.get(url);
      if (!m) {
        m = new Map();
        targets.set(url, m);
      }
      const k = `${spec.charPos ?? ""}|${spec.line ?? ""}|${spec.col ?? ""}`;
      if (!m.has(k) && m.size < 12) m.set(k, spec);
    };

    const loafFrames = diag.forensicEvidence?.longFrames || [];
    for (const f of loafFrames) {
      for (const sc of f.scripts || []) {
        if ((sc.durationMs || 0) >= 20 && sc.source && sc.source.startsWith("/")) {
          addTarget(sc.source, {
            charPos: Number.isFinite(sc.sourceCharPosition) ? sc.sourceCharPosition : null,
            line: Number.isFinite(sc.sourceLineNumber) ? sc.sourceLineNumber : null,
            col: Number.isFinite(sc.sourceColumnNumber) ? sc.sourceColumnNumber : null,
            label: `LoAF ${sc.invoker || sc.invokerType || "script"} (${Math.round(sc.durationMs)}ms)`,
          });
        }
      }
    }

    const idbEntries = diag.internalAnalysis?.chatLoad?.indexedDB?.entries || [];
    for (const e of idbEntries) {
      for (const line of e.stack || []) {
        const parsed = parseStackLine(line);
        if (parsed) {
          addTarget(parsed.url, {
            line: parsed.line,
            col: parsed.col,
            label: `IDB ${e.op} ${e.dbName}.${e.storeName}`,
          });
          break;
        }
      }
      for (const cb of e.callbacks || []) {
        for (const line of cb.stack || []) {
          const parsed = parseStackLine(line);
          if (parsed) {
            addTarget(parsed.url, {
              line: parsed.line,
              col: parsed.col,
              label: `IDB回调 ${cb.callbackType} (${Math.round(cb.executionMs)}ms)`,
            });
            break;
          }
        }
      }
    }

    const reflowEntries = diag.internalAnalysis?.browserRender?.forcedReflow?.entries || [];
    for (const rf of reflowEntries) {
      if ((rf.durationMs || 0) < 5) continue;
      for (const line of rf.stack || []) {
        const parsed = parseStackLine(line);
        if (parsed) {
          addTarget(parsed.url, {
            line: parsed.line,
            col: parsed.col,
            label: `ForcedReflow ${rf.label} (${rf.durationMs}ms)`,
          });
          break;
        }
      }
    }

    const urls = Array.from(targets.keys()).slice(0, 6);
    if (urls.length === 0) {
      return { status: "no-targets", inspectedAt: new Date().toISOString(), scripts: [] };
    }

    const scripts = [];
    for (const u of urls) {
      const specs = Array.from(targets.get(u).values());
      scripts.push(await inspectUrlOffsets(u, specs));
    }
    return {
      status: "resolved",
      inspectedAt: new Date().toISOString(),
      note: "基于浏览器当前实际加载的未格式化原始脚本提取偏移与 SHA-256，可直接与本地文件比对；绝不修改酒馆核心文件。",
      scripts,
    };
  }

  return {
    inspectUrlOffsets,
    inspectDiagnosticsAsync,
    clearCache: () => fileCache.clear(),
  };
}
