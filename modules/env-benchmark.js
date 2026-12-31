/*! Freesia Turbo · Copyright (c) 2026 小松鼠 & Gemini · All Rights Reserved · FT-A6F5BE9FB2F758 */
// Freesia Turbo · modules/env-benchmark.js
// 运行环境流畅度跑分（0~100 分 · 五维分项 + 角色卡 / 外层 UI 主题 / 脚本正则三桶归因）：
//   1. 静态底座与三桶特效审计（严格过滤 none / blur(0) / neutral 声明，主动关闭绝不算黑洞）
//   2. 静置底噪基线（复用 idleHeatProbe 5s 采样）
//   3. 手滑滚动流畅压测（8s 真人滑动 + rAF + LongTask / LoAF + DOM/iframe 重建监测）
//   4. 切聊开关回合响应测试（可选 · 支持关→开 / 开→关双向回合，悬浮胶囊可跳过）
//   5. 面板切换响应测试（可选 · 打开 User 人设管理 → 切换到角色卡管理面板，悬浮胶囊可跳过）

import { scanCompositorBuckets, summarizeAdaptiveFrames } from "./idle-heat-probe.js";
import { inspectRegexEntriesList, extractCharacterTavernHelperScripts } from "./character-card-preflight.js";
import { renderSettings } from "./tt-profile.js";

export const ENV_BENCH_STORAGE_KEY = "freesia-turbo-01-env-benchmark-last";

export function hasActiveChatContext(ctx) {
  if (!ctx) return false;
  const cid = tryCall(() => ctx.getCurrentChatId?.(), null) ?? ctx.chatId;
  if (cid !== undefined && cid !== null && String(cid).trim() !== "") return true;
  // On Welcome Screen after closing a chat, characterId may still be "" or hold a stale index while chat is empty.
  return Array.isArray(ctx.chat) && ctx.chat.length > 0;
}

function tryCall(fn, fallback = null) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function safeNow(win) {
  const n = tryCall(() => win?.performance?.now?.(), null);
  return typeof n === "number" && Number.isFinite(n) ? n : Date.now();
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function extractScriptHostLabel(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  try {
    const u = new URL(s, "http://localhost");
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length >= 2) return parts.slice(-2).join("/");
    return parts[0] || u.hostname || s.slice(0, 60);
  } catch {
    return s.slice(0, 60);
  }
}

function createPerfMonitors(win) {
  let ltObs = null;
  let loafObs = null;
  const longTasks = { count: 0, tbtMs: 0, maxDurationMs: 0, supported: false };
  const loafScripts = new Map();
  let loafSupported = false;

  if (typeof win?.PerformanceObserver === "function") {
    const supportedTypes = tryCall(() => win.PerformanceObserver.supportedEntryTypes || [], []);
    if (!supportedTypes.length || supportedTypes.includes("longtask")) {
      try {
        ltObs = new win.PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            const d = Number(e?.duration) || 0;
            if (d <= 0) continue;
            longTasks.count++;
            longTasks.tbtMs += Math.max(0, d - 50);
            if (d > longTasks.maxDurationMs) longTasks.maxDurationMs = d;
          }
        });
        ltObs.observe({ entryTypes: ["longtask"] });
        longTasks.supported = true;
      } catch {
        tryCall(() => ltObs?.disconnect?.());
        ltObs = null;
      }
    }
    if (supportedTypes.includes("long-animation-frame")) {
      try {
        loafObs = new win.PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            const scripts = Array.isArray(e?.scripts) ? e.scripts : [];
            for (const sc of scripts) {
              const dur = Number(sc?.duration) || 0;
              if (dur < 8) continue;
              const src = extractScriptHostLabel(sc?.sourceURL) || String(sc?.invoker || "").slice(0, 48) || "(匿名脚本)";
              const prev = loafScripts.get(src) || { name: src, count: 0, totalMs: 0, maxMs: 0 };
              prev.count++;
              prev.totalMs += dur;
              if (dur > prev.maxMs) prev.maxMs = dur;
              loafScripts.set(src, prev);
            }
          }
        });
        loafObs.observe({ entryTypes: ["long-animation-frame"] });
        loafSupported = true;
      } catch {
        tryCall(() => loafObs?.disconnect?.());
        loafObs = null;
      }
    }
  }

  return {
    snapshot() {
      const topScripts = Array.from(loafScripts.values())
        .sort((a, b) => b.totalMs - a.totalMs)
        .slice(0, 5)
        .map((s) => ({ ...s, totalMs: Math.round(s.totalMs), maxMs: Math.round(s.maxMs) }));
      return {
        longTasks: { ...longTasks, tbtMs: Math.round(longTasks.tbtMs), maxDurationMs: Math.round(longTasks.maxDurationMs) },
        loafSupported,
        loafScripts: topScripts,
      };
    },
    disconnect() {
      tryCall(() => ltObs?.disconnect?.());
      tryCall(() => loafObs?.disconnect?.());
      ltObs = null;
      loafObs = null;
    },
  };
}

export function collectStaticEnvironmentAudit(win, ctx, { guardPrefs = null, turboSummary = null, turboVList = null } = {}) {
  const doc = win?.document || null;
  const buckets = scanCompositorBuckets(win, doc);
  const stSettings = renderSettings(win, ctx);

  let redosCount = 0;
  let heavyRegexCount = 0;
  let totalEnabledRegex = 0;
  const checkRegexList = (arr, scope) => {
    if (!Array.isArray(arr)) return;
    const enabled = arr.filter((r) => r && !r.disabled && !r.promptOnly);
    totalEnabledRegex += enabled.length;
    const risks = inspectRegexEntriesList(enabled, scope);
    for (const r of risks) {
      if (r.redos) redosCount++;
      if (r.riskLevel === "high" || r.riskLevel === "medium") heavyRegexCount++;
    }
  };
  try {
    checkRegexList(ctx?.extensionSettings?.regex, "全局/预设正则");
  } catch {}
  const chid = ctx?.characterId;
  const charObj = chid !== undefined && chid !== null ? ctx?.characters?.[chid] : null;
  const charName = String(charObj?.name || ctx?.name2 || "");
  if (charObj) {
    checkRegexList(charObj?.data?.extensions?.regex_scripts || charObj?.extensions?.regex_scripts, "角色卡正则");
  }
  const scripts = charObj ? extractCharacterTavernHelperScripts(charObj).filter((s) => s && s.enabled !== false) : [];
  const disabledExtList = tryCall(() => ctx?.extensionSettings?.disabled_extensions, null);
  const disabledExtCount = Array.isArray(disabledExtList) ? disabledExtList.length : 0;

  return {
    charName: charName || "未进具体角色",
    hasCharacter: Boolean(charObj || charName),
    floorCount: Array.isArray(ctx?.chat) ? ctx.chat.length : 0,
    ttHost: Boolean(win?.__TAURITAVERN__ || win?.__TAURITAVERN_HOST__),
    renderSettings: stSettings,
    guardPrefs: guardPrefs ? { ...guardPrefs } : null,
    turboSummary: turboSummary || null,
    turboVList: turboVList ? { ...turboVList } : null,
    buckets,
    regexStats: {
      enabledTotal: totalEnabledRegex,
      redosCount,
      heavyRegexCount,
    },
    charScriptCount: scripts.length,
    disabledExtCount,
  };
}

