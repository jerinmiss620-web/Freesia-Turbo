import test from 'node:test';
import assert from 'node:assert/strict';
import {createChatReloadTrace, reloadReport, reloadSummary} from '../modules/chat-reload.js';

function harness(saved = [], writable = true) {
  let t = 1000, timer, mutation, writes = 0;
  const ctx = {chatId:'private-id', characterId:0, chat:[{mes:'private-text'},{}]};
  const chat = {};
  const paint = (...ids) => {
    chat.lastElementChild = null;
    for (const id of ids) chat.lastElementChild = {
      classList:{contains:k=>k==='mes'},getAttribute:()=>String(id),previousElementSibling:chat.lastElementChild
    };
    mutation?.();
  };
  const win = {
    __TAURITAVERN__:{},document:{visibilityState:'visible',getElementById:()=>chat},
    setTimeout(fn,ms){timer={fn,until:t+ms};return 0;}, clearTimeout(){timer=null;},
    MutationObserver:class {
      constructor(fn){this.fn=fn}
      observe(el,opts){assert.equal(el,chat);assert.deepEqual(opts,{childList:true});mutation=this.fn;}
      disconnect(){mutation=null;}
    }
  };
  const trace = createChatReloadTrace({win,context:()=>ctx,version:'test',now:()=>t,load:()=>saved,
    save(rows){writes++;if(writable)saved=structuredClone(rows);return writable},changed(){}});
  paint(0,1,2);
  return {ctx,trace,paint,click:()=>trace.send({target:{closest:k=>k==='#send_but'}}),
    tick(ms){t+=ms;if(timer && t>=timer.until)timer.fn();},saved:()=>saved,writes:()=>writes,
    active:()=>Boolean(timer || mutation),changed:()=>trace.chatEvent('CHAT_CHANGED',ctx.chatId),
    loaded:()=>trace.chatEvent('CHAT_LOADED')};
}

test('send before generation, same page CHANGED + LOADED produces one durable private report',()=>{
  const h=harness();
  h.click();h.tick(7);h.trace.error();
  h.ctx.chat=[{},{}];
  function reloadCurrentChatUnsafe(){ h.changed(); }
  reloadCurrentChatUnsafe();
  assert.equal(h.saved().length,1);
  h.tick(13);h.loaded();
  assert.equal(h.saved().length,1);
  const r=h.saved()[0];
  assert.deepEqual(r.signals,{send:0,CHAT_CHANGED:7,CHAT_LOADED:20});
  assert.equal(r.firstRowsReplaced,true);
  assert.deepEqual(r.hostFrames,['reloadCurrentChatUnsafe']);
  assert.equal(r.errors,1);
  assert.match(reloadSummary(r),/点击后 7 ms.*未见生成开始/);
  assert.doesNotMatch(reloadReport(h.saved()),/private-|\.mjs/);
  assert.equal(h.active(),false);
  const restored=harness(h.saved());
  assert.deepEqual(restored.trace.records(),h.saved());
  restored.trace.clear();assert.deepEqual(restored.saved(),[]);
});

test('startup, different chats, same file under another owner, unknown identity and page exit are excluded',()=>{
  const h=harness();
  h.changed();h.loaded();
  h.click();h.ctx.chatId='other';h.changed();h.loaded();
  h.click();h.ctx.characterId=1;h.changed();
  h.click();h.ctx.groupId=2;h.changed();
  h.click();h.trace.chatEvent('CHAT_CHANGED','different');h.loaded();
  h.click();h.trace.reset();h.loaded();
  h.ctx.chatId=undefined;h.click();h.loaded();
  assert.equal(h.writes(),0);assert.equal(h.active(),false);
});

test('ordinary virtual window rotation and single replacement stay silent, full redraw is provisional',()=>{
  const h=harness();
  h.click();h.paint(2,3,4);h.paint(8,9);assert.equal(h.writes(),0);
  h.tick(12);h.paint(0,1,2);
  assert.match(reloadSummary(h.saved()[0]),/节点批量替换/);
  assert.deepEqual(h.saved()[0].dom,{sampled:3,replaced:3});
  h.tick(20);h.loaded();h.changed();
  assert.equal(h.saved().length,1);
  assert.match(reloadSummary(h.saved()[0]),/同一聊天重新加载/);
  assert.equal(h.saved()[0].signals.CHAT_LOADED,32);
});

