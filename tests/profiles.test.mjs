import assert from "node:assert/strict";
import test from "node:test";
import {createFrontendBoosts} from "../modules/frontend-boosts.js";
import {createTurboSuite} from "../modules/turbo-suite.js";
import {recommend, profileMarkup} from "../modules/tt-profile.js";
import {mobileBoostMarkup} from "../modules/mobile-guard.js";
import {EventEmitter} from "node:events";

function environment({scripts=[], disabled=[], elements=[], tt=false}={}) {
  const memory = new Map();
  const ctx = {eventSource:new EventEmitter(), extensionSettings:{disabledExtensions:disabled},
    powerUserSettings:{streaming_fps:30},saveSettingsDebounced(){}};
  const win = Object.assign(new EventTarget(), {SillyTavern:{getContext:()=>ctx},AbortController,
    localStorage:{getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)},
    performance,clearTimeout,setTimeout,fetch:async()=>{throw Error("unexpected request")}});
  const doc = win.document = Object.assign(new EventTarget(), {
    body:{dataset:{}}, documentElement:{classList:{toggle(){},remove(){}}},
    querySelector:()=>null, querySelectorAll:sel=>sel==="script[src]" ? scripts.map(src=>({getAttribute:()=>src})):[],
    getElementById:id=>elements.includes(id)?{}:null,createElement:()=>({remove(){}}),
  });
  if(tt) win.__TAURITAVERN__={api:{chatSurface:{isManagedOwnershipRequired:()=>true}}};
  const frontendBoosts=createFrontendBoosts({win,doc});
  return {win,doc,ctx,memory,frontendBoosts,detect:()=>frontendBoosts.detectOverlappingExtensions().map(x=>x.id)};
}

test("auto detection covers both extensions, installed folders, disabled entries and renamed Cocktail panel",()=>{
  const scripts=["/scripts/extensions/third-party/ST-BaiBai-Tools/dist/index.js?ver=1.2.1",
    "https://example.org/third-party/cocktail/index.js?v=0.1.17"];
  const elements=["cocktail_settings_root"];
  assert.deepEqual(environment({scripts}).detect(),["baibaixiang","cocktail"]);
  assert.deepEqual(environment({elements}).detect(),["cocktail"]);
  assert.deepEqual(environment({elements,disabled:["third-party/cocktail-plus"]}).detect(),["cocktail"]);
  assert.deepEqual(environment({scripts,elements,disabled:["third-party/cocktail","third-party/ST-BaiBai-Tools"]}).detect(),[]);
  assert.deepEqual(environment({scripts:["/third-party/my-cocktail/index.js"]}).detect(),[]);
});

test("TT alone, coexistence and manual selection are additive exclusions",()=>{
  const plan=(ids,mode="auto")=>recommend({tt:true,ids,mode,settings:{}});
  const base=plan([]);
  assert.deepEqual(base.keys,["avatar","wi","preset","editorPerf","charPanelBoost","wiPanelBoost","fake","visual","extend"]);
  assert.ok(base.fps);
  const bai=plan(["baibaixiang"]),cocktail=plan(["cocktail"]);
  assert.deepEqual(bai.keys,["wi","sortableLeakCleanup","fake","visual","extend"]);
  assert.deepEqual(cocktail.keys,["wi","editorPerf","charPanelBoost","fake","visual","extend"]);
  assert.deepEqual(plan(["baibaixiang"],"cocktail").keys,plan([],"both").keys);
  assert.deepEqual(plan(["cocktail"],"bai").keys,bai.keys);
  assert.deepEqual(plan(["cocktail","tavern-sprint"]).keys,["editorPerf","fake","visual","extend"]);
  assert.deepEqual(plan(["baibaixiang"],"other").keys,["visual","extend"]);
  assert.equal(plan([],"other").fps,false);
  for(const p of [base,bai,cocktail,plan(["baibaoku"])]) {
    assert.ok(!p.keys.some(k=>p.blocked.includes(k)));
    assert.ok(!p.keys.some(k=>["vlist","regex","saveQueue","mvuPreload","parallelBackgrounds","fold","blackbox"].includes(k)));
  }
});

test("drawer and performance page have one set of inputs each, outside chat settings",()=>{
  for(const markup of [profileMarkup(true),mobileBoostMarkup]) {
    for(const k of ["profileMode","profilePreview","recommend","undoProfile","profileMessage"]) {
      assert.equal(markup.split('data-m="'+k+'"').length,2);
    }
    assert.ok(markup.includes("柏宝箱 + 鸡尾酒"));
  }
  assert.ok(mobileBoostMarkup.indexOf("一键适配") < mobileBoostMarkup.indexOf("聊天显示"));
});

