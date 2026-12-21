import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createMobileGuard, frameTracker, frameStats, nativeFps, managedChat, helperStreaming,
  sampleCard, suggestCap } from "../modules/mobile-guard.js";

function fixture(t) {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: 10000 });
  const es = new EventEmitter();
  es.makeFirst = es.prependListener;
  es.makeLast = es.on;
  const prefs = { streaming_fps: 30 };
  const ctx = { eventSource: es, event_types: { CHAT_CHANGED: "switch" }, powerUserSettings: prefs,
    chatId: "secret", chat: [{ mes: "secret" }], extensionSettings: { tavern_helper: { render: { allow_streaming: true } } } };
  const context = () => ctx, chat = new EventTarget(), doc = new EventTarget(), win = new EventTarget();
  const store = new Map(), observers = [], frames = new Set(), nodes = [], styles = new Set();
  const slider = { value: "30", min: "5", max: "100", step: "5",
    dispatchEvent(e) { assert.equal(e.type, "input"); prefs.streaming_fps = +this.value; } };
  chat.getElementsByTagName = tag => nodes.filter(n => n.tagName === tag.toUpperCase());
  doc.body = { dataset: {} };
  doc.getElementById = id => id === "chat" ? chat : id === "streaming_fps" ? slider : null;
  doc.head = { appendChild(el) { styles.add(el); el.isConnected = true; } };
  doc.createElement = () => ({ remove() { styles.delete(this); this.isConnected = false; } });
  Object.assign(win, {
    AbortController, Event, document: doc, performance: { now: () => Date.now() },
    localStorage: { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    setInterval, setTimeout, clearInterval, clearTimeout,
    requestAnimationFrame: fn => { frames.add(fn); return fn; }, cancelAnimationFrame: fn => frames.delete(fn),
    MutationObserver: class {
      constructor(cb) { this.cb = cb; observers.push(this); }
      observe() {} takeRecords() { return []; } disconnect() { this.off = true; }
    },
  });
  const tick = n => t.mock.timers.tick(n);
  const frame = n => { tick(n); for (const cb of [...frames]) { frames.delete(cb); cb(); } };
  const controls = {};
  const mount = (regexShield) => {
    const guard = createMobileGuard({ win, regexShield, context, copy: async s => { controls.copied = s; }, close() {}, version: "test" });
    guard.boot();
    guard.mount({ querySelector: sel => controls[sel.split('"')[1]] ??= { options: [{}], style: {} } });
    return guard;
  };
  function clean() {
    assert.equal(frames.size, 0);
    assert.equal(es.eventNames().length, 0);
    assert.ok(observers.every(o => o.off));
    assert.equal(styles.size, 0);
  }
  return { win, context, prefs, slider, mount, es, tick, frame, controls, clean, store, chat, doc, observers, nodes, styles };
}

test("native control preserves a lower FPS and restores the first value across sessions", t => {
  const f = fixture(t), fps = nativeFps(f.win, f.context);
  fps.change(15); fps.change(10); fps.change(15);
  assert.equal(f.prefs.streaming_fps, 10);
  assert.equal(fps.saved().original, 30);
  nativeFps(f.win, f.context).change("restore");
  assert.equal(fps.current(), 30);
  assert.equal(fps.saved(), null);
  f.slider.value = "5";
  fps.change(10);
  assert.equal(fps.current(), 30);
  f.slider.value = "30";
  fps.change(5);
  f.slider.value = "15"; f.prefs.streaming_fps = 15;
  fps.change("restore");
  assert.equal(fps.current(), 15);
});

test("no FPS change when generating or original cannot be saved", t => {
  const f = fixture(t), fps = nativeFps(f.win, f.context);
  f.doc.body.dataset.generating = "true";
  fps.change(10);
  assert.equal(fps.current(), 30);
  delete f.doc.body.dataset.generating;
  f.win.localStorage.setItem = () => { throw Error("quota"); };
  fps.change(10);
  assert.equal(fps.current(), 30);
});