test('send, generation, rendering and first chunk are distinct, generation survives long waits',()=>{
  const h=harness();
  h.click();h.tick(30);h.trace.signal('GENERATION_STARTED');
  h.tick(12);h.trace.signal('MESSAGE_SENT',1);h.trace.signal('USER_MESSAGE_RENDERED');
  h.tick(20000);assert.equal(h.active(),false);h.changed();
  const r=h.saved()[0];
  assert.equal(r.sentPosition,'last');assert.equal(r.signals.MESSAGE_SENT,42);
  assert.match(r.phase,/未见首块/);
  h.click();h.trace.signal('GENERATION_STARTED');h.trace.signal('STREAM_TOKEN_RECEIVED');
  assert.equal(h.active(),false);h.loaded();assert.match(h.saved()[0].phase,/已收到/);
  h.trace.signal('GENERATION_STARTED');h.trace.signal('GENERATION_ENDED');h.changed();
  assert.match(h.saved()[0].phase,/收尾/);
});

test('abandoned click, stop, ordinary completion and old tail do not leak into next send',()=>{
  const h=harness();
  h.click();h.tick(15001);h.changed();
  h.click();h.trace.finish();h.loaded();
  h.trace.signal('GENERATION_STARTED');h.trace.signal('GENERATION_ENDED');h.trace.finishTail();h.changed();
  assert.equal(h.writes(),0);
  h.click();h.trace.finishTail();h.tick(17);h.changed();
  assert.equal(h.saved()[0].ms,17);
});

test('without a send require same identity and replacement of both history anchors',()=>{
  const h=harness();
  h.changed();h.changed();h.loaded();
  h.ctx.chat[1]={};h.changed();assert.equal(h.writes(),0);
  h.ctx.chat=[{},{}];h.changed();h.loaded();
  assert.equal(h.saved().length,1);assert.match(h.saved()[0].phase,/未关联发送/);
});

test('bounded history and storage failure leave diagnostics usable in memory',()=>{
  const h=harness();
  for(let i=0;i<9;i++){h.click();h.tick(i);h.changed();h.loaded();}
  assert.deepEqual(h.saved().map(r=>r.ms),[8,7,6,5,4]);
  const b=harness([],false);
  b.click();b.changed();
  assert.equal(b.trace.failed(),true);assert.equal(b.trace.records().length,1);
  assert.equal(b.saved().length,0);
});

// Integration smoke test using the real hook installer and black-box cleanup.
test('suite catches synchronous click reload, preserves crash evidence and removes listeners on disable',async t=>{
  const {EventEmitter}=await import('node:events');
  const {createTurboSuite}=await import('../modules/turbo-suite.js');
  const source=new EventEmitter();
  const ctx={chatId:'a',characterId:0,chat:[{},{}],event_types:{CHAT_CHANGED:'chat_id_changed',
    CHAT_LOADED:'chatLoaded'},eventSource:source,extensionSettings:{}};
  const crashKey='freesia-turbo-01-blackbox-crash';
  const stored=new Map([[crashKey,'{"existing":true}']]);
  const summary={}, area={querySelector:()=>summary};
  const panel={style:{},__tiRoot:{querySelector:k=>k==='.lt-bb-reloads'?area:null}};
  const doc=Object.assign(new EventTarget(),{visibilityState:'visible',
    getElementById:k=>k==='freesia-turbo-01-panel'?panel:null,querySelectorAll:()=>[],querySelector:()=>null});
  const win=Object.assign(new EventTarget(),{document:doc,localStorage:{getItem:k=>stored.get(k),
    setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)},SillyTavern:{getContext:()=>ctx},
    __TAURITAVERN__:{},setInterval,clearInterval,setTimeout,clearTimeout,AbortController,performance,
    requestAnimationFrame:()=>1,cancelAnimationFrame(){},navigator:{userAgent:'TT'},closest:k=>k==='#send_but'});
  const previous={window:globalThis.window,document:globalThis.document};
  t.after(()=>Object.assign(globalThis,previous));
  globalThis.window=win;globalThis.document=doc;
  const api=createTurboSuite({settingsStore:{get:(k,d)=>d,set(){}}})._lifecycleTestApi;
  t.after(()=>api.setBlackBoxEnabled(false));
  api.setBlackBoxEnabled(true);
  const send=()=>{
    win.dispatchEvent(new Event('click'));
    source.emit('chat_id_changed','a');source.emit('chatLoaded',{detail:{id:0}});
  };
  send();
  assert.match(summary.textContent,/同一聊天重新加载/);
  assert.equal(area.hidden,false);
  assert.equal(api.getChatReloads().length,1);
  assert.equal(api.getChatReloads()[0].signals.send,0);
  assert.equal(stored.get(crashKey),'{"existing":true}');
  win.dispatchEvent(new Event('click'));
  win.dispatchEvent(new Event('pagehide'));
  source.emit('chat_id_changed','a');
  assert.equal(api.getChatReloads().length,1);
  api.setBlackBoxEnabled(false);
  assert.equal(source.eventNames().length,0);
  send();
  assert.equal(api.getChatReloads().length,1);
  api.setBlackBoxEnabled(true);
  assert.equal(source.listenerCount('chat_id_changed'),1);
});

