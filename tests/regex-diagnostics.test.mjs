import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { analyzeRegexDiagnostics } from "../modules/regex-shield.js";
import { regexStaticAssessment, buildRegexProbePairs, runRegexDiagnostic, assessRegexProbeResults, describeRegexScope, probeGrowth } from "../modules/regex-diagnostics.js";
import { inspectRegexEntryRisk } from "../modules/character-card-preflight.js";
import { buildNativeStoryPattern } from "../modules/sidestory-parser.js";
import { groupRegexResults, formatSingleRegexBlackholeMarkdown, formatDetoxReportMarkdown } from "../modules/turbo-suite.js";
import { createBlackholeRadar } from "../modules/blackhole-radar.js";
import { createDiagnosticRunner } from "./helpers/regex-diagnostic-worker.mjs";

const f = analyzeRegexDiagnostics;
const rule = (findRegex, extra = {}) => ({findRegex, scriptName: "fixture", markdownOnly: true, ...extra});
const samples = ["普通正文。".repeat(120), "<status>\n" + "a".repeat(260) + "  \n" + "测试状态栏内容".repeat(40) + "\n（模拟流式未闭合）"];
const weak = String.raw`/^[ \t]*([^：:\r\n]{1,16})[：:]([^\r\n]+?)\r?\n(?=(?:(?!<mind_log)[\s\S])*?<\/mind_log\s*>)/gim`;
const sandwich = String.raw`/<(?:mind_log|mind)\b[^>]*>\s*([\s\S]*?)\s*<\/(?:mind_log|mind)\s*>/gi`;
const anchored = String.raw`/<(?:think|thinking)\b[^>]*>(?=(?:(?:(?!<\/think)[\s\S])*?A)?)(?=(?:(?:(?!<\/think)[\s\S])*?B)?)(?=(?:(?:(?!<\/think)[\s\S])*?C)?)(?:(?!<\/think)[\s\S])*$/gi`;
const alt = String.raw`/(?:<options>(?:(?!<\/options>)[\s\S])*<\/options>|<other>[\s\S]*?<\/other>|<third>[\s\S]*?<\/third>)/gi`;
const nested = String.raw`/(a+)+$/`;
const serial = String.raw`/<a>[\s\S]*?[\s\S]*?[\s\S]*?[\s\S]*?<\/a>/g`;

test("same-path wildcard counts do not sum independent assertions or branches", () => {
  for (const p of [anchored, alt, String.raw`/<a>(?=[\s\S]*?A)(?=[\s\S]*?B)(?=[\s\S]*?C)[\s\S]*?<\/a>/`]) {
    assert.equal(regexStaticAssessment(f(p)).redos, null, p);
    assert.ok(f(p).serialWildcards <= 1);
  }
  assert.deepEqual(f(anchored).tags, ["think", "thinking"]);
  assert.deepEqual(f(alt).tags, ["options", "other", "third"]);
  assert.equal(f(serial).serialWildcards, 4);
  const delimited = f(String.raw`/<a>[\s\S]*?<b>[\s\S]*?<c>[\s\S]*?<d>[\s\S]*?<\/a>/g`);
  assert.equal(delimited.serialWildcards, 4);
  assert.deepEqual(delimited.serialProbeTokens, ["<b>","<c>","<d>"]);
  assert.match(buildRegexProbePairs(delimited).find(p=>p.kind==="backtracking").small, /<b><c><d>/);
  assert.equal(regexStaticAssessment(f(serial)).riskLevel, "high");
  assert.equal(regexStaticAssessment(f(nested)).riskLevel, "high");
  assert.equal(regexStaticAssessment(f(String.raw`/((?:(?!<end>)[\s\S])*)+$/`)).riskLevel, "high");
  assert.ok(f(String.raw`/(?:(?!.*x)[\s\S])*/`).unanchoredTempered);
});

