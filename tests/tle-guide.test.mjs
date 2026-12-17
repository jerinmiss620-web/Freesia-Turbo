import test from "node:test";
import assert from "node:assert/strict";
import {host,arm,key} from "./helpers/host.mjs";
import {chatSnapshot} from "../modules/tle-chat.js";
import {readReportBundle} from "../modules/tle-schema.js";
import {summarize,compareVariants} from "../modules/tle-report.js";
import {hints,standard,comparisonStages,comparisonCohorts,verifyComparisonCohort} from "../modules/tle-guide.js";
import {SCENES} from "../modules/tle-report.js";

function setup(virtual=true) {
  const h=host();
  let mounted=2,watch=0;
  const chat={childElementCount:9000,querySelectorAll(selector){
    assert.equal(selector,":scope > .mes");return {length:mounted};
  }};
  h.win.document.getElementById=id=>id==="chat"?chat:null;
  h.win.MutationObserver=class{
    observe(target){assert.equal(target,chat);watch++;}
    disconnect(){watch--;}
  };
  h.ctx.event_types.CHAT_LOADED="loaded";
  h.ctx.event_types.GENERATION_STOPPED="stop";
  const set=(id,n,m)=>{
    h.ctx.chatId=id;h.ctx.characterId=id?0:null;h.ctx.chat=Array(n);
    mounted=m;
  };
  set(null,2,2);
  const lab=h.load(virtual);
  h.controls.target.value=1800;
  const trigger=()=>h.listeners.get("click")({target:{closest:()=>false}});
  function change(id,n,m,click=true) {
    if(click) trigger();
    h.tick(120);set(id,Math.min(2,n),0);h.ctx.eventSource.emit("chat",id);
    h.frame();h.frame();h.tick(200);set(id,n,m);h.ctx.eventSource.emit("loaded");
    h.tick(160);h.frame();h.tick(1);
    assert.equal(watch,0);
  }
  return {h,lab,change,set};
}
for(const virtual of [true,false]) test("home → 1800 → home uses stable Context with virtualizer "+virtual,async()=>{
  const {h,lab,change}=setup(virtual);
  h.start("roundtrip");h.tick(2300);
  assert.match(lab.label(),/1800/);
  change("secret-chat",1800,virtual?8:1800);
  assert.match(lab.label(),/关闭聊天/);
  h.tick(2000);change(null,9,9);
  assert.ok(!lab.active());h.clean();
  const r=h.last(),c=r.events.chat;
  assert.equal(r.quality.status,"complete");
  assert.equal(c.maxConfirmed,1800);
  assert.deepEqual([c.initial.kind,c.transitions[0].stable.kind,c.end.kind],["home","long","home"]);
  assert.equal(c.transitions[0].changed.contextLength,2);
  assert.equal(c.transitions[0].changed.total,null);
  assert.equal(c.transitions[0].loaded.contextLength,1800);
  assert.equal(c.transitions[0].stable.mounted,virtual?8:1800);
  assert.equal(c.transitions[0].stable.virtualization.active,virtual);
  assert.equal(c.transitions[0].stable.visible,null);
  assert.deepEqual(r.guide.windows.map(w=>w.kind),["open","close"]);
  assert.ok(r.guide.outsideMs>=4300);
  const out=await h.exported();
  assert.equal(out.groups[0].conditions[2].floors,1800);
  assert.equal(out.groups[0].stats.roundtripFrameMs.median,308);
  assert.ok(!JSON.stringify(out).includes("secret-chat"));
  const restored=readReportBundle(JSON.stringify(out))[0];
  assert.deepEqual(restored.detail.events.chat,c);
  assert.deepEqual(restored.detail.guide,r.guide);
  assert.equal(restored.summary.group,out.summaries[0].group);
});
test("switching instead of closing never completes a roundtrip",()=>{
  const {h,lab,change}=setup();h.start("roundtrip");
  change("a",1800,8);change("b",1800,9);
  assert.ok(lab.active());lab.stop();h.clean();
  assert.equal(h.last().quality.status,"invalid");
  assert.equal(h.last().guide.reason,"manual");
  assert.ok(h.last().issues.includes("changed-target"));
});
test("short, empty, home and multiple switches stay distinct",()=>{
  const {h,change,lab}=setup();h.controls.goal.value=3;h.start("chat");
  change("blank",0,0);change("small",9,8);change("large",1800,8);
  assert.ok(lab.active());change("short",10,7);
  const r=h.last();assert.equal(r.guide.count,3);
  assert.equal(r.events.chat.maxConfirmed,1800);
  assert.deepEqual(r.events.chat.transitions.map(x=>x.stable.kind),["empty","short","long","short"]);h.clean();
});
test("a missing trigger preserves partial evidence but cannot score",()=>{
  const {h,change}=setup();h.start("chat");change("a",1800,8,false);
  assert.equal(h.last().quality.status,"partial");
  assert.ok(h.last().issues.includes("missing-trigger"));h.clean();
});
test("lack of identity or conflicting length is never resolved from mounted nodes",()=>{
  const {h}=setup();
  for(const ctx of [{chat:Array(9)},{chat:Array(1),chatId:"a"},{chat:Array(9),chatId:"a",totalMes:1800},
    {chat:Array(9),chatId:"a",chatIsPartial:true}]) {
    const r=chatSnapshot(h.win,ctx,null,0,"stable");
    assert.equal(r.total,null);assert.equal(r.mounted,2);assert.equal(r.virtualization.active,null);
  }
});
test("scroll waits for the target, starts its own deadline and excludes waiting work",async()=>{
  const {h,change,lab}=setup();h.start("scroll");
  const scroll=()=>h.listeners.get("scroll")({target:{id:"chat"}});
  change("short",5,5);scroll();h.tick(11000);
  change("long",1800,8);scroll();
  h.observers[0].queue.push({startTime:1000,duration:900},{startTime:14000,duration:70});
  h.tick(5000);scroll();assert.match(lab.label(),/滚动中/);h.tick(10000);h.clean();
  assert.equal(h.last().guide.effectiveMs,15000);
  assert.equal(h.last().page.longtask.maxMs,900);
  assert.equal((await h.exported()).groups[0].stats.maxLongTaskMs.median,70);
});
test("scroll on a wrong workload times out, offers retry and releases listeners",()=>{
  const {h,lab}=setup();h.start("scroll");h.tick(15000);h.clean();
  assert.equal(h.last().quality.status,"invalid");assert.match(lab.label(),/超时/);
  h.controls.retry.onclick();h.tick(350);assert.ok(lab.active());lab.stop();h.clean();
});
test("generation uses the actual start through stop and ignores orphan ends and previews",()=>{
  const {h,lab}=setup();h.start("generation");
  h.ctx.eventSource.emit("gen","quiet");h.ctx.eventSource.emit("end");h.tick(8000);
  assert.match(lab.label(),/发送/);h.ctx.eventSource.emit("gen","normal");h.tick(2150);
  assert.match(lab.label(),/活动中/);h.ctx.eventSource.emit("stop");h.ctx.eventSource.emit("end");h.tick(300);
  assert.equal(h.last().guide.effectiveMs,2150);assert.equal(h.last().events.generation.stopped,1);
  assert.equal(h.last().guide.reason,"complete");h.clean();
});
test("standard wizard restores refresh settings, skips, retries and exits",()=>{
  const {h,lab}=setup();h.controls.device.value="pc-a";h.controls.standard.onclick();
  assert.ok(h.store.has(arm));lab.destroy();
  const next=h.load();h.tick(1350);assert.equal(h.last().guide.wizard.index,0);
  assert.equal(h.last().environment.workload.deviceId,"pc-a");assert.equal(h.store.has(arm),false);
  next.advance();h.tick(450);assert.match(next.label(),/静置/);
  h.controls.skip.onclick();h.tick(450);assert.match(next.label(),/1800/);
  next.stop();assert.equal(h.last().guide.wizard.index,2);assert.deepEqual(h.last().guide.wizard.skipped,["idle"]);
  h.controls.retry.onclick();h.tick(500);assert.match(next.label(),/1800/);
  h.controls.exit.onclick();assert.equal(next.pending(),false);h.clean();
});
test("control startup uses only the host readiness signal",()=>{
  const {h,lab}=setup();delete h.win.__TAVERN_LAYOUT_ENGINE_V02__;
  h.ctx.event_types.APP_READY="ready";h.contract.core=null;h.contract.packages=[];
  h.controls.control.checked=true;h.controls.standard.onclick();lab.destroy();
  h.load();h.tick(2400);h.ctx.eventSource.emit("ready");h.tick(5);h.clean();
  assert.equal(h.last().hostReadyMs,2400);assert.equal(h.last().startup,null);
  assert.equal(h.last().guide.effectiveMs,2400);
});
test("cancelled reservation never starts after refresh",()=>{
  const {h,lab}=setup();h.controls.standard.onclick();lab.stop();
  assert.ok(!h.store.has(arm));h.controls.exit.onclick();h.load();h.clean();assert.ok(!h.store.has(key));
});
test("missing cache is not comparable, control and virtualization are separate axes",()=>{
  const {h,change}=setup();h.start("roundtrip");change("long",1800,8);change(null,2,2);
  const r=h.last(),a=summarize(r);r.id="b";r.environment.boosts.vlist=false;
  const b=summarize(r);assert.equal(compareVariants([a,b],"settings").length,0);
  assert.equal(compareVariants([a,b],"virtualization")[0].descriptiveOnly,true);
  r.control=true;r.runtime=null;r.after={};r.before={};
  assert.equal(compareVariants([b,summarize(r)],"control").length,1);
  r.environment.workload.cache="unknown";assert.equal(summarize(r).comparisonEligible,false);
});
test("every scene has an instruction and complete valid panel transitions finish early",()=>{
  for(const scene in SCENES) if(scene!=="floor-hide") assert.ok(hints[scene]);
  const h=host();const lab=h.load();h.start("session");
  h.listeners.get("click")({target:{closest:s=>s==="#tle-chat-tools-toggle"}});
  h.show();h.frame();h.tick(125);assert.ok(!lab.active());h.clean();
  assert.equal(h.last().guide.count,1);
});