test('chat blackbox watches from entering a chat without rAF overhead, captures idle crash & clears cleanly', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 20000 });
  const { EventEmitter } = await import('node:events');
  const { createTurboSuite } = await import('../modules/turbo-suite.js');
  const source = new EventEmitter();
  const stored = new Map();
  const notices = [];
  let rafCount = 0;
  const ctx = {
    chatId: 'chat-heavy-1',
    characterId: 0,
    characters: { 0: { name: '反派师尊' } },
    chat: [{ mes: 'opening' }],
    event_types: { CHAT_CHANGED: 'chat_id_changed', CHAT_LOADED: 'chatLoaded' },
    eventSource: source,
    extensionSettings: {},
  };
  const doc = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    getElementById: () => null,
    querySelectorAll: () => [],
    querySelector: () => null,
  });
  const win = Object.assign(new EventTarget(), {
    document: doc,
    localStorage: {
      getItem: (k) => stored.get(k),
      setItem: (k, v) => stored.set(k, v),
      removeItem: (k) => stored.delete(k),
    },
    SillyTavern: { getContext: () => ctx },
    __TAURITAVERN__: {},
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    AbortController,
    performance,
    requestAnimationFrame: () => { rafCount++; return rafCount; },
    cancelAnimationFrame() {},
    toastr: { info: (m, title) => notices.push({ m, title }), warning: (m, title) => notices.push({ m, title }) },
    navigator: { userAgent: 'TT' },
  });
  const previous = { window: globalThis.window, document: globalThis.document };
  t.after(() => Object.assign(globalThis, previous));
  globalThis.window = win;
  globalThis.document = doc;

  const api = createTurboSuite({ settingsStore: { get: (k, d) => d, set() {} } })._lifecycleTestApi;
  t.after(() => api.setBlackBoxEnabled(false));

  api.setBlackBoxEnabled(true);
  assert.equal(rafCount, 0);
  const chatKey = 'freesia-turbo-01-blackbox-chat';
  assert.equal(JSON.parse(stored.get(chatKey)).phase, 'chat');
  assert.equal(api.getBlackBoxState().chatWatching, true);
  assert.equal(api.getBlackBoxState().activeHandles.rafActive, false);

  // Clean pagehide removes chat watch marker
  win.dispatchEvent(new Event('pagehide'));
  assert.equal(stored.has(chatKey), false);

  // Re-enter chat and simulate idle JS error followed by sudden TT crash (no pagehide)
  source.emit('chat_id_changed', 'chat-heavy-1');
  const errEv = Object.assign(new Event('error'), { message: 'bgm player crash', filename: 'bgm.js', lineno: 99 });
  win.dispatchEvent(errEv);
  t.mock.timers.tick(4000);
  const snapBeforeCrash = stored.get(chatKey);
  assert.equal(JSON.parse(snapBeforeCrash).errors.length, 1);

  // Simulate next boot after crash
  stored.set(chatKey, snapBeforeCrash);
  api.checkPreviousCrashOnBoot();
  t.mock.timers.tick(1600);
  assert.equal(notices.length, 1);
  const md = api.buildCrashAutopsyMarkdown(api.getRecoveredCrash());
  assert.match(md, /聊天监测中断记录/);
  assert.match(md, /反派师尊/);
  assert.match(md, /bgm player crash/);
});

