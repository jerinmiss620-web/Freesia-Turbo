/*! Freesia Turbo · Copyright (c) 2026 小松鼠 & Gemini · All Rights Reserved · FT-67D7D5FFF83816 */
// Freesia Turbo · modules/blackhole-radar.js (Blackhole Radar 2.0.9)
// 脚本与正则性能黑洞雷达（Blackhole Radar）：
//   - 纯只读静态扫描 + 源码 SHA-256 已核验记录匹配 + 正则盾运行期熔断记录联动，绝不自动禁用或修改第三方脚本
//   - 严格区分「性能风险 / 兼容性风险 / 安全及行为风险 / 外部资源依赖」，互不污染性能 HIGH 结论
//   - 严格区分七态执行状态（宿主已开启 / 子模块已声明 / 已加载 / 运行中 / 按需待命 / 未开启 / 状态未知）
//   - 四维拆解 MutationObserver（监听范围 / 回调执行成本 / 调度方式 / 生命周期），保留全部真实高危检测能力
//   - 输出风险分区、未命中规则清单与完整脚本清单，并显式显示全局/预设/角色来源覆盖状态

import {
  EXECUTION_STATUS_MAP,
  STEALTH_SUBMODULE_STATUS_NOTE,
  UNVERIFIED_STATIC_CLUE_NOTE,
  computeSha256Hex,
  loadVerifiedAssessments,
  matchVerifiedAssessment,
  analyzeMutationObservers,
  analyzeSetIntervals,
  analyzeBackdropFilters,
  analyzeExternalFonts,
  analyzeAnimationLoops,
  extractRemoteScriptUrls,
  verifyHotPathEvidence,
  countInvokedIifeEntries,
  buildExecutionState,
  classifyScriptRisks,
} from "./blackhole-risk-classifier.js";
import { analysisPass } from "./static-analysis.js";
import { extractCharacterTavernHelperScripts, inspectRegexEntriesList } from "./character-card-preflight.js";

export {
  EXECUTION_STATUS_MAP,
  STEALTH_SUBMODULE_STATUS_NOTE,
  UNVERIFIED_STATIC_CLUE_NOTE,
  computeSha256Hex,
  loadVerifiedAssessments,
  matchVerifiedAssessment,
  analyzeMutationObservers,
  analyzeSetIntervals,
  analyzeBackdropFilters,
  analyzeExternalFonts,
  analyzeAnimationLoops,
  extractRemoteScriptUrls,
  verifyHotPathEvidence,
};

export const RADAR_VERSION = "2.0.9";

export function summarizeCombination(scripts, regexGroups = null) {
  const observers = { chat: 0, page: 0, total: 0 };
  for (const script of scripts) {
    if (!script.enabled) continue;
    // Multiple observe() calls can belong to the same declaration.
    const chat = new Set(), page = new Set();
    for (const instance of script.moAnalysis?.instances || []) {
      if (!instance.observed || !instance.hasSubtree) continue;
      const key = instance.declIndex ?? instance;
      if (instance.scope === "chat_container") chat.add(key);
      if (instance.isRoot) page.add(key);
    }
    observers.chat += chat.size;
    observers.page += page.size;
    observers.total += new Set([...chat, ...page]).size;
  }
  const byId = new Map(), seen = new Set();
  for (const [scope, entries] of regexGroups || []) {
    if (!Array.isArray(entries)) continue;
    for (const r of entries) {
      if (!r?.id || seen.has(r)) continue;
      seen.add(r);
      const id = String(r.id).trim();
      if (!id) continue;
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push({ scope, name: String(r.scriptName || "未命名").slice(0, 64), disabled: Boolean(r.disabled) });
    }
  }
  const duplicates = [];
  for (const [id, entries] of byId) {
    if (entries.length > 1) duplicates.push({ id, entries, enabled: entries.filter(e => !e.disabled).length });
  }
  return { observers, duplicates, regexChecked: regexGroups !== null };
}