test("managed surface suppresses unverified helper warning; inaccessible iframe and TT counters", t => {
  const f = fixture(t);
  f.win.__TAURITAVERN__ = { api: { chatSurface: { isManagedOwnershipRequired: () => true } } };
  assert.equal(helperStreaming(f.context(), managedChat(f.win)), false);
  assert.equal(helperStreaming(f.context(), false), true);
  f.win.__TAURITAVERN_EMBEDDED_RUNTIME__ = { getPerfSnapshot: () => ({ activeIframes: 3, counters: { hydrate: 7, name: "secret" } }) };
  f.nodes.push({tagName: "IFRAME", get contentDocument() {throw Error("origin");}},
    {tagName:"CANVAS", width: 500, height: 500}, {tagName:"IMG", naturalWidth:3000, naturalHeight:2000});
  const s = sampleCard(f.win, f.chat);
  assert.equal(s.inaccessible, 1);
  assert.equal(s.maxImagePixels, 6000000);
  assert.equal(s.maxCanvasPixels, 250000);
  assert.deepEqual(s.runtime, {activeIframes: 3, hydrate: 7});
});

test("iframe moves, new nodes, source changes and repeated loads are separate", () => {
  const old = { tagName: "IFRAME" }, added = { tagName: "IFRAME" };
  let handler;
  const stats = frameStats();
  const tracker = frameTracker({getElementsByTagName: () => [old], addEventListener: (_, fn) => handler = fn,
    removeEventListener: (_, fn) => { assert.equal(fn, handler); handler = null; }}, () => stats);
  tracker.record({addedNodes: [old, added]});
  tracker.record({type:"attributes",target:old});
  handler({target:old}); handler({target:old});
  assert.deepEqual(stats,{iframeMoves:1,iframeRebuilds:1,iframeWrites:1,iframeLoads:2,repeatLoads:1});
  tracker.destroy();
  assert.equal(handler, null);
});

test("wait, first chunk, grouped dispatch, tail and export; background gaps excluded", async t => {
  const f = fixture(t), g = f.mount();
  f.clean();
  const work = () => f.tick(12);
  f.es.on("stream_token_received", work);
  g.start("stream");
  f.es.emit("generation_started", "quiet");
  f.es.emit("generation_started", "normal", {}, true);
  assert.equal(f.observers.length, 0);
  f.es.emit("generation_started", "normal");
  f.frame(20);
  f.es.emit("stream_token_received", "secret");
  f.frame(300);
  f.doc.hidden = true; f.doc.dispatchEvent(new Event("visibilitychange")); f.frame(3000);
  f.doc.hidden = false; f.doc.dispatchEvent(new Event("visibilitychange")); f.frame(17);
  f.es.emit("generation_ended"); f.tick(4999);
  assert.equal(g.results().length, 0);
  f.tick(1);
  const [h] = g.results();
  assert.equal(h.parts.stream.dispatchMs, 12);
  assert.equal(h.parts.stream.tokens, 1);
  assert.equal(h.parts.stream.stalls, 1);
  assert.equal(h.parts.stream.maxGap, 312);
  assert.equal(h.parts.tail.ms, 5000);
  assert.equal(h.background, true);
  assert.equal(suggestCap([h]), 10);
  await f.controls.copy.onclick();
  assert.ok(!f.controls.copied.includes("secret"));
  f.es.off("stream_token_received",work);
  g.destroy(); f.clean();
});

test("reading window, timeout, stop, non-stream and chat switch release all hooks", t => {
  const f = fixture(t), g = f.mount();
  g.start("read");
  f.chat.dispatchEvent(new Event("scroll"));
  f.frame(300); f.tick(19700);
  assert.equal(g.results()[0].parts.read.scrolls, 1);
  f.clean();
  g.start("stream"); f.tick(90000); f.clean();
  g.start("stream"); f.es.emit("generation_started"); f.es.emit("generation_stopped"); f.clean();
  g.start("stream"); f.es.emit("generation_started"); f.es.emit("generation_ended"); f.tick(5000);
  assert.equal(g.results()[0].reason, "noStream");
  f.clean();
  g.start("read"); f.es.emit("switch"); f.clean();
  g.start("read"); f.win.dispatchEvent(new Event("pagehide")); f.clean();
  assert.equal(g.results()[0].reason, "exit");
  g.start("stream"); g.destroy(); f.clean();
});

