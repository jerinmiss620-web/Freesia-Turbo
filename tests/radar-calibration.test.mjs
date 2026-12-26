import test from "node:test";
import assert from "node:assert/strict";
import { createBlackholeRadar, RADAR_VERSION, summarizeCombination } from "../modules/blackhole-radar.js";
import { inspectRegexEntryRisk } from "../modules/character-card-preflight.js";
import { analyzeMutationObservers, verifyHotPathEvidence, analyzeRenderResources } from "../modules/blackhole-risk-classifier.js";
import { formatSingleRegexBlackholeMarkdown, formatSingleScriptBlackholeMarkdown, combinationLines } from "../modules/turbo-suite.js";

async function scan(content) {
  const report = await createBlackholeRadar().scanBlackholes({
    scriptTrees: [{ type: "script", id: "one", name: "Synthetic", enabled: true, content }],
    resolveRemoteScripts: false,
  });
  assert.equal(report.radarVersion, RADAR_VERSION);
  return report.allScriptReports[0];
}

const rule = {
  markdownOnly: true, maxDepth: null, findRegex: "/<panel>(.+)/",
  replaceString: '<!DOCTYPE html><style>@import url("https://fonts.googleapis.com/css2?family=Test"); @font-face{src:url(https://example.org/d.ttf)} .icon{animation:pulse 3s infinite;text-shadow:0 0 2px red}</style>',
};
test("HTML, scope, font counts and marker frequency remain distinct", () => {
  const r = inspectRegexEntryRisk(rule);
  assert.equal(r.riskLevel, "high");
  assert.equal(r.heavyHtml.externalFontCount, 2);
  const md = formatSingleRegexBlackholeMarkdown(r);
  assert.equal(md.match(/外链字体\(2\)/g).length, 2);
  assert.ok(md.includes("可能重复创建 iframe"));
  assert.doesNotMatch(md, /example\.org/);
  assert.notEqual(inspectRegexEntryRisk({...rule, maxDepth: 2}).riskLevel, "high");
  assert.equal(inspectRegexEntryRisk({...rule, disabled: true}).riskLevel, "none");
  assert.notEqual(inspectRegexEntryRisk({...rule, markdownOnly: false}).riskLevel, "high");
  const opener = inspectRegexEntryRisk({...rule, findRegex: "【开场白】"});
  assert.equal(opener.heavyHtml.openingMarker, true);
  assert.notEqual(opener.riskLevel, "high");
  assert.equal(inspectRegexEntryRisk({...rule, scriptName:"开场白", maxDepth:100, replaceString:'<iframe></iframe><audio/>'}).riskLevel, "high");
});

test("single scan reports version even outside dashboard, separates timing from risk", () => {
  const low = formatSingleRegexBlackholeMarkdown({worstMs:0.4, measuredSamples:3, reasons:["平方级"]});
  assert.ok(low.includes("Radar " + RADAR_VERSION));
  assert.match(low,/样本耗时低/);
  assert.match(low,/平方级/);
  assert.doesNotMatch(formatSingleRegexBlackholeMarkdown({worstMs:0,measuredSamples:0}),/样本耗时低|0ms/);
  assert.doesNotMatch(formatSingleRegexBlackholeMarkdown({worstMs:0,timedOut:true}),/样本耗时低/);
});

test("large commented IIFE, regex punctuation and cleanup watchdog", async () => {
  const r = await scan('/* banner */ (()=>{const a="' + "a".repeat(180000) +
    '"; const p=/[}"\']/; if(owner&&frame!==host)monitor=host.setInterval(()=>{if(!owner.isConnected)dispose()},1200);function dispose(){host.clearInterval(monitor)}})();/*tail*/');
  assert.equal(r.bundleInfo.iifeCount, 1);
  assert.equal(r.intervalCount, 1);
  assert.equal(r.intervalAnalysis.highRiskCount, 0);
  assert.match(formatSingleScriptBlackholeMarkdown(r), /setInterval=1 · 独立 IIFE=1/);
});

test("wrapper calls including 17 events, loop forwarding, order vs overwrite", async () => {
  const calls = Array.from({length:17}, (_,i)=>"listen('SAMPLE_"+i+"',fn);").join("");
  const r = await scan("const bus=ctx.eventSource;function listen(k,cb){if(typeof bus.makeFirst === 'function')bus.makeFirst(events[k],cb);else bus.on(events[k],cb)}"+calls);
  assert.equal(r.eventSubscriptionCount, 17);
  assert.equal(r.compatibilityRisk.score, 0);
  assert.match(r.compatibilityRisk.facts.join(), /调整事件顺序/);
  const arrow = await scan("const watch=(k,cb)=>eventOn(k,cb);for(const x of ['CHAT_CHANGED','OTHER_EVENT'])watch(x,refresh);eventSource.on = myOn");
  assert.equal(arrow.eventSubscriptionCount,2);
  assert.ok(arrow.compatibilityRisk.score > 0);
  assert.equal(verifyHotPathEvidence("function listen(n,cb){other(cb)}listen('CHAT_CHANGED',run)").eventSubscriptionCount,0);
});