test("per-window evidence clips retained activity, shifts Core time and excludes anonymous scripts",async()=>{
  const {windowEvidence}=await import("../modules/tle-analysis.js");
  const run={guide:{windows:[{kind:"open",offsetMs:100,durationMs:100}]},
    page:{longtask:{details:[{offsetMs:0,durationMs:120},{offsetMs:150,durationMs:90}],dropped:4}},
    coreClock:{offsetMs:50},runtime:{attribution:{longFrames:{details:[
      {offsetMs:10,durationMs:300,scripts:[
        {executionOffsetMs:30,durationMs:50,moduleId:"verified",evidence:"verified-loader-registration"},
        {executionOffsetMs:80,durationMs:40,moduleId:"guessed",evidence:"unknown"},
        {executionOffsetMs:180,durationMs:40,moduleId:"outside",evidence:"verified-loader-registration"}]}
    ]}}}};
  const [w]=windowEvidence(run);
  assert.equal(w.longtask.overlapMs,70);assert.ok(w.longtask.truncated);
  assert.equal(w.longFrame,null);assert.deepEqual(w.coreScripts.verified,[{moduleId:"verified",overlapMs:30}]);
  assert.equal(w.coreScripts.unassignedMs,40);
  delete run.coreClock;
  assert.equal(windowEvidence(run)[0].coreScripts,null);
});

