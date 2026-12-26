// Freesia Turbo · modules/character-card-preflight.js
// 角色卡与配套正则/脚本「高危性能黑洞」体检与切卡预警系统：
//   1) 深入分析正则 replaceString 内嵌 HTML/JS 渲染炸弹（无限 rAF/Canvas、多路 Observer、定时器、多处毛玻璃、外链字体、60KB 级大卡片）
//   2) 扩充静态 ReDoS 规则（覆盖无括号相邻多段非锚定通配如 .*?(.+?)-(.+?)）
//   3) 识别角色卡自带远程脚本加载器黑盒（如 import / loadScript 拉取外链 JS）并支持合并已穿透拉取的远程源码分析
//   4) 可选切角色卡自动预检 + 友好救命弹窗（支持一键开启 DOM 虚拟化 / 正则盾 / 本卡不再提醒，绝不擅自改卡）

import {
  analyzeMutationObservers,
  analyzeSetIntervals,
  analyzeExternalFonts,
  analyzeAnimationLoops,
  extractRemoteScriptUrls,
  buildExecutionState,
  classifyScriptRisks,
} from "./blackhole-risk-classifier.js";
import { sourceCache, readSource, analysisPass } from "./static-analysis.js";
import { helperStreaming, managedChat, isTT } from "./mobile-guard.js";
import { analyzeRegexDiagnostics } from "./regex-shield.js";
import { regexStaticAssessment, describeRegexScope, maxRegexRisk } from "./regex-diagnostics.js";

import { extractDisplayRenderFeatures, displayDepthLabel } from "./regex-render-risk.js";

function getSTContext(win) {
  try {
    return win?.SillyTavern?.getContext?.() || null;
  } catch (_) {
    return null;
  }
}