test("guards are local to callback paths and do not suppress unrelated writes", () => {
  const prefix = "const memoTable=new WeakMap();function unrelated(){if(!activeCard(c))return;}";
  for (const guard of ["if(!activeCard(c))return;", "if(!/TAG/.test(s))return;", "const old=memoTable.get(n);if(old)return old;"]) {
    const h = verifyHotPathEvidence(prefix + "eventOn('CHAT_CHANGED',()=>{"+guard+"chat.forEach(render)})");
    assert.equal(h.confirmedFullChatScan, false);
    assert.equal(h.evidenceChains[0].confidence, "medium");
  }
  assert.equal(verifyHotPathEvidence(prefix+"eventOn('CHAT_CHANGED',()=>{chat.forEach(render)})").confirmedFullChatScan,true);
  const writes = extra => verifyHotPathEvidence("eventOn('MESSAGE_UPDATED',()=>{document.createTreeWalker(document);const sr=box.attachShadow({});sr.innerHTML=view; const n=doc.createElement('div');n.innerHTML=html;"+extra+"})");
  assert.equal(writes("").confirmedDomRewriteCombo,false);
  assert.equal(writes("document.body.innerHTML=html;").confirmedDomRewriteCombo,true);
});

test("style reads do not imply a geometry read, subtree rollup only counts enabled declarations", () => {
  const mo = analyzeMutationObservers("const chat=doc.getElementById('chat')||doc.body; const obs=new MutationObserver(()=>{for(let n of nodes)getComputedStyle(n)});obs.observe(chat,{childList:true,subtree:true});");
  const cost = mo.instances[0].callbackCost;
  assert.equal(cost.frequentStyleReads,true);
  assert.equal(cost.frequentLayoutReads,false);
  const page = analyzeMutationObservers("const obs=new MutationObserver(()=>{});obs.observe(document.body,{childList:true,subtree:true});obs.observe(document.body,{subtree:true,attributes:true});");
  const report = summarizeCombination([{enabled:true,moAnalysis:mo},{enabled:true,moAnalysis:page},{enabled:false,moAnalysis:page}]);
  assert.deepEqual(report.observers,{chat:1,page:1,total:2});
});

test("resource counters use UTF-8 and decoded bytes, nested literals only count once", () => {
  const a = analyzeRenderResources("const table=[['"+"一".repeat(18000)+"']];const png='data:image/png;base64,SGk='; css+='@font-face{unicode-range:'+ranges+'}'; box.attachShadow({}); const svg='<svg/>';");
  assert.equal(a.base64Bytes,2);
  assert.equal(a.largeArrays,1);
  assert.equal(a.largeStrings,0);
  assert.equal(a.largeLiteralBytes,54006);
  assert.ok(a.dynamicFonts && a.svg && a.shadow);
});

test("host duplicates include plain and disabled rows without interpreting same references twice", async () => {
  const old = globalThis.SillyTavern;
  const rule = {id:"duplicate",scriptName:"r",findRegex:"/a/", promptOnly:true};
  try {
    globalThis.SillyTavern = { getContext:()=>({ extensionSettings:{regex:[rule, rule]}, characterId:0,
      characters:[{data:{extensions:{regex_scripts:[{...rule,disabled:true}]}}}] }) };
    const report = await createBlackholeRadar().scanBlackholes({resolveRemoteScripts:false});
    assert.equal(report.regexHtmlRisks.length,0);
    assert.equal(report.combination.duplicates.length,1);
    assert.equal(report.combination.duplicates[0].enabled,1);
    assert.equal(report.combination.duplicates[0].entries.length,2);
    assert.match(combinationLines(report.combination).join(),/当前角色卡.*已停用/);
  } finally { if (old) globalThis.SillyTavern=old; else delete globalThis.SillyTavern; }
});