test("deterministic repeated tag tokens and whitespace sandwich are distinguished", () => {
  const options = String.raw`/<options>(?:((?:[^<>{}]|<\/?option\s*>|<br\s*\/?>|<\/script\s*>)*?)|(?:(?!<\/options>)[\s\S])*)<\/options>/gi`;
  assert.equal(regexStaticAssessment(f(options)).redos, null);
  assert.equal(regexStaticAssessment(f(sandwich)).riskLevel, "low");
  assert.ok(f(String.raw`/<a>\s*[\s\S]*?\s*<\/a>/`).whitespaceSandwich);
  assert.ok(!f(String.raw`/<a>\s*([\s\S]*?)|\s*<\/a>/`).whitespaceSandwich);
  assert.ok(!f(String.raw`/<a>\s*(?=[\s\S]*?)\s*<\/a>/`).whitespaceSandwich);
  const pairs = buildRegexProbePairs(f(sandwich));
  assert.ok(pairs.some(p => p.kind === "tag" && p.small.startsWith("<mind_log>")));
  assert.ok(pairs.some(p => p.kind === "whitespace" && p.small.includes(" ".repeat(200)) && p.large.includes(" ".repeat(400))));
});

test("weak candidates detect a missing closing tag; single-position and bounded assertions stay separate", () => {
  assert.ok(f(weak).weakLookahead);
  assert.deepEqual(f(weak).weakClosingTags, ["mind_log"]);
  assert.equal(regexStaticAssessment(f(weak)).riskLevel, "medium");
  assert.match(buildRegexProbePairs(f(weak)).find(p => p.kind === "weak").small, /角色：普通正文内容/);
  assert.ok(!f(weak.replace("/gim", "/gi")).weakLookahead);
  assert.ok(!f(String.raw`/<mind_log>角色：(?=(?:(?!<mind_log)[\s\S])*?<\/mind_log>)/gi`).weakLookahead);
  assert.ok(!f(String.raw`/^(?=[\s\S]*?<\/mind_log>)/i`).weakLookahead);
  assert.match(describeRegexScope(rule(weak), f(weak)).note, /全楼层生效/);
  assert.match(describeRegexScope(rule(weak,{maxDepth:0}), f(weak)).note, /仅单楼/);
  assert.match(describeRegexScope(rule(weak,{markdownOnly:false,promptOnly:true}), f(weak)).note, /仅发送前/);
  assert.doesNotMatch(describeRegexScope(rule(weak,{maxDepth:0}), f(weak)).note,/全楼层/);
});

test("classification requires absolute and growth evidence, preserves real static risks and rendering grade", () => {
  const E = (overrides = {}) => ({normalSamples:1, normalWorstMs:0.2, measuredSamples:3, worstMs:0.8, probes:[], ...overrides});
  assert.equal(assessRegexProbeResults(f(anchored),rule(anchored),E()).riskLevel,"info");
  assert.equal(assessRegexProbeResults(f(sandwich),rule(sandwich),E()).riskLevel,"low");
  const measured = assessRegexProbeResults(f(weak),rule(weak),E({worstMs:6,probes:[{kind:"weak", label:"普通中文冒号长文",smallMs:1.5,largeMs:6}]}));
  assert.equal(measured.riskLevel,"medium");
  assert.match(measured.reasons.join(),/符合平方级/);
  assert.equal(assessRegexProbeResults(f(nested),rule(nested),E()).riskLevel,"high");
  assert.equal(assessRegexProbeResults(f(anchored),rule(anchored),E({timedOut:true,timeoutLabel:"未闭合 <think>"})).riskLevel,"high");
  assert.doesNotMatch(assessRegexProbeResults(f(anchored),rule(anchored),E({incomplete:true})).reasons.join(),/均低耗时/);
  const rendered = inspectRegexEntryRisk(rule(anchored,{replaceString:'<!doctype html><iframe></iframe><audio></audio>'}),"预设",0,E({riskLevel:"info",tags:[],reasons:["压测通过"]}));
  assert.equal(rendered.riskLevel,"high");
  assert.equal(rendered.regexRiskLevel,"info");
  assert.equal(rendered.renderRiskLevel,"high");
  assert.match(formatSingleRegexBlackholeMarkdown({...measured,name:"测试"}), /作用范围.*全楼层/);
  assert.match(formatSingleRegexBlackholeMarkdown({...measured,name:"测试"}), /定向探针/);
});

