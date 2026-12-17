import test from "node:test";
import assert from "node:assert/strict";
import {tleHealth} from "../modules/turbo-suite.js";
import {generationConsistency} from "../modules/tle-metrics.js";
import {compareGroups, runtimeReport, startupReport} from "../modules/tle-report.js";

import {host,arm,key} from "./helpers/host.mjs";

test("TLE readiness is independent of version",()=>{
  const {contract:c}=host();
  assert.equal(tleHealth(c),"ready");
  c.core.ready=false;
  assert.equal(tleHealth(c),"not-ready");
  c.core.ready=true;
  c.packages[0].status="failed";
  assert.equal(tleHealth(c),"inactive-package");
  c.packages[0].enabled=false;
  assert.equal(tleHealth(c),"ready");
});

test("upstream: ignored-only starts provide no real generation signal",()=>{
  const h=host();h.load();h.start("generation");
  h.ctx.eventSource.emit("gen","normal",{},true);
  h.ctx.eventSource.emit("gen","QUIET",{},false);
  h.ctx.eventSource.emit("gen","impersonate",{},false);h.ctx.eventSource.emit("end");
  h.tick(15000);h.clean();const r=h.last();
  assert.ok(r.issues.includes("no-signal"));assert.equal(r.events.generation.started,0);
  assert.equal(r.events.generation.completed,0);assert.equal(r.events.counts.GENERATION_STARTED,3);
});

test("upstream: an orphan end cannot complete a later generation",()=>{
  const h=host();h.load();h.start("generation");h.ctx.eventSource.emit("end");
  h.ctx.eventSource.emit("gen","normal",{},false);h.tick(15000);h.clean();
  assert.equal(h.last().events.generation.completed,0);
  assert.equal(h.last().events.generation.orphanEnds,1);
  assert.ok(h.last().issues.includes("incomplete-generation"));
});

test("upstream: a later ignored start preserves completed generation validity",()=>{
  const h=host();h.load();h.start("generation");h.ctx.eventSource.emit("gen","normal",{},false);
  h.ctx.eventSource.emit("end");h.ctx.eventSource.emit("gen","quiet",{},false);h.tick(15000);h.clean();
  assert.equal(h.last().events.generation.completed,1);
  assert.equal(h.last().events.generation.incomplete,false);
});

test("upstream: different generation types at one timestamp are not duplicates",()=>{
  const h=host();h.load();h.start("generation");h.ctx.eventSource.emit("gen","normal",{},false);
  h.ctx.eventSource.emit("gen","swipe",{},false);h.ctx.eventSource.emit("end");h.tick(15000);h.clean();
  const g=h.last().events.generation;
  assert.equal(g.started,2);assert.equal(g.interrupted,1);assert.equal(g.completed,1);
  assert.equal(g.sessions[0].status,"superseded");assert.equal(g.sessions[1].status,"completed");
});

test("ST third-argument dry runs retain raw counts without creating unfinished generations",()=>{
  const h=host();h.load();h.start("generation");
  h.ctx.eventSource.emit("gen","normal",{quiet_prompt:"secret-message"},false);
  h.ctx.eventSource.emit("stream","secret-message");h.ctx.eventSource.emit("end");
  h.ctx.eventSource.emit("gen","normal",{},true);
  h.ctx.eventSource.emit("gen","quiet",{},false);
  h.tick(15000);h.clean();const r=h.last();
  assert.equal(r.events.counts.GENERATION_STARTED,3);
  assert.equal(r.events.generation.completed,1);
  assert.equal(r.events.generation.incomplete,false);
  assert.deepEqual(r.events.excludedStarts,{dryRun:1,quiet:1,impersonate:0});
  const c=generationConsistency(r.events.counts,{startedCount:1,endedCount:1,stoppedCount:0,streamEventCount:1},r.events.excludedStarts);
  assert.equal(c.status,"explained-filter-difference");assert.equal(c.differences[0].delta,2);
  assert.ok(!JSON.stringify(r).includes("secret-message"));
});