function setup(t,options) {
  const f=environment(options);
  globalThis.document=f.doc;globalThis.window=f.win;
  t.after(()=>{delete globalThis.document;delete globalThis.window;});
  const editorPerf={prefs:{enabled:false},setEnabled(v){this.prefs.enabled=v;}};
  const libraryBoost={prefs:{charPanelBoost:false,wiPanelBoost:false},setPref(k,v){this.prefs[k]=v;}};
  let fake=false;
  const fakeStream={snapshot:()=>({enabled:fake}),setEnabled:v=>{fake=v;return true;}};
  const suite=createTurboSuite({frontendBoosts:f.frontendBoosts,editorPerf,libraryBoost,fakeStream});
  const bind=place=>{
    const controls={};
    suite.bindProfile({querySelector:sel=>controls[sel.split('"')[1]]??={}},place);
    return controls;
  };
  return {...f,suite,bind,fakeStream,libraryBoost,editorPerf};
}

test("real suite applies from drawer before opening panel and restores through second view",t=>{
  const f=setup(t,{tt:true,elements:["cocktail_drawer"]}), c=f.bind("drawer");
  const before=f.suite.getSummaryState(),native=f.win.fetch;
  assert.match(c.profilePreview.textContent,/TT \+ 鸡尾酒/);
  c.recommend.onclick();
  const current=f.suite.getSummaryState();
  assert.deepEqual(current,{...before,wi:true,editorPerf:true,charPanelBoost:true});
  assert.notEqual(f.win.fetch,native);
  assert.equal(f.ctx.powerUserSettings.streaming_fps,10);
  assert.equal(f.fakeStream.snapshot().enabled,true);
  const panel=f.bind("panel");
  assert.equal(panel.undoProfile.disabled,false);
  panel.undoProfile.onclick();
  assert.equal(c.undoProfile.disabled,true);
  assert.deepEqual(f.suite.getSummaryState(),before);
  assert.equal(f.fakeStream.snapshot().enabled,false);
  assert.equal(f.ctx.powerUserSettings.streaming_fps,30);
  assert.equal(f.win.fetch,native);
});

test("old chat-only backup extends to global controls without losing first restore point",t=>{
  const f=setup(t,{tt:true});
  const key="freesia-turbo-01-mobile-v1";
  f.fakeStream.setEnabled(true);
  f.ctx.powerUserSettings.streaming_fps=10;
  f.memory.set(key+"-fps",JSON.stringify({original:30,applied:10}));
  f.memory.set(key+"-tt-profile",JSON.stringify({fake:true,fps:30}));
  f.suite.setWiCacheEnabled(true);
  const c=f.bind();
  assert.equal(c.recommend.textContent,"补齐全局推荐");
  c.profileMode.value="both";c.profileMode.onchange();c.recommend.onclick();
  assert.equal(f.suite.getSummaryState().sortableLeakCleanup,true);
  assert.equal(f.suite.getSummaryState().avatar,false);
  c.undoProfile.onclick();
  assert.equal(f.suite.getSummaryState().sortableLeakCleanup,false);
  assert.equal(f.suite.getSummaryState().wi,true);
  assert.equal(f.fakeStream.snapshot().enabled,false);
  assert.equal(f.ctx.powerUserSettings.streaming_fps,30);
  assert.ok(!f.memory.has(key+"-tt-profile"));
});

test("re-detect before applying, preserve existing overlaps and retry failed writes",t=>{
  const elements=[], f=setup(t,{elements}), c=f.bind();
  f.editorPerf.prefs.enabled=true;
  elements.push("cocktail_drawer");
  const original=f.libraryBoost.setPref;
  f.libraryBoost.setPref=()=>{throw Error("changed host")};
  c.recommend.onclick();
  assert.match(c.profileMessage.textContent,/未成功.*角色卡/);
  assert.equal(f.suite.getSummaryState().preset,false);
  assert.equal(f.suite.getSummaryState().avatar,false);
  assert.equal(f.suite.getSummaryState().wi,true);
  assert.equal(f.ctx.powerUserSettings.streaming_fps,30);
  c.undoProfile.onclick();
  assert.equal(f.suite.getSummaryState().editorPerf,true);
  assert.equal(f.suite.getSummaryState().wi,false);
  f.libraryBoost.setPref=original;
  c.profileMode.value="bai";c.profileMode.onchange();
  assert.match(c.profilePreview.textContent,/重叠项.*大文本/);
  c.recommend.onclick();
  assert.equal(f.suite.getSummaryState().sortableLeakCleanup,true);
  c.undoProfile.onclick();
});