test("weak-only quadratic scans remain MEDIUM on slow devices, independent hazards remain HIGH", async () => {
  const features=f(weak);
  const base={normalSamples:1,normalWorstMs:0.5,measuredSamples:3,worstMs:60,probes:[{kind:"weak",label:"普通中文冒号正文",n:100,smallMs:15,largeMs:60,growth:4}]};
  const slow=assessRegexProbeResults(features,rule(weak),base);
  assert.equal(slow.riskLevel,"medium");
  assert.match(slow.reasons.join(),/平方级/);
  for(const timeoutKind of ["weak","normal"]) {
    const e={...base,timedOut:true,timeoutKind,timeoutBudgetMs:140,timeoutLabel:"模拟慢设备",worstMs:140};
    const measured=assessRegexProbeResults(features,rule(weak),e);
    assert.equal(measured.riskLevel,"medium");
    assert.equal(measured.timedOut,true);
    assert.match(measured.reasons.join(),/超时/);
    assert.match(formatSingleRegexBlackholeMarkdown(measured),/\[MEDIUM\]/);
    assert.doesNotMatch(formatSingleRegexBlackholeMarkdown(measured),/HIGH\/TIMEOUT/);
    assert.equal(assessRegexProbeResults({...features,nested:true},rule(weak),e).riskLevel,"high");
  }
  assert.equal(assessRegexProbeResults(features,rule(weak),{...base,timedOut:true,timeoutKind:"backtracking"}).riskLevel,"high");
  const lengths=[];
  const adaptive=await runRegexDiagnostic(features,rule(weak),[],async(_p,_f,input,budget)=>{
    assert.equal(budget,140);
    const n=input.split("\n").length-1;lengths.push(n);
    return {ok:true,ms:0.01*(n/50)**2};
  });
  assert.deepEqual(lengths,[50,100,200,400,800]);
  assert.equal(adaptive.riskLevel,"medium");
  const capped=await runRegexDiagnostic(features,rule(weak),[],async()=>({ok:true,ms:20}));
  assert.equal(capped.measuredSamples,1);
  assert.ok(capped.probes[0].capped);
  assert.equal(capped.riskLevel,"medium");
});

test("TT integer timing: zero baselines never fabricate growth or confirm nonlinearity", async () => {
  const features = f(weak);
  assert.equal(probeGrowth(0, 10), null);
  assert.equal(probeGrowth(0, 0), null);
  assert.equal(probeGrowth(.001, 10), null);
  assert.equal(probeGrowth(10, 40), 4);
  const base = {normalSamples:1, normalWorstMs:0, measuredSamples:3, worstMs:10,
    probes:[{kind:"weak",label:"普通中文冒号多行正文",n:100,smallMs:0,largeMs:10,growth:200}]};
  const measured = assessRegexProbeResults(features,rule(weak),base);
  assert.equal(measured.riskLevel,"medium");
  assert.match(measured.reasons.join(),/倍率不可可靠计算/);
  assert.doesNotMatch(measured.reasons.join(),/定向压测符合平方级/);
  const borderline = assessRegexProbeResults(features,rule(weak),{...base,worstMs:3,
    probes:[{kind:"weak",label:"普通中文冒号多行正文",n:50,smallMs:1,largeMs:3}]});
  assert.doesNotMatch(borderline.reasons.join(),/定向压测符合平方级/);
  for (const md of [formatSingleRegexBlackholeMarkdown(measured),formatDetoxReportMarkdown({results:[measured]})]) {
    assert.match(md,/低于计时分辨率/);
    assert.match(md,/倍率不可可靠计算/);
    assert.doesNotMatch(md,/200\.00x|200x/);
  }
  const calls=[];
  const result = await runRegexDiagnostic(features,rule(weak),[],async(_p,_f,input,budget)=>{
    assert.equal(budget,140);
    const n=input.split("\n").length-1;
    calls.push(n);
    return {ok:true,ms:({50:0,100:0,200:10,400:40})[n]};
  });
  assert.deepEqual(calls,[50,100,200,400]);
  assert.deepEqual(result.probes.map(p=>p.growth),[null,null,4]);
  assert.equal(result.riskLevel,"medium");
  assert.match(result.reasons.join(),/增长约 4\.0x/);
  const allZero = formatDetoxReportMarkdown({results:[{...measured,probes:[{kind:"weak",label:"弱锚点",n:50,smallMs:0,largeMs:0}]}]});
  assert.doesNotMatch(allZero,/0\.00x/);
});

