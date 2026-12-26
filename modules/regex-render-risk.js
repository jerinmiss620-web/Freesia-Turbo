// Static replacement-template facts only. Nothing here evaluates user code
// or adds runtime observers/timers. Keep CSS and raw HTML bodies separate.
function countBackdropBlur(css) {
  // Ignore CSS comments and quoted strings (e.g. content or URL values).
  const code = css.replace(/\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g, " ");
  return (code.match(/(?:^|[;\s{])(?:-webkit-)?backdrop-filter\s*:\s*[^;}]*?(?<![\w-])blur\(/gi) || []).length;
}

export function extractDisplayRenderFeatures(value) {
  const text = String(value || "");
  const result = { hasIframe: false, hasHtmlDocument: false, hasScript: false, hasStyle: false, hasCanvas: false, styleBytes: 0, backdropCount: 0, scriptBody: "" };
  const scripts = [], outside = [];
  // Consume raw style/script bodies once so embedded strings do not look
  // like additional HTML tags. Honor quoted attribute values.
  const token = /<!--[\s\S]*?(?:-->|$)|<!doctype\s+html\b[^>]*>|<([a-z][\w:-]*)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^"'<>])*)>/gi;
  let cursor = 0, m;
  while ((m = token.exec(text))) {
    outside.push(text.slice(cursor, m.index));
    cursor = token.lastIndex;
    if (!m[1]) {
      if (/^<!doctype/i.test(m[0])) result.hasHtmlDocument = true;
      continue;
    }
    const tag = m[1].toLowerCase();
    if (tag === "html") result.hasHtmlDocument = true;
    if (tag === "iframe") result.hasIframe = true;
    if (tag === "canvas") result.hasCanvas = true;
    const attrs = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let attr;
    while ((attr = attrs.exec(m[2]))) {
      if (attr[1].toLowerCase() === "style") result.backdropCount += countBackdropBlur(attr[2] ?? attr[3] ?? attr[4] ?? "");
    }
    if (tag !== "script" && tag !== "style") continue;
    const close = new RegExp("</" + tag + "\\s*>", "gi");
    close.lastIndex = cursor;
    const end = close.exec(text);
    const body = text.slice(cursor, end ? end.index : text.length);
    if (tag === "script") {
      result.hasScript = true;
      scripts.push(body);
    } else {
      result.hasStyle = true;
      result.styleBytes += new TextEncoder().encode(body).length;
      result.backdropCount += countBackdropBlur(body);
    }
    cursor = token.lastIndex = end ? close.lastIndex : text.length;
  }
  outside.push(text.slice(cursor));
  const plain = outside.join(" ");
  if (/(?:```|~~~)\s*html\b/i.test(plain)) result.hasHtmlDocument = true;
  // Standalone CSS declarations are also recognized, but never arbitrary
  // script strings or prose in an HTML template.
  if (!/<[a-z!]/i.test(text) && /(?:^|[;\s{])(?:-webkit-)?backdrop-filter\s*:/i.test(text)) result.backdropCount += countBackdropBlur(text);
  result.scriptBody = scripts.join("\n;\n");
  return result;
}

export function displayDepthLabel(scope) {
  const { minDepth, maxDepth } = scope;
  if (maxDepth === 0 && (minDepth == null || minDepth === 0)) return "仅最新 1 楼生效（单实例配置）";
  if (maxDepth == null && (minDepth == null || minDepth === 0)) return "全楼层";
  if (maxDepth == null) return `历史多楼层（深度 ${minDepth}–不限）`;
  return `限深（${minDepth ?? 0}–${maxDepth} 楼）`;
}

const HEADINGS = { dynamic: "动态渲染", gpu: "GPU 合成开销", style: "重复纯 CSS <style>", other: "其他渲染线索", legacy: "旧版模板记录（未重新分类）" };
const SEVERITY = { high: 0, medium: 1, low: 2, info: 3 };

// Keep full group counts even when stored records and UI names are bounded.
export function summarizeDisplayRenderRisks(rows, limit = 4) {
  const groups = new Map();
  for (const row of rows || []) {
    if (!row || (Object.hasOwn(row, "heavyHtml") && !row.heavyHtml)) continue;
    const risk = row.summary || row.heavyHtml?.summary;
    const { category, level, label, advice } = risk || { category: "legacy", level: "info", label: row.tag || "旧版静态特征" };
    if (!(level in SEVERITY)) continue;
    const key = level + ":" + category;
    if (!groups.has(key)) groups.set(key, { category, level, count: 0, items: [], advice: [] });
    const group = groups.get(key);
    group.count++;
    if (group.items.length < limit) group.items.push({ scope: row.scope, name: row.name, label });
    if (advice && !group.advice.includes(advice)) group.advice.push(advice);
  }
  return [...groups.values()].sort((a, b) => SEVERITY[a.level] - SEVERITY[b.level]);
}

export function formatDisplayRenderRiskGroup(group) {
  const names = group.items.map(r => `${r.scope}「${r.name}」[${r.label}]`).join("、");
  const omitted = group.count - group.items.length;
  return `[${group.level.toUpperCase()}] ${HEADINGS[group.category] || HEADINGS.other} · 共 ${group.count} 条：${names}${omitted > 0 ? `（其余 ${omitted} 条略）` : ""}${group.advice?.length ? "；" + group.advice.join("；") : ""}`;
}

export function displayRenderRiskGroups(audit) {
  return audit?.heavyHtmlGroups || summarizeDisplayRenderRisks(audit?.heavyHtmlRisks);
}
