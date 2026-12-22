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
