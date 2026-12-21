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

test("write wrappers are chained once, descriptors restored, no request or payload inspection", () => {
  const { win, quota, request } = storageFixture();
  const part = {}, proto = win.Storage.prototype, idb = win.IDBObjectStore.prototype;
  const native = proto.setItem, calls = [];
  proto.setItem = function (...args) { calls.push(this); return native.apply(this, args); };
  idb.add = idb.put = function () { calls.push(this); return request; };
  const saved = Object.getOwnPropertyDescriptor(proto, "setItem");
  const probe = observeStorage(win, () => part, "self-");
  assert.deepEqual(probe.coverage.chained, ["setItem","put","add"]);
  win.localStorage.setItem("private-key", "private-value");
  assert.throws(() => win.sessionStorage.setItem("limit", "x"), e => e === quota);
  const store = new win.IDBObjectStore();
  assert.equal(store.put({get x(){throw Error();}}), request);
  assert.equal(store.add({}), request);
  assert.deepEqual(calls, [win.localStorage, win.sessionStorage, store, store]);
  assert.equal(part.io.idb.writes, 2);
  assert.equal(part.io.local.writes, 1);
  assert.equal(part.io.session.quotaErrors, 1);
  assert.doesNotMatch(JSON.stringify(part), /private/);
  probe.stop();
  assert.deepEqual(Object.getOwnPropertyDescriptor(proto, "setItem"), saved);
});

test("inaccessible writes are reported separately and accessors never invoked", () => {
  const { win } = storageFixture();
  let hits = 0;
  Object.defineProperty(win.Storage.prototype, "setItem", {writable:false});
  Object.defineProperty(win.IDBObjectStore.prototype, "put", {get() { hits++; }});
  const probe = observeStorage(win, () => ({}), "self-");
  assert.equal(hits, 0);
  assert.equal(probe.coverage.skipReasons.setItem, "readonly");
  assert.equal(probe.coverage.skipReasons.put, "accessor");
  assert.equal(probe.coverage.skipReasons.add, "missing");
  probe.stop();
});

test("separate only Turbo's own local heartbeat, retaining write totals and application rankings", () => {
  const {win} = storageFixture(), part = {};
  const probe = observeStorage(win,()=>part,"self-","private-pulse");
  for (let i=0; i<23; i++) win.localStorage.setItem("private-pulse","x".repeat(618));
  assert.equal(part.io.mostWritten,undefined);
  win.localStorage.setItem("app","abc");
  win.sessionStorage.setItem("private-pulse","b");
  assert.equal(part.io.local.writes,24);
  assert.equal(part.io.session.writes,1);
  assert.equal(part.io.blackBoxWrites,23);
  assert.equal(part.io.blackBoxChars,23*618);
  assert.equal(part.io.mostWritten.chars,3);
  assert.doesNotMatch(JSON.stringify(part),/private-pulse|abc/);
  probe.stop();
});
