// Freesia Turbo · modules/blackhole-risk-classifier.js (Blackhole Radar 2.0.6)
// 性能黑洞雷达诊断校准与风险分类引擎：
//   - 任务 1：基于实际源码 SHA-256 的已核验评估记录（verified-assessments.json）匹配与源码变更失效重检
//   - 任务 2：MutationObserver 四维诊断（监听范围 / 回调执行成本 / 调度方式 / 生命周期 + 重复扫描识别）
//   - 任务 3：脚本启用、子模块声明、加载与运行状态七态分离（杜绝将「按需待命」标成「已开启」）
//   - 任务 4：性能风险 / 兼容性风险 / 安全及行为风险 / 外部资源依赖严格分栏（互不污染性能高危判定）
//   - 任务 5：静态性能特征校准（Observer 静态声明数≠活跃数、setInterval 面板生命周期、backdrop-filter 场景上下文、外链字体归入资源依赖）
//   - 任务 6：高危性能问题八要素证据链核验（无法证实调用链一律标「静态线索，尚未验证实际调用。」）

export const EXECUTION_STATUS_MAP = Object.freeze({
  host_enabled: { code: "host_enabled", label: "宿主已开启", meaning: "酒馆助手中的父脚本处于启用状态" },
  submodule_declared: { code: "submodule_declared", label: "子模块已声明", meaning: "源码中存在子模块定义" },
  submodule_loaded: { code: "submodule_loaded", label: "子模块已加载", meaning: "已执行加载流程" },
  submodule_running: { code: "submodule_running", label: "子模块运行中", meaning: "已确认正在执行" },
  on_demand_standby: { code: "on_demand_standby", label: "按需待命", meaning: "当前未执行，需要时才加载" },
  disabled: { code: "disabled", label: "未开启", meaning: "宿主脚本或独立脚本未启用" },
  unknown: { code: "unknown", label: "状态未知", meaning: "无法通过现有证据确定" },
});

export const STEALTH_SUBMODULE_STATUS_NOTE =
  "界面开关关闭，但父脚本具有调用该子模块的能力；当前是否实际运行，需要进一步确认。";

export const UNVERIFIED_STATIC_CLUE_NOTE = "静态线索，尚未验证实际调用。";

const BUILTIN_VERIFIED_FALLBACK_RECORDS = [
  {
    "scriptName": "Freesia Regex Manager · 正则侠 v1.4.1",
    "version": "1.4.1",
    "sha256": "56877ab53ccc6e7dbfff6bd296f090db8feecbc0178b43dc51d1817527bc57de",
    "conclusion": "verified_normal",
    "conclusionLabel": "已核验正常（无明显性能负担）",
    "basis": "经 Gemini 独立源码核验：1) 菜单挂载观察器 this.menuObserver 监听 doc.body 仅等待 #extensionsMenu 挂载完成后立即 disconnect()，并带有 15s 超时自动断开兜底；2) 主题同步观察器仅监听 documentElement/body 自身 style/class 属性，未启用 subtree: true；3) CHAT_CHANGED 等事件订阅仅在管理窗口可见 (this.window.visible) 时经 180ms 防抖刷新面板，未执行全聊扫描或热路径 DOM 重写；4) backdrop-filter 均为 none，无常驻 setInterval 轮询。",
    "verifiedAt": "2026-12-10T21:38:00Z",
    "scope": "仅适用于 Freesia Regex Manager · 正则侠 v1.4.1 且实际源码 SHA-256 完全匹配的版本；源码变更后自动重新进入待核验与完整检测流程。"
  },
  {
    "scriptName": "正则管理 · 原生界面版 v2.10",
    "version": "2.10",
    "sha256": "038a491bc4cc175d4a2af7159644b54de06a6dafe27e3701dbc59bb340e10453",
    "conclusion": "verified_normal",
    "conclusionLabel": "已核验正常（无明显性能负担）",
    "basis": "经 Gemini 独立源码核验：1) 启动期状态提示 watcher 仅用于等待 #regex_container 出现，初始化完成后在 finishStatus() 立即 disconnect()；2) 常驻 observer 虽监听 document.body(subtree:true)，但回调严格过滤仅与 #regex_container 相关的 DOM 变更（排除自身 UI 及聊天区变动），经 100ms 防抖调度 renderExisting() 并在渲染前主动 disconnect() 防重入，卸载时完整清理；3) 不监听 CHAT_CHANGED（仅手动修改数据且无活动聊天时 emit），无常驻 setInterval 与毛玻璃开销。",
    "verifiedAt": "2026-12-10T21:38:00Z",
    "scope": "仅适用于 正则管理 · 原生界面版 v2.10 且实际源码 SHA-256 完全匹配的版本；源码变更后自动重新进入待核验与完整检测流程。"
  },
  {
    "scriptName": "Freesia CSS Editor · CodeMirror 6 文档页签版",
    "version": "CodeMirror 6 文档页签版",
    "sha256": "943c29626cb47687f372709c2195dc43dad58fcc4480ba54147113c5980aebae",
    "conclusion": "verified_normal",
    "conclusionLabel": "已核验正常（无明显性能负担）",
    "basis": "经 Gemini 独立源码核验：1) 唯一 setInterval(..., 50) 来自 CodeMirror 6 内置拖选边缘自动滚屏 setScrollSpeed()，仅在鼠标按住拖选滑出编辑器边界时临时启动，松手或离开边缘立即 clearInterval()，常态零运行；2) 菜单挂载观察器在挂载 #extensionsMenu 后立即 disconnect() 并带 10s 超时兜底；3) 样式同步观察器仅监听 head 并过滤 #custom-style；4) 不监听 CHAT_CHANGED，无常驻毛玻璃开销。",
    "verifiedAt": "2026-12-10T22:50:00Z",
    "scope": "仅适用于 Freesia CSS Editor · CodeMirror 6 文档页签版 且实际源码 SHA-256 完全匹配的版本；源码变更后自动重新进入待核验与完整检测流程。"
  }
];

let cachedVerifiedRecordsPromise = null;

/* ══════════════════════════════════════════════════════════════════
   § 1. 精确 SHA-256（优先 WebCrypto，非安全上下文 HTTP 局域网自动回退纯 JS FIPS 180-4 实现）
══════════════════════════════════════════════════════════════════ */

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function encodeUtf8Bytes(str) {
  const text = String(str ?? "");
  if (typeof TextEncoder === "function") {
    return new TextEncoder().encode(text);
  }
  const out = [];
  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < text.length) {
      const lo = text.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = ((cp - 0xd800) << 10) + (lo - 0xdc00) + 0x10000;
        i += 1;
      } else {
        cp = 0xfffd;
      }
    } else if (cp >= 0xdc00 && cp <= 0xdfff) {
      cp = 0xfffd;
    }
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return new Uint8Array(out);
}

export function computeSha256HexSync(text) {
  const bytes = encodeUtf8Bytes(text);
  const len = bytes.length;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;
  const paddedLen = (((len + 9 + 63) >> 6) << 6);
  const msg = new Uint8Array(paddedLen);
  msg.set(bytes);
  msg[len] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => x.toString(16).padStart(8, "0"))
    .join("");
}

export async function computeSha256Hex(text) {
  const bytes = encodeUtf8Bytes(text);
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle && typeof subtle.digest === "function") {
      const buf = await subtle.digest("SHA-256", bytes);
      const arr = new Uint8Array(buf);
      let hex = "";
      for (let i = 0; i < arr.length; i++) hex += arr[i].toString(16).padStart(2, "0");
      if (hex.length === 64) return hex;
    }
  } catch (_) {}
  return computeSha256HexSync(text);
}

/* ══════════════════════════════════════════════════════════════════
   § 2. 已核验记录加载与源码指纹严格匹配（绝不按脚本名称永久豁免）
══════════════════════════════════════════════════════════════════ */

export async function loadVerifiedAssessments({ overrideRecords = null, forceReload = false } = {}) {
  if (Array.isArray(overrideRecords)) return overrideRecords;
  if (!forceReload && cachedVerifiedRecordsPromise) return cachedVerifiedRecordsPromise;

  cachedVerifiedRecordsPromise = (async () => {
    if (typeof process !== "undefined" && process.versions?.node) {
      try {
        const fs = await import("node:fs/promises");
        const raw = await fs.readFile(new URL("./verified-assessments.json", import.meta.url), "utf8");
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.records)) return parsed.records;
      } catch (_) {}
    }
    if (typeof globalThis.fetch === "function") {
      try {
        const url = new URL("./verified-assessments.json", import.meta.url).href;
        const res = await globalThis.fetch(url, { cache: "no-cache" });
        if (res && res.ok) {
          const parsed = await res.json();
          if (Array.isArray(parsed?.records)) return parsed.records;
        }
      } catch (_) {}
    }
    return BUILTIN_VERIFIED_FALLBACK_RECORDS.slice();
  })();

  return cachedVerifiedRecordsPromise;
}

function normalizeScriptBaseName(name) {
  return String(name || "")
    .replace(/\s*v?\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?\s*$/i, "")
    .replace(/[\s·•\-_]+/g, "")
    .toLowerCase();
}

export function matchVerifiedAssessment(scriptName, sourceSha256, records) {
  const list = Array.isArray(records) ? records : [];
  const sha = String(sourceSha256 || "").toLowerCase();

  if (sha.length === 64) {
    for (const rec of list) {
      if (String(rec?.sha256 || "").toLowerCase() === sha) {
        return {
          status: rec.conclusion || "verified_normal",
          matched: true,
          record: rec,
          staleRecord: null,
          reason: "",
        };
      }
    }
  }

  const baseName = normalizeScriptBaseName(scriptName);
  if (baseName.length >= 4) {
    for (const rec of list) {
      const recBase = normalizeScriptBaseName(rec?.scriptName || "");
      if (recBase && (baseName === recBase || baseName.includes(recBase) || recBase.includes(baseName))) {
        return {
          status: "stale_fingerprint",
          matched: false,
          record: null,
          staleRecord: rec,
          reason: `与已核验记录「${rec.scriptName}」名称相近，但实际源码 SHA-256（${sha.slice(0, 12)}…）与已核验指纹（${String(rec.sha256 || "").slice(0, 12)}…）不一致，已重新进入完整诊断流程（不允许仅凭脚本名称豁免）。`,
        };
      }
    }
  }

  return {
    status: "unverified",
    matched: false,
    record: null,
    staleRecord: null,
    reason: "",
  };
}

/* ══════════════════════════════════════════════════════════════════
   § 3. 轻量语法感知提取工具（跳过字符串与注释，精准提取括号/花括号体与函数作用域）
══════════════════════════════════════════════════════════════════ */

