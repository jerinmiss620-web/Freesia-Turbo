import test from "node:test";
import assert from "node:assert/strict";
import {
  BUTLER_CATEGORIES,
  classifySingleScript,
  analyzeScriptRelations,
  applyMoveMapToTrees,
  buildOrganizationPlan,
  buildButlerMarkdown,
  createScriptButler,
  countScriptsInTrees,
} from "../modules/script-butler.js";
import { createBlackholeRadar } from "../modules/blackhole-radar.js";

function makeScript(id, name, content, extra = {}) {
  return {
    type: "script",
    id,
    name,
    enabled: extra.enabled !== undefined ? extra.enabled : true,
    content,
    info: extra.info || "",
    button: extra.button || { enabled: false, buttons: [] },
    data: extra.data || {},
  };
}

function makeFolder(id, name, scripts, enabled = true) {
  return {
    type: "folder",
    id,
    name,
    enabled,
    icon: "fa-solid fa-folder",
    color: "#60a5fa",
    scripts,
  };
}

test("classifySingleScript categorizes common Tavern Helper script archetypes accurately", () => {
  const ui = classifySingleScript(
    { backdropCount: 2, fontAnalysis: { hasExternalFont: true }, eventSubscriptions: [] },
    { name: "粉樱毛玻璃主题", rawText: ".chat{backdrop-filter:blur(8px)}", rawEnabled: true }
  );
  assert.equal(ui.categoryId, "ui_theme");

  const panel = classifySingleScript(
    { bundleInfo: { buttonEventCount: 3, isMultiBundle: true }, eventSubscriptions: [] },
    { name: "柏柏小手机", rawText: "getButtonEvent('open_phone')", rawEnabled: true }
  );
  assert.equal(panel.categoryId, "panel_frontend");

  const preset = classifySingleScript(
    { eventSubscriptions: [{ events: ["PRESET_CHANGED"] }] },
    { name: "预设词条联动", rawText: "prompt_order; savePreset()", rawEnabled: true }
  );
  assert.equal(preset.categoryId, "preset_prompt");

  const chat = classifySingleScript(
    { eventSubscriptions: [{ events: ["MESSAGE_RECEIVED"] }] },
    { name: "MVU 变量助手", rawText: "updateMessageBlock(); initvar;", rawEnabled: true }
  );
  assert.equal(chat.categoryId, "chat_media_data");

  const tool = classifySingleScript(
    { isLikelyOnDemandTool: true, eventSubscriptions: [] },
    { name: "正则编辑器", rawText: "CodeMirror.fromTextArea()", rawEnabled: true }
  );
  assert.equal(tool.categoryId, "utility_tool");

  const remote = classifySingleScript(
    { remoteLoaderInfo: { urls: ["https://cdn.jsdelivr.net/gh/foo/bar.js"] }, eventSubscriptions: [] },
    { name: "神秘脚本", rawText: "import('https://cdn.jsdelivr.net/gh/foo/bar.js')", rawEnabled: true }
  );
  assert.equal(remote.categoryId, "remote_blackbox");

  const disabled = classifySingleScript(
    { eventSubscriptions: [] },
    { name: "旧脚本", rawText: "console.log(1)", rawEnabled: false },
    { groupDisabledSeparately: true }
  );
  assert.equal(disabled.categoryId, "disabled_archive");

  const unknown = classifySingleScript(
    { eventSubscriptions: [] },
    { name: "xyz123", rawText: "const a = 1;", rawEnabled: true }
  );
  assert.equal(unknown.categoryId, "uncategorized");
});

test("classifySingleScript protects @bp-mod submodules and parent script-tree managers", () => {
  const mod = classifySingleScript(
    { executionState: { canBeInvokedOnDemandByParent: false }, eventSubscriptions: [] },
    { name: "子模块A", rawText: "/*@bp-mod:alpha*/\nconsole.log('sub')", rawEnabled: false }
  );
  assert.equal(mod.protected, true);
  assert.notEqual(mod.categoryId, "disabled_archive");

  const onDemand = classifySingleScript(
    { executionState: { canBeInvokedOnDemandByParent: true }, eventSubscriptions: [] },
    { name: "子模块B", rawText: "console.log('sub')", rawEnabled: false }
  );
  assert.equal(onDemand.protected, true);

  const manager = classifySingleScript(
    { eventSubscriptions: [] },
    { name: "脚本管家", rawText: "TavernHelper.updateScriptTreesWith(x => x)", rawEnabled: true }
  );
  assert.equal(manager.protected, true);
});

