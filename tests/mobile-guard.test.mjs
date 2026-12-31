import { localRegistrationHint } from "../modules/mobile-timeline.js";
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
  const chatClasses = new Set();
  chat.classList = {add: token => chatClasses.add(token), remove: token => chatClasses.delete(token), contains: token => chatClasses.has(token)};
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
  const mount = (regexShield, fakeStream, hiddenFloors) => {
    const guard = createMobileGuard({ win, fakeStream, hiddenFloors, regexShield, context, copy: async s => { controls.copied = s; }, close() {}, version: "test" });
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
  assert.doesNotMatch([...f.styles][0].textContent, /backdrop-filter|box-shadow/);
  assert.match([...f.styles][0].textContent, /animation-play-state: paused/);
  const sheet = [...f.styles][0];
  assert.equal(f.chat.classList.contains("ft-visual-guard-active"), true);
  f.es.emit("generation_ended");
  assert.equal(f.chat.classList.contains("ft-visual-guard-active"), false);
  assert.deepEqual([...f.styles], [sheet], "stream end must not remove stylesheet");
  f.es.emit("stream_token_received"); f.es.emit("generation_stopped");
  assert.equal(f.chat.classList.contains("ft-visual-guard-active"), false);
  assert.deepEqual([...f.styles], [sheet], "repeated stream must not replace stylesheet");
  f.es.emit("stream_token_received"); f.controls.visual.checked = false; f.controls.visual.onchange(); f.clean();
  f.controls.visual.checked = true; f.controls.visual.onchange();
  f.es.emit("stream_token_received"); g.destroy(); f.clean();
});