test("refresh retains workload metadata and legacy history never enters comparisons",async()=>{
  const h=host();h.load();
  h.controls.device.value="pc-a";h.controls.workload.value="startup-a";
  h.controls.cache.value="cold";h.controls.reload.onclick();
  const lab=h.load();h.tick(1300);
  assert.equal(h.last().environment.workload.deviceId,"pc-a");
  assert.equal(h.last().environment.workload.taskId,"startup-a");
  lab.destroy();
  const old=JSON.parse(h.store.get(key));delete old[0].detail.schemaVersion;
  h.store.set(key,JSON.stringify(old));h.load();
  const bundle=await h.exported();
  assert.equal(bundle.summaries[0].comparisonEligible,false);
  assert.ok(bundle.summaries[0].issues.includes("legacy-schema"));
});
test("daily run captures only counters, drains observer queues and releases listeners",async()=>{
  const h=host();h.load();h.clean();
  h.start("generation");
  h.ctx.eventSource.emit("gen");
  h.ctx.eventSource.emit("stream","secret-message");
  h.tick(300); // A real generation occupies a nonzero activity window.
  h.ctx.eventSource.emit("end");
  h.observers[0].queue.push({startTime:100,duration:100},{startTime:500,duration:75});
  h.observers[1].queue.push({startTime:500,duration:80,blockingDuration:20,scripts:[{sourceURL:"blob:secret-message"}]});
  h.tick(15000);h.clean();
  const r=h.last();
  assert.equal(h.stopped,1);
  assert.equal(r.page.longtask.totalMs,75);
  assert.equal(r.page.longFrame.blockingMs,20);
  assert.equal(r.events.counts.STREAM_TOKEN_RECEIVED,1);
  assert.equal(r.runtime.operations[0].calls,2);
  const out=await h.exported();
  assert.equal(out.groups.length,1);
  assert.ok(!JSON.stringify(out).includes("secret-message"));
  h.clean();
});
test("panel timing is click-to-observed-state, missed signals do not score",()=>{
  const h=host();h.load();h.start("session");
  h.listeners.get("click")({target:{closest:s=>s==="#tle-chat-tools-toggle"}});
  h.show();h.frame();h.tick(15000);h.clean();
  assert.equal(h.last().events.actions[0].transitionMs,17);
  assert.equal(h.last().events.actions[0].state,"open");
  h.start("session");h.tick(15000);
  assert.ok(h.last().issues.includes("no-signal"));h.clean();
});
test("never stop a pre-existing or replaced TLE sampler",()=>{
  const h=host();h.load();h.replace();h.start();h.tick(15000);h.clean();
  assert.equal(h.stopped,0);
  assert.ok(h.last().issues.includes("external-sampler"));
  const b=host();b.load();b.start();b.replace();b.tick(15000);b.clean();
  assert.equal(b.stopped,0);
  assert.ok(b.last().issues.includes("sampler-lost"));
});
test("hidden, unhealthy or unfinished runs stay out of grouped stats",async()=>{
  const h=host();const lab=h.load();h.start("idle");
  h.win.document.hidden=true;h.listeners.get("visibilitychange")();
  h.contract.packages[0].status="failed";
  h.ctx.eventSource.emit("chat");
  lab.stop();h.clean();
  assert.deepEqual(new Set(h.last().issues),new Set(["inactive-package","hidden","short","host-change","not-idle"]));
  assert.equal((await h.exported()).groups.length,0);
});
test("destroy and pagehide release owned sampler, pending start and timers",()=>{
  const h=host();const lab=h.load();h.controls.start.onclick();lab.destroy();h.clean();
  const b=host();b.load();b.start();b.listeners.get("pagehide")();b.clean();
  assert.equal(b.stopped,1);assert.equal(b.store.has(key),false);
});
test("refresh is tab-local, expires and is consumed once; re-enable waits for new Core",()=>{
  const h=host();h.load().destroy();h.store.set(arm,String(Date.now()-1));h.load();h.clean();
  h.controls.reload.onclick();assert.ok(h.store.has(arm));
  const lab=h.load();assert.ok(lab.active());assert.ok(!h.store.has(arm));
  h.tick(1300);h.clean();
  assert.equal(h.last().startup.totalToCoreReadyMs,1684.6);
  assert.equal(h.last().startup.backgroundMs,411.1);
  assert.ok(!h.store.get(key).includes("secret-message"));
  h.controls.enable.onclick();h.tick(2000);assert.ok(lab.active());
  h.install();h.tick(1500);h.clean();assert.equal(h.last().scene,"enable");
  h.controls.enable.onclick();h.tick(45000);h.clean();
  assert.equal(h.last().startup,null);assert.ok(h.last().issues.includes("timeout"));
});
test("missing capabilities are null, retained details are bounded",()=>{
  const h=host();h.win.PerformanceObserver.supportedEntryTypes=["longtask"];
  h.load();h.start();h.observers[0].queue=Array.from({length:100},()=>({startTime:600,duration:51}));
  h.tick(15000);h.clean();
  assert.equal(h.last().page.longFrame,null);
  assert.ok(h.last().page.longtask.details.length<=64);
  assert.equal(h.last().page.longtask.dropped,100-h.last().page.longtask.details.length);
  assert.equal(h.last().page.longtask.totalMs,5100);
});
test("module evidence is allow-listed; parallel phases do not inflate readiness",()=>{
  const sample=runtimeReport({sampleDurationMs:55,attribution:{sources:[
    {moduleId:"a",evidence:"unknown"},{moduleId:"b",evidence:"verified-loader-registration"}]}});
  assert.deepEqual(sample.attribution.verifiedModules.map(x=>x.moduleId),["b"]);
  assert.equal(startupReport({schemaVersion:1,totalToCoreReadyMs:10,stages:[{name:"a",durationMs:7},{name:"b",durationMs:7}]}).totalToCoreReadyMs,10);
});
test("split scenarios; exclude invalid records and small-sample P95",()=>{
  const rows=Array.from({length:20},(_,i)=>({id:i,group:"[1]",issues:[],metrics:{v:i+1}}));
  const groups=compareGroups([...rows,{...rows[0],group:"[2]"},{...rows[0],issues:["hidden"]}]);
  assert.equal(groups.length,2);
  assert.deepEqual(groups[0].stats.v,{n:20,median:10.5,max:20,p95:19});
  assert.equal(groups[1].stats.v.p95,null);
});