test("analyzeScriptRelations finds exact duplicates, version coexistence, similar code, and conflicts", () => {
  const sha = "a".repeat(64);
  const sharedBody = Array.from({ length: 40 }, (_, i) => `function stepTask${i}(chatPayload, messageIndex) { const value${i} = chatPayload + messageIndex; return value${i}; }`).join("\n");
  const variantBody = sharedBody + "\nfunction extraHelper(x) { return x + 1; }";

  const items = [
    {
      id: "1", name: "美化A", folder: "(顶层独立脚本)", scope: "global", enabled: true,
      sourceSha256: sha, rawText: "console.log(1)", isUnpackedBlackbox: false,
      report: { enabled: true, backdropCount: 1, compatibilityRisk: { tags: ["常驻替换 window.fetch"] }, performanceRisk: { tags: [] }, securityRisk: { tags: [] } },
    },
    {
      id: "2", name: "美化A_副本", folder: "包1", scope: "preset", enabled: false,
      sourceSha256: sha, rawText: "console.log(1)", isUnpackedBlackbox: false,
      report: { enabled: false, backdropCount: 0, compatibilityRisk: { tags: [] }, performanceRisk: { tags: [] }, securityRisk: { tags: [] } },
    },
    {
      id: "3", name: "聊天助手 v1.0", folder: "(顶层独立脚本)", scope: "global", enabled: false,
      sourceSha256: "b".repeat(64), rawText: sharedBody, isUnpackedBlackbox: false,
      report: { enabled: false, backdropCount: 0, compatibilityRisk: { tags: [] }, performanceRisk: { tags: [] }, securityRisk: { tags: [] } },
    },
    {
      id: "4", name: "聊天助手 v2.1", folder: "(顶层独立脚本)", scope: "global", enabled: true,
      sourceSha256: "c".repeat(64), rawText: variantBody, isUnpackedBlackbox: false,
      report: { enabled: true, backdropCount: 2, compatibilityRisk: { tags: ["常驻替换 window.fetch"] }, performanceRisk: { tags: ["切聊全量扫楼"] }, securityRisk: { tags: [] } },
    },
  ];

  const rel = analyzeScriptRelations(items);
  assert.equal(rel.exactDuplicates.length, 1);
  assert.equal(rel.exactDuplicates[0].crossScope, true);
  assert.equal(rel.nameVersionPairs.length, 1);
  assert.equal(rel.similarPairs.length, 1);
  assert.ok(rel.similarPairs[0].percent >= 80);
  const conflictIds = rel.conflictGroups.map((g) => g.id);
  assert.ok(conflictIds.includes("fetch_override"));
  // backdrop_stack 仅针对 ui_theme 类别，避免普通工具弹窗误报
  assert.ok(!conflictIds.includes("backdrop_stack"));
});

