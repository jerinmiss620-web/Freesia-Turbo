import test from "node:test";
import assert from "node:assert/strict";
import {startLifecycleProbe} from "../modules/tle-lifecycle-probe.js";
test("lifecycle probe preserves callback identity, registration, cancellation and native restoration",()=>{
 let id=0;const jobs=new Map();
 class Observer {constructor(cb){this.cb=cb;}observe(target){if(!target)throw Error("bad target");}disconnect(){}}
 const win={performance:{now:()=>0},MutationObserver:Observer,
   setInterval(fn){jobs.set(++id,fn);return id;},clearInterval(n){jobs.delete(n);},
   setTimeout(fn){jobs.set(++id,fn);return id;},clearTimeout(n){jobs.delete(n);},
   requestAnimationFrame(fn){jobs.set(++id,fn);return id;},cancelAnimationFrame(n){jobs.delete(n);}};
 const before={...win},observe=Observer.prototype.observe,disconnect=Observer.prototype.disconnect;
 const existing=new Observer(()=>{}),stop=startLifecycleProbe(win),callback=()=>{};
 const observer=new win.MutationObserver(callback);
 assert.equal(observer.cb,callback);
 observer.observe({});observer.disconnect();existing.observe({});
 assert.throws(()=>observer.observe(null),/bad target/);
 const a=win.setInterval(callback),b=win.setInterval(callback);
 assert.equal(jobs.get(a),callback);win.clearTimeout(a);win.requestAnimationFrame(callback);
 const report=stop(),count=(kind,field)=>report.details.filter(x=>x.kind===kind).reduce((n,x)=>n+x[field],0);
 assert.equal(count("MutationObserver","created"),1);assert.equal(count("MutationObserver","observeCalls"),2);
 assert.equal(count("interval","matchedCancels"),1);assert.equal(count("interval","openAtStop"),1);
 for(const k of ["MutationObserver","setInterval","clearInterval","setTimeout","clearTimeout","requestAnimationFrame","cancelAnimationFrame"])assert.equal(win[k],before[k]);
 assert.equal(Observer.prototype.observe,observe);assert.equal(Observer.prototype.disconnect,disconnect);
 assert.equal(jobs.get(b),callback);assert.equal(stop(),null);
});
test("restoration does not overwrite an independently replaced host API",()=>{
 const native=()=>1,win={performance:{now:()=>0},setTimeout:native};
 const stop=startLifecycleProbe(win),replacement=()=>2;win.setTimeout=replacement;
 const report=stop();assert.equal(win.setTimeout,replacement);
 assert.ok(report.api.some(x=>x.kind==="setTimeout"&&x.status==="changed-by-other-code"));
});
