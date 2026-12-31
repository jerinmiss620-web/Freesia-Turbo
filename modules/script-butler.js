/*! Freesia Turbo · Copyright (c) 2026 小松鼠 & Gemini · All Rights Reserved · FT-3C277FC8316B5A */
// Freesia Turbo · modules/script-butler.js
// 酒馆助手脚本执事（Script Butler）
//   - 复用 Blackhole Radar 的静态扫描结果，自动给出脚本分类、同源重复、新旧版本相似、功能冲突与性能高危提示
//   - 严格只读体检优先；一键整理默认仅作用于「全局脚本（global）」的顶层散落脚本，预设/角色卡脚本仅出建议
//   - 保护已有文件夹及疑似父子/按需子模块（@bp-mod: / 加载器），绝不改动任何脚本的 enabled/id/content/info/button
//   - 一键整理基于实时 script_trees 执行 moveMap 归类，写入前校验脚本总数与 ID 零丢失，并保留快照支持一键撤销

export const BUTLER_CATEGORIES = [
  {
    id: "ui_theme",
    name: "界面美化与主题",
    legacyName: "🎨 界面美化与主题",
    icon: "fa-solid fa-palette",
    color: "#c084fc",
    description: "CSS 样式、主题配色、毛玻璃、字体与动画美化",
  },
  {
    id: "panel_frontend",
    name: "面板与前端组件",
    legacyName: "📱 面板与前端组件",
    icon: "fa-solid fa-window-maximize",
    color: "#38bdf8",
    description: "小手机、状态栏、悬浮窗、菜单按钮或交互前端",
  },
  {
    id: "preset_prompt",
    name: "预设与提示词",
    legacyName: "🧩 预设与提示词",
    icon: "fa-solid fa-sliders",
    color: "#fbbf24",
    description: "预设/词条联动、正则处理、记忆摘要、世界书与推理设置",
  },
  {
    id: "chat_media_data",
    name: "聊天交互与数据",
    legacyName: "💬 聊天交互与数据",
    icon: "fa-solid fa-comments",
    color: "#34d399",
    description: "消息/楼层事件监听、变量(MVU)、语音绘图或导出备份",
  },
  {
    id: "utility_tool",
    name: "按需实用工具",
    legacyName: "🛠️ 按需实用工具",
    icon: "fa-solid fa-wrench",
    color: "#60a5fa",
    description: "编辑器、管理器、调试器等手动触发型工具",
  },
  {
    id: "remote_blackbox",
    name: "启动器与远程加载器",
    legacyName: "🚀 启动器与远程加载器",
    icon: "fa-solid fa-rocket",
    color: "#f472b6",
    description: "Bootstrap / Remote Loader 启动器、远程加载壳或未解包黑盒",
  },
  {
    id: "disabled_archive",
    name: "已停用归档",
    legacyName: "🗄️ 已停用归档",
    icon: "fa-solid fa-box",
    color: "#94a3b8",
    description: "当前处于关闭状态的普通散落脚本（文件夹本身保持开启，便于单点复开）",
  },
  {
    id: "uncategorized",
    name: "待人工确认",
    legacyName: "📌 待人工确认",
    icon: "fa-solid fa-inbox",
    color: "#a1a1aa",
    description: "静态线索不足，建议人工核对用途后再归类",
  },
];

const CATEGORY_MAP = new Map(BUTLER_CATEGORIES.map((c) => [c.id, c]));

const CATEGORY_BY_NAME = new Map(BUTLER_CATEGORIES.map((c) => [c.name, c]));
const LEGACY_TO_CANONICAL_NAME = new Map(
  BUTLER_CATEGORIES.filter((c) => c.legacyName).map((c) => [c.legacyName, c.name])
);

function resolveReusableFolderName(folderName, folderByName) {
  if (folderByName.has(folderName)) return folderName;
  const cat = CATEGORY_BY_NAME.get(folderName);
  if (cat?.legacyName && folderByName.has(cat.legacyName)) return cat.legacyName;
  const canonical = LEGACY_TO_CANONICAL_NAME.get(folderName);
  if (canonical && folderByName.has(canonical)) return canonical;
  return null;
}

const CONFLICT_RULES = [
  {
    id: "fetch_override",
    label: "多个脚本常驻替换 window.fetch",
    hint: "同时包装全局 fetch 可能互相覆盖、导致请求拦截异常或难以还原",
    severity: "warn",
    match: (r) => hasTag(r.compatibilityRisk?.tags, /替换 window\.fetch/),
  },
  {
    id: "storage_proto",
    label: "多个脚本覆写 Storage.prototype",
    hint: "所有扩展的 localStorage 写入都会叠加多层拦截",
    severity: "warn",
    match: (r) => hasTag(r.compatibilityRisk?.tags, /Storage\.prototype/),
  },
  {
    id: "eventsource_override",
    label: "多个脚本修改 eventSource 原生注册",
    hint: "多个事件总线包装器叠加可能引发兼容冲突",
    severity: "warn",
    match: (r) => hasTag(r.compatibilityRisk?.tags, /eventSource|原生事件注册/),
  },
  {
    id: "prompt_order",
    label: "多个脚本自动拨动预设 prompt_order",
    hint: "同时改写预设词条开关可能互相打架，建议核对启用组合",
    severity: "warn",
    match: (r) => hasTag(r.securityRisk?.tags, /prompt_order|预设词条开关/),
  },
  {
    id: "reasoning_ui",
    label: "多个脚本自动改写酒馆设置/预设",
    hint: "同时修改推理/接口配置控件容易覆盖个人设置",
    severity: "high",
    match: (r) => hasTag(r.securityRisk?.tags, /自动改写酒馆设置/),
  },
  {
    id: "heavy_chat_scan",
    label: "多个已开启脚本切聊全量扫楼",
    hint: "长聊天切聊时会叠加遍历全部楼层，显著拖慢切聊速度",
    severity: "high",
    match: (r) => Boolean(r.enabled) && hasTag(r.performanceRisk?.tags, /切聊全量扫楼/),
  },
  {
    id: "heavy_dom_rewrite",
    label: "多个已开启脚本在渲染期连环 innerHTML 重写",
    hint: "互相销毁重建 DOM 并反复唤醒对方的 MutationObserver",
    severity: "high",
    match: (r) => Boolean(r.enabled) && hasTag(r.performanceRisk?.tags, /innerHTML 重写/),
  },
  {
    id: "backdrop_stack",
    label: "多个已开启主题/美化脚本叠加毛玻璃(backdrop-filter)",
    hint: "仅统计归为「界面美化与主题」的已开启脚本（已排除工具浮窗自带样式），多层叠加可能增加滚动/流式合成开销",
    severity: "info",
    match: (r) => Boolean(r.enabled) && r._categoryId === "ui_theme" && (Number(r.backdropCount) || 0) > 0,
  },
];

function hasTag(tags, re) {
  return Array.isArray(tags) && tags.some((t) => re.test(String(t || "")));
}

