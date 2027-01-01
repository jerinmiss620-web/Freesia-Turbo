// Radar-only classification and bounded probe planning. No user regex executes
// here: the caller must supply the existing isolated Worker runner.
export const REGEX_RISK_RANK = { none: 0, info: 1, low: 2, medium: 3, high: 4 };
export function maxRegexRisk(a = "none", b = "none") {
  return REGEX_RISK_RANK[a] >= REGEX_RISK_RANK[b] ? a : b;
}

export function describeRegexScope(rule, f = {}) {
  const depth = value => value == null || value === "" || (!Number.isFinite(Number(value)) || Number(value) < 0) ? null : Number(value);
  const minDepth = depth(rule.minDepth), maxDepth = depth(rule.maxDepth);
  const markdownOnly = !!rule.markdownOnly, promptOnly = !!rule.promptOnly;
  const broad = markdownOnly && !promptOnly && (maxDepth == null || maxDepth >= 50);
  const mode = promptOnly && !markdownOnly ? "仅发送前（promptOnly），不参与聊天显示渲染" :
    markdownOnly && !promptOnly ? "显示态（markdownOnly）" :
    markdownOnly && promptOnly ? "显示与发送（markdownOnly / promptOnly）" : "普通正则";
  const range = maxDepth === 0 ? "仅单楼（maxDepth=0）" :
    `深度 ${minDepth ?? "不限"}–${maxDepth ?? "不限"}`;
  const note = [mode, range, rule.disabled ? "已停用" : "",
    broad && (f.weakLookahead || f.whitespaceSandwich || f.nested || f.serialWildcards >= 3)
      ? (minDepth == null || minDepth === 0 ? "全楼层生效，长存档切聊/重绘会按楼层数放大" : "历史多楼层生效，长存档切聊/重绘会按命中楼层数放大") : ""].filter(Boolean).join(" · ");
  return { markdownOnly, promptOnly, minDepth, maxDepth, broad, exposureWeight: broad ? 2 : promptOnly || maxDepth === 0 ? 0 : 1, note };
}

function diagnosticLabel(f) {
  return f.story ? "番外隔离（固定四层匹配）" : f.extraction ? "按标签提取内容" : "复杂表达式";
}

export function regexStaticAssessment(f) {
  const reasons = [], tags = [];
  let riskLevel = "none", kind = null;
  const add = (level, tag, reason, k) => {
    if (REGEX_RISK_RANK[level] > REGEX_RISK_RANK[riskLevel]) { riskLevel = level; kind = k; }
    tags.push(tag); reasons.push(reason);
  };
  if (f.nested || f.overlappingBranches) add("high", "嵌套/重叠重复", "存在嵌套量词或重复重叠分支，可能指数级回溯（待压测）", "nested_quantifier");
  if (f.serialWildcards >= 4) add("high", "串联无界通配", `同一匹配路径存在 ${f.serialWildcards} 段无界通配，失败匹配可能发生多项式退化（待压测）`, "adjacent_wildcards");
  else if (f.serialWildcards >= 3 || f.adjacentWildcards) add("medium", "串联无界通配", `同一匹配路径存在 ${f.serialWildcards} 段无界通配，失败匹配存在回溯线索（待压测）`, "adjacent_wildcards");
  if (f.weakLookahead) {
    const targets = f.weakClosingTags.map(s => `</${s}>`).join(" / ");
    add("medium", "弱锚点 + 跨行前瞻", `无强标签锚点，普通正文候选反复向后查找 ${targets}，缺目标标签时可能呈平方级扫描（待压测）`, "weak_lookahead");
  }
  if (f.whitespaceSandwich) add("low", "空白夹心通配", "空白与通配重叠（\\s*[\\s\\S]*?\\s*），缺闭合标签且出现连续大量空白时易触发回溯；常规正文是否偏慢需实测", "whitespace_sandwich");
  if (f.wideWhitespace) add("medium", "行类与空白重叠", "多处宽行字符类与空白量词可重叠，失败匹配存在回溯线索（待压测）", "adjacent_wildcards");
  if (f.unanchoredTempered || f.delimitedNested && !f.weakLookahead) add("low", "定界重复待核验", "存在定界重复或缺字面终止锚点的节制通配，需结合压测判断，不等同灾难性回溯", "delimited_repeat");
  if (f.parseFailed) add("low", "结构未完整解析", "静态分析未完整解析表达式，需隔离压测", "unparsed");
  const redos = kind ? { kind, reason: reasons.join("；"), reasons, riskLevel } : null;
  if (!kind && f.complex) {
    riskLevel = "info";
    tags.push(diagnosticLabel(f));
    reasons.push("未发现明确的高回溯结构，尚未压测");
  }
  return { riskLevel, tags, reasons, redos };
}

