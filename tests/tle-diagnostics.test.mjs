import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {createTleDiagnostics} from "../modules/tle-diagnostics.js";
import {tleHealth} from "../modules/turbo-suite.js";
import {compareGroups, runtimeReport, startupReport} from "../modules/tle-report.js";

const arm="freesia.tle.next.v1", key="freesia.tle.history.v1";
function host() {
  let clock=0,id=0,active=null,stopped=0,blob,open=false;
  const timers=new Map(), frames=new Map(), listeners=new Map(), store=new Map(), controls={}, observers=[];
  function tick(dt) {
    const target=clock+dt;
    for (;;) {
      const entry=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
      if (!entry || entry[1].at>target) break;
      timers.delete(entry[0]);
      clock=entry[1].at;
      entry[1].fn();
    }
    clock=target;
  }
  const events={
    addEventListener(n,fn){ listeners.set(n,fn); },
    removeEventListener(n,fn){ if (listeners.get(n)===fn) listeners.delete(n); },
  };
  class Observer {
    static supportedEntryTypes=["longtask","long-animation-frame","event"];
    constructor(cb){this.cb=cb;this.queue=[];}
    observe({type}) {this.type=type;observers.push(this);}
    disconnect(){this.off=true;}
    takeRecords(){return this.queue.splice(0);}
  }
  const node=()=>({add(){},append(){},replaceChildren(){},click(){}});
  const root={
    set innerHTML(html){for(const m of html.matchAll(/data-lab="(\w+)"/g)) controls[m[1]]=node();},
    querySelector(selector){return controls[selector.split("=")[1].slice(0,-1)];},
  };
  const win={
    ...events, performance:{now:()=>clock,timeOrigin:0},navigator:{userAgent:"Chrome/158"},
    document:{...events,hidden:false,createElement:node,getElementById:()=>({childElementCount:3}),
      querySelector:()=>open ? {getBoundingClientRect:()=>({height:3,width:5,top:0,left:0,bottom:3,right:5})} : null},
    innerWidth:400,innerHeight:800,devicePixelRatio:1,
    Blob, URL:{createObjectURL(b){blob=b;return "blob:fixture";},revokeObjectURL(){}},
    Option:class {},confirm:()=>true, PerformanceObserver:Observer,
    sessionStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    setTimeout(fn,delay){timers.set(++id,{fn,at:clock+delay});return id;},clearTimeout:n=>timers.delete(n),
    requestAnimationFrame(fn){frames.set(++id,fn);return id;},cancelAnimationFrame:n=>frames.delete(n),
  };
  const ctx={chat:[{mes:"secret-message"}],eventSource:new EventEmitter(),
    event_types:{CHAT_CHANGED:"chat",GENERATION_STARTED:"gen",STREAM_TOKEN_RECEIVED:"stream",GENERATION_ENDED:"end"}};
  const contract={core:{version:"0.3.463",apiVersion:3,ready:true},loader:{version:"0.3.12",channel:"test"},
    packages:[{id:"session.floor",version:"1.0.11",enabled:true,status:"active"}]};
  const sampler={
    snapshot:()=>({active:!!active,startedAt:active}),
    start(){ active="ours";return this.snapshot(); },
    stop(){stopped++;active=null;return {sampleDurationMs:15000,operations:[{label:"module.session.floor",calls:2}],
      private:"secret-message", attribution:{sources:[{source:"blob:secret-message",evidence:"opaque-blob-identity"}]}};},
  };
  const trace={schemaVersion:1,coreVersion:"0.3.463",startSource:"loader.diagnostics.startedAt",
    loaderCompletionStatus:"success",totalToCoreReadyMs:1684.6,loaderStartupTotalMs:1699.2,
    stages:[{name:"core.packages.update.background",durationMs:411.1}]};
  const install=()=>win.__TAVERN_LAYOUT_ENGINE_V02__={
    state:{ready:true},performanceSampler:sampler,
    diagnostics:{collectReport:()=>({secret:"secret-message",startupPerformance:trace})},
  };
  install();
  function load(){
    const lab=createTleDiagnostics({win,context:()=>ctx,live:()=>({...contract,health:tleHealth(contract)}),
      own:()=>false,settings:()=>({}),version:"1.3.18",busy:()=>false,minimize(){},changed(){}});
    lab.boot();
    lab.mount(root);
    controls.scene.value="daily";
    controls.length.value="15";
    return lab;
  }
  function clean(){
    assert.equal(listeners.size,0);
    assert.equal(frames.size,0);
    assert.equal(ctx.eventSource.eventNames().length,0);
    assert.ok(observers.every(o=>o.off));
    assert.equal(timers.size,0);
  }
  return {win,ctx,contract,load,install,store,controls,tick,clean,listeners,observers,
    start(scene="daily"){ controls.scene.value=scene; controls.start.onclick(); tick(350); },
    frame(){ tick(17); for (const [id,fn] of [...frames]) {frames.delete(id);fn(clock);} },
    show(){open=true;}, get stopped(){return stopped;}, replace(){active="foreign";},
    async exported(){controls.download.onclick();tick(2000);return JSON.parse(await blob.text());},
    last:()=>JSON.parse(store.get(key)).at(-1).detail};
}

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
test("daily run captures only counters, drains observer queues and releases listeners",async()=>{
  const h=host();h.load();h.clean();
  h.start("generation");
  h.ctx.eventSource.emit("gen");
  h.ctx.eventSource.emit("stream","secret-message");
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
  assert.equal(h.last().page.longtask.dropped,36);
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
  h.listeners.get("scroll")({target:{id:"chat"}});h.tick(15000);
  assert.match(h.controls.status.textContent,/刷新前导出/);
  const out=await h.exported();
  assert.equal(out.reports[0].events.scrollEvents,1);
  assert.equal(out.groups.length,1);h.clean();
});