export function computeEnvBenchmarkScore({ staticAudit, idleReport, scrollResult, switchResult, panelResult } = {}) {
  let idleScore = null;
  let idleStatus = "skipped";
  if (idleReport) {
    idleStatus = "ok";
    let pts = 25;
    const infAnims = (idleReport.animations?.peakCssInfinite || 0) + (idleReport.animations?.peakWaapiInfinite || 0);
    if (infAnims >= 3) pts -= 10;
    else if (infAnims >= 1) pts -= 6;

    const durSec = Math.max(1, (idleReport.durationMs || 5000) / 1000);
    const cardDom = (idleReport.domMutations?.chatRecords || 0) + (idleReport.domMutations?.frameRecords || 0);
    const cardDomRate = cardDom / durSec;
    if (cardDomRate >= 4) pts -= 9;
    else if (cardDomRate >= 1.5) pts -= 5;
    else if (cardDom >= 5) pts -= 2;

    if ((idleReport.framesGrowth?.maxDeltaPx || 0) >= 80) pts -= 7;
    if ((idleReport.media?.peakPlayingAudio || 0) + (idleReport.media?.peakPlayingVideo || 0) > 0) pts -= 6;

    const lt = idleReport.longTasks?.count || 0;
    if (lt >= 3) pts -= 7;
    else if (lt >= 1) pts -= 3;

    const tf = idleReport.frames?.totalFrames || 0;
    const sfRatio = tf > 0 ? (idleReport.frames?.slowFrames || 0) / tf : 0;
    if (sfRatio >= 0.05) pts -= 2;

    const idleNominalHz = idleReport.frames?.nominalHz || 60;
    const fps = idleReport.frames?.avgFps ?? idleNominalHz;
    const fpsRatio = idleNominalHz > 0 ? fps / idleNominalHz : 1;
    if (fpsRatio < 0.75) pts -= 4;
    else if (fpsRatio < 0.91) pts -= 2;

    idleScore = clamp(Math.round(pts), 0, 25);
  }

  let scrollScore = null;
  let scrollStatus = scrollResult?.status || "skipped";
  if (scrollStatus === "ok") {
    let pts = 30;
    const scrollNominalHz = scrollResult.nominalHz || idleReport?.frames?.nominalHz || 60;
    const fps = scrollResult.avgFps ?? scrollNominalHz;
    const fpsRatio = scrollNominalHz > 0 ? fps / scrollNominalHz : 1;
    if (fpsRatio < 0.58) pts -= 12;
    else if (fpsRatio < 0.75) pts -= 8;
    else if (fpsRatio < 0.90) pts -= 4;

    const tf = Math.max(1, scrollResult.totalFrames || 1);
    const jankRatio = (scrollResult.jankFrames || 0) / tf;
    if (jankRatio >= 0.05) pts -= 10;
    else if (jankRatio >= 0.02) pts -= 6;
    else if (jankRatio >= 0.008) pts -= 3;

    const freezes = scrollResult.freezeFrames || 0;
    if (freezes >= 3) pts -= 8;
    else if (freezes >= 1) pts -= 4;

    const scrollBudget = scrollResult.budgetMs || idleReport?.frames?.budgetMs || 16.67;
    const maxGap = scrollResult.maxGapMs || 0;
    if (maxGap >= Math.max(250, Math.round(scrollBudget * 10))) pts -= 5;
    else if (maxGap >= Math.max(120, Math.round(scrollBudget * 5))) pts -= 2;

    const lt = scrollResult.longTasks?.count || 0;
    if (lt >= 3) pts -= 6;
    else if (lt >= 1) pts -= 3;

    scrollScore = clamp(Math.round(pts), 0, 30);
  }

  let switchScore = null;
  let switchStatus = switchResult?.status || "skipped";
  const switchEffectiveFloors = Math.max(
    0,
    Number(switchResult?.targetFloors) || 0,
    Number(staticAudit?.floorCount) || 0
  );
  if (switchStatus === "ok") {
    const ms = Number(switchResult.durationMs) || 0;
    const isRoundtrip = switchResult.kind === "roundtrip";
    let pts = 25;
    if (switchResult.kind === "panel") {
      if (ms > 1600) pts = 4;
      else if (ms > 900) pts = 9;
      else if (ms > 500) pts = 14;
      else if (ms > 220) pts = 20;
      if ((switchResult.maxGapMs || 0) >= 250 || (switchResult.longTasks?.count || 0) >= 2) pts -= 4;
    } else if (switchEffectiveFloors >= 1500) {
      if (ms > (isRoundtrip ? 9600 : 6800)) pts = 6;
      else if (ms > (isRoundtrip ? 6800 : 4800)) pts = 12;
      else if (ms > (isRoundtrip ? 4500 : 3200)) pts = 17;
      else if (ms > (isRoundtrip ? 2800 : 2000)) pts = 22;
      if (
        (switchResult.maxGapMs || 0) >= Math.max(isRoundtrip ? 2000 : 1800, ms * 0.9) ||
        (switchResult.longTasks?.count || 0) >= (isRoundtrip ? 4 : 3)
      ) {
        pts -= 2;
      }
    } else if (switchEffectiveFloors >= 600) {
      if (ms > (isRoundtrip ? 7400 : 5200)) pts = 6;
      else if (ms > (isRoundtrip ? 5100 : 3600)) pts = 12;
      else if (ms > (isRoundtrip ? 3400 : 2400)) pts = 17;
      else if (ms > (isRoundtrip ? 2000 : 1400)) pts = 22;
      if (
        (switchResult.maxGapMs || 0) >= Math.max(isRoundtrip ? 1600 : 1400, ms * 0.9) ||
        (switchResult.longTasks?.count || 0) >= (isRoundtrip ? 4 : 3)
      ) {
        pts -= 2;
      }
    } else if (switchEffectiveFloors >= 150) {
      if (ms > (isRoundtrip ? 5200 : 3800)) pts = 6;
      else if (ms > (isRoundtrip ? 3500 : 2500)) pts = 11;
      else if (ms > (isRoundtrip ? 2300 : 1600)) pts = 17;
      else if (ms > (isRoundtrip ? 1300 : 900)) pts = 21;
      if (
        (switchResult.maxGapMs || 0) >= (isRoundtrip ? 900 : 600) ||
        (switchResult.longTasks?.count || 0) >= (isRoundtrip ? 3 : 2)
      ) {
        pts -= 3;
      }
    } else {
      if (ms > (isRoundtrip ? 3500 : 2500)) pts = 6;
      else if (ms > (isRoundtrip ? 2200 : 1500)) pts = 11;
      else if (ms > (isRoundtrip ? 1400 : 900)) pts = 16;
      else if (ms > (isRoundtrip ? 750 : 450)) pts = 21;
      if (
        (switchResult.maxGapMs || 0) >= (isRoundtrip ? 350 : 250) ||
        (switchResult.longTasks?.count || 0) >= (isRoundtrip ? 3 : 2)
      ) {
        pts -= 4;
      }
    }
    switchScore = clamp(Math.round(pts), 0, 25);
  }

  let panelScore = null;
  let panelStatus = panelResult?.status || (panelResult === undefined || panelResult === null ? "omitted" : "skipped");
  if (panelStatus === "ok") {
    const ms = Number(panelResult.durationMs) || 0;
    const hasProfileHop = Number.isFinite(panelResult.charProfileMs);
    let pts = 20;
    if (ms > (hasProfileHop ? 4000 : 3200)) pts = 4;
    else if (ms > (hasProfileHop ? 2500 : 1900)) pts = 8;
    else if (ms > (hasProfileHop ? 1500 : 1100)) pts = 13;
    else if (ms > (hasProfileHop ? 800 : 550)) pts = 17;
    if ((panelResult.maxGapMs || 0) >= 350 || (panelResult.longTasks?.count || 0) >= 2) pts -= 2;
    panelScore = clamp(Math.round(pts), 0, 20);
  }

  let burdenScore = 20;
  const card = staticAudit?.buckets?.card || { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0 };
  const theme = staticAudit?.buckets?.theme || { backdropCount: 0, backdropViewportRatio: 0, heavyShadowCount: 0, filterBlurCount: 0 };
  if (card.backdropViewportRatio >= 0.4 || card.backdropCount >= 4) burdenScore -= 5;
  else if (card.backdropCount >= 1) burdenScore -= 2;
  if (card.heavyShadowCount >= 6) burdenScore -= 2;
  if (card.filterBlurCount >= 3) burdenScore -= 2;

  if (theme.backdropViewportRatio >= 0.4 || theme.backdropCount >= 4) burdenScore -= 5;
  else if (theme.backdropCount >= 1) burdenScore -= 2;
  if (theme.heavyShadowCount >= 6) burdenScore -= 2;
  if (theme.filterBlurCount >= 3) burdenScore -= 2;

  const redosCount = staticAudit?.regexStats?.redosCount || 0;
  if (redosCount >= 4) burdenScore -= 4;
  else if (redosCount >= 1) burdenScore -= 2;

  const rs = staticAudit?.renderSettings;
  if (rs?.helper !== false && rs?.streaming === true) burdenScore -= 3;
  if (rs?.managed === false && (rs?.load === 0 || (Number(rs?.load) || 0) > 50)) burdenScore -= 2;
  burdenScore = clamp(Math.round(burdenScore), 0, 20);

  const dims = [
    { key: "idle", label: "静置纯净度", max: 25, score: idleScore, status: idleStatus },
    { key: "scroll", label: "滚动跟手度", max: 30, score: scrollScore, status: scrollStatus },
    { key: "switch", label: "切聊开关回合", max: 25, score: switchScore, status: switchStatus },
    ...(panelStatus !== "omitted"
      ? [{ key: "panel", label: "面板切换响应", max: 20, score: panelScore, status: panelStatus }]
      : []),
    { key: "burden", label: "负载与特效轻量度", max: 20, score: burdenScore, status: "ok" },
  ];

  let earned = 0;
  let availableMax = 0;
  let partial = false;
  for (const d of dims) {
    if (d.status === "ok" && typeof d.score === "number") {
      earned += d.score;
      availableMax += d.max;
    } else {
      partial = true;
    }
  }
  const totalScore = availableMax > 0 ? clamp(Math.round((earned / availableMax) * 100), 0, 100) : 0;

  let grade = "D";
  let gradeLabel = "🔴 D · 重度卡顿/发热风险";
  if (totalScore >= 90) {
    grade = "S";
    gradeLabel = "🟢 S · 丝滑极佳";
  } else if (totalScore >= 75) {
    grade = "A";
    gradeLabel = "🟢 A · 流畅轻快";
  } else if (totalScore >= 60) {
    grade = "B";
    gradeLabel = "🟡 B · 轻度波动/微温";
  } else if (totalScore >= 40) {
    grade = "C";
    gradeLabel = "🟠 C · 明显吃力";
  }

  const attribution = diagnoseThreeBucketAttribution({
    staticAudit,
    idleReport,
    scrollResult,
    switchResult,
    switchScore,
    switchEffectiveFloors,
    panelResult,
    panelScore,
    dims,
  });

  return {
    totalScore,
    grade,
    gradeLabel,
    partial,
    availableMax,
    dimensions: dims,
    attribution,
  };
}

