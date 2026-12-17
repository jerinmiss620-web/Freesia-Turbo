import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {createTleDiagnostics} from "../../modules/tle-diagnostics.js";
import {tleHealth} from "../../modules/turbo-suite.js";
export const arm="freesia.tle.next.v1", key="freesia.tle.history.v1";
export function host() {
  let clock=0,id=0,active=null,stopped=0,changes=0,blob,open=false;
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
  const node=()=>({style:{},options:[],add(option){this.options.push(option);},append(){},replaceChildren(){},click(){if(!this.disabled) this.onclick?.({currentTarget:this});}});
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
    Option:class {constructor(label,value){this.label=label;this.value=value;}},confirm:()=>true, PerformanceObserver:Observer,
    sessionStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    setTimeout(fn,delay){timers.set(++id,{fn,at:clock+delay});return id;},clearTimeout:n=>timers.delete(n),
    requestAnimationFrame(fn){frames.set(++id,fn);return id;},cancelAnimationFrame:n=>frames.delete(n),
  };
  const ctx={chatId:"private-chat-name",characterId:0,version:"1.13.0",chat:[{mes:"secret-message"}],eventSource:new EventEmitter(),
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
  function load(virtual=true, useFixtureInputs=true){
    const lab=createTleDiagnostics({win,context:()=>ctx,live:()=>({...contract,health:tleHealth(contract)}),
      own:()=>false,virtual:()=>({enabled:virtual,active:virtual,managed:virtual?ctx.chat.length:null}),settings:()=>({vlist:virtual}),version:"1.3.17",busy:()=>false,minimize(){},changed(){changes++;}});
    lab.boot();
    lab.mount(root);
    controls.scene.value="daily";
    controls.length.value="15";
    if(useFixtureInputs) {controls.target.value="1";controls.cache.value="warm";controls.device.value="fixture-device";controls.workload.value="fixture-task";}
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
    show(){open=true;}, get changes(){return changes;}, get stopped(){return stopped;}, replace(){active="foreign";},
    async exported(){controls.download.onclick();tick(2000);return JSON.parse(await blob.text());},
    last:()=>JSON.parse(store.get(key)).at(-1).detail};
}