function makeFolderId(prefix = "ft_butler_") {
  try {
    if (typeof globalThis.crypto?.randomUUID === "function") {
      return `${prefix}${globalThis.crypto.randomUUID()}`;
    }
  } catch (_) {}
  return `${prefix}${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function cloneJsonSafe(val) {
  try {
    if (typeof globalThis.structuredClone === "function") return globalThis.structuredClone(val);
  } catch (_) {}
  return JSON.parse(JSON.stringify(val));
}

export function isFolderNode(node) {
  return Boolean(node && typeof node === "object" && (node.type === "folder" || Array.isArray(node.scripts)));
}

export function isScriptNode(node) {
  return Boolean(node && typeof node === "object" && !isFolderNode(node) && typeof node.content === "string");
}

function getScriptStableKey(node, indexFallback = 0) {
  if (node?.id) return `id:${String(node.id)}`;
  const name = String(node?.name || "");
  const content = String(node?.content || "");
  const info = String(node?.info || "");
  return `sig:${name}|${content.length}|${content.slice(0, 64)}|${info.slice(0, 48)}|${indexFallback}`;
}

export function countScriptsInTrees(nodes) {
  let count = 0;
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node !== "object") continue;
    if (isFolderNode(node)) count += countScriptsInTrees(node.scripts);
    else if (isScriptNode(node)) count += 1;
  }
  return count;
}

export function collectScriptIds(nodes, out = new Set()) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node !== "object") continue;
    if (isFolderNode(node)) collectScriptIds(node.scripts, out);
    else if (isScriptNode(node) && node.id) out.add(String(node.id));
  }
  return out;
}

function flattenWithScopeInfo(nodes, scope = "global", folderName = "", folderEnabled = true) {
  const out = [];
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node !== "object") continue;
    if (isFolderNode(node)) {
      const fName = String(node.name || "未命名脚本包");
      const fEnabled = node.enabled !== false && folderEnabled;
      out.push(...flattenWithScopeInfo(node.scripts || [], scope, fName, fEnabled));
    } else if (isScriptNode(node)) {
      out.push({
        id: String(node.id || ""),
        name: String(node.name || "未命名脚本"),
        folder: folderName || "(顶层独立脚本)",
        inFolder: Boolean(folderName),
        scope,
        enabled: Boolean(node.enabled !== false && folderEnabled),
        rawEnabled: node.enabled !== false,
        content: node.content,
        info: String(node.info || ""),
        node,
      });
    }
  }
  return out;
}

export function inferScopeFromOrigin(origin = "") {
  const s = String(origin || "");
  if (/预设|preset/i.test(s)) return "preset";
  if (/角色|character/i.test(s)) return "character";
  if (/全局|global/i.test(s)) return "global";
  return "other";
}

function buildReportLookup(radarReport) {
  const byId = new Map();
  const byNameFolder = new Map();
  const searchById = new Map();
  const searchByNameFolder = new Map();
  const reports = Array.isArray(radarReport?.allScriptReports) ? radarReport.allScriptReports : [];
  const searchIdx = Array.isArray(radarReport?._scriptSearchIndex) ? radarReport._scriptSearchIndex : [];

  for (const r of reports) {
    if (r?.id) byId.set(String(r.id), r);
    const nfKey = `${String(r?.folder || "")}::${String(r?.name || "")}`;
    if (!byNameFolder.has(nfKey)) byNameFolder.set(nfKey, r);
  }
  for (const s of searchIdx) {
    const nfKey = `${String(s?.folder || "")}::${String(s?.name || "")}`;
    if (!searchByNameFolder.has(nfKey)) searchByNameFolder.set(nfKey, s);
  }
  return { byId, byNameFolder, searchById, searchByNameFolder };
}

function extractScriptHeaderHints(src) {
  const lines = String(src || "").split(/\r?\n/).slice(0, 18);
  const out = [];
  for (const raw of lines) {
    const t = raw.trim();
    if (t.startsWith("//") || t.startsWith("/*") || t.startsWith("*")) {
      const clean = t.replace(/^(\/\/|\/\*+|\*+\/?|\*)\s*/, "").trim();
      if (clean && !/third-party notices/i.test(clean)) out.push(clean);
    }
  }
  return out.join(" | ").slice(0, 360);
}

export function extractRemoteRepos(src) {
  const s = String(src || "");
  if (!s) return [];
  const repos = new Set();
  const re = /https?:\/\/(?:raw\.githubusercontent\.com|(?:cdn|fastly|gcore|testingcf)\.jsdelivr\.net\/gh)\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:@|\/)/gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    const repo = m[1].replace(/\.git$/i, "").toLowerCase();
    // 跳过通用第三方库（如 jszip / codemirror 等）
    if (/^(?:stuk\/jszip|codemirror\/|lodash\/|markedjs\/|highlightjs\/|fortawesome\/|jquery\/)/i.test(repo)) continue;
    repos.add(repo);
  }
  return Array.from(repos);
}

const GENERIC_SERIES_PREFIXES = new Set([
  "tle", "freesia", "ui",
  "tt", "tauritavern", "st", "sillytavern",
  "tavern", "helper", "script",
]);

function normalizeBaseName(name) {
  const raw = String(name || "").trim();
  // 若含「·」分隔符且前半段是具体功能标题（非 Freesia / TLE 等品牌前缀，且足够长），按主标题聚类（例如：小松鼠的世界书布局 · xxx）
  const dotParts = raw.split(/\s*[·•]\s*/);
  if (dotParts.length >= 2) {
    const head = dotParts[0].trim();
    const headClean = head.toLowerCase().replace(/[\s\-_()（）[\]【】.,:：!！?？]+/g, "");
    const cjkCount = (headClean.match(/[\u4e00-\u9fa5]/g) || []).length;
    if (
      headClean &&
      !GENERIC_SERIES_PREFIXES.has(headClean) &&
      (cjkCount >= 4 || headClean.length >= 8)
    ) {
      return headClean;
    }
  }
  return raw
    .toLowerCase()
    .replace(/\s*[（(【\[][^）)】\]]*(?:版|备份|副本|测试|旧|新|copy|bak|backup|beta|alpha|rc|dev|v?\d[\d.]*)[^）)】\]]*[）)】\]]\s*/gi, " ")
    .replace(/(?:[-_\s]+)(?:v?\d+(?:\.\d+){0,3}|copy|bak|backup|old|new|beta|alpha|test|测试|备份|副本|新版|旧版|魔改)+$/gi, "")
    .replace(/[\s\-_()（）[\]【】·•.,:：!！?？]+/g, "")
    .trim();
}

function tokenizeForSimilarity(text) {
  const norm = String(text || "")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .toLowerCase();
  const rawTokens = norm.match(/[a-z_$][\w$]{2,}|[\u4e00-\u9fa5]{2,}/g) || [];
  return rawTokens;
}

function buildShingleSet(text, shingleSize = 4, maxShingles = 480) {
  const tokens = tokenizeForSimilarity(text);
  const set = new Set();
  if (tokens.length < 24) return set;
  const total = Math.max(0, tokens.length - shingleSize + 1);
  if (total === 0) return set;
  const stride = total > maxShingles ? Math.ceil(total / maxShingles) : 1;
  for (let i = 0; i < total; i += stride) {
    set.add(tokens.slice(i, i + shingleSize).join(" "));
    if (set.size >= maxShingles) break;
  }
  return set;
}

function jaccardSimilarity(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let small = setA;
  let large = setB;
  if (setA.size > setB.size) {
    small = setB;
    large = setA;
  }
  let inter = 0;
  for (const item of small) {
    if (large.has(item)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

function collectEventNames(report) {
  const out = new Set();
  for (const sub of report?.eventSubscriptions || []) {
    for (const ev of sub?.events || []) {
      out.add(String(ev || "").toUpperCase());
    }
  }
  return out;
}

export function extractRiskBadges(report) {
  const badges = [];
  if (!report) return badges;
  if (report.isVerifiedNormal) {
    badges.push({ kind: "verified", label: "已核验正常" });
    return badges;
  }
  const perfLevel = report.performanceRisk?.level || "none";
  if (perfLevel === "critical") badges.push({ kind: "critical", label: "高危性能" });
  else if (perfLevel === "high") badges.push({ kind: "high", label: "较高性能风险" });
  else if (perfLevel === "medium") badges.push({ kind: "medium", label: "轻度留意" });

  if ((report.compatibilityRisk?.score || 0) > 0) {
    badges.push({ kind: "compat", label: "兼容风险" });
  }
  if ((report.securityRisk?.score || 0) > 0) {
    badges.push({ kind: "security", label: "行为/安全提示" });
  }
  if (Array.isArray(report.unknownReasons) && report.unknownReasons.length > 0) {
    badges.push({ kind: "unknown", label: "待核验" });
  }
  return badges;
}

export function isScriptProtected(report, rawContent = "") {
  const src = String(rawContent || "");
  if (report?.executionState?.canBeInvokedOnDemandByParent) {
    return {
      protected: true,
      reason: "可被父脚本绕过开关按需拉起，保持原位避免断链",
    };
  }
  if (/^\/\*@bp-mod:/.test(src.trimStart()) || /\/\*@bp-mod:/.test(src.slice(0, 200))) {
    return {
      protected: true,
      reason: "疑似多模块子脚本（@bp-mod 标记），保持原位避免破坏父脚本引用",
    };
  }
  if (/\b(?:updateScriptTreesWith|replaceScriptTrees)\s*\(/.test(src)) {
    return {
      protected: true,
      reason: "检测到该脚本会读写酒馆助手脚本树，建议保持原位",
    };
  }
  return { protected: false, reason: "" };
}

export function classifySingleScript(report, meta = {}, { groupDisabledSeparately = true } = {}) {
  const name = String(meta.name || report?.name || "");
  const info = String(meta.info || "");
  const rawSrc = String(meta.rawText || "");
  const headHint = extractScriptHeaderHints(rawSrc);
  const metaText = `${name}\n${info}`;
  const hintText = `${name}\n${info}\n${headHint}`;
  const lowerHint = hintText.toLowerCase();
  const isEnabled = meta.rawEnabled !== undefined ? Boolean(meta.rawEnabled) : Boolean(report?.enabled !== false);
  const protectedInfo = isScriptProtected(report, rawSrc);
  const remoteRepos = extractRemoteRepos(rawSrc);

  // 先识别「启动器 / 远程加载器」（即使处于关闭状态，也明确归入启动器而不是普通已停用归档）
  // 严格收紧：避免把普通脚本注释/变量里的单个 "bootstrap" 词误判为远程启动器
  const isBootstrapOrLoader =
    /\b(?:permanent\s+(?:remote\s+)?bootstrap|remote\s+loader|test\s+loader)\b/i.test(`${name}\n${headHint}`) ||
    /(?:永久远程更新链|固定启动器|远程启动器|远程加载器)/.test(`${name}\n${headHint}`) ||
    (/^\s*v?\d+(?:\.\d+){1,3}\s*$/i.test(name) && remoteRepos.length > 0) ||
    (remoteRepos.length > 0 && /\/(?:loader\/latest\.json|channels\/test\.json|remote-loader)/i.test(rawSrc));

  if (isBootstrapOrLoader) {
    const cat = CATEGORY_MAP.get("remote_blackbox");
    const repoNote = remoteRepos.length ? `（指向仓库：${remoteRepos[0]}）` : "";
    return {
      categoryId: cat.id,
      categoryName: cat.name,
      icon: cat.icon,
      color: cat.color,
      confidence: "high",
      reasons: [`识别为远程启动器/Loader 链${repoNote}${isEnabled ? "" : " · 当前关闭"}`],
      protected: protectedInfo.protected,
      protectedReason: protectedInfo.reason,
      remoteRepos,
    };
  }

  if (groupDisabledSeparately && !isEnabled && !protectedInfo.protected) {
    const cat = CATEGORY_MAP.get("disabled_archive");
    return {
      categoryId: cat.id,
      categoryName: cat.name,
      icon: cat.icon,
      color: cat.color,
      confidence: "high",
      reasons: ["当前脚本开关为关闭状态，归入已停用归档（文件夹本身保持开启）"],
      protected: false,
      protectedReason: "",
      remoteRepos,
    };
  }

  const scores = new Map();
  const reasons = new Map();
  const addScore = (catId, pts, reason) => {
    scores.set(catId, (scores.get(catId) || 0) + pts);
    if (!reasons.has(catId)) reasons.set(catId, []);
    if (reason && !reasons.get(catId).includes(reason)) reasons.get(catId).push(reason);
  };

  const events = collectEventNames(report);
  const hasBackdrop = (Number(report?.backdropCount) || 0) > 0 || /backdrop-filter\s*:/i.test(rawSrc);
  const hasExtFont = Boolean(report?.fontAnalysis?.hasExternalFont) || /@font-face\s*\{/i.test(rawSrc);
  const hasRemote = (Array.isArray(report?.remoteLoaderInfo?.urls) && report.remoteLoaderInfo.urls.length > 0) || remoteRepos.length > 0;
  const isUnpackedBlackbox = Boolean(report?.blackboxInfo && report.blackboxInfo.status !== "unpacked");
  const hasPresetApi =
    [...events].some((e) => /PRESET|PROMPT_MANAGER/.test(e)) ||
    /\b(?:prompt_order|savePreset|getPreset|setPreset|getTavernRegexes|replaceTavernRegexes|regex_scripts)\b/i.test(rawSrc);
  const hasChatDataApi = /\b(?:saveChat|updateMessageBlock|getChatMessages|setChatMessages|setChatMetadata)\b/.test(rawSrc);
  const hasWorldbookApi = /\b(?:getWorldbook|setWorldbook|worldinfo|lorebook)\b/i.test(rawSrc) || /\/api\/worldinfo\//i.test(rawSrc);
  const hasEditorApi = /\b(?:CodeMirror|createEditor)\b/.test(rawSrc);
  const hasCoreFunctionalApi = hasPresetApi || hasChatDataApi || hasWorldbookApi || hasEditorApi;

  const hasThemeIntentName = /美化|主题|壁纸|背景面板|反色|调色|换图|皮肤|覆盖侠|外观设置|主题管理|不想删主题|theme|wallpaper|appearance|color.?scheme|invert/i.test(name);
  const hasThemeIntent =
    hasThemeIntentName ||
    /美化|主题|壁纸|背景面板|反色|调色|换图|皮肤|覆盖侠|外观设置|主题管理|不想删主题|气泡|theme|wallpaper|appearance|color.?scheme|invert/i.test(hintText);
  const hasButtonUi =
    /\b(?:getButtonEvent|extensionsMenu|createElement\s*\(\s*['"]iframe['"])/i.test(rawSrc) ||
    Boolean(report?.bundleInfo?.buttonEventCount);

  // 1) 界面美化与主题（剥离通用浮窗 backdrop-filter / <style> 误判；标题命中权重高于简介顺带提及！）
  if (hasThemeIntentName) {
    addScore("ui_theme", 6, "名称明确指向主题、壁纸或外观美化");
  } else if (hasThemeIntent) {
    addScore("ui_theme", 3, "简介/注释提及主题、壁纸或外观样式");
  }
  if (/主题壁纸|壁纸绑定|背景面板|换图|反色|调色|覆盖侠|美化助手|不想删主题/.test(hintText)) {
    addScore("ui_theme", 4, "命中核心美化/壁纸/主题覆写特征");
  }
  if (hasExtFont && !hasCoreFunctionalApi) {
    addScore("ui_theme", 3, "声明自定义/外链字体(@font-face)且无重业务 API");
  }
  if (hasBackdrop && !hasCoreFunctionalApi && !/消息编辑|编辑优化|编辑器|采集器|正则|提示词|手账|档案|规划/.test(hintText)) {
    addScore("ui_theme", 2, "包含毛玻璃(backdrop-filter)样式且非核心功能工具");
  }

  // 2) 面板与前端组件（不让「背景面板/壁纸」被通用 UI 抢走）
  if (/小手机|手机端ui|状态栏|仪表盘|前端|地图|商店|图鉴|背包|抽卡|任务板|好感|phone|statusbar|status.?bar|dashboard|hud|widget/i.test(metaText)) {
    addScore("panel_frontend", 5, "名称/简介命中独立前端/状态栏/小手机组件特征");
  }
  if (hasButtonUi && !hasThemeIntent && !hasCoreFunctionalApi) {
    addScore("panel_frontend", 2, "包含独立按钮/菜单/iframe 入口");
  }
  if (report?.bundleInfo?.isMultiBundle && !hasCoreFunctionalApi) {
    addScore("panel_frontend", 2, "多合一子模块合成包");
  }

  // 3) 预设与提示词（含提示侠、正则侠、预设条目、世界书提示等）
  if (hasPresetApi) {
    addScore("preset_prompt", 4, "调用预设/提示词或正则管理 API");
  }
  if (/提示侠|正则侠|正则管理|预设|提示词|词条|条目设置|分组折叠|记忆|总结|摘要|思维链|破限|伏笔|大纲|小剧场|随机乐|preset|prompt|regex|summary|cot|reasoning|macro/i.test(name)) {
    addScore("preset_prompt", 6, "名称明确指向预设、提示词或正则管理");
  } else if (/提示侠|正则侠|正则管理|预设|提示词|词条|条目设置|分组折叠|记忆|总结|摘要|思维链|破限|伏笔|大纲|小剧场|随机乐|preset|prompt|regex|summary|cot|reasoning|macro|trigger-controls|entry-setting-label/i.test(hintText)) {
    addScore("preset_prompt", 4, "简介/注释命中预设、提示词或正则管理");
  }

  // 4) 聊天交互与数据（含移动端消息编辑、手账/档案/规划、消息修复、MVU、语音绘图等）
  if (hasChatDataApi) {
    addScore("chat_media_data", 4, "调用聊天记录/消息块读写 API");
  }
  if (hasWorldbookApi && !/提示词|正则|preset|布局/i.test(name)) {
    addScore("chat_media_data", 3, "深度读写世界书(/api/worldinfo 或相关 API)");
  }
  if (/消息编辑|移动端消息|消息修复|正文质量|手账|档案侠|规划侠|格式修复|导出|备份|统计|翻译|语音|tts|配音|音乐播放器|绘图|生图|插图|mvu|变量|mobile\s*edit|journal|audio|voice|export|backup|translate/i.test(name)) {
    addScore("chat_media_data", 6, "名称明确指向消息交互、手账档案或数据功能");
  } else if (/消息编辑|移动端消息|消息修复|正文质量|手账|档案侠|规划侠|格式修复|yaml\s*规则|导出|备份|统计|翻译|语音|tts|配音|音乐播放器|绘图|生图|插图|mvu|变量|mobile\s*edit|journal|audio|voice|export|backup|translate/i.test(hintText)) {
    addScore("chat_media_data", 4, "简介/注释命中消息交互、手账档案或数据功能");
  }
  if ([...events].some((e) => /^(?:CHAT_CHANGED|CHAT_LOADED|MESSAGE_.*|CHARACTER_MESSAGE_RENDERED|USER_MESSAGE_RENDERED|STREAM_TOKEN_RECEIVED|GENERATION_.*)$/.test(e)) && !hasThemeIntent && !hasPresetApi) {
    addScore("chat_media_data", 1, "监听切聊/消息/生成事件");
  }

  // 5) 按需实用工具（编辑器、采集器、复制器、脚本菜单等）
  if (hasEditorApi && !/仿ios|主题/i.test(hintText)) {
    addScore("utility_tool", 5, "包含专业编辑器组件(CodeMirror)");
  }
  if (/css\s*editor|文档页签|采集器|inspector|类名复制器|放大编辑器|悬浮菜单|调试|查重|批量|清理|快捷键|转换|搜索/i.test(hintText)) {
    addScore("utility_tool", 4, "名称/简介命中开发/编辑/管理类实用工具");
  }
  if (report?.isLikelyOnDemandTool && !hasThemeIntent && !hasPresetApi && !hasChatDataApi) {
    addScore("utility_tool", 2, "检测为按需手动触发工具");
  }

  // 6) 远程加载与黑盒（纯壳体且无明确功能得分）
  if (isUnpackedBlackbox) addScore("remote_blackbox", 4, "包含未解包的 gzip+Blob 压缩黑盒");
  if (hasRemote && rawSrc.length < 1024) addScore("remote_blackbox", 3, "极简远程加载壳体，实际源码位于外部链接");

  let bestId = "uncategorized";
  let bestScore = 0;
  for (const cat of BUTLER_CATEGORIES) {
    if (cat.id === "disabled_archive" || cat.id === "uncategorized") continue;
    const sc = scores.get(cat.id) || 0;
    if (sc > bestScore) {
      bestScore = sc;
      bestId = cat.id;
    }
  }

  if (bestId === "uncategorized" && (hasRemote || isUnpackedBlackbox)) {
    bestId = "remote_blackbox";
    bestScore = 3;
  }

  const chosen = CATEGORY_MAP.get(bestId) || CATEGORY_MAP.get("uncategorized");
  const confidence = bestScore >= 5 ? "high" : bestScore >= 3 ? "medium" : "low";
  const chosenReasons = (reasons.get(bestId) || []).slice(0, 3);
  if (chosenReasons.length === 0) {
    chosenReasons.push("未命中明确的静态特征或关键词，建议人工确认");
  }

  return {
    categoryId: chosen.id,
    categoryName: chosen.name,
    icon: chosen.icon,
    color: chosen.color,
    confidence,
    reasons: chosenReasons,
    protected: protectedInfo.protected,
    protectedReason: protectedInfo.reason,
    remoteRepos,
  };
}

export function analyzeScriptRelations(items) {
  const list = Array.isArray(items) ? items : [];

  // 1) 完全重复 / 同源改名（SHA-256 精确匹配）
  const shaGroups = new Map();
  for (const it of list) {
    const sha = String(it.sourceSha256 || "");
    if (!/^[a-f0-9]{64}$/i.test(sha)) continue;
    if (!shaGroups.has(sha)) shaGroups.set(sha, []);
    shaGroups.get(sha).push(it);
  }
  const exactDuplicates = [];
  for (const [sha, group] of shaGroups.entries()) {
    if (group.length < 2) continue;
    const scopes = new Set(group.map((x) => x.scope));
    exactDuplicates.push({
      sha256: sha.slice(0, 12),
      crossScope: scopes.size > 1,
      scripts: group.map((x) => ({
        id: x.id,
        name: x.name,
        folder: x.folder,
        scope: x.scope,
        enabled: x.enabled,
      })),
    });
  }

  // 2) 同名版本共存（去版本号/副本后缀后相同）
  const baseNameGroups = new Map();
  for (const it of list) {
    const base = normalizeBaseName(it.name);
    if (base.length < 2) continue;
    if (!baseNameGroups.has(base)) baseNameGroups.set(base, []);
    baseNameGroups.get(base).push(it);
  }
  const nameVersionPairs = [];
  for (const [base, group] of baseNameGroups.entries()) {
    if (group.length < 2) continue;
    const allSameSha =
      group.every((x) => /^[a-f0-9]{64}$/i.test(String(x.sourceSha256 || ""))) &&
      new Set(group.map((x) => x.sourceSha256)).size === 1;
    if (allSameSha) continue;
    nameVersionPairs.push({
      baseName: base,
      scripts: group.map((x) => ({
        id: x.id,
        name: x.name,
        folder: x.folder,
        scope: x.scope,
        enabled: x.enabled,
      })),
    });
  }

  // 2.5) 同远程 GitHub 仓库多启动器/多版本共存
  const repoGroups = new Map();
  for (const it of list) {
    const repos = Array.isArray(it.remoteRepos) ? it.remoteRepos : extractRemoteRepos(it.rawText || "");
    for (const repo of repos) {
      if (!repoGroups.has(repo)) repoGroups.set(repo, []);
      repoGroups.get(repo).push(it);
    }
  }
  const repoDuplicates = [];
  for (const [repo, group] of repoGroups.entries()) {
    // 若全部是同仓库且名字都不同的不同脚本（如 StageDog/tavern_resource 集合仓库），只在名称含 bootstrap/loader/纯版本号 或至少 2 个是远程加载器时提示
    const unique = Array.from(new Map(group.map((x) => [x.id || `${x.folder}::${x.name}`, x])).values());
    if (unique.length < 2) continue;
    const loaderHits = unique.filter((x) => {
      const nm = String(x.name || "");
      const src = String(x.rawText || "");
      return (
        /bootstrap|loader|^\s*v?\d+(?:\.\d+){1,3}\s*$/i.test(nm) ||
        /\/(?:loader\/latest\.json|channels\/test\.json|remote-loader)/i.test(src) ||
        /(?:permanent\s+(?:remote\s+)?bootstrap|remote\s+loader|永久远程更新链|固定启动器)/i.test(src.slice(0, 500))
      );
    });
    if (loaderHits.length >= 2) {
      repoDuplicates.push({
        repo,
        scripts: loaderHits.map((x) => ({
          id: x.id,
          name: x.name,
          folder: x.folder,
          scope: x.scope,
          enabled: x.enabled,
        })),
      });
    }
  }

  // 3) 代码相似（4-gram Shingle Jaccard 相似度）
  const similarPairs = [];
  const shingleRecords = list
    .filter((x) => !x.isUnpackedBlackbox && String(x.rawText || "").length >= 260)
    .map((x) => ({ item: x, shingles: buildShingleSet(x.rawText) }))
    .filter((x) => x.shingles.size >= 12);

  for (let i = 0; i < shingleRecords.length; i++) {
    for (let j = i + 1; j < shingleRecords.length; j++) {
      const a = shingleRecords[i];
      const b = shingleRecords[j];
      if (a.item.sourceSha256 && a.item.sourceSha256 === b.item.sourceSha256) continue;
      const lenRatio = Math.min(a.item.rawText.length, b.item.rawText.length) / Math.max(a.item.rawText.length, b.item.rawText.length);
      if (lenRatio < 0.35) continue;
      const sim = jaccardSimilarity(a.shingles, b.shingles);
      if (sim >= 0.55) {
        similarPairs.push({
          similarity: Number(sim.toFixed(2)),
          percent: Math.round(sim * 100),
          scripts: [
            { id: a.item.id, name: a.item.name, folder: a.item.folder, scope: a.item.scope, enabled: a.item.enabled },
            { id: b.item.id, name: b.item.name, folder: b.item.folder, scope: b.item.scope, enabled: b.item.enabled },
          ],
        });
      }
    }
  }
  similarPairs.sort((a, b) => b.similarity - a.similarity);

  // 4) 功能撞车 / 兼容冲突
  const conflictGroups = [];
  for (const rule of CONFLICT_RULES) {
    const matched = list.filter((it) => it.report && rule.match({ ...it.report, _categoryId: it.categoryId }));
    if (matched.length < 2) continue;
    conflictGroups.push({
      id: rule.id,
      label: rule.label,
      hint: rule.hint,
      severity: rule.severity,
      scripts: matched.map((x) => ({
        id: x.id,
        name: x.name,
        folder: x.folder,
        scope: x.scope,
        enabled: x.enabled,
      })),
    });
  }

  return {
    exactDuplicates,
    nameVersionPairs,
    repoDuplicates,
    similarPairs: similarPairs.slice(0, 20),
    conflictGroups,
  };
}

export function applyMoveMapToTrees(currentTrees, moveMap, { onlyTopLevel = true } = {}) {
  const srcTrees = Array.isArray(currentTrees) ? cloneJsonSafe(currentTrees) : [];
  const beforeCount = countScriptsInTrees(srcTrees);
  const beforeIds = collectScriptIds(srcTrees);

  const folderByName = new Map();
  const keptTopLevel = [];
  const movedBuckets = new Map();
  const createdFolderNames = [];
  let movedCount = 0;

  for (let i = 0; i < srcTrees.length; i++) {
    const node = srcTrees[i];
    if (!node || typeof node !== "object") continue;
    if (isFolderNode(node)) {
      const fName = String(node.name || "未命名脚本包");
      const copiedChildren = Array.isArray(node.scripts) ? node.scripts : [];
      if (!onlyTopLevel) {
        const remaining = [];
        for (let j = 0; j < copiedChildren.length; j++) {
          const child = copiedChildren[j];
          const key = getScriptStableKey(child, j);
          const target = (child?.id && moveMap.get(`id:${String(child.id)}`)) || moveMap.get(key);
          if (isScriptNode(child) && target && target.name && target.name !== fName) {
            if (!movedBuckets.has(target.name)) movedBuckets.set(target.name, { meta: target, scripts: [] });
            movedBuckets.get(target.name).scripts.push(child);
            movedCount += 1;
          } else {
            remaining.push(child);
          }
        }
        node.scripts = remaining;
      }
      if (node.enabled !== false && !folderByName.has(fName)) folderByName.set(fName, node);
      keptTopLevel.push(node);
    } else if (isScriptNode(node)) {
      const key = getScriptStableKey(node, i);
      const target = (node.id && moveMap.get(`id:${String(node.id)}`)) || moveMap.get(key);
      if (target && target.name) {
        if (!movedBuckets.has(target.name)) movedBuckets.set(target.name, { meta: target, scripts: [] });
        movedBuckets.get(target.name).scripts.push(node);
        movedCount += 1;
      } else {
        keptTopLevel.push(node);
      }
    } else {
      keptTopLevel.push(node);
    }
  }

  const newFolders = [];
  const orderedBucketEntries = Array.from(movedBuckets.entries()).sort((a, b) => {
    const idxA = BUTLER_CATEGORIES.findIndex((c) => c.name === a[0]);
    const idxB = BUTLER_CATEGORIES.findIndex((c) => c.name === b[0]);
    return (idxA === -1 ? 999 : idxA) - (idxB === -1 ? 999 : idxB);
  });

  for (const [folderName, bucket] of orderedBucketEntries) {
    if (bucket.scripts.length === 0) continue;
    const reusableName = resolveReusableFolderName(folderName, folderByName);
    if (reusableName) {
      const existing = folderByName.get(reusableName);
      if (!Array.isArray(existing.scripts)) existing.scripts = [];
      existing.scripts.push(...bucket.scripts);
    } else {
      const hasDisabledSameName = keptTopLevel.some((n) => isFolderNode(n) && String(n.name || "") === folderName && n.enabled === false);
      const finalName = hasDisabledSameName ? `${folderName}（整理）` : folderName;
      const cat = bucket.meta || CATEGORY_BY_NAME.get(folderName) || {};
      const folderNode = {
        type: "folder",
        enabled: true,
        name: finalName,
        id: makeFolderId(),
        icon: cat.icon || "fa-solid fa-folder",
        color: cat.color || "#60a5fa",
        scripts: bucket.scripts,
      };
      newFolders.push(folderNode);
      createdFolderNames.push(finalName);
    }
  }

  const result = [...keptTopLevel, ...newFolders];
  const afterCount = countScriptsInTrees(result);
  const afterIds = collectScriptIds(result);

  if (afterCount !== beforeCount) {
    throw new Error(`安全校验中止：整理前后脚本数量不一致（${beforeCount} → ${afterCount}）`);
  }
  for (const id of beforeIds) {
    if (!afterIds.has(id)) {
      throw new Error(`安全校验中止：发现脚本 ID 丢失（${id}）`);
    }
  }

  return {
    trees: result,
    movedCount,
    createdFolders: createdFolderNames,
    totalScripts: afterCount,
  };
}

export function buildOrganizationPlan({
  radarReport = null,
  globalTrees = null,
  onlyTopLevel = true,
  groupDisabledSeparately = true,
} = {}) {
  const { byId, byNameFolder, searchByNameFolder } = buildReportLookup(radarReport);
  const hasGlobalTrees = Array.isArray(globalTrees);

  // 全来源分析项（用于重复/相似/冲突检测）
  const relationItems = [];
  const planItems = [];
  const moveMap = new Map();

  if (hasGlobalTrees) {
    const flatGlobal = flattenWithScopeInfo(globalTrees, "global");
    for (let i = 0; i < flatGlobal.length; i++) {
      const g = flatGlobal[i];
      const nfKey = `${g.folder}::${g.name}`;
      const report = (g.id && byId.get(g.id)) || byNameFolder.get(nfKey) || null;
      const cls = classifySingleScript(
        report,
        {
          name: g.name,
          info: g.info,
          rawText: g.content,
          rawEnabled: g.rawEnabled,
        },
        { groupDisabledSeparately }
      );
      const riskBadges = extractRiskBadges(report);
      const isUnpackedBlackbox = Boolean(report?.blackboxInfo && report.blackboxInfo.status !== "unpacked");

      let action = "move";
      let targetFolder = cls.categoryName;
      let skipReason = "";
      if (cls.protected) {
        action = "keep_protected";
        targetFolder = g.folder;
        skipReason = cls.protectedReason;
      } else if (onlyTopLevel && g.inFolder) {
        action = "keep_in_folder";
        targetFolder = g.folder;
        skipReason = "已在现有文件夹内，默认不拆散";
      } else if (g.inFolder && g.folder === cls.categoryName) {
        action = "stay";
        targetFolder = g.folder;
      }

      if (action === "move") {
        const key = g.id ? `id:${g.id}` : getScriptStableKey(g.node, i);
        moveMap.set(key, { name: cls.categoryName, icon: cls.icon, color: cls.color, id: cls.categoryId });
      }

      const item = {
        id: g.id,
        name: g.name,
        scope: "global",
        currentFolder: g.folder,
        inFolder: g.inFolder,
        enabled: g.enabled,
        rawEnabled: g.rawEnabled,
        categoryId: cls.categoryId,
        categoryName: cls.categoryName,
        icon: cls.icon,
        color: cls.color,
        confidence: cls.confidence,
        reasons: cls.reasons,
        protected: cls.protected,
        skipReason,
        action,
        targetFolder,
        riskBadges,
        sourceSha256: report?.sourceSha256 || "",
        remoteRepos: cls.remoteRepos || [],
        rawText: g.content,
        isUnpackedBlackbox,
        report,
      };
      planItems.push(item);
      relationItems.push(item);
    }
  }

  // 把非全局（预设 / 角色）脚本也纳入关系与建议视图（只读，不进 moveMap）
  const seenGlobalIds = new Set(planItems.filter((x) => x.id).map((x) => x.id));
  const seenGlobalNF = new Set(planItems.map((x) => `${x.currentFolder}::${x.name}`));
  const nonGlobalAdvice = [];
  for (const r of Array.isArray(radarReport?.allScriptReports) ? radarReport.allScriptReports : []) {
    const scope = inferScopeFromOrigin(r.origin);
    if (hasGlobalTrees && scope === "global") continue;
    if (hasGlobalTrees && r.id && seenGlobalIds.has(String(r.id))) continue;
    const nfKey = `${r.folder}::${r.name}`;
    if (hasGlobalTrees && seenGlobalNF.has(nfKey)) continue;
    const idxHit = searchByNameFolder.get(nfKey);
    const rawText = idxHit?.rawText || "";
    const cls = classifySingleScript(
      r,
      { name: r.name, info: r.info || "", rawText, rawEnabled: r.enabled },
      { groupDisabledSeparately }
    );
    const riskBadges = extractRiskBadges(r);
    const adviceItem = {
      id: String(r.id || ""),
      name: String(r.name || "未命名脚本"),
      scope,
      currentFolder: String(r.folder || "(顶层独立脚本)"),
      enabled: Boolean(r.enabled),
      categoryId: cls.categoryId,
      categoryName: cls.categoryName,
      confidence: cls.confidence,
      reasons: cls.reasons,
      riskBadges,
      sourceSha256: r.sourceSha256 || "",
      remoteRepos: cls.remoteRepos || [],
      rawText,
      isUnpackedBlackbox: Boolean(r.blackboxInfo && r.blackboxInfo.status !== "unpacked"),
      report: r,
    };
    nonGlobalAdvice.push(adviceItem);
    relationItems.push(adviceItem);
    if (!hasGlobalTrees) {
      planItems.push({
        ...adviceItem,
        inFolder: r.folder && r.folder !== "(顶层独立脚本)",
        rawEnabled: Boolean(r.enabled),
        icon: cls.icon,
        color: cls.color,
        protected: cls.protected,
        skipReason: hasGlobalTrees ? "" : "未获取到可写脚本树，仅提供只读建议",
        action: "advice_only",
        targetFolder: cls.categoryName,
      });
    }
  }

  const relations = analyzeScriptRelations(relationItems);

  const existingFolders = hasGlobalTrees
    ? globalTrees.filter(isFolderNode).map((f) => ({
        name: String(f.name || "未命名脚本包"),
        enabled: f.enabled !== false,
        scriptCount: countScriptsInTrees(f.scripts || []),
      }))
    : [];
  const existingEnabledFolderMap = new Map(
    existingFolders.filter((f) => f.enabled).map((f) => [f.name, true])
  );
  const folderPreviewMap = new Map();
  for (const it of planItems) {
    if (it.action !== "move") continue;
    if (!folderPreviewMap.has(it.targetFolder)) {
      folderPreviewMap.set(it.targetFolder, {
        name: it.targetFolder,
        icon: it.icon,
        color: it.color,
        categoryId: it.categoryId,
        isExisting: Boolean(resolveReusableFolderName(it.targetFolder, existingEnabledFolderMap)),
        scripts: [],
        highRiskCount: 0,
      });
    }
    const bucket = folderPreviewMap.get(it.targetFolder);
    bucket.scripts.push({
      id: it.id,
      name: it.name,
      from: it.currentFolder,
      enabled: it.rawEnabled,
      confidence: it.confidence,
      reasons: it.reasons,
      riskBadges: it.riskBadges,
    });
    if (it.riskBadges.some((b) => b.kind === "critical" || b.kind === "high")) {
      bucket.highRiskCount += 1;
    }
  }

  const folderSuggestions = Array.from(folderPreviewMap.values()).sort((a, b) => {
    const idxA = BUTLER_CATEGORIES.findIndex((c) => c.name === a.name);
    const idxB = BUTLER_CATEGORIES.findIndex((c) => c.name === b.name);
    return (idxA === -1 ? 999 : idxA) - (idxB === -1 ? 999 : idxB);
  });

  const moveItems = planItems.filter((x) => x.action === "move");
  const protectedItems = planItems.filter((x) => x.action === "keep_protected");
  const keptInFolderItems = planItems.filter((x) => x.action === "keep_in_folder" || x.action === "stay");

  const stripHeavy = ({ rawText, report, ...rest }) => rest;

  const riskSummary = {
    totalAnalyzed: relationItems.length,
    globalCount: hasGlobalTrees ? planItems.length : 0,
    nonGlobalAdviceCount: nonGlobalAdvice.length,
    moveCount: moveItems.length,
    newFolderCount: folderSuggestions.filter((f) => !f.isExisting).length,
    reusedFolderCount: folderSuggestions.filter((f) => f.isExisting).length,
    protectedCount: protectedItems.length,
    keptInFolderCount: keptInFolderItems.length,
    highPerfCount: relationItems.filter((x) => x.riskBadges.some((b) => b.kind === "critical" || b.kind === "high")).length,
    compatSecCount: relationItems.filter((x) => x.riskBadges.some((b) => b.kind === "compat" || b.kind === "security")).length,
    exactDupGroups: relations.exactDuplicates.length,
    nameVersionGroups: relations.nameVersionPairs.length,
    repoDupGroups: relations.repoDuplicates.length,
    similarPairCount: relations.similarPairs.length,
    conflictGroupCount: relations.conflictGroups.length,
  };

  return {
    generatedAt: new Date().toISOString(),
    options: {
      onlyTopLevel: Boolean(onlyTopLevel),
      groupDisabledSeparately: Boolean(groupDisabledSeparately),
    },
    hasWritableTree: hasGlobalTrees,
    summary: riskSummary,
    existingFolders,
    folderSuggestions,
    items: planItems.map(stripHeavy),
    nonGlobalAdvice: nonGlobalAdvice.map(stripHeavy),
    protectedItems: protectedItems.map(stripHeavy),
    relations,
    _moveMapEntries: Array.from(moveMap.entries()),
  };
}

export function buildButlerMarkdown(plan) {
  if (!plan) return "尚未生成酒馆助手脚本执事整理建议。";
  const s = plan.summary || {};
  const lines = [
    `# 🧹 酒馆助手脚本执事 · 整理建议报告`,
    ``,
    `- 生成时间：${plan.generatedAt || new Date().toISOString()}`,
    `- 覆盖脚本：共 ${s.totalAnalyzed || 0} 个（全局 ${s.globalCount || 0} 个 · 预设/角色只读建议 ${s.nonGlobalAdviceCount || 0} 个）`,
    `- 预计移动：${s.moveCount || 0} 个（新建文件夹 ${s.newFolderCount || 0} 个 · 复用已有 ${s.reusedFolderCount || 0} 个 · 保护跳过 ${s.protectedCount || 0} 个 · 保留原文件夹 ${s.keptInFolderCount || 0} 个）`,
    `- 风险与重复：高危性能 ${s.highPerfCount || 0} · 兼容/安全 ${s.compatSecCount || 0} · 完全重复 ${s.exactDupGroups || 0} 组 · 同名版本 ${s.nameVersionGroups || 0} 组 · 同仓库启动器 ${s.repoDupGroups || 0} 组 · 代码相似 ${s.similarPairCount || 0} 对 · 功能冲突 ${s.conflictGroupCount || 0} 组`,
    ``,
  ];

  if (plan.existingFolders?.length) {
    lines.push(`## 📂 保留的现有自定义文件夹（默认不拆散）`);
    for (const ef of plan.existingFolders) {
      lines.push(`- ${ef.name}（${ef.scriptCount} 个${ef.enabled ? "" : " · 文件夹关闭"}）`);
    }
    lines.push("");
  }

  if (plan.folderSuggestions?.length) {
    lines.push(`## 📁 建议文件夹分组（仅全局脚本可一键整理）`);
    for (const f of plan.folderSuggestions) {
      lines.push(`### ${f.name}（${f.scripts.length} 个${f.isExisting ? " · 复用现有文件夹" : " · 新建"}）`);
      for (const sc of f.scripts) {
        const badgeTxt = sc.riskBadges?.length ? ` [${sc.riskBadges.map((b) => b.label).join("/")}]` : "";
        const stateTxt = sc.enabled ? "" : "（关闭）";
        lines.push(`- ${sc.name}${stateTxt}${badgeTxt} ← ${sc.from}｜依据：${(sc.reasons || []).join("；")}`);
      }
      lines.push("");
    }
  }

  const rel = plan.relations || {};
  if (rel.exactDuplicates?.length) {
    lines.push(`## 👯 完全重复 / 同源改名脚本`);
    for (const d of rel.exactDuplicates) {
      lines.push(`- SHA-256 \`${d.sha256}…\`${d.crossScope ? "（跨来源）" : ""}：${d.scripts.map((x) => `${x.scope}:${x.folder}→${x.name}${x.enabled ? "" : "(关)"}`).join("、")}`);
    }
    lines.push("");
  }
  if (rel.nameVersionPairs?.length) {
    lines.push(`## 🏷️ 疑似同名新旧版本共存`);
    for (const d of rel.nameVersionPairs) {
      lines.push(`- 基名「${d.baseName}」：${d.scripts.map((x) => `${x.name}${x.enabled ? "" : "(关)"}`).join("、")}`);
    }
    lines.push("");
  }
  if (rel.repoDuplicates?.length) {
    lines.push(`## 🚀 同仓库多启动器 / 加载器共存`);
    for (const d of rel.repoDuplicates) {
      lines.push(`- 仓库 \`${d.repo}\`：${d.scripts.map((x) => `${x.name}${x.enabled ? "" : "(关)"}`).join("、")}`);
    }
    lines.push("");
  }
  if (rel.similarPairs?.length) {
    lines.push(`## 🔍 代码高度相似脚本`);
    for (const p of rel.similarPairs) {
      lines.push(`- 相似度 ${p.percent}%：${p.scripts.map((x) => `${x.name}${x.enabled ? "" : "(关)"}`).join(" ↔ ")}`);
    }
    lines.push("");
  }
  if (rel.conflictGroups?.length) {
    lines.push(`## ⚠️ 功能重叠 / 兼容冲突提醒`);
    for (const c of rel.conflictGroups) {
      lines.push(`- **${c.label}**：${c.hint}（涉及：${c.scripts.map((x) => x.name).join("、")}）`);
    }
    lines.push("");
  }
  if (plan.protectedItems?.length) {
    lines.push(`## 🔒 受保护 · 原样保留不移动`);
    for (const it of plan.protectedItems) {
      lines.push(`- ${it.name}：${it.skipReason}`);
    }
    lines.push("");
  }
  lines.push(`> 执事绝不删除或禁用任何脚本，不改变脚本原本开关状态；一键整理前会校验总数与 ID 并保留撤销快照。`);
  return lines.join("\n");
}