function diagnoseThreeBucketAttribution({
  staticAudit,
  idleReport,
  scrollResult,
  switchResult,
  switchScore,
  switchEffectiveFloors = 0,
  panelResult = null,
  panelScore = null,
}) {
  const cardNotes = [];
  const themeNotes = [];
  const scriptNotes = [];
  const actions = [];

  const card = staticAudit?.buckets?.card;
  const theme = staticAudit?.buckets?.theme;
  const audit = theme?.styleAudit || { activeEffectDecls: 0, disabledOrNeutralDecls: 0, customCssActiveDecls: 0 };

  if (card) {
    if (card.backdropCount > 0 || card.heavyShadowCount > 0 || card.filterBlurCount > 0) {
      cardNotes.push(
        `角色卡可见层仍存在生效特效：毛玻璃 ${card.backdropCount} 处（约 ${Math.round((card.backdropViewportRatio || 0) * 100)}% 视口）、blur/drop-shadow ${card.filterBlurCount} 处、重阴影 ${card.heavyShadowCount} 处。`
      );
      if (!staticAudit?.guardPrefs?.reduceCardEffects) actions.push("开启加速侠「🫥 降级卡片毛玻璃与重阴影」");
    } else {
      cardNotes.push("角色卡视觉特效干净（生效毛玻璃/重阴影/blur 均为 0 处）。");
    }
  }

  if (idleReport) {
    const inf = (idleReport.animations?.peakCssInfinite || 0) + (idleReport.animations?.peakWaapiInfinite || 0);
    if (inf > 0) {
      cardNotes.push(`静置期存在 ${inf} 个无限循环动画在后台空转。`);
      if (!staticAudit?.guardPrefs?.freezeCardAnimations) actions.push("开启加速侠「🧊 冻结无限动画与帧循环」");
    }
    const cardDom = (idleReport.domMutations?.chatRecords || 0) + (idleReport.domMutations?.frameRecords || 0);
    if (cardDom >= 10) {
      cardNotes.push(`静置期角色卡正文/iframe 发生了 ${cardDom} 次 DOM 重绘。`);
    }
  }

  if (theme) {
    if (theme.backdropCount > 0 || theme.heavyShadowCount > 0 || theme.filterBlurCount > 0) {
      const customNote = audit.customCssActiveDecls > 0 ? `（含自定义 CSS ${audit.customCssActiveDecls} 条生效规则）` : "";
      const areas = theme.activeAreas?.length ? ` · 位置：${theme.activeAreas.slice(0, 4).join("、")}` : "";
      themeNotes.push(
        `酒馆外层 UI 主题存在生效 GPU 特效：毛玻璃 ${theme.backdropCount} 处（约 ${Math.round((theme.backdropViewportRatio || 0) * 100)}% 视口）、blur 滤镜 ${theme.filterBlurCount} 处、重阴影 ${theme.heavyShadowCount} 处${customNote}${areas}。`
      );
    } else {
      const ignored = audit.disabledOrNeutralDecls > 0
        ? `（已自动剔除 ${audit.disabledOrNeutralDecls} 条主动关闭的 none / blur(0) 声明，绝不计为黑洞）`
        : "";
      themeNotes.push(`酒馆外层 UI 主题非常轻量（0 处生效毛玻璃/重阴影/blur）${ignored}。`);
    }
  }

  if (scrollResult?.status === "ok") {
    const jank = (scrollResult.jankFrames || 0) + (scrollResult.freezeFrames || 0);
    const hasLoaf = (scrollResult.loafScripts?.length || 0) > 0;
    const ltCount = scrollResult.longTasks?.count || 0;
    const iframeLoads = scrollResult.scrollIframeLoads || 0;
    const scrollDom = scrollResult.scrollDomMutations || 0;
    const isVirtualized = Boolean(staticAudit?.renderSettings?.managed === true || staticAudit?.turboVList?.active === true);
    const vName = staticAudit?.turboVList?.active ? "加速侠 DOM 虚拟化" : "TT 原生虚拟化";
    const domBurst = iframeLoads > 0 || (isVirtualized ? scrollDom >= 160 : scrollDom >= 20);

    const scrollNominalHz = scrollResult.nominalHz || 60;
    const scrollFpsRatio = scrollNominalHz > 0 ? (scrollResult.avgFps ?? scrollNominalHz) / scrollNominalHz : 1;
    const scrollMaxGapWarn = Math.max(100, Math.round((scrollResult.budgetMs || 16.67) * 5));
    if (scrollFpsRatio < 0.90 || jank >= 2 || (scrollResult.maxGapMs || 0) >= scrollMaxGapWarn) {
      if (hasLoaf) {
        scriptNotes.push(
          `滚动掉帧期间捕获到 JS 长动画帧来源：${scrollResult.loafScripts.map((s) => `${s.name}(${s.totalMs}ms)`).join("、")}。`
        );
      } else if (ltCount > 0) {
        scriptNotes.push(`滚动期间出现 ${ltCount} 次 >50ms 主线程长任务（最长 ${scrollResult.longTasks.maxDurationMs}ms），当前环境未提供 LoAF 脚本明细。`);
      }
      if (domBurst) {
        scriptNotes.push(
          `滚动时伴随大量节点挂载/重建（DOM 变动 ${scrollDom} 次 · iframe 挂载 ${iframeLoads} 次），建议减小加载楼层或确认开启 DOM 虚拟化。`
        );
      } else if (isVirtualized && scrollDom >= 20 && iframeLoads === 0) {
        scriptNotes.push(
          `滚动期间 ${vName} 动态换窗挂载 ${scrollDom} 次（iframe 重建 0 次），掉帧波动主要来自换窗排版或单楼绘制。`
        );
      }
      if (!hasLoaf && ltCount === 0 && !domBurst && !(isVirtualized && scrollDom >= 20)) {
        if ((theme?.backdropCount || 0) > 0 || (theme?.heavyShadowCount || 0) > 2) {
          themeNotes.push(
            "实锤特征对照：滚动期间 JS 长任务与 DOM 重建均为 0，掉帧主要来自酒馆外层 UI 主题的毛玻璃/大阴影实时 GPU 合成。"
          );
          actions.push("建议简化当前酒馆 UI 主题或关闭底栏/气泡毛玻璃特效");
        } else if ((card?.backdropCount || 0) > 0 || (card?.heavyShadowCount || 0) > 2) {
          cardNotes.push("滚动期间 JS/DOM 为 0，掉帧主要由角色卡自身的毛玻璃/重阴影合成引起。");
        } else {
          scriptNotes.push("滚动期间 JS 主线程与 DOM 均无异常波动，轻微掉帧来自浏览器常规合成或图片解码。");
        }
      }
    } else {
      scriptNotes.push(`手动滚动表现顺滑（平均 ${scrollResult.avgFps} FPS · 掉帧 ${scrollResult.jankFrames} 次 · 最长间隔 ${Math.round(scrollResult.maxGapMs)}ms）。`);
    }
  } else if (scrollResult?.status === "unmoved") {
    scriptNotes.push("滚动环节未检测到手指滑动操作，已标注为未滑动，未参与滚动评分。");
  }

  if (switchResult?.status === "ok") {
    const isPanel = switchResult.kind === "panel";
    const isRoundtrip = switchResult.kind === "roundtrip";
    const kindName = isPanel ? "开面板" : isRoundtrip ? "开关回合" : "切聊";
    const floors = Number(switchResult.targetFloors) || switchEffectiveFloors || 0;
    const floorTag = !isPanel && floors > 0 ? `（目标 ${floors} 楼）` : "";
    const splitTag =
      isRoundtrip && Number.isFinite(switchResult.closeDurationMs) && Number.isFinite(switchResult.openDurationMs)
        ? `（关 ${Math.round(switchResult.closeDurationMs)}ms + 开 ${Math.round(switchResult.openDurationMs)}ms）`
        : "";
    const slowThreshold = isPanel
      ? 900
      : isRoundtrip
        ? (floors >= 1500 ? 4500 : floors >= 600 ? 3400 : floors >= 150 ? 2300 : 1400)
        : (floors >= 1500 ? 3200 : floors >= 600 ? 2400 : floors >= 150 ? 1600 : 900);
    const isActuallySlow =
      switchResult.durationMs > slowThreshold ||
      (typeof switchScore === "number" && switchScore < 18);
    if (isActuallySlow) {
      const loafStr = switchResult.loafScripts?.length
        ? ` · LoAF 嫌疑：${switchResult.loafScripts.map((s) => `${s.name}(${s.totalMs}ms)`).join("、")}`
        : "";
      scriptNotes.push(
        `${kindName}响应偏慢${floorTag}（耗时 ${Math.round(switchResult.durationMs)}ms${splitTag} · 最高帧间隔 ${Math.round(switchResult.maxGapMs)}ms${loafStr}）。`
      );
      if (!isPanel) actions.push("可用「测回合/测一次」+「黑洞雷达」排查切聊慢监听器");
    } else if (floors >= 600 && !isPanel) {
      scriptNotes.push(
        `${kindName}表现优秀${floorTag}（耗时 ${Math.round(switchResult.durationMs)}ms${splitTag} · 大楼层已控制在流畅区间）。`
      );
    } else {
      scriptNotes.push(`${kindName}响应迅速${floorTag}（${Math.round(switchResult.durationMs)}ms${splitTag}）。`);
    }
  }

  if (panelResult?.status === "ok") {
    const splitTag = Number.isFinite(panelResult.charProfileMs) && Number.isFinite(panelResult.charListMs)
      ? `（开人设 ${Math.round(panelResult.personaOpenMs || 0)}ms + 资料页 ${Math.round(panelResult.charProfileMs)}ms + 角色卡列表 ${Math.round(panelResult.charListMs)}ms）`
      : Number.isFinite(panelResult.personaOpenMs) && Number.isFinite(panelResult.charSwitchMs)
        ? `（开人设 ${Math.round(panelResult.personaOpenMs)}ms + 切角色卡 ${Math.round(panelResult.charSwitchMs)}ms）`
        : "";
    const slowLimit = Number.isFinite(panelResult.charProfileMs) ? 1500 : 1100;
    if (panelResult.durationMs > slowLimit || (typeof panelScore === "number" && panelScore < 13)) {
      const loafStr = panelResult.loafScripts?.length
        ? ` · LoAF 嫌疑：${panelResult.loafScripts.map((s) => `${s.name}(${s.totalMs}ms)`).join("、")}`
        : "";
      scriptNotes.push(
        `面板切换偏慢（耗时 ${Math.round(panelResult.durationMs)}ms${splitTag} · 最高帧间隔 ${Math.round(panelResult.maxGapMs)}ms${loafStr}）。`
      );
      actions.push("建议开启「界面加载加速」与「角色卡管理面板加速」减少人设/角色卡头像同步渲染开销");
    } else {
      scriptNotes.push(`面板切换流畅（耗时 ${Math.round(panelResult.durationMs)}ms${splitTag}）。`);
    }
  }

  const rs = staticAudit?.renderSettings;
  if (rs?.helper !== false && rs?.streaming === true) {
    scriptNotes.push("检测到酒馆助手开启了「允许流式渲染」，长文生成阶段易反复整块重建 iframe。");
    actions.push("关闭酒馆助手「允许流式渲染」");
  }
  if ((staticAudit?.regexStats?.redosCount || 0) > 0) {
    scriptNotes.push(`当前生效正则里有 ${staticAudit.regexStats.redosCount} 条存在高回溯特征（ReDoS 风险）。`);
  }

  return {
    card: cardNotes,
    theme: themeNotes,
    scripts: scriptNotes,
    actions: Array.from(new Set(actions)),
  };
}