test("a resource panel must open and receive a follow-up operation",()=>{
  const h=host();const lab=h.load();h.start("worldbooks");
  h.listeners.get("click")({target:{closest:s=>s==="#WIDrawerIcon"}});
  h.show();h.frame();h.tick(500);assert.ok(lab.active());assert.match(lab.label(),/滚动/);
  h.listeners.get("scroll")({target:{closest:s=>s==="#WorldInfo"}});
  h.tick(351);h.clean();
  assert.equal(h.last().guide.count,1);
  assert.deepEqual(h.last().guide.windows.map(x=>x.kind),["panel-open","resource-scroll"]);
});
test("panel timeout cannot score and a missing APP_READY remains explicit",()=>{
  const h=host();const lab=h.load();h.start("hub");h.tick(15000);
  assert.equal(h.last().guide.reason,"timeout");assert.equal(h.last().quality.status,"invalid");
  delete h.win.__TAVERN_LAYOUT_ENGINE_V02__;h.contract.core=null;h.contract.packages=[];
  h.controls.control.checked=true;h.controls.reload.onclick();lab.destroy();h.load();h.tick(10);
  assert.ok(h.last().issues.includes("no-host-ready"));assert.equal(h.last().hostReadyMs,null);h.clean();
});
test("single scroll event cannot enter strict comparisons",async()=>{
  const {h,set}=setup();set("a",1800,8);h.start("scroll");
  h.listeners.get("scroll")({target:{id:"chat"}});h.tick(15000);h.clean();
  const out=await h.exported();
  assert.equal(out.groups.length,0);assert.ok(out.summaries[0].comparisonReasons.includes("insufficient-scroll"));
});

test("pure ST guide excludes TLE-only panels and validates all three comparison cohorts",()=>{
  assert.deepEqual(standard(true),[...comparisonStages]);
  assert.ok(!standard(true).includes("hub"));
  assert.ok(!standard(true).includes("characters"));
  assert.ok(!standard(true).includes("worldbooks"));
  assert.deepEqual(standard(false).slice(-3),["hub","characters","worldbooks"]);
  const [pure,stable,test]=comparisonCohorts;
  assert.equal(verifyComparisonCohort(pure,{health:"no-core",version:null},false).verification,"verified");
  assert.equal(verifyComparisonCohort(pure,{health:"no-core",version:null},true).verification,"mismatch");
  assert.equal(verifyComparisonCohort(stable,{health:"ready",version:"0.3.475",channel:"stable"},false).verification,"verified");
  assert.equal(verifyComparisonCohort(stable,{health:"ready",version:"0.3.485",channel:"stable"},false).verification,"verified");
  const locked={...stable,expectedCoreVersion:"0.3.485"};
  assert.equal(verifyComparisonCohort(locked,{health:"ready",version:"0.3.485",channel:"stable"},false).verification,"verified");
  assert.equal(verifyComparisonCohort(locked,{health:"ready",version:"0.3.486",channel:"stable"},false).verification,"mismatch");
  assert.equal(verifyComparisonCohort(stable,{health:"ready",version:"0.3.485",channel:"test"},false).verification,"mismatch");
  assert.equal(verifyComparisonCohort(test,{health:"ready",version:"0.3.479",channel:"test"},false).verification,"verified");
  assert.equal(verifyComparisonCohort(test,{health:"ready",version:"0.3.479",channel:"stable"},false).verification,"mismatch");
});