export function createBlackholeRadar({ regexShield, fetchFn = null } = {}) {
  const WIN = typeof window !== "undefined" ? window : globalThis;

  function getSTContext() {
    try {
      return WIN.SillyTavern?.getContext?.() || null;
    } catch (_) {
      return null;
    }
  }

  function decodeBase64ToUint8(b64) {
    if (typeof WIN.atob === "function") {
      const bin = WIN.atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof Buffer === "function") {
      return new Uint8Array(Buffer.from(b64, "base64"));
    }
    return null;
  }

  async function tryDecompressGzipBase64(b64) {
    try {
      const bytes = decodeBase64ToUint8(b64);
      if (!bytes || bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return null;
      const DS = WIN.DecompressionStream || globalThis.DecompressionStream;
      if (typeof DS !== "function") {
        return { decompressedText: null, rawCompressedBytes: bytes.length, status: "decompression-api-unavailable" };
      }
      const stream = new DS("gzip");
      const writer = stream.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const reader = stream.readable.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
          if (total > 4 * 1024 * 1024) {
            try { reader.cancel(); } catch (_) {}
            return { decompressedText: null, rawCompressedBytes: bytes.length, status: "payload-too-large" };
          }
        }
      }
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
      }
      const decoder = new (WIN.TextDecoder || globalThis.TextDecoder)("utf-8");
      return {
        decompressedText: decoder.decode(merged),
        rawCompressedBytes: bytes.length,
        unpackedBytes: total,
        status: "ok",
      };
    } catch (_) {
      return { decompressedText: null, rawCompressedBytes: 0, status: "decompress-error" };
    }
  }

  function extractCallChainHints(normSrc) {
    const s = String(normSrc || "");
    if (!s) return [];
    const calls = [];
    const seen = new Set();
    const skip = new Set([
      "getContext", "getElementById", "querySelectorAll", "querySelector",
      "setInterval", "clearInterval", "setTimeout", "clearTimeout",
      "Promise", "async", "await", "return", "function", "catch",
      "if", "switch", "while", "for", "typeof",
      "Map", "Set", "Array", "Object", "Boolean", "String", "Number",
      "parseFloat", "parseInt", "Math", "Date", "JSON", "Error", "console",
    ]);
    const re = /\b([A-Za-z_$][\w$]{2,}(?:\.[A-Za-z_$][\w$]{2,})?)\s*\(/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      const tok = m[1];
      const base = tok.split(".")[0];
      if (skip.has(tok) || skip.has(base) || seen.has(tok)) continue;
      seen.add(tok);
      calls.push(tok);
      if (calls.length >= 8) break;
    }
    return calls;
  }

  function collectTavernHelperScriptTrees(explicitTrees = null, { includeCharacter = true, includeDiagnostics = true } = {}) {
    const buckets = [];
    const sourceDiagnostics = includeDiagnostics ? [] : null;
    const pendingAsync = [];
    const allTreeSources = [
      ["global", "酒馆助手全局脚本树"],
      ["preset", "当前预设脚本树"],
      ["character", "当前角色脚本树"],
    ];
    const treeSources = includeCharacter ? allTreeSources : allTreeSources.filter(([type]) => type !== "character");
    const treeItemSignature = (item) => {
      if (!item || typeof item !== "object") return "";
      if (item.id) return "id:" + String(item.id);
      if (item.type === "folder" || Array.isArray(item.scripts)) {
        const children = Array.isArray(item.scripts) ? item.scripts : [];
        return "folder:" + String(item.name || "") + ":" + children.map(treeItemSignature).join("|");
      }
      return "script:" + String(item.name || "") + ":" + String(item.content || "") + ":" + String(item.info || "");
    };
    const recordSource = (source, status, count = 0, detail = "", scriptCount = null) => {
      if (!sourceDiagnostics) return;
      const existing = sourceDiagnostics.find((x) => x.source === source);
      if (existing) {
        existing.status = status;
        existing.count = count;
        existing.scriptCount = scriptCount;
        existing.detail = detail;
      } else {
        sourceDiagnostics.push({ source, status, count, scriptCount, detail });
      }
    };
    const pushList = (list, origin, scope, source = origin, detail = "") => {
      if (!Array.isArray(list)) {
        recordSource(source, "invalid-shape", 0, "返回值不是脚本数组");
        return false;
      }
      recordSource(source, list.length > 0 ? "read" : "empty", list.length, detail, flattenScriptTree(list).length);
      if (list.length > 0) buckets.push({ origin, scope, list });
      return true;
    };

    if (Array.isArray(explicitTrees)) {
      pushList(explicitTrees, "显式传入脚本树", "explicit", "显式传入脚本树");
      const explicitMerged = [];
      const explicitSeen = new Set();
      let explicitDuplicates = 0;
      for (const item of explicitTrees) {
        if (!item || typeof item !== "object") continue;
        const key = item.id ? "explicit:" + item.id : "explicit:" + treeItemSignature(item);
        if (explicitSeen.has(key)) { explicitDuplicates += 1; continue; }
        explicitSeen.add(key);
        explicitMerged.push({ ...item, _origin: "显式传入脚本树" });
      }
      return {
        trees: explicitMerged,
        sourceDiagnostics: sourceDiagnostics || [],
        sourceCoverageComplete: false,
        sourceCoverageMode: "explicit",
        duplicateCount: explicitDuplicates,
        pendingAsync,
        finalize: () => null,
      };
    }

    const ctx = getSTContext();
    const readDirect = (source, scope, reader) => {
      try {
        const list = reader(ctx);
        if (Array.isArray(list)) pushList(list, source, scope, source);
        else recordSource(source, list == null ? "not-exposed" : "invalid-shape", 0, list == null ? "当前 Context 未暴露该字段" : "返回值不是脚本数组");
      } catch (error) {
        recordSource(source, "error", 0, String(error?.message || error).slice(0, 180));
      }
    };

    readDirect("当前预设配套脚本", "preset", (c) => c?.chatCompletionSettings?.extensions?.tavern_helper?.scripts);
    readDirect("酒馆助手全局脚本", "global", (c) => c?.extensionSettings?.tavern_helper?.script?.scripts || c?.extensionSettings?.tavern_helper?.scripts);

    let getTrees = null;
    try {
      getTrees = WIN.TavernHelper?.getScriptTrees || WIN.getScriptTrees;
    } catch (error) {
      for (const [, label] of treeSources) recordSource(label, "error", 0, String(error?.message || error).slice(0, 180));
    }

    if (typeof getTrees === "function") {
      for (const [type, label] of treeSources) {
        try {
          const trees = getTrees({ type });
          if (trees && typeof trees.then === "function") {
            recordSource(label, "async-unsupported", 0, "当前脚本树 API 返回 Promise；本次同步静态扫描未等待异步结果");
            pendingAsync.push({ type, label, promise: trees });
          } else {
            pushList(trees, label, type, label);
          }
        } catch (error) {
          recordSource(label, "error", 0, String(error?.message || error).slice(0, 180));
        }
      }
    } else if (!sourceDiagnostics || !sourceDiagnostics.some((x) => x.status === "error")) {
      for (const [, label] of treeSources) {
        recordSource(label, "api-unavailable", 0, "未发现 getScriptTrees API，无法确认该来源是否完整");
      }
    }

    const finalize = () => {
      if (includeCharacter) {
        const charEntry = (sourceDiagnostics || []).find((x) => x.source === "当前角色脚本树");
        const charDone = charEntry && (charEntry.status === "read" || charEntry.status === "empty");
        if (!charDone) {
          try {
            const chid = ctx?.characterId;
            const charObj = chid !== undefined && chid !== null ? ctx?.characters?.[chid] : null;
            const hasThField = Boolean(charObj?.data?.extensions?.tavern_helper || charObj?.extensions?.tavern_helper);
            if (hasThField) {
              const directCharScripts = extractCharacterTavernHelperScripts(charObj);
              pushList(
                directCharScripts,
                "当前角色配套脚本（卡内直读）",
                "character",
                "当前角色脚本树",
                "已从当前角色卡 tavern_helper 字段直接补充读取"
              );
            }
          } catch (_) {}
        }
      }

      const merged = [];
      const seenKeys = new Set();
      let duplicateCount = 0;
      for (const bucket of buckets) {
        for (const item of bucket.list) {
          if (!item || typeof item !== "object") continue;
          const id = item.id ? String(item.id) : "";
          const key = id
            ? bucket.scope + ":" + id
            : bucket.scope + ":" + treeItemSignature(item);
          if (seenKeys.has(key)) { duplicateCount += 1; continue; }
          seenKeys.add(key);
          merged.push({ ...item, _origin: bucket.origin });
        }
      }

      const treeStatus = new Map(
        (sourceDiagnostics || []).filter((x) => treeSources.some(([, label]) => label === x.source)).map((x) => [x.source, x.status])
      );
      const sourceCoverageComplete = Boolean(includeDiagnostics && treeSources.every(([, label]) => {
        const status = treeStatus.get(label);
        return status === "read" || status === "empty";
      }));

      return {
        trees: merged,
        sourceDiagnostics: sourceDiagnostics || [],
        sourceCoverageComplete,
        sourceCoverageMode: "tavern-helper-api",
        duplicateCount,
      };
    };

    const result = finalize();
    return {
      ...result,
      pendingAsync,
      resolveAsync: async () => {
        for (const item of pendingAsync) {
          try {
            const awaited = await item.promise;
            pushList(awaited, item.label, item.type, item.label);
          } catch (error) {
            recordSource(item.label, "error", 0, String(error?.message || error).slice(0, 180));
          }
        }
        return finalize();
      },
    };
  }

  function flattenScriptTree(nodes, folderName = "", folderEnabled = true, origin = "") {
    const out = [];
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (!node || typeof node !== "object") continue;
      const curOrigin = node._origin || origin || "酒馆助手脚本";
      if (node.type === "folder" || Array.isArray(node.scripts)) {
        const fName = String(node.name || "未命名脚本包");
        const fEnabled = node.enabled !== false && folderEnabled;
        out.push(...flattenScriptTree(node.scripts || [], fName, fEnabled, curOrigin));
      } else if (typeof node.content === "string") {
        out.push({
          id: String(node.id || ""),
          name: String(node.name || "未命名脚本"),
          folder: folderName || "(顶层独立脚本)",
          origin: curOrigin,
          enabled: Boolean(node.enabled !== false && folderEnabled),
          rawEnabled: node.enabled !== false,
          content: node.content,
          info: String(node.info || ""),
        });
      }
    }
    return out;
  }

  function inspectBundledInternals(targetText, hotPathEvidence = null) {
    const s = String(targetText || "");
    const subscriptions = Array.isArray(hotPathEvidence?.subscriptions) ? hotPathEvidence.subscriptions : [];
    const chatChangedHooks = Math.max(
      subscriptions.filter((x) => x.events?.some((e) => e === "CHAT_CHANGED" || e === "chat_id_changed")).length,
      (s.match(/(?:eventOn|eventSource\.(?:on|once|makeFirst|makeLast)|subscribe)\s*\([^\)\n]{0,80}CHAT_CHANGED/g) || []).length
    );
    const messageHooks = Math.max(
      subscriptions.filter((x) => x.events?.some((e) => ["MESSAGE_RECEIVED", "MESSAGE_UPDATED", "CHARACTER_MESSAGE_RENDERED", "STREAM_TOKEN_RECEIVED"].includes(e))).length,
      (s.match(/(?:eventOn|eventSource\.(?:on|once|makeFirst|makeLast)|subscribe)\s*\([^\)\n]{0,80}(?:MESSAGE_RECEIVED|MESSAGE_UPDATED|CHARACTER_MESSAGE_RENDERED|STREAM_TOKEN_RECEIVED)/g) || []).length
    );
    const iifeCount = countInvokedIifeEntries(s);

    const btnNames = new Set();
    for (const bm of s.matchAll(/getButtonEvent\s*\(\s*['"]([^'"]{1,36})['"]\s*\)/g)) {
      btnNames.add(bm[1].trim());
    }
    const buttonEventCount = btnNames.size;

    const subLabels = [];
    const seen = new Set();
    const pushLabel = (raw) => {
      const clean = String(raw || "").trim().slice(0, 42);
      if (
        clean.length >= 2 &&
        !/^(?:const|let|var|function|return|if|for|while|class|import|export)\b/i.test(clean) &&
        !/[{};]/.test(clean) &&
        !seen.has(clean)
      ) {
        seen.add(clean);
        subLabels.push(clean);
      }
    };

    const explicitRe = /(?:\/\/|\/\*)[ \t]*(?:@(?:script|subscript|bp-mod)[ \t]*[:=]?[ \t]*|[【\[](?:子脚本|内置脚本)[】\]][ \t]*[:：]?[ \t]*)([^\n*]{2,40})/gi;
    let m;
    while ((m = explicitRe.exec(s)) !== null && subLabels.length < 12) {
      pushLabel(m[1]);
    }
    let hasModTitlesLoader = false;
    const modTitlesMatch = s.match(/MOD_TITLES\s*=\s*\{([\s\S]{0,600})\}/);
    if (modTitlesMatch) {
      hasModTitlesLoader = true;
      for (const kv of modTitlesMatch[1].matchAll(/:\s*['"]([^'"]{2,36})['"]/g)) {
        pushLabel(kv[1]);
      }
    }

    const isMultiBundle = Boolean(
      chatChangedHooks >= 2 ||
      buttonEventCount >= 3 ||
      hasModTitlesLoader ||
      subLabels.length >= 2 ||
      iifeCount >= 2
    );

    return {
      isMultiBundle,
      iifeCount,
      chatChangedHooks,
      messageHooks,
      buttonEventCount,
      subLabels: subLabels.slice(0, 10),
    };
  }

  function findNearestSectionHint(rawText, matchPos) {
    if (!rawText || matchPos < 0) return "";
    const lookbackStart = Math.max(0, matchPos - 1200);
    const slice = rawText.slice(lookbackStart, matchPos);
    const headers = [...slice.matchAll(/(?:\/\/|\/\*)[ \t]*(?:@(?:script|subscript|bp-mod)[ \t]*[:=]?[ \t]*|[【\[](?:子脚本|内置脚本)[】\]][ \t]*[:：]?[ \t]*)([^\n*]{2,40})/gi)];
    if (headers.length > 0) {
      const candidate = headers[headers.length - 1][1].trim();
      if (!/[{};]/.test(candidate)) return candidate;
    }
    return "";
  }

  async function fetchRemoteScriptTextSafe(url, remoteCache) {
    if (!url || !/^https:\/\//i.test(url)) return { ok: false, reason: "invalid_url" };
    if (remoteCache.has(url)) return remoteCache.get(url);

    const doFetch =
      typeof fetchFn === "function"
        ? fetchFn
        : typeof WIN.fetch === "function"
          ? WIN.fetch.bind(WIN)
          : null;
    if (!doFetch) {
      const res = { ok: false, reason: "fetch_unavailable" };
      remoteCache.set(url, res);
      return res;
    }

    const ctrl = typeof WIN.AbortController === "function" ? new WIN.AbortController() : null;
    const timer = ctrl ? WIN.setTimeout?.(() => { try { ctrl.abort(); } catch (_) {} }, 4000) : null;
    try {
      const resp = await doFetch(url, {
        method: "GET",
        mode: "cors",
        cache: "default",
        signal: ctrl?.signal,
      });
      if (!resp || !resp.ok) {
        const res = { ok: false, reason: `HTTP ${resp?.status || "error"}` };
        remoteCache.set(url, res);
        return res;
      }
      const text = await resp.text();
      if (typeof text !== "string" || !text.trim()) {
        const res = { ok: false, reason: "empty_body" };
        remoteCache.set(url, res);
        return res;
      }
      const clipped = text.length > 2 * 1024 * 1024 ? text.slice(0, 2 * 1024 * 1024) : text;
      const res = { ok: true, text: clipped, chars: text.length };
      remoteCache.set(url, res);
      return res;
    } catch (err) {
      const res = { ok: false, reason: err?.name === "AbortError" ? "超时(4s)" : "跨域或网络受限" };
      remoteCache.set(url, res);
      return res;
    } finally {
      if (timer !== null) WIN.clearTimeout?.(timer);
    }
  }

  async function inspectSingleScript(item, stealthLoadedMarks, verifiedRecords, { resolveRemoteScripts = false, remoteCache = null, analysis } = {}) {
    const rawContent = String(item.content || "");
    const apparentChars = rawContent.length;
    const sourceSha256 = await computeSha256Hex(rawContent);
    const verification = matchVerifiedAssessment(item.name, sourceSha256, verifiedRecords);

    let targetText = rawContent;
    let unpackedChars = apparentChars;
    let blackboxInfo = null;

    const gzMatch = rawContent.match(/atob\s*\(\s*["'](H4sI[A-Za-z0-9+/=]{120,})["']\s*\)/);
    if (gzMatch) {
      const decomp = await tryDecompressGzipBase64(gzMatch[1]);
      if (decomp && typeof decomp.decompressedText === "string") {
        targetText = decomp.decompressedText;
        unpackedChars = targetText.length;
        blackboxInfo = {
          kind: "gzip-base64-blob",
          apparentChars,
          unpackedChars,
          status: "unpacked",
        };
      } else {
        blackboxInfo = {
          kind: "gzip-base64-blob",
          apparentChars,
          unpackedChars: apparentChars,
          status: decomp?.status || "opaque",
        };
      }
    }

    // 远程加载器静态URL提取 + 可选纯文本穿透静态扫描（绝不执行远程代码）
    const remoteSpec = extractRemoteScriptUrls(targetText);
    const remoteLoaderInfo = {
      urls: remoteSpec.urls,
      hasCacheBusterQuery: remoteSpec.hasCacheBusterQuery,
      resolvedUrls: [],
      unresolvedUrls: [],
      fetchNote: "",
    };
    if (remoteSpec.urls.length > 0 && item.enabled) {
      if (resolveRemoteScripts && remoteCache) {
        const remoteBodies = [];
        const notes = [];
        for (const rUrl of remoteSpec.urls.slice(0, 3)) {
          const fetched = await fetchRemoteScriptTextSafe(rUrl, remoteCache);
          if (fetched.ok) {
            remoteLoaderInfo.resolvedUrls.push(rUrl);
            remoteBodies.push(fetched.text);
          } else {
            remoteLoaderInfo.unresolvedUrls.push(rUrl);
            if (fetched.reason) notes.push(fetched.reason);
          }
        }
        if (remoteBodies.length > 0) {
          targetText = `${targetText}\n;\n${remoteBodies.join("\n;\n")}`;
          unpackedChars = targetText.length;
        }
        if (notes.length > 0) remoteLoaderInfo.fetchNote = Array.from(new Set(notes)).join("/");
      } else {
        remoteLoaderInfo.unresolvedUrls.push(...remoteSpec.urls);
        remoteLoaderInfo.fetchNote = resolveRemoteScripts ? "无fetch能力" : "未启用外链穿透拉取";
      }
    }

    const hasSeparateParentDoc =
      /\b(?:const|let|var)\s+(?:pd|parentDoc|hostDoc|topDoc|mainDoc|doc)\s*=\s*(?:WIN|host|hostWindow|window\.parent|window\.top|topWin)\.document\b/.test(
        targetText
      );

    const { hotPathEvidence, moAnalysis, intervalAnalysis, backdropAnalysis, fontAnalysis,
      rafAnalysis, renderResources } = await analysis.read(targetText, Boolean(item.enabled), hasSeparateParentDoc);
    const bundleInfo = inspectBundledInternals(targetText, hotPathEvidence);
    const modMarkMatch = rawContent.match(/^\/\*@bp-mod:([a-zA-Z0-9_-]+)\*\//);
    const isParentInvocableSubmodule = Boolean(
      !item.enabled && modMarkMatch && stealthLoadedMarks.has(modMarkMatch[1])
    );

    const executionState = buildExecutionState({
      hostEnabled: Boolean(item.enabled),
      bundleInfo,
      isParentInvocableSubmodule,
      parentModMark: modMarkMatch ? modMarkMatch[1] : "",
      runtimeConfirmed: false,
    });

    const isLikelyOnDemandTool = Boolean(
      (!hotPathEvidence.onHotChatPath || hotPathEvidence.allSubscriptionsGatedOnDemand) &&
      !blackboxInfo &&
      remoteSpec.urls.length === 0 &&
      /(?:createEditor|CodeMirror|togglePanel|openPanel|openSettings|getButtonEvent|extensionsMenu|regex_container|button)/i.test(targetText)
    );

    const riskResult = classifyScriptRisks({
      rawContent,
      targetText,
      blackboxInfo,
      bundleInfo,
      executionState,
      moAnalysis,
      intervalAnalysis,
      backdropAnalysis,
      fontAnalysis,
      rafAnalysis,
      renderResources,
      remoteLoaderInfo,
      hotPathEvidence,
      verification,
      isLikelyOnDemandTool,
    });

    // Scene labels describe static trigger/target evidence, never measured costs.
    const scenes = new Set();
    for (const sub of hotPathEvidence.subscriptions || []) {
      for (const event of sub.events || []) {
        if (/^(?:APP_READY|APP_INITIALIZED)$/i.test(event)) scenes.add("酒馆启动");
        if (/^(?:CHAT_CHANGED|CHAT_LOADED|chat_id_changed)$/i.test(event)) scenes.add("切换聊天");
        if (/^(?:GENERATION_.*|STREAM_TOKEN_RECEIVED|MESSAGE_.*|CHARACTER_MESSAGE_RENDERED|USER_MESSAGE_RENDERED)$/i.test(event)) scenes.add("消息与生成");
        if (/PRESET|PROMPT_MANAGER/i.test(event)) {
          scenes.add("预设操作");
          if (/PRESET_CHANGED/i.test(event)) scenes.add("预设切换");
        }
      }
      if (sub.hasVisibilityGate) scenes.add("面板可见时");
    }
    for (const observer of moAnalysis.instances || []) {
      if (!observer.observed || observer.lifecycle === "self_cleanup_guard") continue;
      if (observer.scope === "chat_container") scenes.add("聊天 DOM 变化");
      if (observer.scope === "management_panel") {
        const hints = Array.isArray(observer.containerHints) ? observer.containerHints.join(" ") : "";
        scenes.add(/completion_prompt_manager|left-nav-panel|prompt/i.test(hints) ? "提示词/预设管理面板" : "管理面板操作");
      }
      if (observer.isRoot && observer.hasSubtree && !observer.hasStartupBodyFallback) {
        scenes.add("全页 DOM 变化（场景不限定）");
      }
    }
    if (intervalAnalysis.persistentShortCount > 0) scenes.add("常驻定时器（包括静置）");
    if (rafAnalysis.loopCount > 0 && (rafAnalysis.highImpactCount > 0 || rafAnalysis.unconditionalWakeCount > 0)) {
      scenes.add("动画循环（持续 rAF）");
    }
    // A script tree covers the stored source, not the code it may load later.
    const dynamicSourceClues = /\bimport\s*\(|\b(?:window|host|globalThis)\s*\.\s*Function\s*\(|\bcreateElement\s*\(\s*['"]script['"]\s*\)|\b(?:eval|importScripts)\s*\(/.test(targetText);
    return {
      id: item.id,
      name: item.name,
      folder: item.folder,
      origin: item.origin,
      enabled: Boolean(item.enabled),
      sourceSha256,
      verification,
      executionState,
      // 保留兼容字段，但不再将「可被父脚本按需拉起」混同为「已确认正在运行」
      isStealthActivated: isParentInvocableSubmodule,
      isEffectivelyActive: Boolean(item.enabled),
      onHotChatPath: hotPathEvidence.onHotChatPath,
      isLikelyOnDemandTool,
      apparentChars,
      unpackedChars,
      blackboxInfo,
      bundleInfo,
      moAnalysis,
      intervalAnalysis,
      backdropAnalysis,
      fontAnalysis,
      rafAnalysis,
      moCount: moAnalysis.declaredCount,
      moObserveCallCount: moAnalysis.observeCallCount,
      moPersistentCount: moAnalysis.persistentCount,
      moRuntimeActiveCount: moAnalysis.runtimeActiveCount,
      selfCleanupGuardCount: moAnalysis.selfCleanupGuardCount,
      oneShotMountObserverCount: moAnalysis.oneShotMountCount,
      intervalCount: intervalAnalysis.declaredTotal,
      persistentShortIntervals: intervalAnalysis.persistentShortCount,
      backdropCount: backdropAnalysis.declaredCount,
      listensChatChanged: hotPathEvidence.listensChatChanged,
      eventSubscriptionCount: hotPathEvidence.eventSubscriptionCount || 0,
      staticRiskScenes: [...scenes],
      dynamicSourceClues,
      remoteLoaderInfo,
      eventSubscriptions: hotPathEvidence.subscriptions.map((x) => ({
        events: x.events,
        callbackName: x.callbackName,
        calledNames: x.calledNames,
        hasVisibilityGate: x.hasVisibilityGate,
      })),
      performanceRisk: riskResult.performanceRisk,
      compatibilityRisk: riskResult.compatibilityRisk,
      securityRisk: riskResult.securityRisk,
      resourceDependencies: riskResult.resourceDependencies,
      unknownReasons: riskResult.unknownReasons,
      primarySection: riskResult.primarySection,
      isVerifiedNormal: riskResult.isVerifiedNormal,
      severity: riskResult.severity,
      severityScore: riskResult.severityScore,
      riskTags: riskResult.riskTags,
      facts: riskResult.facts,
      rawText: targetText,
      normText: targetText.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ").replace(/\s+/g, " "),
    };
  }

  function getRegexTrippedAlerts() {
    const st = regexShield?.getState?.();
    const list = Array.isArray(st?.trippedList) ? st.trippedList : [];
    return list.map((tr) => ({
      patternKey: tr.patternKey || "",
      label: tr.label || tr.scriptName || tr.patternKey || "未知正则",
      reason: tr.reason || "高危回溯熔断",
      trips: Number(tr.trips) || 1,
      detail: tr.detail || "",
      isMarkedMandatory: /必开|必须|强制/i.test(String(tr.label || tr.scriptName || "")),
      userNotice:
        "该正则已实锤触发加速侠熔断保护（150ms Worker 强杀 / PikeVM 预算熔断 / WASM 步数熔断）。即使名称含「必开」也属于明确性能黑洞；加速侠不会私自删改它，是否禁用或保留由你决定。",
    }));
  }

  function buildSyncScriptSearchIndex({ scriptTrees = null } = {}) {
    const { trees: rawTrees } = collectTavernHelperScriptTrees(scriptTrees, { includeCharacter: false, includeDiagnostics: false });
    const flat = flattenScriptTree(rawTrees);
    return flat.map((item) => {
      const raw = String(item.content || "");
      return {
        name: item.name,
        folder: item.folder,
        enabled: item.enabled,
        blackbox: /atob\s*\(\s*["']H4sI/.test(raw),
        rawText: raw,
        normText: raw.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ").replace(/\s+/g, " "),
      };
    });
  }

  function attachRecentBenchmarkEvidence(scriptRep, recentRecords) {
    if (!Array.isArray(recentRecords) || recentRecords.length === 0) return scriptRep;
    const recent = recentRecords.slice(-5);
    let maxMeasuredMs = null;
    let matchedCount = 0;
    for (const rec of recent) {
      const runs = rec?.diag?.listenerRuns || [];
      for (const lr of runs) {
        const hay = `${lr.guess || ""} ${lr.sourcePath || ""} ${lr.subScriptHint || ""}`;
        if (scriptRep.name && hay.includes(scriptRep.name)) {
          matchedCount += 1;
          const ms = Number(lr.totalMs) || 0;
          if (maxMeasuredMs === null || ms > maxMeasuredMs) maxMeasuredMs = ms;
        }
      }
    }
    let benchmarkNote = "";
    if (matchedCount > 0 && maxMeasuredMs !== null) {
      benchmarkNote =
        maxMeasuredMs >= 80
          ? `最近切聊测速名称匹配线索：监听耗时最高 ${maxMeasuredMs.toFixed(1)}ms（非源码级身份核验）`
          : `最近切聊测速名称匹配线索：监听耗时 ${maxMeasuredMs.toFixed(1)}ms（仅限已匹配监听）`;
    } else if (scriptRep.enabled) {
      benchmarkNote = `最近 ${recent.length} 次切聊测速未匹配到该名称；不代表 Observer、定时器等其他路径没有开销`;
    }
    return { ...scriptRep, benchmarkNote, recentMaxMeasuredMs: maxMeasuredMs };
  }

  function collectHostRegexGroups() {
    const ctx = getSTContext();
    if (!ctx) return null;
    const results = [];
    try {
      const globalArr = ctx.extensionSettings?.regex;
      if (Array.isArray(globalArr)) {
        const normal = [];
        const preset = [];
        for (const r of globalArr) {
          if (r && (r.scope === "preset" || r.isPreset)) preset.push(r);
          else normal.push(r);
        }
        results.push(["全局正则", normal]);
        results.push(["预设正则", preset]);
      }
    } catch (_) {}
    try {
      const chid = ctx.characterId;
      const charObj = chid !== undefined && chid !== null ? ctx.characters?.[chid] : null;
      const charRx = charObj?.data?.extensions?.regex_scripts || charObj?.extensions?.regex_scripts;
      results.push(["当前角色卡自带正则", charRx]);
    } catch (_) {}
    try {
      const presetRx =
        ctx.chatCompletionSettings?.extensions?.regex_scripts ||
        WIN.oai_settings?.extensions?.regex_scripts ||
        ctx.getPresetManager?.()?.getPresetSettings?.()?.extensions?.regex_scripts;
      results.push(["当前预设自带正则", presetRx]);
    } catch (_) {}
    return results;
  }

  async function scanBlackholes({
    scriptTrees = null,
    includeDisabled = true,
    recentRecords = null,
    verifiedAssessmentsOverride = null,
    resolveRemoteScripts = false,
    measureRegex = false,
  } = {}) {
    const collected = collectTavernHelperScriptTrees(scriptTrees);
    const {
      trees: rawTrees,
      sourceDiagnostics,
      sourceCoverageComplete,
      sourceCoverageMode,
      duplicateCount: sourceDuplicateCount,
    } = collected.pendingAsync?.length ? await collected.resolveAsync() : collected;
    const flat = flattenScriptTree(rawTrees);
    const initial = scriptTrees === null ? getSTContext() : null;
    const characterId = initial?.characterId;
    const chatId = initial?.chatId;
    const checkContext = () => {
      if (!initial) return;
      const current = getSTContext();
      if (current?.characterId !== characterId || current?.chatId !== chatId) {
        throw new Error("已切换聊天，请在当前聊天重新扫描");
      }
    };
    const verifiedRecords = await loadVerifiedAssessments({ overrideRecords: verifiedAssessmentsOverride });
    const remoteCache = new Map();

    const stealthMarks = new Set();
    for (const s of flat) {
      if (!s.enabled) continue;
      if (/\/\*@bp-mod:/.test(s.content)) {
        const modTitleMatches = s.content.matchAll(/\b([a-z]{2,12})\s*:\s*['"][^'"]{2,30}['"]/g);
        for (const m of modTitleMatches) stealthMarks.add(m[1]);
      }
    }

    const scriptReports = [];
    const analysis = analysisPass(WIN);
    try {
      for (const item of flat) {
        checkContext();
        scriptReports.push(await inspectSingleScript(item, stealthMarks, verifiedRecords, {
          resolveRemoteScripts, remoteCache, analysis,
        }));
      }
    } finally {
      analysis.close();
    }

    checkContext();
    const folderMap = new Map();
    for (const r of scriptReports) {
      if (!folderMap.has(r.folder)) {
        folderMap.set(r.folder, {
          folder: r.folder,
          origin: r.origin,
          totalScripts: 0,
          enabledScripts: 0,
          onDemandStandbyScripts: 0,
          stealthActivatableScripts: 0,
          verifiedNormalScripts: 0,
          blackboxScripts: 0,
          multiBundleScripts: 0,
          apparentCharsTotal: 0,
          unpackedCharsTotal: 0,
          // 明确区分静态声明数与已开启脚本静态声明数（绝不将静态数量伪标为运行时活跃数）
          enabledMoDeclaredTotal: 0,
          enabledMoTotal: 0,
          enabledIntervalTotal: 0,
          enabledBackdropTotal: 0,
          allMoDeclaredTotal: 0,
          allMoTotal: 0,
          allIntervalTotal: 0,
          allBackdropTotal: 0,
          chatChangedListenersEstimate: 0,
          criticalCount: 0,
          highCount: 0,
          compatSecCount: 0,
          allCriticalCount: 0,
          allHighCount: 0,
          topRiskTags: new Set(),
        });
      }
      const f = folderMap.get(r.folder);
      f.totalScripts += 1;
      if (r.enabled) f.enabledScripts += 1;
      if (r.executionState?.canBeInvokedOnDemandByParent) {
        f.onDemandStandbyScripts += 1;
        f.stealthActivatableScripts += 1;
      }
      if (r.isVerifiedNormal) f.verifiedNormalScripts += 1;
      if (r.blackboxInfo) f.blackboxScripts += 1;
      if (r.bundleInfo?.isMultiBundle) f.multiBundleScripts += 1;
      f.apparentCharsTotal += r.apparentChars;
      f.unpackedCharsTotal += r.unpackedChars;
      f.allMoDeclaredTotal += r.moCount;
      f.allMoTotal += r.moCount;
      f.allIntervalTotal += r.intervalCount;
      f.allBackdropTotal += r.backdropCount;
      if (r.performanceRisk.level === "critical") f.allCriticalCount += 1;
      else if (r.performanceRisk.level === "high") f.allHighCount += 1;
      for (const tag of r.riskTags) f.topRiskTags.add(tag);
      if (r.enabled) {
        f.enabledMoDeclaredTotal += r.moCount;
        f.enabledMoTotal += r.moCount;
        f.enabledIntervalTotal += r.intervalCount;
        f.enabledBackdropTotal += r.backdropCount;
        if (r.listensChatChanged) f.chatChangedListenersEstimate += 1;
        if (!r.isVerifiedNormal && r.performanceRisk.level === "critical") f.criticalCount += 1;
        else if (!r.isVerifiedNormal && r.performanceRisk.level === "high") f.highCount += 1;
        if (!r.isVerifiedNormal && (r.compatibilityRisk.score > 0 || r.securityRisk.score > 0)) {
          f.compatSecCount += 1;
        }
      }
    }

    const folderSummaries = Array.from(folderMap.values())
      .map((f) => ({
        ...f,
        topRiskTags: Array.from(f.topRiskTags).slice(0, 8),
      }))
      .sort(
        (a, b) =>
          b.criticalCount - a.criticalCount ||
          b.highCount - a.highCount ||
          b.compatSecCount - a.compatSecCount ||
          b.enabledScripts - a.enabledScripts ||
          b.unpackedCharsTotal - a.unpackedCharsTotal
      );

    const stripBigText = ({ normText, rawText, ...rest }) => rest;
    const cleanedReports = scriptReports.map(stripBigText).map((r) => attachRecentBenchmarkEvidence(r, recentRecords));

    // 六大报告分区（任务 7）：
    // 1) activeHighPerfIssues：当前运行中的高危性能问题（仅限明确性能证据，不含普通常驻监听、不含纯兼容/安全风险）
    const activeHighPerfIssues = cleanedReports
      .filter((r) => !r.isVerifiedNormal && r.enabled && (r.performanceRisk.level === "critical" || r.performanceRisk.level === "high"))
      .sort((a, b) => b.performanceRisk.score - a.performanceRisk.score || b.unpackedChars - a.unpackedChars);

    // 2) compatibilityAndSecurityRisks：兼容性与安全风险（独立展示，不与性能风险混为一谈）
    const compatibilityAndSecurityRisks = cleanedReports
      .filter(
        (r) =>
          !r.isVerifiedNormal &&
          (r.enabled || r.executionState?.canBeInvokedOnDemandByParent) &&
          (r.compatibilityRisk.score > 0 || r.securityRisk.score > 0)
      )
      .sort(
        (a, b) =>
          (b.securityRisk.score + b.compatibilityRisk.score) - (a.securityRisk.score + a.compatibilityRisk.score) ||
          b.unpackedChars - a.unpackedChars
      );

    // 3) activeLightNotices：运行中轻度留意（已开启但仅存在轻度性能静态线索、尚未发现明显实际性能问题）
    const activeLightNotices = cleanedReports
      .filter((r) => !r.isVerifiedNormal && r.enabled && r.performanceRisk.level === "medium")
      .sort((a, b) => b.performanceRisk.score - a.performanceRisk.score || b.unpackedChars - a.unpackedChars);

    // 4) verifiedNormalScripts：已核验正常（源码 SHA-256 精确匹配已核验记录）
    const verifiedNormalScripts = cleanedReports
      .filter((r) => r.isVerifiedNormal)
      .sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));

    // 5) disabledPrecheckScripts：未开启脚本静态预检（不包含已核验正常脚本、不包含可被父脚本拉起的待核验子模块）
    const disabledPrecheckScripts = cleanedReports
      .filter(
        (r) =>
          !r.isVerifiedNormal &&
          !r.enabled &&
          !r.executionState?.canBeInvokedOnDemandByParent &&
          (r.performanceRisk.score > 0 || r.compatibilityRisk.score > 0 || r.securityRisk.score > 0)
      )
      .sort(
        (a, b) =>
          (b.performanceRisk.score + b.securityRisk.score + b.compatibilityRisk.score) -
            (a.performanceRisk.score + a.securityRisk.score + a.compatibilityRisk.score) ||
          b.unpackedChars - a.unpackedChars
      );

    // 6) unknownOrPendingVerification：未知及待核验（运行状态未知、调用链未验证、黑盒未解包、或已核验脚本源码变更）
    const unknownOrPendingVerification = cleanedReports
      .filter(
        (r) =>
          !r.isVerifiedNormal &&
          (r.unknownReasons.length > 0 ||
            r.executionState?.canBeInvokedOnDemandByParent ||
            (r.enabled && r.executionState?.isCompositeScript))
      )
      .sort((a, b) => b.unknownReasons.length - a.unknownReasons.length || b.unpackedChars - a.unpackedChars);

    // 未命中当前风险规则的已启用脚本仍单独列出；这不是绝对安全证明。
    const unflaggedScripts = cleanedReports
      .filter(
        (r) =>
          !r.isVerifiedNormal &&
          r.enabled &&
          r.performanceRisk.level === "none" &&
          r.compatibilityRisk.score === 0 &&
          r.securityRisk.score === 0 &&
          (r.resourceDependencies?.count || 0) === 0 &&
          r.unknownReasons.length === 0
      )
      .sort((a, b) => a.name.localeCompare(b.name));

    // 兼容旧字段别名
    const activeBlackholes = activeHighPerfIssues;
    const disabledFlaggedScripts = disabledPrecheckScripts;
    const activeFlaggedScripts = [...activeHighPerfIssues, ...activeLightNotices];
    const flaggedScripts = includeDisabled
      ? [...activeFlaggedScripts, ...disabledFlaggedScripts]
      : activeFlaggedScripts;

    const regexAlerts = getRegexTrippedAlerts();
    const regexGroups = scriptTrees === null ? collectHostRegexGroups() : null;
    if (measureRegex && regexGroups) {
      const rules = regexGroups.flatMap(([, entries]) => Array.isArray(entries) ? entries : []);
      await regexShield?.measureRegexDiagnostics?.(rules, checkContext);
      checkContext();
    }
    const riskRank = { high: 4, medium: 3, low: 2, info: 1, none: 0 };
    const regexHtmlRisks = (regexGroups || []).flatMap(([scope, entries]) =>
      inspectRegexEntriesList(entries, scope, rule => regexShield?.getDiagnosticEvidence?.(rule)))
      .sort((a, b) => riskRank[b.riskLevel] - riskRank[a.riskLevel] || (b.scopeContext?.exposureWeight || 0) - (a.scopeContext?.exposureWeight || 0) || (b.score || 0) - (a.score || 0));

    return {
      scannedAt: new Date().toISOString(),
      radarVersion: RADAR_VERSION,
      combination: summarizeCombination(scriptReports, regexGroups),
      totalScriptsScanned: scriptReports.length,
      sourceDiagnostics,
      sourceCoverageComplete,
      sourceCoverageMode,
      sourceDuplicateCount,
      activeScriptsScanned: scriptReports.filter((r) => r.enabled).length,
      flaggedCount: flaggedScripts.length,
      activeFlaggedCount: activeFlaggedScripts.length,
      activeBlackholeCount: activeHighPerfIssues.length,
      activeHighPerfCount: activeHighPerfIssues.length,
      compatAndSecurityCount: compatibilityAndSecurityRisks.length,
      activeLightNoticeCount: activeLightNotices.length,
      verifiedNormalCount: verifiedNormalScripts.length,
      disabledFlaggedCount: disabledPrecheckScripts.length,
      unknownPendingCount: unknownOrPendingVerification.length,
      unflaggedCount: unflaggedScripts.length,
      includeDisabled: Boolean(includeDisabled),
      regexAlerts,
      regexHtmlRisks,
      folderSummaries,
      // 六大分区
      activeHighPerfIssues,
      compatibilityAndSecurityRisks,
      activeLightNotices,
      verifiedNormalScripts,
      disabledPrecheckScripts,
      unknownOrPendingVerification,
      unflaggedScripts,
      // 向后兼容字段
      flaggedScripts,
      activeFlaggedScripts,
      activeBlackholes,
      disabledFlaggedScripts,
      allScriptReports: cleanedReports,
      _scriptSearchIndex: scriptReports.map((r) => ({
        name: r.name,
        folder: r.folder,
        enabled: r.enabled,
        isStealthActivated: r.isStealthActivated,
        blackbox: Boolean(r.blackboxInfo),
        rawText: r.rawText,
        normText: r.normText,
      })),
      disclaimer:
        "脚本树来源覆盖以 sourceCoverageComplete 与 sourceDiagnostics 为准；完整仅指三类已读取脚本树，不表示远程 Loader、Core、动态 import 或执行后生成的代码已扫描。操作场景仅按静态事件及监听目标提示，实际耗时须另行采样。静态风险、兼容性风险、动态代码及未知调用链分开呈现；未命中当前规则不等于绝对安全。未经验证的调用链与运行状态一律明确标注证据不足。",
    };
  }

  function matchCallbackToScriptIndex(normCallbackSrc, searchIndex) {
    if (!normCallbackSrc || !Array.isArray(searchIndex) || searchIndex.length === 0) return null;
    const clean = String(normCallbackSrc).trim();
    if (clean.length < 14) return null;

    const activePool = searchIndex.filter((s) => s.enabled || s.isStealthActivated);
    const pools = activePool.length > 0 ? [activePool, searchIndex] : [searchIndex];

    const probes = [];
    if (clean.length >= 26) probes.push(clean.slice(0, Math.min(84, clean.length)));
    const bodyIdx = clean.indexOf("=>");
    const braceIdx = clean.indexOf("{");
    const cut = bodyIdx !== -1 && (braceIdx === -1 || bodyIdx < braceIdx) ? bodyIdx + 2 : braceIdx !== -1 ? braceIdx + 1 : -1;
    if (cut !== -1) {
      const body = clean.slice(cut).trim();
      if (body.length >= 18) probes.push(body.slice(0, Math.min(80, body.length)));
      if (body.length >= 90) probes.push(body.slice(24, Math.min(104, body.length)));
    }

    for (const pool of pools) {
      for (const p of probes) {
        const hits = pool.filter((s) => s.normText && s.normText.includes(p));
        if (hits.length === 1) {
          const hit = hits[0];
          const rawPos = hit.rawText ? hit.rawText.indexOf(p.slice(0, 28)) : -1;
          const sectionHint = rawPos !== -1 ? findNearestSectionHint(hit.rawText, rawPos) : "";
          return {
            folder: hit.folder,
            scriptName: hit.name,
            sectionHint,
            blackbox: hit.blackbox,
            matchType: "exact-body",
          };
        }
      }

      const calls = extractCallChainHints(clean);
      if (calls.length >= 2) {
        const topCalls = calls.slice(0, 4);
        const hits = pool.filter((s) => s.normText && topCalls.every((c) => s.normText.includes(c)));
        if (hits.length === 1) {
          const hit = hits[0];
          const rawPos = hit.rawText ? hit.rawText.indexOf(topCalls[0]) : -1;
          const sectionHint = rawPos !== -1 ? findNearestSectionHint(hit.rawText, rawPos) : "";
          return {
            folder: hit.folder,
            scriptName: hit.name,
            sectionHint,
            blackbox: hit.blackbox,
            matchType: "call-chain",
            matchedCalls: topCalls,
          };
        }
      }
    }
    return null;
  }

  return {
    scanBlackholes,
    buildSyncScriptSearchIndex,
    getRegexTrippedAlerts,
    extractCallChainHints,
    matchCallbackToScriptIndex,
    tryDecompressGzipBase64,
    computeSha256Hex,
    loadVerifiedAssessments,
  };
}
