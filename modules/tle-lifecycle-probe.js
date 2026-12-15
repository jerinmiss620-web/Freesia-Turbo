// Explicit opt-in registration/cancellation evidence, not a callback profiler.
// No callback is wrapped or retained. Existing scheduled work stays native.
export function startLifecycleProbe(win) {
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
        scheduled:0,cancelCalls:0,matchedCancels:0,openAtStop:0});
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
  function stop(){
    if(!active)return null;
    active=false;const cleanupAt=now();
    for(const r of intervals.values())r.openAtStop++;
    intervals.clear();
    for(const restore of restorers.reverse()){try{restore();}catch{api.push({kind:"restore",status:"failed"});}}
    sources.clear();restorers.length=0;
    return {status:"observed-window",scope:"host-realm-registration-cancellation-only",
      coverage:"partial-no-preexisting-inventory-no-callback-timing",api,details:[...rows.values()],
      overflow,sourceOverflow,hookMs,setupMs,cleanupMs:now()-cleanupAt};
  }
  let setupMs=0;
  try {
    for(const name of ["MutationObserver","ResizeObserver","IntersectionObserver"]) {
      const Native=win[name],identities=new WeakMap();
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
          account(()=>{const r=get(this);if(r)r[field]++;});return result;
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
  return stop;
}
