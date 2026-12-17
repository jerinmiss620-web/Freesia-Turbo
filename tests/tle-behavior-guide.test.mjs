import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {createBehaviorGuide,makeBehaviorSteps,behaviorType,behaviorSelection,floorPreflight,behaviorStages,isBehavior} from "../modules/tle-behavior-guide.js";
import {startLifecycleProbe} from "../modules/tle-lifecycle-probe.js";
test("guided behavior requires preparation, scoped trigger, two frames and confirmation",()=>{
 let clock=0,done=0;const listeners=new Map(),issues=[];
 const doc={addEventListener:(k,f)=>listeners.set(k,f),removeEventListener:k=>listeners.delete(k),querySelector:()=>null,querySelectorAll:()=>[]};
 const g=createBehaviorGuide({win:{document:doc},context:()=>({chat:[]}),own:()=>false,virtual:()=>({enabled:false}),scene:"quick-switch",type:"preset",initial:{},target:1800,elapsed:()=>clock,deadline(){},complete(){done++},issues,rounds:1});
 g.mount();assert.equal(g.confirm(),true);assert.equal(g.confirm(),false);
 const click=()=>listeners.get("click")({type:"click",target:{closest:s=>s==='#tle-quick-picker[data-tle-quick-panel="information.quick.preset"] .tle-quick-option'?{}:null}});
 for(let i=0;i<2;i++){click();assert.equal(g.uiUpdateBlocked(),true);clock+=16;g.frameGap();clock+=16;g.frameGap();assert.equal(g.uiUpdateBlocked(),false);assert.equal(g.confirm(),true);}
 assert.equal(g.confirm(),false);clock+=801;assert.equal(g.confirm(),true);assert.equal(done,1);
 const r=g.finish({},clock,"complete");assert.equal(r.behavior.steps.length,4);assert.equal(r.effectiveMs,64);g.dispose();assert.equal(listeners.size,0);
});
test("floor guide gates actual workload and virtual mode",()=>{
 assert.deepEqual(behaviorStages,["quick-switch","plan-apply","floor-hide-virtual","feature-lifecycle"]);
 assert.equal(isBehavior("floor-hide"),false);
 assert.equal(floorPreflight("floor-hide-virtual",true,1800,1800),null);
 assert.equal(floorPreflight("floor-hide-virtual",false,1800,1800),"virtualization");
 assert.equal(floorPreflight("floor-hide-virtual",true,2,1800),"workload");
 assert.equal(behaviorType("plan-apply","preset"),"role-plan");
 assert.equal(behaviorType("quick-switch","world-info"),"world-info");
 assert.equal(behaviorType("quick-switch","background"),"preset");
 assert.deepEqual(makeBehaviorSteps("floor-hide-virtual","floor-hide").map(x=>x.id),["baseline","baseline-scroll","hide","scroll","auto-on","auto-generation","auto-off","restore","cleanup"]);
 assert.match(makeBehaviorSteps("floor-hide-virtual","floor-hide")[7].text,/楼层范围/);
 assert.match(makeBehaviorSteps("plan-apply","role-binding")[1].text,/另一张已绑定/);
});
test("lifecycle matches explicit additions, duplicates and removals; once remains uncertain",()=>{
 const win={EventTarget,performance,setTimeout,clearTimeout,setInterval,clearInterval};const target=new EventTarget(),cb=()=>{},before=EventTarget.prototype.addEventListener;
 const stop=startLifecycleProbe(win);try{
 target.addEventListener("test",cb);target.addEventListener("test",cb);assert.equal(stop.checkpoint().listenerOpen,1);
 target.removeEventListener("test",cb);assert.equal(stop.checkpoint().listenerOpen,0);
 target.addEventListener("once",cb,{once:true});assert.equal(stop.checkpoint().listenerUncertain,1);target.removeEventListener("once",cb);
 }finally{stop();}assert.equal(EventTarget.prototype.addEventListener,before);
});