test("v2 rules decouple UI skin backdrop-filter, detect bootstraps, cluster CJK titles & remote loader repos", () => {
  // 1) 带 backdrop-filter 的功能脚本不应误分进 ui_theme
  const promptHelper = classifySingleScript(
    { backdropCount: 2, eventSubscriptions: [] },
    { name: "Freesia · 提示侠 v6.18.2", info: "修正条目设置行", rawText: ".p{backdrop-filter:blur(6px)} savePreset(); trigger-controls;" }
  );
  assert.equal(promptHelper.categoryId, "preset_prompt");

  const mobileEdit = classifySingleScript(
    { backdropCount: 1, eventSubscriptions: [] },
    { name: "Freesia Mobile Edit · 移动端消息编辑优化 v1.3.3", info: "外观弹窗支持毛玻璃", rawText: ".m{backdrop-filter:blur(4px)}" }
  );
  assert.equal(mobileEdit.categoryId, "chat_media_data");

  const wallpaper = classifySingleScript(
    { bundleInfo: { buttonEventCount: 1 }, eventSubscriptions: [] },
    { name: "🎨 主题壁纸绑定 (终极存储版) v4.2", info: "背景面板多选绑定", rawText: "getButtonEvent('bg')" }
  );
  assert.equal(wallpaper.categoryId, "ui_theme");

  // 2) 纯版本号命名的 TLE bootstrap 应归入 remote_blackbox（哪怕处于关闭状态）
  const verLoader = classifySingleScript(
    { eventSubscriptions: [] },
    {
      name: "2.0.12",
      rawEnabled: false,
      rawText: "// Tavern Layout Engine · Permanent Remote Bootstrap\nconst u = 'https://raw.githubusercontent.com/jerinmiss620-web/Tavern-Layout-Engine/abc/loader/latest.json';",
    }
  );
  assert.equal(verLoader.categoryId, "remote_blackbox");

  // 3) 注释/普通文本里出现单个 "bootstrap" 不应误判为远程启动器
  const coverHelper = classifySingleScript(
    { backdropCount: 1, fontAnalysis: { hasExternalFont: true }, eventSubscriptions: [] },
    { name: "Freesia 覆盖侠 v1.88.26", info: "切换主题预览", rawText: "function bootstrapPanel() {} @font-face{}" }
  );
  assert.equal(coverHelper.categoryId, "ui_theme");

  // 4) 中文 · 主标题聚类抓出「小松鼠的世界书布局」，但不会误把「Freesia · xxx」聚在一起；
  //    同仓库加载器聚类抓出 TLE 三个启动器，但跳过 StageDog 通用集合仓库
  const rel = analyzeScriptRelations([
    { id: "w1", name: "小松鼠的世界书布局 · 分离标签搜索修复版", folder: "小松鼠定制", scope: "global", enabled: false, sourceSha256: "1".repeat(64), rawText: "" },
    { id: "w2", name: "小松鼠的世界书布局 · 双端优化终版", folder: "小松鼠定制", scope: "global", enabled: false, sourceSha256: "2".repeat(64), rawText: "" },
    { id: "f1", name: "Freesia · 提示侠", folder: "(顶层独立脚本)", scope: "global", enabled: true, sourceSha256: "3".repeat(64), rawText: "" },
    { id: "f2", name: "Freesia · 覆盖侠", folder: "(顶层独立脚本)", scope: "global", enabled: true, sourceSha256: "4".repeat(64), rawText: "" },
    { id: "t1", name: "TLE Permanent Bootstrap 1.0.6", folder: "(顶层独立脚本)", scope: "global", enabled: false, categoryId: "remote_blackbox", remoteRepos: ["jerinmiss620-web/tavern-layout-engine"], rawText: "loader/latest.json" },
    { id: "t2", name: "2.0.12", folder: "(顶层独立脚本)", scope: "global", enabled: false, categoryId: "remote_blackbox", remoteRepos: ["jerinmiss620-web/tavern-layout-engine"], rawText: "loader/latest.json" },
    { id: "s1", name: "输入助手", folder: "常驻", scope: "global", enabled: true, categoryId: "remote_blackbox", remoteRepos: ["stagedog/tavern_resource"], rawText: "import('https://testingcf.jsdelivr.net/gh/StageDog/tavern_resource/dist/a/index.js')" },
    { id: "s2", name: "删除角色卡时删除绑定的主要世界书", folder: "常驻", scope: "global", enabled: true, categoryId: "remote_blackbox", remoteRepos: ["stagedog/tavern_resource"], rawText: "import('https://testingcf.jsdelivr.net/gh/StageDog/tavern_resource/dist/b/index.js')" },
  ]);
  assert.equal(rel.nameVersionPairs.length, 1);
  assert.equal(rel.nameVersionPairs[0].baseName, "小松鼠的世界书布局");
  assert.equal(rel.repoDuplicates.length, 1);
  assert.equal(rel.repoDuplicates[0].repo, "jerinmiss620-web/tavern-layout-engine");
});