const BODY = "普通正文内容，人物在房间里继续交谈。";
function fill(n) { return BODY.repeat(Math.ceil(n / BODY.length)).slice(0, n); }

export function buildRegexProbePairs(f) {
  const pairs = [];
  const add = (kind, label, n, make) => pairs.push({ kind, label, n, small: make(n), large: make(2*n) });
  // Every distinct leading tag gets its own unfinished sample (bounded
  // to eight variants for very large custom alternations).
  const bodyPrefix = /\[\|｜:：\]/.test(f.source) ? "角色：" : "";
  for (const tag of f.tags.slice(0, 8)) {
    const open = tag === "say" ? "<say 角色>" : `<${tag}>`;
    add("tag", `未闭合 <${tag}>`, 500, n => open + bodyPrefix + fill(n) + "!");
    if (f.source.includes("```") && tag === f.tags[0]) add("tag", `代码围栏内未闭合 <${tag}>`, 500, n => "```html\n" + open + bodyPrefix + fill(n) + "!");
  }
  if (f.story) {
    const name = f.story.names[0];
    const prefix = f.story.parents.map(t => `<${t}>`).join("");
    add("story", "嵌套番外缺外层闭合标签", 500, n =>
      prefix + `<${name}><${name} title="a>b">${fill(n)}</${name}>`);
  }
  if (f.extraction) {
    const open = `<${f.tags[0]}>`;
    add("extraction", "重复起始标签且缺少结束标签", 16, n => (open + BODY).repeat(n));
  }
  if (f.whitespaceSandwich) {
    const tags = f.tags.length ? f.tags.slice(0, 4) : [""];
    for (const tag of tags) {
      // Name + separator is necessary for patterns like <mind>name：body.
      const prefix = (tag ? `<${tag}>` : "") + bodyPrefix;
      add("whitespace", `${tag ? "未闭合 <" + tag + "> + " : ""}连续空白`, 200, n => prefix + " ".repeat(n) + "!");
      if (f.whitespaceSandwichNewline || /\\n/.test(f.source)) {
        add("whitespace", `${tag ? "未闭合 <" + tag + "> + " : ""}连续换行`, 200, n => prefix + "\n".repeat(n) + "!");
      }
    }
  }
  if (f.weakLookahead) {
    // Begin with 50/100 lines; weak probes grow adaptively only while cheap.
    const keyword = f.source.match(/【(?:\\s\*|\[[^\]]*\]\*)?\((?:\?:)?([\u3400-\u9fff]{1,12})(?:\||\))/u)?.[1];
    const line = keyword ? `【${keyword}】普通正文内容\n` : "角色：普通正文内容\n";
    const label = keyword ? `普通【${keyword}】多行正文` : "普通中文冒号多行正文";
    add("weak", `${label}（缺 ${f.weakClosingTags.map(t => `</${t}>`).join(" / ")}）`, 50, n => line.repeat(n));
  }
  if (f.nested || f.overlappingBranches || f.serialWildcards >= 3 || f.adjacentWildcards) {
    // Short poison input first; same Worker deadline applies. For chained
    // wildcard patterns without tags, repeated a's + a nonmatching suffix.
    const atom = f.source.match(/\(([a-zA-Z0-9])[*+]/)?.[1] || "a";
    const chunk = f.serialProbeTokens?.join("") || atom;
    const prefix = f.tags[0] ? `<${f.tags[0]}>` : "";
    add("backtracking", "失败匹配回溯探针", f.nested || f.overlappingBranches ? 12 : 80, n => prefix + (f.nested || f.overlappingBranches ? atom : chunk).repeat(n) + "!");
  }
  if (!pairs.length) add("generic", "普通长正文", 500, fill);
  return pairs;
}