export function formatEnvBenchmarkMarkdown(report, { version = "" } = {}) {
  if (!report) return "# Freesia Turbo 环境流畅度跑分报告\n\n暂无跑分记录。";
  const s = report.score || {};
  const sa = report.staticAudit || {};
  const card = sa.buckets?.card || {};
  const theme = sa.buckets?.theme || {};
  const deltaStr =
    report.previousScore != null
      ? `（对比上次 ${report.previousScore} → **${s.totalScore}** · ${s.totalScore - report.previousScore >= 0 ? `+${s.totalScore - report.previousScore}` : s.totalScore - report.previousScore}）`
      : "";

  const vModeStr = sa.turboVList?.active
    ? "加速侠vEngine"
    : sa.renderSettings?.managed === true
      ? "TT原生"
      : sa.renderSettings?.managed === false
        ? "关(普通分页)"
        : "未知";
  const lines = [
    `# Freesia Turbo 运行环境流畅度跑分报告${version ? ` (v${version})` : ""}`,
    `综合跑分：**${s.totalScore ?? 0} / 100**（**${s.gradeLabel || "-"}**）${deltaStr}${s.partial ? " · *部分交互步跳过/未滑动，已按实测项折算*" : ""}`,
    `检测时间：${report.finishedAt || "-"} | 当前角色：**${sa.charName || "未知"}**（${sa.floorCount || 0} 楼 · TT=${sa.ttHost ? "是" : "否"} · 虚拟化=${vModeStr} · 有效正则 ${sa.regexStats?.enabledTotal || 0} 条 / ReDoS 线索 ${sa.regexStats?.redosCount || 0} 条）`,
    "",
    `## 📊 ${s.dimensions?.length || 4}维分项得分`,
    ...(s.dimensions || []).map((d) =>
      d.status === "ok"
        ? `- **${d.label}**：**${d.score} / ${d.max}**`
        : `- **${d.label}**：跳过/未实测（${d.status === "unmoved" ? "未检测到滑动" : "已跳过"}）`
    ),
    "",
    "## 🎨 三桶视觉负载对照（已自动排除 none / blur(0) 等关闭声明）",
    `- **角色卡自身**：毛玻璃 **${card.backdropCount ?? 0}** 处（约 ${Math.round((card.backdropViewportRatio || 0) * 100)}% 视口）· blur/drop-shadow ${card.filterBlurCount ?? 0} 处 · 重阴影 ${card.heavyShadowCount ?? 0} 处`,
    `- **酒馆外层 UI 主题**：毛玻璃 **${theme.backdropCount ?? 0}** 处（约 ${Math.round((theme.backdropViewportRatio || 0) * 100)}% 视口）· blur/drop-shadow ${theme.filterBlurCount ?? 0} 处 · 重阴影 ${theme.heavyShadowCount ?? 0} 处（已忽略 ${theme.styleAudit?.disabledOrNeutralDecls ?? 0} 条关闭/零效果规则）`,
    "",
    "## 🧪 各阶段实测数据",
  ];

  if (report.idleReport) {
    const ir = report.idleReport;
    const hzNote = ir.frames?.nominalHz && ir.frames.nominalHz !== 60 ? `（${ir.frames.nominalHz}Hz 基准）` : "";
    lines.push(
      `- **静置基线 (${(ir.durationMs / 1000).toFixed(1)}s)**：平均 **${ir.frames.avgFps} FPS**${hzNote} · LongTask ${ir.longTasks.count} 次 · 无限动画 ${(ir.animations.peakCssInfinite || 0) + (ir.animations.peakWaapiInfinite || 0)} 个 · DOM 改动 ${ir.domMutations.totalRecords} 次（正文 ${ir.domMutations.chatRecords} / iframe ${ir.domMutations.frameRecords} / 外层浮窗 ${ir.domMutations.hostOverlayRecords}）`
    );
  }
  if (report.scrollResult) {
    const sr = report.scrollResult;
    const srHzNote = sr.nominalHz && sr.nominalHz !== 60 ? `（${sr.nominalHz}Hz 基准）` : "";
    lines.push(
      sr.status === "ok"
        ? `- **手滑滚动 (${(sr.durationMs / 1000).toFixed(1)}s)**：平均 **${sr.avgFps} FPS**${srHzNote} · 掉帧 ${sr.jankFrames} 次 · 冻帧 ${sr.freezeFrames} 次 · 最长间隔 ${Math.round(sr.maxGapMs)}ms · 滚动事件 ${sr.scrollEvents} 次 · LongTask ${sr.longTasks?.count ?? 0} 次 · DOM/iframe 新挂 ${sr.scrollDomMutations}/${sr.scrollIframeLoads}`
        : `- **手滑滚动**：${sr.status === "unmoved" ? "未检测到手动滑动" : "已跳过"}`
    );
  }
  if (report.switchResult) {
    const sw = report.switchResult;
    const swFloorNote =
      sw.status === "ok" && sw.kind !== "panel" && Number(sw.targetFloors) > 0
        ? ` → ${sw.targetFloors} 楼`
        : "";
    const swKindLabel = sw.kind === "panel" ? "开面板" : sw.kind === "roundtrip" ? "开关回合" : "单次切聊";
    const swSplitNote =
      sw.kind === "roundtrip" && Number.isFinite(sw.closeDurationMs) && Number.isFinite(sw.openDurationMs)
        ? `（关 ${Math.round(sw.closeDurationMs)}ms + 开 ${Math.round(sw.openDurationMs)}ms）`
        : "";
    lines.push(
      sw.status === "ok"
        ? `- **切聊开关回合 (${swKindLabel}${swFloorNote})**：耗时 **${Math.round(sw.durationMs)}ms**${swSplitNote} · 最高帧间隔 ${Math.round(sw.maxGapMs)}ms · LongTask ${sw.longTasks?.count ?? 0} 次`
        : "- **切聊开关回合**：已跳过"
    );
  }
  if (report.panelResult && report.panelResult.status !== "omitted") {
    const pr = report.panelResult;
    const prSplitNote = Number.isFinite(pr.charProfileMs) && Number.isFinite(pr.charListMs)
      ? `（开人设 ${Math.round(pr.personaOpenMs || 0)}ms + 资料页 ${Math.round(pr.charProfileMs)}ms + 角色卡列表 ${Math.round(pr.charListMs)}ms）`
      : pr.status === "ok" && Number.isFinite(pr.personaOpenMs) && Number.isFinite(pr.charSwitchMs)
        ? `（开人设 ${Math.round(pr.personaOpenMs)}ms + 切角色卡 ${Math.round(pr.charSwitchMs)}ms）`
        : "";
    lines.push(
      pr.status === "ok"
        ? `- **面板切换响应 (人设 → 角色卡)**：耗时 **${Math.round(pr.durationMs)}ms**${prSplitNote} · 最高帧间隔 ${Math.round(pr.maxGapMs)}ms · LongTask ${pr.longTasks?.count ?? 0} 次`
        : "- **面板切换响应**：已跳过"
    );
  }

  lines.push("", "## 🩺 三桶归因结论");
  for (const n of s.attribution?.card || []) lines.push(`- [角色卡] ${n}`);
  for (const n of s.attribution?.theme || []) lines.push(`- [UI主题] ${n}`);
  for (const n of s.attribution?.scripts || []) lines.push(`- [脚本/切聊] ${n}`);
  if (s.attribution?.actions?.length) {
    lines.push("", "## 🛠️ 建议动作");
    for (const a of s.attribution.actions) lines.push(`- ${a}`);
  }

  return lines.join("\n");
}

