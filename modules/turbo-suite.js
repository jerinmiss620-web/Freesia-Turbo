import { createChatJump } from "./chat-jump.js";
import { sideStoryCardMarkup, syncSideStoryCard, bindSideStoryCard } from "./sidestory-reader.js";
import { orbDockCardMarkup, syncOrbDockCard, bindOrbDockCard } from "./orb-dock.js";
// Freesia Turbo · modules/turbo-suite.js (v1.4.91)
// 原生扩展主引擎：五大性能优化（头像/世界书微任务缓存 + DOM虚拟化 + 大预设Sortable合批 + 正则加速盾整合 + 流式崩溃监测）+ 测速诊断 + 静置热负载探针 + TLE 识别

import { createChatReloadTrace, reloadSummary, reloadReport } from "./chat-reload.js";
import { createMobileGuard, mobileMarkup, mobileBoostMarkup, mobileBoostCoreMarkup, managedChat, helperStreaming, frameOptions, frameStats, frameTracker } from "./mobile-guard.js";
import { historyMarkup } from "./hidden-floors.js";
import { createRenderBudget } from "./render-budget.js";
import { bindRollButler, rollMarkup } from "./swipe-manager.js";
import { bindTagCleaner, tagCleanerMarkup } from "./tag-cleaner.js";
import { bindReasoningCleaner, reasoningCleanerMarkup } from "./reasoning-cleaner.js";
import { createRegexPanelLite } from "./regex-panel-lite.js";
import { describeSettings } from "./tt-profile.js";
import { localRegistrationHint } from "./mobile-timeline.js";
import { createInternalAnalyzers } from "./internal-analyzers.js";
import { createScriptSourceInspector } from "./script-source-inspector.js";
import { createBlackholeRadar, RADAR_VERSION } from "./blackhole-radar.js";
import { formatRegexMs, formatProbeGrowth } from "./regex-diagnostics.js";
import { summarizeDisplayRenderRisks, formatDisplayRenderRiskGroup, displayRenderRiskGroups } from "./regex-render-risk.js";
import { createScriptButler, buildButlerMarkdown } from "./script-butler.js";
import { createScriptRemover } from "./script-remover.js";
import { extractCharacterTavernHelperScripts, inspectRegexEntryRisk, inspectRegexEntriesList } from "./character-card-preflight.js";
import { createIdleHeatProbe, formatIdleHeatMarkdown } from "./idle-heat-probe.js";
import { createEnvBenchmark, formatEnvBenchmarkMarkdown, hasActiveChatContext } from "./env-benchmark.js";

export function selectLiveTleLoader(win) {
  const candidates=[win?.__TLE_REMOTE_LOADER_TEST_V1__,win?.__TLE_REMOTE_LOADER_STABLE_V1__]
    .filter(item=>item && item.diagnostics?.destroyed!==true);
  const active=candidates.filter(item=>!!item.diagnostics?.activeVersion);
  if(active.length===1) return {loader:active[0],ambiguous:false};
  if(active.length>1) return {loader:null,ambiguous:true};
  if(candidates.length===1) return {loader:candidates[0],ambiguous:false};
  return {loader:null,ambiguous:candidates.length>1};
}

export function tleHealth(live) {
  if (!live?.core) return "no-core";
  if (live.core.ready !== true) return "not-ready";
  if (!live.packages?.length) return "unknown-packages";
  const inactive=live.packages.filter(p=>p.enabled!==false && p.status!=="active");
  if(inactive.length) {
    const patch=/^2\.0\.(\d+)$/.exec(String(live.loader?.version||""));
    const stableDeferred=live.loader?.channel==="stable" && patch && Number(patch[1])>=11 &&
      inactive.every(p=>p.id==="regex.grouping" && p.enabled===true && p.status==="registered");
    return stableDeferred ? "pending-optional" : "inactive-package";
  }
  return "ready";
}

function getBlackholeExecutionText(s) {
  if (s?.executionState?.statusLabel) return s.executionState.statusLabel;
  if (s?.isStealthActivated) return "按需待命";
  return s?.enabled ? "宿主已开启" : "未开启";
}

export function formatSingleTrippedRegexMarkdown(r, meta = {}) {
  const ver = meta.version || "未知";
  const radarVer = meta.radarVersion || RADAR_VERSION;
  const label = r?.label || (Array.isArray(r?.ruleNames) && r.ruleNames.length
    ? r.ruleNames.map((x) => `${x.name}${x.disabled ? "(已停用)" : ""}`).join("、")
    : r?.patternKey || "动态/匿名正则");
  const lines = [
    `# Freesia Turbo 单条熔断正则报告 (v${ver} · Radar ${radarVer})`,
    `扫描/记录时间：${meta.scannedAt || new Date().toISOString()}`,
    "",
    `- **${label}**（${r?.reason || "高危回溯熔断"} · 拦截 ${Number(r?.trips) || 1} 次）${r?.isMarkedMandatory ? " [⚠️ 标题含「必开/强制」但已实锤卡死]" : ""}`,
  ];
  if (r?.detail) lines.push(`- 触发详情：${r.detail}`);
  if (r?.source) lines.push(`- 正则片段：\`/${String(r.source).slice(0, 240)}/${r.flags || ""}\``);
  if (r?.userNotice) lines.push(`- 说明：${r.userNotice}`);
  return lines.join("\n");
}

export function groupRegexResults(rows = []) {
  const risks = [], info = [];
  for (const row of rows) (row.riskLevel === "info" ? info : risks).push(row);
  return { risks, info };
}

function regexInfoDetails(rows, render) {
  return rows.length
    ? `<details class="lt-details"><summary>仅供参考（INFO · ${rows.length} 条，不计入风险）</summary>${rows.map(render).join("")}</details>`
    : "";
}

function lowRegexCost(rx) {
  return rx?.measuredSamples > 0 && !rx.incomplete && !rx?.timedOut && Number.isFinite(rx?.worstMs) && rx.worstMs <= 2 && !["medium", "high"].includes(rx.regexRiskLevel || rx.riskLevel);
}

export function formatSingleRegexBlackholeMarkdown(rx, meta = {}) {
  const ver = meta.version || "未知";
  const radarVer = meta.radarVersion || RADAR_VERSION;
  const scope = rx?.scope || rx?.scopeName || "未知范围";
  const name = rx?.name || "未命名正则";
  const level = String(rx?.riskLevel || (rx?.timedOut || rx?.worstMs >= 40 ? "high" : rx?.measuredSamples > 0 ? "info" : "medium")).toUpperCase();
  const lines = [
    `# Freesia Turbo 单条正则检测报告 (v${ver} · Radar ${radarVer})`,
    `扫描时间：${meta.scannedAt || new Date().toISOString()}`,
    "",
    `- **[${level}] ${scope} → ${name}**（findRegex ${Number(rx?.findLength) || String(rx?.source || "").length} 字符 · replaceString ${((Number(rx?.replaceLength) || 0) / 1024).toFixed(1)}KB${rx?.runOnEdit ? " · runOnEdit" : ""}${rx?.disabled ? " · 已停用" : ""}）`,
  ];
  if (Array.isArray(rx?.tags) && rx.tags.length) {
    lines.push(`- ${level === "INFO" ? "检测信息（不计入风险）" : "风险特征"}：${rx.tags.join("、")}`);
  }
  if (rx?.scopeContext?.note) lines.push(`- 作用范围：${rx.scopeContext.note}`);
  if (rx?.regexRiskLevel && rx?.renderRiskLevel) lines.push(`- 匹配风险：[${rx.regexRiskLevel.toUpperCase()}]；替换模板渲染风险：[${rx.renderRiskLevel.toUpperCase()}]`);
  if (rx?.measuredAt) lines.push(`- 压测时间：${rx.measuredAt}`);
  if (rx?.measuredSamples === undefined) {
    lines.push("- 尚未进行隔离匹配压测，仅作静态提示。");
  } else if (rx?.measuredSamples === 0 && !rx.timedOut) {
    lines.push("- 无有效计时样本，仅作静态提示。");
  } else if (rx?.worstMs !== undefined) {
    lines.push(`- 排毒压力测试：最坏样本耗时 ${formatRegexMs(rx.worstMs, 2)}（每样本最多三次取中位数）${rx.timedOut ? "（隔离 Worker 压测已超时终止，不是运行期自动熔断记录）" : ""}`);
    if (rx.normalSamples > 0) lines.push(`- 常规/近期正文最坏耗时：${formatRegexMs(rx.normalWorstMs, 2)}`);
    for (const p of rx.probes || []) lines.push(`- 定向探针：${p.label} · N=${p.n} / 2N=${2*p.n} · ${formatRegexMs(p.smallMs)} → ${p.capped ? "未测（主动限幅）" : formatRegexMs(p.largeMs)}${formatProbeGrowth(p)}`);
  }
  if (lowRegexCost(rx)) lines.push("- 本轮样本耗时低。压测不含 HTML 渲染，不代表所有其他输入均安全。");
  else if (rx?.measuredSamples > 0) lines.push("- 匹配压测不含 HTML 渲染。");
  if (Array.isArray(rx?.reasons) && rx.reasons.length) {
    for (const reason of rx.reasons) {
      lines.push(`- 检测说明：${reason}`);
    }
  }
  if (rx?.redos && rx.measuredSamples === undefined && !rx.reasons?.length) {
    lines.push(`- 静态回溯线索：[${rx.redos.kind || "redos"}] ${rx.redos.reason || ""}`);
  }
  if (rx?.heavyHtml) {
    const h = rx.heavyHtml;
    const hParts = [
      h.moCount ? `MutationObserver ${h.moCount}` : "",
      h.intervalCount ? `setInterval ${h.intervalCount}` : "",
      h.rafLoopCount ? `rAF循环 ${h.rafLoopCount}` : "",
      h.backdropCount ? `backdrop-filter ${h.backdropCount}` : "",
      h.hasExternalFont ? `外链字体(${h.externalFontCount || h.externalFontUrls?.length || rx.tags?.join(" ").match(/外链字体\((\d+)\)/)?.[1] || "未计数"})` : "",
      ...(h.renderLoads || []),
    ].filter(Boolean);
    if (hParts.length) lines.push(`- 替换模板渲染特征：${hParts.join(" · ")}`);
  }
  if (rx?.source) {
    lines.push(`- 正则片段：\`/${String(rx.source).slice(0, 240)}/${rx.flags || ""}\``);
  }
  if (level !== "INFO") lines.push("", `> 加速侠仅客观提示正则性能线索，是否停用或修改由你决定；可直接把本段发给 AI 协助优化。`);
  return lines.join("\n");
}

// Generate only when explicitly copied; the UI can still show just 25
// findings while this report includes every checked rule, including NONE.
export function formatDetoxReportMarkdown(report, meta = {}) {
  const rows = Array.isArray(report?.results) ? report.results : [];
  const counts = { high: 0, medium: 0, low: 0, info: 0, none: 0 };
  for (const r of rows) if (Object.hasOwn(counts, r.riskLevel)) counts[r.riskLevel]++;
  const ms = formatRegexMs;
  const lines = [
    `# Freesia Turbo 全库排毒体检完整报告 (v${meta.version || "未知"} · Radar ${meta.radarVersion || RADAR_VERSION})`,
    `- 宿主：${report?.host || "未知"} · ${report?.cancelled ? "已取消（部分结果）" : report?.scanRunning ? "扫描中（部分结果）" : "已完成"}`,
    `- 开始：${report?.startedAt || "未知"} · 结束：${report?.completedAt || "未结束"}`,
    `- 已记录：${rows.length}/${report?.total ?? rows.length} 条 · 包含已停用：${report?.includeDisabled ? "是" : "否"}`,
    `- HIGH ${counts.high} · MEDIUM ${counts.medium} · LOW ${counts.low} · INFO ${counts.info} · NONE ${counts.none} · Worker 压测超时 ${rows.filter(r=>r.timedOut).length} · 未完成 ${rows.filter(r=>r.incomplete).length}`,
    `- ${report?.summary || ""}`,
    "- 仅包含正则表达式、匹配计时和作用范围；不含聊天原文或替换模板内容，不等同前端渲染测量。",
  ];
  for (const [i, r] of rows.entries()) {
    lines.push("", `## ${i+1}. [${String(r.riskLevel || "none").toUpperCase()}] ${r.scopeName || r.scope || "未知范围"} → ${r.name || "未命名"}${r.disabled ? "（已停用）" : ""}`);
    if (r.scopeContext?.note) lines.push(`- 作用范围：${r.scopeContext.note}`);
    lines.push(`- findRegex：${JSON.stringify(`/${r.source ?? ""}/${r.flags || ""}`)}`,
      `- replaceString：${r.replaceLength ?? "未知"} 字符 · runOnEdit=${!!r.runOnEdit} · substituteRegex=${r.substituteRegex ?? "未知"}`,
      `- 常规样本：${r.normalSamples || 0} 个，最坏 ${r.normalSamples ? ms(r.normalWorstMs) : "未测"} · 全部有效样本：${r.measuredSamples || 0} 个，最坏 ${r.timedOut ? "≥" + ms(r.worstMs || r.timeoutBudgetMs) : r.measuredSamples ? ms(r.worstMs) : "未测"}`);
    if (r.timedOut) lines.push(`- Worker 超时：${r.timeoutLabel || "未知样本"}（${r.timeoutKind || "未知类型"}）`);
    if (r.incomplete) lines.push("- 压测未完整完成");
    if (r.tags?.length) lines.push(`- 特征：${r.tags.join("、")}`);
    for (const p of r.probes || []) lines.push(`- 探针：${p.label} · N=${p.n}(${p.smallSize ?? "?"}字符) / 2N=${p.n*2}(${p.largeSize ?? "?"}字符) · ${ms(p.smallMs)} → ${ms(p.largeMs)}${formatProbeGrowth(p)}${p.capped ? " · 主动限幅" : ""}`);
    for (const reason of r.reasons || []) lines.push(`- 说明：${reason}`);
  }
  return lines.join("\n");
}

export function combinationLines(summary) {
  if (!summary) return [];
  const { observers, duplicates, regexChecked } = summary;
  const lines = [`已启用脚本的 subtree Observer 静态声明共 ${observers.total} 个（#chat ${observers.chat}，全页 ${observers.page}，跨目标去重，实际活跃数未知）`];
  if (!regexChecked) return [...lines, "本轮未读取宿主正则。"];
  lines.push(`全局、当前预设与角色卡的重复正则 ID 共 ${duplicates.length} 组。${duplicates.length ? "同 ID 不代表实际执行两次。" : ""}`);
  for (const item of duplicates) {
    const labels = item.entries.map(e => e.scope + " / " + e.name + (e.disabled ? "（已停用）" : ""));
    lines.push(`${item.id} · ${item.enabled} 条未停用 · ${labels.join("、")}`);
  }
  return lines;
}

function observerSummary(s) {
  const mo = s?.moAnalysis;
  if (!mo?.declaredCount) return "";
  return `Observer 静态监听位置 · 常驻候选 ${mo.persistentCount || 0} · 按需 ${mo.onDemandCount || 0} · 一次性挂载 ${mo.oneShotMountCount || 0} · 卸载守卫 ${mo.selfCleanupGuardCount || 0}（实际活跃数未知）`;
}

function observerTargetSummary(s) {
  const instances = s?.moAnalysis?.instances;
  if (!Array.isArray(instances) || !instances.length) return "";
  const active = instances.filter((x) => x.observed && x.lifecycle !== "self_cleanup_guard" && x.scopeLabel);
  if (!active.length) return "";
  const labels = Array.from(new Set(active.map((x) => x.scopeLabel)));
  return `Observer 监听目标：${labels.join("；")}`;
}

function intervalSummary(s) {
  const iv = s?.intervalAnalysis;
  if (!iv || !iv.declaredTotal) return "";
  const parts = [];
  if (iv.oneShotWaitCount > 0) parts.push(`启动期有限重试 ${iv.oneShotWaitCount} 个（含上限/就绪自清除，自动停止）`);
  if (iv.panelScopedCount > 0) parts.push(`面板期定时 ${iv.panelScopedCount} 个`);
  if (iv.interactiveScopedCount > 0) parts.push(`交互自清 ${iv.interactiveScopedCount} 个`);
  if (!parts.length) return "";
  parts.push(`常驻轮询 ${iv.activeCandidateCount || 0} 个`);
  return `定时器静态分类：${parts.join(" · ")}`;
}

export function formatSingleScriptBlackholeMarkdown(s, meta = {}) {
  const ver = meta.version || "未知";
  const radarVer = meta.radarVersion || RADAR_VERSION;
  const execLabel = getBlackholeExecutionText(s);
  const perfLevel = String(s?.performanceRisk?.level || s?.severity || "none").toUpperCase();
  const perfTags = s?.performanceRisk?.tags?.length ? s.performanceRisk.tags : s?.riskTags || [];
  const perfFacts = s?.performanceRisk?.facts?.length ? s.performanceRisk.facts : s?.facts || [];
  const compatTags = s?.compatibilityRisk?.tags || [];
  const secTags = s?.securityRisk?.tags || [];
  const apparentKB = ((Number(s?.apparentChars) || 0) / 1024).toFixed(1);
  const unpackedKB = ((Number(s?.unpackedChars) || 0) / 1024).toFixed(1);

  const lines = [
    `# Freesia Turbo 单项脚本黑洞报告 (v${ver} · Radar ${radarVer})`,
    `扫描时间：${meta.scannedAt || new Date().toISOString()}`,
    "",
    `- **${s?.folder || "(未分组)"} → ${s?.name || "未命名脚本"}**（状态：${execLabel} · 来源：${s?.origin || "未知"} · 体积：${apparentKB}KB → 解包 ${unpackedKB}KB）`,
    `- 静态指标：性能评级=${perfLevel} · Observer=${s?.moCount || 0} · 事件订阅=${s?.eventSubscriptionCount || 0} · setInterval=${s?.intervalCount || 0} · 独立 IIFE=${s?.bundleInfo?.iifeCount || 0}`,
  ];
  if (observerSummary(s)) lines.push("- " + observerSummary(s));
  if (observerTargetSummary(s)) lines.push("- " + observerTargetSummary(s));
  if (intervalSummary(s)) lines.push("- " + intervalSummary(s));
  if (perfTags.length) lines.push(`- 性能标签：${perfTags.join("、")}`);
  for (const fact of perfFacts) lines.push(`- 静态性能线索：${fact}`);
  for (const ev of s?.performanceRisk?.evidenceChains || []) {
    lines.push(
      `- 证据链[${ev.confidence}]：事件=${ev.event} | 触发=${ev.triggerCondition} | 回调=${ev.callbackName} | 操作=${(ev.callbackOperations || []).join("；")} | 启用路径=${ev.inActivePath} | 按需条件=${ev.onDemandCondition} | 调用链=${ev.callChainVerified ? "已验证" : "未验证"} | 结论=${ev.conclusion}`
    );
  }
  if (compatTags.length || secTags.length) {
    lines.push(`- 兼容/安全标签：${[...compatTags, ...secTags].join("、")}`);
  }
  const printedExtra = new Set();
  for (const fact of [...(s?.compatibilityRisk?.facts || []), ...(s?.securityRisk?.facts || [])]) {
    if (printedExtra.has(fact)) continue;
    printedExtra.add(fact);
    lines.push(`- 兼容与行为说明：${fact}`);
  }
  for (const rf of s?.resourceDependencies?.facts || []) {
    lines.push(`- 资源与外部依赖：${rf}`);
  }
  if (Array.isArray(s?.eventSubscriptions) && s.eventSubscriptions.length) {
    const chains = s.eventSubscriptions.map((x) =>
      x.events.join("/") + "：" + [x.callbackName, ...(x.calledNames || []).filter((n) => n !== x.callbackName)].filter(Boolean).join(" → ")
    ).join("；");
    if (chains) lines.push(`- 事件调用链：${chains}`);
  }
  if (Array.isArray(s?.staticRiskScenes) && s.staticRiskScenes.length) {
    lines.push(`- 可能涉及场景：${s.staticRiskScenes.join("、")}（静态归类）`);
  }
  if (s?.executionState?.canBeInvokedOnDemandByParent && s?.executionState?.statusDetail) {
    lines.push(`- 按需运行边界：${s.executionState.statusDetail}`);
  }
  for (const ur of s?.unknownReasons || []) {
    lines.push(`- 静态边界说明：${ur}`);
  }
  if (s?.dynamicSourceClues) {
    lines.push(`- 动态加载提示：含动态代码加载线索，后续远程/生成源码不在本次静态扫描覆盖内`);
  }
  if (s?.verification?.record) {
    const rec = s.verification.record;
    lines.push(`- 源码核验记录：${rec.status || "已核验"} · 版本=${rec.version || "未知"} · SHA-256=\`${String(s?.sourceSha256 || "").slice(0, 16)}…\`${rec.basis ? ` · 依据：${rec.basis}` : ""}`);
  }
  if (s?.benchmarkNote) lines.push(`- 实测交叉校验：${s.benchmarkNote}`);
  lines.push("", `> ${meta.disclaimer || "加速侠仅客观提示性能与行为线索，不会自动禁用任何脚本；可直接把本段发给 AI 分析。"}`);
  return lines.join("\n");
}

// Keep one lazy snapshot per pass, including when no scripts are installed.
export function listenerIndexForScan(build) {
  let index;
  return () => (index ??= build());
}

export function createTurboSuite({ loadJumpHost, fakeStream, hiddenFloors, openSideStory, sideStoryState, setSideStoryEnabled, orbDockState, setOrbDockEnabled, openOrbDock, regexShield, uiBoost, editorPerf, libraryBoost, frontendBoosts, chatMediaGuard, nativeCssRelief, themeEffects, thirdPartyPanelEffects, extCleaner, charPreflight, settingsStore, onStateChange } = {}) {

  const SCRIPT_WIN = window;
  const WIN = window;
  const DOC = document;
  const NS = "freesia-turbo-01";
  const PANEL_ID = `${NS}-panel`;
  const MIN_PILL_ID = `${NS}-min-pill`;
  const STYLE_ID = `${NS}-style`;
  const FALLBACK_BTN_ID = "freesia-turbo-fab";
  const STORAGE_KEY_AVATAR = `${NS}-opt-avatar-cache`;
  const STORAGE_KEY_WI = `${NS}-opt-wi-cache`;
  const STORAGE_KEY_VLIST = `${NS}-opt-dom-virtual`;
  const STORAGE_KEY_PRESET = `${NS}-opt-preset-boost`;
  const STORAGE_KEY_TAB = `${NS}-ui-active-tab`;
  const PRESET_STYLE_ID = `${NS}-preset-opt-style`;
  const STORAGE_KEY_BB_PREF = `${NS}-opt-blackbox`;
  const STORAGE_KEY_BB_START = `${NS}-blackbox-start`;
  const STORAGE_KEY_BB_PULSE = `${NS}-blackbox-pulse`;
  const STORAGE_KEY_BB_CHAT = `${NS}-blackbox-chat`;
  const STORAGE_KEY_BB_LIVE_LEGACY = `${NS}-blackbox-live`;
  const STORAGE_KEY_BB_CRASH = `${NS}-blackbox-crash`;
  const STORAGE_KEY_SHIELD = `${NS}-listener-shield`;
  const BUTTON_NAME = "加载计时";
  const VERSION = "1.5.37";

  const SETTLE_QUIET_MS = 350;
  const SETTLE_MAX_MS = 5000;
  const ARM_TIMEOUT_MS = 300000;
  const WI_CACHE_MAX_ENTRIES = 15;
  const WI_CACHE_MAX_BYTES = 16 * 1024 * 1024;
  const TOK_CACHE_MAX_ENTRIES = 2000;
  const TOK_CACHE_MAX_BYTES = 12 * 1024 * 1024;

  const KNOWN_SIGNATURES = [
    { pattern: /TavernHelper|酒馆助手|eventMakeLast|getButtonEvent|triggerSlash/i, label: "酒馆助手 (TavernHelper / 脚本)" },
    { pattern: /quick.?repl|quickReplies|executeQuickReply/i, label: "快捷回复 (Quick Replies)" },
    { pattern: /regex|getRegexedString|regex_scripts/i, label: "正则脚本 (Regex)" },
    { pattern: /world.?info|worldInfo|checkWorldInfo|loadWorldInfo/i, label: "世界书 (World Info)" },
    { pattern: /persona|setPersona|syncPersona|power_user\.persona/i, label: "人设管理 (Persona)" },
    { pattern: /avatar|getUserAvatars|user_avatar/i, label: "头像加载 (Avatars)" },
    { pattern: /summarize|memory|extras.*summar/i, label: "总结 / 记忆扩展 (Summarize/Memory)" },
    { pattern: /vector|vecthare|rag|embeddings/i, label: "向量检索 / 记忆库 (Vectors)" },
    { pattern: /translate|translation/i, label: "翻译扩展 (Translate)" },
    { pattern: /expression|sprite|live2d|vrm/i, label: "立绘 / 表情扩展 (Expressions)" },
    { pattern: /author.?note|floating.?prompt|note_prompt/i, label: "作者注释 (Author's Note)" },
    { pattern: /variables|localVariables|globalVariables|chat_metadata\.variables/i, label: "变量系统 (Variables)" },
    { pattern: /st-memory-enhancement|memory_enhancement|表格|记忆表/i, label: "记忆增强 / 表格插件" },
    { pattern: /tts|silero|elevenlabs|edge-tts|gpt-sovits/i, label: "语音合成 (TTS)" },
    { pattern: /caption|image|sd|comfy|novelai/i, label: "生图 / 识图扩展 (Image/SD)" },
    { pattern: /gallery|backgrounds/i, label: "背景 / 图库 (Backgrounds/Gallery)" },
    { pattern: /objective|tracker|status/i, label: "状态栏 / 任务追踪扩展" },
    { pattern: /saveSettingsDebounced|saveSettings/i, label: "设置自动保存 (Settings Save)" },
  ];

  // 酒馆常见事件中文说明（用于直观展示各扩展都在监听什么内容）
  const EVENT_DESC_MAP = {
    chat_id_changed: "切换/打开/关闭聊天",
    app_ready: "酒馆启动完成",
    message_sent: "用户发送消息",
    message_received: "收到AI回复",
    message_edited: "编辑消息",
    message_deleted: "删除消息",
    message_swiped: "划卡切换回复",
    message_updated: "消息内容更新",
    user_message_rendered: "渲染用户消息DOM",
    character_message_rendered: "渲染角色消息DOM",
    message_rendered: "渲染消息DOM",
    generation_started: "开始生成AI回复",
    generation_ended: "AI生成结束",
    generation_stopped: "手动停止生成",
    generation_after_commands: "命令执行后开始生成",
    stream_token_received: "流式输出逐字接收",
    generate_before_combine_prompts: "提示词组装前",
    generate_after_combine_prompts: "提示词组装后",
    chat_completion_prompt_ready: "请求提示词就绪",
    worldinfo_updated: "世界书内容更新",
    worldinfo_settings_updated: "世界书设置更新",
    worldinfo_entries_loaded: "世界书条目加载",
    worldinfo_force_activate: "世界书强制激活",
    settings_updated: "酒馆设置变更",
    settings_loaded_before: "设置加载前",
    settings_loaded_after: "设置加载后",
    extension_settings_loaded: "扩展设置加载",
    persona_changed: "人设切换",
    persona_updated: "人设信息更新",
    character_edited: "编辑角色卡",
    character_deleted: "删除角色卡",
    character_duplicated: "复制角色卡",
    character_editor_opened: "打开角色编辑栏",
    character_page_loaded: "角色列表加载",
    group_updated: "群聊更新",
    group_chat_created: "创建群聊",
    group_chat_deleted: "删除群聊",
    chat_created: "新建聊天",
    chat_deleted: "删除聊天",
    more_messages_loaded: "点击加载更多历史消息",
    preset_changed: "预设切换",
    main_api_changed: "主API切换",
    connection_profile_loaded: "连接配置切换",
    oai_preset_changed_before: "预设切换前",
    oai_preset_changed_after: "预设切换后",
    itemized_prompts_loaded: "分项提示词加载",
    online_status_changed: "在线状态变化",
    sd_prompt_processing: "生图提示词处理",
    extras_connected: "Extras扩展连接",
    movables_reset: "悬浮窗重置",
  };

  const VENDOR_SKIP_RE = /\/lib\/|jquery|lodash|showdown|marked|katex|highlight|dompurify|fuse\.|moment|handlebars|popper|tippy|sortable|toastr|fontawesome|sweetalert|select2|chart\.|ace\.|codemirror|monaco|lz-string|jszip|yaml|dexie|localforage|onnx|wasm/i;
  const COMMON_TOKENS_STOP = new Set([
    "console.log", "console.warn", "console.error", "document.querySelector",
    "document.querySelectorAll", "document.getElementById", "document.createElement",
    "window.addEventListener", "window.removeEventListener", "Object.keys",
    "Object.values", "Object.entries", "Object.assign", "Object.freeze",
    "Array.isArray", "Array.from", "JSON.parse", "JSON.stringify",
    "Promise.resolve", "Promise.reject", "Promise.all", "Math.max", "Math.min",
    "Number.isFinite", "String.prototype", "SillyTavern.getContext",
  ]);

  function loadJsonPref(key, fallback) {
    const shortKey = String(key || "").replace(/^freesia-turbo-01-/, "");
    if (settingsStore) {
      const extVal = settingsStore.get(shortKey);
      if (extVal && typeof extVal === "object") return { ...fallback, ...extVal };
    }
    const legacyKey = String(key || "").replace(/^freesia-turbo-01-/, "st-load-timer-01-");
    for (const k of [key, legacyKey]) {
      try {
        const raw = WIN.localStorage?.getItem(k);
        if (raw) {
          const obj = JSON.parse(raw);
          if (obj && typeof obj === "object") return { ...fallback, ...obj };
        }
      } catch (_) {}
    }
    return { ...fallback };
  }

  function saveJsonPref(key, obj) {
    const shortKey = String(key || "").replace(/^freesia-turbo-01-/, "");
    if (settingsStore) {
      settingsStore.set(shortKey, obj);
    }
    try {
      WIN.localStorage?.setItem(key, JSON.stringify(obj));
    } catch (_) {}
    try { onStateChange?.(); } catch (_) {}
  }

  const initAvatarPref = loadJsonPref(STORAGE_KEY_AVATAR, { enabled: false, ttlSec: 300 });
  const initWiPref = loadJsonPref(STORAGE_KEY_WI, { enabled: false, ttlSec: 300 });
  const initVListPref = loadJsonPref(STORAGE_KEY_VLIST, { enabled: false, overscan: 6 });
  const initPresetPref = loadJsonPref(STORAGE_KEY_PRESET, { enabled: false });
  const initTabPref = loadJsonPref(STORAGE_KEY_TAB, { tab: "boost" });
  const initBbPref = loadJsonPref(STORAGE_KEY_BB_PREF, { enabled: false });
  const initShieldPref = loadJsonPref(STORAGE_KEY_SHIELD, { rules: [] });

  const FORENSIC_PREF = `${NS}-opt-deep-attribution`;
  const forensic = { deep: Boolean(loadJsonPref(FORENSIC_PREF, {enabled:false}).enabled), phase:null, observer:null, observerType:null, resourceObserver:null, hooks:[], unrestoredHooks:[], deepHookGen:0, deepHooksInstalled:false, deactivateDeepHooks:null, deepRestoreReport:{restoredCount:0,skippedThirdParty:[],totalRetiredUnrestored:0}, serial:0, longTaskConsume:null };
  const state = {
    running: false,
    mode: "once",
    minFloors: 0,

    activeTab: ["boost", "bench", "tools", "tle"].includes(initTabPref.tab) ? initTabPref.tab : "boost",
    minimized: false,
    posX: null,
    posY: null,
    pillX: null,
    pillY: null,

    // 可选备注（留空不加额外标签，直接按 #1 #2 编号）
    runNote: "",
    batchCapturedCount: 0,

    // 开关回合 (开+关) 状态机
    roundtripStage: null, // null | "await_open" | "await_close"
    roundtripOpenRec: null,
    roundtripOpenEnrichArgs: null,

    // 预设切换专项测速状态机（支持关优化 vs 开优化 A/B 对比）
    presetBench: null,
    lastStablePreset: null, // { name, promptCount, enabledCount, rawLiCount }
    presetLastClickAt: null,
    presetLastClickTarget: "",

    armedAt: null,
    armedTarget: "",
    measuring: false,
    statusText: "待机中 · 点击「测一次」自动收起，测完自动展开",
    statusTone: "idle",

    records: [],

    // 统一 fetch 调度器（避免缓存层与剖析层互相覆盖）
    fetchHooked: false,
    nativeFetch: null,
    fetchDispatcherFn: null,

    // 可选加速 1：人设头像请求内存缓存（微任务直出）
    avatarCacheEnabled: Boolean(initAvatarPref.enabled),
    avatarCacheTtlSec: Number(initAvatarPref.ttlSec) > 0 ? Number(initAvatarPref.ttlSec) : 300,
    avatarCacheEntry: null, // { text, status, statusText, cachedAt, expiresAt }
    avatarInFlight: null,
    avatarHitCount: 0,

    // 可选加速 2：世界书请求内存缓存（按书名缓存，微任务直出）
    wiCacheEnabled: Boolean(initWiPref.enabled),
    wiCacheTtlSec: Number(initWiPref.ttlSec) > 0 ? Number(initWiPref.ttlSec) : 300,
    wiCacheMap: new Map(), // key -> { name, text, byteLength, status, statusText, cachedAt, expiresAt }
    wiInFlightMap: new Map(), // key -> { promise, gen }
    wiCacheGen: 0,
    wiCacheTotalBytes: 0,
    wiHitCount: 0,
    blackholeReport: null,
    blackholeRadarVisible: false,
    bhResolveRemote: true,
    butlerPlan: null,
    butlerTreeError: "",
    butlerCanWrite: false,
    butlerOnlyTopLevel: true,
    butlerGroupDisabled: true,

    // 可选加速 3：聊天 DOM 虚拟化
    vListEnabled: Boolean(initVListPref.enabled),
    vListOverscan: Math.max(2, Math.min(20, Number(initVListPref.overscan) || 6)),
    vListAllowTtOverride: Boolean(initVListPref.allowTtOverride),

    // 可选加速 4：大预设提示词加速（Tokenizer 微任务缓存 + 列表渲染隔离 + 切换测速）
    presetBoostEnabled: Boolean(initPresetPref.enabled),
    tokCacheMap: new Map(), // key -> { reqBody, text, status, statusText, byteCost }
    tokCacheBytes: 0,
    tokCacheGen: 0,
    tokInFlightMap: new Map(),
    tokHitCount: 0,
    tokMissCount: 0,
    tokIdbHydrated: 0,

    // Active measurement trace buffers
    traceFetches: [],
    traceEvents: [],
    traceLongTasks: [],
    traceListenerRuns: [],
    currentListenerCtx: null,
    traceStyleOps: [],
    traceRootFlips: [],
    traceExtDomMap: new Map(),
    paintMutationObserver: null,

    // 归因引擎、监听注册追踪、A/B对比与全局监听体检状态
    regTrackerInstalled: false,
    regTrackerActive: false,
    regTrackerInstalledDuringBoot: false,
    regTrackerHistoryIncomplete: false,
    regTrackerIncompleteMethods: [],
    regTrackerTargetEs: null,
    regTrackerMethods: Object.create(null),
    regTrackerRestoreReport: { restored: [], skippedThirdParty: [] },
    regMetaByFn: new WeakMap(),
    shieldRules: Array.isArray(initShieldPref?.rules) ? initShieldPref.rules.slice(0, 40) : [],
    shieldRuleStatuses: Object.create(null),
    shieldActiveHooks: [],
    shieldLastRestoreReport: { restored: 0, relocated: 0, missingFromBucket: 0, skipped: 0 },
    shieldLiveScan: null,
    shieldShowProtectedCore: false,
    blackholeShowDisabled: false,
    shieldGuardSub: null,
    shieldGuardToken: null,
    shieldRetiredGuards: [],
    fnSourceCache: new WeakMap(),
    scriptSourceCache: new Map(), // pathname -> { pathname, extLabel, shortPath, text, normText }
    scriptScanPromise: null,
    diffIdA: "",
    diffIdB: "",
    auditResult: null,
    auditSearch: "",
    auditScanning: false,

    // 实验防护：流式崩溃黑匣子（防丢字 + 抓异常重启凶手）
    blackboxEnabled: Boolean(initBbPref.enabled),
    recoveredCrash: null,
    lastGenHealth: null,
    preCrashAudit: null,
    liveTleSnapshot: null,
    tleScanning: false,

    // Hook handles
    triggerAbort: null,
    chatChangedHandler: null,
    origEmit: null,
    origEmitAndWait: null,
    emitWrapper: null,
    emitAndWaitWrapper: null,
    emitHookTargetEs: null,
    emitHookActive: false,
    profilerRestoreReport: { restored: [], skippedThirdParty: [] },
    fetchHookActive: false,
    fetchRestoreSkipped: false,
    wrappedEventBuckets: [],
    longTaskObserver: null,
    activeObserver: null,
    settleTimer: null,
    maxWatchTimer: null,
    panelAbort: null,
    cleaned: false,
  };

  function log(...args) {
    console.log(`[Freesia Turbo ${VERSION}]`, ...args);
  }

  function esc(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtMs(ms) {
    if (ms === null || ms === undefined || !Number.isFinite(ms)) return "-";
    return `${ms.toFixed(1)} ms (${(ms / 1000).toFixed(2)}s)`;
  }

  function fmtShort(ms) {
    if (ms === null || ms === undefined || !Number.isFinite(ms)) return "-";
    if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
    return `${Math.round(ms)}ms`;
  }

  function fmtBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "-";
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${Math.round(bytes)} B`;
  }

  function nowTimeStr() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function shortUrl(rawUrl) {
    try {
      const u = new URL(String(rawUrl || ""), WIN.location.href);
      const path = u.pathname + (u.search ? u.search.slice(0, 40) : "");
      return u.origin === WIN.location.origin ? path : `${u.host}${path}`;
    } catch (_) {
      return String(rawUrl || "").slice(0, 80);
    }
  }

  function getUrlPathname(input) {
    try {
      const raw = typeof input === "string" ? input : input?.url || "";
      return new URL(raw, WIN.location.origin).pathname;
    } catch (_) {
      return "";
    }
  }

  function describeElement(el) {
    if (!el || el.nodeType !== 1) return "";
    const tag = String(el.tagName || "").toLowerCase();
    const id = el.id ? `#${el.id}` : "";
    const cls =
      typeof el.className === "string" && el.className.trim()
        ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".")
        : "";
    const txt = String(el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 18);
    return `${tag}${id}${cls}${txt ? ` "${txt}"` : ""}`;
  }

  function getCurrentNote() {
    return String(state.runNote || "").trim();
  }

  function getMemoryMB() {
    try {
      const mem = WIN.performance?.memory;
      if (mem && Number.isFinite(mem.usedJSHeapSize)) {
        return Number((mem.usedJSHeapSize / 1024 / 1024).toFixed(1));
      }
    } catch (_) {}
    return null;
  }

  function getSTContext() {
    try {
      if (WIN.SillyTavern && typeof WIN.SillyTavern.getContext === "function") {
        return WIN.SillyTavern.getContext();
      }
    } catch (err) {
      log("读取 SillyTavern 上下文失败", err);
    }
    return null;
  }

  function getExternalSurfaceInfo() {
    const ltSurface = WIN.__ltNativeSurface;
    const ltStatus = WIN.__ltNativeSurfaceStatus;
    const ltActive = Boolean(ltSurface && ltSurface.active);
    const ttManaged = managedChat(WIN);
    const ttApiPresent = Boolean(WIN.__TAURITAVERN__?.api?.chatSurface);
    const ttHost = Boolean(WIN.__TAURITAVERN__ || WIN.__TAURITAVERN_HOST__ || ttApiPresent);
    const ttBlocked = ttManaged || (ttApiPresent && !state.vListAllowTtOverride);
    return {
      active: ltActive || ttBlocked,
      ttHost,
      ttManaged,
      ttApiPresent,
      ttOverrideActive: Boolean(ttApiPresent && !ttManaged && state.vListAllowTtOverride),
      owner: ltActive ? "轻酒馆 (LightTavern native-surface)" : (ttManaged || ttApiPresent) ? "TauriTavern" : "",
      ltStatusEnabled: Boolean(ltStatus?.enabled),
      ltReason: String(ltStatus?.reason || ""),
    };
  }

  /* ══════════════════════════════════════════════════════════════════
     § 统一 Fetch 调度器：微任务直出缓存（头像 + 世界书）+ 剖析计时
     - 关键优化：构造轻量 Response 并直接覆写 .json() / .text() / .clone()，
       绕过 Blink ReadableStream 宏任务排队，彻底消除命中缓存后 res.json()
       仍排队 300ms+ 的问题，解析耗时降至 <1ms。
  ══════════════════════════════════════════════════════════════════ */

  function makeFastJsonResponse(entry, headerKey, cacheStatus = "HIT") {
    const res = new WIN.Response(null, {
      status: entry.status || 200,
      statusText: entry.statusText || "OK",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        [headerKey]: cacheStatus,
      },
    });

    Object.defineProperty(res, "json", {
      configurable: true,
      writable: true,
      value: () => {
        try {
          return Promise.resolve(JSON.parse(entry.text));
        } catch (err) {
          return Promise.reject(err);
        }
      },
    });

    Object.defineProperty(res, "text", {
      configurable: true,
      writable: true,
      value: () => Promise.resolve(entry.text),
    });

    Object.defineProperty(res, "blob", {
      configurable: true,
      writable: true,
      value: () => Promise.resolve(new WIN.Blob([entry.text], { type: "application/json; charset=utf-8" })),
    });

    Object.defineProperty(res, "arrayBuffer", {
      configurable: true,
      writable: true,
      value: () => Promise.resolve(new WIN.TextEncoder().encode(entry.text).buffer),
    });

    Object.defineProperty(res, "clone", {
      configurable: true,
      writable: true,
      value: () => makeFastJsonResponse(entry, headerKey, cacheStatus),
    });

    res.__stMemCacheHit = cacheStatus === "HIT";
    res.__stMemCacheHeader = headerKey;
    res.__stByteLength = entry.text.length;
    return res;
  }

  function extractWorldInfoKey(init) {
    const body = init?.body;
    if (typeof body !== "string" || !body.trim()) return null;
    try {
      const obj = JSON.parse(body);
      if (obj && typeof obj.name === "string" && obj.name.trim()) {
        return { key: `wi:${obj.name}`, name: obj.name };
      }
    } catch (_) {}
    return { key: `raw:${body.slice(0, 120)}`, name: body.slice(0, 40) };
  }

  const sharedUtf8Encoder = typeof WIN.TextEncoder === "function"
    ? new WIN.TextEncoder()
    : typeof globalThis.TextEncoder === "function"
      ? new globalThis.TextEncoder()
      : null;

  function utf8ByteLength(str) {
    const s = String(str || "");
    if (!s) return 0;
    if (sharedUtf8Encoder) {
      try {
        return sharedUtf8Encoder.encode(s).byteLength;
      } catch (_) {}
    }
    // 兜底 UTF-8 字节精确计数（无需额外编码分配）
    let bytes = 0;
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      if (code < 0x80) bytes += 1;
      else if (code < 0x800) bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff) {
        const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
        if (next >= 0xdc00 && next <= 0xdfff) {
          // 合法代理对编码为一个四字节 UTF-8 码点。
          bytes += 4;
          i += 1;
        } else {
          // TextEncoder 会将孤立高代理项替换为 U+FFFD（三字节）。
          bytes += 3;
        }
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        // 孤立低代理项同样按 U+FFFD 的三字节计算。
        bytes += 3;
      } else bytes += 3;
    }
    return bytes;
  }

  function recomputeWiCacheBytes() {
    let total = 0;
    for (const v of state.wiCacheMap.values()) {
      total += typeof v.byteLength === "number" ? v.byteLength : utf8ByteLength(v.text);
    }
    state.wiCacheTotalBytes = total;
    return total;
  }

  function deleteWiCacheKey(key) {
    const existing = state.wiCacheMap.get(key);
    if (!existing) return false;
    state.wiCacheMap.delete(key);
    const sz = typeof existing.byteLength === "number" ? existing.byteLength : utf8ByteLength(existing.text);
    state.wiCacheTotalBytes = Math.max(0, state.wiCacheTotalBytes - sz);
    return true;
  }

  function invalidateWorldInfoCache() {
    state.wiCacheGen += 1;
    state.wiCacheMap.clear();
    state.wiInFlightMap.clear();
    state.wiCacheTotalBytes = 0;
    updateWiCacheUi();
  }

  function pruneWorldInfoCache() {
    const now = Date.now();
    for (const [k, v] of state.wiCacheMap.entries()) {
      if (v.expiresAt <= now) {
        deleteWiCacheKey(k);
      }
    }
    let totalBytes = recomputeWiCacheBytes();
    while (
      state.wiCacheMap.size > WI_CACHE_MAX_ENTRIES ||
      (totalBytes > WI_CACHE_MAX_BYTES && state.wiCacheMap.size > 0)
    ) {
      const oldestKey = state.wiCacheMap.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestVal = state.wiCacheMap.get(oldestKey);
      deleteWiCacheKey(oldestKey);
      if (oldestVal) {
        totalBytes = state.wiCacheTotalBytes;
      }
    }
  }

  function shouldKeepFetchHook() {
    return Boolean(
      state.running ||
      state.avatarCacheEnabled ||
      state.wiCacheEnabled ||
      state.presetBoostEnabled ||
      uiBoost?.isRecentChatsCacheActive?.() ||
      frontendBoosts?.needsFetchHook?.()
    );
  }

  function makeTokenizerCacheKey(input, init) {
    const rawBody = init?.body;
    if (typeof rawBody !== "string" || !rawBody) return null;
    if (rawBody.length > 512 * 1024) return null;
    let urlPart = "";
    try {
      const rawUrl = typeof input === "string" ? input : input?.url || "";
      const u = new URL(rawUrl, WIN.location.origin);
      urlPart = `${u.pathname}${u.search}`;
    } catch (_) {
      urlPart = getUrlPathname(input);
    }
    const h = fnv1aHashHex(rawBody);
    const head = rawBody.slice(0, 48);
    const tail = rawBody.length > 48 ? rawBody.slice(-48) : "";
    return {
      key: `${urlPart}|${rawBody.length}|${h}|${head}|${tail}`,
      rawBody,
    };
  }

  const TOK_IDB_NAME = "freesia-turbo-tok-cache-v1";
  const TOK_IDB_STORE = "entries";
  const TOK_IDB_MAX_ENTRIES = 800;
  const TOK_IDB_MAX_ENTRY_BYTES = 65536;
  let tokIdbDbPromise = null;

  function openTokenizerIdb() {
    if (tokIdbDbPromise) return tokIdbDbPromise;
    const idb = WIN.indexedDB;
    if (!idb || typeof idb.open !== "function") return null;
    tokIdbDbPromise = new Promise((resolve) => {
      try {
        const req = idb.open(TOK_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          try {
            const db = req.result;
            if (!db.objectStoreNames.contains(TOK_IDB_STORE)) {
              db.createObjectStore(TOK_IDB_STORE, { keyPath: "key" });
            }
          } catch (_) {}
        };
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return tokIdbDbPromise;
  }

  async function hydrateTokenizerCacheFromIdb() {
    if (state.cleaned || !state.presetBoostEnabled) return 0;
    const db = await openTokenizerIdb();
    if (!db || state.cleaned || !state.presetBoostEnabled) return 0;
    const generation = state.tokCacheGen;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(TOK_IDB_STORE, "readonly");
        const store = tx.objectStore(TOK_IDB_STORE);
        const req = store.getAll(undefined, TOK_IDB_MAX_ENTRIES);
        req.onsuccess = () => {
          if (state.cleaned || !state.presetBoostEnabled || generation !== state.tokCacheGen) {
            resolve(0);
            return;
          }
          const rows = Array.isArray(req.result) ? req.result : [];
          rows.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
          let added = 0;
          for (const row of rows) {
            if (!row || typeof row.key !== "string" || typeof row.reqBody !== "string" || typeof row.text !== "string") continue;
            if (state.tokCacheMap.has(row.key)) continue;
            const byteCost = row.reqBody.length + row.text.length;
            state.tokCacheMap.set(row.key, {
              reqBody: row.reqBody,
              text: row.text,
              status: Number(row.status) || 200,
              statusText: String(row.statusText || "OK"),
              byteCost,
            });
            state.tokCacheBytes += byteCost;
            added += 1;
          }
          if (added > 0) {
            pruneTokenizerCache();
            state.tokIdbHydrated += added;
            schedulePresetCacheUi();
          }
          resolve(added);
        };
        req.onerror = () => resolve(0);
      } catch (_) {
        resolve(0);
      }
    });
  }

  function persistTokenizerEntryToIdb(key, entry) {
    if (state.cleaned || !state.presetBoostEnabled || !entry || entry.byteCost > TOK_IDB_MAX_ENTRY_BYTES) return;
    const p = openTokenizerIdb();
    if (!p) return;
    p.then((db) => {
      if (!db || state.cleaned || !state.presetBoostEnabled) return;
      try {
        const tx = db.transaction(TOK_IDB_STORE, "readwrite");
        const store = tx.objectStore(TOK_IDB_STORE);
        store.put({
          key,
          reqBody: entry.reqBody,
          text: entry.text,
          status: entry.status,
          statusText: entry.statusText,
          updatedAt: Date.now(),
        });
      } catch (_) {}
    }).catch(() => {});
  }

  async function clearTokenizerIdb() {
    const p = openTokenizerIdb();
    if (!p) return;
    const db = await p;
    if (!db) return;
    try {
      const tx = db.transaction(TOK_IDB_STORE, "readwrite");
      tx.objectStore(TOK_IDB_STORE).clear();
    } catch (_) {}
  }

  function pruneTokenizerCache() {
    while (
      state.tokCacheMap.size > TOK_CACHE_MAX_ENTRIES ||
      (state.tokCacheBytes > TOK_CACHE_MAX_BYTES && state.tokCacheMap.size > 1)
    ) {
      const oldestKey = state.tokCacheMap.keys().next().value;
      const oldestVal = state.tokCacheMap.get(oldestKey);
      state.tokCacheMap.delete(oldestKey);
      if (oldestVal) state.tokCacheBytes = Math.max(0, state.tokCacheBytes - oldestVal.byteCost);
    }
  }

  function syncFetchDispatcher() {
    if (shouldKeepFetchHook()) {
      installFetchDispatcher();
    } else {
      uninstallFetchDispatcher();
    }
  }

  function installFetchDispatcher() {
    if (state.fetchHooked) { state.fetchHookActive = true; return; }
    if (typeof WIN.fetch !== "function") return;

    const nativeFetch = WIN.fetch;
    state.nativeFetch = nativeFetch;

    state.fetchHookActive = true;
    state.fetchRestoreSkipped = false;
    const dispatcher = function (input, init) {
      if (state.cleaned || !state.fetchHookActive) {
        return nativeFetch.apply(this, arguments);
      }
      const pathname = getUrlPathname(input);
      const method = String(init?.method || input?.method || "GET").toUpperCase();
      const urlShort = shortUrl(typeof input === "string" ? input : input?.url || "");

      // 1. 剖析记录准备（仅在测速激活且已捕获起点时记录）
      const tracing = isTracingActive();
      let traceEntry = null;
      if (tracing) {
        const ownerListener = state.currentListenerCtx;
        if (ownerListener && !ownerListener.triggeredUrls.includes(urlShort)) {
          ownerListener.triggeredUrls.push(urlShort);
        }
        traceEntry = {
          url: urlShort,
          urlRaw: typeof input === "string" ? input : input?.url || "",
          stack: state.traceFetches.length < 3000 ? evidenceStack() : [],
          listenerId: ownerListener?.runId || null,
          reads: [], pending: true,
          method,
          startAt: WIN.performance.now(),
          responseAt: null,
          endAt: null,
          parseMs: 0,
          status: null,
          contentLength: 0,
          failed: false,
          cacheHit: false,
          cacheLabel: "",
          ownerGuess: ownerListener ? ownerListener.guess : "",
        };
        state.traceFetches.push(traceEntry);
      }

      // 2. 决定执行路径（头像缓存 / 世界书缓存 / 原生网络请求）
      let resPromise = null;

      // 2A. 头像缓存处理
      if (state.avatarCacheEnabled && method === "POST") {
        if (pathname === "/api/avatars/upload" || pathname === "/api/avatars/delete") {
          state.avatarCacheEntry = null;
          updateAvatarCacheUi();
        } else if (pathname === "/api/avatars/get") {
          const now = Date.now();
          if (state.avatarCacheEntry && state.avatarCacheEntry.expiresAt > now) {
            state.avatarHitCount += 1;
            updateAvatarCacheUi();
            resPromise = Promise.resolve(
              makeFastJsonResponse(state.avatarCacheEntry, "X-ST-Avatar-Cache", "HIT")
            );
          } else {
            if (!state.avatarInFlight) {
              state.avatarInFlight = nativeFetch
                .apply(this, arguments)
                .then(async (res) => {
                  if (res && res.ok) {
                    const text = await res.text();
                    const ttlMs = Math.max(5, Number(state.avatarCacheTtlSec) || 300) * 1000;
                    state.avatarCacheEntry = {
                      text,
                      status: res.status,
                      statusText: res.statusText,
                      cachedAt: Date.now(),
                      expiresAt: Date.now() + ttlMs,
                    };
                    updateAvatarCacheUi();
                    return makeFastJsonResponse(
                      state.avatarCacheEntry,
                      "X-ST-Avatar-Cache",
                      "MISS-STORED"
                    );
                  }
                  return res;
                })
                .finally(() => {
                  state.avatarInFlight = null;
                });
            }
            resPromise = state.avatarInFlight.then((res) => (res ? res.clone() : res));
          }
        }
      }

      // 2B. 世界书缓存处理（含代际失效防竞态 + UTF-8 真实字节统计）
      if (!resPromise && pathname.startsWith("/api/worldinfo/")) {
        if (pathname !== "/api/worldinfo/get" && pathname !== "/api/worldinfo/list") {
          // 无论缓存是否正在读写，编辑/删除/导入/重命名等写操作立即推进代际并失效旧在途请求
          invalidateWorldInfoCache();
        } else if (state.wiCacheEnabled && method === "POST" && pathname === "/api/worldinfo/get") {
          const wiInfo = extractWorldInfoKey(init);
          if (wiInfo) {
            const now = Date.now();
            const existing = state.wiCacheMap.get(wiInfo.key);
            if (existing && existing.expiresAt > now) {
              // 刷新 LRU 顺序
              state.wiCacheMap.delete(wiInfo.key);
              state.wiCacheMap.set(wiInfo.key, existing);
              state.wiHitCount += 1;
              updateWiCacheUi();
              resPromise = Promise.resolve(
                makeFastJsonResponse(existing, "X-ST-WI-Cache", "HIT")
              );
            } else {
              if (existing) deleteWiCacheKey(wiInfo.key);
              const reqGen = state.wiCacheGen;
              const existingFlight = state.wiInFlightMap.get(wiInfo.key);
              let inFlightRec = existingFlight && existingFlight.gen === reqGen ? existingFlight : null;
              if (!inFlightRec) {
                const flightObj = { gen: reqGen, promise: null };
                flightObj.promise = nativeFetch
                  .apply(this, arguments)
                  .then(async (res) => {
                    if (res && res.ok) {
                      const text = await res.text();
                      const byteLength = utf8ByteLength(text);
                      const nowDone = Date.now();
                      const ttlMs = Math.max(5, Number(state.wiCacheTtlSec) || 300) * 1000;
                      const entry = {
                        name: wiInfo.name,
                        text,
                        byteLength,
                        status: res.status,
                        statusText: res.statusText,
                        cachedAt: nowDone,
                        expiresAt: nowDone + ttlMs,
                      };
                      // 仅当缓存代际仍未变化、开关仍开启、未销毁且单本未超 16 MiB 时写入缓存
                      const canStore = Boolean(
                        !state.cleaned &&
                        state.wiCacheEnabled &&
                        state.wiCacheGen === reqGen &&
                        byteLength <= WI_CACHE_MAX_BYTES
                      );
                      if (canStore) {
                        if (state.wiCacheMap.has(wiInfo.key)) deleteWiCacheKey(wiInfo.key);
                        state.wiCacheMap.set(wiInfo.key, entry);
                        state.wiCacheTotalBytes += byteLength;
                        pruneWorldInfoCache();
                        updateWiCacheUi();
                        return makeFastJsonResponse(entry, "X-ST-WI-Cache", "MISS-STORED");
                      }
                      return makeFastJsonResponse(
                        entry,
                        "X-ST-WI-Cache",
                        byteLength > WI_CACHE_MAX_BYTES ? "BYPASS-OVERSIZE" : "BYPASS-STALE"
                      );
                    }
                    return res;
                  })
                  .finally(() => {
                    // 仅清理属于本次请求的 in-flight 记录，防止旧请求误删新请求的并发记录
                    if (state.wiInFlightMap.get(wiInfo.key) === flightObj) {
                      state.wiInFlightMap.delete(wiInfo.key);
                    }
                  });
                state.wiInFlightMap.set(wiInfo.key, flightObj);
                inFlightRec = flightObj;
              }
              resPromise = inFlightRec.promise.then((res) => (res ? res.clone() : res));
            }
          }
        }
      }

      // 2C. 分词器 Token 计数缓存（纯函数级确定性结果，微任务直出）
      if (
        !resPromise &&
        state.presetBoostEnabled &&
        method === "POST" &&
        /^\/api\/tokenizers\/[^/]+\/(?:count|encode)$/i.test(pathname)
      ) {
        const tokInfo = makeTokenizerCacheKey(input, init);
        if (tokInfo) {
          const existing = state.tokCacheMap.get(tokInfo.key);
          if (existing && existing.reqBody === tokInfo.rawBody) {
            state.tokCacheMap.delete(tokInfo.key);
            state.tokCacheMap.set(tokInfo.key, existing);
            state.tokHitCount += 1;
            presetEngine.noteTokRequest(true);
            schedulePresetCacheUi();
            resPromise = Promise.resolve(
              makeFastJsonResponse(existing, "X-ST-Tokenizer-Cache", "HIT")
            );
          } else {
            state.tokMissCount += 1;
            presetEngine.noteTokRequest(false);
            const flightKey = tokInfo.key + "\u0000" + tokInfo.rawBody;
            const generation = state.tokCacheGen;
            let inFlight = state.tokInFlightMap.get(flightKey);
            if (!inFlight) {
              inFlight = nativeFetch
                .apply(this, arguments)
                .then(async (res) => {
                  if (res && res.ok) {
                    const text = await res.text();
                    const byteCost = tokInfo.rawBody.length + text.length;
                    const entry = {
                      reqBody: tokInfo.rawBody,
                      text,
                      status: res.status,
                      statusText: res.statusText,
                      byteCost,
                    };
                    if (state.cleaned || !state.presetBoostEnabled || generation !== state.tokCacheGen) return makeFastJsonResponse(entry, "X-ST-Tokenizer-Cache", "BYPASS-STALE");
                    const prev = state.tokCacheMap.get(tokInfo.key);
                    if (prev) state.tokCacheBytes = Math.max(0, state.tokCacheBytes - prev.byteCost);
                    state.tokCacheMap.set(tokInfo.key, entry);
                    state.tokCacheBytes += byteCost;
                    pruneTokenizerCache();
                    persistTokenizerEntryToIdb(tokInfo.key, entry);
                    schedulePresetCacheUi();
                    return makeFastJsonResponse(entry, "X-ST-Tokenizer-Cache", "MISS-STORED");
                  }
                  return res;
                })
                .finally(() => {
                  if (state.tokInFlightMap.get(flightKey) === inFlight) state.tokInFlightMap.delete(flightKey);
                });
              state.tokInFlightMap.set(flightKey, inFlight);
            }
            resPromise = inFlight.then((res) => (res ? res.clone() : res));
          }
        }
      }

      // 2D. 最近聊天 /api/chats/recent 微任务直出缓存与空闲预热（界面与切聊加速）
      if (!resPromise && uiBoost) {
        try {
          resPromise = uiBoost.handleFetch({
            pathname,
            method,
            input,
            init,
            nativeFetch: (...fArgs) => nativeFetch.apply(WIN, fArgs),
            makeFastJsonResponse,
          });
        } catch (_) {}
      }

      // 2D-2. 设置保存串行队列与背景/文件夹并发预取（前端网络辅助）
      if (method === "POST" && pathname === "/api/settings/save") {
        presetEngine.noteSettingsSaveCall();
      }
      if (!resPromise && frontendBoosts) {
        try {
          resPromise = frontendBoosts.handleFetch({
            pathname,
            method,
            input,
            init,
            nativeFetch: (...fArgs) => nativeFetch.apply(WIN, fArgs),
          });
        } catch (_) {}
      }

      // 2E. 默认原生请求
      if (!resPromise) {
        resPromise = nativeFetch.apply(this, arguments);
      }

      if (!traceEntry) {
        return resPromise;
      }

      // 3. 剖析耗时统计（包含微任务解析耗时）
      return resPromise.then(
        (res) => {
          traceEntry.pending = false;
          traceEntry.responseAt = WIN.performance.now();
          traceEntry.endAt = traceEntry.responseAt;
          traceEntry.status = res?.status ?? null;

          if (res?.__stMemCacheHit) {
            traceEntry.cacheHit = true;
            traceEntry.cacheLabel =
              res.__stMemCacheHeader === "X-ST-WI-Cache"
                ? "世界书内存直出"
                : res.__stMemCacheHeader === "X-ST-Tokenizer-Cache"
                  ? "Token计数直出"
                  : res.__stMemCacheHeader === "X-ST-RecentChats-Cache"
                    ? "最近聊天内存直出"
                    : "头像内存直出";
          }

          if (Number.isFinite(res?.__stByteLength) && res.__stByteLength > 0) {
            traceEntry.contentLength = res.__stByteLength;
          } else {
            try {
              const cl = Number(res?.headers?.get("content-length") || 0);
              if (Number.isFinite(cl) && cl > 0) traceEntry.contentLength = cl;
            } catch (_) {}
          }

          if (res && isTracingActive()) {
            try {
              if (typeof res.json === "function") {
                const origJson = res.json.bind(res);
                res.json = function () {
                  const tP0 = WIN.performance.now();
                  const read = {type:"json",startAt:tP0,endAt:null,stack:evidenceStack()};
                  traceEntry.reads.push(read);
                  return origJson().then((data) => {
                    const tP1 = WIN.performance.now();
                    read.endAt = tP1;
                    traceEntry.parseMs += tP1 - tP0;
                    traceEntry.endAt = tP1;
                    return data;
                  });
                };
              }
              if (typeof res.text === "function") {
                const origText = res.text.bind(res);
                res.text = function () {
                  const tP0 = WIN.performance.now();
                  const read = {type:"text",startAt:tP0,endAt:null,stack:evidenceStack()};
                  traceEntry.reads.push(read);
                  return origText().then((txt) => {
                    const tP1 = WIN.performance.now();
                    traceEntry.parseMs += tP1 - tP0;
                    read.endAt = tP1;
                    traceEntry.endAt = tP1;
                    if (!traceEntry.contentLength && typeof txt === "string") {
                      traceEntry.contentLength = txt.length;
                    }
                    return txt;
                  });
                };
              }
            } catch (_) {}
          }
          return res;
        },
        (err) => {
          traceEntry.pending = false;
          traceEntry.failed = true;
          traceEntry.endAt = WIN.performance.now();
          throw err;
        }
      );
    };

    state.fetchDispatcherFn = dispatcher;
    state.fetchHooked = true;
    WIN.fetch = dispatcher;
  }

  function uninstallFetchDispatcher() {
    state.fetchHookActive = false;
    if (!state.fetchHooked) return;
    if (WIN.fetch === state.fetchDispatcherFn && state.nativeFetch) {
      WIN.fetch = state.nativeFetch;
      state.fetchHooked = false;
      state.nativeFetch = null;
      state.fetchDispatcherFn = null;
      state.fetchRestoreSkipped = false;
    } else {
      state.fetchRestoreSkipped = true;
    }
  }

  /* ── 头像缓存控制 ── */

  function setAvatarCacheEnabled(enabled) {
    state.avatarCacheEnabled = Boolean(enabled);
    saveJsonPref(STORAGE_KEY_AVATAR, {
      enabled: state.avatarCacheEnabled,
      ttlSec: state.avatarCacheTtlSec,
    });
    if (!state.avatarCacheEnabled) {
      state.avatarCacheEntry = null;
      state.avatarInFlight = null;
    }
    syncFetchDispatcher();
    updateAvatarCacheUi();
    updateMinPill();
    updateTabBadges();
  }

  function clearAvatarCacheEntry() {
    state.avatarCacheEntry = null;
    state.avatarInFlight = null;
    updateAvatarCacheUi();
  }

  function updateAvatarCacheUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "boost")) return;
    const root = panel?.__tiRoot;
    if (!root) return;

    const chk = root.querySelector(".lt-avatar-chk");
    const badge = root.querySelector(".lt-avatar-badge");
    const status = root.querySelector(".lt-avatar-status");
    const ttlSelect = root.querySelector(".lt-avatar-ttl");

    if (chk) chk.checked = state.avatarCacheEnabled;
    if (ttlSelect) ttlSelect.value = String(state.avatarCacheTtlSec);

    if (badge) {
      badge.textContent = state.avatarCacheEnabled ? "已开启" : "未开启";
      badge.classList.toggle("on", state.avatarCacheEnabled);
    }

    if (status) {
      if (!state.avatarCacheEnabled) {
        status.textContent = "关闭状态（不干预原生 /api/avatars/get 请求）";
      } else if (state.avatarCacheEntry && state.avatarCacheEntry.expiresAt > Date.now()) {
        const leftSec = Math.max(1, Math.round((state.avatarCacheEntry.expiresAt - Date.now()) / 1000));
        status.textContent = `微任务直出就绪（剩余 ${leftSec}s）· 累计命中 ${state.avatarHitCount} 次`;
      } else {
        status.textContent = `待预热（下次加载人设自动存入）· 累计命中 ${state.avatarHitCount} 次`;
      }
    }
  }

  /* ── 世界书缓存控制 ── */

  function setWiCacheEnabled(enabled) {
    state.wiCacheEnabled = Boolean(enabled);
    saveJsonPref(STORAGE_KEY_WI, {
      enabled: state.wiCacheEnabled,
      ttlSec: state.wiCacheTtlSec,
    });
    if (!state.wiCacheEnabled) {
      invalidateWorldInfoCache();
    }
    syncFetchDispatcher();
    updateWiCacheUi();
    updateMinPill();
    updateTabBadges();
  }

  function clearWiCacheEntries() {
    invalidateWorldInfoCache();
  }

  function updateWiCacheUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "boost")) return;
    const root = panel?.__tiRoot;
    if (!root) return;

    const chk = root.querySelector(".lt-wi-chk");
    const badge = root.querySelector(".lt-wi-badge");
    const status = root.querySelector(".lt-wi-status");
    const ttlSelect = root.querySelector(".lt-wi-ttl");

    if (chk) chk.checked = state.wiCacheEnabled;
    if (ttlSelect) ttlSelect.value = String(state.wiCacheTtlSec);

    if (badge) {
      badge.textContent = state.wiCacheEnabled ? "已开启" : "未开启";
      badge.classList.toggle("on", state.wiCacheEnabled);
    }

    if (status) {
      pruneWorldInfoCache();
      if (!state.wiCacheEnabled) {
        status.textContent = "关闭状态（不干预原生 /api/worldinfo/get 请求）";
      } else if (state.wiCacheMap.size > 0) {
        const totalBytes = recomputeWiCacheBytes();
        status.textContent = `已缓存 ${state.wiCacheMap.size} 本世界书（${fmtBytes(totalBytes)} UTF-8）· 累计命中 ${state.wiHitCount} 次`;
      } else {
        status.textContent = `待预热（下次加载世界书自动存入）· 累计命中 ${state.wiHitCount} 次`;
      }
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     § 实验加速 3：聊天 DOM 虚拟化引擎（参考 TauriTavern 有界投影架构）
  ══════════════════════════════════════════════════════════════════ */

  const vEngine = {
    active: false,
    applying: false,
    chatEl: null,
    gaps: new Map(), // "start:end" -> { start, end, el }

    items: [],
    itemByEl: new WeakMap(),
    offsets: [],
    offsetsDirty: true,
    avgHeight: 220,
    avgCalibrated: false,

    // 吸收 native-surface 精华：记录容器宽度、Flex rowGap 与原 overflowAnchor / scrollBehavior 状态
    contentWidth: 0,
    rowGap: 0,
    defaultMesMarginY: null,
    metricsDirty: true,
    ignoreNextScrollTop: null,
    ignoreScrollUntil: 0,
    wheelProgress: null,
    pausedReason: "",
    nativeTail: null,
    earlyCroppedAt: 0,
    pendingBulkCrop: false,
    pendingBulkTimer: null,
    oldOverflowAnchor: "",
    oldOverflowAnchorPriority: "",
    oldScrollBehavior: "",
    oldScrollBehaviorPriority: "",
    oldScrollSnapType: "",
    oldScrollSnapTypePriority: "",

    winStart: 0,
    winEnd: -1,
    lastVisStart: -1,
    lastVisEnd: -1,
    lastLayoutSig: "",

    rafId: null,
    syncTimer: null,
    scrollAbort: null,
    mutationObserver: null,
    resizeObserver: null,
    stEventHandler: null,
    stChatId: null,
  };

  const blackholeRadar = createBlackholeRadar({ regexShield });
  const scriptButler = createScriptButler({ win: WIN, blackholeRadar });
  const scriptRemover = createScriptRemover({ win: WIN, getContext: getSTContext });
  const idleHeatProbe = createIdleHeatProbe({
    win: WIN,
    context: getSTContext,
    getGuardPrefs: () => chatMediaGuard?.prefs || null,
  });
  let idleHeatDurationSec = 10;
  let idleHeatLiveProgress = null;
  let envBenchIncludeSwitch = true;
  let envBenchIncludePanel = true;
  const envBenchmark = createEnvBenchmark({
    win: WIN,
    context: getSTContext,
    idleHeatProbe,
    getGuardPrefs: () => chatMediaGuard?.prefs || null,
    getTurboSummary: () => getEnabledBoostSummary(),
    getTurboVList: () => virtualizerStatus(),
  });

  const analyzers = createInternalAnalyzers({
    win: WIN,
    doc: DOC,
    evidenceUrl: (v) => evidenceUrl(v),
    evidenceStack: () => evidenceStack(),
    evidenceTarget: (n) => evidenceTarget(n),
    isVirtualizerApplying: () => Boolean(vEngine.applying),
  });
  const vProf = analyzers.vProf;
  const scriptInspector = createScriptSourceInspector({
    win: WIN,
    getNativeFetch: () => state.nativeFetch || WIN.fetch.bind(WIN),
  });
  if (uiBoost && typeof uiBoost.setForcedLayoutReader === "function") {
    uiBoost.setForcedLayoutReader(() => analyzers.getCurrentForcedLayoutMs());
  }
  if (uiBoost && typeof uiBoost.setVirtualizerActiveReader === "function") {
    uiBoost.setVirtualizerActiveReader(() => Boolean(vEngine.active));
  }

  function createSpacerEl(kind = "gap") {
    const div = DOC.createElement("div");
    div.setAttribute("data-lt-vspacer", kind);
    div.setAttribute("aria-hidden", "true");
    div.style.cssText = [
      "display:block",
      "width:100%",
      "height:0px",
      "min-height:0",
      "margin:0",
      "padding:0",
      "border:0",
      "pointer-events:none",
      "visibility:hidden",
      "flex:0 0 auto",
      "box-sizing:border-box",
      "contain:strict",
    ].join(";");
    return div;
  }

  function clearAllSpacers(chatEl) {
    for (const gap of vEngine.gaps.values()) {
      gap.el.remove();
    }
    vEngine.gaps.clear();
    if (chatEl && chatEl.isConnected) {
      const stray = chatEl.querySelectorAll(":scope > [data-lt-vspacer]");
      for (let i = 0; i < stray.length; i++) stray[i].remove();
    }
  }

  function isMesElement(node) {
    return (
      node &&
      node.nodeType === 1 &&
      node.classList &&
      node.classList.contains("mes") &&
      !node.hasAttribute("data-lt-vspacer")
    );
  }

  function parseMesId(el, fallback) {
    const raw = el?.getAttribute?.("mesid");
    if (raw !== null && raw !== undefined && raw !== "") {
      const n = Number(raw);
      if (Number.isFinite(n)) return n;
    }
    return fallback;
  }

  function syncContainerMetrics(chatEl, observedWidth = null) {
    if (observedWidth === null && !vEngine.metricsDirty && vEngine.contentWidth > 0) {
      return false;
    }
    const profOn = vProf.isActive();
    const tProf0 = profOn ? WIN.performance.now() : 0;
    let res = false;
    try {
      if (!chatEl || !chatEl.isConnected) return false;
      let nextWidth =
        Number.isFinite(observedWidth) && observedWidth > 0
          ? observedWidth
          : chatEl.clientWidth || 0;
      let nextGap = vEngine.rowGap;
      if (vEngine.contentWidth === 0 || vEngine.metricsDirty) {
        const cs = WIN.getComputedStyle(chatEl);
        nextGap = parseFloat(cs.rowGap) || 0;
        vEngine.defaultMesMarginY = null;
      }
      if (vEngine.defaultMesMarginY === null) {
        const sampleMes = chatEl.querySelector?.(":scope > .mes:not([data-lt-vspacer])");
        if (sampleMes) {
          const mcs = WIN.getComputedStyle(sampleMes);
          vEngine.defaultMesMarginY = (parseFloat(mcs.marginTop) || 0) + (parseFloat(mcs.marginBottom) || 0);
        }
      }
      vEngine.metricsDirty = false;

      if (vEngine.contentWidth === 0) {
        vEngine.contentWidth = nextWidth;
        vEngine.rowGap = nextGap;
        return false;
      }

      const widthChanged = nextWidth > 0 && Math.abs(nextWidth - vEngine.contentWidth) > 1;
      const gapChanged = Math.abs(nextGap - vEngine.rowGap) > 0.5;
      if (widthChanged || gapChanged) {
        vEngine.contentWidth = nextWidth;
        vEngine.rowGap = nextGap;
        vEngine.defaultMesMarginY = null;
        for (let i = 0; i < vEngine.items.length; i++) {
          vEngine.items[i].measured = false;
        }
        vEngine.offsetsDirty = true;
        vEngine.lastLayoutSig = "";
        res = true;
        return true;
      }
      return false;
    } finally {
      if (profOn) vProf.recordStage("syncContainerMetrics", tProf0, WIN.performance.now(), res ? "changed" : "same");
    }
  }

  function measureOuterHeight(el) {
    const profOn = vProf.isActive();
    const tProf0 = profOn ? WIN.performance.now() : 0;
    let wasHidden = false;
    try {
      if (!el || !el.isConnected) return null;
      if (el.style?.display === "none") {
        wasHidden = true;
        return 0;
      }
      const hasInlineMargin = Boolean(el.style?.marginTop || el.style?.marginBottom);
      const rect = el.getBoundingClientRect();
      if (!rect || rect.height <= 0) {
        const cs = WIN.getComputedStyle(el);
        if (cs.display === "none") {
          wasHidden = true;
          return 0;
        }
        return null;
      }
      let marginY = vEngine.defaultMesMarginY;
      if (marginY === null || hasInlineMargin) {
        const cs = WIN.getComputedStyle(el);
        if (cs.display === "none") {
          wasHidden = true;
          return 0;
        }
        marginY = (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
        if (!hasInlineMargin && vEngine.defaultMesMarginY === null) {
          vEngine.defaultMesMarginY = marginY;
        }
      }
      return Math.max(24, rect.height + marginY) + vEngine.rowGap;
    } finally {
      if (profOn) vProf.recordHeightMeasure(tProf0, WIN.performance.now(), wasHidden, false);
    }
  }

  function rebuildOffsets() {
    const profOn = vProf.isActive();
    const tProf0 = profOn ? WIN.performance.now() : 0;
    const n = vEngine.items.length;
    const offsets = new Array(n + 1);
    let measuredSum = 0;
    let measuredCnt = 0;
    for (let i = 0; i < n; i++) {
      const it = vEngine.items[i];
      if (it.measured && it.height > 0) {
        measuredSum += it.height;
        measuredCnt += 1;
      }
    }
    // 先校准估算高度，再用同一份估算生成所有偏移和占位，避免一轮内两套坐标。
    if (measuredCnt > 0 && (!vEngine.avgCalibrated || measuredCnt <= 8)) {
      vEngine.avgHeight = Math.max(60, Math.min(1200, measuredSum / measuredCnt));
      if (measuredCnt >= 6) vEngine.avgCalibrated = true;
    }
    let acc = 0;
    for (let i = 0; i < n; i++) {
      offsets[i] = acc;
      const it = vEngine.items[i];
      it.index = i;
      acc += it.measured ? it.height : vEngine.avgHeight;
    }
    offsets[n] = acc;
    vEngine.offsets = offsets;
    vEngine.offsetsDirty = false;
    if (profOn) vProf.recordStage("rebuildOffsets", tProf0, WIN.performance.now(), `${n} items`);
  }

  function findIndexByOffset(y) {
    const offsets = vEngine.offsets;
    const n = vEngine.items.length;
    if (n === 0) return 0;
    if (y <= 0) return 0;
    if (y >= offsets[n]) return n - 1;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (offsets[mid] <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  // A jump may cover thousands of unprinted messages. Keep only their IDs
  // and estimated heights until an actual window needs ST's native renderer.
  function materializeItem(item) {
    if (item.el) return item.el;
    const {chat, render} = item.deferred;
    const message = chat[item.mesid];
    if (!message || getSTContext()?.chat !== chat) return null;
    let row;
    try { row = render(message,{messageId:item.mesid}); }
    catch (e) {
      console.warn("[Freesia Turbo] 酒馆无法渲染历史楼层",item.mesid,e);
      return null;
    }
    const el = row?.[0] ?? row;
    if (!isMesElement(el) || parseMesId(el,-1) !== item.mesid) return null;
    item.el = el;
    item.deferred = null;
    vEngine.itemByEl.set(el,item);
    return el;
  }

  function prepareJump(box, chat, id, host) {
    if (vEngine.chatEl !== box || vEngine.applying || !box.isConnected) return null;
    ingestCurrentDomMessages();
    const items = vEngine.items;
    if (!items.length) return null;
    const begin = items[0].mesid;
    const loaded = id < begin;
    if (loaded) {
      if (typeof host.updateMessageElement !== "function" || begin > chat.length) return null;
      const deferred = {chat,render:host.updateMessageElement};
      const prefix = Array.from({length:begin-id},(_,i)=>({
        el:null, deferred, mesid:id+i, height:vEngine.avgHeight, measured:false, orderHint:i
      }));
      if (!materializeItem(prefix[0])) return null;
      vEngine.items = prefix.concat(items);
      vEngine.offsetsDirty = true;
      if (id === 0) box.querySelector(":scope > #show_more_messages")?.remove();
    }
    const index = vEngine.items.findIndex(item=>item.mesid === id);
    if (index < 0) return null;
    const target = vEngine.items[index];
    if (!materializeItem(target)) return null;
    vEngine.wheelProgress = vEngine.nativeTail = null;
    vEngine.pendingBulkCrop = false;
    if (vEngine.pendingBulkTimer !== null) WIN.clearTimeout(vEngine.pendingBulkTimer);
    if (vEngine.rafId !== null) WIN.cancelAnimationFrame(vEngine.rafId);
    vEngine.pendingBulkTimer = vEngine.rafId = null;
    vEngine.ignoreNextScrollTop = null;
    applyWindow(true,{jumpIndex:index});
    return {el:target.el,loaded};
  }

  function collectPinnedIndices(chatEl) {
    const profOn = vProf.isActive();
    const tProf0 = profOn ? WIN.performance.now() : 0;
    const pinned = new Set();
    const n = vEngine.items.length;
    if (n === 0) return pinned;

    // 1. 始终固定末楼（保障流式输出更新与 :last-child 美化样式）
    pinned.add(n - 1);

    const activeEl = DOC.activeElement;
    const hasActiveInChat = Boolean(activeEl && chatEl.contains(activeEl));

    let sel = null;
    try {
      const s = WIN.getSelection?.();
      if (s && !s.isCollapsed && s.rangeCount > 0) sel = s;
    } catch (_) {}

    let selAnchorIdx = -1;
    let selFocusIdx = -1;

    for (let i = 0; i < n; i++) {
      const el = vEngine.items[i].el;
      if (!el?.isConnected) continue;

      // 2. 保护正在编辑或内部聚焦的楼层
      if ((hasActiveInChat && el.contains(activeEl)) || el.querySelector(".edit_textarea")) {
        pinned.add(i);
      }

      // 3. 保护用户正在划词选中的楼层（防止边划词边滚屏时选区丢失）
      if (sel) {
        if (selAnchorIdx === -1 && sel.anchorNode && el.contains(sel.anchorNode)) {
          selAnchorIdx = i;
          pinned.add(i);
        }
        if (selFocusIdx === -1 && sel.focusNode && el.contains(sel.focusNode)) {
          selFocusIdx = i;
          pinned.add(i);
        }
      }
    }

    // 跨楼层拖选时（12 楼以内），一并固定中间楼层保证连续复制完整
    if (selAnchorIdx !== -1 && selFocusIdx !== -1 && selAnchorIdx !== selFocusIdx) {
      const lo = Math.min(selAnchorIdx, selFocusIdx);
      const hi = Math.max(selAnchorIdx, selFocusIdx);
      if (hi - lo <= 12) {
        for (let i = lo; i <= hi; i++) pinned.add(i);
      }
    }

    if (profOn) vProf.recordStage("collectPinnedIndices", tProf0, WIN.performance.now(), `pinned=${pinned.size}`);
    return pinned;
  }

  function getBaseTopOffset(chatEl) {
    const showMore = chatEl.querySelector(":scope > #show_more_messages");
    if (!showMore) return 0;
    const r = showMore.getBoundingClientRect();
    return r && r.height > 0 ? Math.max(0, r.height) + vEngine.rowGap : 0;
  }

  // 当前 DOM 中的占位可能仍使用上一轮估算，不能直接用物理 scrollTop
  // 在新 offsets 中二分。先将真实视口映射到已挂载消息/实际占位所代表的楼层。
  function projectChatViewport(chatEl, chatRect, viewHeight) {
    const viewTop = chatRect.top + (chatEl.clientTop || 0);
    const viewBottom = viewTop + viewHeight;
    const offsets = vEngine.offsets;
    let first = null;
    let last = null;
    for (const node of chatEl.children) {
      const item = isMesElement(node) ? vEngine.itemByEl.get(node) : null;
      const gap = item ? null : vEngine.gaps.get(node.getAttribute?.("data-lt-vspacer"));
      // 外部加载更多或删除楼层后，旧占位的数字索引可能已经移动。
      const gapStart = gap?.firstItem?.index;
      const gapEnd = gap?.lastItem?.index + 1;
      const validGap = gap && gapStart < gapEnd
        && vEngine.items[gapStart] === gap.firstItem
        && vEngine.items[gapEnd - 1] === gap.lastItem;
      if (!item && !validGap) continue;
      const rect = node.getBoundingClientRect();
      if (rect.height <= 0 || rect.bottom <= viewTop) continue;
      const project = (y) => {
        if (item) return { index: item.index, topRel: rect.top - chatRect.top, fraction: null,
          progress: item.index + Math.max(0, Math.min(0.999999, (y - rect.top) / rect.height)) };
        const span = offsets[gapEnd] - offsets[gapStart];
        const ratio = Math.max(0, Math.min(1, (y - rect.top) / rect.height));
        const modelY = offsets[gapStart] + ratio * span;
        const index = Math.max(gapStart, Math.min(gapEnd - 1, findIndexByOffset(modelY)));
        const itemHeight = offsets[index + 1] - offsets[index];
        // 在占位内部选中真实要显示的楼层；挂载后保留该楼的相对阅读位置，
        // 而不是把远处固定挂载的末楼当作锚点拖回去。
        const fraction = itemHeight > 0 ? Math.max(0, Math.min(0.999999, (modelY - offsets[index]) / itemHeight)) : 0;
        return { index, topRel: rect.top - chatRect.top,
          fraction: y >= rect.top ? fraction : null, progress: index + fraction };
      };
      if (!first) {
        first = project(viewTop);
        // 位于视口之外的固定楼层绝不能成为视觉锚点。
        first.visible = rect.top < viewBottom;
      }
      last = project(viewBottom);
      if (rect.bottom >= viewBottom) break;
    }
    return first ? { first, last } : null;
  }

  // 输入可能被宿主、滚动吸附或占位边界卡住，根本不产生 scroll 事件；
  // 捕获滚轮意图并合并到原有 rAF，即使实际 scrollTop 未变也检查推进。
  function recordVListWheel(event) {
    if (event.ctrlKey || Math.abs(event.deltaX || 0) >= Math.abs(event.deltaY || 0)) return;
    const direction = Math.sign(event.deltaY);
    if (!direction) return;
    const chatEl = vEngine.chatEl;
    // 忽略激活在独立可滚动的消息内控件上的滚轮，避免将其当作聊天卡住。
    for (let node = event.target; node && node !== chatEl; node = node.parentElement) {
      if (node.nodeType !== 1) continue;
      if (node.tagName === "TEXTAREA" || node.tagName === "SELECT" || node.isContentEditable) return;
      if (node.clientHeight > 0 && node.scrollHeight > node.clientHeight + 1) {
        const overflow = WIN.getComputedStyle(node).overflowY;
        if (/^(auto|scroll|overlay)$/.test(overflow) && (direction > 0
          ? node.scrollTop + node.clientHeight < node.scrollHeight - 1 : node.scrollTop > 1)) return;
      }
    }
    const now = WIN.performance.now();
    let wheel = vEngine.wheelProgress;
    if (!wheel || wheel.direction !== direction || now - wheel.at > 2500) {
      wheel = vEngine.wheelProgress = { direction, at: now, pending: 0, best: null, bestPixel: null, stalled: 0, frames: 0 };
    }
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? (chatEl?.clientHeight || 800) : 1;
    wheel.pending += Math.abs(event.deltaY) * scale;
    wheel.at = now;
    scheduleVirtualize(false);
  }

  function checkVListWheelProgress(projection, chatRect, viewHeight, scrollTop, atBottom) {
    const wheel = vEngine.wheelProgress;
    if (!wheel || !wheel.pending) return false;
    const distance = wheel.pending;
    wheel.pending = 0;
    // 物理滚动条到头不一定是最后一楼已经抵达（浏览器可能钳制了占位高度）。
    // 只有固定末楼确实位于可达区域，才把向下输入视作正常到达结束。
    let realBottom = false;
    if (atBottom && wheel.direction > 0) {
      const last = vEngine.items[vEngine.items.length - 1]?.el;
      if (last?.parentElement === vEngine.chatEl) {
        const r = last.getBoundingClientRect();
        realBottom = r.height <= 0 || r.bottom <= chatRect.top + (vEngine.chatEl.clientTop || 0) + viewHeight + 36;
      }
    }
    if (WIN.performance.now() - wheel.at > 2500 || (wheel.direction > 0 ? realBottom : scrollTop <= 1)) {
      wheel.best = null; wheel.bestPixel = null; wheel.stalled = 0; wheel.frames = 0;
      return false;
    }
    const pixel = wheel.direction * scrollTop;
    const position = projection?.first.visible ? wheel.direction * projection.first.progress : null;
    const progress = position !== null
      ? wheel.best === null || position > wheel.best + 0.000001
      : wheel.bestPixel === null || pixel > wheel.bestPixel + 0.5;
    if (wheel.bestPixel === null || pixel > wheel.bestPixel) wheel.bestPixel = pixel;
    if (progress) {
      if (position !== null) wheel.best = position;
      wheel.stalled = 0; wheel.frames = 0;
      return false;
    }
    wheel.stalled += Math.min(distance, viewHeight * 2);
    wheel.frames += 1;
    if (wheel.frames < 4 || wheel.stalled < Math.max(900, viewHeight * 1.5)) return false;
    vEngine.pausedReason = "检测到同向滚动反复无法推进 · 已恢复原生聊天滚动";
    const floor = projection?.first.visible ? vEngine.items[projection.first.index]?.mesid ?? null : null;
    log(`聊天滚动保护退出虚拟化：楼层 ${floor ?? "未定位"}，恢复全部楼层`, {
      scrollTop: Math.round(scrollTop), scrollHeight: vEngine.chatEl.scrollHeight,
      viewport: viewHeight, nativeTail: Boolean(vEngine.nativeTail), managed: vEngine.items.length,
      wheelFrames: wheel.frames, requestedPx: Math.round(wheel.stalled),
    });
    stopVirtualizer();
    return true;
  }

  function ingestCurrentDomMessages(...args) {
    if (!forensic.phase || !isTracingActive()) return ingestCurrentDomMessagesImpl(...args);
    const t = WIN.performance.now();
    try { return ingestCurrentDomMessagesImpl(...args); } finally { try { evidenceOperation("timer.virtualizer.ingestCurrentDomMessages",t,vEngine.chatEl); } catch (_) {} }
  }
  function ingestCurrentDomMessagesImpl() {
    const profOn = vProf.isActive();
    const tProf0 = profOn ? WIN.performance.now() : 0;
    let addedCount = 0;
    try {
      const chatEl = vEngine.chatEl;
      if (!chatEl) return;

      let added = false, detachedById;
      const children = chatEl.children;
      for (let i = 0; i < children.length; i++) {
        const el = children[i];
        if (!isMesElement(el)) continue;
        let item = vEngine.itemByEl.get(el);
        const mid = parseMesId(el, vEngine.items.length + i);
        if (!item) {
          // Native history loads may cover an existing virtual gap. Replace
          // the offscreen entry instead of keeping two copies of the same ID.
          detachedById ??= new Map(vEngine.items.filter(it=>!it.el?.isConnected).map(it=>[it.mesid,it]));
          const old = detachedById.get(mid);
          if (old) {
            detachedById.delete(mid);
            if (old.el) vEngine.itemByEl.delete(old.el);
            old.el = el;
            old.deferred = null;
            old.measured = false;
            vEngine.itemByEl.set(el,old);
            added = true;
            continue;
          }
          item = {
            el,
            mesid: mid,
            height: vEngine.avgHeight,
            measured: false,
            orderHint: i,
          };
          vEngine.itemByEl.set(el, item);
          vEngine.items.push(item);
          added = true;
          addedCount += 1;
        } else if (item.mesid !== mid) {
          item.mesid = mid;
          added = true;
        }
      }

      if (added) {
        vEngine.items.sort((a, b) => a.mesid - b.mesid || a.orderHint - b.orderHint);
        vEngine.offsetsDirty = true;
      }
    } finally {
      if (profOn) vProf.recordStage("ingestCurrentDomMessages", tProf0, WIN.performance.now(), `+${addedCount}/${vEngine.items.length}`);
    }
  }

  function measureMountedItems(...args) {
    if (!forensic.phase || !isTracingActive()) return measureMountedItemsImpl(...args);
    const t = WIN.performance.now();
    try { return measureMountedItemsImpl(...args); } finally { try { evidenceOperation("timer.virtualizer.measureMountedItems",t,vEngine.chatEl); } catch (_) {} }
  }
  function measureMountedItemsImpl(onlyUnmeasured = false) {
    const profOn = vProf.isActive();
    const tProf0 = profOn ? WIN.performance.now() : 0;
    let changedCount = 0;
    let checkedCount = 0;
    try {
      let changed = false;
      for (let i = 0; i < vEngine.items.length; i++) {
        const it = vEngine.items[i];
        if (!it.el?.isConnected) continue;
        if (onlyUnmeasured && it.measured) continue;
        checkedCount += 1;
        const h = measureOuterHeight(it.el);
        if (h !== null && (!it.measured || Math.abs(h - it.height) > 1.5)) {
          it.height = h;
          it.measured = true;
          changed = true;
          changedCount += 1;
        }
      }
      if (changed) vEngine.offsetsDirty = true;
      return changed;
    } finally {
      if (profOn && checkedCount > 0) {
        vProf.recordStage("measureMountedItems", tProf0, WIN.performance.now(), `checked=${checkedCount}/changed=${changedCount}`);
      }
    }
  }

  function computeGapHeight(startIdx, endIdx) {
    const raw = vEngine.offsets[endIdx] - vEngine.offsets[startIdx] - vEngine.rowGap;
    return Math.max(0, Math.round(raw));
  }

  function setChatScrollTopInstant(chatEl, nextTop) {
    if (!chatEl) return;
    if (typeof chatEl.scrollTo === "function") {
      try {
        chatEl.scrollTo({ top: nextTop, behavior: "instant" });
        return;
      } catch (_) {}
    }
    chatEl.scrollTop = nextTop;
  }

  function applyWindow(...args) {
    if (!forensic.phase || !isTracingActive()) return applyWindowImpl(...args);
    const t = WIN.performance.now();
    try { return applyWindowImpl(...args); } finally { try { evidenceOperation("timer.virtualizer.applyWindow",t,vEngine.chatEl); } catch (_) {} }
  }
  function applyWindowImpl(force = false, opts = null) {
    if (!vEngine.active || vEngine.applying) return;
    if (getExternalSurfaceInfo().active) {
      stopVirtualizer();
      updateVListUi();
      return;
    }
    const chatEl = vEngine.chatEl;
    if (!chatEl || !chatEl.isConnected) return;

    // 清除此前 MutationObserver 排队的冗余延迟定时器，避免同批次楼层被连续二次 applyWindow
    if (vEngine.syncTimer !== null) {
      WIN.clearTimeout(vEngine.syncTimer);
      vEngine.syncTimer = null;
    }

    const profOn = vProf.isActive();
    const tApply0 = profOn ? WIN.performance.now() : 0;

    const metricsChanged = syncContainerMetrics(chatEl);
    ingestCurrentDomMessages();
    const n = vEngine.items.length;
    if (n === 0) {
      vEngine.winStart = 0;
      vEngine.winEnd = -1;
      vEngine.lastLayoutSig = "";
      updateVListUi();
      if (profOn) vProf.recordStage("applyWindow", tApply0, WIN.performance.now(), "empty");
      return;
    }

    const overscan = Math.max(2, Math.min(20, state.vListOverscan || 6));
    const minVirtualThreshold = overscan * 2 + 6;

    if (n > minVirtualThreshold && !vEngine.items[n - 1].measured) {
      // 初次进大聊前仅抽测最末 3 楼（必然保留在视口底部）以校准真实 avgHeight，
      // 其余新挂楼层交给 ResizeObserver 在本帧布局后异步回填，避免同帧强排！
      const sampleFrom = Math.max(0, n - 3);
      for (let i = sampleFrom; i < n; i++) {
        const it = vEngine.items[i];
        if (!it.el?.isConnected || it.measured) continue;
        const h = measureOuterHeight(it.el);
        if (h !== null && h > 0) {
          it.height = h;
          it.measured = true;
          vEngine.offsetsDirty = true;
        }
      }
    }
    if (vEngine.offsetsDirty) rebuildOffsets();

    const chatRect = chatEl.getBoundingClientRect();
    const viewHeight = chatEl.clientHeight || chatRect.height || WIN.innerHeight;
    const scrollTop = chatEl.scrollTop;
    const preferBottom = Boolean(opts && opts.preferBottom);
    const distFromBottom = preferBottom ? 0 : chatEl.scrollHeight - (scrollTop + viewHeight);
    const jumping = Number.isInteger(opts?.jumpIndex);
    const wasAtBottom = !jumping && (preferBottom || distFromBottom <= 36);

    let anchorItem = null;
    let anchorIdx = -1;
    let anchorTopRel = 0;
    let anchorFraction = null;
    const hadWheel = Boolean(vEngine.wheelProgress?.pending);
    const projection = (jumping || (wasAtBottom && !hadWheel && !vEngine.nativeTail)) ? null : projectChatViewport(chatEl, chatRect, viewHeight);
    if (checkVListWheelProgress(projection, chatRect, viewHeight, scrollTop, wasAtBottom)) return;

    // 进入聊天尾段后交给浏览器原生连续滚动。历史仍用一个或多个占位，
    // 但末段所有真实楼层同帧挂载；只要视口未离开末段就不再裁切、
    // 更新占位高度或写入 scrollTop（包括单条高度回填和宽度变化）。
    // 首次贴底进入长聊不主动扩大窗口，保留原来的冷/热加载性能。
    const tailCount = Math.max(48, Math.min(64, overscan * 8 + 8));
    const tailStart = Math.max(0, n - tailCount);
    const activeTail = vEngine.nativeTail;
    if (activeTail) {
      const start = activeTail.firstItem.index;
      const valid = vEngine.items[start] === activeTail.firstItem && n - start <= tailCount + overscan * 2
        && (wasAtBottom || (projection?.first.visible && projection.first.index >= start))
        && [...vEngine.gaps.values()].every(g => g.el.parentElement === chatEl);
      let continuous = valid;
      if (continuous) {
        let index = start;
        let node = activeTail.firstItem.el;
        while (node && index < n) {
          if (node.parentElement !== chatEl || node.hasAttribute?.("data-lt-vspacer")) { continuous = false; break; }
          if (isMesElement(node)) {
            if (node !== vEngine.items[index].el) { continuous = false; break; }
            index++;
          }
          node = node.nextSibling;
        }
        continuous = continuous && index === n;
      }
      if (continuous) {
        const countChanged = vEngine.winEnd !== n - 1;
        vEngine.winStart = start;
        vEngine.winEnd = n - 1;
        vEngine.lastVisStart = projection?.first.index ?? vEngine.lastVisStart;
        vEngine.lastVisEnd = projection?.last.index ?? n - 1;
        if (countChanged) updateVListUi();
        if (profOn) vProf.recordStage("applyWindow", tApply0, WIN.performance.now(), "native-tail-stable");
        return;
      }
      vEngine.nativeTail = null;
    }
    const approachTail = Boolean(projection?.first.visible && projection.first.index >= tailStart + Math.min(overscan, 4)
      && (!wasAtBottom || hadWheel || activeTail));
    const reachedBottom = Boolean(wasAtBottom && !force && vEngine.lastLayoutSig
      && (hadWheel || vEngine.winEnd < n - 1));
    const enterNativeTail = n > tailCount + overscan && (approachTail || reachedBottom);
    if (projection?.first.visible) {
      anchorIdx = projection.first.index;
      anchorItem = vEngine.items[anchorIdx];
      anchorTopRel = projection.first.topRel;
      anchorFraction = projection.first.fraction;
    }

    const wantedSet = collectPinnedIndices(chatEl);
    let winStart = 0;
    let winEnd = n - 1;

    if (jumping && n > minVirtualThreshold) {
      winStart = Math.max(0,Math.min(opts.jumpIndex-overscan,n-overscan-Math.ceil(viewHeight / 44)));
      winEnd = Math.min(n-1,opts.jumpIndex+overscan+Math.ceil(viewHeight / 44));
      vEngine.lastVisStart = vEngine.lastVisEnd = opts.jumpIndex;
    } else if (n > minVirtualThreshold) {
      if (wasAtBottom) {
        const totalEstH = vEngine.offsets[n] || n * vEngine.avgHeight;
        const visStart = findIndexByOffset(Math.max(0, totalEstH - viewHeight));
        const innerMargin = Math.max(1, Math.floor(overscan / 3));
        const canReuseWindow =
          !force &&
          !metricsChanged &&
          vEngine.winEnd === n - 1 &&
          vEngine.winStart >= 0 &&
          (vEngine.winStart === 0 || visStart >= vEngine.winStart + innerMargin);
        if (canReuseWindow) {
          winStart = vEngine.winStart;
        } else {
          winStart = Math.max(0, visStart - overscan);
        }
        winEnd = n - 1;
        vEngine.lastVisStart = visStart;
        vEngine.lastVisEnd = n - 1;
      } else {
        const baseTop = projection ? 0 : getBaseTopOffset(chatEl);
        const relTop = Math.max(0, scrollTop - baseTop);
        const relBottom = relTop + viewHeight;

        const visStart = projection?.first.index ?? findIndexByOffset(relTop);
        const visEnd = projection?.last.index ?? findIndexByOffset(relBottom);
        const innerMargin = Math.max(1, Math.floor(overscan / 3));

        const canReuseWindow =
          !force &&
          !metricsChanged &&
          vEngine.winEnd >= vEngine.winStart &&
          vEngine.winStart >= 0 &&
          vEngine.winEnd < n &&
          (vEngine.winStart === 0 || visStart >= vEngine.winStart + innerMargin) &&
          (vEngine.winEnd === n - 1 || visEnd <= vEngine.winEnd - innerMargin);

        if (canReuseWindow) {
          winStart = vEngine.winStart;
          winEnd = vEngine.winEnd;
        } else {
          const scrollingDown = vEngine.lastVisEnd >= 0 && visEnd > vEngine.lastVisEnd;
          const scrollingUp = vEngine.lastVisStart >= 0 && visStart < vEngine.lastVisStart;
          const leadExtra = Math.max(3, Math.ceil(overscan * 0.75));
          const leadBefore = scrollingUp ? overscan + leadExtra : overscan;
          const leadAfter = scrollingDown ? overscan + leadExtra : overscan;
          winStart = Math.max(0, visStart - leadBefore);
          winEnd = Math.min(n - 1, visEnd + leadAfter);
        }
        vEngine.lastVisStart = visStart;
        vEngine.lastVisEnd = visEnd;
      }
    }

    if (enterNativeTail) {
      winStart = tailStart;
      winEnd = n - 1;
    }

    // 合并「视口+缓冲窗口」与「固定保护集合（末楼/编辑中/聚焦/划词选区）」
    for (let i = winStart; i <= winEnd; i++) wantedSet.add(i);
    const wantedIndices = Array.from(wantedSet).sort((a, b) => a - b);

    // 在卸载前记录真实高度，保留高度缓存，但不再把近似外边距或
    // 占位的声明高度当作滚动补偿真值。DOM 写入后仅用实际可见锚点校正。
    let outgoingMeasured = false;
    // 初次批量切入不扫描1800楼的真实布局，只在已裁切的小窗口换窗时补测。
    if (vEngine.lastLayoutSig && chatEl.children.length <= Math.max(64, overscan * 8 + 16)) {
      for (const node of chatEl.children) {
        const item = isMesElement(node) ? vEngine.itemByEl.get(node) : null;
        if (!item || wantedSet.has(item.index)) continue;
        const height = measureOuterHeight(node);
        if (height !== null && (!item.measured || Math.abs(height - item.height) > 1.5)) {
          item.height = height;
          item.measured = true;
          outgoingMeasured = true;
        }
      }
    }
    if (outgoingMeasured) rebuildOffsets();

    // 预计算多段间隙占位（兼容任意位置的固定楼层与末楼锚点）
    const gapSpecs = [];
    let gapCursor = 0;
    for (let i = 0; i < wantedIndices.length; i++) {
      const idx = wantedIndices[i];
      if (gapCursor < idx) {
        const h = computeGapHeight(gapCursor, idx);
        if (h > 0) {
          gapSpecs.push({ key: `${gapCursor}:${idx}`, start: gapCursor, end: idx, height: h });
        }
      }
      gapCursor = idx + 1;
    }

    const layoutSig =
      wantedIndices.join(",") +
      "|" +
      gapSpecs.map((g) => `${g.key}=${Math.round(g.height / 8)}`).join(",");

    if (!force && !metricsChanged && layoutSig === vEngine.lastLayoutSig) {
      if (enterNativeTail) vEngine.nativeTail = { firstItem: vEngine.items[tailStart] };
      updateVListUi();
      if (profOn) {
        const tEndSkip = WIN.performance.now();
        vProf.recordWindowUpdate({
          startAt: tApply0,
          durationMs: tEndSkip - tApply0,
          force,
          metricsChanged,
          totalItems: n,
          winStart,
          winEnd,
          pinnedCount: wantedSet.size,
          mountedCount: 0,
          detachedCount: 0,
          skipped: true,
        });
        vProf.recordStage("applyWindow", tApply0, tEndSkip, "skipped-same-sig");
      }
      return;
    }

    let detMesCount = 0;
    let detSpCount = 0;
    let mntMesCount = 0;
    let mntSpCount = 0;
    let keptCount = 0;
    let spacerMutated = false;

    vEngine.applying = true;
    try {
      const desiredNodes = [];
      const desiredSet = new Set();
      const usedGapKeys = new Set();

      let gapPtr = 0;
      for (let i = 0; i < wantedIndices.length; i++) {
        const idx = wantedIndices[i];
        while (gapPtr < gapSpecs.length && gapSpecs[gapPtr].end <= idx) {
          const spec = gapSpecs[gapPtr++];
          let gap = vEngine.gaps.get(spec.key);
          if (!gap) {
            gap = { start: spec.start, end: spec.end, el: createSpacerEl(spec.key), lastHeight: spec.height };
            gap.el.style.height = `${spec.height}px`;
            vEngine.gaps.set(spec.key, gap);
            spacerMutated = true;
            if (profOn) vProf.recordSpacerOp("create");
          } else {
            const prevH = Number.isFinite(gap.lastHeight) ? gap.lastHeight : (parseFloat(gap.el.style.height) || 0);
            if (Math.abs(spec.height - prevH) >= 4) {
              gap.el.style.height = `${spec.height}px`;
              gap.lastHeight = spec.height;
              spacerMutated = true;
              if (profOn) vProf.recordSpacerOp("update");
            }
          }
          gap.firstItem = vEngine.items[spec.start];
          gap.lastItem = vEngine.items[spec.end - 1];
          usedGapKeys.add(spec.key);
          desiredNodes.push(gap.el);
          desiredSet.add(gap.el);
        }
        const el = materializeItem(vEngine.items[idx]);
        if (!el) continue;
        desiredNodes.push(el);
        desiredSet.add(el);
      }

      // 清理不再使用的间隙占位符
      for (const [key, gap] of vEngine.gaps.entries()) {
        if (!usedGapKeys.has(key)) {
          gap.el.remove();
          vEngine.gaps.delete(key);
          spacerMutated = true;
          if (profOn) vProf.recordSpacerOp("remove");
        }
      }

      // 1. 仅卸载不在目标集合中的 .mes 与无用 spacer（不销毁节点，保留在内存中）
      const tDet0 = profOn ? WIN.performance.now() : 0;
      const toRemove = [];
      for (let i = 0; i < chatEl.children.length; i++) {
        const child = chatEl.children[i];
        if (desiredSet.has(child)) continue;
        if (isMesElement(child) || child.hasAttribute("data-lt-vspacer")) {
          toRemove.push(child);
        }
      }
      for (let i = 0; i < toRemove.length; i++) {
        const node = toRemove[i];
        const isMes = isMesElement(node);
        if (vEngine.resizeObserver && isMes) {
          try { vEngine.resizeObserver.unobserve(node); } catch (_) {}
        }
        node.remove();
        if (isMes) detMesCount += 1;
        else detSpCount += 1;
      }
      if (profOn) vProf.recordDetach(tDet0, WIN.performance.now(), detMesCount, detSpCount);

      // 2. 差量挂载：已就位的可见节点完全不动（零闪烁/不打断选区与卡片）
      const tMnt0 = profOn ? WIN.performance.now() : 0;
      const showMoreEl = chatEl.querySelector(":scope > #show_more_messages");
      let cursor = showMoreEl ? showMoreEl.nextSibling : chatEl.firstChild;

      for (let i = 0; i < desiredNodes.length; i++) {
        const node = desiredNodes[i];
        while (
          cursor &&
          cursor !== node &&
          !desiredSet.has(cursor) &&
          !(cursor.nodeType === 1 && (isMesElement(cursor) || cursor.hasAttribute("data-lt-vspacer")))
        ) {
          cursor = cursor.nextSibling;
        }

        const isMes = isMesElement(node);
        if (cursor === node) {
          cursor = node.nextSibling;
          keptCount += 1;
        } else {
          chatEl.insertBefore(node, cursor);
          if (isMes) mntMesCount += 1;
          else mntSpCount += 1;
        }

        if (vEngine.resizeObserver && isMes) {
          try { vEngine.resizeObserver.observe(node); } catch (_) {}
        }
      }
      if (profOn) vProf.recordMount(tMnt0, WIN.performance.now(), mntMesCount, mntSpCount, keptCount);

      vEngine.winStart = winStart;
      vEngine.winEnd = winEnd;
      if (enterNativeTail) vEngine.nativeTail = { firstItem: vEngine.items[tailStart] };

      // 更新最新布局签名（不再在 DOM 写入后同帧同步强制重排测量，真实高度交由 ResizeObserver 在布局结束后异步回填）
      vEngine.lastLayoutSig = layoutSig;

      // 3. 精确滚动锚定补偿（彻底脱离 profOn 开关，只要 DOM 或占位高度变动就执行）
      const domOrHeightMutated = Boolean(
        spacerMutated || detMesCount > 0 || detSpCount > 0 || mntMesCount > 0 || mntSpCount > 0
      );
      if (domOrHeightMutated) {
        const tScr0 = profOn ? WIN.performance.now() : 0;
        let scrMode = "none";
        let scrDelta = 0;
        if (wasAtBottom) {
          const targetTop = Math.max(0, chatEl.scrollHeight - chatEl.clientHeight);
          scrDelta = targetTop - chatEl.scrollTop;
          if (Math.abs(scrDelta) > 0.5) {
            vEngine.ignoreNextScrollTop = targetTop;
            vEngine.ignoreScrollUntil = WIN.performance.now() + 260;
            setChatScrollTopInstant(chatEl, targetTop);
          }
          scrMode = "bottom";
        } else if (anchorItem && anchorItem.el.isConnected) {
          const newRect = anchorItem.el.getBoundingClientRect();
          const newTopRel = newRect.top - chatRect.top;
          const delta = newRect.height <= 0 ? 0 : anchorFraction === null
            ? newTopRel - anchorTopRel
            : newTopRel + newRect.height * anchorFraction - (chatEl.clientTop || 0);
          if (Math.abs(delta) > 0.5) {
            const nextTop = Math.max(0, chatEl.scrollTop + delta);
            vEngine.ignoreNextScrollTop = nextTop;
            vEngine.ignoreScrollUntil = WIN.performance.now() + 260;
            setChatScrollTopInstant(chatEl, nextTop);
            scrDelta = delta;
            scrMode = "anchor";
          }
        }
        if (profOn) vProf.recordScrollRestore(tScr0, WIN.performance.now(), scrMode, scrDelta);
      }
    } finally {
      // 同步清空自身 DOM 抽离/插回产生的 MutationObserver 记录
      if (vEngine.mutationObserver) {
        try { vEngine.mutationObserver.takeRecords(); } catch (_) {}
      }
      vEngine.applying = false;
    }

    if (profOn) {
      const tApplyEnd = WIN.performance.now();
      vProf.recordWindowUpdate({
        startAt: tApply0,
        durationMs: tApplyEnd - tApply0,
        force,
        metricsChanged,
        totalItems: n,
        winStart,
        winEnd,
        pinnedCount: wantedSet.size,
        mountedCount: mntMesCount,
        detachedCount: detMesCount,
        skipped: false,
      });
      vProf.recordStage("applyWindow", tApply0, tApplyEnd, `[${winStart}..${winEnd}] +${mntMesCount}/-${detMesCount}`);
    }

    updateVListUi();
  }

  function scheduleVirtualize(force = false) {
    if (!vEngine.active) return;
    const profOn = vProf.isActive();
    if (vEngine.rafId !== null) {
      if (!force) {
        if (profOn) vProf.recordSchedule(true);
        return;
      }
      WIN.cancelAnimationFrame(vEngine.rafId);
      vEngine.rafId = null;
    }
    if (profOn) vProf.recordSchedule(false);
    const tSched0 = profOn ? WIN.performance.now() : 0;
    vEngine.rafId = WIN.requestAnimationFrame(() => {
      vEngine.rafId = null;
      if (profOn && vProf.isActive()) vProf.recordScheduleRafFire(WIN.performance.now() - tSched0);
      applyWindow(force);
    });
  }

  function restoreAllVirtualizedMessages(...args) {
    if (!forensic.phase || !isTracingActive()) return restoreAllVirtualizedMessagesImpl(...args);
    const t = WIN.performance.now();
    const profOn = vProf.isActive();
    try { return restoreAllVirtualizedMessagesImpl(...args); } finally {
      try { evidenceOperation("timer.virtualizer.restoreAllVirtualizedMessages",t,vEngine.chatEl); } catch (_) {}
      if (profOn) vProf.recordStage("restoreAllVirtualizedMessages", t, WIN.performance.now(), "");
    }
  }
  function restoreAllVirtualizedMessagesImpl() {
    const chatEl = vEngine.chatEl || DOC.getElementById("chat");
    vEngine.applying = true;
    try {
      if (chatEl && chatEl.isConnected && vEngine.items.length > 0) {
        const chatRect = chatEl.getBoundingClientRect();
        const distFromBottom = chatEl.scrollHeight - (chatEl.scrollTop + chatEl.clientHeight);
        const wasAtBottom = distFromBottom <= 36;
        if (vEngine.offsetsDirty) rebuildOffsets();
        const projection = wasAtBottom ? null : projectChatViewport(chatEl, chatRect, chatEl.clientHeight);
        const anchor = projection?.first.visible ? projection.first : null;
        const anchorItem = anchor ? vEngine.items[anchor.index] : null;
        // 先记录当前楼层，再移除占位；否则 scrollTop 已被浏览器压缩到错误位置。
        clearAllSpacers(chatEl);

        vEngine.items.sort((a, b) => a.mesid - b.mesid || a.orderHint - b.orderHint);
        const showMoreEl = chatEl.querySelector(":scope > #show_more_messages");
        let cursor = showMoreEl ? showMoreEl.nextSibling : chatEl.firstChild;
        for (let i = 0; i < vEngine.items.length; i++) {
          const el = materializeItem(vEngine.items[i]);
          if (!el) continue;
          if (cursor === el) {
            cursor = el.nextSibling;
          } else {
            chatEl.insertBefore(el, cursor);
          }
        }

        if (wasAtBottom) {
          chatEl.scrollTop = Math.max(0, chatEl.scrollHeight - chatEl.clientHeight);
        } else if (anchorItem && anchorItem.el.isConnected) {
          const newRect = anchorItem.el.getBoundingClientRect();
          const newTopRel = newRect.top - chatRect.top;
          if (newRect.height > 0) {
            chatEl.scrollTop += anchor.fraction === null ? newTopRel - anchor.topRel
              : newTopRel + newRect.height * anchor.fraction - (chatEl.clientTop || 0);
          }
        }
      } else {
        clearAllSpacers(chatEl);
      }
    } finally {
      if (vEngine.mutationObserver) {
        try { vEngine.mutationObserver.takeRecords(); } catch (_) {}
      }
      vEngine.applying = false;
    }

    vEngine.nativeTail = null;
    vEngine.items = [];
    vEngine.itemByEl = new WeakMap();
    vEngine.offsets = [];
    vEngine.offsetsDirty = true;
    vEngine.avgCalibrated = false;
    vEngine.winStart = 0;
    vEngine.winEnd = -1;
    vEngine.lastVisStart = -1;
    vEngine.lastVisEnd = -1;
    vEngine.defaultMesMarginY = null;
    vEngine.ignoreNextScrollTop = null;
    vEngine.ignoreScrollUntil = 0;
    vEngine.earlyCroppedAt = 0;
    vEngine.pendingBulkCrop = false;
    if (vEngine.pendingBulkTimer !== null) {
      WIN.clearTimeout(vEngine.pendingBulkTimer);
      vEngine.pendingBulkTimer = null;
    }
    vEngine.lastLayoutSig = "";
    try { uiBoost?.clearSharedChatStyles?.(); } catch (_) {}
  }

  function resetVEngineForNewChat(...args) {
    if (!forensic.phase || !isTracingActive()) return resetVEngineForNewChatImpl(...args);
    const t = WIN.performance.now();
    const profOn = vProf.isActive();
    try { return resetVEngineForNewChatImpl(...args); } finally {
      try { evidenceOperation("timer.virtualizer.resetVEngineForNewChat",t,vEngine.chatEl); } catch (_) {}
      if (profOn) vProf.recordStage("resetVEngineForNewChat", t, WIN.performance.now(), "");
    }
  }
  function resetVEngineForNewChatImpl() {
    const chatEl = vEngine.chatEl || DOC.getElementById("chat");
    vEngine.applying = true;
    try {
      clearAllSpacers(chatEl);
    } finally {
      if (vEngine.mutationObserver) {
        try { vEngine.mutationObserver.takeRecords(); } catch (_) {}
      }
      vEngine.applying = false;
    }
    if (vEngine.resizeObserver) {
      try {
        vEngine.resizeObserver.disconnect();
        // 保持对 #chat 容器本身宽度的监听，避免切聊天后丢失侧边栏伸缩感知
        if (chatEl && chatEl.isConnected) {
          vEngine.resizeObserver.observe(chatEl);
        }
      } catch (_) {}
    }
    vEngine.nativeTail = null;
    vEngine.items = [];
    vEngine.itemByEl = new WeakMap();
    vEngine.offsets = [];
    vEngine.offsetsDirty = true;
    vEngine.avgCalibrated = false;
    vEngine.winStart = 0;
    vEngine.winEnd = -1;
    vEngine.lastVisStart = -1;
    vEngine.lastVisEnd = -1;
    vEngine.lastLayoutSig = "";
    vEngine.wheelProgress = null;
  }

  function startVirtualizer() {
    if (vEngine.active || vEngine.pausedReason) return;
    const ext = getExternalSurfaceInfo();
    if (ext.active) {
      log(`检测到 ${ext.owner} 聊天接口，加速侠 DOM 虚拟化自动避让`);
      updateVListUi();
      return;
    }
    const chatEl = DOC.getElementById("chat");
    if (!chatEl) return;

    vEngine.active = true;
    vEngine.chatEl = chatEl;
    vEngine.gaps.clear();
    vEngine.nativeTail = null;
    vEngine.items = [];
    vEngine.itemByEl = new WeakMap();
    vEngine.offsets = [];
    vEngine.offsetsDirty = true;
    vEngine.avgCalibrated = false;
    vEngine.contentWidth = 0;
    vEngine.rowGap = 0;
    vEngine.defaultMesMarginY = null;
    vEngine.metricsDirty = true;
    vEngine.lastVisStart = -1;
    vEngine.lastVisEnd = -1;
    vEngine.lastLayoutSig = "";

    // 禁用浏览器原生滚动锚定与 CSS 平滑滚动，防止与虚拟化瞬时补偿互相打架引发多帧震荡偏移
    vEngine.oldOverflowAnchor = chatEl.style.getPropertyValue?.("overflow-anchor") || chatEl.style.overflowAnchor || "";
    vEngine.oldOverflowAnchorPriority = chatEl.style.getPropertyPriority?.("overflow-anchor") || "";
    if (typeof chatEl.style.setProperty === "function") {
      chatEl.style.setProperty("overflow-anchor", "none", "important");
    } else {
      chatEl.style.overflowAnchor = "none";
    }
    vEngine.oldScrollBehavior = chatEl.style.getPropertyValue?.("scroll-behavior") || chatEl.style.scrollBehavior || "";
    vEngine.oldScrollBehaviorPriority = chatEl.style.getPropertyPriority?.("scroll-behavior") || "";
    if (typeof chatEl.style.setProperty === "function") {
      chatEl.style.setProperty("scroll-behavior", "auto", "important");
    } else {
      chatEl.style.scrollBehavior = "auto";
    }
    vEngine.oldScrollSnapType = chatEl.style.getPropertyValue?.("scroll-snap-type") || chatEl.style.scrollSnapType || "";
    vEngine.oldScrollSnapTypePriority = chatEl.style.getPropertyPriority?.("scroll-snap-type") || "";
    if (typeof chatEl.style.setProperty === "function") chatEl.style.setProperty("scroll-snap-type", "none", "important");
    else chatEl.style.scrollSnapType = "none";
    syncContainerMetrics(chatEl);

    const ctx = getSTContext();
    vEngine.stChatId = ctx?.chatId || null;

    vEngine.scrollAbort = new WIN.AbortController();
    const opts = { passive: true, signal: vEngine.scrollAbort.signal };
    // 捕获模式可看到被消息内脚本 stopPropagation 的滚轮；跟随现有 abort 生命周期。
    chatEl.addEventListener("wheel", recordVListWheel, { ...opts, capture: true });
    chatEl.addEventListener(
      "scroll",
      () => {
        if (vEngine.ignoreNextScrollTop !== null) {
          const expected = vEngine.ignoreNextScrollTop;
          const until = vEngine.ignoreScrollUntil;
          vEngine.ignoreNextScrollTop = null;
          vEngine.ignoreScrollUntil = 0;
          if (WIN.performance.now() <= until && Math.abs(chatEl.scrollTop - expected) <= 2) {
            return;
          }
        }
        scheduleVirtualize(false);
      },
      opts
    );
    WIN.addEventListener("resize", () => {
      vEngine.metricsDirty = true;
      syncContainerMetrics(chatEl);
      vEngine.offsetsDirty = true;
      scheduleVirtualize(true);
    }, opts);

    if (typeof WIN.ResizeObserver === "function") {
      vEngine.resizeObserver = new WIN.ResizeObserver((entries) => {
        if (!vEngine.active || vEngine.applying) return;
        const profOn = vProf.isActive();
        const tRo0 = profOn ? WIN.performance.now() : 0;
        let dirty = false;
        let forceReflow = false;
        for (const entry of entries) {
          if (entry.target === chatEl) {
            const obsW = entry.contentRect?.width || null;
            if (syncContainerMetrics(chatEl, obsW)) {
              dirty = true;
              forceReflow = true;
            }
            continue;
          }
          const it = vEngine.itemByEl.get(entry.target);
          if (!it) continue;
          const blockSize = entry.borderBoxSize?.[0]?.blockSize;
          let h = null;
          if (
            Number.isFinite(blockSize) &&
            blockSize > 0 &&
            vEngine.defaultMesMarginY !== null &&
            !it.el.style?.marginTop &&
            !it.el.style?.marginBottom &&
            it.el.style?.display !== "none"
          ) {
            h = Math.max(24, blockSize + vEngine.defaultMesMarginY) + vEngine.rowGap;
          } else {
            h = measureOuterHeight(it.el);
          }
          if (h !== null && (!it.measured || Math.abs(h - it.height) > 2)) {
            it.height = h;
            it.measured = true;
            dirty = true;
          }
        }
        if (dirty) {
          vEngine.offsetsDirty = true;
          // 仅容器宽度变化等全局指标变更才主动触发重排版；单条已挂载消息高度变化留待下次换窗统一消化，避免滚动期无意义抖动与强排
          if (forceReflow) scheduleVirtualize(true);
        }
        if (profOn) vProf.recordResizeObserver(tRo0, WIN.performance.now(), entries.length);
      });
      vEngine.resizeObserver.observe(chatEl);
    }

    if (typeof WIN.MutationObserver === "function") {
      vEngine.mutationObserver = new WIN.MutationObserver((mutations) => {
        if (!vEngine.active || vEngine.applying) return;
        const profOn = vProf.isActive();
        const tMo0 = profOn ? WIN.performance.now() : 0;
        if (getExternalSurfaceInfo().active) {
          stopVirtualizer();
          updateVListUi();
          return;
        }

        let externalSpacerRemoved = false;
        const removedMesNodes = [];
        let addedMesCount = 0;

        for (const m of mutations) {
          for (let i = 0; i < m.addedNodes.length; i++) {
            if (isMesElement(m.addedNodes[i])) {
              addedMesCount += 1;
            }
          }
          for (let i = 0; i < m.removedNodes.length; i++) {
            const node = m.removedNodes[i];
            // 同批次移动后已回到 #chat 的节点，不是楼层删除。
            if (node?.parentElement === chatEl) continue;
            if (node?.nodeType === 1 && node.hasAttribute?.("data-lt-vspacer")) {
              externalSpacerRemoved = true;
            } else if (isMesElement(node)) {
              removedMesNodes.push(node);
            }
          }
        }

        if (!externalSpacerRemoved && removedMesNodes.length === 0 && addedMesCount === 0) {
          return;
        }

        const prevItemsLen = vEngine.items.length;
        // 仅删除一个占位并不等于清空聊天；否则所有离屏节点会被误丢弃。
        const anyOldItemStillConnected = vEngine.items.some((it) => it.el?.parentElement === chatEl);
        const wasFullClear = (externalSpacerRemoved || removedMesNodes.length > 0) && !anyOldItemStillConnected;

        if (wasFullClear) {
          resetVEngineForNewChat();
          if (addedMesCount === 0) {
            updateVListUi();
            return;
          }
        } else if (removedMesNodes.length > 0) {
          const removedSet = new Set(removedMesNodes);
          const beforeLen = vEngine.items.length;
          for (const el of removedSet) vEngine.itemByEl.delete(el);
          vEngine.items = vEngine.items.filter((it) => !removedSet.has(it.el));
          if (vEngine.items.length !== beforeLen) {
            vEngine.offsetsDirty = true;
          }
        }

        if (profOn) vProf.recordStage("mutationObserverCallback", tMo0, WIN.performance.now(), `+${addedMesCount}/-${removedMesNodes.length}`);

        if (addedMesCount > 0 || removedMesNodes.length > 0 || externalSpacerRemoved) {
          const overscan = Math.max(2, Math.min(20, state.vListOverscan || 6));
          const minVirtualThreshold = overscan * 2 + 6;
          const isFreshBulkLoad = (prevItemsLen === 0 || wasFullClear) && addedMesCount >= minVirtualThreshold;

          // 首次大聊批量插入完成时，不在 MutationObserver 内部立刻卸楼（否则 printMessages 尚未收尾，
          // 会惊动酒馆助手连发 92 次 TH_REQUEST_RENDER_MESSAGE 消耗 46.7ms）；
          // 改为标记 pendingBulkCrop，等 printMessages 收尾进入 CHAT_CHANGED 首位守卫时立刻零回流预卸载+去重+裁切，
          // 既彻底消灭 92 次渲染风暴，又依然稳稳抢在 doScroll() 与 TLE rAF 之前！
          if (isFreshBulkLoad && chatEl.isConnected && !chatEl.hidden && chatEl.style.display !== "none") {
            if (vEngine.syncTimer !== null) {
              WIN.clearTimeout(vEngine.syncTimer);
              vEngine.syncTimer = null;
            }
            if (vEngine.rafId !== null) {
              WIN.cancelAnimationFrame(vEngine.rafId);
              vEngine.rafId = null;
            }
            vEngine.pendingBulkCrop = true;
            if (vEngine.pendingBulkTimer !== null) WIN.clearTimeout(vEngine.pendingBulkTimer);
            // 120ms 兜底：若为「加载更多历史」等不发 CHAT_CHANGED 的批量插入，自动落地裁切
            vEngine.pendingBulkTimer = WIN.setTimeout(() => {
              vEngine.pendingBulkTimer = null;
              if (vEngine.active && vEngine.pendingBulkCrop) {
                runBulkEarlyCrop(chatEl);
              }
            }, 120);
          } else {
            if (addedMesCount > 0 && uiBoost?.dedupChatStyles) {
              try { uiBoost.dedupChatStyles(chatEl); } catch (_) {}
            }
            if (vEngine.syncTimer !== null) WIN.clearTimeout(vEngine.syncTimer);
            vEngine.syncTimer = WIN.setTimeout(() => {
              vEngine.syncTimer = null;
              scheduleVirtualize(true);
            }, 24);
          }
        }
      });
      vEngine.mutationObserver.observe(chatEl, { childList: true });
    }

    function runBulkEarlyCrop(targetChatEl) {
      if (!vEngine.active || vEngine.applying) return false;
      const cEl = targetChatEl || vEngine.chatEl;
      if (!cEl || !cEl.isConnected || cEl.hidden || cEl.style.display === "none") return false;
      vEngine.pendingBulkCrop = false;
      if (vEngine.pendingBulkTimer !== null) {
        WIN.clearTimeout(vEngine.pendingBulkTimer);
        vEngine.pendingBulkTimer = null;
      }
      if (vEngine.syncTimer !== null) {
        WIN.clearTimeout(vEngine.syncTimer);
        vEngine.syncTimer = null;
      }
      if (vEngine.rafId !== null) {
        WIN.cancelAnimationFrame(vEngine.rafId);
        vEngine.rafId = null;
      }

      const profOn = vProf.isActive();
      const overscan = Math.max(2, Math.min(20, state.vListOverscan || 6));
      const minVirtualThreshold = overscan * 2 + 6;

      // 1. 纯 DOM 纳管（零布局读取）
      ingestCurrentDomMessages();
      const totalN = vEngine.items.length;
      if (totalN === 0) return false;

      if (totalN > minVirtualThreshold) {
        const keepTail = Math.min(totalN, Math.max(overscan + 6, 12));
        const preDetachEnd = Math.max(0, totalN - keepTail);
        if (preDetachEnd > 0) {
          const tPre0 = profOn ? WIN.performance.now() : 0;
          let preDetached = 0;
          vEngine.applying = true;
          try {
            for (let i = 0; i < preDetachEnd; i++) {
              const el = vEngine.items[i].el;
              if (el && el.isConnected) {
                el.remove();
                preDetached += 1;
              }
            }
          } finally {
            if (vEngine.mutationObserver) {
              try { vEngine.mutationObserver.takeRecords(); } catch (_) {}
            }
            vEngine.applying = false;
          }
          if (profOn) {
            const tPre1 = WIN.performance.now();
            vProf.recordDetach(tPre0, tPre1, preDetached, 0);
            vProf.recordStage("preDetachBulk", tPre0, tPre1, `-${preDetached} (kept ${keepTail})`);
          }
        }
      }

      // 2. 预卸载后再去重重复 <style>（离屏 88 楼静默去重，零唤醒外部 MutationObserver）
      if (uiBoost?.dedupChatStyles) {
        try {
          uiBoost.dedupChatStyles(cEl, vEngine.items.map((it) => it.el).filter(Boolean));
        } catch (_) {}
      }

      // 3. 在 12 楼轻 DOM 上完成首帧精确底部裁切（12→8楼）与滚动锚定
      applyWindow(true, { preferBottom: true });
      vEngine.earlyCroppedAt = WIN.performance.now();
      return true;
    }

    if (ctx?.eventSource && ctx?.event_types?.CHAT_CHANGED) {
      vEngine.stEventHandler = (newChatId) => {
        if (!vEngine.active) return;
        const curCtx = getSTContext();
        const effectiveId = String(newChatId || curCtx?.chatId || "").trim();
        const totalMes = Array.isArray(curCtx?.chat) ? curCtx.chat.length : 0;
        if (effectiveId !== String(vEngine.stChatId || "")) {
          vEngine.nativeTail = null;
          vEngine.wheelProgress = null;
        }
        vEngine.stChatId = effectiveId || null;

        if (!effectiveId || totalMes === 0) {
          resetVEngineForNewChat();
          updateVListUi();
          return;
        }

        // CHAT_CHANGED 首位入口：printMessages() 已 100% 收尾，立刻执行零回流预卸载+样式去重+首帧裁切，
        // 既避免惊动酒馆助手 92 次 TH_REQUEST_RENDER_MESSAGE，又抢在 doScroll() 与 TLE rAF 之前！
        if (vEngine.pendingBulkCrop || (vEngine.items.length === 0 && chatEl.children.length >= 18)) {
          if (runBulkEarlyCrop(chatEl)) {
            return;
          }
        }

        const alreadyEarlyCropped =
          vEngine.earlyCroppedAt > 0 &&
          WIN.performance.now() - vEngine.earlyCroppedAt < 900 &&
          vEngine.items.length > 0 &&
          Boolean(vEngine.lastLayoutSig);

        if (alreadyEarlyCropped && chatEl && chatEl.isConnected) {
          let hasUntrackedMes = false;
          const children = chatEl.children;
          for (let i = 0; i < children.length; i++) {
            const c = children[i];
            if (isMesElement(c) && !vEngine.itemByEl.has(c)) {
              hasUntrackedMes = true;
              break;
            }
          }
          if (!hasUntrackedMes) {
            updateVListUi();
            return;
          }
        }

        scheduleVirtualize(true);
      };
      if (typeof ctx.eventSource.makeFirst === "function") {
        ctx.eventSource.makeFirst(ctx.event_types.CHAT_CHANGED, vEngine.stEventHandler);
      } else {
        ctx.eventSource.on(ctx.event_types.CHAT_CHANGED, vEngine.stEventHandler);
      }
    }

    scheduleVirtualize(true);
    try { onStateChange?.(); } catch {}
    log("已启用聊天 DOM 虚拟化（有界投影 + 防抖动 + 划词保护 + 宽度自适应）");
  }

  function stopVirtualizer() {
    if (!vEngine.active) return;
    vEngine.active = false;

    if (vEngine.rafId !== null) {
      WIN.cancelAnimationFrame(vEngine.rafId);
      vEngine.rafId = null;
    }
    if (vEngine.syncTimer !== null) {
      WIN.clearTimeout(vEngine.syncTimer);
      vEngine.syncTimer = null;
    }
    vEngine.pendingBulkCrop = false;
    if (vEngine.pendingBulkTimer !== null) {
      WIN.clearTimeout(vEngine.pendingBulkTimer);
      vEngine.pendingBulkTimer = null;
    }
    vEngine.scrollAbort?.abort();
    vEngine.scrollAbort = null;
    vEngine.wheelProgress = null;

    if (vEngine.mutationObserver) {
      vEngine.mutationObserver.disconnect();
      vEngine.mutationObserver = null;
    }
    if (vEngine.resizeObserver) {
      vEngine.resizeObserver.disconnect();
      vEngine.resizeObserver = null;
    }
    if (vEngine.stEventHandler) {
      const ctx = getSTContext();
      const es = ctx?.eventSource;
      const ev = ctx?.event_types?.CHAT_CHANGED;
      if (es && ev) {
        const removeFn = es.removeListener || es.off;
        if (typeof removeFn === "function") {
          removeFn.call(es, ev, vEngine.stEventHandler);
        }
      }
      vEngine.stEventHandler = null;
    }

    restoreAllVirtualizedMessages();

    // 恢复 #chat 原生 overflow-anchor 与 scroll-behavior 样式
    if (vEngine.chatEl) {
      if (typeof vEngine.chatEl.style.setProperty === "function") {
        if (vEngine.oldOverflowAnchor) {
          vEngine.chatEl.style.setProperty("overflow-anchor", vEngine.oldOverflowAnchor, vEngine.oldOverflowAnchorPriority || "");
        } else {
          vEngine.chatEl.style.removeProperty?.("overflow-anchor");
        }
        if (vEngine.oldScrollSnapType) {
          vEngine.chatEl.style.setProperty("scroll-snap-type", vEngine.oldScrollSnapType, vEngine.oldScrollSnapTypePriority || "");
        } else {
          vEngine.chatEl.style.removeProperty?.("scroll-snap-type");
        }
        if (vEngine.oldScrollBehavior) {
          vEngine.chatEl.style.setProperty("scroll-behavior", vEngine.oldScrollBehavior, vEngine.oldScrollBehaviorPriority || "");
        } else {
          vEngine.chatEl.style.removeProperty?.("scroll-behavior");
        }
      } else {
        vEngine.chatEl.style.overflowAnchor = vEngine.oldOverflowAnchor || "";
        vEngine.chatEl.style.scrollSnapType = vEngine.oldScrollSnapType || "";
        vEngine.chatEl.style.scrollBehavior = vEngine.oldScrollBehavior || "";
      }
    }
    vEngine.oldOverflowAnchor = "";
    vEngine.oldOverflowAnchorPriority = "";
    vEngine.oldScrollBehavior = "";
    vEngine.oldScrollBehaviorPriority = "";
    vEngine.oldScrollSnapType = "";
    vEngine.oldScrollSnapTypePriority = "";
    vEngine.contentWidth = 0;
    vEngine.rowGap = 0;

    updateVListUi();
    if (!state.cleaned) { try { onStateChange?.(); } catch {} }
    log("已停用聊天 DOM 虚拟化并完整还原全部楼层");
  }

  function virtualizerStatus() {
    const ext = getExternalSurfaceInfo();
    let reason = "";
    if (ext.owner === "TauriTavern") {
      let managed;
      try { managed = WIN.__TAURITAVERN__?.api?.chatSurface?.isManagedOwnershipRequired?.(); } catch {}
      if (ext.ttOverrideActive && vEngine.active) {
        reason = "TT 原生虚拟化已关，加速侠接管对照中";
      } else {
        reason = managedChat(WIN) ? "TT 原生虚拟化已接管" :
          managed === false ? "TT 原生虚拟化已关，使用酒馆普通分页" : "检测到 TT 聊天接口，原生虚拟化状态未知";
      }
    } else if (ext.active) reason = ext.owner + " 已接管";
    if (!vEngine.active && vEngine.pausedReason) reason = vEngine.pausedReason;
    return {active:vEngine.active && !ext.active, reason, paused:Boolean(vEngine.pausedReason),
      nativeTail:Boolean(vEngine.active && vEngine.nativeTail),
      nativeTailFloors:vEngine.nativeTail ? vEngine.items.length - vEngine.nativeTail.firstItem.index : 0};
  }

  function getVirtualizerStats() {
    const chatEl = DOC.getElementById("chat");
    const mountedMes = chatEl ? chatEl.querySelectorAll(":scope > .mes").length : 0;
    const domNodes = chatEl ? chatEl.querySelectorAll("*").length : 0;
    const {active,reason,nativeTail,nativeTailFloors} = virtualizerStatus();
    const managed = active ? vEngine.items.length : 0;
    const detached = Math.max(0, managed - mountedMes);
    return {
      active, requested:state.vListEnabled, bypass:reason, nativeTail, nativeTailFloors,
      managed,
      mountedMes,
      detached,
      domNodes,
      overscan: state.vListOverscan,
    };
  }

  function saveVListPrefs() {
    saveJsonPref(STORAGE_KEY_VLIST, {
      enabled: state.vListEnabled,
      overscan: state.vListOverscan,
      allowTtOverride: state.vListAllowTtOverride,
    });
  }

  function setVListEnabled(enabled) {
    vEngine.pausedReason = "";
    state.vListEnabled = Boolean(enabled);
    saveVListPrefs();
    if (state.vListEnabled) {
      startVirtualizer();
    } else {
      stopVirtualizer();
    }
    updateVListUi();
    updateMinPill();
    updateTabBadges();
  }

  function setVListAllowTtOverride(allow) {
    state.vListAllowTtOverride = Boolean(allow);
    saveVListPrefs();
    if (state.vListEnabled) {
      if (getExternalSurfaceInfo().active) stopVirtualizer();
      else startVirtualizer();
    }
    updateVListUi();
    updateMinPill();
    updateTabBadges();
  }

  function updateVListUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "boost")) return;
    const root = panel?.__tiRoot;
    if (!root) return;

    const chk = root.querySelector(".lt-vlist-chk");
    const badge = root.querySelector(".lt-vlist-badge");
    const status = root.querySelector(".lt-vlist-status");
    const overscanSelect = root.querySelector(".lt-vlist-overscan");
    const ttRow = root.querySelector(".lt-vlist-tt-row");
    const ttOverrideChk = root.querySelector(".lt-vlist-tt-override-chk");

    if (chk) chk.checked = state.vListEnabled;
    if (overscanSelect) overscanSelect.value = String(state.vListOverscan);

    const ext = getExternalSurfaceInfo();
    if (ttRow) {
      ttRow.style.display = ext.ttHost ? "" : "none";
    }
    if (ttOverrideChk) {
      ttOverrideChk.checked = state.vListAllowTtOverride;
      ttOverrideChk.disabled = Boolean(ext.ttManaged);
    }
    if (badge) {
      if (state.vListEnabled && vEngine.pausedReason) {
        badge.textContent = "已保护回退";
        badge.classList.remove("on");
      } else if (state.vListEnabled && ext.active) {
        badge.textContent = "已避让";
        badge.classList.remove("on");
      } else {
        badge.textContent = vEngine.active ? "运行中" : state.vListEnabled ? "等待聊天" : "未开启";
        badge.classList.toggle("on", vEngine.active);
      }
    }

    if (status) {
      const s = getVirtualizerStats();
      const ownerInfo = s.bypass;
      const ltHint = ext.active
        ? ` · ${ownerInfo}，本项自动避让防冲突`
        : ext.ttOverrideActive
          ? " · TT 原生已关，加速侠虚拟化接管中"
          : ext.ltReason
            ? ` · 轻酒馆状态：${ext.ltReason}`
            : "";
      if (state.vListEnabled && vEngine.pausedReason) {
        status.textContent = `${vEngine.pausedReason} · 当前实装 ${s.mountedMes} 楼 · 如需重试可关闭再开启`;
      } else if (state.vListEnabled && ext.active) {
        const overrideTip =
          ext.ttApiPresent && !ext.ttManaged && !state.vListAllowTtOverride
            ? " · 如需对比加速侠虚拟化，可勾选上方「TT 关原生时允许加速侠接管」"
            : "";
        status.textContent = `已自动避让（${ownerInfo}）· 当前 #chat 实装 ${s.mountedMes} 楼 / ${s.domNodes} DOM${overrideTip}`;
      } else if (!state.vListEnabled) {
        status.textContent = `关闭状态 · 当前 #chat 实装 ${s.mountedMes} 楼 / ${s.domNodes} DOM${ltHint}`;
      } else if (!s.active || s.managed === 0) {
        status.textContent = `等待挂载聊天楼层${ltHint}`;
      } else {
        const savedPct = s.managed > 0 ? Math.round((s.detached / s.managed) * 100) : 0;
        const tailHint = s.nativeTail ? ` · 末段原生连续滚动 ${s.nativeTailFloors} 楼` : "";
        status.textContent = `已纳管 ${s.managed} 楼 · 实装 ${s.mountedMes} 楼 · 离屏休眠 ${s.detached} 楼 (-${savedPct}%) · 当前 ${s.domNodes} DOM${tailHint}${ltHint}`;
      }
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     § 实验加速 4：大预设提示词加速引擎 + 独立「预设切换测速」
     - 1) 借鉴「提示词自动分组折叠 v0.5.2」的黄金一致判据：
          以 `ctx.getPresetManager('openai').getSelectedPresetName()` + `li[data-pm-identifier]`
          + `ctx.chatCompletionSettings.prompt_order` 逐项比对作为完成真值（`domSynced`）。
          在 DOM 列表真正同步到新预设的 `prompt_order` 之前绝不提前结束计时，彻底根治
          因为 `PromptManager.renderDebounced()` 延迟导致提前结算读到旧条数与 Sortable=0 的问题。
     - 2) 同时监听 `#completion_prompt_manager` 容器与 `#completion_prompt_manager_list`，
          即使酒馆整棵替换 `<ul>` 节点也能立刻续接观察。
     - 3) jQuery UI 1.13.2 Sortable 句柄合批（优化开：O(N) 合批；优化关测速：零改动透明计时探针）。
     - 4) 提示词列表渲染隔离（content-visibility: auto + contain）+ 切换动画盾 + Tokenizer 缓存。
  ══════════════════════════════════════════════════════════════════ */

  function readSelectPresetName() {
    try {
      const sel = DOC.getElementById("settings_preset_openai");
      const opt = sel?.options?.[sel.selectedIndex];
      if (opt?.text) return opt.text.trim();
    } catch (_) {}
    return "";
  }

  function readCurrentPresetName() {
    try {
      const ctx = getSTContext();
      const pmName = ctx?.getPresetManager?.("openai")?.getSelectedPresetName?.();
      if (typeof pmName === "string" && pmName.trim()) return pmName.trim();
    } catch (_) {}
    return readSelectPresetName();
  }

  function pickExpectedPromptOrder(settings) {
    const orders = Array.isArray(settings?.prompt_order) ? settings.prompt_order : [];
    if (orders.length === 0) return null;
    // ST 1.19 uses the global prompt-order profile 100001. Never accept a
    // coincidentally matching inactive profile as proof the new preset rendered.
    return orders.find(p => String(p?.character_id) === "100001" && Array.isArray(p.order))
      || orders.find(p => String(p?.character_id) === "100000" && Array.isArray(p.order))
      || (orders.length === 1 && Array.isArray(orders[0]?.order) ? orders[0] : null);
  }

  function readPresetGroundTruth() {
    const ctx = getSTContext();
    const presetName = readCurrentPresetName() || "未知预设";
    const listEl = DOC.getElementById("completion_prompt_manager_list");
    const expectedProfile = pickExpectedPromptOrder(ctx?.chatCompletionSettings);
    const expected = expectedProfile?.order || [];
    const dom = [];
    let rawLiCount = 0, domEnabledCount = 0;
    if (listEl) {
      for (const node of listEl.children) {
        if (node.nodeType !== 1 || node.tagName !== "LI") continue;
        rawLiCount++;
        const id = node.dataset?.pmIdentifier;
        if (!id) continue;
        const enabled = !node.classList.contains("completion_prompt_manager_prompt_disabled");
        dom.push([String(id), enabled]);
        if (enabled) domEnabledCount++;
      }
    }
    const signature = entries => `${entries.length}:${fnv1aHashHex(JSON.stringify(entries))}`;
    const expectedEntries = expected.map(o => [String(o?.identifier || ""), Boolean(o?.enabled)]);
    const isSynced = Boolean(listEl && expectedProfile && expected.length === dom.length
      && expectedEntries.every(([id, enabled], i) => id === dom[i][0] && enabled === dom[i][1]));
    return {
      presetName, listEl, rawLiCount, promptCount: dom.length, enabledCount: domEnabledCount,
      domSig: signature(dom), expectedSig: signature(expectedEntries),
      matchedProfile: isSynced ? expectedProfile : null, isSynced,
      expectedCount: expected.length, expectedEnabledCount: expectedEntries.filter(e => e[1]).length,
    };
  }

  function presetEventName(arg) {
    if (typeof arg === "string") return arg;
    return [arg?.presetName, arg?.name, arg?.preset].find(v => typeof v === "string") || "";
  }

  function isOpenAiPresetEvent(arg) {
    return (arg?.apiId || arg?.api || "openai") === "openai";
  }

  function readPromptListStats() {
    const t = readPresetGroundTruth();
    return {
      promptCount: t.promptCount,
      enabledCount: t.enabledCount,
      rawLiCount: t.rawLiCount,
      domSig: t.domSig,
      isSynced: t.isSynced,
      expectedCount: t.expectedCount,
      expectedSig: t.expectedSig,
    };
  }

  function snapshotStablePreset() {
    const t = readPresetGroundTruth();
    const snap = {
      name: t.presetName || state.lastStablePreset?.name || "未知预设",
      promptCount: t.promptCount,
      enabledCount: t.enabledCount,
      rawLiCount: t.rawLiCount,
      domSig: t.domSig,
      expectedCount: t.expectedCount,
      expectedSig: t.expectedSig,
    };
    state.lastStablePreset = snap;
    return snap;
  }

  function createSortableHandleController() {
    let optimizeEnabled = false;
    let spyEnabled = false;
    let installed = false;
    let externalDetected = false;
    let original = null;
    let wrapper = null;
    let prototype = null;
    let reason = "已关闭，使用原生排序";
    let calls = 0;
    let totalMs = 0;
    let lastMs = 0;

    function getJQ() {
      return WIN.jQuery || WIN.$ || null;
    }

    function ensureWrapperInstalled() {
      const $ = getJQ();
      if (installed && prototype && prototype._setHandleClassName === wrapper) {
        return true;
      }
      if (installed) {
        reason = "排序方法已被其他扩展改动，请刷新页面后重试";
        return false;
      }
      const Base = $?.ui?.sortable;
      if (
        $?.ui?.version !== "1.13.2" ||
        !Base ||
        Base.prototype.widgetFullName !== "ui-sortable" ||
        !["_setHandleClassName", "_addClass", "_removeClass"].every(
          (key) => typeof Base.prototype[key] === "function"
        )
      ) {
        reason = `当前排序组件不兼容 (${$?.ui?.version || "未就绪"})，使用原生排序`;
        return false;
      }

      let fnSrc = "";
      try {
        fnSrc = Function.prototype.toString.call(Base.prototype._setHandleClassName);
      } catch (_) {}
      if (fnSrc.includes("uniqueSort") && fnSrc.includes("completion_prompt_manager_list")) {
        externalDetected = true;
      }

      prototype = Base.prototype;
      original = prototype._setHandleClassName;
      wrapper = function (...args) {
        const cur$ = getJQ();
        const isTargetList =
          cur$?.ui?.version === "1.13.2" &&
          this.constructor === Base &&
          this.element?.length === 1 &&
          this.element[0].id === "completion_prompt_manager_list" &&
          !this.options.connectWith &&
          Array.isArray(this.items) &&
          !this.items.some((entry) => entry.instance !== this);

        if (!isTargetList) {
          return original.apply(this, args);
        }

        // A. 开启批量句柄优化且非外部扩展接管 → 执行 O(N) 合批
        if (optimizeEnabled && !externalDetected) {
          const t0 = WIN.performance.now();
          this._removeClass(this.element.find(".ui-sortable-handle"), "ui-sortable-handle");
          const handles = [];
          for (const entry of this.items) {
            const nodes = this.options.handle ? entry.item.find(this.options.handle) : entry.item;
            handles.push(...nodes.get());
          }
          this._addClass(cur$(cur$.uniqueSort(handles)), "ui-sortable-handle");
          const t1 = WIN.performance.now();
          const dur = t1 - t0;
          calls += 1;
          totalMs += dur;
          lastMs = dur;
          onSortableHandleMeasured("batched", t0, t1, dur, this.items.length);
          return;
        }

        // B. 仅处于测速探针模式（优化关闭或由外部扩展接管）→ 100% 原样透传并精准计时
        if (spyEnabled || optimizeEnabled) {
          const t0 = WIN.performance.now();
          try {
            return original.apply(this, args);
          } finally {
            const t1 = WIN.performance.now();
            const dur = t1 - t0;
            onSortableHandleMeasured(externalDetected ? "external" : "native", t0, t1, dur, this.items.length);
          }
        }

        return original.apply(this, args);
      };

      prototype._setHandleClassName = wrapper;
      installed = true;
      return true;
    }

    function maybeUninstall() {
      if (optimizeEnabled || spyEnabled) return;
      if (installed && prototype && prototype._setHandleClassName === wrapper) {
        prototype._setHandleClassName = original;
        installed = false;
      }
      externalDetected = false;
    }

    function enable() {
      optimizeEnabled = true;
      const ok = ensureWrapperInstalled();
      if (ok) {
        reason = externalDetected
          ? "已检测到外部排序优化扩展生效（自动协同）"
          : "已启用 (jQuery UI 1.13.2 批量句柄)";
      }
      return ok;
    }

    function disable() {
      optimizeEnabled = false;
      reason = "已关闭，使用原生排序";
      maybeUninstall();
    }

    function setSpy(active) {
      spyEnabled = Boolean(active);
      if (spyEnabled) {
        ensureWrapperInstalled();
      } else {
        maybeUninstall();
      }
    }

    function status() {
      const active =
        optimizeEnabled &&
        (externalDetected || (installed && prototype && prototype._setHandleClassName === wrapper));
      return {
        active,
        externalDetected,
        spyEnabled,
        calls,
        totalMs: Number(totalMs.toFixed(1)),
        lastMs: Number(lastMs.toFixed(1)),
        reason: optimizeEnabled && !active ? "排序方法已变化，请刷新页面" : reason,
      };
    }

    return { enable, disable, setSpy, status };
  }

  const sortableHandleOpt = createSortableHandleController();

  function onSortableHandleMeasured(mode, t0, t1, durMs, itemCount) {
    presetEngine.noteSortableRun(mode, t0, t1, durMs, itemCount);
    if (state.presetBench && !state.presetBench.settled) {
      noteActivePresetBenchSortable(mode, t0, t1, durMs, itemCount);
    }
  }

  const PRESET_POST_SYNC_QUIET_MS = 450;
  const PRESET_SAME_SIG_WAIT_MS = 3200;
  const PRESET_SETTLE_MAX_MS = 15000;

  function attachPromptListObservers(onMutate) {
    let curListEl = DOC.getElementById("completion_prompt_manager_list");
    let listObs = null;
    let mgrObs = null;

    const bindList = (el) => {
      if (listObs) {
        try { listObs.disconnect(); } catch (_) {}
        listObs = null;
      }
      curListEl = el || null;
      if (curListEl && typeof WIN.MutationObserver === "function") {
        listObs = new WIN.MutationObserver((mutations) => {
          for (let i = 0; i < mutations.length; i++) {
            if (mutations[i].addedNodes.length > 0 || mutations[i].removedNodes.length > 0) {
              onMutate("list");
              return;
            }
          }
        });
        listObs.observe(curListEl, { childList: true });
      }
    };

    bindList(curListEl);

    const mgrEl = DOC.getElementById("completion_prompt_manager") || curListEl?.parentElement || null;
    if (mgrEl && typeof WIN.MutationObserver === "function") {
      mgrObs = new WIN.MutationObserver(() => {
        const latestList = DOC.getElementById("completion_prompt_manager_list");
        if (latestList && latestList !== curListEl) {
          bindList(latestList);
          onMutate("list-replaced");
        }
      });
      mgrObs.observe(mgrEl, { childList: true, subtree: true });
    }

    return {
      recheck() {
        const latestList = DOC.getElementById("completion_prompt_manager_list");
        if (latestList && latestList !== curListEl) {
          bindList(latestList);
          onMutate("list-replaced");
        }
      },
      disconnect() {
        if (listObs) {
          try { listObs.disconnect(); } catch (_) {}
          listObs = null;
        }
        if (mgrObs) {
          try { mgrObs.disconnect(); } catch (_) {}
          mgrObs = null;
        }
      },
    };
  }

  const presetEngine = {
    active: false,
    abort: null,
    subList: [],
    burstTimer: null,
    obsHandle: null,
    currentSwitch: null,
    lastSwitch: null,
    reloadHook: null,

    installReloadObserver() {
      const ctx = getSTContext();
      if (!ctx || typeof ctx.reloadCurrentChat !== "function") return;
      if (this.reloadHook && ctx.reloadCurrentChat === this.reloadHook.wrapped) return;
      if (this.reloadHook) this.removeReloadObserver();
      const orig = ctx.reloadCurrentChat;
      const self = this;
      const wrapped = function (...args) {
        self.noteReloadChatCall();
        return orig.apply(this, args);
      };
      ctx.reloadCurrentChat = wrapped;
      this.reloadHook = { ctx, orig, wrapped };
    },

    removeReloadObserver() {
      if (!this.reloadHook) return;
      const { ctx, orig, wrapped } = this.reloadHook;
      try {
        if (ctx && ctx.reloadCurrentChat === wrapped) {
          ctx.reloadCurrentChat = orig;
        }
      } catch (_) {}
      this.reloadHook = null;
    },

    noteReloadChatCall() {
      const cur = this.currentSwitch;
      if (cur && !cur.settled) {
        cur.reloadChatCalls += 1;
        cur.tLastActivity = WIN.performance.now();
      }
    },

    noteSettingsSaveCall() {
      const cur = this.currentSwitch;
      if (cur && !cur.settled) {
        cur.settingsSaveCalls += 1;
      }
    },

    calibratePromptRowHeight() {
      if (!this.active || !DOC) return;
      const list = DOC.getElementById("completion_prompt_manager_list");
      if (!list || typeof list.querySelectorAll !== "function") return;
      const rows = list.querySelectorAll("li:not(.pfg-heading)");
      const heights = [];
      for (let i = 0; i < rows.length && heights.length < 3; i++) {
        const el = rows[i];
        if (!el || typeof el.getBoundingClientRect !== "function") continue;
        const rect = el.getBoundingClientRect();
        if (rect && rect.height >= 20 && rect.height <= 180) {
          heights.push(Math.round(rect.height));
        }
      }
      if (heights.length === 0) return;
      heights.sort((a, b) => a - b);
      const medianH = heights[Math.floor(heights.length / 2)];
      DOC.documentElement?.style?.setProperty?.("--ft-pm-item-h", `${medianH}px`);
    },

    triggerBurstShield(ms = 3500) {
      if (!this.active || !DOC.documentElement) return;
      DOC.documentElement.classList.add("st-lt-preset-burst");
      if (this.burstTimer !== null) WIN.clearTimeout(this.burstTimer);
      this.burstTimer = WIN.setTimeout(() => {
        this.burstTimer = null;
        DOC.documentElement?.classList.remove("st-lt-preset-burst");
      }, ms);
    },

    releaseBurstShield() {
      if (this.burstTimer !== null) {
        WIN.clearTimeout(this.burstTimer);
        this.burstTimer = null;
      }
      DOC.documentElement?.classList.remove("st-lt-preset-burst");
    },

    stopObservers() {
      if (this.obsHandle) {
        this.obsHandle.disconnect();
        this.obsHandle = null;
      }
    },

    noteTokRequest(hit) {
      const now = WIN.performance.now();
      const cur = this.currentSwitch;
      if (cur && !cur.settled) {
        cur.tokTotal += 1;
        if (hit) cur.tokHits += 1;
        cur.tLastActivity = now;
        this.queueCheck(cur);
      }
      if (state.presetBench && !state.presetBench.settled) {
        state.presetBench.tokTotal += 1;
        if (hit) state.presetBench.tokHits += 1;
        state.presetBench.tLastActivity = now;
        // The active benchmark already has a bounded poll/observer; never rescan per token.
        queueActivePresetBenchCheck(state.presetBench);
      }
    },

    noteSortableRun(mode, t0, t1, durMs, itemCount) {
      const cur = this.currentSwitch;
      if (!cur || cur.settled) return;
      cur.sortableMode = mode;
      cur.sortableCalls += 1;
      cur.sortableMs += durMs;
      cur.sortableMaxMs = Math.max(cur.sortableMaxMs, durMs);
      cur.sortableItems = Math.max(cur.sortableItems, itemCount || 0);
      cur.tLastWork = Math.max(cur.tLastWork || 0, t1);
      cur.tLastActivity = Math.max(cur.tLastActivity || 0, t1);
      this.markPaintAfterWork(cur);
      this.queueCheck(cur);
    },

    queueCheck(sw) {
      if (sw.checkTimer != null || sw.settled) return;
      sw.checkTimer = WIN.setTimeout(() => {
        sw.checkTimer = null;
        this.checkSyncAndSchedule(sw);
      }, 32);
    },

    markPaintAfterWork(sw) {
      if (sw.paintPending) return;
      sw.paintPending = true;
      WIN.requestAnimationFrame(() => {
        WIN.requestAnimationFrame(() => {
          sw.paintPending = false;
          if (this.currentSwitch === sw && !sw.settled) {
            sw.tPaintAfterWork = WIN.performance.now();
          }
        });
      });
    },

    checkSyncAndSchedule(sw, fromPoll = false) {
      if (this.currentSwitch !== sw || sw.settled) return;
      this.obsHandle?.recheck();
      const truth = readPresetGroundTruth();
      if (truth.presetName) sw.presetName = truth.presetName;
      sw.expectedCount = truth.expectedCount;

      const domChanged = truth.domSig !== sw.prevDomSig;
      const syncedNow = Boolean(
        sw.tAfterEvent !== null && truth.isSynced && (domChanged || sw.sortableCalls > 0 || (sw.listMutated && truth.expectedSig === sw.prevDomSig))
      );

      if (syncedNow) {
        const now = WIN.performance.now();
        const firstSync = !sw.domSynced;
        if (firstSync) {
          sw.domSynced = true;
          sw.tDomSynced = now;
          sw.tLastWork = Math.max(sw.tLastWork || 0, now);
          sw.tLastActivity = Math.max(sw.tLastActivity || 0, now);
          this.markPaintAfterWork(sw);
          // 同步达成后立即停掉轮询，避免 100ms 轮询反复重置 450ms 静默结算计时器
          if (sw.pollTimer !== null) {
            WIN.clearInterval(sw.pollTimer);
            sw.pollTimer = null;
          }
        }
        if (firstSync || !fromPoll || sw.settleTimer === null) {
          if (sw.settleTimer !== null) WIN.clearTimeout(sw.settleTimer);
          sw.settleTimer = WIN.setTimeout(() => {
            sw.settleTimer = null;
            if (this.currentSwitch === sw && !sw.settled) {
              if (readPresetGroundTruth().isSynced && WIN.performance.now() - sw.tLastActivity >= PRESET_POST_SYNC_QUIET_MS - 1) this.finishSwitch(sw, "dom-synced");
              else this.checkSyncAndSchedule(sw);
            }
          }, PRESET_POST_SYNC_QUIET_MS);
        }
        return;
      }

      if (sw.domSynced) {
        sw.domSynced = false; sw.tDomSynced = null;
        if (sw.settleTimer !== null) WIN.clearTimeout(sw.settleTimer);
        sw.settleTimer = null;
        if (sw.pollTimer === null) sw.pollTimer = WIN.setInterval(() => this.checkSyncAndSchedule(sw, true), 100);
      }
      // 若目标预设与旧预设的 prompt_order 完全一致（如重选同预设），给 3.2s 宽限后兜底结束；
      // 若真正在等新预设渲染（!truth.isSynced），绝不提前结束，交给 15s 上限兜底！
      if (truth.isSynced && truth.domSig === sw.prevDomSig && sw.tAfterEvent !== null) {
        if (WIN.performance.now() - sw.tAfterEvent >= PRESET_SAME_SIG_WAIT_MS) {
          this.finishSwitch(sw, "same-order-settled");
        }
      }
    },

    beginSwitch(sourceLabel, presetNameHint = "", explicitBefore = null) {
      if (!this.active) return;
      if (!sortableHandleOpt.status().active) {
        sortableHandleOpt.enable();
      }

      const now = WIN.performance.now();
      if (this.currentSwitch && !this.currentSwitch.settled && this.currentSwitch.tAfterEvent === null
        && this.currentSwitch.source !== sourceLabel && now - this.currentSwitch.t0 < 120
        && (!presetNameHint || presetNameHint === this.currentSwitch.presetName)) {
        if (presetNameHint) this.currentSwitch.presetName = presetNameHint;
        return;
      }

      this.stopObservers();
      if (this.currentSwitch) {
        this.currentSwitch.settled = true;
        if (this.currentSwitch.checkTimer != null) WIN.clearTimeout(this.currentSwitch.checkTimer);
        if (this.currentSwitch.settleTimer !== null) WIN.clearTimeout(this.currentSwitch.settleTimer);
        if (this.currentSwitch.pollTimer !== null) WIN.clearInterval(this.currentSwitch.pollTimer);
        if (this.currentSwitch.fallbackTimer !== null) WIN.clearTimeout(this.currentSwitch.fallbackTimer);
      }

      const before = explicitBefore || state.lastStablePreset || snapshotStablePreset();
      this.triggerBurstShield(4500);

      const sw = {
        t0: now,
        tAfterEvent: null,
        tFirstListMut: null,
        tDomSynced: null,
        tLastWork: now,
        tPaintAfterWork: null,
        tLastActivity: now,
        settled: false,
        domSynced: false,
        source: sourceLabel,
        prevPresetName: before.name || "旧预设",
        presetName: presetNameHint || readCurrentPresetName() || "",
        prevPromptCount: before.promptCount || 0,
        prevDomSig: before.domSig || "",
        expectedCount: 0,
        promptCount: 0,
        enabledCount: 0,
        rawLiCount: 0,
        listMutated: false,
        listMutationCount: 0,
        tokTotal: 0,
        tokHits: 0,
        sortableMode: sortableHandleOpt.status().externalDetected ? "external" : "batched",
        sortableCalls: 0,
        sortableMs: 0,
        sortableMaxMs: 0,
        sortableItems: 0,
        reloadChatCalls: 0,
        settingsSaveCalls: 0,
        timeStr: nowTimeStr(),
        settleTimer: null,
        pollTimer: null,
        fallbackTimer: null,
      };
      this.currentSwitch = sw;

      this.obsHandle = attachPromptListObservers(() => {
        if (this.currentSwitch !== sw || sw.settled) return;
        const tNow = WIN.performance.now();
        if (sw.tFirstListMut === null) sw.tFirstListMut = tNow;
        sw.listMutated = true;
        sw.listMutationCount += 1;
        sw.tLastWork = Math.max(sw.tLastWork || 0, tNow);
        sw.tLastActivity = Math.max(sw.tLastActivity || 0, tNow);
        this.markPaintAfterWork(sw);
        this.queueCheck(sw);
      });

      sw.pollTimer = WIN.setInterval(() => {
        if (this.currentSwitch !== sw || sw.settled) return;
        this.checkSyncAndSchedule(sw, true);
      }, 100);

      sw.fallbackTimer = WIN.setTimeout(() => {
        if (this.currentSwitch === sw && !sw.settled) {
          this.finishSwitch(sw, "timeout");
        }
      }, PRESET_SETTLE_MAX_MS);
    },

    markSwitchAfter(presetNameHint = "") {
      if (!this.active) return;
      const now = WIN.performance.now();
      if (!this.currentSwitch || this.currentSwitch.settled) {
        this.beginSwitch("preset_event", presetNameHint);
      }
      const sw = this.currentSwitch;
      if (!sw || sw.tAfterEvent !== null) return;
      const resolvedName = presetNameHint || readCurrentPresetName();
      if (resolvedName) sw.presetName = resolvedName;
      sw.tAfterEvent = now;
      sw.tLastWork = Math.max(sw.tLastWork || 0, now);
      sw.tLastActivity = Math.max(sw.tLastActivity || 0, now);
      this.markPaintAfterWork(sw);
      this.checkSyncAndSchedule(sw);
    },

    finishSwitch(sw, via = "dom-synced") {
      if (!sw || sw.settled) return;
      sw.settled = true;
      if (sw.checkTimer != null) WIN.clearTimeout(sw.checkTimer);
      this.stopObservers();
      this.releaseBurstShield();
      this.removeReloadObserver();
      if (sw.settleTimer !== null) {
        WIN.clearTimeout(sw.settleTimer);
        sw.settleTimer = null;
      }
      if (sw.pollTimer !== null) {
        WIN.clearInterval(sw.pollTimer);
        sw.pollTimer = null;
      }
      if (sw.fallbackTimer !== null) {
        WIN.clearTimeout(sw.fallbackTimer);
        sw.fallbackTimer = null;
      }

      const truth = readPresetGroundTruth();
      sw.promptCount = truth.promptCount;
      sw.enabledCount = truth.enabledCount;
      sw.rawLiCount = truth.rawLiCount;
      sw.expectedCount = truth.expectedCount;
      sw.domSynced = truth.isSynced;
      if (truth.presetName) sw.presetName = truth.presetName;

      state.lastStablePreset = {
        name: sw.presetName || "当前预设",
        promptCount: truth.promptCount,
        enabledCount: truth.enabledCount,
        rawLiCount: truth.rawLiCount,
        domSig: truth.domSig,
        expectedCount: truth.expectedCount,
        expectedSig: truth.expectedSig,
      };

      const workMs = Math.max(0, (sw.tLastWork || sw.t0) - sw.t0);
      const paintMs = Math.max(workMs, (sw.tPaintAfterWork || sw.tLastWork || sw.t0) - sw.t0);
      const settleMs = Math.max(paintMs, (sw.tLastActivity || sw.tLastWork || sw.t0) - sw.t0);


      this.lastSwitch = {
        prevPresetName: sw.prevPresetName || "旧预设",
        presetName: sw.presetName || "当前预设",
        source: sw.source,
        via,
        domSynced: sw.domSynced,
        timeStr: sw.timeStr,
        eventMs: sw.tAfterEvent !== null ? Number(Math.max(0, sw.tAfterEvent - sw.t0).toFixed(1)) : null,
        domSyncMs: sw.tDomSynced !== null ? Number(Math.max(0, sw.tDomSynced - sw.t0).toFixed(1)) : null,
        listRenderMs: Number(workMs.toFixed(1)),
        totalMs: Number(paintMs.toFixed(1)),
        settleMs: Number(settleMs.toFixed(1)),
        prevPromptCount: sw.prevPromptCount,
        promptCount: sw.promptCount,
        expectedCount: sw.expectedCount,
        enabledCount: sw.enabledCount,
        rawLiCount: sw.rawLiCount,
        listMutated: sw.listMutated,
        listMutationCount: sw.listMutationCount,
        tokTotal: sw.tokTotal,
        tokHits: sw.tokHits,
        sortableMode: sw.sortableMode,
        sortableCalls: sw.sortableCalls,
        sortableMs: Number(sw.sortableMs.toFixed(1)),
        sortableMaxMs: Number(sw.sortableMaxMs.toFixed(1)),
        sortableItems: sw.sortableItems,
        reloadChatCalls: sw.reloadChatCalls || 0,
        settingsSaveCalls: sw.settingsSaveCalls || 0,
        longTaskCount: null,
        longTaskTotalMs: null,
        maxLongTaskMs: null,
      };
      if (sw.domSynced) this.calibratePromptRowHeight();
      updatePresetBoostUi();
    },

    installStyle() {
      if (DOC.getElementById(PRESET_STYLE_ID)) return;
      const st = DOC.createElement("style");
      st.id = PRESET_STYLE_ID;
      st.textContent = `
#completion_prompt_manager_list {
  contain: layout style;
  overflow-anchor: none;
}
#completion_prompt_manager_list > li:not(.pfg-heading),
#completion_prompt_manager_list .completion_prompt_manager_prompt:not(.pfg-heading) {
  content-visibility: auto;
  contain-intrinsic-size: auto var(--ft-pm-item-h, 34px);
  contain: layout style;
}
/* Preserve TLE preset-grouping heading artwork outside native row paint containment. */
#completion_prompt_manager_list > li.pfg-heading,
#completion_prompt_manager_list > li.pfg-heading * {
  content-visibility: visible !important;
  contain: none !important;
  contain-intrinsic-size: none !important;
}
#completion_prompt_manager_list > li.ui-sortable-helper,
#completion_prompt_manager_list > li.ui-sortable-placeholder,
#completion_prompt_manager_list .ui-sortable-helper,
#completion_prompt_manager_list .ui-sortable-placeholder,
#completion_prompt_manager_list > li:focus-within {
  content-visibility: visible !important;
  contain: none !important;
}
html.st-lt-preset-burst #completion_prompt_manager_list,
html.st-lt-preset-burst #completion_prompt_manager_list *,
html.st-lt-preset-burst #saved_preset_scripts,
html.st-lt-preset-burst #saved_preset_scripts *,
html.st-lt-preset-burst #saved_scoped_scripts,
html.st-lt-preset-burst #saved_scoped_scripts * {
  transition: none !important;
  animation: none !important;
}
`;
      DOC.head.appendChild(st);
    },

    removeStyle() {
      DOC.getElementById(PRESET_STYLE_ID)?.remove();
      DOC.documentElement?.classList.remove("st-lt-preset-burst");
      DOC.documentElement?.style?.removeProperty?.("--ft-pm-item-h");
    },

    start() {
      if (this.active) return;
      this.active = true;
      this.installStyle();
      sortableHandleOpt.enable();
      snapshotStablePreset();

      this.abort = new WIN.AbortController();
      const sig = { capture: true, signal: this.abort.signal };

      const captureBefore = (e) => {
        const t = e.target;
        if (!t || t.nodeType !== 1) return;
        if (t.id === "settings_preset_openai") {
          snapshotStablePreset();
        }
      };
      DOC.addEventListener("pointerdown", captureBefore, sig);
      DOC.addEventListener("focusin", captureBefore, sig);

      DOC.addEventListener(
        "change",
        (e) => {
          const t = e.target;
          if (!t || t.nodeType !== 1) return;
          if (t.id === "settings_preset_openai") {
            const opt = t.options?.[t.selectedIndex];
            this.beginSwitch("#settings_preset_openai", opt?.text?.trim() || "");
          }
        },
        sig
      );

      const ctx = getSTContext();
      const es = ctx?.eventSource;
      const et = ctx?.event_types || ctx?.eventTypes || {};
      const bindEv = (evName, fn) => {
        if (!es || !evName) return;
        es.on(evName, fn);
        this.subList.push([evName, fn]);
      };
      const beforeKey = et.OAI_PRESET_CHANGED_BEFORE || "oai_preset_changed_before";
      const afterKey = et.OAI_PRESET_CHANGED_AFTER || "oai_preset_changed_after";
      const presetKey = et.PRESET_CHANGED || "preset_changed";

      bindEv(beforeKey, (arg) => {
        const name = presetEventName(arg);
        this.beginSwitch(beforeKey, name);
      });
      bindEv(afterKey, (arg) => {
        const name = presetEventName(arg);
        this.markSwitchAfter(name);
      });
      bindEv(presetKey, (arg) => {
        if (!isOpenAiPresetEvent(arg)) return;
        const name = presetEventName(arg);
        this.markSwitchAfter(name);
      });


      this.installReloadObserver();
      void hydrateTokenizerCacheFromIdb();
      syncFetchDispatcher();
      updatePresetBoostUi();
      log("已启用大预设提示词加速（Sortable 句柄合批 + 渲染隔离 + Tokenizer 微任务/IDB 缓存）");
    },

    stop() {
      if (!this.active) return;
      this.active = false;
      this.stopObservers();
      this.releaseBurstShield();
      this.removeReloadObserver();
      if (this.currentSwitch) {
        this.currentSwitch.settled = true;
        if (this.currentSwitch.checkTimer != null) WIN.clearTimeout(this.currentSwitch.checkTimer);
        if (this.currentSwitch.settleTimer !== null) WIN.clearTimeout(this.currentSwitch.settleTimer);
        if (this.currentSwitch.pollTimer !== null) WIN.clearInterval(this.currentSwitch.pollTimer);
        if (this.currentSwitch.fallbackTimer !== null) WIN.clearTimeout(this.currentSwitch.fallbackTimer);
      }
      this.currentSwitch = null;
      this.abort?.abort();
      this.abort = null;

      const ctx = getSTContext();
      const es = ctx?.eventSource;
      if (es) {
        const removeFn = es.removeListener || es.off;
        if (typeof removeFn === "function") {
          for (const [evName, fn] of this.subList) {
            try { removeFn.call(es, evName, fn); } catch (_) {}
          }
        }
      }
      this.subList = [];


      sortableHandleOpt.disable();
      this.removeStyle();
      syncFetchDispatcher();
      updatePresetBoostUi();
      log("已停用大预设提示词加速");
    },
  };

  /* ── 独立「预设切换测速」模式控制器（严格等待 DOM 与 prompt_order 同步后再结算） ── */

  function stopActivePresetBenchWatchers() {
    const b = state.presetBench;
    if (!b) return;
    if (b.checkTimer != null) WIN.clearTimeout(b.checkTimer);
    if (b.obsHandle) {
      b.obsHandle.disconnect();
      b.obsHandle = null;
    }
    if (b.settleTimer !== null) {
      WIN.clearTimeout(b.settleTimer);
      b.settleTimer = null;
    }
    if (b.pollTimer !== null) {
      WIN.clearInterval(b.pollTimer);
      b.pollTimer = null;
    }
    if (b.maxTimer !== null) {
      WIN.clearTimeout(b.maxTimer);
      b.maxTimer = null;
    }
  }

  function markActivePresetBenchPaint(b) {
    WIN.requestAnimationFrame(() => {
      const tR1 = WIN.performance.now();
      WIN.requestAnimationFrame(() => {
        if (state.presetBench === b && !b.settled) {
          b.tRaf1AfterWork = tR1;
          b.tPaintAfterWork = WIN.performance.now();
        }
      });
    });
  }

  function queueActivePresetBenchCheck(b) {
    if (b.checkQueued || b.settled) return;
    b.checkQueued = true;
    b.checkTimer = WIN.setTimeout(() => { b.checkTimer = null; b.checkQueued = false; if (state.presetBench === b && !b.settled) checkActivePresetBenchSync(b); }, 32);
  }

  function checkActivePresetBenchSync(b, fromPoll = false) {
    if (state.presetBench !== b || b.settled) return;
    b.obsHandle?.recheck();

    const truth = readPresetGroundTruth();
    if (truth.presetName) b.presetName = truth.presetName;
    b.expectedCount = truth.expectedCount;

    const domChanged = truth.domSig !== b.prevDomSig;
    const syncedNow = Boolean(
      b.tAfterEvent !== null && truth.isSynced && (domChanged || b.sortableCalls > 0 || (b.listMutated && truth.expectedSig === b.prevDomSig))
    );

    if (syncedNow) {
      const now = WIN.performance.now();
      const firstSync = !b.domSynced;
      if (firstSync) {
        b.domSynced = true;
        b.tDomSynced = now;
        b.tLastWork = Math.max(b.tLastWork || 0, now);
        b.tLastActivity = Math.max(b.tLastActivity || 0, now);
        markActivePresetBenchPaint(b);
        if (b.pollTimer !== null) {
          WIN.clearInterval(b.pollTimer);
          b.pollTimer = null;
        }
        setStatus(
          `新预设列表已就位 (${b.prevPromptCount}→${truth.promptCount}条)，等待收尾稳定…`,
          "measuring"
        );
      }
      if (firstSync || !fromPoll || b.settleTimer === null) {
        if (b.settleTimer !== null) WIN.clearTimeout(b.settleTimer);
        b.settleTimer = WIN.setTimeout(() => {
          b.settleTimer = null;
          if (state.presetBench === b && !b.settled) {
            if (readPresetGroundTruth().isSynced && WIN.performance.now() - b.tLastActivity >= PRESET_POST_SYNC_QUIET_MS - 1) finishActivePresetBench(b, false, "dom-synced");
            else checkActivePresetBenchSync(b);
          }
        }, PRESET_POST_SYNC_QUIET_MS);
      }
      return;
    }

    if (b.domSynced) {
      b.domSynced = false; b.tDomSynced = null;
      if (b.settleTimer !== null) WIN.clearTimeout(b.settleTimer);
      b.settleTimer = null;
      if (b.pollTimer === null) b.pollTimer = WIN.setInterval(() => checkActivePresetBenchSync(b, true), 100);
    }
    // 尚未同步：在悬浮胶囊实时反馈当前进度（例如 19 → 期望 578 条），绝不提前结算！
    if (truth.expectedCount > 0 && truth.expectedCount !== b.lastReportedExpected) {
      b.lastReportedExpected = truth.expectedCount;
      setStatus(
        `等待列表渲染 (${b.prevPromptCount}条 → 目标 ${truth.expectedCount}条 · ${b.presetName})…`,
        "measuring"
      );
    }

    // 仅当新旧预设 prompt_order 完全相同时（重选同一份预设），事件后 3.2s 自动兜底完成
    if (truth.isSynced && truth.domSig === b.prevDomSig && b.tAfterEvent !== null) {
      if (WIN.performance.now() - b.tAfterEvent >= PRESET_SAME_SIG_WAIT_MS) {
        finishActivePresetBench(b, false, "same-order-settled");
      }
    }
  }

  function noteActivePresetBenchSortable(mode, t0, t1, durMs, itemCount) {
    const b = state.presetBench;
    if (!b || b.settled) return;
    b.sortableMode = mode;
    b.sortableCalls += 1;
    b.sortableMs += durMs;
    b.sortableMaxMs = Math.max(b.sortableMaxMs, durMs);
    b.sortableItems = Math.max(b.sortableItems, itemCount || 0);
    b.sortableRuns.push({
      mode,
      offsetMs: Number(Math.max(0, t0 - b.t0).toFixed(1)),
      durMs: Number(durMs.toFixed(1)),
      items: itemCount || 0,
    });
    b.tLastWork = Math.max(b.tLastWork || 0, t1);
    b.tLastActivity = Math.max(b.tLastActivity || 0, t1);
    markActivePresetBenchPaint(b);
    checkActivePresetBenchSync(b);
  }

  function startActivePresetBench(sourceLabel, presetNameHint = "", explicitT0 = null) {
    if (!state.running || state.mode !== "preset") return;
    const now = WIN.performance.now();

    if (state.presetBench && !state.presetBench.settled) {
      if (presetNameHint) state.presetBench.presetName = presetNameHint;
      return;
    }

    const t0 = Number.isFinite(explicitT0) && now - explicitT0 < 1200 ? explicitT0 : now;
    const before = state.lastStablePreset || snapshotStablePreset();

    resetTraceBuffers();
    state.armedAt = t0;
    state.measuring = true;
    state.armedTarget = sourceLabel;
    beginEvidence(t0);

    const b = {
      t0,
      tAfterEvent: null,
      tFirstListMut: null,
      tDomSynced: null,
      tLastWork: now,
      tRaf1AfterWork: null,
      tPaintAfterWork: null,
      tLastActivity: now,
      settled: false,
      domSynced: false,
      source: sourceLabel,
      prevPresetName: before.name || "旧预设",
      presetName: presetNameHint || readCurrentPresetName() || "",
      prevPromptCount: before.promptCount || 0,
      prevEnabledCount: before.enabledCount || 0,
      prevDomSig: before.domSig || "",
      expectedCount: 0,
      lastReportedExpected: -1,
      listMutated: false,
      listMutationCount: 0,
      tokTotal: 0,
      tokHits: 0,
      sortableMode: state.presetBoostEnabled
        ? sortableHandleOpt.status().externalDetected
          ? "external"
          : "batched"
        : "native",
      sortableCalls: 0,
      sortableMs: 0,
      sortableMaxMs: 0,
      sortableItems: 0,
      sortableRuns: [],
      obsHandle: null,
      settleTimer: null,
      pollTimer: null,
      maxTimer: null,
    };
    state.presetBench = b;

    setStatus(
      `正在测预设切换 (${b.prevPresetName} ${b.prevPromptCount}条 → ${b.presetName || "新预设"})…`,
      "measuring"
    );

    b.obsHandle = attachPromptListObservers(() => {
      if (state.presetBench !== b || b.settled) return;
      const tNow = WIN.performance.now();
      if (b.tFirstListMut === null) b.tFirstListMut = tNow;
      b.listMutated = true;
      b.listMutationCount += 1;
      b.tLastWork = Math.max(b.tLastWork || 0, tNow);
      b.tLastActivity = Math.max(b.tLastActivity || 0, tNow);
      markActivePresetBenchPaint(b);
      checkActivePresetBenchSync(b);
    });

    b.pollTimer = WIN.setInterval(() => {
      if (state.presetBench !== b || b.settled) return;
      checkActivePresetBenchSync(b, true);
    }, 100);

    b.maxTimer = WIN.setTimeout(() => {
      if (state.presetBench === b && !b.settled) {
        finishActivePresetBench(b, true, "timeout");
      }
    }, PRESET_SETTLE_MAX_MS);
  }

  function markActivePresetBenchAfter(presetNameHint = "") {
    if (!state.running || state.mode !== "preset") return;
    const now = WIN.performance.now();
    if (!state.presetBench || state.presetBench.settled) {
      const clickT0 =
        state.presetLastClickAt && now - state.presetLastClickAt < 1000
          ? state.presetLastClickAt
          : now;
      startActivePresetBench(
        state.presetLastClickTarget || "preset_event",
        presetNameHint,
        clickT0
      );
    }
    const b = state.presetBench;
    if (!b || b.settled || b.tAfterEvent !== null) return;
    const name = presetNameHint || readCurrentPresetName();
    if (name) b.presetName = name;
    b.tAfterEvent = now;
    b.tLastWork = Math.max(b.tLastWork || 0, now);
    b.tLastActivity = Math.max(b.tLastActivity || 0, now);
    markActivePresetBenchPaint(b);
    checkActivePresetBenchSync(b);
  }

  function finishActivePresetBench(b, capped = false, via = "dom-synced") {
    if (!b || b.settled) return;
    b.settled = true;
    stopActivePresetBenchWatchers();
    state.presetBench = null;
    state.measuring = false;

    const latestCtx = getSTContext();
    const truth = readPresetGroundTruth();
    const latestName = truth.presetName || b.presetName || "新预设";

    state.lastStablePreset = {
      name: latestName,
      promptCount: truth.promptCount,
      enabledCount: truth.enabledCount,
      rawLiCount: truth.rawLiCount,
      domSig: truth.domSig,
      expectedCount: truth.expectedCount,
      expectedSig: truth.expectedSig,
    };

    const t0 = b.t0;
    const tEvent = Math.max(t0, b.tLastWork || b.tDomSynced || b.tAfterEvent || t0);
    const tRaf1 = Math.max(tEvent, b.tRaf1AfterWork || tEvent);
    const tPaint = Math.max(tRaf1, b.tPaintAfterWork || tEvent);
    const tEnd = Math.max(tPaint, b.tLastActivity || tPaint);

    const diag = buildDiagnostics(t0, tEvent, tRaf1, tPaint, tEnd, latestCtx);
    const enrichArgs = diag._enrichArgs;
    delete diag._enrichArgs;

    const sortSt = sortableHandleOpt.status();
    const presetDiag = {
      prevPresetName: b.prevPresetName || "旧预设",
      nextPresetName: latestName,
      prevPromptCount: b.prevPromptCount,
      nextPromptCount: truth.promptCount,
      expectedCount: truth.expectedCount,
      domSynced: truth.isSynced,
      via,
      enabledCount: truth.enabledCount,
      rawLiCount: truth.rawLiCount,
      listMutated: b.listMutated,
      listMutationCount: b.listMutationCount,
      eventDoneMs: b.tAfterEvent !== null ? Number(Math.max(0, b.tAfterEvent - t0).toFixed(1)) : null,
      firstListMutMs: b.tFirstListMut !== null ? Number(Math.max(0, b.tFirstListMut - t0).toFixed(1)) : null,
      domSyncMs: b.tDomSynced !== null ? Number(Math.max(0, b.tDomSynced - t0).toFixed(1)) : null,
      presetBoostActive: Boolean(state.presetBoostEnabled),
      sortableOptActive: Boolean(sortSt.active),
      sortableMode: b.sortableMode,
      sortableCalls: b.sortableCalls,
      sortableMs: Number(b.sortableMs.toFixed(1)),
      sortableMaxMs: Number(b.sortableMaxMs.toFixed(1)),
      sortableItems: b.sortableItems,
      sortableRuns: b.sortableRuns.slice(0, 10),
      tokTotal: b.tokTotal,
      tokHits: b.tokHits,
    };
    diag.kind = "preset";
    diag.presetBoostActive = Boolean(state.presetBoostEnabled);
    diag.presetDiag = presetDiag;

    const pSuspects = [];
    if (!presetDiag.domSynced) {
      pSuspects.push(
        `⚠️ 达上限时尚未检测到 DOM 与目标预设(${presetDiag.expectedCount}条)同步，请确认左侧预设面板已展开`
      );
    }
    if (presetDiag.sortableMs >= 50) {
      const mLabel =
        presetDiag.sortableMode === "native"
          ? "原生 jQuery UI Sortable O(N²)"
          : presetDiag.sortableMode === "external"
            ? "外部 Sortable 优化"
            : "Sortable 批量句柄";
      pSuspects.push(
        `${mLabel} 占 ${fmtShort(presetDiag.sortableMs)}（${presetDiag.sortableCalls}次，${presetDiag.sortableItems}项）`
      );
    }
    if (diag.longTaskTotalMs >= 150) {
      pSuspects.push(
        `主线程卡顿累计 ${fmtShort(diag.longTaskTotalMs)}（${diag.longTaskCount}次，最长 ${fmtShort(diag.maxLongTaskMs)}）`
      );
    }
    const presetListeners = (diag.allListenerRuns || [])
      .filter((lr) => lr.totalMs >= 20)
      .sort((a, b2) => b2.totalMs - a.totalMs);
    if (presetListeners.length > 0) {
      const topPL = presetListeners[0];
      pSuspects.push(`最慢预设监听「${topPL.guess}」占 ${fmtShort(topPL.totalMs)}`);
    }
    diag.suspects = pSuspects;

    const eventMs = Math.max(0, tEvent - t0);
    const paintMs = Math.max(eventMs, tPaint - t0);
    const settleMs = Math.max(paintMs, tEnd - t0);

    const listEl = truth.listEl || DOC.getElementById("completion_prompt_manager_list");
    const rec = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind: "preset",
      index: state.records.length + 1,
      note: getCurrentNote(),
      chatId: `${presetDiag.prevPresetName} (${presetDiag.prevPromptCount}条) → ${presetDiag.nextPresetName} (${presetDiag.nextPromptCount}条)`,
      eventMs: Number(eventMs.toFixed(1)),
      paintMs: Number(paintMs.toFixed(1)),
      settleMs: Number(settleMs.toFixed(1)),
      capped,
      totalMes: truth.promptCount,
      renderedMes: truth.enabledCount,
      domNodes: listEl ? listEl.getElementsByTagName("*").length : 0,
      heapMB: getMemoryMB(),
      time: nowTimeStr(),
      diag,
      close: null,
    };

    presetEngine.lastSwitch = {
      prevPresetName: presetDiag.prevPresetName,
      presetName: presetDiag.nextPresetName,
      source: b.source,
      via,
      domSynced: presetDiag.domSynced,
      timeStr: rec.time,
      eventMs: presetDiag.eventDoneMs,
      domSyncMs: presetDiag.domSyncMs,
      listRenderMs: Number(eventMs.toFixed(1)),
      totalMs: Number(paintMs.toFixed(1)),
      settleMs: Number(settleMs.toFixed(1)),
      prevPromptCount: presetDiag.prevPromptCount,
      promptCount: presetDiag.nextPromptCount,
      expectedCount: presetDiag.expectedCount,
      enabledCount: presetDiag.enabledCount,
      rawLiCount: presetDiag.rawLiCount,
      listMutated: presetDiag.listMutated,
      listMutationCount: presetDiag.listMutationCount,
      tokTotal: presetDiag.tokTotal,
      tokHits: presetDiag.tokHits,
      sortableMode: presetDiag.sortableMode,
      sortableCalls: presetDiag.sortableCalls,
      sortableMs: presetDiag.sortableMs,
      sortableMaxMs: presetDiag.sortableMaxMs,
      sortableItems: presetDiag.sortableItems,
      longTaskCount: diag.longTaskCount,
      longTaskTotalMs: diag.longTaskTotalMs,
      maxLongTaskMs: diag.maxLongTaskMs,
    };

    resetTraceBuffers();
    state.armedAt = null;
    state.armedTarget = "";

    state.records.push(rec);
    log("预设切换测速完成", rec);

    if (enrichArgs) {
      enrichRecordAttribution(rec, enrichArgs.runRefs, enrichArgs.snapData);
    }

    state.running = false;
    stopListeners();
    setStatus(
      `预设切换完成 #${rec.index} · ${presetDiag.prevPromptCount}→${presetDiag.nextPromptCount}条 · 耗时 ${fmtShort(rec.paintMs)}（优化:${presetDiag.presetBoostActive ? "开" : "关"}）`,
      "done"
    );
    restorePanelAndScrollToResults();
  }

  function setPresetBoostEnabled(enabled) {
    state.presetBoostEnabled = Boolean(enabled);
    saveJsonPref(STORAGE_KEY_PRESET, { enabled: state.presetBoostEnabled });
    if (state.presetBoostEnabled) {
      presetEngine.start();
    } else {
      presetEngine.stop();
      clearTokenizerCache();
    }
    updatePresetBoostUi();
    updateMinPill();
    updateTabBadges();
  }

  function clearTokenizerCache() {
    if (presetCacheUiRaf !== null) { WIN.cancelAnimationFrame(presetCacheUiRaf); presetCacheUiRaf = null; }
    state.tokCacheGen++;
    state.tokCacheMap.clear();
    state.tokInFlightMap.clear();
    state.tokCacheBytes = 0;
    state.tokIdbHydrated = 0;
    void clearTokenizerIdb();
    updatePresetBoostUi();
  }

  function buildPresetDiagMarkdown() {
    const sw = presetEngine.lastSwitch;
    const st = sortableHandleOpt.status();
    const truth = readPresetGroundTruth();
    const lines = [
      `# SillyTavern 对话补全预设切换诊断 (v${VERSION})`,
      `导出时间：${new Date().toLocaleString()}`,
      `- **预设加速状态**：${state.presetBoostEnabled ? "已开启（Sortable 句柄合批 + content-visibility:auto 渲染隔离 + Tokenizer 微任务缓存）" : "未开启（原生模式）"}`,
      `- **Sortable 批量句柄优化**：${st.reason}（累计合批 ${st.calls} 次，耗时 ${fmtShort(st.totalMs)}）`,
      `- **当前预设与列表**：${truth.presetName} · **${truth.promptCount} 条提示词**（配置期望 ${truth.expectedCount} 条 · 一致=${truth.isSynced ? "是" : "否"} · 启用 ${truth.enabledCount} 条 · 容器 li ${truth.rawLiCount} 个）`,
      `- **Tokenizer 缓存**：已缓存 ${state.tokCacheMap.size} 条（${fmtBytes(state.tokCacheBytes)}）· 累计命中 ${state.tokHitCount} 次 / 未命中 ${state.tokMissCount} 次`,
    ];
    if (sw) {
      const modeName =
        sw.sortableMode === "native"
          ? "原生 O(N²)"
          : sw.sortableMode === "external"
            ? "外部扩展"
            : "批量合批 O(N)";
      lines.push(
        `- **上次切预设**：${sw.prevPresetName || "旧预设"} (${sw.prevPromptCount}条) → **${sw.presetName} (${sw.promptCount}条)**（${sw.timeStr} · 触发源 ${sw.source} · 结算 ${sw.via} · 同步=${sw.domSynced ? "已一致" : "未一致"}）`,
        `- **切换耗时**：列表与排序 **${fmtShort(sw.listRenderMs)}** | 首帧绘制 **${fmtShort(sw.totalMs)}** | 彻底稳定 **${fmtShort(sw.settleMs ?? sw.totalMs)}**${sw.eventMs !== null ? `（事件 @+${fmtShort(sw.eventMs)}` : ""}${sw.domSyncMs !== null ? ` · DOM同步 @+${fmtShort(sw.domSyncMs)}` : ""}${sw.eventMs !== null ? "）" : ""}`,
        `- **条目变化**：${sw.prevPromptCount} → **${sw.promptCount} 条提示词**（配置期望 ${sw.expectedCount ?? "?"} 条 · 启用 ${sw.enabledCount} 条 · 列表重建 ${sw.listMutationCount} 次）`,
        `- **本次 Sortable 耗时 (${modeName})**：触发 ${sw.sortableCalls} 次，累计 **${fmtShort(sw.sortableMs)}**（最长单次 ${fmtShort(sw.sortableMaxMs ?? sw.sortableMs)}，处理 ${sw.sortableItems} 项）`,
        `- **本次 Token 请求**：共 ${sw.tokTotal} 次 · 缓存直出命中 ${sw.tokHits} 次（IDB 跨刷新回填 ${state.tokIdbHydrated || 0} 条）`,
        `- **切换期伴随重载/写盘**：聊天重绘 reloadCurrentChat ${sw.reloadChatCalls || 0} 次 · 设置写盘 saveSettings ${sw.settingsSaveCalls || 0} 次`,
        `- **切换期主线程卡顿**：${sw.longTaskCount === null ? "未采集（请使用独立预设切换测速）" : sw.longTaskCount + " 次，累计 " + fmtShort(sw.longTaskTotalMs)}`
      );
    } else {
      lines.push("- **上次切预设**：尚未捕获到切换记录（可用顶部「预设切换」模式分别测关优化/开优化做对比）");
    }
    return lines.join("\n");
  }

  function updateUiBoostUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "boost")) return;
    const root = panel?.__tiRoot;
    if (!root || !uiBoost) return;
    const snap = uiBoost.getUiSnapshot();
    const p = snap.prefs;
    const s = snap.stats;

    const chk = root.querySelector(".lt-uiboost-chk");
    const badge = root.querySelector(".lt-uiboost-badge");
    const status = root.querySelector(".lt-uiboost-status");
    if (chk) chk.checked = Boolean(p.enabled);
    if (badge) {
      badge.textContent = p.enabled ? "运行中" : "未开启";
      badge.className = `lt-badge-pill lt-uiboost-badge${p.enabled ? " on" : ""}`;
    }
    const setC = (sel, v) => { const el = root.querySelector(sel); if (el) el.checked = Boolean(v); };
    setC(".lt-ub-opt-persona", p.personaLazy);
    setC(".lt-ub-opt-recent", p.recentChatsCache);
    setC(".lt-ub-opt-bg", p.bgPanelOpt);
    setC(".lt-ub-opt-bgdefer", p.bgDefer);
    setC(".lt-ub-opt-stylededup", p.styleDedup);
    setC(".lt-ub-opt-regexdefer", p.regexDefer);

    if (status) {
      if (!p.enabled) {
        status.textContent = "关闭状态（开启后拦截折叠人设墙 20MB+ 高清图加载，并缓存 /api/chats/recent 加速关聊回主页）";
      } else {
        status.textContent = `人设懒加载 ${s.deferredPersonaImgs} 图(省滚${s.skippedHiddenPersonaScrolls || 0}) · 近聊命中 ${s.recentCacheHits} · 样式去重 ${s.dedupedStyleNodes || 0} · 背景[${s.bgDeferHookInstalled ? "钩" : "无"}${s.bgDeferredExecuted || 0}] · 正则延[${s.regexDeferHookInstalled ? "钩" : "无"}${s.regexDeferredExecuted || 0}]`;
      }
    }
  }

  function updateEditorPerfUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "boost")) return;
    const root = panel?.__tiRoot;
    if (!root || !editorPerf) return;
    const snap = editorPerf.getUiSnapshot();
    const on = Boolean(snap.prefs.enabled);
    const st = snap.stats;
    const chk = root.querySelector(".lt-editor-chk");
    const badge = root.querySelector(".lt-editor-badge");
    const status = root.querySelector(".lt-editor-status");
    if (chk) chk.checked = on;
    if (badge) {
      badge.textContent = on ? "运行中" : "未开启";
      badge.className = `lt-badge-pill lt-editor-badge${on ? " on" : ""}`;
    }
    if (status) {
      const pasteNote = st.lastChatPaste
        ? ` · 上次底栏大粘贴 ${st.lastChatPaste.chars.toLocaleString()} 字落帧 ${st.lastChatPaste.paintMs}ms${st.lastChatPaste.nowrap ? "(极速不折行)" : ""}`
        : "";
      const shieldNote = st.shieldedEventsTotal > 0 ? ` · 拦截冗余光标/全选扫描 ${st.shieldedEventsTotal} 次` : "";
      status.textContent = on
        ? `防护中 · 受保护 ${st.editors} 个（底栏 ${st.chatEditors || 0}）· 4千字保换行 / ≥32KB自动极速不折行${shieldNote}${pasteNote}`
        : "关闭状态（底栏 4千~32K字保留换行+锁高+隔离光标扫描；≥32KB超大文本如JSON报告自动极速不折行，支持一键切换与清空）";
    }
  }

  function updateRegexShieldUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "boost")) return;
    const root = panel?.__tiRoot;
    if (!root || !regexShield) return;

    const snap = regexShield.getUiSnapshot();
    const p = snap.prefs;
    const s = snap.stats;

    const chk = root.querySelector(".lt-regex-chk");
    const badge = root.querySelector(".lt-regex-badge");
    const status = root.querySelector(".lt-regex-status");

    if (chk) chk.checked = Boolean(p.enabled);
    if (badge) {
      if (s.trippedCount > 0) {
        badge.textContent = `熔断×${s.trippedCount}`;
        badge.className = "lt-badge-pill lt-regex-badge warn";
      } else {
        badge.textContent = p.enabled ? (snap.wasmReady ? "🦀WASM" : "防护中") : "未开启";
        badge.className = `lt-badge-pill lt-regex-badge${p.enabled ? " on" : ""}`;
      }
    }

    const setChk = (sel, val) => { const el = root.querySelector(sel); if (el) el.checked = Boolean(val); };
    setChk(".lt-rx-opt-prefilter", p.literalPrefilter);
    setChk(".lt-rx-opt-cache", p.spanCache);
    setChk(".lt-rx-opt-redos", p.redosGuard);
    setChk(".lt-rx-opt-batch", p.batchToggle);

    if (status) {
      if (!p.enabled) {
        status.textContent = `关闭状态 · ${snap.hookMode}（勾选开启防回溯、跨度缓存与开关防烧心）`;
      } else {
        const hitTot = s.cacheHitsNoMatch + s.cacheHitsMatched;
        const linTot = s.pikeVmRuns + s.wasmRuns + s.workerOffloads;
        status.textContent = `快筛秒拒 ${s.prefilterSkips} · 缓存命中 ${hitTot} (${fmtBytes(s.cacheBytes)}) · 线性/熔断 ${linTot}/${s.trippedBlocks} · 省重载 ${s.batchMergedClicks}`;
      }
    }

    const wasmStatus = root.querySelector(".lt-rx-wasm-status");
    if (wasmStatus) wasmStatus.textContent = snap.wasmStatus;

    const scanBtn = root.querySelector(".lt-rx-scan-btn");
    const stopBtn = root.querySelector(".lt-rx-scan-stop");
    if (scanBtn) scanBtn.disabled = snap.scanRunning;
    if (stopBtn) stopBtn.style.display = snap.scanRunning ? "inline-block" : "none";
    const copyAllBtn = root.querySelector(".lt-rx-scan-copy-all");
    if (copyAllBtn) copyAllBtn.disabled = snap.scanRunning || !snap.scanHasReport;
    const scanSt = root.querySelector(".lt-rx-scan-status");
    if (scanSt && snap.scanSummary) scanSt.textContent = snap.scanSummary;

    const tripEl = root.querySelector(".lt-rx-tripped-list");
    if (tripEl) {
      if (snap.trippedList.length === 0) {
        tripEl.__rxCopyPayloads = [];
        tripEl.innerHTML = `<div style="opacity:.74;">当前暂无触发熔断的毒正则。</div>`;
      } else {
        const tripPayloads = [];
        tripEl.innerHTML = snap.trippedList
          .map((tr) => {
            const names = tr.ruleNames.length
              ? tr.ruleNames.map((x) => `${x.name}${x.disabled ? "(已停用)" : ""}`).join("、")
              : "动态/匿名正则";
            const disBtns = tr.ruleNames
              .filter((x) => !x.disabled)
              .map(
                (x) => `<button type="button" class="lt-btn danger lt-rx-disable-rule" data-type="${x.type}" data-id="${esc(x.id)}" style="padding:2px 8px;font-size:12px;">永久停用「${esc(x.name)}」</button>`
              )
              .join(" ");
            const copyIdx = tripPayloads.length;
            tripPayloads.push(formatSingleTrippedRegexMarkdown(tr, { version: VERSION }));
            return `<div class="lt-rec-card" style="border:1px solid rgba(248,113,113,.55);background:rgba(185,75,75,.14);">
              <div class="lt-row"><b>${esc(names)}</b><span class="lt-badge-pill warn">拦截×${tr.trips}</span></div>
              <div style="color:color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 45%, #d97706);">${esc(tr.reason)}：${esc(tr.detail)}</div>
              <div class="lt-code-snip">/${esc(tr.source.slice(0, 120))}/${esc(tr.flags)}</div>
              <div class="lt-row">${disBtns}<button type="button" class="lt-btn lt-rx-untrip-one" data-key="${esc(tr.patternKey)}" style="padding:2px 8px;font-size:12px;">放行</button><button type="button" class="lt-btn lt-rx-copy-one" data-rx-copy-scope="tripped" data-rx-copy-idx="${copyIdx}" style="padding:2px 8px;font-size:12px;margin-left:auto;">复制</button></div>
            </div>`;
          })
          .join("");
        tripEl.__rxCopyPayloads = tripPayloads;
      }
    }

    const resEl = root.querySelector(".lt-rx-scan-results");
    if (resEl) {
      const resPayloads = [];
      const { risks, info } = groupRegexResults(snap.scanResults.slice(0, 25));
      const renderRow = (it) => {
        const grade = String(it.riskLevel || "none").toUpperCase();
        const timing = it.timedOut ? `超时 ≥${it.worstMs}ms` : it.measuredSamples
          ? `实测 ${formatRegexMs(it.worstMs, 2)}` : "未计时";
        const tag = `<span class="lt-badge-pill${["HIGH", "MEDIUM"].includes(grade) ? " warn" : ""}">[${esc(grade)}] ${esc(timing)}</span>`;
        const copyIdx = resPayloads.length;
        resPayloads.push(formatSingleRegexBlackholeMarkdown(it, { version: VERSION }));
        return `<div class="lt-rec-card" style="${it.timedOut && grade === "HIGH" ? "border:1px solid rgba(248,113,113,.55);background:rgba(185,75,75,.14);" : ""}">
          <div class="lt-row"><b>[${esc(it.scopeName)}] ${esc(it.name)}</b>${tag}</div>
          ${it.reasons.length ? `<div>${esc(it.reasons.join(" · "))}</div>` : ""}
          ${it.scopeContext?.note ? `<div>${esc(it.scopeContext.note)}</div>` : ""}
          <div class="lt-code-snip">/${esc(it.source.slice(0, 120))}/${esc(it.flags)}</div>
          <div class="lt-row">${it.disabled ? `<span style="color:color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 42%, #16a34a);">已停用</span>` : grade === "INFO" ? "" : `<button type="button" class="lt-btn danger lt-rx-disable-rule" data-type="${it.type}" data-id="${esc(it.id)}" style="padding:2px 8px;font-size:12px;">一键停用</button>`}<button type="button" class="lt-btn lt-rx-copy-one" data-rx-copy-scope="scan" data-rx-copy-idx="${copyIdx}" style="padding:2px 8px;font-size:12px;margin-left:auto;">复制</button></div>
        </div>`;
      };
      const expanded = resEl.querySelector("details")?.open;
      resEl.innerHTML = risks.map(renderRow).join("") + regexInfoDetails(info, renderRow);
      if (expanded && info.length) resEl.querySelector("details").open = true;
      resEl.__rxCopyPayloads = resPayloads;
    }
  }

  let presetCacheUiRaf = null;
  function schedulePresetCacheUi() {
    if (state.cleaned || presetCacheUiRaf !== null || !DOC.getElementById(PANEL_ID)?.__tiRoot) return;
    if (presetEngine.currentSwitch && !presetEngine.currentSwitch.settled) return;
    presetCacheUiRaf = WIN.requestAnimationFrame(() => {
      presetCacheUiRaf = null;
      if (!state.cleaned && state.presetBoostEnabled) updatePresetBoostUi();
    });
  }

  function updatePresetBoostUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "boost")) return;
    const root = panel?.__tiRoot;
    if (!root) return;

    const chk = root.querySelector(".lt-preset-chk");
    const badge = root.querySelector(".lt-preset-badge");
    const status = root.querySelector(".lt-preset-status");

    if (chk) chk.checked = state.presetBoostEnabled;
    if (badge) {
      badge.textContent = state.presetBoostEnabled ? "运行中" : "未开启";
      badge.classList.toggle("on", state.presetBoostEnabled);
    }

    if (status) {
      const truth = readPresetGroundTruth();
      const st = sortableHandleOpt.status();
      const sw = presetEngine.lastSwitch;
      if (!state.presetBoostEnabled) {
        status.textContent = sw
          ? `关闭状态 · 当前 ${truth.promptCount} 条 · 上次测速(${sw.prevPromptCount}→${sw.promptCount}条) ${fmtShort(sw.totalMs)} · Sortable ${fmtShort(sw.sortableMs)}`
          : `关闭状态 · 当前 ${truth.promptCount} 条提示词（可先用顶部「预设切换」模式测关闭耗时，再勾选开启对比）`;
      } else {
        const sortTag = st.active
          ? st.externalDetected
            ? "排序:外部协同"
            : `排序合批×${st.calls}`
          : "排序:原生";
        if (sw) {
          const companionNote = (sw.reloadChatCalls || sw.settingsSaveCalls) ? ` · 重载${sw.reloadChatCalls || 0}/写盘${sw.settingsSaveCalls || 0}` : "";
          status.textContent = `上次 ${sw.prevPromptCount}→${sw.promptCount}条「${sw.presetName}」：${fmtShort(sw.totalMs)}（Sortable ${sw.sortableCalls}次/${fmtShort(sw.sortableMs)}${sw.maxLongTaskMs >= 50 ? ` · 最长卡顿 ${fmtShort(sw.maxLongTaskMs)}` : ""}）· ${sortTag}${companionNote}`;
        } else {
          status.textContent = `已生效（当前 ${truth.promptCount} 条提示词）· ${st.reason} · Token缓存 ${state.tokCacheMap.size}条`;
        }
      }
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     § 归因与环境快照
  ══════════════════════════════════════════════════════════════════ */

  function describeEventName(eventName) {
    const raw = String(eventName || "");
    const lower = raw.toLowerCase();
    if (EVENT_DESC_MAP[raw]) return `${EVENT_DESC_MAP[raw]} (${raw})`;
    if (EVENT_DESC_MAP[lower]) return `${EVENT_DESC_MAP[lower]} (${raw})`;
    return raw || "unknown";
  }

  function describeEventShort(eventName) {
    const raw = String(eventName || "");
    const lower = raw.toLowerCase();
    return EVENT_DESC_MAP[raw] || EVENT_DESC_MAP[lower] || raw || "unknown";
  }

  function parseExtFromPathname(pathname) {
    const clean = String(pathname || "").split("?")[0].split("#")[0];
    let m = clean.match(/\/scripts\/extensions\/third-party\/([^/]+)\/(.+)$/i);
    if (m) {
      const folder = decodeURIComponent(m[1]);
      return {
        extLabel: `第三方扩展: ${folder}`,
        shortPath: `third-party/${folder}/${decodeURIComponent(m[2])}`,
        priority: 1,
      };
    }
    m = clean.match(/\/scripts\/extensions\/([^/]+)\/(.+)$/i);
    if (m) {
      const folder = decodeURIComponent(m[1]);
      return {
        extLabel: `内置扩展: ${folder}`,
        shortPath: `extensions/${folder}/${decodeURIComponent(m[2])}`,
        priority: 2,
      };
    }
    m = clean.match(/\/scripts\/(.+)$/i);
    if (m) {
      const rest = decodeURIComponent(m[1]);
      const base = rest.split("/").pop();
      return {
        extLabel: `酒馆核心: ${base}`,
        shortPath: `scripts/${rest}`,
        priority: 3,
      };
    }
    if (/\/script\.js$/i.test(clean)) {
      return {
        extLabel: "酒馆主脚本 (script.js)",
        shortPath: "script.js",
        priority: 4,
      };
    }
    const base = clean.split("/").pop() || clean;
    return {
      extLabel: `脚本: ${base}`,
      shortPath: clean.replace(/^\//, ""),
      priority: 5,
    };
  }

  function parseStackCaller(stackStr) {
    if (!stackStr) return null;
    const lines = String(stackStr).split(/\r?\n/);
    const origin = WIN.location.origin;
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line || /eventemitter|st-load-timer-01|Freesia-Turbo|freesia-turbo|turbo-suite\.js|internal-analyzers\.js|regex-shield\.js/i.test(line)) continue;
      // 匹配 http(s)://.../xxx.js:行:列
      const m = line.match(/(https?:\/\/[^\s)]+?\.m?js(?:\?[^\s):]*)?):(\d+):(\d+)/i);
      if (m) {
        try {
          const u = new URL(m[1]);
          if (u.origin === origin) {
            // 跳过第三方基础库（如 lib/jquery-3.5.1.min.js、lodash 等），绝不把 jQuery 错认成脚本归属！
            if (VENDOR_SKIP_RE.test(u.pathname)) continue;
            const info = parseExtFromPathname(u.pathname);
            return {
              extLabel: info.extLabel,
              sourcePath: `${info.shortPath}:${m[2]}`,
              line: Number(m[2]),
            };
          }
        } catch (_) {}
      }
      if (/blob:|about:srcdoc|<anonymous>/i.test(line)) {
        // 继续找更外层有没有明确文件，没有的话稍后回退 iframe/动态脚本检测
      }
    }
    return null;
  }

  function installEventRegTracker(origin = "boot") {
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    if (!es) return false;

    const methods = ["on", "once", "makeFirst", "makeLast"];
    if (state.regTrackerTargetEs && state.regTrackerTargetEs !== es) {
      state.regTrackerMethods = Object.create(null);
    }
    state.regTrackerTargetEs = es;

    const incompleteMethods = [];
    let anyInstalled = false;

    for (const m of methods) {
      if (typeof es[m] !== "function") continue;
      const entry = state.regTrackerMethods[m];

      // 1. 当前方法仍是本扩展 wrapper：幂等激活，不叠加第二层
      if (entry && es[m] === entry.wrapper) {
        entry.active = true;
        entry.status = "installed";
        anyInstalled = true;
        continue;
      }

      // 2. 第三方包装链中仍保留旧 wrapper 且外层未发生不可知变化：仅重新激活内层 wrapper，不套第二层、不覆盖第三方
      if (
        entry &&
        entry.status === "dormant_in_chain" &&
        entry.externalObservedFn &&
        es[m] === entry.externalObservedFn
      ) {
        entry.active = true;
        entry.status = "active_in_chain";
        anyInstalled = true;
        continue;
      }

      // 3. 曾处于链中但当前方法已是激活态且外层未变：幂等保持
      if (
        entry &&
        entry.status === "active_in_chain" &&
        entry.externalObservedFn &&
        es[m] === entry.externalObservedFn
      ) {
        entry.active = true;
        anyInstalled = true;
        continue;
      }

      // 4. 外层已被进一步替换，无法确认旧 wrapper 是否仍在链内：保守策略，不盲目二次包装，标记归因不完整
      if (
        entry &&
        (entry.status === "dormant_in_chain" ||
          entry.status === "active_in_chain" ||
          entry.status === "external_unknown") &&
        es[m] !== entry.orig
      ) {
        entry.active = false;
        entry.status = "external_unknown";
        incompleteMethods.push(m);
        continue;
      }

      // 5. 首次安装或该项已恢复原始方法：独立安装本方法 wrapper
      const orig = es[m];
      const newEntry = {
        orig,
        wrapper: null,
        status: "installed",
        active: true,
        externalObservedFn: null,
      };
      const wrapped = function (eventName, listener, ...rest) {
        if (
          state.regTrackerActive &&
          newEntry.active &&
          typeof listener === "function" &&
          listener !== state.chatChangedHandler &&
          listener !== vEngine.stEventHandler &&
          !state.regMetaByFn.has(listener)
        ) {
          let caller = null, mobileHint = "";
          try {
            const stack = new Error().stack;
            caller = parseStackCaller(stack);
            if (!caller && (WIN.__TAURITAVERN__ || WIN.__TAURITAVERN_HOST__) &&
                (eventName === "message_received" || eventName === "character_message_rendered"))
              mobileHint = localRegistrationHint(stack, WIN.location);
          } catch (_) {}
          state.regMetaByFn.set(listener, {
            mobileHint,
            extLabel: caller?.extLabel || "",
            sourcePath: caller?.sourcePath || "",
            line: caller?.line || null,
            method: m,
            eventName: String(eventName || ""),
            registeredAt: nowTimeStr(),
          });
        }
        return orig.call(this, eventName, listener, ...rest);
      };
      newEntry.wrapper = wrapped;
      state.regTrackerMethods[m] = newEntry;
      es[m] = wrapped;
      anyInstalled = true;
    }

    state.regTrackerInstalled = anyInstalled;
    state.regTrackerActive = anyInstalled;
    state.regTrackerIncompleteMethods = incompleteMethods;
    if (incompleteMethods.length > 0) {
      state.regTrackerHistoryIncomplete = true;
    }
    if (origin === "boot") {
      state.regTrackerInstalledDuringBoot = true;
    } else if (!state.regTrackerInstalledDuringBoot) {
      state.regTrackerHistoryIncomplete = true;
    }
    state.regTrackerRestoreReport = { restored: [], skippedThirdParty: [] };
    return anyInstalled;
  }

  function removeEventRegTracker() {
    state.regTrackerActive = false;
    const es = state.regTrackerTargetEs || getSTContext()?.eventSource;
    const methodsMap = state.regTrackerMethods || {};
    const restored = [];
    const skippedThirdParty = [];

    for (const [m, entry] of Object.entries(methodsMap)) {
      if (!entry || entry.status === "uninstalled") continue;
      entry.active = false;
      if (es && es[m] === entry.wrapper) {
        es[m] = entry.orig;
        entry.status = "uninstalled";
        entry.externalObservedFn = null;
        restored.push(m);
      } else if (es && es[m] === entry.orig) {
        entry.status = "uninstalled";
        entry.externalObservedFn = null;
      } else {
        // 第三方扩展后来又套了一层 wrapper：绝不强行覆盖，保留外部包装链并记录外层引用
        const prevObs = entry.externalObservedFn;
        const curFn = es ? es[m] : null;
        if (entry.status === "external_unknown" || (prevObs && curFn && prevObs !== curFn)) {
          entry.status = "external_unknown";
        } else {
          entry.status = "dormant_in_chain";
          entry.externalObservedFn = curFn;
        }
        skippedThirdParty.push({ method: m, reason: "third-party-wrapper-detected" });
      }
    }

    state.regTrackerRestoreReport = { restored, skippedThirdParty };
    if (skippedThirdParty.length === 0) {
      state.regTrackerMethods = Object.create(null);
      state.regTrackerTargetEs = null;
      state.regTrackerInstalled = false;
    } else {
      log("EventSource 部分方法存在第三方后续包装器，已保留外部包装链并将本层降级为直通", skippedThirdParty);
    }
    return state.regTrackerRestoreReport;
  }

  function getRegTrackerStatus() {
    const methods = {};
    for (const [m, e] of Object.entries(state.regTrackerMethods || {})) {
      methods[m] = {
        status: e.status,
        active: Boolean(e.active),
        hasExternalWrapper: e.status === "dormant_in_chain" || e.status === "active_in_chain" || e.status === "external_unknown",
      };
    }
    return {
      installed: Boolean(state.regTrackerInstalled),
      active: Boolean(state.regTrackerActive),
      installedDuringBoot: Boolean(state.regTrackerInstalledDuringBoot),
      historyIncomplete: Boolean(state.regTrackerHistoryIncomplete),
      incompleteMethods: state.regTrackerIncompleteMethods.slice(),
      methods,
      restoreReport: {
        restored: state.regTrackerRestoreReport.restored.slice(),
        skippedThirdParty: state.regTrackerRestoreReport.skippedThirdParty.slice(),
      },
    };
  }

  /* ══════════════════════════════════════════════════════════════════
     § 性能炸弹诊断警报 + 可选「单点切聊静默手术刀」(Listener Shield)
     - 零常驻开销：无规则时不安装任何监听/定时器；炸弹分析仅在测速结算期执行
     - 精准手术刀：按「来源 + 源码哈希」仅静默目标 CHAT_CHANGED 回调，不动同捆绑包其他脚本与 MESSAGE_RECEIVED
  ══════════════════════════════════════════════════════════════════ */

  function hashStrFnv1a(str) {
    let h = 0x811c9dc5;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  }

  function normalizeFnSrcForHash(fn) {
    try {
      const realFn = getUnwrappedListener(fn);
      return Function.prototype.toString
        .call(realFn)
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/\/\/[^\n]*/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    } catch (_) {
      return "";
    }
  }

  const SHIELD_RULE_VERSION = 2;
  let shieldHookTokenSeq = 0;

  function hashStrDjb2Xor(str) {
    let h = 5381;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) {
      h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  }

  function computeFullSourceDigest(normSrc) {
    const s = String(normSrc || "");
    const h1 = hashStrFnv1a(s);
    const h2 = hashStrDjb2Xor(s);
    const midStart = Math.max(0, Math.floor(s.length / 2) - 120);
    const hMid = s.length > 320 ? hashStrFnv1a(s.slice(midStart, midStart + 240)) : "00000000";
    const hTail = s.length > 240 ? hashStrDjb2Xor(s.slice(-240)) : "00000000";
    return `${h1}_${h2}_${hMid}_${hTail}_L${s.length}`;
  }

  const CORE_ST_FN_NAMES = new Set([
    "checkForCreatorNotesStyles",
    "processChatSlashCommands",
    "autoSelectPreset",
    "checkCharEmbeddedRegexScripts",
    "executeIfReadyElseQueue",
    "loadWorldInfo",
    "updateChatMetadata",
    "onChatChanged",
    "syncPersona",
    "setPersonaDescription",
    "loadBackground",
    "initQuickReplies",
  ]);

  function isCoreSourcePath(sourcePath, extLabel = "", fnName = "", normSrc = "") {
    const sp = String(sourcePath || "").trim();
    const lbl = String(extLabel || "").trim();
    const fn = String(fnName || "").trim();
    const src = String(normSrc || "").trim();
    if (/iframe\(|tavern-helper\(/i.test(sp)) return false;
    // 1. 酒馆核心脚本与所有内置扩展（scripts/... 与 extensions/... 非 third-party）全部受保护，禁止静默！
    if (/^(?:scripts\/(?!extensions\/third-party\/)|extensions\/(?!third-party\/)|script\.js(?::|$)|lib\/)/i.test(sp)) {
      return true;
    }
    if (/^(?:酒馆核心:|酒馆主脚本|内置扩展:)/.test(lbl)) {
      return true;
    }
    // 2. 尚未匹配到路径但可确认为酒馆原生的核心监听函数
    if (fn && CORE_ST_FN_NAMES.has(fn) && !/third-party\//i.test(sp)) {
      return true;
    }
    if (
      !sp &&
      (/lastGenerationType(?:Value)?\s*=\s*['"]['"]/.test(src) ||
        /chat_metadata\[METADATA_KEY\]\s*&&\s*world_names\.includes/.test(src) ||
        /selected_group\s*\|\|\s*this_chid\s*===\s*undefined/.test(src) ||
        /context\.chatMetadata\.script_injects/.test(src) ||
        /getPresetManager\(\).*Preset Manager/i.test(src))
    ) {
      return true;
    }
    return false;
  }

  function isTavernHelperHostBridge(sourcePath, subScriptHint = "") {
    const sp = String(sourcePath || "");
    // 酒馆助手本体（JS-Slash-Runner）的宿主桥接事件，除非已明确回溯到具体用户子脚本，否则禁止盲目静默以防破坏整个酒馆助手运行
    return /^third-party\/JS-Slash-Runner\//i.test(sp) && !subScriptHint;
  }

  function detectSharedDispatcherCallback(normSrc) {
    const s = String(normSrc || "");
    if (!s) return false;
    return (
      /\b(?:handlers|callbacks|listeners|subScripts|subHandlers|plugins)\s*\.\s*(?:forEach|map)\s*\(/i.test(s) ||
      /for\s*\(\s*(?:const|let|var)\s+[\w$]+\s+of\s+(?:handlers|callbacks|listeners|subScripts|plugins)\b/i.test(s)
    );
  }

  const GENERIC_FILENAMES_RE = /^(?:index|main|bundle|app|dist|entry|script|vendor|jquery[^/]*)\.m?js$/i;

  function extractGenuineSubScriptHint(rawSrc, fnName, regMeta = null) {
    const s = String(rawSrc || "");
    // 仅从源码真实注释头 / 显式脚本标识常量提取，绝不编造内部子脚本名，也不把 index.js / jquery.js 当子模块名
    const commentHeader =
      s.match(/\/\*[^*]*@(?:script|module|name|subscript)\s*[:=]?\s*([^\n*]{2,48})/i) ||
      s.match(/\/\/\s*@(?:script|module|name|subscript)\s*[:=]?\s*([^\n]{2,48})/i);
    if (commentHeader && commentHeader[1]) {
      return { name: commentHeader[1].trim(), evidence: "源码注释头标记" };
    }
    const constMatch = s.match(/\b(?:SCRIPT_NAME|SUB_SCRIPT_NAME|MODULE_NAME|PLUGIN_NAME)\s*=\s*['"]([^'"]{2,48})['"]/);
    if (constMatch && constMatch[1]) {
      return { name: constMatch[1].trim(), evidence: "源码显式模块常量" };
    }
    const extKeyMatch =
      s.match(/extension_settings\s*\[\s*['"]([^'"]{2,48})['"]\s*\]/) ||
      s.match(/extensionSettings\s*\[\s*['"]([^'"]{2,48})['"]\s*\]/);
    if (extKeyMatch && extKeyMatch[1]) {
      return { name: extKeyMatch[1].trim(), evidence: "extensionSettings 键名" };
    }
    if (
      regMeta?.sourcePath &&
      !VENDOR_SKIP_RE.test(regMeta.sourcePath) &&
      /\/([^/]+\.m?js)(?::\d+)?$/i.test(regMeta.sourcePath)
    ) {
      const m = regMeta.sourcePath.match(/\/([^/]+\.m?js)(?::\d+)?$/i);
      if (m && m[1] && !GENERIC_FILENAMES_RE.test(m[1])) {
        return { name: m[1], evidence: "注册调用栈文件名" };
      }
    }
    const cleanFn = String(fnName || "").replace(/^bound\s+/, "").trim();
    if (cleanFn && cleanFn !== "anonymous" && cleanFn !== "(anonymous)" && cleanFn.length >= 3 && !/^[a-z_$][0-9]?$/i.test(cleanFn)) {
      return { name: "", evidence: `具名回调:${cleanFn}` };
    }
    return { name: "", evidence: "" };
  }

  function getActiveScriptSearchIndex() {
    if (state.blackholeReport?._scriptSearchIndex?.length) {
      return state.blackholeReport._scriptSearchIndex;
    }
    // 即使尚未点击黑洞雷达，也同步扫描明文酒馆助手脚本树，立即把 MoM-COT 等回调归因回「文件夹 → 子脚本名」
    try {
      const idx = blackholeRadar.buildSyncScriptSearchIndex();
      if (idx.length > 0) return idx;
    } catch (_) {}
    return [];
  }

  function computeListenerShieldFingerprint(fn, meta = null, eventName = "") {
    const hasLiveFn = typeof fn === "function";
    const realFn = hasLiveFn ? getUnwrappedListener(fn) : null;
    const syncSource = realFn ? resolveFunctionSourceSync(realFn) : null;
    const regMeta = realFn ? state.regMetaByFn.get(realFn) : null;

    const rawFnName = String(realFn?.name || meta?.fnName || "").trim();
    const isAnon =
      !rawFnName ||
      rawFnName === "anonymous" ||
      rawFnName === "(anonymous)" ||
      rawFnName === "bound ";
    const fnName = isAnon ? "(anonymous)" : rawFnName;

    const normSrc = realFn ? normalizeFnSrcForHash(realFn) : "";
    const isNativeCode = !normSrc || /\{\s*\[native code\]\s*\}/.test(normSrc);
    const srcDigest = hasLiveFn && !isNativeCode ? computeFullSourceDigest(normSrc) : "";
    const srcHash = srcDigest ? srcDigest.slice(0, 8) : "";

    // 先用酒馆助手脚本树回溯匹配（能把 jQuery/eval/Blob 包裹的匿名回调精准落回「文件夹 → 子脚本名」）
    const treeHit =
      hasLiveFn && !isNativeCode
        ? blackholeRadar.matchCallbackToScriptIndex(normSrc, getActiveScriptSearchIndex())
        : null;

    const rawSyncPath = syncSource?.sourcePath && !VENDOR_SKIP_RE.test(syncSource.sourcePath) ? syncSource.sourcePath : "";
    const rawRegPath = regMeta?.sourcePath && !VENDOR_SKIP_RE.test(regMeta.sourcePath) ? regMeta.sourcePath : "";
    const treeSourcePath = treeHit ? `tavern-helper(${treeHit.folder}/${treeHit.scriptName})` : "";

    const sourcePath = String(
      treeSourcePath || rawSyncPath || rawRegPath || meta?.sourcePath || ""
    ).trim();
    const regLoc = rawRegPath
      ? `${rawRegPath}${regMeta.line ? `:${regMeta.line}` : ""}`
      : String(meta?.regLoc || "").trim();
    const ownerTag = String(
      (treeHit ? `酒馆助手脚本包: ${treeHit.folder}` : "") ||
        (!VENDOR_SKIP_RE.test(syncSource?.sourcePath || "") ? syncSource?.extLabel : "") ||
        (!VENDOR_SKIP_RE.test(regMeta?.sourcePath || "") ? regMeta?.extLabel : "") ||
        meta?.extLabel ||
        meta?.guess ||
        ""
    )
      .replace(/\s*\/\s*函数:.*$/, "")
      .trim();

    const ccKey = getSTContext()?.event_types?.CHAT_CHANGED || "chat_id_changed";
    const evKey = String(eventName || meta?.eventName || ccKey).trim();

    const isCrossRealmOnly = sourcePath === "iframe(cross-realm)";
    const isEvalOrBlob = /^(?:eval|blob:|anonymous|VM\d+)/i.test(sourcePath);
    const hasStableSource = Boolean((sourcePath && !isCrossRealmOnly && !isEvalOrBlob) || regLoc);
    const sharedDispatcherSuspected = hasLiveFn && !isNativeCode ? detectSharedDispatcherCallback(normSrc) : false;
    const isCore = isCoreSourcePath(sourcePath, ownerTag, fnName, normSrc);
    const isBridge = isTavernHelperHostBridge(sourcePath, treeHit?.scriptName || meta?.subScriptHint || "");

    let identityStatus = "unique";
    let blockReason = "";
    if (!hasLiveFn) {
      identityStatus = "unverifiable";
      blockReason = "缺少真实监听器函数引用，仅凭报告文本或源码片段不允许执行静默";
    } else if (isNativeCode) {
      identityStatus = "ambiguous";
      blockReason = "原生或 bound 函数源码不可见，无法安全校验唯一身份";
    } else if (isCore) {
      identityStatus = "core_protected";
      blockReason = "酒馆核心或内置扩展监听器受保护，禁止单点静默";
    } else if (isBridge) {
      identityStatus = "bridge_protected";
      blockReason = "酒馆助手本体桥接监听受保护（静默可能导致所有助手脚本失效），仅允许静默具体子脚本回调";
    } else if (sharedDispatcherSuspected) {
      identityStatus = "shared_dispatcher";
      blockReason = "多个内部逻辑共用同一个 EventSource 回调，无法在当前监听器层级单独隔离其中一个子逻辑";
    } else if (!hasStableSource) {
      identityStatus = "ambiguous";
      blockReason = isAnon
        ? "匿名函数且缺少稳定脚本/iframe 来源，存在误静默风险"
        : "缺少稳定的脚本路径或具名 iframe 身份，为防止跨扩展同名冲突禁止自动静默";
    } else if (isAnon && normSrc.length < 28) {
      identityStatus = "ambiguous";
      blockReason = "匿名函数体过短且缺乏区分特征，无法保证跨重启唯一匹配";
    }

    const scopeKey = hashStrFnv1a(`${evKey}|${sourcePath}|${regLoc}|${ownerTag}`);
    const id =
      identityStatus === "unique"
        ? `v2:${scopeKey}:${srcDigest}:${fnName}`
        : `${identityStatus}:${scopeKey}:${srcDigest || "nosrc"}:${fnName}`;

    return {
      ruleVersion: SHIELD_RULE_VERSION,
      id,
      eventName: evKey,
      srcHash,
      srcDigest,
      srcLen: normSrc.length,
      fnName,
      isAnon,
      ownerTag,
      sourcePath,
      regLoc,
      normSrc,
      hasLiveFn,
      identityStatus,
      blockReason,
      sharedDispatcherSuspected,
    };
  }

  function saveShieldRules() {
    saveJsonPref(STORAGE_KEY_SHIELD, { version: SHIELD_RULE_VERSION, rules: state.shieldRules });
  }

  function isListenerShieldedById(ruleId) {
    return Boolean(ruleId && state.shieldRules.some((r) => r.id === ruleId && r.ruleVersion === SHIELD_RULE_VERSION));
  }

  function getShieldRuleStatus(ruleId) {
    return state.shieldRuleStatuses[ruleId] || { status: "idle", reason: "" };
  }

  function findChatChangedBucket() {
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const et = ctx?.event_types || ctx?.eventTypes || {};
    const ccKey = et.CHAT_CHANGED || "chat_id_changed";
    const eventsObj = es?.events || es?._events;
    const bucket = eventsObj?.[ccKey];
    return { ctx, es, ccKey, bucket: Array.isArray(bucket) ? bucket : null };
  }

  function analyzePerformanceBombs(listenerRuns, runRefs) {
    const fnByItem = new Map();
    for (const ref of runRefs || []) {
      if (ref?.item && typeof ref.fn === "function") fnByItem.set(ref.item, ref.fn);
    }

    // 预统计当前列表中每个候选指纹出现次数，发现同指纹多候选直接标为 ambiguous（fail closed）
    const fpByItem = new Map();
    const idCounts = new Map();
    for (const lr of listenerRuns || []) {
      const fn = fnByItem.get(lr) || null;
      const fp = computeListenerShieldFingerprint(fn, lr, lr.eventName || "");
      fpByItem.set(lr, fp);
      if (fp.identityStatus === "unique") {
        idCounts.set(fp.id, (idCounts.get(fp.id) || 0) + 1);
      }
    }

    const bombs = [];
    for (const lr of listenerRuns || []) {
      const fp = fpByItem.get(lr);
      let identityStatus = fp.identityStatus;
      let shieldBlockReason = fp.blockReason;
      if (identityStatus === "unique" && (idCounts.get(fp.id) || 0) > 1) {
        identityStatus = "ambiguous";
        shieldBlockReason = `同事件中存在 ${idCounts.get(fp.id)} 个指纹完全相同的候选监听器，无法唯一隔离`;
      }

      lr.shieldId = fp.id;
      lr.shieldRuleVersion = fp.ruleVersion;
      lr.shieldIdentityStatus = identityStatus;
      lr.shieldBlockReason = shieldBlockReason;
      lr.isCoreScript = isCoreSourcePath(fp.sourcePath || lr.sourcePath || "", fp.ownerTag || lr.extLabel || "", fp.fnName || lr.fnName || "", fp.normSrc || lr.snippet || "");
      lr.isolatableAtListenerLevel = identityStatus !== "shared_dispatcher";
      lr.canShield = Boolean(
        !lr.isCoreScript &&
        identityStatus === "unique" &&
        fp.hasLiveFn &&
        (lr.syncMs >= 80 || lr.totalMs >= 180)
      );

      const src = fp.normSrc || String(lr.snippet || "");
      const measuredFacts = [];
      const sourceEvidence = [];
      const inferredRisks = [];
      const reasons = [];
      const tags = [];

      const evLabel = lr.eventName === "chat_id_changed" ? "CHAT_CHANGED" : lr.eventName || "CHAT_CHANGED";
      const sourceDesc = fp.sourcePath || lr.sourcePath || "来源未明";
      measuredFacts.push(
        `事件 ${evLabel} · 回调 ${fp.fnName} · 来源 ${sourceDesc} · 实测同步耗时 ${fmtShort(lr.syncMs)} / 总耗时 ${fmtShort(lr.totalMs)}`
      );

      if (
        /\bprocessAllMessages\s*\(|\bscanAllMessages\s*\(|\bchat\.forEach\s*\(|for\s*\([^)]*\bchat\.length\b/i.test(src) ||
        (/processAll/i.test(src) && lr.syncMs >= 80)
      ) {
        const matchedTok = (src.match(/\b(?:processAllMessages|scanAllMessages|chat\.forEach|chat\.length|processAll\w*)\b/i) || ["批量消息处理"])[0];
        tags.push("疑似切聊全量扫楼");
        sourceEvidence.push(`源码静态命中 \`${matchedTok}\``);
        inferredRisks.push("疑似在切聊阶段同步处理大量历史消息（静态特征提示，实际遍历范围与开销需结合上方实测耗时判断）");
        reasons.push(`源码命中 \`${matchedTok}\`，疑似在切聊期同步处理大量历史消息（静态线索，非直接复杂度证明）`);
      }

      const hasNestedQuantifier = /\(\?:<[^>]+>\)\?\s*\(\[\\s\\S\]\+\)|\(\.\*\)\+|\(\.\+\)\+|\(\[\\s\\S\]\*\)\+/i.test(src);
      const hasDynamicRegex = /createRegexFromInput|new\s+RegExp\s*\(/i.test(src);
      if ((hasNestedQuantifier || hasDynamicRegex) && (lr.syncMs >= 80 || tags.length > 0)) {
        tags.push("疑似高危回溯正则");
        sourceEvidence.push(
          hasNestedQuantifier
            ? "源码静态命中嵌套量词/贪婪通配正则字面量特征"
            : "源码静态命中动态构造正则（new RegExp / createRegexFromInput）"
        );
        inferredRisks.push(
          "疑似存在正则回溯或重复编译风险（静态风险提示；实际算法复杂度需结合输入文本与实测耗时验证，仅凭静态正则特征不能直接断言 O(L²)）"
        );
        reasons.push("源码出现疑似高危回溯正则或动态正则构造特征（风险提示，需结合实测耗时核实）");
      }

      if (/\bsaveChat\s*\(|\bsaveSettingsDebounced\s*\(/i.test(src) && (lr.syncMs >= 50 || tags.length > 0)) {
        const matchedSave = (src.match(/\b(?:saveChat|saveSettingsDebounced)\b/i) || ["saveChat"])[0];
        tags.push("疑似切聊写盘调用");
        sourceEvidence.push(`源码静态命中 \`${matchedSave}()\``);
        inferredRisks.push("疑似在切聊期触发聊天/设置保存请求（静态线索提示，可能与读档竞争 I/O，尚不代表已证实后端 I/O 风暴）");
        reasons.push(`源码命中 \`${matchedSave}()\`，疑似切聊阶段触发保存调用（静态风险线索）`);
      }

      if (lr.syncMs >= 250) {
        tags.push(`实测主线程同步阻塞 ${fmtShort(lr.syncMs)}`);
        reasons.push(`实测在 ${evLabel} 阶段同步占用主线程 ${fmtShort(lr.syncMs)}，期间页面输入与后续绘制被阻塞`);
      } else if (!lr.isCoreScript && lr.totalMs >= 500) {
        tags.push(`实测慢监听 ${fmtShort(lr.totalMs)}`);
        reasons.push(`实测该监听在 ${evLabel} 阶段总耗时 ${fmtShort(lr.totalMs)}`);
      }

      if (reasons.length === 0) continue;

      const canShieldNow = Boolean(!lr.isCoreScript && identityStatus === "unique" && fp.hasLiveFn);
      lr.canShield = canShieldNow;
      const isBundleIframe = /iframe\(/i.test(sourceDesc) || /酒馆助手脚本\/iframe/i.test(lr.guess || "");
      const severity = lr.syncMs >= 1000 || lr.totalMs >= 1500 ? "critical" : lr.syncMs >= 250 || tags.length >= 2 ? "high" : "warn";

      let userGuidance = "";
      if (lr.isCoreScript) {
        userGuidance = "该耗时来自酒馆核心模块，建议优先使用对应延迟开关，禁止直接静默核心监听器。";
      } else if (identityStatus === "shared_dispatcher") {
        userGuidance = "多个内部逻辑共用同一个 EventSource 回调，当前监听器层级无法单独静默其中一个内部子脚本；如需处理请到原脚本配置内排查。";
      } else if (!canShieldNow) {
        userGuidance = `当前监听器身份未达到安全隔离条件（${shieldBlockReason || "来源或身份不唯一"}），已禁止自动单点静默以防误伤其他功能。`;
      } else if (isBundleIframe) {
        userGuidance =
          "该慢监听位于合成脚本包/iframe 内。单点静默仅跳过此条 CHAT_CHANGED 切聊回调，不影响同包其他子脚本与 MESSAGE_RECEIVED/流式处理；注意：静默后可能影响该回调原本承担的切聊初始化或同步功能，随时可恢复。";
      } else {
        userGuidance =
          "单点静默仅跳过此条 CHAT_CHANGED 切聊回调，不影响该扩展的其他监听与新消息处理；注意：可能影响该回调原本承担的切聊功能，随时可一键恢复。";
      }

      bombs.push({
        shieldId: fp.id,
        ruleVersion: fp.ruleVersion,
        eventName: fp.eventName,
        index: lr.index,
        owner: lr.guess,
        containerSource: lr.containerSource || fp.ownerTag || "",
        subScriptHint: lr.subScriptHint || "",
        attributionConfidence: lr.attributionConfidence || "low",
        attributionEvidence: Array.isArray(lr.attributionEvidence) ? lr.attributionEvidence.slice() : [],
        attributionLimitations: Array.isArray(lr.attributionLimitations) ? lr.attributionLimitations.slice() : [],
        isolatableAtListenerLevel: lr.isolatableAtListenerLevel,
        fnName: fp.fnName,
        sourcePath: fp.sourcePath || lr.sourcePath || "",
        regLoc: fp.regLoc || "",
        srcDigest: fp.srcDigest || "",
        snippet: lr.snippet || "",
        syncMs: lr.syncMs,
        totalMs: lr.totalMs,
        severity,
        isCoreScript: lr.isCoreScript,
        isBundleIframe,
        identityStatus,
        shieldBlockReason,
        canShield: canShieldNow,
        shielded: isListenerShieldedById(fp.id),
        tags,
        measuredFacts,
        sourceEvidence,
        inferredRisks,
        reasons,
        userGuidance,
      });
    }

    bombs.sort((a, b) => b.syncMs - a.syncMs || b.totalMs - a.totalMs);
    return bombs;
  }

  function applyListenerShieldRules() {
    if (state.cleaned || !Array.isArray(state.shieldRules) || state.shieldRules.length === 0) {
      return { applied: 0, matched: [], unmatched: [], ambiguous: [], legacyNeedsReconfirm: [] };
    }
    const { ccKey, bucket } = findChatChangedBucket();
    if (!bucket || bucket.length === 0) {
      for (const r of state.shieldRules) {
        state.shieldRuleStatuses[r.id] = {
          status: r.ruleVersion === SHIELD_RULE_VERSION ? "unmatched" : "legacy_reconfirm_required",
          reason: r.ruleVersion === SHIELD_RULE_VERSION ? "当前 CHAT_CHANGED 监听器列表为空，未找到匹配监听" : "旧版规则缺少完整来源指纹，需用户重新确认",
        };
      }
      return {
        applied: 0,
        matched: [],
        unmatched: state.shieldRules.filter((r) => r.ruleVersion === SHIELD_RULE_VERSION).map((r) => r.id),
        ambiguous: [],
        legacyNeedsReconfirm: state.shieldRules.filter((r) => r.ruleVersion !== SHIELD_RULE_VERSION).map((r) => r.id),
      };
    }

    const activeV2Rules = [];
    const legacyNeedsReconfirm = [];
    for (const r of state.shieldRules) {
      if (!r || r.ruleVersion !== SHIELD_RULE_VERSION || !r.srcDigest || !r.sourcePath) {
        state.shieldRuleStatuses[r?.id || ""] = {
          status: "legacy_reconfirm_required",
          reason: "旧版规则缺少完整身份指纹，禁止自动套用，请重新测速确认",
        };
        if (r?.id) legacyNeedsReconfirm.push(r.id);
        continue;
      }
      if (r.eventName && r.eventName !== ccKey) {
        state.shieldRuleStatuses[r.id] = {
          status: "unmatched",
          reason: `规则仅针对 ${r.eventName}，与当前 ${ccKey} 不匹配`,
        };
        continue;
      }
      activeV2Rules.push(r);
    }

    // 第一遍：收集所有候选并按规则统计命中槽位，确保严格唯一性（fail closed）
    const candidatesByRule = new Map(activeV2Rules.map((r) => [r.id, []]));
    const alreadyHookedByRule = new Map();

    for (let i = 0; i < bucket.length; i++) {
      const fn = bucket[i];
      if (typeof fn !== "function" || isOwnScriptListener(fn)) continue;
      if (fn.__ftShieldMuted && fn.__ftShieldRuleId && fn.__ftShieldActive !== false) {
        alreadyHookedByRule.set(fn.__ftShieldRuleId, (alreadyHookedByRule.get(fn.__ftShieldRuleId) || 0) + 1);
        continue;
      }
      const realFn = getUnwrappedListener(fn);
      const fp = computeListenerShieldFingerprint(realFn, null, ccKey);
      if (fp.identityStatus !== "unique") continue;
      if (candidatesByRule.has(fp.id)) {
        candidatesByRule.get(fp.id).push({ index: i, fn, realFn, fp });
      }
    }

    let applied = 0;
    const matched = [];
    const unmatched = [];
    const ambiguous = [];

    for (const rule of activeV2Rules) {
      const alreadyCount = alreadyHookedByRule.get(rule.id) || 0;
      const cands = candidatesByRule.get(rule.id) || [];
      const totalMatched = alreadyCount + cands.length;

      if (totalMatched === 0) {
        state.shieldRuleStatuses[rule.id] = {
          status: "unmatched",
          reason: "未在当前 CHAT_CHANGED 监听器中找到完全匹配的目标函数",
        };
        unmatched.push(rule.id);
        continue;
      }

      if (totalMatched > 1) {
        // 发现多个不同候选匹配：fail closed，绝不全部静默！
        state.shieldRuleStatuses[rule.id] = {
          status: "ambiguous",
          reason: `匹配到 ${totalMatched} 个相同指纹候选监听器，为避免误伤已拒绝自动静默`,
        };
        ambiguous.push(rule.id);
        continue;
      }

      if (alreadyCount === 1 && cands.length === 0) {
        state.shieldRuleStatuses[rule.id] = { status: "matched", reason: "已生效" };
        matched.push(rule.id);
        continue;
      }

      const { index, fn: origFn, realFn } = cands[0];
      if (bucket[index] !== origFn) continue;

      const hookToken = `ft-shield-hook-${++shieldHookTokenSeq}`;
      const hookRec = {
        token: hookToken,
        bucket,
        wrappedFn: null,
        origFn,
        realFn,
        ruleId: rule.id,
        active: true,
      };
      const mutedFn = function (...args) {
        if (!hookRec.active || !isListenerShieldedById(rule.id) || state.cleaned) {
          return origFn.apply(this, args);
        }
        return undefined;
      };
      try {
        Object.defineProperty(mutedFn, "name", {
          value: origFn.name || rule.fnName || "shielded",
          configurable: true,
        });
      } catch (_) {}
      mutedFn.__ftShieldMuted = true;
      mutedFn.__ftShieldRuleId = rule.id;
      mutedFn.__ftShieldHookToken = hookToken;
      mutedFn.__ftShieldActive = true;
      mutedFn.__ftOriginalListener = realFn;

      hookRec.wrappedFn = mutedFn;
      bucket[index] = mutedFn;
      state.shieldActiveHooks.push(hookRec);
      state.shieldRuleStatuses[rule.id] = { status: "matched", reason: "已单点静默" };
      matched.push(rule.id);
      applied += 1;
    }

    return { applied, matched, unmatched, ambiguous, legacyNeedsReconfirm };
  }

  function ensureListenerShieldGuard() {
    const validRules = Array.isArray(state.shieldRules)
      ? state.shieldRules.filter((r) => r && r.ruleVersion === SHIELD_RULE_VERSION)
      : [];
    if (state.cleaned || validRules.length === 0) {
      removeListenerShieldGuardOnly();
      if (Array.isArray(state.shieldRules) && state.shieldRules.length > 0) {
        applyListenerShieldRules();
      }
      return { applied: 0, matched: [], unmatched: [], ambiguous: [], legacyNeedsReconfirm: [] };
    }
    const applyRep = applyListenerShieldRules();
    if (state.shieldGuardSub && state.shieldGuardToken?.alive) return applyRep;

    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const et = ctx?.event_types || ctx?.eventTypes || {};
    const ccKey = et.CHAT_CHANGED || "chat_id_changed";
    if (!es) return applyRep;

    const guardToken = { alive: true, createdAt: Date.now() };
    const guardFn = () => {
      if (!guardToken.alive || state.cleaned || state.shieldRules.length === 0) return;
      applyListenerShieldRules();
    };
    guardFn.__ftShieldGuard = true;
    guardFn.__ftGuardToken = guardToken;

    if (typeof es.makeFirst === "function") {
      es.makeFirst(ccKey, guardFn);
    } else if (typeof es.on === "function") {
      es.on(ccKey, guardFn);
    } else {
      return applyRep;
    }
    state.shieldGuardToken = guardToken;
    state.shieldGuardSub = [ccKey, guardFn];
    return applyRep;
  }

  function removeListenerShieldGuardOnly() {
    // 先永久杀死当前 guardToken，即使外部修改导致无法物理移除，旧 guard 也永不再触发
    if (state.shieldGuardToken) {
      state.shieldGuardToken.alive = false;
    }
    if (!state.shieldGuardSub) {
      state.shieldGuardToken = null;
      return { removed: false, retiredInPlace: false };
    }
    const [ccKey, guardFn] = state.shieldGuardSub;
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const removeFn = es?.removeListener || es?.off;
    let removed = false;
    if (es && typeof removeFn === "function") {
      try {
        removeFn.call(es, ccKey, guardFn);
        const curBucket = (es.events || es._events)?.[ccKey];
        removed = !Array.isArray(curBucket) || !curBucket.includes(guardFn);
      } catch (_) {
        removed = false;
      }
    }
    if (!removed) {
      state.shieldRetiredGuards.push({ eventName: ccKey, token: state.shieldGuardToken, retiredAt: Date.now() });
    }
    state.shieldGuardSub = null;
    state.shieldGuardToken = null;
    return { removed, retiredInPlace: !removed };
  }

  function restoreShieldHooksByRuleId(ruleId = null) {
    const remaining = [];
    let restored = 0;
    let relocated = 0;
    let missingFromBucket = 0;
    let skipped = 0;

    const { bucket: currentBucket } = findChatChangedBucket();
    const matchHookSlot = (h) => (fn) => fn === h.wrappedFn || (fn && fn.__ftShieldHookToken === h.token);

    for (const h of state.shieldActiveHooks) {
      if (ruleId !== null && h.ruleId !== ruleId) {
        remaining.push(h);
        continue;
      }
      // 无论物理槽位是否仍存在，首先永久停用该 wrapper 使其退化为直通
      h.active = false;
      if (h.wrappedFn) h.wrappedFn.__ftShieldActive = false;

      let restoredThis = false;
      try {
        const matcher = matchHookSlot(h);
        const bucketReplaced = Boolean(Array.isArray(currentBucket) && currentBucket !== h.bucket);

        // 1. 若当前 EventSource 监听器数组与原数组不同，优先在当前有效数组中通过唯一 hookToken 精准定位恢复
        if (bucketReplaced) {
          const curIdx = currentBucket.findIndex(matcher);
          if (curIdx !== -1) {
            currentBucket[curIdx] = h.origFn;
            restored += 1;
            relocated += 1;
            restoredThis = true;
            // 同步清理旧数组中遗留的同 token 失效 wrapper（不重复计入 restored，不触碰其他监听器）
            if (Array.isArray(h.bucket)) {
              const oldIdx = h.bucket.findIndex(matcher);
              if (oldIdx !== -1) h.bucket[oldIdx] = h.origFn;
            }
          } else if (Array.isArray(h.bucket)) {
            // 2. 只有当前数组无法定位时，才检查旧数组
            const oldIdx = h.bucket.findIndex(matcher);
            if (oldIdx !== -1) {
              h.bucket[oldIdx] = h.origFn;
              restored += 1;
              restoredThis = true;
            }
          }
        } else if (Array.isArray(currentBucket)) {
          // 3. 原数组与当前数组相同（包含原地重排情况），按唯一 token 定位恢复
          const idx = currentBucket.findIndex(matcher);
          if (idx !== -1) {
            currentBucket[idx] = h.origFn;
            restored += 1;
            restoredThis = true;
          }
        } else if (Array.isArray(h.bucket)) {
          const oldIdx = h.bucket.findIndex(matcher);
          if (oldIdx !== -1) {
            h.bucket[oldIdx] = h.origFn;
            restored += 1;
            restoredThis = true;
          }
        }

        if (!restoredThis) {
          missingFromBucket += 1;
        }
      } catch (_) {
        skipped += 1;
      }
    }

    state.shieldActiveHooks = remaining;
    state.shieldLastRestoreReport = { restored, relocated, missingFromBucket, skipped };
    return state.shieldLastRestoreReport;
  }

  function removeAllListenerShieldHooks() {
    const guardReport = removeListenerShieldGuardOnly();
    const hookReport = restoreShieldHooksByRuleId(null);
    return { guardReport, hookReport };
  }

  function toggleListenerShieldRule({ id, owner, fnName, sourcePath, regLoc, srcDigest, snippet, eventName, fn } = {}) {
    if (!id) return { active: false, rejected: true, reason: "缺少规则标识" };
    const existIdx = state.shieldRules.findIndex((r) => r.id === id);
    if (existIdx !== -1) {
      state.shieldRules.splice(existIdx, 1);
      delete state.shieldRuleStatuses[id];
      saveShieldRules();
      const restoreReport = restoreShieldHooksByRuleId(id);
      if (state.shieldRules.length === 0) removeListenerShieldGuardOnly();
      return { active: false, restoreReport };
    }

    // Fail-closed 校验：拒绝 ambiguous / unverifiable / core / shared_dispatcher ID
    if (!String(id).startsWith("v2:")) {
      return {
        active: false,
        rejected: true,
        reason: "该监听器无法唯一识别或受保护，已拒绝启用自动单点静默（fail closed）",
      };
    }

    const { ccKey, bucket } = findChatChangedBucket();
    const targetEv = String(eventName || ccKey);
    if (targetEv !== ccKey) {
      return {
        active: false,
        rejected: true,
        reason: `单点静默仅允许作用于 ${ccKey}，不允许拦截 ${targetEv}`,
      };
    }

    // 在当前真实 CHAT_CHANGED 监听器桶中核验真实函数引用及唯一性（禁止仅凭文本/无引用静默）
    let matchedCandidates = [];
    if (typeof fn === "function") {
      const fp = computeListenerShieldFingerprint(fn, { sourcePath, regLoc, extLabel: owner, fnName }, ccKey);
      if (fp.identityStatus !== "unique" || fp.id !== id) {
        return {
          active: false,
          rejected: true,
          reason: fp.blockReason || "提供的监听器引用与指纹不一致",
        };
      }
    }
    if (Array.isArray(bucket)) {
      for (let i = 0; i < bucket.length; i++) {
        const cand = bucket[i];
        if (typeof cand !== "function" || isOwnScriptListener(cand)) continue;
        const realCand = getUnwrappedListener(cand);
        const fp = computeListenerShieldFingerprint(realCand, null, ccKey);
        if (fp.identityStatus === "unique" && fp.id === id) {
          matchedCandidates.push({ fn: realCand, fp });
        }
      }
    }
    if (matchedCandidates.length === 0) {
      return {
        active: false,
        rejected: true,
        status: "unmatched",
        reason: "当前 CHAT_CHANGED 监听器中未找到可验证的真实函数引用，拒绝凭文本创建静默规则",
      };
    }
    if (matchedCandidates.length > 1) {
      return {
        active: false,
        rejected: true,
        status: "ambiguous",
        reason: `当前事件中匹配到 ${matchedCandidates.length} 个相同指纹候选监听器，已 fail closed 拒绝静默`,
      };
    }

    const verifiedFp = matchedCandidates[0].fp;
    if (isCoreSourcePath(verifiedFp.sourcePath, verifiedFp.ownerTag, verifiedFp.fnName, verifiedFp.normSrc)) {
      return {
        active: false,
        rejected: true,
        status: "core_protected",
        reason: "禁止静默酒馆核心或内置扩展监听器",
      };
    }
    if (isTavernHelperHostBridge(verifiedFp.sourcePath, "")) {
      return {
        active: false,
        rejected: true,
        status: "bridge_protected",
        reason: "禁止静默酒馆助手本体桥接监听",
      };
    }

    state.shieldRules.push({
      id: verifiedFp.id,
      ruleVersion: SHIELD_RULE_VERSION,
      eventName: ccKey,
      owner: String(owner || verifiedFp.ownerTag || "未知脚本").slice(0, 140),
      fnName: String(verifiedFp.fnName || fnName || "(anonymous)").slice(0, 80),
      sourcePath: String(verifiedFp.sourcePath || sourcePath || "").slice(0, 180),
      regLoc: String(verifiedFp.regLoc || regLoc || "").slice(0, 180),
      srcDigest: String(verifiedFp.srcDigest || srcDigest || ""),
      snippet: String(snippet || verifiedFp.normSrc.slice(0, 120)).slice(0, 120),
      createdAt: nowTimeStr(),
    });
    saveShieldRules();
    const applyReport = ensureListenerShieldGuard();
    return { active: true, applyReport, status: getShieldRuleStatus(verifiedFp.id).status };
  }

  function summarizeActiveCharacterAssets() {
    const ctx = getSTContext();
    if (!ctx) return { hasCharacter: false, charName: "", floorCount: 0, scripts: [], heavyRegexes: [], totalRegexCount: 0 };
    const chid = ctx.characterId;
    const charObj = chid !== undefined && chid !== null ? ctx.characters?.[chid] : null;
    const charName = String(charObj?.name || ctx.name2 || "");
    const floorCount = Array.isArray(ctx.chat) ? ctx.chat.length : 0;
    const rawScripts = charObj ? extractCharacterTavernHelperScripts(charObj) : [];
    const scripts = rawScripts
      .filter((s) => s && s.enabled !== false && typeof s.content === "string")
      .map((s) => {
        const c = s.content;
        const moMatches = c.match(/\bnew\s+(?:[A-Za-z_$][\w$]*\.)?MutationObserver\b/g) || [];
        const intMatches = c.match(/\bsetInterval\s*\(/g) || [];
        const bfMatches = c.match(/backdrop-filter/gi) || [];
        const waapiMatches = c.match(/\.animate\s*\(/g) || [];
        return {
          name: String(s.name || "未命名角色脚本"),
          chars: c.length,
          kb: Number((c.length / 1024).toFixed(1)),
          moCount: moMatches.length,
          intervalCount: intMatches.length,
          backdropCount: bfMatches.length,
          waapiCount: waapiMatches.length,
        };
      })
      .sort((a, b) => b.chars - a.chars);
    const rawRx = charObj?.data?.extensions?.regex_scripts || charObj?.extensions?.regex_scripts || [];
    const heavyRegexes = Array.isArray(rawRx)
      ? groupRegexResults(inspectRegexEntriesList(rawRx, "当前角色卡自带正则")).risks.sort((a, b) => (b.score || 0) - (a.score || 0))
      : [];
    return {
      hasCharacter: Boolean(charObj || charName),
      charName,
      floorCount,
      scripts,
      heavyRegexes,
      totalRegexCount: Array.isArray(rawRx) ? rawRx.length : 0,
    };
  }

  function scanLiveChatChangedListeners() {
    const characterCardSummary = summarizeActiveCharacterAssets();
    const { ccKey, bucket } = findChatChangedBucket();
    if (!Array.isArray(bucket)) {
      state.shieldLiveScan = { eventName: ccKey, scannedAt: nowTimeStr(), total: 0, items: [], characterCardSummary };
      return state.shieldLiveScan;
    }

    const items = [];
    const runRefs = [];
    let seq = 0;
    for (let i = 0; i < bucket.length; i++) {
      const rawFn = bucket[i];
      if (typeof rawFn !== "function" || isOwnScriptListener(rawFn)) continue;
      seq += 1;
      const realFn = getUnwrappedListener(rawFn);
      const meta = identifyListenerFunction(realFn, seq - 1);
      const fp = computeListenerShieldFingerprint(realFn, meta, ccKey);
      const lr = {
        ...meta,
        index: seq,
        eventName: ccKey,
        syncMs: 0,
        totalMs: 0,
        shieldId: fp.id,
        shieldIdentityStatus: fp.identityStatus,
        shieldBlockReason: fp.blockReason,
        isCoreScript: isCoreSourcePath(fp.sourcePath || meta.sourcePath || "", fp.ownerTag || meta.extLabel || "", fp.fnName || meta.fnName || "", fp.normSrc || meta.snippet || ""),
        isHostBridge: isTavernHelperHostBridge(fp.sourcePath || meta.sourcePath || "", meta.subScriptHint || ""),
        canShield: Boolean(fp.identityStatus === "unique" && fp.hasLiveFn),
        shielded: Boolean(rawFn.__ftShieldMuted && rawFn.__ftShieldActive !== false) || isListenerShieldedById(fp.id),
      };
      items.push(lr);
      runRefs.push({ item: lr, fn: realFn });
    }

    // 复用 analyzePerformanceBombs 补齐静态风险线索与同指纹多候选冲突校验（fail closed）
    const idCounts = new Map();
    for (const it of items) {
      if (it.shieldIdentityStatus === "unique") {
        idCounts.set(it.shieldId, (idCounts.get(it.shieldId) || 0) + 1);
      }
    }
    const staticBombs = analyzePerformanceBombs(items, runRefs);
    const bombByIdx = new Map(staticBombs.map((b) => [b.index, b]));

    const enriched = items.map((it) => {
      const bomb = bombByIdx.get(it.index);
      let status = it.shieldIdentityStatus;
      let blockReason = it.shieldBlockReason;
      if (status === "unique" && (idCounts.get(it.shieldId) || 0) > 1) {
        status = "ambiguous";
        blockReason = `同事件中存在 ${idCounts.get(it.shieldId)} 个指纹完全相同的候选监听器，无法唯一隔离`;
      }
      const canShield = Boolean(!it.isCoreScript && !it.isHostBridge && status === "unique");
      return {
        ...it,
        shieldIdentityStatus: status,
        shieldBlockReason: blockReason,
        canShield,
        riskTags: bomb ? bomb.tags : [],
        sourceEvidence: bomb ? bomb.sourceEvidence : [],
      };
    });

    // 风险高/已静默/第三方非核心优先排最前，酒馆核心与助手本体桥接沉底
    enriched.sort((a, b) => {
      const score = (x) =>
        (x.shielded ? 200 : 0) +
        (x.riskTags.length * 40) +
        (x.canShield ? 20 : 0) +
        (x.isCoreScript ? -100 : x.isHostBridge ? -60 : 10);
      return score(b) - score(a) || a.index - b.index;
    });

    state.shieldLiveScan = {
      eventName: ccKey,
      scannedAt: nowTimeStr(),
      total: enriched.length,
      thirdPartyCount: enriched.filter((x) => !x.isCoreScript && !x.isHostBridge).length,
      protectedCount: enriched.filter((x) => x.isCoreScript || x.isHostBridge).length,
      flaggedCount: enriched.filter((x) => !x.isCoreScript && !x.isHostBridge && x.riskTags.length > 0).length,
      items: enriched,
      characterCardSummary,
    };
    return state.shieldLiveScan;
  }

  function detectIframeOwner(fn) {
    try {
      if (fn instanceof WIN.Function) return null;
      const iframes = DOC.querySelectorAll("iframe");
      for (let i = 0; i < iframes.length; i++) {
        const frame = iframes[i];
        try {
          const fw = frame.contentWindow;
          if (fw && fw.Function && fn instanceof fw.Function) {
            const label =
              frame.getAttribute("data-script-name") ||
              frame.getAttribute("title") ||
              frame.getAttribute("name") ||
              frame.id ||
              (frame.src ? shortUrl(frame.src) : "");
            return {
              extLabel: label ? `酒馆助手脚本/iframe: ${label}` : "酒馆助手脚本 / iframe",
              sourcePath: label ? `iframe(${label})` : `iframe#${i + 1}`,
            };
          }
        } catch (_) {}
      }
      return {
        extLabel: "酒馆助手脚本 / 跨沙箱 iframe",
        sourcePath: "iframe(cross-realm)",
      };
    } catch (_) {
      return null;
    }
  }

  function collectLoadedScriptUrls() {
    const origin = WIN.location.origin;
    const urlMap = new Map();

    const addUrl = (raw) => {
      if (!raw) return;
      try {
        const u = new URL(String(raw), WIN.location.href);
        if (u.origin !== origin) return;
        const p = u.pathname;
        if (!/\.m?js$/i.test(p)) return;
        if (VENDOR_SKIP_RE.test(p) || /\/Freesia-Turbo\//i.test(p)) return;
        if (!urlMap.has(p)) {
          const info = parseExtFromPathname(p);
          urlMap.set(p, { fullUrl: u.href, pathname: p, ...info });
        }
      } catch (_) {}
    };

    try {
      const entries = WIN.performance.getEntriesByType("resource") || [];
      for (let i = 0; i < entries.length; i++) {
        addUrl(entries[i].name);
      }
    } catch (_) {}

    try {
      const scripts = DOC.querySelectorAll("script[src]");
      for (let i = 0; i < scripts.length; i++) {
        addUrl(scripts[i].src);
      }
    } catch (_) {}

    return Array.from(urlMap.values()).sort((a, b) => a.priority - b.priority);
  }

  async function ensureScriptSourcesLoaded() {
    if (state.scriptScanPromise) return state.scriptScanPromise;

    const fetcher = state.nativeFetch || WIN.fetch.bind(WIN);
    const candidates = collectLoadedScriptUrls().filter(
      (item) => !state.scriptSourceCache.has(item.pathname)
    );
    if (candidates.length === 0) return;

    state.scriptScanPromise = (async () => {
      const CONCURRENCY = 6;
      let cursor = 0;

      const worker = async () => {
        while (cursor < candidates.length) {
          const item = candidates[cursor++];
          try {
            const res = await fetcher(item.fullUrl, {
              cache: "force-cache",
              credentials: "same-origin",
            });
            if (!res || !res.ok) continue;
            const text = await res.text();
            if (!text || text.length > 3 * 1024 * 1024) continue;
            state.scriptSourceCache.set(item.pathname, {
              pathname: item.pathname,
              extLabel: item.extLabel,
              shortPath: item.shortPath,
              priority: item.priority,
              text,
              normText: text.replace(/\s+/g, " "),
            });
          } catch (_) {}
        }
      };

      const workers = [];
      for (let i = 0; i < Math.min(CONCURRENCY, candidates.length); i++) {
        workers.push(worker());
      }
      await Promise.all(workers);
    })().finally(() => {
      state.scriptScanPromise = null;
    });

    return state.scriptScanPromise;
  }

  function extractSearchNeedles(rawSrc, fnName) {
    const needles = [];
    const tokens = [];
    const isNative = !rawSrc || /\{\s*\[native code\]\s*\}/.test(rawSrc);

    if (isNative) {
      const cleanName = String(fnName || "").replace(/^bound\s+/, "").trim();
      if (cleanName && cleanName.length >= 4 && cleanName !== "anonymous") {
        tokens.push(`function ${cleanName}(`);
        tokens.push(`${cleanName}(`);
      }
      return { needles, tokens };
    }

    const trimmed = rawSrc.trim();
    if (trimmed.length >= 24) {
      needles.push(trimmed.slice(0, Math.min(96, trimmed.length)));
    }

    // 截取函数体内部特征段（避开 async / 参数差异）
    const bodyIdx = trimmed.indexOf("{");
    const arrowIdx = trimmed.indexOf("=>");
    const cutIdx =
      arrowIdx !== -1 && (bodyIdx === -1 || arrowIdx < bodyIdx)
        ? arrowIdx + 2
        : bodyIdx !== -1
          ? bodyIdx + 1
          : -1;
    if (cutIdx !== -1) {
      const bodyPart = trimmed.slice(cutIdx).trim();
      if (bodyPart.length >= 22) {
        needles.push(bodyPart.slice(0, Math.min(84, bodyPart.length)));
      }
      if (bodyPart.length >= 90) {
        needles.push(bodyPart.slice(30, Math.min(110, bodyPart.length)));
      }
    }

    // 提取有区分度的成员访问 / 长标识符（例如 adapter.getChatSnapshot、executeIfReadyElseQueue）
    const memberMatches = trimmed.match(/[a-zA-Z_$][\w$]{2,}\.[a-zA-Z_$][\w$]{4,}/g) || [];
    for (const tok of memberMatches) {
      if (!COMMON_TOKENS_STOP.has(tok) && !tokens.includes(tok)) {
        tokens.push(tok);
      }
      if (tokens.length >= 8) break;
    }

    const callMatches = trimmed.match(/[a-zA-Z_$][\w$]{9,}\s*\(/g) || [];
    for (const c of callMatches) {
      const tok = c.trim();
      if (!tokens.includes(tok)) tokens.push(tok);
      if (tokens.length >= 12) break;
    }

    const cleanName = String(fnName || "").replace(/^bound\s+/, "").trim();
    if (cleanName && cleanName.length >= 8 && cleanName !== "anonymous" && !tokens.includes(cleanName)) {
      tokens.unshift(cleanName);
    }

    return { needles, tokens };
  }

  function findLineNumber(text, idx) {
    if (idx < 0) return null;
    let line = 1;
    for (let i = 0; i < idx; i++) {
      if (text.charCodeAt(i) === 10) line += 1;
    }
    return line;
  }

  function matchFunctionInCachedScripts(rawSrc, fnName) {
    if (state.scriptSourceCache.size === 0) return null;
    const { needles, tokens } = extractSearchNeedles(rawSrc, fnName);
    if (needles.length === 0 && tokens.length === 0) return null;

    const files = Array.from(state.scriptSourceCache.values()).sort(
      (a, b) => a.priority - b.priority
    );

    // Tier 1: 精确原始文本匹配（V8 Function.toString 与源码字符完全一致，最快最准）
    for (const needle of needles) {
      if (needle.length < 22) continue;
      for (const f of files) {
        const pos = f.text.indexOf(needle);
        if (pos !== -1) {
          const line = findLineNumber(f.text, pos);
          return {
            extLabel: f.extLabel,
            sourcePath: line ? `${f.shortPath}:${line}` : f.shortPath,
            matchType: "exact",
          };
        }
      }
    }

    // Tier 2: 折叠空白匹配
    for (const needle of needles) {
      const normNeedle = needle.replace(/\s+/g, " ").trim();
      if (normNeedle.length < 22) continue;
      for (const f of files) {
        if (f.normText.includes(normNeedle)) {
          return {
            extLabel: f.extLabel,
            sourcePath: f.shortPath,
            matchType: "norm",
          };
        }
      }
    }

    // Tier 3: 特色标识符/调用链打分匹配（如 adapter.getChatSnapshot）
    if (tokens.length > 0) {
      let bestFile = null;
      let bestScore = 0;
      let bestPos = -1;
      for (const f of files) {
        let score = 0;
        let firstPos = -1;
        for (const tok of tokens) {
          const pos = f.text.indexOf(tok);
          if (pos !== -1) {
            score += tok.includes(".") ? 3 : 2;
            if (firstPos === -1) firstPos = pos;
          }
        }
        if (score > bestScore) {
          bestScore = score;
          bestFile = f;
          bestPos = firstPos;
        }
      }
      if (bestFile && bestScore >= 3) {
        const line = findLineNumber(bestFile.text, bestPos);
        return {
          extLabel: bestFile.extLabel,
          sourcePath: line ? `${bestFile.shortPath}:${line}` : bestFile.shortPath,
          matchType: "token",
        };
      }
    }

    return null;
  }

  function resolveFunctionSourceSync(fn) {
    if (typeof fn !== "function") return null;
    if (state.fnSourceCache.has(fn)) return state.fnSourceCache.get(fn);

    // 1. 优先命中动态注册栈追踪（最精准）
    const reg = state.regMetaByFn.get(fn);
    if (reg && reg.extLabel && reg.sourcePath) {
      const hit = { extLabel: reg.extLabel, sourcePath: reg.sourcePath, matchType: "stack" };
      state.fnSourceCache.set(fn, hit);
      return hit;
    }

    // 2. 检测跨 iframe / 酒馆助手脚本
    const iframeHit = detectIframeOwner(fn);
    if (iframeHit) {
      state.fnSourceCache.set(fn, iframeHit);
      return iframeHit;
    }

    // 3. 若已预加载脚本缓存，直接同步匹配
    if (state.scriptSourceCache.size > 0) {
      let rawSrc = "";
      try { rawSrc = Function.prototype.toString.call(fn); } catch (_) {}
      const hit = matchFunctionInCachedScripts(rawSrc, fn.name);
      if (hit) {
        state.fnSourceCache.set(fn, hit);
        return hit;
      }
    }
    return null;
  }

  async function resolveFunctionsDeep(fnList) {
    await ensureScriptSourcesLoaded();
    const results = new Map();
    for (const fn of fnList) {
      if (typeof fn !== "function" || results.has(fn)) continue;
      let hit = resolveFunctionSourceSync(fn);
      if (!hit) {
        let rawSrc = "";
        try { rawSrc = Function.prototype.toString.call(fn); } catch (_) {}
        hit = matchFunctionInCachedScripts(rawSrc, fn.name);
        if (hit) state.fnSourceCache.set(fn, hit);
      }
      if (hit) results.set(fn, hit);
    }
    return results;
  }

  function getUnwrappedListener(fn) {
    let cur = fn;
    const list = state.wrappedEventBuckets;
    if (Array.isArray(list)) {
      for (let i = 0; i < list.length; i++) {
        const orig = list[i].pairs.get(cur);
        if (orig) {
          cur = orig;
          break;
        }
      }
    }
    if (cur && typeof cur.__ftOriginalListener === "function") {
      cur = cur.__ftOriginalListener;
    }
    return cur;
  }

  function isOwnScriptListener(fn) {
    const real = getUnwrappedListener(fn);
    if (real === state.chatChangedHandler || real === vEngine.stEventHandler) return true;
    if (presetEngine.subList.some((x) => x[1] === real)) return true;
    if (Array.isArray(state.presetSubList) && state.presetSubList.some((x) => x[1] === real)) return true;
    if (uiBoost?.isOwnListener?.(real)) return true;
    if (libraryBoost?.isOwnListener?.(real)) return true;
    if (frontendBoosts?.isOwnListener?.(real)) return true;
    if (extCleaner?.isOwnListener?.(real)) return true;
    if (charPreflight?.isOwnListener?.(real)) return true;
    if (state.shieldGuardSub && state.shieldGuardSub[1] === real) return true;
    return false;
  }

  function identifyListenerFunction(fn, idx, readIndex = getActiveScriptSearchIndex) {
    const realFn = getUnwrappedListener(fn);
    const fnName = String(realFn?.name || "").trim();
    const isAnon = !fnName || fnName === "anonymous" || fnName === "bound ";
    let src = "";
    try {
      src = Function.prototype.toString.call(realFn);
    } catch (_) {
      src = "";
    }

    const tags = [];
    const attributionEvidence = [];
    const attributionLimitations = [];
    const normSrcPre = src
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/\/\/[^\n]*/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const callChainHints = blackholeRadar.extractCallChainHints(normSrcPre);

    const syncSource = resolveFunctionSourceSync(realFn);
    const regMeta = state.regMetaByFn.get(realFn) || null;
    const treeHit =
      normSrcPre.length >= 14 && !/\{\s*\[native code\]\s*\}/.test(src)
        ? blackholeRadar.matchCallbackToScriptIndex(normSrcPre, readIndex())
        : null;

    const cleanSyncPath = syncSource?.sourcePath && !VENDOR_SKIP_RE.test(syncSource.sourcePath) ? syncSource.sourcePath : "";
    const cleanSyncLabel = cleanSyncPath ? syncSource?.extLabel || "" : "";
    const cleanRegPath = regMeta?.sourcePath && !VENDOR_SKIP_RE.test(regMeta.sourcePath) ? regMeta.sourcePath : "";
    const cleanRegLabel = cleanRegPath ? regMeta?.extLabel || "" : "";

    const containerSource =
      (treeHit ? `酒馆助手脚本包: ${treeHit.folder}` : "") ||
      cleanSyncLabel ||
      cleanRegLabel ||
      "";
    const sourcePath =
      (treeHit ? `tavern-helper(${treeHit.folder}/${treeHit.scriptName})` : "") ||
      cleanSyncPath ||
      cleanRegPath ||
      "";
    const regLoc = cleanRegPath
      ? `${cleanRegPath}${regMeta.line ? `:${regMeta.line}` : ""}`
      : "";

    if (containerSource) {
      tags.push(containerSource);
      attributionEvidence.push(
        treeHit
          ? `脚本包回溯:${treeHit.folder} → ${treeHit.scriptName}(${treeHit.matchType}${treeHit.blackbox ? "·解包黑盒" : ""})`
          : `外层来源:${containerSource}(${syncSource?.matchType || "stack"})`
      );
    }

    const subHintObj = extractGenuineSubScriptHint(src, fnName, regMeta);
    let subScriptHint = "";
    if (treeHit) {
      subScriptHint = treeHit.sectionHint
        ? `${treeHit.scriptName} [${treeHit.sectionHint}]`
        : treeHit.scriptName;
    } else if (subHintObj.name) {
      subScriptHint = subHintObj.name;
      attributionEvidence.push(`内部标识:${subScriptHint}(${subHintObj.evidence})`);
    }

    if (subScriptHint && !tags.some((t) => t.includes(subScriptHint))) {
      tags.push(treeHit ? `子脚本:${subScriptHint}` : `子模块:${subScriptHint}`);
    }

    if (!isAnon) {
      tags.push(`函数:${fnName}`);
      attributionEvidence.push(`具名函数:${fnName}`);
    } else {
      if (callChainHints.length > 0) {
        tags.push(`回调→${callChainHints.slice(0, 2).join("/")}`);
        attributionEvidence.push(`匿名函数调用特征:${callChainHints.slice(0, 3).join(", ")}`);
      }
      if (!treeHit) {
        attributionLimitations.push("回调函数为匿名函数，已提取实际调用链特征供参考");
      }
    }

    if (!subScriptHint && /iframe\(/i.test(sourcePath)) {
      attributionLimitations.push("未在源码中发现显式内部子脚本名，按实际函数名/源码片段/来源位置展示（不编造名称）");
    }

    if (/\{\s*\[native code\]\s*\}/.test(src)) {
      attributionLimitations.push("原生/bound 函数不可读取源码体");
    } else if (src.length > 0 && !src.includes("\n") && src.length > 180) {
      attributionLimitations.push("源码疑似单行压缩/混淆代码，符号可读性受限");
    }
    if (/^(?:eval|blob:|VM\d+)/i.test(sourcePath)) {
      attributionLimitations.push("来源属于动态 eval/blob 执行环境，路径不稳定");
    }
    if (sourcePath === "iframe(cross-realm)") {
      attributionLimitations.push("来源属于跨沙箱 iframe，无法读取具体 iframe 标签名");
    }

    const extKeyMatch =
      src.match(/extension_settings\s*\[\s*['"]([^'"]+)['"]\s*\]/) ||
      src.match(/extension_settings\.([a-zA-Z0-9_-]+)/) ||
      src.match(/extensionSettings\s*\[\s*['"]([^'"]+)['"]\s*\]/) ||
      src.match(/extensionSettings\.([a-zA-Z0-9_-]+)/);
    if (extKeyMatch && extKeyMatch[1]) {
      tags.push(`扩展键:${extKeyMatch[1]}`);
      attributionEvidence.push(`扩展设置键:${extKeyMatch[1]}`);
    }

    for (const sig of KNOWN_SIGNATURES) {
      if (sig.pattern.test(src) || (fnName && sig.pattern.test(fnName))) {
        if (!tags.includes(sig.label)) {
          tags.push(sig.label);
        }
        if (tags.length >= 3) break;
      }
    }

    const normSrc = src
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/\/\/[^\n]*/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const compactSnippet = normSrc.slice(0, 120);
    const sharedDispatcherSuspected = detectSharedDispatcherCallback(normSrc);
    if (sharedDispatcherSuspected) {
      attributionLimitations.push("该函数疑似多子逻辑共用分发回调，当前监听器层级无法单独隔离其中一个内部逻辑");
    }

    let attributionConfidence = "low";
    if (
      (syncSource?.matchType === "stack" || syncSource?.matchType === "exact") &&
      (!isAnon || Boolean(subScriptHint)) &&
      sourcePath &&
      sourcePath !== "iframe(cross-realm)"
    ) {
      attributionConfidence = "high";
    } else if (
      (sourcePath && sourcePath !== "iframe(cross-realm)") ||
      (!isAnon && Boolean(containerSource)) ||
      Boolean(subScriptHint)
    ) {
      attributionConfidence = "medium";
    }

    const sigKey = `${fnName || "anon"}::${compactSnippet.slice(0, 90)}`;
    const guess = tags.length > 0 ? tags.slice(0, 3).join(" / ") : `匿名监听器 #${idx + 1}`;

    return {
      index: idx + 1,
      fnName: fnName || "(anonymous)",
      extLabel: containerSource,
      containerSource,
      subScriptHint,
      sourcePath,
      regLoc,
      attributionConfidence,
      attributionEvidence,
      attributionLimitations,
      sharedDispatcherSuspected,
      isolatableAtListenerLevel: !sharedDispatcherSuspected,
      guess,
      snippet: compactSnippet,
      sigKey,
    };
  }

  function snapshotEventSourceState(ctx) {
    const es = ctx?.eventSource;
    const eventsObj = es?.events || es?._events || {};
    const chatChangedKey = ctx?.event_types?.CHAT_CHANGED || "chat_id_changed";

    const allEventCounts = {};
    let totalAllListeners = 0;
    const fnEventsMap = new Map(); // realFn -> Set<eventName>
    const allRealFns = new Set();

    for (const [evName, bucket] of Object.entries(eventsObj)) {
      if (!Array.isArray(bucket)) continue;
      let count = 0;
      for (let i = 0; i < bucket.length; i++) {
        const rawFn = bucket[i];
        if (typeof rawFn !== "function" || isOwnScriptListener(rawFn)) continue;
        const realFn = getUnwrappedListener(rawFn);
        count += 1;
        allRealFns.add(realFn);
        if (!fnEventsMap.has(realFn)) fnEventsMap.set(realFn, new Set());
        fnEventsMap.get(realFn).add(evName);
      }
      if (count > 0) {
        allEventCounts[evName] = count;
        totalAllListeners += count;
      }
    }

    const ccBucket = Array.isArray(eventsObj[chatChangedKey]) ? eventsObj[chatChangedKey] : [];
    const chatChangedSnapshot = [];
    const snapshotRefs = [];

    for (let i = 0; i < ccBucket.length; i++) {
      const rawFn = ccBucket[i];
      if (typeof rawFn !== "function" || isOwnScriptListener(rawFn)) continue;
      const realFn = getUnwrappedListener(rawFn);
      const meta = identifyListenerFunction(realFn, i);
      const evs = fnEventsMap.has(realFn) ? Array.from(fnEventsMap.get(realFn)) : [chatChangedKey];
      const item = {
        ...meta,
        events: evs,
        extEvents: [],
      };
      chatChangedSnapshot.push(item);
      snapshotRefs.push({ item, fn: realFn });
    }

    return {
      allEventCounts,
      totalAllListeners,
      chatChangedSnapshot,
      snapshotRefs,
      allRealFns: Array.from(allRealFns),
      fnEventsMap,
    };
  }

  function formatOwnerLabel(item) {
    if (item.extLabel && item.sourcePath) {
      return `${item.extLabel} (${item.sourcePath})`;
    }
    if (item.extLabel) return item.extLabel;
    if (item.sourcePath) return item.sourcePath;
    return item.guess || item.fnName || "匿名监听器";
  }

  async function enrichRecordAttribution(rec, runRefs, snapData, targetDiag = null) {
    try {
      const fnSet = new Set();
      for (const rr of runRefs) if (rr.fn) fnSet.add(rr.fn);
      for (const sr of snapData.snapshotRefs) if (sr.fn) fnSet.add(sr.fn);
      for (const f of snapData.allRealFns) fnSet.add(f);

      const resolved = await resolveFunctionsDeep(Array.from(fnSet));

      // 构建 每个扩展 -> 监听了哪些事件及次数 的汇总表
      const extToEventCounts = new Map(); // extLabel -> Map<evName, count>
      for (const [fn, evSet] of snapData.fnEventsMap.entries()) {
        const hit = resolved.get(fn) || resolveFunctionSourceSync(fn);
        if (!hit?.extLabel) continue;
        if (!extToEventCounts.has(hit.extLabel)) {
          extToEventCounts.set(hit.extLabel, new Map());
        }
        const m = extToEventCounts.get(hit.extLabel);
        for (const ev of evSet) {
          m.set(ev, (m.get(ev) || 0) + 1);
        }
      }

      const formatExtEvents = (extLabel) => {
        const m = extToEventCounts.get(extLabel);
        if (!m) return [];
        return Array.from(m.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
          .map(([ev, cnt]) => `${describeEventShort(ev)}(${ev})${cnt > 1 ? `×${cnt}` : ""}`);
      };

      const applyHit = (obj, fn) => {
        const hit = resolved.get(fn) || resolveFunctionSourceSync(fn);
        if (!hit) return;
        obj.extLabel = hit.extLabel || obj.extLabel || "";
        obj.sourcePath = hit.sourcePath || obj.sourcePath || "";
        if (obj.extLabel && !String(obj.guess || "").includes(obj.extLabel)) {
          obj.guess =
            obj.fnName && obj.fnName !== "(anonymous)"
              ? `${obj.extLabel} / 函数:${obj.fnName}`
              : obj.extLabel;
        }
        if (obj.extLabel) {
          obj.extEvents = formatExtEvents(obj.extLabel);
        }
      };

      for (const rr of runRefs) applyHit(rr.item, rr.fn);
      for (const sr of snapData.snapshotRefs) applyHit(sr.item, sr.fn);

      // 异步归因补全后同步刷新性能炸弹诊断与指纹
      const d = targetDiag || rec.diag;
      if (d && Array.isArray(d.listenerRuns)) {
        d.perfBombs = analyzePerformanceBombs(d.listenerRuns, runRefs);
      }
      if (d && d.listenerRuns?.length > 0 && d.listenerRuns[0].totalMs >= 200) {
        const topL = d.listenerRuns[0];
        const newHint = `最慢监听 #${topL.index}「${formatOwnerLabel(topL)}」占 ${fmtShort(topL.totalMs)}`;
        if (d.suspects.length > 0 && d.suspects[0].startsWith("最慢监听")) {
          d.suspects[0] = newHint;
        }
      }
      if (d?.timeline?.length) {
        for (const row of d.timeline) {
          if (row._lrRef) {
            const lr = row._lrRef;
            const evShort = lr.eventName === "chat_id_changed" ? "CHAT_CHANGED" : lr.eventName;
            row.label = `[${evShort}#${lr.index}] ${formatOwnerLabel(lr)}`;
          }
        }
      }
      if (d?.tleEnv) {
        await enrichTleManifestFromCache(d.tleEnv);
      }
      if (d) d.attributionDone = true;
      renderPanelData();
    } catch (err) {
      log("深度源码归因失败", err);
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     § TLE 实际运行环境识别引擎（Core / Runtime / Manifest / 功能包 / 指纹）
     - 多源无侵入采集（仅在测速结束冻结后或手动刷新时执行，零平时开销）：
       1) 优先读取标准协议钩子 (__TLE_GET_ENV_SNAPSHOT__ / __TLE_ENV__)
       2) 自动扫描主窗口与所有 TLE iframe 内的全局对象 (key 匹配 /tle/i)
       3) 自动解析 TavernHelper TLE 入口 iframe (Bootstrap / Loader 名称与版本)
       4) 扫描主窗口与 TLE iframe 的 PerformanceResourceTiming 网络资源 (manifest / core / runtime / packs)
       5) 只读扫描 localStorage / sessionStorage 中的 TLE 缓存元数据（自动跳过敏感字段与大体积源码）
       6) 汇总 TLE 在 eventSource 中的实际监听器占用，并生成确定性环境指纹用于 A/B 一致性判定
  ══════════════════════════════════════════════════════════════════ */

  const TLE_KEY_RE = /(?:^|[^a-z])tle(?:[^a-z]|$)|tavern.?layout/i;
  const TLE_SECRET_KEY_RE = /token|secret|password|apikey|api_key|auth|cookie|bearer/i;

  function fnv1aHashHex(str) {
    let h = 0x811c9dc5;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).toUpperCase().padStart(8, "0");
  }

  function sanitizeTleUrl(rawUrl) {
    if (!rawUrl) return "";
    try {
      const u = new URL(String(rawUrl), WIN.location.href);
      const keepParams = [];
      for (const [k, v] of u.searchParams.entries()) {
        if (/^(v|ver|version|rev|hash|tag|channel|branch|t|build)$/i.test(k)) {
          keepParams.push(`${k}=${v}`);
        }
      }
      const q = keepParams.length ? `?${keepParams.join("&")}` : "";
      const path = `${u.pathname}${q}`;
      return u.origin === WIN.location.origin ? path : `${u.host}${path}`;
    } catch (_) {
      return String(rawUrl).slice(0, 120);
    }
  }

  function extractVersionFromText(text) {
    if (!text) return "";
    const s = String(text);
    const m =
      s.match(/(?:@|[?&](?:v|ver|version)=|\bv|\bver(?:sion)?[\s:=_-]*)(\d+\.\d+(?:\.\d+)?(?:-[a-zA-Z0-9._-]+)?)/i) ||
      s.match(/\b(\d+\.\d+\.\d+(?:-[a-zA-Z0-9._-]+)?)\b/) ||
      s.match(/\b(\d+\.\d+)\b/);
    return m ? m[1] : "";
  }

  function parseComponentMeta(val, fallbackName = "") {
    if (val === null || val === undefined) return null;
    if (typeof val === "string" || typeof val === "number") {
      const s = String(val).trim();
      if (!s || s.length > 260) return null;
      const isUrl = /^https?:\/\/|^\//i.test(s);
      return {
        name: fallbackName || (isUrl ? s.split("/").pop().split("?")[0] : s),
        version: extractVersionFromText(s) || (!isUrl && s.length <= 48 ? s : ""),
        hash: "",
        channel: "",
        url: isUrl ? sanitizeTleUrl(s) : "",
        source: "",
      };
    }
    if (typeof val !== "object" || Array.isArray(val)) return null;

    const pickStr = (...keys) => {
      for (const k of keys) {
        const v = val[k];
        if ((typeof v === "string" || typeof v === "number") && String(v).trim().length > 0) {
          const s = String(v).trim();
          if (s.length <= 220) return s;
        }
      }
      return "";
    };

    const name = pickStr("name", "id", "title", "label", "kind", "mode", "engine", "type") || fallbackName;
    const version = pickStr("version", "ver", "release", "tag", "rev", "revision", "buildVersion", "coreVersion", "runtimeVersion", "manifestVersion");
    const hash = pickStr("hash", "sha", "sha256", "commit", "etag", "digest", "integrity", "build", "buildId").slice(0, 24);
    const channel = pickStr("channel", "env", "branch", "profile", "track", "stage");
    const rawUrl = pickStr("url", "src", "sourceUrl", "manifestUrl", "entry", "href", "path");
    const url = rawUrl ? sanitizeTleUrl(rawUrl) : "";
    const resolvedVer = version || extractVersionFromText(url) || extractVersionFromText(name);

    if (!name && !resolvedVer && !hash && !url && !channel) return null;
    return {
      name,
      version: resolvedVer,
      hash,
      channel,
      url,
      source: "",
    };
  }

  function mergeComponentMeta(target, incoming, sourceHint = "") {
    if (!incoming) return target;
    if (!target) {
      return { ...incoming, source: incoming.source || sourceHint };
    }
    return {
      name: target.name || incoming.name || "",
      version: target.version || incoming.version || "",
      hash: target.hash || incoming.hash || "",
      channel: target.channel || incoming.channel || "",
      url: target.url || incoming.url || "",
      source: target.source || incoming.source || sourceHint,
    };
  }

  const TLE_RESERVED_PACK_KEYS_RE = /^(core|runtime|manifest|bootstrap|loader|version|apiVersion|coreVersion|runtimeVersion|manifestVersion|updatedAt|timestamp|schema|schemaVersion|destroy|destroyed|dispose|disposed|events|eventBus|emitter|get|getAPI|getApi|has|list|register|unregister|replace|start|stop|init|ready|on|off|once|emit|subscribe|unsubscribe|state|status|config|options|debug|logger|log)$/i;

  function addOrMergePack(packMap, rawId, rawVal, sourceHint = "") {
    if (rawVal === null || rawVal === undefined || typeof rawVal === "function") return;
    let id = String(rawId || "").trim();
    let name = "";
    let version = "";
    let enabled = null;
    let hash = "";
    let url = "";

    if (typeof rawVal === "string" || typeof rawVal === "number") {
      const s = String(rawVal).trim();
      if (!s || s.length > 220) return;
      if (/^https?:\/\/|^\//i.test(s)) {
        url = sanitizeTleUrl(s);
        version = extractVersionFromText(s);
        if (!id) id = url.split("/").pop().replace(/\.m?js(?:\?.*)?$/i, "");
      } else {
        version = s;
      }
    } else if (typeof rawVal === "boolean") {
      enabled = rawVal;
    } else if (typeof rawVal === "object" && !Array.isArray(rawVal)) {
      if (rawVal.nodeType || rawVal.window === rawVal) return;
      const pick = (...ks) => {
        for (const k of ks) {
          const v = rawVal[k];
          if ((typeof v === "string" || typeof v === "number") && String(v).trim().length > 0 && String(v).length <= 200) {
            return String(v).trim();
          }
        }
        return "";
      };
      id = id || pick("id", "key", "packId", "moduleId", "slug", "name");
      name = pick("title", "label", "displayName", "name");
      version = pick("version", "ver", "release", "tag", "build");
      hash = pick("hash", "sha", "commit", "digest").slice(0, 16);
      const rawUrl = pick("url", "entry", "src", "path");
      url = rawUrl ? sanitizeTleUrl(rawUrl) : "";
      if (!version && url) version = extractVersionFromText(url);
      if (typeof rawVal.enabled === "boolean") enabled = rawVal.enabled;
      else if (typeof rawVal.active === "boolean") enabled = rawVal.active;
      else if (typeof rawVal.loaded === "boolean") enabled = rawVal.loaded;
      else if (typeof rawVal.started === "boolean") enabled = rawVal.started;
      else if (typeof rawVal.disabled === "boolean") enabled = !rawVal.disabled;

      // 如果对象既没有版本/URL/开关状态，也没有 id/title/name，只是个内部工具对象（如 EventEmitter），则跳过
      if (!version && !url && enabled === null && !name && !rawVal.id && !rawVal.packId && !rawVal.moduleId) {
        return;
      }
    } else {
      return;
    }

    const cleanId = (id || name).trim();
    if (!cleanId || cleanId.length > 80) return;
    if (TLE_RESERVED_PACK_KEYS_RE.test(cleanId)) {
      return;
    }

    const key = cleanId.toLowerCase();
    const prev = packMap.get(key);
    if (!prev) {
      packMap.set(key, {
        id: cleanId,
        name: name && name !== cleanId ? name : "",
        version: version || "",
        hash: hash || "",
        enabled,
        url: url || "",
        source: sourceHint,
      });
    } else {
      if (!prev.name && name && name !== prev.id) prev.name = name;
      if (!prev.version && version) prev.version = version;
      if (!prev.hash && hash) prev.hash = hash;
      if (prev.enabled === null && enabled !== null) prev.enabled = enabled;
      if (!prev.url && url) prev.url = url;
      if (!prev.source && sourceHint) prev.source = sourceHint;
    }
  }

  function extractPacksFromRegistryLike(regObj, acc, sourceHint) {
    if (!regObj || typeof regObj !== "object") return false;
    if (typeof regObj.list !== "function") return false;

    let listed = null;
    try {
      listed = regObj.list();
    } catch (_) {
      return false;
    }
    if (!Array.isArray(listed)) return false;

    for (let i = 0; i < Math.min(listed.length, 80); i++) {
      const entry = listed[i];
      if (typeof entry === "string") {
        let detail = null;
        if (typeof regObj.get === "function") {
          try { detail = regObj.get(entry); } catch (_) {}
        }
        if (detail && typeof detail === "object") {
          addOrMergePack(acc.packMap, entry, detail, `${sourceHint}.list()`);
        } else {
          addOrMergePack(
            acc.packMap,
            entry,
            { version: extractVersionFromText(entry), enabled: true },
            `${sourceHint}.list()`
          );
        }
      } else if (entry && typeof entry === "object") {
        const entryId = entry.id || entry.packId || entry.moduleId || entry.key || entry.name || `pack#${i + 1}`;
        let detail = entry;
        if (!entry.version && !entry.ver && typeof regObj.get === "function" && typeof entryId === "string") {
          try {
            const got = regObj.get(entryId);
            if (got && typeof got === "object") detail = { ...entry, ...got };
          } catch (_) {}
        }
        addOrMergePack(acc.packMap, entryId, detail, `${sourceHint}.list()`);
      }
    }
    return true;
  }

  function extractTleMetadataFromObject(obj, acc, sourceHint, depth = 0, seen = new WeakSet()) {
    if (!obj || typeof obj !== "object" || depth > 4) return;
    // 跳过 DOM 节点与 Window 对象防止循环
    if (obj.nodeType || obj.window === obj) return;
    try {
      if (seen.has(obj)) return;
      seen.add(obj);
    } catch (_) {
      return;
    }

    if (Array.isArray(obj)) {
      if (obj.length > 60) return;
      for (let i = 0; i < obj.length; i++) {
        const el = obj[i];
        if (el && typeof el === "object" && (el.id || el.name || el.packId) && (el.version || el.ver || el.url || el.entry)) {
          addOrMergePack(acc.packMap, el.id || el.packId || el.name, el, sourceHint);
        }
      }
      return;
    }

    let keys = [];
    try {
      keys = Object.keys(obj).slice(0, 80);
    } catch (_) {
      return;
    }

    // 检查平铺命名字段（如 coreVersion / runtimeVersion / manifestUrl / loaderVersion）
    const pickFlat = (re) => {
      for (const k of keys) {
        if (!re.test(k) || TLE_SECRET_KEY_RE.test(k)) continue;
        const v = obj[k];
        if ((typeof v === "string" || typeof v === "number") && String(v).trim().length > 0 && String(v).length <= 220) {
          return String(v).trim();
        }
      }
      return "";
    };

    const flatCoreVer = pickFlat(/^core[_-]?ver(sion)?$/i);
    const flatCoreUrl = pickFlat(/^core[_-]?(url|src|entry)$/i);
    const flatCoreId = pickFlat(/^core[_-]?(id|name)$/i);
    const flatApiVer = pickFlat(/^api[_-]?ver(sion)?$/i);
    if (flatCoreVer || flatCoreUrl || flatCoreId) {
      acc.core = mergeComponentMeta(
        acc.core,
        {
          name: flatCoreId || (flatCoreUrl ? flatCoreUrl.split("/").pop().split("?")[0] : "TLE Core"),
          version: flatCoreVer || extractVersionFromText(flatCoreUrl),
          hash: pickFlat(/^core[_-]?(hash|sha|commit)$/i).slice(0, 24),
          channel: flatApiVer ? `API v${flatApiVer}` : "",
          url: flatCoreUrl ? sanitizeTleUrl(flatCoreUrl) : "",
          source: sourceHint,
        },
        sourceHint
      );
    }

    const flatRtVer = pickFlat(/^runtime[_-]?ver(sion)?$/i);
    const flatRtUrl = pickFlat(/^runtime[_-]?(url|src|entry)$/i);
    const flatRtId = pickFlat(/^runtime[_-]?(id|name|mode)$/i);
    if (flatRtVer || flatRtUrl || flatRtId) {
      acc.runtime = mergeComponentMeta(
        acc.runtime,
        {
          name: flatRtId || (flatRtUrl ? flatRtUrl.split("/").pop().split("?")[0] : "TLE Runtime"),
          version: flatRtVer || extractVersionFromText(flatRtUrl),
          hash: pickFlat(/^runtime[_-]?(hash|sha|commit)$/i).slice(0, 24),
          channel: "",
          url: flatRtUrl ? sanitizeTleUrl(flatRtUrl) : "",
          source: sourceHint,
        },
        sourceHint
      );
    }

    const flatManVer = pickFlat(/^manifest[_-]?ver(sion)?$/i);
    const flatManUrl = pickFlat(/^manifest[_-]?(url|src|href)$/i);
    const flatManHash = pickFlat(/^manifest[_-]?(hash|sha|rev|etag)$/i);
    const flatChannel = pickFlat(/^(channel|releaseChannel|tleChannel|branch)$/i);
    if (flatManVer || flatManUrl || flatManHash) {
      acc.manifest = mergeComponentMeta(
        acc.manifest,
        {
          name: flatManUrl ? flatManUrl.split("/").pop().split("?")[0] : "manifest",
          version: flatManVer || extractVersionFromText(flatManUrl),
          hash: flatManHash.slice(0, 24),
          channel: flatChannel,
          url: flatManUrl ? sanitizeTleUrl(flatManUrl) : "",
          source: sourceHint,
        },
        sourceHint
      );
    }

    // 若当前对象本身就是一个模块/功能包注册表（带 list() 方法），直接读取其 list() 清单
    if (typeof obj.list === "function" && (typeof obj.get === "function" || typeof obj.register === "function" || typeof obj.has === "function")) {
      extractPacksFromRegistryLike(obj, acc, sourceHint);
    }

    // 若对象本身长得像一个 manifest（含 version + core/runtime/packs/features/modules）
    const looksLikeManifest =
      keys.some((k) => /^(core|runtime)$/i.test(k)) &&
      keys.some((k) => /^(packs|packages|features|featurePacks|modules|bundles|version|manifestVersion)$/i.test(k));
    if (looksLikeManifest) {
      const mMeta = parseComponentMeta(obj, "manifest");
      if (mMeta) {
        acc.manifest = mergeComponentMeta(acc.manifest, mMeta, sourceHint);
      }
    }

    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (TLE_SECRET_KEY_RE.test(k)) continue;
      let v;
      try {
        v = obj[k];
      } catch (_) {
        continue;
      }
      if (v === null || v === undefined || typeof v === "function") continue;

      if (/^core$/i.test(k)) {
        const cm = parseComponentMeta(v, "core");
        if (cm) acc.core = mergeComponentMeta(acc.core, cm, sourceHint);
        if (typeof v === "object") extractTleMetadataFromObject(v, acc, `${sourceHint}.core`, depth + 1, seen);
      } else if (/^runtime$/i.test(k)) {
        const rm = parseComponentMeta(v, "runtime");
        if (rm) acc.runtime = mergeComponentMeta(acc.runtime, rm, sourceHint);
        if (typeof v === "object") extractTleMetadataFromObject(v, acc, `${sourceHint}.runtime`, depth + 1, seen);
      } else if (/^manifest$/i.test(k)) {
        const mm = parseComponentMeta(v, "manifest");
        if (mm) acc.manifest = mergeComponentMeta(acc.manifest, mm, sourceHint);
        if (typeof v === "object") extractTleMetadataFromObject(v, acc, `${sourceHint}.manifest`, depth + 1, seen);
      } else if (/^(bootstrap|loader)$/i.test(k)) {
        const bm = parseComponentMeta(v, k);
        if (bm && (bm.name || bm.version)) {
          acc.bootstrapMeta = mergeComponentMeta(acc.bootstrapMeta, bm, sourceHint);
        }
      } else if (/^(packs|packages|featurePacks|feature_packs|features|modules|bundles|plugins|addons|extensions|components)$/i.test(k)) {
        if (Array.isArray(v)) {
          for (let j = 0; j < Math.min(v.length, 60); j++) {
            const el = v[j];
            if (typeof el === "string") {
              addOrMergePack(acc.packMap, el, { version: extractVersionFromText(el), enabled: true }, sourceHint);
            } else if (el && typeof el === "object") {
              addOrMergePack(acc.packMap, el.id || el.packId || el.name || el.key || `pack#${j + 1}`, el, sourceHint);
            }
          }
        } else if (v instanceof Map) {
          for (const [mk, mv] of v.entries()) {
            addOrMergePack(acc.packMap, mk, mv, sourceHint);
          }
        } else if (typeof v === "object") {
          // 优先识别注册表对象（如带 list() / get() / coreVersion 的 TLE modules/plugins 控制器），
          // 防止把控制器的方法名(register/destroy/list等)误识别成功能包！
          const isRegistry =
            typeof v.list === "function" ||
            typeof v.register === "function" ||
            typeof v.getAPI === "function";
          if (isRegistry) {
            extractTleMetadataFromObject(v, acc, `${sourceHint}.${k}`, depth + 1, seen);
          } else {
            const pKeys = Object.keys(v).slice(0, 60);
            for (let j = 0; j < pKeys.length; j++) {
              const pk = pKeys[j];
              const pv = v[pk];
              if (typeof pv === "function") continue;
              if (TLE_RESERVED_PACK_KEYS_RE.test(pk)) {
                if (/^core[_-]?ver(sion)?$/i.test(pk) && (typeof pv === "string" || typeof pv === "number")) {
                  acc.core = mergeComponentMeta(
                    acc.core,
                    { name: "TLE Core", version: String(pv).trim(), hash: "", channel: "", url: "", source: `${sourceHint}.${k}` },
                    `${sourceHint}.${k}`
                  );
                }
                continue;
              }
              addOrMergePack(acc.packMap, pk, pv, `${sourceHint}.${k}`);
            }
          }
        }
      } else if (
        depth < 2 &&
        typeof v === "object" &&
        /^(state|env|info|meta|config|registry|status|snapshot|loaded|resolved|active|versions|boot)$/i.test(k)
      ) {
        extractTleMetadataFromObject(v, acc, `${sourceHint}.${k}`, depth + 1, seen);
      }
    }
  }

  function scanWindowForTleGlobals(targetWin, scopeName, acc) {
    if (!targetWin) return;
    // 1. 优先支持标准主动暴露协议
    const hookNames = [
      "__TLE_GET_ENV_SNAPSHOT__",
      "__TLE_ENV_SNAPSHOT__",
      "__TLE_ENV__",
    ];
    for (const hk of hookNames) {
      try {
        const val = targetWin[hk];
        if (!val) continue;
        const data = typeof val === "function" ? val() : val;
        if (data && typeof data === "object") {
          acc.sources.add(`${scopeName}.${hk}`);
          extractTleMetadataFromObject(data, acc, `${scopeName}.${hk}`);
        }
      } catch (_) {}
    }

    // 2. 自动发现窗口上所有带 TLE 特征的全局对象
    let keys = [];
    try {
      keys = Object.keys(targetWin);
    } catch (_) {
      return;
    }

    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (!TLE_KEY_RE.test(k)) continue;
      if (/st-load-timer|__stPerfRecords|__ltNativeSurface/i.test(k)) continue;
      let val;
      try {
        val = targetWin[k];
      } catch (_) {
        continue;
      }
      if (!val || (typeof val !== "object" && typeof val !== "function")) continue;
      acc.detectedGlobals.push(`${scopeName}.${k}`);
      acc.sources.add(`${scopeName}.${k}`);
      try {
        if (typeof val.getEnvSnapshot === "function") {
          const snap = val.getEnvSnapshot();
          if (snap && typeof snap === "object") {
            extractTleMetadataFromObject(snap, acc, `${scopeName}.${k}.getEnvSnapshot()`);
          }
        }
      } catch (_) {}
      if (typeof val === "object") {
        extractTleMetadataFromObject(val, acc, `${scopeName}.${k}`);
      }
    }
  }

  function scanStorageForTleMeta(storage, storageLabel, acc) {
    if (!storage) return;
    let len = 0;
    try {
      len = storage.length;
    } catch (_) {
      return;
    }
    const maxScan = Math.min(len, 400);
    for (let i = 0; i < maxScan; i++) {
      let k = "";
      try {
        k = storage.key(i) || "";
      } catch (_) {
        continue;
      }
      if (!k || !TLE_KEY_RE.test(k)) continue;
      if (k.startsWith(NS) || TLE_SECRET_KEY_RE.test(k)) continue;
      let raw = "";
      try {
        raw = storage.getItem(k) || "";
      } catch (_) {
        continue;
      }
      acc.storageKeys.push(`${storageLabel}:${k} (${fmtBytes(raw.length)})`);
      if (!raw || raw.length > 260000) continue;
      const trimmed = raw.trim();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          const parsed = JSON.parse(trimmed);
          acc.sources.add(`${storageLabel}:${k}`);
          extractTleMetadataFromObject(parsed, acc, `${storageLabel}:${k}`);
        } catch (_) {}
      } else if (trimmed.length <= 200) {
        if (/manifest/i.test(k)) {
          acc.manifest = mergeComponentMeta(acc.manifest, parseComponentMeta(trimmed, k), `${storageLabel}:${k}`);
        } else if (/core/i.test(k)) {
          acc.core = mergeComponentMeta(acc.core, parseComponentMeta(trimmed, k), `${storageLabel}:${k}`);
        } else if (/runtime/i.test(k)) {
          acc.runtime = mergeComponentMeta(acc.runtime, parseComponentMeta(trimmed, k), `${storageLabel}:${k}`);
        }
      }
    }
  }

  const TLE_FRAMEWORK_SKIP_RE = /(?:^|[/.@-])(vue(?:\.runtime)?|vue-router|pinia|axios|react|preact|jquery|lodash|js-slash-runner|tavernhelper)(?:[/.@-]|$)|^https?:\/\/127\.0\.0\.1(?::\d+)?\/[0-9a-f-]{20,}$/i;

  function scanResourcesForTle(targetWin, isTleIframe, scopeName, acc) {
    if (!targetWin?.performance?.getEntriesByType) return;
    let entries = [];
    try {
      entries = targetWin.performance.getEntriesByType("resource") || [];
    } catch (_) {
      return;
    }

    for (let i = 0; i < entries.length; i++) {
      const r = entries[i];
      const rawUrl = String(r?.name || "");
      if (!rawUrl) continue;
      if (TLE_FRAMEWORK_SKIP_RE.test(rawUrl)) continue;
      const matchedTle = isTleIframe || TLE_KEY_RE.test(rawUrl);
      if (!matchedTle) continue;
      // 跳过纯图标/字体/酒馆核心静态资源
      if (/\/(lib|css|img|assets|fonts)\//i.test(rawUrl) && !TLE_KEY_RE.test(rawUrl)) continue;
      if (/\/api\/(chats|avatars|settings|quick-replies|worldinfo)/i.test(rawUrl)) continue;

      const cleanUrl = sanitizeTleUrl(rawUrl);
      if (acc.resourceUrlSet.has(cleanUrl)) continue;
      acc.resourceUrlSet.add(cleanUrl);
      acc.resourceUrls.push({ rawUrl, cleanUrl, scope: scopeName });

      const noQuery = cleanUrl.split("?")[0];
      const base = noQuery.split("/").pop() || cleanUrl;
      const ver = extractVersionFromText(cleanUrl);
      const commitMatch = cleanUrl.match(/@([0-9a-f]{7,40})\b/i);
      const hash = commitMatch ? commitMatch[1].slice(0, 12) : "";

      const isChannelJson = /\/channels\/([^/]+)\.json$/i.test(noQuery);
      const isLatestJson = /\/latest\.json$/i.test(noQuery) && !/\/loader\/latest\.json$/i.test(noQuery);
      const isManifestJson = /manifest/i.test(base) || (/manifest/i.test(cleanUrl) && /\.json(?:\?|$)/i.test(cleanUrl));

      if (isManifestJson || isChannelJson || isLatestJson) {
        const chMatch = noQuery.match(/\/channels\/([^/]+)\.json$/i);
        const branchMatch = noQuery.match(/Tavern-Layout-Engine\/([^/]+)\/latest\.json$/i);
        const channel = chMatch ? chMatch[1] : branchMatch ? branchMatch[1] : "";
        acc.manifestCandidates.push(rawUrl);
        acc.manifest = mergeComponentMeta(
          acc.manifest,
          { name: base, version: ver, hash, channel, url: cleanUrl, source: `${scopeName}:resource` },
          `${scopeName}:resource`
        );
      } else if (/(?:^|[/_-])core(?:[._/-]|$)/i.test(noQuery) && /\.m?js(?:\?|$)/i.test(cleanUrl)) {
        acc.core = mergeComponentMeta(
          acc.core,
          { name: base, version: ver, hash, channel: "", url: cleanUrl, source: `${scopeName}:resource` },
          `${scopeName}:resource`
        );
      } else if (/(?:\/runtime\/|(?:^|[/_-])runtime(?:[._/-]|$))/i.test(noQuery) && /\.m?js(?:\?|$)/i.test(cleanUrl)) {
        const rtVerMatch = noQuery.match(/\/runtime\/v?(\d+\.\d+(?:\.\d+)?)/i);
        acc.runtime = mergeComponentMeta(
          acc.runtime,
          { name: base, version: (rtVerMatch && rtVerMatch[1]) || ver, hash, channel: "", url: cleanUrl, source: `${scopeName}:resource` },
          `${scopeName}:resource`
        );
      } else if (
        /\.m?js(?:\?|$)/i.test(cleanUrl) &&
        (/pack|feature|module|plugin|addon|bundle/i.test(cleanUrl) || (isTleIframe && !/loader|bootstrap|log\.js/i.test(base)))
      ) {
        const packId = base.replace(/\.m?js$/i, "");
        addOrMergePack(
          acc.packMap,
          packId,
          { version: ver, hash, url: cleanUrl, enabled: true },
          `${scopeName}:resource`
        );
      }
    }
  }

  function formatComponentOneLine(comp) {
    if (!comp) return "未检测到";
    const parts = [];
    if (comp.name) parts.push(comp.name);
    if (comp.version && !String(comp.name || "").includes(comp.version)) {
      parts.push(`v${comp.version.replace(/^v/i, "")}`);
    }
    if (comp.channel) parts.push(`[${comp.channel}]`);
    if (comp.hash) parts.push(`#${comp.hash.slice(0, 8)}`);
    if (parts.length === 0 && comp.url) parts.push(comp.url);
    const main = parts.join(" ");
    if (comp.url && !main.includes(comp.url)) {
      return `${main} (${comp.url})`;
    }
    return main || "未检测到";
  }

  function buildTleFingerprintAndSummary(snapshot) {
    const bootKey = (snapshot.bootstraps || [])
      .map((b) => `${b.name}@${b.version || "?"}`)
      .sort()
      .join(",");
    const coreKey = snapshot.core
      ? `${snapshot.core.name || ""}@${snapshot.core.version || ""}:${snapshot.core.hash || ""}:${snapshot.core.url || ""}`
      : "";
    const rtKey = snapshot.runtime
      ? `${snapshot.runtime.name || ""}@${snapshot.runtime.version || ""}:${snapshot.runtime.hash || ""}:${snapshot.runtime.url || ""}`
      : "";
    const manKey = snapshot.manifest
      ? `${snapshot.manifest.name || ""}@${snapshot.manifest.version || ""}:${snapshot.manifest.hash || ""}:${snapshot.manifest.channel || ""}:${snapshot.manifest.url || ""}`
      : "";
    const packKey = (snapshot.packs || [])
      .map((p) => `${p.id}@${p.version || "?"}:${p.enabled === false ? "off" : "on"}`)
      .sort()
      .join(",");

    const statusKey = (snapshot.liveContract?.packages || []).map(p => p.id+"="+p.status).sort().join(",");
    const canonical = [bootKey, coreKey, rtKey, manKey, packKey, statusKey, tleHealth(snapshot.liveContract)].join("|");
    snapshot.detected = Boolean(
      snapshot.bootstraps.length > 0 ||
      snapshot.core ||
      snapshot.runtime ||
      snapshot.manifest ||
      snapshot.packs.length > 0 ||
      snapshot.totalListenerCount > 0
    );
    snapshot.fingerprint = snapshot.detected ? `TLE-${fnv1aHashHex(canonical)}` : "NO-TLE";

    const shortParts = [];
    if (snapshot.bootstraps.length > 0) {
      shortParts.push(
        snapshot.bootstraps.map((b) => `${b.shortName}${b.version ? ` ${b.version}` : ""}`).join(" + ")
      );
    }
    if (snapshot.core?.version || snapshot.core?.name) {
      shortParts.push(`Core ${snapshot.core.version || snapshot.core.name}`);
    }
    if (snapshot.runtime?.version || snapshot.runtime?.name) {
      shortParts.push(`Runtime ${snapshot.runtime.version || snapshot.runtime.name}`);
    }
    if (snapshot.manifest?.version || snapshot.manifest?.channel) {
      shortParts.push(`Manifest ${snapshot.manifest.version || snapshot.manifest.channel}`);
    }
    if (snapshot.packs.length > 0) {
      shortParts.push(`${snapshot.packs.length}个功能包`);
    }
    snapshot.summary = snapshot.detected
      ? shortParts.join(" · ") || `已检测到 TLE (${snapshot.fingerprint})`
      : "当前未检测到 TLE 运行实例";
    return snapshot;
  }

  function captureTleEnvironmentSnapshot(ctx, snapData = null) {
    const acc = {
      bootstraps: [],
      bootstrapMeta: null,
      core: null,
      runtime: null,
      manifest: null,
      packMap: new Map(),
      detectedGlobals: [],
      storageKeys: [],
      resourceUrlSet: new Set(),
      resourceUrls: [],
      manifestCandidates: [],
      sources: new Set(),
      chatChangedCount: 0,
      totalListenerCount: 0,
      topEvents: [],
    };

    // 1. 识别所有 TLE iframe（酒馆助手脚本容器）
    const tleIframes = [];
    try {
      const iframes = DOC.querySelectorAll("iframe");
      for (let i = 0; i < iframes.length; i++) {
        const fr = iframes[i];
        const rawLabel =
          fr.getAttribute("data-script-name") ||
          fr.id ||
          fr.name ||
          fr.title ||
          "";
        if (!TLE_KEY_RE.test(rawLabel) && !TLE_KEY_RE.test(fr.src || "")) continue;

        let displayName = rawLabel;
        let uuid = "";
        const thMatch = rawLabel.match(/^TH-script--(.+?)--([0-9a-f-]{8,})$/i);
        if (thMatch) {
          displayName = thMatch[1].trim();
          uuid = thMatch[2];
        }
        const ver = extractVersionFromText(displayName);
        const shortName = ver
          ? displayName.replace(ver, "").replace(/\s+/g, " ").trim()
          : displayName;

        acc.bootstraps.push({
          name: displayName,
          shortName: shortName || displayName,
          version: ver,
          uuid,
          iframeId: fr.id || "",
        });
        acc.sources.add(`iframe:${displayName}`);
        tleIframes.push({ frame: fr, name: displayName });
      }
    } catch (_) {}

    // 2. 扫描主窗口与每个 TLE iframe 内的全局对象 & 资源时间线
    scanWindowForTleGlobals(WIN, "window", acc);
    scanResourcesForTle(WIN, false, "window", acc);

    for (let i = 0; i < tleIframes.length; i++) {
      const { frame, name } = tleIframes[i];
      try {
        const fw = frame.contentWindow;
        if (fw) {
          scanWindowForTleGlobals(fw, `iframe[${name}]`, acc);
          scanResourcesForTle(fw, true, `iframe[${name}]`, acc);
        }
      } catch (_) {}
    }

    // 3. 只读扫描 localStorage / sessionStorage 中的 TLE 缓存元数据
    try { scanStorageForTleMeta(WIN.localStorage, "localStorage", acc); } catch (_) {}
    try { scanStorageForTleMeta(WIN.sessionStorage, "sessionStorage", acc); } catch (_) {}

    // 4. 统计 TLE 当前在酒馆 eventSource 中的监听器占用
    try {
      const es = ctx?.eventSource;
      const eventsObj = es?.events || es?._events || {};
      const ccKey = ctx?.event_types?.CHAT_CHANGED || "chat_id_changed";
      const evCounter = new Map();

      for (const [evName, bucket] of Object.entries(eventsObj)) {
        if (!Array.isArray(bucket)) continue;
        for (let i = 0; i < bucket.length; i++) {
          const rawFn = bucket[i];
          if (typeof rawFn !== "function" || isOwnScriptListener(rawFn)) continue;
          const realFn = getUnwrappedListener(rawFn);
          let isTleFn = false;
          for (let j = 0; j < tleIframes.length; j++) {
            try {
              const fw = tleIframes[j].frame.contentWindow;
              if (fw && fw.Function && realFn instanceof fw.Function) {
                isTleFn = true;
                break;
              }
            } catch (_) {}
          }
          if (!isTleFn) {
            const syncHit = resolveFunctionSourceSync(realFn);
            if (syncHit && TLE_KEY_RE.test(`${syncHit.extLabel} ${syncHit.sourcePath}`)) {
              isTleFn = true;
            }
          }
          if (isTleFn) {
            acc.totalListenerCount += 1;
            if (evName === ccKey) acc.chatChangedCount += 1;
            evCounter.set(evName, (evCounter.get(evName) || 0) + 1);
          }
        }
      }
      acc.topEvents = Array.from(evCounter.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([ev, cnt]) => `${describeEventShort(ev)}(${ev})×${cnt}`);
    } catch (_) {}

    const packs = Array.from(acc.packMap.values()).sort((a, b) => a.id.localeCompare(b.id));

    const snapshot = {
      capturedAt: nowTimeStr(),
      liveContract: captureLiveTleContract(),
      detected: false,
      fingerprint: "NO-TLE",
      summary: "",
      bootstraps: acc.bootstraps,
      bootstrapMeta: acc.bootstrapMeta,
      multiBootstrapWarning: acc.bootstraps.length > 1,
      core: acc.core,
      runtime: acc.runtime,
      manifest: acc.manifest,
      packs,
      chatChangedCount: acc.chatChangedCount,
      totalListenerCount: acc.totalListenerCount,
      topEvents: acc.topEvents,
      detectedGlobals: acc.detectedGlobals.slice(0, 10),
      storageKeys: acc.storageKeys.slice(0, 10),
      resourceUrls: acc.resourceUrls.map((x) => x.cleanUrl).slice(0, 12),
      _manifestCandidates: acc.manifestCandidates.slice(0, 3),
      sources: Array.from(acc.sources).slice(0, 10),
    };

    applyLiveTleContract(snapshot);
    return buildTleFingerprintAndSummary(snapshot);
  }

  async function enrichTleManifestFromCache(snapshot) {
    if (!snapshot || !snapshot._manifestCandidates?.length) return false;
    const urls = snapshot._manifestCandidates.slice();
    delete snapshot._manifestCandidates;

    const fetcher = state.nativeFetch || WIN.fetch.bind(WIN);
    const acc = {
      bootstraps: snapshot.bootstraps,
      bootstrapMeta: snapshot.bootstrapMeta,
      core: snapshot.core,
      runtime: snapshot.runtime,
      manifest: snapshot.manifest,
      packMap: new Map(snapshot.packs.map((p) => [p.id.toLowerCase(), { ...p }])),
      sources: new Set(snapshot.sources || []),
    };

    let updated = false;
    for (const url of urls) {
      try {
        const res = await fetcher(url, { cache: "force-cache" });
        if (!res || !res.ok) continue;
        const text = await res.text();
        if (!text || text.length > 300000) continue;
        const data = JSON.parse(text);
        if (data && typeof data === "object") {
          const clean = sanitizeTleUrl(url);
          acc.manifest = mergeComponentMeta(
            acc.manifest,
            parseComponentMeta(data, clean.split("/").pop()),
            `cached-manifest:${clean}`
          );
          if (acc.manifest && !acc.manifest.url) acc.manifest.url = clean;
          extractTleMetadataFromObject(data, acc, `cached-manifest:${clean}`);
          acc.sources.add(`manifest:${clean}`);
          updated = true;
        }
      } catch (_) {}
    }

    if (updated) {
      snapshot.core = acc.core;
      snapshot.runtime = acc.runtime;
      snapshot.manifest = acc.manifest;
      snapshot.packs = Array.from(acc.packMap.values()).sort((a, b) => a.id.localeCompare(b.id));
      snapshot.sources = Array.from(acc.sources).slice(0, 10);
      applyLiveTleContract(snapshot);
      buildTleFingerprintAndSummary(snapshot);
    }
    return updated;
  }

  function compareTleEnvs(envA, envB) {
    if (!envA && !envB) {
      return { status: "none", same: true, verdict: "未包含 TLE 环境快照", changes: [] };
    }
    const detA = Boolean(envA?.detected);
    const detB = Boolean(envB?.detected);
    if (!detA && !detB) {
      return { status: "none", same: true, verdict: "ℹ️ 两次测速均未检测到 TLE 运行实例", changes: [] };
    }

    const changes = [];
    const bootStr = (env) =>
      (env?.bootstraps || []).map((b) => `${b.name}${b.version && !b.name.includes(b.version) ? " v" + b.version : ""}`).sort().join(" + ") || "无";
    const bA = bootStr(envA);
    const bB = bootStr(envB);
    if (bA !== bB) {
      changes.push({ field: "入口脚本 (Bootstrap/Loader)", a: bA, b: bB });
    }

    const cA = formatComponentOneLine(envA?.core);
    const cB = formatComponentOneLine(envB?.core);
    if (cA !== cB) changes.push({ field: "Core", a: cA, b: cB });

    const rA = formatComponentOneLine(envA?.runtime);
    const rB = formatComponentOneLine(envB?.runtime);
    if (rA !== rB) changes.push({ field: "Runtime", a: rA, b: rB });

    const mA = formatComponentOneLine(envA?.manifest);
    const mB = formatComponentOneLine(envB?.manifest);
    if (mA !== mB) changes.push({ field: "Manifest", a: mA, b: mB });

    // 功能包逐个比对
    const pMapA = new Map((envA?.packs || []).map((p) => [p.id.toLowerCase(), p]));
    const pMapB = new Map((envB?.packs || []).map((p) => [p.id.toLowerCase(), p]));
    const allPackKeys = new Set([...pMapA.keys(), ...pMapB.keys()]);
    const packDiffs = [];
    for (const pk of allPackKeys) {
      const pa = pMapA.get(pk);
      const pb = pMapB.get(pk);
      const fmtP = (p) =>
        p ? `${p.version || "未知版本"}${p.enabled === false ? "(禁用)" : ""}` : "未加载";
      if (!pa && pb) {
        packDiffs.push(`+${pb.id} (${fmtP(pb)})`);
      } else if (pa && !pb) {
        packDiffs.push(`-${pa.id} (原 ${fmtP(pa)})`);
      } else if (pa && pb && fmtP(pa) !== fmtP(pb)) {
        packDiffs.push(`${pb.id}: ${fmtP(pa)} → ${fmtP(pb)}`);
      }
    }
    if (packDiffs.length > 0) {
      changes.push({ field: "功能包版本变化", a: `${pMapA.size} 个`, b: packDiffs.join("；") });
    }

    const lA = envA?.chatChangedCount ?? 0;
    const lB = envB?.chatChangedCount ?? 0;
    if (lA !== lB) {
      changes.push({ field: "TLE CHAT_CHANGED 监听", a: `${lA} 个`, b: `${lB} 个 (${lB - lA >= 0 ? "+" : ""}${lB - lA})` });
    }

    const fpA = envA?.fingerprint || "NO-TLE";
    const fpB = envB?.fingerprint || "NO-TLE";
    const healthA = tleHealth(envA?.liveContract);
    const healthB = tleHealth(envB?.liveContract);
    const unverified = healthA !== "ready" || healthB !== "ready";
    if (unverified) changes.push({ field: "Core 与功能包就绪检查", a: healthA, b: healthB });
    const same = !unverified && fpA === fpB && changes.length === 0;

    return {
      status: same ? "same" : "diff",
      same,
      fpA,
      fpB,
      verdict: unverified ? "⚠️ 运行状态异常或无法验证，请检查 Core 与功能包后再比较。"
        : same
        ? `✅ TLE 版本、激活状态与监听数量一致（${fpA}），请另核对测试条件。`
        : `⚠️ TLE 运行环境或监听数量存在差异（${fpA} → ${fpB}）。`,
      changes,
    };
  }

  function appendTleSnapshotMarkdown(lines, tle) {
    if (!tle) return;
    if (!tle.detected) {
      lines.push("- **TLE 运行环境**：未检测到活跃的 TLE 实例");
      return;
    }
    const bootText = tle.bootstraps.length
      ? tle.bootstraps.map((b) => `${b.name}${b.uuid ? ` (${b.uuid.slice(0, 8)})` : ""}`).join(" + ")
      : formatComponentOneLine(tle.bootstrapMeta);
    lines.push(
      `- **TLE 环境指纹**：\`${tle.fingerprint}\`${tle.multiBootstrapWarning ? " ⚠️检测到多个 TLE 入口同时运行!" : ""}`,
      `- **TLE 入口 (Bootstrap/Loader)**：${bootText}`,
      `- **TLE Core**：${formatComponentOneLine(tle.core)}`,
      `- **TLE Runtime**：${formatComponentOneLine(tle.runtime)}`,
      `- **TLE Manifest**：${formatComponentOneLine(tle.manifest)}`,
      `- **TLE 监听占用**：CHAT_CHANGED ×${tle.chatChangedCount} / 全站共 ${tle.totalListenerCount} 个${tle.topEvents?.length ? `（${tle.topEvents.slice(0, 5).join("、")}）` : ""}`
    );
    if (tle.liveContract) lines.push(`- **活动实例契约**：${tle.liveContract.core ? `${tle.liveContract.core.version} / API ${tle.liveContract.core.apiVersion} / ready=${tle.liveContract.core.ready}` : "未读取到直接契约"} · 活动包 ${tle.liveContract.packages.length} · manifest 活动版本 ${tle.liveContract.manifestVersion || "未暴露（缓存/远程版本不等于实际运行）"}`);
    if (tle.packs?.length) {
      const packStr = tle.packs
        .map((p) => `${p.id}@${p.version || "?"}${p.enabled === false ? "(关)" : ""}`)
        .join("、");
      lines.push(`- **TLE 功能包 (${tle.packs.length} 个)**：${packStr}`);
    } else {
      lines.push("- **TLE 功能包**：未检测到公开的功能包清单（若打包在闭包内，可让 TLE 挂载 `window.parent.__TLE_ENV__`）");
    }
    if (tle.resourceUrls?.length) {
      lines.push(`- **TLE 捕获资源 (${tle.resourceUrls.length})**：${tle.resourceUrls.slice(0, 6).join("、")}`);
    }
  }

  function renderTleSnapshotHtml(tle, compact = false) {
    if (!tle) return "";
    if (!tle.detected) {
      return `<div style="opacity:.75;">当前未检测到活跃的 TLE 运行实例（若刚刚开启了 TLE 脚本，请点「刷新快照」）。</div>`;
    }

    const bootText = tle.bootstraps.length
      ? tle.bootstraps.map((b) => b.name).join(" + ")
      : formatComponentOneLine(tle.bootstrapMeta);

    const warnBanner = tle.multiBootstrapWarning
      ? `<div style="padding:4px 7px;border-radius:6px;background:rgba(248,113,113,.16);color:#fca5a5;font-weight:700;">⚠️ 检测到 ${tle.bootstraps.length} 个 TLE 入口脚本同时运行，可能造成重复监听与性能拖慢！</div>`
      : "";

    const packsHtml = tle.packs?.length
      ? `<div class="lt-ev-chips">${tle.packs
          .map(
            (p) =>
              `<span class="lt-ev-chip" title="${esc(p.url || p.source || p.id)}">${esc(p.id)} <b>${esc(p.version || "?")}</b>${p.enabled === false ? " (关)" : ""}</span>`
          )
          .join("")}</div>`
      : `<div style="opacity:.74;">未检测到公开功能包清单（支持自动读全局/storage/远程资源，或由 TLE 暴露 <code>window.parent.__TLE_ENV__</code>）</div>`;

    const extraInfo =
      !compact && (tle.detectedGlobals?.length || tle.resourceUrls?.length)
        ? `<div style="font-size:12px;opacity:.75;margin-top:2px;">
             ${tle.detectedGlobals?.length ? `命中全局: ${esc(tle.detectedGlobals.slice(0, 4).join("、"))}<br>` : ""}
             ${tle.resourceUrls?.length ? `命中资源: ${esc(tle.resourceUrls.slice(0, 4).join("、"))}` : ""}
           </div>`
        : "";

    return `
      ${warnBanner}
      <div class="lt-diag-item">
        <span>环境指纹</span>
        <span class="lt-mono lt-c2">${esc(tle.fingerprint)}</span>
      </div>
      <div class="lt-diag-item">
        <span>入口 (Bootstrap/Loader)</span>
        <span style="text-align:right;font-weight:700;">${esc(bootText)}</span>
      </div>
      <div class="lt-diag-item">
        <span>Core</span>
        <span style="text-align:right;">${esc(formatComponentOneLine(tle.core))}</span>
      </div>
      <div class="lt-diag-item">
        <span>Runtime</span>
        <span style="text-align:right;">${esc(formatComponentOneLine(tle.runtime))}</span>
      </div>
      <div class="lt-diag-item">
        <span>Manifest</span>
        <span style="text-align:right;">${esc(formatComponentOneLine(tle.manifest))}</span>
      </div>
      <div class="lt-diag-item">
        <span>TLE 监听占用</span>
        <span class="lt-mono lt-warn">CHAT_CHANGED ×${tle.chatChangedCount} / 全站 ${tle.totalListenerCount}</span>
      </div>
      <div style="margin-top:2px;font-weight:700;">功能包版本 (${tle.packs?.length || 0})</div>
      ${packsHtml}
      ${extraInfo}
    `;
  }

  async function refreshLiveTleSnapshot() {
    if (state.tleScanning) return;
    state.tleScanning = true;
    updateLiveTleUi();
    try {
      const ctx = getSTContext();
      const snap = captureTleEnvironmentSnapshot(ctx);
      await enrichTleManifestFromCache(snap);
      state.liveTleSnapshot = snap;
    } catch (err) {
      log("采集 TLE 运行环境失败", err);
    } finally {
      state.tleScanning = false;
      updateLiveTleUi();
    }
  }

  function updateLiveTleUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "tle")) return;
    const root = panel?.__tiRoot;
    if (!root) return;

    const badge = root.querySelector(".lt-tle-badge");
    const status = root.querySelector(".lt-tle-status");
    const body = root.querySelector(".lt-tle-body");
    const btn = root.querySelector(".lt-tle-refresh");
    if (!status || !body) return;

    if (btn) {
      btn.disabled = state.tleScanning;
      btn.textContent = state.tleScanning ? "识别中…" : "刷新快照";
    }

    const tle = state.liveTleSnapshot;
    if (badge) {
      if (tle?.multiBootstrapWarning) {
        badge.textContent = `多入口×${tle.bootstraps.length}`;
        badge.className = "lt-badge-pill warn";
      } else if (tle?.detected) {
        badge.textContent = tle.fingerprint;
        badge.className = "lt-badge-pill on";
      } else {
        badge.textContent = "未扫描";
        badge.className = "lt-badge-pill";
      }
    }

    if (!tle) {
      status.textContent = "每次测速自动抓取 TLE 版本快照；也可点「刷新快照」立即查看当前 Core / Runtime / Manifest / 功能包。";
      body.innerHTML = "";
      return;
    }

    status.textContent = tle.detected
      ? `${tle.summary}（${tle.capturedAt}）`
      : `未检测到活跃 TLE（${tle.capturedAt}）`;
    body.innerHTML = tle.detected
      ? `<details class="lt-details" open><summary>查看当前 TLE 环境详情</summary><div class="lt-diag-block">${renderTleSnapshotHtml(tle, false)}</div></details>`
      : "";
  }

  function getEnvSnapshot(ctx) {
    const nav = WIN.navigator || {};
    const ua = String(nav.userAgent || "");
    let platform = "未知设备";
    if (/iPhone|iPad|iPod/i.test(ua)) platform = "iOS";
    else if (/Android/i.test(ua)) platform = "Android";
    else if (/Windows/i.test(ua)) platform = "Windows";
    else if (/Mac OS X/i.test(ua)) platform = "macOS";
    else if (/Linux/i.test(ua)) platform = "Linux";

    let browser = "Browser";
    if (/Edg\//i.test(ua)) browser = "Edge";
    else if (/Chrome\//i.test(ua)) browser = "Chrome";
    else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = "Safari";
    else if (/Firefox\//i.test(ua)) browser = "Firefox";

    const cores = Number.isFinite(nav.hardwareConcurrency) ? nav.hardwareConcurrency : null;
    const ramGB = Number.isFinite(nav.deviceMemory) ? nav.deviceMemory : null;

    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    let totalChars = 0;
    let totalSwipes = 0;
    let maxMesChars = 0;
    for (let i = 0; i < chat.length; i++) {
      const m = chat[i];
      if (!m || typeof m !== "object") continue;
      const len = typeof m.mes === "string" ? m.mes.length : 0;
      totalChars += len;
      if (len > maxMesChars) maxMesChars = len;
      if (Array.isArray(m.swipes)) {
        totalSwipes += m.swipes.length;
        for (let j = 0; j < m.swipes.length; j++) {
          if (typeof m.swipes[j] === "string") totalChars += m.swipes[j].length;
        }
      }
    }

    let chatChangedListeners = null;
    try {
      const es = ctx?.eventSource;
      const evKey = ctx?.event_types?.CHAT_CHANGED;
      if (es && evKey) {
        const list =
          es.events?.[evKey] ||
          es._events?.[evKey] ||
          (typeof es.listeners === "function" ? es.listeners(evKey) : null);
        if (Array.isArray(list)) chatChangedListeners = list.length;
      }
    } catch (_) {}

    let enabledRegexCount = null;
    try {
      const regexArr = ctx?.extensionSettings?.regex;
      if (Array.isArray(regexArr)) {
        enabledRegexCount = regexArr.filter((r) => r && !r.disabled).length;
      }
    } catch (_) {}

    let extSettingsCount = null;
    try {
      if (ctx?.extensionSettings && typeof ctx.extensionSettings === "object") {
        extSettingsCount = Object.keys(ctx.extensionSettings).length;
      }
    } catch (_) {}

    return {
      platform,
      browser,
      cores,
      ramGB,
      totalChars,
      totalSwipes,
      maxMesChars,
      chatChangedListeners,
      enabledRegexCount,
      extSettingsCount,
    };
  }

  function copyTextSafe(text) {
    if (WIN.navigator?.clipboard?.writeText) {
      return WIN.navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    }
    return fallbackCopy(text);
  }

  function fallbackCopy(text) {
    return new Promise((resolve, reject) => {
      try {
        const ta = DOC.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.cssText =
          "position:fixed;left:-9999px;top:-9999px;opacity:0;pointer-events:none;";
        DOC.body.appendChild(ta);
        ta.select();
        const ok = DOC.execCommand("copy");
        ta.remove();
        if (ok) resolve();
        else reject(new Error("execCommand copy returned false"));
      } catch (err) {
        reject(err);
      }
    });
  }

  function ensureStyle() {
    if (DOC.getElementById(STYLE_ID)) return;
    const style = DOC.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
#${MIN_PILL_ID}{position:fixed;right:12px;top:76px;z-index:4101;display:none;flex-direction:column;align-items:stretch;gap:5px;max-width:min(312px,calc(100vw - 24px));box-sizing:border-box;padding:7px 10px;border-radius:14px;border:0;background:rgb(from var(--SmartThemeBlurTintColor,#25252b) r g b / 1);color:var(--SmartThemeBodyColor,#f4f4f5);box-shadow:0 1px 2px rgba(0,0,0,.34);font-family:var(--mainFontFamily,-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif);font-size:12px;line-height:1.35;user-select:none;touch-action:none;cursor:grab}
@supports not (color:rgb(from red r g b)){#${MIN_PILL_ID}{background:var(--SmartThemeBlurTintColor,#25252b)}}
#${MIN_PILL_ID}:active{cursor:grabbing}
#${MIN_PILL_ID} .lt-pill-row{display:flex;align-items:center;gap:6px;min-width:0}
#${MIN_PILL_ID} .lt-pill-row-actions{justify-content:space-between}
#${MIN_PILL_ID} .lt-pill-dot{width:8px;height:8px;border-radius:50%;background:#888;flex:none}
#${MIN_PILL_ID} .lt-pill-dot.waiting{background:#34d399}
#${MIN_PILL_ID} .lt-pill-dot.measuring{background:#fbbf24}
#${MIN_PILL_ID} .lt-pill-count{flex:none;padding:1px 7px;border-radius:999px;background:rgba(127,127,127,.22);font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
#${MIN_PILL_ID} .lt-pill-count.warn{background:rgba(239,68,68,.20);color:color-mix(in srgb,var(--SmartThemeBodyColor,#f4f4f5) 45%,#dc2626)}
#${MIN_PILL_ID} .lt-pill-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px}
#${MIN_PILL_ID}[data-lab] .lt-pill-text{white-space:normal;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
#${MIN_PILL_ID}[data-lab]{z-index:10060}
#${MIN_PILL_ID}[data-bench] .lt-pill-text{white-space:normal;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
#${MIN_PILL_ID}[data-bench]{z-index:10090}
#${MIN_PILL_ID} .lt-pill-btns{display:flex;align-items:center;gap:6px;flex:none;margin-left:auto}
#${MIN_PILL_ID} .lt-pill-btn{border:1px solid transparent;background:rgba(127,127,127,.25);color:inherit;border-radius:999px;padding:2px 10px;font-size:12px;cursor:pointer;line-height:1.4;font-weight:600;white-space:nowrap}
#${MIN_PILL_ID} .lt-pill-btn.primary{background:var(--SmartThemeQuoteColor,#4a76a8);color:rgb(from var(--SmartThemeBlurTintColor,#25252b) r g b / 1);border-color:transparent}
#${MIN_PILL_ID} .lt-pill-btn.danger{background:#b94b4b;color:#fff;border-color:transparent}
`;
    DOC.head.appendChild(style);
  }

  function panelStyles() {
    return `
:host {
  font-family: var(--mainFontFamily, -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif);
  font-size: 13px;
  line-height: 1.5;
  color: var(--SmartThemeBodyColor, #f4f4f5);
  text-shadow: none;
  text-align: left;
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

.lt-card {
  width: 100%;
  max-height: inherit;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 14px;
  background: rgb(from var(--SmartThemeBlurTintColor, #25252b) r g b / 1);
  color: inherit;
  box-shadow: 0 1px 2px rgba(0, 0, 0, .28);
}

.lt-head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 12px;
  cursor: grab;
  user-select: none;
  touch-action: none;
  background: color-mix(in srgb,var(--SmartThemeEmColor) 6%,rgba(127, 127, 127, .12));
}

.lt-head:active {
  cursor: grabbing;
}

.lt-title {
  font-size: 14px;
  font-weight: 700;
  display: flex;
  align-items: center;
  gap: 6px;
}

.lt-head-btns {
  display: flex;
  align-items: center;
  gap: 5px;
}

.lt-icon-btn {
  border: 1px solid transparent;
  background: rgba(127, 127, 127, .20);
  color: inherit;
  font: inherit;
  line-height: 1;
  cursor: pointer;
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color .15s ease;
}

.lt-icon-btn svg {
  display: block;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.lt-icon-btn:hover {
  background: rgba(127, 127, 127, .28);
}

.lt-body {
  width: 100%;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable both-edges;
  scrollbar-width: thin;
  scrollbar-color: var(--SmartThemeQuoteColor, #4a76a8) transparent;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.lt-body::-webkit-scrollbar {
  width: 6px;
}

.lt-body::-webkit-scrollbar-track {
  background: transparent;
}

.lt-body::-webkit-scrollbar-thumb {
  background: var(--SmartThemeQuoteColor, #4a76a8);
  border-radius: 10px;
}

.lt-body::-webkit-scrollbar-button {
  display: none;
}

.lt-run-control {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 10px;
  border-radius: 10px;
  background: rgba(127, 127, 127, .10);
}

.lt-run-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.lt-run-title {
  font-size: 13px;
  font-weight: 700;
  display: flex;
  align-items: center;
  gap: 6px;
}

.lt-state-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #888;
  flex: none;
}

.lt-state-dot.waiting { background: #34d399; }
.lt-state-dot.measuring { background: #fbbf24; }
.lt-state-dot.done { background: #60a5fa; }
.lt-state-dot.err { background: #f87171; }

.lt-run-status {
  font-size: 12px;
  opacity: .86;
  word-break: break-word;
}

.lt-run-status.err {
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 45%, #dc2626);
  opacity: 1;
}

.lt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

select,
input.lt-input,
button.lt-btn {
  border: 1px solid transparent;
  border-radius: 8px;
  padding: 5px 9px;
  color: inherit;
  font: inherit;
  font-size: 12.5px;
  box-sizing: border-box;
}

select,
input.lt-input {
  background: rgb(from var(--SmartThemeBlurTintColor, #25252b) r g b / 1);
  border-color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 18%, transparent);
  outline: none;
  transition: border-color .15s, box-shadow .15s;
}

select {
  cursor: pointer;
}

select option {
  background: rgb(from var(--SmartThemeBlurTintColor, #25252b) r g b / 1);
  color: var(--SmartThemeBodyColor, #f4f4f5);
}

@supports not (color:rgb(from red r g b)) {
  .lt-card, select, select option, input.lt-input {background:var(--SmartThemeBlurTintColor,#25252b)}
}

select:focus,
input.lt-input:focus {
  border-color: var(--SmartThemeQuoteColor, #4a76a8);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--SmartThemeQuoteColor, #4a76a8) 22%, transparent);
}

input.lt-input[type="number"] {
  font-variant-numeric: tabular-nums;
}

.ft-history-field:not([hidden]) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
}

.ft-history-field[hidden] {
  display: none !important;
}

.ft-history-field select {
  flex: 1 1 9em;
  min-width: 0;
  max-width: 100%;
  margin: 0;
}

.ft-history-field input[data-m="foldLimit"] {
  width: 5.2em;
  flex: 0 0 5.2em;
  margin: 0;
  padding: 4px 8px;
  text-align: center;
  appearance: textfield;
  -moz-appearance: textfield;
}

.ft-history-field input[data-m="foldLimit"]::-webkit-outer-spin-button,
.ft-history-field input[data-m="foldLimit"]::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.lt-sub-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 9px;
  margin-top: 3px;
  border-top: 1px dashed color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 22%, transparent);
}
.lt-offline-mgr > summary {
  cursor: pointer;
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  user-select: none;
}
.lt-offline-mgr > summary::-webkit-details-marker { display: none; }
.lt-offline-body { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; }
.lt-offline-list { display: flex; flex-direction: column; gap: 5px; max-height: 280px; overflow: auto; }
.lt-offline-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 14%, transparent);
  background: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 4%, transparent);
  font-size: 12px;
}
.lt-offline-item.is-risk {
  border-color: color-mix(in srgb, #f59e0b 48%, transparent);
}
.lt-offline-meta { min-width: 0; flex: 1 1 auto; display: flex; flex-direction: column; gap: 2px; }
.lt-offline-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.lt-offline-sub { font-size: 11px; opacity: .76; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lt-offline-ops { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; }

button.lt-btn {
  appearance: none;
  cursor: pointer;
  background: rgb(from var(--SmartThemeQuoteColor, #8b91bd) r g b / .25);
  color: var(--SmartThemeBodyColor, #f4f4f5);
  white-space: nowrap;
  flex-shrink: 0;
  max-width: 100%;
  transition: background .15s;
}

button.lt-btn:hover {
  background: rgb(from var(--SmartThemeQuoteColor, #8b91bd) r g b / .28);
}

button.lt-btn.primary {
  background: var(--SmartThemeQuoteColor, #4a76a8);
  color: rgb(from var(--SmartThemeBlurTintColor, #25252b) r g b / 1);
  border-color: transparent;
  font-weight: 600;
}

button.lt-btn.danger {
  background: #b94b4b;
  color: #fff;
  border-color: transparent;
  font-weight: 600;
}

.lt-run-toggle {
  flex: none;
  min-width: 98px;
}

.lt-box {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(127, 127, 127, .10);
}

.lt-boost-box {
  background: rgb(from var(--SmartThemeQuoteColor, #4a76a8) r g b / .12);
}

.lt-switch-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  user-select: none;
  font-weight: 700;
  font-size: 12.5px;
}

.lt-switch-label input[type="checkbox"] {
  width: 15px;
  height: 15px;
  accent-color: var(--SmartThemeQuoteColor, #4a76a8);
  cursor: pointer;
  margin: 0;
}

.lt-badge-pill {
  font-size: 12px;
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(127, 127, 127, .22);
  font-weight: 600;
}

.lt-badge-pill.on {
  background: #2e8b57;
  color: #fff;
}

.lt-sub-status {
  font-size: 12px;
  opacity: .86;
  word-break: break-word;
}

.lt-section-label {
  font-size: 12px;
  font-weight: 700;
  opacity: .92;
}

.lt-seg {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
}

.lt-rt-pill {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 600;
  background: rgba(139, 92, 246, .20);
  border: 1px solid rgba(139, 92, 246, .34);
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 72%, #7c3aed);
  margin-right: 5px;
}

.lt-rt-close-box {
  margin-top: 4px;
  padding: 5px 7px;
  border-radius: 7px;
  background: rgba(127, 127, 127, .09);
  border: 1px dashed var(--SmartThemeBorderColor, rgba(127, 127, 127, .3));
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.lt-seg-btn {
  border: 1px solid transparent;
  border-radius: 8px;
  padding: 5px 8px;
  background: rgba(127, 127, 127, .20);
  color: inherit;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  text-align: center;
}

.lt-seg-btn.active {
  background: var(--SmartThemeQuoteColor, #4a76a8);
  color: rgb(from var(--SmartThemeBlurTintColor, #25252b) r g b / 1);
  border-color: transparent;
  font-weight: 700;
}

.lt-summary-box {
  border: 1px solid transparent;
  border-radius: 10px;
  padding: 8px 10px;
  background: rgba(127, 127, 127, .08);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}

.lt-summary-row {
  padding: 6px 8px;
  border-radius: 8px;
  background: rgba(127, 127, 127, .08);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.lt-summary-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-weight: 700;
}

.lt-delta-good { color: color-mix(in srgb,var(--SmartThemeBodyColor) 30%,#34d399); font-weight: 700; }
.lt-delta-bad { color: color-mix(in srgb,var(--SmartThemeBodyColor) 20%,#f87171); font-weight: 700; }

.lt-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.lt-empty {
  text-align: center;
  padding: 14px 8px;
  font-size: 12px;
  opacity: .75;
  border: 1px dashed var(--SmartThemeBorderColor, rgba(127, 127, 127, .3));
  border-radius: 10px;
}

.lt-rec-card {
  border: 1px solid transparent;
  border-radius: 10px;
  padding: 8px 10px;
  background: rgba(127, 127, 127, .10);
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}

.lt-rec-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
}

.lt-rec-title {
  font-weight: 700;
  word-break: break-all;
  font-size: 12.5px;
}

.lt-rec-btns {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}

.lt-card-copy-btn {
  border: 1px solid transparent;
  background: rgb(from var(--SmartThemeQuoteColor, #4a76a8) r g b / .25);
  color: inherit;
  border-radius: 5px;
  padding: 1px 7px;
  font-size: 12px;
  line-height: 1.5;
  cursor: pointer;
  white-space: nowrap;
}

.lt-card-copy-btn:hover {
  background: var(--SmartThemeQuoteColor, #4a76a8);
  color: rgb(from var(--SmartThemeBlurTintColor, #25252b) r g b / 1);
  border-color: transparent;
}

.lt-idx-badge {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 700;
  background: rgb(from var(--SmartThemeQuoteColor, #4a76a8) r g b / .24);
  margin-right: 5px;
}

.lt-tag-badge {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 600;
  background: rgba(127, 127, 127, .24);
  margin-right: 5px;
}

.lt-boost-pill {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 600;
  background: rgba(46, 139, 87, .28);
  color: color-mix(in srgb,var(--SmartThemeBodyColor),#6ee7b7);
  margin-right: 5px;
}

.lt-del-btn {
  border: none;
  background: rgba(127, 127, 127, .14);
  color: inherit;
  border-radius: 5px;
  width: 24px;
  height: 24px;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  flex: none;
}

.lt-del-btn:hover {
  background: rgba(185, 75, 75, .75);
  color: #fff;
}

.lt-metric-line {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}

.lt-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-weight: 700;
}

.lt-c1 { color: color-mix(in srgb,#7dd3fc,var(--SmartThemeUnderlineColor)); }
.lt-c2 { color: color-mix(in srgb,#4ade80 30%,var(--SmartThemeQuoteColor)); }
.lt-c3 { color: color-mix(in srgb,#c4b5fd,var(--SmartThemeEmColor)); }
.lt-warn { color: color-mix(in srgb, #fbbf24, var(--SmartThemeBodyColor) 20%); }

.lt-meta-line {
  font-size: 12px;
  opacity: .8;
  padding-top: 3px;
  border-top: 1px solid var(--SmartThemeBorderColor, rgba(127, 127, 127, .2));
}

.lt-details {
  margin-top: 4px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: rgba(127, 127, 127, .10);
  padding: 5px 8px;
}

/* Native disclosure behavior, using the host's solid Font Awesome face in Shadow DOM. */
.lt-card details > summary {
  list-style: none;
  cursor: pointer;
}
.lt-card details > summary::-webkit-details-marker { display: none; }
.lt-card details > summary::marker { content: ""; }
.lt-card details > summary::before {
  content: "\\f054";
  font: var(--fa-font-solid, 900 1em/1 "Font Awesome 6 Free", "Font Awesome 7 Free", "Font Awesome 5 Free");
  font-size: .85em;
  display: inline-block;
  width: 1.2em;
  margin-inline-end: .35em;
  text-align: center;
}
.lt-card details[open] > summary::before { content: "\\f078"; }

.lt-details summary {
  cursor: pointer;
  font-weight: 700;
  font-size: 12px;
  user-select: none;
}

.lt-diag-block {
  margin-top: 6px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
}

.lt-diag-sub {
  font-weight: 700;
  opacity: .92;
  margin-top: 4px;
}

.lt-diag-item {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding: 3px 0;
  border-bottom: 1px dashed var(--SmartThemeBorderColor, rgba(127, 127, 127, .18));
  word-break: break-all;
}

.lt-code-snip {
  display: block;
  margin-top: 2px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  opacity: .72;
  word-break: break-all;
}

.lt-tabs {
  flex: none;
  display: flex;
  align-items: stretch;
  gap: 5px;
  padding: 6px 10px;
  background: color-mix(in srgb, var(--SmartThemeEmColor) 4%, rgba(127, 127, 127, .08));
}

.lt-tab-btn {
  appearance: none;
  border: 1px solid transparent;
  border-radius: 8px;
  padding: 5px 6px;
  background: rgba(127, 127, 127, .16);
  color: inherit;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  flex: 1 1 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  white-space: nowrap;
  min-width: 0;
  transition: background .15s, color .15s;
}

.lt-tab-btn[data-tab="tle"] {
  flex: 0 0 auto;
  padding: 5px 10px;
}

.lt-tab-btn:hover {
  background: rgba(127, 127, 127, .24);
}

.lt-tab-btn.active {
  background: var(--SmartThemeQuoteColor, #4a76a8);
  color: rgb(from var(--SmartThemeBlurTintColor, #25252b) r g b / 1);
  font-weight: 700;
}

.lt-tab-count {
  font-size: 11px;
  line-height: 1.1;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(127, 127, 127, .26);
  font-weight: 700;
  flex: none;
}

.lt-tab-btn.active .lt-tab-count {
  background: rgba(255, 255, 255, .24);
  color: inherit;
}

.lt-tab-count.warn {
  background: #b94b4b;
  color: #fff;
}

.lt-tab-pane {
  display: none;
  flex-direction: column;
  gap: 9px;
}

.lt-tab-pane.active {
  display: flex;
}

.lt-info-tip {
  padding: 6px 9px;
  border-radius: 8px;
  background: rgba(127, 127, 127, .08);
  font-size: 12px;
  line-height: 1.45;
  opacity: .84;
}

.lt-actions {
  flex: none;
  display: flex;
  flex-direction: column;
  padding: 7px 10px;
  background: color-mix(in srgb,var(--SmartThemeEmColor) 6%,rgba(127, 127, 127, .12));
}

.lt-actions-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(0, 1.15fr) minmax(84px, 0.85fr);
  gap: 6px;
}

.lt-actions-grid .lt-btn {
  padding: 5px 8px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lt-src-path {
  display: block;
  font-size: 12px;
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 68%, #2563eb);
  margin-top: 2px;
  word-break: break-all;
}

.lt-ext-evs {
  display: block;
  font-size: 12px;
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 68%, #7c3aed);
  margin-top: 1px;
  word-break: break-word;
}

.lt-dup-pill {
  display: inline-block;
  padding: 0 6px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 700;
  background: rgba(239, 68, 68, .20);
  border: 1px solid rgba(239, 68, 68, .34);
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 65%, #dc2626);
  margin-left: 4px;
}

.lt-pill-info {
  display: inline-block;
  padding: 0 6px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 600;
  background: rgba(59, 130, 246, .14);
  border: 1px solid rgba(59, 130, 246, .28);
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 62%, #2563eb);
  margin-left: 4px;
}

.lt-pill-ok {
  display: inline-block;
  padding: 0 6px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 600;
  background: rgba(16, 185, 129, .15);
  border: 1px solid rgba(16, 185, 129, .32);
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 50%, #15803d);
  margin-left: 4px;
}

.lt-pill-purple {
  display: inline-block;
  padding: 0 6px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 600;
  background: rgba(139, 92, 246, .15);
  border: 1px solid rgba(139, 92, 246, .32);
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 62%, #7c3aed);
  margin-left: 4px;
}

.lt-pill-warn {
  display: inline-block;
  padding: 0 6px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 600;
  background: rgba(245, 158, 11, .16);
  border: 1px solid rgba(245, 158, 11, .34);
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 48%, #b45309);
  margin-left: 4px;
}

.lt-ev-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 2px 0 4px;
}

.lt-ev-chip {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 12px;
  background: rgba(127, 127, 127, .18);
}

.lt-badge-pill.warn {
  background: #b94b4b;
  color: #fff;
}

.lt-bb-crash-area {
  display: none;
  flex-direction: column;
  gap: 5px;
  margin-top: 4px;
  padding: 8px 9px;
  border-radius: 9px;
  border: 1px solid rgba(248, 113, 113, .65);
  background: rgba(185, 75, 75, .16);
}

.lt-crash-title {
  font-weight: 700;
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 55%, #dc2626);
  font-size: 12.5px;
}

.lt-crash-suspects {
  font-size: 12px;
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 68%, #b45309);
  line-height: 1.45;
}

.lt-bb-risk-area {
  display: none;
  margin-top: 4px;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px dashed var(--SmartThemeBorderColor, rgba(127, 127, 127, .35));
  background: rgba(127, 127, 127, .06);
  font-size: 12px;
  line-height: 1.45;
}

.lt-tle-pill {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 600;
  background: rgba(59, 130, 246, .20);
  border: 1px solid rgba(59, 130, 246, .34);
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 72%, #2563eb);
  margin-right: 5px;
}

.lt-tle-verdict {
  padding: 6px 8px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.45;
}

.lt-tle-verdict.same {
  border: 1px solid rgba(16, 185, 129, .45);
  background: rgba(16, 185, 129, .14);
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 65%, #059669);
}

.lt-tle-verdict.diff {
  border: 1px solid rgba(239, 68, 68, .50);
  background: rgba(239, 68, 68, .14);
  color: color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 60%, #dc2626);
}

.lt-diff-box {
  border: 1px solid rgb(from var(--SmartThemeQuoteColor, #4a76a8) r g b / .55);
  border-radius: 10px;
  padding: 8px 10px;
  background: rgb(from var(--SmartThemeQuoteColor, #4a76a8) r g b / .09);
  display: none;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}

.lt-audit-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.lt-hint {
  font-size: 12px;
  opacity: .75;
}
`;
  }

  function isOwnUiEvent(e) {
    const panel = DOC.getElementById(PANEL_ID);
    const pill = DOC.getElementById(MIN_PILL_ID);
    const fallback = DOC.getElementById(FALLBACK_BTN_ID);
    if (typeof e.composedPath === "function") {
      const path = e.composedPath();
      return path.some((n) => n === panel || n === pill || n === fallback);
    }
    const t = e.target;
    return Boolean(
      (panel && panel.contains(t)) ||
      (pill && pill.contains(t)) ||
      (fallback && fallback.contains(t))
    );
  }

  function isTracingActive() {
    return Boolean(state.running && (state.armedAt !== null || state.measuring));
  }

  // v2.5: browser-provided evidence and optional bounded synchronous probes.
  // No global Promise/timer/MutationObserver constructor replacements.
  function evidenceUrl(value) {
    const raw = String(value || "");
    if (!raw) return "";
    if (/^blob:/i.test(raw)) return raw.split(/[?#]/, 1)[0].slice(0, 300);
    if (/^(data:|file:|chrome-extension:|moz-extension:)/i.test(raw)) return `[${raw.split(':')[0]}]`;
    try { const u = new URL(raw, WIN.location.href); return (u.origin === WIN.location.origin ? "" : u.origin) + u.pathname; }
    catch (_) { return raw.replace(/[?#].*$/, "").slice(0, 200); }
  }
  function evidenceStack() {
    try {
      return String(new Error().stack || "").split(/\r?\n/).slice(1, 19).map(line =>
        line.replace(/(?:https?:\/\/|blob:|file:|chrome-extension:|moz-extension:|data:)[^\s)]+/gi, token => {
          const m = token.match(/:(\d+):(\d+)$/);
          return evidenceUrl(m ? token.slice(0, -m[0].length) : token) + (m ? m[0] : "");
        }).slice(0, 350)).filter(Boolean);
    } catch (_) { return []; }
  }
  function evidenceTarget(node) {
    if (!node || node.nodeType !== 1) return node?.nodeType === 9 ? "document" : "";
    const id = /^[\w:.-]{1,100}$/.test(node.id || "") ? `#${node.id}` : "";
    return `${String(node.tagName || "").toLowerCase()}${id}`;
  }
  function evidencePush(p, key, value, limit) {
    if (!p) return;
    if (p[key].length < limit) p[key].push(value);
    else p.dropped[key] = (p.dropped[key] || 0) + 1;
  }
  function evidenceMark(label, p = forensic.phase) {
    if (!p) return;
    try { WIN.performance.mark(`${p.markPrefix}:${label}`); } catch (_) {}
  }
  function consumeLongFrames(entries) {
    const p = forensic.phase;
    if (!p) return;
    for (const e of entries) {
      if (e.startTime + e.duration < p.startAt || e.startTime < p.startAt - 1000) continue;
      const scripts = Array.from(e.scripts || []);
      evidencePush(p, "longFrames", {
        startAt: e.startTime, durationMs: e.duration, blockingDurationMs: e.blockingDuration ?? null,
        renderStart: e.renderStart || null, styleAndLayoutStart: e.styleAndLayoutStart || null,
        firstUIEventTimestamp: e.firstUIEventTimestamp || null, scriptCount: scripts.length,
        scripts: scripts.slice(0, 100).map(x => ({
          startAt: x.startTime, executionStart: x.executionStart, durationMs: x.duration,
          forcedStyleAndLayoutMs: x.forcedStyleAndLayoutDuration ?? null, pauseMs: x.pauseDuration ?? null,
          source: evidenceUrl(x.sourceURL), functionName: String(x.sourceFunctionName || "").slice(0, 160),
          sourceCharPosition: x.sourceCharPosition ?? null, sourceLineNumber: x.sourceLineNumber ?? null,
          sourceColumnNumber: x.sourceColumnNumber ?? null, invokerType: x.invokerType || "",
          // invoker can contain arbitrary selectors; omit raw text
          invoker: /^[\w.$:-]{1,100}$/.test(x.invoker || "") ? x.invoker : "[omitted]",
          windowAttribution: x.windowAttribution || "",
        }))
      }, 250);
    }
  }
  function installEvidenceObserver() {
    try {
      if (!(WIN.PerformanceObserver?.supportedEntryTypes || []).includes("long-animation-frame")) return;
      forensic.observer = new WIN.PerformanceObserver(list => consumeLongFrames(list.getEntries()));
      forensic.observer.observe({type:"long-animation-frame"});
      forensic.observerType = "long-animation-frame";
    } catch (_) { forensic.observer = null; forensic.observerType = null; }
  }
  function consumeResources(entries) {
    const p=forensic.phase;
    if (!p) return;
    for (const entry of entries) if (entry.startTime >= p.startAt-20) evidencePush(p,"resources",entry,5000);
  }
  function installResourceObserver() {
    try {
      if (!(WIN.PerformanceObserver?.supportedEntryTypes || []).includes("resource")) return;
      forensic.resourceObserver=new WIN.PerformanceObserver(list=>consumeResources(list.getEntries()));
      forensic.resourceObserver.observe({type:"resource"});
    } catch (_) { forensic.resourceObserver=null; }
  }
  function beginEvidence(at) {
    discardEvidence();
    analyzers.beginSession(at, forensic.deep);
    const CPU_FALLBACK_ADVICE = "未具备浏览器 JS Self-Profiling 权限时，请使用 Chrome DevTools → Performance 面板录制完整 CPU 调用树（或为酒馆响应头配置 Document-Policy: js-profiling）。注意：LoAF 脚本归因不等同于完整 CPU 调用树。";
    const initCpuProfile = (pDeep) => {
      if (!pDeep) {
        return { status: "not-requested", errorName: "", errorReason: "", fallbackAdvice: "" };
      }
      if (typeof WIN.Profiler !== "function") {
        return {
          status: "not-supported",
          errorName: "",
          errorReason: "当前浏览器未暴露 window.Profiler API",
          fallbackAdvice: CPU_FALLBACK_ADVICE,
        };
      }
      return { status: "recording", errorName: "", errorReason: "", fallbackAdvice: "" };
    };
    const p = forensic.phase = {
      startAt: at,
      markPrefix: `ST-load-${++forensic.serial}-${Math.round(at)}`,
      deep: forensic.deep,
      longFrames: [],
      resources: [],
      operations: [],
      operationTotals: Object.create(null),
      dropped: {},
      profiler: null,
      profile: initCpuProfile(forensic.deep),
      memoryStartMB: getMemoryMB(),
      probeCostMs: 0,
    };
    evidenceMark("click", p);
    if (p.deep && typeof WIN.Profiler === "function") {
      try {
        const inst = new WIN.Profiler({ sampleInterval: 10, maxBufferSize: 12000 });
        if (!inst || typeof inst.stop !== "function") {
          p.profile = {
            status: "start-failed",
            errorName: "InvalidStateError",
            errorReason: "Profiler 实例缺少 stop() 方法",
            fallbackAdvice: CPU_FALLBACK_ADVICE,
          };
        } else {
          p.profiler = inst;
          p.profile = { status: "recording", errorName: "", errorReason: "", fallbackAdvice: "" };
        }
      } catch (err) {
        const errName = String(err?.name || "Error").slice(0, 64);
        const errMsg = String(err?.message || err || "").slice(0, 180);
        const isPolicy = /NotAllowedError|SecurityError/i.test(errName) || /Document-Policy|js-profiling|policy/i.test(errMsg);
        p.profile = {
          status: isPolicy ? "policy-blocked" : "constructor-failed",
          errorName: errName,
          errorReason: errMsg || (isPolicy ? "缺少 Document-Policy: js-profiling 响应头" : "构造 Profiler 失败"),
          fallbackAdvice: CPU_FALLBACK_ADVICE,
        };
      }
    }
  }
  function discardEvidence() {
    analyzers.discardSession();
    const p = forensic.phase;
    if (!p) return;
    forensic.phase = null;
    try { if (p.profiler) Promise.resolve(p.profiler.stop()).catch(()=>{}); } catch (_) {}
    if (p.profilePromise) p.profilePromise.catch(()=>{});
    try { for (const m of WIN.performance.getEntriesByType("mark")) if (m.name.startsWith(p.markPrefix + ":")) WIN.performance.clearMarks(m.name); } catch (_) {}
  }
  function evidenceOperation(label, start, target) {
    const p = forensic.phase;
    if (!p || !isTracingActive()) return;
    const duration = WIN.performance.now() - start;
    const row = p.operationTotals[label] || (p.operationTotals[label] = {calls:0,totalMs:0,maxMs:0});
    row.calls++; row.totalMs += duration; row.maxMs = Math.max(row.maxMs, duration);
    if (duration >= 4 || (label.startsWith("style.") && label !== "style.querySelector" && label !== "style.querySelectorAll")) {
      const probeStart = WIN.performance.now();
      if (p.operations.length < 500) evidencePush(p,"operations",{label,startAt:start,durationMs:duration,target:evidenceTarget(target),stack:evidenceStack()},500);
      else p.dropped.operations = (p.dropped.operations || 0) + 1;
      p.probeCostMs += WIN.performance.now() - probeStart;
    }
  }
  // Global DOM prototype wrappers were removed from normal/deep benchmark
  // execution. Native LoAF + CPU sampling and direct virtualizer spans retain
  // attribution without perturbing hot-path browser/host APIs.
  function removeEvidenceHooks() {
    discardEvidence();
    try { forensic.deactivateDeepHooks?.(); } catch (_) {}
    forensic.deactivateDeepHooks = null;
    try { forensic.observer?.disconnect(); } catch (_) {}
    try { forensic.resourceObserver?.disconnect(); } catch (_) {}
    forensic.resourceObserver=null;
    forensic.observer = null; forensic.observerType = null; forensic.longTaskConsume = null;
    let restoredCount = 0;
    const skippedThirdParty = [];
    for (const h of forensic.hooks.reverse()) {
      if (h.token) h.token.alive = false;
      const {obj,key,desc,next,gen} = h;
      try {
        const cur = Object.getOwnPropertyDescriptor(obj,key);
        if (cur && cur.value === next.value && cur.get === next.get && cur.set === next.set) {
          Object.defineProperty(obj,key,desc);
          restoredCount += 1;
        } else {
          const rec = { key, gen, reason: "third-party-wrapper-detected", retiredAt: Date.now() };
          skippedThirdParty.push(rec);
          forensic.unrestoredHooks.push(rec);
        }
      } catch (_) {
        const rec = { key, gen, reason: "restore-error", retiredAt: Date.now() };
        skippedThirdParty.push(rec);
        forensic.unrestoredHooks.push(rec);
      }
    }
    forensic.hooks = [];
    forensic.deepHooksInstalled = false;
    forensic.deepRestoreReport = {
      restoredCount,
      skippedThirdParty,
      totalRetiredUnrestored: forensic.unrestoredHooks.length,
    };
  }
  function intervalOverlap(start,end,a,b) { return Math.max(0, Math.min(end,b)-Math.max(start,a)); }
  function finalizeEvidence(t0,tEvent,tRaf1,tPaint,tEnd,preEmitMs,resourceEntries) {
    const p = forensic.phase;
    if (!p) return {status:"missing-trigger"};
    try { consumeResources(forensic.resourceObserver?.takeRecords?.() || []); } catch (_) {}
    const uniqueResources = new Map();
    for (const r of [...resourceEntries,...p.resources]) if (r.startTime<=tEnd+50) uniqueResources.set(`${r.name}|${r.startTime}|${r.responseEnd}`,r);
    resourceEntries=Array.from(uniqueResources.values()).sort((a,b)=>a.startTime-b.startTime);
    try { consumeLongFrames(forensic.observer?.takeRecords?.() || []); } catch (_) {}
    evidenceMark("settled",p);
    forensic.phase = null;
    const phaseBounds = [["A",t0,preEmitMs === null?tEvent:t0+preEmitMs],["B",preEmitMs === null?tEvent:t0+preEmitMs,tEvent],["C1",tEvent,tRaf1],["C2",tRaf1,tPaint],["D",tPaint,tEnd]];
    const overlap = (start,duration) => Object.fromEntries(phaseBounds.map(([name,a,b])=>[name,intervalOverlap(start,start+duration,a,b)]));
    const inRange = (start,duration=0) => start<=tEnd && start+duration>=t0;
    const rawFetches = state.traceFetches.filter(f=>inRange(f.startAt,Math.max(0,(f.endAt||tEnd)-f.startAt))).slice(0,3000).map(f=>({
      url:evidenceUrl(f.urlRaw || f.url),method:f.method,startAt:f.startAt,responseAt:f.responseAt,endAt:f.endAt,status:f.status,
      responseReadWallMs:f.parseMs,reads:f.reads||[],cacheHit:f.cacheHit,failed:f.failed,owner:f.ownerGuess,listenerId:f.listenerId||null,stack:f.stack||[],pending:f.pending===true,bytes:f.contentLength||0
    }));
    const rawListeners = state.traceListenerRuns.filter(x=>inRange(x.startAt,x.totalMs)).slice(0,10000).map(x=>({id:x.runId,eventName:x.eventName,index:x.index,startAt:x.startAt,syncMs:x.syncMs,totalMs:x.totalMs,asyncWallMs:Math.max(0,x.totalMs-x.syncMs),pending:x.pending===true,fnName:x.fnName,owner:x.guess,sourcePath:x.sourcePath,triggeredUrls:x.triggeredUrls.map(evidenceUrl)}));
    const rawEvents = state.traceEvents.filter(x=>inRange(x.startAt,x.totalMs)).slice(0,10000).map(x=>({name:x.name,startAt:x.startAt,syncMs:x.syncMs,totalMs:x.totalMs,pending:x.pending===true,listenerCount:x.listenerCount}));
    const result = {status:"captured",mode:p.deep?"deep-native":"standard",timeOrigin:WIN.performance.timeOrigin,markPrefix:p.markPrefix,
      boundaries:phaseBounds.map(([name,startAt,endAt])=>({name,startAt,endAt})),capabilities:{longAnimationFrame:Boolean(forensic.observerType),resourceObserver:Boolean(forensic.resourceObserver),selfProfiling:typeof WIN.Profiler==="function",deepHooks:[],synchronousProbeStatus:p.deep?"disabled-safety":"not-requested",virtualizerDirectSpans:p.deep},
      memoryStartMB:p.memoryStartMB,memoryEndMB:getMemoryMB(),probeCostMs:p.probeCostMs,dropped:p.dropped,
      longFrames:p.longFrames.filter(x=>inRange(x.startAt,x.durationMs)).map(x=>({...x,phaseOverlapMs:overlap(x.startAt,x.durationMs)})),
      longTasks:state.traceLongTasks.filter(x=>inRange(x.startAt,x.duration)).map(x=>({...x,phaseOverlapMs:overlap(x.startAt,x.duration)})),
      operations:p.operations,operationTotals:p.operationTotals,fetches:rawFetches,listeners:rawListeners,events:rawEvents,
      counts:{fetches:state.traceFetches.length,listeners:state.traceListenerRuns.length,events:state.traceEvents.length,resourceEntries:resourceEntries.length},
      exportLimits:{fetches:3000,listeners:10000,events:10000,resources:3000,longFrames:250,scriptsPerFrame:100,slowOperations:500},
      resourceTiming:resourceEntries.slice(0,3000).map(r=>({url:evidenceUrl(r.name),initiatorType:r.initiatorType,startTime:r.startTime,fetchStart:r.fetchStart,requestStart:r.requestStart,responseStart:r.responseStart,responseEnd:r.responseEnd,duration:r.duration,transferSize:r.transferSize,encodedBodySize:r.encodedBodySize,decodedBodySize:r.decodedBodySize,serverTiming:Array.from(r.serverTiming||[]).map(x=>({name:x.name,duration:x.duration}))})),
      cpuProfile:p.profile};
    if (p.profilePromise || p.profiler) {
      try {
        (p.profilePromise || Promise.resolve(p.profiler.stop())).then(
          (profile) => {
            const resources = Array.from(profile.resources || []).map(evidenceUrl);
            const frames = Array.from(profile.frames || []).map((f) => ({
              name: f.name,
              resourceId: f.resourceId,
              line: f.line,
              column: f.column,
            }));
            const stacks = profile.stacks || [];
            const samples = profile.samples || [];
            // 聚合热点函数 Top 8（按采样命中次数）
            const hitMap = new Map();
            for (let i = 0; i < samples.length; i++) {
              const sid = samples[i]?.stackId;
              if (sid === undefined || sid === null) continue;
              const st = stacks[sid];
              const fid = st?.frameId;
              if (fid === undefined || fid === null) continue;
              const fr = frames[fid];
              if (!fr) continue;
              const res = fr.resourceId !== undefined ? resources[fr.resourceId] || "" : "";
              const key = `${fr.name || "(anonymous)"}@${res}:${fr.line || 0}`;
              hitMap.set(key, (hitMap.get(key) || 0) + 1);
            }
            const topFrames = Array.from(hitMap.entries())
              .sort((a, b) => b[1] - a[1])
              .slice(0, 8)
              .map(([label, hits]) => ({ label, hits, estMs: hits * 10 }));
            result.cpuProfile =
              samples.length > 0
                ? {
                    status: "success",
                    sampleInterval: 10,
                    sampleCount: samples.length,
                    topFrames,
                    trace: { resources, frames, stacks, samples },
                    errorName: "",
                    errorReason: "",
                    fallbackAdvice: "",
                  }
                : {
                    status: "no-samples",
                    sampleInterval: 10,
                    sampleCount: 0,
                    topFrames: [],
                    errorName: "",
                    errorReason: "Profiler 正常停止但未采到任何堆栈样本",
                    fallbackAdvice: "若需更高分辨率采样，请使用 Chrome DevTools Performance 面板录制。",
                  };
            try { result._onCpuProfileReady?.(result.cpuProfile); } catch (_) {}
            renderPanelData();
          },
          (err) => {
            result.cpuProfile = {
              status: "stop-failed",
              errorName: String(err?.name || "Error").slice(0, 64),
              errorReason: String(err?.message || err || "Profiler.stop() rejected").slice(0, 180),
              fallbackAdvice: "请改用 Chrome DevTools Performance 面板录制 CPU Profile。",
            };
            try { result._onCpuProfileReady?.(result.cpuProfile); } catch (_) {}
            renderPanelData();
          }
        );
      } catch (err) {
        result.cpuProfile = {
          status: "stop-failed",
          errorName: String(err?.name || "Error").slice(0, 64),
          errorReason: String(err?.message || err || "Profiler stop 异常").slice(0, 180),
          fallbackAdvice: "请改用 Chrome DevTools Performance 面板录制 CPU Profile。",
        };
      }
    }
    try { for (const m of WIN.performance.getEntriesByType("mark")) if (m.name.startsWith(p.markPrefix + ":")) WIN.performance.clearMarks(m.name); } catch (_) {}
    return result;
  }
  function captureLiveTleContract() {
    const core = WIN.__TAVERN_LAYOUT_ENGINE_V02__;
    const selection=selectLiveTleLoader(WIN);
    const loader=selection.loader;
    const diagnostics = WIN.__TLE_REMOTE_LOADER_DIAGNOSTICS__;
    const out = {core:null,loader:null,bootstrap:{version:WIN.__TLE_REMOTE_BOOTSTRAP_V1__?.version??null},packages:[],manifestVersion:null,manifestEvidence:"not-exposed"};
    try { if (core && typeof core.version === "string" && typeof core.getStatus === "function" && core.state?.destroyed !== true) {
      out.core={version:core.version,apiVersion:core.apiVersion,ready:core.state?.ready??null,global:"__TAVERN_LAYOUT_ENGINE_V02__"};
      const rows=core.getStatus();
      if (Array.isArray(rows)) out.packages=rows.slice(0,100).map(x=>({id:x.id,version:x.version,status:x.status,enabled:x.enabled}));
    }} catch (_) {}
    try {
      if(selection.ambiguous) out.loader={version:null,channel:"ambiguous",activeVersion:null,global:"multiple-loader-candidates"};
      else if (loader && loader.diagnostics?.destroyed !== true) out.loader={version:loader.version,channel:loader.diagnostics?.channel??loader.channel,activeVersion:loader.diagnostics?.activeVersion??null,global:loader === WIN.__TLE_REMOTE_LOADER_TEST_V1__ ? "__TLE_REMOTE_LOADER_TEST_V1__" : "__TLE_REMOTE_LOADER_STABLE_V1__"};
      else if (diagnostics && diagnostics.destroyed !== true) out.loader={version:diagnostics.version,channel:diagnostics.channel,activeVersion:diagnostics.activeVersion??null,global:"__TLE_REMOTE_LOADER_DIAGNOSTICS__"};
    } catch (_) {}
    out.health = tleHealth(out);
    return out;
  }
  function applyLiveTleContract(snapshot) {
    const live=snapshot.liveContract;
    if (!live) return;
    if (live.core) snapshot.core={name:`TLE Core [API v${live.core.apiVersion??"?"}]`,version:live.core.version,source:live.core.global};
    if (live.loader?.version) snapshot.runtime={name:"TLE Remote Loader",version:live.loader.version,channel:live.loader.channel,source:live.loader.global};
    if (live.core?.apiVersion === 3 && live.packages.length) snapshot.packs=live.packages.map(x=>({...x,source:"live core.getStatus()"}));
  }

  function resetTraceBuffers() {
    state.regexBenchStart = regexShield ? regexShield.snapshotStats() : null;
    state.uiBoostBenchStart = uiBoost ? uiBoost.snapshotStats() : null;
    discardEvidence();
    state.traceFetches = [];
    state.traceEvents = [];
    state.traceLongTasks = [];
    state.traceListenerRuns = [];
    state.traceStyleOps = [];
    state.traceRootFlips = [];
    state.traceExtDomMap = new Map();
    state.currentListenerCtx = null;
  }

  function stopMeasureWatchers() {
    if (state.activeObserver) {
      state.activeObserver.disconnect();
      state.activeObserver = null;
    }
    if (state.settleTimer !== null) {
      WIN.clearTimeout(state.settleTimer);
      state.settleTimer = null;
    }
    if (state.maxWatchTimer !== null) {
      WIN.clearTimeout(state.maxWatchTimer);
      state.maxWatchTimer = null;
    }
    state.measuring = false;
  }

  function setStatus(text, tone = "idle") {
    state.statusText = text;
    state.statusTone = tone;
    const panel = DOC.getElementById(PANEL_ID);
    const root = panel?.__tiRoot;
    const statusEl = root?.querySelector(".lt-run-status");
    const dotEl = root?.querySelector(".lt-state-dot");
    if (statusEl) {
      statusEl.textContent = text;
      statusEl.classList.toggle("err", tone === "err");
    }
    if (dotEl) {
      dotEl.className = `lt-state-dot ${tone}`;
    }
    updateMinPill();
  }

  /* ══════════════════════════════════
     § 进程与监听函数逐个归因钩子
  ══════════════════════════════════ */

  function unwrapChatChangedListeners() {
    const list = state.wrappedEventBuckets;
    if (!Array.isArray(list) || list.length === 0) return;
    for (let k = 0; k < list.length; k++) {
      try {
        const { bucket, pairs } = list[k];
        if (Array.isArray(bucket)) {
          for (let i = 0; i < bucket.length; i++) {
            const orig = pairs.get(bucket[i]);
            if (orig) bucket[i] = orig;
          }
        }
      } catch (err) {
        log("还原事件监听器失败", err);
      }
    }
    state.wrappedEventBuckets = [];
  }

  function wrapChatChangedListeners(ctx) {
    unwrapChatChangedListeners();
    try {
      const es = ctx?.eventSource;
      if (!es) return;
      const eventsObj = es.events || es._events;
      if (!eventsObj) return;

      const et = ctx?.event_types || ctx?.eventTypes || {};
      const ccKey = et.CHAT_CHANGED || "chat_id_changed";
      const clKey = et.CHAT_LOADED || "chatLoaded";
      const presetKeys =
        state.mode === "preset"
          ? [
              et.OAI_PRESET_CHANGED_BEFORE || "oai_preset_changed_before",
              et.OAI_PRESET_CHANGED_AFTER || "oai_preset_changed_after",
              et.PRESET_CHANGED || "preset_changed",
            ]
          : [];
      const targetKeys = Array.from(new Set([ccKey, clKey, "chatLoaded", ...presetKeys].filter(Boolean)));

      const wrappedList = [];
      for (let t = 0; t < targetKeys.length; t++) {
        const evKey = targetKeys[t];
        const bucket = eventsObj[evKey];
        if (!Array.isArray(bucket) || bucket.length === 0) continue;

        const pairs = new WeakMap();
        for (let i = 0; i < bucket.length; i++) {
          const origFn = bucket[i];
          if (typeof origFn !== "function") continue;
          if (isOwnScriptListener(origFn)) continue;

          const meta = identifyListenerFunction(origFn, i);
          const wrappedFn = function (...args) {
            if (!isTracingActive()) {
              return origFn.apply(this, args);
            }

            const tStart = WIN.performance.now();
            const runRec = {
              ...meta,
              runId: `${forensic.phase?.markPrefix || "phase"}:L${state.traceListenerRuns.length+1}`,
              pending: false,
              eventName: evKey,
              _fnRef: origFn,
              startAt: tStart,
              syncMs: 0,
              totalMs: 0,
              triggeredUrls: [],
            };
            state.traceListenerRuns.push(runRec);

            const prevCtx = state.currentListenerCtx;
            state.currentListenerCtx = runRec;
            let ret;
            try {
              ret = origFn.apply(this, args);
            } finally {
              const tSync = WIN.performance.now();
              runRec.syncMs = tSync - tStart;
              runRec.totalMs = runRec.syncMs;
              state.currentListenerCtx = prevCtx;
            }

            if (ret && typeof ret.then === "function") {
              runRec.pending = true;
              return ret.then(
                (v) => {
                  runRec.pending = false;
                  runRec.totalMs = WIN.performance.now() - tStart;
                  return v;
                },
                (e) => {
                  runRec.pending = false;
                  runRec.totalMs = WIN.performance.now() - tStart;
                  throw e;
                }
              );
            }
            return ret;
          };

          pairs.set(wrappedFn, origFn);
          bucket[i] = wrappedFn;
        }
        wrappedList.push({ evKey, bucket, pairs });
      }

      state.wrappedEventBuckets = wrappedList;
    } catch (err) {
      log("包装目标事件监听器失败", err);
    }
  }

  function installProfilerHooks(ctx) {
    removeProfilerHooks();
    wrapChatChangedListeners(ctx);
    installFetchDispatcher();

    const es = ctx?.eventSource;
    state.emitHookTargetEs = es || null;
    state.emitHookActive = true;
    state.profilerRestoreReport = { restored: [], skippedThirdParty: [] };

    if (es && typeof es.emit === "function") {
      if (!state.origEmit || state.emitHookTargetEs !== es) {
        const origEmitFn = es.emit;
        state.origEmit = origEmitFn;
        const emitWrapped = function (eventName, ...rest) {
          if (!state.emitHookActive || !isTracingActive()) {
            return origEmitFn.call(this, eventName, ...rest);
          }
          const tStart = WIN.performance.now();
          if (eventName === (ctx?.event_types?.CHAT_CHANGED || "chat_id_changed")) evidenceMark("chat-changed-emit");
          let listenerCount = 0;
          try {
            const list = this.events?.[eventName] || this._events?.[eventName];
            if (Array.isArray(list)) listenerCount = list.length;
          } catch (_) {}

          const evRec = {
            name: String(eventName || "unknown"),
            startAt: tStart,
            syncMs: 0,
            totalMs: 0,
            listenerCount, pending:false,
          };
          state.traceEvents.push(evRec);

          const ret = origEmitFn.call(this, eventName, ...rest);
          const tSync = WIN.performance.now();
          evRec.syncMs = tSync - tStart;
          evRec.totalMs = evRec.syncMs;

          if (ret && typeof ret.then === "function") {
            evRec.pending = true;
            return ret.then(
              (v) => {
                evRec.pending = false;
                evRec.totalMs = WIN.performance.now() - tStart;
                return v;
              },
              (e) => {
                evRec.pending = false;
                evRec.totalMs = WIN.performance.now() - tStart;
                throw e;
              }
            );
          }
          return ret;
        };
        state.emitWrapper = emitWrapped;
        es.emit = emitWrapped;
      }
    }

    if (es && typeof es.emitAndWait === "function") {
      if (!state.origEmitAndWait || state.emitHookTargetEs !== es) {
        const origEmitWaitFn = es.emitAndWait;
        state.origEmitAndWait = origEmitWaitFn;
        const emitWaitWrapped = function (eventName, ...rest) {
          if (!state.emitHookActive || !isTracingActive()) {
            return origEmitWaitFn.call(this, eventName, ...rest);
          }
          const tStart = WIN.performance.now();
          if (eventName === (ctx?.event_types?.CHAT_CHANGED || "chat_id_changed")) evidenceMark("chat-changed-emit");
          let listenerCount = 0;
          try {
            const list = this.events?.[eventName] || this._events?.[eventName];
            if (Array.isArray(list)) listenerCount = list.length;
          } catch (_) {}

          const evRec = {
            name: `${String(eventName || "unknown")} (wait)`,
            startAt: tStart,
            syncMs: 0,
            totalMs: 0,
            listenerCount, pending:false,
          };
          state.traceEvents.push(evRec);

          const ret = origEmitWaitFn.call(this, eventName, ...rest);
          const tSync = WIN.performance.now();
          evRec.syncMs = tSync - tStart;
          evRec.totalMs = evRec.syncMs;

          if (ret && typeof ret.then === "function") {
            evRec.pending = true;
            return ret.then(
              (v) => {
                evRec.pending = false;
                evRec.totalMs = WIN.performance.now() - tStart;
                return v;
              },
              (e) => {
                evRec.pending = false;
                evRec.totalMs = WIN.performance.now() - tStart;
                throw e;
              }
            );
          }
          return ret;
        };
        state.emitAndWaitWrapper = emitWaitWrapped;
        es.emitAndWait = emitWaitWrapped;
      }
    }

    try {
      if (typeof WIN.PerformanceObserver === "function") {
        const supported = WIN.PerformanceObserver.supportedEntryTypes || [];
        if (supported.includes("longtask")) {
          forensic.longTaskConsume = (entries) => {
            for (const item of entries) {
              let attrLabel = "";
              try {
                const a0 = Array.isArray(item.attribution) && item.attribution[0];
                if (a0) {
                  const cid = a0.containerId || a0.containerName || "";
                  if (cid) attrLabel = `${a0.containerType || "frame"}:${cid}`;
                  else if (a0.name && a0.name !== "unknown") attrLabel = String(a0.name);
                }
              } catch (_) {}
              state.traceLongTasks.push({
                startAt: item.startTime,
                duration: item.duration,
                attribution: attrLabel,
              });
            }
          };
          state.longTaskObserver = new WIN.PerformanceObserver(list => { if (isTracingActive()) forensic.longTaskConsume(list.getEntries()); });
          state.longTaskObserver.observe({ entryTypes: ["longtask"] });
        }
      }
    } catch (_) {}

    installPaintMutationProbe();
    installEvidenceObserver();
    installResourceObserver();
  }

  function scanCssHazards(cssText) {
    const text = String(cssText || "");
    if (!text) return { backdrop: 0, filterBlur: 0, hasSel: 0, boxShadow: 0, transAll: 0, keyframes: 0 };
    const countRe = (re) => {
      const m = text.match(re);
      return m ? m.length : 0;
    };
    return {
      backdrop: countRe(/(?:-webkit-)?backdrop-filter\s*:\s*(?!none\b)/gi),
      filterBlur: countRe(/\bfilter\s*:\s*[^;{}]*blur\s*\(/gi),
      hasSel: countRe(/:has\s*\(/gi),
      boxShadow: countRe(/\bbox-shadow\s*:\s*(?!none\b)/gi),
      transAll: countRe(/\btransition\s*:\s*all\b/gi),
      keyframes: countRe(/@keyframes\b/gi),
    };
  }

  function isTleStyleElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const id = String(el.id || "");
    const cls = typeof el.className === "string" ? el.className : "";
    const href = String(el.getAttribute?.("href") || "");
    const dataAttrs = [];
    try {
      for (let i = 0; i < (el.attributes?.length || 0); i++) {
        const a = el.attributes[i];
        if (a && a.name.startsWith("data-")) dataAttrs.push(`${a.name}=${a.value}`);
      }
    } catch (_) {}
    const headSig = `${id} ${cls} ${href} ${dataAttrs.join(" ")}`;
    if (TLE_KEY_RE.test(headSig)) return true;
    const txt = el.tagName === "STYLE" ? String(el.textContent || "").slice(0, 2000) : "";
    return /\b\.tle[-_]|#tle[-_]|--tle[-_]|data-tle|tavern-layout-engine/i.test(txt);
  }

  function isOwnTimerElement(node) {
    if (!node || node.nodeType !== 1) return false;
    const id = String(node.id || "");
    if (id === PANEL_ID || id === MIN_PILL_ID || id === FALLBACK_BTN_ID || id === STYLE_ID) return true;
    return Boolean(node.closest?.(`#${PANEL_ID}, #${MIN_PILL_ID}, #${FALLBACK_BTN_ID}`));
  }

  function describeTopBodyContainer(node) {
    if (!node || node.nodeType !== 1) return "unknown";
    if (node === DOC.body) return "body";
    if (node === DOC.head) return "head";
    if (node === DOC.documentElement) return "html";
    let cur = node;
    while (cur.parentElement && cur.parentElement !== DOC.body && cur.parentElement !== DOC.head && cur.parentElement !== DOC.documentElement) {
      cur = cur.parentElement;
    }
    return describeElement(cur) || String(cur.tagName || "el").toLowerCase();
  }

  function recordStyleOp(node, action, at) {
    if (!node || node.nodeType !== 1 || isOwnTimerElement(node)) return;
    if (state.traceStyleOps.length >= 60) return;
    const tag = String(node.tagName || "").toLowerCase();
    const text = tag === "style" ? String(node.textContent || "") : "";
    const hazards = tag === "style" ? scanCssHazards(text) : null;
    const label =
      node.id
        ? `${tag}#${node.id}`
        : node.getAttribute?.("data-tle") ||
          node.getAttribute?.("data-style-id") ||
          node.getAttribute?.("href") ||
          describeElement(node) ||
          tag;
    state.traceStyleOps.push({
      at,
      action,
      tag,
      label: String(label).slice(0, 72),
      bytes: text.length,
      isTle: isTleStyleElement(node),
      hazards,
    });
  }

  function installPaintMutationProbe() {
    removePaintMutationProbe();
    if (typeof WIN.MutationObserver !== "function" || !DOC.documentElement) return;

    // 极轻量设计：绝不对 documentElement 开 subtree: true！
    // 只挂载 3 个浅层（非 subtree）观察器，彻底杜绝 #top-settings-holder 等大型面板刷新时触发数百次回调拖慢主线程：
    // 1) html & body 自身属性（仅 2 个节点）
    // 2) head 直接子节点（捕获新增/移除 <style>/<link>）
    // 3) body 直接子节点（捕获顶层弹层/面板/TLE 容器增删）
    const obsList = [];

    const attrObs = new WIN.MutationObserver((mutations) => {
      if (!isTracingActive()) return;
      const now = WIN.performance.now();
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        const target = m.target;
        if (state.traceRootFlips.length < 40) {
          const attr = m.attributeName || "";
          const val = String(target.getAttribute?.(attr) || "").slice(0, 80);
          state.traceRootFlips.push({
            at: now,
            target: target === DOC.documentElement ? "html" : "body",
            attr,
            preview: val,
          });
        }
      }
    });
    attrObs.observe(DOC.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    if (DOC.body) {
      attrObs.observe(DOC.body, { attributes: true, attributeFilter: ["class", "style"] });
    }
    obsList.push(attrObs);

    if (DOC.head) {
      const headObs = new WIN.MutationObserver((mutations) => {
        if (!isTracingActive()) return;
        const now = WIN.performance.now();
        for (let i = 0; i < mutations.length; i++) {
          const m = mutations[i];
          for (let j = 0; j < m.addedNodes.length; j++) {
            const n = m.addedNodes[j];
            if (n.nodeType !== 1 || isOwnTimerElement(n)) continue;
            const tag = n.tagName;
            if (tag === "STYLE" || (tag === "LINK" && /stylesheet/i.test(String(n.rel || "")))) {
              recordStyleOp(n, "新增样式", now);
            }
          }
          for (let j = 0; j < m.removedNodes.length; j++) {
            const n = m.removedNodes[j];
            if (n.nodeType !== 1 || isOwnTimerElement(n)) continue;
            const tag = n.tagName;
            if (tag === "STYLE" || (tag === "LINK" && /stylesheet/i.test(String(n.rel || "")))) {
              recordStyleOp(n, "移除样式", now);
            }
          }
        }
      });
      headObs.observe(DOC.head, { childList: true });
      obsList.push(headObs);
    }

    if (DOC.body) {
      const bodyObs = new WIN.MutationObserver((mutations) => {
        if (!isTracingActive()) return;
        const now = WIN.performance.now();
        for (let i = 0; i < mutations.length; i++) {
          const m = mutations[i];
          for (let j = 0; j < m.addedNodes.length; j++) {
            const n = m.addedNodes[j];
            if (n.nodeType !== 1 || isOwnTimerElement(n)) continue;
            const tag = n.tagName;
            if (tag === "STYLE" || (tag === "LINK" && /stylesheet/i.test(String(n.rel || "")))) {
              recordStyleOp(n, "新增样式", now);
            } else {
              const key = describeElement(n) || tag.toLowerCase();
              let bucket = state.traceExtDomMap.get(key);
              if (!bucket) {
                bucket = { container: key, ops: 0, added: 0, removed: 0, firstAt: now, lastAt: now };
                state.traceExtDomMap.set(key, bucket);
              }
              bucket.ops += 1;
              bucket.added += 1;
              bucket.lastAt = now;
            }
          }
          for (let j = 0; j < m.removedNodes.length; j++) {
            const n = m.removedNodes[j];
            if (n.nodeType !== 1 || isOwnTimerElement(n)) continue;
            const tag = n.tagName;
            if (tag === "STYLE" || (tag === "LINK" && /stylesheet/i.test(String(n.rel || "")))) {
              recordStyleOp(n, "移除样式", now);
            } else {
              const key = describeElement(n) || tag.toLowerCase();
              let bucket = state.traceExtDomMap.get(key);
              if (!bucket) {
                bucket = { container: key, ops: 0, added: 0, removed: 0, firstAt: now, lastAt: now };
                state.traceExtDomMap.set(key, bucket);
              }
              bucket.ops += 1;
              bucket.removed += 1;
              bucket.lastAt = now;
            }
          }
        }
      });
      bodyObs.observe(DOC.body, { childList: true });
      obsList.push(bodyObs);
    }

    state.paintMutationObserver = obsList;
  }

  function removePaintMutationProbe() {
    if (Array.isArray(state.paintMutationObserver)) {
      for (const obs of state.paintMutationObserver) {
        try { obs.disconnect(); } catch (_) {}
      }
      state.paintMutationObserver = null;
    } else if (state.paintMutationObserver) {
      try { state.paintMutationObserver.disconnect(); } catch (_) {}
      state.paintMutationObserver = null;
    }
  }

  function captureStyleAndDomFootprint() {
    // 仅在计时冻结后执行（0ms 计时干扰），盘点整页与 TLE 的静态 CSS/DOM 体量
    const allStyles = DOC.getElementsByTagName("style");
    let totalStyleCount = 0;
    let totalCssBytes = 0;
    let tleStyleCount = 0;
    let tleCssBytes = 0;
    const tleHazards = { backdrop: 0, filterBlur: 0, hasSel: 0, boxShadow: 0, transAll: 0, keyframes: 0 };
    const tleStylesTop = [];

    for (let i = 0; i < allStyles.length; i++) {
      const s = allStyles[i];
      if (isOwnTimerElement(s)) continue;
      const txt = String(s.textContent || "");
      totalStyleCount += 1;
      totalCssBytes += txt.length;
      if (isTleStyleElement(s)) {
        tleStyleCount += 1;
        tleCssBytes += txt.length;
        const hz = scanCssHazards(txt);
        tleHazards.backdrop += hz.backdrop;
        tleHazards.filterBlur += hz.filterBlur;
        tleHazards.hasSel += hz.hasSel;
        tleHazards.boxShadow += hz.boxShadow;
        tleHazards.transAll += hz.transAll;
        tleHazards.keyframes += hz.keyframes;
        const label =
          s.id
            ? `style#${s.id}`
            : s.getAttribute("data-tle") || s.getAttribute("data-style-id") || `style[${i}]`;
        tleStylesTop.push({ label: String(label).slice(0, 100), bytes: txt.length, hash: fnv1aHashHex(txt), hz });
      }
    }
    tleStylesTop.sort((a, b) => b.bytes - a.bytes);

    // 统计页面总 DOM（排除 #chat 与本计时器）与 TLE 专属 DOM 容器节点数
    const chatEl = DOC.getElementById("chat");
    const totalBodyNodes = DOC.body ? DOC.body.getElementsByTagName("*").length : 0;
    const chatNodes = chatEl ? chatEl.getElementsByTagName("*").length : 0;
    const nonChatBodyNodes = Math.max(0, totalBodyNodes - chatNodes);

    const tleDomContainers = [];
    let tleDomNodes = 0;
    let tleBackdropActive = 0;
    let tleFilterActive = 0;

    try {
      const seenRoots = new Set();
      const bodyKids = DOC.body ? DOC.body.children : [];
      for (let i = 0; i < bodyKids.length; i++) {
        const el = bodyKids[i];
        if (!el || el === chatEl || isOwnTimerElement(el)) continue;
        const sig = `${el.id || ""} ${typeof el.className === "string" ? el.className : ""} ${el.getAttribute("data-tle") || ""}`;
        if (!TLE_KEY_RE.test(sig) && !el.querySelector?.('[id^="tle" i], [id*="-tle" i], [id*="_tle" i], [class^="tle-" i], [class*=" tle-" i], [data-tle]')) {
          continue;
        }
        // 如果是酒馆主容器（如 #sheld / #top-settings-holder），只统计其内部的 TLE 子根，避免把整个酒馆算成 TLE
        if (/^(sheld|top-bar|top-settings-holder|left-nav-panel|right-nav-panel|movingDivs|bg1|bg_custom)$/i.test(el.id || "")) {
          const innerTle = el.querySelectorAll('[id^="tle" i], [id*="-tle" i], [id*="_tle" i], [class^="tle-" i], [class*=" tle-" i], [data-tle]');
          for (let j = 0; j < innerTle.length; j++) {
            const sub = innerTle[j];
            if (chatEl && chatEl.contains(sub)) continue;
            // 跳过酒馆自身大抽屉容器（TLE 只在其上挂了定位 class，不应把酒馆原生的 9000+ 设置节点算进 TLE）
            if (/^(sheld|top-bar|top-settings-holder|left-nav-panel|right-nav-panel|movingDivs|bg1|bg_custom)$/i.test(sub.id || "")) {
              continue;
            }
            let covered = false;
            for (const r of seenRoots) {
              if (r.contains(sub)) { covered = true; break; }
            }
            if (covered) continue;
            seenRoots.add(sub);
            const cnt = 1 + sub.getElementsByTagName("*").length;
            tleDomNodes += cnt;
            tleDomContainers.push({ label: describeElement(sub), nodes: cnt });
          }
        } else {
          seenRoots.add(el);
          const cnt = 1 + el.getElementsByTagName("*").length;
          tleDomNodes += cnt;
          tleDomContainers.push({ label: describeElement(el), nodes: cnt });
        }
      }

      // 轻量抽样检查 TLE 容器上的实效 backdrop-filter / filter（上限 40 个节点）
      let checked = 0;
      for (const rootEl of seenRoots) {
        if (checked >= 40) break;
        const checkNode = (n) => {
          if (checked >= 40) return;
          checked += 1;
          try {
            const cs = WIN.getComputedStyle(n);
            const bf = cs.backdropFilter || cs.webkitBackdropFilter || "";
            if (bf && bf !== "none") tleBackdropActive += 1;
            const fl = cs.filter || "";
            if (fl && fl !== "none") tleFilterActive += 1;
          } catch (_) {}
        };
        checkNode(rootEl);
        const kids = rootEl.children;
        for (let k = 0; k < Math.min(kids.length, 6) && checked < 40; k++) {
          checkNode(kids[k]);
        }
      }
    } catch (_) {}

    tleDomContainers.sort((a, b) => b.nodes - a.nodes);
    const nativeWorkspaceIds = new Set(["tle-preset-workspace","tle-character-workspace"]);
    const workspaceContainers = tleDomContainers.filter(x=>Array.from(nativeWorkspaceIds).some(id=>x.label.includes(`#${id}`)));
    const ownedCandidates = tleDomContainers.filter(x=>!workspaceContainers.includes(x));

    return {
      totalStyleCount,
      totalCssBytes,
      tleStyleCount,
      tleCssBytes,
      tleHazards,
      tleStylesTop: tleStylesTop.slice(0, 6),
      allTleStyles: tleStylesTop,
      allTleContainers: tleDomContainers,
      nativeWorkspaceContainers: workspaceContainers,
      otherCandidateNodes: ownedCandidates.reduce((n,x)=>n+x.nodes,0),
      ownershipNote:"候选容器启发式统计，可能包含被移动的酒馆原生节点；不是 TLE 新建节点精确计数。",
      nonChatBodyNodes,
      tleDomNodes,
      tleDomContainers: tleDomContainers.slice(0, 6),
      tleBackdropActive,
      tleFilterActive,
    };
  }

  function removeProfilerHooks() {
    state.emitHookActive = false;
    removeEvidenceHooks();
    removePaintMutationProbe();
    unwrapChatChangedListeners();
    const es = state.emitHookTargetEs || getSTContext()?.eventSource;
    const restored = [];
    const skippedThirdParty = [];
    if (es && state.origEmit) {
      if (es.emit === state.emitWrapper) {
        es.emit = state.origEmit;
        state.origEmit = null;
        state.emitWrapper = null;
        restored.push("emit");
      } else {
        skippedThirdParty.push({ method: "emit", reason: "third-party-wrapper-detected" });
      }
    }
    if (es && state.origEmitAndWait) {
      if (es.emitAndWait === state.emitAndWaitWrapper) {
        es.emitAndWait = state.origEmitAndWait;
        state.origEmitAndWait = null;
        state.emitAndWaitWrapper = null;
        restored.push("emitAndWait");
      } else {
        skippedThirdParty.push({ method: "emitAndWait", reason: "third-party-wrapper-detected" });
      }
    }
    if (skippedThirdParty.length === 0) {
      state.emitHookTargetEs = null;
    }
    state.profilerRestoreReport = { restored, skippedThirdParty };
    if (state.longTaskObserver) {
      try {
        state.longTaskObserver.disconnect();
      } catch (_) {}
      state.longTaskObserver = null;
    }
    syncFetchDispatcher();
  }

  function buildDiagnostics(t0, tEvent, tRaf1, tPaint, tEnd, ctx) {
    // Freeze optional analyzers & CPU sampling BEFORE any post-measurement diagnostic scans.
    analyzers.freezeSession();
    const p=forensic.phase;
    if (p?.profiler) {
      try {
        p.profilePromise = Promise.resolve(p.profiler.stop());
        p.profilePromise.catch(() => {});
      } catch (err) {
        p.profile = {
          status: "stop-failed",
          errorName: String(err?.name || "Error").slice(0, 64),
          errorReason: String(err?.message || err || "stop() 抛出异常").slice(0, 180),
          fallbackAdvice: "请改用 Chrome DevTools Performance 面板录制 CPU Profile。",
        };
      }
      p.profiler = null;
    }
    try { forensic.longTaskConsume?.(state.longTaskObserver?.takeRecords?.() || []); } catch (_) {}
    let resEntries = [];
    try {
      resEntries = (WIN.performance.getEntriesByType("resource") || []).filter(
        (r) => r.startTime >= t0 - 20 && r.startTime <= tEnd + 50
      );
    } catch (_) {}

    const matchedResIdx = new Set();
    const networkList = [];

    for (const f of state.traceFetches) {
      if (f.startAt < t0 - 20 || f.startAt > tEnd + 50) continue;
      let bestIdx = -1;
      let bestDelta = Infinity;
      if (!f.cacheHit) {
        for (let i = 0; i < resEntries.length; i++) {
          if (matchedResIdx.has(i)) continue;
          const r = resEntries[i];
          if (shortUrl(r.name) === f.url || r.name.endsWith(f.url)) {
            const d = Math.abs(r.startTime - f.startAt);
            if (d < bestDelta && d < 500) {
              bestDelta = d;
              bestIdx = i;
            }
          }
        }
      }
      let ttfbMs = null;
      let downloadMs = null;
      let sizeBytes = f.contentLength || 0;
      if (bestIdx !== -1) {
        matchedResIdx.add(bestIdx);
        const r = resEntries[bestIdx];
        if (r.responseStart > 0 && r.requestStart > 0) {
          ttfbMs = Math.max(0, r.responseStart - r.requestStart);
        }
        if (r.responseEnd > 0 && r.responseStart > 0) {
          downloadMs = Math.max(0, r.responseEnd - r.responseStart);
        }
        sizeBytes = Math.max(sizeBytes, r.decodedBodySize || 0, r.transferSize || 0);
      }

      const fetchMs = Math.max(0, (f.responseAt || f.endAt || tEnd) - f.startAt);
      const parseMs = Math.max(0, f.parseMs || 0);
      const totalMs = fetchMs + parseMs;

      networkList.push({
        url: f.url,
        method: f.method,
        offsetMs: Math.max(0, f.startAt - t0),
        fetchMs: Number(fetchMs.toFixed(1)),
        ttfbMs: ttfbMs !== null ? Number(ttfbMs.toFixed(1)) : null,
        downloadMs: downloadMs !== null ? Number(downloadMs.toFixed(1)) : null,
        parseMs: Number(parseMs.toFixed(1)),
        totalMs: Number(totalMs.toFixed(1)),
        sizeBytes,
        cacheHit: Boolean(f.cacheHit),
        cacheLabel: f.cacheLabel || "",
        ownerGuess: f.ownerGuess || "",
        callerStack: f.stack || [], listenerId: f.listenerId || null, pending: f.pending === true,
      });
    }

    for (let i = 0; i < resEntries.length; i++) {
      if (matchedResIdx.has(i)) continue;
      const r = resEntries[i];
      const sizeBytes = Math.max(r.decodedBodySize || 0, r.transferSize || 0);
      if (r.duration < 15 && sizeBytes < 51200 && r.initiatorType !== "xmlhttprequest") {
        continue;
      }
      const ttfbMs =
        r.responseStart > 0 && r.requestStart > 0
          ? Math.max(0, r.responseStart - r.requestStart)
          : null;
      const downloadMs =
        r.responseEnd > 0 && r.responseStart > 0
          ? Math.max(0, r.responseEnd - r.responseStart)
          : null;
      networkList.push({
        url: shortUrl(r.name),
        method: r.initiatorType === "xmlhttprequest" ? "XHR" : String(r.initiatorType || "res").toUpperCase(),
        offsetMs: Math.max(0, r.startTime - t0),
        fetchMs: Number(r.duration.toFixed(1)),
        ttfbMs: ttfbMs !== null ? Number(ttfbMs.toFixed(1)) : null,
        downloadMs: downloadMs !== null ? Number(downloadMs.toFixed(1)) : null,
        parseMs: 0,
        totalMs: Number(r.duration.toFixed(1)),
        sizeBytes,
        cacheHit: false,
        cacheLabel: "",
        ownerGuess: "",
      });
    }

    networkList.sort((a, b) => b.totalMs - a.totalMs);

    const chatChangedKey = ctx?.event_types?.CHAT_CHANGED || "chat_id_changed";
    const runRefs = [];
    const allListenerRuns = state.traceListenerRuns
      .filter((lr) => lr.startAt >= t0 - 20 && lr.startAt <= tEnd + 50)
      .map((lr) => {
        const item = {
          eventName: lr.eventName || chatChangedKey,
          index: lr.index,
          offsetMs: Number(Math.max(0, lr.startAt - t0).toFixed(1)),
          fnName: lr.fnName,
          extLabel: lr.extLabel || "",
          sourcePath: lr.sourcePath || "",
          guess: lr.guess,
          snippet: lr.snippet,
          sigKey: lr.sigKey || `${lr.fnName}::${String(lr.snippet || "").slice(0, 90)}`,
          runId: lr.runId, pending: lr.pending === true,
          syncMs: Number(lr.syncMs.toFixed(1)),
          totalMs: Number(lr.totalMs.toFixed(1)),
          triggeredUrls: lr.triggeredUrls.slice(0, 5),
          extEvents: [],
        };
        if (lr._fnRef) runRefs.push({ item, fn: lr._fnRef });
        return item;
      });

    const listenerRuns = allListenerRuns
      .filter((lr) => lr.eventName === chatChangedKey)
      .sort((a, b) => b.totalMs - a.totalMs);

    const chatLoadedRuns = allListenerRuns
      .filter((lr) => lr.eventName !== chatChangedKey)
      .sort((a, b) => b.totalMs - a.totalMs);

    const snapData = snapshotEventSourceState(ctx);

    const evMap = new Map();
    let chatChangedEmitStartOffset = null;

    for (const ev of state.traceEvents) {
      if (ev.startAt < t0 - 20 || ev.startAt > tEnd + 50) continue;
      if (
        (ev.name === chatChangedKey || ev.name === `${chatChangedKey} (wait)`) &&
        chatChangedEmitStartOffset === null
      ) {
        chatChangedEmitStartOffset = Math.max(0, ev.startAt - t0);
      }
      if (!evMap.has(ev.name)) {
        evMap.set(ev.name, {
          name: ev.name,
          count: 0,
          firstOffsetMs: Math.max(0, ev.startAt - t0),
          sumSyncMs: 0,
          sumTotalMs: 0,
          listenerCount: ev.listenerCount || 0,
        });
      }
      const g = evMap.get(ev.name);
      g.count += 1;
      g.sumSyncMs += ev.syncMs;
      g.sumTotalMs += ev.totalMs;
      if (ev.listenerCount > g.listenerCount) g.listenerCount = ev.listenerCount;
    }

    const eventList = Array.from(evMap.values())
      .map((g) => ({
        name: g.name,
        count: g.count,
        firstOffsetMs: Number(g.firstOffsetMs.toFixed(1)),
        sumSyncMs: Number(g.sumSyncMs.toFixed(1)),
        sumTotalMs: Number(g.sumTotalMs.toFixed(1)),
        listenerCount: g.listenerCount,
      }))
      .sort((a, b) => b.sumTotalMs - a.sumTotalMs);

    const tRaf1Safe = Number.isFinite(tRaf1) ? Math.max(tEvent, Math.min(tPaint, tRaf1)) : tEvent;
    const tagPhase = (at) => {
      if (chatChangedEmitStartOffset !== null && at < t0 + chatChangedEmitStartOffset) return "A.读盘插DOM";
      if (at < tEvent) return "B.监听排队";
      if (at < tRaf1Safe) return "C1.帧前排空";
      if (at <= tPaint + 4) return "C2.首帧绘制";
      return "D.异步稳定";
    };

    const longTasks = state.traceLongTasks
      .filter((lt) => lt.startAt >= t0 - 20 && lt.startAt <= tEnd + 50)
      .map((lt) => ({
        offsetMs: Number(Math.max(0, lt.startAt - t0).toFixed(1)),
        durationMs: Number(lt.duration.toFixed(1)),
        phase: tagPhase(lt.startAt),
        attribution: lt.attribution || "",
      }))
      .sort((a, b) => b.durationMs - a.durationMs);

    const longTaskTotalMs = Number(
      longTasks.reduce((acc, x) => acc + x.durationMs, 0).toFixed(1)
    );
    const maxLongTaskMs = longTasks.length > 0 ? longTasks[0].durationMs : 0;

    const totalMs = Math.max(1, tEnd - t0);
    const chatApi = networkList.find((n) => /\/api\/chats\/get/i.test(n.url)) || null;
    const preEmitMs =
      chatChangedEmitStartOffset !== null
        ? Number(chatChangedEmitStartOffset.toFixed(1))
        : null;
    const chatChangedListenersMs =
      chatChangedEmitStartOffset !== null
        ? Number(Math.max(0, tEvent - t0 - chatChangedEmitStartOffset).toFixed(1))
        : null;
    const c1QueueMs = Number(Math.max(0, tRaf1Safe - tEvent).toFixed(1));
    const c2FrameMs = Number(Math.max(0, tPaint - tRaf1Safe).toFixed(1));
    const paintDeltaMs = Number(Math.max(0, tPaint - tEvent).toFixed(1));
    const settleDeltaMs = Number(Math.max(0, tEnd - tPaint).toFixed(1));

    // 汇总 C 段绘制 / 样式 / 非 #chat DOM 变动探针数据
    const styleOps = state.traceStyleOps
      .filter((s) => s.at >= t0 - 20 && s.at <= tEnd + 50)
      .map((s) => ({
        ...s,
        offsetMs: Number(Math.max(0, s.at - t0).toFixed(1)),
        phase: tagPhase(s.at),
      }));

    const rootFlips = state.traceRootFlips
      .filter((f) => f.at >= t0 - 20 && f.at <= tEnd + 50)
      .map((f) => ({
        ...f,
        offsetMs: Number(Math.max(0, f.at - t0).toFixed(1)),
        phase: tagPhase(f.at),
      }));

    const extDomTop = Array.from(state.traceExtDomMap.values())
      .filter((b) => b.lastAt >= t0 - 20 && b.firstAt <= tEnd + 50)
      .map((b) => ({
        container: b.container,
        ops: b.ops,
        added: b.added,
        removed: b.removed,
        firstPhase: tagPhase(b.firstAt),
        lastPhase: tagPhase(b.lastAt),
      }))
      .sort((a, b) => (b.added + b.removed) - (a.added + a.removed));

    const extDomAddedTotal = extDomTop.reduce((acc, x) => acc + x.added, 0);
    const extDomRemovedTotal = extDomTop.reduce((acc, x) => acc + x.removed, 0);
    const extDomOpsTotal = extDomTop.reduce((acc, x) => acc + x.ops, 0);

    // 捕获 C1/C2 期间晚触发的事件（例如在 CHAT_CHANGED 之后补发的 chatLoaded / render 事件）
    const lateEvents = state.traceEvents
      .filter((ev) => ev.startAt >= tEvent - 1 && ev.startAt <= tPaint + 10)
      .map((ev) => ({
        name: ev.name,
        offsetMs: Number(Math.max(0, ev.startAt - t0).toFixed(1)),
        phase: tagPhase(ev.startAt),
        syncMs: Number(ev.syncMs.toFixed(1)),
        totalMs: Number(ev.totalMs.toFixed(1)),
        listenerCount: ev.listenerCount || 0,
      }))
      .sort((a, b) => b.totalMs - a.totalMs);

    const forensicEvidence = finalizeEvidence(t0,tEvent,tRaf1Safe,tPaint,tEnd,preEmitMs,resEntries);
    const footprint = captureStyleAndDomFootprint();

    const paintProbe = {
      c1QueueMs,
      c2FrameMs,
      styleOpsCount: styleOps.length,
      styleOpsInC: styleOps.filter((s) => s.phase.startsWith("C")).length,
      styleOps: styleOps.slice(0, 12),
      rootFlipsCount: rootFlips.length,
      rootFlipsInC: rootFlips.filter((f) => f.phase.startsWith("C")).length,
      rootFlips: rootFlips.slice(0, 10),
      extDomOpsTotal,
      extDomAddedTotal,
      extDomRemovedTotal,
      extDomTop: extDomTop.slice(0, 8),
      lateEvents: lateEvents.slice(0, 8),
      footprint,
    };

    const perfBombs = analyzePerformanceBombs(listenerRuns, runRefs);
    const suspects = [];
    for (const b of perfBombs.slice(0, 2)) {
      suspects.push(`💣 性能炸弹「${b.owner}」(${b.tags.join("/")})：同步 ${fmtShort(b.syncMs)} / 总 ${fmtShort(b.totalMs)}`);
    }
    if (listenerRuns.length > 0 && listenerRuns[0].totalMs >= 200) {
      const topL = listenerRuns[0];
      suspects.push(`最慢监听 #${topL.index}「${topL.guess}」占 ${fmtShort(topL.totalMs)}`);
    }
    if (chatApi && chatApi.fetchMs >= 500) {
      suspects.push(`/api/chats/get 请求墙钟（含浏览器调度） ${fmtShort(chatApi.fetchMs)}`);
    }
    if (longTaskTotalMs >= 600) {
      suspects.push(`主线程 LongTask 累计 ${fmtShort(longTaskTotalMs)} (最长 ${fmtShort(maxLongTaskMs)})`);
    }
    if (paintDeltaMs >= 500) {
      suspects.push(
        `帧间等待与绘制窗口占 ${fmtShort(paintDeltaMs)}（C1帧前排空 ${fmtShort(c1QueueMs)} + C2首帧渲染 ${fmtShort(c2FrameMs)}）`
      );
    }
    if (styleOps.length >= 2 || rootFlips.length >= 4) {
      suspects.push(
        `切换期触发全页重算：样式表变动 ${styleOps.length} 次 · html/body属性翻转 ${rootFlips.length} 次`
      );
    }
    if (extDomAddedTotal + extDomRemovedTotal >= 80) {
      suspects.push(
        `非 #chat 外部 DOM 大量变动（+${extDomAddedTotal}/-${extDomRemovedTotal} 节点，头号容器 ${extDomTop[0]?.container || "?"}）`
      );
    }
    if (settleDeltaMs >= 500) {
      suspects.push(`异步 DOM 渲染占 ${fmtShort(settleDeltaMs)}`);
    }

    // 收集原始全量事件列表（用于完整时间轴 Trace 与 Chrome DevTools JSON 导出）
    const rawEvents = state.traceEvents
      .filter((ev) => ev.startAt >= t0 - 20 && ev.startAt <= tEnd + 50)
      .map((ev) => ({
        name: ev.name,
        offsetMs: Number(Math.max(0, ev.startAt - t0).toFixed(1)),
        phase: tagPhase(ev.startAt),
        syncMs: Number(ev.syncMs.toFixed(1)),
        totalMs: Number(ev.totalMs.toFixed(1)),
        listenerCount: ev.listenerCount || 0,
      }))
      .sort((a, b) => a.offsetMs - b.offsetMs);

    const internalAnalysis = analyzers.finalizeSession({
      t0,
      tEvent,
      tRaf1: tRaf1Safe,
      tPaint,
      tEnd,
      preEmitMs,
      forensicEvidence,
      paintProbe,
      chatChangedListeners: listenerRuns,
      chatLoadedListeners: chatLoadedRuns,
      rawEvents,
      resourceEntries: resEntries,
    });
    if (forensicEvidence && internalAnalysis) {
      forensicEvidence._onCpuProfileReady = (cpuObj) => {
        internalAnalysis.browserRender.cpuProfile = cpuObj;
      };
    }

    const traceMeta = {
      t0: Number(t0.toFixed(2)),
      tEventOffsetMs: Number(Math.max(0, tEvent - t0).toFixed(1)),
      tRaf1OffsetMs: Number(Math.max(0, tRaf1Safe - t0).toFixed(1)),
      tPaintOffsetMs: Number(Math.max(0, tPaint - t0).toFixed(1)),
      tEndOffsetMs: Number(Math.max(0, tEnd - t0).toFixed(1)),
      preEmitMs,
      chatChangedListenersMs,
      c1QueueMs,
      c2FrameMs,
      paintDeltaMs,
      settleDeltaMs,
    };

    // 生成统一毫秒级时序 Trace（零运行时开销，计时冻结后构建）
    const timeline = [];
    const pushTl = (offsetMs, durMs, kind, phase, label, detail = "", extra = null) => {
      const s = Number(Math.max(0, offsetMs).toFixed(1));
      const d = Number(Math.max(0, durMs || 0).toFixed(1));
      timeline.push({
        offsetMs: s,
        endOffsetMs: Number((s + d).toFixed(1)),
        durMs: d,
        kind,
        phase,
        label,
        detail,
        ...(extra || {}),
      });
    };

    pushTl(0, 0, "milestone", "A.读盘插DOM", `触发点击: ${state.armedTarget || "未知元素"}`);
    if (preEmitMs !== null) {
      pushTl(preEmitMs, chatChangedListenersMs || 0, "milestone", "B.监听排队", "CHAT_CHANGED 事件开始 → 监听执行完成");
    }
    pushTl(traceMeta.tEventOffsetMs, c1QueueMs, "milestone", "C1.帧前排空", "① CHAT_CHANGED 完成 → 等待首帧 rAF1");
    pushTl(traceMeta.tRaf1OffsetMs, c2FrameMs, "milestone", "C2.首帧绘制", "rAF1 → rAF2 帧间窗口（不等于纯绘制 CPU）");
    if (settleDeltaMs >= 1) {
      pushTl(traceMeta.tPaintOffsetMs, settleDeltaMs, "milestone", "D.异步稳定", "② 首帧 → ③ DOM 稳定");
    }

    for (const n of networkList) {
      const fDetail = [
        n.cacheHit ? `⚡${n.cacheLabel || "内存直出"}` : `请求 ${fmtShort(n.fetchMs)}`,
        n.parseMs >= 0.5 ? `响应读取等待 ${fmtShort(n.parseMs)}` : "",
        n.sizeBytes > 0 ? fmtBytes(n.sizeBytes) : "",
        n.ownerGuess ? `发起: ${n.ownerGuess}` : "",
      ].filter(Boolean).join(" / ");
      pushTl(n.offsetMs, n.totalMs, "fetch", tagPhase(t0 + n.offsetMs), `[${n.method}] ${n.url}`, fDetail);
    }

    for (const ev of rawEvents) {
      const isKeyEv = /chat_id_changed|chatloaded|message_iframe_render/i.test(ev.name);
      if (!isKeyEv && ev.totalMs < 1 && ev.syncMs < 1) continue;
      pushTl(
        ev.offsetMs,
        ev.totalMs,
        "event",
        ev.phase,
        `emit ${ev.name} (${ev.listenerCount}监听)`,
        `同步 ${fmtShort(ev.syncMs)}`
      );
    }

    for (const lr of allListenerRuns) {
      if (lr.totalMs < 1.5 && lr.syncMs < 1) continue;
      const evShort = lr.eventName === chatChangedKey ? "CHAT_CHANGED" : lr.eventName;
      pushTl(
        lr.offsetMs,
        lr.totalMs,
        "listener",
        tagPhase(t0 + lr.offsetMs),
        `[${evShort}#${lr.index}] ${lr.guess}`,
        `同步 ${fmtShort(lr.syncMs)}${lr.triggeredUrls?.length ? ` · 请求 ${lr.triggeredUrls.join(",")}` : ""}`,
        { _lrRef: lr }
      );
    }

    for (const lt of longTasks) {
      pushTl(
        lt.offsetMs,
        lt.durationMs,
        "longtask",
        lt.phase,
        `主线程冻结 LongTask`,
        lt.attribution ? `归属 ${lt.attribution}` : "主线程同步阻塞"
      );
    }

    for (const s of styleOps.slice(0, 12)) {
      pushTl(s.offsetMs, 0, "dom", s.phase, `${s.action} ${s.label}`, `${fmtBytes(s.bytes)}${s.isTle ? " [TLE]" : ""}`);
    }
    for (const f of rootFlips.slice(0, 10)) {
      pushTl(f.offsetMs, 0, "dom", f.phase, `${f.target}.${f.attr} 翻转`, f.preview);
    }
    for (const b of state.traceExtDomMap.values()) {
      if (b.lastAt < t0 - 20 || b.firstAt > tEnd + 50) continue;
      const off = Number(Math.max(0, b.firstAt - t0).toFixed(1));
      pushTl(off, Math.max(0, b.lastAt - b.firstAt), "dom", tagPhase(b.firstAt), `外部DOM ${b.container}`, `+${b.added}/-${b.removed} (${b.ops}次)`);
    }

    const kindRank = { milestone: 0, longtask: 1, event: 2, fetch: 3, listener: 4, dom: 5 };
    timeline.sort((a, b) => a.offsetMs - b.offsetMs || (kindRank[a.kind] ?? 9) - (kindRank[b.kind] ?? 9));

    const env = getEnvSnapshot(ctx);
    const vStats = getVirtualizerStats();
    const tleEnv = captureTleEnvironmentSnapshot(ctx, snapData);
    state.liveTleSnapshot = tleEnv;

    const diagObj = {
      forensicEvidence,
      internalAnalysis,
      triggerTarget: state.armedTarget || "未知元素",
      avatarCacheActive: Boolean(state.avatarCacheEnabled),
      wiCacheActive: Boolean(state.wiCacheEnabled),
      vListActive: vStats.active,
      uiBoostActive: Boolean(uiBoost?.prefs?.enabled),
      uiBoostDelta: (() => {
        if (!uiBoost) return null;
        const end = uiBoost.snapshotStats();
        const st = state.uiBoostBenchStart || end;
        return {
          enabled: Boolean(end.enabled),
          bgDeferHookInstalled: Boolean(end.bgDeferHookInstalled),
          deferredPersonaImgs: Math.max(0, end.deferredPersonaImgs - st.deferredPersonaImgs),
          recentCacheHits: Math.max(0, end.recentCacheHits - st.recentCacheHits),
          recentPrewarms: Math.max(0, end.recentPrewarms - st.recentPrewarms),
          bgLazyTagged: Math.max(0, end.bgLazyTagged - st.bgLazyTagged),
          bgDeferredScheduled: Math.max(0, (end.bgDeferredScheduled || 0) - (st.bgDeferredScheduled || 0)),
          bgDeferredExecuted: Math.max(0, (end.bgDeferredExecuted || 0) - (st.bgDeferredExecuted || 0)),
          bgDeferredCanceled: Math.max(0, (end.bgDeferredCanceled || 0) - (st.bgDeferredCanceled || 0)),
          bgDeferredErrors: Math.max(0, (end.bgDeferredErrors || 0) - (st.bgDeferredErrors || 0)),
          bgDeferFallbackCount: Math.max(0, (end.bgDeferFallbackCount || 0) - (st.bgDeferFallbackCount || 0)),
          bgDeferredRuns: Math.max(0, (end.bgDeferredExecuted || 0) - (st.bgDeferredExecuted || 0)),
          dedupedStyleNodes: Math.max(0, (end.dedupedStyleNodes || 0) - (st.dedupedStyleNodes || 0)),
          hoistedStyleGroups: end.hoistedStyleGroups || 0,
          skippedHiddenPersonaScrolls: Math.max(0, (end.skippedHiddenPersonaScrolls || 0) - (st.skippedHiddenPersonaScrolls || 0)),
          regexDeferHookInstalled: Boolean(end.regexDeferHookInstalled),
          regexDeferredScheduled: Math.max(0, (end.regexDeferredScheduled || 0) - (st.regexDeferredScheduled || 0)),
          regexDeferredExecuted: Math.max(0, (end.regexDeferredExecuted || 0) - (st.regexDeferredExecuted || 0)),
          regexDeferredCanceled: Math.max(0, (end.regexDeferredCanceled || 0) - (st.regexDeferredCanceled || 0)),
          regexDeferredErrors: Math.max(0, (end.regexDeferredErrors || 0) - (st.regexDeferredErrors || 0)),
        };
      })(),
      bgDeferDiagnostics: uiBoost?.getBgDeferDiagnostics ? uiBoost.getBgDeferDiagnostics() : null,
      regexDeferDiagnostics: uiBoost?.getRegexDeferDiagnostics ? uiBoost.getRegexDeferDiagnostics() : null,
      editorPerfActive: Boolean(editorPerf?.prefs?.enabled),
      editorPerfStatus: editorPerf?.status ? editorPerf.status() : null,
      scriptSourceMap: { status: "pending", scripts: [] },
      regexShieldActive: Boolean(regexShield?.prefs?.enabled),
      regexDelta: (() => {
        if (!regexShield) return null;
        const end = regexShield.snapshotStats();
        const st = state.regexBenchStart || end;
        return {
          enabled: Boolean(end.enabled),
          wasmReady: Boolean(end.wasmReady),
          calls: Math.max(0, end.totalCalls - st.totalCalls),
          prefilterSkips: Math.max(0, end.prefilterSkips - st.prefilterSkips),
          cacheHits: Math.max(0, (end.cacheHitsNoMatch + end.cacheHitsMatched) - (st.cacheHitsNoMatch + st.cacheHitsMatched)),
          cacheHitsMatched: Math.max(0, end.cacheHitsMatched - st.cacheHitsMatched),
          linearRuns: Math.max(0, (end.pikeVmRuns + end.wasmRuns + end.workerOffloads) - (st.pikeVmRuns + st.wasmRuns + st.workerOffloads)),
          trippedBlocks: Math.max(0, end.trippedBlocks - st.trippedBlocks),
        };
      })(),
      vStats,
      tleEnv,
      paintProbe,
      traceMeta,
      rawEvents: rawEvents.slice(0, 120),
      timeline,
      totalMs: Number(totalMs.toFixed(1)),
      chatApi,
      preEmitMs,
      chatChangedListenersMs,
      c1QueueMs,
      c2FrameMs,
      paintDeltaMs,
      settleDeltaMs,
      listenerRuns: listenerRuns.slice(0, 20),
      chatLoadedRuns: chatLoadedRuns.slice(0, 15),
      allListenerRuns: allListenerRuns.slice(0, 80),
      chatChangedSnapshot: snapData.chatChangedSnapshot,
      allEventCounts: snapData.allEventCounts,
      totalAllListeners: snapData.totalAllListeners,
      attributionDone: false,
      _enrichArgs: { runRefs, snapData },
      longTaskCount: longTasks.length,
      longTaskTotalMs,
      maxLongTaskMs,
      longTasks: longTasks.slice(0, 10),
      networkList: networkList.slice(0, 15),
      eventList: eventList.slice(0, 12),
      perfBombs,
      probeLifecycle: {
        regTracker: getRegTrackerStatus(),
        blackbox: getBlackBoxState(),
        deepAttribution: {
          enabled: Boolean(forensic.deep),
          deepHooksActive: false,
          mode: forensic.deep ? "deep-native" : "standard",
          synchronousProbeStatus: forensic.deep ? "disabled-safety" : "not-requested",
          deepRestoreReport: { ...forensic.deepRestoreReport },
          profilerRestoreReport: { ...state.profilerRestoreReport },
          analyzersCleanupReport: analyzers.getCleanupReport(),
          fetchRestoreSkipped: Boolean(state.fetchRestoreSkipped),
        },
        listenerShield: {
          ruleCount: state.shieldRules.length,
          activeHookCount: state.shieldActiveHooks.length,
        },
        apiCapabilities: {
          performanceMemory: Boolean(WIN.performance?.memory),
          longAnimationFrame: Boolean((WIN.PerformanceObserver?.supportedEntryTypes || []).includes("long-animation-frame")),
          longTask: Boolean((WIN.PerformanceObserver?.supportedEntryTypes || []).includes("longtask")),
          selfProfilingApi: typeof WIN.Profiler === "function",
        },
      },
      suspects,
      env,
    };
    // 测速结算完毕后异步解析热点脚本（如 /lib.js、/script.js 等）原始偏移、SHA-256 与 SourceMap，零加载期开销
    scriptInspector
      .inspectDiagnosticsAsync(diagObj)
      .then((res) => {
        diagObj.scriptSourceMap = res || { status: "empty", scripts: [] };
        renderPanelData();
      })
      .catch((err) => {
        diagObj.scriptSourceMap = { status: "error", errorName: String(err?.name || "Error"), scripts: [] };
      });
    return diagObj;
  }

  function formatHazardsInline(hz) {
    if (!hz) return "";
    const parts = [];
    if (hz.backdrop) parts.push(`backdrop-filter×${hz.backdrop}`);
    if (hz.filterBlur) parts.push(`blur×${hz.filterBlur}`);
    if (hz.hasSel) parts.push(`:has()×${hz.hasSel}`);
    if (hz.boxShadow) parts.push(`box-shadow×${hz.boxShadow}`);
    if (hz.transAll) parts.push(`transition:all×${hz.transAll}`);
    if (hz.keyframes) parts.push(`@keyframes×${hz.keyframes}`);
    return parts.join(" / ");
  }

  function appendPaintProbeMarkdown(lines, pp, prefix = "") {
    if (!pp) return;
    const fp = pp.footprint || {};
    const hzStr = formatHazardsInline(fp.tleHazards);
    lines.push(
      `- **🎨 ${prefix}C 段绘制与样式/DOM 解剖**：C1帧前排空 **${fmtShort(pp.c1QueueMs)}** + C2首帧渲染 **${fmtShort(pp.c2FrameMs)}** | 样式表变动 ${pp.styleOpsCount} 次（C段 ${pp.styleOpsInC} 次） | html/body属性翻转 ${pp.rootFlipsCount} 次（C段 ${pp.rootFlipsInC} 次） | 非#chat外部DOM变动 +${pp.extDomAddedTotal}/-${pp.extDomRemovedTotal}（${pp.extDomOpsTotal}次）`,
      `- **🧱 ${prefix}静态样式与非聊天 DOM 体量**：全页样式表 ${fp.totalStyleCount ?? 0} 个 (${fmtBytes(fp.totalCssBytes || 0)})，其中 TLE 样式表 **${fp.tleStyleCount ?? 0} 个 (${fmtBytes(fp.tleCssBytes || 0)})**${hzStr ? ` [${hzStr}]` : ""} | 非#chat总DOM ${fp.nonChatBodyNodes ?? 0} 个，其中 TLE 容器 **${fp.tleDomNodes ?? 0} 节点**（实效毛玻璃 ${fp.tleBackdropActive ?? 0} / filter ${fp.tleFilterActive ?? 0}）`
    );
    if ((pp.styleOps || []).length) {
      lines.push(`- **${prefix}切换期样式表变动明细**：`);
      for (const s of pp.styleOps.slice(0, 8)) {
        const shz = formatHazardsInline(s.hazards);
        lines.push(
          `  - [${s.phase} @+${fmtShort(s.offsetMs)}] ${s.action} \`${s.label}\`${s.isTle ? " [TLE]" : ""} (${fmtBytes(s.bytes)})${shz ? ` | 风险样式: ${shz}` : ""}`
        );
      }
    }
    if ((pp.rootFlips || []).length) {
      lines.push(`- **${prefix}html/body 全页样式重算触发点**：`);
      for (const f of pp.rootFlips.slice(0, 6)) {
        lines.push(`  - [${f.phase} @+${fmtShort(f.offsetMs)}] ${f.target}.${f.attr} → \`${f.preview}\``);
      }
    }
    if ((pp.extDomTop || []).length) {
      lines.push(`- **${prefix}非 #chat 外部 DOM 变动排行**：`);
      for (const e of pp.extDomTop.slice(0, 6)) {
        lines.push(
          `  - \`${e.container}\`：+${e.added}/-${e.removed} 节点（${e.ops} 次，${e.firstPhase}→${e.lastPhase}）`
        );
      }
    }
    if ((pp.lateEvents || []).length) {
      lines.push(`- **${prefix}C1/C2 绘制窗口内晚触发事件**：`);
      for (const ev of pp.lateEvents.slice(0, 6)) {
        lines.push(
          `  - [${ev.phase} @+${fmtShort(ev.offsetMs)}] ${describeEventName(ev.name)}（${ev.listenerCount}监听）：总 ${fmtShort(ev.totalMs)}（同步 ${fmtShort(ev.syncMs)}）`
        );
      }
    }
    if ((fp.tleStylesTop || []).length) {
      lines.push(
        `- **${prefix}TLE 静态样式表清单**：${fp.tleStylesTop
          .map((x) => `${x.label}(${fmtBytes(x.bytes)}${formatHazardsInline(x.hz) ? "," + formatHazardsInline(x.hz) : ""})`)
          .join("；")}`
      );
    }
    if ((fp.tleDomContainers || []).length) {
      lines.push(
        `- **${prefix}TLE 静态 DOM 容器体量**：${fp.tleDomContainers
          .map((x) => `${x.label}(${x.nodes}节点)`)
          .join("；")}`
      );
    }
  }

  function renderPaintProbeHtml(pp) {
    if (!pp) return "";
    const fp = pp.footprint || {};
    const hzStr = formatHazardsInline(fp.tleHazards);

    const styleRows = (pp.styleOps || []).length
      ? pp.styleOps
          .slice(0, 6)
          .map((s) => {
            const shz = formatHazardsInline(s.hazards);
            return `<div class="lt-diag-item">
              <span><b>[${esc(s.phase)}]</b> ${esc(s.action)} <code>${esc(s.label)}</code>${s.isTle ? ` <span class="lt-tle-pill" style="margin:0;">TLE</span>` : ""}${shz ? `<br><span style="color:#fbbf24;">风险: ${esc(shz)}</span>` : ""}</span>
              <span class="lt-mono lt-c1" style="flex:none;">${fmtBytes(s.bytes)}</span>
            </div>`;
          })
          .join("")
      : `<div style="opacity:.7;">切换期未检测到 &lt;style&gt; / 样式表新增或改写</div>`;

    const extRows = (pp.extDomTop || []).length
      ? pp.extDomTop
          .slice(0, 5)
          .map(
            (e) => `<div class="lt-diag-item">
              <span><code>${esc(e.container)}</code> <span style="opacity:.72;">(${esc(e.firstPhase)}→${esc(e.lastPhase)}, ${e.ops}次)</span></span>
              <span class="lt-mono lt-warn" style="flex:none;">+${e.added}/-${e.removed}</span>
            </div>`
          )
          .join("")
      : `<div style="opacity:.7;">切换期无非 #chat 外部 DOM 变动</div>`;

    const lateEvRows = (pp.lateEvents || []).length
      ? pp.lateEvents
          .slice(0, 5)
          .map(
            (ev) => `<div class="lt-diag-item">
              <span><b>[${esc(ev.phase)}]</b> ${esc(describeEventShort(ev.name))} (${ev.listenerCount}监听)</span>
              <span class="lt-mono lt-c3" style="flex:none;">${fmtShort(ev.totalMs)}</span>
            </div>`
          )
          .join("")
      : "";

    return `
      <div class="lt-diag-sub" style="color:#7dd3fc;">🎨 C 段绘制与样式/DOM 深度解剖</div>
      <div class="lt-diag-item">
        <span>C1. 帧前异步排空 (CHAT_CHANGED → rAF1)</span>
        <span class="lt-mono ${pp.c1QueueMs >= 200 ? "lt-delta-bad" : "lt-c1"}">${fmtShort(pp.c1QueueMs)}</span>
      </div>
      <div class="lt-diag-item">
        <span>C2. rAF1 → rAF2 帧间窗口</span>
        <span class="lt-mono ${pp.c2FrameMs >= 200 ? "lt-delta-bad" : "lt-c2"}">${fmtShort(pp.c2FrameMs)}</span>
      </div>
      <div class="lt-diag-item">
        <span>全页重算诱因（样式变动 / html·body属性翻转 / 外部DOM）</span>
        <span class="lt-mono lt-warn" style="flex:none;">样式×${pp.styleOpsCount} / 根属性×${pp.rootFlipsCount} / +${pp.extDomAddedTotal}</span>
      </div>
      <div class="lt-diag-item">
        <span>TLE 静态体量（样式表 / 外部DOM / 实效毛玻璃）</span>
        <span class="lt-mono" style="flex:none;">${fp.tleStyleCount ?? 0}表(${fmtBytes(fp.tleCssBytes || 0)}) / ${fp.tleDomNodes ?? 0}节点 / 玻璃${fp.tleBackdropActive ?? 0}</span>
      </div>
      ${hzStr ? `<div style="font-size:12px;color:#fbbf24;">TLE 样式高耗规则统计：${esc(hzStr)}</div>` : ""}
      ${styleRows}
      ${extRows}
      ${lateEvRows ? `<div class="lt-diag-sub">C1/C2 窗口内晚触发事件</div>${lateEvRows}` : ""}
    `;
  }

  function compactTimelineRows(timeline) {
    if (!Array.isArray(timeline) || timeline.length === 0) return [];
    const out = [];
    for (let i = 0; i < timeline.length; i++) {
      const cur = timeline[i];
      const prev = out[out.length - 1];
      // 合并同一毫秒附近连续触发的相同 0 监听微事件（如连续 5 次 message_iframe_render_started）
      if (
        prev &&
        cur.kind === "event" &&
        prev.kind === "event" &&
        prev.label === cur.label &&
        Math.abs(cur.offsetMs - prev.offsetMs) <= 25
      ) {
        prev._repeatCount = (prev._repeatCount || 1) + 1;
        prev.endOffsetMs = Math.max(prev.endOffsetMs, cur.endOffsetMs);
        prev.durMs = Math.max(prev.durMs, cur.durMs);
        continue;
      }
      out.push({ ...cur, _repeatCount: 1 });
    }
    return out;
  }

  function appendTimelineMarkdown(lines, timeline, heading = "📜 毫秒级时序 Trace") {
    const rows = compactTimelineRows(timeline);
    if (rows.length === 0) return;
    const iconMap = {
      milestone: "🏁",
      longtask: "🔥",
      fetch: "🌐",
      event: "⚡",
      listener: "🧩",
      dom: "🧱",
    };
    lines.push(`- **${heading}（按时间顺序，共 ${rows.length} 条关键轨迹）**：`);
    for (const row of rows.slice(0, 48)) {
      const icon = iconMap[row.kind] || "•";
      const rep = row._repeatCount > 1 ? ` ×${row._repeatCount}` : "";
      const durStr = row.durMs > 0 ? ` (${fmtShort(row.durMs)})` : "";
      const detStr = row.detail ? ` — ${row.detail}` : "";
      lines.push(
        `  - \`+${fmtShort(row.offsetMs)}\` ${icon} [${row.phase}] **${row.label}${rep}**${durStr}${detStr}`
      );
    }
    if (rows.length > 48) {
      lines.push(`  - *(其余 ${rows.length - 48} 条已省略，点记录卡片右上「Trace」下载完整 Chrome DevTools JSON 查看全量瀑布图)*`);
    }
  }

  function renderTimelineHtml(timeline, title = "📜 展开毫秒级时序 Trace") {
    const rows = compactTimelineRows(timeline);
    if (rows.length === 0) return "";
    const iconMap = {
      milestone: "🏁",
      longtask: "🔥",
      fetch: "🌐",
      event: "⚡",
      listener: "🧩",
      dom: "🧱",
    };
    const itemsHtml = rows
      .slice(0, 45)
      .map((row) => {
        const icon = iconMap[row.kind] || "•";
        const rep = row._repeatCount > 1 ? ` ×${row._repeatCount}` : "";
        const durCls =
          row.kind === "longtask"
            ? "lt-delta-bad"
            : row.kind === "milestone"
              ? "lt-c2"
              : row.kind === "fetch"
                ? "lt-c1"
                : "lt-warn";
        return `<div class="lt-diag-item">
          <span>
            <span class="lt-mono" style="opacity:.82;">+${fmtShort(row.offsetMs)}</span>
            ${icon} <b>${esc(row.label)}${rep}</b>
            ${row.detail ? `<br><span style="opacity:.75;">[${esc(row.phase)}] ${esc(row.detail)}</span>` : `<span style="opacity:.72;"> [${esc(row.phase)}]</span>`}
          </span>
          <span class="lt-mono ${durCls}" style="flex:none;">${row.durMs > 0 ? fmtShort(row.durMs) : "点"}</span>
        </div>`;
      })
      .join("");
    return `
      <details class="lt-details" style="margin-top:6px;">
        <summary>${esc(title)} (${rows.length} 条)</summary>
        <div class="lt-diag-block">${itemsHtml}</div>
      </details>
    `;
  }

  function buildChromeTraceJson(rec) {
    const traceEvents = [];
    const PID = 1;

    // 声明 Chrome DevTools / Perfetto 泳道名称
    traceEvents.push({ name: "process_name", ph: "M", pid: PID, tid: 0, args: { name: `SillyTavern #${rec.index} (${rec.diag?.tleEnv?.fingerprint || "NO-TLE"})` } });
    const lanes = [
      [1, "1. 阶段里程碑 (A/B/C1/C2/D)"],
      [2, "2. 网络请求 (Fetch + Parse)"],
      [3, "3. 酒馆事件总线 (EventSource)"],
      [4, "4. CHAT_CHANGED 监听器"],
      [5, "5. chatLoaded 监听器"],
      [6, "6. 主线程卡顿 (LongTasks >= 50ms)"],
      [7, "7. 样式与顶层 DOM 变动"],
    ];
    for (const [tid, name] of lanes) {
      traceEvents.push({ name: "thread_name", ph: "M", pid: PID, tid, args: { name } });
    }

    const toUs = (ms) => Math.max(0, Math.round((Number(ms) || 0) * 1000));

    const emitPhaseBlock = (phasePrefix, diag, baseMs) => {
      if (!diag) return baseMs;
      const meta = diag.traceMeta || {};
      const tEv = meta.tEventOffsetMs ?? 0;
      const tR1 = meta.tRaf1OffsetMs ?? tEv;
      const tPt = meta.tPaintOffsetMs ?? tR1;
      const tEnd = meta.tEndOffsetMs ?? tPt;
      const pre = meta.preEmitMs;

      // Lane 1: Phases
      traceEvents.push({
        name: `${phasePrefix} 完整阶段`,
        cat: "phase",
        ph: "X",
        pid: PID,
        tid: 1,
        ts: toUs(baseMs),
        dur: Math.max(1000, toUs(tEnd)),
        args: { trigger: diag.triggerTarget, tle: diag.tleEnv?.fingerprint || "NO-TLE" },
      });
      if (pre !== null && pre !== undefined) {
        traceEvents.push({
          name: `${phasePrefix} A.读盘/插DOM或退场`,
          cat: "phase",
          ph: "X",
          pid: PID,
          tid: 1,
          ts: toUs(baseMs),
          dur: Math.max(500, toUs(pre)),
        });
        traceEvents.push({
          name: `${phasePrefix} B.CHAT_CHANGED监听排队`,
          cat: "phase",
          ph: "X",
          pid: PID,
          tid: 1,
          ts: toUs(baseMs + pre),
          dur: Math.max(500, toUs(Math.max(0, tEv - pre))),
        });
      }
      traceEvents.push({
        name: `${phasePrefix} C1.帧前异步排空`,
        cat: "phase",
        ph: "X",
        pid: PID,
        tid: 1,
        ts: toUs(baseMs + tEv),
        dur: Math.max(500, toUs(Math.max(0, tR1 - tEv))),
      });
      traceEvents.push({
        name: `${phasePrefix} C2.首帧Style+Layout+Paint`,
        cat: "phase",
        ph: "X",
        pid: PID,
        tid: 1,
        ts: toUs(baseMs + tR1),
        dur: Math.max(500, toUs(Math.max(0, tPt - tR1))),
      });
      if (tEnd > tPt + 1) {
        traceEvents.push({
          name: `${phasePrefix} D.异步稳定`,
          cat: "phase",
          ph: "X",
          pid: PID,
          tid: 1,
          ts: toUs(baseMs + tPt),
          dur: Math.max(500, toUs(tEnd - tPt)),
        });
      }

      // Lane 2: Network
      for (const n of diag.networkList || []) {
        traceEvents.push({
          name: `[${n.method}] ${n.url}`,
          cat: "network",
          ph: "X",
          pid: PID,
          tid: 2,
          ts: toUs(baseMs + (n.offsetMs || 0)),
          dur: Math.max(500, toUs(n.totalMs || 0.5)),
          args: {
            fetchMs: n.fetchMs,
            parseMs: n.parseMs,
            ttfbMs: n.ttfbMs,
            sizeBytes: n.sizeBytes,
            cacheHit: n.cacheHit,
            owner: n.ownerGuess,
          },
        });
      }

      // Lane 3: EventSource
      for (const ev of diag.rawEvents || []) {
        traceEvents.push({
          name: `${ev.name} (${ev.listenerCount}监听)`,
          cat: "event",
          ph: "X",
          pid: PID,
          tid: 3,
          ts: toUs(baseMs + (ev.offsetMs || 0)),
          dur: Math.max(200, toUs(ev.totalMs || 0.2)),
          args: { syncMs: ev.syncMs, totalMs: ev.totalMs, listenerCount: ev.listenerCount, phase: ev.phase },
        });
      }

      // Lane 4 & 5: CHAT_CHANGED & chatLoaded Listeners
      for (const lr of diag.allListenerRuns || diag.listenerRuns || []) {
        const isCC = !lr.eventName || lr.eventName === "chat_id_changed";
        traceEvents.push({
          name: `#${lr.index} ${formatOwnerLabel(lr)}`,
          cat: isCC ? "chat_changed_listener" : "chat_loaded_listener",
          ph: "X",
          pid: PID,
          tid: isCC ? 4 : 5,
          ts: toUs(baseMs + (lr.offsetMs || 0)),
          dur: Math.max(200, toUs(lr.totalMs || 0.2)),
          args: {
            eventName: lr.eventName || "chat_id_changed",
            syncMs: lr.syncMs,
            totalMs: lr.totalMs,
            sourcePath: lr.sourcePath,
            triggeredUrls: lr.triggeredUrls,
            snippet: lr.snippet,
          },
        });
      }

      // Lane 6: LongTasks
      for (const lt of diag.longTasks || []) {
        traceEvents.push({
          name: `LongTask ${fmtShort(lt.durationMs)} [${lt.phase || "?"}]`,
          cat: "longtask",
          ph: "X",
          pid: PID,
          tid: 6,
          ts: toUs(baseMs + (lt.offsetMs || 0)),
          dur: Math.max(1000, toUs(lt.durationMs || 50)),
          args: { phase: lt.phase, attribution: lt.attribution },
        });
      }

      // Lane 7: Style / Root / Top-level Body DOM
      const pp = diag.paintProbe;
      if (pp) {
        for (const s of pp.styleOps || []) {
          traceEvents.push({
            name: `${s.action} ${s.label}`,
            cat: "style",
            ph: "i",
            s: "t",
            pid: PID,
            tid: 7,
            ts: toUs(baseMs + (s.offsetMs || 0)),
            args: { bytes: s.bytes, isTle: s.isTle, hazards: s.hazards, phase: s.phase },
          });
        }
        for (const f of pp.rootFlips || []) {
          traceEvents.push({
            name: `${f.target}.${f.attr}`,
            cat: "root_attr",
            ph: "i",
            s: "t",
            pid: PID,
            tid: 7,
            ts: toUs(baseMs + (f.offsetMs || 0)),
            args: { preview: f.preview, phase: f.phase },
          });
        }
        for (const row of diag.timeline || []) {
          if (row.kind === "dom" && row.label.startsWith("外部DOM")) {
            traceEvents.push({
              name: row.label,
              cat: "body_dom",
              ph: "X",
              pid: PID,
              tid: 7,
              ts: toUs(baseMs + (row.offsetMs || 0)),
              dur: Math.max(500, toUs(row.durMs || 0.5)),
              args: { detail: row.detail, phase: row.phase },
            });
          }
        }
      }

      return baseMs + tEnd;
    };

    const openEndMs = emitPhaseBlock("[开启]", rec.diag, 0);

    if (rec.close?.diag) {
      const openT0 = rec.diag?.traceMeta?.t0;
      const closeT0 = rec.close.diag?.traceMeta?.t0;
      const realGapMs =
        Number.isFinite(openT0) && Number.isFinite(closeT0)
          ? Math.max(0, closeT0 - (openT0 + openEndMs))
          : 0;
      // 视觉上将用户停顿压缩为固定 500ms 间隙，便于在 DevTools / Perfetto 中一屏看清开+关双峰
      const visualGapMs = 500;
      traceEvents.push({
        name: `⏸ 用户停顿 ${fmtShort(realGapMs)} 后手动点击关闭聊天`,
        cat: "idle",
        ph: "X",
        pid: PID,
        tid: 1,
        ts: toUs(openEndMs),
        dur: toUs(visualGapMs),
        args: { realIdleMs: Number(realGapMs.toFixed(1)) },
      });
      emitPhaseBlock("[关闭]", rec.close.diag, openEndMs + visualGapMs);
    }

    return {
      traceEvents,
      displayTimeUnit: "ms",
      metadata: {
        generator: `SillyTavern Load Timer v${VERSION}`,
        exportedAt: new Date().toISOString(),
        recordIndex: rec.index,
        chatId: rec.chatId,
        totalFloors: rec.totalMes,
        openPaintMs: rec.paintMs,
        closePaintMs: rec.close ? rec.close.paintMs : null,
        roundtripTotalMs: rec.close ? Number((rec.paintMs + rec.close.paintMs).toFixed(1)) : null,
        tleEnv: rec.diag?.tleEnv || null,
        closeSummary: rec.close?.summary || null,
      },
    };
  }

  function buildEvidenceExport(records) {
    const cleanEvidence = (ev) => {
      if (!ev) return null;
      const copy = { ...ev };
      delete copy._onCpuProfileReady;
      return copy;
    };
    const phase = (d) =>
      d
        ? {
            attributionDone: d.attributionDone,
            traceMeta: d.traceMeta,
            timeline: d.internalAnalysis?.timeline || null,
            analyzers: d.internalAnalysis
              ? {
                  chatLoad: d.internalAnalysis.chatLoad,
                  virtualizer: d.internalAnalysis.virtualizer,
                  browserRender: d.internalAnalysis.browserRender,
                }
              : null,
            scriptSourceMap: d.scriptSourceMap || null,
            diagnosticsMeta: d.internalAnalysis?.diagnosticsMeta || null,
            perfBombs: d.perfBombs || [],
            probeLifecycle: d.probeLifecycle || null,
            environment: d.tleEnv,
            footprint: d.paintProbe?.footprint
              ? {
                  ...d.paintProbe.footprint,
                  allTleContainers: d.paintProbe.footprint.allTleContainers?.map((x) => ({
                    ...x,
                    label: x.label.split(' "')[0],
                  })),
                  tleDomContainers: d.paintProbe.footprint.tleDomContainers?.map((x) => ({
                    ...x,
                    label: x.label.split(' "')[0],
                  })),
                  nativeWorkspaceContainers: d.paintProbe.footprint.nativeWorkspaceContainers?.map((x) => ({
                    ...x,
                    label: x.label.split(' "')[0],
                  })),
                }
              : null,
            evidence: cleanEvidence(d.forensicEvidence),
            listeners: d.allListenerRuns?.map((x) => ({
              runId: x.runId,
              eventName: x.eventName,
              index: x.index,
              offsetMs: x.offsetMs,
              syncMs: x.syncMs,
              totalMs: x.totalMs,
              pending: x.pending,
              fnName: x.fnName,
              sourcePath: x.sourcePath,
              owner: x.guess,
            })),
            eventCounts: d.allEventCounts,
            listenerCount: d.totalAllListeners,
            configuration: {
              avatarCache: d.avatarCacheActive,
              worldInfoCache: d.wiCacheActive,
              virtualization: d.vListActive,
              virtualizer: d.vStats,
              regexShield: d.regexShieldActive,
              regexDelta: d.regexDelta || null,
              uiBoost: d.uiBoostActive,
              uiBoostDelta: d.uiBoostDelta || null,
              bgDeferDiagnostics: d.bgDeferDiagnostics || null,
              regexDeferDiagnostics: d.regexDeferDiagnostics || null,
              editorPerf: d.editorPerfActive,
              editorPerfStatus: d.editorPerfStatus || null,
            },
          }
        : null;
    return {
      schema: "freesia-turbo-forensic-v2",
      version: VERSION,
      exportedAt: new Date().toISOString(),
      timelineSpec: {
        unit: "ms",
        clock: "performance.now",
        relativeTo: "trigger t0 (0ms)",
        analyzers: ["chatLoad", "virtualizer", "browserRender"],
      },
      caveats: [
        "Wall time is not CPU time; nested intervals overlap.",
        "Virtualizer Profiler probes only run when Deep Attribution is enabled and auto-disarm on test end.",
        "Long Animation Frames are browser-selected script attribution, not a complete CPU call tree.",
        "Paint/Composite reflects browser-exposed rAF/LoAF/PaintTiming signals; GPU compositor internals are unavailable to JS.",
        "Self profiling (window.Profiler) requires Document-Policy: js-profiling header.",
      ],
      records: records.map((r) => ({
        index: r.index,
        kind: r.kind || "chat",
        note: r.note || "",
        chatId: r.chatId,
        opened: {
          eventMs: r.eventMs,
          paintMs: r.paintMs,
          settleMs: r.settleMs,
          totalMes: r.totalMes,
          renderedMes: r.renderedMes,
          domNodes: r.domNodes,
          heapMB: r.heapMB,
          diag: phase(r.diag),
        },
        closed: r.close
          ? {
              eventMs: r.close.eventMs,
              paintMs: r.close.paintMs,
              settleMs: r.close.settleMs,
              domNodes: r.close.domNodes,
              heapMB: r.close.heapMB,
              summary: r.close.summary,
              diag: phase(r.close.diag),
            }
          : null,
      })),
    };
  }
  function downloadEvidence(records) {
    try {
      const blob = new WIN.Blob([JSON.stringify(buildEvidenceExport(records), null, 2)], {
        type: "application/json;charset=utf-8",
      });
      const url = WIN.URL.createObjectURL(blob);
      const a = DOC.createElement("a");
      a.href = url;
      a.download = `Freesia-Turbo-Forensic-v${VERSION}-${Date.now()}.json`;
      a.style.display = "none";
      DOC.body.appendChild(a);
      a.click();
      a.remove();
      WIN.setTimeout(() => WIN.URL.revokeObjectURL(url), 4000);
      return true;
    } catch (err) {
      log("归因 JSON 导出失败", err);
      return false;
    }
  }
  function appendEvidenceSummary(lines,d,heading) {
    const f=d?.forensicEvidence;
    if (!f || f.status!=="captured") return;
    lines.push(`- **${heading}深度证据**：${f.mode} · LoAF ${f.capabilities.longAnimationFrame?"支持":"不可用"} (${f.longFrames.length}帧) · CPU 采样 ${f.cpuProfile.status} · 额外探针 ${f.operations.length}条${f.capabilities.synchronousProbeStatus === "disabled-safety" ? "（仅加速侠内部埋点；全局同步探针已停用）" : ""}`);
    const rank=f.longFrames.flatMap(x=>x.scripts||[]).sort((a,b)=>b.durationMs-a.durationMs).slice(0,8);
    for(const x of rank) lines.push(`  - LoAF: ${x.functionName||"匿名"} ${x.source||"未知来源"}:${x.sourceCharPosition??"?"} · ${fmtShort(x.durationMs)} · 强制布局 ${fmtShort(x.forcedStyleAndLayoutMs)}`);
    if ((f.cpuProfile?.status === "success" || f.cpuProfile?.status === "captured") && f.cpuProfile.topFrames?.length) {
      lines.push(
        `  - CPU 采样热点（共 ${f.cpuProfile.sampleCount} 样本）：${f.cpuProfile.topFrames
          .slice(0, 5)
          .map((x) => `${x.label}(~${x.estMs}ms)`)
          .join("；")}`
      );
    }
    for(const req of f.fetches.filter(x=>/\/api\/(settings\/save|chats\/recent|chats\/get)(?:$|\/)/.test(x.url)).slice(0,8)) {
      lines.push(`  - 请求 ${req.method} ${req.url} · 调用栈（前6帧）：${req.stack.slice(0,6).join(" ← ")||"未取得"}`);
    }
    const ia = d?.internalAnalysis;
    if (ia) {
      const cl = ia.chatLoad;
      const vp = ia.virtualizer;
      const br = ia.browserRender;
      lines.push(
        `- **🔬 ${heading}三路内部分析器摘要（统一时间轴 ${ia.timeline?.unifiedEventCount ?? 0} 事件）**：`,
        cl.synchronousProbeStatus && cl.synchronousProbeStatus !== "enabled"
          ? `  - **A. 聊天加载分析器**：IDB / LocalForage / JSON.parse / 消息DOM同步调用未采集（${cl.synchronousProbeStatus === "disabled-safety" ? "安全停用" : "标准模式"}）；图片 ${cl.images.resourceCount}资源(${fmtBytes(cl.images.resourceTotalTransferBytes || 0)}) · CHAT_CHANGED ${cl.chatChangedQueue.listenerCount}监听(同步CPU ${fmtShort(cl.chatChangedQueue.totalSyncCpuMs ?? cl.chatChangedQueue.totalSyncMs)} / 最慢异步 ${fmtShort(cl.chatChangedQueue.maxAsyncCompletionMs ?? 0)})`
          : `  - **A. 聊天加载分析器**：IDB ${cl.indexedDB.calls}次(等待${fmtShort(cl.indexedDB.totalWaitMs)} / 同步回调${fmtShort(cl.indexedDB.totalBusinessCallbackMs ?? 0)} / 回调后微任务${fmtShort(cl.indexedDB.maxPostCallbackMicrotaskMs ?? 0)} / 宏任务排空${fmtShort(cl.indexedDB.maxPostCallbackTaskDrainMs ?? 0)}) · LocalForage(${cl.localForage?.status || "-"}: getItem×${cl.localForage?.getItemCalls ?? 0}) · JSON.parse ${cl.jsonParse.calls}次(${fmtBytes(cl.jsonParse.totalBytes)}/${fmtShort(cl.jsonParse.totalMs)}) · 消息DOM ${cl.messageDom.nativeOps}次(插${cl.messageDom.mesInsertedCount}楼) · 图片 ${cl.images.resourceCount}资源(${fmtBytes(cl.images.resourceTotalTransferBytes || 0)}) · CHAT_CHANGED ${cl.chatChangedQueue.listenerCount}监听(同步CPU ${fmtShort(cl.chatChangedQueue.totalSyncCpuMs ?? cl.chatChangedQueue.totalSyncMs)} / 最慢异步 ${fmtShort(cl.chatChangedQueue.maxAsyncCompletionMs ?? 0)})`,
        `  - **B. Virtualizer Profiler**：${
          vp.active
            ? `窗口更新 ${vp.windowUpdates.appliedCount}/${vp.windowUpdates.applyCalls}次(跳过${vp.windowUpdates.skippedSameSigCount}) · 挂载+${vp.domMountDetach.mountedMesCount}楼(${fmtShort(vp.domMountDetach.mountTotalMs)})/分离-${vp.domMountDetach.detachedMesCount}楼(${fmtShort(vp.domMountDetach.detachTotalMs)}) · 高度测量 ${vp.heightMeasure.measureOuterCalls}次(${fmtShort(vp.heightMeasure.measureTotalMs)}) · 滚动恢复 ${vp.scrollRestore.calls}次(${fmtShort(vp.scrollRestore.totalMs)}, 最大补偿${vp.scrollRestore.maxAbsDeltaPx}px)`
            : vp.deepModeRequired
              ? "未激活（勾选「深度归因」后自动开启内部埋点，测完自动撤销）"
              : "未触发（虚拟化未开启或本轮未命中窗口更新）"
        }`,
        `  - **C. 浏览器渲染分析器**：LongTask ${br.longTasks.count}次(${fmtShort(br.longTasks.totalMs)}) · LoAF ${br.loaf.frameCount}帧(${fmtShort(br.loaf.totalDurationMs)}) · Forced Reflow 探针${br.forcedReflow.synchronousProbeStatus && br.forcedReflow.synchronousProbeStatus !== "enabled" ? "未采集" : `${br.forcedReflow.forcedCalls ?? br.forcedReflow.probeCalls}次(${fmtShort(br.forcedReflow.probeTotalMs)})`}/LoAF强制布局${fmtShort(br.forcedReflow.loafForcedStyleAndLayoutMs)} · STYLE变更(${br.styleRecalc.styleSheetMutations ?? 0}次 DOM 观察；${br.styleRecalc.synchronousProbeStatus && br.styleRecalc.synchronousProbeStatus !== "enabled" ? "同步API未采集" : `${br.styleRecalc.styleApiCalls}次/${br.styleRecalc.styleInjectionGroupCount ?? 0}组归并`}) · Paint/掉帧(${br.paintComposite.estimatedDroppedFrames}帧/最长帧间隔${fmtShort(br.paintComposite.maxFrameGapMs)}) · CPU Profile=${br.cpuProfile?.status || "not-supported"}${br.cpuProfile?.errorName ? `(${br.cpuProfile.errorName})` : ""} · 探针开销 ${fmtShort(ia.diagnosticsMeta?.totalProbeCostMs ?? 0)}`
      );
      if (d?.bgDeferDiagnostics) {
        const bd = d.bgDeferDiagnostics;
        lines.push(`    - 背景延迟状态：钩子=${bd.bgDeferHookInstalled ? "已安装" : "未安装"} · 调度=${bd.bgDeferredScheduled} / 执行=${bd.bgDeferredExecuted} / 取消=${bd.bgDeferredCanceled} / 错误=${bd.bgDeferredErrors} / 回退=${bd.bgDeferFallbackCount}${bd.identifiedListener?.found ? ` · 目标=${bd.identifiedListener.fnName}#${bd.identifiedListener.index}` : ` · 原因=${bd.identifiedListener?.failureReason || "未知"}`}`);
      }
      if (d?.regexDeferDiagnostics) {
        const rd = d.regexDeferDiagnostics;
        lines.push(`    - 正则抽屉延迟状态：钩子=${rd.regexDeferHookInstalled ? "已安装" : "未安装"} · 调度=${rd.regexDeferredScheduled} / 执行=${rd.regexDeferredExecuted} / 取消=${rd.regexDeferredCanceled} / 错误=${rd.regexDeferredErrors}${rd.identifiedListener?.found ? ` · 目标=${rd.identifiedListener.fnName}#${rd.identifiedListener.index}` : ""}`);
      }
      if (cl.localForage?.getItems?.length) {
        for (const lf of cl.localForage.getItems.slice(0, 4)) {
          const fnList = (lf.downstreamAttribution?.matchedBusinessFunctions || [])
            .slice(0, 4)
            .map((x) => `${x.caller}[${x.operation}:${fmtShort(x.totalMs)}]`)
            .join("、");
          lines.push(
            `    - LocalForage getItem ${lf.dbName}.${lf.storeName} key=${lf.key.slice(0, 40)}（调用者: ${lf.caller}）：DB等${fmtShort(lf.timings.dbWaitMs)} / onsuccess同步${fmtShort(lf.timings.idbSyncCallbackMs ?? 0)} / then同步${fmtShort(lf.timings.thenSyncTotalMs)} / await微任务${fmtShort(lf.timings.awaitMicrotaskMaxMs)} / 排空${fmtShort(lf.timings.fullTaskDrainMs)}${fnList ? ` · 下游业务: ${fnList}` : ""}`
          );
        }
      }
      if (br.styleRecalc?.styleInjectionGroups?.length) {
        const topS = br.styleRecalc.styleInjectionGroups.slice(0, 3).map((g) => `${g.module}#${g.contentHash}×${g.count}(已连DOM:${g.connectedCount}/离屏:${g.detachedCount}/${g.contentLength}B/${fmtShort(g.totalMs)})`).join("；");
        lines.push(`    - STYLE 注入归并 Top 3：${topS}`);
      }
      if (d?.scriptSourceMap?.scripts?.length) {
        for (const sc of d.scriptSourceMap.scripts.slice(0, 2)) {
          const offStr = (sc.offsets || []).slice(0, 3).map((o) => `${o.label}@${o.rawCharOffset}(L${o.line}:C${o.col} ${o.nearestFunction})`).join(" | ");
          lines.push(`    - 脚本原始偏移取证 ${sc.url} (${sc.byteLength ?? "?"}B · SHA256:${String(sc.sha256 || "").slice(0, 12)} · SourceMap:${sc.hasSourceMap ? "有" : "无"})：${offStr}`);
        }
      }
      if (false) lines.push(
      );
      if (vp.active && Object.keys(vp.stages || {}).length > 0) {
        const stStr = Object.entries(vp.stages)
          .sort((a, b) => b[1].totalMs - a[1].totalMs)
          .slice(0, 6)
          .map(([k, v]) => `${k}:${v.calls}次/${fmtShort(v.totalMs)}`)
          .join(" · ");
        lines.push(`    - Virtualizer 阶段耗时：${stStr}`);
      }
    }
    lines.push("  - 完整三分析器统一时间轴、调用栈、Virtualizer 明细与渲染数据请点击底部「导出归因 JSON」。");
  }

  function downloadChromeTraceJson(rec) {
    try {
      const traceObj = buildChromeTraceJson(rec);
      const jsonText = JSON.stringify(traceObj, null, 2);
      const blob = new WIN.Blob([jsonText], { type: "application/json;charset=utf-8" });
      const url = WIN.URL.createObjectURL(blob);
      const fp = rec.diag?.tleEnv?.detected ? rec.diag.tleEnv.fingerprint : "NO-TLE";
      const tag = rec.close ? "Roundtrip" : "Open";
      const filename = `ST-${tag}-Trace-#${rec.index}-${fp}.json`;
      const a = DOC.createElement("a");
      a.href = url;
      a.download = filename;
      a.style.display = "none";
      DOC.body.appendChild(a);
      a.click();
      a.remove();
      WIN.setTimeout(() => {
        try { WIN.URL.revokeObjectURL(url); } catch (_) {}
      }, 4000);
      return { ok: true, filename };
    } catch (err) {
      log("导出 Trace JSON 失败", err);
      return { ok: false, error: err };
    }
  }

  function appendRecordDiagLines(lines, r) {
    const d = r.diag;
    if (!d) return;
    const env = d.env || {};
    const vDesc = d.vListActive
      ? `已开启(纳管${d.vStats?.managed ?? "?"}/挂载${d.vStats?.mountedMes ?? "?"}/离屏${d.vStats?.detached ?? "?"})`
      : d.vStats?.bypass ? "加速侠已避让 · " + d.vStats.bypass : "未运行";
    const notePart = r.note ? ` [${r.note}]` : "";
    if (d.kind === "preset" && d.presetDiag) {
      const pd = d.presetDiag;
      const modeName =
        pd.sortableMode === "native"
          ? "原生 O(N²)"
          : pd.sortableMode === "external"
            ? "外部扩展"
            : "批量合批 O(N)";
      lines.push(
        `### #${r.index}${notePart} [🎛️预设切换 · 优化${pd.presetBoostActive ? "开" : "关"}] ${r.chatId}`,
        `- **耗时汇总**：① 列表DOM与排序完成 ${fmtMs(r.eventMs)} | ② 画面绘制完成 ${fmtMs(r.paintMs)} | ③ 彻底稳定 ${fmtMs(r.settleMs)}${r.capped ? " (达15s上限)" : ""}`,
        `- **预设优化状态**：预设提示词加速=**${pd.presetBoostActive ? "开" : "关"}** | Sortable 模式=**${modeName}** | 列表DOM节点 ${r.domNodes} | JS 堆内存 ${r.heapMB ?? "N/A"} MB | 时间 ${r.time}`,
        `- **条目变化**：${pd.prevPresetName} (${pd.prevPromptCount} 条) → **${pd.nextPresetName} (${pd.nextPromptCount} 条)**（启用 ${pd.enabledCount} 条 · 容器 li ${pd.rawLiCount} 个 · 列表重建 ${pd.listMutationCount} 次）`,
        `- **Sortable 句柄耗时**：调用 ${pd.sortableCalls} 次，累计 **${fmtShort(pd.sortableMs)}**（最长单次 ${fmtShort(pd.sortableMaxMs)}，处理 ${pd.sortableItems} 项）`,
        `- **阶段节点**：事件完成=${pd.eventDoneMs !== null ? fmtShort(pd.eventDoneMs) : "-"} | 首次列表变动=${pd.firstListMutMs !== null ? fmtShort(pd.firstListMutMs) : "-"} | DOM与配置同步=${pd.domSyncMs !== null ? fmtShort(pd.domSyncMs) : "-"} (${pd.domSynced ? "已一致" : "未一致"} · 期望${pd.expectedCount ?? "?"}条) | Token 请求=${pd.tokTotal} 次（命中 ${pd.tokHits} 次）`,
        `- **主线程卡顿 (LongTask >= 50ms)**：${d.longTaskCount} 次，累计 ${fmtShort(d.longTaskTotalMs)}，最长单次 ${fmtShort(d.maxLongTaskMs)}`
      );
      if (d.suspects?.length) {
        lines.push(`- **主要耗时定位**：${d.suspects.join("；")}`);
      }
      appendEvidenceSummary(lines, d, "预设切换");
      const pRuns = (d.allListenerRuns || []).slice().sort((a, b) => b.totalMs - a.totalMs);
      if (pRuns.length) {
        lines.push("- **预设切换事件监听器归因 Top 10**：");
        for (const lr of pRuns.slice(0, 10)) {
          const srcHint = lr.sourcePath ? ` | 来源: ${lr.sourcePath}` : "";
          lines.push(
            `  - [${lr.eventName}#${lr.index}] ${lr.guess} @+${fmtShort(lr.offsetMs)}：总 ${fmtShort(lr.totalMs)}（同步 ${fmtShort(lr.syncMs)}）${srcHint} | 源码特征: \`${lr.snippet}\``
          );
        }
      }
      if (d.longTasks?.length) {
        lines.push("- **主线程卡顿块 (LongTask >= 50ms)**：");
        for (const lt of d.longTasks.slice(0, 6)) {
          lines.push(
            `  - @ +${fmtShort(lt.offsetMs)}：卡顿 ${fmtShort(lt.durationMs)}${lt.attribution ? ` | 归属: ${lt.attribution}` : ""}`
          );
        }
      }
      if (d.networkList?.length) {
        lines.push("- **Top 网络请求**：");
        for (const n of d.networkList.slice(0, 8)) {
          lines.push(
            `  - [${n.method}] ${n.url}：总 ${fmtShort(n.totalMs)}（请求 ${fmtShort(n.fetchMs)}${n.cacheHit ? `，⚡${n.cacheLabel || "内存直出"}` : ""}）`
          );
        }
      }
      if (d.timeline?.length) {
        appendTimelineMarkdown(lines, d.timeline, "📜 预设切换毫秒级时序 Trace");
      }
      return;
    }
    lines.push(
      `### #${r.index}${notePart} ${r.chatId}`,
      `- **耗时汇总**：① 事件 ${fmtMs(r.eventMs)} | ② 画面绘制 ${fmtMs(r.paintMs)} | ③ DOM稳定 ${fmtMs(r.settleMs)}${r.capped ? " (达5s上限)" : ""}`,
      `- **DOM 与内存**：总楼层 ${r.totalMes} | 挂载 ${r.renderedMes} 楼 | DOM 节点 ${r.domNodes} | JS 堆内存 ${r.heapMB ?? "N/A"} MB | 时间 ${r.time}`,
      `- **触发起点**：${d.triggerTarget}`,
      `- **实验加速状态**：头像缓存=${d.avatarCacheActive ? "开" : "关"} | 世界书缓存=${d.wiCacheActive ? "开" : "关"} | DOM虚拟化=${vDesc} | 正则盾=${d.regexShieldActive ? `开(快筛${d.regexDelta?.prefilterSkips ?? 0}/缓存${d.regexDelta?.cacheHits ?? 0}/线性${d.regexDelta?.linearRuns ?? 0}/熔断${d.regexDelta?.trippedBlocks ?? 0})` : "关"} | 界面加速=${d.uiBoostActive ? `开(拦人设图${d.uiBoostDelta?.deferredPersonaImgs ?? 0}/近聊缓存${d.uiBoostDelta?.recentCacheHits ?? 0}/背景延迟${d.uiBoostDelta?.bgDeferredRuns ?? 0}/样式去重${d.uiBoostDelta?.dedupedStyleNodes ?? 0})` : "关"}`,
      `- **阶段拆解**：A.读盘/解析/插DOM=${d.preEmitMs !== null ? fmtShort(d.preEmitMs) : "-"} | B.CHAT_CHANGED监听排队=${d.chatChangedListenersMs !== null ? fmtShort(d.chatChangedListenersMs) : "-"} | C.布局绘制=${fmtShort(d.paintDeltaMs)}（C1帧前排空 ${fmtShort(d.c1QueueMs)} + C2首帧渲染 ${fmtShort(d.c2FrameMs)}） | D.异步稳定=${fmtShort(d.settleDeltaMs)}`,
      `- **主线程卡顿 (LongTask >= 50ms)**：${d.longTaskCount} 次，累计 ${fmtShort(d.longTaskTotalMs)}，最长单次 ${fmtShort(d.maxLongTaskMs)}`,
      `- **环境与体量**：${env.platform}/${env.browser}${env.cores ? `/${env.cores}核` : ""}${env.ramGB ? `/${env.ramGB}GB` : ""} | 约 ${(env.totalChars / 10000).toFixed(2)} 万字 | Swipes ${env.totalSwipes} 条 | CHAT_CHANGED 监听 ${env.chatChangedListeners ?? "?"} 个 | 扩展配置 ${env.extSettingsCount ?? "?"} 项 | 启用正则 ${env.enabledRegexCount ?? "?"} 条`
    );
    if (d.tleEnv) {
      appendTleSnapshotMarkdown(lines, d.tleEnv);
    }
    if (d.suspects.length) {
      lines.push(`- **主要耗时定位**：${d.suspects.join("；")}`);
    }
    if ((d.perfBombs || []).length) {
      lines.push("- **💣 性能炸弹与脚本压力告警（事实 / 证据 / 推断分离）**：");
      for (const b of d.perfBombs) {
        lines.push(
          `  - **#${b.index} ${b.owner}**（可信度：${b.attributionConfidence || "low"} · 同步 ${fmtShort(b.syncMs)} / 总 ${fmtShort(b.totalMs)} · 标签：${b.tags.join("、")}）`,
          `    - 实测事实：${(b.measuredFacts || []).join("；") || `同步 ${fmtShort(b.syncMs)} / 总 ${fmtShort(b.totalMs)}`}`,
          ...(b.sourceEvidence?.length ? [`    - 源码证据：${b.sourceEvidence.join("；")}`] : []),
          ...(b.inferredRisks?.length ? [`    - 静态风险推断：${b.inferredRisks.join("；")}`] : []),
          `    - 建议：${b.userGuidance}`
        );
      }
    }
    appendEvidenceSummary(lines, d, "开启");
    if ((d.listenerRuns || []).length) {
      lines.push("- **CHAT_CHANGED 监听器逐个归因 Top 10**：");
      for (const lr of d.listenerRuns.slice(0, 10)) {
        const urlHint = lr.triggeredUrls?.length ? `，触发请求: ${lr.triggeredUrls.join(", ")}` : "";
        const srcHint = lr.sourcePath ? ` | 来源: ${lr.sourcePath}` : "";
        const evHint = lr.extEvents?.length ? ` | 该扩展监听: ${lr.extEvents.slice(0, 5).join("、")}` : "";
        lines.push(
          `  - #${lr.index} [${lr.guess}]：总 ${fmtShort(lr.totalMs)}（同步 ${fmtShort(lr.syncMs)}${urlHint}）${srcHint}${evHint} | 源码特征: \`${lr.snippet}\``
        );
      }
    }
    if ((d.chatLoadedRuns || []).length) {
      lines.push("- **chatLoaded 监听器逐个归因 Top 8**：");
      for (const lr of d.chatLoadedRuns.slice(0, 8)) {
        const srcHint = lr.sourcePath ? ` | 来源: ${lr.sourcePath}` : "";
        lines.push(
          `  - #${lr.index} [${lr.guess}] @+${fmtShort(lr.offsetMs)}：总 ${fmtShort(lr.totalMs)}（同步 ${fmtShort(lr.syncMs)}）${srcHint} | 源码特征: \`${lr.snippet}\``
        );
      }
    }
    if (d.longTasks?.length) {
      lines.push("- **主线程卡顿块 (LongTask >= 50ms) 分阶段归属**：");
      for (const lt of d.longTasks.slice(0, 6)) {
        lines.push(
          `  - [${lt.phase || "?"}] @ +${fmtShort(lt.offsetMs)}：卡顿 ${fmtShort(lt.durationMs)}${lt.attribution ? ` | 归属: ${lt.attribution}` : ""}`
        );
      }
    }
    if (d.paintProbe) {
      appendPaintProbeMarkdown(lines, d.paintProbe, "");
    }
    if (d.timeline?.length) {
      appendTimelineMarkdown(lines, d.timeline, "📜 开启阶段完整时序 Trace");
    }
    if (d.networkList.length) {
      lines.push("- **Top 网络请求**：");
      for (const n of d.networkList.slice(0, 8)) {
        const flags = [];
        if (n.cacheHit) flags.push(n.cacheLabel || "命中内存直出");
        if (n.ownerGuess) flags.push(`发起方: ${n.ownerGuess}`);
        const flagStr = flags.length ? `，${flags.join("，")}` : "";
        lines.push(
          `  - [${n.method}] ${n.url}：总 ${fmtShort(n.totalMs)}（请求 ${fmtShort(n.fetchMs)}${!n.cacheHit && n.ttfbMs !== null ? ` / TTFB ${fmtShort(n.ttfbMs)}` : ""}${n.parseMs >= 0.5 ? ` / 响应读取等待 ${fmtShort(n.parseMs)}` : ""}${n.sizeBytes > 0 ? ` / 体积 ${fmtBytes(n.sizeBytes)}` : ""}${flagStr}）`
        );
      }
    }

    if (r.close) {
      const cl = r.close;
      const cd = cl.diag || {};
      const rs = cl.summary || {};
      lines.push(
        "",
        `#### 🔄 关闭聊天阶段 (#${r.index} · 开关回合)`,
        `- **关闭耗时汇总**：① 事件 ${fmtMs(cl.eventMs)} | ② 主页绘制 ${fmtMs(cl.paintMs)} | ③ 主页稳定 ${fmtMs(cl.settleMs)}${cl.capped ? " (达5s上限)" : ""}`,
        `- **回合合计与残留体检**：开+关绘制合计 **${fmtShort(rs.totalPaintMs)}** | 销毁 DOM ${rs.domCleared ?? "-"} 个（残余 ${cl.domNodes}） | 关后堆内存 ${cl.heapMB ?? "N/A"} MB（${rs.heapDeltaMB !== null && rs.heapDeltaMB !== undefined ? (rs.heapDeltaMB >= 0 ? "+" : "") + rs.heapDeltaMB + " MB" : "-"}） | 全站监听 ${rs.listenersOpen ?? "?"} → ${rs.listenersClose ?? "?"}（${rs.listenerDelta !== null && rs.listenerDelta !== undefined ? (rs.listenerDelta >= 0 ? "+" : "") + rs.listenerDelta : "-"}） | TLE 监听 ${rs.tleListenersOpen ?? "?"} → ${rs.tleListenersClose ?? "?"}（${rs.tleListenerDelta !== null && rs.tleListenerDelta !== undefined ? (rs.tleListenerDelta >= 0 ? "+" : "") + rs.tleListenerDelta : "-"}）`,
        `- **关闭触发起点**：${cd.triggerTarget || "未知元素"} | 时间 ${cl.time}`,
        `- **关闭阶段拆解**：A.清DOM/退场=${cd.preEmitMs !== null ? fmtShort(cd.preEmitMs) : "-"} | B.关闭监听排队=${cd.chatChangedListenersMs !== null ? fmtShort(cd.chatChangedListenersMs) : "-"} | C.主页绘制=${fmtShort(cd.paintDeltaMs)}（C1帧前排空 ${fmtShort(cd.c1QueueMs)} + C2首帧渲染 ${fmtShort(cd.c2FrameMs)}） | D.欢迎页稳定=${fmtShort(cd.settleDeltaMs)}`,
        `- **关闭期主线程卡顿 (LongTask >= 50ms)**：${cd.longTaskCount ?? 0} 次，累计 ${fmtShort(cd.longTaskTotalMs)}，最长单次 ${fmtShort(cd.maxLongTaskMs)}`
      );
      if ((cd.suspects || []).length) {
        lines.push(`- **关闭主要耗时定位**：${cd.suspects.join("；")}`);
      }
      appendEvidenceSummary(lines, cd, "关闭");
      if ((cd.listenerRuns || []).length) {
        lines.push("- **关闭期 CHAT_CHANGED 监听器归因 Top 10**：");
        for (const lr of cd.listenerRuns.slice(0, 10)) {
          const urlHint = lr.triggeredUrls?.length ? `，触发请求: ${lr.triggeredUrls.join(", ")}` : "";
          const srcHint = lr.sourcePath ? ` | 来源: ${lr.sourcePath}` : "";
          lines.push(
            `  - #${lr.index} [${lr.guess}]：总 ${fmtShort(lr.totalMs)}（同步 ${fmtShort(lr.syncMs)}${urlHint}）${srcHint} | 源码特征: \`${lr.snippet}\``
          );
        }
      }
      if ((cd.chatLoadedRuns || []).length) {
        lines.push("- **关闭期 chatLoaded 监听器归因 Top 6**：");
        for (const lr of cd.chatLoadedRuns.slice(0, 6)) {
          const srcHint = lr.sourcePath ? ` | 来源: ${lr.sourcePath}` : "";
          lines.push(
            `  - #${lr.index} [${lr.guess}] @+${fmtShort(lr.offsetMs)}：总 ${fmtShort(lr.totalMs)}（同步 ${fmtShort(lr.syncMs)}）${srcHint} | 源码特征: \`${lr.snippet}\``
          );
        }
      }
      if (cd.longTasks?.length) {
        lines.push("- **关闭期主线程卡顿块 (LongTask >= 50ms) 分阶段归属**：");
        for (const lt of cd.longTasks.slice(0, 6)) {
          lines.push(
            `  - [${lt.phase || "?"}] @ +${fmtShort(lt.offsetMs)}：卡顿 ${fmtShort(lt.durationMs)}${lt.attribution ? ` | 归属: ${lt.attribution}` : ""}`
          );
        }
      }
      if (cd.paintProbe) {
        appendPaintProbeMarkdown(lines, cd.paintProbe, "关闭期");
      }
      if (cd.timeline?.length) {
        appendTimelineMarkdown(lines, cd.timeline, "📜 关闭阶段完整时序 Trace");
      }
      if ((cd.networkList || []).length) {
        lines.push("- **关闭期 Top 网络请求**：");
        for (const n of cd.networkList.slice(0, 6)) {
          const flags = [];
          if (n.cacheHit) flags.push(n.cacheLabel || "命中内存直出");
          if (n.ownerGuess) flags.push(`发起方: ${n.ownerGuess}`);
          const flagStr = flags.length ? `，${flags.join("，")}` : "";
          lines.push(
            `  - [${n.method}] ${n.url}：总 ${fmtShort(n.totalMs)}（请求 ${fmtShort(n.fetchMs)}${n.parseMs >= 0.5 ? ` / 响应读取等待 ${fmtShort(n.parseMs)}` : ""}${n.sizeBytes > 0 ? ` / 体积 ${fmtBytes(n.sizeBytes)}` : ""}${flagStr}）`
          );
        }
      }
    }
  }

  function buildSingleRecordReport(rec) {
    const lines = [
      `# SillyTavern 单次聊天加载归因报告 (#${rec.index} · v${VERSION})`,
      `导出时间：${new Date().toLocaleString()}`,
      "",
    ];
    appendRecordDiagLines(lines, rec);
    return lines.join("\n");
  }

  function buildMarkdownReport() {
    const lines = [
      `# SillyTavern 聊天加载测速与监听器归因报告（全部 ${state.records.length} 条 · v${VERSION}）`,
      `导出时间：${new Date().toLocaleString()}`,
      "",
      "## 明细对比表",
      "| # | 备注 | TLE环境指纹 | 头像缓存 | 世界书缓存 | DOM虚拟化 | 聊天 | ① 开事件(ms) | ② 开绘制(ms) | ③ 开稳定(ms) | 关闭绘制(ms) | 开关合计(ms) | 总楼层 | 挂载 | DOM节点 | 堆内存(MB) | 时间 |",
      "| ---: | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
    ];
    for (const r of state.records) {
      const fp = r.diag?.tleEnv?.detected ? r.diag.tleEnv.fingerprint : "-";
      const closePaintStr = r.close ? r.close.paintMs.toFixed(1) : "-";
      const totalRtStr = r.close ? (r.paintMs + r.close.paintMs).toFixed(1) : "-";
      const typeNote =
        r.kind === "preset"
          ? `${r.note ? r.note + " / " : ""}预设加速:${r.diag?.presetDiag?.presetBoostActive ? "开" : "关"}`
          : r.note || "-";
      lines.push(
        `| #${r.index} | ${typeNote} | ${fp} | ${r.diag?.avatarCacheActive ? "开" : "关"} | ${r.diag?.wiCacheActive ? "开" : "关"} | ${r.diag?.vListActive ? "开" : "关"} | ${r.chatId} | ${r.eventMs.toFixed(1)} | ${r.paintMs.toFixed(1)} | ${r.settleMs.toFixed(1)}${r.capped ? "*" : ""} | ${closePaintStr} | ${totalRtStr} | ${r.totalMes} | ${r.renderedMes} | ${r.domNodes} | ${r.heapMB ?? "N/A"} | ${r.time} |`
      );
    }

    lines.push("", "## 各次测速内部进程与监听器归因");
    for (const r of state.records) {
      lines.push("");
      appendRecordDiagLines(lines, r);
    }
    return lines.join("\n");
  }

  function renderDiagHtml(rec) {
    const d = rec.diag;
    if (!d) return "";
    if (d.kind === "preset" && d.presetDiag) {
      const pd = d.presetDiag;
      const modeName =
        pd.sortableMode === "native"
          ? "原生 O(N²)"
          : pd.sortableMode === "external"
            ? "外部扩展"
            : "批量合批 O(N)";
      const pRuns = (d.allListenerRuns || []).slice().sort((a, b) => b.totalMs - a.totalMs);
      const pRunRows = pRuns.length
        ? pRuns
            .slice(0, 8)
            .map(
              (lr) => `<div class="lt-diag-item">
                <span>
                  <b>[${esc(lr.eventName)}#${lr.index}] ${esc(lr.guess)}</b>
                  <span style="opacity:.75;">（同步 ${fmtShort(lr.syncMs)}）</span>
                  ${lr.sourcePath ? `<span class="lt-src-path">📂 ${esc(lr.sourcePath)}</span>` : ""}
                  <span class="lt-code-snip">${esc(lr.snippet)}</span>
                </span>
                <span class="lt-mono lt-warn" style="flex:none;">${fmtShort(lr.totalMs)}</span>
              </div>`
            )
            .join("")
        : `<div style="opacity:.7;">未捕获到耗时预设事件监听</div>`;
      const ltRows = (d.longTasks || []).length
        ? d.longTasks
            .slice(0, 6)
            .map(
              (lt) => `<div class="lt-diag-item">
                <span>主线程冻结 @ +${fmtShort(lt.offsetMs)}${lt.attribution ? `<br><span style="opacity:.75;">归属: ${esc(lt.attribution)}</span>` : ""}</span>
                <span class="lt-mono lt-warn" style="flex:none;">卡顿 ${fmtShort(lt.durationMs)}</span>
              </div>`
            )
            .join("")
        : `<div style="opacity:.7;">未捕获到 ≥50ms 主线程长任务</div>`;
      return `
        <details class="lt-details">
          <summary>🔍 查看预设切换耗时与 Sortable 归因明细</summary>
          <div class="lt-diag-block">
            ${d.suspects?.length ? `<div style="padding:5px 7px;border-radius:6px;background:rgba(251,191,36,.12);border:1px solid rgba(251,191,36,.3);"><b>主要耗时定位：</b>${esc(d.suspects.join("；"))}</div>` : ""}
            <div class="lt-diag-item">
              <span>预设加速开关</span>
              <span class="lt-mono ${pd.presetBoostActive ? "lt-delta-good" : "lt-warn"}">${pd.presetBoostActive ? "已开启" : "未开启 (原生基线)"}</span>
            </div>
            <div class="lt-diag-item">
              <span>条目变化</span>
              <span class="lt-mono">${pd.prevPromptCount} → ${pd.nextPromptCount} 条 (启用 ${pd.enabledCount} · 重建 ${pd.listMutationCount}次)</span>
            </div>
            <div class="lt-diag-item">
              <span>Sortable 句柄耗时 (${esc(modeName)})</span>
              <span class="lt-mono ${pd.sortableMs >= 100 ? "lt-delta-bad" : "lt-c2"}">${pd.sortableCalls} 次 · ${fmtShort(pd.sortableMs)} (最长 ${fmtShort(pd.sortableMaxMs)})</span>
            </div>
            <div class="lt-diag-item">
              <span>事件完成 / 首次列表变动 / Token请求</span>
              <span class="lt-mono lt-c1">${pd.eventDoneMs !== null ? fmtShort(pd.eventDoneMs) : "-"} / ${pd.firstListMutMs !== null ? fmtShort(pd.firstListMutMs) : "-"} / ${pd.tokHits}/${pd.tokTotal}</span>
            </div>
            <div class="lt-diag-sub">预设事件监听器排行 Top ${Math.min(8, pRuns.length)}</div>
            ${pRunRows}
            <div class="lt-diag-sub">主线程卡顿块 (${d.longTaskCount} 次 · 累计 ${fmtShort(d.longTaskTotalMs)})</div>
            ${ltRows}
            ${renderTimelineHtml(d.timeline, "📜 展开预设切换毫秒级 Trace")}
          </div>
        </details>
      `;
    }
    const env = d.env || {};

    const listenerRows = (d.listenerRuns || []).length
      ? d.listenerRuns
          .slice(0, 8)
          .map((lr) => {
            const urlHint = lr.triggeredUrls?.length
              ? ` · 触发请求: ${lr.triggeredUrls.join(", ")}`
              : "";
            const srcBadge = lr.sourcePath
              ? `<span class="lt-src-path">📂 ${esc(lr.sourcePath)}</span>`
              : "";
            const evBadge = lr.extEvents?.length
              ? `<span class="lt-ext-evs">监听内容: ${esc(lr.extEvents.slice(0, 4).join("、"))}</span>`
              : "";
            const mutedNow = lr.shieldId ? isListenerShieldedById(lr.shieldId) : false;
            const shieldBtnHtml =
              lr.canShield && lr.shieldId
                ? `<button type="button" class="lt-btn lt-shield-toggle-btn" style="padding:1px 6px;font-size:12px;margin-top:3px;" data-shield-id="${esc(lr.shieldId)}" data-owner="${esc(lr.guess)}" data-fn="${esc(lr.fnName || "")}" data-src="${esc(lr.sourcePath || "")}" data-snip="${esc(lr.snippet || "")}">${mutedNow ? "↩ 已静默 · 点击恢复" : "🚫 仅静默此切聊监听"}</button>`
                : "";
            return `<div class="lt-diag-item">
              <span>
                <b>#${lr.index} ${esc(lr.guess)}</b>
                <span style="opacity:.75;">（同步 ${fmtShort(lr.syncMs)}${esc(urlHint)}）</span>
                ${srcBadge}${evBadge}
                <span class="lt-code-snip">${esc(lr.snippet)}</span>
                ${shieldBtnHtml}
              </span>
              <span class="lt-mono lt-warn" style="flex:none;">${fmtShort(lr.totalMs)}</span>
            </div>`;
          })
          .join("")
      : `<div style="opacity:.7;">未捕获到独立监听耗时明细</div>`;

    const netRows = d.networkList.length
      ? d.networkList
          .slice(0, 6)
          .map((n) => {
            const extra = [];
            if (n.cacheHit) extra.push(`⚡${n.cacheLabel || "命中内存直出"}`);
            if (n.ownerGuess) extra.push(`发起方: ${n.ownerGuess}`);
            if (!n.cacheHit && n.ttfbMs !== null) extra.push(`等后端 ${fmtShort(n.ttfbMs)}`);
            if (!n.cacheHit && n.downloadMs !== null && n.downloadMs >= 5) extra.push(`下载 ${fmtShort(n.downloadMs)}`);
            if (n.parseMs >= 0.5) extra.push(`响应读取等待 ${fmtShort(n.parseMs)}`);
            if (n.sizeBytes > 0) extra.push(fmtBytes(n.sizeBytes));
            return `<div class="lt-diag-item">
              <span>[${esc(n.method)}] ${esc(n.url)}${extra.length ? `<br><span style="opacity:.75;">${esc(extra.join(" · "))}</span>` : ""}</span>
              <span class="lt-mono lt-c1" style="flex:none;">${fmtShort(n.totalMs)}</span>
            </div>`;
          })
          .join("")
      : `<div style="opacity:.7;">未捕获到耗时网络请求</div>`;

    const ltRows = d.longTasks.length
      ? d.longTasks
          .slice(0, 6)
          .map(
            (lt) => `<div class="lt-diag-item">
              <span><b>[${esc(lt.phase || "?")}]</b> 主线程冻结 @ +${fmtShort(lt.offsetMs)}${lt.attribution ? `<br><span style="opacity:.75;">归属: ${esc(lt.attribution)}</span>` : ""}</span>
              <span class="lt-mono lt-warn" style="flex:none;">卡顿 ${fmtShort(lt.durationMs)}</span>
            </div>`
          )
          .join("")
      : `<div style="opacity:.7;">未捕获到 ≥50ms 主线程长任务（iOS Safari 不支持此 API）</div>`;

    const bombHtml = (d.perfBombs || []).length
      ? `<div style="padding:7px 9px;border-radius:8px;background:rgba(239,68,68,.12);border:1px solid rgba(239,68,68,.42);display:flex;flex-direction:column;gap:6px;">
           <div class="lt-crash-title">💣 检出脚本性能炸弹 (${d.perfBombs.length} 个) — 为什么你的酒馆会变卡？</div>
           ${d.perfBombs
             .map((b) => {
               const mutedNow = isListenerShieldedById(b.shieldId);
               const confLabel = b.attributionConfidence === "high" ? "高可信" : b.attributionConfidence === "medium" ? "中可信" : "低可信";
               const subNote = b.subScriptHint ? ` · 子模块:${esc(b.subScriptHint)}` : "";
               const btn = b.canShield
                 ? `<div style="margin-top:3px;"><button type="button" class="lt-btn lt-shield-toggle-btn" style="padding:2px 8px;font-size:12px;" data-shield-id="${esc(b.shieldId)}" data-owner="${esc(b.owner)}" data-fn="${esc(b.fnName)}" data-src="${esc(b.sourcePath)}" data-snip="${esc(b.snippet)}">${mutedNow ? "↩ 已静默此切聊监听（点击恢复）" : "🚫 仅静默此条切聊监听（保留同包其他脚本）"}</button></div>`
                 : (b.shieldBlockReason ? `<div style="margin-top:3px;opacity:.85;">⛔ 未提供自动静默：${esc(b.shieldBlockReason)}</div>` : "");
               return `<div style="font-size:12px;line-height:1.5;border-top:1px dashed rgba(239,68,68,.28);padding-top:5px;">
                 <div><b>#${b.index} ${esc(b.owner)}${subNote}</b> <span class="lt-dup-pill">${esc(confLabel)} · ${esc(b.tags.join(" · "))}</span></div>
                 <div>• <b>实测事实：</b>${esc((b.measuredFacts || []).join("；") || `同步 ${fmtShort(b.syncMs)} / 总 ${fmtShort(b.totalMs)}`)}</div>
                 ${b.sourceEvidence?.length ? `<div>• <b>源码证据：</b>${esc(b.sourceEvidence.join("；"))}</div>` : ""}
                 ${b.inferredRisks?.length ? `<div>• <b>静态推断：</b>${esc(b.inferredRisks.join("；"))}</div>` : ""}
                 <div style="opacity:.88;">• <b>说明：</b>${esc(b.userGuidance)}</div>
                 ${btn}
               </div>`;
             })
             .join("")}
         </div>`
      : "";

    const suspectHtml =
      bombHtml +
      (d.suspects.length
        ? `<div style="padding:5px 7px;border-radius:6px;background:rgba(251,191,36,.12);border:1px solid rgba(251,191,36,.3);">
             <b>主要耗时定位：</b>${esc(d.suspects.join("；"))}
           </div>`
        : "");

    const vInfo = d.vListActive
      ? `开(纳管${d.vStats?.managed ?? "?"}/挂载${d.vStats?.mountedMes ?? "?"}/离屏${d.vStats?.detached ?? "?"})`
      : d.vStats?.bypass ? "加速侠已避让 · " + esc(d.vStats.bypass) : "未运行";

    return `
      <details class="lt-details">
        <summary>🔍 查看内部进程与监听器归因明细</summary>
        <div class="lt-diag-block">
          ${suspectHtml}
          <div>触发起点：<b>${esc(d.triggerTarget)}</b></div>
          <div>头像缓存：<b>${d.avatarCacheActive ? "开" : "关"}</b> · 世界书缓存：<b>${d.wiCacheActive ? "开" : "关"}</b> · DOM虚拟化：<b>${esc(vInfo)}</b> · 正则盾：<b>${d.regexShieldActive ? `开(快筛${d.regexDelta?.prefilterSkips ?? 0}/缓存${d.regexDelta?.cacheHits ?? 0}/线性${d.regexDelta?.linearRuns ?? 0})` : "关"}</b> · 界面加速：<b>${d.uiBoostActive ? `开(拦图${d.uiBoostDelta?.deferredPersonaImgs ?? 0}/近聊${d.uiBoostDelta?.recentCacheHits ?? 0}/背景延${d.uiBoostDelta?.bgDeferredRuns ?? 0}/样去${d.uiBoostDelta?.dedupedStyleNodes ?? 0})` : "关"}</b></div>
          ${d.tleEnv?.detected ? `<div class="lt-diag-sub">🧩 TLE 实际运行环境快照</div>${renderTleSnapshotHtml(d.tleEnv, true)}` : ""}
          <div class="lt-diag-sub">四段耗时拆解</div>
          <div class="lt-diag-item">
            <span>A. 点击 → CHAT_CHANGED 开始（读盘/解析/插DOM）</span>
            <span class="lt-mono lt-c1">${d.preEmitMs !== null ? fmtShort(d.preEmitMs) : "-"}</span>
          </div>
          <div class="lt-diag-item">
            <span>B. CHAT_CHANGED 扩展监听执行期</span>
            <span class="lt-mono lt-warn">${d.chatChangedListenersMs !== null ? fmtShort(d.chatChangedListenersMs) : "-"}</span>
          </div>
          <div class="lt-diag-item">
            <span>C. 浏览器布局与首帧绘制 (①→②)</span>
            <span class="lt-mono lt-c2">${fmtShort(d.paintDeltaMs)}（C1 ${fmtShort(d.c1QueueMs)} + C2 ${fmtShort(d.c2FrameMs)}）</span>
          </div>
          <div class="lt-diag-item">
            <span>D. 异步渲染收尾 (②→③)</span>
            <span class="lt-mono lt-c3">${fmtShort(d.settleDeltaMs)}</span>
          </div>

          <div class="lt-diag-sub">CHAT_CHANGED 监听器逐个归因排行 Top ${Math.min(8, (d.listenerRuns || []).length)}</div>
          ${listenerRows}

          ${(d.chatLoadedRuns || []).length ? `<div class="lt-diag-sub">chatLoaded 监听器逐个归因 Top ${Math.min(8, d.chatLoadedRuns.length)}</div>${d.chatLoadedRuns.slice(0, 8).map((lr) => `<div class="lt-diag-item">
              <span>
                <b>#${lr.index} ${esc(lr.guess)}</b>
                <span style="opacity:.75;">（@+${fmtShort(lr.offsetMs)} · 同步 ${fmtShort(lr.syncMs)}）</span>
                ${lr.sourcePath ? `<span class="lt-src-path">📂 ${esc(lr.sourcePath)}</span>` : ""}
                <span class="lt-code-snip">${esc(lr.snippet)}</span>
              </span>
              <span class="lt-mono lt-c3" style="flex:none;">${fmtShort(lr.totalMs)}</span>
            </div>`).join("")}` : ""}

          <div class="lt-diag-sub">网络与后端请求 Top ${Math.min(6, d.networkList.length)}</div>
          ${netRows}

          ${d.internalAnalysis ? (() => {
            const ia = d.internalAnalysis;
            const cl = ia.chatLoad;
            const vp = ia.virtualizer;
            const br = ia.browserRender;
            const stageSummary = vp.active
              ? Object.entries(vp.stages || {})
                  .sort((a, b) => b[1].totalMs - a[1].totalMs)
                  .slice(0, 5)
                  .map(([k, v]) => `${k}(${v.calls}×/${fmtShort(v.totalMs)})`)
                  .join(" · ")
              : "";
            return `
              <div class="lt-diag-sub" style="color:#a7f3d0;">🔬 三路内部分析器（统一时间轴 ${ia.timeline?.unifiedEventCount ?? 0} 事件）</div>
              <div class="lt-diag-item">
                <span>A. 聊天加载（IDB / JSON / 消息DOM / 图片）</span>
                <span class="lt-mono lt-c1" style="flex:none;">IDB×${cl.indexedDB.calls}(排空${fmtShort(cl.indexedDB.maxPostCallbackTaskDrainMs ?? 0)}) / LF×${cl.localForage?.getItemCalls ?? 0} / DOM×${cl.messageDom.nativeOps} / 图×${cl.images.resourceCount}</span>
              </div>
              <div class="lt-diag-item">
                <span>B. Virtualizer Profiler${vp.active ? "" : "（需开深度归因）"}</span>
                <span class="lt-mono lt-c2" style="flex:none;">${
                  vp.active
                    ? `窗口×${vp.windowUpdates.appliedCount} / +${vp.domMountDetach.mountedMesCount}-${vp.domMountDetach.detachedMesCount} / 测高${fmtShort(vp.heightMeasure.measureTotalMs)} / 滚复${fmtShort(vp.scrollRestore.totalMs)}`
                    : "未激活"
                }</span>
              </div>
              ${stageSummary ? `<div style="font-size:12px;opacity:.82;">阶段：${esc(stageSummary)}</div>` : ""}
              <div class="lt-diag-item">
                <span>C. 浏览器渲染（Reflow / Style / 掉帧 / CPU）</span>
                <span class="lt-mono lt-warn" style="flex:none;">${br.forcedReflow.synchronousProbeStatus && br.forcedReflow.synchronousProbeStatus !== "enabled" ? "LoAF布局 " + fmtShort(br.forcedReflow.loafForcedStyleAndLayoutMs) : `Reflow×${br.forcedReflow.probeCalls}(${fmtShort(br.forcedReflow.probeTotalMs)})`} / 掉帧${br.paintComposite.estimatedDroppedFrames} / ${esc(br.cpuProfile?.status || "-")}</span>
              </div>
            `;
          })() : ""}
          ${renderPaintProbeHtml(d.paintProbe)}

          <div class="lt-diag-sub">主线程卡顿块 (${d.longTaskCount} 次 · 累计 ${fmtShort(d.longTaskTotalMs)})</div>
          ${ltRows}
          ${renderTimelineHtml(d.timeline, "📜 展开开启阶段毫秒级 Trace")}

          ${rec.close ? (() => {
            const cl = rec.close;
            const cd = cl.diag || {};
            const rs = cl.summary || {};
            const cListeners = (cd.listenerRuns || []).length
              ? cd.listenerRuns.slice(0, 6).map((lr) => `<div class="lt-diag-item">
                  <span>
                    <b>#${lr.index} ${esc(lr.guess)}</b>
                    <span style="opacity:.75;">（同步 ${fmtShort(lr.syncMs)}${lr.triggeredUrls?.length ? ` · 请求: ${esc(lr.triggeredUrls.join(", "))}` : ""}）</span>
                    ${lr.sourcePath ? `<span class="lt-src-path">📂 ${esc(lr.sourcePath)}</span>` : ""}
                    <span class="lt-code-snip">${esc(lr.snippet)}</span>
                  </span>
                  <span class="lt-mono lt-warn" style="flex:none;">${fmtShort(lr.totalMs)}</span>
                </div>`).join("")
              : `<div style="opacity:.7;">未捕获到关闭期监听耗时明细</div>`;
            const cNets = (cd.networkList || []).length
              ? cd.networkList.slice(0, 5).map((n) => `<div class="lt-diag-item">
                  <span>[${esc(n.method)}] ${esc(n.url)}${n.cacheHit ? " ⚡直出" : ""}</span>
                  <span class="lt-mono lt-c1" style="flex:none;">${fmtShort(n.totalMs)}</span>
                </div>`).join("")
              : `<div style="opacity:.7;">关闭期无耗时网络请求</div>`;
            const leakCls = (rs.listenerDelta || 0) > 0 || (rs.tleListenerDelta || 0) > 0 ? "lt-delta-bad" : "lt-delta-good";
            return `
              <div class="lt-diag-sub" style="margin-top:8px;color:#ddd6fe;">🔄 关闭聊天阶段归因（触发：${esc(cd.triggerTarget || "未知")}）</div>
              <div class="lt-diag-item">
                <span>关闭 A. 清DOM / 退场准备</span>
                <span class="lt-mono lt-c1">${cd.preEmitMs !== null ? fmtShort(cd.preEmitMs) : "-"}</span>
              </div>
              <div class="lt-diag-item">
                <span>关闭 B. CHAT_CHANGED 监听排队</span>
                <span class="lt-mono lt-warn">${cd.chatChangedListenersMs !== null ? fmtShort(cd.chatChangedListenersMs) : "-"}</span>
              </div>
              <div class="lt-diag-item">
                <span>关闭 C. 回到主页布局绘制 (①→②)</span>
                <span class="lt-mono lt-c2">${fmtShort(cd.paintDeltaMs)}</span>
              </div>
              <div class="lt-diag-item">
                <span>关闭 D. 欢迎页异步稳定 (②→③)</span>
                <span class="lt-mono lt-c3">${fmtShort(cd.settleDeltaMs)}</span>
              </div>
              <div class="lt-diag-item">
                <span>关闭后残留体检（全站监听 / TLE监听 / 堆内存）</span>
                <span class="lt-mono ${leakCls}" style="flex:none;">${rs.listenersOpen ?? "?"}→${rs.listenersClose ?? "?"} / TLE ${rs.tleListenersOpen ?? "?"}→${rs.tleListenersClose ?? "?"}${rs.heapDeltaMB !== null && rs.heapDeltaMB !== undefined ? ` / ${rs.heapDeltaMB >= 0 ? "+" : ""}${rs.heapDeltaMB}MB` : ""}</span>
              </div>
              <div class="lt-diag-sub">关闭期监听器归因 Top ${Math.min(6, (cd.listenerRuns || []).length)}</div>
              ${cListeners}
              <div class="lt-diag-sub">关闭期网络请求 Top ${Math.min(5, (cd.networkList || []).length)}</div>
              ${cNets}
              ${renderTimelineHtml(cd.timeline, "📜 展开关闭阶段毫秒级 Trace")}
            `;
          })() : ""}

          <div class="lt-diag-sub">设备与聊天体量体检</div>
          <div style="opacity:.85;">
            设备：${esc(env.platform)} / ${esc(env.browser)}${env.cores ? ` / ${env.cores}核` : ""}${env.ramGB ? ` / ${env.ramGB}GB内存` : ""}<br>
            文本量：约 ${(env.totalChars / 10000).toFixed(2)} 万字 · 划卡(Swipes) ${env.totalSwipes} 条 · 最长单楼 ${env.maxMesChars} 字<br>
            插件规模：CHAT_CHANGED 监听 ${env.chatChangedListeners ?? "?"} 个 · 扩展配置 ${env.extSettingsCount ?? "?"} 项 · 启用正则 ${env.enabledRegexCount ?? "?"} 条
          </div>
        </div>
      </details>
    `;
  }

  /* ══════════════════════════════════════════════════════════════════
     § 两次测速差异对比 (A vs B Diff) 与 全局事件监听归因体检
  ══════════════════════════════════════════════════════════════════ */

  function computeRecordDiff(recA, recB) {
    if (!recA || !recB) return null;
    const dA = recA.diag || {};
    const dB = recB.diag || {};

    const paintDelta = recB.paintMs - recA.paintMs;
    const paintPct = recA.paintMs > 0 ? (paintDelta / recA.paintMs) * 100 : 0;
    const preDelta =
      dA.preEmitMs !== null && dB.preEmitMs !== null ? dB.preEmitMs - dA.preEmitMs : null;
    const listenDelta =
      dA.chatChangedListenersMs !== null && dB.chatChangedListenersMs !== null
        ? dB.chatChangedListenersMs - dA.chatChangedListenersMs
        : null;
    const drawDelta = (dB.paintDeltaMs || 0) - (dA.paintDeltaMs || 0);
    const c1Delta =
      dA.c1QueueMs !== undefined && dB.c1QueueMs !== undefined ? dB.c1QueueMs - dA.c1QueueMs : null;
    const c2Delta =
      dA.c2FrameMs !== undefined && dB.c2FrameMs !== undefined ? dB.c2FrameMs - dA.c2FrameMs : null;
    const settleDelta = (dB.settleDeltaMs || 0) - (dA.settleDeltaMs || 0);
    const memDelta =
      recA.heapMB !== null && recB.heapMB !== null
        ? Number((recB.heapMB - recA.heapMB).toFixed(1))
        : null;
    const ccCountA = dA.env?.chatChangedListeners ?? (dA.chatChangedSnapshot?.length || 0);
    const ccCountB = dB.env?.chatChangedListeners ?? (dB.chatChangedSnapshot?.length || 0);
    const allCountA = dA.totalAllListeners ?? null;
    const allCountB = dB.totalAllListeners ?? null;

    // 1. 多重集合对比 CHAT_CHANGED 监听器新增/减少
    const groupSnap = (snap) => {
      const m = new Map();
      for (const item of snap || []) {
        const key = item.sigKey || `${item.fnName}::${String(item.snippet || "").slice(0, 90)}`;
        if (!m.has(key)) {
          m.set(key, { count: 0, sample: item });
        }
        m.get(key).count += 1;
      }
      return m;
    };

    const mapA = groupSnap(dA.chatChangedSnapshot);
    const mapB = groupSnap(dB.chatChangedSnapshot);
    const allKeys = new Set([...mapA.keys(), ...mapB.keys()]);

    const addedListeners = [];
    const removedListeners = [];
    for (const k of allKeys) {
      const a = mapA.get(k);
      const b = mapB.get(k);
      const cA = a ? a.count : 0;
      const cB = b ? b.count : 0;
      if (cB > cA) {
        addedListeners.push({ delta: cB - cA, countA: cA, countB: cB, item: b.sample });
      } else if (cA > cB) {
        removedListeners.push({ delta: cA - cB, countA: cA, countB: cB, item: a.sample });
      }
    }
    addedListeners.sort((x, y) => y.delta - x.delta);
    removedListeners.sort((x, y) => y.delta - x.delta);

    // 2. 全站各事件订阅数变化
    const evA = dA.allEventCounts || {};
    const evB = dB.allEventCounts || {};
    const evNames = new Set([...Object.keys(evA), ...Object.keys(evB)]);
    const eventCountChanges = [];
    for (const ev of evNames) {
      const cA = evA[ev] || 0;
      const cB = evB[ev] || 0;
      if (cA !== cB) {
        eventCountChanges.push({ name: ev, countA: cA, countB: cB, delta: cB - cA });
      }
    }
    eventCountChanges.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));

    // 3. 监听器执行耗时变化 Top 6
    const runMapA = new Map();
    const runMapB = new Map();
    for (const lr of dA.listenerRuns || []) {
      const k = lr.sigKey || lr.guess;
      if (!runMapA.has(k) || lr.totalMs > runMapA.get(k).totalMs) runMapA.set(k, lr);
    }
    for (const lr of dB.listenerRuns || []) {
      const k = lr.sigKey || lr.guess;
      if (!runMapB.has(k) || lr.totalMs > runMapB.get(k).totalMs) runMapB.set(k, lr);
    }
    const runKeys = new Set([...runMapA.keys(), ...runMapB.keys()]);
    const timingChanges = [];
    for (const k of runKeys) {
      const a = runMapA.get(k);
      const b = runMapB.get(k);
      const msA = a ? a.totalMs : 0;
      const msB = b ? b.totalMs : 0;
      const delta = msB - msA;
      if (Math.abs(delta) >= 5) {
        timingChanges.push({
          item: b || a,
          msA,
          msB,
          delta,
        });
      }
    }
    timingChanges.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));

    const tleDiff = compareTleEnvs(dA.tleEnv, dB.tleEnv);

    const closePaintDelta =
      recA.close && recB.close ? recB.close.paintMs - recA.close.paintMs : null;
    const roundtripTotalDelta =
      recA.close && recB.close
        ? (recB.paintMs + recB.close.paintMs) - (recA.paintMs + recA.close.paintMs)
        : null;

    return {
      recA,
      recB,
      tleDiff,
      closePaintDelta,
      roundtripTotalDelta,
      paintDelta,
      paintPct,
      preDelta,
      listenDelta,
      drawDelta,
      c1Delta,
      c2Delta,
      settleDelta,
      memDelta,
      ccCountA,
      ccCountB,
      ccDelta: ccCountB - ccCountA,
      allCountA,
      allCountB,
      addedListeners,
      removedListeners,
      eventCountChanges,
      timingChanges: timingChanges.slice(0, 6),
    };
  }

  function fmtSignedMs(ms) {
    if (ms === null || ms === undefined || !Number.isFinite(ms)) return "-";
    const sign = ms > 0 ? "+" : "";
    return `${sign}${fmtShort(ms)}`;
  }

  function buildDiffMarkdown(diff) {
    if (!diff) return "";
    const { recA, recB } = diff;
    const lines = [
      `# SillyTavern 两次测速差异对比报告 (#${recA.index} vs #${recB.index} · v${VERSION})`,
      `导出时间：${new Date().toLocaleString()}`,
      "",
      "## TLE 运行环境一致性判定",
      `- ${diff.tleDiff?.verdict || "未包含 TLE 快照"}`,
      ...(diff.tleDiff?.changes?.length
        ? diff.tleDiff.changes.map((c) => `- **${c.field}**：${c.a} → ${c.b}`)
        : []),
      "",
      "## 核心指标对比",
      "| 指标 | 基准 #" + recA.index + " | 对比 #" + recB.index + " | 变化 |",
      "| --- | ---: | ---: | ---: |",
      `| ② 画面绘制总耗时 | ${fmtShort(recA.paintMs)} | ${fmtShort(recB.paintMs)} | ${fmtSignedMs(diff.paintDelta)} (${diff.paintPct >= 0 ? "+" : ""}${diff.paintPct.toFixed(1)}%) |`,
      ...(diff.closePaintDelta !== null ? [
        `| 🔄 关闭聊天绘制耗时 | ${fmtShort(recA.close.paintMs)} | ${fmtShort(recB.close.paintMs)} | ${fmtSignedMs(diff.closePaintDelta)} |`,
        `| 🔄 开关回合总耗时 | ${fmtShort(recA.paintMs + recA.close.paintMs)} | ${fmtShort(recB.paintMs + recB.close.paintMs)} | ${fmtSignedMs(diff.roundtripTotalDelta)} |`,
      ] : []),
      `| A. 读盘/解析/插DOM | ${fmtShort(recA.diag?.preEmitMs)} | ${fmtShort(recB.diag?.preEmitMs)} | ${fmtSignedMs(diff.preDelta)} |`,
      `| B. CHAT_CHANGED 监听排队 | ${fmtShort(recA.diag?.chatChangedListenersMs)} | ${fmtShort(recB.diag?.chatChangedListenersMs)} | ${fmtSignedMs(diff.listenDelta)} |`,
      `| C. 浏览器布局绘制 | ${fmtShort(recA.diag?.paintDeltaMs)} | ${fmtShort(recB.diag?.paintDeltaMs)} | ${fmtSignedMs(diff.drawDelta)} |`,
      ...(diff.c1Delta !== null ? [
        `|   ├─ C1. 帧前异步排空 | ${fmtShort(recA.diag?.c1QueueMs)} | ${fmtShort(recB.diag?.c1QueueMs)} | ${fmtSignedMs(diff.c1Delta)} |`,
        `|   └─ C2. 真实首帧渲染 | ${fmtShort(recA.diag?.c2FrameMs)} | ${fmtShort(recB.diag?.c2FrameMs)} | ${fmtSignedMs(diff.c2Delta)} |`,
      ] : []),
      ...(recA.diag?.paintProbe && recB.diag?.paintProbe ? [
        `| 🎨 切换期样式变动/外部DOM | 样式×${recA.diag.paintProbe.styleOpsCount} / +${recA.diag.paintProbe.extDomAddedTotal} | 样式×${recB.diag.paintProbe.styleOpsCount} / +${recB.diag.paintProbe.extDomAddedTotal} | 样式 ${recB.diag.paintProbe.styleOpsCount - recA.diag.paintProbe.styleOpsCount >= 0 ? "+" : ""}${recB.diag.paintProbe.styleOpsCount - recA.diag.paintProbe.styleOpsCount} / DOM ${recB.diag.paintProbe.extDomAddedTotal - recA.diag.paintProbe.extDomAddedTotal >= 0 ? "+" : ""}${recB.diag.paintProbe.extDomAddedTotal - recA.diag.paintProbe.extDomAddedTotal} |`,
        `| 🧱 TLE 静态样式 / 节点体量 | ${recA.diag.paintProbe.footprint?.tleStyleCount ?? 0}表(${fmtBytes(recA.diag.paintProbe.footprint?.tleCssBytes || 0)}) / ${recA.diag.paintProbe.footprint?.tleDomNodes ?? 0}节点 | ${recB.diag.paintProbe.footprint?.tleStyleCount ?? 0}表(${fmtBytes(recB.diag.paintProbe.footprint?.tleCssBytes || 0)}) / ${recB.diag.paintProbe.footprint?.tleDomNodes ?? 0}节点 | ${(recB.diag.paintProbe.footprint?.tleDomNodes ?? 0) - (recA.diag.paintProbe.footprint?.tleDomNodes ?? 0) >= 0 ? "+" : ""}${(recB.diag.paintProbe.footprint?.tleDomNodes ?? 0) - (recA.diag.paintProbe.footprint?.tleDomNodes ?? 0)} 节点 |`,
      ] : []),
      `| CHAT_CHANGED 监听数 | ${diff.ccCountA} | ${diff.ccCountB} | ${diff.ccDelta >= 0 ? "+" : ""}${diff.ccDelta} |`,
      `| 全站事件监听总数 | ${diff.allCountA ?? "-"} | ${diff.allCountB ?? "-"} | ${diff.allCountA !== null && diff.allCountB !== null ? (diff.allCountB - diff.allCountA >= 0 ? "+" : "") + (diff.allCountB - diff.allCountA) : "-"} |`,
      ...(recA.diag?.presetDiag && recB.diag?.presetDiag ? [
        `| 🎛️ 预设加速状态 | ${recA.diag.presetDiag.presetBoostActive ? "开" : "关"} (${recA.diag.presetDiag.sortableMode}) | ${recB.diag.presetDiag.presetBoostActive ? "开" : "关"} (${recB.diag.presetDiag.sortableMode}) | - |`,
        `| 🎛️ Sortable 句柄耗时 | ${fmtShort(recA.diag.presetDiag.sortableMs)} (${recA.diag.presetDiag.sortableCalls}次) | ${fmtShort(recB.diag.presetDiag.sortableMs)} (${recB.diag.presetDiag.sortableCalls}次) | ${fmtSignedMs((recB.diag.presetDiag.sortableMs || 0) - (recA.diag.presetDiag.sortableMs || 0))} |`,
        `| 🔥 切换期卡顿累计 | ${fmtShort(recA.diag.longTaskTotalMs)} | ${fmtShort(recB.diag.longTaskTotalMs)} | ${fmtSignedMs((recB.diag.longTaskTotalMs || 0) - (recA.diag.longTaskTotalMs || 0))} |`,
      ] : []),
      `| JS 堆内存 (MB) | ${recA.heapMB ?? "N/A"} | ${recB.heapMB ?? "N/A"} | ${diff.memDelta !== null ? (diff.memDelta >= 0 ? "+" : "") + diff.memDelta + " MB" : "-"} |`,
    ];

    if (diff.addedListeners.length) {
      lines.push("", `## 相比 #${recA.index} 新增的 CHAT_CHANGED 监听器`);
      for (const x of diff.addedListeners) {
        const it = x.item;
        const evStr = it.extEvents?.length ? ` | 该扩展监听: ${it.extEvents.slice(0, 6).join("、")}` : "";
        lines.push(
          `- **+${x.delta} 个**（${x.countA} → ${x.countB}）| 归属：**${formatOwnerLabel(it)}**${evStr} | 源码: \`${it.snippet}\``
        );
      }
    }

    if (diff.removedListeners.length) {
      lines.push("", `## 相比 #${recA.index} 减少的 CHAT_CHANGED 监听器`);
      for (const x of diff.removedListeners) {
        const it = x.item;
        lines.push(
          `- **-${x.delta} 个**（${x.countA} → ${x.countB}）| 归属：**${formatOwnerLabel(it)}** | 源码: \`${it.snippet}\``
        );
      }
    }

    if (diff.eventCountChanges.length) {
      lines.push("", "## 全站事件订阅数变化");
      for (const ev of diff.eventCountChanges.slice(0, 12)) {
        lines.push(`- ${describeEventName(ev.name)}：${ev.countA} → ${ev.countB} (${ev.delta >= 0 ? "+" : ""}${ev.delta})`);
      }
    }

    if (diff.timingChanges.length) {
      lines.push("", "## 耗时变化最大的监听器 Top 6");
      for (const tc of diff.timingChanges) {
        lines.push(
          `- **${formatOwnerLabel(tc.item)}**：${fmtShort(tc.msA)} → ${fmtShort(tc.msB)} (**${fmtSignedMs(tc.delta)}**)`
        );
      }
    }

    return lines.join("\n");
  }

  function renderDiffBox(diffEl) {
    if (!diffEl) return;
    if (state.records.length < 2) {
      diffEl.style.display = "none";
      return;
    }

    diffEl.style.display = "flex";
    const ids = state.records.map((r) => r.id);
    if (!ids.includes(state.diffIdA)) state.diffIdA = state.records[0].id;
    if (!ids.includes(state.diffIdB) || state.diffIdB === state.diffIdA) {
      state.diffIdB = state.records[state.records.length - 1].id;
    }

    const recA = state.records.find((r) => r.id === state.diffIdA) || state.records[0];
    const recB =
      state.records.find((r) => r.id === state.diffIdB) ||
      state.records[state.records.length - 1];
    const diff = computeRecordDiff(recA, recB);

    const makeOpts = (selectedId) =>
      state.records
        .map(
          (r) =>
            `<option value="${esc(r.id)}" ${r.id === selectedId ? "selected" : ""}>#${r.index} (${fmtShort(r.paintMs)}${r.note ? " · " + esc(r.note) : ""})</option>`
        )
        .join("");

    const paintCls = diff.paintDelta <= 0 ? "lt-delta-good" : "lt-delta-bad";
    const ccCls = diff.ccDelta > 0 ? "lt-delta-bad" : diff.ccDelta < 0 ? "lt-delta-good" : "";
    const memCls =
      diff.memDelta !== null && diff.memDelta > 10
        ? "lt-delta-bad"
        : diff.memDelta !== null && diff.memDelta < -10
          ? "lt-delta-good"
          : "";

    const addedHtml = diff.addedListeners.length
      ? diff.addedListeners
          .map((x) => {
            const it = x.item;
            const evHint = it.extEvents?.length
              ? `<span class="lt-ext-evs">该扩展同时监听: ${esc(it.extEvents.slice(0, 5).join("、"))}</span>`
              : "";
            return `<div class="lt-diag-item">
              <span>
                <b class="lt-delta-bad">+${x.delta} 个</b> <b>${esc(formatOwnerLabel(it))}</b>
                <span style="opacity:.75;">（${x.countA}→${x.countB}）</span>
                ${evHint}
                <span class="lt-code-snip">${esc(it.snippet)}</span>
              </span>
            </div>`;
          })
          .join("")
      : `<div style="opacity:.72;">两次之间无新增 CHAT_CHANGED 监听器</div>`;

    const removedHtml = diff.removedListeners.length
      ? diff.removedListeners
          .map(
            (x) => `<div class="lt-diag-item">
              <span><b class="lt-delta-good">-${x.delta} 个</b> <b>${esc(formatOwnerLabel(x.item))}</b>（${x.countA}→${x.countB}）</span>
            </div>`
          )
          .join("")
      : "";

    const evChangeHtml = diff.eventCountChanges.length
      ? diff.eventCountChanges
          .slice(0, 8)
          .map(
            (ev) => `<div class="lt-diag-item">
              <span>${esc(describeEventName(ev.name))}</span>
              <span class="lt-mono ${ev.delta > 0 ? "lt-delta-bad" : "lt-delta-good"}" style="flex:none;">${ev.countA}→${ev.countB} (${ev.delta >= 0 ? "+" : ""}${ev.delta})</span>
            </div>`
          )
          .join("")
      : `<div style="opacity:.72;">全站各事件监听数量无变化</div>`;

    const timingHtml = diff.timingChanges.length
      ? diff.timingChanges
          .map(
            (tc) => `<div class="lt-diag-item">
              <span><b>${esc(formatOwnerLabel(tc.item))}</b></span>
              <span class="lt-mono ${tc.delta > 0 ? "lt-delta-bad" : "lt-delta-good"}" style="flex:none;">${fmtShort(tc.msA)}→${fmtShort(tc.msB)} (${fmtSignedMs(tc.delta)})</span>
            </div>`
          )
          .join("")
      : `<div style="opacity:.72;">各监听器耗时基本一致</div>`;

    diffEl.innerHTML = `
      <div class="lt-row">
        <span class="lt-section-label">⚖️ 两次测速差异对比</span>
        <button type="button" class="lt-btn lt-diff-copy" style="padding:2px 8px;font-size:12px;">复制对比报告</button>
      </div>
      <div class="lt-row">
        <select class="lt-diff-a" style="flex:1;min-width:110px;">${makeOpts(recA.id)}</select>
        <span style="opacity:.75;font-weight:700;">VS</span>
        <select class="lt-diff-b" style="flex:1;min-width:110px;">${makeOpts(recB.id)}</select>
      </div>
      ${diff.tleDiff && diff.tleDiff.status !== "none" ? `<div class="lt-tle-verdict ${diff.tleDiff.same ? "same" : "diff"}">
        <div><b>${esc(diff.tleDiff.verdict)}</b></div>
        ${diff.tleDiff.changes.length ? diff.tleDiff.changes.map((c) => `<div style="margin-top:2px;">• <b>${esc(c.field)}</b>：${esc(c.a)} → ${esc(c.b)}</div>`).join("") : ""}
      </div>` : ""}
      <div class="lt-summary-row">
        <div class="lt-summary-head">
          <span>绘制总耗时：${fmtShort(recA.paintMs)} → ${fmtShort(recB.paintMs)}</span>
          <span class="${paintCls}">${fmtSignedMs(diff.paintDelta)} (${diff.paintPct >= 0 ? "+" : ""}${diff.paintPct.toFixed(1)}%)</span>
        </div>
        <div>
          A.读盘插DOM <span class="lt-mono">${fmtSignedMs(diff.preDelta)}</span> ·
          B.监听排队 <span class="lt-mono ${diff.listenDelta > 50 ? "lt-delta-bad" : diff.listenDelta < -50 ? "lt-delta-good" : ""}">${fmtSignedMs(diff.listenDelta)}</span> ·
          C.布局绘制 <span class="lt-mono">${fmtSignedMs(diff.drawDelta)}</span>
        </div>
        ${diff.c1Delta !== null ? `<div>
          🎨 C1帧前排空 <span class="lt-mono ${diff.c1Delta > 50 ? "lt-delta-bad" : diff.c1Delta < -50 ? "lt-delta-good" : ""}">${fmtSignedMs(diff.c1Delta)}</span> ·
          C2首帧渲染 <span class="lt-mono ${diff.c2Delta > 50 ? "lt-delta-bad" : diff.c2Delta < -50 ? "lt-delta-good" : ""}">${fmtSignedMs(diff.c2Delta)}</span>
        </div>` : ""}
        <div>
          CHAT_CHANGED监听：<b class="${ccCls}">${diff.ccCountA} → ${diff.ccCountB} (${diff.ccDelta >= 0 ? "+" : ""}${diff.ccDelta})</b>
          ${diff.memDelta !== null ? ` · 堆内存 <b class="${memCls}">${diff.memDelta >= 0 ? "+" : ""}${diff.memDelta}MB</b>` : ""}
        </div>
        ${diff.closePaintDelta !== null ? `<div>
          🔄 关闭耗时：<span class="lt-mono">${fmtShort(recA.close.paintMs)}→${fmtShort(recB.close.paintMs)} (<span class="${diff.closePaintDelta <= 0 ? "lt-delta-good" : "lt-delta-bad"}">${fmtSignedMs(diff.closePaintDelta)}</span>)</span> ·
          回合合计 <span class="lt-mono ${diff.roundtripTotalDelta <= 0 ? "lt-delta-good" : "lt-delta-bad"}">${fmtSignedMs(diff.roundtripTotalDelta)}</span>
        </div>` : ""}
        ${recA.diag?.presetDiag && recB.diag?.presetDiag ? (() => {
          const sA = recA.diag.presetDiag.sortableMs || 0;
          const sB = recB.diag.presetDiag.sortableMs || 0;
          const sD = sB - sA;
          const lA = recA.diag.longTaskTotalMs || 0;
          const lB = recB.diag.longTaskTotalMs || 0;
          const lD = lB - lA;
          return `<div>
            🎛️ Sortable：<span class="lt-mono">${fmtShort(sA)}→${fmtShort(sB)} (<span class="${sD <= 0 ? "lt-delta-good" : "lt-delta-bad"}">${fmtSignedMs(sD)}</span>)</span> ·
            卡顿 <span class="lt-mono">${fmtShort(lA)}→${fmtShort(lB)} (<span class="${lD <= 0 ? "lt-delta-good" : "lt-delta-bad"}">${fmtSignedMs(lD)}</span>)</span>
          </div>`;
        })() : ""}
      </div>
      <details class="lt-details" ${diff.addedListeners.length > 0 || Math.abs(diff.paintDelta) >= 200 ? "open" : ""}>
        <summary>🔎 展开差异详情（新增监听 / 事件变动 / 变慢项）</summary>
        <div class="lt-diag-block">
          <div class="lt-diag-sub">CHAT_CHANGED 监听器增减归因</div>
          ${addedHtml}
          ${removedHtml}
          <div class="lt-diag-sub">全站事件订阅数变化</div>
          ${evChangeHtml}
          <div class="lt-diag-sub">耗时变化最大的监听器 Top 6</div>
          ${timingHtml}
        </div>
      </details>
    `;

    diffEl.querySelector(".lt-diff-a")?.addEventListener("change", (e) => {
      state.diffIdA = e.currentTarget.value;
      renderDiffBox(diffEl);
    });
    diffEl.querySelector(".lt-diff-b")?.addEventListener("change", (e) => {
      state.diffIdB = e.currentTarget.value;
      renderDiffBox(diffEl);
    });
    diffEl.querySelector(".lt-diff-copy")?.addEventListener("click", (e) => {
      const btn = e.currentTarget;
      const md = buildDiffMarkdown(diff);
      copyTextSafe(md).then(() => {
        const old = btn.textContent;
        btn.textContent = "已复制 ✔";
        WIN.setTimeout(() => {
          if (btn.isConnected) btn.textContent = old;
        }, 1400);
      });
    });
  }

  async function runGlobalListenerAudit() {
    if (state.auditScanning) return;
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    if (!es) {
      setStatus("未检测到 SillyTavern 上下文，无法执行全局监听体检", "err");
      return;
    }

    state.auditScanning = true;
    renderAuditBox();

    try {
      await ensureScriptSourcesLoaded();
      const eventsObj = es.events || es._events || {};
      const allEntries = [];
      const uniqueFns = [];
      const seenFn = new Set();

      for (const [evName, bucket] of Object.entries(eventsObj)) {
        if (!Array.isArray(bucket)) continue;
        for (let i = 0; i < bucket.length; i++) {
          const rawFn = bucket[i];
          if (typeof rawFn !== "function" || isOwnScriptListener(rawFn)) continue;
          const realFn = getUnwrappedListener(rawFn);
          if (!seenFn.has(realFn)) {
            seenFn.add(realFn);
            uniqueFns.push(realFn);
          }
          allEntries.push({ evName, realFn, slot: i + 1 });
        }
      }

      const resolved = await resolveFunctionsDeep(uniqueFns);

      // 按所属扩展聚合
      const groupMap = new Map();
      for (const row of allEntries) {
        const hit = resolved.get(row.realFn) || resolveFunctionSourceSync(row.realFn);
        const meta = identifyListenerFunction(row.realFn, row.slot - 1);
        const owner = hit?.extLabel || meta.extLabel || meta.guess || "未识别来源";
        const sourcePath = hit?.sourcePath || meta.sourcePath || "";

        if (!groupMap.has(owner)) {
          groupMap.set(owner, {
            owner,
            total: 0,
            paths: new Set(),
            eventCounts: new Map(), // evName -> count
            dupSignatures: new Map(), // evName::sigKey -> count
            items: [],
          });
        }
        const g = groupMap.get(owner);
        g.total += 1;
        if (sourcePath) g.paths.add(sourcePath.split(":")[0]);
        g.eventCounts.set(row.evName, (g.eventCounts.get(row.evName) || 0) + 1);
        const dupKey = `${row.evName}::${meta.sigKey}`;
        g.dupSignatures.set(dupKey, (g.dupSignatures.get(dupKey) || 0) + 1);
        g.items.push({
          evName: row.evName,
          evDesc: describeEventShort(row.evName),
          fnName: meta.fnName,
          sourcePath,
          snippet: meta.snippet,
          sigKey: meta.sigKey,
        });
      }

      const groups = Array.from(groupMap.values())
        .map((g) => {
          let maxDup = 1;
          for (const c of g.dupSignatures.values()) {
            if (c > maxDup) maxDup = c;
          }
          const eventsSorted = Array.from(g.eventCounts.entries())
            .sort((a, b) => b[1] - a[1])
            .map(([ev, cnt]) => ({ ev, desc: describeEventShort(ev), count: cnt }));
          return {
            owner: g.owner,
            total: g.total,
            paths: Array.from(g.paths),
            eventsSorted,
            maxDup,
            items: g.items,
          };
        })
        .sort((a, b) => b.total - a.total);

      state.auditResult = {
        scannedAt: nowTimeStr(),
        scriptFileCount: state.scriptSourceCache.size,
        totalListeners: allEntries.length,
        eventTypeCount: Object.keys(eventsObj).filter((k) => Array.isArray(eventsObj[k]) && eventsObj[k].length > 0).length,
        groups,
      };
    } catch (err) {
      log("全局监听体检失败", err);
    } finally {
      state.auditScanning = false;
      renderAuditBox();
    }
  }

  function filterAuditGroups(groups, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return groups;
    const out = [];
    for (const g of groups) {
      const ownerMatch =
        g.owner.toLowerCase().includes(q) ||
        g.paths.some((p) => p.toLowerCase().includes(q)) ||
        g.eventsSorted.some(
          (e) => e.ev.toLowerCase().includes(q) || e.desc.toLowerCase().includes(q)
        );
      const matchedItems = g.items.filter(
        (it) =>
          it.snippet.toLowerCase().includes(q) ||
          it.fnName.toLowerCase().includes(q) ||
          it.sourcePath.toLowerCase().includes(q) ||
          it.evName.toLowerCase().includes(q) ||
          it.evDesc.toLowerCase().includes(q)
      );
      if (ownerMatch || matchedItems.length > 0) {
        out.push({
          ...g,
          items: matchedItems.length > 0 ? matchedItems : g.items,
          matchedCount: matchedItems.length,
        });
      }
    }
    return out;
  }

  function buildAuditMarkdown() {
    const res = state.auditResult;
    if (!res) return "";
    const filtered = filterAuditGroups(res.groups, state.auditSearch);
    const lines = [
      `# SillyTavern 全局事件监听归因体检报告 (v${VERSION})`,
      `扫描时间：${res.scannedAt} | 已索引源码文件：${res.scriptFileCount} 个 | 活跃事件类型：${res.eventTypeCount} 种 | 总监听器：${res.totalListeners} 个${state.auditSearch ? ` | 筛选词：${state.auditSearch}` : ""}`,
      "",
    ];
    for (const g of filtered) {
      const dupTag = g.maxDup >= 2 ? ` ⚠️存在重复注册(最高×${g.maxDup})` : "";
      const evSummary = g.eventsSorted
        .map((e) => `${e.desc}(${e.ev})×${e.count}`)
        .join("、");
      lines.push(
        `### ${g.owner}（共 ${g.total} 个监听${dupTag}）`,
        `- **源码文件**：${g.paths.length ? g.paths.join("、") : "动态/匿名脚本"}`,
        `- **监听内容**：${evSummary}`
      );
      for (const it of g.items.slice(0, 8)) {
        lines.push(
          `  - [${it.evDesc} / ${it.evName}] ${it.sourcePath || it.fnName} | \`${it.snippet}\``
        );
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  function renderAuditBox() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "tle")) return;
    const root = panel?.__tiRoot;
    if (!root) return;

    const statusEl = root.querySelector(".lt-audit-status");
    const listEl = root.querySelector(".lt-audit-list");
    const scanBtn = root.querySelector(".lt-audit-scan");
    if (!statusEl || !listEl) return;

    if (scanBtn) {
      scanBtn.disabled = state.auditScanning;
      scanBtn.textContent = state.auditScanning ? "扫描源码中…" : "扫描全站监听";
    }

    if (state.auditScanning) {
      statusEl.textContent = "正在读取浏览器缓存中的扩展源码并匹配每个监听器的归属与事件…";
      return;
    }

    const res = state.auditResult;
    if (!res) {
      statusEl.textContent = "点击「扫描全站监听」可查出所有扩展分别在监听哪些事件，并可直接搜索 getChatSnapshot 等源码关键字定位扩展文件。";
      listEl.innerHTML = "";
      return;
    }

    const filtered = filterAuditGroups(res.groups, state.auditSearch);
    statusEl.textContent = `已扫描 ${res.scriptFileCount} 个脚本文件 · 共 ${res.totalListeners} 个监听器（${res.eventTypeCount} 种事件）· 匹配 ${filtered.length} 个来源 (${res.scannedAt})`;

    if (filtered.length === 0) {
      listEl.innerHTML = `<div style="opacity:.75;padding:6px 0;">未找到包含「${esc(state.auditSearch)}」的监听器或扩展</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .slice(0, 25)
      .map((g) => {
        const dupBadge =
          g.maxDup >= 2
            ? `<span class="lt-dup-pill">⚠️重复×${g.maxDup}</span>`
            : "";
        const evChips = g.eventsSorted
          .slice(0, 8)
          .map(
            (e) =>
              `<span class="lt-ev-chip" title="${esc(e.ev)}">${esc(e.desc)} <b>×${e.count}</b></span>`
          )
          .join("");
        const moreEv =
          g.eventsSorted.length > 8
            ? `<span style="opacity:.7;">等共 ${g.eventsSorted.length} 种事件</span>`
            : "";
        const itemRows = g.items
          .slice(0, 8)
          .map(
            (it) => `<div class="lt-diag-item">
              <span>
                <b>[${esc(it.evDesc)}]</b> <span style="opacity:.78;">${esc(it.evName)}</span>
                ${it.sourcePath ? `<span class="lt-src-path">📂 ${esc(it.sourcePath)}</span>` : ""}
                <span class="lt-code-snip">${esc(it.snippet)}</span>
              </span>
            </div>`
          )
          .join("");

        return `
          <details class="lt-details" ${state.auditSearch ? "open" : ""}>
            <summary>
              ${esc(g.owner)} · <b>${g.total} 个监听</b> ${dupBadge}
            </summary>
            <div class="lt-diag-block">
              ${g.paths.length ? `<div class="lt-src-path">📂 ${esc(g.paths.join(" · "))}</div>` : ""}
              <div class="lt-ev-chips">${evChips}${moreEv}</div>
              ${itemRows}
            </div>
          </details>
        `;
      })
      .join("");
  }

  /* ══════════════════════════════════════════════════════════════════
     § 轻量检测：流式崩溃黑匣子（仅抓异常重启凶手 · 零草稿存储）
     - 极简低开销设计：
       1) 不读取、不复制、不存储任何 AI 生成文本草稿。
       2) 静态/动态分离：GENERATION_STARTED 时仅写一次配置与正则快照，
          每 1500ms 写入心跳，另在收尾开始与前后台切换时保存阶段。
       3) 首个 STREAM_TOKEN_RECEIVED 标记时间，后续分块只计数。
  ══════════════════════════════════════════════════════════════════ */

  const REDOS_RISK_RE = /(\([^)]*[*+][^)]*\)\s*[*+{])|(\.\*[^)]*\.\*[^)]*\.\*)|(\[\\s\\S\]\*[^)]*\[\\s\\S\]\*)|(\(\?:[^)]*[*+][^)]*\)[*+])/;

  const regexLite = createRegexPanelLite({win: WIN, settingsStore, changed() {
    const panel = DOC.getElementById(PANEL_ID);
    if (panel?.__tiRoot) {
      updateRegexLiteUi(panel.__tiRoot);
      updateTabBadges();
    }
    onStateChange?.();
  }});
  function updateRegexLiteUi(root) {
    const check = root.querySelector(".lt-lite-chk");
    if (check) check.checked = regexLite.enabled();
    const status = root.querySelector(".lt-lite-status");
    if (status) status.textContent = regexLite.status();
  }
  let resetRoll;
  let resetTagCleaner;
  let resetReasoningCleaner;

  const renderBudget = createRenderBudget({
    win: WIN, settingsStore, context: getSTContext,
    managed: () => managedChat(WIN),
    blocked: () => Boolean(WIN.__ltNativeSurface?.active || (vEngine.active &&
      vEngine.items.length && !vEngine.items[0].el?.isConnected)),
    loadHost: () => import("../../../../../script.js"),
    loadManager: async () => (await import("../../../../openai.js")).promptManager,
    changed() {
      if (state.cleaned) return;
      updateTabBadges();
      updateMinPill();
      onStateChange?.();
    },
  });
  const mobileGuard = createMobileGuard({ win: WIN, fakeStream, hiddenFloors,
    quietWrites: () => renderBudget.enabled("quietWrites"),
    suiteProfile: {
      controls: {
        avatar: [() => state.avatarCacheEnabled, setAvatarCacheEnabled],
        wi: [() => state.wiCacheEnabled, setWiCacheEnabled],
        preset: [() => state.presetBoostEnabled, setPresetBoostEnabled],
        editorPerf: [() => editorPerf?.prefs?.enabled, v => editorPerf.setEnabled(v)],
        charPanelBoost: [() => libraryBoost?.prefs?.charPanelBoost, v => libraryBoost.setPref("charPanelBoost", v)],
        wiPanelBoost: [() => libraryBoost?.prefs?.wiPanelBoost, v => libraryBoost.setPref("wiPanelBoost", v)],
        sortableLeakCleanup: [() => frontendBoosts?.prefs?.sortableLeakCleanup, v => frontendBoosts.setPref("sortableLeakCleanup", v)],
      },
      busy: () => state.cleaned || state.running || state.measuring,
      detect: () => frontendBoosts?.detectOverlappingExtensions() ?? [],
      state: () => ({ ...getSummaryState(), vlist:virtualizerStatus().active, fold: hiddenFloors?.enabled() }),
    },
    refreshOptions: () => { updateTabBadges(); onStateChange?.(); }, regexShield, context: getSTContext, copy: copyTextSafe, close: closePanel, version: VERSION,
    blackBoxKey: STORAGE_KEY_BB_PULSE, listenerSource: fn => {
      const meta = state.regMetaByFn.get(fn);
      return meta?.sourcePath || meta?.mobileHint;
    } });

  const reloadKey = NS + "-blackbox-chat-reloads";
  const reloadTrace = createChatReloadTrace({
    win: WIN, context: getSTContext, version: VERSION,
    load: () => loadStoredJson(reloadKey),
    save: rows => {
      if (rows.length) return saveStoredJson(reloadKey, rows);
      try { WIN.localStorage.removeItem(reloadKey); return true; } catch { return false; }
    },
    pulse: () => bbEngine.pulse,
    changed: updateBlackBoxUi,
  });

  const bbEngine = {
    tracker: null,
    installed: false,
    streaming: false,
    chatWatching: false,
    phase: "disabled",
    subList: [],
    source: null,
    winAbort: null,
    mesObserver: null,
    rafId: null,
    lastRafAt: 0,
    inBackground: false,
    justResumedFromBg: false,
    heartbeatTimer: null,
    chatTimer: null,
    tailTimer: null,
    storageFailed: false,
    startMeta: null,
    pulse: null,
    chatMeta: null,
    chatArray: null,
    sessionMetrics: {
      startScanMs: "unavailable",
      rafFrames: 0,
      rafCallbackTotalMs: 0,
      rafCallbackMaxMs: 0,
      bgRafSamples: 0,
      bgMaxGapMs: 0,
      moCallbacks: 0,
      moCallbackTotalMs: 0,
      moCallbackMaxMs: 0,
      pulseFlushes: 0,
      pulseFlushTotalMs: 0,
      pulseFlushMaxMs: 0,
      lastPulseBytes: 0,
    },
  };

  function getBlackBoxState() {
    const phase = bbEngine.tailTimer !== null ? "tail" : bbEngine.streaming ? "streaming" : bbEngine.installed ? "armed" : "disabled";
    bbEngine.phase = phase;
    return {
      enabled: Boolean(state.blackboxEnabled),
      installed: Boolean(bbEngine.installed),
      streaming: Boolean(bbEngine.streaming),
      chatWatching: Boolean(bbEngine.chatWatching),
      phase,
      storageFailed: bbEngine.storageFailed,
      activeHandles: {
        rafActive: bbEngine.rafId !== null,
        heartbeatActive: bbEngine.heartbeatTimer !== null,
        chatWatchActive: bbEngine.chatTimer !== null,
        observerActive: Boolean(bbEngine.mesObserver),
        eventListeners: bbEngine.subList.length,
        winListenersActive: Boolean(bbEngine.winAbort && !bbEngine.winAbort.signal.aborted),
      },
      sessionMetrics: { ...bbEngine.sessionMetrics },
    };
  }

  function loadStoredJson(key) {
    try {
      const raw = WIN.localStorage?.getItem(key);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return null;
  }

  function saveStoredJson(key, obj) {
    try {
      WIN.localStorage.setItem(key, JSON.stringify(obj));
      return true;
    } catch (_) {
      return false;
    }
  }

  function removeStoredKey(key) {
    try {
      WIN.localStorage?.removeItem(key);
    } catch (_) {}
  }

  function inspectRegexAndRendererRisks(ctx) {
    const counts = { global: 0, character: 0, preset: 0 };
    const redosRisks = [];
    const heavyHtmlRisks = [];

    const checkList = (arr, scopeLabel) => {
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < arr.length; i++) {
        const r = arr[i];
        if (!r || r.disabled || r.promptOnly) continue;
        if (scopeLabel === "全局正则") counts.global += 1;
        else if (scopeLabel === "角色卡自带") counts.character += 1;
        else counts.preset += 1;

        const inspected = inspectRegexEntryRisk(r, scopeLabel, i);
        if (!inspected) continue;
        if (inspected.redos) {
          redosRisks.push({
            scope: scopeLabel,
            name: inspected.name,
            reason: inspected.redos.reason,
          });
        }
        if (inspected.heavyHtml) {
          heavyHtmlRisks.push({
            scope: scopeLabel,
            name: inspected.name,
            tag: inspected.heavyHtml.tag,
            summary: inspected.heavyHtml.summary,
          });
        }
      }
    };

    try {
      const globalArr = ctx?.extensionSettings?.regex;
      if (Array.isArray(globalArr)) {
        const normalGlobal = [];
        const scopedPreset = [];
        for (const r of globalArr) {
          if (r && (r.scope === "preset" || r.isPreset)) scopedPreset.push(r);
          else normalGlobal.push(r);
        }
        checkList(normalGlobal, "全局正则");
        checkList(scopedPreset, "预设自带");
      }
    } catch (_) {}

    try {
      const chid = ctx?.characterId;
      const charObj = chid !== undefined && chid !== null ? ctx?.characters?.[chid] : null;
      const charRegex = charObj?.data?.extensions?.regex_scripts;
      checkList(charRegex, "角色卡自带");
    } catch (_) {}

    try {
      const presetRegex =
        ctx?.chatCompletionSettings?.extensions?.regex_scripts ||
        WIN.oai_settings?.extensions?.regex_scripts ||
        ctx?.getPresetManager?.()?.getPresetSettings?.()?.extensions?.regex_scripts;
      checkList(presetRegex, "预设自带");
    } catch (_) {}

    const extSet = ctx?.extensionSettings || {};
    const managed = managedChat(WIN);
    const thAllowStreaming = helperStreaming(ctx, managed);
    const lwbRender = Boolean(
      extSet.LittleWhiteBox?.enabled !== false &&
      extSet.LittleWhiteBox?.renderEnabled !== false &&
      extSet.LittleWhiteBox !== undefined
    );

    const streamEvents = [
      "stream_token_received",
      "message_updated",
      "character_message_rendered",
      "generation_started",
    ];
    const es = ctx?.eventSource;
    const eventsObj = es?.events || es?._events || {};
    const streamListeners = {};
    let totalStreamListeners = 0;
    const readIndex = listenerIndexForScan(getActiveScriptSearchIndex);

    for (const evName of streamEvents) {
      const bucket = eventsObj[evName];
      if (!Array.isArray(bucket)) continue;
      const owners = [];
      for (let i = 0; i < bucket.length; i++) {
        const fn = bucket[i];
        if (typeof fn !== "function" || isOwnScriptListener(fn)) continue;
        if (bbEngine.subList.some((s) => s[1] === fn)) continue;
        const meta = identifyListenerFunction(fn, i, readIndex);
        owners.push(formatOwnerLabel(meta));
      }
      if (owners.length > 0) {
        streamListeners[evName] = owners.slice(0, 12);
        totalStreamListeners += owners.length;
      }
    }

    // 轻量抽样检查毛玻璃（最多抽样最近 12 条消息，仅在开播瞬间或手动体检时执行一次）
    let backdropCount = 0;
    try {
      const chatEl = DOC.getElementById("chat");
      if (chatEl) {
        const mesEls = chatEl.getElementsByClassName("mes");
        const startIdx = Math.max(0, mesEls.length - 12);
        for (let i = startIdx; i < mesEls.length; i++) {
          const cs = WIN.getComputedStyle(mesEls[i]);
          const bf = cs.backdropFilter || cs.webkitBackdropFilter || "";
          if (bf && bf !== "none") backdropCount += 1;
        }
      }
    } catch (_) {}

    return {
      counts,
      redosRisks: redosRisks.slice(0, 10),
      heavyHtmlRisks: heavyHtmlRisks.slice(0, 10),
      heavyHtmlGroups: summarizeDisplayRenderRisks(heavyHtmlRisks),
      thAllowStreaming, managed,
      lwbRender,
      streamListeners,
      totalStreamListeners,
      backdropCount,
    };
  }

  function safePerfNow() {
    try {
      if (typeof WIN.performance?.now === "function") {
        const v = WIN.performance.now();
        if (Number.isFinite(v)) return v;
      }
    } catch (_) {}
    return null;
  }

  function isDocHidden() {
    try {
      if (typeof DOC.hidden === "boolean") return DOC.hidden;
      if (typeof DOC.visibilityState === "string") return DOC.visibilityState !== "visible";
    } catch (_) {}
    return false;
  }

  function buildCompactProbeMetricsForPulse() {
    const m = bbEngine.sessionMetrics;
    return {
      scan: m.startScanMs,
      rafN: m.rafFrames,
      rafMs: m.rafCallbackTotalMs,
      rafMax: m.rafCallbackMaxMs,
      bgN: m.bgRafSamples,
      bgMax: m.bgMaxGapMs,
      moN: m.moCallbacks,
      moMs: m.moCallbackTotalMs,
      moMax: m.moCallbackMaxMs,
      flN: m.pulseFlushes,
      flMs: m.pulseFlushTotalMs,
      flMax: m.pulseFlushMaxMs,
      bytes: m.lastPulseBytes,
    };
  }

  function normalizeRecoveredProbeMetrics(pmRaw) {
    const pick = (k) => (pmRaw && pmRaw[k] !== undefined && pmRaw[k] !== null ? pmRaw[k] : "unavailable");
    return {
      startScanMs: pick("scan"),
      rafFrames: pick("rafN"),
      rafCallbackTotalMs: pick("rafMs"),
      rafCallbackMaxMs: pick("rafMax"),
      bgRafSamples: pick("bgN"),
      bgMaxGapMs: pick("bgMax"),
      moCallbacks: pick("moN"),
      moCallbackTotalMs: pick("moMs"),
      moCallbackMaxMs: pick("moMax"),
      pulseFlushes: pick("flN"),
      pulseFlushTotalMs: pick("flMs"),
      pulseFlushMaxMs: pick("flMax"),
      lastPulseBytes: pick("bytes"),
    };
  }

  function flushBlackBoxPulse() {
    if (!bbEngine.pulse || !bbEngine.startMeta) return;
    const t0 = safePerfNow();
    const p = bbEngine.pulse;
    const now = Date.now();
    p.activeTest = mobileGuard.activeTest();
    p.phase = p.endedAt != null ? "tail" : p.tokenCount ? "stream" : "wait";
    if (p.phase === "tail") p.tailMs = Math.max(0, now - p.endedAt);
    // Only keep numeric JS string lengths, never text or serialized chat data.
    try {
      const last = getSTContext()?.chat?.at(-1)?.mes;
      if (typeof last === "string") p.lastChars = last.length;
    } catch {}
    p.lastHeartbeatAt = now;
    p.durationMs = Math.max(0, now - bbEngine.startMeta.startedAt);
    p.visibilityState = isDocHidden() ? "hidden" : "visible";

    const mem = getMemoryMB();
    if (mem !== null) {
      p.heapLastMB = mem;
      if (p.heapPeakMB === null || mem > p.heapPeakMB) {
        p.heapPeakMB = mem;
      }
    }
    try {
      const mObj = WIN.performance?.memory;
      if (mObj && mObj.jsHeapSizeLimit > 0 && mObj.usedJSHeapSize >= 0) {
        const ratio = Number((mObj.usedJSHeapSize / mObj.jsHeapSizeLimit).toFixed(3));
        p.heapRatioLast = ratio;
        if (p.heapRatioPeak === null || p.heapRatioPeak === undefined || ratio > p.heapRatioPeak) {
          p.heapRatioPeak = ratio;
        }
      }
    } catch (_) {}

    const chatEl = DOC.getElementById("chat");
    if (chatEl) {
      p.mountedMesLast = chatEl.getElementsByClassName("mes").length;
      p.fadeClass = chatEl.classList?.contains("tle-chat-fade-active");
      p.iframeCount = chatEl.getElementsByTagName("iframe").length;
      p.styleCount = chatEl.getElementsByTagName("style").length;
    }

    // 将精简探针开销随心跳持久化（不增加写入频率、字节增量极小）
    p.pm = buildCompactProbeMetricsForPulse();

    let serializedLen = 0;
    try {
      const raw = JSON.stringify(p);
      serializedLen = raw.length;
      WIN.localStorage.setItem(STORAGE_KEY_BB_PULSE, raw);
    } catch (_) { bbEngine.storageFailed = true; }
    const t1 = safePerfNow();
    bbEngine.sessionMetrics.pulseFlushes += 1;
    if (t0 !== null && t1 !== null) {
      const dur = Math.max(0, t1 - t0);
      if (typeof bbEngine.sessionMetrics.pulseFlushTotalMs !== "number") bbEngine.sessionMetrics.pulseFlushTotalMs = 0;
      if (typeof bbEngine.sessionMetrics.pulseFlushMaxMs !== "number") bbEngine.sessionMetrics.pulseFlushMaxMs = 0;
      bbEngine.sessionMetrics.pulseFlushTotalMs = Number((bbEngine.sessionMetrics.pulseFlushTotalMs + dur).toFixed(2));
      if (dur > bbEngine.sessionMetrics.pulseFlushMaxMs) {
        bbEngine.sessionMetrics.pulseFlushMaxMs = Number(dur.toFixed(2));
      }
    } else {
      bbEngine.sessionMetrics.pulseFlushTotalMs = "unavailable";
      bbEngine.sessionMetrics.pulseFlushMaxMs = "unavailable";
    }
    bbEngine.sessionMetrics.lastPulseBytes = serializedLen;
  }

  function attachStreamingMesObserver() {
    if (bbEngine.mesObserver) {
      bbEngine.mesObserver.disconnect();
      bbEngine.mesObserver = null;
    }
    const chatEl = DOC.getElementById("chat");
    if (!chatEl || typeof WIN.MutationObserver !== "function") return;

    bbEngine.tracker?.destroy();
    bbEngine.tracker = frameTracker(chatEl, () => bbEngine.pulse);
    bbEngine.mesObserver = new WIN.MutationObserver((mutations) => {
      if (!bbEngine.streaming || !bbEngine.pulse) return;
      const tMo0 = safePerfNow();
      bbEngine.sessionMetrics.moCallbacks += 1;
      const p = bbEngine.pulse;
      for (let i = 0; i < mutations.length; i++) {
        bbEngine.tracker.record(mutations[i]);
        const added = mutations[i].addedNodes;
        if (!added || added.length === 0) continue;
        p.domMutations += 1;
        for (let j = 0; j < added.length; j++) {
          const n = added[j];
          if (!n || n.nodeType !== 1) continue;
          const tag = n.tagName;
          if (tag === "STYLE") {
            p.styleRebuilds += 1;
          } else if (n.childElementCount > 0) {
            const sc = n.getElementsByTagName("style").length;
            if (sc > 0) p.styleRebuilds += sc;
          }
        }
      }
      const tMo1 = safePerfNow();
      if (tMo0 !== null && tMo1 !== null) {
        const dur = Math.max(0, tMo1 - tMo0);
        if (typeof bbEngine.sessionMetrics.moCallbackTotalMs !== "number") bbEngine.sessionMetrics.moCallbackTotalMs = 0;
        if (typeof bbEngine.sessionMetrics.moCallbackMaxMs !== "number") bbEngine.sessionMetrics.moCallbackMaxMs = 0;
        bbEngine.sessionMetrics.moCallbackTotalMs = Number((bbEngine.sessionMetrics.moCallbackTotalMs + dur).toFixed(2));
        if (dur > bbEngine.sessionMetrics.moCallbackMaxMs) {
          bbEngine.sessionMetrics.moCallbackMaxMs = Number(dur.toFixed(2));
        }
      } else {
        bbEngine.sessionMetrics.moCallbackTotalMs = "unavailable";
        bbEngine.sessionMetrics.moCallbackMaxMs = "unavailable";
      }
    });
    bbEngine.mesObserver.observe(chatEl, frameOptions);
  }

  function startBlackBoxRafLoop() {
    if (bbEngine.rafId !== null) WIN.cancelAnimationFrame(bbEngine.rafId);
    bbEngine.inBackground = isDocHidden();
    bbEngine.justResumedFromBg = false;
    bbEngine.lastRafAt = safePerfNow() ?? Date.now();
    const tick = (rafTs) => {
      if (!bbEngine.streaming || !bbEngine.pulse) {
        bbEngine.rafId = null;
        return;
      }
      const cbStart = safePerfNow();
      const nowTs = Number.isFinite(rafTs) ? rafTs : (cbStart ?? Date.now());
      bbEngine.sessionMetrics.rafFrames += 1;
      const gap = Math.max(0, nowTs - bbEngine.lastRafAt);
      bbEngine.lastRafAt = nowTs;

      const hiddenNow = isDocHidden();
      if (hiddenNow || bbEngine.inBackground || bbEngine.justResumedFromBg) {
        // 后台/锁屏/刚切回前台首帧：归入独立后台节流样本，绝不计入前台主线程冻结！
        bbEngine.sessionMetrics.bgRafSamples += 1;
        bbEngine.pulse.bgThrottleSamples = (bbEngine.pulse.bgThrottleSamples || 0) + 1;
        const rGap = Math.round(gap);
        if (rGap > bbEngine.sessionMetrics.bgMaxGapMs) bbEngine.sessionMetrics.bgMaxGapMs = rGap;
        if (rGap > (bbEngine.pulse.bgMaxGapMs || 0)) bbEngine.pulse.bgMaxGapMs = rGap;
        if (!hiddenNow) {
          bbEngine.inBackground = false;
          bbEngine.justResumedFromBg = false;
        }
      } else {
        if (bbEngine.pulse.endedAt != null)
          bbEngine.pulse.tailMaxGapMs = Math.max(bbEngine.pulse.tailMaxGapMs, Math.round(gap));
        if (gap > bbEngine.pulse.maxFrameGapMs) {
          bbEngine.pulse.maxFrameGapMs = Math.round(gap);
        }
        if (gap >= 250) {
          bbEngine.pulse.freezeCount += 1;
        }
      }

      const cbEnd = safePerfNow();
      if (cbStart !== null && cbEnd !== null) {
        const dur = Math.max(0, cbEnd - cbStart);
        if (typeof bbEngine.sessionMetrics.rafCallbackTotalMs !== "number") bbEngine.sessionMetrics.rafCallbackTotalMs = 0;
        if (typeof bbEngine.sessionMetrics.rafCallbackMaxMs !== "number") bbEngine.sessionMetrics.rafCallbackMaxMs = 0;
        bbEngine.sessionMetrics.rafCallbackTotalMs = Number((bbEngine.sessionMetrics.rafCallbackTotalMs + dur).toFixed(2));
        if (dur > bbEngine.sessionMetrics.rafCallbackMaxMs) {
          bbEngine.sessionMetrics.rafCallbackMaxMs = Number(dur.toFixed(2));
        }
      } else {
        bbEngine.sessionMetrics.rafCallbackTotalMs = "unavailable";
        bbEngine.sessionMetrics.rafCallbackMaxMs = "unavailable";
      }

      bbEngine.rafId = WIN.requestAnimationFrame(tick);
    };
    bbEngine.rafId = WIN.requestAnimationFrame(tick);
  }

  function beginBlackBoxTail() {
    const p = bbEngine.pulse;
    if (!bbEngine.streaming || !p || p.endedAt != null) return;
    p.endedAt = Date.now();
    p.tailStartFrames = p.iframeRebuilds;
    p.tailMaxGapMs = 0;
    bbEngine.tailTimer = WIN.setTimeout(() => {
      if (bbEngine.pulse === p) {
        reloadTrace.finishTail();
        stopBlackBoxStreamSession("ended");
      }
    }, 5000);
    flushBlackBoxPulse();
    updateBlackBoxUi();
  }

  function stopBlackBoxStreamSession(reason = "ended", options = null) {
    if (bbEngine.tailTimer !== null) {
      WIN.clearTimeout(bbEngine.tailTimer);
      bbEngine.tailTimer = null;
    }
    const silentUi = Boolean(options && options.silentUi);
    if (bbEngine.rafId !== null) {
      WIN.cancelAnimationFrame(bbEngine.rafId);
      bbEngine.rafId = null;
    }
    if (bbEngine.heartbeatTimer !== null) {
      WIN.clearInterval(bbEngine.heartbeatTimer);
      bbEngine.heartbeatTimer = null;
    }
    if (bbEngine.mesObserver) {
      try { bbEngine.mesObserver.disconnect(); } catch (_) {}
      bbEngine.mesObserver = null;
    }

    bbEngine.tracker?.destroy();
    bbEngine.tracker = null;
    if (bbEngine.startMeta && bbEngine.pulse) {
      state.lastGenHealth = {
        ...bbEngine.startMeta,
        ...bbEngine.pulse,
        active: false,
        endedReason: reason,
        durationMs: Math.max(0, Date.now() - bbEngine.startMeta.startedAt),
        probeMetrics: { ...bbEngine.sessionMetrics },
      };
    }

    bbEngine.streaming = false;
    bbEngine.phase = bbEngine.installed ? "armed" : "disabled";
    bbEngine.startMeta = null;
    bbEngine.pulse = null;
    removeStoredKey(STORAGE_KEY_BB_START);
    removeStoredKey(STORAGE_KEY_BB_PULSE);
    if (!silentUi) {
      updateBlackBoxUi();
      if (!isTracingActive()) updateLiveTleUi();
    }
  }

  function hasActiveChatSession(ctx) {
    if (!ctx) return false;
    const cid = ctx.getCurrentChatId?.() ?? ctx.chatId;
    if (cid !== undefined && cid !== null && String(cid).trim() !== "") return true;
    if (ctx.characterId !== undefined && ctx.characterId !== null) return true;
    if (ctx.groupId !== undefined && ctx.groupId !== null) return true;
    return Array.isArray(ctx.chat) && ctx.chat.length > 0;
  }

  function flushBlackBoxChatWatch() {
    const m = bbEngine.chatMeta;
    if (!bbEngine.chatWatching || !m) return;
    const now = Date.now();
    m.lastHeartbeatAt = now;
    m.durationMs = Math.max(0, now - m.startedAt);
    m.visibilityState = isDocHidden() ? "hidden" : "visible";
    try {
      const last = getSTContext()?.chat?.at(-1)?.mes;
      if (typeof last === "string") m.lastChars = last.length;
    } catch {}
    const mem = getMemoryMB();
    if (mem !== null) {
      m.heapLastMB = mem;
      if (m.heapPeakMB === null || mem > m.heapPeakMB) m.heapPeakMB = mem;
    }
    try {
      const mObj = WIN.performance?.memory;
      if (mObj && mObj.jsHeapSizeLimit > 0 && mObj.usedJSHeapSize >= 0) {
        const ratio = Number((mObj.usedJSHeapSize / mObj.jsHeapSizeLimit).toFixed(3));
        m.heapRatioLast = ratio;
        if (m.heapRatioPeak === null || m.heapRatioPeak === undefined || ratio > m.heapRatioPeak) {
          m.heapRatioPeak = ratio;
        }
      }
    } catch {}
    const chatEl = DOC.getElementById("chat");
    if (chatEl) {
      m.mountedMesLast = chatEl.getElementsByClassName("mes").length;
      m.fadeClass = chatEl.classList?.contains("tle-chat-fade-active");
      m.iframeCount = chatEl.getElementsByTagName("iframe").length;
      m.styleCount = chatEl.getElementsByTagName("style").length;
    }
    if (!saveStoredJson(STORAGE_KEY_BB_CHAT, m)) {
      bbEngine.storageFailed = true;
    }
  }

  function stopBlackBoxChatSession(options = null) {
    const silentUi = Boolean(options && options.silentUi);
    if (bbEngine.chatTimer !== null) {
      WIN.clearInterval(bbEngine.chatTimer);
      bbEngine.chatTimer = null;
    }
    bbEngine.chatWatching = false;
    bbEngine.chatMeta = null;
    bbEngine.chatArray = null;
    removeStoredKey(STORAGE_KEY_BB_CHAT);
    if (!silentUi) {
      updateBlackBoxUi();
    }
  }

  function beginBlackBoxChatSession() {
    if (!state.blackboxEnabled || state.cleaned) return;
    const ctx = getSTContext();
    if (!hasActiveChatSession(ctx)) {
      stopBlackBoxChatSession({ silentUi: true });
      updateBlackBoxUi();
      return;
    }
    const chatId = String(ctx?.getCurrentChatId?.() ?? ctx?.chatId ?? "unknown");
    const sameSession = bbEngine.chatWatching && bbEngine.chatMeta?.chatId === chatId
      && bbEngine.chatArray === ctx.chat;
    if (sameSession) return;
    stopBlackBoxChatSession({ silentUi: true });
    try {
      const chatEl = DOC.getElementById("chat");
      const mem = getMemoryMB();
      const chid = ctx?.characterId;
      const charName =
        chid !== undefined && chid !== null && ctx?.characters?.[chid]?.name
          ? String(ctx.characters[chid].name)
          : String(ctx?.name2 || "未知角色");
      const now = Date.now();
      const mountedMesStart = chatEl ? chatEl.getElementsByClassName("mes").length : 0;
      bbEngine.chatArray = ctx.chat;
      bbEngine.chatWatching = true;
      bbEngine.chatMeta = {
        active: true,
        phase: "chat",
        cleanExit: false,
        exitEvent: "",
        version: VERSION,
        startedAt: now,
        startedTimeStr: nowTimeStr(),
        lastHeartbeatAt: now,
        durationMs: 0,
        chatId: String(ctx?.getCurrentChatId?.() ?? ctx?.chatId ?? "unknown"),
        charName,
        totalFloors: Array.isArray(ctx?.chat) ? ctx.chat.length : 0,
        mountedMesStart,
        mountedMesLast: mountedMesStart,
        iframeCount: chatEl ? chatEl.getElementsByTagName("iframe").length : 0,
        styleCount: chatEl ? chatEl.getElementsByTagName("style").length : 0,
        iframeRebuilds: 0,
        styleRebuilds: 0,
        domMutations: 0,
        tokenCount: 0,
        maxFrameGapMs: 0,
        freezeCount: 0,
        bgThrottleSamples: 0,
        bgMaxGapMs: 0,
        renderSettings: mobileGuard.settings(),
        ttHost: Boolean(WIN.__TAURITAVERN__ || WIN.__TAURITAVERN_HOST__),
        heapStartMB: mem,
        heapPeakMB: mem,
        heapLastMB: mem,
        heapRatioPeak: null,
        heapRatioLast: null,
        visibilityState: isDocHidden() ? "hidden" : "visible",
        risks: null,
        riskScanStatus: "pending",
        errors: [],
      };
      const meta = bbEngine.chatMeta;
      flushBlackBoxChatWatch();
      // 仅低频写轻量心跳（无 rAF、无持续 DOM 观察），避免驻留期间增加耗电发热
      bbEngine.chatTimer = WIN.setInterval(() => {
        if (!bbEngine.chatWatching || bbEngine.chatMeta !== meta || bbEngine.streaming) return;
        // Use the existing heartbeat rather than create another timer. Do not
        // run the expensive static risk scan inside the chat-switch or test path.
        if (meta.riskScanStatus === "pending" && !isTracingActive()) {
          try {
            meta.risks = inspectRegexAndRendererRisks(getSTContext());
            meta.riskScanStatus = "complete";
          } catch (_) { meta.riskScanStatus = "unavailable"; }
          updateBlackBoxUi();
        }
        flushBlackBoxChatWatch();
      }, 4000);
      updateBlackBoxUi();
    } catch (err) {
      log("启动进聊崩溃监测异常，已自动回滚", err);
      stopBlackBoxChatSession({ silentUi: false });
    }
  }

  function beginBlackBoxStreamSession() {
    if (!state.blackboxEnabled || state.cleaned) return;
    if (bbEngine.streaming || bbEngine.rafId !== null || bbEngine.heartbeatTimer !== null || bbEngine.mesObserver) {
      stopBlackBoxStreamSession("restarted", { silentUi: true });
    }

    const tScan0 = safePerfNow();
    bbEngine.sessionMetrics = {
      startScanMs: tScan0 !== null ? 0 : "unavailable",
      rafFrames: 0,
      rafCallbackTotalMs: tScan0 !== null ? 0 : "unavailable",
      rafCallbackMaxMs: tScan0 !== null ? 0 : "unavailable",
      bgRafSamples: 0,
      bgMaxGapMs: 0,
      moCallbacks: 0,
      moCallbackTotalMs: tScan0 !== null ? 0 : "unavailable",
      moCallbackMaxMs: tScan0 !== null ? 0 : "unavailable",
      pulseFlushes: 0,
      pulseFlushTotalMs: tScan0 !== null ? 0 : "unavailable",
      pulseFlushMaxMs: tScan0 !== null ? 0 : "unavailable",
      lastPulseBytes: 0,
    };

    try {
      const ctx = getSTContext();
      const chatEl = DOC.getElementById("chat");
      const mem = getMemoryMB();
      const risks = inspectRegexAndRendererRisks(ctx);
      const tScan1 = safePerfNow();
      bbEngine.sessionMetrics.startScanMs =
        tScan0 !== null && tScan1 !== null ? Number(Math.max(0, tScan1 - tScan0).toFixed(2)) : "unavailable";
      const chid = ctx?.characterId;
      const charName =
        chid !== undefined && chid !== null && ctx?.characters?.[chid]?.name
          ? String(ctx.characters[chid].name)
          : String(ctx?.name2 || "未知角色");

      const now = Date.now();
      const mountedMesStart = chatEl ? chatEl.getElementsByClassName("mes").length : 0;

      bbEngine.streaming = true;
      bbEngine.phase = "streaming";
      bbEngine.startMeta = {
        renderSettings: mobileGuard.settings(),
        ttHost: Boolean(WIN.__TAURITAVERN__ || WIN.__TAURITAVERN_HOST__),
        initialTest: mobileGuard.activeTest(),
        version: VERSION,
        startedAt: now,
        startedTimeStr: nowTimeStr(),
        chatId: String(ctx?.chatId || "unknown"),
        charName,
        totalFloors: Array.isArray(ctx?.chat) ? ctx.chat.length : 0,
        mountedMesStart,
        heapStartMB: mem,
        risks,
      };

      bbEngine.pulse = {
        active: true,
        cleanExit: false,
        exitEvent: "",
        lastHeartbeatAt: now,
        durationMs: 0,
        tokenCount: 0,
        mountedMesLast: mountedMesStart,
        iframeCount: chatEl ? chatEl.getElementsByTagName("iframe").length : 0,
        styleCount: chatEl ? chatEl.getElementsByTagName("style").length : 0,
        domMutations: 0,
        ...frameStats(),
        styleRebuilds: 0,
        heapPeakMB: mem,
        heapLastMB: mem,
        heapRatioPeak: null,
        heapRatioLast: null,
        maxFrameGapMs: 0,
        freezeCount: 0,
        visibilityState: isDocHidden() ? "hidden" : "visible",
        bgThrottleSamples: 0,
        bgMaxGapMs: 0,
        pm: null,
        errors: [],
      };

      bbEngine.storageFailed = !saveStoredJson(STORAGE_KEY_BB_START, bbEngine.startMeta);
      flushBlackBoxPulse();

      attachStreamingMesObserver();
      startBlackBoxRafLoop();

      if (bbEngine.heartbeatTimer !== null) WIN.clearInterval(bbEngine.heartbeatTimer);
      bbEngine.heartbeatTimer = WIN.setInterval(() => {
        if (!bbEngine.streaming || !bbEngine.pulse) return;
        flushBlackBoxPulse();
      }, 1500);

      updateBlackBoxUi();
      updateLiveTleUi();
    } catch (err) {
      log("启动流式崩溃监测会话异常，已自动回滚清理资源", err);
      stopBlackBoxStreamSession("start-error", { silentUi: false });
    }
  }

  function analyzeCrashAutopsy(merged) {
    const suspects = [];
    const hasValidMemStart = typeof merged.heapStartMB === "number" && Number.isFinite(merged.heapStartMB);
    const hasValidMemPeak = typeof merged.heapPeakMB === "number" && Number.isFinite(merged.heapPeakMB);
    const memDelta = hasValidMemStart && hasValidMemPeak
      ? Number((merged.heapPeakMB - merged.heapStartMB).toFixed(1))
      : null;
    const risks = merged.risks || {};
    const probeMetrics = normalizeRecoveredProbeMetrics(merged.pm);

    const hasMemoryEvidence = Boolean(
      (memDelta !== null && memDelta >= 80) ||
      (hasValidMemPeak && merged.heapPeakMB >= 650) ||
      (typeof merged.heapRatioPeak === "number" && merged.heapRatioPeak >= 0.85)
    );
    const hasForegroundFreezeEvidence = Boolean(
      (merged.maxFrameGapMs || 0) >= 800 || (merged.freezeCount || 0) >= 2
    );
    const hasJsErrorEvidence = Array.isArray(merged.errors) && merged.errors.length > 0;

    const isChatPhase = merged.phase === "chat";
    let crashCategory = "unclean_unknown";
    let crashType = "";
    if (merged.cleanExit) {
      crashCategory = "clean_reload";
      crashType = `⚡ ${isChatPhase ? "聊天" : "流式生成"}中途触发页面刷新/重载（捕获到 ${merged.exitEvent || "unload"}，可能为脚本刷新、后端断连或手动刷新）`;
    } else if (hasMemoryEvidence) {
      crashCategory = "unclean_memory_pressure";
      crashType = `⚠️ ${isChatPhase ? "聊天进入/驻留期异常中断" : "未正常退出标记的异常中断"} · 存在实测内存压力证据（疑似内存不足 / OOM，仍需结合系统日志最终确认）`;
    } else if (hasForegroundFreezeEvidence) {
      crashCategory = "unclean_main_thread_freeze";
      crashType = "⚠️ 未正常退出标记的异常中断 · 存在明显前台主线程冻结证据（疑似主线程阻塞导致卡死或重载；缺少内存证据，不直接定性为 OOM）";
    } else if (hasJsErrorEvidence) {
      crashCategory = "unclean_js_error";
      crashType = `⚠️ ${isChatPhase ? "聊天进入/驻留期异常中断" : "未正常退出标记的异常中断"} · 监测期捕获到明确 JS 运行时异常（缺少内存证据，不直接定性为 OOM）`;
    } else {
      crashCategory = "unclean_unknown";
      crashType = isChatPhase
        ? "聊天内未收到正常退出信号（非生成期 · 可能为进聊/驻留闪退重启，或系统强杀/手动划掉，无法单独确认为闪退）。"
        : "未收到结束信号。手动关闭、更新或系统中断均有可能，无法确认闪退。";
    }

    if (merged.iframeRebuilds >= 8 || merged.repeatLoads >= 4 || merged.iframeWrites >= 8) {
      suspects.push(
        `【iframe 活动频繁】新观察到 ${merged.iframeRebuilds ?? 0} 个节点，同节点重复加载 ${merged.repeatLoads ?? "未知"} 次，来源属性变更 ${merged.iframeWrites ?? "未知"} 次。节点移动或属性变更不一定触发文档重载。`
      );
    }

    if (hasForegroundFreezeEvidence) {
      suspects.push(
        `【前台长帧】最长帧间隔 ${fmtShort(merged.maxFrameGapMs)}，≥250ms 共 ${merged.freezeCount} 次。仅凭间隔无法定位具体脚本或正则。`
      );
    }
    if (!merged.tokenCount && !isChatPhase) suspects.push("未观测到流式分块。可能仍在等首块、使用非流式或缺少事件，无法归因于逐字渲染。");

    if (hasMemoryEvidence) {
      const ratioNote = typeof merged.heapRatioPeak === "number" ? `，堆占比峰值 ${Math.round(merged.heapRatioPeak * 100)}%` : "";
      suspects.push(
        `【高嫌疑 · 实测内存压力】JS 堆内存从 ${hasValidMemStart ? `${merged.heapStartMB}MB` : "unavailable"} 升至峰值 ${hasValidMemPeak ? `${merged.heapPeakMB}MB` : "unavailable"}${memDelta !== null ? `（+${memDelta}MB）` : ""}${ratioNote} → 具备疑似内存压力 / OOM 依据`
      );
    }

    if ((merged.bgThrottleSamples || 0) > 0) {
      suspects.push(
        `【说明 · 后台节流已隔离】期间记录到 ${merged.bgThrottleSamples} 次后台/切屏 RAF 节流样本（最长 ${fmtShort(merged.bgMaxGapMs || 0)}），已从前台冻结统计中排除`
      );
    }

    if ((merged.mountedMesLast || 0) >= 80 || (merged.styleRebuilds || 0) >= 20) {
      suspects.push(
        `【中嫌疑 · 楼层与样式重排负荷】#chat 实装 ${merged.mountedMesLast} 楼 · style 标签重建 ${merged.styleRebuilds} 次 · DOM 变动 ${merged.domMutations} 次`
      );
    }

    if ((risks.backdropCount || 0) >= 4) {
      suspects.push(
        `【中嫌疑 · GPU 图层显存过载】最近楼层抽样检测到 ${risks.backdropCount} 处毛玻璃(backdrop-filter)，流式重排易撑爆移动端 GPU 显存`
      );
    }

    for (const group of displayRenderRiskGroups(risks)) {
      // LOW / INFO are optimization notes, not crash suspects.
      if (group.level === "high" || group.level === "medium") {
        suspects.push("【静态检查】" + formatDisplayRenderRiskGroup(group));
      }
    }

    if ((risks.totalStreamListeners || 0) >= 4) {
      const sList = Object.entries(risks.streamListeners || {})
        .map(([ev, arr]) => `${describeEventShort(ev)}×${arr.length}`)
        .join("、");
      suspects.push(`【注册清单】共 ${risks.totalStreamListeners} 个监听器，调用频次和耗时未知（${sList}）`);
    }

    if ((merged.errors || []).length > 0) {
      const lastErr = merged.errors[merged.errors.length - 1];
      suspects.push(`【监测期 JS 报错】${lastErr.message}${lastErr.source ? ` (${lastErr.source})` : ""}`);
    }

    if (suspects.length === 0) {
      suspects.push(
        "本次未采到明显的内存、长帧或脚本异常证据。"
      );
    }

    return {
      ...merged,
      recoveredAt: nowTimeStr(),
      memDelta,
      crashCategory,
      crashType,
      hasMemoryEvidence,
      hasForegroundFreezeEvidence,
      hasJsErrorEvidence,
      probeMetrics,
      suspects,
    };
  }

  // A missing unload signal cannot distinguish a force-close from a crash.
  function notableInterruption(c) {
    if (!c || c.cleanExit || c.visibilityState !== "visible") return false;
    const hasEvidence = Boolean(c.hasMemoryEvidence || c.hasForegroundFreezeEvidence || c.hasJsErrorEvidence);
    if (c.phase === "chat") return hasEvidence;
    return c.tokenCount > 0 && hasEvidence;
  }

  function blackBoxPhase(c) {
    if (c.phase === "tail") return "生成已结束 · 收尾 " + (c.tailMs ?? 0) + " ms";
    if (c.phase === "chat") return "聊天内进聊/驻留期（非生成期）";
    return c.tokenCount > 0 ? "已收到流式分块" : "未观测到流式分块";
  }

  function checkPreviousCrashOnBoot() {
    // 清理旧版 v1.9.0 遗留的大草稿 key（释放 localStorage 空间）
    removeStoredKey(STORAGE_KEY_BB_LIVE_LEGACY);

    const savedCrash = loadStoredJson(STORAGE_KEY_BB_CRASH);
    if (savedCrash && typeof savedCrash === "object") {
      // 自动清理旧版误把「主动刷新/重启 (cleanExit: true)」记成崩溃的历史记录
      if (savedCrash.cleanExit === true) {
        removeStoredKey(STORAGE_KEY_BB_CRASH);
        state.recoveredCrash = null;
      } else {
        delete savedCrash.draftText;
        delete savedCrash.draftTail;
        state.recoveredCrash = savedCrash;
      }
    }

    const prevPulse = loadStoredJson(STORAGE_KEY_BB_PULSE);
    const prevStart = loadStoredJson(STORAGE_KEY_BB_START);
    const prevChat = loadStoredJson(STORAGE_KEY_BB_CHAT);
    removeStoredKey(STORAGE_KEY_BB_START);
    removeStoredKey(STORAGE_KEY_BB_PULSE);
    removeStoredKey(STORAGE_KEY_BB_CHAT);

    if (prevPulse && prevPulse.active) {
      // A normal unload needs no recovered record.
      if (prevPulse.cleanExit === true) {
        log("上次监测已正常卸载");
        return;
      }
      const merged = { ...(prevStart || {}), ...prevPulse };
      const report = analyzeCrashAutopsy(merged);
      // Do not replace an earlier foreground incident with a weak signal.
      if (notableInterruption(report) || !notableInterruption(state.recoveredCrash)) {
        state.recoveredCrash = report;
        if (!saveStoredJson(STORAGE_KEY_BB_CRASH, report)) bbEngine.storageFailed = true;
      }
      if (!notableInterruption(report)) return;
      WIN.setTimeout(() => {
        if (state.cleaned || state.recoveredCrash !== report) return;
        try {
          WIN.toastr?.info?.(
            "上次监测中断，已保留异常线索。手动关闭也会中断监测，可在加速侠查看。",
            "加速侠 · " + blackBoxPhase(report),
            { timeOut: 8000 }
          );
        } catch (_) {}
      }, 1500);
    } else if (prevChat && prevChat.active) {
      if (prevChat.cleanExit === true) {
        log("上次聊天监测已正常卸载");
        return;
      }
      const report = analyzeCrashAutopsy(prevChat);
      if (notableInterruption(report) || !notableInterruption(state.recoveredCrash)) {
        state.recoveredCrash = report;
        if (!saveStoredJson(STORAGE_KEY_BB_CRASH, report)) bbEngine.storageFailed = true;
      }
      if (!notableInterruption(report)) return;
      WIN.setTimeout(() => {
        if (state.cleaned || state.recoveredCrash !== report) return;
        try {
          WIN.toastr?.info?.(
            "上次进入/驻留聊天时异常中断，已保留线索，可在加速侠查看。",
            "加速侠 · " + blackBoxPhase(report),
            { timeOut: 8000 }
          );
        } catch (_) {}
      }, 1500);
    }
  }

  function installBlackBoxHooks() {
    if (bbEngine.installed) return true;
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const et = ctx?.event_types || ctx?.eventTypes;
    if (!es || !et) return false;

    bbEngine.source = es;
    const bindEv = (name, fn, fallback = name.toLowerCase()) => {
      const key = et[name] || fallback;
      if (!key) return;
      es.on(key, fn);
      bbEngine.subList.push([key, fn]);
    };

    bindEv("GENERATION_STARTED", (type, options, dryRun) => {
      if (!state.blackboxEnabled) return;
      if (dryRun === true || type === "quiet") return;
      reloadTrace.signal("GENERATION_STARTED");
      beginBlackBoxStreamSession();
    });

    // 仅首块标记时间并解除发送阶段的节点观察，后续只计数。
    bindEv("STREAM_TOKEN_RECEIVED", () => {
      if (!state.blackboxEnabled) return;
      // Late events must not reopen a completed generation indefinitely.
      // A new GENERATION_STARTED always cancels the previous tail.
      if (bbEngine.tailTimer !== null) return;
      if (!bbEngine.streaming || !bbEngine.pulse) {
        beginBlackBoxStreamSession();
      }
      if (bbEngine.pulse) {
        bbEngine.pulse.tokenCount += 1;
        if (bbEngine.pulse.tokenCount === 1) reloadTrace.signal("STREAM_TOKEN_RECEIVED");
      }
    });

    bindEv("GENERATION_ENDED", () => {
      if (bbEngine.streaming) reloadTrace.signal("GENERATION_ENDED");
      beginBlackBoxTail();
    });
    bindEv("MESSAGE_SENT", index => reloadTrace.signal("MESSAGE_SENT", index));
    for (const name of ["GENERATION_AFTER_COMMANDS", "USER_MESSAGE_RENDERED", "GENERATE_AFTER_DATA"]) {
      if (et[name]) bindEv(name, () => reloadTrace.signal(name));
    }
    bindEv("CHAT_CHANGED", id => {
      reloadTrace.chatEvent("CHAT_CHANGED", id);
      if (bbEngine.streaming) stopBlackBoxStreamSession("changed");
      if (state.blackboxEnabled) beginBlackBoxChatSession();
    }, "chat_id_changed");
    bindEv("CHAT_LOADED", () => {
      reloadTrace.chatEvent("CHAT_LOADED");
      if (state.blackboxEnabled && !bbEngine.streaming) beginBlackBoxChatSession();
    }, "chatLoaded");

    bindEv("GENERATION_STOPPED", () => {
      reloadTrace.finish();
      if (bbEngine.streaming) stopBlackBoxStreamSession("stopped");
    });

    bbEngine.winAbort = new WIN.AbortController();
    const sig = { signal: bbEngine.winAbort.signal };

    WIN.addEventListener("click", reloadTrace.send, { ...sig, capture: true, passive: true });
    const markCleanExit = (e) => {
      reloadTrace.reset();
      if (bbEngine.chatWatching || bbEngine.chatTimer !== null || bbEngine.chatMeta) {
        if (bbEngine.chatMeta) {
          bbEngine.chatMeta.cleanExit = true;
          bbEngine.chatMeta.active = false;
          bbEngine.chatMeta.exitEvent = e?.type || "unload";
        }
        stopBlackBoxChatSession({ silentUi: true });
      }
      if (bbEngine.streaming || bbEngine.pulse || bbEngine.rafId !== null || bbEngine.heartbeatTimer !== null || bbEngine.mesObserver) {
        if (bbEngine.pulse) {
          bbEngine.pulse.cleanExit = true;
          bbEngine.pulse.active = false;
          bbEngine.pulse.exitEvent = e?.type || "unload";
        }
        stopBlackBoxStreamSession(`clean-exit:${e?.type || "unload"}`, { silentUi: true });
      }
    };
    WIN.addEventListener("beforeunload", markCleanExit, sig);
    WIN.addEventListener("pagehide", markCleanExit, sig);

    const onVisibilityChange = () => {
      const hidden = isDocHidden();
      if (bbEngine.chatWatching && bbEngine.chatMeta) {
        bbEngine.chatMeta.visibilityState = hidden ? "hidden" : "visible";
        if (!bbEngine.streaming) flushBlackBoxChatWatch();
      }
      if (!bbEngine.streaming || !bbEngine.pulse) return;
      bbEngine.pulse.visibilityState = hidden ? "hidden" : "visible";
      if (hidden) {
        bbEngine.inBackground = true;
      } else {
        bbEngine.inBackground = false;
        bbEngine.justResumedFromBg = true;
        bbEngine.lastRafAt = safePerfNow() ?? Date.now();
      }
      flushBlackBoxPulse();
    };
    DOC.addEventListener("visibilitychange", onVisibilityChange, sig);

    WIN.addEventListener(
      "error",
      (e) => {
        reloadTrace.error();
        const src = e.filename ? `${shortUrl(e.filename)}:${e.lineno || 0}` : "";
        const errEntry = {
          message: String(e.message || "Script error").slice(0, 140),
          source: src,
          time: nowTimeStr(),
        };
        if (bbEngine.chatWatching && bbEngine.chatMeta) {
          bbEngine.chatMeta.errors.push(errEntry);
          if (bbEngine.chatMeta.errors.length > 5) bbEngine.chatMeta.errors.shift();
          if (!bbEngine.streaming) flushBlackBoxChatWatch();
        }
        if (!bbEngine.streaming || !bbEngine.pulse) return;
        bbEngine.pulse.errors.push(errEntry);
        if (bbEngine.pulse.errors.length > 5) bbEngine.pulse.errors.shift();
        flushBlackBoxPulse();
      },
      sig
    );

    WIN.addEventListener(
      "unhandledrejection",
      (e) => {
        reloadTrace.error();
        const reason = e.reason;
        const msg = reason instanceof Error ? reason.message : String(reason || "Promise rejected");
        const caller = reason?.stack ? parseStackCaller(reason.stack) : null;
        const errEntry = {
          message: msg.slice(0, 140),
          source: caller?.sourcePath || "",
          time: nowTimeStr(),
        };
        if (bbEngine.chatWatching && bbEngine.chatMeta) {
          bbEngine.chatMeta.errors.push(errEntry);
          if (bbEngine.chatMeta.errors.length > 5) bbEngine.chatMeta.errors.shift();
          if (!bbEngine.streaming) flushBlackBoxChatWatch();
        }
        if (!bbEngine.streaming || !bbEngine.pulse) return;
        bbEngine.pulse.errors.push(errEntry);
        if (bbEngine.pulse.errors.length > 5) bbEngine.pulse.errors.shift();
        flushBlackBoxPulse();
      },
      sig
    );

    bbEngine.installed = true;
    bbEngine.phase = bbEngine.streaming ? "streaming" : "armed";
    if (hasActiveChatSession(ctx) && !bbEngine.streaming) {
      beginBlackBoxChatSession();
    }
    log("已启用轻量崩溃监测（进聊驻留+流式生成 · 零草稿存储）");
    return true;
  }

  function uninstallBlackBoxHooks() {
    reloadTrace.reset();
    stopBlackBoxChatSession({ silentUi: true });
    stopBlackBoxStreamSession("disabled", { silentUi: true });
    if (!bbEngine.installed) {
      bbEngine.phase = "disabled";
      return;
    }
    const es = bbEngine.source;
    bbEngine.source = null;
    if (es) {
      const removeFn = es.removeListener || es.off;
      if (typeof removeFn === "function") {
        for (const [key, fn] of bbEngine.subList) {
          try { removeFn.call(es, key, fn); } catch (_) {}
        }
      }
    }
    bbEngine.subList = [];
    bbEngine.winAbort?.abort();
    bbEngine.winAbort = null;
    bbEngine.installed = false;
    bbEngine.phase = "disabled";
    log("已停用轻量流式崩溃监测");
  }

  function setBlackBoxEnabled(enabled) {
    state.blackboxEnabled = Boolean(enabled);
    saveJsonPref(STORAGE_KEY_BB_PREF, { enabled: state.blackboxEnabled });
    if (state.blackboxEnabled) {
      installBlackBoxHooks();
    } else {
      uninstallBlackBoxHooks();
    }
    updateBlackBoxUi();
    updateLiveTleUi();
    updateMinPill();
    updateTabBadges();
  }

  function buildCrashAutopsyMarkdown(c) {
    if (!c) return "";
    const risks = c.risks || {};
    const titleKind = c.phase === "chat" ? "聊天监测中断记录" : "生成监测中断记录";
    const lines = [
      `# SillyTavern ${titleKind} (v${c.version || "未知"})`,
      `监测开始时间：${c.startedTimeStr || "-"} | 重载检出时间：${c.recoveredAt || "-"} | 角色：${c.charName || "-"} | 聊天：${c.chatId || "-"}`,
      "",
      "## 中断线索",
      "- " + blackBoxPhase(c) + " · " + ({hidden:"后台",visible:"前台"}[c.visibilityState] || "可见性未知") +
        " · 缺少结束信号无法区分手动关闭和闪退。",
      ...(c.phase === "tail" ? ["- 收尾新增 iframe " + (c.iframeRebuilds - c.tailStartFrames) +
        " · 收尾及跨界最长帧间隔 " + c.tailMaxGapMs + " ms"] : []),
      ...(c.lastChars != null ? ["- 末楼原文长度 " + c.lastChars + "（JS 字符串长度，不代表模型 Token 数）"] : []),
      ...(c.fadeClass != null ? ["- 聊天区 TLE 渐隐样式标记 " + (c.fadeClass ? "有" : "无")] : []),
      `- ${c.crashType}`,
      "",
      "## 监测观察",
      ...(c.suspects || []).map((s) => `- ${s}`),
      "",
      "## 最后一次轻量心跳快照",
      ...(c.renderSettings ? ["- 开始时配置 · " + describeSettings(c.renderSettings, c.ttHost).replaceAll("\n", " / ")] : []),
      ...[["开始时", c.initialTest], ["最后心跳", c.activeTest]].filter(([, t]) => t).map(([when, t]) =>
        "- " + when + " · 对照测试 " + t.at + " · " +
          ({read:"滑动",wait:"等待首块",stream:"流式",tail:"收尾"}[t.phase] || "阶段未知")),
      `- 监测时长：${fmtShort(c.durationMs)} · 收到 Token 事件：${c.tokenCount || 0} 次`,
      `- JS 堆内存：开始 ${c.heapStartMB ?? "N/A"} MB → 峰值 ${c.heapPeakMB ?? "N/A"} MB → 最后 ${c.heapLastMB ?? "N/A"} MB${c.memDelta !== null ? ` (${c.memDelta >= 0 ? "+" : ""}${c.memDelta} MB)` : ""}`,
      `- 楼层与高频重建：总楼层 ${c.totalFloors ?? "-"} · 实装 ${c.mountedMesLast ?? "-"} 楼 · iframe ${c.iframeCount ?? 0} 个（新增 ${c.iframeRebuilds ?? 0} 个、移动 ${c.iframeMoves ?? "-"} 次、来源变更 ${c.iframeWrites ?? "-"} 次、加载 ${c.iframeLoads ?? "-"} 次、重复加载 ${c.repeatLoads ?? "-"} 次）· style 重建 ${c.styleRebuilds ?? 0} 次 · DOM 变动 ${c.domMutations ?? 0} 次`,
      `- 前台主线程冻结：单帧最长 ${fmtShort(c.maxFrameGapMs)} · ≥250ms 冻结 ${c.freezeCount ?? 0} 次（后台节流样本 ${c.bgThrottleSamples ?? 0} 次，已排除）`,
      `- 探针自身开销：启动扫描 ${typeof c.probeMetrics?.startScanMs === "number" ? fmtShort(c.probeMetrics.startScanMs) : "未记录"} · RAF ${c.probeMetrics?.rafFrames ?? "unavailable"}帧/${c.probeMetrics?.rafCallbackTotalMs ?? "unavailable"}ms(最大 ${c.probeMetrics?.rafCallbackMaxMs ?? "unavailable"}ms) · MO ${c.probeMetrics?.moCallbacks ?? "unavailable"}次/${c.probeMetrics?.moCallbackTotalMs ?? "unavailable"}ms(最大 ${c.probeMetrics?.moCallbackMaxMs ?? "unavailable"}ms) · 心跳 ${c.probeMetrics?.pulseFlushes ?? "unavailable"}次/${c.probeMetrics?.pulseFlushTotalMs ?? "unavailable"}ms`,
      c.riskScanStatus && c.riskScanStatus !== "complete"
        ? "- 显示正则/监听器静态风险：聊天稳定前的详细扫描尚未完成（未知，非 0 条）。"
        : `- 生效显示正则：全局 ${risks.counts?.global ?? 0} 条 / 角色卡自带 ${risks.counts?.character ?? 0} 条 / 预设自带 ${risks.counts?.preset ?? 0} 条 | 助手流式设置=${risks.managed ? "TT 托管，未推断生效" : risks.thAllowStreaming ? "开启，运行状态待核实" : "未检测到开启"} | 小白X渲染=${risks.lwbRender ? "开" : "关"} | 抽样毛玻璃=${risks.backdropCount ?? 0} 处`,
    ];

    if ((risks.redosRisks || []).length > 0) {
      lines.push("", "## 高危回溯特征正则（疑似 ReDoS）");
      for (const r of risks.redosRisks) {
        lines.push(`- [${r.scope}] ${r.name}：${r.reason}`);
      }
    }

    const renderGroups = displayRenderRiskGroups(risks);
    if (renderGroups.length) {
      lines.push("", "## 显示正则替换模板（静态检查）");
      for (const group of renderGroups) lines.push("- " + formatDisplayRenderRiskGroup(group));
    }

    if (Object.keys(risks.streamListeners || {}).length > 0) {
      lines.push("", "## 流式高频事件监听器归属");
      for (const [ev, owners] of Object.entries(risks.streamListeners)) {
        lines.push(`- ${describeEventName(ev)} (${owners.length} 个)：${owners.join("；")}`);
      }
    }

    if ((c.errors || []).length > 0) {
      lines.push("", "## 监测期捕获的 JS 报错");
      for (const e of c.errors) {
        lines.push(`- [${e.time}] ${e.message}${e.source ? ` (${e.source})` : ""}`);
      }
    }

    return lines.join("\n");
  }

  function updateBlackBoxUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!panel || state.minimized || panel.style?.display === "none" || isTracingActive()) return;
    const root = panel?.__tiRoot;
    if (!root) return;

    const chk = root.querySelector(".lt-bb-chk");
    const badge = root.querySelector(".lt-bb-badge");
    const status = root.querySelector(".lt-bb-status");
    const reloadArea = root.querySelector(".lt-bb-reloads");
    const reloads = reloadTrace.records();
    const crashArea = root.querySelector(".lt-bb-crash-area");
    const riskArea = root.querySelector(".lt-bb-risk-area");

    if (chk) chk.checked = state.blackboxEnabled;
    if (badge) {
      if (state.recoveredCrash) {
        badge.textContent = "有中断记录";
        badge.className = notableInterruption(state.recoveredCrash) ? "lt-badge-pill warn" : "lt-badge-pill";
      } else if (reloads.length) {
        badge.textContent = "重载线索 " + reloads.length;
        badge.className = "lt-badge-pill";
      } else if (bbEngine.streaming) {
        badge.textContent = bbEngine.tailTimer !== null ? "收尾采集中" : "生成采集中";
        badge.className = "lt-badge-pill on";
      } else if (bbEngine.installed && state.blackboxEnabled && bbEngine.chatWatching) {
        badge.textContent = "聊天监测中";
        badge.className = "lt-badge-pill on";
      } else if (bbEngine.installed && state.blackboxEnabled) {
        badge.textContent = "已待命";
        badge.className = "lt-badge-pill on";
      } else {
        badge.textContent = "未开启";
        badge.className = "lt-badge-pill";
      }
    }

    if (status) {
      if (bbEngine.streaming && bbEngine.pulse) {
        status.textContent = `${blackBoxPhase(bbEngine.pulse)} · Token ${bbEngine.pulse.tokenCount} 次 · 最长帧冻结 ${fmtShort(bbEngine.pulse.maxFrameGapMs)} · iframe 新增 ${bbEngine.pulse.iframeRebuilds} 次`;
      } else if (!state.blackboxEnabled) {
        status.textContent = "关闭状态（零后台开销 · 无 RAF/心跳/DOM监听）";
      } else if (bbEngine.chatWatching && bbEngine.chatMeta) {
        const cm = bbEngine.chatMeta;
        status.textContent = `进聊监测中（零 RAF ·「${cm.charName || "未知"}」）· 发送/流式时自动升级高频采样${cm.heapLastMB !== null ? ` · 堆 ${cm.heapLastMB}MB` : ""}`;
      } else if (state.lastGenHealth) {
        const h = state.lastGenHealth;
        const pm = h.probeMetrics;
        const costHint = pm ? `${typeof pm.startScanMs === "number" ? ` · 启动扫描 ${fmtShort(pm.startScanMs)}` : ""} · 探针心跳 ${pm.pulseFlushes}次/${fmtShort(pm.pulseFlushTotalMs)}` : "";
        status.textContent = `已待命（无活动采样）· 上次监测(${h.endedReason}) ${fmtShort(h.durationMs)}/${h.tokenCount}块 · 冻结 ${fmtShort(h.maxFrameGapMs)}${h.heapPeakMB !== null ? ` · 峰堆 ${h.heapPeakMB}MB` : ""}${costHint}`;
      } else {
        status.textContent = "已待命 · 进入聊天即轻量监测，生成开始或收到流式块后每 1.5 秒高频采样";
      }
    }

    if (status && (bbEngine.storageFailed || reloadTrace.failed())) status.textContent += " · 本机存储更新失败，重启后记录可能不同";
    if (reloadArea) {
      reloadArea.hidden = !reloads.length;
      if (reloads.length) {
        reloadArea.querySelector(".lt-bb-reload-summary").textContent = "最近 " + reloads.length + " 条 · " + reloadSummary(reloads[0]);
      }
    }
    if (crashArea) {
      const c = state.recoveredCrash;
      if (!c) {
        crashArea.style.display = "none";
        crashArea.innerHTML = "";
      } else {
        crashArea.style.display = "flex";
        const suspectsHtml = (c.suspects || [])
          .map((s) => `<div style="margin:2px 0;">• ${esc(s)}</div>`)
          .join("");

        crashArea.innerHTML = `
          <div class="lt-crash-title">监测中断 · ${esc(blackBoxPhase(c))}（${esc(c.startedTimeStr || "-")} · ${esc(c.charName || "-")}）</div>
          <div style="font-size:12px;">${esc(c.crashType)}</div>
          <div class="lt-crash-suspects">${suspectsHtml}</div>
          <div style="font-size:12px;opacity:.88;">
            持续 ${fmtShort(c.durationMs)} · 实装 ${c.mountedMesLast ?? "-"} 楼 · iframe 新增 ${c.iframeRebuilds ?? 0} 次 · 最长冻结 ${fmtShort(c.maxFrameGapMs)}${c.heapPeakMB !== null ? ` · 峰值堆 ${c.heapPeakMB}MB` : ""}
          </div>
          <div class="lt-row" style="margin-top:4px;">
            <button type="button" class="lt-btn primary lt-bb-copy-report" style="flex:1;">复制中断记录</button>
            <button type="button" class="lt-btn lt-bb-dismiss">清除</button>
          </div>
        `;

        crashArea.querySelector(".lt-bb-copy-report")?.addEventListener("click", (e) => {
          const btn = e.currentTarget;
          copyTextSafe(buildCrashAutopsyMarkdown(c)).then(() => {
            const old = btn.textContent;
            btn.textContent = "报告已复制 ✔";
            WIN.setTimeout(() => { if (btn.isConnected) btn.textContent = old; }, 1400);
          });
        });

        crashArea.querySelector(".lt-bb-dismiss")?.addEventListener("click", () => {
          state.recoveredCrash = null;
          removeStoredKey(STORAGE_KEY_BB_CRASH);
          updateBlackBoxUi();
    updateLiveTleUi();
          updateMinPill();
        });
      }
    }

    if (riskArea) {
      const r = state.preCrashAudit;
      if (!r) {
        riskArea.style.display = "none";
        riskArea.innerHTML = "";
      } else {
        riskArea.style.display = "block";
        const warnings = [];
        if (r.thAllowStreaming) warnings.push("酒馆助手配置允许流式渲染，可对照实际 iframe 加载频率。");
        if (r.redosRisks.length > 0) {
          warnings.push(
            `⚠️ 发现 ${r.redosRisks.length} 条疑似回溯风险正则（静态检查） · ${r.redosRisks.slice(0, 4).map((x) => `${x.scope}「${x.name}」`).join("、")}`
          );
        }
        const renderNotes = [];
        for (const group of displayRenderRiskGroups(r)) {
          const line = formatDisplayRenderRiskGroup(group);
          if (group.level === "high" || group.level === "medium") warnings.push("⚠️ " + line);
          else renderNotes.push(line);
        }
        if (r.backdropCount >= 4) {
          warnings.push(`⚠️ 最近楼层抽样检测到 ${r.backdropCount} 处毛玻璃(backdrop-filter)，会额外放大 GPU 图层显存占用`);
        }
        const streamSummary = Object.entries(r.streamListeners || {})
          .map(([ev, arr]) => `${describeEventShort(ev)}×${arr.length}`)
          .join(" · ");

        riskArea.innerHTML = `
          <div style="font-weight:700;margin-bottom:3px;">当前流式崩溃风险预检</div>
          <div>生效显示正则：全局 <b>${r.counts.global}</b> · 角色卡自带 <b>${r.counts.character}</b> · 预设自带 <b>${r.counts.preset}</b></div>
          <div>流式高频监听：${streamSummary ? esc(streamSummary) : "无额外高频流式监听"}</div>
          ${warnings.length ? `<div style="margin-top:4px;color:#fbbf24;">${warnings.map((w) => `<div>${esc(w)}</div>`).join("")}</div>` : `<div style="margin-top:3px;color:#34d399;">未检测到明显高危流式卡片或回溯正则</div>`}
          ${renderNotes.length ? `<div style="margin-top:4px;">${renderNotes.map(w => `<div>${esc(w)}</div>`).join("")}</div>` : ""}
        `;
      }
    }
  }

  function renderSummaryBox(summaryEl) {
    if (!summaryEl) return;
    if (state.records.length === 0) {
      summaryEl.style.display = "none";
      return;
    }

    summaryEl.style.display = "flex";
    const base = state.records[0];
    const latest = state.records[state.records.length - 1];
    const n = state.records.length;

    let sumEvent = 0;
    let sumPaint = 0;
    let sumSettle = 0;
    let fastest = state.records[0];
    for (const r of state.records) {
      sumEvent += r.eventMs;
      sumPaint += r.paintMs;
      sumSettle += r.settleMs;
      if (r.paintMs < fastest.paintMs) fastest = r;
    }

    let deltaHtml = "";
    if (n >= 2 && base.paintMs > 0) {
      const pct = ((latest.paintMs - base.paintMs) / base.paintMs) * 100;
      const sign = pct > 0 ? "+" : "";
      const cls = pct <= 0 ? "lt-delta-good" : "lt-delta-bad";
      deltaHtml = `<span class="${cls}">#${latest.index} 较 #${base.index} ${sign}${pct.toFixed(1)}%</span>`;
    }

    summaryEl.innerHTML = `
      <div class="lt-section-label">测速对比汇总（共 ${n} 次）</div>
      <div class="lt-summary-row">
        <div class="lt-summary-head">
          <span>均值 · 最快 #${fastest.index} (${fmtShort(fastest.paintMs)})</span>
          ${deltaHtml}
        </div>
        <div>
          平均事件 <span class="lt-mono lt-c1">${fmtShort(sumEvent / n)}</span> ·
          平均绘制 <span class="lt-mono lt-c2">${fmtShort(sumPaint / n)}</span> ·
          平均稳定 <span class="lt-mono lt-c3">${fmtShort(sumSettle / n)}</span>
        </div>
      </div>
    `;
  }

  function formatBlackholeExecutionLabel(s) {
    if (s?.executionState?.statusLabel) return s.executionState.statusLabel;
    if (s?.isStealthActivated) return "按需待命";
    return s?.enabled ? "宿主已开启" : "未开启";
  }

  function describeBlackholeUnknownItem(s) {
    if (s?.executionState?.canBeInvokedOnDemandByParent) {
      return {
        pillText: "由父脚本按需调用",
        pillClass: "lt-pill-info",
        plainText:
          "请保持酒馆助手里的开关关闭，不要手动打开；它只在父脚本内部开启对应功能时才运行。无需在此手动核验，怀疑卡顿时到上方「测速诊断」测一次切聊即可。",
        mdAdvice:
          "操作建议：请保持酒馆助手界面开关关闭（不要手动打开）；实际是否运行以父脚本内部功能设置为准，无需在雷达中手动核验。",
      };
    }
    if (s?.verification?.status === "stale_fingerprint") {
      return {
        pillText: "源码已更新 · 重新扫描",
        pillClass: "lt-pill-warn",
        plainText:
          "脚本源码与旧已核验版本不同，本次已自动按最新源码重新扫描；如上方无高危性能红标提示，可正常使用。",
        mdAdvice:
          "操作建议：旧核验指纹已自动失效，请以本次最新扫描分级或实测切聊耗时为准。",
      };
    }
    const reasonsJoined = (s?.unknownReasons || []).join(" ");
    if (
      (s?.blackboxInfo && s.blackboxInfo.status !== "unpacked") ||
      /远端|黑盒未能解包/.test(reasonsJoined)
    ) {
      return {
        pillText: "远端/加密代码 · 静态不可见",
        pillClass: "lt-pill-warn",
        plainText:
          "源码经压缩加密或从远端动态拉取，静态扫描看不到完整内部逻辑；想确认是否影响速度，请到上方「测速诊断」页测一次切聊。",
        mdAdvice:
          "操作建议：静态扫描无法完全查看远端或未解包黑盒代码，建议通过「测速诊断」实测切聊耗时判断。",
      };
    }
    const hasUnverifiedClue = Boolean(
      (s?.unknownReasons || []).some((r) => /尚未验证实际调用|调用链未证实/.test(r))
    );
    if (hasUnverifiedClue) {
      return {
        pillText: "静态线索 · 可测速确认",
        pillClass: "lt-pill-info",
        plainText:
          "仅看源码无法证实切聊时一定会执行该段遍历；想确认它到底卡不卡，点上方「测一次」切个长聊天，看慢监听结果里有没有它即可（没上榜就可以放心忽略）。",
        mdAdvice:
          "操作建议：静态扫描无法证实切聊时一定触发；如需确认实际开销，请在「测速诊断」页切换长聊天实测一次，未出现在慢监听名单即可忽略。",
      };
    }
    if (s?.enabled && s?.executionState?.isCompositeScript) {
      return {
        pillText: "多模块合成包",
        pillClass: "lt-pill-info",
        plainText:
          "单文件内含多个子功能模块，实际哪些在运行以该脚本自身设置面板为准；无需在此核验，怀疑卡顿请到「测速诊断」测一次切聊。",
        mdAdvice:
          "操作建议：仅说明该文件包含多个子模块声明，实际运行模块以脚本自身设置为准；可结合切聊测速判断是否拖慢速度。",
      };
    }
    return {
      pillText: "静态边界说明",
      pillClass: "lt-pill-info",
      plainText:
        "静态扫描无法确认运行态实际开销，并非报错；如需确认是否拖慢速度，请到上方「测速诊断」页测一次切聊，或点击「复制清单」发给 AI 解读。",
      mdAdvice:
        "操作建议：静态扫描无法确认运行态开销，建议结合「测速诊断」切聊实测判断。",
    };
  }

  function buildBlackholeMarkdown() {
    const rep = state.blackholeReport;
    const rxAlerts = blackholeRadar.getRegexTrippedAlerts();
    const lines = [
      `# Freesia Turbo 性能黑洞雷达体检报告 (v${VERSION} · Radar ${rep?.radarVersion || RADAR_VERSION})`,
      `扫描时间：${rep?.scannedAt || nowTimeStr()}`,
      `> 💡 **阅读与排查指南（可直接把本报告整段发给 AI 分析）**：优先关注「🔥 已实锤熔断正则」与「第一部分：高危静态风险」；「第二部分」为扩展兼容/改设置行为提示，不等于卡顿；「第六部分」是纯静态扫描的能力边界说明，**不要去手动打开标着“按需加载·保持关闭”的子脚本**。如需确认某个脚本到底卡不卡，可在「测速诊断」页点「测一次」切个长聊天做实测印证。`,
      "",
    ];
    if (rep?.sourceDiagnostics?.length) {
      const coverageLabel = rep.sourceCoverageMode === "explicit"
        ? "显式脚本树（范围由调用方限定）"
        : rep.sourceCoverageComplete ? "脚本树完整；不含运行时远程源码" : "部分来源未确认";
      lines.push(`## 扫描来源覆盖（${coverageLabel}）`);
      lines.push(`扫描脚本：${rep.totalScriptsScanned || 0} 个 · 来源顶层重复项去重：${rep.sourceDuplicateCount || 0} 个`);
      for (const source of rep.sourceDiagnostics) {
        const status = {
          read: "读取成功",
          empty: "读取成功（为空）",
          "not-exposed": "Context 未暴露",
          "api-unavailable": "API 不可用",
          "async-unsupported": "异步来源未读取",
          "invalid-shape": "返回格式异常",
          error: "读取失败",
        }[source.status] || source.status;
        lines.push(`- ${source.source}：${status} · ${source.count || 0} 个顶层节点${Number.isInteger(source.scriptCount) ? " · 展开 " + source.scriptCount + " 个脚本（去重前）" : ""}${source.detail ? " · " + source.detail : ""}`);
      }
      lines.push("");
    }
    if (rxAlerts.length > 0) {
      lines.push(`## 🔥 已实锤熔断的卡死风险正则 (${rxAlerts.length} 条)`);
      for (const r of rxAlerts) {
        lines.push(`- **${r.label}**（${r.reason} · 拦截 ${r.trips} 次）${r.isMarkedMandatory ? " [⚠️ 标题含「必开/强制」但已实锤卡死]" : ""}`);
      }
      lines.push("");
    }
    if (rep?.combination) lines.push("## 组合体检", ...combinationLines(rep.combination).map(line => "- " + line), "");
    const rxHtmlRisks = Array.isArray(rep?.regexHtmlRisks) ? rep.regexHtmlRisks : [];
    if (rxHtmlRisks.length > 0) {
      const { risks, info } = groupRegexResults(rxHtmlRisks);
      lines.push(`## 正则检测（匹配与渲染分别判断） (风险 ${risks.length} 条 · 仅供参考 ${info.length} 条)`);
      for (const rx of rxHtmlRisks) {
        const cleanReasons = (rx.reasons || []).map((s) => String(s || "").trim().replace(/[。；;]+$/, "")).filter(Boolean);
        lines.push(
          `- **[${String(rx.riskLevel || "medium").toUpperCase()}] ${rx.scope} → ${rx.name}**（${(rx.replaceLength / 1024).toFixed(1)}KB${rx.runOnEdit ? " · runOnEdit" : ""}）| 特征：${(rx.tags || []).join("、")}${cleanReasons.length ? ` | 说明：${cleanReasons.join("；")}` : ""}${rx.scopeContext?.note ? " | 作用范围：" + rx.scopeContext.note : ""}${rx.measuredSamples > 0 ? " | 匹配最坏 " + formatRegexMs(rx.worstMs, 2) : " | 未完成匹配压测"}${rx.regexRiskLevel && rx.renderRiskLevel ? " | 匹配 [" + rx.regexRiskLevel.toUpperCase() + "] / 渲染 [" + rx.renderRiskLevel.toUpperCase() + "]" : ""}`
        );
      }
      lines.push("");
    }
    if (rep?.folderSummaries?.length) {
      lines.push(`## 📦 脚本文件夹汇总 (${rep.folderSummaries.length} 个文件夹 / ${rep.totalScriptsScanned} 个脚本)`);
      for (const f of rep.folderSummaries) {
        const standbyTxt = (f.onDemandStandbyScripts ?? f.stealthActivatableScripts ?? 0) > 0
          ? ` · 按需待命/可被父脚本拉起 ${f.onDemandStandbyScripts ?? f.stealthActivatableScripts}`
          : "";
        const verifiedTxt = f.verifiedNormalScripts ? ` · 已核验正常 ${f.verifiedNormalScripts}` : "";
        lines.push(
          `- **${f.folder}**：共 ${f.totalScripts} 脚本（宿主已开启 ${f.enabledScripts}${standbyTxt}${verifiedTxt} · 黑盒 ${f.blackboxScripts} · 合成包 ${f.multiBundleScripts ?? 0}）| 体积 ${(f.apparentCharsTotal / 1024).toFixed(1)}KB → 解包 ${(f.unpackedCharsTotal / 1024).toFixed(1)}KB | 静态声明 Observer=${f.allMoDeclaredTotal ?? f.allMoTotal ?? 0}(已开启脚本静态声明${f.enabledMoDeclaredTotal ?? f.enabledMoTotal ?? 0}，运行态活跃数未知) · setInterval=${f.allIntervalTotal ?? 0} · backdrop-filter声明=${f.allBackdropTotal ?? 0}`
        );
      }
      lines.push("");
    }

    const activeHighPerf = rep?.activeHighPerfIssues || rep?.activeBlackholes || [];
    const compatSecList = rep?.compatibilityAndSecurityRisks || [];
    const activeLightNotices = rep?.activeLightNotices || [];
    const verifiedNormal = rep?.verifiedNormalScripts || [];
    const disabledPrecheck = rep?.disabledPrecheckScripts || rep?.disabledFlaggedScripts || [];
    const unknownPending = rep?.unknownOrPendingVerification || [];

    // 第一部分：已启用脚本的高危静态风险
    lines.push(`## 第一部分：已启用脚本的高危静态风险 (${activeHighPerf.length} 个)`);
    if (activeHighPerf.length === 0) {
      lines.push("- 当前已启用脚本未命中高危静态风险规则，不代表无运行态开销。");
    } else {
      for (const s of activeHighPerf) {
        const perfTags = s.performanceRisk?.tags?.length ? s.performanceRisk.tags : s.riskTags || [];
        const perfFacts = s.performanceRisk?.facts?.length ? s.performanceRisk.facts : s.facts || [];
        lines.push(
          `- **[${String(s.performanceRisk?.level || s.severity || "high").toUpperCase()}] ${s.folder} → ${s.name}**（状态：${formatBlackholeExecutionLabel(s)} · ${(s.unpackedChars / 1024).toFixed(1)}KB · 性能标签：${perfTags.join("、")}）`
        );
        for (const fact of perfFacts) lines.push(`  - 静态性能线索：${fact}`);
        for (const rf of s.resourceDependencies?.facts || []) lines.push(`  - 资源与外部依赖：${rf}`);
        if (s.staticRiskScenes?.length) lines.push(`  - 可能涉及：${s.staticRiskScenes.join("、")}（静态归类）`);
        for (const ev of s.performanceRisk?.evidenceChains || []) {
          lines.push(
            `  - 证据链[${ev.confidence}]：事件=${ev.event} | 触发=${ev.triggerCondition} | 回调=${ev.callbackName} | 操作=${(ev.callbackOperations || []).join("；")} | 启用路径=${ev.inActivePath} | 按需条件=${ev.onDemandCondition} | 调用链=${ev.callChainVerified ? "已验证" : "未验证"} | 结论=${ev.conclusion}`
          );
        }
        if (s.benchmarkNote) lines.push(`  - 实测交叉校验：${s.benchmarkNote}`);
      }
    }
    lines.push("");

    // 第二部分：兼容性与安全风险（独立展示，不与性能风险混合）
    lines.push(`## 第二部分：兼容性与安全风险 (${compatSecList.length} 个 · 独立于性能评估)`);
    if (compatSecList.length === 0) {
      lines.push("- 当前运行中脚本未检测到明显的兼容性劫持或安全行为风险。");
    } else {
      for (const s of compatSecList) {
        const cTags = s.compatibilityRisk?.tags || [];
        const sTags = s.securityRisk?.tags || [];
        const tagLine = [
          cTags.length ? `兼容性：${cTags.join("、")}` : "",
          sTags.length ? `安全/行为：${sTags.join("、")}` : "",
        ].filter(Boolean).join(" | ");
        const perfLvl = String(s.performanceRisk?.level || "none").toUpperCase();
        const isStandby = Boolean(s.executionState?.canBeInvokedOnDemandByParent);
        const perfBadgeText = isStandby
          ? (perfLvl === "NONE" ? "静态性能预检：NONE" : `静态性能预检：${perfLvl}（当前未证实运行）`)
          : `性能评级：${perfLvl}`;
        lines.push(
          `- **${s.folder} → ${s.name}**（状态：${formatBlackholeExecutionLabel(s)} · ${perfBadgeText} · ${tagLine}）`
        );
        const printedSec2 = new Set();
        if (s.executionState?.statusDetail && isStandby) {
          lines.push(`  - 状态说明：${s.executionState.statusDetail}`);
          printedSec2.add(s.executionState.statusDetail);
        }
        for (const fact of s.compatibilityRisk?.facts || []) {
          if (printedSec2.has(fact)) continue;
          printedSec2.add(fact);
          lines.push(`  - 兼容性风险：${fact}`);
        }
        for (const fact of s.securityRisk?.facts || []) {
          if (printedSec2.has(fact)) continue;
          printedSec2.add(fact);
          lines.push(`  - 安全及行为风险：${fact}`);
        }
      }
    }
    lines.push("");

    // 第三部分：已启用脚本的静态留意项
    lines.push(`## 第三部分：已启用脚本的静态留意项 (${activeLightNotices.length} 个 · 存在轻度静态线索，尚未发现明显实际性能问题)`);
    if (activeLightNotices.length === 0) {
      lines.push("- 无。");
    } else {
      for (const s of activeLightNotices) {
        const perfTags = s.performanceRisk?.tags?.length ? s.performanceRisk.tags : s.riskTags || [];
        const perfFacts = s.performanceRisk?.facts?.length ? s.performanceRisk.facts : s.facts || [];
        lines.push(
          `- **[NOTICE] ${s.folder} → ${s.name}**（状态：${formatBlackholeExecutionLabel(s)} · ${(s.unpackedChars / 1024).toFixed(1)}KB · 线索：${perfTags.join("、")}）`
        );
        for (const fact of perfFacts) lines.push(`  - 说明：${fact}`);
        for (const rf of s.resourceDependencies?.facts || []) lines.push(`  - 资源与外部依赖：${rf}`);
        if (s.benchmarkNote) lines.push(`  - 实测交叉校验：${s.benchmarkNote}`);
      }
    }
    lines.push("");

    // 第四部分：已核验正常
    lines.push(`## 第四部分：已核验正常 (${verifiedNormal.length} 个 · 源码 SHA-256 指纹匹配，无明显性能负担)`);
    if (verifiedNormal.length === 0) {
      lines.push("- 本次扫描未命中已核验指纹记录。");
    } else {
      for (const s of verifiedNormal) {
        const rec = s.verification?.record;
        lines.push(
          `- **[已核验正常] ${s.folder} → ${s.name}**（状态：${formatBlackholeExecutionLabel(s)} · 版本：${rec?.version || "未知"} · SHA-256：\`${String(s.sourceSha256 || "").slice(0, 16)}…\`）`
        );
        if (rec?.basis) lines.push(`  - 核验依据：${rec.basis}`);
        if (rec?.verifiedAt) lines.push(`  - 核验时间：${rec.verifiedAt} · 适用范围：${rec.scope || "仅当前源码指纹"}`);
      }
    }
    lines.push("");

    // 第五部分：未开启脚本静态预检
    lines.push(`## 第五部分：未开启脚本静态预检 (${disabledPrecheck.length} 个 · 当前未开启，仅作开启前风险提示)`);
    if (disabledPrecheck.length === 0) {
      lines.push("- 无需要开启前预警的未开启脚本。");
    } else {
      for (const s of disabledPrecheck) {
        const parts = [];
        if (s.performanceRisk?.tags?.length) parts.push(`性能预检：${s.performanceRisk.tags.join("、")}`);
        if (s.compatibilityRisk?.tags?.length) parts.push(`兼容性预检：${s.compatibilityRisk.tags.join("、")}`);
        if (s.securityRisk?.tags?.length) parts.push(`安全/行为预检：${s.securityRisk.tags.join("、")}`);
        lines.push(
          `- **[未开启·开启前预检] ${s.folder} → ${s.name}**（状态：未开启 · ${(s.unpackedChars / 1024).toFixed(1)}KB · ${parts.join(" | ")}）`
        );
        for (const fact of [
          ...(s.performanceRisk?.facts || []),
          ...(s.compatibilityRisk?.facts || []),
          ...(s.securityRisk?.facts || []),
        ]) {
          lines.push(`  - 静态提示：${fact}`);
        }
      }
    }
    lines.push("");

    // 第六部分：未知及待核验
    lines.push(`## 第六部分：未知及待核验 (${unknownPending.length} 个 · 纯静态扫描边界说明，无需在此手动核验)`);
    if (unknownPending.length === 0) {
      lines.push("- 无证据不足或待核验项目。");
    } else {
      for (const s of unknownPending) {
        const desc = describeBlackholeUnknownItem(s);
        const reasons = [];
        if (s.executionState?.canBeInvokedOnDemandByParent) {
          reasons.push(s.executionState.statusDetail);
        } else if (s.enabled && s.executionState?.isCompositeScript) {
          reasons.push(s.executionState.statusDetail);
        }
        for (const r of s.unknownReasons || []) {
          if (!reasons.includes(r)) reasons.push(r);
        }
        lines.push(
          `- **[${desc.pillText}] ${s.folder} → ${s.name}**（状态：${formatBlackholeExecutionLabel(s)} · ${(s.unpackedChars / 1024).toFixed(1)}KB）`
        );
        for (const reason of reasons) lines.push(`  - 静态边界：${reason}`);
        lines.push(`  - ${desc.mdAdvice}`);
      }
    }
    lines.push("");

    const unflagged = rep?.unflaggedScripts || [];
    lines.push(`## 第七部分：未命中当前风险规则（${unflagged.length} 个 · 不代表绝对安全）`);
    if (unflagged.length === 0) lines.push("- 无。");
    else {
      for (const script of unflagged) {
        lines.push(`- **${script.folder} → ${script.name}**（${script.enabled ? "已启用" : "未启用"} · Observer ${script.moCount || 0} · 事件订阅 ${script.eventSubscriptionCount || 0} · setInterval ${script.intervalCount || 0} · 独立 IIFE ${script.bundleInfo?.iifeCount || 0}）`);
      }
    }
    lines.push("");
    const allScripts = rep?.allScriptReports || [];
    lines.push(`## 第八部分：完整扫描清单（${allScripts.length} 个 · 包含所有未命中风险规则的脚本）`);
    if (allScripts.length === 0) lines.push("- 本次没有读取到脚本条目；请先核对上方来源覆盖状态。");
    else {
      const reportedResources = new Set([...activeHighPerf, ...activeLightNotices]);
      for (const script of allScripts) {
        const perf = script.performanceRisk?.level || "none";
        const tags = [
          ...(script.performanceRisk?.tags || []),
          ...(script.compatibilityRisk?.tags || []),
          ...(script.securityRisk?.tags || []),
        ];
        const eventChains = (script.eventSubscriptions || []).map((x) =>
          x.events.join("/") + "：" + [x.callbackName, ...(x.calledNames || []).filter((name) => name !== x.callbackName)].filter(Boolean).join(" → ")
        ).join("；");
        lines.push(`- **${script.folder} → ${script.name}**（来源：${script.origin || "未知"} · ${script.enabled ? "已启用" : "未启用"} · 性能：${perf} · Observer ${script.moCount || 0} · 事件 ${script.eventSubscriptionCount || 0} · setInterval ${script.intervalCount || 0} · IIFE ${script.bundleInfo?.iifeCount || 0}）${tags.length ? " — " + tags.join("、") : " — 未命中当前风险规则"}${eventChains ? " | 事件调用链：" + eventChains : ""}`);
        if (observerSummary(script)) lines.push("  - " + observerSummary(script));
        if (!reportedResources.has(script)) {
          for (const rf of script.resourceDependencies?.facts || []) lines.push("  - 资源与外部依赖：" + rf);
        }
      }
    }
    lines.push("");
    if (rep) lines.push("## 源码覆盖边界与操作场景", "- 本次只扫描读取到的脚本源码；远程加载的 Loader / Core / 功能包不在完整覆盖声明内。", ...allScripts.filter(s => s.dynamicSourceClues || (s.staticRiskScenes?.length && s.enabled)).map(s => `- ${s.folder} → ${s.name}：${s.staticRiskScenes?.join("、") || "未定位操作场景"}${s.dynamicSourceClues ? "；含动态代码加载线索，后续源码未核验" : ""}`), "");
    lines.push(`> ${rep?.disclaimer || "加速侠仅客观提示性能与行为线索，不会自动禁用任何脚本，是否处理完全由你决定。"}`);
    return lines.join("\n");
  }

  function renderBlackholeRadarUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "bench")) return;
    const root = panel?.__tiRoot;
    if (!root) return;
    const statusEl = root.querySelector(".lt-bh-status");
    const alertsEl = root.querySelector(".lt-bh-alerts");
    if (!alertsEl) return;
    let buildInventory;
    const wasOpen = alertsEl.querySelector(".lt-bh-inventory")?.open;

    const rxAlerts = blackholeRadar.getRegexTrippedAlerts();
    const rep = state.blackholeReport;
    const showFullRadar = Boolean(rep && state.blackholeRadarVisible);
    const bhMeta = {
      version: VERSION,
      radarVersion: rep?.radarVersion,
      scannedAt: rep?.scannedAt || nowTimeStr(),
      disclaimer: rep?.disclaimer,
    };
    const copyPayloads = [];
    const makeBhCopyBtn = (mdText, label = "复制") => {
      const idx = copyPayloads.length;
      copyPayloads.push(mdText);
      return `<button type="button" class="lt-btn lt-bh-copy-one" data-bh-copy-idx="${idx}" style="padding:1px 7px;font-size:11px;flex:0 0 auto;white-space:nowrap;align-self:flex-start;" title="复制此条检测报告">${esc(label)}</button>`;
    };
    const blocks = [];

    if (rxAlerts.length > 0) {
      blocks.push(
        `<div style="padding:6px 8px;border-radius:6px;background:rgba(239,68,68,.14);border:1px solid rgba(239,68,68,.42);font-size:12px;margin-top:4px;">
          <b>🔥 正则防卡死盾已拦截 ${rxAlerts.length} 条卡死正则（性能黑洞实锤）：</b>
          ${rxAlerts
            .map(
              (r) =>
                `<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-top:4px;"><span>• <b>${esc(r.label)}</b>（${esc(r.reason)} · 拦截 ${r.trips} 次）${r.isMarkedMandatory ? ' <span class="lt-dup-pill">含「必开」字样仍实锤卡死</span>' : ""}</span>${makeBhCopyBtn(formatSingleTrippedRegexMarkdown(r, bhMeta))}</div>`
            )
            .join("")}
          <div style="opacity:.82;margin-top:3px;">加速侠已保护酒馆不被冻死；是否停用对应美化/预设正则由你决定。</div>
        </div>`
      );
    }

    if (showFullRadar && rep?.combination) {
      blocks.push(`<div class="lt-diag-item"><b>组合体检</b><br>${combinationLines(rep.combination).map(line => esc(line)).join("<br>")}</div>`);
    }
    const rxHtmlRisks = showFullRadar && Array.isArray(rep?.regexHtmlRisks) ? rep.regexHtmlRisks : [];
    if (rxHtmlRisks.length > 0) {
      const renderRxRiskRow = (rx) => {
        const riskIcon = rx.riskLevel === "high" ? "🔴" : rx.riskLevel === "medium" ? "🟡" : "ℹ️";
        return `<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-top:4px;"><span>• ${riskIcon} <b>${esc(rx.scope)} → ${esc(rx.name)}</b>（${(rx.replaceLength / 1024).toFixed(1)}KB）<br><span style="opacity:.84;">${esc((rx.tags || []).join(" · "))}${rx.reasons?.length ? " — " + esc(rx.reasons[0]) : ""}${rx.scopeContext?.note ? " · " + esc(rx.scopeContext.note) : ""}</span></span>${makeBhCopyBtn(formatSingleRegexBlackholeMarkdown(rx, bhMeta))}</div>`;
      };
      const { risks, info } = groupRegexResults(rxHtmlRisks);
      const extraRxHtml = risks.length > 6
        ? `<details style="margin-top:5px;"><summary style="cursor:pointer;opacity:.88;">展开其余 ${risks.length - 6} 条正则检测报告</summary>${risks.slice(6).map(renderRxRiskRow).join("")}</details>`
        : "";
      if (risks.length) blocks.push(
        `<div style="padding:6px 8px;border-radius:6px;background:rgba(245,158,11,.13);border:1px solid rgba(245,158,11,.42);font-size:12px;margin-top:4px;">
          <b>正则风险（全局/预设/当前角色卡）· ${risks.length} 条</b>
          ${risks.slice(0, 6).map(renderRxRiskRow).join("")}
          ${extraRxHtml}
        </div>`
      );
      if (info.length) blocks.push(regexInfoDetails(info, renderRxRiskRow));
    }

    if (showFullRadar) {
      const activeHighPerf = rep.activeHighPerfIssues || rep.activeBlackholes || [];
      const compatSecList = rep.compatibilityAndSecurityRisks || [];
      const activeLightNotices = rep.activeLightNotices || [];
      const verifiedNormal = rep.verifiedNormalScripts || [];
      const disabledList = rep.disabledPrecheckScripts || rep.disabledFlaggedScripts || [];
      const unknownPending = rep.unknownOrPendingVerification || [];
      const unflagged = rep.unflaggedScripts || [];
      const allScripts = rep.allScriptReports || [];
      const sourceCoverageLabel = rep.sourceCoverageMode === "explicit"
        ? "显式脚本树（非全来源声明）"
        : rep.sourceCoverageComplete ? "全局/预设/角色已读取" : "部分来源未确认";
      if (statusEl) {
        statusEl.textContent = `扫描 ${rep.totalScriptsScanned} 个脚本 · 来源覆盖：${sourceCoverageLabel} · 🔴 高危 ${activeHighPerf.length} · 🛡️ 兼容/安全 ${compatSecList.length} · ℹ️ 留意 ${activeLightNotices.length} · ✅ 已核验 ${verifiedNormal.length} · 🧪 未开启预检 ${disabledList.length} · 💡 待核验 ${unknownPending.length} · 未命中规则 ${unflagged.length}`;
      }
      const sourceRows = (rep.sourceDiagnostics || []).map((source) => {
        const status = {
          read: "读取成功",
          empty: "读取成功（为空）",
          "not-exposed": "Context 未暴露",
          "api-unavailable": "API 不可用",
          "async-unsupported": "异步来源未读取",
          "invalid-shape": "返回格式异常",
          error: "读取失败",
        }[source.status] || source.status;
        return `<div style="padding:2px 0;">• <b>${esc(source.source)}</b>：${esc(status)} · ${Number(source.count) || 0} 个顶层节点${Number.isInteger(source.scriptCount) ? " · 展开 " + source.scriptCount + " 个脚本（去重前）" : ""}${source.detail ? " · " + esc(source.detail) : ""}</div>`;
      }).join("");
      blocks.push(`<div class="lt-info-tip" style="margin-top:4px;">🔎 <b>扫描覆盖：${sourceCoverageLabel === "显式脚本树（非全来源声明）" ? sourceCoverageLabel : rep.sourceCoverageComplete ? "全局 / 预设 / 角色三类来源均已读取" : "部分来源未能确认，不能视为全量扫描"}</b> · 去重 ${rep.sourceDuplicateCount || 0} 项</div>`);
      blocks.push(`<div class="lt-info-tip">完整覆盖仅指已读取脚本树，不包含远程 Loader / Core / 功能包或运行后动态加载代码。</div>`);
      blocks.push(`<details class="lt-diag-item" style="font-size:12px;margin-top:3px;"><summary>查看来源读取明细（${(rep.sourceDiagnostics || []).length} 项）</summary>${sourceRows}</details>`);
      blocks.push(
        `<div class="lt-info-tip" style="margin-top:4px;">💡 <b>怎么看这份结果：</b>重点只看「🔴 一、高危性能」与「🔥 熔断正则」；其余多为参考信息。看不懂专业词？点右上<b>「复制清单」直接发给 AI</b>，AI 可帮助分析风险线索与后续实测方向。</div>`
      );
      for (const f of rep.folderSummaries.slice(0, 6)) {
        const sizeNote =
          f.unpackedCharsTotal > f.apparentCharsTotal
            ? `${(f.apparentCharsTotal / 1024).toFixed(0)}KB→解包 ${(f.unpackedCharsTotal / 1024).toFixed(0)}KB`
            : `${(f.unpackedCharsTotal / 1024).toFixed(0)}KB`;
        const moTxt = `静态声明${f.allMoDeclaredTotal ?? f.allMoTotal ?? 0}`;
        const bfTxt = `声明${f.allBackdropTotal ?? 0}`;
        const standbyCount = f.onDemandStandbyScripts ?? f.stealthActivatableScripts ?? 0;
        blocks.push(
          `<div class="lt-diag-item" style="font-size:12px;margin-top:4px;">
            <span><b>📦 ${esc(f.folder)}</b>（宿主开启 ${f.enabledScripts}/${f.totalScripts}${standbyCount ? ` · 按需待命 ${standbyCount}` : ""}${f.verifiedNormalScripts ? ` · 已核验 ${f.verifiedNormalScripts}` : ""}${f.multiBundleScripts ? ` · ${f.multiBundleScripts}合成包` : ""}${f.blackboxScripts ? ` · ${f.blackboxScripts}黑盒` : ""} · ${sizeNote}）<br>
            <span style="opacity:.78;">Observer:${moTxt} · 毛玻璃:${bfTxt}${f.topRiskTags.length ? ` · ${esc(f.topRiskTags.slice(0, 4).join(" / "))}` : ""}</span></span>
          </div>`
        );
      }
      const renderScriptCard = (s, tierKind) => {
        const perfLevel = s.performanceRisk?.level || s.severity || "none";
        const isCrit = perfLevel === "critical";
        const isHigh = perfLevel === "high";
        const boxStyle =
          tierKind === "verified"
            ? "font-size:12px;margin-top:3px;padding:4px 6px;border-radius:6px;background:rgba(16,185,129,.10);border:1px solid rgba(16,185,129,.32);"
            : tierKind === "compat_sec"
              ? "font-size:12px;margin-top:3px;padding:4px 6px;border-radius:6px;background:rgba(139,92,246,.12);border:1px solid rgba(139,92,246,.35);"
              : tierKind === "unknown" || tierKind === "notice" || tierKind === "disabled"
                ? "font-size:12px;margin-top:3px;opacity:.92;"
                : isCrit
                  ? "font-size:12px;margin-top:4px;padding:5px 7px;border-radius:6px;background:rgba(239,68,68,.15);border:1px solid rgba(239,68,68,.45);"
                  : isHigh
                    ? "font-size:12px;margin-top:3px;padding:4px 6px;border-radius:6px;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.35);"
                    : "font-size:12px;margin-top:3px;";
        const iconMap = {
          high_perf: isCrit ? "🔴" : "🟠",
          compat_sec: "🛡️",
          notice: "ℹ️",
          verified: "✅",
          disabled: "🧪",
          unknown: "💡",
        };
        const icon = iconMap[tierKind] || "ℹ️";
        const stateTag = formatBlackholeExecutionLabel(s);
        let pills = [];
        let pillClass = "lt-pill-info";
        let summaryFact = "";
        if (tierKind === "high_perf") {
          pills = s.performanceRisk?.tags || s.riskTags || [];
          pillClass = "lt-dup-pill";
          summaryFact = (s.performanceRisk?.facts || s.facts || [])[0] || "";
        } else if (tierKind === "notice") {
          pills = s.performanceRisk?.tags || s.riskTags || [];
          pillClass = "lt-pill-warn";
          summaryFact = (s.performanceRisk?.facts || s.facts || [])[0] || "";
        } else if (tierKind === "compat_sec") {
          pills = [...(s.compatibilityRisk?.tags || []), ...(s.securityRisk?.tags || [])];
          pillClass = "lt-pill-purple";
          summaryFact = s.executionState?.canBeInvokedOnDemandByParent
            ? "请保持界面开关关闭，由父脚本按需调用；实际是否运行以父脚本内部设置为准。"
            : (s.securityRisk?.facts || [])[0] || (s.compatibilityRisk?.facts || [])[0] || "";
        } else if (tierKind === "verified") {
          pills = [`SHA-256:${String(s.sourceSha256 || "").slice(0, 10)}…`, "已核验正常"];
          pillClass = "lt-pill-ok";
          summaryFact = s.verification?.record?.basis || "已核验无明显性能负担";
        } else if (tierKind === "unknown") {
          const desc = describeBlackholeUnknownItem(s);
          pills = [desc.pillText];
          pillClass = desc.pillClass;
          summaryFact = desc.plainText;
        } else if (tierKind === "clean") {
          pills = ["未命中当前规则"];
          pillClass = "lt-pill-info";
          summaryFact = "本次静态规则未命中明显性能、兼容性或行为风险；不等于绝对安全或零开销。";
        } else {
          pills = [...(s.performanceRisk?.tags || []), ...(s.compatibilityRisk?.tags || []), ...(s.securityRisk?.tags || [])];
          pillClass = "lt-pill-warn";
          summaryFact = (s.facts || [])[0] || "";
        }
        const loadLines = [observerSummary(s), ...(s.resourceDependencies?.facts || [])].filter(Boolean);
        const resourceLine = loadLines.length ? "<br>" + loadLines.map(line => esc(line)).join("<br>") : "";
        const benchLine = s.benchmarkNote && tierKind !== "disabled" ? `<br><span style="opacity:.75;">⏱️ ${esc(s.benchmarkNote)}</span>` : "";
        return `<div class="lt-diag-item" style="${boxStyle}">
          <span><b>${icon} [${esc(stateTag)}] ${esc(s.folder)} → ${esc(s.name)}</b> ${pills.length ? `<span class="${pillClass}">${esc(pills.slice(0, 3).join(" · "))}</span>` : ""}<br>
          <span style="opacity:.86;">${esc(summaryFact)}</span>${resourceLine}${benchLine}</span>
          ${makeBhCopyBtn(formatSingleScriptBlackholeMarkdown(s, bhMeta))}
        </div>`;
      };

      if (activeHighPerf.length > 0) {
        blocks.push(`<div style="margin-top:5px;font-size:12px;font-weight:700;">🔴 一、已启用脚本的高危静态风险 (${activeHighPerf.length} · 优先排查)</div>`);
        for (const s of activeHighPerf.slice(0, 8)) blocks.push(renderScriptCard(s, "high_perf"));
      }
      if (compatSecList.length > 0) {
        blocks.push(`<div style="margin-top:6px;font-size:12px;font-weight:700;">🛡️ 二、兼容性与安全风险 (${compatSecList.length} · 扩展冲突/行为提示，不等于卡顿)</div>`);
        for (const s of compatSecList.slice(0, 8)) blocks.push(renderScriptCard(s, "compat_sec"));
      }
      if (activeLightNotices.length > 0) {
        blocks.push(`<div style="margin-top:6px;font-size:12px;font-weight:700;">ℹ️ 三、已启用脚本的静态留意项 (${activeLightNotices.length} · 静态线索，实际耗时未核验)</div>`);
        for (const s of activeLightNotices.slice(0, 6)) blocks.push(renderScriptCard(s, "notice"));
      }
      if (verifiedNormal.length > 0) {
        blocks.push(`<div style="margin-top:6px;font-size:12px;font-weight:700;">✅ 四、已核验正常 (${verifiedNormal.length} · 匹配既有源码核验记录)</div>`);
        for (const s of verifiedNormal.slice(0, 8)) blocks.push(renderScriptCard(s, "verified"));
      }
      if (disabledList.length > 0) {
        blocks.push(`<div style="margin-top:6px;font-size:12px;font-weight:700;">🧪 五、未开启脚本静态预检 (${disabledList.length} · 宿主标为关闭，开启前参考)</div>`);
        for (const s of disabledList.slice(0, 8)) blocks.push(renderScriptCard(s, "disabled"));
      }
      if (unknownPending.length > 0) {
        blocks.push(`<div style="margin-top:6px;font-size:12px;font-weight:700;">💡 六、静态边界说明 (${unknownPending.length} · 并非报错，无需手动核验)</div>`);
        blocks.push(`<div style="font-size:12px;opacity:.78;margin-top:2px;">说明：黑洞雷达仅读源码，无法直接判断按需模块此刻有没有运行。<b>请勿手动开启“保持关闭”的子脚本</b>；想确认实际有没有拖慢速度，直接用上方「测一次」切聊实测即可。</div>`);
        for (const s of unknownPending.slice(0, 8)) blocks.push(renderScriptCard(s, "unknown"));
      }
      if (unflagged.length > 0) {
        blocks.push(`<div style="margin-top:6px;font-size:12px;font-weight:700;">🟦 七、未命中当前风险规则 (${unflagged.length} · 不代表绝对安全)</div>`);
        for (const s of unflagged.slice(0, 8)) blocks.push(renderScriptCard(s, "clean"));
      }
      buildInventory = () => allScripts.map((s) => {
        const tags = [
          ...(s.performanceRisk?.tags || []),
          ...(s.compatibilityRisk?.tags || []),
          ...(s.securityRisk?.tags || []),
        ];
        const level = s.performanceRisk?.level || "none";
        const eventChains = (s.eventSubscriptions || []).map((x) =>
          x.events.join("/") + "：" + [x.callbackName, ...(x.calledNames || []).filter((name) => name !== x.callbackName)].filter(Boolean).join(" → ")
        ).join("；");
        return `<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:4px 6px;border-top:1px solid var(--SmartThemeBorderColor,rgba(127,127,127,.25));">
          <span><b>${esc(s.folder)} → ${esc(s.name)}</b> <span style="opacity:.82;">[${esc(s.enabled ? "已启用" : "未启用")} · 性能 ${esc(level)}]</span><br>
          <span style="opacity:.78;">来源：${esc(s.origin || "未知")} · Observer ${s.moCount || 0} · 事件 ${s.eventSubscriptionCount || 0} · setInterval ${s.intervalCount || 0} · IIFE ${s.bundleInfo?.iifeCount || 0}${tags.length ? " · " + esc(tags.join(" / ")) : " · 未命中当前风险规则"}${observerSummary(s) ? "<br>" + esc(observerSummary(s)) : ""}${s.resourceDependencies?.facts?.length ? "<br>" + esc(s.resourceDependencies.facts.join(" ")) : ""}${eventChains ? "<br>事件调用链：" + esc(eventChains) : ""}${s.staticRiskScenes?.length ? "<br>静态场景：" + esc(s.staticRiskScenes.join("、")) : ""}${s.dynamicSourceClues ? "<br>动态代码加载线索；后续源码未扫描" : ""}</span></span>
          ${makeBhCopyBtn(formatSingleScriptBlackholeMarkdown(s, bhMeta))}
        </div>`;
      }).join("");
      blocks.push(`<details class="lt-diag-item lt-bh-inventory" style="display:block;font-size:12px;margin-top:5px;"><summary>📋 完整扫描清单（${allScripts.length} 个脚本，包含未命中风险项）</summary><div></div></details>`);
    } else if (statusEl && rep && !state.blackholeRadarVisible) {
      const highPerfCount = (rep.activeHighPerfIssues || rep.activeBlackholes || []).length;
      statusEl.textContent = `后台已同步扫描 ${rep.totalScriptsScanned} 个脚本（未展开完整雷达报告，避免挤占下方脚本执事视图${highPerfCount ? ` · 含 🔴 高危 ${highPerfCount}` : ""}）；点「扫描当前脚本包」可展开查看完整性能报告。`;
    } else if (statusEl && rxAlerts.length > 0) {
      statusEl.textContent = `已捕获 ${rxAlerts.length} 条正则卡死熔断实锤；点击「扫描当前脚本包」可进一步透视酒馆助手打包脚本与黑盒载荷。`;
    }

    alertsEl.__bhCopyPayloads = copyPayloads;
    alertsEl.innerHTML = blocks.join("");
    const inventory = alertsEl.querySelector(".lt-bh-inventory");
    if (inventory && buildInventory) {
      const fill = () => {
        if (!inventory.open || !alertsEl.contains(inventory)) return;
        inventory.removeEventListener("toggle", fill);
        inventory.lastElementChild.innerHTML = buildInventory();
      };
      if (wasOpen) {
        inventory.open = true;
        fill();
      } else inventory.addEventListener("toggle", fill);
    }
  }

  function renderScriptButlerUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "bench")) return;
    const root = panel?.__tiRoot;
    if (!root) return;
    const statusEl = root.querySelector(".lt-butler-status");
    const resultsEl = root.querySelector(".lt-butler-results");
    const applyBtn = root.querySelector(".lt-butler-apply-btn");
    const undoBtn = root.querySelector(".lt-butler-undo-btn");
    if (!resultsEl) return;

    const snapInfo = scriptButler.getSnapshotInfo();
    if (undoBtn) {
      undoBtn.disabled = !snapInfo.hasSnapshot || !scriptButler.canWrite();
      undoBtn.title = snapInfo.hasSnapshot
        ? `还原至 ${snapInfo.savedAt} 的整理前全局脚本快照（共 ${snapInfo.scriptCount} 个脚本）`
        : "尚未执行过一键整理，暂无撤销快照";
    }

    const plan = state.butlerPlan;
    if (!plan) {
      if (applyBtn) applyBtn.disabled = true;
      resultsEl.innerHTML = "";
      return;
    }

    const sm = plan.summary || {};
    const canApply = Boolean(state.butlerCanWrite && plan.hasWritableTree && sm.moveCount > 0);
    if (applyBtn) {
      applyBtn.disabled = !canApply;
      applyBtn.classList.toggle("primary", canApply);
      applyBtn.textContent = sm.moveCount > 0
        ? `✨ 一键整理全局脚本 (${sm.moveCount})`
        : "✨ 无需移动";
    }

    if (statusEl) {
      const writeHint = state.butlerTreeError
        ? ` · ⚠️ 读取可写全局树失败（仅建议）：${state.butlerTreeError}`
        : !state.butlerCanWrite
          ? " · ⚠️ 未检测到酒馆助手写入 API（仅只读建议）"
          : "";
      statusEl.textContent =
        `分析 ${sm.totalAnalyzed || 0} 个脚本（全局 ${sm.globalCount || 0} · 预设/角色只读 ${sm.nonGlobalAdviceCount || 0}）· 可整理 ${sm.moveCount || 0} 个（新建 ${sm.newFolderCount || 0} / 复用 ${sm.reusedFolderCount || 0} / 保护 ${sm.protectedCount || 0}）· 重复 ${sm.exactDupGroups || 0} · 同名版本 ${sm.nameVersionGroups || 0} · 同仓库启动器 ${sm.repoDupGroups || 0} · 相似 ${sm.similarPairCount || 0} · 冲突 ${sm.conflictGroupCount || 0}${writeHint}`;
    }

    const badgeHtml = (badges = []) =>
      badges
        .map((b) => {
          const cls =
            b.kind === "critical" || b.kind === "high"
              ? "lt-dup-pill"
              : b.kind === "compat" || b.kind === "security"
                ? "lt-pill-purple"
                : b.kind === "verified"
                  ? "lt-pill-info"
                  : "lt-pill-warn";
          return ` <span class="${cls}">${esc(b.label)}</span>`;
        })
        .join("");

    const blocks = [];
    const rel = plan.relations || {};

    if (plan.existingFolders?.length) {
      blocks.push(
        `<div class="lt-info-tip" style="margin-top:4px;">📂 <b>已保留你的现有文件夹（默认不拆散）：</b>${esc(plan.existingFolders.map((f) => `${f.name}(${f.scriptCount}${f.enabled ? "" : "·关"})`).join("、"))}</div>`
      );
    }

    if (rel.exactDuplicates?.length) {
      blocks.push(
        `<div style="padding:6px 8px;border-radius:6px;background:rgba(245,158,11,.13);border:1px solid rgba(245,158,11,.42);font-size:12px;margin-top:4px;">
          <b>👯 检测到 ${rel.exactDuplicates.length} 组完全重复 / 同源改名脚本：</b>
          ${rel.exactDuplicates
            .slice(0, 8)
            .map(
              (d) =>
                `<div style="margin-top:3px;">• <code>${esc(d.sha256)}…</code>${d.crossScope ? ` <span class="lt-pill-warn">跨来源</span>` : ""}：${esc(d.scripts.map((x) => `${x.name}${x.enabled ? "" : "(关)"}`).join("、"))}</div>`
            )
            .join("")}
        </div>`
      );
    }

    if (rel.nameVersionPairs?.length) {
      blocks.push(
        `<div style="padding:6px 8px;border-radius:6px;background:rgba(59,130,246,.11);border:1px solid rgba(59,130,246,.35);font-size:12px;margin-top:4px;">
          <b>🏷️ 疑似同名新旧版本共存（${rel.nameVersionPairs.length} 组）：</b>
          ${rel.nameVersionPairs
            .slice(0, 8)
            .map((d) => `<div style="margin-top:3px;">• ${esc(d.scripts.map((x) => `${x.name}${x.enabled ? "" : "(关)"}`).join("、"))}</div>`)
            .join("")}
        </div>`
      );
    }

    if (rel.repoDuplicates?.length) {
      blocks.push(
        `<div style="padding:6px 8px;border-radius:6px;background:rgba(244,114,182,.12);border:1px solid rgba(244,114,182,.38);font-size:12px;margin-top:4px;">
          <b>🚀 同仓库多启动器 / 加载器共存（${rel.repoDuplicates.length} 组）：</b>
          ${rel.repoDuplicates
            .slice(0, 8)
            .map((d) => `<div style="margin-top:3px;">• <code>${esc(d.repo)}</code>：${esc(d.scripts.map((x) => `${x.name}${x.enabled ? "" : "(关)"}`).join("、"))}</div>`)
            .join("")}
        </div>`
      );
    }

    if (rel.similarPairs?.length) {
      blocks.push(
        `<div style="padding:6px 8px;border-radius:6px;background:rgba(59,130,246,.10);border:1px solid rgba(59,130,246,.30);font-size:12px;margin-top:4px;">
          <b>🔍 代码高度相似脚本（${rel.similarPairs.length} 对）：</b>
          ${rel.similarPairs
            .slice(0, 6)
            .map((p) => `<div style="margin-top:3px;">• ${p.percent}% 相似：${esc(p.scripts.map((x) => `${x.name}${x.enabled ? "" : "(关)"}`).join(" ↔ "))}</div>`)
            .join("")}
        </div>`
      );
    }

    if (rel.conflictGroups?.length) {
      blocks.push(
        `<div style="padding:6px 8px;border-radius:6px;background:rgba(139,92,246,.12);border:1px solid rgba(139,92,246,.36);font-size:12px;margin-top:4px;">
          <b>⚠️ 功能重叠 / 兼容冲突提醒（${rel.conflictGroups.length} 组）：</b>
          ${rel.conflictGroups
            .slice(0, 6)
            .map(
              (c) =>
                `<div style="margin-top:3px;">• <b>${esc(c.label)}</b>：${esc(c.hint)}<br><span style="opacity:.82;">涉及：${esc(c.scripts.map((x) => x.name).join("、"))}</span></div>`
            )
            .join("")}
        </div>`
      );
    }

    if (plan.folderSuggestions?.length) {
      blocks.push(`<div style="margin-top:6px;font-size:12px;font-weight:700;">📁 整理预览（点击「一键整理全局脚本」后自动新建/复用并归类）</div>`);
      for (const f of plan.folderSuggestions) {
        const rows = f.scripts
          .map(
            (sc) =>
              `<div style="padding:2px 0;border-top:1px dashed var(--SmartThemeBorderColor,rgba(127,127,127,.22));">• <b>${esc(sc.name)}</b>${sc.enabled ? "" : "（关闭）"}${badgeHtml(sc.riskBadges)}<br><span style="opacity:.78;">来源：${esc(sc.from)} · 依据：${esc((sc.reasons || []).join("；"))}</span></div>`
          )
          .join("");
        blocks.push(
          `<details class="lt-diag-item" open style="display:block;font-size:12px;margin-top:4px;">
            <summary><b>${esc(f.name)}</b>（${f.scripts.length} 个 · ${f.isExisting ? "复用现有" : "新建"}${f.highRiskCount ? ` · 高危 ${f.highRiskCount}` : ""}）</summary>
            ${rows}
          </details>`
        );
      }
    } else if (plan.hasWritableTree) {
      blocks.push(`<div class="lt-info-tip" style="margin-top:4px;">✅ 当前全局脚本已经很整洁，没有需要移动的顶层散落脚本。</div>`);
    }

    if (plan.protectedItems?.length) {
      blocks.push(
        `<details class="lt-diag-item" style="display:block;font-size:12px;margin-top:4px;">
          <summary>🔒 受保护 · 保持原位不移动（${plan.protectedItems.length} 个）</summary>
          ${plan.protectedItems.map((it) => `<div style="padding:2px 0;">• <b>${esc(it.name)}</b>：${esc(it.skipReason)}</div>`).join("")}
        </details>`
      );
    }

    if (plan.nonGlobalAdvice?.length) {
      blocks.push(
        `<details class="lt-diag-item" style="display:block;font-size:12px;margin-top:4px;">
          <summary>📋 预设 / 角色卡脚本分类建议（只读不自动改动 · ${plan.nonGlobalAdvice.length} 个）</summary>
          ${plan.nonGlobalAdvice
            .map(
              (it) =>
                `<div style="padding:2px 0;border-top:1px dashed var(--SmartThemeBorderColor,rgba(127,127,127,.22));">• [${esc(it.scope)}] <b>${esc(it.name)}</b> → 建议归入 <b>${esc(it.categoryName)}</b>${badgeHtml(it.riskBadges)}</div>`
            )
            .join("")}
        </details>`
      );
    }

    resultsEl.innerHTML = blocks.join("");
  }

  function updateChatMediaGuardUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "boost")) return;
    const root = panel?.__tiRoot;
    if (!root) return;
    const nativeChk = root.querySelector(".lt-native-css-chk");
    if (nativeChk && nativeChk.checked !== Boolean(nativeCssRelief?.enabled())) nativeChk.checked = Boolean(nativeCssRelief?.enabled());
    const themeChk = root.querySelector(".lt-theme-effects-chk");
    if (themeChk && themeChk.checked !== Boolean(themeEffects?.enabled())) themeChk.checked = Boolean(themeEffects?.enabled());
    const panelEffectsChk = root.querySelector(".lt-panel-effects-chk");
    if (panelEffectsChk && panelEffectsChk.checked !== Boolean(thirdPartyPanelEffects?.enabled())) panelEffectsChk.checked = Boolean(thirdPartyPanelEffects?.enabled());
    if (!chatMediaGuard) return;
    const snap = chatMediaGuard.getUiSnapshot?.();
    if (!snap) return;
    const audioChk = root.querySelector(".lt-cmg-audio-chk");
    const animChk = root.querySelector(".lt-cmg-anim-chk");
    const layoutChk = root.querySelector(".lt-cmg-layout-chk");
    const effectsChk = root.querySelector(".lt-cmg-effects-chk");
    const badge = root.querySelector(".lt-cmg-badge");
    const status = root.querySelector(".lt-cmg-status");
    if (audioChk) audioChk.checked = Boolean(snap.prefs.blockCardAudio);
    if (animChk) animChk.checked = Boolean(snap.prefs.freezeCardAnimations);
    if (layoutChk) layoutChk.checked = Boolean(snap.prefs.stabilizeCardLayout);
    if (effectsChk) effectsChk.checked = Boolean(snap.prefs.reduceCardEffects);
    const onCount =
      (snap.prefs.blockCardAudio ? 1 : 0) +
      (snap.prefs.freezeCardAnimations ? 1 : 0) +
      (snap.prefs.stabilizeCardLayout ? 1 : 0) +
      (snap.prefs.reduceCardEffects ? 1 : 0);
    if (badge) {
      badge.textContent = onCount > 0 ? `已开启 ${onCount}/4` : "未开启";
      badge.classList.toggle("on", onCount > 0);
    }
    if (status) {
      if (onCount === 0) {
        status.textContent = "关闭状态（原卡音频、动效、自适应高度与毛玻璃特效全部正常加载运行）";
      } else {
        const parts = [];
        if (snap.prefs.blockCardAudio) {
          parts.push(`音频屏蔽中（已拦截 ${snap.stats.blockedAudioCount} 处）`);
        }
        if (snap.prefs.freezeCardAnimations) {
          parts.push(`无限动画/帧循环已冻结（已暂停 ${snap.stats.frozenAnimationCount} 处）`);
        }
        if (snap.prefs.stabilizeCardLayout) {
          parts.push(`防无限撑高中（已稳定 ${snap.stats.stabilizedLayoutCount ?? 0} 个卡片）`);
        }
        if (snap.prefs.reduceCardEffects) {
          parts.push(`毛玻璃已降级（作用 ${snap.stats.reducedEffectCount ?? 0} 处）`);
        }
        if (snap.stats.guardedFrameCount > 0) {
          parts.push(`覆盖同源卡片框架 ${snap.stats.guardedFrameCount} 个`);
        }
        status.textContent = parts.join(" · ");
      }
    }
  }

  function updateLibraryBoostUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "boost")) return;
    const root = panel?.__tiRoot;
    if (!root) return;
    const snap = libraryBoost?.getUiSnapshot?.();
    const charChk = root.querySelector(".lt-lib-char-chk");
    const wiChk = root.querySelector(".lt-lib-wi-chk");
    const badge = root.querySelector(".lt-lib-badge");
    const status = root.querySelector(".lt-lib-status");
    if (!snap) return;
    if (charChk) charChk.checked = Boolean(snap.prefs.charPanelBoost);
    if (wiChk) wiChk.checked = Boolean(snap.prefs.wiPanelBoost);
    const onCount = (snap.prefs.charPanelBoost ? 1 : 0) + (snap.prefs.wiPanelBoost ? 1 : 0);
    if (badge) {
      badge.textContent = onCount > 0 ? `已开启 ${onCount}/2` : "未开启";
      badge.classList.toggle("on", onCount > 0);
    }
    if (status) {
      if (onCount === 0) {
        status.textContent = "关闭状态（不改动原生角色卡/世界书面板渲染与分页）";
      } else {
        const parts = [];
        if (snap.prefs.charPanelBoost) {
          const hInfo = [
            snap.stats.charMeasuredItemHeightPx ? `卡${snap.stats.charMeasuredItemHeightPx}px` : "",
            snap.stats.groupMeasuredItemHeightPx ? `组${snap.stats.groupMeasuredItemHeightPx}px` : "",
          ].filter(Boolean).join("/");
          parts.push(`角色卡图懒加载 ${snap.stats.charImageTaggedTotal ?? snap.stats.charLazyTagged} 张${hInfo ? ` / 行高 ${hInfo}` : ""}`);
        }
        if (snap.prefs.wiPanelBoost) {
          parts.push("世界书折叠隔离已开");
        }
        status.textContent = parts.join(" · ");
      }
    }
  }

  function buildShieldLiveScanMarkdown() {
    if (!state.shieldLiveScan) {
      scanLiveChatChangedListeners();
    }
    const live = state.shieldLiveScan;
    const lines = [
      `# Freesia Turbo 性能炸弹 & 单点切聊静默诊断报告 (v${VERSION})`,
      `扫描时间：${live?.scannedAt || nowTimeStr()} | 事件：${live?.eventName || "CHAT_CHANGED"}`,
      `统计：总监听 ${live?.total ?? 0} 个 · 第三方/助手脚本 ${live?.thirdPartyCount ?? 0} 个（风险线索 ${live?.flaggedCount ?? 0} 个）· 受保护核心/内置/桥接 ${live?.protectedCount ?? 0} 个`,
      "",
    ];

    if (state.shieldRules.length > 0) {
      lines.push(`## 🔪 当前已启用的单点静默规则 (${state.shieldRules.length} 条)`);
      for (const r of state.shieldRules) {
        const st = getShieldRuleStatus(r.id);
        lines.push(
          `- **${r.owner}** · \`${r.fnName || "(anonymous)"}\` | 状态：${st.status} (${st.reason || "-"}) | 来源：${r.sourcePath || "-"} | 规则ID：\`${r.id}\``
        );
      }
      lines.push("");
    }

    const thirdPartyItems = (live?.items || []).filter((x) => !x.isCoreScript && !x.isHostBridge);
    const protectedItems = (live?.items || []).filter((x) => x.isCoreScript || x.isHostBridge);

    lines.push(`## 💣 第三方与酒馆助手 CHAT_CHANGED 监听器 (${thirdPartyItems.length} 个)`);
    if (thirdPartyItems.length === 0) {
      lines.push("- 未检测到第三方或酒馆助手的 CHAT_CHANGED 监听器。");
    } else {
      for (const it of thirdPartyItems) {
        const mutedNow = isListenerShieldedById(it.shieldId);
        const riskStr = it.riskTags?.length ? ` | 风险线索：${it.riskTags.join("、")}` : "";
        const subStr = it.subScriptHint ? ` | 子脚本：${it.subScriptHint}` : "";
        const shieldStr = mutedNow
          ? "已静默"
          : it.canShield
            ? "可安全单点静默"
            : `不可自动静默(${it.shieldBlockReason || it.shieldIdentityStatus})`;
        lines.push(
          `- **#${it.index} ${it.guess}**${subStr}${riskStr} | 状态：${shieldStr}`,
          `  - 来源路径：${it.sourcePath || "(无稳定路径)"} | 可信度：${it.attributionConfidence || "low"} | 函数名：\`${it.fnName}\``,
          ...(it.sourceEvidence?.length ? [`  - 静态证据：${it.sourceEvidence.join("；")}`] : []),
          `  - 源码特征：\`${it.snippet || "(空)"}\``
        );
      }
    }
    lines.push("");

    lines.push(`## 🛡️ 已自动保护的酒馆核心 / 内置扩展 / 助手本体桥接 (${protectedItems.length} 个 · 禁止静默)`);
    for (const it of protectedItems) {
      const kind = it.isCoreScript ? "酒馆核心/内置扩展" : "助手本体桥接";
      lines.push(
        `- #${it.index} [${kind}] ${it.guess} | 来源：${it.sourcePath || "(原生闭包)"} | 源码特征：\`${String(it.snippet || "").slice(0, 80)}\``
      );
    }

    const cs = live?.characterCardSummary;
    if (cs?.hasCharacter) {
      lines.push("", `## 🃏 当前角色卡自带助手脚本与正则（「${cs.charName || "未知"}」 · ${cs.floorCount} 楼)`);
      lines.push(
        "> 说明：角色卡内置脚本通过酒馆助手桥接（上面受保护项之一）统一托管，正则通过渲染管线生效，不会另起独立的 CHAT_CHANGED 原生监听。"
      );
      if (cs.scripts.length === 0) {
        lines.push("- 启用中的角色自带助手脚本：0 个");
      } else {
        for (const s of cs.scripts) {
          const hints = [
            s.moCount ? `MutationObserver×${s.moCount}` : "",
            s.intervalCount ? `setInterval×${s.intervalCount}` : "",
            s.backdropCount ? `backdrop-filter×${s.backdropCount}` : "",
            s.waapiCount ? `.animate()×${s.waapiCount}` : "",
          ].filter(Boolean);
          lines.push(`- [脚本] **${s.name}** (${s.kb}KB)${hints.length ? ` · ${hints.join(" / ")}` : ""}`);
        }
      }
      if (cs.heavyRegexes.length === 0) {
        lines.push(`- 重型/风险角色卡正则：0 条（卡内共 ${cs.totalRegexCount} 条）`);
      } else {
        for (const r of cs.heavyRegexes) {
          lines.push(
            `- [正则 · ${String(r.riskLevel || "medium").toUpperCase()}] **${r.name}** (${(Number(r.replaceLength || 0) / 1024).toFixed(1)}KB) · ${(r.tags || []).join("、")}`
          );
        }
      }
    }

    const latestRec = state.records[state.records.length - 1];
    if (latestRec?.diag?.perfBombs?.length) {
      lines.push("", `## ⏱️ 最近一次实测 (#${latestRec.index}) 检出的切聊性能炸弹 (${latestRec.diag.perfBombs.length} 个)`);
      for (const b of latestRec.diag.perfBombs) {
        lines.push(
          `- **#${b.index} ${b.owner}**${b.subScriptHint ? ` · 子脚本:${b.subScriptHint}` : ""} | 实测同步 ${fmtShort(b.syncMs)} / 总 ${fmtShort(b.totalMs)} | 标签：${b.tags.join("、")}`,
          `  - 实测事实：${(b.measuredFacts || []).join("；")}`,
          ...(b.sourceEvidence?.length ? [`  - 源码证据：${b.sourceEvidence.join("；")}`] : []),
          ...(b.inferredRisks?.length ? [`  - 静态推断：${b.inferredRisks.join("；")}`] : [])
        );
      }
    }

    return lines.join("\n");
  }

  function updateFrontendBoostsUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "boost")) return;
    const root = panel?.__tiRoot;
    if (!root || !frontendBoosts) return;
    const snap = frontendBoosts.getUiSnapshot();
    const p = snap.prefs;
    const s = snap.stats;

    const setC = (sel, val) => { const el = root.querySelector(sel); if (el) el.checked = Boolean(val); };
    setC(".lt-fb-tpl-chk", p.avatarTemplateHints);
    setC(".lt-fb-saveq-chk", p.saveQueue);
    setC(".lt-fb-bgpar-chk", p.parallelBackgrounds);
    setC(".lt-fb-mvu-chk", p.mvuPreload);
    setC(".lt-fb-sortable-chk", p.sortableLeakCleanup);

    const onCount = [
      p.avatarTemplateHints,
      p.saveQueue,
      p.parallelBackgrounds,
      p.mvuPreload,
      p.sortableLeakCleanup,
    ].filter(Boolean).length;
    const badge = root.querySelector(".lt-fb-badge");
    if (badge) {
      badge.textContent = onCount > 0 ? `已开启 ${onCount}/5` : "未开启";
      badge.classList.toggle("on", onCount > 0);
    }

    const status = root.querySelector(".lt-fb-status");
    if (status) {
      if (onCount === 0) {
        status.textContent = "关闭状态（零核心改动 · 勾选任意子项即生效，关闭即还原原生行为）";
      } else {
        const parts = [];
        if (p.avatarTemplateHints) parts.push(`模板预标 ${s.avatarTemplatesTagged} 处`);
        if (p.saveQueue) parts.push(`保存排队 ${s.saveQueuedTotal} 次(防冲突${s.saveWaitedCount})`);
        if (p.parallelBackgrounds) parts.push(`背景并发命中 ${s.bgPrefetchHits}/${s.bgPrefetchFired}`);
        if (p.mvuPreload) parts.push(`MVU预热 ${s.mvuPreloaded}/${s.mvuDiscovered} (${s.mvuPhase})`);
        if (p.sortableLeakCleanup) parts.push(`回收离屏Sortable ${s.sortablesReclaimed} 个`);
        status.textContent = parts.join(" · ");
      }
    }

    const overlapBox = root.querySelector(".lt-overlap-banner");
    if (overlapBox) {
      const overlaps = Array.isArray(snap.overlaps) ? snap.overlaps : [];
      if (overlaps.length === 0) {
        overlapBox.style.display = "none";
        overlapBox.innerHTML = "";
      } else {
        overlapBox.style.display = "block";
        overlapBox.innerHTML =
          `<b>🧭 检测到同类优化环境/扩展（只读提示 · 避免重叠开启）：</b>` +
          overlaps
            .map(
              (o) =>
                `<div style="margin-top:3px;"><span class="lt-pill-info" style="margin-left:0;">${esc(o.name)}</span> ${esc(o.advice)}</div>`
            )
            .join("");
      }
    }
  }

  function updateExtCleanerUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "boost")) return;
    const root = panel?.__tiRoot;
    if (!root || !extCleaner) return;
    const snap = extCleaner.getUiSnapshot();
    const chk = root.querySelector(".lt-extclean-auto-chk");
    if (chk) chk.checked = Boolean(snap.prefs?.autoCleanOnBoot);

    const scan = snap.lastScan;
    const clean = snap.lastClean;

    const badge = root.querySelector(".lt-extclean-badge");
    if (badge) {
      if (snap.lastError) {
        badge.textContent = "待重试";
        badge.classList.remove("on");
      } else if (scan?.ok && scan.removableCount > 0) {
        badge.textContent = `发现 ${scan.removableCount} 项残留`;
        badge.classList.add("on");
      } else if (scan?.ok && !scan.changed) {
        badge.textContent = "已干净";
        badge.classList.toggle("on", Boolean(snap.prefs?.autoCleanOnBoot));
      } else if (snap.prefs?.autoCleanOnBoot) {
        badge.textContent = "启动自动清理";
        badge.classList.add("on");
      } else {
        badge.textContent = "待扫描";
        badge.classList.remove("on");
      }
    }

    const status = root.querySelector(".lt-extclean-status");
    if (status) {
      if (snap.lastError) {
        status.textContent = snap.lastError;
      } else if (clean?.ok && clean.cleaned && clean.cleanedAt >= (scan?.scannedAt || 0)) {
        status.textContent = clean.message;
      } else if (scan?.ok) {
        if (scan.removableCount > 0) {
          status.textContent =
            `共检查 disabledExtensions ${scan.totalRaw} 条：有效已安装禁用项 ${scan.kept.length} 条，` +
            `发现已卸载/无效残留 ${scan.removableCount} 条（已卸载 ${scan.stale.length} · 重复 ${scan.duplicates.length} · 无效 ${scan.invalid.length}）。`;
        } else {
          status.textContent =
            `共检查 disabledExtensions ${scan.totalRaw} 条（已安装扩展池 ${scan.installedCount} 个）：` +
            `当前已安装禁用项 ${scan.kept.length} 条，0 条历史残留。`;
        }
      } else if (typeof snap.currentRawCount === "number") {
        status.textContent =
          `当前 settings.json 中共有 ${snap.currentRawCount} 条 disabledExtensions 记录；点击「扫描残留」即可对照已安装扩展清单逐条核验。`;
      } else {
        status.textContent = "点击「扫描残留」可安全对比已安装扩展与 settings.json 中的 disabledExtensions。";
      }
    }

    const listEl = root.querySelector(".lt-extclean-list");
    if (listEl) {
      const blocks = [];

      if (scan?.ok && scan.removableCount > 0) {
        const pendingRows = [];
        for (const it of scan.stale) {
          pendingRows.push(
            `<div class="lt-rec-card" style="padding:5px 8px;gap:2px;">` +
              `<div style="font-weight:700;word-break:break-all;">🗑️ ${esc(it.name)}</div>` +
              `<div style="opacity:.82;font-size:11.5px;">${esc(it.reason)}</div>` +
            `</div>`
          );
        }
        for (const it of scan.duplicates) {
          pendingRows.push(
            `<div class="lt-rec-card" style="padding:5px 8px;gap:2px;">` +
              `<div style="font-weight:700;word-break:break-all;">♻️ ${esc(it.name)}</div>` +
              `<div style="opacity:.82;font-size:11.5px;">${esc(it.reason)}</div>` +
            `</div>`
          );
        }
        for (const it of scan.invalid) {
          pendingRows.push(
            `<div class="lt-rec-card" style="padding:5px 8px;gap:2px;">` +
              `<div style="font-weight:700;word-break:break-all;">⚠️ ${esc(JSON.stringify(it.raw))}</div>` +
              `<div style="opacity:.82;font-size:11.5px;">${esc(it.reason)}</div>` +
            `</div>`
          );
        }
        blocks.push(
          `<div style="padding:6px 8px;border-radius:8px;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.35);display:flex;flex-direction:column;gap:4px;">` +
            `<div style="font-weight:700;font-size:12px;">待清理残留清单（${scan.removableCount} 条，确认后点「一键清理残留」）</div>` +
            pendingRows.join("") +
          `</div>`
        );
      }

      if (clean?.ok && clean.cleaned) {
        const cleanedNames = [
          ...(clean.stale || []).map((x) => `🗑️ ${x.name}`),
          ...(clean.duplicates || []).map((x) => `♻️ ${x.name}（重复）`),
          ...(clean.invalid || []).map((x) => `⚠️ ${JSON.stringify(x.raw)}（无效）`),
        ];
        const tStr = clean.cleanedAt ? new Date(clean.cleanedAt).toTimeString().slice(0, 8) : "";
        blocks.push(
          `<div style="padding:6px 8px;border-radius:8px;background:rgba(16,185,129,.11);border:1px solid rgba(16,185,129,.35);font-size:12px;">` +
            `<div style="font-weight:700;">✅ 最近一次已清理 (${esc(tStr)}) · 共移除 ${clean.removedCount} 条：</div>` +
            `<div style="margin-top:3px;display:flex;flex-direction:column;gap:2px;word-break:break-all;opacity:.92;">` +
              cleanedNames.map((n) => `<div>• ${esc(n)}</div>`).join("") +
            `</div>` +
          `</div>`
        );
      }

      if (scan?.ok) {
        const keptRows = (scan.keptDetails && scan.keptDetails.length ? scan.keptDetails : scan.kept.map((n) => ({ name: n, type: "", displayName: "" })));
        blocks.push(
          `<details class="lt-details" style="margin-top:2px;">` +
            `<summary>📦 查看当前 disabledExtensions 保留项（${keptRows.length} 条 · 仍在硬盘上的已关闭扩展）</summary>` +
            `<div style="margin-top:4px;display:flex;flex-direction:column;gap:2px;font-size:11.5px;max-height:180px;overflow-y:auto;">` +
              (keptRows.length === 0
                ? `<div style="opacity:.75;">（空，当前没有任何已关闭的扩展记录）</div>`
                : keptRows
                    .map((it) => {
                      const label = it.displayName && it.displayName !== it.name ? `${it.displayName} (` + it.name + `)` : it.name;
                      const typeBadge = it.type ? ` [${it.type}]` : "";
                      return `<div style="word-break:break-all;">• ${esc(label)}${esc(typeBadge)}</div>`;
                    })
                    .join("")) +
            `</div>` +
          `</details>`
        );

        const instRows = scan.installedDetails && scan.installedDetails.length
          ? scan.installedDetails
          : (scan.installedNames || []).map((n) => ({ name: n, type: "" }));
        if (instRows.length > 0) {
          blocks.push(
            `<details class="lt-details">` +
              `<summary>🗂️ 查看已安装扩展池对照表（${instRows.length} 个 · 来自 /api/extensions/discover）</summary>` +
              `<div style="margin-top:4px;display:flex;flex-direction:column;gap:2px;font-size:11.5px;max-height:180px;overflow-y:auto;">` +
                instRows
                  .map((it) => `<div style="word-break:break-all;">• ${esc(it.name)}${it.type ? esc(` [${it.type}]`) : ""}</div>`)
                  .join("") +
              `</div>` +
            `</details>`
          );
        }
      }

      if (blocks.length > 0) {
        listEl.style.display = "flex";
        listEl.style.flexDirection = "column";
        listEl.style.gap = "5px";
        listEl.style.marginTop = "4px";
        listEl.innerHTML = blocks.join("");
      } else {
        listEl.style.display = "none";
        listEl.innerHTML = "";
      }
    }
  }

  function updateCharPreflightUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "bench")) return;
    const root = panel?.__tiRoot;
    if (!root || !charPreflight) return;
    const snap = charPreflight.getUiSnapshot();
    const chk = root.querySelector(".lt-charpf-auto-chk");
    if (chk) chk.checked = Boolean(snap.prefs?.autoWarnOnSwitch);

    const rep = snap.lastReport;
    const badge = root.querySelector(".lt-charpf-badge");
    if (badge) {
      if (rep?.hasCharacter && rep.hasHighRisk) {
        badge.textContent = "建议优先检查";
        badge.classList.add("on");
      } else if (rep?.hasCharacter && rep.hasMediumRisk) {
        badge.textContent = "有源码线索";
        badge.classList.toggle("on", Boolean(snap.prefs?.autoWarnOnSwitch));
      } else if (rep?.hasCharacter) {
        badge.textContent = "未发现线索";
        badge.classList.toggle("on", Boolean(snap.prefs?.autoWarnOnSwitch));
      } else {
        badge.textContent = snap.prefs?.autoWarnOnSwitch ? "监听中" : "未开启";
        badge.classList.toggle("on", Boolean(snap.prefs?.autoWarnOnSwitch));
      }
    }

    const status = root.querySelector(".lt-charpf-status");
    if (status) {
      if (!rep) {
        status.textContent = snap.prefs?.autoWarnOnSwitch
          ? "切换角色时自动检查源码，仅提示，不修改正则和脚本。"
          : "自动体检已关闭，可手动查看正则和脚本中的性能线索。";
      } else if (!rep.hasCharacter) {
        status.textContent = "当前未打开具体角色卡（处于主页或群聊中）。";
      } else if (rep.items.length === 0) {
        status.textContent = `角色「${rep.charName}」体检通过（正则 ${rep.stats.regexTotal} 条 · 脚本 ${rep.stats.scriptTotal} 个），暂未发现重型渲染或黑盒风险。`;
      } else {
        status.textContent =
          `角色「${rep.charName}」有 ${rep.items.length} 项静态线索，体检未熔断正则。` +
          rep.items.slice(0, 3).map((x) => x.title).join("、");
      }
    }
  }

  function paneVisible(panel, tab) {
    return panel && !state.minimized && panel.style?.display !== "none" && state.activeTab === tab;
  }

  function restorePanelToEnvBenchmarkResults() {
    ensurePanel();
    state.activeTab = "bench";
    setMinimized(false);
    renderEnvBenchmarkUi();
    WIN.requestAnimationFrame(() => {
      const panel = DOC.getElementById(PANEL_ID);
      const root = panel?.__tiRoot;
      const bodyEl = root?.querySelector(".lt-body");
      const targetEl = root?.querySelector(".lt-envbench-box");
      if (bodyEl && targetEl) {
        bodyEl.scrollTop = Math.max(0, targetEl.offsetTop - bodyEl.offsetTop - 8);
      }
    });
  }

  function renderEnvBenchmarkUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "bench")) return;
    const root = panel?.__tiRoot;
    const box = root?.querySelector(".lt-envbench-box");
    if (!box) return;
    const st = envBenchmark.getState();
    const startBtn = box.querySelector(".lt-bench-start-btn");
    const goBtn = box.querySelector(".lt-bench-go-btn");
    const skipBtn = box.querySelector(".lt-bench-skip-btn");
    const copyBtn = box.querySelector(".lt-bench-copy-btn");
    const switchChk = box.querySelector(".lt-bench-switch-chk");
    const panelChk = box.querySelector(".lt-bench-panel-chk");
    const statusEl = box.querySelector(".lt-bench-status");
    const resultEl = box.querySelector(".lt-bench-result");
    const isGate = st.stage === "await_scroll" || st.stage === "await_switch" || st.stage === "await_panel";

    if (switchChk) {
      switchChk.checked = envBenchIncludeSwitch;
      switchChk.disabled = Boolean(st.running);
    }
    if (panelChk) {
      panelChk.checked = envBenchIncludePanel;
      panelChk.disabled = Boolean(st.running);
    }
    if (startBtn) {
      startBtn.textContent = st.running ? "⏹ 停止跑分" : "▶ 开始流畅跑分 (~15s)";
    }
    if (goBtn) {
      goBtn.style.display = st.running && isGate ? "inline-block" : "none";
      goBtn.textContent =
        st.stage === "await_panel" ? "测切面板" : st.stage === "await_switch" ? "测开关回合" : "开始滚动";
    }
    if (skipBtn) {
      skipBtn.style.display = st.running ? "inline-block" : "none";
      skipBtn.textContent =
        st.stage === "await_panel" || st.stage === "panel"
          ? "跳过出分"
          : st.stage === "await_switch" || st.stage === "switch"
            ? (envBenchIncludePanel ? "跳过切聊" : "跳过出分")
            : "跳过当前步";
    }
    if (copyBtn) {
      copyBtn.disabled = Boolean(st.running || !st.lastReport);
    }
    if (statusEl) {
      if (st.running) {
        statusEl.textContent = isGate
          ? `⏸ ${st.stageTitle || "等待就位"} · ${st.hintText || ""}`
          : `⏳ ${st.stageTitle || "评测中"}${st.durationSec > 0 ? ` (${st.elapsedSec}/${st.durationSec}s)` : ""} · ${st.hintText || ""}`;
      } else if (st.lastReport) {
        const s = st.lastReport.score || {};
        statusEl.textContent = `上次跑分：${s.totalScore ?? 0}/100（${s.gradeLabel || "-"}）· 可点右侧「复制跑分报告」`;
      } else {
        statusEl.textContent = "请先进入任意角色聊天后再点开始：静态三桶审计 → 5s 静置 → 8s 滚动 → 切聊开关回合 → 切面板（每步可确认或跳过）。";
      }
    }
    if (resultEl) {
      const rep = st.lastReport;
      if (!rep) {
        resultEl.innerHTML = "";
        return;
      }
      const s = rep.score || {};
      const sa = rep.staticAudit || {};
      const cardB = sa.buckets?.card || {};
      const themeB = sa.buckets?.theme || {};
      const bgStyle =
        s.totalScore >= 75
          ? "rgba(16,185,129,.12);border:1px solid rgba(16,185,129,.38)"
          : s.totalScore >= 60
            ? "rgba(234,179,8,.12);border:1px solid rgba(234,179,8,.38)"
            : "rgba(239,68,68,.14);border:1px solid rgba(239,68,68,.42)";
      const deltaHtml =
        rep.previousScore != null
          ? `<span style="font-size:11px;margin-left:6px;opacity:.88;">（上次 ${rep.previousScore} → ${s.totalScore} · ${s.totalScore - rep.previousScore >= 0 ? `+${s.totalScore - rep.previousScore}` : s.totalScore - rep.previousScore}）</span>`
          : "";
      const dimsHtml = (s.dimensions || [])
        .map((d) => {
          const pct = d.status === "ok" && d.max > 0 ? Math.round((d.score / d.max) * 100) : 0;
          const valText = d.status === "ok" ? `${d.score}/${d.max}` : d.status === "unmoved" ? "未滑动" : "已跳过";
          return `<div style="display:flex;align-items:center;gap:6px;font-size:11.5px;margin-top:3px;">
            <span style="width:94px;flex:none;">${esc(d.label)}</span>
            <span style="flex:1;height:6px;border-radius:999px;background:rgba(127,127,127,.22);overflow:hidden;">
              <span style="display:block;height:100%;width:${pct}%;background:${pct >= 80 ? "#10b981" : pct >= 55 ? "#f59e0b" : "#ef4444"};"></span>
            </span>
            <span style="width:46px;text-align:right;font-variant-numeric:tabular-nums;">${esc(valText)}</span>
          </div>`;
        })
        .join("");

      const allNotes = [
        ...(s.attribution?.card || []).map((x) => `<li><b>[角色卡]</b> ${esc(x)}</li>`),
        ...(s.attribution?.theme || []).map((x) => `<li><b>[UI主题]</b> ${esc(x)}</li>`),
        ...(s.attribution?.scripts || []).map((x) => `<li><b>[脚本/交互]</b> ${esc(x)}</li>`),
      ].join("");

      resultEl.innerHTML = `
        <div style="margin-top:6px;padding:8px 10px;border-radius:6px;background:${bgStyle};font-size:12px;line-height:1.5;">
          <div style="display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:4px;">
            <span><b>${esc(s.gradeLabel || "-")}</b>${deltaHtml}</span>
            <span style="font-size:16px;font-weight:800;font-variant-numeric:tabular-nums;">${s.totalScore ?? 0}<span style="font-size:11px;font-weight:500;opacity:.75;"> / 100</span></span>
          </div>
          ${dimsHtml}
          <div style="margin-top:5px;font-size:11.5px;opacity:.9;">
            生效特效三桶 · 角色卡(毛玻璃 ${cardB.backdropCount ?? 0} / 重阴影 ${cardB.heavyShadowCount ?? 0}) ｜ 外层UI主题(毛玻璃 ${themeB.backdropCount ?? 0} / 重阴影 ${themeB.heavyShadowCount ?? 0} · 已排除关闭声明 ${themeB.styleAudit?.disabledOrNeutralDecls ?? 0} 条)
          </div>
          <ul style="margin:4px 0 0 16px;padding:0;font-size:11.5px;">${allNotes}</ul>
        </div>
      `;
    }
  }

  function restorePanelToIdleHeatResults() {
    ensurePanel();
    state.activeTab = "bench";
    setMinimized(false);
    renderIdleHeatProbeUi();
    WIN.requestAnimationFrame(() => {
      const panel = DOC.getElementById(PANEL_ID);
      const root = panel?.__tiRoot;
      const bodyEl = root?.querySelector(".lt-body");
      const targetEl = root?.querySelector(".lt-heat-box");
      if (bodyEl && targetEl) {
        const top = Math.max(0, targetEl.offsetTop - bodyEl.offsetTop - 8);
        bodyEl.scrollTop = top;
      }
    });
  }

  function renderIdleHeatProbeUi() {
    const panel = DOC.getElementById(PANEL_ID);
    if (!paneVisible(panel, "bench")) return;
    const root = panel?.__tiRoot;
    if (!root) return;
    const box = root.querySelector(".lt-heat-box");
    if (!box) return;
    const st = idleHeatProbe.getState();
    const startBtn = box.querySelector(".lt-heat-start-btn");
    const copyBtn = box.querySelector(".lt-heat-copy-btn");
    const statusEl = box.querySelector(".lt-heat-status");
    const resultEl = box.querySelector(".lt-heat-result");
    const durBtns = box.querySelectorAll(".lt-heat-dur");
    for (const b of durBtns) {
      const sec = Number(b.getAttribute("data-sec"));
      b.classList.toggle("active", sec === idleHeatDurationSec);
      b.disabled = Boolean(st.running);
    }
    if (startBtn) {
      startBtn.textContent = st.running ? "⏹ 提前结束" : `▶ 静置测温 (${idleHeatDurationSec}s)`;
    }
    if (copyBtn) {
      copyBtn.disabled = Boolean(st.running || !st.lastReport);
    }
    if (statusEl) {
      if (st.running) {
        const p = idleHeatLiveProgress;
        const stats = p?.stats || {};
        statusEl.textContent = `⏳ 正在静置采样 ${p?.elapsedSec ?? 0}/${idleHeatDurationSec} 秒（已最小化面板让出聊天画面，请勿触碰屏幕）· 无限动画 ${stats.infiniteAnims ?? 0} · 毛玻璃 ${stats.backdropCount ?? 0} · 长任务 ${stats.longTasks ?? 0} · 静置DOM改动 ${stats.domMutations ?? 0}`;
      } else if (st.lastReport) {
        statusEl.textContent = `测温完成（${(st.lastReport.durationMs / 1000).toFixed(1)} 秒）· 判定：${st.lastReport.verdict?.label || "-"} · 可点右侧「复制取证报告」`;
      } else {
        statusEl.textContent = "点击「静置测温」后将自动最小化面板让出聊天画面，倒计时结束后自动弹回并提示复制报告。";
      }
    }
    if (resultEl) {
      const rep = st.lastReport;
      if (!rep) {
        resultEl.innerHTML = "";
        return;
      }
      const levelBg =
        rep.verdict.level === "critical"
          ? "rgba(239,68,68,.15);border:1px solid rgba(239,68,68,.45)"
          : rep.verdict.level === "hot"
            ? "rgba(245,158,11,.14);border:1px solid rgba(245,158,11,.42)"
            : rep.verdict.level === "warm"
              ? "rgba(234,179,8,.11);border:1px solid rgba(234,179,8,.35)"
              : "rgba(16,185,129,.11);border:1px solid rgba(16,185,129,.35)";
      const rescueBtns = (rep.verdict.recommendations || [])
        .filter((r) => r.key && r.key !== "scriptInspect" && chatMediaGuard)
        .map((r) => {
          const alreadyOn = Boolean(chatMediaGuard.prefs?.[r.key]);
          const labelMap = {
            blockCardAudio: alreadyOn ? "✔ 禁音乐已开启" : "🔇 一键禁止角色卡音乐",
            freezeCardAnimations: alreadyOn ? "✔ 冻动画已开启" : "🧊 一键冻结无限动画/帧循环",
            stabilizeCardLayout: alreadyOn ? "✔ 防撑高已开启" : "📐 一键阻止卡片无限撑高",
            reduceCardEffects: alreadyOn ? "✔ 降毛玻璃已开启" : "🫥 一键降级毛玻璃特效",
          };
          return `<button type="button" class="lt-btn lt-heat-rescue-btn" data-cmg-key="${esc(r.key)}" ${alreadyOn ? "disabled" : ""} style="padding:2px 8px;font-size:11px;">${esc(labelMap[r.key] || r.text)}</button>`;
        })
        .join("");

      const domDurSec = Math.max(1, (rep.durationMs || 1000) / 1000);
      const cardMutN = (rep.domMutations.chatRecords || 0) + (rep.domMutations.frameRecords || 0);
      const hasPeriodicNoop = (rep.domMutations.periodicNoopContainers?.length || 0) > 0;
      const domTag =
        rep.verdict?.level !== "cool" &&
        (hasPeriodicNoop || (rep.domMutations.totalRecords || 0) / domDurSec >= 2.0 || cardMutN >= 10)
          ? "[DOM狂改]"
          : "[轻量UI变动]";
      const samplesHtml = [
        ...(rep.animations.samples || []).slice(0, 4).map((s) => `<li>[动画] <b>${esc(s.where)}</b> <code>${esc(s.target)}</code> → ${esc(s.name)}</li>`),
        ...(rep.compositor.samples || []).slice(0, 3).map((s) => `<li>[毛玻璃] <b>${esc(s.where)}</b> <code>${esc(s.target)}</code> → 面积 ${s.areaPx}px²</li>`),
        ...(rep.domMutations.hotTargets || []).slice(0, 3).map((t) => {
          const extras = [];
          if (t.ancestorId && !t.label.includes(t.ancestorId)) extras.push(`容器 <code>${esc(t.ancestorId)}</code>`);
          else if (t.containerId && !t.label.includes(t.containerId)) extras.push(`容器 <code>${esc(t.containerId)}</code>`);
          if (t.noopAttrCount > 0) extras.push(`同值冗余覆写 ${t.noopAttrCount} 次`);
          if (t.attrNames?.length) extras.push(`属性 <code>${esc(t.attrNames.join(" / "))}</code>`);
          const extraHtml = extras.length ? `（${extras.join(" · ")}）` : "";
          return `<li>${domTag} <b>${esc(t.bucket)}</b> <code>${esc(t.label)}</code> → ${t.count} 次${extraHtml}</li>`;
        }),
      ].join("");

      const noopUiNote = (rep.domMutations.noopAttrRecords || 0) > 0
        ? ` · 同值冗余覆写 ${rep.domMutations.noopAttrRecords} 次`
        : "";
      resultEl.innerHTML = `
        <div style="margin-top:6px;padding:7px 9px;border-radius:6px;background:${levelBg};font-size:12px;line-height:1.5;">
          <div><b>${esc(rep.verdict.label)}</b>${rep.characterContext?.hasCharacter ? ` · 角色「${esc(rep.characterContext.charName || "未知")}」(${rep.characterContext.floorCount}楼)` : ""}</div>
          <div style="margin-top:3px;opacity:.9;">
            帧率 <b>${rep.frames.avgFps} FPS</b>${rep.frames.nominalHz && rep.frames.nominalHz !== 60 ? ` (${rep.frames.nominalHz}Hz 基准)` : ""}（掉帧 ${rep.frames.jankFrames} · 冻帧 ${rep.frames.freezeFrames} · 最高间隔 ${Math.round(rep.frames.maxGapMs)}ms）｜
            长任务 <b>${rep.longTasks.count}</b>（${Math.round(rep.longTasks.tbtMs)}ms）｜
            无限动画 <b>CSS ${rep.animations.peakCssInfinite} + WAAPI ${rep.animations.peakWaapiInfinite}</b>｜
            毛玻璃 <b>${rep.compositor.peakBackdropCount} 处(${Math.round(rep.compositor.peakBackdropViewportRatio * 100)}% 视口)</b>｜
            静置DOM改动 <b>${rep.domMutations.totalRecords} 次</b>（#chat ${rep.domMutations.chatRecords} · 浮窗/head ${rep.domMutations.hostOverlayRecords} · iframe ${rep.domMutations.frameRecords}${noopUiNote}）｜
            气泡自增高 <b>+${rep.framesGrowth.maxDeltaPx}px</b>
          </div>
          <ul style="margin:4px 0 0 16px;padding:0;">
            ${(rep.verdict.findings || []).map((f) => `<li>${esc(f)}</li>`).join("")}
            ${samplesHtml}
          </ul>
          ${rescueBtns ? `<div class="lt-row" style="margin-top:6px;gap:6px;flex-wrap:wrap;">${rescueBtns}</div>` : ""}
        </div>
      `;
    }
  }

  function renderPanelData() {
    WIN.__stPerfRecords = state.records;
    updateMinPill();
    const panel = DOC.getElementById(PANEL_ID);
    const root = panel?.__tiRoot;
    if (!root || !paneVisible(panel, state.activeTab)) return;
    updateTabBadges();
    if (state.activeTab === "boost") {
      syncSideStoryCard(root,sideStoryState?.());
      renderBudget.refresh();
      updateRegexLiteUi(root);
      updateAvatarCacheUi();
      updateWiCacheUi();
      updateVListUi();
      updatePresetBoostUi();
      updateRegexShieldUi();
      updateUiBoostUi();
      updateEditorPerfUi();
      updateLibraryBoostUi();
      updateChatMediaGuardUi();
      updateFrontendBoostsUi();
      return;
    }
    if (state.activeTab === "tools") {
      syncOrbDockCard(root,orbDockState?.());
      renderBudget.refresh();
      renderScriptButlerUi();
      updateExtCleanerUi();
      return;
    }
    if (state.activeTab === "tle") {
      updateLiveTleUi();
      renderAuditBox();
      return;
    }
    updateCharPreflightUi();
    updateBlackBoxUi();
    renderEnvBenchmarkUi();
    renderIdleHeatProbeUi();
    const shieldBar = root.querySelector(".lt-shield-bar");
    if (shieldBar) {
      shieldBar.style.display = "flex";
      const rulesHtml = state.shieldRules.length
        ? state.shieldRules
            .map((r) => {
              const st = getShieldRuleStatus(r.id);
              const stText =
                st.status === "matched"
                  ? "已生效"
                  : st.status === "ambiguous"
                    ? "歧义未静默"
                    : st.status === "legacy_reconfirm_required"
                      ? "旧版规则需重确认"
                      : st.status === "unmatched"
                        ? "未匹配"
                        : "待核对";
              return `<div class="lt-diag-item" style="font-size:12px;">
                <span><b>${esc(r.owner)}</b>${r.fnName ? ` · ${esc(r.fnName)}` : ""} <span class="lt-dup-pill">${esc(stText)}</span><br><span style="opacity:.75;">${esc(r.sourcePath || r.snippet)}</span></span>
                <button type="button" class="lt-btn lt-shield-unmute-one" data-shield-id="${esc(r.id)}" style="flex:none;padding:2px 7px;font-size:12px;">恢复</button>
              </div>`;
            })
            .join("")
        : "";

      const live = state.shieldLiveScan;
      const visibleItems = live
        ? (state.shieldShowProtectedCore
            ? live.items
            : live.items.filter((x) => !x.isCoreScript && !x.isHostBridge))
        : [];
      const cs = live?.characterCardSummary;
      const cardAssetsHtml = cs?.hasCharacter
        ? `<div style="margin-top:5px;padding:6px 8px;border-radius:6px;background:rgba(59,130,246,.10);border:1px solid rgba(59,130,246,.32);font-size:12px;">
            <b>🃏 当前角色卡配套脚本与正则（${esc(cs.charName || "当前角色")} · 启用脚本 ${cs.scripts.length} 个 · 风险正则 ${cs.heavyRegexes.length}/${cs.totalRegexCount} 条）</b>
            <div style="opacity:.82;margin-top:2px;">角色卡内置脚本通过上方「助手桥接」挂载，不另注册原生 CHAT_CHANGED 监听；如开卡就发热请同时看此处与下方「静置热负载探针」。</div>
            ${cs.scripts.map((s) => {
              const hints = [
                s.moCount ? `Observer×${s.moCount}` : "",
                s.intervalCount ? `Interval×${s.intervalCount}` : "",
                s.backdropCount ? `毛玻璃×${s.backdropCount}` : "",
                s.waapiCount ? `.animate()×${s.waapiCount}` : "",
              ].filter(Boolean);
              return `<div style="margin-top:2px;">• [助手脚本] <b>${esc(s.name)}</b>（${s.kb}KB${hints.length ? ` · ${esc(hints.join(" / "))}` : ""}）</div>`;
            }).join("")}
            ${cs.heavyRegexes.slice(0, 6).map((r) => `<div style="margin-top:2px;">• [卡内正则 · ${esc(String(r.riskLevel || "medium").toUpperCase())}] <b>${esc(r.name)}</b>（${(Number(r.replaceLength || 0) / 1024).toFixed(1)}KB · ${esc((r.tags || []).slice(0, 3).join(" / "))}）</div>`).join("")}
          </div>`
        : "";
      const liveHtml = live
        ? `<div class="lt-row" style="margin-top:2px;justify-content:space-between;">
            <span class="lt-sub-status">最近扫描 (${esc(live.scannedAt)})：第三方/助手脚本 ${live.thirdPartyCount ?? visibleItems.length} 个${live.flaggedCount ? `（🔴 风险线索 ${live.flaggedCount} 个）` : ""} · 已自动保护酒馆核心/内置/桥接 ${live.protectedCount ?? 0} 个</span>
            <label class="lt-switch-label" style="font-weight:400;font-size:11px;flex:none;">
              <input type="checkbox" class="lt-shield-show-core" ${state.shieldShowProtectedCore ? "checked" : ""}>
              <span>显示核心(只读)</span>
            </label>
          </div>
          ${cardAssetsHtml}
          ${visibleItems.length === 0 ? `<div class="lt-sub-status">未发现可静默的第三方/助手脚本 CHAT_CHANGED 监听器。</div>` : ""}
          ${visibleItems
            .slice(0, 15)
            .map((it) => {
              const mutedNow = isListenerShieldedById(it.shieldId);
              const isRisk = it.riskTags.length > 0 && !it.isCoreScript && !it.isHostBridge;
              const subTxt =
                it.subScriptHint && !String(it.guess || "").includes(it.subScriptHint)
                  ? ` · 子脚本:${it.subScriptHint}`
                  : "";
              const actionEl = it.canShield
                ? `<button type="button" class="lt-btn lt-shield-toggle-btn" style="flex:none;padding:2px 7px;font-size:12px;" data-shield-id="${esc(it.shieldId)}" data-owner="${esc(it.guess)}" data-fn="${esc(it.fnName)}" data-src="${esc(it.sourcePath || "")}" data-snip="${esc(it.snippet || "")}">${mutedNow ? "↩ 恢复" : "🚫 单点静默"}</button>`
                : `<span style="flex:none;font-size:11px;opacity:.72;" title="${esc(it.shieldBlockReason || "")}">${it.isCoreScript ? "酒馆核心·受保护" : it.isHostBridge ? "助手桥接·受保护" : "不可唯一隔离"}</span>`;
              const rowStyle = isRisk
                ? "font-size:12px;margin-top:3px;padding:4px 6px;border-radius:6px;background:rgba(239,68,68,.14);border:1px solid rgba(239,68,68,.42);"
                : "font-size:12px;";
              return `<div class="lt-diag-item" style="${rowStyle}">
                <span><b>${isRisk ? "💣 " : ""}#${it.index} ${esc(it.guess)}${esc(subTxt)}</b>${it.riskTags.length ? ` <span class="lt-dup-pill">${esc(it.riskTags.join(" · "))}</span>` : ""}<br><span style="opacity:.78;">${esc(it.sourcePath || it.snippet || "(无来源路径)")}</span></span>
                ${actionEl}
              </div>`;
            })
            .join("")}`
        : `<div class="lt-sub-status">点击右侧「扫描当前切聊监听」可直接定位第三方与酒馆助手子脚本的 CHAT_CHANGED 回调，同时列出当前角色卡自带脚本与重型正则。</div>`;

      shieldBar.innerHTML = `
        <div class="lt-row">
          <span class="lt-section-label">💣 性能炸弹 & 🔪 单点切聊静默 (${state.shieldRules.length})</span>
          <button type="button" class="lt-btn primary lt-shield-scan-live" style="padding:2px 8px;font-size:12px;">扫描当前切聊监听</button>
          <button type="button" class="lt-btn lt-shield-copy-btn" style="padding:2px 8px;font-size:12px;">复制报告</button>
          ${state.shieldRules.length ? `<button type="button" class="lt-btn lt-shield-clear-all" style="padding:2px 7px;font-size:12px;">全部恢复</button>` : ""}
        </div>
        ${rulesHtml}
        ${liveHtml}
      `;
    }

    const summaryEl = root.querySelector(".lt-summary-box");
    const listEl = root.querySelector(".lt-list");
    const countEl = root.querySelector(".lt-rec-count");
    const copyAllBtn = root.querySelector(".lt-copy");

    if (countEl) {
      countEl.textContent = `测速记录 (${state.records.length})`;
    }
    if (copyAllBtn && !copyAllBtn.dataset.flashing) {
      copyAllBtn.textContent =
        state.records.length > 0
          ? `复制报告 (${state.records.length})`
          : "复制全部报告";
    }

    renderBlackholeRadarUi();
    renderScriptButlerUi();
    renderSummaryBox(summaryEl);
    renderDiffBox(root.querySelector(".lt-diff-box"));

    if (listEl) {
      if (state.records.length === 0) {
        listEl.innerHTML = `<div class="lt-empty">暂无测速记录<br>点「测一次」会自动最小化，进聊天测完后自动弹出展示结果</div>`;
      } else {
        listEl.innerHTML = "";
        for (let i = state.records.length - 1; i >= 0; i--) {
          const rec = state.records[i];
          const badges = [];
          if (rec.note) badges.push(`<span class="lt-tag-badge">${esc(rec.note)}</span>`);
          if (rec.diag?.avatarCacheActive) badges.push(`<span class="lt-boost-pill">⚡头像</span>`);
          if (rec.diag?.wiCacheActive) badges.push(`<span class="lt-boost-pill">📚世界书</span>`);
          if (rec.diag?.regexShieldActive) badges.push(`<span class="lt-boost-pill">🛡️正则</span>`);
          if (rec.diag?.uiBoostActive) badges.push(`<span class="lt-boost-pill">🖼️界面</span>`);
          const isPresetRec = rec.kind === "preset" || rec.diag?.kind === "preset";
          if (isPresetRec) {
            const pd = rec.diag?.presetDiag || {};
            badges.push(`<span class="lt-rt-pill">🎛️预设切换</span>`);
            badges.push(
              pd.presetBoostActive
                ? `<span class="lt-boost-pill">优化:开</span>`
                : `<span class="lt-tag-badge">优化:关</span>`
            );
          } else {
            if (rec.diag?.vListActive) badges.push(`<span class="lt-boost-pill">🧬虚拟化</span>`);
            if (rec.close) badges.push(`<span class="lt-rt-pill">🔄开关回合</span>`);
          }
          if (rec.diag?.tleEnv?.detected) badges.push(`<span class="lt-tle-pill" title="${esc(rec.diag.tleEnv.summary)}">🧩${esc(rec.diag.tleEnv.fingerprint)}</span>`);

          const pd = rec.diag?.presetDiag;
          const card = DOC.createElement("div");
          card.className = "lt-rec-card";
          card.innerHTML = `
            <div class="lt-rec-top">
              <div class="lt-rec-title">
                <span class="lt-idx-badge">#${rec.index}</span>${badges.join("")}${esc(rec.chatId)}
              </div>
              <div class="lt-rec-btns">
                <button type="button" class="lt-card-trace-btn lt-card-copy-btn" data-id="${rec.id}" title="下载完整 Trace (.json)，自定义事件瀑布图">Trace</button>
                <button type="button" class="lt-card-copy-btn lt-card-copy-md" data-id="${rec.id}" title="仅复制 #${rec.index} 的归因报告">复制</button>
                <button type="button" class="lt-del-btn" data-id="${rec.id}" title="删除此条记录">×</button>
              </div>
            </div>
            <div class="lt-metric-line">
              <span>${isPresetRec ? "① 列表DOM与排序完成" : "① 事件完成 (CHAT_CHANGED)"}</span>
              <span class="lt-mono lt-c1">${fmtMs(rec.eventMs)}</span>
            </div>
            <div class="lt-metric-line">
              <span>② 画面绘制完成 (可交互)</span>
              <span class="lt-mono lt-c2">${fmtMs(rec.paintMs)}</span>
            </div>
            <div class="lt-metric-line">
              <span>${isPresetRec ? "③ 彻底稳定 (含异步/Token)" : `③ DOM 稳定${rec.capped ? " (达5s上限)" : " (含异步)"}`}</span>
              <span class="lt-mono lt-c3">${fmtMs(rec.settleMs)}</span>
            </div>
            ${rec.close ? `<div class="lt-rt-close-box">
              <div class="lt-metric-line">
                <span>🔄 关闭事件 / 主页绘制 / 主页稳定</span>
                <span class="lt-mono lt-c3">${fmtShort(rec.close.eventMs)} / ${fmtShort(rec.close.paintMs)} / ${fmtShort(rec.close.settleMs)}</span>
              </div>
              <div class="lt-metric-line">
                <span>回合合计 (开+关绘制) · 关后监听 ${rec.close.summary?.listenersOpen ?? "?"}→${rec.close.summary?.listenersClose ?? "?"}</span>
                <span class="lt-mono lt-c2">${fmtShort(rec.paintMs + rec.close.paintMs)}</span>
              </div>
            </div>` : ""}
            <div class="lt-meta-line">
              ${
                isPresetRec && pd
                  ? `条目 ${pd.prevPromptCount}→${pd.nextPromptCount} (启用${pd.enabledCount}) · Sortable ${pd.sortableCalls}次/${fmtShort(pd.sortableMs)} (${pd.sortableMode === "native" ? "原生" : pd.sortableMode === "external" ? "外部" : "合批"}) · 卡顿 ${rec.diag?.longTaskCount ?? 0}次/${fmtShort(rec.diag?.longTaskTotalMs)} · ${rec.time}`
                  : `总楼层 ${rec.totalMes} · 挂载 ${rec.renderedMes} · DOM ${rec.domNodes}${rec.heapMB !== null ? ` · 堆 ${rec.heapMB}MB` : ""} · ${rec.time}`
              }
            </div>
            ${(rec.diag?.perfBombs || []).length ? `<div style="margin-top:4px;padding:4px 7px;border-radius:6px;background:rgba(239,68,68,.14);border:1px solid rgba(239,68,68,.42);font-size:12px;">💣 检出 <b>${rec.diag.perfBombs.length}</b> 个切聊性能炸弹（头号：${esc(rec.diag.perfBombs[0].owner)} · 同步 ${fmtShort(rec.diag.perfBombs[0].syncMs)}）— 展开下方明细可查看原因并单点静默</div>` : ""}
            ${renderDiagHtml(rec)}
          `;
          listEl.appendChild(card);
        }
      }
    }

  }

  function isCloseOrEmptyChat(chatId, ctx) {
    const rawId = chatId !== undefined && chatId !== null ? String(chatId).trim() : "";
    const ctxId = ctx?.chatId !== undefined && ctx?.chatId !== null ? String(ctx.chatId).trim() : "";
    const effectiveId = rawId || ctxId;
    const totalMes = Array.isArray(ctx?.chat) ? ctx.chat.length : 0;

    const hasCharacter = ctx?.characterId !== undefined && ctx?.characterId !== null && ctx?.characterId !== "";
    const hasGroup = Boolean(ctx?.groupId);

    if (!effectiveId) return { skip: true, isClose: true, reason: "关闭聊天 / 回到主页" };
    if (!hasCharacter && !hasGroup && totalMes === 0) {
      return { skip: true, isClose: true, reason: "未打开角色或群聊" };
    }
    if (totalMes === 0) {
      return { skip: true, isClose: false, reason: "空白聊天 (0楼)" };
    }
    if (state.minFloors > 0 && totalMes < state.minFloors) {
      return { skip: true, isClose: false, reason: `楼层 ${totalMes} 低于门槛 ${state.minFloors} 楼` };
    }
    return { skip: false, isClose: false, effectiveId, totalMes };
  }

  function setActiveTab(tabName, savePref = true) {
    const valid = ["boost", "bench", "tools", "tle"].includes(tabName) ? tabName : "boost";
    if (valid !== "tools") { resetRoll?.(); resetTagCleaner?.(); resetReasoningCleaner?.(); }
    state.activeTab = valid;
    if (savePref) saveJsonPref(STORAGE_KEY_TAB, { tab: valid });

    const panel = DOC.getElementById(PANEL_ID);
    const root = panel?.__tiRoot;
    if (!root) return;

    root.querySelectorAll(".lt-tab-btn").forEach((btn) => {
      const isAct = btn.getAttribute("data-tab") === valid;
      btn.classList.toggle("active", isAct);
      btn.setAttribute("aria-selected", String(isAct));
    });
    root.querySelectorAll(".lt-tab-pane").forEach((pane) => {
      pane.classList.toggle("active", pane.getAttribute("data-pane") === valid);
    });

    const actions = root.querySelector(".lt-actions");
    if (actions) actions.style.display = valid === "bench" ? "" : "none";
    if (valid === "tle") loadTleLab(root.querySelector(".lt-lab"));
    renderPanelData();
    syncRunButtons();
    const bodyEl = root.querySelector(".lt-body");
    if (bodyEl) bodyEl.scrollTop = 0;
  }

  function updateTabBadges() {
    const panel = DOC.getElementById(PANEL_ID);
    const root = panel?.__tiRoot;
    if (!root) return;

    const benchBadge = root.querySelector(".lt-tab-count-bench");
    if (benchBadge) {
      benchBadge.classList.toggle("warn", notableInterruption(state.recoveredCrash));
      benchBadge.textContent = notableInterruption(state.recoveredCrash) ? "!" : String(state.records.length);
      benchBadge.style.display = notableInterruption(state.recoveredCrash) || state.records.length ? "inline-block" : "none";
    }
    const boostBadge = root.querySelector(".lt-tab-count-boost");
    if (boostBadge) {
      const tripped = regexShield?.getUiSnapshot?.()?.stats?.trippedCount || 0;
      const { onCount, total } = getEnabledBoostSummary();
      boostBadge.classList.toggle("warn", tripped > 0);
      boostBadge.textContent = tripped ? `熔断${tripped}` : `${onCount}/${total}`;
    }

    const tleBadge = root.querySelector(".lt-tab-count-tle");
    if (tleBadge) {
      const tle = state.liveTleSnapshot;
      if (tle?.multiBootstrapWarning) {
        tleBadge.textContent = `!×${tle.bootstraps.length}`;
        tleBadge.classList.add("warn");
        tleBadge.style.display = "inline-block";
      } else if (tle?.detected) {
        tleBadge.textContent = `${tle.chatChangedCount}`;
        tleBadge.classList.remove("warn");
        tleBadge.style.display = "inline-block";
      } else {
        tleBadge.style.display = "none";
      }
    }
  }

  function restorePanelAndScrollToResults() {
    const panel = ensurePanel();
    state.activeTab = "bench";
    setMinimized(false);
    mobileGuard.render();

    WIN.requestAnimationFrame(() => {
      const root = panel.__tiRoot;
      const bodyEl = root?.querySelector(".lt-body");
      const targetEl = root?.querySelector(".lt-rec-header");
      if (bodyEl && targetEl) {
        const top = Math.max(0, targetEl.offsetTop - bodyEl.offsetTop - 8);
        bodyEl.scrollTop = top;
      }
    });
  }

  function handleChatChanged(chatId) {
    if (!state.running) return;
    stopMeasureWatchers();

    const tEvent = WIN.performance.now();
    evidenceMark("chat-changed-probe");
    const ctx = getSTContext();
    const check = isCloseOrEmptyChat(chatId, ctx);

    // 判断当前是否处于「开关回合 · 等待手动关闭」阶段
    const isRoundtripClosePhase =
      state.mode === "roundtrip" &&
      state.roundtripStage === "await_close" &&
      Boolean(state.roundtripOpenRec);

    if (isRoundtripClosePhase) {
      if (!check.isClose) {
        state.armedAt = null;
        state.armedTarget = "";
        resetTraceBuffers();
        setStatus("当前等待「关闭聊天」（2/2）· 刚才检测到切入其他聊天，请手动点「关闭聊天」", "waiting");
        return;
      }
    } else if (check.skip) {
      state.armedAt = null;
      state.armedTarget = "";
      resetTraceBuffers();
      setStatus(`已自动忽略（${check.reason}）· 继续等待点进目标聊天`, "waiting");
      log("忽略无效切换:", check.reason);
      return;
    }

    const t0 =
      state.armedAt !== null && tEvent - state.armedAt < ARM_TIMEOUT_MS
        ? state.armedAt
        : null;
    state.armedAt = null;

    if (t0 === null) {
      resetTraceBuffers();
      setStatus(
        isRoundtripClosePhase
          ? "检测到聊天关闭，但未捕获点击起点 · 请手动点击关闭按钮"
          : "检测到聊天切换，但未捕获点击起点（可能为自动切换）",
        "waiting"
      );
      return;
    }

    const eventMs = Math.max(0, tEvent - t0);
    state.measuring = true;
    setStatus(
      isRoundtripClosePhase
        ? `正在结算关闭聊天与主页绘制 (${fmtShort(eventMs)})…`
        : `正在结算绘制与监听器归因 (${fmtShort(eventMs)})…`,
      "measuring"
    );

    WIN.requestAnimationFrame(() => {
      const tRaf1 = WIN.performance.now();
      evidenceMark("raf1");
      WIN.requestAnimationFrame(() => {
        if (!state.running) return;
        const tPaint = WIN.performance.now();
        evidenceMark("raf2");
        const paintMs = Math.max(eventMs, tPaint - t0);
        let lastMutationAt = tPaint;

        const finish = (tSettled, capped = false) => {
          stopMeasureWatchers();
          if (!state.running) return;

          let latestCtx;
          let chatEl;
          let tEnd;
          let diag;
          try {
            latestCtx = getSTContext();
            chatEl = DOC.getElementById("chat");
            tEnd = Math.max(tPaint, tSettled);
            diag = buildDiagnostics(t0, tEvent, tRaf1, tPaint, tEnd, latestCtx);
          } catch (err) {
            log("测速结算抛出异常，已强制撤销全部临时探针", err);
            state.running = false;
            state.roundtripStage = null;
            state.roundtripOpenRec = null;
            state.roundtripOpenEnrichArgs = null;
            stopListeners();
            setStatus("测速结算异常，已自动撤销全部临时探针", "err");
            syncRunButtons();
            return;
          }
          const enrichArgs = diag._enrichArgs;
          delete diag._enrichArgs;

          // A. 开关回合 · 第 2 步（关闭聊天完成）→ 与第 1 步合并成完整回合记录
          if (isRoundtripClosePhase && state.roundtripOpenRec) {
            const openRec = state.roundtripOpenRec;
            const openEnrich = state.roundtripOpenEnrichArgs;
            state.roundtripOpenRec = null;
            state.roundtripOpenEnrichArgs = null;
            state.roundtripStage = null;

            const closeDomNodes = chatEl ? chatEl.querySelectorAll("*").length : 0;
            const closeHeapMB = getMemoryMB();
            const openAllListeners = openRec.diag?.totalAllListeners ?? null;
            const closeAllListeners = diag.totalAllListeners ?? null;
            const openTleListeners = openRec.diag?.tleEnv?.totalListenerCount ?? null;
            const closeTleListeners = diag.tleEnv?.totalListenerCount ?? null;

            openRec.close = {
              eventMs: Number(eventMs.toFixed(1)),
              paintMs: Number(paintMs.toFixed(1)),
              settleMs: Number(Math.max(paintMs, tEnd - t0).toFixed(1)),
              capped,
              domNodes: closeDomNodes,
              heapMB: closeHeapMB,
              time: nowTimeStr(),
              diag,
              summary: {
                totalPaintMs: Number((openRec.paintMs + paintMs).toFixed(1)),
                domCleared: Math.max(0, (openRec.domNodes || 0) - closeDomNodes),
                heapDeltaMB:
                  openRec.heapMB !== null && closeHeapMB !== null
                    ? Number((closeHeapMB - openRec.heapMB).toFixed(1))
                    : null,
                listenersOpen: openAllListeners,
                listenersClose: closeAllListeners,
                listenerDelta:
                  openAllListeners !== null && closeAllListeners !== null
                    ? closeAllListeners - openAllListeners
                    : null,
                tleListenersOpen: openTleListeners,
                tleListenersClose: closeTleListeners,
                tleListenerDelta:
                  openTleListeners !== null && closeTleListeners !== null
                    ? closeTleListeners - openTleListeners
                    : null,
              },
            };

            resetTraceBuffers();
            state.armedTarget = "";

            openRec.index = state.records.length + 1;
            state.records.push(openRec);
            state.batchCapturedCount += 1;
            log("开关回合测速完成", openRec);

            // 后台源码归因（分别补齐开启阶段与关闭阶段）
            if (openEnrich) {
              enrichRecordAttribution(openRec, openEnrich.runRefs, openEnrich.snapData, openRec.diag);
            }
            if (enrichArgs) {
              enrichRecordAttribution(openRec, enrichArgs.runRefs, enrichArgs.snapData, openRec.close.diag);
            }

            state.running = false;
            stopListeners();
            state.batchCapturedCount = 0;
            setStatus(
              `回合完成 #${openRec.index} · 开 ${fmtShort(openRec.paintMs)} + 关 ${fmtShort(openRec.close.paintMs)} = ${fmtShort(openRec.close.summary.totalPaintMs)}`,
              "done"
            );
            restorePanelAndScrollToResults();
            return;
          }

          // B. 正常打开聊天记录
          const rec = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            index: state.records.length + 1,
            note: getCurrentNote(),
            chatId: check.effectiveId,
            eventMs: Number(eventMs.toFixed(1)),
            paintMs: Number(paintMs.toFixed(1)),
            settleMs: Number(Math.max(paintMs, tEnd - t0).toFixed(1)),
            capped,
            totalMes: Array.isArray(latestCtx?.chat) ? latestCtx.chat.length : check.totalMes,
            renderedMes: chatEl ? chatEl.querySelectorAll(":scope > .mes").length : 0,
            domNodes: chatEl ? chatEl.querySelectorAll("*").length : 0,
            heapMB: getMemoryMB(),
            time: nowTimeStr(),
            diag,
            close: null,
          };

          resetTraceBuffers();
          state.armedTarget = "";

          // B1. 开关回合 · 第 1 步完成 → 暂存开启记录，不弹面板，转入等待手动关闭
          if (state.mode === "roundtrip") {
            state.roundtripOpenRec = rec;
            state.roundtripOpenEnrichArgs = enrichArgs;
            state.roundtripStage = "await_close";
            // 重新包装 CHAT_CHANGED，确保刚打开聊天时动态挂载的新监听也会被关闭阶段归因
            if (latestCtx) wrapChatChangedListeners(latestCtx);
            setStatus(
              `已录开启 (${fmtShort(rec.paintMs)}) · 第 2/2 步：请手动点击「关闭聊天」`,
              "waiting"
            );
            updateMinPill();
            log("开关回合第 1/2 步（开启）已记录，等待手动关闭:", rec);
            return;
          }

          // B2. 单次 / 连续模式
          state.records.push(rec);
          state.batchCapturedCount += 1;
          log("测速完成", rec);

          // 测速计时已冻结，在后台执行源码级深度归因（零计时影响）
          if (enrichArgs) {
            enrichRecordAttribution(rec, enrichArgs.runRefs, enrichArgs.snapData);
          }

          if (state.mode === "once") {
            state.running = false;
            stopListeners();
            state.batchCapturedCount = 0;
            setStatus(`已完成 #${rec.index} · 绘制 ${fmtShort(rec.paintMs)} · 已自动停止`, "done");
            restorePanelAndScrollToResults();
          } else {
            renderPanelData();
            setStatus(
              `已记录 #${rec.index} · 绘制 ${fmtShort(rec.paintMs)} · 等待下一轮`,
              "waiting"
            );
          }
        };

        const chatEl = DOC.getElementById("chat");
        if (!chatEl || typeof WIN.MutationObserver !== "function") {
          finish(tPaint, false);
          return;
        }

        const scheduleSettle = () => {
          if (state.settleTimer !== null) WIN.clearTimeout(state.settleTimer);
          state.settleTimer = WIN.setTimeout(() => {
            WIN.requestAnimationFrame(() => finish(lastMutationAt, false));
          }, SETTLE_QUIET_MS);
        };

        state.activeObserver = new WIN.MutationObserver((mutations) => {
          const hasNodeChange = mutations.some(
            (m) => m.addedNodes.length > 0 || m.removedNodes.length > 0
          );
          if (!hasNodeChange) return;
          lastMutationAt = WIN.performance.now();
          scheduleSettle();
        });
        state.activeObserver.observe(chatEl, { childList: true, subtree: true });

        scheduleSettle();
        state.maxWatchTimer = WIN.setTimeout(() => {
          finish(lastMutationAt, true);
        }, SETTLE_MAX_MS);
      });
    });
  }

  function startListeners() {
    stopListeners();
    const ctx = getSTContext();
    if (!ctx || !ctx.eventSource || !ctx.event_types?.CHAT_CHANGED) {
      setStatus("未检测到 SillyTavern 上下文，请等待酒馆完全加载后再试", "err");
      return false;
    }

    installEventRegTracker("late-bench");
    resetTraceBuffers();
    installProfilerHooks(ctx);

    state.triggerAbort = new WIN.AbortController();
    const opts = { capture: true, signal: state.triggerAbort.signal };

    if (state.mode === "preset") {
      // 独立预设切换测速：打开透明 Sortable 耗时探针（加速关闭时 100% 跑原生逻辑，零行为修改）
      sortableHandleOpt.setSpy(true);
      snapshotStablePreset();
      state.presetLastClickAt = null;
      state.presetLastClickTarget = "";

      const onBeforeSelect = (e) => {
        if (state.measuring) return;
        const t = e.target;
        if (!t || t.nodeType !== 1) return;
        if (t.id === "settings_preset_openai") {
          snapshotStablePreset();
        }
      };
      DOC.addEventListener("pointerdown", onBeforeSelect, opts);
      DOC.addEventListener("focusin", onBeforeSelect, opts);

      // 捕获原生下拉框切换（在真正选定新预设的 change 瞬间起表，不计入翻找下拉框的等待时间）
      DOC.addEventListener(
        "change",
        (e) => {
          if (state.measuring || isOwnUiEvent(e)) return;
          const t = e.target;
          if (!t || t.nodeType !== 1) return;
          if (t.id === "settings_preset_openai") {
            const opt = t.options?.[t.selectedIndex];
            startActivePresetBench("#settings_preset_openai", opt?.text?.trim() || "", WIN.performance.now());
          }
        },
        opts
      );

      // 捕获第三方 / TLE 自定义预设按钮点击（跳过 <select> 本身防误计）
      DOC.addEventListener(
        "click",
        (e) => {
          if (state.measuring || isOwnUiEvent(e)) return;
          const t = e.target;
          if (t && t.nodeType === 1 && (t.tagName === "SELECT" || t.tagName === "OPTION")) return;
          state.presetLastClickAt = WIN.performance.now();
          state.presetLastClickTarget = describeElement(t);
        },
        opts
      );

      const es = ctx.eventSource;
      const et = ctx.event_types || ctx.eventTypes || {};
      const beforeKey = et.OAI_PRESET_CHANGED_BEFORE || "oai_preset_changed_before";
      const afterKey = et.OAI_PRESET_CHANGED_AFTER || "oai_preset_changed_after";
      const presetKey = et.PRESET_CHANGED || "preset_changed";

      state.presetSubList = [];
      const bindP = (evName, fn) => {
        if (!es || !evName) return;
        es.on(evName, fn);
        state.presetSubList.push([evName, fn]);
      };

      bindP(beforeKey, (arg) => {
        const name = presetEventName(arg);
        const clickT0 =
          state.presetLastClickAt && WIN.performance.now() - state.presetLastClickAt < 1000
            ? state.presetLastClickAt
            : WIN.performance.now();
        startActivePresetBench(state.presetLastClickTarget || beforeKey, name, clickT0);
      });
      bindP(afterKey, (arg) => {
        const name = presetEventName(arg);
        markActivePresetBenchAfter(name);
      });
      bindP(presetKey, (arg) => {
        if (!isOpenAiPresetEvent(arg)) return;
        const name = presetEventName(arg);
        markActivePresetBenchAfter(name);
      });

      return true;
    }

    const onTrigger = (e) => {
      if (state.measuring) return;
      if (isOwnUiEvent(e)) return;
      if (e.type === "keydown" && e.key !== "Enter") return;
      resetTraceBuffers();
      state.armedAt = WIN.performance.now();
      beginEvidence(state.armedAt);
      state.armedTarget = describeElement(e.target);
    };

    DOC.addEventListener("click", onTrigger, opts);
    DOC.addEventListener("keydown", onTrigger, opts);

    state.chatChangedHandler = handleChatChanged;
    ctx.eventSource.on(ctx.event_types.CHAT_CHANGED, state.chatChangedHandler);
    return true;
  }

  function stopListeners() {
    stopActivePresetBenchWatchers();
    state.presetBench = null;
    sortableHandleOpt.setSpy(false);
    stopMeasureWatchers();
    removeProfilerHooks();
    resetTraceBuffers();
    state.armedAt = null;
    state.armedTarget = "";
    state.triggerAbort?.abort();
    state.triggerAbort = null;

    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const removeFn = es?.removeListener || es?.off;

    if (Array.isArray(state.presetSubList) && state.presetSubList.length > 0 && es && typeof removeFn === "function") {
      for (const [evName, fn] of state.presetSubList) {
        try { removeFn.call(es, evName, fn); } catch (_) {}
      }
      state.presetSubList = [];
    }

    if (state.chatChangedHandler) {
      const ev = ctx?.event_types?.CHAT_CHANGED;
      if (es && ev && typeof removeFn === "function") {
        removeFn.call(es, ev, state.chatChangedHandler);
      }
      state.chatChangedHandler = null;
    }
  }

  function syncRunButtons() {
    const panel = DOC.getElementById(PANEL_ID);
    const root = panel?.__tiRoot;
    const toggle = root?.querySelector(".lt-run-toggle");
    if (toggle) {
      if (state.running) {
        toggle.textContent =
          state.mode === "continuous"
            ? "⏸ 停止连测"
            : state.mode === "roundtrip"
              ? "⏹ 结束回合"
              : "⏹ 取消等待";
        toggle.classList.add("danger");
        toggle.classList.remove("primary");
      } else {
        toggle.textContent =
          state.mode === "continuous"
            ? "▶ 开始连测"
            : state.mode === "roundtrip"
              ? "▶ 测一回合"
              : state.mode === "preset"
                ? "▶ 测预设"
                : "▶ 测一次";
        toggle.classList.add("primary");
        toggle.classList.remove("danger");
      }
    }

    root?.querySelectorAll(".lt-seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-mode") === state.mode);
    });

    updateMinPill();
  }

  function setRunning(active, options = {}) {
    const next = Boolean(active);
    const autoMinimize = options.autoMinimize !== false;
    if (next && tleLab?.active()) {
      setStatus("请先停止 TLE 专项采样。", "warn");
      return;
    }

    if (next) {
      state.running = true;
      state.roundtripStage = state.mode === "roundtrip" ? "await_open" : null;
      state.roundtripOpenRec = null;
      state.roundtripOpenEnrichArgs = null;

      const ok = startListeners();
      if (!ok) {
        state.running = false;
        state.roundtripStage = null;
        syncRunButtons();
        return;
      }
      state.batchCapturedCount = 0;

      const nextNum = state.records.length + 1;
      if (state.mode === "preset") {
        const curSnap = state.lastStablePreset || snapshotStablePreset();
        setStatus(
          `预设测速待命 (#${nextNum} · 优化:${state.presetBoostEnabled ? "开" : "关"}) · 当前 ${curSnap.promptCount} 条，去切换对话补全预设`,
          "waiting"
        );
      } else {
        const modeLabel =
          state.mode === "roundtrip"
            ? "开关回合 1/2"
            : state.mode === "once"
              ? "单次待命"
              : "连续监听";
        const floorHint = state.minFloors > 0 ? ` · 仅≥${state.minFloors}楼` : "";
        setStatus(`${modeLabel} (#${nextNum}${floorHint}) · 现在去点开目标聊天`, "waiting");
      }
      syncRunButtons();

      if (autoMinimize) {
        setMinimized(true);
      }
      log(`已启动计时与归因 (${state.mode})`);
    } else {
      const hadBatchRecords = state.mode === "continuous" && state.batchCapturedCount > 0;
      // 若在开关回合第 2 步中途手动取消，保留已测到的开启记录以免白测
      let savedPartialOpen = false;
      if (state.mode === "roundtrip" && state.roundtripOpenRec) {
        const partialRec = state.roundtripOpenRec;
        const partialEnrich = state.roundtripOpenEnrichArgs;
        partialRec.index = state.records.length + 1;
        state.records.push(partialRec);
        if (partialEnrich) {
          enrichRecordAttribution(partialRec, partialEnrich.runRefs, partialEnrich.snapData, partialRec.diag);
        }
        savedPartialOpen = true;
      }

      state.running = false;
      state.roundtripStage = null;
      state.roundtripOpenRec = null;
      state.roundtripOpenEnrichArgs = null;
      stopListeners();
      state.batchCapturedCount = 0;
      setStatus(
        savedPartialOpen
          ? "已手动结束回合 · 已保留前半段开启记录"
          : "已停止 · 点击按钮开始下一轮",
        savedPartialOpen ? "done" : "idle"
      );
      syncRunButtons();
      if ((hadBatchRecords || savedPartialOpen) && state.minimized) {
        restorePanelAndScrollToResults();
      }
      log("已停止计时");
    }
  }

  function layoutPanel(panel) {
    const viewport = WIN.visualViewport;
    const vw = viewport?.width || WIN.innerWidth;
    const vh = viewport?.height || WIN.innerHeight;
    const gutter = 8;
    const panelW = Math.min(448, Math.max(296, vw - gutter * 2));
    const maxH = Math.min(760, Math.max(340, Math.round(vh * 0.86)));

    const set = (key, value) => panel.style.setProperty(key, value, "important");
    set("width", `${panelW}px`);
    set("max-height", `${maxH}px`);

    if (state.posX === null || state.posY === null) {
      state.posX = Math.max(gutter, vw - panelW - 16);
      state.posY = Math.max(gutter, 58);
    }
    const rectH = panel.offsetHeight || Math.min(560, maxH);
    state.posX = Math.max(gutter, Math.min(vw - panelW - gutter, state.posX));
    state.posY = Math.max(gutter, Math.min(vh - Math.min(rectH, maxH) - gutter, state.posY));

    set("left", `${state.posX}px`);
    set("top", `${state.posY}px`);
  }

  function makeDraggable(handleEl, moveTargetEl, onPosSave) {
    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;

    handleEl.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button, select, input, label, summary")) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      pointerId = e.pointerId;
      const rect = moveTargetEl.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origX = rect.left;
      origY = rect.top;
      handleEl.setPointerCapture(pointerId);
      e.preventDefault();
    });

    handleEl.addEventListener("pointermove", (e) => {
      if (e.pointerId !== pointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const vw = WIN.visualViewport?.width || WIN.innerWidth;
      const vh = WIN.visualViewport?.height || WIN.innerHeight;
      const rect = moveTargetEl.getBoundingClientRect();
      const nextX = Math.max(4, Math.min(vw - rect.width - 4, origX + dx));
      const nextY = Math.max(4, Math.min(vh - rect.height - 4, origY + dy));
      moveTargetEl.style.setProperty("left", `${nextX}px`, "important");
      moveTargetEl.style.setProperty("top", `${nextY}px`, "important");
      moveTargetEl.style.setProperty("right", "auto", "important");
      onPosSave?.(nextX, nextY);
    });

    const endDrag = (e) => {
      if (e.pointerId !== pointerId) return;
      if (handleEl.hasPointerCapture(pointerId)) {
        handleEl.releasePointerCapture(pointerId);
      }
      pointerId = null;
    };
    handleEl.addEventListener("pointerup", endDrag);
    handleEl.addEventListener("pointercancel", endDrag);
  }

  function getEnabledBoostSummary() {
    const enabledNames = [];
    if (fakeStream?.snapshot()?.enabled) enabledNames.push("假流式显示");
    if (hiddenFloors?.enabled()) enabledNames.push(hiddenFloors.currentMode?.() === "light" ? "历史楼层轻量化" : "隐藏楼层仅折叠");
    if (sideStoryState?.()?.active) enabledNames.push("番外与小剧场按需渲染");
    if (regexLite.enabled()) enabledNames.push("局部正则列表轻量化");
    if (state.avatarCacheEnabled) enabledNames.push("人设头像缓存");
    if (state.wiCacheEnabled) enabledNames.push("世界书缓存");
    if (virtualizerStatus().active) enabledNames.push("聊天DOM虚拟化");
    if (state.presetBoostEnabled) enabledNames.push("大预设加速");
    if (regexShield?.prefs?.enabled) enabledNames.push("正则防卡死盾");
    if (uiBoost?.prefs?.enabled) enabledNames.push("界面与切聊加速");
    if (editorPerf?.prefs?.enabled) enabledNames.push("大文本编辑防卡顿");
    const hasLib = Boolean(libraryBoost);
    if (libraryBoost?.prefs?.charPanelBoost) enabledNames.push("角色卡面板加速");
    if (libraryBoost?.prefs?.wiPanelBoost) enabledNames.push("世界书面板加速");
    const hasFb = Boolean(frontendBoosts);
    const fbp = frontendBoosts?.prefs;
    if (fbp && (fbp.avatarTemplateHints || fbp.saveQueue || fbp.parallelBackgrounds || fbp.mvuPreload || fbp.sortableLeakCleanup)) {
      enabledNames.push("前端协同加速");
    }
    const hasCmg = Boolean(chatMediaGuard);
    if (chatMediaGuard?.prefs?.blockCardAudio) enabledNames.push("禁角色卡音乐");
    if (chatMediaGuard?.prefs?.freezeCardAnimations) enabledNames.push("冻结消息无限动画与帧循环");
    if (chatMediaGuard?.prefs?.stabilizeCardLayout) enabledNames.push("阻止卡片无限撑高");
    if (chatMediaGuard?.prefs?.reduceCardEffects) enabledNames.push("降级角色卡毛玻璃与重阴影");
    if (nativeCssRelief?.enabled()) enabledNames.push("酒馆原生 CSS 减负");
    if (themeEffects?.enabled()) enabledNames.push("降级 UI 主题高耗特效");
    if (thirdPartyPanelEffects?.enabled()) enabledNames.push("降级第三方面板高耗特效");
    const extra = renderBudget.summary();
    enabledNames.push(...extra.names);
    const total = 10 + extra.total + (hasLib ? 2 : 0) + (hasFb ? 1 : 0) + (hasCmg ? 4 : 0) + (nativeCssRelief ? 1 : 0) + (themeEffects ? 1 : 0) + (thirdPartyPanelEffects ? 1 : 0) + (sideStoryState ? 1 : 0);
    return { onCount: enabledNames.length, total, enabledNames };
  }

  function getSummaryState() {
    return {
      avatar: state.avatarCacheEnabled,
      wi: state.wiCacheEnabled,
      vlist: state.vListEnabled,
      preset: state.presetBoostEnabled,
      blackbox: state.blackboxEnabled,
      regex: Boolean(regexShield?.prefs?.enabled),
      uiBoost: Boolean(uiBoost?.prefs?.enabled),
      regexLite: regexLite.enabled(),
      editorPerf: Boolean(editorPerf?.prefs?.enabled),
      charPanelBoost: Boolean(libraryBoost?.prefs?.charPanelBoost),
      wiPanelBoost: Boolean(libraryBoost?.prefs?.wiPanelBoost),
      avatarTemplateHints: Boolean(frontendBoosts?.prefs?.avatarTemplateHints),
      saveQueue: Boolean(frontendBoosts?.prefs?.saveQueue),
      parallelBackgrounds: Boolean(frontendBoosts?.prefs?.parallelBackgrounds),
      mvuPreload: Boolean(frontendBoosts?.prefs?.mvuPreload),
      sortableLeakCleanup: Boolean(frontendBoosts?.prefs?.sortableLeakCleanup),
      blockCardAudio: Boolean(chatMediaGuard?.prefs?.blockCardAudio),
      freezeCardAnimations: Boolean(chatMediaGuard?.prefs?.freezeCardAnimations),
      stabilizeCardLayout: Boolean(chatMediaGuard?.prefs?.stabilizeCardLayout),
      reduceCardEffects: Boolean(chatMediaGuard?.prefs?.reduceCardEffects),
      nativeCssRelief: Boolean(nativeCssRelief?.enabled()),
      reduceUiThemeEffects: Boolean(themeEffects?.enabled()),
      reduceThirdPartyPanelEffects: Boolean(thirdPartyPanelEffects?.enabled()),
      autoCleanDisabledExtensions: Boolean(extCleaner?.prefs?.autoCleanOnBoot),
      charPreflightAutoWarn: Boolean(charPreflight?.prefs?.autoWarnOnSwitch),
      records: state.records.length,
    };
  }

  // No extra module requests on ordinary startup or when using other tabs.
  let tleLab = null, labLoading = null, labNode = null;
  function loadTleLab(node = null) {
    if (node) labNode = node;
    if (tleLab) {
      if (node && !node.firstChild) tleLab.mount(node);
      return;
    }
    if (labLoading) return;
    labLoading = import("./tle-diagnostics.js").then(({ createTleDiagnostics }) => {
      if (state.cleaned) return;
      tleLab = createTleDiagnostics({
        win: WIN, version: VERSION, context: getSTContext, live: captureLiveTleContract,
        own: isOwnUiEvent, busy: () => state.running || state.measuring,
        minimize: () => setMinimized(true), changed: updateMinPill,
        virtual: () => ({ enabled: state.vListEnabled, active: vEngine.active,
          managed: vEngine.active ? vEngine.items.length : null }),
        settings: () => {
          const {records, ...flags} = getSummaryState();
          return { ...flags, shieldRules: state.shieldRules.length, deep: forensic.deep,
            avatarTTL: state.avatarCacheTtlSec, wiTTL: state.wiCacheTtlSec,
            overscan: state.vListOverscan };
        },
      });
      tleLab.boot();
      if (labNode) tleLab.mount(labNode);
    }).catch(error => {
      tleLab?.destroy();
      tleLab = null;
      labLoading = null;
      if (labNode) labNode.textContent = "专项诊断未能载入，请检查扩展文件是否完整。";
      log("TLE 专项诊断加载失败", error);
    });
  }

  function updateMinPill() {
    const pill = DOC.getElementById(MIN_PILL_ID);
    if (!pill) return;
    const dot = pill.querySelector(".lt-pill-dot");
    const countBadge = pill.querySelector(".lt-pill-count");
    const text = pill.querySelector(".lt-pill-text");
    const toggle = pill.querySelector(".lt-pill-toggle");
    const skipBtn = pill.querySelector(".lt-pill-skip");

    const label = !state.running && tleLab?.label();
    if(pill.hasAttribute("data-lab")!==Boolean(label)) pill.toggleAttribute("data-lab", Boolean(label));
    if (label) {
      if (pill.hasAttribute("data-bench")) pill.toggleAttribute("data-bench", false);
      if (skipBtn) skipBtn.style.display = "none";
      const running = tleLab.active();
      const confirming = tleLab.confirming?.();
      const actionLabel = confirming ? "确认步骤" : running ? "停止" : tleLab.pending() ? "继续" : "报告";
      const dotClass = "lt-pill-dot " + (running ? "measuring" : "waiting");
      if (dot && dot.className !== dotClass) dot.className = dotClass;
      if (toggle) {
        const primary = !running || !!confirming;
        if(toggle.classList.contains("primary")!==primary) toggle.classList.toggle("primary", primary);
        if(toggle.classList.contains("danger")===primary) toggle.classList.toggle("danger", !primary);
        if(toggle.textContent!==actionLabel) toggle.textContent = actionLabel;
      }
      if (countBadge) {
        if(countBadge.classList.contains("warn")) countBadge.classList.remove("warn");
        if(countBadge.textContent!=="TLE 专项") countBadge.textContent = "TLE 专项";
        if(countBadge.title!=="展开可查看报告、重试或退出") countBadge.title = "展开可查看报告、重试或退出";
      }
      if (text && text.textContent !== label) text.textContent = label;
      return;
    }
    const heatRunning = !state.running && !tleLab?.label() && idleHeatProbe.getState().running;
    const benchState = envBenchmark.getState();
    const benchRunning = !state.running && !tleLab?.label() && benchState.running;
    if (pill.hasAttribute("data-bench") !== Boolean(benchRunning)) {
      pill.toggleAttribute("data-bench", Boolean(benchRunning));
    }
    if (dot) {
      dot.className = "lt-pill-dot";
      if (state.measuring || heatRunning || benchRunning) {
        dot.classList.add(
          benchRunning && (benchState.stage === "await_scroll" || benchState.stage === "await_switch" || benchState.stage === "await_panel")
            ? "waiting"
            : "measuring"
        );
      } else if (state.running) dot.classList.add("waiting");
    }

    if (countBadge) {
      const { onCount, total, enabledNames } = getEnabledBoostSummary();
      const rxTrips = regexShield?.getUiSnapshot?.()?.stats?.trippedCount || 0;
      countBadge.classList.remove("warn");
      if (notableInterruption(state.recoveredCrash)) {
        countBadge.textContent = `🚨 优化 ${onCount}/${total}`;
        countBadge.classList.add("warn");
      } else if (rxTrips > 0) {
        countBadge.textContent = `🔥${rxTrips} · ${onCount}/${total}`;
        countBadge.classList.add("warn");
      } else {
        countBadge.textContent = `⚡ ${onCount}/${total}`;
      }
      countBadge.title =
        enabledNames.length > 0
          ? `已开启 ${onCount}/${total} 项优化：${enabledNames.join("、")}${state.blackboxEnabled ? "（黑匣子已开）" : ""}`
          : `当前已开启 0/${total} 项优化${state.blackboxEnabled ? "（黑匣子已开）" : ""}`;
    }

    if (skipBtn) {
      const showPillSkip =
        benchRunning && (benchState.stage === "await_scroll" || benchState.stage === "await_switch" || benchState.stage === "await_panel");
      skipBtn.style.display = showPillSkip ? "inline-block" : "none";
      if (showPillSkip) {
        skipBtn.textContent =
          benchState.stage === "await_panel" || (benchState.stage === "await_switch" && !envBenchIncludePanel)
            ? "跳过出分"
            : "跳过";
      }
    }

    if (toggle) {
      toggle.classList.remove("primary", "danger");
      if (benchRunning) {
        if (benchState.stage === "await_scroll") {
          toggle.textContent = "开始滚动";
          toggle.classList.add("primary");
        } else if (benchState.stage === "await_switch") {
          toggle.textContent = "测开关回合";
          toggle.classList.add("primary");
        } else if (benchState.stage === "await_panel") {
          toggle.textContent = "测切面板";
          toggle.classList.add("primary");
        } else if (benchState.stage === "scroll" || benchState.stage === "switch" || benchState.stage === "panel") {
          toggle.textContent =
            benchState.stage === "panel" || (benchState.stage === "switch" && !envBenchIncludePanel)
              ? "跳过出分"
              : "跳过";
          toggle.classList.add("primary");
        } else {
          toggle.textContent = "停止";
          toggle.classList.add("danger");
        }
      } else if (heatRunning) {
        toggle.textContent = "停止";
        toggle.classList.add("danger");
      } else if (state.running) {
        toggle.textContent = state.mode === "continuous" ? "停止" : "取消";
        toggle.classList.add("danger");
      } else {
        toggle.textContent =
          state.mode === "roundtrip"
            ? "测回合"
            : state.mode === "preset"
              ? "测预设"
              : state.mode === "once"
                ? "测一次"
                : "连测";
        toggle.classList.add("primary");
      }
    }

    if (text) {
      const last = state.records[state.records.length - 1];
      if (benchRunning) {
        if (benchState.stage === "await_scroll") {
          text.textContent = "静置完成 · 手指就位后点「开始滚动」";
        } else if (benchState.stage === "await_switch") {
          text.textContent = "点「测开关回合」后先关聊天，再点进聊天完成回合";
        } else if (benchState.stage === "await_panel") {
          text.textContent = "点「测切面板」→ 开 User 人设管理 → 切角色卡管理";
        } else {
          const secPart = benchState.durationSec > 0 ? ` ${benchState.elapsedSec}/${benchState.durationSec}s` : "";
          text.textContent = `${benchState.stageTitle || "跑分中"}${secPart} · ${benchState.hintText || ""}`;
        }
      } else if (heatRunning) {
        const p = idleHeatLiveProgress;
        const sec = p?.elapsedSec ?? 0;
        const dur = p?.durationSec ?? idleHeatDurationSec;
        text.textContent = `静置测温 ${sec}/${dur}s · 勿触屏幕`;
      } else if (state.measuring) {
        if (state.mode === "preset" && state.presetBench) {
          const b = state.presetBench;
          text.textContent = b.domSynced
            ? `预设就位 (${b.prevPromptCount}→${b.expectedCount || "?"}) 结算中…`
            : `等预设渲染 (${b.prevPromptCount}→${b.expectedCount || "?"})…`;
        } else {
          const phaseTxt =
            state.mode === "preset"
              ? "结算预设中"
              : state.mode === "roundtrip" && state.roundtripStage === "await_close"
                ? "结算关闭中"
                : "结算归因中";
          text.textContent = `${phaseTxt} (#${state.records.length + 1})…`;
        }
      } else if (state.running) {
        if (state.mode === "preset") {
          text.textContent = `待命 #${state.records.length + 1} · 去切换预设`;
        } else if (state.mode === "roundtrip") {
          text.textContent =
            state.roundtripStage === "await_close" && state.roundtripOpenRec
              ? `2/2 开${fmtShort(state.roundtripOpenRec.paintMs)} · 请关聊天`
              : `1/2 待命 · 点开聊天`;
        } else {
          text.textContent =
            state.mode === "once"
              ? `待命 #${state.records.length + 1} · 点进聊天`
              : `连测中 (${state.batchCapturedCount}次)`;
        }
      } else if (last) {
        text.textContent = last.close
          ? `#${last.index} 开${fmtShort(last.paintMs)}+关${fmtShort(last.close.paintMs)}`
          : `#${last.index} ${fmtShort(last.paintMs)}`;
      } else {
        text.textContent = "加载计时待机";
      }
    }
  }

  function ensureMinPill() {
    ensureStyle();
    let pill = DOC.getElementById(MIN_PILL_ID);
    if (pill) return pill;

    pill = DOC.createElement("div");
    pill.id = MIN_PILL_ID;
    pill.innerHTML = `
      <div class="lt-pill-row lt-pill-row-status">
        <span class="lt-pill-dot"></span>
        <span class="lt-pill-text">加载计时待机</span>
      </div>
      <div class="lt-pill-row lt-pill-row-actions">
        <span class="lt-pill-count" title="已开启优化数">⚡ 0/9</span>
        <span class="lt-pill-btns">
          <button type="button" class="lt-pill-btn lt-pill-skip" style="display:none" title="跳过当前评测步骤">跳过</button>
          <button type="button" class="lt-pill-btn lt-pill-toggle primary" title="开始或停止计时">测一次</button>
          <button type="button" class="lt-pill-btn lt-pill-expand" title="展开计时面板">展开</button>
        </span>
      </div>
    `;
    DOC.body.appendChild(pill);

    makeDraggable(pill, pill, (x, y) => {
      state.pillX = x;
      state.pillY = y;
    });

    const showLab = () => {
      tleLab.dismiss();
      state.activeTab = "tle";
      openPanel();
    };
    pill.querySelector(".lt-pill-skip")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!state.running && envBenchmark.getState().running) {
        envBenchmark.skipStep();
      }
    });

    pill.querySelector(".lt-pill-toggle")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (tleLab?.confirming?.()) { tleLab.confirmStep(); return; }
      if (tleLab?.active()) { tleLab.stop(); showLab(); return; }
      if (!state.running && envBenchmark.getState().running) {
        const bs = envBenchmark.getState();
        if (bs.stage === "await_scroll" || bs.stage === "await_switch" || bs.stage === "await_panel") {
          envBenchmark.confirmStep();
        } else if (bs.stage === "scroll" || bs.stage === "switch" || bs.stage === "panel") {
          envBenchmark.skipStep();
        } else {
          envBenchmark.stop();
          restorePanelToEnvBenchmarkResults();
        }
        return;
      }
      if (!state.running && idleHeatProbe.getState().running) {
        idleHeatProbe.stop();
        restorePanelToIdleHeatResults();
        return;
      }
      if (!state.running && tleLab?.pending()) { tleLab.advance(); if(tleLab.behaviorPending?.()&&!tleLab.active())showLab(); return; }
      if (!state.running && tleLab?.label()) { showLab(); return; }
      setRunning(!state.running);
    });

    pill.querySelector(".lt-pill-expand")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!state.running && envBenchmark.getState().running) {
        state.activeTab = "bench";
        setMinimized(false);
        return;
      }
      if (!state.running && idleHeatProbe.getState().running) {
        state.activeTab = "bench";
        setMinimized(false);
        return;
      }
      if (!state.running && tleLab?.label()) showLab();
      else setMinimized(false);
    });

    updateMinPill();
    return pill;
  }

  function setMinimized(min) {
    if (min) { resetRoll?.(); resetTagCleaner?.(); resetReasoningCleaner?.(); }
    state.minimized = Boolean(min);
    const panel = DOC.getElementById(PANEL_ID);
    const pill = ensureMinPill();

    if (state.minimized) {
      if (panel) panel.style.setProperty("display", "none", "important");
      updateMinPill();
      pill.style.setProperty("display", "inline-flex", "important");
    } else {
      pill.style.setProperty("display", "none", "important");
      if (panel) {
        panel.style.setProperty("display", "flex", "important");
        setActiveTab(state.activeTab, false);
        layoutPanel(panel);
      }
    }
  }

  function ensurePanel() {
    ensureStyle();
    let panel = DOC.getElementById(PANEL_ID);
    if (panel) return panel;

    panel = DOC.createElement("div");
    panel.id = PANEL_ID;
    const fixedStyles = {
      position: "fixed",
      inset: "auto",
      margin: "0",
      padding: "0",
      border: "0",
      height: "auto",
      "min-width": "0",
      "min-height": "0",
      "max-width": "none",
      display: "none",
      overflow: "visible",
      background: "transparent",
      "box-sizing": "border-box",
      "z-index": "4100",
      "align-items": "stretch",
      "justify-content": "flex-start",
      "flex-direction": "column",
    };
    Object.entries(fixedStyles).forEach(([k, v]) =>
      panel.style.setProperty(k, v, "important")
    );

    const host = DOC.createElement("div");
    const hostStyles = {
      position: "static",
      margin: "0",
      padding: "0",
      border: "0",
      display: "flex",
      "flex-direction": "column",
      width: "100%",
      "min-height": "0",
      "max-height": "inherit",
    };
    Object.entries(hostStyles).forEach(([k, v]) =>
      host.style.setProperty(k, v, "important")
    );
    panel.appendChild(host);

    const root = host.attachShadow({ mode: "open" });
    panel.__tiRoot = root;

    root.innerHTML = `<style>${panelStyles()}</style>
      <div class="lt-card">
        <div class="lt-head" title="按住此处可拖动面板位置">
          <div class="lt-title">⚡ Freesia Turbo · 加速侠 <span style="font-size:12px;font-weight:400;opacity:.65">v${VERSION}</span></div>
          <div class="lt-head-btns">
            <button class="lt-icon-btn lt-min" type="button" aria-label="最小化为悬浮胶囊" title="最小化为悬浮胶囊">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14"/></svg>
            </button>
            <button class="lt-icon-btn lt-close" type="button" aria-label="隐藏面板" title="隐藏面板">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>
            </button>
          </div>
        </div>

        <div class="lt-tabs" role="tablist">
          <button type="button" class="lt-tab-btn" data-tab="boost" role="tab">
            <span>性能优化</span>
            <span class="lt-tab-count lt-tab-count-boost">0/12</span>
          </button>
          <button type="button" class="lt-tab-btn" data-tab="bench" role="tab">
            <span>测速检测</span>
            <span class="lt-tab-count lt-tab-count-bench" style="display:none;">0</span>
          </button>
          <button type="button" class="lt-tab-btn" data-tab="tools" role="tab">
            <span>整理显示</span>
          </button>
          <button type="button" class="lt-tab-btn" data-tab="tle" role="tab" title="TLE 专项诊断与全站监听">
            <span>TLE</span>
            <span class="lt-tab-count lt-tab-count-tle" style="display:none;"></span>
          </button>
        </div>

        <div class="lt-body">
          <!-- ═══ 标签页 1：性能优化（仅保留直接提速项，按常用程度从上到下排列） ═══ -->
          <div class="lt-tab-pane" data-pane="boost">
            <div class="lt-info-tip">
              所有优化均纯前端运行、零修改酒馆核心。开关前后对比请切到「🔍 测速检测」。
            </div>
            <div class="lt-info-tip lt-overlap-banner" style="display:none;"></div>
            ${mobileBoostCoreMarkup}

            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <span class="lt-section-label">📚 历史楼层优化</span>
                <span class="lt-badge-pill">可逆 · 零改记录</span>
              </div>
              <div class="lt-sub-status">均纯前端运行、不删改聊天记录，按分工互补搭配（清理未选中的重 Roll 分支请前往「整理显示」页的「重 Roll 执事」）。</div>

              <div class="lt-sub-section">
                <div class="lt-row">
                  <label class="lt-switch-label" title="参考 TauriTavern 有界投影：展开大量历史楼层时仅挂载视口附近楼层与末楼，离屏楼层休眠在内存中">
                    <input type="checkbox" class="lt-vlist-chk" ${state.vListEnabled ? "checked" : ""}>
                    <span>🧬 长聊天滑动提速 · DOM 虚拟化</span>
                  </label>
                  <span class="lt-badge-pill lt-vlist-badge ${state.vListEnabled ? "on" : ""}">${state.vListEnabled ? "运行中" : "未开启"}</span>
                </div>
                <div class="lt-row">
                  <select class="lt-vlist-overscan" style="flex:1" title="设置视口上下额外预留挂载的缓冲楼层数">
                    <option value="3">缓冲窗口：紧凑（上下各 3 楼）</option>
                    <option value="6">缓冲窗口：均衡（上下各 6 楼 · 推荐）</option>
                    <option value="10">缓冲窗口：宽松（上下各 10 楼）</option>
                  </select>
                  <button type="button" class="lt-btn lt-vlist-refresh" title="刷新当前虚拟化节点统计">刷新统计</button>
                </div>
                <div class="lt-row lt-vlist-tt-row" style="display:none;margin-top:2px;">
                  <label class="lt-switch-label" style="font-size:12px;" title="仅在 TT 设置中关闭 TT 原生虚拟化后才可生效；若 TT 原生虚拟化仍在开启，加速侠会强制避让防冲突">
                    <input type="checkbox" class="lt-vlist-tt-override-chk" ${state.vListAllowTtOverride ? "checked" : ""}>
                    <span>TT 关原生时允许加速侠接管虚拟化（对比实验）</span>
                  </label>
                </div>
                <div class="lt-sub-status lt-vlist-status">关闭状态</div>
              </div>

              <div class="lt-sub-section">
                ${historyMarkup}
              </div>

              ${renderBudget.inlineMarkupFor(["smartPage", "sleepHistory"])}
            </div>

            ${sideStoryState ? sideStoryCardMarkup(sideStoryState()) : ""}

            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <label class="lt-switch-label" title="微任务直出缓存 POST /api/avatars/get，绕过 Response 流排队，将解析耗时压至 1ms 以内">
                  <input type="checkbox" class="lt-avatar-chk" ${state.avatarCacheEnabled ? "checked" : ""}>
                  <span>⚡ 人设头像加载加速 · 微任务直出缓存</span>
                </label>
                <span class="lt-badge-pill lt-avatar-badge ${state.avatarCacheEnabled ? "on" : ""}">${state.avatarCacheEnabled ? "已开启" : "未开启"}</span>
              </div>
              <div class="lt-row">
                <select class="lt-avatar-ttl" style="flex:1" title="设置头像缓存有效期">
                  <option value="60">缓存时长：60 秒</option>
                  <option value="300">缓存时长：5 分钟（推荐）</option>
                  <option value="1800">缓存时长：30 分钟</option>
                </select>
                <button type="button" class="lt-btn lt-avatar-clear" title="手动清空头像缓存，方便重测首次冷启动">清空缓存</button>
              </div>
              <div class="lt-sub-status lt-avatar-status">关闭状态</div>
            </div>

            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <label class="lt-switch-label" title="按书名微任务直出缓存 POST /api/worldinfo/get；编辑/删除/导入世界书时自动失效防旧数据">
                  <input type="checkbox" class="lt-wi-chk" ${state.wiCacheEnabled ? "checked" : ""}>
                  <span>📚 世界书读取加速 · 微任务直出缓存</span>
                </label>
                <span class="lt-badge-pill lt-wi-badge ${state.wiCacheEnabled ? "on" : ""}">${state.wiCacheEnabled ? "已开启" : "未开启"}</span>
              </div>
              <div class="lt-row">
                <select class="lt-wi-ttl" style="flex:1" title="设置世界书缓存有效期">
                  <option value="60">缓存时长：60 秒</option>
                  <option value="300">缓存时长：5 分钟（推荐）</option>
                  <option value="1800">缓存时长：30 分钟</option>
                </select>
                <button type="button" class="lt-btn lt-wi-clear" title="手动清空世界书缓存">清空缓存</button>
              </div>
              <div class="lt-sub-status lt-wi-status">关闭状态</div>
            </div>

            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <label class="lt-switch-label" title="针对深度归因揪出的三大隐藏瓶颈：人设抽屉隐藏高清图懒加载(省20MB+) + 最近聊天微任务缓存(省700ms关聊) + 背景墙渲染隔离">
                  <input type="checkbox" class="lt-uiboost-chk">
                  <span>🖼️ 界面与切聊流畅优化 · 懒加载/近聊缓存/背景隔离</span>
                </label>
                <span class="lt-badge-pill lt-uiboost-badge">未开启</span>
              </div>
              <div class="lt-sub-section">
                <div class="lt-row" style="gap:8px;">
                  <label class="lt-switch-label" style="font-weight:500;font-size:12px;"><input type="checkbox" class="lt-ub-opt-persona"><span>人设头像懒加载</span></label>
                  <label class="lt-switch-label" style="font-weight:500;font-size:12px;"><input type="checkbox" class="lt-ub-opt-recent"><span>最近聊天缓存</span></label>
                  <label class="lt-switch-label" style="font-weight:500;font-size:12px;"><input type="checkbox" class="lt-ub-opt-bg"><span>背景墙渲染隔离</span></label>
                  <label class="lt-switch-label" style="font-weight:500;font-size:12px;"><input type="checkbox" class="lt-ub-opt-bgdefer"><span>背景切换延迟</span></label>
                  <label class="lt-switch-label" style="font-weight:500;font-size:12px;"><input type="checkbox" class="lt-ub-opt-stylededup"><span>楼层重复样式去重</span></label>
                  <label class="lt-switch-label" style="font-weight:500;font-size:12px;"><input type="checkbox" class="lt-ub-opt-regexdefer"><span>正则抽屉延迟</span></label>
                </div>
                <div class="lt-row">
                  <button type="button" class="lt-btn lt-ub-clear-recent" style="flex:1;">清空最近聊天缓存</button>
                  <button type="button" class="lt-btn lt-ub-restore-imgs">恢复人设图</button>
                </div>
                <div class="lt-sub-status lt-uiboost-status">关闭状态</div>
              </div>
            </div>

            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <label class="lt-switch-label" title="1) 聊天底栏(#send_textarea)与楼层编辑框(.edit_textarea) ≥4,000字：保留自动换行，关闭拼检并锁死高度防回流，发完即还原；2) 正则/脚本/大弹窗代码框 ≥16KB：禁折行/拼检/自动伸缩">
                  <input type="checkbox" class="lt-editor-chk">
                  <span>📝 大文本与粘贴防卡顿 · 4千字保换行/≥32KB极速防冻</span>
                </label>
                <span class="lt-badge-pill lt-editor-badge">未开启</span>
              </div>
              <div class="lt-sub-status lt-editor-status">关闭状态</div>
            </div>

            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <label class="lt-switch-label" title="针对 300~600+ 条目大预设：jQuery UI Sortable 句柄 O(N²)→O(N) 批量优化 + content-visibility:auto 渲染隔离 + Tokenizer 分词微任务缓存">
                  <input type="checkbox" class="lt-preset-chk" ${state.presetBoostEnabled ? "checked" : ""}>
                  <span>🎛️ 大预设拖动加速 · Sortable 合批与渲染隔离</span>
                </label>
                <span class="lt-badge-pill lt-preset-badge ${state.presetBoostEnabled ? "on" : ""}">${state.presetBoostEnabled ? "运行中" : "未开启"}</span>
              </div>
              <div class="lt-row">
                <button type="button" class="lt-btn lt-preset-clear" title="清空分词器 Token 计数内存缓存">清缓存</button>
              </div>
              <div class="lt-sub-status lt-preset-status">关闭状态</div>
            </div>

            ${renderBudget.markupFor(["presetQueue"])}

            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <label class="lt-switch-label" title="AST 字面量快筛 + 跨度 LRU 缓存 + 内置 PikeVM 线性引擎 + Rust WASM 热插拔 + 批量合并开关防烧心">
                  <input type="checkbox" class="lt-regex-chk">
                  <span>🛡️ 正则防卡死与加速盾 · 防回溯熔断与开关合并</span>
                </label>
                <span class="lt-badge-pill lt-regex-badge">未开启</span>
              </div>
              <div class="lt-sub-section">
                <div class="lt-row" style="gap:8px;">
                  <label class="lt-switch-label" style="font-weight:500;font-size:12px;"><input type="checkbox" class="lt-rx-opt-prefilter"><span>字面量快筛</span></label>
                  <label class="lt-switch-label" style="font-weight:500;font-size:12px;"><input type="checkbox" class="lt-rx-opt-cache"><span>跨度缓存</span></label>
                  <label class="lt-switch-label" style="font-weight:500;font-size:12px;"><input type="checkbox" class="lt-rx-opt-redos"><span>回溯熔断</span></label>
                  <label class="lt-switch-label" style="font-weight:500;font-size:12px;"><input type="checkbox" class="lt-rx-opt-batch"><span>开关合并</span></label>
                </div>
                <div class="lt-row">
                  <button type="button" class="lt-btn primary lt-rx-scan-btn" style="flex:1;">🧪 全库排毒体检</button>
                  <button type="button" class="lt-btn lt-rx-scan-stop" style="display:none;">停止</button>
                  <button type="button" class="lt-btn lt-rx-clear-btn">清缓存</button>
                  <button type="button" class="lt-btn lt-rx-untrip-all">解熔断</button>
                </div>
                <div class="lt-sub-status lt-regex-status">关闭状态</div>
              </div>
              <details class="lt-details lt-rx-detox-details">
                <summary>🧪 展开排毒结果 / 已熔断毒正则 / 🦀 Rust WASM 底座</summary>
                <div class="lt-diag-block">
                  <div class="lt-diag-sub">🔥 运行期已自动熔断的毒正则</div>
                  <div class="lt-rx-tripped-list"></div>
                  <div class="lt-diag-sub">🧪 独立 Worker 排毒体检结果</div>
                  <div class="lt-row">
                    <label class="lt-switch-label" style="font-weight:500;font-size:12px;">
                      <input type="checkbox" class="lt-rx-scan-all">
                      <span>连同已关闭正则一起查</span>
                    </label>
                  </div>
                  <div class="lt-sub-status lt-rx-scan-status">点击上方「全库排毒体检」检测正则匹配风险。</div>
                  <div class="lt-row"><button type="button" class="lt-btn lt-rx-scan-copy-all" disabled>一键复制完整报告</button></div>
                  <div class="lt-rx-scan-results"></div>
                  <div class="lt-diag-sub">🦀 Rust fancy-regex WASM 同步熔断底座</div>
                  <div class="lt-sub-status lt-rx-wasm-status">未加载</div>
                  <div class="lt-row">
                    <input type="file" class="lt-rx-wasm-file" accept=".wasm" style="display:none;">
                    <button type="button" class="lt-btn primary lt-rx-wasm-load" style="flex:1;">📂 导入 .wasm</button>
                    <button type="button" class="lt-btn lt-rx-wasm-remove">移除</button>
                    <button type="button" class="lt-btn lt-rx-selftest">⚡ 核弹自检</button>
                  </div>
                  <div class="lt-sub-status lt-rx-selftest-out" style="font-weight:700;"></div>
                </div>
              </details>
            </div>

            <div class="lt-box lt-boost-box">
              <label class="lt-switch-label">
                <input type="checkbox" class="lt-lite-chk">
                <span>📋 局部正则列表轻量化</span>
              </label>
              <div class="lt-sub-status">局部正则达到 100 行时，在隐藏的列表中临时移开按钮区。保留分组和正则执行。请先关闭独立轻量版及对照脚本。</div>
              <div class="lt-sub-status lt-lite-status"></div>
            </div>

            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <span class="lt-section-label">🗂️ 大型资源库面板加速（默认关闭 · 零改酒馆核心）</span>
                <span class="lt-badge-pill lt-lib-badge">未开启</span>
              </div>
              <div class="lt-sub-section">
                <label class="lt-switch-label" style="font-weight:600;font-size:12.5px;" title="覆盖 #rm_print_characters_block：新增头像增量懒加载与异步解码 + 自适应行高 content-visibility 渲染隔离（保护拖拽/多选/焦点）">
                  <input type="checkbox" class="lt-lib-char-chk">
                  <span>角色卡列表加速 · 懒加载与渲染隔离</span>
                </label>
              </div>
              <div class="lt-sub-section">
                <label class="lt-switch-label" style="font-weight:600;font-size:12.5px;" title="覆盖 #WorldInfo / #world_popup_entries_list：折叠条目渲染隔离（展开/Select2 全豁免）+ 复用世界书缓存">
                  <input type="checkbox" class="lt-lib-wi-chk">
                  <span>世界书列表加速 · 折叠条目隔离</span>
                </label>
              </div>
              <div class="lt-sub-section">
                <div class="lt-sub-status lt-lib-status">关闭状态（不改动原生分页、搜索、排序与编辑行为）</div>
              </div>
            </div>

            ${chatMediaGuard ? `
            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <span class="lt-section-label">🎭 重卡音画降负（可选 · 默认关闭）</span>
                <span class="lt-badge-pill lt-cmg-badge">未开启</span>
              </div>
              <div class="lt-sub-section">
                <label class="lt-switch-label" title="彻底拦截聊天正文、同源内嵌卡片以及卡片逃逸到主页面的 BGM、音效、内置播放器加载与播放，不影响酒馆原生提示音，不改动卡数据">
                  <input type="checkbox" class="lt-cmg-audio-chk">
                  <span>🔇 禁止角色卡音乐加载与发声（含宿主页逃逸播放器）</span>
                </label>
                <div class="lt-sub-status">受限说明：开启后将彻底阻止角色卡正文、同源内嵌卡片以及逃逸到外层主页面的卡内播放器加载与出声（点播放也无声；酒馆自带消息提示音不受影响，纯跨域外链网页弹窗受浏览器隔离限制）。若需要听卡内音乐或音效，请勿开启此项。</div>
              </div>
              <div class="lt-sub-section">
                <label class="lt-switch-label" title="暂停当前屏幕及历史消息（含同源内嵌卡片与逃逸浮层）里正在无限循环的 CSS 与 WAAPI(.animate) 动画，冻结持续空转的 requestAnimationFrame 帧循环，并让静置卡片内状态栏等 setInterval 轮询定时刷新进入省电休眠（点击卡片或收到新回复立即唤醒），不影响一次性淡入和点击交互">
                  <input type="checkbox" class="lt-cmg-anim-chk">
                  <span>🧊 冻结消息内无限循环动画与帧循环（含 CSS / WAAPI / rAF / 静置定时刷新）</span>
                </label>
                <div class="lt-sub-status">受限说明：开启后当前楼、历史楼与逃逸浮层中的飘雪、转圈、WAAPI .animate() 无限循环及 JS requestAnimationFrame 都会在首屏过渡后冻结省电；卡片内状态栏等后台 setInterval 定时轮询在静置超过 2.5 秒后也会自动休眠（点击卡片交互或收到 AI 新回复立即唤醒同步）；一次性淡入动效不受影响。</div>
              </div>
              <div class="lt-sub-section">
                <label class="lt-switch-label" title="固化同源内嵌卡片中的 100vh 高度并熔断无休止撑高循环，防止手机端开场白卡片无限拉长与持续重排发烫">
                  <input type="checkbox" class="lt-cmg-layout-chk">
                  <span>📐 阻止卡片无限撑高（防 100vh 死循环）</span>
                </label>
                <div class="lt-sub-status">受限说明：开启后会将同源内嵌卡片里的 100vh 高度折算为固定像素并对连续暴走增高的消息 iframe 自动限高滚动，彻底止住无限延伸重排；正常卡片内容可内部滚动查看，关闭后立即恢复原样式。</div>
              </div>
              <div class="lt-sub-section">
                <label class="lt-switch-label" title="切聊稳定后按已挂载/可见卡片分批检查高耗特效，只降级确认的卡片节点及同源隔离内容，不覆盖 UI 主题">
                  <input type="checkbox" class="lt-cmg-effects-chk">
                  <span>🫥 降级角色卡毛玻璃与重阴影</span>
                </label>
                <div class="lt-sub-status">受限说明：切聊稳定后分批降级已挂载或可见的正文卡片、同源 iframe 与已识别卡片浮层中的毛玻璃、重阴影及 blur/drop-shadow。保留轻阴影、边框和正常亮度；不覆盖 .mes、.mes_block、.mes_text、头像容器与 UI 主题，关闭即恢复。来源不明的浮层不处理。</div>
              </div>
              <div class="lt-sub-section">
                <div class="lt-sub-status lt-cmg-status">关闭状态（原卡音频、动效、自适应高度与毛玻璃特效全部正常加载运行）</div>
              </div>
            </div>` : ""}

            ${nativeCssRelief ? `
            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <label class="lt-switch-label"><input type="checkbox" class="lt-native-css-chk" ${nativeCssRelief.enabled() ? "checked" : ""}><span>酒馆原生 CSS 减负</span></label>
              </div>
              <div class="lt-sub-status">${nativeCssRelief.description}</div>
            </div>` : ""}

            ${themeEffects ? `
            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <label class="lt-switch-label"><input type="checkbox" class="lt-theme-effects-chk" ${themeEffects.enabled() ? "checked" : ""}><span>降级 UI 主题高耗特效</span></label>
              </div>
              <div class="lt-sub-status">默认关闭。开启后去除 UI 主题毛玻璃、CSS 动画与过渡（保留 .fa-spin / .fa-spinner），降级重盒阴影、重文字阴影与重滤镜，保留轻阴影和常规色彩滤镜。会改变 UI 主题视觉效果，关闭恢复；与角色卡降级独立，不逐楼扫描或写入样式。</div>
            </div>` : ""}

            ${thirdPartyPanelEffects ? `
            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <label class="lt-switch-label"><input type="checkbox" class="lt-panel-effects-chk" ${thirdPartyPanelEffects.enabled() ? "checked" : ""}><span>降级第三方面板高耗特效</span></label>
              </div>
              <div class="lt-sub-status">默认关闭。针对可识别的扩展、酒馆助手脚本独立面板，去除毛玻璃，CSS 动画与过渡缩为近瞬时、循环限一轮（保留 .fa-spin / .fa-spinner），降级重盒阴影、重文字阴影和重滤镜，保留轻阴影及常规色彩滤镜。会改变第三方面板外观，关闭恢复；不扫描聊天正文，与 UI 主题和角色卡降级独立。</div>
            </div>` : ""}

            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <span class="lt-section-label">✨ 进阶：前端网络与模板协同加速</span>
                <span class="lt-badge-pill lt-fb-badge">未开启</span>
              </div>
              <div class="lt-sub-section">
                <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="启动时直接给 #character_template / #user_avatar_template / #inline_avatar_template 里的 img 打上 loading=lazy 与 decoding=async，克隆天生带懒加载、零观察器开销">
                  <input type="checkbox" class="lt-fb-tpl-chk">
                  <span>🏷️ 头像懒加载优化 · 模板预标记</span>
                </label>
              </div>
              <div class="lt-sub-section">
                <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="将并发的 POST /api/settings/save 严格按顺序串行排队，防止多扩展同时写盘互相覆盖">
                  <input type="checkbox" class="lt-fb-saveq-chk">
                  <span>📦 设置保存防丢队列 · 串行排队写盘</span>
                </label>
              </div>
              <div class="lt-sub-section">
                <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="请求背景列表时同步并发预取背景文件夹列表，缩短首次打开背景面板的等待时间">
                  <input type="checkbox" class="lt-fb-bgpar-chk">
                  <span>🚀 背景图库预加载 · 并发预取</span>
                </label>
              </div>
              <div class="lt-sub-section">
                <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="仅从已启用助手脚本中提取官方白名单 MVU 框架 URL，在酒馆空闲时预热进浏览器 HTTP 缓存（绝不执行代码、绝不修改角色卡）">
                  <input type="checkbox" class="lt-fb-mvu-chk">
                  <span>🔥 MVU 框架提前预热 · 空闲只读缓存</span>
                </label>
              </div>
              <div class="lt-sub-section">
                <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="仅在同时使用柏宝箱(ST-BaiBai-Tools)管理大预设时按需开启：自动回收切预设后脱离 DOM 的旧 Sortable 实例，不影响正在进行的拖拽">
                  <input type="checkbox" class="lt-fb-sortable-chk">
                  <span>🧹 柏宝箱防内存泄漏 · 离屏 Sortable 回收</span>
                </label>
              </div>
              <div class="lt-sub-section">
                <div class="lt-row">
                  <button type="button" class="lt-btn lt-fb-mvu-now" style="padding:2px 8px;font-size:12px;" title="立即执行一次 MVU 白名单只读预热（仅在勾选 MVU 外链空闲预热时生效）">立即预热 MVU</button>
                  <button type="button" class="lt-btn lt-fb-refresh-overlap" style="padding:2px 8px;font-size:12px;" title="重新检测页面中同时启用的同类优化扩展">刷新同类扩展检测</button>
                </div>
                <div class="lt-sub-status lt-fb-status">关闭状态</div>
              </div>
            </div>
          </div>

          <!-- ═══ 标签页 2：测速检测（所有测速、雷达体检、预警、黑匣子与静默排障集中在此） ═══ -->
          <div class="lt-tab-pane" data-pane="bench">
            <span class="lt-section-label">⏱️ 一键切聊 / 预设测速（开关前后对照）</span>
            <div class="lt-run-control">
              <div class="lt-run-info">
                <span class="lt-run-title">
                  <span class="lt-state-dot ${state.statusTone}"></span>
                  计时与监听器归因
                </span>
                <span class="lt-run-status">${esc(state.statusText)}</span>
              </div>
              <button class="lt-btn primary lt-run-toggle" type="button">▶ 测一次</button>
            </div>

            <div class="lt-box">
              <div class="lt-seg">
                <button type="button" class="lt-seg-btn active" data-mode="once">单次打开</button>
                <button type="button" class="lt-seg-btn" data-mode="roundtrip">开关回合(开+关)</button>
                <button type="button" class="lt-seg-btn" data-mode="continuous">连续测速</button>
                <button type="button" class="lt-seg-btn" data-mode="preset">🎛️ 预设切换</button>
              </div>
              <div class="lt-row">
                <input class="lt-input lt-run-note" type="text" placeholder="可选备注（留空直接按 #1 #2 递增编号）" style="flex:1;" />
              </div>
              <div class="lt-row">
                <span class="lt-section-label">过滤短聊天门槛</span>
                <select class="lt-floor-select" style="flex:1;max-width:210px;">
                  <option value="0">仅忽略关闭聊天 / 0楼</option>
                  <option value="50">仅记录 ≥ 50 楼聊天</option>
                  <option value="200">仅记录 ≥ 200 楼聊天</option>
                  <option value="500">仅记录 ≥ 500 楼聊天</option>
                  <option value="1000">仅记录 ≥ 1000 楼聊天</option>
                </select>
              </div>
              <div class="lt-row">
                <button type="button" class="lt-btn primary lt-preset-bench-btn" style="flex:1;" title="立即进入「预设切换」测速模式（对照加速前后表现）">▶ 测一次预设切换</button>
                <button type="button" class="lt-btn lt-preset-copy" title="复制最近一次对话补全预设切换的耗时与 Sortable 诊断">复制诊断</button>
              </div>
            </div>

            <div class="lt-box lt-blackhole-box">
              <div class="lt-row">
                <span class="lt-section-label">🕳️ 脚本与正则性能黑洞雷达</span>
                <button type="button" class="lt-btn primary lt-bh-scan-btn" style="padding:2px 8px;font-size:12px;">扫描当前脚本包</button>
                <button type="button" class="lt-btn lt-bh-copy-btn" style="padding:2px 8px;font-size:12px;" title="复制完整体检报告，可直接发给 AI 帮你分析哪些脚本在拖慢速度">复制清单</button>
              </div>
              <div class="lt-row">
                <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="仅在手动点「扫描当前脚本包」时按纯文本拉取外链脚本（如柏柏小手机 cdn.jsdelivr.net）源码做静态分析，绝不执行任何代码；离线或跨域受限会自动退回黑盒提示">
                  <input type="checkbox" class="lt-bh-remote-chk" ${state.bhResolveRemote ? "checked" : ""}>
                  <span>🌐 穿透拉取外链脚本源码复核（纯文本静态扫 · 抓远程加载器）</span>
                </label>
              </div>
              <div class="lt-sub-status lt-bh-status">纯只读体检，绝不自动关脚本。看不懂专业词？扫完点「复制清单」直接发给 AI，让 AI 帮你挑出真正拖慢速度的脚本。</div>
              <div class="lt-bh-alerts"></div>
            </div>

            ${charPreflight ? `
            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <label class="lt-switch-label" title="切换角色时检查模板和脚本源码。发现需优先排查的线索时弹窗，不修改或熔断正则。">
                  <input type="checkbox" class="lt-charpf-auto-chk">
                  <span>🔎 切换角色时自动静态体检</span>
                </label>
                <span class="lt-badge-pill lt-charpf-badge">未开启</span>
              </div>
              <div class="lt-row">
                <button type="button" class="lt-btn primary lt-charpf-scan-btn" style="flex:1;" title="立即只读扫描当前打开角色卡自带的正则替换 HTML/JS 与角色脚本风险">🔎 立即体检当前角色卡</button>
              </div>
              <div class="lt-sub-status lt-charpf-status">关闭状态</div>
            </div>` : ""}

            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <label class="lt-switch-label" title="进入聊天即开始轻量监测（零 RAF），覆盖进聊/驻留/流式生成期；导出前请检查角色名等信息。">
                  <input type="checkbox" class="lt-bb-chk" ${state.blackboxEnabled ? "checked" : ""}>
                  <span>🛫 聊天崩溃监测（黑匣子）</span>
                </label>
                <span class="lt-badge-pill lt-bb-badge ${state.blackboxEnabled ? "on" : ""}">${state.blackboxEnabled ? "监测中" : "未开启"}</span>
              </div>
              <div class="lt-row">
                <button type="button" class="lt-btn lt-bb-precheck" style="flex:1;" title="立即扫描当前角色卡/预设/全局正则与流式渲染开关，提前排查崩溃隐患">体检当前流式崩溃风险</button>
              </div>
              <div class="lt-sub-status">进入聊天即启动低开销驻留监测（零 RAF，防进聊或静置崩溃），发送生成时自动升级高频采样。重载线索保留最近 5 条；手动强杀也可能留下中断记录。</div>
              <div class="lt-sub-status lt-bb-status">关闭状态</div>
              <div class="lt-bb-reloads" hidden>
                <div class="lt-sub-status lt-bb-reload-summary"></div>
                <div class="lt-sub-status">同一页面内的线索，可能包含手动刷新或虚拟化重绘。未判定为闪退。</div>
                <div class="lt-row">
                  <button type="button" class="lt-btn lt-bb-copy-reloads">复制重载记录</button>
                  <button type="button" class="lt-btn lt-bb-clear-reloads">清除重载记录</button>
                </div>
              </div>
              <div class="lt-bb-crash-area"></div>
              <div class="lt-bb-risk-area"></div>
            </div>

            <div class="lt-box lt-envbench-box">
              <div class="lt-row">
                <span class="lt-section-label">🏆 运行环境流畅度跑分（0~100 · 三桶归因）</span>
                <button type="button" class="lt-btn primary lt-bench-start-btn" style="padding:2px 8px;font-size:12px;">▶ 开始流畅跑分 (~15s)</button>
                <button type="button" class="lt-btn primary lt-bench-go-btn" style="display:none;padding:2px 8px;font-size:12px;">开始本步</button>
                <button type="button" class="lt-btn lt-bench-skip-btn" style="display:none;padding:2px 8px;font-size:12px;">跳过当前步</button>
                <button type="button" class="lt-btn lt-bench-copy-btn" style="padding:2px 8px;font-size:12px;">复制跑分报告</button>
              </div>
              <div class="lt-row" style="margin-top:4px;flex-wrap:wrap;gap:8px;">
                <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="滚动后测一次「关闭聊天 → 重新进聊」开关回合，或在胶囊一键跳过">
                  <input type="checkbox" class="lt-bench-switch-chk" checked>
                  <span>包含「切聊开关回合」</span>
                </label>
                <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="测「打开 User 人设管理面板 → 切换到角色卡管理面板」响应，或在胶囊一键跳过">
                  <input type="checkbox" class="lt-bench-panel-chk" checked>
                  <span>包含「切面板」(人设→角色卡)</span>
                </label>
              </div>
              <div class="lt-sub-status lt-bench-status">请先进入任意角色聊天后再点开始：静态三桶审计 → 5s 静置 → 8s 滚动 → 切聊开关回合 → 切面板（每步可确认或跳过）。</div>
              <div class="lt-bench-result"></div>
            </div>

            <div class="lt-box lt-heat-box">
              <div class="lt-row">
                <span class="lt-section-label">🔥 静置热负载探针（GPU/空转实时抓现行）</span>
                <button type="button" class="lt-btn primary lt-heat-start-btn" style="padding:2px 8px;font-size:12px;">▶ 静置测温 (10s)</button>
                <button type="button" class="lt-btn lt-heat-copy-btn" style="padding:2px 8px;font-size:12px;">复制取证报告</button>
              </div>
              <div class="lt-seg" style="margin-top:4px;">
                <button type="button" class="lt-seg-btn lt-heat-dur" data-sec="5">5 秒快测</button>
                <button type="button" class="lt-seg-btn lt-heat-dur active" data-sec="10">10 秒标准</button>
                <button type="button" class="lt-seg-btn lt-heat-dur" data-sec="20">20 秒深抓</button>
              </div>
              <div class="lt-sub-status lt-heat-status">点击「静置测温」后将自动最小化面板让出聊天画面，倒计时结束后自动弹回并提示复制报告。</div>
              <div class="lt-heat-result"></div>
            </div>

            <div class="lt-shield-bar lt-box"></div>

            ${mobileMarkup}

            <div class="lt-box">
              <span class="lt-section-label">🔧 进阶复测与底栏监听</span>
              <div class="lt-row">
                <label class="lt-switch-label" title="浏览器原生长帧、可用时 JS CPU 自采样、虚拟化内部埋点；不替换全局 DOM/数据库 API">
                  <input type="checkbox" class="lt-deep-chk" ${forensic.deep ? "checked" : ""}>
                  <span>深度归因（低干扰）</span>
                </label>
                <button type="button" class="lt-btn lt-editor-inspect-btn" style="padding:2px 8px;font-size:12px;" title="只读检查当前挂载在聊天底栏 #send_textarea 上的 jQuery input/paste 监听器，排查粘贴卡顿是否来自第三方输入监听">查底栏粘贴监听</button>
              </div>
              <div class="lt-sub-status">深度归因保留虚拟化内部耗时和浏览器原生 CPU/长帧证据；为防止测速诱发长时间卡顿，暂停全局 DOM、IndexedDB、LocalForage、JSON 与图片解码同步侵入探针。无法取证的字段明确标记未采集。</div>
              <div class="lt-editor-inspect-out" style="display:none;margin-top:4px;"></div>
            </div>

            <div class="lt-summary-box" style="display:none;"></div>
            <div class="lt-diff-box"></div>

            <div class="lt-row lt-rec-header">
              <span class="lt-section-label lt-rec-count">测速记录 (0)</span>
              <span style="font-size:12px;opacity:.75;">按 #1 #2 递增 · 单条右上复制</span>
            </div>
            <div class="lt-list"></div>
          </div>

          <!-- ═══ 标签页 3：整理显示（与直接 DOM/切聊提速无关的收纳、清理与轻量显示项） ═══ -->
          <div class="lt-tab-pane" data-pane="tools">
            <div class="lt-info-tip">
              整理脚本和旧残留、按需收纳常用悬浮球，减少多余可见特效的渲染负担；不等同于直接切聊提速。
            </div>

            <div class="lt-box lt-butler-box">
              <div class="lt-row">
                <span class="lt-section-label">🧹 酒馆助手脚本执事（自动分类与收纳）</span>
                <button type="button" class="lt-btn primary lt-butler-scan-btn" style="padding:2px 8px;font-size:12px;">生成整理建议</button>
                <button type="button" class="lt-btn lt-butler-copy-btn" style="padding:2px 8px;font-size:12px;" title="复制完整整理建议报告">复制建议</button>
              </div>
              <div class="lt-row" style="gap:10px;">
                <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="不拆散你在酒馆助手里已经建好的文件夹">
                  <input type="checkbox" class="lt-butler-top-chk" ${state.butlerOnlyTopLevel ? "checked" : ""}>
                  <span>仅整理顶层散落脚本</span>
                </label>
                <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="将关闭态普通脚本归入「已停用归档」；文件夹本身保持开启，方便日后单点启用">
                  <input type="checkbox" class="lt-butler-disabled-chk" ${state.butlerGroupDisabled ? "checked" : ""}>
                  <span>已停用脚本单独归档</span>
                </label>
              </div>
              <div class="lt-row">
                <button type="button" class="lt-btn lt-butler-apply-btn" style="padding:2px 8px;font-size:12px;" disabled title="仅在酒馆助手全局脚本中新建文件夹并移动脚本；绝不删改或切换任何脚本开关">✨ 一键整理全局脚本</button>
                <button type="button" class="lt-btn lt-butler-undo-btn" style="padding:2px 8px;font-size:12px;" disabled title="还原上次一键整理前的文件夹结构">↩ 撤销上次整理</button>
                <button type="button" class="lt-btn lt-butler-export-btn" style="padding:2px 8px;font-size:12px;" title="导出全局脚本树 JSON 备份文件">💾 导出备份</button>
              </div>
              <div class="lt-sub-status lt-butler-status">复用黑洞雷达识别脚本类别、重复/旧版共存、功能撞车与性能高危；默认只整理全局散落脚本，预设/角色卡仅出建议，写入前自动保留撤销快照。</div>
              <div class="lt-butler-results"></div>
              <details class="lt-sub-section lt-offline-mgr">
                <summary>
                  <span>🛡️ 离线脚本管理 / 卸载钉子户脚本</span>
                  <span class="lt-badge-pill lt-offline-mode-badge">按需读取</span>
                </summary>
                <div class="lt-offline-body">
                  <div class="lt-sub-status lt-offline-status">直接读取酒馆原生全局（settings.json）、当前角色卡与当前预设里的脚本列表，<b>关闭酒馆助手时同样可用</b>。如需留档可先点对应行的「备份」或勾选下方自动备份。</div>
                  <div class="lt-row" style="gap:6px;">
                    <select class="lt-offline-scope" style="flex:0 0 118px;font-size:12px;">
                      <option value="all">全部来源</option>
                      <option value="global">全局 (settings.json)</option>
                      <option value="character">当前角色卡</option>
                      <option value="preset">当前预设</option>
                    </select>
                    <input type="text" class="lt-input lt-offline-search" placeholder="按名称 / ID / 文件夹筛选" style="flex:1;min-width:0;font-size:12px;">
                    <button type="button" class="lt-btn primary lt-offline-read-btn" style="padding:2px 8px;font-size:12px;">🔍 读取列表</button>
                  </div>
                  <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="默认不强制下载备份，删毒瘤脚本更利落；需要留档时勾选此项，或单独点对应行的「备份」按钮">
                    <input type="checkbox" class="lt-offline-autobackup-chk">
                    <span>删除前自动下载单脚本 JSON 备份</span>
                  </label>
                  <div class="lt-row lt-offline-remnants" style="display:none;gap:6px;align-items:center;">
                    <span class="lt-badge-pill warn lt-offline-remnant-text">发现锁残留</span>
                    <button type="button" class="lt-btn lt-offline-clean-remnants-btn" style="padding:2px 8px;font-size:12px;">清理硬锁残留</button>
                  </div>
                  <div class="lt-offline-list"></div>
                </div>
              </details>
            </div>

            ${rollMarkup.replace(/<\/div>\s*$/, `${tagCleanerMarkup}${reasoningCleanerMarkup}\n            </div>`)}

            ${extCleaner ? `
            <div class="lt-box lt-boost-box">
              <div class="lt-row">
                <label class="lt-switch-label" title="开启后将在后续酒馆启动就绪时自动清理 settings.json 中已卸载旧扩展留在 disabledExtensions 里的历史残留（当前勾选仅先执行只读扫描展示，不会擅自直接删数据；绝不触碰当前已安装但关闭的扩展）">
                  <input type="checkbox" class="lt-extclean-auto-chk">
                  <span>🧹 启动时自动清理 disabledExtensions 残留</span>
                </label>
                <span class="lt-badge-pill lt-extclean-badge">待扫描</span>
              </div>
              <div class="lt-row">
                <button type="button" class="lt-btn lt-extclean-scan-btn" style="flex:1;" title="只读检查 settings.json 中的 disabledExtensions，找出已卸载或无效的历史残留条目">🔍 扫描残留</button>
                <button type="button" class="lt-btn primary lt-extclean-clean-btn" style="flex:1;" title="立即对照当前已安装扩展列表清理 disabledExtensions 历史残留并触发 settings.json 保存">🧹 一键清理残留</button>
              </div>
              <div class="lt-sub-status lt-extclean-status">等待扫描</div>
              <div class="lt-extclean-list" style="display:none;"></div>
            </div>` : ""}

            <span class="lt-section-label">💬 轻量显示整理（按习惯自选）</span>
            ${orbDockState ? orbDockCardMarkup(orbDockState()) : ""}
            ${renderBudget.markupFor(["quietWrites"])}
          </div>

          <!-- ═══ 标签页 4：TLE（个人专用，紧凑标签把横向空间留给主流标签页） ═══ -->
          <div class="lt-tab-pane" data-pane="tle">
            <div class="lt-box lt-lab"></div>
            <div class="lt-info-tip">
              每次测速会自动绑定当前 TLE 环境指纹与功能包版本，在「🔍 测速检测」的 A/B 差异对比中自动校验环境一致性。
            </div>

            <div class="lt-box">
              <div class="lt-row">
                <span class="lt-section-label">🧩 TLE 实际运行环境识别</span>
                <div style="display:flex;align-items:center;gap:5px;">
                  <span class="lt-badge-pill lt-tle-badge">未扫描</span>
                  <button type="button" class="lt-btn primary lt-tle-refresh" style="padding:3px 9px;font-size:12px;">刷新快照</button>
                  <button type="button" class="lt-btn lt-tle-copy" style="padding:3px 8px;font-size:12px;">复制</button>
                </div>
              </div>
              <div class="lt-sub-status lt-tle-status">每次测速自动抓取 TLE 版本快照；也可点「刷新快照」立即查看当前 Core / Runtime / Manifest / 功能包。</div>
              <div class="lt-tle-body"></div>
            </div>

            <div class="lt-box">
              <div class="lt-row">
                <span class="lt-section-label">🔎 全局监听归因体检（查扩展在监听什么）</span>
                <div style="display:flex;gap:5px;">
                  <button type="button" class="lt-btn primary lt-audit-scan" style="padding:3px 9px;font-size:12px;">扫描全站监听</button>
                  <button type="button" class="lt-btn lt-audit-copy" style="padding:3px 8px;font-size:12px;">复制</button>
                </div>
              </div>
              <div class="lt-row">
                <input type="text" class="lt-input lt-audit-search" placeholder="搜索关键字（如 getChatSnapshot / TLE / 事件名）" style="flex:1;" />
              </div>
              <div class="lt-sub-status lt-audit-status">点击「扫描全站监听」可查出所有扩展分别在监听哪些事件，并可直接搜索 getChatSnapshot 等源码关键字定位扩展文件。</div>
              <div class="lt-audit-list"></div>
            </div>
          </div>
        </div>

        <div class="lt-actions">
          <div class="lt-actions-grid">
            <button class="lt-btn primary lt-copy" type="button">复制全部报告</button>
            <button class="lt-btn lt-export-evidence" type="button">导出归因 JSON</button>
            <button class="lt-btn lt-clear" type="button">清空记录</button>
          </div>
        </div>
      </div>`;

    DOC.body.appendChild(panel);

    makeDraggable(root.querySelector(".lt-head"), panel, (x, y) => {
      state.posX = x;
      state.posY = y;
    });

    root.querySelectorAll(".lt-tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        setActiveTab(btn.getAttribute("data-tab") || "bench", true);
      });
    });

    root.querySelector(".lt-lite-chk").addEventListener("change", e => regexLite.setEnabled(e.currentTarget.checked));
    renderBudget.bind(root);
    resetRoll = bindRollButler({box: root.querySelector(".lt-roll-box"), context: getSTContext,
      loadHost: () => import("../../../../../script.js")});
    resetTagCleaner = bindTagCleaner({box: root.querySelector(".lt-tag-box"), context: getSTContext,
      loadHost: () => import("../../../../../script.js")});
    resetReasoningCleaner = bindReasoningCleaner({box: root.querySelector(".lt-reason-box"), context: getSTContext,
      loadHost: () => import("../../../../../script.js")});
    const noteInput = root.querySelector(".lt-run-note");
    const floorSelect = root.querySelector(".lt-floor-select");
    const avatarChk = root.querySelector(".lt-avatar-chk");
    const avatarTtlSelect = root.querySelector(".lt-avatar-ttl");
    const wiChk = root.querySelector(".lt-wi-chk");
    const wiTtlSelect = root.querySelector(".lt-wi-ttl");
    const vListChk = root.querySelector(".lt-vlist-chk");
    const vListOverscan = root.querySelector(".lt-vlist-overscan");
    const vListTtOverrideChk = root.querySelector(".lt-vlist-tt-override-chk");

    noteInput.value = state.runNote;
    floorSelect.value = String(state.minFloors);
    avatarChk.checked = state.avatarCacheEnabled;
    avatarTtlSelect.value = String(state.avatarCacheTtlSec);
    wiChk.checked = state.wiCacheEnabled;
    wiTtlSelect.value = String(state.wiCacheTtlSec);
    vListChk.checked = state.vListEnabled;
    vListOverscan.value = String(state.vListOverscan);
    if (vListTtOverrideChk) vListTtOverrideChk.checked = state.vListAllowTtOverride;

    noteInput.addEventListener("input", () => {
      state.runNote = noteInput.value;
    });

    vListChk.addEventListener("change", () => {
      setVListEnabled(vListChk.checked);
    });
    vListTtOverrideChk?.addEventListener("change", () => {
      setVListAllowTtOverride(vListTtOverrideChk.checked);
    });

    const presetChk = root.querySelector(".lt-preset-chk");
    if (presetChk) {
      presetChk.checked = state.presetBoostEnabled;
      presetChk.addEventListener("change", () => {
        setPresetBoostEnabled(presetChk.checked);
      });
    }
    root.querySelector(".lt-preset-clear")?.addEventListener("click", () => {
      clearTokenizerCache();
    });
    root.querySelector(".lt-preset-bench-btn")?.addEventListener("click", () => {
      state.mode = "preset";
      setActiveTab("bench", false);
      syncRunButtons();
      setRunning(true);
    });

    if (editorPerf) {
      root.querySelector(".lt-editor-chk")?.addEventListener("change", (e) => {
        editorPerf.setEnabled(e.currentTarget.checked);
      });
      root.querySelector(".lt-editor-inspect-btn")?.addEventListener("click", () => {
        const out = root.querySelector(".lt-editor-inspect-out");
        if (!out || typeof editorPerf.inspectChatInputListeners !== "function") return;
        const rep = editorPerf.inspectChatInputListeners();
        out.style.display = "block";
        if (!rep.found) {
          out.innerHTML = `<div class="lt-info-tip">${esc(rep.note)}</div>`;
          return;
        }
        const pasteInfo = rep.lastChatPaste
          ? ` · 上次大粘贴 ${rep.lastChatPaste.chars} 字落帧 <b>${rep.lastChatPaste.paintMs}ms</b>`
          : "";
        const rows = rep.listeners.length
          ? rep.listeners.slice(0, 12).map((l) =>
              `<div class="lt-diag-item" style="font-size:12px;">
                <span><b>[${esc(l.eventType)}]</b> ${esc(l.guess)} <span class="lt-pill-info">${esc(l.scope)}</span><br>
                <span class="lt-code-snip">${esc(l.snippet)}</span></span>
              </div>`
            ).join("")
          : `<div style="font-size:12px;opacity:.78;">未检测到挂载在 #send_textarea 上的 jQuery 输入监听。</div>`;
        out.innerHTML = `<div class="lt-info-tip">当前底栏 ${rep.currentChars} 字（保护${rep.isProtectedNow ? "生效中" : "待命"}）· 检出 ${rep.total} 条 jQuery 监听${pasteInfo}<br><span style="opacity:.82;">若开启防卡顿后贴大段文字仍卡 1 秒以上，通常是下方某个第三方实时监听在同步扫全文。</span></div>${rows}`;
      });
    }

    if (uiBoost) {
      root.querySelector(".lt-uiboost-chk")?.addEventListener("change", (e) => {
        uiBoost.setEnabled(e.currentTarget.checked);
        syncFetchDispatcher();
      });
      root.querySelector(".lt-ub-opt-persona")?.addEventListener("change", (e) => {
        uiBoost.setPref("personaLazy", e.currentTarget.checked);
      });
      root.querySelector(".lt-ub-opt-recent")?.addEventListener("change", (e) => {
        uiBoost.setPref("recentChatsCache", e.currentTarget.checked);
        syncFetchDispatcher();
      });
      root.querySelector(".lt-ub-opt-bg")?.addEventListener("change", (e) => {
        uiBoost.setPref("bgPanelOpt", e.currentTarget.checked);
      });
      root.querySelector(".lt-ub-opt-bgdefer")?.addEventListener("change", (e) => {
        uiBoost.setPref("bgDefer", e.currentTarget.checked);
      });
      root.querySelector(".lt-ub-opt-stylededup")?.addEventListener("change", (e) => {
        uiBoost.setPref("styleDedup", e.currentTarget.checked);
      });
      root.querySelector(".lt-ub-opt-regexdefer")?.addEventListener("change", (e) => {
        uiBoost.setPref("regexDefer", e.currentTarget.checked);
      });
      root.querySelector(".lt-ub-clear-recent")?.addEventListener("click", () => {
        uiBoost.clearRecentCache();
      });
      root.querySelector(".lt-ub-restore-imgs")?.addEventListener("click", () => {
        const n = uiBoost.restoreDeferredPersonaImages(DOC);
        WIN.toastr?.info?.(`已手动恢复 ${n} 张人设头像`, "Freesia 加速侠");
      });
    }

    if (regexShield) {
      root.querySelector(".lt-regex-chk")?.addEventListener("change", (e) => {
        regexShield.setEnabled(e.currentTarget.checked);
      });
      root.querySelector(".lt-rx-opt-prefilter")?.addEventListener("change", (e) => {
        regexShield.setPref("literalPrefilter", e.currentTarget.checked);
      });
      root.querySelector(".lt-rx-opt-cache")?.addEventListener("change", (e) => {
        regexShield.setPref("spanCache", e.currentTarget.checked);
      });
      root.querySelector(".lt-rx-opt-redos")?.addEventListener("change", (e) => {
        regexShield.setPref("redosGuard", e.currentTarget.checked);
      });
      root.querySelector(".lt-rx-opt-batch")?.addEventListener("change", (e) => {
        regexShield.setPref("batchToggle", e.currentTarget.checked);
      });
      root.querySelector(".lt-rx-scan-btn")?.addEventListener("click", () => {
        const det = root.querySelector(".lt-rx-detox-details");
        if (det) det.open = true;
        const all = Boolean(root.querySelector(".lt-rx-scan-all")?.checked);
        void regexShield.runDetoxScan("", all);
      });
      root.querySelector(".lt-rx-scan-copy-all")?.addEventListener("click", (e) => {
        const btn = e.currentTarget;
        const report = regexShield.getDetoxReport();
        if (!report?.startedAt || report.scanRunning) return;
        copyTextSafe(formatDetoxReportMarkdown(report, { version: VERSION })).then(() => {
          WIN.toastr?.success?.(`已复制完整报告（${report.results.length} 条正则）`, "Freesia 加速侠");
        }).catch(() => WIN.toastr?.error?.("复制失败，请检查剪贴板权限", "Freesia 加速侠"));
      });
      root.querySelector(".lt-rx-scan-stop")?.addEventListener("click", () => {
        regexShield.stopDetoxScan();
      });
      root.querySelector(".lt-rx-clear-btn")?.addEventListener("click", () => {
        regexShield.clearCache();
      });
      root.querySelector(".lt-rx-untrip-all")?.addEventListener("click", () => {
        regexShield.resetTrips();
      });
      const rxWasmInput = root.querySelector(".lt-rx-wasm-file");
      root.querySelector(".lt-rx-wasm-load")?.addEventListener("click", () => rxWasmInput?.click());
      rxWasmInput?.addEventListener("change", async (e) => {
        const f = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (!f) return;
        try {
          const buf = await f.arrayBuffer();
          await regexShield.importWasmBuffer(buf);
        } catch (err) {
          WIN.toastr?.error?.(`WASM 加载失败：${String(err?.message || err)}`, "Freesia 加速侠");
        }
      });
      root.querySelector(".lt-rx-wasm-remove")?.addEventListener("click", () => {
        void regexShield.removeWasm();
      });
      root.querySelector(".lt-rx-selftest")?.addEventListener("click", () => {
        const out = root.querySelector(".lt-rx-selftest-out");
        if (out) {
          out.textContent = regexShield.runSelfTest();
          out.style.color = "color-mix(in srgb, var(--SmartThemeBodyColor, #f4f4f5) 42%, #16a34a)";
        }
      });
      root.addEventListener("click", (e) => {
        const disBtn = e.target.closest?.(".lt-rx-disable-rule");
        if (disBtn) {
          const type = Number(disBtn.getAttribute("data-type"));
          const id = disBtn.getAttribute("data-id") || "";
          if (id) void regexShield.disableRuleById(type, id);
          return;
        }
        const utBtn = e.target.closest?.(".lt-rx-untrip-one");
        if (utBtn) {
          const key = utBtn.getAttribute("data-key");
          if (key) regexShield.untrip(key);
          return;
        }
        const rxCopyBtn = e.target.closest?.(".lt-rx-copy-one");
        if (rxCopyBtn) {
          const scope = rxCopyBtn.getAttribute("data-rx-copy-scope");
          const idx = Number(rxCopyBtn.getAttribute("data-rx-copy-idx"));
          const hostBox = scope === "tripped"
            ? root.querySelector(".lt-rx-tripped-list")
            : root.querySelector(".lt-rx-scan-results");
          const payloads = hostBox?.__rxCopyPayloads;
          const md = Number.isInteger(idx) && Array.isArray(payloads) ? payloads[idx] : "";
          if (md) {
            copyTextSafe(md).then(() => {
              const old = rxCopyBtn.textContent;
              rxCopyBtn.textContent = "已复制 ✔";
              WIN.setTimeout(() => { if (rxCopyBtn.isConnected) rxCopyBtn.textContent = old; }, 1400);
            });
          }
        }
      });
    }
    root.querySelector(".lt-preset-copy")?.addEventListener("click", (e) => {
      const btn = e.currentTarget;
      copyTextSafe(buildPresetDiagMarkdown()).then(() => {
        const old = btn.textContent;
        btn.textContent = "已复制 ✔";
        WIN.setTimeout(() => { if (btn.isConnected) btn.textContent = old; }, 1400);
      });
    });

    mobileGuard.mount(root);
    const bbChk = root.querySelector(".lt-bb-chk");
    if (bbChk) {
      bbChk.checked = state.blackboxEnabled;
      bbChk.addEventListener("change", () => {
        setBlackBoxEnabled(bbChk.checked);
      });
    }

    root.querySelector(".lt-bb-clear-reloads")?.addEventListener("click", () => reloadTrace.clear());
    root.querySelector(".lt-bb-copy-reloads")?.addEventListener("click", async e => {
      const btn = e.currentTarget;
      const text = reloadReport(reloadTrace.records());
      try {
        await copyTextSafe(text);
        btn.textContent = "已复制 ✔";
      } catch {
        btn.textContent = "复制失败，请重试";
      }
      WIN.setTimeout(() => { if (btn.isConnected) btn.textContent = "复制重载记录"; }, 1400);
    });

    root.querySelector(".lt-bb-precheck")?.addEventListener("click", async () => {
      const ctx = getSTContext();
      if (!ctx) return;
      await ensureScriptSourcesLoaded();
      state.preCrashAudit = inspectRegexAndRendererRisks(ctx);
      updateBlackBoxUi();
    updateLiveTleUi();
    });

    vListOverscan.addEventListener("change", () => {
      state.vListOverscan = Math.max(2, Math.min(20, Number(vListOverscan.value) || 6));
      saveVListPrefs();
      if (vEngine.active) scheduleVirtualize(true);
      updateVListUi();
    });

    root.querySelector(".lt-vlist-refresh")?.addEventListener("click", () => {
      if (vEngine.active) scheduleVirtualize(true);
      updateVListUi();
    });

    avatarChk.addEventListener("change", () => {
      setAvatarCacheEnabled(avatarChk.checked);
    });

    avatarTtlSelect.addEventListener("change", () => {
      state.avatarCacheTtlSec = Number(avatarTtlSelect.value) || 300;
      saveJsonPref(STORAGE_KEY_AVATAR, {
        enabled: state.avatarCacheEnabled,
        ttlSec: state.avatarCacheTtlSec,
      });
      if (state.avatarCacheEntry) {
        state.avatarCacheEntry.expiresAt =
          state.avatarCacheEntry.cachedAt + state.avatarCacheTtlSec * 1000;
      }
      updateAvatarCacheUi();
    });

    root.querySelector(".lt-avatar-clear")?.addEventListener("click", () => {
      clearAvatarCacheEntry();
    });

    wiChk.addEventListener("change", () => {
      setWiCacheEnabled(wiChk.checked);
    });

    wiTtlSelect.addEventListener("change", () => {
      state.wiCacheTtlSec = Number(wiTtlSelect.value) || 300;
      saveJsonPref(STORAGE_KEY_WI, {
        enabled: state.wiCacheEnabled,
        ttlSec: state.wiCacheTtlSec,
      });
      for (const v of state.wiCacheMap.values()) {
        v.expiresAt = v.cachedAt + state.wiCacheTtlSec * 1000;
      }
      updateWiCacheUi();
    });

    root.querySelector(".lt-wi-clear")?.addEventListener("click", () => {
      clearWiCacheEntries();
    });

    root.querySelectorAll(".lt-seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.getAttribute("data-mode");
        if (!nextMode || nextMode === state.mode) return;
        const prevMode = state.mode;
        state.mode = nextMode;
        syncRunButtons();
        if (state.running) {
          if (state.mode === "roundtrip") {
            state.roundtripStage = "await_open";
            state.roundtripOpenRec = null;
            state.roundtripOpenEnrichArgs = null;
          } else {
            state.roundtripStage = null;
          }
          if (prevMode === "preset" || nextMode === "preset") {
            startListeners();
          }
          const nextNum = state.records.length + 1;
          if (state.mode === "preset") {
            const curSnap = state.lastStablePreset || snapshotStablePreset();
            setStatus(
              `预设测速待命 (#${nextNum} · 优化:${state.presetBoostEnabled ? "开" : "关"}) · 当前 ${curSnap.promptCount} 条，去切换对话补全预设`,
              "waiting"
            );
          } else {
            const modeLabel =
              state.mode === "roundtrip"
                ? "开关回合 1/2"
                : state.mode === "once"
                  ? "单次待命"
                  : "连续监听";
            const floorHint = state.minFloors > 0 ? ` · 仅≥${state.minFloors}楼` : "";
            setStatus(`${modeLabel} (#${nextNum}${floorHint}) · 现在去点开目标聊天`, "waiting");
          }
        } else {
          setStatus(
            state.mode === "preset"
              ? "预设切换测速 · 可先关闭「预设提示词加速」测基准，再开启复测做 A/B 对比"
              : state.mode === "roundtrip"
                ? "开关回合模式 · 点「测一回合」先录打开，再等你手动关闭聊天后自动展开"
                : state.mode === "once"
                  ? "待机中 · 点击「测一次」自动收起，测完自动展开"
                  : "待机中 · 点击「开始连测」自动收起，停止时自动展开",
            "idle"
          );
        }
      });
    });

    floorSelect.addEventListener("change", () => {
      state.minFloors = Number(floorSelect.value) || 0;
      if (state.running) {
        const modeLabel = state.mode === "once" ? "单次待命" : "连续监听";
        const nextNum = state.records.length + 1;
        const floorHint = state.minFloors > 0 ? ` · 仅≥${state.minFloors}楼` : "";
        setStatus(`${modeLabel} (#${nextNum}${floorHint}) · 现在去点开目标聊天`, "waiting");
      }
    });

    root.querySelector(".lt-deep-chk")?.addEventListener("change", e => {
      if (state.running) { e.target.checked=forensic.deep; setStatus("请停止测速后切换深度归因", "err"); return; }
      forensic.deep=Boolean(e.target.checked); saveJsonPref(FORENSIC_PREF,{enabled:forensic.deep});
    });
    root.querySelector(".lt-export-evidence")?.addEventListener("click", () => {
      if (state.running) { setStatus("请完成测速后导出", "err"); return; }
      if (!state.records.length) { setStatus("暂无测速记录", "err"); return; }
      if (state.records.some(r=>[r.diag,r.close?.diag].some(d=>d && (!d.attributionDone || d.forensicEvidence?.cpuProfile?.status === "recording")))) {
        setStatus("部分源码归因或 CPU 采样尚未结算；导出的 JSON 将保留未完成状态", "waiting");
      }
      if (!downloadEvidence(state.records)) setStatus("归因 JSON 导出失败", "err");
    });
    root.querySelector(".lt-run-toggle")?.addEventListener("click", () => {
      setRunning(!state.running);
    });

    root.querySelector(".lt-audit-scan")?.addEventListener("click", () => {
      runGlobalListenerAudit();
    });

    root.querySelector(".lt-tle-refresh")?.addEventListener("click", () => {
      refreshLiveTleSnapshot();
    });

    root.querySelector(".lt-tle-copy")?.addEventListener("click", (e) => {
      const btn = e.currentTarget;
      const tle = state.liveTleSnapshot;
      if (!tle) {
        setStatus("请先点「刷新快照」或测速一次后再复制 TLE 环境快照", "err");
        return;
      }
      const lines = [
        `# TLE 实际运行环境快照 (v${VERSION})`,
        `采集时间：${tle.capturedAt}`,
        "",
      ];
      appendTleSnapshotMarkdown(lines, tle);
      copyTextSafe(lines.join("\n")).then(() => {
        const old = btn.textContent;
        btn.textContent = "已复制 ✔";
        WIN.setTimeout(() => { if (btn.isConnected) btn.textContent = old; }, 1400);
      });
    });

    root.querySelector(".lt-audit-search")?.addEventListener("input", (e) => {
      state.auditSearch = e.currentTarget.value;
      if (!state.auditResult && !state.auditScanning && state.auditSearch.trim().length >= 3) {
        runGlobalListenerAudit();
      } else {
        renderAuditBox();
      }
    });

    root.querySelector(".lt-audit-copy")?.addEventListener("click", (e) => {
      const btn = e.currentTarget;
      if (!state.auditResult) {
        setStatus("请先点击「扫描全站监听」再复制体检报告", "err");
        return;
      }
      const md = buildAuditMarkdown();
      copyTextSafe(md).then(() => {
        const old = btn.textContent;
        btn.textContent = "已复制 ✔";
        WIN.setTimeout(() => {
          if (btn.isConnected) btn.textContent = old;
        }, 1400);
      });
    });

    root.querySelector(".lt-min")?.addEventListener("click", () => {
      setMinimized(true);
    });

    root.querySelector(".lt-close")?.addEventListener("click", closePanel);

    root.querySelector(".lt-bh-remote-chk")?.addEventListener("change", (e) => {
      state.bhResolveRemote = Boolean(e.currentTarget.checked);
    });

    root.querySelector(".lt-bh-scan-btn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const old = btn.textContent;
      const bhStatusEl = root.querySelector(".lt-bh-status");
      btn.textContent = "扫描中…";
      btn.disabled = true;
      if (bhStatusEl) {
        bhStatusEl.textContent = "⏳ 正在读取脚本与正则，并使用隔离 Worker 进行定向压测，请稍候…";
      }
      setStatus("⏳ 性能黑洞雷达正在扫描脚本与正则，请稍等几秒…", "measuring");
      await new Promise((r) => WIN.setTimeout(r, 16));
      try {
        state.blackholeReport = await blackholeRadar.scanBlackholes({
          recentRecords: state.records,
          resolveRemoteScripts: Boolean(state.bhResolveRemote),
          measureRegex: true,
        });
        state.blackholeRadarVisible = true;
        renderBlackholeRadarUi();
        const scanCoverageLabel = state.blackholeReport.sourceCoverageMode === "explicit"
          ? "显式脚本树"
          : state.blackholeReport.sourceCoverageComplete
            ? "全局/预设/角色来源完整"
            : "来源不完整，请查看来源明细";
        const { risks, info } = groupRegexResults(state.blackholeReport.regexHtmlRisks);
        setStatus(
          `性能黑洞扫描完成：${state.blackholeReport.totalScriptsScanned} 个脚本 · ${scanCoverageLabel}（高危性能 ${state.blackholeReport.activeHighPerfCount ?? state.blackholeReport.activeBlackholeCount} · 正则风险 ${risks.length} · 正则参考 ${info.length} · 兼容/安全 ${state.blackholeReport.compatAndSecurityCount ?? 0} · 已核验正常 ${state.blackholeReport.verifiedNormalCount ?? 0} · 边界说明 ${state.blackholeReport.unknownPendingCount ?? 0}）`,
          "done"
        );
      } catch (error) {
        const message = `本次雷达扫描未完成，${error.message}`;
        if (bhStatusEl) bhStatusEl.textContent = message;
        setStatus(message, "err");
      } finally {
        btn.disabled = false;
        if (btn.isConnected) btn.textContent = old;
      }
    });

    root.querySelector(".lt-bh-copy-btn")?.addEventListener("click", (e) => {
      const btn = e.currentTarget;
      copyTextSafe(buildBlackholeMarkdown()).then(() => {
        const old = btn.textContent;
        btn.textContent = "已复制 ✔";
        WIN.setTimeout(() => { if (btn.isConnected) btn.textContent = old; }, 1400);
      });
    });

    root.querySelector(".lt-bh-alerts")?.addEventListener("click", (e) => {
      const btn = e.target.closest?.(".lt-bh-copy-one");
      if (!btn) return;
      const idx = Number(btn.getAttribute("data-bh-copy-idx"));
      const payloads = e.currentTarget.__bhCopyPayloads;
      const md = Number.isInteger(idx) && Array.isArray(payloads) ? payloads[idx] : "";
      if (!md) return;
      copyTextSafe(md).then(() => {
        const old = btn.textContent;
        btn.textContent = "已复制 ✔";
        WIN.setTimeout(() => { if (btn.isConnected) btn.textContent = old; }, 1400);
      });
    });

    root.querySelector(".lt-butler-top-chk")?.addEventListener("change", (e) => {
      state.butlerOnlyTopLevel = Boolean(e.currentTarget.checked);
    });

    root.querySelector(".lt-butler-disabled-chk")?.addEventListener("change", (e) => {
      state.butlerGroupDisabled = Boolean(e.currentTarget.checked);
    });

    root.querySelector(".lt-butler-scan-btn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const old = btn.textContent;
      const butlerStatusEl = root.querySelector(".lt-butler-status");
      btn.textContent = "分析中…";
      btn.disabled = true;
      if (butlerStatusEl) {
        butlerStatusEl.textContent = "⏳ 正在读取全局/预设/角色脚本并生成分类与查重建议（约需 2–6 秒，页面短暂变慢属正常现象，请稍候）…";
      }
      setStatus("⏳ 脚本执事正在分析脚本并生成整理建议，请稍等几秒…", "measuring");
      await new Promise((r) => WIN.setTimeout(r, 16));
      try {
        const res = await scriptButler.analyze({
          onlyTopLevel: Boolean(state.butlerOnlyTopLevel),
          groupDisabledSeparately: Boolean(state.butlerGroupDisabled),
          resolveRemoteScripts: Boolean(state.bhResolveRemote),
          recentRecords: state.records,
        });
        if (res.radarReport) {
          state.blackholeReport = res.radarReport;
          renderBlackholeRadarUi();
        }
        state.butlerPlan = res.plan;
        state.butlerTreeError = res.treeReadError || "";
        state.butlerCanWrite = Boolean(res.canWrite);
        renderScriptButlerUi();
        const highRiskHint = res.plan?.summary?.highPerfCount
          ? ` · 含高危 ${res.plan.summary.highPerfCount}（点上方「扫描当前脚本包」可展开详情）`
          : "";
        const sm = res.plan?.summary || {};
        setStatus(
          `脚本执事分析完成：共 ${sm.totalAnalyzed || 0} 个脚本 · 可移动 ${sm.moveCount || 0} 个 · 重复 ${sm.exactDupGroups || 0} 组 · 相似 ${sm.similarPairCount || 0} 对 · 冲突 ${sm.conflictGroupCount || 0} 组${highRiskHint}`,
          "done"
        );
      } catch (err) {
        setStatus(`脚本执事分析失败：${String(err?.message || err)}`, "err");
      } finally {
        btn.disabled = false;
        if (btn.isConnected) btn.textContent = old;
      }
    });

    root.querySelector(".lt-butler-copy-btn")?.addEventListener("click", (e) => {
      const btn = e.currentTarget;
      copyTextSafe(buildButlerMarkdown(state.butlerPlan)).then(() => {
        const old = btn.textContent;
        btn.textContent = "已复制 ✔";
        WIN.setTimeout(() => { if (btn.isConnected) btn.textContent = old; }, 1400);
      });
    });

    root.querySelector(".lt-butler-apply-btn")?.addEventListener("click", async (e) => {
      const plan = state.butlerPlan;
      if (!plan || !(plan.summary?.moveCount > 0)) return;
      const sm = plan.summary;
      const okConfirm = typeof WIN.confirm === "function"
        ? WIN.confirm(
            `即将按预览整理酒馆助手「全局脚本」：\n` +
            `- 移动脚本：${sm.moveCount} 个\n` +
            `- 新建文件夹：${sm.newFolderCount} 个（复用现有启用文件夹 ${sm.reusedFolderCount} 个）\n` +
            `- 保护跳过：${sm.protectedCount} 个\n\n` +
            `执事绝不删改或切换任何脚本开关，并在写入前自动保存撤销快照。是否继续？`
          )
        : true;
      if (!okConfirm) return;
      const btn = e.currentTarget;
      const old = btn.textContent;
      const butlerStatusEl = root.querySelector(".lt-butler-status");
      btn.disabled = true;
      btn.textContent = "整理中…";
      if (butlerStatusEl) {
        butlerStatusEl.textContent = "⏳ 正在保存撤销快照并写入酒馆助手目录（请勿刷新页面，约需 1–4 秒，请稍候）…";
      }
      setStatus("⏳ 正在一键整理全局脚本并保存快照，请勿刷新页面…", "measuring");
      await new Promise((r) => WIN.setTimeout(r, 16));
      try {
        const res = await scriptButler.applyPlan(plan);
        if (res.ok) {
          WIN.toastr?.success?.(res.message, "脚本执事");
          setStatus(res.message + (res.storageWarning ? `（注意：${res.storageWarning}）` : ""), "done");
          const refreshed = await scriptButler.analyze({
            onlyTopLevel: Boolean(state.butlerOnlyTopLevel),
            groupDisabledSeparately: Boolean(state.butlerGroupDisabled),
            resolveRemoteScripts: Boolean(state.bhResolveRemote),
            recentRecords: state.records,
          });
          if (refreshed.radarReport) {
            state.blackholeReport = refreshed.radarReport;
            renderBlackholeRadarUi();
          }
          state.butlerPlan = refreshed.plan;
          state.butlerTreeError = refreshed.treeReadError || "";
          state.butlerCanWrite = Boolean(refreshed.canWrite);
        } else {
          setStatus(res.message || "一键整理未能执行", "err");
        }
        renderScriptButlerUi();
      } catch (err) {
        setStatus(`一键整理中止：${String(err?.message || err)}`, "err");
      } finally {
        if (btn.isConnected) btn.textContent = old;
        renderScriptButlerUi();
      }
    });

    root.querySelector(".lt-butler-undo-btn")?.addEventListener("click", async (e) => {
      const snap = scriptButler.getSnapshotInfo();
      if (!snap.hasSnapshot) return;
      const okConfirm = typeof WIN.confirm === "function"
        ? WIN.confirm(`确认还原至 ${snap.savedAt} 的整理前全局脚本目录快照（共 ${snap.scriptCount} 个脚本）吗？`)
        : true;
      if (!okConfirm) return;
      const btn = e.currentTarget;
      const old = btn.textContent;
      const butlerStatusEl = root.querySelector(".lt-butler-status");
      btn.disabled = true;
      btn.textContent = "还原中…";
      if (butlerStatusEl) {
        butlerStatusEl.textContent = "⏳ 正在恢复整理前的目录快照（请勿刷新页面，约需 1–4 秒，请稍候）…";
      }
      setStatus("⏳ 正在撤销上次整理并恢复快照，请勿刷新页面…", "measuring");
      await new Promise((r) => WIN.setTimeout(r, 16));
      try {
        const res = await scriptButler.undoLastApply();
        if (res.ok) {
          WIN.toastr?.success?.(res.message, "脚本执事");
          setStatus(res.message, "done");
          const refreshed = await scriptButler.analyze({
            onlyTopLevel: Boolean(state.butlerOnlyTopLevel),
            groupDisabledSeparately: Boolean(state.butlerGroupDisabled),
            resolveRemoteScripts: Boolean(state.bhResolveRemote),
            recentRecords: state.records,
          });
          if (refreshed.radarReport) {
            state.blackholeReport = refreshed.radarReport;
            renderBlackholeRadarUi();
          }
          state.butlerPlan = refreshed.plan;
          state.butlerTreeError = refreshed.treeReadError || "";
          state.butlerCanWrite = Boolean(refreshed.canWrite);
        } else {
          setStatus(res.message || "撤销失败", "err");
        }
      } catch (err) {
        setStatus(`撤销失败：${String(err?.message || err)}`, "err");
      } finally {
        if (btn.isConnected) btn.textContent = old;
        renderScriptButlerUi();
      }
    });

    root.querySelector(".lt-butler-export-btn")?.addEventListener("click", async () => {
      try {
        const json = await scriptButler.exportSnapshotJson();
        const blob = new WIN.Blob([json], { type: "application/json;charset=utf-8" });
        const url = WIN.URL.createObjectURL(blob);
        const a = DOC.createElement("a");
        a.href = url;
        a.download = `tavern-helper-global-scripts-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
        DOC.body.appendChild(a);
        a.click();
        a.remove();
        WIN.setTimeout(() => { try { WIN.URL.revokeObjectURL(url); } catch (_) {} }, 1000);
        setStatus("已导出酒馆助手全局脚本备份 JSON", "done");
      } catch (err) {
        setStatus(`导出备份失败：${String(err?.message || err)}`, "err");
      }
    });

    // ─── 离线脚本管理 / 卸载钉子户脚本（关闭酒馆助手时依然可用）───
    let offlineSnap = null;
    const downloadJsonText = (filename, jsonText) => {
      const blob = new WIN.Blob([jsonText], { type: "application/json;charset=utf-8" });
      const url = WIN.URL.createObjectURL(blob);
      const a = DOC.createElement("a");
      a.href = url;
      a.download = filename;
      DOC.body.appendChild(a);
      a.click();
      a.remove();
      WIN.setTimeout(() => { try { WIN.URL.revokeObjectURL(url); } catch (_) {} }, 1000);
    };
    const renderOfflineMgr = () => {
      const modeBadge = root.querySelector(".lt-offline-mode-badge");
      const statusEl = root.querySelector(".lt-offline-status");
      const listEl = root.querySelector(".lt-offline-list");
      const remRow = root.querySelector(".lt-offline-remnants");
      const remText = root.querySelector(".lt-offline-remnant-text");
      const scopeSel = root.querySelector(".lt-offline-scope")?.value || "all";
      const kw = String(root.querySelector(".lt-offline-search")?.value || "").trim().toLowerCase();
      if (!offlineSnap || !listEl) return;
      if (modeBadge) {
        modeBadge.className = `lt-badge-pill lt-offline-mode-badge${offlineSnap.helperOnline ? " warn" : " on"}`;
        modeBadge.textContent = offlineSnap.helperOnline ? "助手运行中" : "离线安全模式";
      }
      if (remRow && remText) {
        const rem = offlineSnap.remnants;
        if (rem?.hasAny) {
          remRow.style.display = "flex";
          const parts = [];
          if (rem.storageKeys?.length) parts.push(`localStorage: ${rem.storageKeys.join(", ")}`);
          if (rem.overlayIds?.length) parts.push(`遮罩: ${rem.overlayIds.join(", ")}`);
          remText.textContent = `发现硬锁残留 · ${parts.join(" | ")}`;
        } else {
          remRow.style.display = "none";
        }
      }
      if (statusEl) {
        if (!offlineSnap.ok) {
          statusEl.textContent = "未能读取酒馆上下文（SillyTavern.getContext 不可用）。";
        } else {
          const tip = offlineSnap.helperOnline
            ? "（建议先关闭酒馆助手并刷新页面，再删顽固/自复活脚本）"
            : "（安全模式：无助手脚本运行，可放心停用或卸载）";
          const c = offlineSnap.counts;
          statusEl.textContent = `已读到：全局 ${c.global} 个 · 当前角色卡 ${c.character} 个 · 当前预设 ${c.preset} 个 ${tip}`;
        }
      }
      const scopeText = { global: "全局", character: "角色卡", preset: "预设" };
      const items = (offlineSnap.scripts || []).filter((s) => {
        if (scopeSel !== "all" && s.scope !== scopeSel) return false;
        if (!kw) return true;
        return `${s.name} ${s.id} ${s.folder} ${s.info}`.toLowerCase().includes(kw);
      });
      if (!items.length) {
        listEl.innerHTML = `<div class="lt-sub-status">当前筛选下没有脚本。</div>`;
        return;
      }
      listEl.innerHTML = items.map((s) => {
        const kb = s.contentLen >= 1024 ? `${(s.contentLen / 1024).toFixed(1)}KB` : `${s.contentLen}B`;
        const meta = [
          scopeText[s.scope] || s.scope,
          s.folder ? `📁${s.folder}` : "顶层",
          s.enabled ? "已启用" : "已停用",
          kb,
          s.id ? s.id.slice(0, 8) : "无ID",
        ].join(" · ");
        return `
          <div class="lt-offline-item${s.hasHardLockHint ? " is-risk" : ""}" data-scope="${esc(s.scope)}" data-id="${esc(s.id)}">
            <div class="lt-offline-meta">
              <div class="lt-offline-name" title="${esc(s.name)}${s.info ? "\n" + esc(s.info) : ""}">${s.hasHardLockHint ? "⚠️ " : ""}${esc(s.name)}</div>
              <div class="lt-offline-sub" title="ID: ${esc(s.id)}">${esc(meta)}</div>
            </div>
            <div class="lt-offline-ops">
              <button type="button" class="lt-btn lt-offline-toggle-btn" data-next="${s.enabled ? "0" : "1"}" style="padding:2px 6px;font-size:11px;" ${s.id ? "" : "disabled"}>${s.enabled ? "停用" : "启用"}</button>
              <button type="button" class="lt-btn lt-offline-backup-btn" style="padding:2px 6px;font-size:11px;" ${s.id ? "" : "disabled"}>备份</button>
              <button type="button" class="lt-btn lt-offline-del-btn" style="padding:2px 6px;font-size:11px;color:#ef4444;" ${s.id ? "" : "disabled"}>删除</button>
            </div>
          </div>`;
      }).join("");
    };

    const refreshOfflineMgr = () => {
      offlineSnap = scriptRemover.readAll();
      renderOfflineMgr();
    };

    root.querySelector(".lt-offline-read-btn")?.addEventListener("click", refreshOfflineMgr);
    root.querySelector(".lt-offline-scope")?.addEventListener("change", renderOfflineMgr);
    root.querySelector(".lt-offline-search")?.addEventListener("input", renderOfflineMgr);
    root.querySelector(".lt-offline-clean-remnants-btn")?.addEventListener("click", () => {
      const res = scriptRemover.cleanRemnants();
      const parts = [];
      if (res.removedKeys?.length) parts.push(`已清键 ${res.removedKeys.join(", ")}`);
      if (res.removedOverlays?.length) parts.push(`已移遮罩 ${res.removedOverlays.join(", ")}`);
      setStatus(parts.length ? `硬锁残留清理完成：${parts.join("；")}` : "未发现可清理的已知硬锁残留。", "done");
      refreshOfflineMgr();
    });
    root.querySelector(".lt-offline-list")?.addEventListener("click", async (e) => {
      const btn = e.target?.closest?.("button");
      if (!btn) return;
      const row = btn.closest(".lt-offline-item");
      const scope = row?.getAttribute("data-scope") || "";
      const id = row?.getAttribute("data-id") || "";
      const item = offlineSnap?.scripts?.find((s) => s.scope === scope && s.id === id);
      if (!scope || !id || !item) return;

      if (btn.classList.contains("lt-offline-backup-btn")) {
        try {
          const exp = scriptRemover.exportScriptJson({ scope, id });
          downloadJsonText(exp.filename, exp.json);
          setStatus(`已导出备份：${exp.filename}`, "done");
        } catch (err) {
          setStatus(`备份失败：${String(err?.message || err)}`, "err");
        }
        return;
      }

      if (btn.classList.contains("lt-offline-toggle-btn")) {
        const nextEnabled = btn.getAttribute("data-next") === "1";
        btn.disabled = true;
        try {
          const res = await scriptRemover.toggleById({ scope, id, enabled: nextEnabled });
          setStatus(res.message || (res.ok ? "操作完成" : "操作失败"), res.ok ? "done" : "err");
          if (res.ok) refreshOfflineMgr();
        } catch (err) {
          setStatus(`操作失败：${String(err?.message || err)}`, "err");
        } finally {
          btn.disabled = false;
        }
        return;
      }

      if (btn.classList.contains("lt-offline-del-btn")) {
        const scopeLabel = { global: "全局 (settings.json)", character: "当前角色卡", preset: "当前预设" }[scope] || scope;
        const autoBackup = Boolean(root.querySelector(".lt-offline-autobackup-chk")?.checked);
        const backupTip = autoBackup
          ? "将先自动下载一份该脚本的 JSON 备份文件，再执行精确删除。"
          : "当前未勾选自动备份，将直接永久移除（如需留档可取消后点该行「备份」）。";
        const okConfirm = typeof WIN.confirm === "function"
          ? WIN.confirm(
              `确认从「${scopeLabel}」永久移除以下脚本？\n\n` +
              `名称：${item.name}\n` +
              `位置：${item.folder || "顶层"}\n` +
              `ID：${id}\n\n` +
              backupTip
            )
          : true;
        if (!okConfirm) return;
        btn.disabled = true;
        if (autoBackup) {
          try {
            const exp = scriptRemover.exportScriptJson({ scope, id });
            downloadJsonText(exp.filename, exp.json);
          } catch (_) {}
        }
        try {
          const res = await scriptRemover.removeById({ scope, id });
          setStatus(res.message || (res.ok ? "已删除" : "删除失败"), res.ok ? "done" : "err");
          if (res.ok) WIN.toastr?.success?.(res.message, "离线脚本管理");
          refreshOfflineMgr();
        } catch (err) {
          setStatus(`删除失败：${String(err?.message || err)}`, "err");
        } finally {
          btn.disabled = false;
        }
      }
    });

    root.querySelector(".lt-lib-char-chk")?.addEventListener("change", (e) => {
      libraryBoost?.setPref("charPanelBoost", e.target.checked);
      updateLibraryBoostUi();
    });

    root.querySelector(".lt-lib-wi-chk")?.addEventListener("change", (e) => {
      libraryBoost?.setPref("wiPanelBoost", e.target.checked);
      updateLibraryBoostUi();
    });

    if (frontendBoosts) {
      root.querySelector(".lt-fb-tpl-chk")?.addEventListener("change", (e) => {
        frontendBoosts.setPref("avatarTemplateHints", e.target.checked);
      });
      root.querySelector(".lt-fb-saveq-chk")?.addEventListener("change", (e) => {
        frontendBoosts.setPref("saveQueue", e.target.checked);
      });
      root.querySelector(".lt-fb-bgpar-chk")?.addEventListener("change", (e) => {
        frontendBoosts.setPref("parallelBackgrounds", e.target.checked);
      });
      root.querySelector(".lt-fb-mvu-chk")?.addEventListener("change", (e) => {
        frontendBoosts.setPref("mvuPreload", e.target.checked);
      });
      root.querySelector(".lt-fb-sortable-chk")?.addEventListener("change", (e) => {
        frontendBoosts.setPref("sortableLeakCleanup", e.target.checked);
      });
      root.querySelector(".lt-fb-mvu-now")?.addEventListener("click", async (e) => {
        if (!frontendBoosts.prefs.mvuPreload) {
          setStatus("请先勾选「🔥 MVU 外链空闲预热」再点击立即预热", "err");
          return;
        }
        const btn = e.currentTarget;
        const old = btn.textContent;
        btn.disabled = true;
        btn.textContent = "预热中…";
        try {
          const r = await frontendBoosts.runMvuPreloadNow();
          setStatus(`MVU 预热完成：发现 ${r.discovered} 个白名单地址，本次成功预热 ${r.preloaded} 个`, "done");
        } finally {
          btn.disabled = false;
          if (btn.isConnected) btn.textContent = old;
        }
      });
      root.querySelector(".lt-fb-refresh-overlap")?.addEventListener("click", () => {
        updateFrontendBoostsUi();
        mobileGuard.refreshProfile(true);
        const ov = frontendBoosts.detectOverlappingExtensions();
        setStatus(
          ov.length > 0
            ? `已检测到 ${ov.length} 个同类优化环境/扩展：${ov.map((x) => x.name).join("、")}`
            : "当前未检测到会产生功能重叠的同类优化扩展",
          "done"
        );
      });
    }

    root.querySelector(".lt-native-css-chk")?.addEventListener("change", (e) => {
      nativeCssRelief?.setEnabled(e.target.checked);
    });

    root.querySelector(".lt-theme-effects-chk")?.addEventListener("change", (e) => {
      themeEffects?.setEnabled(e.target.checked);
      updateChatMediaGuardUi();
      updateTabBadges();
      updateMinPill();
    });

    root.querySelector(".lt-panel-effects-chk")?.addEventListener("change", (e) => {
      thirdPartyPanelEffects?.setEnabled(e.target.checked);
      updateChatMediaGuardUi();
      updateTabBadges();
      updateMinPill();
    });

    if (chatMediaGuard) {
      root.querySelector(".lt-cmg-audio-chk")?.addEventListener("change", (e) => {
        chatMediaGuard.setPref("blockCardAudio", e.target.checked);
        updateChatMediaGuardUi();
      });
      root.querySelector(".lt-cmg-anim-chk")?.addEventListener("change", (e) => {
        chatMediaGuard.setPref("freezeCardAnimations", e.target.checked);
        updateChatMediaGuardUi();
      });
      root.querySelector(".lt-cmg-layout-chk")?.addEventListener("change", (e) => {
        chatMediaGuard.setPref("stabilizeCardLayout", e.target.checked);
        updateChatMediaGuardUi();
      });
      root.querySelector(".lt-cmg-effects-chk")?.addEventListener("change", (e) => {
        chatMediaGuard.setPref("reduceCardEffects", e.target.checked);
        updateChatMediaGuardUi();
      });
    }

    root.querySelector(".lt-envbench-box")?.addEventListener("change", (e) => {
      if (e.target.closest?.(".lt-bench-switch-chk")) {
        envBenchIncludeSwitch = Boolean(e.target.checked);
      }
      if (e.target.closest?.(".lt-bench-panel-chk")) {
        envBenchIncludePanel = Boolean(e.target.checked);
      }
    });

    root.querySelector(".lt-envbench-box")?.addEventListener("click", (e) => {
      if (e.target.closest?.(".lt-bench-go-btn")) {
        envBenchmark.confirmStep();
        return;
      }
      if (e.target.closest?.(".lt-bench-skip-btn")) {
        envBenchmark.skipStep();
        return;
      }
      if (e.target.closest?.(".lt-bench-copy-btn")) {
        const rep = envBenchmark.getState().lastReport;
        if (!rep) {
          setStatus("请先运行一次流畅跑分再复制报告", "err");
          return;
        }
        const btn = e.target.closest(".lt-bench-copy-btn");
        copyTextSafe(formatEnvBenchmarkMarkdown(rep, { version: VERSION })).then(() => {
          const old = btn.textContent;
          btn.textContent = "已复制 ✔";
          setStatus("已复制运行环境流畅度跑分报告（Markdown）", "done");
          WIN.setTimeout(() => { if (btn.isConnected) btn.textContent = old; }, 1400);
        });
        return;
      }
      if (e.target.closest?.(".lt-bench-start-btn")) {
        const st = envBenchmark.getState();
        if (st.running) {
          envBenchmark.stop();
          setStatus("已停止环境跑分", "done");
          renderEnvBenchmarkUi();
          updateMinPill();
          return;
        }
        if (!hasActiveChatContext(getSTContext())) {
          const warn = "请先打开一个角色聊天页面，再点击「开始流畅跑分」（首页没有聊天楼层可测）。";
          setStatus(warn, "err");
          WIN.toastr?.warning?.(warn, "Freesia 加速侠");
          renderEnvBenchmarkUi();
          return;
        }
        setStatus("⏳ 正在执行环境流畅度跑分（已最小化面板，请按胶囊提示操作）…", "measuring");
        try { chatMediaGuard?.rescan?.(); } catch {}
        setMinimized(true);
        envBenchmark.start({ includeSwitch: envBenchIncludeSwitch, includePanel: envBenchIncludePanel }).then((rep) => {
          if (state.cleaned || !rep) return;
          if (rep.blockedReason === "not_in_chat") {
            const warn = rep.message || "请先打开一个角色聊天页面，再开始流畅跑分。";
            setStatus(warn, "err");
            WIN.toastr?.warning?.(warn, "Freesia 加速侠");
            if (state.minimized) setMinimized(false);
            renderEnvBenchmarkUi();
            updateMinPill();
            return;
          }
          const s = rep.score || {};
          const msg = `环境流畅跑分完成：${s.totalScore ?? 0}/100（${s.gradeLabel || "-"}）`;
          setStatus(msg, "done");
          if (state.minimized) {
            restorePanelToEnvBenchmarkResults();
          } else {
            renderEnvBenchmarkUi();
          }
          updateMinPill();
          WIN.toastr?.success?.(msg, "Freesia 加速侠");
        });
        renderEnvBenchmarkUi();
      }
    });

    root.querySelector(".lt-heat-box")?.addEventListener("click", (e) => {
      const durBtn = e.target.closest?.(".lt-heat-dur");
      if (durBtn) {
        idleHeatDurationSec = idleHeatProbe.setDurationSec(Number(durBtn.getAttribute("data-sec")));
        renderIdleHeatProbeUi();
        return;
      }
      if (e.target.closest?.(".lt-heat-start-btn")) {
        const st = idleHeatProbe.getState();
        if (st.running) {
          idleHeatProbe.stop();
          setStatus("已提前结束静置采样，可点击「复制取证报告」复制阶段报告", "done");
          renderIdleHeatProbeUi();
          updateMinPill();
          return;
        }
        setStatus(`⏳ 正在静置抓拍 ${idleHeatDurationSec} 秒（已最小化面板让出聊天画面，请勿触碰屏幕）…`, "measuring");
        try { chatMediaGuard?.rescan?.(); } catch {}
        setMinimized(true);
        idleHeatProbe.start({ durationSec: idleHeatDurationSec, warmupMs: 400 }).then((rep) => {
          if (state.cleaned || !rep) return;
          const verdictText = rep.verdict?.label || "-";
          const msg = rep.cancelled
            ? `已提前结束静置采样（${verdictText}），可点击「复制取证报告」`
            : `静置测温完成（${verdictText}），可点击「复制取证报告」复制报告！`;
          setStatus(msg, "done");
          if (state.minimized) {
            restorePanelToIdleHeatResults();
          } else {
            renderIdleHeatProbeUi();
          }
          updateMinPill();
          if (rep.cancelled) {
            WIN.toastr?.info?.(msg, "Freesia 加速侠");
          } else {
            WIN.toastr?.success?.(msg, "Freesia 加速侠");
          }
        });
        renderIdleHeatProbeUi();
        return;
      }
      if (e.target.closest?.(".lt-heat-copy-btn")) {
        const rep = idleHeatProbe.getState().lastReport;
        if (!rep) {
          setStatus("请先点「▶ 静置测温」完成一次采样再复制取证报告", "err");
          return;
        }
        const btn = e.target.closest(".lt-heat-copy-btn");
        copyTextSafe(formatIdleHeatMarkdown(rep, { version: VERSION })).then(() => {
          const old = btn.textContent;
          btn.textContent = "已复制 ✔";
          setStatus("已复制静置热负载实时取证报告（Markdown）", "done");
          WIN.setTimeout(() => { if (btn.isConnected) btn.textContent = old; }, 1400);
        });
        return;
      }
      const rescueBtn = e.target.closest?.(".lt-heat-rescue-btn");
      if (rescueBtn && chatMediaGuard) {
        const key = rescueBtn.getAttribute("data-cmg-key");
        if (key) {
          chatMediaGuard.setPref(key, true);
          updateChatMediaGuardUi();
          renderIdleHeatProbeUi();
          setStatus("已一键开启对应降温保护，可再跑一次 5s 静置测温复核效果", "done");
        }
      }
    });

    if (extCleaner) {
      root.querySelector(".lt-extclean-auto-chk")?.addEventListener("change", (e) => {
        extCleaner.setPref("autoCleanOnBoot", e.target.checked);
        updateExtCleanerUi();
      });
      root.querySelector(".lt-extclean-scan-btn")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        const old = btn.textContent;
        btn.disabled = true;
        btn.textContent = "扫描中…";
        try {
          const r = await extCleaner.scan();
          updateExtCleanerUi();
          if (!r.ok) {
            setStatus(r.message || "扫描 disabledExtensions 失败", "err");
          } else if (r.removableCount > 0) {
            setStatus(`发现 ${r.removableCount} 条已卸载/无效 disabledExtensions 残留，可点击「一键清理残留」清理`, "done");
          } else {
            setStatus(`disabledExtensions 很干净（有效已关闭扩展 ${r.kept.length} 条，0 条残留）`, "done");
          }
        } finally {
          btn.disabled = false;
          if (btn.isConnected) btn.textContent = old;
        }
      });
      root.querySelector(".lt-extclean-clean-btn")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        const old = btn.textContent;
        btn.disabled = true;
        btn.textContent = "清理中…";
        try {
          const r = await extCleaner.clean({ source: "manual" });
          updateExtCleanerUi();
          setStatus(r.message, r.ok ? "done" : "err");
        } finally {
          btn.disabled = false;
          if (btn.isConnected) btn.textContent = old;
        }
      });
    }

    if (charPreflight) {
      root.querySelector(".lt-charpf-auto-chk")?.addEventListener("change", (e) => {
        charPreflight.setPref("autoWarnOnSwitch", e.target.checked);
        updateCharPreflightUi();
      });
      root.querySelector(".lt-charpf-scan-btn")?.addEventListener("click", async () => {
        let rep;
        try {
          rep = await charPreflight.scanCurrentCharacterAsync({ showPopup: true, respectDismissed: false });
        } catch (error) {
          setStatus(`角色卡体检未完成，${error.message}`, "err");
          return;
        }
        if (!rep || state.cleaned) return;
        updateCharPreflightUi();
        if (!rep.hasCharacter) {
          setStatus("当前未进入具体角色聊天，请先打开一张角色卡再点体检", "err");
        } else if (rep.items.length === 0) {
          setStatus(`角色「${rep.charName}」配套正则与脚本未发现重型或黑盒风险`, "done");
        } else {
          setStatus(`角色「${rep.charName}」有 ${rep.items.length} 项静态线索，体检未熔断正则`, "done");
        }
      });
    }

    root.querySelector(".lt-shield-bar")?.addEventListener("change", (e) => {
      const chk = e.target.closest?.(".lt-shield-show-core");
      if (chk) {
        state.shieldShowProtectedCore = Boolean(chk.checked);
        renderPanelData();
      }
    });

    root.querySelector(".lt-shield-bar")?.addEventListener("click", async (e) => {
      if (e.target.closest(".lt-shield-scan-live")) {
        if (!state.blackholeReport) {
          try { state.blackholeReport = await blackholeRadar.scanBlackholes({ recentRecords: state.records }); } catch (_) {}
        }
        const res = scanLiveChatChangedListeners();
        setStatus(
          `已扫描当前切聊监听：第三方/助手脚本 ${res.thirdPartyCount} 个（风险线索 ${res.flaggedCount} 个）· 已保护酒馆核心/内置/桥接 ${res.protectedCount} 个`,
          "done"
        );
        renderPanelData();
        return;
      }
      const copyShieldBtn = e.target.closest(".lt-shield-copy-btn");
      if (copyShieldBtn) {
        if (!state.blackholeReport) {
          try { state.blackholeReport = await blackholeRadar.scanBlackholes({ recentRecords: state.records }); } catch (_) {}
        }
        if (!state.shieldLiveScan) {
          scanLiveChatChangedListeners();
          renderPanelData();
        }
        const md = buildShieldLiveScanMarkdown();
        copyTextSafe(md).then(() => {
          const old = copyShieldBtn.textContent;
          copyShieldBtn.textContent = "已复制 ✔";
          setStatus("已复制性能炸弹与切聊监听诊断报告（Markdown）", "done");
          WIN.setTimeout(() => { if (copyShieldBtn.isConnected) copyShieldBtn.textContent = old; }, 1400);
        });
        return;
      }
      if (e.target.closest(".lt-shield-clear-all")) {
        state.shieldRules = [];
        saveShieldRules();
        removeAllListenerShieldHooks();
        if (state.shieldLiveScan) scanLiveChatChangedListeners();
        setStatus("已恢复全部单点静默的切聊监听", "done");
        renderPanelData();
        return;
      }
      const toggleBtn = e.target.closest(".lt-shield-toggle-btn");
      if (toggleBtn) {
        const res = toggleListenerShieldRule({
          id: toggleBtn.getAttribute("data-shield-id") || "",
          owner: toggleBtn.getAttribute("data-owner") || "",
          fnName: toggleBtn.getAttribute("data-fn") || "",
          sourcePath: toggleBtn.getAttribute("data-src") || "",
          snippet: toggleBtn.getAttribute("data-snip") || "",
        });
        if (res.rejected) {
          setStatus(`单点静默未启用：${res.reason || "身份校验未通过"}`, "err");
        } else {
          setStatus(
            res.active
              ? "已单点静默该条切聊监听（仅跳过指定切聊回调；同包其他子脚本与新消息照常运行，随时可恢复）"
              : "已恢复该条切聊监听为原生行为",
            "done"
          );
        }
        if (state.shieldLiveScan) scanLiveChatChangedListeners();
        renderPanelData();
        return;
      }
      const oneBtn = e.target.closest(".lt-shield-unmute-one");
      if (oneBtn) {
        const id = oneBtn.getAttribute("data-shield-id") || "";
        toggleListenerShieldRule({ id });
        if (state.shieldLiveScan) scanLiveChatChangedListeners();
        setStatus("已恢复该条切聊监听", "done");
        renderPanelData();
      }
    });

        root.querySelector(".lt-list")?.addEventListener("click", (e) => {
      const shieldBtn = e.target.closest(".lt-shield-toggle-btn");
      if (shieldBtn) {
        const res = toggleListenerShieldRule({
          id: shieldBtn.getAttribute("data-shield-id") || "",
          owner: shieldBtn.getAttribute("data-owner") || "",
          fnName: shieldBtn.getAttribute("data-fn") || "",
          sourcePath: shieldBtn.getAttribute("data-src") || "",
          snippet: shieldBtn.getAttribute("data-snip") || "",
        });
        if (res.rejected) {
          setStatus(`单点静默未启用：${res.reason || "身份校验未通过"}`, "err");
        } else {
          setStatus(
            res.active
              ? "已单点静默该条切聊监听（仅跳过指定切聊回调，可能影响其原本切聊功能；同包其他子脚本与新消息照常运行，随时可恢复）"
              : "已恢复该条切聊监听为原生行为",
            "done"
          );
        }
        renderPanelData();
        return;
      }

      const traceBtn = e.target.closest(".lt-card-trace-btn");
      if (traceBtn) {
        const id = traceBtn.getAttribute("data-id");
        const rec = state.records.find((r) => r.id === id);
        if (!rec) return;
        const res = downloadChromeTraceJson(rec);
        if (res.ok) {
          const old = traceBtn.textContent;
          traceBtn.textContent = "已导出 ✔";
          WIN.setTimeout(() => {
            if (traceBtn.isConnected) traceBtn.textContent = old;
          }, 1400);
        } else {
          setStatus("导出 Trace JSON 失败，请检查浏览器下载权限", "err");
        }
        return;
      }

      const copyBtn = e.target.closest(".lt-card-copy-md");
      if (copyBtn) {
        const id = copyBtn.getAttribute("data-id");
        const rec = state.records.find((r) => r.id === id);
        if (!rec) return;
        const singleReport = buildSingleRecordReport(rec);
        copyTextSafe(singleReport).then(
          () => {
            const old = copyBtn.textContent;
            copyBtn.textContent = "已复制 ✔";
            WIN.setTimeout(() => {
              if (copyBtn.isConnected) copyBtn.textContent = old;
            }, 1400);
          },
          () => {
            setStatus("单条报告复制失败，可在控制台查看 window.__stPerfRecords", "err");
          }
        );
        return;
      }

      const delBtn = e.target.closest(".lt-del-btn");
      if (delBtn) {
        const id = delBtn.getAttribute("data-id");
        const idx = state.records.findIndex((r) => r.id === id);
        if (idx !== -1) {
          state.records.splice(idx, 1);
          // 删除后重排 #1 #2 序号保持连续
          state.records.forEach((r, i) => {
            r.index = i + 1;
          });
          renderPanelData();
        }
      }
    });

    bindSideStoryCard(root,{getState:sideStoryState,setEnabled:setSideStoryEnabled,open:openSideStory});
    bindOrbDockCard(root,{snapshot:orbDockState,setEnabled:setOrbDockEnabled,open:openOrbDock});

    root.querySelector(".lt-clear")?.addEventListener("click", () => {
      state.records.length = 0;
      state.batchCapturedCount = 0;
      renderPanelData();
      setStatus(
        state.running ? "已清空 · 等待点进目标聊天 (#1)" : "记录已清空",
        state.running ? "waiting" : "idle"
      );
    });

    root.querySelector(".lt-copy")?.addEventListener("click", (e) => {
      const btn = e.currentTarget;
      if (state.records.length === 0) {
        setStatus("当前没有可复制的测速记录", "err");
        return;
      }
      const report = buildMarkdownReport();
      copyTextSafe(report).then(
        () => {
          btn.dataset.flashing = "1";
          btn.textContent = `已复制全部 (${state.records.length}) ✔`;
          WIN.setTimeout(() => {
            delete btn.dataset.flashing;
            if (btn.isConnected) {
              btn.textContent =
                state.records.length > 0
                  ? `复制报告 (${state.records.length})`
                  : "复制全部报告";
            }
          }, 1400);
        },
        () => {
          setStatus("复制失败，可在控制台查看 window.__stPerfRecords", "err");
        }
      );
    });

    return panel;
  }

  function openPanel() {
    if (state.cleaned) return;
    const panel = ensurePanel();
    setMinimized(false);
    mobileGuard.refreshProfile(true);
    mobileGuard.render();

    state.panelAbort?.abort();
    state.panelAbort = new WIN.AbortController();
    const opts = { signal: state.panelAbort.signal };
    const onResize = () => {
      if (!state.minimized) {
        layoutPanel(panel);
      }
    };
    WIN.addEventListener("resize", onResize, opts);
    WIN.visualViewport?.addEventListener("resize", onResize, opts);
  }

  function closePanel() {
    resetRoll?.();
    resetTagCleaner?.();
    resetReasoningCleaner?.();
    state.panelAbort?.abort();
    state.panelAbort = null;

    const panel = DOC.getElementById(PANEL_ID);
    if (panel) panel.style.setProperty("display", "none", "important");

    const pill = DOC.getElementById(MIN_PILL_ID);
    if (pill) pill.style.setProperty("display", "none", "important");

    state.minimized = false;
  }

  function togglePanel() {
    const panel = DOC.getElementById(PANEL_ID);
    if (panel && panel.style.display !== "none") {
      closePanel();
    } else {
      openPanel();
    }
  }

  const chatJump = createChatJump({
    win:WIN,context:getSTContext,loadHost:loadJumpHost ?? (()=>import("../../../../../script.js")),
    external:()=>getExternalSurfaceInfo().active,
    virtual:()=>vEngine.active,prepare:prepareJump,
    paging:()=>hiddenFloors?.enabled() || renderBudget.enabled("smartPage")
  });

  function cleanup() {
    if (state.cleaned) return;
    state.cleaned = true;
    chatJump.unbind();
    tleLab?.destroy();
    envBenchmark?.destroy();
    idleHeatProbe?.destroy();
    labNode = null;
    state.running = false;
    state.avatarCacheEnabled = false;
    state.wiCacheEnabled = false;
    invalidateWorldInfoCache();
    stopListeners();
    stopVirtualizer();
    state.presetBoostEnabled = false;
    presetEngine.stop();
    clearTokenizerCache();
    renderBudget.destroy();
    regexLite.destroy();
    resetRoll?.();
    resetTagCleaner?.();
    resetReasoningCleaner?.();
    mobileGuard.destroy();
    uninstallBlackBoxHooks();
    removeAllListenerShieldHooks();
    removeEventRegTracker();
    uninstallFetchDispatcher();
    closePanel();
    DOC.getElementById(PANEL_ID)?.remove();
    DOC.getElementById(MIN_PILL_ID)?.remove();
    DOC.getElementById(STYLE_ID)?.remove();
    log(`已卸载 Freesia Turbo ${VERSION}`);
  }

  function boot() {
    chatJump.bind();
    try { if (WIN.sessionStorage.getItem("freesia.tle.next.v1")) loadTleLab(); } catch {}
    ensureStyle();
    syncFetchDispatcher();
    if (!installEventRegTracker("boot")) {
      WIN.setTimeout(() => {
        if (!state.cleaned) installEventRegTracker("boot");
      }, 1500);
    }
    if (state.shieldRules.length > 0) {
      ensureListenerShieldGuard();
      WIN.setTimeout(() => {
        if (!state.cleaned && state.shieldRules.length > 0) ensureListenerShieldGuard();
      }, 2000);
    }
    renderBudget.boot();
    regexLite.boot();
    mobileGuard.boot();
    checkPreviousCrashOnBoot();
    if (state.blackboxEnabled) {
      if (!installBlackBoxHooks()) {
        WIN.setTimeout(() => {
          if (!state.cleaned && state.blackboxEnabled) installBlackBoxHooks();
        }, 1500);
      }
    }
    if (state.vListEnabled) {
      WIN.setTimeout(() => {
        if (!state.cleaned && state.vListEnabled) {
          startVirtualizer();
        }
      }, 300);
    }
    if (state.presetBoostEnabled) {
      WIN.setTimeout(() => {
        if (!state.cleaned && state.presetBoostEnabled) {
          presetEngine.start();
        }
      }, 350);
    }
    if (regexShield) {
      regexShield.onChange(() => {
        updateRegexShieldUi();
        renderBlackholeRadarUi();
        updateTabBadges();
        updateMinPill();
        try { onStateChange?.(); } catch (_) {}
      });
    }
    if (libraryBoost) {
      libraryBoost.onChange(() => {
        updateLibraryBoostUi();
        updateTabBadges();
        updateMinPill();
        try { onStateChange?.(); } catch (_) {}
      });
    }
    if (uiBoost) {
      uiBoost.onChange(() => {
        syncFetchDispatcher();
        updateUiBoostUi();
        updateTabBadges();
        updateMinPill();
        try { onStateChange?.(); } catch (_) {}
      });
    }
    if (editorPerf) {
      editorPerf.onChange(() => {
        updateEditorPerfUi();
        updateTabBadges();
        updateMinPill();
        try { onStateChange?.(); } catch (_) {}
      });
    }
    if (frontendBoosts) {
      frontendBoosts.onChange(() => {
        syncFetchDispatcher();
        updateFrontendBoostsUi();
        updateTabBadges();
        updateMinPill();
        try { onStateChange?.(); } catch (_) {}
      });
    }
    envBenchmark.onProgress(() => {
      renderEnvBenchmarkUi();
      updateMinPill();
    });
    idleHeatProbe.onProgress((p) => {
      idleHeatLiveProgress = p;
      renderIdleHeatProbeUi();
      updateMinPill();
    });
    if (chatMediaGuard) {
      chatMediaGuard.onChange(() => {
        updateChatMediaGuardUi();
        updateTabBadges();
        updateMinPill();
        try { onStateChange?.(); } catch (_) {}
      });
    }

    if (extCleaner) {
      extCleaner.subscribe(() => {
        updateExtCleanerUi();
        try { onStateChange?.(); } catch (_) {}
      });
    }
    if (charPreflight) {
      charPreflight.subscribe(() => {
        updateCharPreflightUi();
        try { onStateChange?.(); } catch (_) {}
      });
    }
    log(`Freesia Turbo 核心引擎 v${VERSION} 已就绪`);
  }

  return {
    version: VERSION,
    boot,
    cleanup,
    openPanel,
    closePanel,
    togglePanel,
    setActiveTab,
    setAvatarCacheEnabled,
    setWiCacheEnabled,
    setVListEnabled,
    setPresetBoostEnabled,
    setBlackBoxEnabled,
    _lifecycleTestApi: {
      installEventRegTracker,
      removeEventRegTracker,
      getRegTrackerStatus,
      installBlackBoxHooks,
      uninstallBlackBoxHooks,
      beginBlackBoxStreamSession,
      stopBlackBoxStreamSession,
      checkPreviousCrashOnBoot,
      getBlackBoxState,
      setBlackBoxEnabled,
      setDeepAttribution: (v) => { forensic.deep = Boolean(v); saveJsonPref(FORENSIC_PREF, { enabled: forensic.deep }); },
      getDeepAttributionState: () => ({
        deep: Boolean(forensic.deep),
        deepHooksInstalled: Boolean(forensic.deepHooksInstalled),
        activeDeepHookCount: forensic.hooks.length,
        unrestoredDeepHookRecords: forensic.unrestoredHooks.slice(),
        deepRestoreReport: { ...forensic.deepRestoreReport },
        profilerRestoreReport: { ...state.profilerRestoreReport },
        analyzersCleanupReport: analyzers.getCleanupReport(),
        analyzersUnrestoredHookRecords: analyzers.getUnrestoredHookRecords(),
        analyzersSessionStats: analyzers.getSessionStatsSnapshot(),
        analyzersActiveHookCount: analyzers.getActiveHookCount(),
        fetchHookActive: Boolean(state.fetchHookActive),
        fetchRestoreSkipped: Boolean(state.fetchRestoreSkipped),
      }),
      startListeners,
      stopListeners,
      beginEvidence,
      discardEvidence,
      identifyListenerFunction,
      computeListenerShieldFingerprint,
      analyzePerformanceBombs,
      scanLiveChatChangedListeners,
      applyListenerShieldRules,
      toggleListenerShieldRule,
      ensureListenerShieldGuard,
      removeListenerShieldGuardOnly,
      restoreShieldHooksByRuleId,
      removeAllListenerShieldHooks,
      getShieldState: () => ({
        rules: state.shieldRules.slice(),
        statuses: { ...state.shieldRuleStatuses },
        activeHookCount: state.shieldActiveHooks.length,
        guardActive: Boolean(state.shieldGuardSub && state.shieldGuardToken?.alive),
        retiredGuardsCount: state.shieldRetiredGuards.length,
        lastRestoreReport: { ...state.shieldLastRestoreReport },
      }),
      flushBlackBoxPulse,
      analyzeCrashAutopsy,
      buildCrashAutopsyMarkdown,
      setWiCacheEnabled,
      clearWiCacheEntries,
      invalidateWorldInfoCache,
      pruneWorldInfoCache,
      utf8ByteLength,
      getPresetBoostState: () => ({ sortable: sortableHandleOpt.status(), currentSwitch: presetEngine.currentSwitch ? { ...presetEngine.currentSwitch } : null, lastSwitch: presetEngine.lastSwitch }),
      readPresetGroundTruth,
      notePresetTokenForTest: hit => presetEngine.noteTokRequest(hit),
      buildPresetDiagMarkdown,
      getWiCacheState: () => ({
        enabled: Boolean(state.wiCacheEnabled),
        gen: state.wiCacheGen,
        size: state.wiCacheMap.size,
        totalBytes: state.wiCacheTotalBytes,
        inFlightSize: state.wiInFlightMap.size,
        hitCount: state.wiHitCount,
        keys: Array.from(state.wiCacheMap.keys()),
        entries: Array.from(state.wiCacheMap.entries()).map(([k, v]) => ({
          key: k,
          name: v.name,
          byteLength: v.byteLength,
          text: v.text,
          expiresAt: v.expiresAt,
        })),
      }),
      scanBlackholes: (opts) => blackholeRadar.scanBlackholes(opts),
      buildBlackholeMarkdown,
      buildButlerMarkdown,
      analyzeScriptsWithButler: (opts) => scriptButler.analyze(opts),
      buildShieldLiveScanMarkdown,
      startIdleHeatProbe: (opts) => {
        try { chatMediaGuard?.rescan?.(); } catch {}
        return idleHeatProbe.start(opts);
      },
      stopIdleHeatProbe: () => idleHeatProbe.stop(),
      getIdleHeatState: () => idleHeatProbe.getState(),
      formatIdleHeatMarkdown: (rep) => formatIdleHeatMarkdown(rep, { version: VERSION }),
      getRegexTrippedAlerts: () => blackholeRadar.getRegexTrippedAlerts(),
      setBlackholeReportForTest: (rep) => { state.blackholeReport = rep; state.blackholeRadarVisible = Boolean(rep); },
      getRecoveredCrash: () => state.recoveredCrash,
      getChatReloads: () => reloadTrace.records().slice(),
      getLastGenHealth: () => state.lastGenHealth,
      getShieldRules: () => state.shieldRules.slice(),
    },
    tune: mobileGuard.tune, tuneStatus: mobileGuard.tuneStatus,
    bindProfile: mobileGuard.bindProfile,
    refreshProfile: mobileGuard.refreshProfile,
    refreshExperiments() { mobileGuard.render(); updateTabBadges(); },
    refreshNativeCssControl() {
      updateChatMediaGuardUi();
      updateTabBadges();
      updateMinPill();
    },
    refreshOrbDockControl(){syncOrbDockCard(DOC.getElementById(PANEL_ID)?.__tiRoot,orbDockState?.());},
    refreshSideStoryControl(countChanged=false) {
      syncSideStoryCard(DOC.getElementById(PANEL_ID)?.__tiRoot,sideStoryState?.());
      if(countChanged){updateTabBadges();updateMinPill();}
    },
    bindChatJump:chatJump.bind,
    getSummaryState, getEnabledBoostSummary, virtualizerStatus, setVListAllowTtOverride,
    setRegexLiteEnabled: regexLite.setEnabled, restoreRegexLite: regexLite.boot, restoreRenderBudget: renderBudget.boot,
  };
}