test("a control requires explicit opt-in, refuses a live Core and never toggles it",async()=>{
  const h=host(),lab=h.load();
  h.controls.control.checked=true;
  h.start("idle");
  assert.equal(lab.active(),false);
  assert.equal(h.win.__TAVERN_LAYOUT_ENGINE_V02__.state.ready,true);
  delete h.win.__TAVERN_LAYOUT_ENGINE_V02__;
  h.contract.core=null;h.contract.packages=[];
  h.start("idle");h.tick(15000);h.clean();
  assert.equal(h.last().control,true);
  assert.equal(h.last().runtime,null);
  assert.equal((await h.exported()).groups[0].version,"关闭对照");
  h.start("idle");h.install();h.tick(15000);
  assert.ok(h.last().issues.includes("tle-present"));
});
test("empty generation and unfinished streaming do not qualify",()=>{
  const h=host();h.load();
  h.start("generation");h.tick(15000);
  assert.ok(h.last().issues.includes("no-signal"));
  h.start("generation");h.ctx.eventSource.emit("gen");h.tick(15000);
  assert.ok(h.last().issues.includes("incomplete-generation"));h.clean();
});

test("suite loads the lab on first TLE tab activation only",async()=>{
  const h=host();
  const node={set innerHTML(s){this.markup=s;this.firstChild={};},querySelector:()=>({value:"daily",add(){},replaceChildren(){},append(){}})};
  const root={querySelector:s=>s===".lt-lab"?node:null,querySelectorAll:()=>[]};
  const win=h.win;
  win.document.getElementById=id=>id==="freesia-turbo-01-panel"?{__tiRoot:root}:null;
  win.localStorage=win.sessionStorage;
  win.location={href:"https://localhost/"};
  win.SillyTavern={getContext:()=>h.ctx};
  win.AbortController=AbortController;
  globalThis.window=win;
  globalThis.document=win.document;
  try {
    const {createTurboSuite}=await import("../modules/turbo-suite.js");
    const suite=createTurboSuite();
    suite.setActiveTab("bench",false);
    assert.equal(node.markup,undefined);
    suite.setActiveTab("tle",false);
    await new Promise(r=>setTimeout(r,20));
    assert.match(node.markup,/TLE 专项诊断/);
    assert.equal(node.textContent,undefined);
    h.clean();
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});
test("panel observer is scoped, settles after changes and disconnects",()=>{
  const h=host();
  let watching=false,callback;
  const panel={isConnected:true,getBoundingClientRect:()=>({height:5,width:5,left:0,top:0,right:5,bottom:5})};
  h.win.MutationObserver=class {
    constructor(fn){callback=fn;}
    observe(target){assert.equal(target,panel);watching=true;}
    disconnect(){watching=false;}
  };
  h.load();h.start("session");
  h.listeners.get("click")({target:{closest:s=>s==="#tle-chat-tools-toggle"}});
  h.win.document.querySelector=()=>panel;
  h.frame();assert.ok(watching);
  h.tick(50);callback([{},{}]);h.tick(190);h.frame();assert.ok(!watching);
  h.tick(15000);h.clean();
  const a=h.last().events.actions[0];
  assert.equal(a.panelMutations,2);assert.equal(a.lastPanelChangeMs,67);
  assert.equal(a.panelEnd,"quiet");
});
test("quota failure preserves export and provides a warning",async()=>{
  const h=host();h.win.sessionStorage.setItem=()=>{throw Error("quota");};
  h.load();h.start("scroll");
  h.listeners.get("scroll")({target:{id:"chat"}});h.tick(100);
  h.listeners.get("scroll")({target:{id:"chat"}});h.tick(14900);
  assert.match(h.controls.status.textContent,/刷新前导出/);
  const out=await h.exported();
  assert.equal(out.reports[0].events.scrollEvents,2);
  assert.equal(out.groups.length,1);h.clean();
});

 test("completed generations survive an unfinished later run and manual stop",()=>{
  const h=host(),lab=h.load();h.start("generation");
  h.ctx.eventSource.emit("gen");h.tick(10);h.ctx.eventSource.emit("stream");h.tick(10);h.ctx.eventSource.emit("end");
  h.tick(10);h.ctx.eventSource.emit("gen");h.tick(10);lab.stop();h.clean();
  const r=h.last();assert.equal(r.events.generation.completed,1);
  assert.equal(r.events.generation.sessions[1].status,"sample-ended");
  assert.equal(r.quality.status,"partial");assert.equal(r.quality.generation.completed,1);
 });
 test("late slow details and grouped interactions are retained without secrets",()=>{
  const h=host();h.load();h.start();
  h.observers[0].queue=Array.from({length:3000},(_,i)=>({startTime:400+i,duration:i===2998?999:51}));
  h.observers[2].queue=["pointerup","mouseup","click"].map(name=>({name,interactionId:23,startTime:500,duration:120,processingStart:520,processingEnd:550,target:{id:"secret-message",tagName:"BUTTON"}}));
  h.tick(15000);h.clean();const r=h.last();
  assert.equal(r.page.longtask.count,3000);assert.ok(r.page.longtask.details.some(x=>x.durationMs===999));
  assert.equal(r.page.interaction.count,1);assert.equal(r.page.interaction.eventCount,3);
  assert.equal(r.page.interaction.details[0].presentationMs,70);
  assert.ok(!JSON.stringify(r).includes("secret-message"));
 });

test("failed performance observers are explicit and do not prevent other cleanup",()=>{
  const h=host();const Native=h.win.PerformanceObserver;
  h.win.PerformanceObserver=class extends Native {observe(options){super.observe(options);if(options.type==="event") throw Error("unsupported implementation");}};
  const raf=h.win.requestAnimationFrame,timeout=h.win.setTimeout;
  h.load();h.start();h.tick(15000);h.clean();
  assert.equal(h.last().page.capabilities.interaction.status,"failed");
  assert.ok(h.last().issues.includes("probe-failed"));
  assert.equal(h.win.requestAnimationFrame,raf);assert.equal(h.win.setTimeout,timeout);
});
test("generation-time tasks include delayed observer delivery after generation ended",()=>{
  const h=host();h.load();h.start("generation");h.ctx.eventSource.emit("gen");
  h.tick(1000);h.ctx.eventSource.emit("end");
  h.observers[0].queue.push({startTime:400,duration:500});
  h.tick(14000);h.clean();
  const g=h.last().events.generation.sessions[0];assert.equal(g.longtaskCount,1);assert.equal(g.longtaskOverlapMs,500);
});

test("three-way wizard starts pure ST on APP_READY without waiting for Core Ready",()=>{
  const h=host(),lab=h.load();
  h.ctx.event_types.APP_READY="ready";
  h.controls.device.value="pc-a";
  h.controls.workload.value="long-1800";
  h.controls.cache.value="warm";
  h.controls.target.value="1800";
  h.controls.compare.onclick();
  assert.ok(h.store.has(arm));
  assert.match(lab.label(),/纯酒馆 ST/);
  lab.destroy();
  // The operator disables Bootstrap/Loader before the reserved refresh.
  delete h.win.__TAVERN_LAYOUT_ENGINE_V02__;
  h.contract.core=null;
  const resumed=h.load();
  h.tick(20);
  h.ctx.eventSource.emit("ready");
  h.tick(1);
  const report=h.last();
  assert.equal(report.comparison.cohort,"pure-st");
  assert.equal(report.comparison.verification,"verified");
  assert.equal(report.startup,null);
  assert.ok(report.hostReadyMs>=20);
  assert.ok(!report.issues.includes("comparison-mismatch"));
  resumed.destroy();
  h.clean();
});

test("first-open comparison uses visible defaults and starts with a normal button click",()=>{
  const h=host(),lab=h.load(true,false);
  assert.match(h.controls.device.value,/^device-/);
  assert.match(h.controls.workload.value,/^tle-/);
  assert.equal(h.controls.cache.value,"warm");
  h.controls.compare.click();
  assert.ok(h.store.has(arm));
  assert.match(h.controls.status.textContent,/纯酒馆 ST/);
  assert.equal(h.controls.compare.textContent,"查看当前采样");
  lab.destroy();
});
test("empty identifiers are regenerated; unknown cache gives actionable status",()=>{
  const h=host(),lab=h.load();
  h.controls.device.value="";h.controls.workload.value="";h.controls.cache.value="unknown";
  h.controls.compare.click();
  assert.ok(!h.store.has(arm));
  assert.match(h.controls.status.textContent,/请选择缓存条件/);
  h.controls.cache.value="warm";
  h.controls.compare.click();
  assert.ok(h.store.has(arm));
  lab.destroy();
});
test("a restored unfinished comparison can be resumed rather than silently locked",()=>{
  const h=host(),lab=h.load();
  h.controls.compare.click();lab.destroy();
  h.store.delete(arm);
  const resumed=h.load(true,false);
  assert.equal(h.controls.compare.disabled,false);
  assert.equal(h.controls.compare.textContent,"恢复三组对照");
  assert.match(h.controls.status.textContent,/已恢复上次/);
  h.controls.compare.click();
  assert.ok(h.store.has(arm));
  resumed.destroy();
});


test("Stable deferred regex registration is pending, never healthy before active",()=>{
  const c={core:{ready:true},loader:{version:"2.0.11",channel:"stable"},packages:[
    {id:"navigation",enabled:true,status:"active"},
    {id:"regex.grouping",enabled:true,status:"registered"}
  ]};
  assert.equal(tleHealth(c),"pending-optional");
  c.packages[1].status="failed";assert.equal(tleHealth(c),"inactive-package");
  c.packages[1].status="registered";c.packages[0].status="registered";
  assert.equal(tleHealth(c),"inactive-package");
  c.packages[0].status="active";c.packages[1].status="active";
  assert.equal(tleHealth(c),"ready");
  c.packages[1].status="registered";c.loader.version="2.0.10";
  assert.equal(tleHealth(c),"inactive-package");
  c.packages[1].enabled=false;assert.equal(tleHealth(c),"ready");
});

test("startup report preserves verified artifact identity without arbitrary fields",()=>{
  const bundle="a".repeat(64), loader="b".repeat(64), commit="c".repeat(40);
  const s=startupReport({schemaVersion:1,buildIdentity:{bundleSha256:bundle,loaderSha256:loader,
    loaderSourceCommit:commit,bundleVersion:"0.3.494",revision:23,source:"lkg",format:"signed-bundle",secret:"do-not-export"}});
  assert.equal(s.buildIdentity.bundleSha256,bundle);
  assert.equal(s.buildIdentity.loaderSha256,loader);
  assert.equal(s.buildIdentity.loaderSourceCommit,commit);
  assert.equal(s.buildIdentity.revision,23);
  assert.equal(s.buildIdentity.secret,undefined);
  assert.equal(startupReport({schemaVersion:1,buildIdentity:{bundleSha256:"invalid"}}).buildIdentity.bundleSha256,null);
});

test("retired virtualization-off scene is unavailable to new runs",()=>{
  const h=host(),lab=h.load();
  assert.ok(!h.controls.scene.options.some(o=>o.value==="floor-hide"));
  assert.ok(h.controls.scene.options.some(o=>o.value==="floor-hide-virtual"));
  h.start("floor-hide");
  assert.equal(lab.active(),false);
  assert.match(h.controls.status.textContent,/已取消虚拟化关闭/);
  h.clean();
});

test("unchanged sampling prompt does not republish UI or countdown; deadline still ends sampling",()=>{
  const h=host(),lab=h.load();h.start("daily");
  const changes=h.changes,label=lab.label();
  assert.doesNotMatch(label,/剩 \d+ 秒/);
  h.tick(5000);
  assert.equal(h.changes,changes);
  assert.equal(lab.label(),label);
  h.tick(10000);
  assert.equal(lab.active(),false);
  h.clean();
});
