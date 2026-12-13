// 60 seconds of real elapsed time; browser entries and host events are synthetic.
// Measures Turbo probe code under Node, not native browser/Core overhead.
import {performance} from "node:perf_hooks";
import {EventEmitter} from "node:events";
import {mkdir,writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {startProbe} from "../modules/tle-probe.js";
import {createGuide} from "../modules/tle-guide.js";
const observers=[],listeners=new Set(),rafs=new Set(),bus=new EventEmitter();
class Observer {
  static supportedEntryTypes=["longtask","long-animation-frame","event"];
  constructor(fn){this.fn=fn;}
  observe({type}){this.type=type;observers.push(this);}
  disconnect(){this.off=true;}
  takeRecords(){return [];}
}
const dom={addEventListener(n,f){listeners.add(f);},removeEventListener(n,f){listeners.delete(f);},
  hidden:false,querySelector(){return null;}};
const win={...dom,document:dom,performance,PerformanceObserver:Observer,
  requestAnimationFrame(fn){const id=setTimeout(()=>{rafs.delete(id);fn(performance.now());},16);rafs.add(id);return id;},
  cancelAnimationFrame(id){clearTimeout(id);rafs.delete(id);}};
const context=()=>({eventSource:bus,event_types:{GENERATION_STARTED:"start",GENERATION_ENDED:"end",STREAM_TOKEN_RECEIVED:"stream"}});
const start=performance.now();
const guide=createGuide({scene:"daily",initial:{total:null},elapsed:()=>performance.now()-start,issues:[]});
const stop=startProbe({win,context,own:()=>false,start,daily:true,guide});
let labelMs=0;
const tick=setInterval(()=>{const t=performance.now();guide.label();labelMs+=performance.now()-t;},500);
let batches=0,interactionId=0;
bus.emit("start");
const workload=setInterval(()=>{
  const t=performance.now();batches++;
  for(let i=0;i<50;i++) bus.emit("stream");
  for(const o of observers) {
    const rows=Array.from({length:o.type==="long-animation-frame"?4:50},(_,i)=>o.type==="event"?
      {startTime:t,duration:80,processingStart:t+10,processingEnd:t+30,name:"click",interactionId:++interactionId,target:{tagName:"BUTTON"}}:
      {startTime:t,duration:51+i,blockingDuration:10,scripts:[{duration:20,forcedStyleAndLayoutDuration:3,executionStart:t,sourceURL:"blob:synthetic"}]});
    o.fn({getEntries:()=>rows});
  }
},100);
await new Promise(resolve=>setTimeout(resolve,60000));
clearInterval(tick);clearInterval(workload);bus.emit("end");
const end=performance.now(),result=stop(end);
assert.equal(listeners.size,0);assert.equal(rafs.size,0);assert.equal(bus.eventNames().length,0);
assert.ok(observers.every(o=>o.off));
assert.ok(result.page.longtask.details.length<=64);assert.ok(result.page.longFrame.details.length<=64);
assert.ok(result.page.interaction.observedUniqueLowerBound<=16384);
const bytes=Buffer.byteLength(JSON.stringify(result));
const report={evidence:"60-second-node-synthetic-entry-replay",realHost:false,node:process.version,
  platform:process.platform,architecture:process.arch,durationMs:end-start,batches,
  counts:{longtasks:result.page.longtask.count,longFrames:result.page.longFrame.count,events:result.page.eventTiming.count,streams:result.events.counts.STREAM_TOKEN_RECEIVED},
  overhead:result.page.overhead,labelMs,targetRatio:.005,meetsTargetInThisHarness:result.page.overhead.ratio<=.005,
  serializedBytes:bytes,interactionOverflowEvents:result.page.interaction.overflowEvents,
  cleanup:{listeners:listeners.size,raf:rafs.size,busListeners:bus.eventNames().length,allObserversDisconnected:true},
  limitations:["Synthetic entries, no native browser or TLE Core","Real-host measurements are reported separately; TT not tested","Label computation reported separately. DOM UI, Core, setup before probe, reporting and harness scheduling excluded"]};
await mkdir(new URL("../evidence/",import.meta.url),{recursive:true});
await writeFile(new URL("../evidence/guided-sampler-overhead.json",import.meta.url),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report,null,2));
