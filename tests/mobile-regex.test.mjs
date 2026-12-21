import test from "node:test";
import assert from "node:assert/strict";
import { createRegexShield } from "../modules/regex-shield.js";

test("TT with shield off leaves host provider, listeners and WASM alone; explicit opt-in has bounded results", async t => {
  const url = 'data:text/javascript,' + encodeURIComponent(
    'export const RegexProvider = {instance:{get(source){return new RegExp(source);}}};') +
    '#/scripts/extensions/regex/engine.js';
  const {RegexProvider:{instance}} = await import(url), original=instance.get;
  const doc = new EventTarget();
  doc.getElementById = () => null;
  const listen = t.mock.method(doc, "addEventListener");
  const fetch = t.mock.fn(async () => ({ok:false}));
  let payload="";
  class Worker {
    postMessage({id}) { queueMicrotask(()=>this.onmessage({data:{id,ok:true,spans:[{start:0,end:1,groups:[payload]}]}})); }
    terminate(){}
  }
  globalThis.window={__TAURITAVERN_HOST__:{}, AbortController, RegExp, Worker, TextEncoder, TextDecoder, fetch,
    performance:{getEntriesByType:()=>[{name:url}],now:()=>performance.now()}, setTimeout,clearTimeout};
  globalThis.document=doc;
  t.after(()=>{delete globalThis.window;delete globalThis.document;});
  const shield = createRegexShield({settingsStore:{get:()=>({enabled:false}),set(){}}});
  t.after(()=>shield.destroy());
  await shield.boot();
  assert.equal(instance.get,original);
  assert.equal(shield.snapshotStats().hooked,false);
  assert.equal(listen.mock.calls.length,0);
  assert.equal(fetch.mock.calls.length,0);
  shield.setEnabled(true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(shield.snapshotStats().hooked,true);
  assert.notEqual(instance.get,original);
  const durations=[];
  const stop=shield.observeTimings(ms=>durations.push(ms));
  const re=instance.get("(?=a)(a+)+");
  for(let i=0;i<280;i++) {
    re.test("a".repeat(25) + i);
    await new Promise(resolve=>setImmediate(resolve));
  }
  assert.equal(durations.length,280);
  assert.equal(shield.snapshotStats().workerResults,256);
  stop();
  payload="x".repeat(850000);
  for(let i=0;i<4;i++){
    re.test("a".repeat(28) + i);
    await new Promise(resolve=>setImmediate(resolve));
  }
  assert.equal(durations.length,280);
  assert.ok(shield.snapshotStats().workerResultBytes<=4*1024*1024);
  assert.equal(shield.snapshotStats().workerResults,2);
  shield.clearCache();
  assert.equal(shield.snapshotStats().workerResultBytes,0);
  shield.setEnabled(false);
  assert.equal(instance.get,original);
  assert.equal(shield.snapshotStats().hooked,false);
  shield.setEnabled(true);
  const later=instance.get=()=>null;
  shield.destroy();
  assert.equal(instance.get,later);
});