test("applyMoveMapToTrees preserves script fields, reuses enabled folders, and avoids disabled same-name folders", () => {
  const existingEnabled = makeFolder("f1", "🎨 界面美化与主题", [
    makeScript("s-old", "已有美化", "/* keep */"),
  ], true);
  const existingDisabled = makeFolder("f2", "🧩 预设与提示词", [
    makeScript("s-dis", "旧预设脚本", "/* keep */", { enabled: false }),
  ], false);
  const looseUi = makeScript("s-ui", "新美化", ".a{backdrop-filter:blur(4px)}", { info: "theme", button: { enabled: true, buttons: [{ name: "开" }] } });
  const loosePreset = makeScript("s-pre", "新预设脚本", "prompt_order", { enabled: true });

  const moveMap = new Map([
    ["id:s-ui", { name: "🎨 界面美化与主题", icon: "fa-solid fa-palette", color: "#c084fc" }],
    ["id:s-pre", { name: "🧩 预设与提示词", icon: "fa-solid fa-sliders", color: "#fbbf24" }],
  ]);

  const res = applyMoveMapToTrees([existingEnabled, existingDisabled, looseUi, loosePreset], moveMap, { onlyTopLevel: true });
  assert.equal(res.movedCount, 2);
  assert.equal(res.totalScripts, 4);
  assert.equal(countScriptsInTrees(res.trees), 4);

  const reused = res.trees.find((n) => n.id === "f1");
  assert.equal(reused.scripts.length, 2);
  assert.deepEqual(reused.scripts[1].button, { enabled: true, buttons: [{ name: "开" }] });
  assert.equal(reused.scripts[1].info, "theme");

  const disFolder = res.trees.find((n) => n.id === "f2");
  assert.equal(disFolder.enabled, false);
  assert.equal(disFolder.scripts.length, 1);

  const newPresetFolder = res.trees.find((n) => n.type === "folder" && n.name === "🧩 预设与提示词（整理）");
  assert.ok(newPresetFolder);
  assert.equal(newPresetFolder.enabled, true);
  assert.equal(newPresetFolder.scripts[0].id, "s-pre");
  assert.equal(newPresetFolder.scripts[0].enabled, true);
});

test("BUTLER_CATEGORIES use clean icon-free names and reuse legacy emoji folders", () => {
  for (const cat of BUTLER_CATEGORIES) {
    assert.ok(/^fa-/.test(cat.icon), `expected FA icon for ${cat.id}`);
    assert.equal(
      /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(cat.name),
      false,
      `folder name should not duplicate emoji icon: ${cat.name}`
    );
  }

  const legacyUi = makeFolder("legacy-1", "🎨 界面美化与主题", [makeScript("old-ui", "旧主题", "/* keep */")], true);
  const newUi = makeScript("new-ui", "新主题", "/* theme */");
  const moveMap = new Map([
    ["id:new-ui", { name: "界面美化与主题", icon: "fa-solid fa-palette", color: "#c084fc" }],
  ]);
  const res = applyMoveMapToTrees([legacyUi, newUi], moveMap, { onlyTopLevel: true });
  assert.equal(res.createdFolders.length, 0);
  assert.equal(res.trees.length, 1);
  assert.equal(res.trees[0].id, "legacy-1");
  assert.equal(res.trees[0].scripts.length, 2);
});