test("scroll guard reuses one scoped stylesheet through repeated idle/scroll transitions", t => {
  const f = fixture(t), g = f.mount();
  f.controls.visual.checked = true; f.controls.visual.onchange();
  const sheet = [...f.styles][0];
  assert.ok(sheet);
  assert.match(sheet.textContent, /#chat\.ft-visual-guard-active > \.mes/);
  assert.equal(f.chat.classList.contains("ft-visual-guard-active"), false);
  f.doc.closest = selector => selector === "#chat" ? f.chat : null;
  for (let i = 0; i < 5; i++) {
    f.doc.dispatchEvent(new Event("scroll"));
    assert.equal(f.chat.classList.contains("ft-visual-guard-active"), true);
    f.tick(280);
    assert.equal(f.chat.classList.contains("ft-visual-guard-active"), false);
    assert.deepEqual([...f.styles], [sheet]);
  }
  g.destroy(); f.clean();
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

test("storage monitoring stays off while armed, stops on chat change and never records pending sample keys", t => {
  const f = fixture(t);
  class Storage extends Map {}
  Storage.prototype.setItem=new Proxy(function(k,v){this.set(k,v);},{});
  Storage.prototype.getItem=new Proxy(function(k){return this.get(k);},{});
  Storage.prototype.removeItem=function(k){this.delete(k);};
  const before=Storage.prototype.setItem;
  f.win.Storage=Storage; f.win.localStorage=new Storage();
  const g=f.mount();
  g.start("stream"); f.es.emit("generation_started");
  assert.equal(Storage.prototype.setItem,before);
  f.controls.stop.onclick();
  f.controls.storage.checked=true;
  g.start("stream"); assert.equal(Storage.prototype.setItem,before);
  f.es.emit("generation_started"); assert.notEqual(Storage.prototype.setItem,before);
  f.es.emit("stream_token_received"); f.win.localStorage.setItem("private","secret");
  f.tick(1600); f.es.emit("switch");
  assert.equal(Storage.prototype.setItem,before);
  assert.equal(g.results()[0].parts.stream.io.local.writes,1);
  assert.doesNotMatch(JSON.stringify(g.results()),/secret|private/);
  assert.equal(f.controls.storage.checked,false);
  g.destroy(); f.clean();
});

// TT dispatches a copy and awaits each callback. The optional local integration
// run uses the unmodified upstream emitter in place of this fixture.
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

test("TT serial dispatch separates sync, suspension and iframe stages without changing registrations", async t => {
  const f = fixture(t), es = f.context().eventSource = new SerialBus();
  f.win.__TAURITAVERN__ = {};
  const k = "message_received", calls = [];
  let frame;
  f.doc.createElement = function (tag) {
    assert.equal(this, f.doc);
    f.tick(2);
    return { tagName: tag.toUpperCase(), srcdoc:"private" };
  };
  const create = f.doc.createElement, emit = es.emit;
  function a(id) {
    calls.push([this === es,id,"a"]);
    assert.equal(Object.hasOwn(es.events[k], "slice"),false);
    es.removeListener(k, a);
    f.tick(14);
    return {then(done) { calls.push("await"); f.tick(207); done(); }};
  }
  function b(id) {
    calls.push([this === es,id,"b"]);
    frame = f.doc.createElement("iframe");
    f.tick(11);
    f.nodes.push(frame);
    f.observers[0].cb([{type:"childList",target:f.chat,addedNodes:[frame]}]);
  }
  es.on(k, a); es.on(k, b);
  const g = f.mount();
  f.controls.detail.checked=true;f.controls.detail.onchange();g.start("stream");
  assert.equal(f.doc.createElement, create);
  await es.emit("generation_started"); await es.emit("stream_token_received");
  assert.equal(es.emit, emit);
  const ending = es.emit("generation_ended");
  await es.emit(k, 7);
  await ending;
  f.frame(16);
  await es.emit("character_message_rendered", 7);
  f.tick(5000);
  assert.deepEqual(calls,[[true,7,"a"],"await",[true,7,"b"]]);
  assert.deepEqual(es.events[k],[b]);
  assert.equal(es.emit,emit);
  assert.equal(f.doc.createElement,create);
  const [report] = g.results(), p = report.parts.tail;
  assert.deepEqual(report.timeline.events,{received:"sampled", rendered:"sampled"});
  assert.deepEqual(p.listeners.received.map(r=>[r.index,r.atMs,r.syncMs,r.afterReturnMs]),
    [[1,0,14,207],[2,221,13,0]]);
  assert.deepEqual(p.iframeTimeline, [{createdAtMs:221, createSyncMs:2, observedAtMs:234,
    nextFrameAtMs:250, createdIn:{event:"received",index:2}}]);
  assert.doesNotMatch(JSON.stringify(report),/private/);
  g.destroy(); f.clean();
});

test("TT missing dispatch capabilities and aborted generation safely fall back", async t => {
  const f = fixture(t), es = f.context().eventSource = new SerialBus();
  f.win.__TAURITAVERN__ = {};
  const g = f.mount(), create = f.doc.createElement;
  f.controls.detail.checked=true;f.controls.detail.onchange();g.start("stream");
  Object.preventExtensions(es.events.message_received);
  await es.emit("generation_started"); await es.emit("stream_token_received");
  await es.emit("generation_ended"); await es.emit("message_received");
  await es.emit("switch");
  assert.equal(g.results()[0].timeline.events.received,"unavailable");
  assert.equal(g.results()[0].parts.tail.events[1].listenersMs,0);
  assert.equal(f.doc.createElement,create);
  g.destroy(); f.clean();
});

test("TT associates a cross-phase load with its own iframe, including parser-created nodes", async t => {
  const f = fixture(t);
  f.win.__TAURITAVERN__ = {};
  const create = () => ({tagName:"IFRAME"});
  f.doc.createElement = create;
  const g = f.mount();
  let load;
  const original = f.chat.addEventListener;
  f.chat.addEventListener = function (name, fn, options) {
    if (name === "load") load = fn;
    return original.call(this, name, fn, options);
  };
  f.controls.detail.checked=true;f.controls.detail.onchange();g.start("stream");
  f.es.emit("generation_started");
  f.es.emit("stream_token_received");
  const frame = f.doc.createElement("iframe");
  f.tick(10);
  f.es.emit("generation_ended");
  f.tick(20);
  const parsed = {tagName:"IFRAME"};
  f.nodes.push(parsed,frame);
  f.observers[0].cb([{type:"childList",target:f.chat,addedNodes:[parsed,frame,frame]}]);
  f.tick(4); load({target:frame});
  f.frame(12);
  f.tick(5); load({target:parsed});
  const hooked = f.doc.createElement;
  const later = f.doc.createElement = (...args) => hooked.apply(f.doc,args);
  f.tick(5000);
  const r = g.results()[0];
  assert.deepEqual(r.parts.tail.iframeTimeline, [
    {createdAtMs:null,observedAtMs:20,nextFrameAtMs:36,loadAtMs:41},
    {createdAtMs:-10,createSyncMs:0,observedAtMs:20,nextFrameAtMs:36,loadAtMs:24},
  ]);
  assert.equal(r.parts.tail.iframeMoves,1);
  assert.equal(r.timeline.displaced,true);
  assert.equal(f.doc.createElement,later);
  assert.deepEqual(f.doc.createElement("iframe"), create());
  g.destroy(); f.clean();
});

test("write preview has no side effects and missing methods are not displayed as zero writes", t => {
  const f = fixture(t), g = f.mount(), before = f.win.localStorage.setItem;
  f.controls.storage.checked = true;
  f.controls.storage.onchange();
  assert.match(f.controls.coverage.textContent,/setItem\/put\/add/);
  assert.equal(f.win.localStorage.setItem,before);
  assert.equal(f.store.size,0);
  g.start("read");
  f.tick(20000);
  assert.match(f.controls.recent.textContent,/写入未覆盖 setItem\/put\/add/);
  assert.doesNotMatch(f.controls.recent.textContent,/写 0/);
  g.destroy(); f.clean();
});

test("TT ChatSurface pre-bound render dispatch measures 401 ms between callbacks including frames", async t => {
  const f = fixture(t), es = f.context().eventSource = new SerialBus();
  f.win.__TAURITAVERN__ = {};
  const emit = es.emit, send = es.emit.bind(es), key = "character_message_rendered";
  const hits = [];
  function render(id) {
    hits.push(id);
    f.tick(4);
    return Promise.resolve().then(() => { f.frame(16); f.frame(204); f.tick(181); });
  }
  es.on(key,render);
  Object.defineProperty(es,"emit",{value:emit,writable:false});
  const g = f.mount();
  f.controls.detail.checked=true;f.controls.detail.onchange();g.start("stream");
  await send("generation_started"); await send("stream_token_received");
  await send("generation_ended");
  const inspectionCopy = es.events[key].slice();
  await send(key, 8);
  const second = es.events[key].slice();
  assert.deepEqual(inspectionCopy,second);
  assert.equal(inspectionCopy[1],render);
  assert.equal(Object.hasOwn(es.events[key],"slice"),false);
  assert.equal(es.emit,emit);
  assert.deepEqual(hits,[8]);
  f.tick(5000);
  const r = g.results()[0], row = r.parts.tail.listeners.rendered[0];
  assert.equal(r.timeline.events.rendered,"sampled");
  assert.equal(row.syncMs,4);
  assert.equal(row.afterReturnMs,401);
  assert.equal(row.afterReturnFrames,2);
  assert.equal(row.lastFrameAtMs,224);
  assert.equal(Object.hasOwn(es.events.message_received,"slice"),false);
  assert.deepEqual(es.events[key],[render]);
  g.destroy(); f.clean();
});

test("WebKit registration hints require matching scheme and host without exposing raw paths", () => {
  const location = { protocol:"tauri:", host:"localhost" };
  const head = "wrapped@tauri://localhost/scripts/extensions/third-party/Freesia-Turbo/modules/turbo-suite.js:1:1\n";
  const stack = "hook@tauri://localhost/scripts/extensions/third-party/js-slash-runner/chunk.js?x=secret:23:4";
  assert.equal(localRegistrationHint(head + stack,location),"helper");
  assert.equal(localRegistrationHint(head + stack.replace("js-slash-runner","secret"),location),"extension");
  assert.equal(localRegistrationHint(head + stack.replace("tauri:", "other:"),location),"");
  assert.equal(localRegistrationHint(head + stack.replace("localhost/", "localhost.evil/"),location),"");
  assert.equal(localRegistrationHint(head + "hook@tauri://localhost/script.js:5:1",location),"host");
});

test("opt-in visual hold spans the tail, with fresh streams, chat switch and stop taking priority", t => {
  const f = fixture(t), g = f.mount();
  f.controls.visual.checked = true; f.controls.visual.onchange();
  f.controls.extend.checked = true; f.controls.extend.onchange();
  const begin = () => f.es.emit("stream_token_received");
  const end = () => f.es.emit("generation_ended");
  begin(); end(); f.tick(1999); assert.equal(f.chat.classList.contains("ft-visual-guard-active"),true);
  f.tick(1); assert.equal(f.chat.classList.contains("ft-visual-guard-active"),false);
  begin(); end(); f.tick(1500); begin(); f.tick(1000);
  assert.equal(f.chat.classList.contains("ft-visual-guard-active"),true);
  end(); f.es.emit("switch"); assert.equal(f.chat.classList.contains("ft-visual-guard-active"),false);
  begin(); end(); f.es.emit("generation_stopped"); assert.equal(f.chat.classList.contains("ft-visual-guard-active"),false);
  begin(); end(); f.controls.extend.checked=false; f.controls.extend.onchange();
  assert.equal(f.chat.classList.contains("ft-visual-guard-active"),false);
  g.destroy(); f.clean();
});

test("TT 8 second window links stream progress, text pause and iframe disappearance without payloads", async t => {
  const f = fixture(t);
  f.win.__TAURITAVERN__ = {};
  const g = f.mount(), cb = () => f.observers[0].cb([{type:"characterData",target:{nodeType:1,closest:()=>true},addedNodes:[]}]);
  f.controls.detail.checked=true;f.controls.detail.onchange();g.start("stream");
  f.es.emit("generation_started");
  const token = () => f.es.emit("stream_token_received","secret");
  token(); cb();
  f.frame(6000); token(); token();
  f.frame(500); f.frame(1500); cb();
  const iframe = { tagName:"IFRAME", id:"TH-message--secret--0", closest:()=>({classList:{contains:()=>false}}) };
  f.nodes.push(iframe);
  f.observers[0].cb([{type:"childList",target:f.chat,addedNodes:[iframe]}]);
  f.frame(16);
  f.nodes.pop();
  f.observers[0].cb([{type:"childList",target:f.chat,addedNodes:[],removedNodes:[iframe]}]);
  f.frame(30); f.frame(500); f.frame(1500); f.frame(500);
  f.es.emit("generation_ended"); f.tick(5000);
  const r = g.results()[0], s = r.parts.stream;
  assert.equal(s.iframePeakObserved,1);
  assert.equal(s.iframeLastObserved,0);
  assert.equal(s.iframeTimeline[0].position,"earlier");
  assert.equal(s.iframeTimeline[0].kind,"helperMessage");
  assert.equal(s.iframeTimeline[0].absentAtMs,8046);
  assert.deepEqual(s.iframeTimeline[0].progress,{chunks:3,batches:2,messageChars:6});
  assert.equal(s.maxTextGapFromMs,0); assert.equal(s.maxTextGapToMs,8000);
  assert.equal(s.chunksDuringTextGap,2);
  assert.deepEqual(s.streamWindow.map(x=>x.atMs),[6000,6500,8000,8546,10046]);
  assert.doesNotMatch(JSON.stringify(r),/secret/);
  g.destroy(); f.clean();
});

test("TT opt-in identifies a newly bound script locally, preserves return/this and keeps exports anonymous", async t => {
  const f=fixture(t), es=f.context().eventSource=new SerialBus();
  f.win.__TAURITAVERN__ = {};
  const g=f.mount(), key="message_received";
  const frame={};
  frame.frameElement={ownerDocument:f.doc,contentWindow:frame,id:"TH-script--private-name--private-id"};
  let receiver, count=0;
  const sentinel={stop(){}};
  function register(event, callback) {
    receiver = this;
    es.on(event,(...args)=>callback(...args));
    return sentinel;
  }
  const api = f.win.TavernHelper = {_bind:{_eventOn:register}};
  f.controls.owner.checked=true; f.controls.owner.onchange();
  const bound=api._bind._eventOn.bind(frame);
  assert.notEqual(api._bind._eventOn, register);
  assert.equal(bound(key,()=>{count++;return Promise.resolve().then(()=>f.tick(448));}),sentinel);
  assert.equal(receiver,frame);
  f.controls.detail.checked=true;f.controls.detail.onchange();g.start("stream");
  await es.emit("generation_started"); await es.emit("stream_token_received");
  await es.emit("generation_ended"); await es.emit(key,1); f.tick(5000);
  const r=g.results()[0], row=r.parts.tail.listeners.received[0];
  assert.equal(count,1); assert.equal(row.afterReturnMs,448);
  assert.equal(row.origin,"helper"); assert.equal(row.scriptSlot,1);
  assert.match(f.controls.recent.textContent,/private-name/);
  assert.equal(api._bind._eventOn,register);
  await f.controls.copy.onclick();
  assert.doesNotMatch(f.controls.copied,/private|TH-script/);
  assert.doesNotMatch(JSON.stringify([...f.store.values()]),/private|TH-script/);
  assert.equal(bound(key,()=>{}),sentinel);
  g.destroy(); f.clean();
});

test("helper registration opt-in expires and never overwrites a later wrapper", t => {
  const f=fixture(t), es=f.context().eventSource=new SerialBus();
  f.win.__TAURITAVERN__ = {};
  const g=f.mount(), register=()=>{};
  const api = f.win.TavernHelper = {_bind:{_eventOn:register,_eventOnce:register}};
  f.controls.owner.checked=true; f.controls.owner.onchange();
  const later=api._bind._eventOn=()=>{};
  f.tick(900000);
  assert.equal(api._bind._eventOn,later);
  assert.equal(api._bind._eventOnce,register);
  assert.equal(f.controls.owner.checked,false);
  g.destroy(); f.clean();
});

test("TT snapshots listener deltas without removing third-party listeners or counting guard teardown",async t=>{
  const f=fixture(t), es=f.context().eventSource=new SerialBus();
  f.win.__TAURITAVERN__={};
  const g=f.mount(), extra=()=>{};
  f.controls.detail.checked=true;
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

test("TT compares actual DOM batches before the last chunk, isolates final writes and exports no chat ID", async t => {
  const f = fixture(t);
  f.win.__TAURITAVERN__ = {};
  let enabled = false, restored = 0;
  const g = f.mount(null, {measurePreview: () => () => {
    restored++;
    return enabled ? {mode:"deferred", requested:true, skipped:2, reasoningSkipped:1, chars:10} :
      {mode:"native", requested:false, calls:2, syncMs:12, maxMs:8, chars:10};
  }});
  const run = () => {
    g.start("stream"); f.es.emit("generation_started","normal"); f.frame(15);
    const target = {nodeType:1, closest:key=>key === ".last_mes .mes_text"};
    const m = {type:"childList", target, addedNodes:[], removedNodes:[]};
    const write = () => f.observers.at(-1).cb([m,m]);
    for (let i=0;i<3;i++) {
      f.es.emit("stream_token_received","secret");
      if (!enabled && i<2) write();
      f.frame(20);
    }
    write(); f.es.emit("generation_ended"); write(); f.frame(16); f.tick(5000);
  };
  run(); enabled = true; run();
  assert.equal(restored,2);
  assert.match(f.controls.comparison.textContent,/末块前正文变动 2 → 0 批/);
  assert.match(f.controls.comparison.textContent,/末块起至收尾结束 2 → 2 批/);
  await f.controls.copy.onclick();
  assert.ok(!f.controls.copied.includes("secret"));
  assert.equal(JSON.parse(f.controls.copied).comparison, f.controls.comparison.textContent);
  f.context().chatId = "elsewhere"; enabled = false; run();
  assert.match(f.controls.comparison.textContent,/暂不对比/);
  f.controls.clear.onclick(); assert.equal(f.controls.comparison.textContent,"");
  g.destroy(); f.clean();
});

test("TT closes measurement exactly once on interruption", t => {
  const f=fixture(t); f.win.__TAURITAVERN__={};
  let closed=0;
  const g=f.mount(null,{measurePreview:()=>()=>{closed++;return {mode:"unavailable"};}});
  g.start("stream"); f.es.emit("generation_started","normal");
  f.es.emit("stream_token_received"); f.es.emit("switch");
  g.destroy(); f.clean(); assert.equal(closed,1);
});

test("ST generation comparison runs without TT and reports awaited progress separately",t=>{
  const f=fixture(t);
  let enabled=false;
  const g=f.mount(null,{measurePreview:()=>()=>enabled?
    {mode:"deferred",requested:true,scope:"st-progress",skipped:4,chars:20}:
    {mode:"native",requested:false,scope:"st-progress",calls:4,elapsedMs:17,maxMs:5,chars:20}});
  for(const value of [false,true]){
    enabled=value;g.start("stream");f.es.emit("generation_started");
    for(let i=0;i<5;i++){f.es.emit("stream_token_received");f.frame(17)}
    f.es.emit("generation_ended");f.tick(5000);
  }
  assert.match(f.controls.comparison.textContent,/ST 中间进度 4 次，累计 17 ms/);
  assert.doesNotMatch(f.controls.comparison.textContent,/undefined|NaN/);
  g.destroy();f.clean();
});

test("20-second scroll comparison captures folded rows, longest gap and excludes chats that changed",async t=>{
  const f=fixture(t);let enabled=false;
  const g=f.mount(null,null,{enabled:()=>enabled,snapshot:()=>({enabled,mounted:16,folded:enabled?12:0})});
  const run=()=>{
    g.start("read");f.chat.dispatchEvent(new Event("scroll"));f.frame(enabled?30:280);f.tick(20000);
  };
  run();enabled=true;run();
  assert.match(f.controls.readComparison.textContent,/12 个折叠楼层/);
  assert.match(f.controls.readComparison.textContent,/280 → 30 ms/);
  await f.controls.copy.onclick();assert.ok(!f.controls.copied.includes("secret"));
  f.context().chatId="another";enabled=false;run();
  assert.doesNotMatch(f.controls.readComparison.textContent,/最长帧间隔/);
  g.destroy();f.clean();
});

function profileFixture(t) {
  const f = fixture(t);
  const render = f.context().extensionSettings.tavern_helper.render;
  Object.assign(render, {enabled:true, allow_streaming:false, depth:2, depth_ignore_hidden:true,
    collapse_code_block:"frontend_only", optimize_hljs:true, use_blob_url:false, unrelated:"private"});
  f.prefs.chat_truncation = 10;
  f.win.__TAURITAVERN__ = {api:{chatSurface:{isManagedOwnershipRequired:()=>true}}};
  let enabled = false;
  const fake = { snapshot:()=>({enabled}), setEnabled(value){enabled=value;return true;} };
  const floors = {enabled:()=>false, snapshot:()=>({enabled:false,mounted:5,folded:0})};
  return {...f, mock:fake, render, open:()=>f.mount(null,fake,floors)};
}

test("TT profile applies once, survives reload, restores only its own changes",t=>{
  const f=profileFixture(t), c=f.controls, g=f.open();
  assert.match(c.profilePreview.textContent,/TT.*可手选/);
  assert.match(c.config.textContent,/已接管.*\n.*加载 10.*\n.*深度 2.*仅前端/);
  const orig = JSON.stringify(f.render);
  c.recommend.onclick();c.recommend.onclick();
  assert.equal(c.fake.checked && c.visual.checked && c.extend.checked,true);
  assert.equal(c.undoProfile.disabled,false);
  assert.equal(f.prefs.streaming_fps,10);
  assert.equal(f.prefs.chat_truncation,10);
  assert.equal(JSON.stringify(f.render),orig);
  g.destroy();f.clean();
  const g2=f.open();
  assert.equal(c.extend.checked,true);
  c.undoProfile.onclick();
  assert.equal(f.prefs.streaming_fps,30);
  assert.equal(c.fake.checked || c.visual.checked || c.extend.checked,false);
  assert.equal(c.undoProfile.disabled,true);
  g2.destroy();f.clean();
});

test("TT profile leaves lower/manual FPS and existing switches alone",t=>{
  const f=profileFixture(t), c=f.controls, g=f.open();
  c.visual.checked=true;c.visual.onchange();
  c.target.value="15";c.apply.onclick();
  c.recommend.onclick();
  assert.equal(f.prefs.streaming_fps,15);
  c.undoProfile.onclick();
  assert.equal(c.visual.checked,true);
  c.restore.onclick();
  assert.equal(f.prefs.streaming_fps,30);
  c.recommend.onclick();
  f.slider.value="5";f.prefs.streaming_fps=5;
  c.undoProfile.onclick();c.recommend.onclick();
  assert.equal(f.prefs.streaming_fps,5);
  g.destroy();f.clean();
});

test("ST preserves model controls; helper streaming excludes fake only; generation, armed test and quota block changes",t=>{
  const f=profileFixture(t), c=f.controls, g=f.open();
  delete f.win.__TAURITAVERN__;g.render();assert.match(c.profilePreview.textContent,/^ST/);
  c.recommend.onclick();
  assert.equal(f.prefs.streaming_fps,30);
  assert.equal(c.fake.checked,false);
  assert.equal(c.visual.checked,true);
  c.undoProfile.onclick();
  f.win.__TAURITAVERN__={};f.render.allow_streaming=true;c.recommend.onclick();
  assert.match(c.profilePreview.textContent,/跳过假流式/);
  assert.equal(c.fake.checked,false);
  assert.equal(c.visual.checked,true);
  c.undoProfile.onclick();
  f.render.allow_streaming=false;
  f.doc.body.dataset.generating="true";c.recommend.onclick();
  delete f.doc.body.dataset.generating;
  g.start("stream");c.recommend.onclick();c.stop.onclick();
  f.win.localStorage.setItem=()=>{throw Error("quota");};
  c.recommend.onclick();assert.match(c.profileMessage.textContent,/无法备份/);
  assert.equal(c.visual.checked || c.fake.checked,false);
  assert.equal(f.prefs.streaming_fps,30);
  g.destroy();f.clean();
});

test("surface presence alone does not imply ownership; settings redact unknown values",async t=>{
  const f=profileFixture(t),g=f.open();
  const api=f.win.__TAURITAVERN__.api.chatSurface;
  api.isManagedOwnershipRequired=()=>false;g.render();
  assert.match(f.controls.config.textContent,/当前关闭/);
  api.isManagedOwnershipRequired=()=>{throw Error("unavailable")};
  f.render.depth="private";f.render.collapse_code_block="private";
  f.chat.getElementsByClassName=()=>({length:5});
  f.nodes.push({tagName:"STYLE"});
  g.start("read");assert.equal(g.activeTest().phase,"read");
  f.frame(11);f.tick(20000);
  const [r]=g.results();
  assert.equal(r.settings.depth,null);
  assert.equal(r.settings.managed,null);
  assert.equal(r.mountedPeak,5);assert.equal(r.stylePeak,1);
  assert.equal(g.activeTest(),null);
  await f.controls.copy.onclick();assert.doesNotMatch(f.controls.copied,/private|secret/);
  g.destroy();f.clean();
});

test("compare only depth in same chat, ignore mixed changes or in-test edits",t=>{
  const f=profileFixture(t), g=f.open(), c=f.controls;
  const read=(depth,edit)=>{
    f.render.depth=depth;g.start("read");f.chat.dispatchEvent(new Event("scroll"));
    f.frame(22);edit?.();f.tick(20000);
  };
  read(2);read(1);
  assert.match(c.readComparison.textContent,/助手渲染深度 2 → 1/);
  f.render.depth_ignore_hidden=false;read(2);
  assert.doesNotMatch(c.readComparison.textContent,/最长帧间隔/);
  read(1,()=>f.prefs.chat_truncation=5);
  assert.equal(g.results()[0].settingsChanged,true);
  assert.doesNotMatch(c.readComparison.textContent,/最长帧间隔/);
  g.destroy();f.clean();
});

test("first 2s isolates early stalls, callbacks, text and added frames from 5s totals",async t=>{
  const f=fixture(t),es=f.context().eventSource=new SerialBus();
  f.win.__TAURITAVERN__={};
  const g=f.mount();
  f.controls.detail.checked=true;
  es.on("message_received",()=>f.tick(286));
  g.start("stream");await es.emit("generation_started");await es.emit("stream_token_received");
  f.frame(17);await es.emit("generation_ended");f.frame(16);
  await es.emit("message_received");f.frame(12);
  const mutate=()=>f.observers[0].cb([{type:"childList",target:{nodeType:1,closest:()=>true},addedNodes:[{tagName:"IFRAME"}]}]);
  mutate();
  for(let i=0;i<108;i++) f.frame(16);
  mutate();f.frame(800);f.tick(5000);
  const {tail}=g.results()[0].parts;
  assert.equal(tail.maxGap,800);
  assert.equal(tail.first2s.maxGap,298);
  assert.equal(tail.first2s.iframeRebuilds,1);
  assert.equal(tail.first2s.tailBatches,1);
  assert.equal(tail.iframeRebuilds,2);
  assert.match(f.controls.recent.textContent,/收尾前 2 秒.*298 ms/);
  assert.match(f.controls.recent.textContent,/仅时间相关.*接收#1同步 286ms/);
  g.destroy();f.clean();
});

function liveHelper(f, {controlled = true} = {}) {
  const persisted=f.context().extensionSettings.tavern_helper;
  Object.assign(persisted.render,{enabled:true, depth:0,depth_ignore_hidden:false,collapse_code_block:"none",
    use_blob_url:true,optimize_hljs:false,allow_streaming:true,use_cleanup_protector:true});
  const settings=structuredClone(persisted);
  let writes=0;
  const helper={$id:"global_settings",settings,$patch(fn) {
    fn({settings}); writes++;
    if(controlled) queueMicrotask(()=>{persisted.render=structuredClone(settings.render);});
  }};
  const app={config:{globalProperties:{$pinia:{_s:new Map([["global_settings",helper]])}}}};
  const get=f.doc.getElementById;
  f.doc.getElementById=id=>id==="tavern_helper"?{__vue_app__:app}:get(id);
  return {render:settings.render,persisted,writes:()=>writes};
}

function nativeLoad(f,n=100) {
  f.prefs.chat_truncation=n;
  const slider={value:String(n),min:"0",max:"1000",step:"5",dispatchEvent(event) {
    assert.equal(event.type,"input");f.prefs.chat_truncation=Number(slider.value);
  }};
  const get=f.doc.getElementById;
  f.doc.getElementById=id=>id==="chat_truncation"?slider:get(id);
  return slider;
}

test("ST toggling applies one reactive helper batch, keeps controls for comparison, restores owned changes",async t=>{
  const f=profileFixture(t);delete f.win.__TAURITAVERN__;
  const h=liveHelper(f),slider=nativeLoad(f,0),g=f.open(),c=f.controls;
  c.fake.checked=true;c.fake.onchange();
  assert.equal(c.fake.checked,true);
  assert.deepEqual(f.prefs,{streaming_fps:10,chat_truncation:10});
  assert.equal(slider.value,"10");
  assert.equal(h.writes(),1);
  assert.deepEqual(h.render,{enabled:true,depth:2,depth_ignore_hidden:true,allow_streaming:false,
    use_blob_url:false,collapse_code_block:"frontend_only",optimize_hljs:true,unrelated:"private",use_cleanup_protector:true});
  await Promise.resolve();
  assert.deepEqual(h.render,h.persisted.render);
  assert.doesNotMatch(c.tuneStatus.textContent,/未确认/);
  c.tune.onclick();assert.equal(h.writes(),1);
  h.render.depth=1;
  c.fake.checked=false;c.fake.onchange();
  assert.equal(slider.value,"10");
  c.undoTune.onclick();
  assert.equal(h.render.depth,1);assert.equal(h.render.allow_streaming,true);
  assert.equal(slider.value,"0");assert.equal(f.prefs.streaming_fps,30);
  assert.equal(g.tuneStatus().backup,false);
  await Promise.resolve();
  g.destroy();f.clean();
});

test("TT parked settings save, global recommendation and rollback keep narrower limits",async t=>{
  const f=profileFixture(t), h=liveHelper(f);
  f.prefs.chat_truncation=100;
  let saves=0;f.context().saveSettingsDebounced=()=>saves++;
  h.render.depth=1;h.render.allow_streaming=false;
  const g=f.open(),c=f.controls;
  c.recommend.onclick();
  assert.equal(c.fake.checked,true);
  assert.equal(h.render.depth,1);assert.equal(h.render.depth_ignore_hidden,true);
  assert.equal(f.prefs.chat_truncation,10);assert.equal(saves,1);
  c.undoProfile.onclick();await Promise.resolve();
  assert.equal(saves,2);assert.equal(f.prefs.chat_truncation,100);
  assert.equal(f.prefs.streaming_fps,30);assert.equal(h.render.depth_ignore_hidden,false);
  assert.equal(g.tuneStatus().backup,false);
  g.destroy();f.clean();
});

test("TT linked controls preserve manual overrides and never turn on unsupported helper streaming",async t=>{
  const f=profileFixture(t),h=liveHelper(f);
  f.prefs.streaming_fps=5;f.slider.value="5";
  const slider=nativeLoad(f,5),g=f.open();
  g.tune("on");await Promise.resolve();
  assert.equal(h.render.allow_streaming,false);assert.equal(slider.value,"5");
  assert.equal(f.prefs.streaming_fps,5);
  h.render.collapse_code_block="all";
  g.tune("off");g.tune("restore");
  assert.equal(h.render.allow_streaming,false);
  assert.equal(h.render.collapse_code_block,"all");
  assert.equal(h.render.depth,0);
  assert.match(g.tuneStatus().message,/保持关闭/);
  g.destroy();f.clean();
});

test("stale settings copies are not edited, and disabled rendering is not forced on",t=>{
  const f=profileFixture(t),g=f.open(),copy=f.render;
  copy.allow_streaming=true;
  assert.equal(g.tune("on"),false);
  assert.equal(f.mock.snapshot().enabled,false);
  assert.equal(copy.allow_streaming,true);
  const h=liveHelper(f);
  h.render.enabled=false;
  g.tune("on");assert.equal(h.writes(),0);assert.equal(h.render.enabled,false);
  assert.equal(h.render.depth,0);assert.equal(f.mock.snapshot().enabled,true);
  g.destroy();f.clean();
});

test("one click arms exactly one sample, captures tail diagnostics without exporting existing history",async t=>{
  const f=profileFixture(t),h=liveHelper(f),g=f.open(),c=f.controls;
  f.chat.getElementsByClassName=()=>[];
  g.start("read");f.frame(30);f.tick(20000);
  c.series.checked=true;
  c.trace.onclick();await Promise.resolve();
  assert.equal(h.render.depth,2);assert.equal(c.series.checked,false);
  f.es.emit("generation_started","normal");
  f.es.emit("stream_token_received","private");f.frame(20);
  f.es.emit("generation_ended");f.frame(16);f.frame(262);f.tick(5000);
  assert.equal(g.results().length,2);assert.equal(c.lastTrace.disabled,false);
  await c.lastTrace.onclick();
  const data=JSON.parse(c.copied);
  assert.equal(data.samples.length,1);
  assert.equal(data.samples[0].settings.depth,2);
  assert.equal(data.samples[0].tuning.liveHelper,true);
  const d=data.samples[0].parts.tail.diagnostic;
  assert.equal(d.gaps[0].ms,262);
  assert.ok(d.maxTimerDelayMs>=200);
  assert.equal(d.observer,"unavailable");
  assert.doesNotMatch(c.copied,/private|secret/);
  g.destroy();f.clean();
});

test("no auto settings writes while testing, on quota errors, or when another extension owns the native slider",t=>{
  const f=profileFixture(t),h=liveHelper(f),slider=nativeLoad(f),g=f.open();
  h.render.allow_streaming=false;
  g.start("read");assert.equal(g.tune("on"),false);f.controls.stop.onclick();
  assert.equal(h.writes(),0);
  slider.value="50";f.slider.disabled=true;
  const old=f.win.localStorage.setItem;
  f.win.localStorage.setItem=()=>{throw Error("quota")};
  g.tune("on");assert.equal(h.writes(),0);
  f.win.localStorage.setItem=old;
  g.tune("apply");assert.equal(h.render.depth,2);
  assert.equal(f.prefs.chat_truncation,100);assert.equal(slider.value,"50");
  assert.equal(f.prefs.streaming_fps,30);
  g.destroy();f.clean();
});

test("unconfirmed helper persistence is visible and repeated activation does not overwrite manual changes",async t=>{
  const f=profileFixture(t),h=liveHelper(f,{controlled:false}),g=f.open();
  g.tune("on");await Promise.resolve();
  assert.match(g.tuneStatus().message,/助手保存未确认/);
  h.render.depth=4;
  g.tune("apply");
  assert.equal(h.render.depth,4);
  assert.match(g.tuneStatus().message,/保留手动改动/);
  g.destroy();f.clean();
});

test("legacy-only history produces an explicit preflight without touching the chat or settings",async t=>{
  const f=profileFixture(t), key="freesia-turbo-01-mobile-stable-v1-history";
  const old=[{kind:"stream",at:1797911719880,version:"1.4.38",parts:{stream:{tokens:5806}}},
    {kind:"read",version:"1.4.38",parts:{}},{kind:"read",version:"1.4.38",parts:{}}];
  f.store.set(key,JSON.stringify(old));
  const before=JSON.stringify([f.prefs,f.render]);
  let disconnected=false;
  f.win.MutationObserver=class {
    observe(box){this.box=box}
    takeRecords(){return this.box.added?[{}]:[]}
    disconnect(){disconnected=true}
  };
  f.doc.createElement=()=>({appendChild(){this.added=true;}});
  const g=f.open(), c=f.controls;
  assert.equal(c.lastTrace.textContent,"免生成自检并复制");
  assert.equal(c.copy.disabled,true);
  assert.match(c.attempt.textContent,/已排除 3 条旧版/);
  assert.equal(c.recent.textContent,"");
  await c.lastTrace.onclick();
  const data=JSON.parse(c.copied);
  assert.equal(data.type,"preflight");
  assert.equal(data.readiness.storageOK && data.readiness.observerOK && disconnected,true);
  assert.equal(data.excludedOlder,3);assert.deepEqual(data.samples,[]);
  assert.doesNotMatch(c.copied,/private|secret|5806/);
  assert.equal(c.output.value,c.copied);assert.equal(c.output.hidden,false);
  assert.equal(JSON.stringify([f.prefs,f.render]),before);
  assert.equal(f.store.get(key),JSON.stringify(old));
  assert.equal(f.store.size,1);
  g.destroy();f.clean();
});

test("failed attempt supersedes previous trace, explains waiting and persists timeout across page reload",async t=>{
  const f=profileFixture(t),g=f.open(),c=f.controls;
  g.start("stream");f.es.emit("generation_started");f.es.emit("stream_token_received");
  f.es.emit("generation_ended");f.tick(5000);
  await c.lastTrace.onclick();assert.equal(JSON.parse(c.copied).type,"trace");
  f.doc.body.dataset.generating="true";c.trace.onclick();
  assert.equal(c.output.hidden,true);
  await c.lastTrace.onclick();
  assert.equal(JSON.parse(c.copied).attempt.reason,"generating");
  delete f.doc.body.dataset.generating;
  c.trace.onclick();f.tick(90000);
  f.es.emit("generation_started","quiet");f.es.emit("generation_started","normal",{},true);
  f.es.emit("stream_token_received","secret");
  await c.lastTrace.onclick();
  const waiting=JSON.parse(c.copied);
  assert.equal(waiting.armed,true);assert.equal(waiting.attempt.waitSeconds,900);
  assert.equal(waiting.attempt.unmatchedChunks,1);assert.equal(waiting.attempt.quiet,1);
  assert.equal(waiting.attempt.dry,1);assert.deepEqual(waiting.samples,[]);
  f.tick(810000);
  assert.match(c.attempt.textContent,/等待超时/);
  g.destroy();f.clean();
  const next=f.open();
  await c.lastTrace.onclick();
  const result=JSON.parse(c.copied);
  assert.equal(result.attempt.reason,"timeout");assert.deepEqual(result.samples,[]);
  c.clear.onclick();await c.lastTrace.onclick();assert.equal(JSON.parse(c.copied).attempt,null);
  next.destroy();f.clean();
});

test("linked wait cancelled by chat switch and listener failures retain a usable preflight",async t=>{
  const f=profileFixture(t),g=f.open(),c=f.controls;
  c.trace.onclick();f.es.emit("switch");await c.lastTrace.onclick();
  assert.equal(JSON.parse(c.copied).attempt.reason,"changed");
  f.es.makeFirst=()=>{throw Error("private internal error")};
  c.trace.onclick();await c.lastTrace.onclick();
  assert.equal(JSON.parse(c.copied).attempt.reason,"subscribe");
  assert.doesNotMatch(c.copied,/private/);
  g.destroy();f.clean();
});

test("TT managed single run aligns two projection completions with DOM reuse and the longest gap",async t=>{
  const f=profileFixture(t),c=f.controls;
  const row=(key,last=false)=>({getAttribute:n=>n==="mesid"?key:null,
    classList:{contains:n=>n==="mes" || (last && n==="last_mes")}});
  const rows=()=>[row("9876543"),row("9876544",true)];
  f.chat.children=rows();
  f.chat.getElementsByClassName=()=>f.chat.children;
  f.chat.contains=n=>f.chat.children.includes(n);
  let calls=0;
  function info(){calls++;assert.equal(this,f.win.console);return 17}
  f.win.console={info};
  const g=f.open(),saved=JSON.stringify(f.render);
  c.detail.checked=true;c.detail.onchange();assert.match(c.stream.textContent,/ChatSurface/);
  c.stream.onclick();
  f.es.emit("generation_started","normal");f.es.emit("stream_token_received","private");
  f.frame(10);assert.equal(f.win.console.info,info);
  f.es.emit("generation_ended");
  const update=children=>{
    const removedNodes=f.chat.children;
    f.chat.children=children;
    f.observers.at(-1).cb([{type:"childList",target:f.chat,addedNodes:children,removedNodes}]);
  };
  f.frame(40);
  f.win.console.info("unrelated private information");
  f.win.console.info("Rendered bounded projection (2/56) in 0.262 seconds.","private");
  f.win.console.info({toString(){assert.fail("must not stringify") }});
  f.frame(262);
  update(rows());
  assert.equal(f.win.console.info("Rendered bounded projection (2/56) in 0.262 seconds."),17);
  f.frame(200);update([...f.chat.children].reverse());
  f.frame(60);update(rows());
  f.win.console.info("Rendered bounded projection (2/56) in 0.060 seconds.");
  f.tick(5000);
  assert.equal(f.win.console.info,info);assert.equal(calls,5);
  await c.lastTrace.onclick();
  const data=JSON.parse(c.copied),s=data.samples[0].parts.tail.diagnostic.surface;
  assert.equal(data.type,"trace");assert.equal(s.completed,2);
  assert.equal(s.replacements,4);assert.equal(s.repeated,2);assert.equal(s.fullBatches,2);
  assert.equal(s.lastReplacements,2);assert.equal(s.batches.length,2);
  assert.equal(s.signal,"restored");assert.equal(s.renders[0].gapOverlapMs,262);
  assert.equal(s.renders[1].gapOverlapMs,0);
  assert.match(data.summary,/2 条 TT 刷新完成记录/);
  assert.doesNotMatch(c.copied,/987654|private|Rendered bounded/);
  assert.equal(JSON.stringify(f.render),saved);assert.equal(f.mock.snapshot().enabled,false);
  g.destroy();f.clean();
});

test("TT leaves a later console wrapper intact and stops sampling on chat switch",t=>{
  const f=profileFixture(t),g=f.open();let seen=0;
  f.win.console={info(){seen++}};
  f.controls.detail.checked=true;f.controls.detail.onchange();f.controls.stream.onclick();f.es.emit("generation_started","normal");
  f.es.emit("stream_token_received");f.es.emit("generation_ended");
  const wrapped=f.win.console.info, later=(...args)=>wrapped(...args);
  f.win.console.info=later;
  f.es.emit("switch");
  assert.equal(f.win.console.info,later);
  later("Rendered bounded projection (2/56) in 0.010 seconds.");
  const s=g.results()[0].parts.tail.diagnostic.surface;
  assert.equal(s.signal,"displaced");assert.equal(s.completed,0);assert.equal(seen,1);
  g.destroy();f.clean();
});

test("TLE fade comparison tracks actual class and rejects mixed settings or mid-run switches",async t=>{
  const f=profileFixture(t),g=f.open(),c=f.controls;
  let enabled=true;
  f.chat.classList={contains:n=>enabled && n==="tle-chat-fade-active"};
  const read=(v,gap,edit)=>{
    enabled=v;g.start("read");f.chat.dispatchEvent(new Event("scroll"));
    f.frame(gap);edit?.();f.tick(20000);
  };
  read(true,180);read(false,26);
  assert.match(c.readComparison.textContent,/渐隐标记 开 → 关/);
  assert.match(c.readComparison.textContent,/≥50 ms 间隔 1 → 0/);
  await c.copy.onclick();
  assert.deepEqual(JSON.parse(c.copied).samples.map(h=>h.fadeClass),[false,true]);
  f.render.depth=1;read(true,90);
  assert.doesNotMatch(c.readComparison.textContent,/最长帧间隔/);
  read(false,25,()=>enabled=true);
  assert.match(c.readComparison.textContent,/采样期间渐隐标记发生变化/);
  g.destroy();f.clean();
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

test("stable TT recommendation reports native ownership and effective settings, with no test hooks by default",t=>{
  const f=profileFixture(t),c=f.controls,g=f.open();
  const info=()=>{}, create=f.doc.createElement;
  f.win.console={info};
  c.recommend.onclick();
  assert.match(c.profilePreview.textContent,/已接管/);
  assert.match(c.profilePreview.textContent,/假流式 开 · 加载 10 · 10 FPS · 助手深度 2/);
  assert.equal(f.mock.snapshot().enabled,true);
  assert.equal(f.observers.length,0);
  c.stream.onclick();f.es.emit("generation_started","normal");f.es.emit("stream_token_received");
  f.es.emit("generation_ended");assert.equal(f.win.console.info,info);assert.equal(f.doc.createElement,create);
  f.tick(5000);const h=g.results()[0];
  assert.equal(h.timeline,undefined);assert.equal(h.parts.tail.diagnostic.surface,undefined);
  c.undoProfile.onclick();g.destroy();f.clean();
});

test("TT native virtualization off is explicitly reported without enabling it",t=>{
  const f=profileFixture(t);
  f.win.__TAURITAVERN__.api.chatSurface.isManagedOwnershipRequired=()=>false;
  const g=f.open(),c=f.controls;
  c.recommend.onclick();
  assert.match(c.profilePreview.textContent,/TT 虚拟化已关 · 普通分页 10/);
  assert.equal(managedChat(f.win),false);
  c.undoProfile.onclick();g.destroy();f.clean();
});

test("TT ordinary paging selects lite, backs up only page size and preserves manual changes",t=>{
  const f=profileFixture(t), slider=nativeLoad(f,0), helper=liveHelper(f);
  f.win.__TAURITAVERN__.api.chatSurface.isManagedOwnershipRequired=()=>false;
  const g=f.open(),c=f.controls;
  assert.match(c.profilePreview.textContent,/TT \+ 轻量/);
  assert.equal(slider.value,"0");
  c.recommend.onclick();
  assert.equal(slider.value,"10");assert.equal(f.prefs.chat_truncation,10);
  assert.equal(helper.writes(),0);assert.equal(f.mock.snapshot().enabled,false);
  assert.equal(f.prefs.streaming_fps,30);assert.equal(c.visual.checked,false);
  c.undoProfile.onclick();assert.equal(slider.value,"0");
  c.recommend.onclick();slider.value="5";f.prefs.chat_truncation=5;
  c.undoProfile.onclick();assert.equal(slider.value,"5");
  c.recommend.onclick();assert.equal(slider.value,"5");
  assert.equal(g.tuneStatus().backup,false);g.destroy();f.clean();
});

test("TT lite avoids changing host on failure to back up",t=>{
  const f=profileFixture(t),slider=nativeLoad(f,100);
  f.win.__TAURITAVERN__.api.chatSurface.isManagedOwnershipRequired=()=>false;
  const g=f.open(), c=f.controls;
  f.win.localStorage.setItem=()=>{throw Error("quota")};
  c.recommend.onclick();assert.equal(slider.value,"100");
  assert.match(c.profileMessage.textContent,/无法备份/);
  g.destroy();f.clean();
});

test("scroll diagnostic separates fold-only and light even with the same folded count",t=>{
  const f=fixture(t);
  let mode="light";
  const g=f.mount(null,null,{enabled:()=>true,currentMode:()=>mode,
    snapshot:()=>({enabled:true,mounted:16,folded:12})});
  for (mode of ["light","fold"]) {
    g.start("read");f.chat.dispatchEvent(new Event("scroll"));f.frame(mode==="light"?30:280);f.tick(20000);
  }
  assert.match(f.controls.readComparison.textContent,/仅折叠 → 轻量化/);
  assert.match(f.controls.readComparison.textContent,/280 → 30 ms/);
  g.destroy();f.clean();
});
