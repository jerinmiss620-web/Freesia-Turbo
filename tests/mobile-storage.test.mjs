import test from "node:test";
import assert from "node:assert/strict";
import { observeStorage } from "../modules/mobile-storage.js";

function storageFixture() {
  let now = 0;
  class Storage extends Map {}
  class IDBObjectStore {}
  const quota = new DOMException("quota", "QuotaExceededError");
  // Bindings for host-like native function descriptors in the Node environment.
  Storage.prototype.getItem = new Proxy(function (k) { now += 0.5; return this.get(k); }, {});
  Storage.prototype.setItem = new Proxy(function (k,v) { now += 1;
    if (k === "limit") throw quota;
    this.set(k,v);
  }, {});
  const request = {};
  IDBObjectStore.prototype.put = new Proxy(() => request, {});
  const win = { Storage, IDBObjectStore, performance:{now:()=>now}, localStorage:new Storage(),sessionStorage:new Storage() };
  return { win, quota, request };
}

test("bounded observations, exception identity, native results, no keys, values or recursive heartbeat", () => {
  const {win,quota,request} = storageFixture(), local=win.localStorage;
  let part = {};
  const before = local.setItem;
  const probe = observeStorage(win,()=>part,"self-");
  assert.deepEqual(probe.coverage.methods,["getItem","setItem","put"]);
  local.setItem("self-pending","secret");
  assert.equal(part.io,undefined);
  for (let n=1;n<=5000;n++) local.setItem("secret key","x".repeat(n));
  assert.equal(local.getItem("secret key").length,5000);
  local.getItem("eventTracing");
  assert.throws(()=>local.setItem("limit","x"),e=>e===quota);
  assert.equal(part.io.local.writes,5000);
  assert.equal(part.io.local.reads,2);
  assert.equal(part.io.traceReads,1);
  assert.equal(part.io.local.syncMs,5002);
  assert.equal(part.io.local.quotaErrors,1);
  assert.equal(part.io.mostWritten.increases,4999);
  assert.equal(part.io.mostWritten.chars,12502500);
  assert.equal(part.io.mostWritten.firstChars,1);
  assert.equal(part.io.mostWritten.lastChars,5000);
  for (let i=0;i<55;i++) win.sessionStorage.setItem("secret"+i,"secret");
  assert.equal(part.io.truncated,true);
  assert.equal(part.io.session.writes,55);
  assert.doesNotMatch(JSON.stringify(part), /secret|xxxx/);
  part = {};
  assert.equal(new win.IDBObjectStore().put({get value(){assert.fail("must not inspect payload");}}),request);
  assert.equal(part.io.idb.writes,1);
  assert.equal(part.io.local.writes,0);
  probe.stop();probe.stop();
  assert.equal(local.setItem,before);
});

test("existing plugin methods skipped; later replacements neither clobbered nor left measuring", () => {
  const {win}=storageFixture(), part={};
  win.Storage.prototype.getItem = function other(){};
  const probe=observeStorage(win,()=>part,"self-");
  assert.ok(probe.coverage.skipped.includes("getItem"));
  const wrapped=win.Storage.prototype.setItem;
  const replacement=win.Storage.prototype.setItem=function(...args){return wrapped.apply(this,args);};
  probe.stop();
  assert.equal(probe.coverage.displaced,true);
  assert.equal(win.Storage.prototype.setItem,replacement);
  win.localStorage.setItem("k","value");
  assert.equal(part.io,undefined);
});