test("createScriptButler end-to-end analyze, applyPlan with live-tree safety, and undoLastApply", async () => {
  let liveTrees = [
    makeScript("s1", "樱花毛玻璃美化", "const css = 'backdrop-filter: blur(10px); @font-face { src: url(https://example.com/a.woff2); }';"),
    makeScript("s2", "隐藏子模块", "/*@bp-mod:phone*/\nconsole.log('sub');", { enabled: false }),
    makeScript("s3", "停用旧工具", "console.log('old');", { enabled: false }),
    makeFolder("pack1", "原装包", [makeScript("s4", "包内脚本", "prompt_order")]),
  ];
  const initialSnapshot = JSON.stringify(liveTrees);

  const storage = new Map();
  const mockWin = {
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    TavernHelper: {
      async getScriptTrees({ type }) {
        if (type === "global") return JSON.parse(JSON.stringify(liveTrees));
        return [];
      },
      async updateScriptTreesWith(updater, { type }) {
        assert.equal(type, "global");
        liveTrees = updater(JSON.parse(JSON.stringify(liveTrees)));
        return liveTrees;
      },
    },
  };

  const radar = createBlackholeRadar();
  const radarReport = await radar.scanBlackholes({ scriptTrees: liveTrees });
  const butler = createScriptButler({ win: mockWin, blackholeRadar: radar });

  const { plan, canWrite } = await butler.analyze({ radarReport });
  assert.equal(canWrite, true);
  assert.equal(plan.summary.protectedCount, 1);
  assert.equal(plan.summary.moveCount, 2);
  assert.ok(buildButlerMarkdown(plan).includes("脚本执事"));

  // 模拟 analyze 后、apply 前用户新增了一个脚本：必须被完整保留不丢失
  liveTrees.push(makeScript("s-new", "刚刚新增", "console.log('fresh');"));

  const applied = await butler.applyPlan(plan);
  assert.equal(applied.ok, true);
  assert.equal(applied.movedCount, 2);
  assert.equal(applied.totalScripts, 5);
  assert.ok(liveTrees.some((n) => n.id === "s2")); // protected stayed at top-level
  assert.ok(liveTrees.some((n) => n.id === "s-new")); // newly added script preserved
  const pack1 = liveTrees.find((n) => n.id === "pack1");
  assert.equal(pack1.scripts.length, 1);

  const undo = await butler.undoLastApply();
  assert.equal(undo.ok, true);
  assert.equal(JSON.stringify(liveTrees).includes("s-new"), true); // snapshot was taken right before apply (includes s-new)
  assert.equal(countScriptsInTrees(liveTrees), 5);
  assert.ok(initialSnapshot.length > 0);
});

test("createScriptButler degrades gracefully without write API or when localStorage quota fails", async () => {
  const trees = [makeScript("g1", "测试美化", "backdrop-filter: blur(5px)")];
  const mockWinNoWrite = {
    TavernHelper: {
      async getScriptTrees() { return trees; },
    },
  };
  const butlerNoWrite = createScriptButler({ win: mockWinNoWrite });
  const res = await butlerNoWrite.analyze({ radarReport: { allScriptReports: [] } });
  assert.equal(res.canWrite, false);
  const failed = await butlerNoWrite.applyPlan(res.plan);
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, "api_unavailable");

  let live = JSON.parse(JSON.stringify(trees));
  const mockWinQuota = {
    localStorage: {
      getItem: () => null,
      setItem: () => { throw new Error("QuotaExceededError"); },
    },
    TavernHelper: {
      async getScriptTrees() { return JSON.parse(JSON.stringify(live)); },
      async updateScriptTreesWith(updater) { live = updater(JSON.parse(JSON.stringify(live))); return live; },
    },
  };
  const butlerQuota = createScriptButler({ win: mockWinQuota });
  const a = await butlerQuota.analyze({ radarReport: { allScriptReports: [] } });
  const applied = await butlerQuota.applyPlan(a.plan);
  assert.equal(applied.ok, true);
  assert.match(applied.storageWarning, /localStorage/);
  assert.equal(butlerQuota.getSnapshotInfo().storageType, "memory");
});

test("buildOrganizationPlan keeps non-global scripts as read-only advice", () => {
  const globalTrees = [makeScript("g1", "全局小工具", "CodeMirror.fromTextArea()")];
  const radarReport = {
    allScriptReports: [
      { id: "g1", name: "全局小工具", folder: "(顶层独立脚本)", origin: "酒馆助手全局脚本树", enabled: true, isLikelyOnDemandTool: true, sourceSha256: "1".repeat(64), eventSubscriptions: [] },
      { id: "p1", name: "预设正则脚本", folder: "(顶层独立脚本)", origin: "当前预设脚本树", enabled: true, sourceSha256: "2".repeat(64), eventSubscriptions: [{ events: ["PRESET_CHANGED"] }] },
      { id: "c1", name: "角色卡小手机", folder: "卡包", origin: "当前角色脚本树", enabled: true, sourceSha256: "3".repeat(64), eventSubscriptions: [] },
    ],
  };

  const plan = buildOrganizationPlan({ radarReport, globalTrees });
  assert.equal(plan.summary.globalCount, 1);
  assert.equal(plan.summary.nonGlobalAdviceCount, 2);
  assert.equal(plan.summary.moveCount, 1);
  assert.equal(plan._moveMapEntries.length, 1);
  assert.equal(plan._moveMapEntries[0][0], "id:g1");
});