// A zero-duration reading is not a measured zero-cost execution. Never
// replace an unmeasurable denominator with an invented positive duration.
export function probeGrowth(smallMs, largeMs) {
  return Number.isFinite(smallMs) && Number.isFinite(largeMs) &&
    smallMs >= 0.05 && largeMs > 0 ? largeMs / smallMs : null;
}

function significantProbeGrowth(smallMs, largeMs) {
  const ratio = probeGrowth(smallMs, largeMs);
  if (ratio == null || ratio < 3 || largeMs < 2) return false;
  // TT may report integer milliseconds. Allow for one tick of uncertainty
  // on each reading rather than treating 1 -> 3ms as conclusive evidence.
  if (Number.isInteger(smallMs) && Number.isInteger(largeMs)) {
    return (largeMs - 1) / (smallMs + 1) >= 3;
  }
  return true;
}

export function formatRegexMs(value, digits = 3) {
  if (!Number.isFinite(value)) return "未测";
  if (value === 0) return "低于计时分辨率";
  if (value > 0 && Number(value.toFixed(digits)) === 0) return "<" + (10 ** -digits).toFixed(digits) + "ms";
  return value.toFixed(digits) + "ms";
}

export function formatProbeGrowth(p) {
  const ratio = probeGrowth(p.smallMs, p.largeMs);
  if (ratio != null) return " · 约 " + ratio.toFixed(2) + "x" +
    (Number.isInteger(p.smallMs) && Number.isInteger(p.largeMs) ? "（整数毫秒读数，倍率为估算）" : "");
  return Number.isFinite(p.smallMs) && Number.isFinite(p.largeMs)
    ? " · 倍率不可可靠计算（计时读数过低）" : "";
}