test("clean TT install runs native suite setters, repeated apply and undo release listeners and fetch hooks",t=>{
  const f=setup(t,{tt:true}), before=f.suite.getSummaryState(), native=f.win.fetch;
  f.doc.head={appendChild(){}};
  const c=f.bind();
  assert.deepEqual(f.suite.getSummaryState(),before);
  c.recommend.onclick();
  assert.doesNotMatch(c.profileMessage.textContent,/未成功/);
  assert.deepEqual(f.suite.getSummaryState(),{...before,avatar:true,wi:true,preset:true,editorPerf:true,
    charPanelBoost:true,wiPanelBoost:true});
  assert.equal(f.ctx.eventSource.listenerCount("preset_changed"),1);
  c.recommend.onclick();
  assert.equal(f.ctx.eventSource.listenerCount("preset_changed"),1);
  c.undoProfile.onclick();
  assert.equal(f.ctx.eventSource.eventNames().length,0);
  assert.equal(f.win.fetch,native);
  assert.deepEqual(f.suite.getSummaryState(),before);
});

test("manual combination survives reload, restore failure retains only pending switch", t=>{
  const f=setup(t,{tt:true}), c=f.bind();
  c.profileMode.value="both";c.profileMode.onchange();c.recommend.onclick();
  const original=f.frontendBoosts.setPref;
  f.frontendBoosts.setPref=()=>{throw Error("temporarily unavailable")};
  c.undoProfile.onclick();
  const key="freesia-turbo-01-mobile-v1-tt-profile";
  assert.deepEqual(JSON.parse(f.memory.get(key)),{mode:"both",suite:true,sortableLeakCleanup:true});
  f.frontendBoosts.setPref=original;
  const fresh=createTurboSuite({frontendBoosts:f.frontendBoosts});
  const els={};
  fresh.bindProfile({querySelector:sel=>els[sel.split('"')[1]]??={}});
  assert.equal(els.profileMode.value,"both");
  els.undoProfile.onclick();
  assert.equal(f.memory.has(key),false);
});

const prefix = "freesia-turbo-01-blackbox-";
function monitorFixture(t) {
  t.mock.timers.enable({apis:["setTimeout","setInterval","Date"],now:10000});
  const f=setup(t,{tt:true}), api=f.suite._lifecycleTestApi, notices=[],raf=new Map();
  let id=0;
  Object.assign(f.win,{
    requestAnimationFrame:fn=>{raf.set(++id,fn);return id},cancelAnimationFrame:k=>raf.delete(k),
    setInterval,clearInterval,performance:{now:()=>Date.now()},
    toastr:{info:m=>notices.push(m),warning:m=>notices.push(m)}
  });
  f.ctx.event_types={};
  f.ctx.chat=[{mes:"private-long-text".repeat(1024)}];
  const tick=ms=>t.mock.timers.tick(ms);
  const frame=ms=>{tick(ms);for(const [n,fn] of [...raf]){raf.delete(n);fn(Date.now())}};
  const read=key=>JSON.parse(f.memory.get(prefix+key)||"null");
  const fire=name=>f.ctx.eventSource.emit(name);
  t.after(()=>api.uninstallBlackBoxHooks());
  return {...f,api,notices,frame,fire,read,tick,raf};
}

test("black box stays armed without idle work and records 5 s of tail without message text",t=>{
  const {api,fire,read,tick,frame,raf,memory,notices}=monitorFixture(t);
  api.setBlackBoxEnabled(true);
  assert.equal(raf.size,0);assert.equal(read("pulse"),null);
  fire("generation_started");assert.equal(read("pulse").phase,"wait");
  fire("stream_token_received");frame(100);
  fire("generation_ended");assert.equal(api.getBlackBoxState().phase,"tail");
  assert.equal(read("pulse").phase,"tail");assert.equal(read("pulse").tokenCount,1);
  frame(264);tick(1500);
  assert.equal(read("pulse").tailMaxGapMs,264);
  assert.equal(read("pulse").lastChars,17*1024);
  assert.doesNotMatch(JSON.stringify([...memory]),/private-long-text/);
  fire("generation_ended");tick(3235);assert.equal(read("pulse").phase,"tail");
  tick(1);assert.equal(read("pulse"),null);assert.equal(raf.size,0);
  assert.equal(api.getBlackBoxState().phase,"armed");assert.equal(notices.length,0);
});