export function createEnvBenchmark({
  win = typeof window !== "undefined" ? window : globalThis,
  context,
  idleHeatProbe,
  getGuardPrefs = null,
  getTurboSummary = null,
  getTurboVList = null,
  scrollDurationSec = 8,
  switchTimeoutSec = 30,
  panelTimeoutSec = 35,
} = {}) {
  const doc = win?.document || null;
  let running = false;
  let stage = "idle";
  let stageTitle = "";
  let hintText = "";
  let elapsedSec = 0;
  let stageDurationSec = 0;
  let runToken = 0;
  let lastReport = loadSavedReport();
  let previousReport = null;
  let activeConfirmFn = null;
  let activeSkipFn = null;
  let activeStopFn = null;
  const listeners = new Set();

  function loadSavedReport() {
    try {
      const raw = win?.localStorage?.getItem?.(ENV_BENCH_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveReport(rep) {
    try {
      win?.localStorage?.setItem?.(ENV_BENCH_STORAGE_KEY, JSON.stringify(rep));
    } catch {}
  }

  function emit() {
    const snap = getState();
    for (const fn of listeners) tryCall(() => fn(snap));
  }

  function awaitUserGate(token, gateStage, title, hint) {
    return new Promise((resolve) => {
      if (token !== runToken || !running) {
        resolve("abort");
        return;
      }
      stage = gateStage;
      stageTitle = title;
      hintText = hint;
      elapsedSec = 0;
      stageDurationSec = 0;
      let settled = false;
      const done = (choice) => {
        if (settled) return;
        settled = true;
        activeConfirmFn = null;
        activeSkipFn = null;
        resolve(choice);
      };
      activeConfirmFn = () => done("go");
      activeSkipFn = () => done("skip");
      activeStopFn = () => done("abort");
      emit();
    });
  }

  function measureScrollPhase(token, overrideBudgetMs = null) {
    return new Promise((resolve) => {
      const durMs = Math.max(1000, scrollDurationSec * 1000);
      stage = "scroll";
      stageTitle = `手滑滚动流畅测试 (${scrollDurationSec}s)`;
      hintText = `请上下滑动聊天区 ${scrollDurationSec} 秒`;
      elapsedSec = 0;
      stageDurationSec = scrollDurationSec;
      emit();

      const perfMon = createPerfMonitors(win);
      const startAt = safeNow(win);
      const frameGaps = [];
      let lastTs = 0;
      let rafId = 0;
      let scrollEvents = 0;
      let domMutations = 0;
      let iframeLoads = 0;
      let settled = false;

      const onScroll = () => { scrollEvents++; };
      const chatEl = tryCall(() => doc?.getElementById?.("chat"), null);
      const sheldEl = tryCall(() => doc?.getElementById?.("sheld"), null);
      const scrollTargets = [win, doc, chatEl, sheldEl].filter(Boolean);
      for (const t of scrollTargets) tryCall(() => t.addEventListener?.("scroll", onScroll, { passive: true, capture: true }));

      let mo = null;
      if (typeof win?.MutationObserver === "function" && chatEl) {
        mo = new win.MutationObserver((recs) => {
          for (const r of recs) {
            domMutations++;
            for (const add of r.addedNodes || []) {
              if (add?.nodeName === "IFRAME") iframeLoads++;
              else if (add?.querySelectorAll) iframeLoads += add.querySelectorAll("iframe")?.length || 0;
            }
          }
        });
        tryCall(() => mo.observe(chatEl, { childList: true, subtree: true }));
      }

      const step = (ts) => {
        if (settled || token !== runToken) return;
        const cur = typeof ts === "number" && ts > 0 ? ts : safeNow(win);
        if (lastTs > 0) {
          const gap = Math.max(0, cur - lastTs);
          if (frameGaps.length < 4000) frameGaps.push(gap);
        }
        lastTs = cur;
        if (typeof win?.requestAnimationFrame === "function") rafId = win.requestAnimationFrame(step);
      };
      if (typeof win?.requestAnimationFrame === "function") rafId = win.requestAnimationFrame(step);

      let tickId = null;
      let endId = null;
      const finish = (skipped = false, aborted = false) => {
        if (settled) return;
        settled = true;
        if (tickId != null) tryCall(() => win.clearInterval(tickId));
        if (endId != null) tryCall(() => win.clearTimeout(endId));
        if (rafId && typeof win?.cancelAnimationFrame === "function") tryCall(() => win.cancelAnimationFrame(rafId));
        for (const t of scrollTargets) tryCall(() => t.removeEventListener?.("scroll", onScroll, true));
        tryCall(() => mo?.disconnect?.());
        const perf = perfMon.snapshot();
        perfMon.disconnect();
        activeSkipFn = null;

        const elapsedMs = Math.max(1, safeNow(win) - startAt);
        const framesSummary = summarizeAdaptiveFrames(frameGaps, elapsedMs, overrideBudgetMs);
        if (framesSummary.totalFrames === 0) framesSummary.avgFps = framesSummary.nominalHz;
        if (aborted) {
          resolve({ status: "aborted" });
          return;
        }
        if (skipped && scrollEvents === 0) {
          resolve({ status: "skipped" });
          return;
        }
        const status = scrollEvents > 0 ? "ok" : "unmoved";
        resolve({
          status,
          durationMs: Math.round(elapsedMs),
          ...framesSummary,
          scrollEvents,
          scrollDomMutations: domMutations,
          scrollIframeLoads: iframeLoads,
          ...perf,
        });
      };

      activeSkipFn = () => finish(true, false);
      activeStopFn = () => finish(false, true);

      tickId = win?.setInterval?.(() => {
        if (settled || token !== runToken) return;
        elapsedSec = Math.min(scrollDurationSec, Math.max(1, Math.round((safeNow(win) - startAt) / 1000)));
        emit();
      }, 500);
      endId = win?.setTimeout?.(() => finish(false, false), durMs);
    });
  }

  function classifyChatChangedEvent(evChatId, liveCtx) {
    const rawId = evChatId !== undefined && evChatId !== null ? String(evChatId).trim() : "";
    if (evChatId === "" || evChatId === null) return true;
    const ctxId = liveCtx?.chatId !== undefined && liveCtx?.chatId !== null ? String(liveCtx.chatId).trim() : "";
    const totalMes = Array.isArray(liveCtx?.chat) ? liveCtx.chat.length : 0;
    const hasChar =
      liveCtx?.characterId !== undefined && liveCtx?.characterId !== null && liveCtx?.characterId !== "";
    const hasGroup = Boolean(liveCtx?.groupId);
    if (!rawId && !ctxId) return true;
    if (!rawId && !hasChar && !hasGroup && totalMes === 0) return true;
    if (!rawId && totalMes === 0) return true;
    return false;
  }

  function waitTwoRafsHelper(token, isSettled, onDone) {
    let settleTimer = null;
    let rafId1 = 0;
    let rafId2 = 0;
    let done = false;
    const clear = () => {
      if (settleTimer != null) { tryCall(() => win.clearTimeout(settleTimer)); settleTimer = null; }
      if (rafId1 && typeof win?.cancelAnimationFrame === "function") {
        tryCall(() => win.cancelAnimationFrame(rafId1));
        rafId1 = 0;
      }
      if (rafId2 && typeof win?.cancelAnimationFrame === "function") {
        tryCall(() => win.cancelAnimationFrame(rafId2));
        rafId2 = 0;
      }
    };
    const complete = () => {
      if (done || isSettled() || token !== runToken) return;
      done = true;
      clear();
      onDone();
    };
    if (typeof win?.requestAnimationFrame === "function") {
      rafId1 = win.requestAnimationFrame(() => {
        rafId1 = 0;
        if (done || isSettled() || token !== runToken) return;
        rafId2 = win.requestAnimationFrame(() => {
          rafId2 = 0;
          complete();
        });
      });
      settleTimer = win?.setTimeout?.(() => complete(), 4000);
    } else {
      complete();
    }
    return clear;
  }

  function hasHiddenClassOrStyle(el) {
    let cur = el;
    let steps = 0;
    while (cur && cur.nodeType === 1 && steps++ < 10) {
      const cl = cur.classList;
      if (cl && (cl.contains("closedDrawer") || cl.contains("displayNone") || cl.contains("aum-native-hidden"))) {
        return true;
      }
      if (cur.hidden || cur.getAttribute?.("aria-hidden") === "true") return true;
      if (cur.style?.display === "none") return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function isPanelElementVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    if (hasHiddenClassOrStyle(el)) return false;
    if (typeof el.checkVisibility === "function") {
      const vis = tryCall(() => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }), true);
      if (!vis) return false;
    }
    const cs = tryCall(() => win?.getComputedStyle?.(el), null);
    if (cs && (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0)) return false;
    const rect = tryCall(() => el.getBoundingClientRect?.(), null);
    if (rect && (rect.width <= 0 || rect.height <= 0)) return false;
    return true;
  }

  function isPersonaPanelOpen() {
    if (!doc) return false;
    const drawer = tryCall(() => doc.getElementById?.("PersonaManagement"), null);
    const aum = tryCall(() => doc.getElementById?.("au-user-manager"), null);
    const nativeBlock = tryCall(() => doc.getElementById?.("persona-management-block"), null);
    const avatarBlock = tryCall(() => doc.getElementById?.("user_avatar_block"), null);
    if (drawer) {
      if (hasHiddenClassOrStyle(drawer)) return false;
      if (drawer.classList?.contains("openDrawer")) return true;
      if (isPanelElementVisible(drawer)) return true;
    }
    for (const el of [aum, nativeBlock, avatarBlock]) {
      if (el && isPanelElementVisible(el)) return true;
    }
    return false;
  }

  function isCharacterListOpen() {
    if (!doc) return false;
    const charBlock =
      tryCall(() => doc.getElementById?.("rm_print_characters_block"), null) ||
      tryCall(() => doc.getElementById?.("rm_characters_block"), null);
    if (charBlock) return isPanelElementVisible(charBlock);
    const profileBlock = tryCall(() => doc.getElementById?.("rm_ch_create_block"), null);
    if (profileBlock) return false;
    const rightNav = tryCall(() => doc.getElementById?.("right-nav-panel"), null);
    if (rightNav && !hasHiddenClassOrStyle(rightNav)) {
      if (rightNav.classList?.contains("openDrawer")) return true;
      return isPanelElementVisible(rightNav);
    }
    return false;
  }

  function isCharacterProfileOpen() {
    if (!doc) return false;
    const profileBlock = tryCall(() => doc.getElementById?.("rm_ch_create_block"), null);
    if (profileBlock) return isPanelElementVisible(profileBlock);
    return false;
  }

  function measureSwitchPhase(token) {
    return new Promise((resolve) => {
      const ctx = tryCall(() => (typeof context === "function" ? context() : null), null);
      const es = ctx?.eventSource;
      const et = ctx?.event_types || ctx?.eventTypes || {};
      const chatChangedEv = et.CHAT_CHANGED || "chat_id_changed";
      const startedInChat = hasActiveChatContext(ctx);

      stage = "switch";
      stageTitle = `切聊开关回合 (${switchTimeoutSec}s 内)`;
      hintText = startedInChat
        ? "1/2 请点「关闭聊天」（也可直切另一张卡）"
        : "1/2 当前已在主页 · 请先点进聊天";
      elapsedSec = 0;
      stageDurationSec = switchTimeoutSec;
      emit();

      const perfMon = createPerfMonitors(win);
      const startAt = safeNow(win);
      let actionStartAt = null;
      let measuring = false;
      let closeRecord = null;
      let openRecord = null;
      let maxGapMs = 0;
      let lastTs = 0;
      let rafId = 0;
      let settled = false;
      let cancelSettle = () => {};
      let timeoutTimer = null;
      let tickTimer = null;
      let offEv = null;
      let landedFloors = 0;

      const step = (ts) => {
        if (settled || token !== runToken) return;
        const cur = typeof ts === "number" && ts > 0 ? ts : safeNow(win);
        if ((actionStartAt !== null || measuring) && lastTs > 0) {
          const gap = Math.max(0, cur - lastTs);
          if (gap > maxGapMs) maxGapMs = gap;
        }
        lastTs = cur;
        if (typeof win?.requestAnimationFrame === "function") rafId = win.requestAnimationFrame(step);
      };
      if (typeof win?.requestAnimationFrame === "function") rafId = win.requestAnimationFrame(step);

      const onTrigger = (e) => {
        if (settled || token !== runToken || measuring) return;
        if (e?.type === "keydown" && e.key !== "Enter") return;
        const t = e?.target;
        if (!t || tryCall(() => t.closest?.("#freesia-turbo-01-min-pill, #freesia-turbo-01-panel"), null)) return;
        actionStartAt = safeNow(win);
      };
      doc?.addEventListener?.("click", onTrigger, true);
      doc?.addEventListener?.("keydown", onTrigger, true);

      if (es?.on) {
        const handler = (evChatId) => {
          if (settled || token !== runToken || measuring) return;
          const tEvent = safeNow(win);
          const t0 =
            actionStartAt !== null && tEvent - actionStartAt < 20000
              ? actionStartAt
              : tEvent;
          actionStartAt = null;
          const liveCtx = tryCall(() => (typeof context === "function" ? context() : null), null) || ctx;
          const isClose = classifyChatChangedEvent(evChatId, liveCtx);

          if (isClose) {
            if (closeRecord !== null) return;
            measuring = true;
            hintText = "正在结算关闭聊天与主页绘制…";
            emit();
            cancelSettle = waitTwoRafsHelper(token, () => settled, () => {
              const closeMs = Math.max(16, safeNow(win) - t0);
              closeRecord = {
                durationMs: Math.round(closeMs),
                eventMs: Math.round(Math.max(0, tEvent - t0)),
              };
              measuring = false;
              actionStartAt = null;
              if (openRecord) {
                finish("ok", openRecord.durationMs + closeRecord.durationMs, "roundtrip", {
                  closeDurationMs: closeRecord.durationMs,
                  openDurationMs: openRecord.durationMs,
                });
                return;
              }
              hintText = `2/2 已录关闭 (${closeRecord.durationMs}ms) · 请点进聊天完成回合`;
              emit();
            });
            return;
          }

          measuring = true;
          const curFloors = Array.isArray(liveCtx?.chat) ? liveCtx.chat.length : 0;
          if (curFloors > 0) landedFloors = curFloors;
          hintText = closeRecord ? "正在结算开启聊天与回合绘制…" : "正在结算开启聊天绘制…";
          emit();
          cancelSettle = waitTwoRafsHelper(token, () => settled, () => {
            const openMs = Math.max(16, safeNow(win) - t0);
            measuring = false;
            if (closeRecord) {
              finish("ok", closeRecord.durationMs + openMs, "roundtrip", {
                closeDurationMs: closeRecord.durationMs,
                openDurationMs: Math.round(openMs),
              });
            } else if (!startedInChat) {
              openRecord = {
                durationMs: Math.round(openMs),
                eventMs: Math.round(Math.max(0, tEvent - t0)),
              };
              actionStartAt = null;
              hintText = `2/2 已录开启 (${openRecord.durationMs}ms) · 请点「关闭聊天」完成回合`;
              emit();
            } else {
              finish("ok", openMs, "chat", {
                closeDurationMs: null,
                openDurationMs: Math.round(openMs),
              });
            }
          });
        };
        const unsub = es.on(chatChangedEv, handler);
        offEv = () => {
          if (typeof unsub === "function") unsub();
          else if (es.removeListener) es.removeListener(chatChangedEv, handler);
          else es.off?.(chatChangedEv, handler);
        };
      }

      const finish = (status, durationMs = 0, kind = "roundtrip", extra = {}) => {
        if (settled) return;
        settled = true;
        cancelSettle();
        if (timeoutTimer != null) tryCall(() => win.clearTimeout(timeoutTimer));
        if (tickTimer != null) tryCall(() => win.clearInterval(tickTimer));
        if (rafId && typeof win?.cancelAnimationFrame === "function") tryCall(() => win.cancelAnimationFrame(rafId));
        doc?.removeEventListener?.("click", onTrigger, true);
        doc?.removeEventListener?.("keydown", onTrigger, true);
        tryCall(() => offEv?.());
        const perf = perfMon.snapshot();
        perfMon.disconnect();
        activeSkipFn = null;
        resolve({
          status,
          kind,
          targetFloors: landedFloors,
          durationMs: Math.round(durationMs),
          closeDurationMs: extra.closeDurationMs ?? null,
          openDurationMs: extra.openDurationMs ?? null,
          maxGapMs: Math.round(maxGapMs),
          ...perf,
        });
      };

      activeSkipFn = () => finish("skipped", 0, "roundtrip");
      activeStopFn = () => finish("aborted", 0, "roundtrip");

      tickTimer = win?.setInterval?.(() => {
        if (settled || token !== runToken) return;
        elapsedSec = Math.min(switchTimeoutSec, Math.max(1, Math.round((safeNow(win) - startAt) / 1000)));
        emit();
      }, 500);
      timeoutTimer = win?.setTimeout?.(() => finish("skipped", 0, "roundtrip"), Math.max(3000, switchTimeoutSec * 1000));
    });
  }

  function measurePanelPhase(token) {
    return new Promise((resolve) => {
      const wasPersonaOpen = isPersonaPanelOpen();
      let stepKind = "await_persona";
      let personaArmed = !wasPersonaOpen;
      let charListArmed = false;
      let charProfileArmed = false;
      let measuring = false;
      let personaOpenMs = null;
      let charProfileMs = null;
      let lastTriggerAt = null;
      let maxGapMs = 0;
      let lastTs = 0;
      let rafId = 0;
      let settled = false;
      let cancelSettle = () => {};
      let pollTimer = null;
      let timeoutTimer = null;
      let tickTimer = null;
      const observers = [];

      stage = "panel";
      stageTitle = `面板切换测试 (${panelTimeoutSec}s 内)`;
      hintText = wasPersonaOpen
        ? "1/2 人设面板已开 · 请先收起或重开「User 人设管理」"
        : "1/2 请点开「User 人设管理」面板";
      elapsedSec = 0;
      stageDurationSec = panelTimeoutSec;
      emit();

      const perfMon = createPerfMonitors(win);
      const startAt = safeNow(win);

      const stepRaf = (ts) => {
        if (settled || token !== runToken) return;
        const cur = typeof ts === "number" && ts > 0 ? ts : safeNow(win);
        if ((lastTriggerAt !== null || measuring) && lastTs > 0) {
          const gap = Math.max(0, cur - lastTs);
          if (gap > maxGapMs) maxGapMs = gap;
        }
        lastTs = cur;
        if (typeof win?.requestAnimationFrame === "function") rafId = win.requestAnimationFrame(stepRaf);
      };
      if (typeof win?.requestAnimationFrame === "function") rafId = win.requestAnimationFrame(stepRaf);

      const evaluate = () => {
        if (settled || token !== runToken || measuring) return;
        if (stepKind === "await_persona") {
          const pOpen = isPersonaPanelOpen();
          if (!personaArmed) {
            if (!pOpen) personaArmed = true;
            return;
          }
          if (!pOpen) return;
          measuring = true;
          const nowTs = safeNow(win);
          const t0 = lastTriggerAt !== null && nowTs - lastTriggerAt < 15000 ? lastTriggerAt : nowTs;
          lastTriggerAt = null;
          hintText = "正在结算「User 人设管理」面板展开…";
          emit();
          cancelSettle = waitTwoRafsHelper(token, () => settled, () => {
            personaOpenMs = Math.max(16, Math.round(safeNow(win) - t0));
            measuring = false;
            lastTriggerAt = null;
            stepKind = "await_character";
            charListArmed = !isCharacterListOpen();
            charProfileArmed = !isCharacterProfileOpen();
            hintText = `2/2 人设已开 (${personaOpenMs}ms) · 请切到「角色卡管理」面板`;
            emit();
          });
          return;
        }

        if (stepKind === "await_character") {
          const listOpen = isCharacterListOpen();
          const profileOpen = isCharacterProfileOpen();
          if (!charListArmed && !listOpen) charListArmed = true;
          if (!charProfileArmed && !profileOpen) charProfileArmed = true;

          // 1) Direct landing onto Character Card List (#rm_print_characters_block)
          if (charListArmed && listOpen) {
            measuring = true;
            const nowTs = safeNow(win);
            const t0 = lastTriggerAt !== null && nowTs - lastTriggerAt < 15000 ? lastTriggerAt : nowTs;
            lastTriggerAt = null;
            hintText = "正在结算「角色卡管理」面板切换…";
            emit();
            cancelSettle = waitTwoRafsHelper(token, () => settled, () => {
              const charListMs = Math.max(16, Math.round(safeNow(win) - t0));
              measuring = false;
              finish("ok", (personaOpenMs || 0) + charListMs, {
                personaOpenMs: personaOpenMs || 0,
                charProfileMs: null,
                charListMs,
                charSwitchMs: charListMs,
              });
            });
            return;
          }

          // 2) Inside an active chat: clicking #rightNavDrawerIcon opens Character Profile (#rm_ch_create_block) first
          if (charProfileArmed && profileOpen && !listOpen) {
            measuring = true;
            const nowTs = safeNow(win);
            const t0 = lastTriggerAt !== null && nowTs - lastTriggerAt < 15000 ? lastTriggerAt : nowTs;
            lastTriggerAt = null;
            hintText = "正在结算「角色资料页」展开…";
            emit();
            cancelSettle = waitTwoRafsHelper(token, () => settled, () => {
              charProfileMs = Math.max(16, Math.round(safeNow(win) - t0));
              measuring = false;
              lastTriggerAt = null;
              stepKind = "await_character_list";
              charListArmed = !isCharacterListOpen();
              hintText = `3/3 已进资料页 (${charProfileMs}ms) · 请点 ← 返回角色卡列表`;
              emit();
            });
            return;
          }
          return;
        }

        if (stepKind === "await_character_list") {
          const listOpen = isCharacterListOpen();
          if (!charListArmed) {
            if (!listOpen) charListArmed = true;
            return;
          }
          if (!listOpen) return;
          measuring = true;
          const nowTs = safeNow(win);
          const t0 = lastTriggerAt !== null && nowTs - lastTriggerAt < 15000 ? lastTriggerAt : nowTs;
          lastTriggerAt = null;
          hintText = "正在结算「角色卡列表」渲染…";
          emit();
          cancelSettle = waitTwoRafsHelper(token, () => settled, () => {
            const charListMs = Math.max(16, Math.round(safeNow(win) - t0));
            const charSwitchMs = (charProfileMs || 0) + charListMs;
            measuring = false;
            finish("ok", (personaOpenMs || 0) + charSwitchMs, {
              personaOpenMs: personaOpenMs || 0,
              charProfileMs,
              charListMs,
              charSwitchMs,
            });
          });
        }
      };

      const onTrigger = (e) => {
        if (settled || token !== runToken || measuring) return;
        if (e?.type === "keydown" && e.key !== "Enter") return;
        const t = e?.target;
        if (!t || tryCall(() => t.closest?.("#freesia-turbo-01-min-pill, #freesia-turbo-01-panel"), null)) return;
        lastTriggerAt = safeNow(win);
        if (stepKind === "await_persona" && !personaArmed) {
          const hitPersonaBtn = tryCall(
            () => Boolean(t.closest?.('#persona-management-button, [data-drawer="PersonaManagement"], [data-tle*="persona" i]')),
            false
          );
          if (hitPersonaBtn) personaArmed = true;
        } else if (stepKind === "await_character" && !charListArmed && !charProfileArmed) {
          const hitCharBtn = tryCall(
            () => Boolean(t.closest?.('#rightNavDrawerIcon, [data-drawer="right-nav-panel"], [data-tle*="character" i]')),
            false
          );
          if (hitCharBtn) {
            charListArmed = true;
            charProfileArmed = true;
          }
        } else if (stepKind === "await_character_list" && !charListArmed) {
          const hitBackBtn = tryCall(
            () => Boolean(t.closest?.("#rm_button_back, .rm_button_back")),
            false
          );
          if (hitBackBtn) charListArmed = true;
        }
        evaluate();
      };
      doc?.addEventListener?.("click", onTrigger, true);
      doc?.addEventListener?.("keydown", onTrigger, true);

      if (typeof win?.MutationObserver === "function" && doc) {
        const obsTargets = [
          tryCall(() => doc.getElementById?.("top-settings-holder"), null),
          tryCall(() => doc.getElementById?.("PersonaManagement"), null),
          tryCall(() => doc.getElementById?.("right-nav-panel"), null),
          tryCall(() => doc.getElementById?.("rm_print_characters_block"), null),
          tryCall(() => doc.getElementById?.("rm_ch_create_block"), null),
          tryCall(() => doc.getElementById?.("au-user-manager"), null),
        ].filter(Boolean);
        for (const el of obsTargets) {
          const mo = new win.MutationObserver(() => evaluate());
          tryCall(() => mo.observe(el, {
            childList: true,
            subtree: el.id === "top-settings-holder" || el.id === "PersonaManagement" || el.id === "right-nav-panel",
            attributes: true,
            attributeFilter: ["class", "style", "hidden", "aria-hidden"],
          }));
          observers.push(mo);
        }
        if (doc.body) {
          const moBody = new win.MutationObserver(() => evaluate());
          tryCall(() => moBody.observe(doc.body, {
            childList: true,
            attributes: true,
            attributeFilter: ["class", "style", "data-tle-overlay"],
          }));
          observers.push(moBody);
        }
      }

      const finish = (status, durationMs = 0, extra = {}) => {
        if (settled) return;
        settled = true;
        cancelSettle();
        if (pollTimer != null) tryCall(() => win.clearInterval(pollTimer));
        if (timeoutTimer != null) tryCall(() => win.clearTimeout(timeoutTimer));
        if (tickTimer != null) tryCall(() => win.clearInterval(tickTimer));
        if (rafId && typeof win?.cancelAnimationFrame === "function") tryCall(() => win.cancelAnimationFrame(rafId));
        for (const mo of observers) tryCall(() => mo.disconnect());
        doc?.removeEventListener?.("click", onTrigger, true);
        doc?.removeEventListener?.("keydown", onTrigger, true);
        const perf = perfMon.snapshot();
        perfMon.disconnect();
        activeSkipFn = null;
        resolve({
          status,
          kind: "panel-switch",
          durationMs: Math.round(durationMs),
          personaOpenMs: extra.personaOpenMs ?? null,
          charProfileMs: extra.charProfileMs ?? null,
          charListMs: extra.charListMs ?? null,
          charSwitchMs: extra.charSwitchMs ?? null,
          maxGapMs: Math.round(maxGapMs),
          ...perf,
        });
      };

      activeSkipFn = () => finish("skipped", 0);
      activeStopFn = () => finish("aborted", 0);

      pollTimer = win?.setInterval?.(() => evaluate(), 80);
      tickTimer = win?.setInterval?.(() => {
        if (settled || token !== runToken) return;
        elapsedSec = Math.min(panelTimeoutSec, Math.max(1, Math.round((safeNow(win) - startAt) / 1000)));
        emit();
      }, 500);
      timeoutTimer = win?.setTimeout?.(() => finish("skipped", 0), Math.max(3000, panelTimeoutSec * 1000));
    });
  }

  async function start({ includeSwitch = true, includePanel = false, requireInChat = true } = {}) {
    if (running) return null;
    const preCtx = tryCall(() => (typeof context === "function" ? context() : null), null);
    if (requireInChat && !hasActiveChatContext(preCtx)) {
      return {
        blockedReason: "not_in_chat",
        message: "请先打开一个角色聊天页面，再点击「开始流畅跑分」（首页没有聊天楼层可测）。",
      };
    }
    if (idleHeatProbe?.getState?.()?.running) idleHeatProbe.stop();

    running = true;
    const token = ++runToken;
    previousReport = lastReport;

    try {
      stage = "static";
      stageTitle = "静态底座与三桶审计";
      hintText = "正在扫描当前聊天角色卡与外层主题";
      elapsedSec = 0;
      stageDurationSec = 1;
      emit();

      const ctx = tryCall(() => (typeof context === "function" ? context() : null), null);
      const staticAudit = collectStaticEnvironmentAudit(win, ctx, {
        guardPrefs: tryCall(() => (typeof getGuardPrefs === "function" ? getGuardPrefs() : null), null),
        turboSummary: tryCall(() => (typeof getTurboSummary === "function" ? getTurboSummary() : null), null),
        turboVList: tryCall(() => (typeof getTurboVList === "function" ? getTurboVList() : null), null),
      });

      stage = "idle";
      stageTitle = "1/3 静置底噪 (5s)";
      hintText = "请松手保持静置 5 秒";
      elapsedSec = 0;
      stageDurationSec = 5;
      emit();

      let idleReport = null;
      if (idleHeatProbe) {
        activeSkipFn = () => idleHeatProbe.stop();
        activeStopFn = () => idleHeatProbe.stop();
        const unsub = idleHeatProbe.onProgress?.((p) => {
          if (token !== runToken || stage !== "idle") return;
          elapsedSec = p?.elapsedSec ?? elapsedSec;
          emit();
        });
        idleReport = await idleHeatProbe.start({ durationSec: 5, warmupMs: 400 });
        tryCall(() => unsub?.());
        activeSkipFn = null;
      }
      if (token !== runToken || !running) return null;

      let scrollResult = { status: "skipped" };
      const scrollGate = await awaitUserGate(
        token,
        "await_scroll",
        "1/3 静置已完成",
        "手指准备好在聊天区上下滑动时，点「开始滚动」"
      );
      if (scrollGate === "abort" || token !== runToken || !running) return null;
      if (scrollGate === "go") {
        const idleBudget = idleReport?.frames?.totalFrames >= 10 ? idleReport.frames.budgetMs : null;
        scrollResult = await measureScrollPhase(token, idleBudget);
        if (token !== runToken || !running || scrollResult.status === "aborted") return null;
      }

      let switchResult = { status: "skipped" };
      if (includeSwitch) {
        const switchGate = await awaitUserGate(
          token,
          "await_switch",
          "滚动已完成",
          "保持在聊天内点「测开关回合」，开始后再点关闭聊天→重进聊天"
        );
        if (switchGate === "abort" || token !== runToken || !running) return null;
        if (switchGate === "go") {
          switchResult = await measureSwitchPhase(token);
          if (token !== runToken || !running || switchResult.status === "aborted") return null;
        }
      }

      let panelResult = includePanel ? { status: "skipped" } : null;
      if (includePanel) {
        const panelGate = await awaitUserGate(
          token,
          "await_panel",
          "切聊阶段已完成",
          "点「测面板」后，先打开「User 人设管理」，再切换到「角色卡管理」"
        );
        if (panelGate === "abort" || token !== runToken || !running) return null;
        if (panelGate === "go") {
          panelResult = await measurePanelPhase(token);
          if (token !== runToken || !running || panelResult.status === "aborted") return null;
        }
      }

      const score = computeEnvBenchmarkScore({ staticAudit, idleReport, scrollResult, switchResult, panelResult });
      const report = {
        finishedAt: new Date().toISOString(),
        previousScore: previousReport?.score?.totalScore ?? null,
        staticAudit,
        idleReport,
        scrollResult,
        switchResult,
        panelResult,
        score,
      };
      lastReport = report;
      saveReport(report);
      return report;
    } finally {
      if (token === runToken) {
        running = false;
        stage = "done";
        stageTitle = "";
        hintText = "";
        activeConfirmFn = null;
        activeSkipFn = null;
        activeStopFn = null;
        emit();
      }
    }
  }

  function confirmStep() {
    if (!running || typeof activeConfirmFn !== "function") return false;
    activeConfirmFn();
    return true;
  }

  function skipStep() {
    if (!running || typeof activeSkipFn !== "function") return false;
    activeSkipFn();
    return true;
  }

  function stop() {
    if (!running) return false;
    running = false;
    runToken++;
    tryCall(() => activeStopFn?.());
    activeConfirmFn = null;
    activeSkipFn = null;
    activeStopFn = null;
    stage = "stopped";
    hintText = "";
    emit();
    return true;
  }

  function getState() {
    return {
      running,
      stage,
      stageTitle,
      hintText,
      elapsedSec,
      durationSec: stageDurationSec,
      lastReport,
      previousReport,
    };
  }

  function onProgress(fn) {
    if (typeof fn !== "function") return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function destroy() {
    stop();
    listeners.clear();
  }

  return {
    start,
    confirmStep,
    skipStep,
    stop,
    getState,
    onProgress,
    destroy,
  };
}