test("observer counts added nodes only when a batch bypasses the startup fallback", async () => {
  const sample = (extra = "", arg = "items") => `
    const chat = document.getElementById("chat");
    const pending = new Set();
    function mount(list) {
      const rows = list || document.querySelectorAll('#chat .mes');
      rows.forEach(addButton);
    }
    function flush() {
      const items = Array.from(pending);
      pending.clear();
      mount(${arg});
    }
    const observer = new MutationObserver(records => {
      for (const r of records) {
        for (const child of r.addedNodes) {
          pending.add(child);
          child.querySelectorAll('.mes').forEach(row => pending.add(row));
        }
      }
      clearTimeout(timer);
      timer = setTimeout(flush, 80);
      ${extra}
    });
    observer.observe(chat, {childList:true});
    mount();`;
  const r = await scan(sample());
  assert.equal(r.performanceRisk.level, "none");
  assert.equal(r.moAnalysis.instances[0].callbackCost.hasFullChatTraversal, false);
  assert.equal(r.moPersistentCount, 1);
  for (const source of [sample("mount()"), sample("", ""), sample("document.querySelectorAll('#chat .mes').forEach(render)")]) {
    assert.equal(analyzeMutationObservers(source).overallRisk, "high");
  }
});

test("paired on-demand viewport helpers do not count as simultaneous persistent chat watchers", async () => {
  const bounded = `
    const chat = document.querySelector("#chat");
    let other;
    function redraw() {
      const rows = chat.querySelectorAll('.mes');
      let low=0, high=rows.length;
      while(low < high) {
        const mid = (low+high) >>> 1;
        if(rows[mid].getBoundingClientRect().bottom < top) low = mid+1; else high=mid;
      }
      for (let j=low; j<rows.length; j++) {
        const rect=rows[j].getBoundingClientRect();
        if(rect.top >= bottom) break;
        paint(rows[j]);
      }
    }
    function enqueue() {
      if(!state.visible || state.frame) return;
      state.frame=requestAnimationFrame(redraw);
    }
    function startMarkers(){
      state.mo=new MutationObserver(enqueue);
      state.mo.observe(chat,{childList:true,subtree:true});
    }
    function stopMarkers(){state.mo?.disconnect()}
    if(state.visible){startMarkers()} else stopMarkers();
    function watchBoxPreview(){other=new MutationObserver(repaint);other.observe(chat,{childList:true,subtree:true})}
    function clearBoxPreview(){other.disconnect()}
    if(toggle.checked){watchBoxPreview()}else clearBoxPreview();
  `;
  const r = await scan(bounded);
  assert.equal(r.performanceRisk.level, "none");
  assert.equal(r.moAnalysis.onDemandCount, 2);
  assert.equal(r.moPersistentCount, 0);
  assert.equal(r.moAnalysis.duplicateWorkDetected, false);
  for (const bad of [
    bounded.replace("state.mo?.disconnect()", ""),
    bounded.replace("if(state.visible){startMarkers()}", "if(true){}").replace("else stopMarkers();", "startMarkers();"),
    bounded.replace("paint(rows[j]);", "chat.forEach(render);"),
    bounded.replace("paint(rows[j]);", "chat.querySelectorAll('.mes').forEach(render);"),
    bounded.replace("paint(rows[j]);", "heavyCompute();"),
    bounded.replace("if(rect.top >= bottom) break;", ""),
  ]) assert.equal(analyzeMutationObservers(bad).overallRisk, "high");
});

