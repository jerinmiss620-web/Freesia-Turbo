import test from "node:test";
import assert from "node:assert/strict";
import {createBehaviorGuide,makeBehaviorSteps,behaviorType,floorPreflight} from "../modules/tle-behavior-guide.js";
import {startLifecycleProbe} from "../modules/tle-lifecycle-probe.js";
test("guided behavior requires preparation, scoped trigger, two frames and confirmation",()=>{
 let clock=0,done=0;const listeners=new Map(),issues=[];
 const doc={addEventListener:(k,f)=>listeners.set(k,f),removeEventListener:k=>listeners.delete(k),querySelector:()=>null,querySelectorAll:()=>[]};
 const g=createBehaviorGuide({win:{document:doc},context:()=>({chat:[]}),own:()=>false,virtual:()=>({enabled:false}),scene:"quick-switch",type:"preset",initial:{},target:1800,elapsed:()=>clock,deadline(){},complete(){done++},issues,rounds:1});
 g.mount();assert.equal(g.confirm(),true);assert.equal(g.confirm(),false);
 const click=()=>listeners.get("click")({type:"click",target:{closest:s=>s.includes("#tle-quick-picker")||s.includes("button")&&!s.includes("#tle-chat-tools-toggle")?{}:null}});
 for(let i=0;i<2;i++){click();clock+=16;g.frameGap();clock+=16;g.frameGap();assert.equal(g.confirm(),true);}
 assert.equal(g.confirm(),false);clock+=801;assert.equal(g.confirm(),true);assert.equal(done,1);
 const r=g.finish({},clock,"complete");assert.equal(r.behavior.steps.length,4);assert.equal(r.effectiveMs,64);g.dispose();assert.equal(listeners.size,0);
});
test("floor guide gates actual workload and virtual mode",()=>{
 assert.equal(floorPreflight("floor-hide",false,1800,1800),null);
 assert.equal(floorPreflight("floor-hide",true,1800,1800),"virtualization");
 assert.equal(floorPreflight("floor-hide-virtual",true,2,1800),"workload");
 assert.equal(behaviorType("plan-apply","preset"),"role-plan");
 assert.deepEqual(makeBehaviorSteps("floor-hide","floor-hide").map(x=>x.id),["baseline","hide","scroll","auto-on","auto-generation","auto-off","restore","cleanup"]);
});
test("lifecycle matches explicit additions, duplicates and removals; once remains uncertain",()=>{
 const win={EventTarget,performance,setTimeout,clearTimeout,setInterval,clearInterval};const target=new EventTarget(),cb=()=>{},before=EventTarget.prototype.addEventListener;
 const stop=startLifecycleProbe(win);try{
 target.addEventListener("test",cb);target.addEventListener("test",cb);assert.equal(stop.checkpoint().listenerOpen,1);
 target.removeEventListener("test",cb);assert.equal(stop.checkpoint().listenerOpen,0);
 target.addEventListener("once",cb,{once:true});assert.equal(stop.checkpoint().listenerUncertain,1);target.removeEventListener("once",cb);
 }finally{stop();}assert.equal(EventTarget.prototype.addEventListener,before);
});