test("black box doesn't let a prior tail stop a new reply, normal page exit clears the marker",t=>{
  const {api,fire,read,tick,win,raf,notices}=monitorFixture(t);
  api.setBlackBoxEnabled(true);fire("generation_started");fire("generation_ended");
  tick(200);fire("generation_started");fire("stream_token_received");tick(5000);
  assert.equal(read("pulse").phase,"stream");
  fire("generation_ended");win.dispatchEvent(new Event("pagehide"));
  assert.equal(read("pulse"),null);assert.equal(read("start"),null);
  api.checkPreviousCrashOnBoot();tick(6000);
  assert.equal(api.getRecoveredCrash(),null);assert.equal(raf.size,0);assert.equal(notices.length,0);
});

test("background, missing chunks and missing unload alone do not warn, retain a neutral record",t=>{
  const {api,fire,read,tick,doc,memory,notices}=monitorFixture(t);
  api.setBlackBoxEnabled(true);fire("generation_started");fire("stream_token_received");
  doc.hidden=true;doc.dispatchEvent(new Event("visibilitychange"));
  const old=read("pulse");assert.equal(old.visibilityState,"hidden");
  fire("generation_stopped");
  for(const pulse of [{...old,freezeCount:3},{...old,visibilityState:"visible",tokenCount:0,freezeCount:3},
    {...old,visibilityState:"visible",tokenCount:30,durationMs:8000}]){
    memory.set(prefix+"pulse",JSON.stringify(pulse));api.checkPreviousCrashOnBoot();tick(1600);
    assert.equal(notices.length,0);assert.equal(read("pulse"),null);
    assert.equal(api.getRecoveredCrash().tokenCount,pulse.tokenCount);
  }
  assert.match(api.getRecoveredCrash().crashType,/无法确认闪退/);
});

test("interrupted tail records visible freezes, healthy manual close cannot displace stronger evidence",t=>{
  const {api,fire,read,frame,tick,memory,notices}=monitorFixture(t);
  api.setBlackBoxEnabled(true);fire("generation_started");fire("stream_token_received");
  fire("generation_ended");frame(900);tick(600);
  const pulse=read("pulse"),start=read("start");fire("chat_changed");
  assert.equal(read("pulse"),null);
  memory.set(prefix+"pulse",JSON.stringify(pulse));memory.set(prefix+"start",JSON.stringify(start));
  api.checkPreviousCrashOnBoot();tick(1600);
  assert.equal(notices.length,1);
  const report=api.buildCrashAutopsyMarkdown(api.getRecoveredCrash());
  assert.match(report,/生成已结束 · 收尾 1500 ms/);assert.match(report,/最长帧间隔 900 ms/);
  assert.doesNotMatch(report,/private-long-text|验尸/);
  memory.set(prefix+"pulse",JSON.stringify({...pulse,tokenCount:0}));
  api.checkPreviousCrashOnBoot();tick(1600);
  assert.equal(read("crash").tokenCount,1);assert.equal(notices.length,1);
});

test("failed heartbeat writes are visible and late token events cannot reopen a tail",t=>{
  const {api,fire,tick,win,raf}=monitorFixture(t);
  api.setBlackBoxEnabled(true);
  win.localStorage.setItem=()=>{throw new Error("quota")};
  fire("generation_started");fire("stream_token_received");fire("generation_ended");
  assert.equal(api.getBlackBoxState().storageFailed,true);
  tick(4000);fire("stream_token_received");tick(1000);
  assert.equal(api.getBlackBoxState().phase,"armed");assert.equal(raf.size,0);
});

test("TT 2.5.1 API with native virtualization off bypasses Turbo and excludes it from counts",t=>{
  const f=setup(t,{tt:true}),api=f.win.__TAURITAVERN__.api.chatSurface;
  api.isManagedOwnershipRequired=()=>false;
  const c=f.bind(), before=f.win.fetch;
  f.ctx.powerUserSettings.chat_truncation=100;
  f.suite.setVListEnabled(true);
  assert.ok(f.suite.getSummaryState().vlist);
  assert.equal(f.suite.virtualizerStatus().active,false);
  assert.match(f.suite.virtualizerStatus().reason,/普通分页/);
  assert.equal(f.suite.getEnabledBoostSummary().onCount,0);
  c.recommend.onclick();
  assert.equal(f.ctx.powerUserSettings.chat_truncation,10);
  assert.deepEqual(f.suite.getEnabledBoostSummary().enabledNames,["大文本编辑防卡顿"]);
  assert.equal(f.win.fetch,before);
  assert.equal(f.suite.getSummaryState().blackbox,false);
  assert.equal(f.suite.getSummaryState().autoCleanDisabledExtensions,false);
  assert.equal(f.ctx.powerUserSettings.streaming_fps,30);
  c.undoProfile.onclick();
  assert.equal(f.ctx.powerUserSettings.chat_truncation,100);
  assert.equal(f.suite.getEnabledBoostSummary().onCount,0);
  assert.ok(f.suite.getSummaryState().vlist);
  api.isManagedOwnershipRequired=()=>true;
  assert.match(f.suite.virtualizerStatus().reason,/已接管/);
  api.isManagedOwnershipRequired=()=>{throw Error("not ready")};
  assert.match(f.suite.virtualizerStatus().reason,/未知/);
});