test("floor guide confirms actual hidden counts, baseline/hidden scroll, real generation and restoration",()=>{
 let clock=0,done=0,auto=false;const chat=Array.from({length:6},()=>({is_system:false}));const ctx={chatId:"private",characterId:1,chat};
 const listeners=new Map(),doc={addEventListener:(k,f)=>listeners.set(k,f),removeEventListener:k=>listeners.delete(k),
 querySelector:s=>s.includes("count")?{value:"2"}:{checked:auto},querySelectorAll:()=>[],getElementsByTagName:()=>[],styleSheets:[]};
 const g=createBehaviorGuide({win:{document:doc},context:()=>ctx,own:()=>false,virtual:()=>({enabled:true}),scene:"floor-hide-virtual",type:"floor-hide",initial:{},target:6,elapsed:()=>clock,deadline(){},complete(){done++},issues:[]});
 g.mount();assert.equal(g.confirm(),true);
 const scroll=()=>{g.signal("scroll");clock+=600;g.signal("scroll");assert.equal(g.confirm(),true);};
 const action=(selector,kind="click")=>{listeners.get(kind)({type:kind,target:{closest:s=>s===selector?{checked:auto}:null}});clock+=16;g.frameGap(16);clock+=16;g.frameGap(16);};
 scroll();action("[data-quick-hide-submit]");assert.equal(g.confirm(),false);
 chat.slice(0,4).forEach(m=>m.is_system=true);assert.equal(g.confirm(),true);scroll();
 auto=true;action("[data-quick-hide-auto]","change");assert.equal(g.confirm(),true);assert.equal(g.confirm(),false);
 g.signal("generation",{active:{startMs:clock}});clock+=100;
 chat.push({is_system:false});chat[4].is_system=true;g.signal("generation",{active:null,completed:1,lastStatus:"completed"});assert.equal(g.confirm(),true);
 auto=false;action("[data-quick-hide-auto]","change");assert.equal(g.confirm(),true);action('[data-chat-action-submit="jump"]');assert.equal(g.confirm(),false);action('[data-chat-action-submit="unhide"]');chat.forEach(m=>m.is_system=false);assert.equal(g.confirm(),true);
 clock+=801;assert.equal(g.confirm(),true);assert.equal(done,1);
 const r=g.finish({},clock,"complete");assert.equal(r.behavior.steps.length,9);assert.ok(r.windows.some(w=>w.kind==="unhidden-scroll"));assert.ok(r.windows.some(w=>w.kind==="hidden-scroll"));assert.ok(r.windows.some(w=>w.kind==="generation-active"));assert.ok(!JSON.stringify(r).includes("private"));g.dispose();
});

test("role-binding uses host character-change events and never exports character identifiers",()=>{
 let clock=0,characterId=17,done=0;const listeners=new Map(),issues=[];
 const doc={addEventListener:(k,f)=>listeners.set(k,f),removeEventListener:k=>listeners.delete(k),querySelector:()=>null,querySelectorAll:()=>[]};
 const g=createBehaviorGuide({win:{document:doc},context:()=>({characterId}),own:()=>false,virtual:()=>({enabled:false}),scene:"plan-apply",type:"role-binding",initial:{},target:1800,elapsed:()=>clock,deadline(){},complete(){done++},issues,rounds:1});
 g.mount();assert.equal(g.confirm(),true);
 characterId=23;g.signal("chat-changed",{characterId});clock+=16;g.frameGap(16);clock+=16;g.frameGap(16);assert.equal(g.confirm(),true);
 characterId=17;g.signal("chat-changed",{characterId});clock+=16;g.frameGap(16);clock+=16;g.frameGap(16);assert.equal(g.confirm(),true);
 clock+=801;assert.equal(g.confirm(),true);assert.equal(done,1);
 const report=g.finish({},clock,"complete");assert.equal(report.behavior.steps[1].after.roleChanged,true);assert.equal(report.behavior.steps[2].after.roleChanged,false);
 assert.equal(JSON.stringify(report).includes("characterId"),false);assert.equal(JSON.stringify(report).includes("23"),false);g.dispose();
});

test("EventEmitter removeAllListeners closes tracked explicit registrations",()=>{
 const win={EventTarget,performance,setTimeout,clearTimeout,setInterval,clearInterval};
 const bus=new EventEmitter(),cb=()=>{},stop=startLifecycleProbe(win,bus);
 try{
  bus.on("chat",cb);assert.equal(stop.checkpoint().listenerOpen,1);
  bus.on("chat",()=>{});assert.equal(stop.checkpoint().listenerOpen,2);
  bus.removeAllListeners("chat");assert.equal(stop.checkpoint().listenerOpen,0);
  bus.once("one-shot",cb);assert.equal(stop.checkpoint().listenerUncertain,1);
  bus.removeAllListeners();
 }finally{stop();}
});

