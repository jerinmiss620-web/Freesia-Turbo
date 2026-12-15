// Explicit opt-in registration/cancellation evidence, not a callback profiler.
// No callback is wrapped or retained. Existing scheduled work stays native.
export function startLifecycleProbe(win,bus=null) {
  const now=()=>win.performance.now();
  const at=now(), restorers=[], rows=new Map(), intervals=new Map(), sources=new Map(), api=[];
  let active=true, overflow=0, sourceOverflow=0, hookMs=0, stackBudget=256;
  function site() {
    if(stackBudget--<=0){sourceOverflow++;return {sourceId:"unattributed",extensionId:null};}
    const raw=String(new Error().stack||"").split("\n").slice(3).find(line=>!/tle-lifecycle-probe\.js/.test(line))||"";
    if(!raw)return {sourceId:"unknown",extensionId:null};
    const extensionId=raw.match(/\/extensions\/(?:third-party\/)?([\w.-]{1,64})\//)?.[1]||null;
    if(!sources.has(raw))sources.set(raw,"lifecycle-"+(sources.size+1));
    return {sourceId:sources.get(raw),extensionId};
  }
  function row(kind,source={sourceId:"aggregate",extensionId:null}) {
    const key=kind+":"+source.sourceId;
    if(!rows.has(key)){
      if(rows.size>=128){overflow++;return null;}
      rows.set(key,{kind,...source,created:0,observeCalls:0,unobserveCalls:0,disconnectCalls:0,
        scheduled:0,cancelCalls:0,matchedCancels:0,openAtStop:0,listenerAdds:0,listenerRemoves:0,listenerUncertain:0,explicitOpen:0,activeTargets:0});
    }
    return rows.get(key);
  }
  function account(fn){if(!active)return;const t=now();try{fn();}catch{overflow++;}finally{hookMs+=now()-t;}}
  function patch(owner,key,make,label) {
    try {
      const native=owner?.[key];
      if(typeof native!=="function"){api.push({kind:label,status:"unsupported"});return;}
      const before=Object.getOwnPropertyDescriptor(owner,key);
      if(before && !("value" in before))throw Error("accessor");
      const wrapper=make(native);
      Object.defineProperty(owner,key,before?{...before,value:wrapper}:{value:wrapper,writable:true,configurable:true});
      restorers.push(()=>{
        if(owner[key]!==wrapper){api.push({kind:label,status:"changed-by-other-code"});return;}
        if(before)Object.defineProperty(owner,key,before);else delete owner[key];
      });
      api.push({kind:label,status:"available"});
    }catch{api.push({kind:label,status:"not-patchable"});}
  }
  function checkpoint(){const all=[...rows.values()];return {listenerOpen:all.reduce((a,r)=>a+r.explicitOpen,0),observedTargets:all.reduce((a,r)=>a+r.activeTargets,0),intervalOpen:intervals.size,listenerUncertain:all.reduce((a,r)=>a+r.listenerUncertain,0),overflow,sourceOverflow};}
  function stop(){
    if(!active)return null;
    active=false;const cleanupAt=now();
    for(const r of intervals.values())r.openAtStop++;
    intervals.clear();
    for(const restore of restorers.reverse()){try{restore();}catch{api.push({kind:"restore",status:"failed"});}}
    sources.clear();restorers.length=0;
    return {status:"observed-window",scope:"host-realm-registration-cancellation-only",
      coverage:"partial-explicit-registration-only-no-preexisting-inventory-no-callback-timing",api,details:[...rows.values()],
      overflow,sourceOverflow,hookMs,setupMs,cleanupMs:now()-cleanupAt};
  }
  let setupMs=0;
  try {
    // Exact explicit registrations only. once/signal and exotic options are uncertain.
    const targets=new WeakMap();const valid=v=>v!==null&&(typeof v==="function"||typeof v==="object");
    function option(o){if(o==null||typeof o==="boolean")return {capture:!!o};if(typeof o!=="object")return null;
      const values={};for(const k of ["capture","once","signal"]){let p=o,d;while(p&&!d){d=Object.getOwnPropertyDescriptor(p,k);p=Object.getPrototypeOf(p);}if(d&&!("value" in d))return null;values[k]=d?.value;}
      return values.once||values.signal?null:{capture:!!values.capture};}
    function listener(target,type,cb,opts,adding,kind){if(!valid(target)||!valid(cb)||typeof type!=="string")return;
      const parsed=option(opts);if(!parsed){if(adding){const r=row(kind,site());if(r)r.listenerUncertain++;}return;}
      let types=targets.get(target);if(!types){if(!adding)return;targets.set(target,types=new Map());}
      const key=kind+":"+type+":"+Number(parsed.capture);let bucket=types.get(key);if(!bucket){if(!adding)return;if(types.size>=128){overflow++;return;}types.set(key,bucket={callbacks:new WeakMap(),count:0,byRow:new Map()});}
      const prior=bucket.callbacks.get(cb);if(adding){if(prior&&kind==="event-listener")return;const r=prior?.r||row(kind,site());if(!r)return;bucket.callbacks.set(cb,{r,count:(prior?.count||0)+1});bucket.count++;bucket.byRow.set(r,(bucket.byRow.get(r)||0)+1);r.listenerAdds++;r.explicitOpen++;}
      else if(prior){prior.r.listenerRemoves++;prior.r.explicitOpen=Math.max(0,prior.r.explicitOpen-1);bucket.count=Math.max(0,bucket.count-1);const n=(bucket.byRow.get(prior.r)||1)-1;if(n<=0)bucket.byRow.delete(prior.r);else bucket.byRow.set(prior.r,n);if(--prior.count<=0)bucket.callbacks.delete(cb);}}
    function removeAll(target,type){const types=targets.get(target);if(!types)return;for(const [key,bucket] of types){if(!key.startsWith("host-event-listener:"))continue;if(type!=null&&!key.startsWith("host-event-listener:"+String(type)+":"))continue;
      for(const [r,count] of bucket.byRow){r.listenerRemoves+=count;r.explicitOpen=Math.max(0,r.explicitOpen-count);}types.delete(key);}}
    for(const [method,adding] of [["addEventListener",true],["removeEventListener",false]])patch(win.EventTarget?.prototype,method,native=>function(type,cb,options){const result=Reflect.apply(native,this,arguments);account(()=>listener(this,type,cb,options,adding,"event-listener"));return result;},method);
    let busDepth=0;
    for(const method of ["once","prependOnceListener","removeAllListeners"]){if(typeof bus?.[method]!=="function")continue;
      patch(bus,method,native=>function(){const outer=busDepth++===0;let result;try{result=Reflect.apply(native,this,arguments);}finally{busDepth--;}
        if(outer)account(()=>{if(method==="removeAllListeners")removeAll(this,arguments[0]);else{const r=row("host-event-listener",site());if(r)r.listenerUncertain++;}});return result;},"host."+method);}
    for(const [method,adding] of [["on",true],["addListener",true],["off",false],["removeListener",false]]){
      if(typeof bus?.[method]!=="function")continue;patch(bus,method,native=>function(type,cb){const outer=busDepth++===0;let result;try{result=Reflect.apply(native,this,arguments);}finally{busDepth--;}
        if(outer)account(()=>listener(this,type,cb,false,adding,"host-event-listener"));return result;},"host."+method);}

    for(const name of ["MutationObserver","ResizeObserver","IntersectionObserver"]) {
      const Native=win[name],identities=new WeakMap(),observed=new WeakMap();
      if(typeof Native!=="function"){api.push({kind:name,status:"unsupported"});continue;}
      function get(instance){if(!identities.has(instance))identities.set(instance,row(name,site()));return identities.get(instance);}
      patch(win,name,original=>new Proxy(original,{
        construct(target,args,newTarget){const instance=Reflect.construct(target,args,newTarget);
          account(()=>{const r=get(instance);if(r)r.created++;});return instance;}
      }),name);
      for(const [method,field] of [["observe","observeCalls"],["unobserve","unobserveCalls"],["disconnect","disconnectCalls"]]) {
        if(typeof Native.prototype[method]!=="function")continue;
        patch(Native.prototype,method,original=>function(...args){
          const result=Reflect.apply(original,this,args);
          account(()=>{const r=get(this);if(!r)return;r[field]++;let state=observed.get(this);if(!state)observed.set(this,state={targets:new WeakSet(),count:0});
          if(method==="observe"&&valid(args[0])&&!state.targets.has(args[0])){state.targets.add(args[0]);state.count++;r.activeTargets++;}
          else if(method==="unobserve"&&valid(args[0])&&state.targets.delete(args[0])){state.count--;r.activeTargets=Math.max(0,r.activeTargets-1);}
          else if(method==="disconnect"){r.activeTargets=Math.max(0,r.activeTargets-state.count);state.targets=new WeakSet();state.count=0;}});return result;
        },name+"."+method);
      }
    }
    for(const [key,kind] of [["setTimeout","timeout"],["setInterval","interval"],["requestAnimationFrame","animation-frame"]]) {
      patch(win,key,original=>function(...args){
        const id=Reflect.apply(original,this,args);
        account(()=>{const r=row(kind,kind==="interval"?site():undefined);if(r)r.scheduled++;
          if(kind==="interval"&&r){if(intervals.size>=1024)overflow++;else intervals.set(id,r);}});
        return id;
      },key);
    }
    for(const [key,kind] of [["clearTimeout","timeout"],["clearInterval","interval"],["cancelAnimationFrame","animation-frame"]]) {
      patch(win,key,original=>function(...args){
        const result=Reflect.apply(original,this,args);
        account(()=>{const r=row(kind);if(r)r.cancelCalls++;
          if(key!=="cancelAnimationFrame"&&intervals.has(args[0])){intervals.get(args[0]).matchedCancels++;intervals.delete(args[0]);}});
        return result;
      },key);
    }
  }catch(error){stop();throw error;}
  setupMs=now()-at;
  stop.checkpoint=checkpoint;
  return stop;
}