test("manual lite leaves enabled options alone, avoids panel optimizations and respects other plugins",t=>{
  const f=setup(t,{tt:true}),c=f.bind();
  f.ctx.powerUserSettings.chat_truncation=100;
  f.libraryBoost.prefs.charPanelBoost=true;
  c.profileMode.value="lite";c.profileMode.onchange();
  assert.match(c.profilePreview.textContent,/仍已开启.*角色卡/);
  c.recommend.onclick();
  assert.equal(f.ctx.powerUserSettings.chat_truncation,100);
  assert.equal(f.fakeStream.snapshot().enabled,false);
  assert.equal(f.libraryBoost.prefs.charPanelBoost,true);
  assert.equal(f.libraryBoost.prefs.wiPanelBoost,false);
  c.undoProfile.onclick();assert.equal(f.libraryBoost.prefs.charPanelBoost,true);
  assert.deepEqual(recommend({tt:true,ids:["baibaixiang"],mode:"lite",settings:{managed:false}}).keys,[]);
});

test("black box keeps immediate chat heartbeat, coalesces paired events and defers the static risk scan",t=>{
  const {api,ctx,fire,read,tick,memory}=monitorFixture(t);
  let scans=0;
  ctx.chatId="chat-a";
  ctx.getPresetManager=()=>{scans++; return {getPresetSettings:()=>({})};};
  api.setBlackBoxEnabled(true);
  const initial=read("chat");
  assert.equal(initial.riskScanStatus,"pending");assert.equal(initial.risks,null);
  assert.equal(scans,0);
  tick(500);fire("chat_id_changed");fire("chatLoaded");
  assert.equal(read("chat").startedAt,initial.startedAt);assert.equal(scans,0);
  tick(3500);
  assert.equal(read("chat").riskScanStatus,"complete");assert.equal(scans,1);
  tick(4000);assert.equal(scans,1);
  ctx.chatId="chat-b";ctx.chat=[];
  fire("chat_id_changed");fire("chatLoaded");
  assert.equal(read("chat").riskScanStatus,"pending");assert.equal(scans,1);
  const rep=api.buildCrashAutopsyMarkdown({...read("chat"),memDelta:null});
  assert.match(rep,/详细扫描尚未完成/);
  assert.doesNotMatch(rep,/生效显示正则：全局 0 条/);
  api.uninstallBlackBoxHooks();tick(4000);assert.equal(scans,1);
});

test("side story counts exactly one optional optimization only when verified active",t=>{
  const f=setup(t,{tt:true});
  let snap={requested:false,active:false,busy:false,pending:false};
  const args={frontendBoosts:f.frontendBoosts,editorPerf:f.editorPerf,libraryBoost:f.libraryBoost,fakeStream:f.fakeStream};
  const baseline=createTurboSuite(args).getEnabledBoostSummary();
  const suite=createTurboSuite({...args,sideStoryState:()=>snap});
  assert.equal(suite.getEnabledBoostSummary().total,baseline.total+1);
  assert.equal(suite.getEnabledBoostSummary().onCount,baseline.onCount);
  snap={...snap,requested:true,busy:true};
  assert.equal(suite.getEnabledBoostSummary().onCount,baseline.onCount,"not yet verified must not count");
  snap={...snap,active:true,busy:false};
  const enabled=suite.getEnabledBoostSummary();
  assert.equal(enabled.onCount,baseline.onCount+1);
  assert.equal(enabled.total,baseline.total+1);
  assert.ok(enabled.enabledNames.includes("番外与小剧场按需渲染"));
  snap={...snap,requested:false,active:false};
  assert.equal(suite.getEnabledBoostSummary().onCount,baseline.onCount);
});