export function assessRegexProbeResults(f, rule, evidence = null) {
  const staticResult = regexStaticAssessment(f);
  const scope = describeRegexScope(rule, f);
  if (!evidence) return { ...staticResult, scopeContext: scope };
  const { normalWorstMs = 0, worstMs = 0, measuredSamples = 0, timedOut = false, timeoutLabel,
    probes = [], incomplete = false, timeoutKind } = evidence;
  const complete = !incomplete && measuredSamples > 0;
  const nonlinear = probes.filter(p => significantProbeGrowth(p.smallMs, p.largeMs));
  const slow = probes.filter(p => p.largeMs >= 40 || p.smallMs >= 40);
  const hot = [...new Set([...nonlinear, ...slow])].sort((a,b) =>
    Math.max(b.smallMs || 0,b.largeMs || 0) - Math.max(a.smallMs || 0,a.largeMs || 0));
  // A weak candidate scanning the rest of a message is not an exponential
  // ambiguity. Keep its structural finding MEDIUM independently of device
  // speed, while clearly reporting real late/timeout evidence. Never mask an
  // additional ambiguous/nested/serial structure or an unrelated timeout.
  const weakOnly = f.weakLookahead && staticResult.redos?.kind === "weak_lookahead" &&
    !f.nested && !f.overlappingBranches && f.serialWildcards < 3 && !f.adjacentWildcards &&
    !f.whitespaceSandwich && !f.wideWhitespace && !f.unanchoredTempered && !f.delimitedNested && !f.parseFailed;
  const weakTimeout = weakOnly && (timeoutKind === "weak" || timeoutKind === "normal");
  const weakSlow = weakOnly && !slow.some(p => p.kind !== "weak" && p.kind !== "generic");
  let riskLevel = staticResult.riskLevel;
  let reasons = [], tags = staticResult.tags.slice();
  if (timedOut) {
    riskLevel = weakTimeout ? "medium" : "high";
    reasons.push(`隔离压测已超时终止：${timeoutLabel || "测试样本"}（≥${evidence.timeoutBudgetMs || 140}ms）`);
    if (weakTimeout) reasons.push(timeoutKind === "normal"
      ? "常规/近期正文已触发超时，应优先优化；MEDIUM 指弱锚点平方扫描机制，不代表耗时轻微"
      : "弱锚点长文探针超时，已终止扩大规模；按平方级扫描线索标 MEDIUM，不等同指数级回溯");
  } else if (worstMs >= 40 || nonlinear.length) {
    riskLevel = maxRegexRisk(worstMs >= 40 && !weakSlow ? "high" : "medium", riskLevel);
    for (const p of hot.slice(0, 3)) reasons.push(`${p.label}：${formatRegexMs(p.smallMs, 2)} → ${formatRegexMs(p.largeMs, 2)}${nonlinear.includes(p) ? `，增长约 ${probeGrowth(p.smallMs, p.largeMs).toFixed(1)}x（显著非线性线索${p.kind === "weak" ? "，符合平方级重复扫描特征" : ""}）` : "，耗时偏高" }`);
    if (normalWorstMs >= 40) reasons.push(`常规正文样本耗时偏高：${normalWorstMs.toFixed(2)}ms`);
    if (weakSlow && worstMs >= 40) reasons.push("弱锚点重复扫描耗时较高，仍按平方级扫描线索标 MEDIUM；不凭单次绝对耗时升级为灾难性回溯");
  } else if (complete) {
    if (f.whitespaceSandwich || f.weakLookahead || f.nested || f.overlappingBranches || f.serialWildcards >= 3 || f.adjacentWildcards || f.wideWhitespace || f.unanchoredTempered) {
      // A small successful test does not clear strong static evidence.
      riskLevel = staticResult.riskLevel;
    } else if (worstMs <= 2) {
      riskLevel = f.complex ? "info" : "none";
      tags = f.complex ? [diagnosticLabel(f) + " · 双规模压测通过"] : ["压测通过"];
      reasons.push("通用与定向样本均低耗时（≤2ms），未见显著非线性增长；不代表所有输入均安全");
    } else {
      riskLevel = maxRegexRisk(staticResult.riskLevel, "low");
      reasons.push("本轮压测未见显著非线性增长或超时");
    }
  }
  if (f.whitespaceSandwich) {
    const ordinary = evidence.normalSamples > 0 && normalWorstMs <= 1 ? "常规正文低耗时（计时读数≤1ms，含低于计时分辨率）" : "常规正文与极端输入应分别判断";
    reasons.push(`${ordinary}；空白与通配重叠（\\s*[\\s\\S]*?\\s*），缺闭合标签且出现连续大量空白时易触发回溯`);
  }
  for (const p of probes.filter(p => Number.isFinite(p.smallMs) && p.largeMs >= 2 && probeGrowth(p.smallMs, p.largeMs) == null).slice(0, 3)) {
    reasons.push(`${p.label}：N ${formatRegexMs(p.smallMs, 2)}，2N ${formatRegexMs(p.largeMs, 2)}；基准读数过低，倍率不可可靠计算，仅记录绝对耗时及静态线索`);
  }
  if (probes.some(p => p.capped)) reasons.push("弱锚点小规模探针已偏慢，停止扩大规模；未完成的 2N 不作通过判定");
  if (f.weakLookahead) {
    reasons.push(`无强标签锚点 + 跨行前瞻：缺 ${f.weakClosingTags.map(t => `</${t}>`).join(" / ")} 时普通多行候选会重复向后扫描${nonlinear.some(p => p.kind === "weak") ? "，定向压测符合平方级扫描" : "，存在平方级扫描隐患"}`);
  }
  for (const r of staticResult.reasons) {
    if (r.includes("空白与通配") || r.includes("普通正文候选") || (complete && !staticResult.redos)) continue;
    reasons.push(complete ? r.replace("（待压测）", "（静态线索）") : r);
  }
  if (!complete && !timedOut) {
    riskLevel = maxRegexRisk(riskLevel, "info");
    reasons.push("压测未完成或 Worker 不可用，仅有静态/部分证据，不能判定通过");
  }
  return { ...evidence, riskLevel, tags, reasons, redos: staticResult.redos, scopeContext: scope };
}