test("one-click complete detox report keeps all entries, NONE, timeout detail and full regex",()=>{
  const rows=Array.from({length:31},(_,i)=>({name:"正则"+i,riskLevel:i===30?"medium":"none",scopeName:"预设",source:"a".repeat(300)+i,flags:"g",disabled:i===4,normalSamples:1,normalWorstMs:.2,measuredSamples:3,worstMs:2,probes:[],scopeContext:{note:"作用范围测试"},replaceString:"DO_NOT_EXPORT_TEMPLATE",normalText:"DO_NOT_EXPORT_CHAT"}));
  Object.assign(rows[30],{timedOut:true,timeoutKind:"weak",timeoutLabel:"800行",timeoutBudgetMs:140,probes:[{kind:"weak",label:"弱锚点",n:400,smallMs:15,largeMs:null,capped:true}]});
  const md=formatDetoxReportMarkdown({host:"TT",total:32,results:rows,includeDisabled:true,cancelled:true},{version:"1.4.80"});
  assert.match(md,/已记录：31\/32/);
  assert.match(md,/NONE 30/);
  assert.match(md,/已取消（部分结果）/);
  assert.match(md,/正则4（已停用）/);
  assert.match(md,/31\. \[MEDIUM\].*正则30/);
  assert.ok(md.includes("a".repeat(300)+"30"));
  assert.match(md,/Worker 超时：800行/);
  assert.match(md,/主动限幅/);
  assert.doesNotMatch(md,/DO_NOT_EXPORT/);
  const ui=fs.readFileSync(new URL("../modules/turbo-suite.js",import.meta.url),"utf8");
  assert.match(ui,/lt-rx-scan-copy-all" disabled>一键复制完整报告/);
  assert.match(ui,/copyTextSafe\(formatDetoxReportMarkdown\(report/);
});

test("no false passed result when Worker is unavailable, macro-substituted, cold or truncated", async () => {
  for (const result of [{ok:false,unavailable:true},{ok:false,timeout:true,coldStartTimeout:true,budgetMs:140},{ok:true,ms:0.1,truncated:true}]) {
    const r = await runRegexDiagnostic(f(anchored), rule(anchored), samples, async()=>result);
    assert.ok(r.incomplete); assert.equal(r.timedOut,false); assert.doesNotMatch(r.reasons.join(),/均低耗时/);
  }
  const macro = await runRegexDiagnostic(f(anchored),rule(anchored,{substituteRegex:1}),samples,async()=>assert.fail("macro must not be executed"));
  assert.ok(macro.incomplete); assert.equal(macro.measuredSamples,0);
});

test("actual Worker: catastrophic input is fused, global scans include subsequent failures", async () => {
  const runner = createDiagnosticRunner();
  try {
    const result = await runRegexDiagnostic(f(nested),rule(nested),samples,runner.run);
    assert.equal(result.riskLevel,"high");
    assert.ok(result.timedOut || result.worstMs >= 40);
    const chain = await runRegexDiagnostic(f(serial),rule(serial),samples,runner.run);
    assert.equal(chain.riskLevel,"high");
    assert.ok(chain.timedOut || chain.worstMs >= 40 || chain.probes.some(p=>p.growth>=3));
    // An early match should not stop a global benchmark before a late bomb.
    const late = await runner.run("ok|(a+)+$", "g", "ok " + "a".repeat(28) + "!", 140, false);
    assert.ok(late.timeout || late.ms >= 40);
    const good = await runRegexDiagnostic(f(anchored),rule(anchored),samples,runner.run);
    assert.equal(good.riskLevel,"info");
    assert.equal(good.timedOut,false);
    assert.equal(good.probes.length,2);
  } finally { runner.close(); }
});

test("manual Radar scan joins exact Worker evidence; automatic static scans never launch tests", async () => {
  const old = globalThis.SillyTavern;
  const entry = rule(weak);
  let invoked = 0;
  const evidence = assessRegexProbeResults(f(weak),entry,{normalSamples:1,normalWorstMs:0.1,measuredSamples:3,worstMs:4,probes:[{kind:"weak",label:"普通中文冒号正文",n:400,smallMs:1,largeMs:4,growth:4}]});
  try {
    globalThis.SillyTavern = {getContext:()=>({extensionSettings:{regex:[entry]}})};
    const radar = createBlackholeRadar({regexShield:{measureRegexDiagnostics:async rules=>{assert.equal(rules[0],entry);invoked++;},getDiagnosticEvidence:r=>invoked && r===entry ? evidence:null}});
    let rep = await radar.scanBlackholes();
    assert.equal(invoked,0);
    assert.equal(rep.regexHtmlRisks[0].measuredSamples,undefined);
    rep = await radar.scanBlackholes({measureRegex:true});
    assert.equal(invoked,1);
    assert.equal(rep.regexHtmlRisks[0].worstMs,4);
    assert.equal(rep.regexHtmlRisks[0].regexRiskLevel,"medium");
  } finally { if(old)globalThis.SillyTavern=old;else delete globalThis.SillyTavern; }
});

test("optional private Hemini fixture: all 25 rules use actual Worker and classified scope", {skip:!process.env.FREESIA_HEMINI_FIXTURE}, async () => {
  const rows=JSON.parse(fs.readFileSync(process.env.FREESIA_HEMINI_FIXTURE,"utf8"));
  assert.equal(rows.length,25);
  const runner=createDiagnosticRunner();
  const results=[];
  try {
    for(const r of rows) {
      const features=f(r.findRegex);
      const measured=await runRegexDiagnostic(features,r,samples,runner.run);
      const report=inspectRegexEntryRisk(r,"预设",0,measured);
      results.push({name:r.scriptName,disabled:r.disabled,features,measured,report});
      if(/流式思考防闪屏|历史选项对AI隐藏|引导行动选项面板|历史楼层选项（只读）|流式标签防闪屏/.test(r.scriptName)) {
        assert.equal(measured.redos,null,r.scriptName);
        assert.equal(measured.riskLevel,"info",r.scriptName);
      }
      if(/独白分行|思维链分栏/.test(r.scriptName)) {
        assert.ok(features.weakLookahead,r.scriptName);
        assert.equal(measured.riskLevel,"medium",r.scriptName);
        assert.equal(report.riskLevel,"medium",r.scriptName);
        assert.match(measured.scopeContext.note,/全楼层/);
        assert.ok(measured.probes.some(p=>p.kind==="weak" && p.growth>=3),r.scriptName);
      }
      if(/思维链折叠查看|人物内心：|外文底稿隐藏/.test(r.scriptName)) {
        assert.ok(features.whitespaceSandwich,r.scriptName);
        assert.match(measured.reasons.join(),/连续大量空白/);
      }
    }
    if(process.env.FREESIA_HEMINI_REPORT)fs.writeFileSync(process.env.FREESIA_HEMINI_REPORT,JSON.stringify(results,null,2));
  } finally {runner.close();}
});

test("Radar 2.0.7 boundary refinements: tail-anchored extraction, newline sandwich subsets, and whitespace-prefixed leading tags", async () => {
  // 1. ^[\s\S]*?(<Tag>[\s\S]*?<\/Tag>)[\s\S]*$ does not count the closing-tag-anchored tail wildcard as backtracking
  const plotArchive = String.raw`/^[\s\S]*?(<Plot_Archive>[\s\S]*?<\/Plot_Archive>)[\s\S]*$/g`;
  const plotUngrouped = String.raw`/^[\s\S]*?<Plot_Archive>([\s\S]*?)<\/Plot_Archive>[\s\S]*?$/g`;
  for (const pat of [plotArchive, plotUngrouped]) {
    const feat = f(pat);
    assert.equal(feat.serialWildcards, 2, pat);
    const stat = regexStaticAssessment(feat);
    assert.equal(stat.riskLevel, "info", pat);
    assert.equal(stat.redos, null, pat);
    const entryRisk = inspectRegexEntryRisk(rule(pat, { markdownOnly: false, promptOnly: true }), "预设", 0);
    assert.equal(entryRisk.riskLevel, "info", pat);
  }
  // Contrast: 3+ backtracking wildcards or non-$ tail still stay medium/high
  assert.equal(regexStaticAssessment(f(String.raw`/^[\s\S]*?(<A>[\s\S]*?<\/A>)[\s\S]*?(<B>[\s\S]*?<\/B>)[\s\S]*$/g`)).riskLevel, "high");
  assert.equal(regexStaticAssessment(f(String.raw`/^[\s\S]*?(<Plot_Archive>[\s\S]*?<\/Plot_Archive>)[\s\S]*?end$/g`)).riskLevel, "medium");
  assert.equal(regexStaticAssessment(f(String.raw`/<a>[\s\S]*?<b>[\s\S]*?[\s\S]*$/g`)).riskLevel, "medium");

  // 2. Whitespace sandwich subsets (\n*, \r?\n*, [ \t\r\n]*, captured (\n*)) + continuous newline probes
  const contentNewline = String.raw`/<content>(\n*)([\s\S]*?)\s*<\/content>/g`;
  for (const pat of [
    contentNewline,
    String.raw`/<content>\r?\n*([\s\S]*?)\s*<\/content>/g`,
    String.raw`/<content>(\r?\n*)([\s\S]*?)\s*<\/content>/g`,
    String.raw`/<content>(?:\r?\n)*([\s\S]*?)\s*<\/content>/g`,
    String.raw`/<content>[ \t\r\n]*([\s\S]*?)\s*<\/content>/g`,
    String.raw`/<content>\s*([\s\S]*?)\r?\n*<\/content>/g`,
  ]) {
    const feat = f(pat);
    assert.equal(feat.whitespaceSandwich, true, pat);
    assert.equal(regexStaticAssessment(feat).riskLevel, "low", pat);
    const pairs = buildRegexProbePairs(feat);
    assert.ok(pairs.some(p => p.kind === "whitespace" && p.small.includes("\n".repeat(200)) && p.large.includes("\n".repeat(400))), pat);
  }

  // 3. Leading tag extractor skips anchor + lightweight whitespace prefixes
  for (const pat of [
    String.raw`/[ \t]*\r?\n?<Options>([\s\S]*?)<\/Options>[ \t]*/gi`,
    String.raw`/^[ \t]*\r?\n?<Options>[\s\S]*?<\/Options>/g`,
    String.raw`/^(?:\s*\r?\n)?<Options>[\s\S]*?<\/Options>/g`,
  ]) {
    const feat = f(pat);
    assert.deepEqual(feat.tags, ["Options"], pat);
    assert.equal(feat.strongAnchor, true, pat);
    const pairs = buildRegexProbePairs(feat);
    assert.ok(pairs.some(p => p.kind === "tag" && p.label === "未闭合 <Options>"), pat);
    assert.ok(!pairs.some(p => p.kind === "generic"), pat);
  }

  // Worker verification across all 3 patterns
  const runner = createDiagnosticRunner();
  try {
    const plotRes = await runRegexDiagnostic(f(plotArchive), rule(plotArchive, { markdownOnly: false, promptOnly: true }), samples, runner.run);
    assert.equal(plotRes.riskLevel, "info");
    assert.ok(plotRes.worstMs < 5);

    const contentRes = await runRegexDiagnostic(f(contentNewline), rule(contentNewline), samples, runner.run);
    assert.ok(["medium", "high"].includes(contentRes.riskLevel));
    assert.ok(contentRes.probes.some(p => p.label.includes("连续换行") && (p.growth >= 3 || p.largeMs >= 40 || contentRes.timedOut)));

    const optPat = String.raw`/[ \t]*\r?\n?<Options>([\s\S]*?)<\/Options>[ \t]*/gi`;
    const optRes = await runRegexDiagnostic(f(optPat), rule(optPat), samples, runner.run);
    assert.equal(optRes.riskLevel, "none");
    assert.ok(optRes.probes.some(p => p.label === "未闭合 <Options>"));
  } finally {
    runner.close();
  }
});

test("generated story delimiters do not imply exponential nesting, even before reader startup", () => {
  for (const kind of ["display", "prompt"]) {
    for (const tags of [["section"], ["小剧场", "extra"], ["outer > section > details"]]) {
      const { findRegex } = buildNativeStoryPattern(tags, ["branches"], kind);
      const features = f(findRegex);
      const entry = rule(findRegex, { markdownOnly: kind === "display", promptOnly: kind === "prompt" });
      assert.ok(features.story);
      assert.equal(regexStaticAssessment(features).redos, null);
      assert.equal(inspectRegexEntryRisk(entry).riskLevel, "info");
      assert.ok(buildRegexProbePairs(features).some(p => p.kind === "story"));
      const evidence = { measuredSamples: 2, worstMs: 0, probes: [] };
      assert.equal(assessRegexProbeResults(features, entry, evidence).riskLevel, "info");
      for (const change of [{ timedOut: true }, { worstMs: 41 }]) {
        assert.equal(assessRegexProbeResults(features, entry, { ...evidence, ...change }).riskLevel, "high");
      }
      // Keep the original marker, ID and name but change the actual matcher.
      const modified = findRegex.replace("/(", "/(a+)+$|(");
      assert.ok(!f(modified).story);
      assert.equal(inspectRegexEntryRisk({ ...entry, findRegex: modified,
        id: "d17796af-9a0a-4a18-a3b3-5d6731dfe101", scriptName: "Freesia 加速侠 · 番外隔离（托管：正文 DOM）" }).riskLevel, "high");
    }
  }
});

test("Worker and reports separate display and prompt story rules and INFO-only extractions from alerts", async () => {
  const runner = createDiagnosticRunner();
  const rows = [];
  try {
    const rules = ["display", "prompt"].map(kind => ({
      ...buildNativeStoryPattern(["section"], [], kind), markdownOnly: kind === "display", promptOnly: kind === "prompt",
    }));
    for (const [start, end] of [["Summary", "Summary"], ["Archive", "Archive"], ["State", "Archive"]]) {
      rules.push({ findRegex: String.raw`/^[\s\S]*?(<${start}>[\s\S]*?<\/${end}>)[\s\S]*$/g`,
        replaceString: "$1", promptOnly: true, markdownOnly: false, minDepth: 10, placement: [2] });
    }
    for (const entry of rules) {
      const features = f(entry.findRegex);
      const measured = await runRegexDiagnostic(features, entry, samples, runner.run);
      const result = inspectRegexEntryRisk(entry, "全局", 0, measured);
      assert.ok(measured.probes.some(p => p.kind === (entry.minDepth ? "extraction" : "story")));
      assert.equal(measured.incomplete, false);
      assert.equal(result.riskLevel, "info");
      assert.equal(result.renderRiskLevel, "none");
      assert.equal(result.redos, null);
      const report = formatSingleRegexBlackholeMarkdown(result);
      assert.match(report, /不计入风险/);
      assert.doesNotMatch(report, /风险特征|是否停用/);
      if (entry.promptOnly) assert.match(report, /不参与聊天显示渲染/);
      rows.push(result);
    }
    const risky = inspectRegexEntryRisk({ ...rules.at(-1), findRegex: nested });
    assert.equal(risky.riskLevel, "high");
    assert.deepEqual(groupRegexResults([...rows, risky]), { risks: [risky], info: rows });
  } finally { runner.close(); }
});