export function createScriptButler({
  win = typeof window !== "undefined" ? window : globalThis,
  blackholeRadar = null,
  storageKey = "freesia-turbo-script-butler-snapshot-v1",
  readGlobalTrees = null,
  writeGlobalTrees = null,
} = {}) {
  let memorySnapshot = null;

  function loadSnapshotFromStorage() {
    if (memorySnapshot) return memorySnapshot;
    try {
      const raw = win?.localStorage?.getItem?.(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.trees)) {
          memorySnapshot = { ...parsed, storageType: "localStorage" };
          return memorySnapshot;
        }
      }
    } catch (_) {}
    return null;
  }

  function saveSnapshot(trees) {
    const snap = {
      savedAt: new Date().toISOString(),
      scriptCount: countScriptsInTrees(trees),
      trees: cloneJsonSafe(trees),
      storageType: "memory",
    };
    memorySnapshot = snap;
    let storageWarning = "";
    try {
      if (win?.localStorage?.setItem) {
        win.localStorage.setItem(storageKey, JSON.stringify(snap));
        snap.storageType = "localStorage";
      }
    } catch (_) {
      storageWarning = "脚本总体积超过浏览器 localStorage 配额，撤销快照仅在当前页面会话内存中保留；刷新前建议点击「导出备份」";
    }
    return { snapshot: snap, storageWarning };
  }

  async function readTreesDefault() {
    if (typeof readGlobalTrees === "function") {
      return await readGlobalTrees();
    }
    const getter = win?.TavernHelper?.getScriptTrees || win?.getScriptTrees;
    if (typeof getter !== "function") {
      throw new Error("未检测到酒馆助手 getScriptTrees API，请确认已安装并启用酒馆助手（JS-Slash-Runner）");
    }
    const res = await getter({ type: "global" });
    if (!Array.isArray(res)) {
      throw new Error("getScriptTrees({ type: 'global' }) 返回值不是有效脚本数组");
    }
    return res;
  }

  function getWriteApi() {
    const th = win?.TavernHelper;
    const updater = th?.updateScriptTreesWith || win?.updateScriptTreesWith;
    const replacer = th?.replaceScriptTrees || win?.replaceScriptTrees;
    return { updater, replacer };
  }

  function canWrite() {
    if (typeof writeGlobalTrees === "function") return true;
    const { updater, replacer } = getWriteApi();
    return typeof updater === "function" || typeof replacer === "function";
  }

  async function applyUpdater(updaterFn) {
    if (typeof writeGlobalTrees === "function") {
      const current = await readTreesDefault();
      const next = updaterFn(current);
      await writeGlobalTrees(next);
      return next;
    }
    const { updater, replacer } = getWriteApi();
    if (typeof updater === "function") {
      return await updater(updaterFn, { type: "global" });
    }
    if (typeof replacer === "function") {
      const current = await readTreesDefault();
      const next = updaterFn(current);
      return await replacer(next, { type: "global" });
    }
    throw new Error("未检测到酒馆助手 updateScriptTreesWith / replaceScriptTrees API，无法执行一键整理");
  }

  async function analyze({
    radarReport = null,
    onlyTopLevel = true,
    groupDisabledSeparately = true,
    resolveRemoteScripts = false,
    recentRecords = null,
  } = {}) {
    let rep = radarReport;
    if (!rep && blackholeRadar?.scanBlackholes) {
      rep = await blackholeRadar.scanBlackholes({
        recentRecords,
        resolveRemoteScripts: Boolean(resolveRemoteScripts),
      });
    }
    let globalTrees = null;
    let treeReadError = "";
    try {
      globalTrees = await readTreesDefault();
    } catch (err) {
      treeReadError = String(err?.message || err);
    }
    const plan = buildOrganizationPlan({
      radarReport: rep,
      globalTrees,
      onlyTopLevel,
      groupDisabledSeparately,
    });
    return {
      plan,
      radarReport: rep,
      treeReadError,
      canWrite: canWrite() && Array.isArray(globalTrees),
    };
  }

  async function applyPlan(plan) {
    if (!plan || !Array.isArray(plan._moveMapEntries) || plan._moveMapEntries.length === 0) {
      return { ok: false, reason: "no_moves", message: "当前没有需要移动的脚本" };
    }
    if (!canWrite()) {
      return {
        ok: false,
        reason: "api_unavailable",
        message: "未检测到酒馆助手写入 API（updateScriptTreesWith），无法执行一键整理",
      };
    }

    const beforeTrees = await readTreesDefault();
    const { storageWarning } = saveSnapshot(beforeTrees);
    const moveMap = new Map(plan._moveMapEntries);
    const onlyTopLevel = Boolean(plan.options?.onlyTopLevel ?? true);
    let outcome = null;

    await applyUpdater((liveTrees) => {
      const applied = applyMoveMapToTrees(liveTrees, moveMap, { onlyTopLevel });
      outcome = applied;
      return applied.trees;
    });

    return {
      ok: true,
      movedCount: outcome?.movedCount || 0,
      createdFolders: outcome?.createdFolders || [],
      totalScripts: outcome?.totalScripts || countScriptsInTrees(beforeTrees),
      storageWarning,
      message: `已安全整理 ${outcome?.movedCount || 0} 个全局脚本${outcome?.createdFolders?.length ? `，新建 ${outcome.createdFolders.length} 个文件夹` : ""}（可随时一键撤销）`,
    };
  }

  async function undoLastApply() {
    const snap = loadSnapshotFromStorage();
    if (!snap || !Array.isArray(snap.trees)) {
      return { ok: false, reason: "no_snapshot", message: "没有找到可恢复的整理前快照" };
    }
    if (!canWrite()) {
      return { ok: false, reason: "api_unavailable", message: "未检测到酒馆助手写入 API，无法撤销" };
    }
    const restoreTrees = cloneJsonSafe(snap.trees);
    await applyUpdater(() => restoreTrees);
    return {
      ok: true,
      savedAt: snap.savedAt,
      scriptCount: countScriptsInTrees(restoreTrees),
      message: `已还原至 ${snap.savedAt} 的整理前目录结构（共 ${countScriptsInTrees(restoreTrees)} 个脚本）`,
    };
  }

  function getSnapshotInfo() {
    const snap = loadSnapshotFromStorage();
    if (!snap) return { hasSnapshot: false, savedAt: null, scriptCount: 0, storageType: null };
    return {
      hasSnapshot: true,
      savedAt: snap.savedAt,
      scriptCount: snap.scriptCount ?? countScriptsInTrees(snap.trees),
      storageType: snap.storageType || "memory",
    };
  }

  async function exportSnapshotJson() {
    const snap = loadSnapshotFromStorage();
    if (snap && Array.isArray(snap.trees)) {
      return JSON.stringify({ exportedAt: new Date().toISOString(), kind: "butler-pre-reorg-snapshot", ...snap }, null, 2);
    }
    const current = await readTreesDefault();
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        kind: "global-script-trees-backup",
        scriptCount: countScriptsInTrees(current),
        trees: current,
      },
      null,
      2
    );
  }

  return {
    analyze,
    applyPlan,
    undoLastApply,
    getSnapshotInfo,
    exportSnapshotJson,
    canWrite,
  };
}