export async function runRegexDiagnostic(f, rule, samples, run, aborted = () => false) {
  const evidence = { measuredAt: new Date().toISOString(), normalWorstMs: 0, normalSamples: 0, worstMs: 0, measuredSamples: 0, timedOut: false, probes: [], incomplete: false };
  if (!f.source || Number(rule.substituteRegex)) {
    evidence.incomplete = true;
    return assessRegexProbeResults(f, rule, evidence);
  }
  async function measure(input, label, ordinary = false, kind = "normal") {
    if (aborted()) { evidence.incomplete = true; return null; }
    const res = await run(f.source, f.flags, input, 140, false);
    if (aborted()) { evidence.incomplete = true; return null; }
    if (res.timeout && !res.coldStartTimeout) {
      evidence.timedOut = true; evidence.timeoutLabel = label; evidence.timeoutKind = kind; evidence.timeoutBudgetMs = res.budgetMs || 140;
      evidence.worstMs = Math.max(evidence.worstMs, res.budgetMs || 140);
      return null;
    }
    if (!res.ok || !Number.isFinite(res.ms)) { evidence.incomplete = true; return null; }
    if (res.truncated) evidence.incomplete = true;
    evidence.measuredSamples++;
    evidence.worstMs = Math.max(evidence.worstMs, res.ms);
    if (ordinary) {
      evidence.normalSamples++;
      evidence.normalWorstMs = Math.max(evidence.normalWorstMs, res.ms);
    }
    return res.ms;
  }
  for (const input of samples) {
    await measure(input, "常规/近期正文", true);
    if (evidence.timedOut || evidence.incomplete) break;
  }
  if (!evidence.timedOut && !evidence.incomplete) {
    for (const { small, large, ...pair } of buildRegexProbePairs(f)) {
      let n = pair.n, smallText = small, largeText = large;
      const ordinary = pair.kind === "tag" || pair.kind === "generic";
      let smallMs = await measure(smallText, pair.label + ` N=${n}`, ordinary, pair.kind);
      while (true) {
        // Do not double a weak probe that is already expensive; on slow
        // devices 4x growth can hit the unchanged 140ms fuse very quickly.
        const capped = pair.kind === "weak" && smallMs != null && smallMs >= 12;
        const largeMs = !capped && !evidence.timedOut && !evidence.incomplete
          ? await measure(largeText, pair.label + ` 2N=${n*2}`, ordinary, pair.kind) : null;
        const growth = probeGrowth(smallMs, largeMs);
        evidence.probes.push({ ...pair, n, smallSize: smallText.length, largeSize: largeText.length, smallMs, largeMs,
          growth, capped });
        if (capped || evidence.timedOut || evidence.incomplete || pair.kind !== "weak" || largeMs == null ||
            n >= 400 || largeMs >= 12 || significantProbeGrowth(smallMs, largeMs)) break;
        n *= 2; smallText = largeText; smallMs = largeMs; largeText = largeText.repeat(2);
      }
      if (evidence.timedOut || evidence.incomplete) break;
    }
  }
  return assessRegexProbeResults(f, rule, evidence);
}