const EXPLICIT_AUDIO_RE =
  /<audio\b|\bnew\s+Audio(?:\s*\(|\b)|\b(?:AudioContext|webkitAudioContext)\b|createElement\s*\(\s*['"]audio['"]\s*\)|\.(?:mp3|wav|ogg|flac|m4a|aac|opus)(?:[?#"'`\s)]|$)|\.play\s*\(/i;

function unwrapRegexSource(findStr) {
  const raw = String(findStr || "");
  const m = raw.match(/^\/([\s\S]*)\/([a-z]*)$/);
  return m ? m[1] : raw;
}

function joinReasons(list, sep = "；") {
  if (!Array.isArray(list)) return "";
  return list
    .map((item) => String(item || "").trim().replace(/[。；;]+$/u, ""))
    .filter(Boolean)
    .join(sep);
}

export function detectRegexPatternReDoS(findStr) {
  return regexStaticAssessment(analyzeRegexDiagnostics(findStr)).redos;
}

export function extractInlineScriptsText(html) {
  const text = String(html || "");
  if (!/<script\b/i.test(text)) return "";
  const chunks = [];
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[1]) chunks.push(m[1]);
  }
  return chunks.join("\n;\n");
}

const regexCache = sourceCache(128, 1024 * 1024);

/**
 * 静态体检单条正则（兼顾 findRegex 回溯风险 与 replaceString HTML/JS 渲染炸弹）。
 */
function inspectRegexEntryRiskStatic(entry, scopeLabel = "角色卡自带", index = 0) {
  if (!entry || typeof entry !== "object") return null;
  const disabled = Boolean(entry.disabled);
  const promptOnly = Boolean(entry.promptOnly);
  const runOnEdit = Boolean(entry.runOnEdit);
  const name = String(entry.scriptName || `未命名正则#${index + 1}`).slice(0, 48);
  const findStr = String(entry.findRegex || "");
  const repStr = String(entry.replaceString || "");
  const key = [findStr, repStr, disabled, promptOnly, runOnEdit, entry.markdownOnly ?? null, entry.minDepth ?? null, entry.maxDepth ?? null];
  const previous = regexCache.get(key);
  if (previous) return { ...previous, name, scope: scopeLabel };
  const features = analyzeRegexDiagnostics(findStr);
  const regexDiagnostic = regexStaticAssessment(features);
  const redos = regexDiagnostic.redos;
  const scopeContext = describeRegexScope(entry, features);

  if (disabled || promptOnly) {
    return regexCache.put(key, {
      scope: scopeLabel,
      name,
      disabled,
      promptOnly,
      runOnEdit,
      source: features.source, flags: features.flags,
      findLength: findStr.length,
      replaceLength: repStr.length,
      redos,
      heavyHtml: null,
      riskLevel: disabled ? "none" : regexDiagnostic.riskLevel,
      renderRiskLevel: "none", regexRiskLevel: regexDiagnostic.riskLevel,
      scopeContext, renderReasons: [], renderTags: [],
      reasons: disabled ? [] : regexDiagnostic.reasons,
      tags: disabled ? [] : regexDiagnostic.tags,
    });
  }

  const render = extractDisplayRenderFeatures(repStr);
  const { scriptBody, hasScript, hasCanvas, hasIframe, hasHtmlDocument, hasStyle, styleBytes, backdropCount } = render;
  const dynamic = hasIframe || hasHtmlDocument || hasScript;
  const wideDepth = scopeContext.maxDepth == null || scopeContext.maxDepth > 3;
  const latestOnly = scopeContext.maxDepth === 0 && (scopeContext.minDepth == null || scopeContext.minDepth === 0);
  const depthLabel = displayDepthLabel(scopeContext);
  const pureStyle = hasStyle && !dynamic && !backdropCount && !hasCanvas;
  const repeatedStyle = pureStyle && styleBytes > 2048 && (scopeContext.maxDepth == null || scopeContext.maxDepth > 10);
  const actualTypes = [hasIframe ? "iframe" : hasHtmlDocument ? "完整 HTML（可能由渲染器创建 iframe）" : "", hasScript ? "script" : "", backdropCount ? "毛玻璃" : "", hasCanvas ? "Canvas" : "", hasStyle && !pureStyle ? "style" : ""].filter(Boolean);
  const hasExplicitAudio = EXPLICIT_AUDIO_RE.test(repStr) || EXPLICIT_AUDIO_RE.test(scriptBody);
  const hasAudioObj = /\b(?:new\s+Audio|AudioContext|webkitAudioContext)\b/i.test(scriptBody) || hasExplicitAudio;
  const hasHostDocAccess = Boolean(scriptBody && /\b(?:parent|top)\s*\.\s*document\b/i.test(scriptBody));
  const hasHostDomWrite = Boolean(
    hasHostDocAccess &&
    /(?:(?:parent|top)(?:\s*\.\s*document)?\s*\.\s*(?:createElement|body\s*\.\s*appendChild|head\s*\.\s*appendChild|getElementById|querySelector(?:All)?)\s*\(|appendChild\s*\(|insertBefore\s*\(|Audio\b|__[\w$]+)/i.test(scriptBody)
  );
  const hasHostEscape = hasHostDomWrite;
  const hasHostAudioEscape = Boolean(hasHostEscape && hasExplicitAudio);
  const hasNetworkAutoFetch =
    /\bfetch\s*\(/i.test(scriptBody) &&
    /(?:addEventListener\s*\(\s*['"]load['"]|DOMContentLoaded|\bsetTimeout\s*\()/i.test(scriptBody);

  const fonts = analyzeExternalFonts(repStr);
  const keyframesCount = (repStr.match(/@keyframes\b/gi) || []).length;
  const infiniteAnimCount = (repStr.match(/\binfinite\b/gi) || []).length;

  let moAnalysis = { declaredCount: 0, overallRisk: "none" };
  let intervalAnalysis = { declaredTotal: 0, highRiskCount: 0, mediumRiskCount: 0 };
  let rafAnalysis = { loopCount: 0, highImpactCount: 0, unconditionalWakeCount: 0, loops: [] };
  if (scriptBody) {
    moAnalysis = analyzeMutationObservers(scriptBody);
    intervalAnalysis = analyzeSetIntervals(scriptBody);
    rafAnalysis = analyzeAnimationLoops(scriptBody);
  }

  const reasons = [];
  const tags = [];
  let score = 0;

  const htmlTemplate = hasHtmlDocument || hasIframe;
  const hasVhLoopRisk = Boolean(
    htmlTemplate &&
    /(?:height|min-height)\s*:\s*[^;}]*\b100vh\b/i.test(repStr) &&
    (
      /(?:body|html)\s*\{[^}]*(?:padding|margin)(?:-(?:top|bottom))?\s*:\s*[1-9]/i.test(repStr) ||
      /@media\b[\s\S]{0,400}\bheight\s*:\s*100vh\b/i.test(repStr)
    )
  );
  const broadHtml = Boolean(entry.markdownOnly && wideDepth && htmlTemplate);
  const openingMarker = /^(?:\/\^?)?【开场白】(?:\$?\/[gimu]*)?$/.test(findStr.trim());
  const renderLoads = [];
  if (broadHtml) {
    if (/\.(?:ttf|otf)\b/i.test(repStr)) renderLoads.push("TTF/OTF 字体");
    if (/@import\b[^;]*https?:/i.test(repStr) && fonts.hasExternalFont) renderLoads.push("外链字体导入");
    if (infiniteAnimCount && /animation(?:-iteration-count)?\s*:[^;}]*\binfinite\b/i.test(repStr)) {
      renderLoads.push(/(?:text|box)-shadow\s*:/i.test(repStr) ? "无限动画与阴影" : "无限动画");
    }
    if (hasAudioObj || /<audio\b|createElement\s*\(\s*['"]audio['"]/i.test(repStr)) renderLoads.push("音频");
    tags.push(openingMarker ? "开场白标记 HTML" : "多楼 HTML / iframe 风险");
    reasons.push(
      (openingMarker
        ? "匹配开场白标记，未限定楼号。多楼命中时，渲染器可能重复创建 iframe，实际数量取决于挂载楼层和渲染设置"
        : "显示深度不限或较大。多楼命中时，渲染器可能重复创建 iframe，实际数量取决于挂载楼层和渲染设置；若查找词仅匹配 0 楼开场白，实际通常只渲染 1 个 iframe，请结合「测下一次生成」或实际楼层数确认") +
      (renderLoads.length ? "。叠加" + renderLoads.join("、") + "，请留意内存与绘制负担" : "")
    );
    if (!openingMarker && renderLoads.length) score = 4;
  }

  if (dynamic && !latestOnly && repStr.length >= 45000) {
    score += 1;
    tags.push(`超长替换模板`);
  } else if (dynamic && !latestOnly && repStr.length >= 15000) {
    tags.push(`长替换模板`);
  }

  if (rafAnalysis.loopCount > 0 && (rafAnalysis.highImpactCount > 0 || rafAnalysis.unconditionalWakeCount > 0 || hasCanvas)) {
    score += 3;
    tags.push(hasCanvas ? "Canvas 与 rAF 循环" : "rAF 循环");
    reasons.push("代码中有 requestAnimationFrame 循环，是否持续运行需实测");
  }
  if (backdropCount >= 3) {
    score += 2;
    tags.push(`多处毛玻璃(${backdropCount})`);
    reasons.push(`替换模板中有 ${backdropCount} 处 backdrop-filter 声明，实际生效数量未知`);
  } else if (backdropCount > 0) {
    score += 1;
    tags.push(`毛玻璃(${backdropCount})`);
  }
  const resident = [
    moAnalysis.declaredCount ? `MutationObserver(${moAnalysis.declaredCount})` : "",
    intervalAnalysis.declaredTotal ? `setInterval(${intervalAnalysis.declaredTotal})` : "",
  ].filter(Boolean);
  // These are source-level co-occurrence clues, not proof of the actual observer target.
  const observerHostHead = Boolean(moAnalysis.declaredCount && hasHostDocAccess && /\.head\b|querySelector\s*\(\s*['"]head['"]/i.test(scriptBody));
  const observerSubtree = Boolean(moAnalysis.declaredCount && /\bsubtree\s*:\s*true\b/.test(scriptBody));
  if (resident.length) {
    score += moAnalysis.declaredCount >= 2 || intervalAnalysis.activeCandidateCount >= 1 || observerHostHead ? 2 : 1;
    tags.push(...resident);
    reasons.push(`内含常驻风险声明：${resident.join("、")}${observerHostHead ? "；具有 parent/top.document 与 head 观察线索" : ""}${observerSubtree ? "；subtree: true" : ""}。多楼层叠加可能放大重算开销，实际启动与清理需实测`);
  }
  if (hasScript && (infiniteAnimCount >= 3 || keyframesCount >= 10)) {
    score += 1;
    tags.push(`CSS 动画声明`);
    reasons.push(`含 ${keyframesCount} 个 @keyframes 与 ${infiniteAnimCount} 处 infinite 关键词`);
  }
  if (hasVhLoopRisk) {
    score += 2;
    tags.push("100vh 撑高死循环线索");
    reasons.push("HTML 模板含 100vh 高度与外层边距/媒体查询组合，在自适应 iframe 中可能持续增高重排，可开启「阻止卡片无限撑高」");
  }
  if (hasHostEscape) {
    if (!latestOnly || hasHostAudioEscape) score += 2;
    tags.push("宿主页逃逸注入线索");
    if (hasHostAudioEscape) {
      reasons.push("内嵌脚本尝试通过 parent/top 访问宿主页 document 且含音频/播放器特征，切楼后仍可能残留发声，可开启「禁止角色卡音乐加载与发声」拦截");
    } else {
      reasons.push("内嵌脚本通过 parent/top 访问宿主页 document 操作宿主节点（如同步主题变量或读写输入框），未检测到音频播放器代码");
    }
  }
  if (hasAudioObj || hasNetworkAutoFetch) {
    if (!latestOnly || hasHostAudioEscape) score += 1;
    tags.push(hasAudioObj && hasNetworkAutoFetch ? "音频或请求代码" : hasAudioObj ? "音频代码" : "网络请求代码");
    reasons.push(
      hasAudioObj
        ? "含音频相关代码，是否自动播放需实测"
        : "含自动网络请求代码，是否执行需实测"
    );
  }
  if (fonts.hasExternalFont) {
    tags.push(`外链字体(${fonts.cdnUrls.length})`);
    reasons.push("引入外部 CDN 字体资源");
  }
  const sourceLen = unwrapRegexSource(findStr).length;
  let renderRiskLevel = "none";
  let summary = null;
  if (dynamic) {
    // Explicit non-display regexes and exact opening markers are not proof
    // of multi-floor rendering. Independent hazards still retain their grade.
    const multi = entry.markdownOnly !== false && wideDepth && !openingMarker;
    renderRiskLevel = multi ? "high" : latestOnly || openingMarker ? "info" : "medium";
    if (score >= 4) renderRiskLevel = "high";
    else if (score >= 2 || backdropCount || hasCanvas || resident.length) renderRiskLevel = maxRegexRisk(renderRiskLevel, "medium");
    const label = `${depthLabel} ${actualTypes.join(" + ")}${resident.length ? " · 常驻风险 " + resident.join(" + ") : ""}${observerHostHead ? " · 宿主 head" : ""}${observerSubtree ? " · subtree: true" : ""}`;
    const advice = multi ? "建议将 maxDepth 设为 0，历史楼层使用纯文本或隐藏规则替代；实际实例数取决于命中与渲染设置" : latestOnly ? "单楼限制降低重复挂载，实际实例数仍取决于命中次数" : "实际挂载量取决于命中楼层与渲染设置";
    tags.unshift(label);
    reasons.unshift(label + "；" + advice);
    summary = { category: "dynamic", level: renderRiskLevel, label, advice };
  } else if (backdropCount) {
    renderRiskLevel = score >= 4 ? "high" : "medium";
    const label = `${depthLabel} 毛玻璃（${backdropCount} 处 backdrop-filter: blur 声明）`;
    const advice = "长存档滚动与重绘时可对照关闭模糊效果；实际 GPU 开销需实测";
    reasons.unshift(label + "；" + advice);
    summary = { category: "gpu", level: renderRiskLevel, label, advice };
  } else if (repeatedStyle) {
    renderRiskLevel = "low";
    const label = `${depthLabel} 重复 <style>（${(styleBytes / 1024).toFixed(1)}KB）`;
    const advice = "长存档可能每楼重复插入样式，可考虑抽离至酒馆自定义 CSS";
    tags.unshift(label);
    reasons.unshift(label + "；" + advice);
    summary = { category: "style", level: renderRiskLevel, label, advice };
  } else if (hasCanvas || (!pureStyle && score >= 2)) {
    renderRiskLevel = score >= 4 ? "high" : "medium";
    summary = { category: "other", level: renderRiskLevel, label: [depthLabel, ...actualTypes, ...tags].join(" · ") };
  }
  const renderReasons = reasons.slice(), renderTags = tags.slice();
  const regexRiskLevel = regexDiagnostic.riskLevel;
  if (redos) {
    if (regexRiskLevel === "medium" || regexRiskLevel === "high") tags.push("正则高回溯线索");
    tags.push(...regexDiagnostic.tags);
    reasons.push(...regexDiagnostic.reasons);
  } else if (sourceLen > 420) {
    tags.push(`长正则表达式(${sourceLen}字符)`);
    reasons.push(`查找表达式较长（${sourceLen} 字符），未见明确高回溯结构，仅作常规信息提示；尚未压测`);
  } else if (regexRiskLevel === "info") {
    tags.push(...regexDiagnostic.tags);
    reasons.push(...regexDiagnostic.reasons);
  }
  const riskLevel = maxRegexRisk(renderRiskLevel, regexRiskLevel);

  const heavyHtml =
    summary
      ? {
          tag: summary.label, summary, hasIframe, hasHtmlDocument, hasStyle, styleBytes, observerHostHead, observerSubtree,
          replaceLength: repStr.length,
          hasScript,
          hasCanvas,
          backdropCount: backdropCount,
          rafLoopCount: rafAnalysis.loopCount,
          moCount: moAnalysis.declaredCount,
          intervalCount: intervalAnalysis.declaredTotal,
          infiniteAnimCount,
          hasExternalFont: fonts.hasExternalFont,
          externalFontCount: fonts.cdnUrls.length,
          broadHtml, openingMarker, renderLoads,
          hasVhLoopRisk,
          hasHostEscape,
          hasHostAudioEscape,
        }
      : null;

  return regexCache.put(key, {
    scope: scopeLabel,
    name,
    disabled,
    promptOnly,
    runOnEdit,
    source: features.source, flags: features.flags,
    findLength: findStr.length,
    replaceLength: repStr.length,
    redos,
    heavyHtml,
    riskLevel,
    renderRiskLevel, regexRiskLevel, scopeContext, renderReasons, renderTags,
    score: score + (redos ? (runOnEdit ? 2 : 1) : 0),
    reasons,
    tags,
  });
}

// A measured regex grade replaces only the regex component. HTML/JS rendering
// evidence is independent, including when matching is linear and cheap.
export function inspectRegexEntryRisk(entry, scopeLabel = "角色卡自带", index = 0, evidence = null) {
  const base = inspectRegexEntryRiskStatic(entry, scopeLabel, index);
  if (!base || !evidence || base.disabled) return base;
  return {
    ...base, ...evidence,
    riskLevel: maxRegexRisk(base.renderRiskLevel, evidence.riskLevel),
    regexRiskLevel: evidence.riskLevel,
    reasons: [...base.renderReasons, ...evidence.reasons],
    tags: [...base.renderTags, ...evidence.tags],
  };
}

export function inspectRegexEntriesList(entries, scopeLabel = "角色卡自带", getEvidence = () => null) {
  const results = [];
  if (!Array.isArray(entries)) return results;
  for (let i = 0; i < entries.length; i++) {
    const r = inspectRegexEntryRisk(entries[i], scopeLabel, i, getEvidence(entries[i]));
    if (r && r.riskLevel !== "none") results.push(r);
  }
  return results;
}

export function extractCharacterTavernHelperScripts(charObj) {
  const th = charObj?.data?.extensions?.tavern_helper ?? charObj?.extensions?.tavern_helper;
  if (!th) return [];
  let scripts = [];
  if (Array.isArray(th)) {
    for (const item of th) {
      if (Array.isArray(item) && item[0] === "scripts" && Array.isArray(item[1])) {
        scripts = item[1];
        break;
      }
    }
  } else if (Array.isArray(th.scripts)) {
    scripts = th.scripts;
  }
  return scripts
    .filter((s) => s && typeof s === "object")
    .map((s, idx) => ({
      id: s.id || `char_script_${idx}`,
      name: String(s.name || `角色脚本#${idx + 1}`),
      enabled: s.enabled !== false,
      content: String(s.content || s.code || ""),
    }));
}

/**
 * 综合体检当前激活角色卡的配套正则、脚本与运行环境风险（纯只读）。
 */
export function inspectCharacterCardBundle(ctx, options) {
  const scan = cardScan(ctx, options);
  let step = scan.next();
  while (!step.done) step = scan.next(readSource(step.value));
  return step.value;
}

// The public synchronous API and cancellable UI share the same report builder.
function* cardScan(ctx, { resolvedRemoteMap = null, managed = false, tt = false, vListEnabled = false, regexShieldEnabled = false } = {}) {
  const chid = ctx?.characterId;
  const charObj = chid !== undefined && chid !== null ? ctx?.characters?.[chid] : null;
  if (!charObj) {
    return {
      hasCharacter: false,
      cardKey: "",
      charName: "",
      riskLevel: "none",
      hasHighRisk: false,
      hasMediumRisk: false,
      thAllowStreaming: false,
      items: [],
      recommendations: [],
      regexRisks: [],
      scriptRisks: [],
      stats: { regexTotal: 0, scriptTotal: 0, altGreetings: 0, bookEntries: 0 },
    };
  }

  const charName = String(charObj.name || charObj.data?.name || "当前角色").trim();
  const avatar = String(charObj.avatar || "").trim();
  const cardKey = avatar || `name:${charName}`;

  const rawRegex = charObj.data?.extensions?.regex_scripts || charObj.extensions?.regex_scripts || [];
  const regexRisks = inspectRegexEntriesList(rawRegex, "角色卡自带正则");

  const scripts = extractCharacterTavernHelperScripts(charObj);
  const scriptRisks = [];
  for (const s of scripts) {
    if (!s.enabled) continue;
    const rawContent = s.content || "";
    const remoteSpec = extractRemoteScriptUrls(rawContent);
    const resolvedTexts = [];
    const resolvedUrls = [];
    const unresolvedUrls = [];
    if (resolvedRemoteMap instanceof Map) {
      for (const u of remoteSpec.urls) {
        const hit = resolvedRemoteMap.get(u);
        if (hit && typeof hit.text === "string" && hit.text) {
          resolvedTexts.push(hit.text);
          resolvedUrls.push(u);
        } else {
          unresolvedUrls.push(u);
        }
      }
    } else {
      unresolvedUrls.push(...remoteSpec.urls);
    }

    const combinedText = resolvedTexts.length > 0 ? `${rawContent}\n;\n${resolvedTexts.join("\n;\n")}` : rawContent;
    const analysis = yield combinedText;
    const executionState = buildExecutionState({
      hostEnabled: true,
      rawContent: combinedText,
      targetText: combinedText,
      independentIifeCount: 0,
      canBeInvokedOnDemandByParent: false,
    });
    const cls = classifyScriptRisks({
      rawContent: combinedText,
      targetText: combinedText,
      blackboxInfo: null,
      bundleInfo: null,
      executionState,
      ...analysis,
      remoteLoaderInfo: {
        urls: remoteSpec.urls,
        hasCacheBusterQuery: remoteSpec.hasCacheBusterQuery,
        resolvedUrls,
        unresolvedUrls,
      },
      verification: null,
      isLikelyOnDemandTool: false,
    });

    const isRemoteLoader = remoteSpec.urls.length > 0;
    const level =
      cls.performanceRisk.level === "critical" || cls.performanceRisk.level === "high"
        ? "high"
        : cls.performanceRisk.level === "medium" || isRemoteLoader
          ? "medium"
          : "none";

    if (level !== "none" || cls.compatibilityRisk.score > 0) {
      scriptRisks.push({
        name: s.name,
        chars: rawContent.length,
        resolvedChars: combinedText.length,
        level,
        isRemoteLoader,
        remoteUrls: remoteSpec.urls,
        hasCacheBusterQuery: remoteSpec.hasCacheBusterQuery,
        tags: [...cls.performanceRisk.tags, ...(isRemoteLoader && unresolvedUrls.length > 0 ? ["远程动态脚本黑盒"] : [])],
        facts: [...cls.performanceRisk.facts, ...cls.compatibilityRisk.facts, ...cls.resourceDependencies.facts, ...cls.unknownReasons],
      });
    }
  }

  const thAllowStreaming = helperStreaming(ctx, managed);

  const items = [];
  let highCount = 0;
  let mediumCount = 0;

  for (const r of regexRisks) {
    if (r.riskLevel === "high") highCount += 1;
    else if (r.riskLevel === "medium") mediumCount += 1;
    items.push({
      kind: "regex",
      level: r.riskLevel,
      title: `正则「${r.name}」· 替换模板 ${r.replaceLength} 字符`,
      tags: r.tags,
      detail: [joinReasons(r.reasons), r.scopeContext?.note].filter(Boolean).join("；") || "含有重型前端渲染或回溯线索",
    });
  }

  for (const s of scriptRisks) {
    if (s.level === "high") highCount += 1;
    else if (s.level === "medium") mediumCount += 1;
    items.push({
      kind: "script",
      level: s.level,
      title: `脚本「${s.name}」· 源码 ${s.chars} 字符`,
      tags: s.tags,
      detail:
        s.isRemoteLoader && s.resolvedChars === s.chars
          ? `通过外链加载远程代码：${s.remoteUrls.join("、")}${s.hasCacheBusterQuery ? "（含按小时/时间戳破缓存参数，每次都会重新拉取）" : ""}，可能包含全聊扫楼或重型 UI`
          : joinReasons(s.facts.slice(0, 2)) || "存在常驻监听或性能线索",
    });
  }

  const hasHeavyRegex = regexRisks.some((r) => ["medium", "high"].includes(r.renderRiskLevel));
  const hasStreamingMultiplier = Boolean(thAllowStreaming && hasHeavyRegex);
  if (hasStreamingMultiplier) {
    highCount += 1;
    items.unshift({
      kind: "env",
      level: "high",
      title: "⚠️ 酒馆助手「流式前端渲染」与重型正则同时开启",
      tags: ["高危崩溃放大器"],
      detail: "检测到允许流式渲染的设置，实际开销请用「测下一次生成」检查。",
    });
  }

  const recommendations = [];
  if ((tt || managed) && hasHeavyRegex) {
    recommendations.push("保留 TT 原生防护。卡片模板可能增加独立的渲染开销，请结合单条命中特征检查。");
  }
  if (hasHeavyRegex && !vListEnabled && !managed && !tt) {
    recommendations.push("历史楼层较多时，可单独对照「聊天 DOM 虚拟化」。只有一楼时请优先测滑动。");
  }
  if (!tt && !managed && regexRisks.some((r) => r.redos) && !regexShieldEnabled) {
    recommendations.push("建议开启「🛡️ 正则防卡死与加速盾」，防止复杂非锚定正则在流式阶段卡死主线程。");
  }
  if (hasStreamingMultiplier) {
    recommendations.push("建议前往「酒馆助手 -> 渲染设置」关闭「流式渲染（allow_streaming）」，等消息生成完再渲染一次。");
  }
  if (regexRisks.some((r) => r.heavyHtml?.hasVhLoopRisk)) {
    recommendations.push("检测到 100vh 与外层边距组合，移动端易出现消息框无限向下拉长与发烫，建议开启加速侠「📐 阻止卡片无限撑高」。");
  }
  if (regexRisks.some((r) => r.heavyHtml?.hasHostAudioEscape)) {
    recommendations.push("检测到脚本尝试通过 parent/top 向宿主页注入音乐播放器，建议开启加速侠「🔇 禁止角色卡音乐加载与发声」。");
  }
  if (scriptRisks.some((s) => s.isRemoteLoader && s.resolvedChars === s.chars)) {
    recommendations.push("该角色卡内含远程外链脚本（壳体仅数百字节，本体在外部 CDN），可在加速侠「性能黑洞雷达」点击扫描穿透复核其真实源码开销。");
  }

  const riskLevel = highCount > 0 ? "high" : mediumCount > 0 ? "medium" : "none";
  return {
    hasCharacter: true,
    cardKey,
    charName,
    riskLevel,
    hasHighRisk: highCount > 0,
    hasMediumRisk: mediumCount > 0,
    thAllowStreaming,
    items,
    recommendations,
    regexRisks,
    scriptRisks,
    stats: {
      regexTotal: Array.isArray(rawRegex) ? rawRegex.length : 0,
      scriptTotal: scripts.length,
      altGreetings: Array.isArray(charObj.data?.alternate_greetings) ? charObj.data.alternate_greetings.length : 0,
      bookEntries: Array.isArray(charObj.data?.character_book?.entries) ? charObj.data.character_book.entries.length : 0,
    },
  };
}

export function createCharacterPreflightController({
  settingsStore,
  getVListEnabled = () => false,
  setVListEnabled = null,
  getRegexShieldEnabled = () => false,
  setRegexShieldEnabled = null,
  onOpenRadar = null,
  escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
  win = window,
  doc = document,
} = {}) {
  const WIN = win;
  const DOC = doc;
  const STORAGE_KEY = "freesia-turbo-01-opt-char-preflight";
  const DISMISS_SESSION_KEY = "freesia-turbo-01-preflight-dismissed";
  const MODAL_ID = "freesia-turbo-preflight-modal";

  const DEFAULTS = {
    autoWarnOnSwitch: false,
  };

  function loadPrefs() {
    if (settingsStore) {
      const saved = settingsStore.get("characterPreflight");
      if (saved && typeof saved === "object") return { ...DEFAULTS, ...saved };
    }
    try {
      const raw = WIN.localStorage?.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") return { ...DEFAULTS, ...parsed };
      }
    } catch (_) {}
    return { ...DEFAULTS };
  }

  const prefs = loadPrefs();

  function savePrefs() {
    if (settingsStore) settingsStore.set("characterPreflight", { ...prefs });
    try {
      WIN.localStorage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  function loadDismissedSet() {
    try {
      const raw = WIN.sessionStorage?.getItem(DISMISS_SESSION_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch (_) {
      return new Set();
    }
  }

  function saveDismissedSet(set) {
    try {
      WIN.sessionStorage?.setItem(DISMISS_SESSION_KEY, JSON.stringify(Array.from(set).slice(-50)));
    } catch (_) {}
  }

  const state = {
    booted: false,
    cleaned: false,
    timer: null,
    stEventUnsubs: [],
    listeners: new Set(),
    lastReport: null,
    dismissed: loadDismissedSet(),
  };

  function notify() {
    const snap = getUiSnapshot();
    for (const fn of state.listeners) {
      try { fn(snap); } catch (_) {}
    }
  }

  let modalViewportCleanup = null;

  function closePopup() {
    if (modalViewportCleanup) {
      try { modalViewportCleanup(); } catch (_) {}
      modalViewportCleanup = null;
    }
    try { DOC.getElementById?.(MODAL_ID)?.remove(); } catch (_) {}
  }

  function showPreflightModal(report) {
    if (state.cleaned || !report || !report.hasCharacter || !DOC.body) return;
    closePopup();

    const overlay = DOC.createElement("div");
    overlay.id = MODAL_ID;
    const readViewportBox = () => {
      const vv = WIN.visualViewport;
      const h = Number(vv?.height) || Number(WIN.innerHeight) || Number(DOC.documentElement?.clientHeight) || 0;
      const w = Number(vv?.width) || Number(WIN.innerWidth) || Number(DOC.documentElement?.clientWidth) || 0;
      const top = Number(vv?.offsetTop) || 0;
      const left = Number(vv?.offsetLeft) || 0;
      return { h, w, top, left };
    };
    const applyOverlayBounds = (cardEl) => {
      const vp = readViewportBox();
      const topCss = vp.h > 0 ? `${Math.round(vp.top)}px` : "0";
      const leftCss = vp.w > 0 ? `${Math.round(vp.left)}px` : "0";
      const heightCss = vp.h > 0 ? `${Math.round(vp.h)}px` : "100dvh";
      const widthCss = vp.w > 0 ? `${Math.round(vp.w)}px` : "100%";
      overlay.style.cssText = [
        "position:fixed !important",
        `top:${topCss} !important`, `left:${leftCss} !important`, `width:${widthCss} !important`, `height:${heightCss} !important`,
        "max-height:100dvh !important", "margin:0 !important", "z-index:10080 !important",
        "background:rgba(0,0,0,0.52) !important",
        "display:flex !important", "align-items:flex-start !important", "justify-content:center !important",
        "overflow-y:auto !important",
        "padding:max(14px, env(safe-area-inset-top, 14px)) 14px max(14px, env(safe-area-inset-bottom, 14px)) !important",
        "box-sizing:border-box !important",
      ].join(";");
      if (cardEl) {
        cardEl.style.maxHeight = vp.h > 0
          ? `${Math.max(240, Math.round(vp.h) - 36)}px`
          : "min(82dvh,82vh,640px)";
      }
    };
    applyOverlayBounds(null);

    const nativeTT = isTT(WIN) || managedChat(WIN);
    const needVList = !nativeTT && !getVListEnabled() && report.regexRisks.some((r) => ["medium", "high"].includes(r.renderRiskLevel));
    const needRegexShield = !nativeTT && !getRegexShieldEnabled() && report.regexRisks.some((r) => r.redos);
    const highBadge = "角色卡静态体检";
    const initVp = readViewportBox();
    const initCardMaxH = initVp.h > 0
      ? `${Math.max(240, Math.round(initVp.h) - 36)}px`
      : "min(82dvh,82vh,640px)";

    overlay.innerHTML = `
      <div id="freesia-turbo-preflight-card" style="width:min(520px,100%) !important;max-height:${initCardMaxH};min-height:0 !important;margin:auto !important;flex:0 1 auto !important;display:flex !important;flex-direction:column !important;border-radius:14px;border:1px solid var(--SmartThemeQuoteColor,#4a76a8);background:var(--SmartThemeBlurTintColor,#25252b);background:rgb(from var(--SmartThemeBlurTintColor,#25252b) r g b / 1);color:var(--SmartThemeBodyColor,#f4f4f5);box-shadow:0 12px 36px rgba(0,0,0,.48);font-family:var(--mainFontFamily,-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif);font-size:13px;line-height:1.5;overflow:hidden !important;box-sizing:border-box !important;">
        <div style="flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 14px;border-bottom:1px solid rgba(127,127,127,.22);font-weight:700;">
          <span>🔎 ${escHtml(highBadge)} · 「${escHtml(report.charName)}」</span>
          <button type="button" class="ft-pf-close" style="background:none;border:0;color:inherit;cursor:pointer;font-size:16px;line-height:1;padding:2px 6px;" title="关闭">✕</button>
        </div>
        <div style="flex:1 1 auto;min-height:0;padding:12px 14px;overflow-y:auto;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column;gap:9px;">
          <div style="font-size:12.5px;opacity:.92;">
            <b>本次体检未熔断或停用任何正则。</b> 加速侠正则盾${getRegexShieldEnabled() ? "已开启" : "已关闭"}。<br>卡内有 ${report.stats.regexTotal} 条正则、${report.stats.scriptTotal} 个脚本。下方颜色表示代码排查优先级，实际运行情况请用「测下一次生成」查看。
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${report.items.map((it) => `
              <div style="padding:7px 9px;border-radius:9px;background:rgba(127,127,127,.12);border-left:3px solid ${it.level === "high" ? "#ef4444" : it.level === "info" ? "#64748b" : "#f59e0b"};">
                <div style="font-weight:700;font-size:12.5px;">${it.level === "high" ? "🔴" : it.level === "info" ? "ℹ️" : "🟡"} ${escHtml(it.title)}</div>
                ${it.tags.length ? `<div style="font-size:11.5px;opacity:.85;margin-top:2px;">源码线索 · ${escHtml(it.tags.join(" · "))}</div>` : ""}
                <div style="font-size:12px;opacity:.88;margin-top:2px;">${escHtml(it.detail)}</div>
              </div>
            `).join("")}
          </div>
          ${report.recommendations.length ? `
            <div style="padding:8px 10px;border-radius:9px;background:rgba(127,127,127,.10);font-size:12px;">
              <div style="font-weight:700;margin-bottom:4px;">排查建议</div>
              ${report.recommendations.map((tip) => `<div style="margin-top:2px;">• ${escHtml(tip)}</div>`).join("")}
            </div>
          ` : ""}
        </div>
        <div style="flex:0 0 auto;display:flex;flex-wrap:wrap;gap:6px;padding:10px 14px;border-top:1px solid rgba(127,127,127,.22);">
          ${needVList && typeof setVListEnabled === "function" ? `<button type="button" class="ft-pf-vlist" style="flex:1;min-width:140px;padding:7px 10px;border-radius:9px;border:0;cursor:pointer;font-weight:600;background:var(--SmartThemeQuoteColor,#4a76a8);color:var(--SmartThemeBlurTintColor,#25252b);color:rgb(from var(--SmartThemeBlurTintColor,#25252b) r g b / 1);">🧬 一键开启 DOM 虚拟化</button>` : ""}
          ${needRegexShield && typeof setRegexShieldEnabled === "function" ? `<button type="button" class="ft-pf-regex" style="flex:1;min-width:140px;padding:7px 10px;border-radius:9px;border:0;cursor:pointer;font-weight:600;background:var(--SmartThemeQuoteColor,#4a76a8);color:var(--SmartThemeBlurTintColor,#25252b);color:rgb(from var(--SmartThemeBlurTintColor,#25252b) r g b / 1);">🛡️ 开启正则防卡死盾</button>` : ""}
          ${typeof onOpenRadar === "function" ? `<button type="button" class="ft-pf-radar" style="padding:7px 10px;border-radius:9px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;cursor:pointer;font-size:12px;">🔍 打开黑洞雷达</button>` : ""}
          <button type="button" class="ft-pf-dismiss" style="padding:7px 10px;border-radius:9px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;cursor:pointer;font-size:12px;">本卡本次不再提醒</button>
          <button type="button" class="ft-pf-ok" style="padding:7px 12px;border-radius:9px;border:1px solid rgba(127,127,127,.35);background:rgba(127,127,127,.22);color:inherit;cursor:pointer;font-weight:600;font-size:12px;">知道了</button>
        </div>
      </div>
    `;

    const cardEl = overlay.querySelector?.("#freesia-turbo-preflight-card") || null;
    const onVpSync = () => applyOverlayBounds(cardEl);
    if (typeof WIN.addEventListener === "function") {
      WIN.addEventListener("resize", onVpSync);
      WIN.visualViewport?.addEventListener?.("resize", onVpSync);
      WIN.visualViewport?.addEventListener?.("scroll", onVpSync);
      modalViewportCleanup = () => {
        WIN.removeEventListener("resize", onVpSync);
        WIN.visualViewport?.removeEventListener?.("resize", onVpSync);
        WIN.visualViewport?.removeEventListener?.("scroll", onVpSync);
      };
    }

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closePopup();
    });
    overlay.querySelector(".ft-pf-close")?.addEventListener("click", closePopup);
    overlay.querySelector(".ft-pf-ok")?.addEventListener("click", closePopup);
    overlay.querySelector(".ft-pf-dismiss")?.addEventListener("click", () => {
      if (report.cardKey) {
        state.dismissed.add(report.cardKey);
        saveDismissedSet(state.dismissed);
      }
      closePopup();
    });
    overlay.querySelector(".ft-pf-vlist")?.addEventListener("click", () => {
      setVListEnabled?.(true);
      closePopup();
      notify();
    });
    overlay.querySelector(".ft-pf-regex")?.addEventListener("click", () => {
      setRegexShieldEnabled?.(true);
      closePopup();
      notify();
    });
    overlay.querySelector(".ft-pf-radar")?.addEventListener("click", () => {
      closePopup();
      onOpenRadar?.();
    });

    DOC.body.appendChild(overlay);
  }

  let pendingScan;

  function scanOptions({ resolvedRemoteMap = null } = {}) {
    return {
      resolvedRemoteMap,
      managed: managedChat(WIN), tt: isTT(WIN),
      vListEnabled: Boolean(getVListEnabled()),
      regexShieldEnabled: Boolean(getRegexShieldEnabled()),
    };
  }

  function scanCurrentCharacter(options = {}) {
    clearTimer();
    return publish(inspectCharacterCardBundle(getSTContext(WIN), scanOptions(options)), options);
  }

  async function scanCurrentCharacterAsync(options = {}) {
    clearTimer();
    if (state.cleaned) return null;
    const ctx = getSTContext(WIN);
    const id = ctx?.characterId;
    const card = ctx?.characters?.[id];
    const controller = pendingScan = new AbortController();
    const pass = analysisPass(WIN, controller.signal);
    try {
      const scan = cardScan(ctx, scanOptions(options));
      let step = scan.next();
      while (!step.done) {
        const facts = await pass.read(step.value);
        if (controller.signal.aborted) return null;
        step = scan.next(facts);
      }
      const current = getSTContext(WIN);
      if (state.cleaned || current?.characterId !== id || current?.characters?.[id] !== card) return null;
      return publish(step.value, options);
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      return null;
    } finally {
      pass.close();
      if (pendingScan === controller) pendingScan = null;
    }
  }

  function publish(report, { showPopup = false, respectDismissed = false }) {
    state.lastReport = report;
    notify();

    if (
      showPopup &&
      report.hasCharacter &&
      report.hasHighRisk &&
      (!respectDismissed || !state.dismissed.has(report.cardKey))
    ) {
      showPreflightModal(report);
    }
    return report;
  }

  function clearTimer() {
    pendingScan?.abort();
    pendingScan = null;
    if (state.timer !== null) {
      WIN.clearTimeout?.(state.timer);
      state.timer = null;
    }
  }

  function scheduleSwitchScan() {
    if (state.cleaned || !prefs.autoWarnOnSwitch) return;
    clearTimer();
    state.timer = WIN.setTimeout(() => {
      state.timer = null;
      if (state.cleaned || !prefs.autoWarnOnSwitch) return;
      scanCurrentCharacterAsync({ showPopup: true, respectDismissed: true })
        .catch(error => console.warn("[Freesia Turbo] 角色卡预检未完成", error));
    }, 260);
  }

  function bindSTEvents() {
    unbindSTEvents();
    const ctx = getSTContext(WIN);
    const es = ctx?.eventSource;
    const et = ctx?.event_types || ctx?.eventTypes || {};
    if (!es || typeof es.on !== "function") return;
    const ev = et.CHAT_CHANGED || "chat_id_changed";
    const onChatChanged = () => {
      clearTimer();
      closePopup();
      if (prefs.autoWarnOnSwitch) scheduleSwitchScan();
    };
    const unsub = es.on(ev, onChatChanged);
    state.stEventUnsubs.push([ev, onChatChanged, unsub]);
  }

  function unbindSTEvents() {
    const ctx = getSTContext(WIN);
    const es = ctx?.eventSource;
    const off = es?.removeListener || es?.off;
    for (const [ev, fn, unsub] of state.stEventUnsubs) {
      if (typeof unsub === "function") {
        try { unsub(); } catch (_) {}
      } else if (es && typeof off === "function") {
        try { off.call(es, ev, fn); } catch (_) {}
      }
    }
    state.stEventUnsubs = [];
  }

  function boot() {
    if (state.booted) return;
    state.booted = true;
    state.cleaned = false;
    bindSTEvents();
  }

  function destroy() {
    if (state.cleaned) return;
    state.cleaned = true;
    state.booted = false;
    clearTimer();
    unbindSTEvents();
    closePopup();
    state.listeners.clear();
  }

  function setPref(key, value) {
    if (!(key in DEFAULTS)) return;
    const next = Boolean(value);
    prefs[key] = next;
    savePrefs();
    if (key === "autoWarnOnSwitch" && next) {
      scheduleSwitchScan();
    } else if (!next) {
      clearTimer();
      closePopup();
    }
    notify();
  }

  function getUiSnapshot() {
    return {
      prefs: { ...prefs },
      lastReport: state.lastReport,
    };
  }

  function subscribe(fn) {
    if (typeof fn !== "function") return () => {};
    state.listeners.add(fn);
    return () => state.listeners.delete(fn);
  }

  function isOwnListener(fn) {
    return state.stEventUnsubs.some((x) => x[1] === fn);
  }

  return {
    boot,
    destroy,
    prefs,
    setPref,
    scanCurrentCharacter,
    scanCurrentCharacterAsync,
    showPreflightModal,
    closePopup,
    getUiSnapshot,
    subscribe,
    isOwnListener,
  };
}
