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