const promptSchemeEntryPoints=[
 {name:"manager",selector:"[data-tle-prompt-entry-apply]",event:"click",source:"prompt-plan-manager"},
 {name:"station",selector:'#tle-quick-picker[data-tle-quick-panel="information.quick.preset-scheme"] .tle-quick-option',event:"click",source:"prompt-plan-station"},
 {name:"legacy",selector:"[data-companion-prompt-quick]",event:"change",source:"prompt-plan-legacy"},
];
for(const scene of ["quick-switch","plan-apply","feature-lifecycle"]){
 for(const entry of promptSchemeEntryPoints){
  test(scene+" prompt plan detects "+entry.name+" A/B without counting unrelated actions",()=>{
   assert.equal(behaviorType(scene,"prompt-plan"),"prompt-plan");
   assert.match(makeBehaviorSteps(scene,"prompt-plan")[1].text,/信息站.*预设方案管理.*应用/);
   let clock=0,done=0;const listeners=new Map(),issues=[];
   const doc={addEventListener:(k,f)=>listeners.set(k,f),removeEventListener:k=>listeners.delete(k),querySelector:()=>null,querySelectorAll:()=>[]};
   const g=createBehaviorGuide({win:{document:doc},context:()=>({chat:[]}),own:()=>false,virtual:()=>({enabled:false}),scene,type:"prompt-plan",initial:{},target:1800,elapsed:()=>clock,deadline(){},complete(){done++},issues,rounds:1});
   g.mount();
   const fire=(type,selector,control={})=>{
    // The hit can be a nested label/icon; closest resolves the real control.
    listeners.get(type)({type,key:"Enter",target:{closest:s=>s===selector?control:null}});
   };
   const frames=()=>{clock+=16;g.frameGap(16);clock+=16;g.frameGap(16);};
   assert.equal(g.confirm(),true);
   for(const selector of ["[data-tle-preset-scheme-entry]","[data-tle-preset-scheme-refresh]","[data-tle-preset-scheme-close]","[data-tle-prompt-entry-rename]","[data-tle-prompt-entry-overwrite]",'#tle-quick-picker[data-tle-quick-panel="information.quick.preset"] .tle-quick-option']){
    fire("click",selector);frames();assert.equal(g.confirm(),false);
   }
   fire("keydown",entry.selector);frames();assert.equal(g.confirm(),false);
   fire(entry.event,entry.selector,{disabled:true});frames();assert.equal(g.confirm(),false);
   fire("click",promptSchemeEntryPoints[1].selector,{getAttribute:()=>"true"});frames();assert.equal(g.confirm(),false);
   for(let i=0;i<2;i++){
    fire(entry.event,entry.selector,{getAttribute:()=>"false",value:"private-scheme-id"});
    assert.equal(g.confirm(),false);
    clock+=16;g.frameGap(16);assert.equal(g.confirm(),false);
    clock+=16;g.frameGap(16);assert.equal(g.confirm(),true);
   }
   clock+=801;assert.equal(g.confirm(),true);assert.equal(done,1);
   const report=g.finish({},clock,"complete");
   assert.equal(report.behavior.steps.length,4);
   assert.deepEqual(report.behavior.steps.filter(x=>x.triggerSource).map(x=>x.triggerSource),[entry.source,entry.source]);
   assert.equal(report.effectiveMs,64);
   assert.ok(!JSON.stringify(report).includes("private-scheme-id"));
   assert.deepEqual(issues,[]);g.dispose();assert.equal(listeners.size,0);
  });
 }
}


test("explicit selection rejects an empty or incompatible target; plans are never silently classified as presets",()=>{
 assert.equal(behaviorSelection("quick-switch",""),null);
 assert.equal(behaviorSelection("quick-switch","role-plan"),null);
 assert.equal(behaviorSelection("quick-switch","prompt-plan"),"prompt-plan");
 assert.equal(behaviorSelection("quick-switch","preset"),"preset");
 assert.equal(behaviorSelection("plan-apply","preset"),null);
 assert.equal(behaviorSelection("floor-hide",null),null);
 assert.equal(behaviorSelection("floor-hide-virtual",null),"floor-hide");
});
test("wrong preset target explains the exact mismatch and never counts a scheme click",()=>{
 let clock=0;const listeners=new Map();
 const doc={addEventListener:(k,f)=>listeners.set(k,f),removeEventListener:k=>listeners.delete(k),querySelector:()=>null,querySelectorAll:()=>[]};
 const g=createBehaviorGuide({win:{document:doc},context:()=>({chat:[]}),own:()=>false,virtual:()=>({enabled:false}),scene:"quick-switch",type:"preset",initial:{},target:1800,elapsed:()=>clock,deadline(){},complete(){},issues:[],rounds:1});
 g.mount();assert.match(g.label(),/整个预设/);assert.equal(g.confirm(),true);
 function click(selector){listeners.get("click")({type:"click",target:{closest:s=>s===selector?{}:null}});clock+=16;g.frameGap();clock+=16;g.frameGap();}
 click("[data-tle-prompt-entry-apply]");assert.equal(g.confirm(),false);assert.match(g.label(),/检测到预设条目方案.*整个预设.*重试/);
 click('#tle-quick-picker[data-tle-quick-panel="information.quick.preset"] .tle-quick-option');assert.equal(g.confirm(),true);g.dispose();
});