test("reading interruption recovered once with no OOM claim; clearing also removes pending data", t => {
  const f = fixture(t), g = f.mount();
  g.start("read"); f.frame(1520);
  const pending = [...f.store].find(([k]) => k.endsWith("-pending"));
  g.destroy(); f.store.clear(); f.store.set(...pending);
  const next = f.mount();
  assert.equal(next.results()[0].reason, "interrupted");
  assert.equal(next.results()[0].phase, "read");
  assert.ok(!f.store.has(pending[0]));
  next.destroy();
  const last = f.mount();
  assert.equal(last.results().length,1);
  f.controls.clear.onclick(); assert.deepEqual(last.results(), []);
  last.destroy(); f.clean();
});

test("visual guard is opt-in and restores on end, stop, disable and unload", t => {
  const f = fixture(t), g = f.mount();
  f.controls.visual.checked = true; f.controls.visual.onchange();
  f.es.emit("stream_token_received");
  assert.equal(f.styles.size,1);
  f.es.emit("generation_ended");
  assert.equal(f.styles.size,0);
  f.es.emit("stream_token_received"); f.es.emit("generation_stopped");
  assert.equal(f.styles.size,0);
  f.es.emit("stream_token_received"); f.controls.visual.checked = false; f.controls.visual.onchange(); f.clean();
  f.controls.visual.checked = true; f.controls.visual.onchange();
  f.es.emit("stream_token_received"); g.destroy(); f.clean();
});

function parkedSettings(f) {
  const host = {}, counter = {}, find = f.doc.getElementById;
  let parked = true;
  f.win.__TAURITAVERN_HOST__ = {};
  f.doc.getElementById = id => {
    if (id === "user-settings-block") return host;
    if (id === "streaming_fps_counter") return parked ? null : counter;
    if (id === "streaming_fps" && parked) return null;
    return find(id);
  };
  return () => { parked = false; f.observers[0].cb([]); return counter; };
}

test("TT parked settings apply 10, measure the preference, restore and sync on return", t => {
  const f = fixture(t), reattach = parkedSettings(f), g = f.mount();
  const saves = [];
  f.context().saveSettingsDebounced = () => saves.push(f.prefs.streaming_fps);
  f.controls.target.value = "10";
  f.controls.apply.onclick();
  assert.equal(f.controls.fps.textContent, "当前 10 FPS");
  assert.equal(f.controls.restore.disabled, false);
  f.controls.stream.onclick();
  f.es.emit("generation_started", "swipe");
  f.frame(16);
  f.es.emit("stream_token_received");
  f.frame(16);
  f.es.emit("generation_ended");
  f.tick(5000);
  const [h] = g.results();
  assert.equal(h.fps, 10);
  assert.equal(h.activeFpsAtFirstChunk, 10);
  assert.equal(h.version, "test");
  f.controls.restore.onclick();
  assert.deepEqual(saves, [10, 30]);
  assert.equal(f.controls.fps.textContent, "当前 30 FPS");
  assert.equal(f.controls.restore.disabled, true);
  f.prefs.streaming_fps = 15; // changed externally before opening the drawer
  assert.equal(reattach().value, "15");
  assert.equal(f.slider.value, "15");
  assert.deepEqual(saves, [10, 30]);
  g.destroy(); f.clean();
});

test("TT with no slider respects generation, quota, save failures and the initial backup", t => {
  const f = fixture(t), fps = nativeFps(f.win, f.context);
  parkedSettings(f);
  fps.change(10);
  assert.equal(fps.current(), 30);
  f.context().saveSettingsDebounced = () => {};
  f.context().streamingProcessor = {};
  fps.change(10);
  assert.equal(fps.current(), 30);
  delete f.context().streamingProcessor;
  const write = f.win.localStorage.setItem;
  f.win.localStorage.setItem = () => { throw Error("quota"); };
  fps.change(10);
  assert.equal(fps.current(), 30);
  f.win.localStorage.setItem = write;
  fps.change(15);
  f.context().saveSettingsDebounced = () => { throw Error("save"); };
  fps.change(10);
  assert.equal(fps.current(), 15);
  assert.deepEqual(fps.saved(), { original: 30, applied: 15 });
  fps.change("restore");
  assert.equal(fps.current(), 15);
  assert.equal(fps.saved().original, 30);
  fps.destroy(); f.clean();
});

