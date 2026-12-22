import test from "node:test";
import assert from "node:assert/strict";
import {startTailProbe,tailReport} from "../modules/tail-probe.js";

test("time-align a slow callback, a later iframe, removed floors, replaced bodies and browser entries",()=>{
  let now=1000, detached=false, replaced=false, disconnected=false, cleared=false;
  const old={querySelector:()=>({}),contains:()=>true};
  const mid={querySelector:()=>({}),contains:()=>!replaced};
  const chat={getElementsByClassName:()=>[old,mid,{}],contains:r=>r!==old||!detached};
  class Perf {
    static supportedEntryTypes=["long-animation-frame","longtask"];
    observe({type}){assert.equal(type,"long-animation-frame")}
    disconnect(){disconnected=true}
    takeRecords(){return [{entryType:"long-animation-frame",startTime:1425,duration:262,styleAndLayoutStart:1625,
      scripts:[{sourceURL:"https://secret.example/third-party/JS-Slash-Runner/a.js",duration:91,forcedStyleAndLayoutDuration:13}]}]}
  }
  const win={PerformanceObserver:Perf,setTimeout:()=>42,clearTimeout:id=>{cleared=id===42;},document:{}};
  const tail={iframeTimeline:[{createdAtMs:688}],listeners:{received:[{index:6,atMs:13,syncMs:7,afterReturnMs:576}],
    rendered:[{index:1,atMs:617,syncMs:12}]}};
  const probe=startTailProbe(win,chat,tail,now,()=>now);
  now+=687;detached=true;replaced=true;
  probe.batch([{removedNodes:[old]}],false,0);probe.frame(1425,1687);
  probe.stop();
  const d=tail.diagnostic;
  assert.equal(d.earlierRowsRemoved,1);assert.equal(d.earlierTextsReplaced,1);
  assert.equal(d.gaps[0].listenerWindows[0].stage,"afterReturn");
  assert.equal(d.gaps[0].listenerWindows[1].stage,"sync");
  assert.equal(d.tasks[0].layoutToEndMs,62);
  assert.equal(d.tasks[0].scripts[0].origin,"helper");
  assert.doesNotMatch(JSON.stringify(d),/secret|https/);
  assert.match(tailReport({parts:{tail}}),/停顿结束后/);
  assert.ok(disconnected&&cleared);
});

test("locked console still allows TT row comparison and late remounts without confusing scroll with refresh",()=>{
  const make=id=>({getAttribute:()=>String(id),classList:{contains:n=>n==="mes"}});
  const a=make(10), b=make(11), chat={children:[a,b]};
  const win={console:Object.freeze({info(){}}),setTimeout(){},clearTimeout(){}};
  let now=0;
  const tail={iframeTimeline:[{position:"last",kind:"helperMessage",absentAtMs:1138},
    {position:"last",kind:"helperMessage"},{position:"earlier",kind:"helperMessage",absentAtMs:1200}]};
  const probe=startTailProbe(win,chat,tail,0,()=>now,true);
  const update=rows=>{
    now+=800;chat.children=rows;
    probe.batch([{type:"childList",target:chat}],false,0);
  };
  update([b,make(12)]);update([a,b]);update([]);update([make(10),b]);probe.stop();
  const s=tail.diagnostic.surface;
  assert.equal(s.signal,"unavailable");assert.equal(s.fullBatches,0);
  assert.equal(s.replacements,1);assert.equal(s.repeated,0);
  assert.equal(s.batches.at(-1).atMs,3200);
  assert.equal(s.lastHelperAdded,2);assert.equal(s.lastHelperGone,1);
  assert.match(tailReport({parts:{tail}}),/无法判断次数/);
});

test("non-managed runs never attach and TT summaries cap stored records and distinguish timing overlap",()=>{
  const info=()=>{}, win={console:{info},setTimeout(){},clearTimeout(){}},chat={children:[]};
  const plain={};startTailProbe(win,chat,plain,0,()=>100).stop();
  assert.equal(win.console.info,info);assert.equal(plain.diagnostic.surface,undefined);
  const tail={listeners:{rendered:[{index:4,origin:"unknown",atMs:75,syncMs:1,afterReturnMs:60}]},events:[{name:"received",atMs:5,listenersMs:20},{name:"rendered",atMs:70,listenersMs:85}]};
  const probe=startTailProbe(win,chat,tail,0,()=>100,true);
  for(let i=0;i<100;i++) win.console.info("Rendered bounded projection (5/56) in 0.036 seconds.");
  probe.stop();
  const s=tail.diagnostic.surface;
  assert.equal(s.completed,100);assert.equal(s.renders.length,16);assert.ok(s.limited);
  assert.deepEqual(s.renders[0].events,["rendered"]);
  assert.deepEqual(s.renders[0].listenerWindows,[{event:"rendered",index:4,origin:"unknown",overlapMs:25}]);
  assert.equal(win.console.info,info);
});