function extractBalancedSegment(code, openIdx, openChar, closeChar, maxLen = 8000) {
  if (openIdx < 0 || openIdx >= code.length || code[openIdx] !== openChar) return "";
  let depth = 0;
  const endLimit = Math.min(code.length, openIdx + maxLen);
  let i = openIdx;
  while (i < endLimit) {
    const ch = code[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < endLimit) {
        if (code[i] === "\\") { i += 2; continue; }
        if (code[i] === quote) { i += 1; break; }
        i += 1;
      }
      continue;
    }
    if (ch === "/" && code[i + 1] === "/") {
      const nl = code.indexOf("\n", i + 2);
      i = nl === -1 ? endLimit : nl + 1;
      continue;
    }
    if (ch === "/" && code[i + 1] === "*") {
      const close = code.indexOf("*/", i + 2);
      i = close === -1 ? endLimit : close + 2;
      continue;
    }
    // Skip regex literals in expression positions. Quotes, braces and slashes in a
    // character class must not consume the remaining function or outer IIFE.
    if (ch === "/" && /(?:[({[=,:;!?&|>]|\breturn)\s*$/.test(code.slice(Math.max(0, i - 32), i))) {
      let inClass = false, j = i + 1;
      for (; j < endLimit && code[j] !== "\n" && code[j] !== "\r"; j++) {
        if (code[j] === "\\") j++;
        else if (code[j] === "[") inClass = true;
        else if (code[j] === "]") inClass = false;
        else if (code[j] === "/" && !inClass) break;
      }
      if (code[j] === "/") { i = j + 1; continue; }
    }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return code.slice(openIdx, i + 1);
    }
    i += 1;
  }
  return code.slice(openIdx, endLimit);
}

function splitTopLevelArgs(argListInner) {
  const args = [];
  let cur = "";
  let pDepth = 0, bDepth = 0, kDepth = 0;
  let i = 0;
  const len = argListInner.length;
  while (i < len) {
    const ch = argListInner[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      cur += ch;
      i += 1;
      while (i < len) {
        if (argListInner[i] === "\\") { cur += argListInner.slice(i, i + 2); i += 2; continue; }
        cur += argListInner[i];
        if (argListInner[i] === quote) { i += 1; break; }
        i += 1;
      }
      continue;
    }
    if (ch === "/" && argListInner[i + 1] === "/") {
      const nl = argListInner.indexOf("\n", i + 2);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (ch === "/" && argListInner[i + 1] === "*") {
      const close = argListInner.indexOf("*/", i + 2);
      i = close === -1 ? len : close + 2;
      continue;
    }
    if (ch === "(") pDepth += 1;
    else if (ch === ")") pDepth = Math.max(0, pDepth - 1);
    else if (ch === "{") bDepth += 1;
    else if (ch === "}") bDepth = Math.max(0, bDepth - 1);
    else if (ch === "[") kDepth += 1;
    else if (ch === "]") kDepth = Math.max(0, kDepth - 1);
    if (ch === "," && pDepth === 0 && bDepth === 0 && kDepth === 0) {
      args.push(cur.trim());
      cur = "";
      i += 1;
      continue;
    }
    cur += ch;
    i += 1;
  }
  if (cur.trim()) args.push(cur.trim());
  return args;
}

function collectIifeScopeRanges(code) {
  const source = String(code || "");
  const ranges = [];
  const patterns = [
    /\(\s*(?:async\s*)?\(\s*\)\s*=>\s*\{/g,
    /\(\s*(?:async\s+)?function\s*(?:[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*\{/g,
  ];
  let remaining = source.length * 4 + 120000;
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(source)) !== null) {
      const openBrace = match.index + match[0].lastIndexOf("{");
      if (remaining <= 0) break;
      const body = extractBalancedSegment(source, openBrace, "{", "}", remaining);
      remaining -= body.length;
      if (!body) continue;
      const bodyEnd = openBrace + body.length;
      if (!/^\s*\)\s*\(/.test(source.slice(bodyEnd, bodyEnd + 24))) continue;
      ranges.push({ start: match.index, end: bodyEnd });
    }
  }
  return ranges;
}

export function countInvokedIifeEntries(code) {
  return collectIifeScopeRanges(code).length;
}

function extractFunctionDefinitionsMap(code) {
  const map = new Map();
  const iifeRanges = collectIifeScopeRanges(code);
  map.scopeForPosition = (position) => {
    if (!Number.isFinite(position)) return -1;
    let best = null;
    for (const range of iifeRanges) {
      if (position < range.start || position >= range.end) continue;
      if (!best || range.end - range.start < best.end - best.start) best = range;
    }
    return best ? iifeRanges.indexOf(best) : -1;
  };
  const addDefinition = (name, definition) => {
    if (!map.has(name)) map.set(name, []);
    definition.scopeId = map.scopeForPosition(definition.index);
    map.get(name).push(definition);
  };
  const fnDeclRe = /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g;
  let m;
  while ((m = fnDeclRe.exec(code)) !== null) {
    const name = m[1];
    const openBrace = m.index + m[0].length - 1;
    const body = extractBalancedSegment(code, openBrace, "{", "}", 4000);
    if (body) addDefinition(name, { name, body, index: m.index });
  }
  const varFnRe = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\s*\([^)]*\)|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)\s*\{/g;
  while ((m = varFnRe.exec(code)) !== null) {
    const name = m[1];
    const openBrace = m.index + m[0].length - 1;
    const body = extractBalancedSegment(code, openBrace, "{", "}", 4000);
    if (body) addDefinition(name, { name, body, index: m.index });
  }
  const methodRe = /(?:^|\n)[ \t]*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^){;\n]*\)\s*\{/g;
  const kwSkip = new Set(["if", "for", "while", "switch", "catch", "function", "return", "else", "try"]);
  while ((m = methodRe.exec(code)) !== null) {
    const name = m[1];
    if (kwSkip.has(name)) continue;
    const openBrace = m.index + m[0].length - 1;
    const body = extractBalancedSegment(code, openBrace, "{", "}", 4000);
    if (body) addDefinition(name, { name, body, index: m.index });
  }
  return map;
}

function resolveFunctionDefinition(fnMap, name, position) {
  const value = fnMap.get(name);
  if (!value) return null;
  let definitions = Array.isArray(value) ? value : [value];
  if (definitions.length <= 1 || !Number.isFinite(position)) return definitions[0] || null;
  const callerScopeId = typeof fnMap.scopeForPosition === "function" ? fnMap.scopeForPosition(position) : -1;
  if (callerScopeId >= 0) {
    const sameScope = definitions.filter((definition) => definition.scopeId === callerScopeId);
    if (sameScope.length > 0) definitions = sameScope;
  }
  let best = null;
  let bestDistance = Infinity;
  for (const definition of definitions) {
    const distance = Math.abs(Number(definition.index) - position);
    if (distance < bestDistance) {
      best = definition;
      bestDistance = distance;
    }
  }
  return best;
}

function collectCallbackReferenceNames(code) {
  const refs = [];
  const seen = new Set();
  const callbackArgIndex = new Map([
    ["some", 0], ["filter", 0], ["forEach", 0], ["map", 0], ["every", 0],
    ["find", 0], ["findIndex", 0], ["reduce", 0], ["flatMap", 0], ["sort", 0],
    ["then", 0], ["catch", 0], ["finally", 0],
    ["requestAnimationFrame", 0], ["setTimeout", 0], ["setInterval", 0],
    ["queueMicrotask", 0],
  ]);
  const source = String(code || "");
  const callRe = /(?:\b[A-Za-z_$][\w$]*\s*(?:\?\.)?\s*\.\s*)?([A-Za-z_$][\w$]*)\s*\(/g;
  let m;
  while ((m = callRe.exec(source)) !== null) {
    const method = m[1];
    const open = m.index + m[0].length - 1;
    const block = extractBalancedSegment(source, open, "(", ")", 2400);
    if (!block) continue;
    const args = splitTopLevelArgs(block.slice(1, -1));
    const indexes = callbackArgIndex.has(method) ? [callbackArgIndex.get(method)] : [];
    for (const index of indexes) {
      const candidate = String(args[index] || "").trim();
      const ident = candidate.match(/^(?:async\s+)?(?:this\.)?([A-Za-z_$][\w$]*)$/);
      if (!ident) continue;
      const name = ident[1];
      if (!seen.has(name)) {
        seen.add(name);
        refs.push(name);
      }
    }
  }
  return refs;
}

function maskCodeRange(source, start, end) {
  if (end <= start) return source;
  const masked = source.slice(start, end).replace(/[^\r\n]/g, " ");
  return source.slice(0, start) + masked + source.slice(end);
}

function maskDeferredCallbackBodies(code) {
  let masked = String(code || "");
  const functionRe = /(?:async\s+)?function\s*(?:[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*\{/g;
  const functionMatches = Array.from(masked.matchAll(functionRe));
  for (let i = functionMatches.length - 1; i >= 0; i--) {
    const match = functionMatches[i];
    const prefix = masked.slice(0, match.index).trimEnd();
    const isDeclaration = prefix.length === 0 || /[;{}]$/.test(prefix);
    const isAssignedOrReturned =
      /\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*\(*\s*$/.test(prefix) ||
      /(?:this\.)?[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*=\s*\(*\s*$/.test(prefix) ||
      /(?:^|[,{;])\s*[A-Za-z_$][\w$]*\s*:\s*\(*\s*$/.test(prefix) ||
      /\breturn\s*\(*\s*$/.test(prefix);
    if (!isDeclaration && !isAssignedOrReturned) continue;
    const openBrace = match.index + match[0].lastIndexOf("{");
    const body = extractBalancedSegment(masked, openBrace, "{", "}", 60000);
    if (body) masked = maskCodeRange(masked, match.index, openBrace + body.length);
  }

  const deferredCallRe = /(?:\b[A-Za-z_$][\w$]*\s*(?:\?\.)?\s*\.\s*)?(eventOn|addEventListener|addListener|on|once|makeFirst|makeLast|subscribe)\s*\(/g;
  const calls = Array.from(masked.matchAll(deferredCallRe));
  for (let i = calls.length - 1; i >= 0; i--) {
    const match = calls[i];
    const method = match[1];
    const openParen = match.index + match[0].length - 1;
    const callBlock = extractBalancedSegment(masked, openParen, "(", ")", 6000);
    if (!callBlock) continue;
    const args = splitTopLevelArgs(callBlock.slice(1, -1));
    const callbackIndex = method === "subscribe" ? (args.length > 1 ? 1 : 0) : 1;
    const callbackArg = String(args[callbackIndex] || "");
    if (!callbackArg) continue;
    const argOffset = callBlock.indexOf(callbackArg);
    if (argOffset < 0) continue;
    const arrowIndex = callbackArg.indexOf("=>");
    if (arrowIndex >= 0) {
      const afterArrow = arrowIndex + 2;
      const braceRelative = callbackArg.indexOf("{", afterArrow);
      if (braceRelative >= 0 && callbackArg.slice(afterArrow, braceRelative).trim() === "") {
        const callbackBody = extractBalancedSegment(callbackArg, braceRelative, "{", "}", 60000);
        if (callbackBody) {
          const start = openParen + 1 + argOffset + braceRelative;
          masked = maskCodeRange(masked, start, start + callbackBody.length);
        }
      } else {
        const start = openParen + 1 + argOffset + afterArrow;
        const end = openParen + 1 + argOffset + callbackArg.length;
        masked = maskCodeRange(masked, start, end);
      }
      continue;
    }
    const functionIndex = callbackArg.indexOf("function");
    if (functionIndex >= 0) {
      const braceRelative = callbackArg.indexOf("{", functionIndex);
      if (braceRelative >= 0) {
        const callbackBody = extractBalancedSegment(callbackArg, braceRelative, "{", "}", 60000);
        if (callbackBody) {
          const start = openParen + 1 + argOffset + braceRelative;
          masked = maskCodeRange(masked, start, start + callbackBody.length);
        }
      }
    }
  }
  return masked;
}

function resolveCallbackExpandedBody(cbExpr, fnMap, maxDepth = 4, sourcePosition = 0) {
  const expr = String(cbExpr || "").trim();
  if (!expr) return { callbackName: "(anonymous)", combinedCode: "", calledNames: [] };

  const calledNames = [];
  const seenDefinitions = new Set();
  const definitions = [];
  const chunks = [expr];
  let totalChars = expr.length;
  let callbackName = "(anonymous)";
  const maxFunctions = 28;
  const maxCombinedChars = 60000;

  const appendDefinition = (name, callerPosition, frontier) => {
    if (!name || calledNames.length >= maxFunctions) return;
    const definition = resolveFunctionDefinition(fnMap, name, callerPosition);
    if (!definition || !definition.body) return;
    const definitionKey = name + "@" + definition.index;
    if (seenDefinitions.has(definitionKey)) return;
    const body = String(definition.body);
    if (totalChars + body.length > maxCombinedChars) return;
    seenDefinitions.add(definitionKey);
    definitions.push(definition);
    calledNames.push(name);
    chunks.push(body);
    totalChars += body.length;
    frontier.push({ code: body, position: definition.index });
  };

  let initialCode = expr;
  const inlineFunction = expr.match(/^\s*\(?\s*(?:async\s+)?function\s*(?:[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*\{/);
  if (inlineFunction) {
    const openBrace = inlineFunction.index + inlineFunction[0].lastIndexOf("{");
    const body = extractBalancedSegment(expr, openBrace, "{", "}", 60000);
    if (body) initialCode = body.slice(1, -1);
  }
  const initialFrontier = [{ code: initialCode, position: sourcePosition }];
  const directIdent = expr.match(/^(?:this\.)?([A-Za-z_$][\w$]*)$/);
  if (directIdent) {
    callbackName = directIdent[1];
    appendDefinition(callbackName, sourcePosition, initialFrontier);
  } else {
    const namedFn = expr.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/);
    if (namedFn) callbackName = namedFn[1];
  }

  const callSkip = new Set([
    "if", "for", "while", "switch", "catch", "return", "else", "try", "new",
    "void", "typeof", "delete", "throw", "await", "yield", "super", "import",
    "String", "Number", "Boolean", "Array", "Object", "Math", "JSON", "Date",
    "Error", "RegExp", "Set", "Map", "Promise", "parseInt", "parseFloat",
    "setTimeout", "clearTimeout", "setInterval", "clearInterval",
    "requestAnimationFrame", "cancelAnimationFrame", "querySelector",
    "querySelectorAll", "getElementById", "closest", "matches", "contains",
    "addEventListener", "removeEventListener", "disconnect", "observe",
    "forEach", "map", "filter", "some", "every", "find", "findIndex", "reduce",
    "flatMap", "push", "slice", "splice", "has", "get", "set", "delete", "add",
    "log", "warn", "error", "includes", "then", "catch", "finally", "on", "once",
    "makeFirst", "makeLast", "addListener", "queueMicrotask",
  ]);
  let frontier = initialFrontier;
  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const nextFrontier = [];
    for (const chunk of frontier) {
      const code = maskDeferredCallbackBodies(chunk.code);
      const candidates = new Set();
      const callRe = /([A-Za-z_$][\w$]*)\s*\(/g;
      let cm;
      while ((cm = callRe.exec(code)) !== null) {
        const fnName = cm[1];
        const prefix = code.slice(Math.max(0, cm.index - 18), cm.index);
        const isMemberCall = /\.\s*$/.test(prefix);
        const isThisCall = /\bthis\.\s*$/.test(prefix);
        const isConstructorCall = /\bnew\s+$/.test(prefix);
        const openParen = cm.index + cm[0].length - 1;
        const callBlock = extractBalancedSegment(code, openParen, "(", ")", 2400);
        const afterCall = callBlock ? code.slice(openParen + callBlock.length).match(/^\s*(.)/)?.[1] : "";
        if (callSkip.has(fnName) || afterCall === "{" || (isMemberCall && !isThisCall) || isConstructorCall) continue;
        candidates.add(fnName);
      }
      for (const callbackNameRef of collectCallbackReferenceNames(code)) {
        candidates.add(callbackNameRef);
      }
      for (const fnName of candidates) {
        appendDefinition(fnName, chunk.position, nextFrontier);
        if (calledNames.length >= maxFunctions || totalChars >= maxCombinedChars) break;
      }
      if (calledNames.length >= maxFunctions || totalChars >= maxCombinedChars) break;
    }
    frontier = nextFrontier;
  }

  return {
    callbackName,
    combinedCode: chunks.join("\n"),
    definitions,
    calledNames,
  };
}

function findEnclosingFunctionName(code, pos) {
  const lookback = code.slice(Math.max(0, pos - 2400), pos);
  const patterns = [
    /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g,
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\s*\([^)]*\)|\([^)]*\)\s*=>)\s*\{/g,
    /(?:^|\n)[ \t]*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^){;\n]*\)\s*\{/g,
  ];
  const kwSkip = new Set(["if", "for", "while", "switch", "catch", "else", "try", "return"]);
  let best = { name: "(top-level)", idx: -1 };
  for (const re of patterns) {
    let m;
    while ((m = re.exec(lookback)) !== null) {
      const nm = m[1];
      if (kwSkip.has(nm)) continue;
      const tail = lookback.slice(m.index + m[0].length - 1);
      let d = 0;
      let closedBeforeEnd = false;
      for (let i = 0; i < tail.length; i++) {
        if (tail[i] === "{") d += 1;
        else if (tail[i] === "}") {
          d -= 1;
          if (d <= 0) { closedBeforeEnd = true; break; }
        }
      }
      if (!closedBeforeEnd && m.index > best.idx) {
        best = { name: nm, idx: m.index };
      }
    }
  }
  return best.name;
}

function escapeRegex(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* ══════════════════════════════════════════════════════════════════
   § 4. 任务 2 & 5A：MutationObserver 四维诊断（范围 / 成本 / 调度 / 生命周期 + 重复工作）
══════════════════════════════════════════════════════════════════ */

const PANEL_CONTAINER_HINTS_RE =
  /#?(?:completion_prompt_manager|left-nav-panel|right-nav-panel|extensions_settings|extension_settings|PersonaManagement|rm_print_characters_block|regex_container|WorldInfo|UI-Theme-Block|Backgrounds|bg_tabs)\b/gi;

function extractContainerHints(exprText) {
  const hints = [];
  const seen = new Set();
  for (const m of String(exprText || "").matchAll(PANEL_CONTAINER_HINTS_RE)) {
    const clean = m[0].startsWith("#") ? m[0] : `#${m[0]}`;
    if (!seen.has(clean)) {
      seen.add(clean);
      hints.push(clean);
    }
  }
  return hints;
}

function resolveObserverTargetContext(obsTarget, pos, text, fnMap) {
  let target = String(obsTarget || "").trim();
  const chunks = [target];
  if (/^[\w$]+$/.test(target)) {
    const nearby = text.slice(Math.max(0, pos - 2000), pos);
    const decl = new RegExp("\\b(?:const|let|var)\\s+" + escapeRegex(target) + "\\s*=\\s*([^;\\n]{1,180})", "g");
    for (const assign of nearby.matchAll(decl)) {
      target = assign[1].trim();
    }
    chunks.push(target);
  }
  const fnCallMatch = target.match(/^([A-Za-z_$][\w$]*)\s*\(/);
  if (fnCallMatch && fnMap?.has(fnCallMatch[1])) {
    const fnDef = resolveFunctionDefinition(fnMap, fnCallMatch[1], pos);
    if (fnDef?.body) chunks.push(fnDef.body);
  }
  return { target, resolvedTargetCode: chunks.join("\n") };
}

function classifyObserverScope(obsTarget, optionsStr, resolvedTargetCode = "") {
  const t = String(obsTarget || "").trim();
  const combined = `${t}\n${String(resolvedTargetCode || "")}`;
  const hasSubtree = /\bsubtree\s*:\s*(?:true|!0)\b/.test(optionsStr || "");
  const hasAttributes = /\battributes\s*:\s*(?:true|!0)\b/.test(optionsStr || "");
  const hasChildList = /\bchildList\s*:\s*(?:true|!0)\b/.test(optionsStr || "");
  const isLocalWithRootFallback = Boolean(
    /\|\|/.test(t) &&
    /(?:getElementById|querySelector|Block|Container|Panel|Menu|Drawer|Root)/i.test(t.split("||")[0]) &&
    /(?:documentElement|\.body\b)/.test(t.split("||").slice(1).join("||"))
  );
  const isRootTarget = !isLocalWithRootFallback && /(?:documentElement|\.body\b|^body$|^document$)/.test(t);
  const containerHints = extractContainerHints(combined);

  if (isLocalWithRootFallback) {
    return {
      scope: "local_with_root_fallback",
      label: "局部容器优先+根节点兜底",
      isRoot: false,
      hasSubtree,
      hasChildList,
      hasAttributes,
      containerHints,
    };
  }
  if (isRootTarget) {
    if (hasSubtree) {
      return {
        scope: "full_page_subtree",
        label: "全页面子树(root+subtree)",
        isRoot: true,
        hasSubtree: true,
        hasChildList,
        hasAttributes,
        containerHints: [],
      };
    }
    if (hasAttributes && !hasChildList) {
      return {
        scope: "root_attributes_only",
        label: "页面根节点属性(无subtree)",
        isRoot: true,
        hasSubtree: false,
        hasChildList,
        hasAttributes,
        containerHints: [],
      };
    }
    return {
      scope: "page_root",
      label: "页面根节点(无subtree)",
      isRoot: true,
      hasSubtree: false,
      hasChildList,
      hasAttributes,
      containerHints: [],
    };
  }
  if (/(?:#chat\b|chatEl|chatContainer|getElementById\s*\(\s*['"]chat['"]\s*\))/i.test(combined)) {
    return { scope: "chat_container", label: "聊天容器(#chat)", isRoot: false, hasSubtree, hasChildList, hasAttributes, containerHints };
  }
  if (
    containerHints.length > 0 ||
    /(?:panel|modal|dialog|drawer|regex_container|WorldInfo|settings|popup|menu|editor|UI-Theme-Block|Backgrounds|bg_tabs|completion_prompt_manager|left-nav-panel|right-nav-panel)/i.test(combined)
  ) {
    return {
      scope: "management_panel",
      label: containerHints.length ? `管理面板/局部容器(${containerHints.join(" / ")})` : "管理面板/局部容器",
      isRoot: false,
      hasSubtree,
      hasChildList,
      hasAttributes,
      containerHints,
    };
  }
  return { scope: "local_component", label: "局部组件", isRoot: false, hasSubtree, hasChildList, hasAttributes, containerHints };
}

function detectNestedLengthLoops(code) {
  const source = String(code || "");
  const outerLoopRe = /for\s*\([^)]*;\s*[^)]*\.length\b[^)]*\)\s*\{/g;
  let match;
  while ((match = outerLoopRe.exec(source)) !== null) {
    const openBrace = match.index + match[0].lastIndexOf("{");
    const body = extractBalancedSegment(source, openBrace, "{", "}", 16000);
    if (body && /for\s*\([^)]*;\s*[^)]*\.length\b[^)]*\)\s*\{/.test(body)) return true;
  }
  return false;
}

// A write to a freshly created node is not evidence of replacing live children.
// Limit the exemption to that receiver and its first, adjacent initialization.
function hasPossibleLiveHtmlWrite(code) {
  for (const m of code.matchAll(/(?:\b([A-Za-z_$][\w$]*))?\.(?:innerHTML|outerHTML)\s*=(?!=|>)/g)) {
    if (!m[1]) return true;
    const before = code.slice(Math.max(0, m.index - 300), m.index);
    const fresh = new RegExp("\\b(?:const|let|var)\\s+" + escapeRegex(m[1]) +
      "\\s*=\\s*[\\w$.]+\\.(?:createElement(?:NS)?|attachShadow)\\s*\\([^;]*?\\)\\s*;?\\s*$");
    if (!fresh.test(before)) return true;
  }
  return false;
}

function scanGuards(code, weakCaches) {
  const gate = code.match(/if\s*\(\s*(?:this\.window\.visible|!?(?:this\.)?(?:visible|isVisible|isOpen|panelOpen|modalOpen|drawerOpen|dialogOpen|isEnabled|enabled))\b[^)]*\)/i);
  const early = /if\s*\([^;{}\n]{0,140}(?:!?\b(?:activeCard|isMine|[a-z_$]\w*Enabled)\b|!\s*\/[^;\n]{1,100}\/[igmu]*\.test\s*\()[^;\n]{0,120}\)\s*\{?\s*(?:return|continue)\b/i.test(code);
  const cache = /(?:lastProcessed|processedIds|processedSet|alreadyProcessed|\.slice\s*\(\s*-\d+\s*\)|Math\.max\s*\(\s*0\s*,\s*chat\.length\s*-|cache\.has\s*\(|memo\b|incremental)/i.test(code) ||
    Array.from(code.matchAll(/\b([\w$]+)\.(?:get|has)\s*\([^)]*\)[^{}]{0,180}?\b(?:return|continue)\b/g)).some(m => weakCaches.has(m[1]));
  return {
    hasVisibilityGate: Boolean(gate),
    onDemandCondition: gate ? gate[0].trim() : early ? "角色、开关或内容条件早退" : "未确认按需条件",
    hasContentGate: early,
    hasIncrementalOrCacheGuard: cache,
  };
}

function weakCacheNames(text) {
  return new Set(Array.from(text.matchAll(/\b([\w$]+)\s*=\s*new\s+WeakMap\b/g), m => m[1]));
}

// Exclude only queries proven local to the observer path. Preserve independent
// document queries and calls without a batch, including calls in the same handler.
function observerTraversalCode(resolved, source) {
  const code = resolved.combinedCode;
  if (!code.includes("addedNodes") || !code.includes("querySelectorAll")) return code;
  const queues = new Set();
  const ranges = new Map();
  for (const loop of code.matchAll(/for\s*\(\s*(?:let|const|var)\s+([\w$]+)\s+of\s+[\w$.]+\.addedNodes\s*\)\s*\{/g)) {
    const start = loop.index + loop[0].length - 1;
    const body = extractBalancedSegment(code, start, "{", "}", 4000);
    if (!body.endsWith("}")) continue;
    const node = escapeRegex(loop[1]);
    const enqueue = new RegExp("\\b([\\w$]+)\\.add\\(\\s*" + node + "\\s*\\)", "g");
    for (const match of body.matchAll(enqueue)) queues.add(match[1]);
    const local = new RegExp("\\b" + node + "\\s*\\.\\s*querySelectorAll\\s*\\(\\s*['\"]\\.mes(?:_text)?['\"]\\s*\\)", "g");
    for (const m of body.matchAll(local)) ranges.set(start + m.index, m[0].length);
  }
  let end = 0;
  const parts = [];
  for (const [index, size] of [...ranges].sort((a, b) => a[0] - b[0])) {
    parts.push(code.slice(end, index), "localNodes");
    end = index + size;
  }
  let filtered = parts.join("") + code.slice(end);
  if (!queues.size) return filtered;
  const batches = new Set();
  for (const m of code.matchAll(/\bconst\s+([\w$]+)\s*=\s*Array\.from\(\s*([\w$]+)\s*\)/g)) {
    if (queues.has(m[2])) batches.add(m[1]);
  }
  if (!batches.size) return filtered;
  for (const def of resolved.definitions || []) {
    if (!def.body.includes("querySelectorAll")) continue;
    const param = source.slice(def.index, def.index + 180).match(/^[^{(]*\(\s*([\w$]+)\s*[,)]/)?.[1];
    if (!param) continue;
    const calls = Array.from(code.matchAll(new RegExp("\\b" + escapeRegex(def.name) + "\\s*\\(\\s*([^,)]*)", "g")));
    if (!calls.length || !calls.every(m => batches.has(m[1].trim()))) continue;
    const fallback = new RegExp("\\b" + escapeRegex(param) + "\\s*(?:\\|\\||\\?\\?)\\s*[\\w$.]+\\.querySelectorAll\\s*\\(\\s*['\"][^'\"]*\\.mes(?:_text)?['\"]\\s*\\)", "g");
    filtered = filtered.replace(def.body, () => def.body.replace(fallback, param));
  }
  return filtered;
}

function analyzeObserverCallbackCost(cbRaw, combinedCode, scopeInfo, weakCaches) {
  const raw = String(cbRaw || "");
  const code = String(combinedCode || raw);

  const hasLocalTargetFilter = Boolean(
    /(?:records|mutations|muts|list)\.(?:some|filter|forEach)|for\s*\([^)]*(?:records|mutations|muts)/.test(code) &&
    /(?:\.closest\s*\(|\.matches\s*\(|\.contains\s*\(|\.id\s*===|target\.(?:id|className|classList)|addedNodes)/.test(code)
  );

  const hasUniversalQsa = /querySelectorAll\s*\(\s*['"]\s*\*\s*['"]\s*\)|getElementsByTagName\s*\(\s*['"]\s*\*\s*['"]\s*\)/.test(code);
  const hasBroadPageScan = Boolean(
    hasUniversalQsa ||
    (!hasLocalTargetFilter &&
      /(?:document|doc|hostDoc|parentDoc)\.querySelectorAll\s*\(/.test(code) &&
      /(?:for\s*\(|\.forEach\s*\(|\.map\s*\()/.test(code) &&
      !/(?:#regex_container|#extensionsMenu|#freesia|\.rgm-)/.test(code))
  );

  const hasMesBinarySearch = /\bwhile\s*\([^)]*\blow\s*<\s*high\b/.test(code) || /二分查找|二分定位/.test(code);
  const viewportBounded = /\bwhile\s*\(\s*low\s*<\s*high\s*\)/.test(code) &&
    (code.match(/querySelectorAll\s*\(\s*['"][^'"]*\.mes(?:_text)?['"]\s*\)/g) || []).length === 1 &&
    !/\b(?:heavyCompute|expensiveWork|rebuildEntire|recomputeAll|parseAll|renderAllMessages)\s*\(/i.test(code) &&
    /for\s*\([^;]{0,80}=\s*low\s*;[^)]{1,140}\)\s*\{[^{}]{0,320}\.getBoundingClientRect\s*\(\s*\)[^{}]{0,180}if\s*\([^)]*\.top\s*>=?[^)]*\)\s*break\b/.test(code);
  const hasFullChatTraversal = Boolean(
    /\b(?:processAllMessages|scanAllMessages|rescanAllMessages)\s*\(/.test(code) ||
    /for\s*\([^)]*\bchat\.length\b/.test(code) ||
    /\bchat\.forEach\s*\(/.test(code) ||
    /getChatMessages\s*\(\s*['"\`]0-/.test(code) ||
    (!hasMesBinarySearch && /querySelectorAll\s*\(\s*['"][^'"]*\.mes(?:_text)?['"]\s*\)/.test(code) && /(?:for\s*\(|\.forEach)/.test(code))
  );
  const hasNestedLengthLoops = detectNestedLengthLoops(code);
  const hasGlobalMutationRecordFilter = Boolean(
    scopeInfo.scope === "full_page_subtree" &&
    /\b(?:records|mutations|muts)\.(?:some|filter|forEach|find|every)\s*\(/.test(code) &&
    /(?:target|addedNodes|removedNodes|matches|closest|contains|querySelector)/.test(code)
  );

  const guards = scanGuards(code, weakCaches);
  const guarded = guards.hasVisibilityGate || guards.hasContentGate || guards.hasIncrementalOrCacheGuard;
  const styleReads = (code.match(/\bgetComputedStyle\s*\(/g) || []).length;
  const frequentStyleReads = styleReads >= 4 || (styleReads > 0 && /(?:for\s*\(|while\s*\(|\.forEach\s*\()/.test(code));
  const layoutReads = (code.match(/\b(?:getBoundingClientRect|offsetHeight|offsetWidth|scrollHeight|clientHeight|clientWidth|scrollWidth)\b/g) || []).length;
  const hasLoopWithLayoutRead = Boolean(
    layoutReads >= 1 && /(?:for\s*\(|while\s*\(|\.forEach\s*\()/.test(code)
  );
  const frequentLayoutReads = Boolean(hasLoopWithLayoutRead || layoutReads >= 4);

  const hasInnerHtmlWrite = hasPossibleLiveHtmlWrite(code);
  const looksLikeOneTimeEntryHtml = Boolean(
    hasInnerHtmlWrite &&
    /createElement\s*\(/.test(code) &&
    /(?:extensionsMenu|menuEntry|entry\.innerHTML)/i.test(code) &&
    !hasFullChatTraversal &&
    !hasBroadPageScan
  );
  const innerHtmlRewrite = Boolean(hasInnerHtmlWrite && !looksLikeOneTimeEntryHtml);

  const repeatedNodeChurn = Boolean(
    /createElement\s*\(/.test(code) &&
    /\.(?:remove|replaceChildren)\s*\(/.test(code) &&
    /(?:for\s*\(|\.forEach\s*\(|while\s*\()/.test(code)
  );

  const mutatesChildListInCb = innerHtmlRewrite || /(?:appendChild|insertBefore|replaceChildren|\.(?:append|prepend)\s*\()/.test(code);
  const mutatesAttrInCb = /(?:setAttribute|classList\.(?:add|remove|toggle))/.test(code);
  const hasIdempotentMountGuard = Boolean(
    /(?:parentElement\s*!==|parentNode\s*!==|!\s*[\w$.]*getElementById\s*\(|!\s*[\w$.]*\.isConnected|alreadyMounted)/i.test(code) &&
    !innerHtmlRewrite &&
    !repeatedNodeChurn
  );
  const hasReentryGuard = /(?:disconnect\s*\(|takeRecords\s*\(|applying|mutating|busy|isUpdating|guard)/i.test(code);
  const matchingMutationWrite = Boolean(
    (scopeInfo.hasChildList && mutatesChildListInCb && !hasIdempotentMountGuard) ||
    (scopeInfo.hasAttributes && mutatesAttrInCb)
  );
  const cascadingObserverRisk = Boolean(
    scopeInfo.isRoot &&
    scopeInfo.hasSubtree &&
    matchingMutationWrite &&
    !hasReentryGuard &&
    !hasLocalTargetFilter
  );

  const hasLargeSyncLoop = Boolean(
    /for\s*\([^;]*;[^;]*(?:[1-9]\d{2,}|\.length\b)/.test(code) &&
    (/(?:JSON\.(?:parse|stringify)|new\s+RegExp|\.replace\s*\(|Math\.|sort\s*\(|split\s*\(|innerHTML|getBoundingClientRect)/.test(code) ||
      /for\s*\([^;]*;[^;]*\b[1-9]\d{3,}\b/.test(code))
  );
  const hasExplicitHeavyCompute = Boolean(
    (/\b(?:heavyCompute|expensiveWork|rebuildEntire|recomputeAll|parseAll|renderAllMessages)\b/i.test(code)) ||
    (/createTreeWalker/.test(code) && innerHtmlRewrite)
  );
  const hasHeavyComputeKeyword = Boolean(hasExplicitHeavyCompute || hasLargeSyncLoop);

  const reasons = [];
  if (hasUniversalQsa) reasons.push("回调执行 querySelectorAll('*') / getElementsByTagName('*') 全量 DOM 扫描");
  else if (hasBroadPageScan) reasons.push("回调链含文档级 querySelectorAll 与遍历，命中范围取决于选择器");
  if (hasFullChatTraversal) reasons.push("存在聊天记录或已挂载消息遍历线索");
  if (guarded && hasFullChatTraversal) reasons.push("存在按需条件或缓存线索，实际遍历范围待测");
  if (frequentStyleReads) reasons.push("多次或循环读取 getComputedStyle，可能触发样式重算");
  if (frequentLayoutReads) reasons.push("回调在循环中高频读取布局属性（易触发强制回流）");
  if (innerHtmlRewrite) reasons.push("回调执行 innerHTML/outerHTML 重写");
  if (repeatedNodeChurn) reasons.push("回调链同时含循环和节点增删，实际重建频率待测");
  if (hasHeavyComputeKeyword) reasons.push("回调链含同步计算或循环处理线索");
  if (hasNestedLengthLoops) reasons.push("回调调用链存在嵌套数组长度遍历，最坏情况下工作量呈 O(n²) 增长");
  if (cascadingObserverRisk) reasons.push("回调直接改写被监听 DOM 且缺少防重入保护，可能触发观察器连锁执行");
  if (hasGlobalMutationRecordFilter) reasons.push("全页面 subtree 监听下，每批 MutationRecord 都进入相关性筛选；目标过滤不能消除整页回调派发成本");

  let costLevel = "light";
  if (
    hasUniversalQsa ||
    hasBroadPageScan ||
    (hasFullChatTraversal && !guarded) ||
    hasHeavyComputeKeyword ||
    hasNestedLengthLoops ||
    (innerHtmlRewrite && (frequentLayoutReads || repeatedNodeChurn))
  ) {
    costLevel = "heavy";
  } else if (hasFullChatTraversal || frequentStyleReads || innerHtmlRewrite || frequentLayoutReads || repeatedNodeChurn || cascadingObserverRisk || hasGlobalMutationRecordFilter) {
    costLevel = "moderate";
  }

  const scannedSelectors = [];
  for (const qm of code.matchAll(/querySelector(?:All)?\s*\(\s*['"]([^'"]{1,48})['"]\s*\)/g)) {
    scannedSelectors.push(qm[1].trim());
  }

  return {
    costLevel,
    hasLocalTargetFilter,
    hasUniversalQsa,
    hasBroadPageScan,
    hasFullChatTraversal, viewportBounded,
    frequentLayoutReads, frequentStyleReads, guarded,
    innerHtmlRewrite,
    repeatedNodeChurn,
    cascadingObserverRisk,
    hasHeavyComputeKeyword,
    hasExplicitHeavyCompute,
    hasGlobalMutationRecordFilter,
    hasNestedLengthLoops,
    reasons,
    scannedSelectors: Array.from(new Set(scannedSelectors)).slice(0, 6),
  };
}

function detectObserverScheduling(cbRaw, combinedCode, lifecycleInfo) {
  const code = String(combinedCode || cbRaw || "");
  const modes = [];
  if (/requestAnimationFrame\s*\(/.test(code)) modes.push("raf_batched");
  if (/(?:clearTimeout\s*\([\s\S]{0,180}setTimeout\s*\(|\bdebounce\s*\()/i.test(code)) modes.push("debounce");
  if (/\bthrottle\s*\(|(?:Date\.now\(\)|performance\.now\(\))\s*-\s*[\w$.]+\s*</i.test(code)) modes.push("throttle");
  if (/queueMicrotask\s*\(|Promise\.resolve\(\)\.then\s*\(/.test(code)) modes.push("microtask_batched");
  if (/if\s*\(\s*![\w$.]*(?:visible|open|isOpen|enabled|active|relevant|matched)\b/i.test(code)) modes.push("conditional");
  if (lifecycleInfo === "on_demand_panel" || lifecycleInfo === "panel_scoped_cleanup") modes.push("on_demand");

  const primary = modes[0] || "direct_sync";
  const hasBatching = modes.some((x) => x === "raf_batched" || x === "debounce" || x === "throttle" || x === "microtask_batched");
  const labels = {
    direct_sync: "直接同步执行",
    raf_batched: "requestAnimationFrame 合批",
    debounce: "防抖(debounce)",
    throttle: "节流(throttle)",
    microtask_batched: "微任务合批",
    conditional: "条件触发",
    on_demand: "按需启动",
  };
  return {
    primary,
    modes: modes.length > 0 ? modes : ["direct_sync"],
    hasBatching,
    label: (modes.length > 0 ? modes : ["direct_sync"]).map((m) => labels[m] || m).join(" + "),
  };
}

export function analyzeMutationObservers(targetText, { hasSeparateParentDoc = false } = {}) {
  const text = String(targetText || "");
  const fnMap = extractFunctionDefinitionsMap(text);

  const moAliases = new Set();
  const aliasRe = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;\n]{0,120}\bMutationObserver\b/g;
  let am;
  while ((am = aliasRe.exec(text)) !== null) {
    if (!/^(?:ResizeObserver|IntersectionObserver|PerformanceObserver)$/.test(am[1])) {
      moAliases.add(am[1]);
    }
  }
  const ctorNames = ["MutationObserver", ...Array.from(moAliases).map(escapeRegex)].join("|");

  const declarations = [];
  const moDeclRe = new RegExp(
    `(?:^|[^\\w$])(?:(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*|((?:this\\.)?[A-Za-z_$][\\w$]*)\\s*=\\s*)?new\\s+(?:[\\w$.]+\\.)?(?:${ctorNames})\\s*\\(`,
    "g"
  );
  let dm;
  while ((dm = moDeclRe.exec(text)) !== null) {
    const varName = (dm[1] || dm[2] || "").trim();
    const openParenIdx = dm.index + dm[0].length - 1;
    const parenBlock = extractBalancedSegment(text, openParenIdx, "(", ")", 6000);
    const argsInner = parenBlock.length >= 2 ? parenBlock.slice(1, -1) : "";
    const args = splitTopLevelArgs(argsInner);
    const cbExpr = args[0] || "";
    const resolved = resolveCallbackExpandedBody(cbExpr, fnMap, 4, dm.index);
    const declEnd = openParenIdx + parenBlock.length;
    const enclosingFn = findEnclosingFunctionName(text, dm.index);

    const afterDecl = text.slice(declEnd, Math.min(text.length, declEnd + 360));
    const chainedObserve = afterDecl.match(/^\s*\.observe\s*\(/);

    declarations.push({
      index: declarations.length,
      varName,
      shortVar: varName.replace(/^this\./, ""),
      declPos: dm.index,
      declEnd,
      cbExpr,
      callbackName: resolved.callbackName,
      combinedCode: observerTraversalCode(resolved, text),
      calledNames: resolved.calledNames,
      enclosingFn,
      chainedObservePos: chainedObserve ? declEnd + afterDecl.indexOf(".observe") : -1,
      observeCalls: [],
      isSelfCleanupGuard: false,
    });
  }

  const observeCalls = [];
  const obsCallRe = /(?:^|[^\w$])((?:this\.)?[A-Za-z_$][\w$]*)\s*\??\.observe\s*\(/g;
  let om;
  while ((om = obsCallRe.exec(text)) !== null) {
    const obsVar = om[1].trim();
    const obsShort = obsVar.replace(/^this\./, "");
    const openParenIdx = om.index + om[0].length - 1;
    const parenBlock = extractBalancedSegment(text, openParenIdx, "(", ")", 1200);
    const argsInner = parenBlock.length >= 2 ? parenBlock.slice(1, -1) : "";
    const args = splitTopLevelArgs(argsInner);
    const obsTarget = args[0] || "";
    const obsOptions = args[1] || "";

    if (/(?:resize|intersect|perf|visibility|longtask)/i.test(obsShort) && !/subtree|childList|characterData|attributes/.test(obsOptions)) {
      continue;
    }
    if (/\b(?:entryTypes|type\s*:|threshold|rootMargin|box\s*:)\b/.test(obsOptions)) {
      continue;
    }

    let matchedDecl = null;
    for (let i = declarations.length - 1; i >= 0; i--) {
      const d = declarations[i];
      if (!d.varName) continue;
      if ((d.varName === obsVar || d.shortVar === obsShort) && d.declPos <= om.index) {
        matchedDecl = d;
        break;
      }
    }
    if (!matchedDecl) {
      for (let i = 0; i < declarations.length; i++) {
        const d = declarations[i];
        if (d.varName && (d.varName === obsVar || d.shortVar === obsShort)) {
          matchedDecl = d;
          break;
        }
      }
    }
    if (!matchedDecl && !/(?:childList|subtree|attributes|characterData)/.test(obsOptions)) {
      continue;
    }

    const observeEnclosingFn = findEnclosingFunctionName(text, om.index);
    const callRec = {
      obsVar,
      obsShort,
      pos: om.index,
      obsTarget,
      obsOptions,
      observeEnclosingFn,
      decl: matchedDecl,
    };
    observeCalls.push(callRec);
    if (matchedDecl) matchedDecl.observeCalls.push(callRec);
  }

  for (const d of declarations) {
    if (d.chainedObservePos !== -1 && d.observeCalls.length === 0) {
      const parenIdx = text.indexOf("(", d.chainedObservePos);
      const parenBlock = extractBalancedSegment(text, parenIdx, "(", ")", 1200);
      const args = splitTopLevelArgs(parenBlock.slice(1, -1));
      const callRec = {
        obsVar: d.varName || "(chained)",
        obsShort: d.shortVar || "(chained)",
        pos: d.chainedObservePos,
        obsTarget: args[0] || "",
        obsOptions: args[1] || "",
        observeEnclosingFn: d.enclosingFn,
        decl: d,
      };
      observeCalls.push(callRec);
      d.observeCalls.push(callRec);
    }
  }

  const instances = [];
  const weakCaches = weakCacheNames(text);
  let selfCleanupGuardCount = 0;
  let oneShotMountCount = 0;
  let unobservedCount = 0;
  let onDemandCount = 0;
  let persistentCount = 0;

  for (const d of declarations) {
    const escVar = escapeRegex(d.varName || d.shortVar || "");
    const escShort = escapeRegex(d.shortVar || "");
    const selfDisconnectRe = escVar
      ? new RegExp(`(?:\\b${escVar}|\\b${escShort})\\s*\\??\\.disconnect\\s*\\(`)
      : /\.disconnect\s*\(/;

    if (d.observeCalls.length === 0) {
      unobservedCount += 1;
      instances.push({
        varName: d.varName || "(anonymous)",
        observed: false,
        scope: "none",
        scopeLabel: "未挂载",
        callbackCost: { costLevel: "none", reasons: [], scannedSelectors: [] },
        scheduling: { primary: "none", modes: [], hasBatching: false, label: "未启动" },
        lifecycle: "unobserved",
        lifecycleLabel: "仅源码声明、未调用 observe（非活跃监听）",
        riskLevel: "none",
        riskReasons: [],
      });
      continue;
    }

    const callGroups = [];
    for (const call of d.observeCalls) {
      const prevGroup = callGroups[callGroups.length - 1];
      const prevCall = prevGroup ? prevGroup[prevGroup.length - 1] : null;
      let sameExclusiveGroup = false;
      if (prevCall && prevCall.observeEnclosingFn === call.observeEnclosingFn) {
        const between = text.slice(prevCall.pos, call.pos);
        const hasElseSwitch = /\}\s*else(?:\s+if\s*\([^)]*\))?\s*\{/.test(between);
        const hasEarlyReturnSwitch = /\breturn\b[^;]*;\s*\}/.test(between);
        if (hasElseSwitch || hasEarlyReturnSwitch) sameExclusiveGroup = true;
      }
      if (sameExclusiveGroup) prevGroup.push(call);
      else callGroups.push([call]);
    }

    for (const group of callGroups) {
      const branchInfos = group.map((call) => {
        const { target, resolvedTargetCode } = resolveObserverTargetContext(call.obsTarget, call.pos, text, fnMap);
        const scopeInfo = classifyObserverScope(target, call.obsOptions, resolvedTargetCode);
        if (scopeInfo.scope === "local_with_root_fallback" && /#chat\b|getElementById\(['"]chat['"]\)/.test(target)) {
          scopeInfo.scope = "chat_container";
          scopeInfo.label = "聊天容器（可能回退至全页）";
        }
        return {
          call,
          target,
          scopeInfo,
          isBareIframeDoc: /^document\.(?:documentElement|body)$/.test(call.obsTarget.trim()),
        };
      });

      const primaryNonRoot = branchInfos.find((b) => !b.scopeInfo.isRoot) || branchInfos[0];
      const rootFallback = branchInfos.find((b) => b.scopeInfo.isRoot);
      const call = primaryNonRoot.call;
      const scopeInfo = { ...primaryNonRoot.scopeInfo };
      let hasStartupBodyFallback = false;

      if (group.length >= 2 && primaryNonRoot && rootFallback && !primaryNonRoot.scopeInfo.isRoot && rootFallback.scopeInfo.isRoot) {
        const preWindow = text.slice(Math.max(0, group[0].pos - 320), group[0].pos);
        const hasReattachDisconnect = selfDisconnectRe.test(preWindow) || selfDisconnectRe.test(d.combinedCode);
        const hasBodyFallbackProbeReturn = Boolean(
          /\bif\s*\(\s*[!\w$.]*(?:observingBody|watchingBody|bodyFallback|!observedRoot|!root)[^)]*\)\s*\{[\s\S]{0,260}(?:getElementById|querySelector|schedule|attach|refresh)[\s\S]{0,160}\breturn\b/i.test(d.cbExpr)
        );
        const bodyFallbackIsStartupOnly = Boolean(
          hasReattachDisconnect &&
          (hasBodyFallbackProbeReturn ||
            (scopeInfo.scope === "management_panel" && !/document\.(?:body|documentElement)\.(?:innerHTML|querySelectorAll\s*\(\s*['"]\*['"])/.test(d.cbExpr)))
        );
        if (bodyFallbackIsStartupOnly) {
          hasStartupBodyFallback = true;
          scopeInfo.isRoot = false;
          scopeInfo.label = `${scopeInfo.label}（含启动期 body 兜底）`;
        } else {
          scopeInfo.scope = "local_with_root_fallback";
          scopeInfo.label = `${scopeInfo.label}（含根节点兜底）`;
        }
      }

      const isSelfCleanup = Boolean(
        /(?:currentScript|frameElement|isConnected)/.test(d.combinedCode) &&
        /(?:cleanup|dispose|destroy)\s*\(/.test(d.combinedCode) &&
        selfDisconnectRe.test(d.combinedCode)
      );
      if (isSelfCleanup) {
        d.isSelfCleanupGuard = true;
        selfCleanupGuardCount += 1;
        instances.push({
          declIndex: d.index, hasSubtree: scopeInfo.hasSubtree, isRoot: scopeInfo.isRoot,
          varName: d.varName || "(anonymous)",
          observed: true,
          scope: scopeInfo.scope,
          scopeLabel: scopeInfo.label,
          containerHints: scopeInfo.containerHints || [],
          callbackCost: { costLevel: "none", reasons: [], scannedSelectors: [] },
          scheduling: { primary: "conditional", modes: ["conditional"], hasBatching: false, label: "卸载守卫" },
          lifecycle: "self_cleanup_guard",
          lifecycleLabel: "iframe 自清理卸载守卫",
          riskLevel: "none",
          riskReasons: [],
        });
        continue;
      }

      if (hasSeparateParentDoc && branchInfos.every((b) => b.isBareIframeDoc)) {
        continue;
      }

      const cost = analyzeObserverCallbackCost(d.cbExpr, d.combinedCode, scopeInfo, weakCaches);

      const nearAfterObserve = text.slice(call.pos, Math.min(text.length, call.pos + 520));
      const hasDisconnectInCallback = selfDisconnectRe.test(d.cbExpr);
      const hasTimeoutDisconnect = Boolean(
        /setTimeout\s*\([\s\S]{0,220}disconnect\s*\(/.test(nearAfterObserve) &&
        selfDisconnectRe.test(nearAfterObserve)
      );
      const hasFinishStatusDisconnect = Boolean(
        /function\s+finishStatus\b[\s\S]{0,220}disconnect\s*\(/.test(text) &&
        selfDisconnectRe.test(text.slice(Math.max(0, call.pos - 200), Math.min(text.length, call.pos + 400)))
      );

      const disconnectFns = [];
      if (escShort) {
        const discRe = new RegExp(`(?:this\\.)?${escShort}\\s*\\??\\.disconnect\\s*\\(`, "g");
        let dcM;
        while ((dcM = discRe.exec(text)) !== null) {
          disconnectFns.push(findEnclosingFunctionName(text, dcM.index));
        }
      }
      const hasDisconnectAnywhere = disconnectFns.length > 0 || selfDisconnectRe.test(text);

      const hasExplicitUiMountTarget = /(?:extensionsMenu|extensions_settings|extension_container|extension_settings|regex_container|drawer|menu_button)/i.test(d.combinedCode);
      const hasMountAction = /\b(?:appendChild|insertBefore|replaceWith|append|prepend|mount\w*|attach\w*|install\w*|ensure\w*(?:Entry|Button|Menu|Drawer)?|showStatus)\s*\(/i.test(d.combinedCode);
      const isOneShotMount = Boolean(
        hasExplicitUiMountTarget &&
        hasMountAction &&
        ((hasDisconnectInCallback && !cost.hasFullChatTraversal && !cost.hasBroadPageScan) ||
          (hasTimeoutDisconnect && hasDisconnectInCallback) ||
          (hasFinishStatusDisconnect && /setStatus|startup/i.test(call.observeEnclosingFn)))
      );

      const openFnRe = /(?:open|show|mount|toggle|start|enable|enter|activate)(?:Panel|Modal|Dialog|Drawer|Manager|Window|Editor|Overlay|Feature|Tool|Ui|UI|View)?$/i;
      const closeFnRe = /(?:close|hide|unmount|stop|disable|exit|deactivate|dismiss|teardown)(?:Panel|Modal|Dialog|Drawer|Manager|Window|Editor|Overlay|Feature|Tool|Ui|UI|View)?$/i;
      const cleanupFnRe = /(?:cleanup|dispose|destroy|unload|pagehide|reset)/i;

      // Pair named start/stop helpers only when the actual registration is
      // conditional and this specific observer has a matching disconnect.
      const startName = call.observeEnclosingFn;
      const paired = /^start([A-Z]\w*)$/.exec(startName);
      const isPreview = /^watch\w*Preview$/.test(startName);
      const hasTeardown = (paired && disconnectFns.includes("stop" + paired[1])) ||
        (isPreview && disconnectFns.some(fn => /^(?:remove|close|clear)\w*(?:Overlay|Preview)$/.test(fn)));
      const conditionalPair = Boolean(hasTeardown &&
        new RegExp("\\bif\\s*\\([^()]{1,140}\\)\\s*\\{[^{}]{0,180}\\b" + escapeRegex(startName) + "\\s*\\(").test(text) &&
        (isPreview || /if\s*\(\s*!\s*[\w$.]+[^)]{0,120}\)\s*return\b/.test(d.combinedCode)));
      const observedInOpenFn = openFnRe.test(call.observeEnclosingFn) && !/(?:boot|init|main|start$)/i.test(call.observeEnclosingFn);
      const disconnectedInCloseFn = disconnectFns.some((fn) => closeFnRe.test(fn));
      const disconnectedInCleanupOnly = !isOneShotMount && !disconnectedInCloseFn && disconnectFns.some((fn) => cleanupFnRe.test(fn));

      const observedInChatChanged = Boolean(
        /(?:chatChanged|onChatChanged|handleChatChange)/i.test(call.observeEnclosingFn) ||
        /(?:CHAT_CHANGED|chat_id_changed)[\s\S]{0,280}$/.test(text.slice(Math.max(0, call.pos - 320), call.pos))
      );
      const hasPriorDisconnectBeforeObserve = Boolean(
        selfDisconnectRe.test(text.slice(Math.max(0, call.pos - 260), call.pos))
      );

      let lifecycle = "persistent_no_cleanup";
      let lifecycleLabel = "启动后常驻运行（未检测到 disconnect 清理）";
      let duplicateRegistrationRisk = false;
      let uncleanedObserverRisk = false;

      if (isOneShotMount) {
        lifecycle = "one_shot_mount";
        lifecycleLabel = "一次性启动/菜单挂载观察器（挂载或超时后自动 disconnect）";
        oneShotMountCount += 1;
      } else if (conditionalPair && !observedInChatChanged) {
        lifecycle = "panel_scoped_cleanup";
        lifecycleLabel = `条件启用（${startName} 启动，关闭功能时断开）`;
        onDemandCount += 1;
      } else if (observedInOpenFn && disconnectedInCloseFn) {
        lifecycle = "panel_scoped_cleanup";
        lifecycleLabel = `按需运行（${call.observeEnclosingFn} 启动，关闭面板时 disconnect）`;
        onDemandCount += 1;
      } else if (observedInOpenFn) {
        lifecycle = "on_demand_panel";
        lifecycleLabel = `按需运行（仅在 ${call.observeEnclosingFn} 打开面板/功能时启动）`;
        onDemandCount += 1;
      } else if (observedInChatChanged && !hasPriorDisconnectBeforeObserve) {
        lifecycle = "chat_rebind_leak";
        lifecycleLabel = "切聊事件内重复绑定且未先 disconnect 旧观察器（存在重复注册/泄漏风险）";
        duplicateRegistrationRisk = true;
        uncleanedObserverRisk = true;
        persistentCount += 1;
      } else if (disconnectedInCleanupOnly || hasDisconnectAnywhere) {
        lifecycle = "persistent_with_cleanup";
        lifecycleLabel = "常驻运行（含清理/停用路径 disconnect，非一次性观察器）";
        persistentCount += 1;
      } else {
        lifecycle = "persistent_no_cleanup";
        lifecycleLabel = "常驻运行（未检测到 disconnect 清理路径）";
        uncleanedObserverRisk = true;
        persistentCount += 1;
      }

      const scheduling = detectObserverScheduling(d.cbExpr, d.combinedCode, lifecycle);

      const isPureLocalPanelLogic = Boolean(
        (scopeInfo.scope === "management_panel" || scopeInfo.scope === "local_component") &&
        scheduling.hasBatching &&
        cost.hasLocalTargetFilter &&
        !cost.hasExplicitHeavyCompute &&
        !cost.hasUniversalQsa &&
        !cost.hasBroadPageScan &&
        !cost.hasFullChatTraversal &&
        !cost.hasNestedLengthLoops &&
        !cost.innerHtmlRewrite &&
        !cost.repeatedNodeChurn &&
        !cost.frequentLayoutReads
      );

      let riskLevel = "none";
      const riskReasons = [];

      if (lifecycle === "one_shot_mount" || lifecycle === "self_cleanup_guard") {
        riskLevel = "none";
      } else if (lifecycle === "chat_rebind_leak") {
        riskLevel = "high";
        riskReasons.push("CHAT_CHANGED 切聊回调中反复调用 observe() 且未先 disconnect()，存在观察器累积泄漏风险");
      } else if (conditionalPair && scheduling.modes.includes("raf_batched") &&
        cost.viewportBounded && !cost.hasFullChatTraversal && !cost.hasUniversalQsa &&
        !cost.hasBroadPageScan && !cost.innerHtmlRewrite && !cost.hasNestedLengthLoops) {
        riskLevel = "low";
        riskReasons.push("按需开启并合并到动画帧，二分定位后只测量可见区附近的楼层");
      } else if (isPureLocalPanelLogic) {
        riskLevel = hasStartupBodyFallback ? "low" : "none";
        if (hasStartupBodyFallback) {
          riskReasons.push("局部容器为主、仅启动期使用 body 兜底并在目标就绪后 disconnect 切换");
        }
      } else if (cost.costLevel === "heavy") {
        riskLevel = (scopeInfo.scope === "full_page_subtree" || scopeInfo.scope === "page_root" || scopeInfo.scope === "chat_container") ? "high" : "medium";
        riskReasons.push(...cost.reasons);
        if (scheduling.hasBatching) {
          riskReasons.push(`虽采用 ${scheduling.label}，仍需核对每批操作耗时`);
        }
      } else if (lifecycle === "panel_scoped_cleanup" || lifecycle === "on_demand_panel") {
        riskLevel = cost.costLevel === "moderate" ? "low" : "none";
      } else if (scopeInfo.scope === "full_page_subtree") {
        if (cost.hasGlobalMutationRecordFilter) {
          riskLevel = "medium";
          riskReasons.push(...cost.reasons);
          riskReasons.push("全页面 subtree Observer 会接收整页 MutationRecord 批次；RAF 合批只延后后续工作，不会消除每批回调派发");
        } else if (cost.costLevel === "moderate" && !cost.hasLocalTargetFilter && !scheduling.hasBatching) {
          riskLevel = "medium";
          riskReasons.push(...cost.reasons);
        } else {
          riskLevel = "low";
        }
      } else if (scopeInfo.scope === "root_attributes_only" || scopeInfo.scope === "page_root") {
        riskLevel = cost.costLevel === "moderate" ? "low" : "none";
      } else {
        riskLevel = cost.costLevel === "moderate" ? "low" : "none";
      }

      instances.push({
        declIndex: d.index,
        varName: d.varName || "(anonymous)",
        observed: true,
        target: call.obsTarget,
        scope: scopeInfo.scope,
        scopeLabel: scopeInfo.label,
        isRoot: scopeInfo.isRoot,
        hasSubtree: scopeInfo.hasSubtree,
        hasStartupBodyFallback,
        containerHints: scopeInfo.containerHints || [],
        callbackName: d.callbackName,
        calledNames: d.calledNames,
        callbackCost: cost,
        scheduling,
        lifecycle,
        lifecycleLabel,
        duplicateRegistrationRisk,
        uncleanedObserverRisk,
        riskLevel,
        riskReasons,
      });
    }
  }

  // Independent previews need not be live at the same time.
  const activePersistent = instances.filter(
    (x) => x.observed && (x.lifecycle.startsWith("persistent_") || x.lifecycle === "chat_rebind_leak")
  );
  const targetGroups = new Map();
  for (const inst of activePersistent) {
    const normTarget = inst.isRoot
      ? "HOST_ROOT"
      : inst.scope === "chat_container"
        ? "CHAT_CONTAINER"
        : String(inst.target || "").replace(/\s+/g, "");
    if (!targetGroups.has(normTarget)) targetGroups.set(normTarget, []);
    targetGroups.get(normTarget).push(inst);
  }

  let duplicateWorkDetected = false;
  const duplicateWorkDetails = [];
  for (const [tKey, group] of targetGroups.entries()) {
    const distinctDecls = new Set(group.map((x) => x.declIndex)).size;
    if (distinctDecls < 2) continue;
    const selectorCounts = new Map();
    let overlappingScanCount = 0;
    let nonTrivialObservers = 0;
    for (const g of group) {
      if (g.hasSubtree || g.callbackCost.costLevel !== "light") {
        nonTrivialObservers += 1;
      }
      if (g.callbackCost.scannedSelectors.length > 0 && (g.hasSubtree || g.callbackCost.costLevel !== "light")) {
        for (const sel of g.callbackCost.scannedSelectors) {
          selectorCounts.set(sel, (selectorCounts.get(sel) || 0) + 1);
        }
      }
      if (g.hasSubtree && !g.callbackCost.hasLocalTargetFilter && g.callbackCost.costLevel !== "light") {
        overlappingScanCount += 1;
      }
    }
    const sharedSelectors = Array.from(selectorCounts.entries())
      .filter(([, c]) => c >= 2)
      .map(([sel]) => sel);
    if ((sharedSelectors.length > 0 && nonTrivialObservers >= 2) || overlappingScanCount >= 2) {
      duplicateWorkDetected = true;
      duplicateWorkDetails.push(
        sharedSelectors.length > 0
          ? `${group.length} 个观察器同时监听 ${tKey} 并重复查询相同节点（${sharedSelectors.join("、")}）`
          : `${group.length} 个常驻 subtree 观察器同时扫描 ${tKey}，存在重复工作`
      );
      for (const g of group) {
        if (g.riskLevel === "none" || g.riskLevel === "low") g.riskLevel = "medium";
        g.riskReasons.push("多个观察器重复扫描相同目标节点");
      }
    }
  }

  const highRiskInstances = instances.filter((x) => x.riskLevel === "high");
  const mediumRiskInstances = instances.filter((x) => x.riskLevel === "medium");
  const declaredCount = Math.max(0, declarations.length - selfCleanupGuardCount);
  const observeCallCount = instances.filter(
    (x) => x.observed && x.lifecycle !== "self_cleanup_guard"
  ).length;
  const effectivePersistentCount = activePersistent.length;

  let overallRisk = "none";
  if (highRiskInstances.length > 0) overallRisk = "high";
  else if (duplicateWorkDetected || mediumRiskInstances.length > 0 || effectivePersistentCount >= 6) overallRisk = "medium";
  else if (instances.some((x) => x.riskLevel === "low")) overallRisk = "low";

  return {
    declaredCount,
    observeCallCount,
    unobservedCount,
    selfCleanupGuardCount,
    oneShotMountCount,
    onDemandCount,
    persistentCount: effectivePersistentCount,
    runtimeActiveCount: "unknown",
    duplicateWorkDetected,
    duplicateWorkDetails,
    overallRisk,
    highRiskInstances,
    mediumRiskInstances,
    instances,
  };
}

/* ══════════════════════════════════════════════════════════════════
   § 5. 任务 5B：setInterval 校准（结合生命周期与回调开销，不凭 ≤2s 一刀切判 HIGH）
══════════════════════════════════════════════════════════════════ */

export function analyzeSetIntervals(targetText) {
  const text = String(targetText || "");
  const fnMap = extractFunctionDefinitionsMap(text);
  const items = [];
  const intervalRe = /\bsetInterval\s*\(/g;
  let m;

  while ((m = intervalRe.exec(text)) !== null) {
    const openParenIdx = m.index + m[0].length - 1;
    const parenBlock = extractBalancedSegment(text, openParenIdx, "(", ")", 3000);
    const args = splitTopLevelArgs(parenBlock.slice(1, -1));
    const cbExpr = args[0] || "";
    const delayExpr = (args[1] || "").trim();
    let delayMs = null;
    if (/^\d+(?:\.\d+)?(?:e\d+)?$/i.test(delayExpr)) delayMs = Number(delayExpr);
    else if (/^\d+\s*\*\s*1000$/.test(delayExpr)) delayMs = Number(delayExpr.split("*")[0].trim()) * 1000;
    const isShort = delayMs !== null ? delayMs <= 2000 : false;

    const beforeIv = text.slice(Math.max(0, m.index - 64), m.index);
    const assignM = beforeIv.match(/(?:this\.)?([A-Za-z_$][\w$]*)\s*=\s*(?:[\w$.]+\.)?$/);
    const timerVar = assignM ? assignM[1] : "";
    const snippet = text.slice(m.index, Math.min(text.length, m.index + 360));
    const enclosingFn = findEnclosingFunctionName(text, m.index);
    const resolved = resolveCallbackExpandedBody(cbExpr, fnMap, 2, m.index);
    const cbCode = resolved.combinedCode;

    const sameVarClearRe = timerVar
      ? new RegExp(`clearInterval\\s*\\(\\s*(?:this\\.)?${escapeRegex(timerVar)}\\s*\\)`)
      : /clearInterval\s*\(/;
    const boundedRetryGuardRe =
      /(?:Date\.now\(\)|performance\.now\(\)|attempts|retries|tries|maxAttempts|maxRetries|maxWait|timeout|readyState|extensionsMenu|TavernHelper|#chat\b|isConnected|\.length\s*>\s*0|(?:\+\+|--)\s*[A-Za-z_$][\w$]*\s*(?:>=|<=|>|<|===|==)\s*\d+|\b[A-Za-z_$][\w$]*\s*(?:>=|<=|>|<)\s*\d{1,4}\b)/i;
    const isOneShotWait = Boolean(
      (sameVarClearRe.test(snippet) && (/(?:Date\.now\(\)|attempts|retries|maxWait|timeout|ready|resolve\s*\()/i.test(snippet) || boundedRetryGuardRe.test(snippet))) ||
      (sameVarClearRe.test(cbCode) && boundedRetryGuardRe.test(cbCode))
    );

    let isTaskScopedFinally = false;
    if (timerVar) {
      const lookahead = text.slice(m.index, Math.min(text.length, m.index + 18000));
      const finallyRe = new RegExp(`finally\\s*\\{[^}]{0,420}clearInterval\\s*\\(\\s*(?:this\\.)?${escapeRegex(timerVar)}\\s*\\)`);
      if (finallyRe.test(lookahead)) isTaskScopedFinally = true;
    }

    const openFnRe = /(?:open|show|mount|start|enable)(?:Panel|Modal|Dialog|Drawer|Manager|Window|Tool|Ui|UI|View)?$/i;
    const closeFnRe = /(?:close|hide|unmount|stop|disable|cleanup|destroy|dispose)(?:Panel|Modal|Dialog|Drawer|Manager|Window|Tool|Ui|UI|View)?$/i;
    let clearedInClose = false;
    if (timerVar) {
      const ciRe = new RegExp(`clearInterval\\s*\\(\\s*(?:this\\.)?${escapeRegex(timerVar)}\\s*\\)`, "g");
      let cm;
      while ((cm = ciRe.exec(text)) !== null) {
        if (closeFnRe.test(findEnclosingFunctionName(text, cm.index))) {
          clearedInClose = true;
          break;
        }
      }
    }
    const isPanelScoped = Boolean(openFnRe.test(enclosingFn) && !/(?:boot|init|main|start|mount)$/i.test(enclosingFn) && clearedInClose);

    // 识别同一方法/函数内按交互状态对称启停的定时器（如 CodeMirror 6 拖选滚屏 setScrollSpeed、SortableJS 拖拽滚屏）
    let isInteractiveSelfClearing = false;
    const isDragSortTimer = /(?:_emulateDragOver|_onTouchMove|_onDrop|elementFromPoint|bubbleScroll|autoScroll)/i.test(cbCode + " " + snippet);
    if (isDragSortTimer) {
      isInteractiveSelfClearing = true;
    } else if (timerVar) {
      const localWindow = text.slice(Math.max(0, m.index - 220), Math.min(text.length, m.index + 320));
      const clearMatch = sameVarClearRe.exec(localWindow);
      const beforeClear = clearMatch ? localWindow.slice(Math.max(0, clearMatch.index - 64), clearMatch.index) : "";
      const isCleanupRegistration = /(?:cleanups\.push|cleanup|destroy|teardown|pagehide|unload)/i.test(beforeClear);
      if (
        clearMatch &&
        !isCleanupRegistration &&
        /\b(?:scroll|drag|resize|press|hold|repeat|hover|touch|mouse|pointer|setScrollSpeed)\b/i.test(localWindow + " " + enclosingFn)
      ) {
        isInteractiveSelfClearing = true;
      }
    }

    const hasHeavyDomQuery = /querySelectorAll\s*\(|getElementsByTagName\s*\(/.test(cbCode);
    const hasNetworkRequest = /\bfetch\s*\(|XMLHttpRequest|\.ajax\s*\(/.test(cbCode);
    const hasHeavyCompute = /for\s*\([^)]*(?:chat\.length|querySelectorAll|[1-9]\d{2,})|innerHTML\s*=/.test(cbCode);
    const hasHeavyWork = Boolean(hasHeavyDomQuery || hasNetworkRequest || hasHeavyCompute);

    const hasClearBeforeSet = timerVar
      ? new RegExp(`clearInterval\\s*\\(\\s*(?:this\\.)?${escapeRegex(timerVar)}\\s*\\)`).test(
          text.slice(Math.max(0, m.index - 220), m.index)
        )
      : false;
    const inRepeatableHandler = /(?:chatChanged|onChatChanged|onMessage|click|open)/i.test(enclosingFn);
    const duplicateRisk = Boolean(inRepeatableHandler && !hasClearBeforeSet && !isOneShotWait && !isTaskScopedFinally);

    let riskLevel = "none";
    if (isOneShotWait || isTaskScopedFinally || isInteractiveSelfClearing) {
      riskLevel = "none";
    } else if (isPanelScoped) {
      riskLevel = hasNetworkRequest && isShort ? "low" : "none";
    } else if (isShort && (hasHeavyWork || duplicateRisk)) {
      riskLevel = "high";
    } else if (isShort) {
      riskLevel = "medium";
    } else if (hasHeavyWork) {
      riskLevel = "low";
    }

    items.push({
      timerVar,
      delayMs,
      isShort,
      enclosingFn,
      isOneShotWait,
      isTaskScopedFinally,
      isInteractiveSelfClearing,
      isPanelScoped,
      clearedInClose,
      hasHeavyDomQuery,
      hasNetworkRequest,
      hasHeavyCompute,
      hasHeavyWork,
      duplicateRisk,
      riskLevel,
    });
  }

  const activeDeclared = items.filter((x) => !x.isOneShotWait && !x.isTaskScopedFinally && !x.isInteractiveSelfClearing);
  const highRiskTimers = activeDeclared.filter((x) => x.riskLevel === "high");
  const mediumRiskTimers = activeDeclared.filter((x) => x.riskLevel === "medium");
  const panelScopedTimers = activeDeclared.filter((x) => x.isPanelScoped);

  return {
    declaredTotal: items.length,
    oneShotWaitCount: items.filter((x) => x.isOneShotWait).length,
    activeCandidateCount: activeDeclared.length,
    persistentShortCount: activeDeclared.filter((x) => x.isShort && !x.isPanelScoped).length,
    panelScopedCount: panelScopedTimers.length,
    interactiveScopedCount: items.filter((x) => x.isInteractiveSelfClearing).length,
    highRiskCount: highRiskTimers.length,
    mediumRiskCount: mediumRiskTimers.length,
    items,
  };
}

/* ══════════════════════════════════════════════════════════════════
   § 6. 任务 5C & 5D：backdrop-filter 场景上下文与外链 CDN 字体分离
══════════════════════════════════════════════════════════════════ */

export function analyzeBackdropFilters(targetText) {
  const text = String(targetText || "");
  const bfRe = /(?:^|[^a-zA-Z-])(?:-webkit-)?backdrop-filter['"]?\s*:\s*['"]?\s*([^;'"}\n,]+)/gi;
  let declaredCount = 0;
  let largeAreaCount = 0;
  let chatHotAreaCount = 0;
  let animatedCount = 0;
  const matchedSelectors = new Set();

  let m;
  while ((m = bfRe.exec(text)) !== null) {
    const val = String(m[1] || "").trim().toLowerCase();
    if (!val || /^(?:none|initial|unset|inherit|revert)(?:\s*!important)?$/.test(val)) continue;
    declaredCount += 1;

    const beforeRule = text.slice(Math.max(0, m.index - 260), m.index);
    const afterRule = text.slice(m.index, Math.min(text.length, m.index + 240));
    const block = beforeRule + afterRule;

    const selMatch = beforeRule.match(/([^{};]+)\{[^{}]*$/);
    const sel = selMatch ? selMatch[1].trim().slice(-80) : "";
    if (sel) matchedSelectors.add(sel);

    const isChatHot = /(?:#chat\b|\.mes\b|\.mes_block|\.mes_text)/i.test(sel);
    const isLargeArea = Boolean(
      isChatHot ||
      /(?:^|\s)(?:body|html|#sheld|#bg1|\.drawer-content|\.popup)/i.test(sel) ||
      /(?:100vw|100vh|inset\s*:\s*0|position\s*:\s*fixed)/i.test(block)
    );
    const isAnimated = /(?:animation\s*:|@keyframes|transition\s*:[\s\S]{0,60}(?:all|backdrop-filter|transform|opacity))/i.test(block);

    if (isChatHot) chatHotAreaCount += 1;
    if (isLargeArea) largeAreaCount += 1;
    if (isAnimated) animatedCount += 1;
  }

  const overlapRisk = largeAreaCount >= 4 || (chatHotAreaCount >= 2 && matchedSelectors.size >= 3);
  let riskLevel = "none";
  let note = "";
  if (declaredCount > 0) {
    if (chatHotAreaCount >= 2 && animatedCount >= 1) {
      riskLevel = "medium";
      note = `静态检测到 ${declaredCount} 处 backdrop-filter，其中 ${chatHotAreaCount} 处作用于聊天楼层/热区且伴随动画声明（建议结合移动端实际帧率验证）`;
    } else if (overlapRisk && animatedCount >= 1) {
      riskLevel = "medium";
      note = `静态检测到 ${declaredCount} 处 backdrop-filter，涉及大面积/固定层（${largeAreaCount} 处）与动画声明（实际 GPU 负担取决于同时可见与重叠层数）`;
    } else if (declaredCount >= 24 && largeAreaCount >= 6) {
      riskLevel = "medium";
      note = `静态检测到 ${declaredCount} 处有效 backdrop-filter 声明（含 ${largeAreaCount} 处大面积/固定层，移动端 GPU 合成负载较高）`;
    } else if (declaredCount >= 6) {
      riskLevel = "low";
      note = `静态检测到 ${declaredCount} 处 backdrop-filter CSS 声明（仅凭声明数量无法证明存在严重 GPU 性能问题，需结合实际可见面积、是否动画与移动端重绘验证）`;
    }
  }

  return {
    declaredCount,
    largeAreaCount,
    chatHotAreaCount,
    animatedCount,
    overlapRisk,
    riskLevel,
    note,
  };
}

// Source estimates only. Never decode a data URI or materialize array contents.
export function analyzeRenderResources(source) {
  const text = String(source || "");
  let base64Bytes = 0, largeStrings = 0, largeArrays = 0, largeLiteralBytes = 0;
  for (const m of text.matchAll(/\bdata:[\w.+/-]*(?:;[\w=.+-]+)*?;base64,([a-z0-9+/]+)={0,2}/gi)) {
    base64Bytes += Math.floor(m[1].length * 3 / 4);
  }
  // Assigned arrays subsume their string elements. Keep this pass linear on
  // long tables and avoid UTF-8 buffers for megabyte-sized literals.
  const candidates = /(?:^|[=:(,])\s*([\[`'"])/g;
  let m;
  while ((m = candidates.exec(text))) {
    const start = candidates.lastIndex - 1;
    const quote = m[1];
    let end = start + 1;
    if (quote === "[") {
      end = start + extractBalancedSegment(text, start, "[", "]", text.length).length;
    } else {
      while (end < text.length) {
        const ch = text[end++];
        if (ch === "\\") end++;
        else if (ch === quote || (quote !== "`" && ch === "\n")) break;
      }
    }
    candidates.lastIndex = end;
    if (end - start <= 50 * 1024 / 3 || text[end - 1] !== (quote === "[" ? "]" : quote)) continue;
    let bytes = 0;
    for (let i = start; i < end; i++) {
      const cp = text.codePointAt(i);
      bytes += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
      if (cp > 65535) i++;
    }
    if (bytes > 50 * 1024) {
      if (quote === "[") largeArrays++;
      else largeStrings++;
      largeLiteralBytes += bytes;
    }
  }
  const fontFaces = (text.match(/@font-face\b/gi) || []).length;
  const ranges = (text.match(/\bunicode-range\s*:/gi) || []).length;
  const dynamicFonts = Boolean(fontFaces && /(?:@font-face|unicode-range)[^;\n]{0,160}(?:['"]\s*\+|\$\{)/i.test(text));
  const shadow = /\.attachShadow\s*\(/.test(text);
  const hasDynamicSvgApi = /createElementNS\s*\(\s*(?:['"]http:\/\/www\.w3\.org\/2000\/svg['"]|[^,]{1,120},\s*['"](?:svg|path|g|circle|rect|text)['"])/i.test(text);
  let inlineSvgCount = 0;
  let inlineSvgChars = 0;
  let hasHeavyOrExternalSvg = false;
  let svgPos = 0;
  const svgOpenRe = /<svg\b/gi;
  let sm;
  while ((sm = svgOpenRe.exec(text)) !== null) {
    inlineSvgCount++;
    if (inlineSvgCount <= 50) {
      const start = sm.index;
      const closeIdx = text.indexOf("</svg>", start);
      const selfCloseIdx = text.indexOf("/>", start);
      const tagEnd = text.indexOf(">", start);
      let end = -1;
      if (selfCloseIdx !== -1 && (tagEnd === -1 || selfCloseIdx < tagEnd)) end = selfCloseIdx + 2;
      else if (closeIdx !== -1 && closeIdx - start <= 16384) end = closeIdx + 6;
      else end = Math.min(text.length, start + 512);
      const snippet = text.slice(start, end);
      inlineSvgChars += snippet.length;
      const cleaned = snippet.replace(/\bxmlns(?::[a-z]+)?\s*=\s*(['"])https?:\/\/www\.w3\.org\/[^'"]+\1/gi, "");
      if (/<(?:feGaussianBlur|feDropShadow|filter|animate(?:Transform|Motion)?|set|image)\b|\b(?:xlink:href|href)\s*=|https?:\/\//i.test(cleaned)) {
        hasHeavyOrExternalSvg = true;
      }
      svgPos = Math.max(svgPos, end);
    }
  }
  const svg = inlineSvgCount > 0 || hasDynamicSvgApi;
  const svgClue = Boolean(hasDynamicSvgApi || hasHeavyOrExternalSvg || inlineSvgCount >= 5 || inlineSvgChars >= 4096);
  return {
    base64Bytes,
    largeStrings,
    largeArrays,
    largeLiteralBytes,
    fontFaces,
    ranges,
    dynamicFonts,
    shadow,
    svg,
    svgClue,
    svgDetails: { inlineCount: inlineSvgCount, inlineChars: inlineSvgChars, hasDynamicApi: hasDynamicSvgApi, hasHeavyOrExternal: hasHeavyOrExternalSvg },
  };
}

export function analyzeExternalFonts(targetText) {
  const text = String(targetText || "");
  const fontFaceBlocks = text.match(/@font-face\s*\{[^}]*\}/gi) || [];
  const fontFaceCount = fontFaceBlocks.length;
  const cdnUrls = [];
  for (const block of fontFaceBlocks) {
    const urlRe = /https?:\/\/[^'"\s)]+/gi;
    let m;
    while ((m = urlRe.exec(block)) !== null) {
      if (!cdnUrls.includes(m[0])) cdnUrls.push(m[0]);
      if (cdnUrls.length >= 6) break;
    }
  }
  const directFontImport = /@import\s+(?:url\(\s*)?['"]?(https?:\/\/[^\s'")]+(?:\.woff2?|\.ttf|\.otf|fonts?\.css)(?:[?#][^\s'")]*)?)/gi;
  for (const m of text.matchAll(directFontImport)) {
    if (!cdnUrls.includes(m[1])) cdnUrls.push(m[1]);
    if (cdnUrls.length >= 6) break;
  }
  const importCssFontRe = /https?:\/\/(?:fonts\.googleapis\.com|fontsapi\.zeoseven\.com)[^'"\s)]+/gi;
  let fm;
  while ((fm = importCssFontRe.exec(text)) !== null) {
    if (!cdnUrls.includes(fm[0])) cdnUrls.push(fm[0]);
    if (cdnUrls.length >= 6) break;
  }
  return {
    hasExternalFont: cdnUrls.length > 0,
    fontFaceCount: Math.max(fontFaceCount, cdnUrls.length),
    cdnUrls,
  };
}

/**
 * 提取脚本中的静态外链 JS 脚本地址（用于识别远程加载器外壳与按需纯文本穿透复核，绝不执行远程代码）。
 */
export function extractRemoteScriptUrls(targetText) {
  const text = String(targetText || "");
  const urls = [];
  const seen = new Set();
  let hasCacheBusterQuery = false;

  const normalizeCandidate = (rawLiteral) => {
    const raw = String(rawLiteral || "").trim();
    if (!/^https:\/\//i.test(raw)) return null;
    if (/\$\{[^}]+\}/.test(raw)) {
      hasCacheBusterQuery = true;
    }
    // 剥离模板插值（如 ?day=${day}&hour=${hour}）以便还原纯净远程源码地址
    const clean = raw
      .replace(/[?&][^=&#]*=\$\{[^}]+\}/g, "")
      .replace(/\$\{[^}]+\}/g, "")
      .replace(/[?&]+$/, "");
    if (!/^https:\/\/[^\s"'`<>)]+/i.test(clean)) return null;
    // 忽略纯样式文件、音乐/音频、图片资源
    if (/\.(?:css|png|jpg|jpeg|webp|gif|svg|ttf|woff2?|mp3|wav|ogg)(?:$|[?#]|\/\+esm)/i.test(clean)) {
      return null;
    }
    try {
      const u = new URL(clean);
      if (u.protocol !== "https:" || !u.hostname) return null;
      return u.href;
    } catch (_) {
      return null;
    }
  };

  const patterns = [
    /\bimport\s*\(\s*(?:`([^`]{12,500})`|'([^']{12,500})'|"([^"]{12,500})")/g,
    /\bloadScript\s*\(\s*\[?([\s\S]{12,1200}?)\]?\s*\)/g,
    /(?:\.src\s*=|createElement\s*\(\s*['"]script['"]\s*\)[\s\S]{0,160}?\.src\s*=)\s*(?:`([^`]{12,500})`|'([^']{12,500})'|"([^"]{12,500})")/g,
    /<script[^>]+src=["'](https:\/\/[^"']{10,500})["']/gi,
  ];

  for (const re of patterns) {
    let m;
    while ((m = re.exec(text)) !== null) {
      const chunk = m[1] || m[2] || m[3] || "";
      if (re === patterns[1]) {
        for (const strM of chunk.matchAll(/(?:`([^`]{12,500})`|'([^']{12,500})'|"([^"]{12,500})")/g)) {
          const lit = strM[1] || strM[2] || strM[3] || "";
          const normalized = normalizeCandidate(lit);
          if (normalized && !seen.has(normalized)) {
            seen.add(normalized);
            urls.push(normalized);
          }
        }
      } else {
        const normalized = normalizeCandidate(chunk);
        if (normalized && !seen.has(normalized)) {
          seen.add(normalized);
          urls.push(normalized);
        }
      }
      if (urls.length >= 8) break;
    }
  }

  return {
    urls,
    hasCacheBusterQuery,
  };
}

export function analyzeAnimationLoops(targetText) {
  const text = String(targetText || "");
  const fnMap = extractFunctionDefinitionsMap(text);
  const loops = [];
  const seen = new Set();

  for (const [fnName, defs] of fnMap.entries()) {
    if (fnName.length < 2) continue;
    for (const def of defs) {
      const body = String(def.body || "");
      const selfRafRe = new RegExp(`\\brequestAnimationFrame\\s*\\(\\s*${escapeRegex(fnName)}\\b`);
      const rafMatch = selfRafRe.exec(body);
      if (!rafMatch) continue;

      const beforeRaf = body.slice(0, rafMatch.index);
      const localSlice = body.slice(Math.max(0, rafMatch.index - 120), rafMatch.index + 80);
      const isBoundedTween = Boolean(
        /\bif\s*\(\s*[a-zA-Z_$][\w$]*\s*<\s*1\s*\)\s*(?:[\w$.]+\.)?requestAnimationFrame/.test(body) ||
        /\bif\s*\([^)]*\.length\s*\)\s*(?:[\w$.]+\.)?requestAnimationFrame/.test(body) ||
        /\bif\s*\([^)]{1,100}\)\s*(?:\{[^}]{0,60})?\brequestAnimationFrame\s*\(/.test(localSlice) ||
        /\bperformance\.now\(\)\s*-\s*[a-zA-Z_$][\w$]*\s*>/.test(body) ||
        (/(?:Drag|drag|pointer|scroll)/i.test(fnName) && /\bif\s*\(\s*!/.test(beforeRaf))
      );
      if (isBoundedTween) continue;

      const schedulesBeforeVisibilityGate = !/(?:\bhidden\b|\bvisibilityState\b)/.test(beforeRaf);
      const mutatesDomInLoop = /\.(?:setAttribute|style\b|classList|querySelectorAll|innerHTML)|\b(?:clearRect|fillRect|lineTo|fillText|drawImage|getByteFrequencyData)\s*\(/.test(body);
      if (!mutatesDomInLoop && !schedulesBeforeVisibilityGate) continue;
      if (!mutatesDomInLoop && /\bif\s*\(\s*!\s*(?:raf|active|running|started)\b/i.test(beforeRaf)) continue;
      const key = `${fnName}@${def.index}`;
      if (seen.has(key)) continue;
      seen.add(key);

      loops.push({
        fnName,
        schedulesBeforeVisibilityGate,
        mutatesDomInLoop,
        riskLevel: mutatesDomInLoop || schedulesBeforeVisibilityGate ? "medium" : "low",
      });
    }
  }

  return {
    loopCount: loops.length,
    highImpactCount: loops.filter((x) => x.mutatesDomInLoop).length,
    unconditionalWakeCount: loops.filter((x) => x.schedulesBeforeVisibilityGate).length,
    loops,
  };
}

/* ══════════════════════════════════════════════════════════════════
   § 7. 任务 6：高危热路径八要素证据链核验
══════════════════════════════════════════════════════════════════ */

function eventReceivers(text) {
  const names = new Set(["eventSource"]);
  for (const match of text.matchAll(/\b([\w$]+)\s*=\s*(?:[\w$?.()]+\.)?eventSource\b/g)) names.add(match[1]);
  return Array.from(names, escapeRegex).join("|");
}

function findEventWrappers(text, fnMap, receivers) {
  const wrappers = new Set();
  const forward = new RegExp("\\b(?:eventOn|(?:" + receivers + ")\\s*\\??\\.\\s*(?:on|once|makeFirst|makeLast|addListener))\\s*(?:\\?\\.)?\\s*\\(\\s*([^,;]{1,120}),");
  const inspect = (name, params, body) => {
    const first = params.split(",")[0].trim();
    if (!/^[\w$]+$/.test(first)) return;
    const arg = forward.exec(body)?.[1];
    if (arg && new RegExp("\\b" + escapeRegex(first) + "\\b").test(arg)) wrappers.add(name);
  };
  for (const [name, defs] of fnMap) {
    for (const d of defs) {
      const params = text.slice(d.index, d.index + 200).match(/^[^{(]*\(([^)]*)\)/)?.[1];
      if (params) inspect(name, params, d.body);
    }
  }
  for (const m of text.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?\(([^)]{1,150})\)\s*=>\s*([^;\n{][^;\n]{0,260})/g)) inspect(m[1], m[2], m[3]);
  return wrappers;
}

const chatEvents = new Set([
  "CHAT_CHANGED", "chat_id_changed", "MESSAGE_RECEIVED", "MESSAGE_UPDATED",
  "CHARACTER_MESSAGE_RENDERED", "STREAM_TOKEN_RECEIVED", "OAI_PRESET_CHANGED_AFTER",
  "PRESET_CHANGED", "CHARACTER_CHANGED", "GROUP_UPDATED", "CHAT_CREATED",
]);

function resolveEventNames(eventExpression, fullText, extended = false) {
  const known = Array.from(chatEvents);
  const source = String(fullText || "");
  const expression = String(eventExpression || "");
  const found = new Set();
  const directRe = new RegExp("\\b(" + known.join("|") + ")\\b", "g");
  let m;
  while ((m = directRe.exec(expression)) !== null) found.add(m[1]);

  if (extended) {
    for (const match of expression.matchAll(/['"`]([\w:.-]+)['"`]|\.\s*([A-Z][A-Z0-9_]+)\b/g)) found.add(match[1] || match[2]);
  }
  if (found.size) return Array.from(found);
  const aliases = new Set((expression.match(/[A-Za-z_$][\w$]*/g) || []).filter((x) => !known.includes(x)));
  for (const alias of aliases) {
    const escapedAlias = escapeRegex(alias);
    for (const eventName of known) {
      const assignment = new RegExp(
        "(?:const|let|var)\\s+" + escapedAlias + "\\s*=\\s*[^;\\n]*\\b" + eventName + "\\b"
      );
      if (assignment.test(source)) {
        found.add(eventName);
        continue;
      }
      const destructuringRe = /(?:const|let|var)\s*\{([^}]*)\}\s*=/gs;
      let block;
      while ((block = destructuringRe.exec(source)) !== null) {
        for (const property of splitTopLevelArgs(block[1])) {
          const parts = property.split(":").map((x) => x.trim());
          const key = parts[0];
          const value = parts[1] || parts[0];
          if (key === eventName && value === alias) found.add(eventName);
        }
      }
    }
  }
  return Array.from(found);
}

export function verifyHotPathEvidence(targetText, { hostEnabled = false } = {}) {
  const text = String(targetText || "");
  const fnMap = extractFunctionDefinitionsMap(text);
  const subscriptions = [];
  const weakCaches = weakCacheNames(text);

  const receivers = eventReceivers(text);
  const wrappers = findEventWrappers(text, fnMap, receivers);
  const bareCalls = Array.from(new Set(["eventOn", "subscribe", "on", ...wrappers]), escapeRegex).join("|");
  const subRe = new RegExp("\\b(?:[\\w$]+\\s*\\??\\.\\s*(?:on|once|makeFirst|makeLast|addListener)|" + bareCalls + ")\\s*(?:\\?\\.)?\\s*\\(", "g");
  const receiverRe = new RegExp("^(?:" + receivers + ")\\s*\\??\\.");
  let m;
  while ((m = subRe.exec(text)) !== null) {
    const openParen = m.index + m[0].length - 1;
    const parenBlock = extractBalancedSegment(text, openParen, "(", ")", 4000);
    // 跳过方法/函数声明（如 subscribe(callback) { ... }），仅统计真实调用点
    const afterParen = text.slice(openParen + parenBlock.length, openParen + parenBlock.length + 16);
    if (/^\s*\{/.test(afterParen)) continue;
    const args = splitTopLevelArgs(parenBlock.slice(1, -1));
    if (args.length < 1) continue;

    let evArg = args[0] || "";
    let cbArg = args[1] || "";

    const callee = m[0].match(/^[\w$]+/)?.[0];
    const extended = callee === "eventOn" || wrappers.has(callee) || receiverRe.test(m[0]);
    const eventsMatched = resolveEventNames(evArg, text, extended);

    if (eventsMatched.length === 0 && /\bsubscribe\s*\($/.test(m[0]) && args.length === 1) {
      if (/subscribe\s*\([^)]*\)\s*\{[\s\S]{0,320}CHAT_CHANGED/.test(text)) {
        eventsMatched.push("CHAT_CHANGED");
        cbArg = args[0];
      }
    }

    if (eventsMatched.length === 0) continue;

    // 跳过包装方法内部的形参转发调用（如 subscribe(callback) 内的 eventSource.on(ev, callback)），避免与外部 .subscribe(...) 调用重复计数
    const cbTrim = String(cbArg || "").trim();
    const isFormalParamForward = Boolean(
      /^[A-Za-z_$][\w$]*$/.test(cbTrim) &&
      new RegExp(`subscribe\\s*\\(\\s*${escapeRegex(cbTrim)}\\s*\\)\\s*\\{`).test(text.slice(Math.max(0, m.index - 320), m.index))
    );
    if (isFormalParamForward) continue;

    const resolved = resolveCallbackExpandedBody(cbArg, fnMap, 4, m.index);
    const code = resolved.combinedCode;

    subscriptions.push({
      events: Array.from(new Set(eventsMatched)),
      callbackName: resolved.callbackName,
      calledNames: resolved.calledNames,
      subscriptionMethod: m[0].trim().replace(/\s+/g, ""),
      code,
      ...scanGuards(code, weakCaches),
    });
  }

  // 识别 for (const ev of ["CHARACTER_MESSAGE_RENDERED", ...]) { ... } 循环注册模式（支持带花括号与局部别名变量）
  const loopSubRe = /for\s*\(\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s+of\s+(\[[^\]]{4,400}\])\s*\)/g;
  let lm;
  while ((lm = loopSubRe.exec(text)) !== null) {
    const loopEvents = resolveEventNames(lm[2], text, true);
    if (loopEvents.length === 0) continue;
    const afterLoopStart = lm.index + lm[0].length;
    const afterWs = text.slice(afterLoopStart).match(/^\s*/)?.[0]?.length || 0;
    const bodyStart = afterLoopStart + afterWs;
    const loopBody =
      text[bodyStart] === "{"
        ? extractBalancedSegment(text, bodyStart, "{", "}", 2400)
        : text.slice(bodyStart, Math.min(text.length, bodyStart + 240));
    if (!loopBody) continue;

    const loopVar = lm[1];
    const evAliases = new Set([loopVar]);
    const evAliasRe = new RegExp(`(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*[^;\\n]*\\[${escapeRegex(loopVar)}\\]`, "g");
    for (const am of loopBody.matchAll(evAliasRe)) evAliases.add(am[1]);

    const localHandlers = new Map();
    const handlerDeclRe = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^;\n]{1,260})/g;
    for (const hm of loopBody.matchAll(handlerDeclRe)) {
      if (/(?:=>|\bfunction\b)/.test(hm[2])) localHandlers.set(hm[1], hm[2].trim());
    }

    const innerCallRe = /(?:\b[\w$]+\s*\??\.\s*(?:on|once|makeFirst|makeLast|addListener)|(?:\b[A-Za-z_$][\w$]*))\s*\(/g;
    let cm;
    while ((cm = innerCallRe.exec(loopBody)) !== null) {
      const fullPrefix = cm[0];
      const memberM = fullPrefix.match(/\.\s*(on|once|makeFirst|makeLast|addListener)\s*\($/);
      const bareName = memberM ? "" : fullPrefix.match(/^([A-Za-z_$][\w$]*)/)?.[1] || "";
      const isSupportedSub = Boolean(
        memberM ||
        wrappers.has(bareName) ||
        /^(?:eventOn|subscribe|on|once|makeFirst|makeLast|addListener)$/.test(bareName)
      );
      if (!isSupportedSub && !bareName) continue;

      const callParen = cm.index + cm[0].length - 1;
      const callBlock = extractBalancedSegment(loopBody, callParen, "(", ")", 1200);
      if (!callBlock) continue;
      const callArgs = splitTopLevelArgs(callBlock.slice(1, -1));
      if (callArgs.length < 2) continue;

      const firstArg = callArgs[0].trim();
      const referencesLoopVar = Array.from(evAliases).some((av) => new RegExp("\\b" + escapeRegex(av) + "\\b").test(firstArg));
      if (!referencesLoopVar) continue;
      if (!isSupportedSub) {
        // Fallback only for bare wrapper-like calls that index events[loopVar] with a callback argument
        const looksLikeEventLookup = new RegExp(`\\[${escapeRegex(loopVar)}\\]`).test(firstArg) && /(?:=>|\bfunction\b|^[A-Za-z_$][\w$]*$)/.test(callArgs[1].trim());
        if (!looksLikeEventLookup) continue;
      }

      let loopCbExpr = callArgs[1].trim();
      if (localHandlers.has(loopCbExpr)) loopCbExpr = localHandlers.get(loopCbExpr);
      const loopCbTrim = loopCbExpr;
      if (
        /^[A-Za-z_$][\w$]*$/.test(loopCbTrim) &&
        new RegExp(`subscribe\\s*\\(\\s*${escapeRegex(loopCbTrim)}\\s*\\)\\s*\\{`).test(text.slice(Math.max(0, lm.index - 220), lm.index))
      ) {
        continue;
      }
      const resolved = resolveCallbackExpandedBody(loopCbExpr, fnMap, 4, lm.index);
      const code = resolved.combinedCode;
      subscriptions.push({
        events: Array.from(new Set(loopEvents)),
        callbackName: resolved.callbackName,
        calledNames: resolved.calledNames,
        subscriptionMethod: memberM ? `eventSource.${memberM[1]}` : "for-of-loop",
        isLoopRegistration: true,
        code,
        ...scanGuards(code, weakCaches),
      });
    }
  }

  const listensChatChanged = subscriptions.some((s) =>
    s.events.some((e) => e === "CHAT_CHANGED" || e === "chat_id_changed")
  );
  const listensHotMessageEvents = subscriptions.some((s) =>
    s.events.some((e) =>
      e === "STREAM_TOKEN_RECEIVED" ||
      e === "CHARACTER_MESSAGE_RENDERED" ||
      e === "MESSAGE_RECEIVED" ||
      e === "MESSAGE_UPDATED"
    )
  );
  const hotSubscriptions = subscriptions.filter(s => s.events.some(e => chatEvents.has(e)));
  const activeHotSubscriptions = hotSubscriptions.filter((s) => !s.hasVisibilityGate);
  const onHotChatPath = activeHotSubscriptions.length > 0;

  const evidenceChains = [];
  let confirmedFullChatScan = false;
  let unverifiedFullChatScanClue = false;
  let confirmedSaveAndReemit = false;
  let unverifiedSaveAndReemitClue = false;
  let confirmedDomRewriteCombo = false;
  let unverifiedDomRewriteClue = false;

  const fullScanRe = /\b(?:processAllMessages|scanAllMessages)\s*\(|for\s*\([^)]*\bchat\.length\b|\bchat\.forEach\s*\(|getChatMessages\s*\(\s*['"`]0-|\brescan\s*\(\s*\)/;
  const isReverseTailLookupOnly = (s) => {
    if (/\b(?:processAllMessages|scanAllMessages)\s*\(|\bchat\.forEach\s*\(|getChatMessages\s*\(\s*['"`]0-/.test(s)) return false;
    const revHeader = /for\s*\([^;]*\bchat\.length\s*-\s*1\b[^;]*;\s*[A-Za-z_$][\w$]*\s*>=\s*0\s*;[^)]*\)\s*\{/.exec(s);
    if (!revHeader) return false;
    const loopBody = extractBalancedSegment(s, revHeader.index + revHeader[0].length - 1, "{", "}", 2000);
    return Boolean(loopBody && /\breturn\b/.test(loopBody));
  };
  const saveReemitCheck = (s) =>
    /\bsaveChat\s*\(/.test(s) && /\bupdateMessageBlock\s*\(/.test(s) && /\bMESSAGE_UPDATED\b/.test(s);
  const domRewriteCheck = (s) => /\bcreateTreeWalker\b/.test(s) && hasPossibleLiveHtmlWrite(s);
  const treeWalkerRangeDomCheck = (s) => /\bcreateTreeWalker\b/.test(s) && /\bextractContents\s*\(/.test(s);

  const chatSubs = subscriptions.filter((s) =>
    s.events.some((e) => e === "CHAT_CHANGED" || e === "chat_id_changed")
  );
  for (const sub of chatSubs) {
    if (fullScanRe.test(sub.code) && !isReverseTailLookupOnly(sub.code)) {
      const ops = [];
      const mTok = sub.code.match(fullScanRe);
      if (mTok) ops.push(`遍历完整聊天记录（命中 \`${mTok[0].trim()}\`）`);
      if (sub.calledNames.length > 0) ops.push(`调用链：${sub.calledNames.join(" → ")}`);

      const gated = sub.hasVisibilityGate || sub.hasContentGate || sub.hasIncrementalOrCacheGuard;
      if (!gated) confirmedFullChatScan = true;

      evidenceChains.push({
        kind: "chat_changed_full_scan",
        event: "CHAT_CHANGED",
        triggerCondition: sub.hasVisibilityGate || sub.hasContentGate ? `切换聊天且满足 ${sub.onDemandCondition}` : "每次切换聊天触发",
        callbackName: sub.callbackName,
        callbackOperations: ops,
        inActivePath: hostEnabled ? "已处于当前启用路径" : "未开启（静态路径）",
        onDemandCondition: sub.hasVisibilityGate || sub.hasContentGate
          ? `存在按需门控（${sub.onDemandCondition}）${sub.hasIncrementalOrCacheGuard ? "及缓存线索" : ""}`
          : sub.hasIncrementalOrCacheGuard
            ? "存在增量/缓存提前退出机制"
            : "该调用链未确认按需条件或缓存早退",
        callChainVerified: true,
        confidence: gated ? "medium" : "high",
        conclusion: gated
          ? "切聊遍历链中有条件或缓存线索，实际跳过的工作量待测"
          : "切聊调用链含遍历线索，长聊天切换耗时可能随楼层增长",
      });
    }
  }

  if (!confirmedFullChatScan && listensChatChanged && fullScanRe.test(text) && !evidenceChains.some((c) => c.kind === "chat_changed_full_scan")) {
    unverifiedFullChatScanClue = true;
    evidenceChains.push({
      kind: "chat_changed_full_scan",
      event: "CHAT_CHANGED",
      triggerCondition: "未确认（回调与遍历代码未建立直接调用链）",
      callbackName: chatSubs[0]?.callbackName || "(unknown)",
      callbackOperations: ["源码同时出现 CHAT_CHANGED 监听与全聊遍历片段，但未在监听回调调用链中直接命中"],
      inActivePath: hostEnabled ? "宿主已开启，但调用路径未验证" : "未开启（静态线索）",
      onDemandCondition: "未知",
      callChainVerified: false,
      confidence: "low",
      conclusion: UNVERIFIED_STATIC_CLUE_NOTE,
    });
  }

  for (const sub of subscriptions) {
    if (saveReemitCheck(sub.code)) {
      confirmedSaveAndReemit = !sub.hasVisibilityGate;
      evidenceChains.push({
        kind: "save_and_reemit",
        event: sub.events.join(" / "),
        triggerCondition: sub.hasVisibilityGate ? `事件触发且满足 ${sub.onDemandCondition}` : "聊天/消息事件直接触发",
        callbackName: sub.callbackName,
        callbackOperations: ["调用 saveChat() + updateMessageBlock() 并再次 emit MESSAGE_UPDATED"],
        inActivePath: hostEnabled ? "已处于当前启用路径" : "未开启（静态路径）",
        onDemandCondition: sub.onDemandCondition,
        callChainVerified: true,
        confidence: sub.hasVisibilityGate ? "medium" : "high",
        conclusion: "已验证事件回调内执行写盘、重写消息块并二次广播 MESSAGE_UPDATED，易引发连锁重绘与写盘风暴",
      });
      break;
    }
  }
  if (!confirmedSaveAndReemit && saveReemitCheck(text) && !evidenceChains.some((c) => c.kind === "save_and_reemit")) {
    if (onHotChatPath) {
      unverifiedSaveAndReemitClue = true;
      evidenceChains.push({
        kind: "save_and_reemit",
        event: activeHotSubscriptions[0]?.events?.join(" / ") || "未绑定明确热路径事件",
        triggerCondition: "未验证是否在热路径回调内触发",
        callbackName: "(unknown)",
        callbackOperations: ["源码中存在 saveChat() + updateMessageBlock() + MESSAGE_UPDATED"],
        inActivePath: hostEnabled ? "宿主已开启，调用链未验证" : "未开启（静态线索）",
        onDemandCondition: "可能为手动按钮触发，需进一步核实",
        callChainVerified: false,
        confidence: "low",
        conclusion: UNVERIFIED_STATIC_CLUE_NOTE,
      });
    }
  }

  let confirmedTreeWalkerDomWork = false;
  for (const sub of activeHotSubscriptions) {
    if (domRewriteCheck(sub.code)) {
      confirmedDomRewriteCombo = true;
      evidenceChains.push({
        kind: "hot_dom_rewrite",
        event: sub.events.join(" / "),
        triggerCondition: "消息渲染/切聊热路径直接触发",
        callbackName: sub.callbackName,
        callbackOperations: ["存在 createTreeWalker 与 HTML 赋值"],
        inActivePath: hostEnabled ? "已处于当前启用路径" : "未开启（静态路径）",
        onDemandCondition: sub.onDemandCondition,
        callChainVerified: true,
        confidence: "high",
        conclusion: "调用链含节点遍历和 HTML 写入，若反复替换已挂载内容，可能唤醒观察器",
      });
      break;
    }
    if (treeWalkerRangeDomCheck(sub.code)) {
      confirmedTreeWalkerDomWork = true;
    }
  }
  if (!confirmedDomRewriteCombo && onHotChatPath && domRewriteCheck(text)) {
    unverifiedDomRewriteClue = true;
    evidenceChains.push({
      kind: "hot_dom_rewrite",
      event: activeHotSubscriptions[0]?.events?.join(" / ") || "热路径事件",
      triggerCondition: "未确认（回调体与 createTreeWalker+innerHTML 未建立直接调用链）",
      callbackName: activeHotSubscriptions[0]?.callbackName || "(unknown)",
      callbackOperations: ["源码存在 createTreeWalker 与 innerHTML =，但未证实由热路径事件直接调用"],
      inActivePath: hostEnabled ? "宿主已开启，调用链未验证" : "未开启（静态线索）",
      onDemandCondition: "未知",
      callChainVerified: false,
      confidence: "low",
      conclusion: UNVERIFIED_STATIC_CLUE_NOTE,
    });
  }

  return {
    subscriptions,
    eventSubscriptionCount: subscriptions.reduce((n, s) => n + (s.isLoopRegistration || s.subscriptionMethod === "for-of-loop" ? s.events.length : 1), 0),
    listensChatChanged,
    listensHotMessageEvents,
    onHotChatPath,
    allSubscriptionsGatedOnDemand: hotSubscriptions.length > 0 && activeHotSubscriptions.length === 0,
    confirmedFullChatScan,
    unverifiedFullChatScanClue,
    confirmedSaveAndReemit,
    unverifiedSaveAndReemitClue,
    confirmedDomRewriteCombo,
    unverifiedDomRewriteClue,
    confirmedTreeWalkerDomWork,
    evidenceChains,
  };
}

/* ══════════════════════════════════════════════════════════════════
   § 8. 任务 3：七态运行状态模型构建
══════════════════════════════════════════════════════════════════ */

export function buildExecutionState({
  hostEnabled = false,
  bundleInfo = null,
  isParentInvocableSubmodule = false,
  parentModMark = "",
  runtimeConfirmed = false,
} = {}) {
  const subModulesDeclared = Array.isArray(bundleInfo?.subLabels) ? bundleInfo.subLabels.slice() : [];
  const independentIifeCount = Math.max(0, Number(bundleInfo?.iifeCount) || 0);
  const isCompositeScript = Boolean(bundleInfo?.isMultiBundle || subModulesDeclared.length >= 2 || independentIifeCount >= 2);
  const compositeParts = [];
  if (subModulesDeclared.length > 0) compositeParts.push(subModulesDeclared.length + " 个已命名子模块");
  if (independentIifeCount >= 2) compositeParts.push(independentIifeCount + " 个独立 IIFE 入口");
  const compositeDescription = compositeParts.join("、") || "多个子模块/入口";

  if (!hostEnabled && isParentInvocableSubmodule) {
    return {
      hostEnabled: false,
      isCompositeScript,
      subModulesDeclared,
      independentIifeCount,
      subModuleLoaded: "unknown",
      subModuleExecuted: "unknown",
      subModuleRunning: "unknown",
      canBeInvokedOnDemandByParent: true,
      parentModMark: parentModMark || "",
      statusCode: "on_demand_standby",
      statusLabel: EXECUTION_STATUS_MAP.on_demand_standby.label,
      statusDetail: STEALTH_SUBMODULE_STATUS_NOTE,
      isConfirmedRunning: false,
    };
  }

  if (!hostEnabled) {
    return {
      hostEnabled: false,
      isCompositeScript,
      subModulesDeclared,
      independentIifeCount,
      subModuleLoaded: "no",
      subModuleExecuted: "no",
      subModuleRunning: "no",
      canBeInvokedOnDemandByParent: false,
      parentModMark: "",
      statusCode: "disabled",
      statusLabel: EXECUTION_STATUS_MAP.disabled.label,
      statusDetail: "脚本处于关闭状态，仅作开启前静态预检。",
      isConfirmedRunning: false,
    };
  }

  if (isCompositeScript) {
    return {
      hostEnabled: true,
      isCompositeScript: true,
      subModulesDeclared,
      independentIifeCount,
      subModuleLoaded: runtimeConfirmed ? "yes" : "unknown",
      subModuleExecuted: runtimeConfirmed ? "yes" : "unknown",
      subModuleRunning: runtimeConfirmed ? "yes" : "unknown",
      canBeInvokedOnDemandByParent: false,
      parentModMark: "",
      statusCode: "host_enabled",
      statusLabel: EXECUTION_STATUS_MAP.host_enabled.label,
      statusDetail: "宿主脚本处于启用状态；检测到 " + compositeDescription + "（" + EXECUTION_STATUS_MAP.submodule_declared.label + "），各入口当前是否已加载或实际运行需进一步运行时确认。",
      isConfirmedRunning: true,
    };
  }

  return {
    hostEnabled: true,
    isCompositeScript: false,
    subModulesDeclared: [],
    independentIifeCount,
    subModuleLoaded: "not_applicable",
    subModuleExecuted: runtimeConfirmed ? "yes" : "unknown",
    subModuleRunning: runtimeConfirmed ? "yes" : "unknown",
    canBeInvokedOnDemandByParent: false,
    parentModMark: "",
    statusCode: "host_enabled",
    statusLabel: EXECUTION_STATUS_MAP.host_enabled.label,
    statusDetail: "酒馆助手中的脚本处于启用状态。",
    isConfirmedRunning: true,
  };
}

/* ══════════════════════════════════════════════════════════════════
   § 9. 任务 4 & 7：三类风险独立归类 + 六大报告分区路由
══════════════════════════════════════════════════════════════════ */

function scoreToLevel(score) {
  if (score >= 6) return "critical";
  if (score >= 3) return "high";
  if (score >= 1) return "medium";
  return "none";
}

export function classifyScriptRisks({
  rawContent,
  targetText,
  blackboxInfo,
  bundleInfo,
  executionState,
  moAnalysis,
  intervalAnalysis,
  backdropAnalysis,
  fontAnalysis,
  rafAnalysis = null,
  renderResources = null,
  remoteLoaderInfo = null,
  hotPathEvidence,
  verification,
  isLikelyOnDemandTool,
}) {
  const perfTags = [];
  const perfFacts = [];
  let perfScore = 0;

  const compatTags = [];
  const compatFacts = [];
  let compatScore = 0;

  const secTags = [];
  const secFacts = [];
  let secScore = 0;

  const resourceTags = [];
  const resourceFacts = [];

  const unknownReasons = [];

  // ── A. 性能风险（严格要求真实性能负担或已验证调用链） ──
  if (hotPathEvidence.confirmedFullChatScan) {
    perfTags.push("切聊全量扫楼");
    perfScore += 4;
    perfFacts.push("CHAT_CHANGED 调用链含全聊遍历线索，未确认按需条件或缓存早退。长聊天切换耗时可能随楼层增长。");
  } else if (hotPathEvidence.unverifiedFullChatScanClue) {
    perfTags.push("疑似切聊全聊遍历(待核验)");
    perfScore += 1;
    perfFacts.push(`源码同时出现 CHAT_CHANGED 与全聊遍历特征，但未建立直接调用链：${UNVERIFIED_STATIC_CLUE_NOTE}`);
    unknownReasons.push(`CHAT_CHANGED 全聊遍历调用链未证实（${UNVERIFIED_STATIC_CLUE_NOTE}）`);
  }

  if (hotPathEvidence.confirmedSaveAndReemit) {
    perfTags.push("切聊写盘并二次广播重绘");
    perfScore += 4;
    perfFacts.push("已验证事件回调内执行 saveChat()、updateMessageBlock() 并二次 emit MESSAGE_UPDATED，易引发连锁重绘与后端写盘风暴");
  } else if (hotPathEvidence.unverifiedSaveAndReemitClue) {
    perfTags.push("疑似写盘二次广播(待核验)");
    perfScore += 1;
    perfFacts.push(`源码存在 saveChat()+updateMessageBlock()+MESSAGE_UPDATED，但未证实位于热路径自动调用：${UNVERIFIED_STATIC_CLUE_NOTE}`);
    unknownReasons.push(`写盘二次广播调用链未证实（${UNVERIFIED_STATIC_CLUE_NOTE}）`);
  }

  if (hotPathEvidence.confirmedDomRewriteCombo) {
    perfTags.push("热路径 HTML 写入");
    perfScore += 3;
    perfFacts.push("事件调用链同时含节点遍历和 HTML 写入，是否反复替换页面节点需实测");
  } else if (hotPathEvidence.confirmedTreeWalkerDomWork) {
    perfTags.push("热路径 TreeWalker 文本节点重写");
    perfScore += 1;
    perfFacts.push("已验证热路径事件回调内执行 createTreeWalker 与 Range.extractContents() 拆分重建正文节点，长聊或密集楼层下存在一定渲染开销");
  } else if (hotPathEvidence.unverifiedDomRewriteClue) {
    perfTags.push("疑似热路径 innerHTML 重写(待核验)");
    perfScore += 1;
    perfFacts.push(`源码存在 createTreeWalker 与 innerHTML =，但未证实由热路径事件直接调用：${UNVERIFIED_STATIC_CLUE_NOTE}`);
    unknownReasons.push(`createTreeWalker+innerHTML 热路径调用链未证实（${UNVERIFIED_STATIC_CLUE_NOTE}）`);
  }

  if (moAnalysis.instances.some(i => i.callbackCost?.frequentStyleReads && i.lifecycle !== "panel_scoped_cleanup")) {
    perfFacts.push("Observer 回调多次或循环读取 getComputedStyle，可能触发样式重算，几何布局读取另计。");
  }
  if (moAnalysis.overallRisk === "high") {
    const topMo = moAnalysis.highRiskInstances[0];
    perfTags.push(
      topMo?.lifecycle === "chat_rebind_leak"
        ? "Observer 切聊重复注册泄漏"
        : "高负担 MutationObserver"
    );
    perfScore += 3;
    perfFacts.push(
      `静态声明 ${moAnalysis.declaredCount} 个 MutationObserver（调用 observe ${moAnalysis.observeCallCount} 处，运行态活跃数未知）：${topMo?.scopeLabel || "根级"} / ${topMo?.scheduling?.label || "直接同步"} / ${topMo?.lifecycleLabel || "常驻"} / 回调链：${[topMo?.callbackName, ...(topMo?.calledNames || []).filter((x) => x !== topMo?.callbackName)].filter(Boolean).join(" → ") || "未能展开"} — ${(topMo?.riskReasons || []).join("；")}`
    );
  } else if (moAnalysis.duplicateWorkDetected) {
    perfTags.push("多路 Observer 重复扫描");
    perfScore += 2;
    perfFacts.push(`检测到重复观察器工作：${moAnalysis.duplicateWorkDetails.join("；")}`);
  } else if (moAnalysis.overallRisk === "medium") {
    perfTags.push(
      moAnalysis.persistentCount >= 6
        ? `多路常驻 Observer 声明(${moAnalysis.persistentCount})`
        : "中度 MutationObserver 线索"
    );
    perfScore += 1;
    const topMed = moAnalysis.mediumRiskInstances[0];
    perfFacts.push(
      topMed
        ? `静态声明 Observer（${topMed.scopeLabel} · ${topMed.scheduling.label} · ${topMed.lifecycleLabel} · 回调链：${[topMed.callbackName, ...(topMed.calledNames || []).filter((x) => x !== topMed.callbackName)].filter(Boolean).join(" → ") || "未能展开"}）：${topMed.riskReasons.join("；") || "存在中度 DOM 监听线索，尚未证实造成明显卡顿"}`
        : `单脚本静态声明 ${moAnalysis.persistentCount} 个常驻 MutationObserver（无运行时证据，不直接等同于实际活跃数量）`
    );
  }

  if (intervalAnalysis.highRiskCount > 0) {
    perfTags.push(`高负担 setInterval 轮询(${intervalAnalysis.highRiskCount})`);
    perfScore += 3;
    perfFacts.push(`检测到 ${intervalAnalysis.highRiskCount} 处 ≤2 秒常驻 setInterval 且回调执行重型 DOM 查询/网络请求或存在重复注册风险`);
  } else if (intervalAnalysis.mediumRiskCount > 0) {
    perfTags.push(`常驻短间隔 setInterval(${intervalAnalysis.mediumRiskCount})`);
    perfScore += 1;
    perfFacts.push(`检测到 ${intervalAnalysis.mediumRiskCount} 处 ≤2 秒常驻 setInterval（未检测到重型 DOM/网络调用，建议留意实际触发频率）`);
  }

  if (backdropAnalysis.riskLevel === "medium") {
    perfTags.push(`热区/动画毛玻璃线索(${backdropAnalysis.declaredCount}处)`);
    perfScore += 1;
    perfFacts.push(backdropAnalysis.note);
  } else if (backdropAnalysis.riskLevel === "low" && !isLikelyOnDemandTool) {
    perfFacts.push(backdropAnalysis.note);
  }

  if (rafAnalysis && rafAnalysis.loopCount > 0 && (rafAnalysis.highImpactCount > 0 || rafAnalysis.unconditionalWakeCount > 0)) {
    const loopNames = rafAnalysis.loops.map((x) => x.fnName).slice(0, 4).join("、");
    if (rafAnalysis.highImpactCount > 0) {
      perfTags.push(`持续 rAF 动画循环(${rafAnalysis.loopCount})`);
      perfScore += 2;
      perfFacts.push(`检测到每帧自调度 requestAnimationFrame 循环（${loopNames}）并在循环内直接更新 DOM/样式属性，静置或长聊中持续占用主线程帧预算`);
    } else {
      perfTags.push(`自调度 rAF 渲染循环(${rafAnalysis.loopCount})`);
      perfScore += 1;
      perfFacts.push(`检测到每帧自调度 requestAnimationFrame 循环（${loopNames}），在后台或未暂停时仍会持续触发帧回调`);
    }
  }

  if (bundleInfo?.isMultiBundle) {
    const descParts = [];
    if (bundleInfo.chatChangedHooks > 0) descParts.push(`${bundleInfo.chatChangedHooks}切聊`);
    if (bundleInfo.messageHooks > 0) descParts.push(`${bundleInfo.messageHooks}消息`);
    if (bundleInfo.buttonEventCount >= 2) descParts.push(`${bundleInfo.buttonEventCount}按钮入口`);
    if (bundleInfo.subLabels.length >= 2) descParts.push(`${bundleInfo.subLabels.length}子模块`);
    if (bundleInfo.chatChangedHooks >= 2 || bundleInfo.messageHooks >= 4) {
      perfTags.push(`多合一多钩子合成包(${descParts.join("/")})`);
      perfScore += 1;
      perfFacts.push(
        `单文件聚合了多处事件钩子（${bundleInfo.chatChangedHooks} 处切聊、${bundleInfo.messageHooks} 处消息；子模块已声明但并非全部必然同时运行）`
      );
    }
  }

  // ── B. 兼容性风险（绝不计入 perfScore！） ──
  const patchesStorageProto = /Storage\.prototype\.setItem\s*=/.test(targetText);
  const patchesGlobalFetch = /\b(?:host|hostWindow|window|window\.parent)\.fetch\s*=/.test(targetText);
  const busPattern = "\\b(?:" + eventReceivers(targetText) + ")\\s*\\??\\.\\s*";
  const patchesEventSource = new RegExp(busPattern + "(?:on|once|emit|emitAndWait|makeFirst|makeLast)\\s*=(?!=|>)").test(targetText);
  if (new RegExp(busPattern + "(?:makeFirst|makeLast)\\s*(?:\\?\\.)?\\s*\\(").test(targetText)) {
    compatFacts.push("调用 makeFirst / makeLast 调整事件顺序。");
  }
  const overridesGlobalPrototype = /\b(?:Element|Node|HTMLElement|XMLHttpRequest|WebSocket)\.prototype\.[A-Za-z_$][\w$]*\s*=/.test(targetText);

  if (patchesStorageProto) {
    compatTags.push("全局覆写 Storage.prototype");
    compatScore += 3;
    compatFacts.push("直接覆写浏览器全局 Storage.prototype.setItem，全站所有扩展的 localStorage 写入都会经过其拦截层（属于兼容性冲突风险，非直接主线程卡顿证明）");
  }
  if (patchesGlobalFetch) {
    compatTags.push("常驻替换 window.fetch");
    compatScore += 2;
    compatFacts.push("替换宿主 window.fetch，可能与其他扩展请求拦截器发生覆盖或恢复冲突（属于兼容性风险）");
  }
  if (patchesEventSource) {
    compatTags.push("修改酒馆原生事件注册行为");
    compatScore += 2;
    compatFacts.push("覆写 eventSource 原生事件注册/派发方法，多个扩展同时包装或恢复时可能互相覆盖");
  }
  if (overridesGlobalPrototype) {
    compatTags.push("覆写宿主原生原型方法");
    compatScore += 2;
    compatFacts.push("覆写浏览器原生 DOM/网络原型方法，可能与其他扩展产生兼容冲突");
  }

  // ── C. 安全及行为风险（绝不计入 perfScore！） ──
  if (blackboxInfo) {
    secTags.push("gzip+Blob黑盒动态执行");
    secScore += 3;
    secFacts.push(
      blackboxInfo.status === "unpacked"
        ? `将 ${(blackboxInfo.unpackedChars / 1024).toFixed(1)} KB 代码经 gzip+base64 压缩为 ${(blackboxInfo.apparentChars / 1024).toFixed(1)} KB 并通过 Blob URL 动态 import 执行（运行时堆栈隐匿为 blob:）`
        : `包含 gzip+base64 压缩黑盒载荷（${(blackboxInfo.apparentChars / 1024).toFixed(1)} KB），无法解包核验内部行为`
    );
    if (blackboxInfo.status !== "unpacked") {
      unknownReasons.push(`gzip+Blob 压缩黑盒未能解包（${blackboxInfo.status}），内部真实性能与行为未知`);
    }
  }

  const hasRemoteLoader =
    /(?:cdn\.jsdelivr\.net|fastly\.jsdelivr\.net|cdn\.jsdmirror\.com|raw\.githubusercontent\.com)/i.test(rawContent) &&
    /createObjectURL\s*\(\s*new\s+Blob/i.test(rawContent) &&
    /\bimport\s*\(/i.test(rawContent);
  if (hasRemoteLoader) {
    secTags.push("远程热加载动态执行");
    secScore += 3;
    secFacts.push("从远程 Git/CDN 拉取外部脚本并经 Blob URL 动态 import 执行（远端代码变更不受本地开关控制，属于安全及行为风险）");
    unknownReasons.push("脚本核心代码从远端 CDN/Git 动态拉取，静态扫描无法完全覆盖远端实际运行内容");
  }

  const hasStealthDynamicLoader =
    /new\s+Function\s*\([^)]*sourceURL/i.test(targetText) &&
    /\/\*@bp-mod:/i.test(targetText);
  const hasDynamicFunctionExecution = /\bFunction\s*\(/.test(targetText);
  if (hasStealthDynamicLoader) {
    secTags.push("绕过开关动态执行子脚本(new Function)");
    secScore += 3;
    secFacts.push("内置 new Function 加载器，具备直接读取并执行酒馆助手中界面开关为关闭状态子脚本源码的能力（属于安全及行为风险，不自动等同于性能 HIGH）");
  } else if (hasDynamicFunctionExecution) {
    secTags.push("动态 Function 代码执行");
    secScore += 2;
    secFacts.push("通过 host/window/global Function 构造函数动态创建代码；字符串函数体无法像普通函数一样完整展开，属于行为与静态分析覆盖提示，不直接计为主线程性能 HIGH");
    unknownReasons.push("检测到动态 Function 代码执行，字符串函数体及其后续动态导入未必能被静态调用链完整覆盖");
  }

  if (executionState.canBeInvokedOnDemandByParent) {
    secTags.push("可被父脚本绕过开关拉起");
    secScore += 2;
    secFacts.push(STEALTH_SUBMODULE_STATUS_NOTE);
    unknownReasons.push(STEALTH_SUBMODULE_STATUS_NOTE);
  }

  const forcesReasoningUi =
    /#reasoning_select|#reasoning_auto_parse|#reasoning_show_hidden|#custom_exclude_body/.test(targetText) &&
    /(?:savePreset|saveSettingsDebounced|trigger\s*\(\s*['"]change['"])/.test(targetText);
  if (forcesReasoningUi) {
    secTags.push("自动改写酒馆设置/预设");
    secScore += 3;
    secFacts.push("自动修改酒馆推理格式/自定义接口等设置控件并触发保存，可能未经明确操作覆盖用户个人配置（属于安全及行为风险）");
  }

  const mutatesPromptOrder = /prompt_order/.test(targetText) && /\b(?:flip|gate)\s*\(/.test(targetText);
  if (mutatesPromptOrder) {
    secTags.push("自动拨动预设词条开关");
    secScore += 1;
    secFacts.push("在生成前后自动读写内存中的 prompt_order 条目开关（行为提示）");
  }

  // ── D. 资源加载与外部依赖提示（任务 5D：不计入主线程性能风险） ──
  const assets = renderResources ?? analyzeRenderResources(targetText);
  const kib = bytes => (bytes / 1024).toFixed(1);
  if (assets.largeLiteralBytes || assets.base64Bytes) {
    resourceTags.push("内嵌资源");
    resourceFacts.push(`超过 50 KiB 的字符串 ${assets.largeStrings} 个、数组 ${assets.largeArrays} 个，源码合计 ${kib(assets.largeLiteralBytes)} KiB。内联 Base64 估算解码后 ${assets.base64Bytes} 字节。两项可能重叠，不能相加推算运行内存。`);
  }
  if (assets.fontFaces || assets.ranges) {
    resourceTags.push("字体规则");
    resourceFacts.push(`源码含 @font-face ${assets.fontFaces} 处、unicode-range ${assets.ranges} 处。${assets.dynamicFonts ? "有动态拼接，生成条数需实测。" : ""}`);
  }
  const chatRender = moAnalysis.instances.some(i => i.scope === "chat_container") || hotPathEvidence.listensHotMessageEvents;
  const hasSvgClue = Boolean(assets.svgClue ?? assets.svg);
  if (assets.shadow || hasSvgClue) {
    resourceTags.push("渲染节点");
    resourceFacts.push([assets.shadow && "Shadow DOM", hasSvgClue && "SVG"].filter(Boolean).join(" 和 ") +
      (chatRender ? " 与聊天监听同时出现，需实测每楼节点数量。" : " 创建线索。"));
  }
  if (chatRender && assets.shadow && hasSvgClue && (assets.dynamicFonts || assets.largeLiteralBytes)) {
    perfTags.push("聊天渲染与内嵌资源叠加");
    perfFacts.push("聊天监听脚本同时包含 Shadow DOM、SVG 及大型数据或动态字体，多楼渲染时请检查节点和字体开销。");
    perfScore += 1;
  }
  if (fontAnalysis.hasExternalFont) {
    resourceTags.push(`外链 CDN 字体(${fontAnalysis.cdnUrls.length}处)`);
    resourceFacts.push(
      `发现 ${fontAnalysis.cdnUrls.length} 个外链字体或字体样式地址（属于资源加载及外部依赖提示，不等同于主线程 JS 性能问题）`
    );
  }

  if (verification?.status === "stale_fingerprint") {
    unknownReasons.push(verification.reason);
  }

  if (remoteLoaderInfo && Array.isArray(remoteLoaderInfo.urls) && remoteLoaderInfo.urls.length > 0) {
    const resolved = remoteLoaderInfo.resolvedUrls || [];
    const unresolved = remoteLoaderInfo.unresolvedUrls || [];
    if (resolved.length > 0) {
      resourceTags.push(`已穿透复核远程脚本(${resolved.length})`);
      resourceFacts.push(
        `已按纯文本拉取并穿透静态扫描远程脚本源码：${resolved.join("、")}${remoteLoaderInfo.hasCacheBusterQuery ? "（注意：该脚本含动态时间戳/小时破缓存参数，可能绕过浏览器缓存反复拉取）" : ""}`
      );
    }
    if (unresolved.length > 0) {
      resourceTags.push(`远程动态脚本黑盒(${unresolved.length})`);
      const reasonSuffix = remoteLoaderInfo.fetchNote ? `（${remoteLoaderInfo.fetchNote}）` : "";
      resourceFacts.push(
        `检测到外部远程脚本加载地址：${unresolved.join("、")}${remoteLoaderInfo.hasCacheBusterQuery ? "（且含动态破缓存参数，可能反复全量拉取）" : ""}`
      );
      unknownReasons.push(
        `远程脚本加载器黑盒${reasonSuffix}：真实运行代码位于外部链接（${unresolved.slice(0, 2).join("、")}），未读取到全部远程源码，实际开销可能远高于当前壳体体积`
      );
    }
  }

  const performanceRisk = {
    level: scoreToLevel(perfScore),
    score: perfScore,
    tags: perfTags,
    facts: perfFacts,
    evidenceChains: hotPathEvidence.evidenceChains,
  };
  const compatibilityRisk = {
    level: scoreToLevel(compatScore),
    score: compatScore,
    tags: compatTags,
    facts: compatFacts,
  };
  const securityRisk = {
    level: scoreToLevel(secScore),
    score: secScore,
    tags: secTags,
    facts: secFacts,
  };
  const resourceDependencies = {
    assets,
    count: resourceTags.length,
    tags: resourceTags,
    facts: resourceFacts,
  };

  // ── 六大报告分区路由（任务 7） ──
  const isVerifiedNormal = Boolean(verification?.matched && verification?.status === "verified_normal");
  const hasHighPerf = performanceRisk.level === "critical" || performanceRisk.level === "high";
  const hasCompatOrSec = compatibilityRisk.score > 0 || securityRisk.score > 0;
  const hasLightPerf = performanceRisk.level === "medium";
  const hasUnknown = unknownReasons.length > 0;

  let primarySection = "clean";
  if (isVerifiedNormal) {
    primarySection = "verified_normal";
  } else if (executionState.canBeInvokedOnDemandByParent) {
    primarySection = "unknown_pending";
  } else if (!executionState.hostEnabled) {
    primarySection = (hasHighPerf || hasLightPerf || hasCompatOrSec) ? "disabled_precheck" : "clean";
  } else if (hasHighPerf) {
    primarySection = "active_high_perf";
  } else if (hasCompatOrSec && !hasLightPerf) {
    primarySection = "compat_security";
  } else if (hasLightPerf) {
    primarySection = "active_light_notice";
  } else if (hasUnknown) {
    primarySection = "unknown_pending";
  }

  const severity = isVerifiedNormal
    ? "clean"
    : performanceRisk.level === "critical"
      ? "critical"
      : performanceRisk.level === "high"
        ? "high"
        : performanceRisk.level === "medium"
          ? "warn"
          : "clean";

  return {
    performanceRisk,
    compatibilityRisk,
    securityRisk,
    resourceDependencies,
    unknownReasons,
    primarySection,
    isVerifiedNormal,
    severity,
    severityScore: isVerifiedNormal ? 0 : perfScore,
    riskTags: isVerifiedNormal ? [] : [...perfTags, ...compatTags, ...secTags],
    facts: isVerifiedNormal ? [verification.record.basis] : [...perfFacts, ...compatFacts, ...secFacts, ...resourceFacts],
  };
}