test("missing slider outside TT or disabled on TT cannot silently bypass native restrictions", t => {
  const f = fixture(t), g = f.mount(), find = f.doc.getElementById;
  let saves = 0;
  f.context().saveSettingsDebounced = () => saves++;
  f.doc.getElementById = id => id === "streaming_fps" ? null : find(id);
  f.controls.target.value = "10";
  f.controls.apply.onclick();
  assert.equal(f.prefs.streaming_fps, 30);
  f.doc.getElementById = find;
  f.win.__TAURITAVERN__ = {};
  f.slider.disabled = true;
  f.controls.apply.onclick();
  assert.match(f.controls.tip.textContent, /禁用/);
  f.controls.stream.onclick();
  assert.match(f.controls.tip.textContent, /未开始测试.*10 FPS.*30 FPS/);
  assert.equal(saves, 0);
  f.clean();
  f.slider.disabled = false;
  f.controls.apply.onclick();
  assert.equal(f.prefs.streaming_fps, 10);
  f.prefs.streaming_fps = 30;
  f.controls.stream.onclick();
  assert.match(f.controls.tip.textContent, /未开始测试/);
  g.destroy(); f.clean();
});

test("separate the end-spanning gap from in-phase stalls and time first iframe observation", t => {
  const f = fixture(t), g = f.mount();
  g.start("stream"); f.es.emit("generation_started");
  f.frame(16); f.tick(6); f.es.emit("stream_token_received"); f.frame(10); f.frame(20);
  f.tick(220); f.es.emit("generation_ended");
  f.tick(12);
  f.observers[0].cb([{ type: "childList", target: f.chat, addedNodes: [{ tagName:"IFRAME" }] }]);
  f.frame(48); f.frame(17); f.frame(301); f.tick(5000);
  const {stream, tail} = g.results()[0].parts;
  assert.equal(stream.entryGapMs, 16);
  assert.equal(stream.maxGap, 20);
  assert.equal(tail.entryGapMs, 280);
  assert.equal(tail.entryBeforeMs, 220);
  assert.equal(tail.entryAfterMs, 60);
  assert.equal(tail.firstIframeAddAtMs, 12);
  assert.equal(tail.frames, 2);
  assert.equal(tail.maxGap, 301);
  assert.equal(tail.maxGapAtMs, 378);
  assert.equal(tail.stalls, 1);
  g.destroy(); f.clean();
});

test("actual shield blocks, pending recovery, exposed listener windows and frame times stay separate", async t => {
  const f = fixture(t);
  const stats = { enabled:true, hooked:true, redosGuard:true, trippedCount:4, trippedBlocks:11, newTrips:4 };
  let observe;
  const g = f.mount({snapshotStats: () => stats, observeTimings(cb) { observe = cb; return () => {observe = null;}; }});
  const work = () => { f.tick(270); observe(12); stats.newTrips++; stats.trippedBlocks += 3; };
  f.es.on("message_received", work);
  g.start("stream");
  f.es.emit("generation_started","swipe");
  f.es.emit("stream_token_received","secret");
  f.tick(51);
  f.es.emit("generation_ended");
  f.frame(12);
  f.tick(80); f.es.emit("message_received",17);
  f.frame(10); f.es.emit("character_message_rendered",17);
  const pending = JSON.parse([...f.store].find(([k]) => k.endsWith("-pending"))[1]);
  assert.equal(pending.parts.tail.events.length,3);
  f.tick(5000);
  const [r] = g.results();
  assert.equal(r.shield.tripped,4);
  assert.equal(r.blocks,3);
  assert.equal(r.newTrips,1);
  assert.equal(r.parts.stream.blocks,0);
  assert.equal(r.parts.tail.blocks,3);
  assert.equal(r.parts.tail.shieldTiming.syncMs,12);
  assert.equal(r.parts.tail.lastChunkBeforeEndMs,51);
  assert.deepEqual(r.parts.tail.events.map(e=>[e.name,e.atMs,e.listenersMs]), [["ended",0,0],["received",92,270],["rendered",372,0]]);
  assert.equal(observe,null);
  await f.controls.copy.onclick();
  assert.doesNotMatch(f.controls.copied,/secret/);
  f.es.off("message_received",work);
  g.destroy(); f.clean();
});