test("mutually exclusive local+body fallback observer, bounded startup setInterval, eventSource.on loop, and SVG threshold", async () => {
  const buildPromptFoldScript = (withBodyFallback) => `
    (function(){
      const RESET_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
      const host = window.parent || window;
      const doc = host.document;
      const OWN = 'data-pfg-owned';
      let dead = false, timer = null, retry = null, list = null, observer = null, ownerObserver = null, observingBody = false, observedRoot = null;
      function schedule(delay = 80) { clearTimeout(timer); timer = setTimeout(refresh, delay); }
      function refresh() { attachObserver(); for (let i = 0; i < 10; i++) { String(i).replace(/x/g, ""); } }
      function findWatchRoot(targetList) {
        const pm = doc.getElementById('completion_prompt_manager');
        if (pm?.isConnected && (!targetList || pm.contains(targetList))) return pm;
        const panel = doc.getElementById('left-nav-panel');
        if (panel?.isConnected && (!targetList || panel.contains(targetList))) return panel;
        return null;
      }
      function attachObserver() {
        if (dead || !observer) return;
        observer.disconnect();
        observingBody = false;
        observedRoot = null;
        const root = findWatchRoot(list?.isConnected ? list : null);
        if (root) {
          observer.observe(root, { childList: true, subtree: true });
          observedRoot = root;
        }${withBodyFallback ? ` else if (doc.body) {
          observer.observe(doc.body, { childList: true, subtree: true });
          observingBody = true;
        }` : ""}
      }
      function bindPresetEvents() {
        const c = host.SillyTavern?.getContext?.();
        if (!c?.eventSource?.on || !c?.eventTypes) return;
        const seen = new Set();
        for (const key of ['OAI_PRESET_CHANGED_AFTER', 'PRESET_CHANGED']) {
          const event = c.eventTypes[key];
          if (event && !seen.has(event)) {
            seen.add(event);
            const handler = () => schedule(80);
            c.eventSource.on(event, handler);
          }
        }
      }
      observer = new host.MutationObserver(records => {
        ${withBodyFallback ? "if (observingBody) { if (doc.getElementById('completion_prompt_manager_list')) schedule(); return; }" : ""}
        for (let i = 0; i < records.length; i++) {
          const r = records[i], t = r.target;
          if (t.nodeType === 1 && t.closest?.('[' + OWN + ']')) continue;
          schedule(); return;
        }
      });
      attachObserver();
      bindPresetEvents();
      function destroy() { dead = true; clearInterval(retry); observer?.disconnect(); ownerObserver?.disconnect(); }
      const frame = window.frameElement;
      if (frame?.parentNode) {
        ownerObserver = new host.MutationObserver(() => { if (!frame.isConnected) destroy(); });
        ownerObserver.observe(frame.parentNode, { childList: true });
      }
      let attempts = 0;
      retry = host.setInterval(() => {
        if (dead || ++attempts >= 20 || list) { host.clearInterval(retry); retry = null; } else { schedule(0); }
      }, 500);
    })();
  `;

  const withFallback = await scan(buildPromptFoldScript(true));
  assert.equal(withFallback.performanceRisk.level, "none");
  assert.equal(withFallback.moCount, 1);
  assert.equal(withFallback.moPersistentCount, 1);
  assert.equal(withFallback.selfCleanupGuardCount, 1);
  assert.equal(withFallback.moAnalysis.overallRisk, "low");
  assert.equal(withFallback.intervalAnalysis.oneShotWaitCount, 1);
  assert.equal(withFallback.intervalAnalysis.activeCandidateCount, 0);
  assert.equal(withFallback.eventSubscriptionCount, 2);
  assert.ok(withFallback.staticRiskScenes.includes("预设切换"));
  assert.ok(withFallback.staticRiskScenes.includes("提示词/预设管理面板"));
  assert.ok(!withFallback.staticRiskScenes.includes("全页 DOM 变化（场景不限定）"));
  const mdFallback = formatSingleScriptBlackholeMarkdown(withFallback);
  assert.match(mdFallback, /常驻候选 1.*卸载守卫 1/);
  assert.match(mdFallback, /含启动期 body 兜底/);
  assert.match(mdFallback, /启动期有限重试 1 个/);
  assert.doesNotMatch(mdFallback, /SVG 创建线索/);
  assert.doesNotMatch(mdFallback, /高负担 MutationObserver/);

  const localOnly = await scan(buildPromptFoldScript(false));
  assert.equal(localOnly.performanceRisk.level, "none");
  assert.equal(localOnly.moAnalysis.overallRisk, "none");
  assert.equal(localOnly.eventSubscriptionCount, 2);
  assert.ok(!localOnly.staticRiskScenes.includes("全页 DOM 变化（场景不限定）"));
  const mdLocal = formatSingleScriptBlackholeMarkdown(localOnly);
  assert.match(mdLocal, /#completion_prompt_manager/);
  assert.doesNotMatch(mdLocal, /启动期 body 兜底|SVG 创建线索/);

  // Unguarded full-page body+subtree heavy observer must still be HIGH
  const heavyRoot = await scan(`
    function heavyWork() { document.querySelectorAll("*").forEach(el => { el.innerHTML = "x"; }); }
    const mo = new MutationObserver(heavyWork);
    mo.observe(document.body, { childList: true, subtree: true });
  `);
  assert.equal(heavyRoot.performanceRisk.level, "high");
  assert.ok(heavyRoot.performanceRisk.tags.includes("高负担 MutationObserver"));

  // SVG clue triggers only on dynamic createElementNS, heavy/external features, or >=5 / >=4KB inline SVGs
  assert.equal(analyzeRenderResources("const icon = '<svg viewBox=\"0 0 24 24\"><path d=\"M0 0\"/></svg>';").svgClue, false);
  assert.equal(analyzeRenderResources("document.createElementNS('http://www.w3.org/2000/svg', 'svg');").svgClue, true);
  assert.equal(analyzeRenderResources("const s = '<svg><feGaussianBlur stdDeviation=\"4\"/></svg>';").svgClue, true);
  assert.equal(analyzeRenderResources("const s = '<svg><image xlink:href=\"https://a.test/x.png\"/></svg>';").svgClue, true);
  assert.equal(analyzeRenderResources("const s = '" + "<svg><path/></svg>".repeat(5) + "';").svgClue, true);
});