test("generation scene ignores dry-run, quiet and impersonation starts",()=>{
  const h=host();h.load();h.start("generation");
  h.ctx.eventSource.emit("gen","normal",{},true);
  h.ctx.eventSource.emit("gen","quiet",{},false);
  h.ctx.eventSource.emit("gen","impersonate",{},false);
  h.ctx.eventSource.emit("end");
  h.tick(15000);h.clean();
  const g=h.last().events.generation;
  assert.ok(h.last().issues.includes("no-signal"));
  assert.equal(g.rawStartedCount,3);
  assert.equal(g.ignoredStartedCount,3);
  assert.equal(g.startedCount,0);
  assert.equal(g.endedCount,0);
});

test("orphan generation end cannot complete a later start",()=>{
  const h=host();h.load();h.start("generation");
  h.ctx.eventSource.emit("end");
  h.ctx.eventSource.emit("gen","normal",{},false);
  h.tick(15000);h.clean();
  const g=h.last().events.generation;
  assert.ok(h.last().issues.includes("incomplete-generation"));
  assert.equal(g.startedCount,1);
  assert.equal(g.completedCount,0);
  assert.equal(g.active,true);
});

test("a completed generation remains valid after a later ignored start",()=>{
  const h=host();h.load();h.start("generation");
  h.ctx.eventSource.emit("gen","normal",{},false);
  h.ctx.eventSource.emit("stream","secret-message");
  h.ctx.eventSource.emit("end");
  h.ctx.eventSource.emit("gen","quiet",{},false);
  h.tick(15000);h.clean();
  const g=h.last().events.generation;
  assert.ok(!h.last().issues.includes("incomplete-generation"));
  assert.equal(g.startedCount,1);
  assert.equal(g.completedCount,1);
  assert.equal(g.active,false);
  assert.equal(g.ignoredStartedCount,1);
});

test("superseded generation sessions remain accounted for without false completion",()=>{
  const h=host();h.load();h.start("generation");
  h.ctx.eventSource.emit("gen","normal",{},false);
  h.ctx.eventSource.emit("gen","swipe",{},false);
  h.ctx.eventSource.emit("end");
  h.tick(15000);h.clean();
  const g=h.last().events.generation;
  assert.ok(!h.last().issues.includes("incomplete-generation"));
  assert.equal(g.startedCount,2);
  assert.equal(g.interruptedCount,1);
  assert.equal(g.completedCount,1);
});