test("follow three user generations, handle truncated tail and release hooks after third", t => {
  const f = fixture(t), g = f.mount();
  f.controls.series.checked = true;
  f.controls.stream.onclick();
  f.tick(92000); assert.equal(g.results().length,0);
  for (let n=0;n<3;n++) {
    f.es.emit("generation_started","normal"); f.tick(18);
    f.es.emit("stream_token_received");
    f.es.emit("generation_ended"); f.tick(n===0 ? 1000 : 5000);
  }
  assert.deepEqual(g.results().map(h=>h.reason),["complete","complete","next"]);
  assert.equal(f.controls.series.checked,false);
  f.clean(); g.destroy();
});

test("host and readable card animations counted independently", t => {
  const f = fixture(t);
  const active = {playState:"running"};
  f.chat.getAnimations=()=>[active,{playState:"paused"}];
  f.nodes.push({tagName:"IFRAME",contentDocument:{getElementsByTagName:()=>[], getAnimations:()=>[active,active]}});
  const result=sampleCard(f.win,f.chat);
  assert.equal(result.runningAnimations,3);
  assert.equal(result.hostAnimations,1);
  assert.equal(result.iframeAnimations,2);
});

class SerialBus {
  events = {};
  on(k, fn) { (this.events[k] ??= []).push(fn); }
  makeFirst(k, fn) { (this.events[k] ??= []).unshift(fn); }
  makeLast(k, fn) { this.on(k, fn); }
  removeListener(k, fn) {
    const i = this.events[k].indexOf(fn);
    if (i >= 0) this.events[k].splice(i, 1);
  }
  async emit(k, ...args) {
    for (const fn of (this.events[k] || []).slice()) await fn.apply(this, args);
  }
}

test("TT snapshots listener deltas without removing third-party listeners or counting guard teardown",async t=>{
  const f=fixture(t), es=f.context().eventSource=new SerialBus();
  f.win.__TAURITAVERN__={};
  const g=f.mount(), extra=()=>{};
  g.start("stream");
  await es.emit("generation_started");
  await es.emit("stream_token_received");
  es.on("stream_token_received",extra);
  await es.emit("generation_ended");
  f.tick(5000);
  const counts=g.results()[0].listenerCounts;
  assert.deepEqual(counts.start,counts.stream);
  assert.deepEqual(counts.tail,counts.finish);
  assert.equal(counts.tail.chunk,counts.start.chunk+1);
  assert.equal(counts.tail.received,counts.start.received);
  assert.deepEqual(es.events.stream_token_received,[extra]);
  assert.match(f.controls.recent.textContent,/监听器数量变化/);
  g.destroy(); f.clean();
});

test("TT stable sampling keeps host methods and existing listeners intact", async t => {
  const f = fixture(t), es = f.context().eventSource = new SerialBus();
  f.win.__TAURITAVERN__ = {};
  f.win.TavernHelper = { _bind() {} };
  f.win.Storage = class { setItem() {} };
  const original = () => {};
  es.on("message_received", original);
  const methods = () => [f.doc.createElement, es.emit, es.events.message_received.slice,
    f.win.TavernHelper._bind, f.win.Storage.prototype.setItem, f.win.localStorage.setItem];
  const initial = methods();
  const g = f.mount();
  g.start("stream");
  for (const event of ["generation_started", "stream_token_received", "generation_ended", "message_received"]) {
    await es.emit(event);
    assert.deepEqual(methods(), initial);
    assert.ok(es.events.message_received.includes(original));
  }
  f.tick(5000);
  assert.deepEqual(es.events.message_received, [original]);
  assert.equal(g.results()[0].reason, "complete");
  g.destroy(); f.clean();
});

test("stable has separate reports and visual preference but can restore the experimental FPS backup", t => {
  const f = fixture(t);
  const key = "freesia-turbo-01-mobile-v1-";
  f.store.set(key + "visual", "true");
  f.store.set(key + "history", JSON.stringify([{ kind: "stream", parts: {} }]));
  f.store.set(key + "fps", JSON.stringify({ original: 30, applied: 10 }));
  f.prefs.streaming_fps = 10; f.slider.value = "10";
  const g = f.mount();
  assert.equal(f.controls.visual.checked, false);
  assert.deepEqual(g.results(), []);
  f.controls.restore.onclick();
  assert.equal(f.prefs.streaming_fps, 30);
  f.controls.clear.onclick();
  assert.ok(f.store.has(key + "history"));
  g.destroy(); f.clean();
});
