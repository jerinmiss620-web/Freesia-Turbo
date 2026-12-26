import test from "node:test";
import assert from "node:assert/strict";
import { inspectRegexEntryRisk } from "../modules/character-card-preflight.js";
import { extractDisplayRenderFeatures, summarizeDisplayRenderRisks, formatDisplayRenderRiskGroup, displayRenderRiskGroups } from "../modules/regex-render-risk.js";
import { formatSingleRegexBlackholeMarkdown } from "../modules/turbo-suite.js";

// Equivalent synthetic fixtures, not copies of the user's Mobius exports.
const base = { findRegex: "<box>[^<]*</box>", markdownOnly: true, minDepth: null, maxDepth: null };
const style = "<style>.card{background:var(--SmartThemeBlurTintColor);color:var(--SmartThemeBotMesBlurTintColor);filter:blur(1px);}" + ".card .row{padding:4px;color:inherit;}".repeat(80) + "</style><div>hello</div>";
const dynamic = "<!DOCTYPE html><html><body><iframe></iframe><script>const o = new MutationObserver(()=>{});o.observe(parent.document.head,{childList:true,subtree:true});</script></body></html>";
const options = { ...base, scriptName: "【Mobius】日系手账·Options", replaceString: dynamic };
const fixed = { ...options, maxDepth: 0, replaceString: '<!DOCTYPE html><html><iframe></iframe><script>const x = 1;</script></html>' };
const hidden = { ...base, scriptName: "Options（历史隐藏）", minDepth: 1, replaceString: "" };
const styles = ["Erotic_Status", "Memo", "Plot_Archive", "State_Sync"].map(n => ({ ...base, scriptName: "【Mobius】日系手账·" + n, replaceString: style }));
const inspect = r => inspectRegexEntryRisk(r, "全局正则");
const format = rows => summarizeDisplayRenderRisks(rows.map(inspect)).map(formatDisplayRenderRiskGroup);
test("Mobius-equivalent dynamic and pure style templates are separated by actual feature and scope", () => {
  const original = inspect(options);
  assert.equal(original.renderRiskLevel, "high");
  assert.equal(original.heavyHtml.moCount, 1);
  assert.equal(original.heavyHtml.observerHostHead, true);
  assert.equal(original.heavyHtml.observerSubtree, true);
  assert.equal(original.heavyHtml.backdropCount, 0);
  const [high, low] = format([options, ...styles]);
  assert.match(high, /\[HIGH\].*共 1 条.*全楼层 iframe \+ script.*MutationObserver.*宿主 head.*subtree: true.*maxDepth 设为 0/);
  assert.doesNotMatch(high, /毛玻璃/);
  assert.match(low, /\[LOW\].*共 4 条.*Erotic_Status.*Memo.*Plot_Archive.*State_Sync.*自定义 CSS/);
  assert.doesNotMatch(low, /iframe|script|毛玻璃/);
  for (const r of styles) {
    const analyzed = inspect(r);
    assert.equal(analyzed.renderRiskLevel, "low");
    assert.doesNotMatch(formatSingleRegexBlackholeMarkdown(analyzed), /iframe|script|毛玻璃/);
  }
  assert.equal(inspect(fixed).renderRiskLevel, "info");
  assert.match(format([fixed])[0], /\[INFO\].*仅最新 1 楼生效（单实例配置）/);
  assert.doesNotMatch(format([fixed])[0], /MutationObserver|毛玻璃|多楼风险/);
  assert.equal(inspect(hidden).heavyHtml, null);
  assert.equal(inspect(hidden).riskLevel, "none");
  assert.deepEqual(format([hidden]), []);
});

test("strict real backdrop blur detection excluding theme variables, normal filter, comments and strings", () => {
  for (const rep of [style, "<style>/* backdrop-filter: blur(8px) */.a{content:'backdrop-filter: blur(8px)';backdrop-filter:none;--backdrop-filter:blur(8px);filter:blur(8px)}</style>", '<div title="backdrop-filter: blur(8px)"></div>', `<div title=' style="backdrop-filter: blur(8px)" '></div>`, "<style>.a{backdrop-filter: not-blur(8px)}</style>" , '<script>const s = "<style>.a{backdrop-filter:blur(8px)}</style>";</script>']) {
    assert.equal(extractDisplayRenderFeatures(rep).backdropCount, 0);
  }
  for (const rep of ["<style>.card{backdrop-filter: blur(8px)}</style>", '<div style="-webkit-backdrop-filter: saturate(1) blur(8px)"></div>', "backdrop-filter: blur(8px)"]) {
    const r = inspect({...base, replaceString: rep});
    assert.equal(r.renderRiskLevel, "medium");
    assert.equal(r.heavyHtml.backdropCount, 1);
    assert.match(formatDisplayRenderRiskGroup(summarizeDisplayRenderRisks([r])[0]), /\[MEDIUM\].*毛玻璃/);
  }
});

test("depth boundaries and true per-script resident declarations", () => {
  for (const maxDepth of [1, 3]) assert.equal(inspect({...fixed, maxDepth}).renderRiskLevel, "medium");
  for (const maxDepth of [4, null]) assert.equal(inspect({...fixed, maxDepth}).renderRiskLevel, "high");
  assert.equal(inspect({...styles[0], maxDepth: 10}).heavyHtml, null);
  assert.equal(inspect({...styles[0], maxDepth: 11}).renderRiskLevel, "low");
  const history = inspect({...styles[0], minDepth: 3});
  assert.match(history.heavyHtml.summary.label, /历史多楼层（深度 3–不限）/);
  assert.equal(inspect({...base, replaceString:"<style>.a{color:red}</style>"}).heavyHtml, null);
  assert.equal(inspect({...base, replaceString:style, disabled:true}).heavyHtml, null);
  assert.equal(inspect({...base, replaceString:style, promptOnly:true}).heavyHtml, null);
  const timer = inspect({...base, replaceString:"<script>setInterval(()=>{},500)</script>"});
  assert.match(timer.heavyHtml.summary.label, /script.*setInterval/);
  assert.doesNotMatch(timer.heavyHtml.summary.label, /iframe|MutationObserver|毛玻璃/);
  const html = inspect({...base, replaceString:"<html><body>hi</body></html>"});
  assert.equal(html.renderRiskLevel, "high");
  assert.match(html.heavyHtml.summary.label, /完整 HTML/);
});

test("group counts remain exact across truncation, and legacy saved records are compatible", () => {
  const risks = Array.from({length: 17}, (_, i) => inspect({...styles[0], scriptName:"style-" + i}));
  const groups = summarizeDisplayRenderRisks(risks);
  assert.equal(groups[0].count, 17);
  assert.equal(groups[0].items.length, 4);
  const audit = { heavyHtmlRisks: risks.slice(0, 10), heavyHtmlGroups: groups };
  assert.match(formatDisplayRenderRiskGroup(displayRenderRiskGroups(audit)[0]), /共 17 条.*其余 13 条略/);
  assert.match(formatDisplayRenderRiskGroup(displayRenderRiskGroups({heavyHtmlRisks:[{scope:"全局",name:"old",tag:"<style"}]})[0]), /旧版模板记录.*old/);
});
