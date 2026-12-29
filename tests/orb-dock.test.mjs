import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createOrbDock,orbDockCardMarkup} from "../modules/orb-dock.js";

test("display organization card is explicitly off by default",()=>{
  const off=orbDockCardMarkup(),on=orbDockCardMarkup({enabled:true});
  assert.match(off,/lt-orbdock-open" type="button" disabled/);
  assert.match(off,/悬浮寮 · 悬浮球收纳/);
  assert.match(off,/按需将常用悬浮球收纳到贴边栏/);
  assert.match(off,/display:none/);
  assert.match(off,/GPU 合成负担/);
  assert.match(off,/不强停后台定时器/);
  assert.doesNotMatch(off,/闲置悬浮球/);
  assert.doesNotMatch(off,/lt-orbdock-chk" checked/);
  assert.match(on,/lt-orbdock-chk" checked/);
  assert.doesNotMatch(on,/lt-orbdock-open" type="button" disabled/);
});
test("disabled integration allocates no original dock DOM or observers",()=>{
  const win={};const prefs=new Map();const dock=createOrbDock({win,settingsStore:{get:(k,d)=>prefs.get(k)??d,set:(k,v)=>prefs.set(k,v)}});
  dock.boot();assert.equal(dock.snapshot().enabled,false);assert.equal(dock.open(),false);dock.destroy();
});
test("integration retains standalone original appearance, proxy modes and desk-pet implementation",()=>{
  const original=readFileSync(new URL("../modules/orb-dock-original.js",import.meta.url),"utf8");
  for(const token of ["st_flat_dock_config_v1","fd-handle-bar","fd-skin-box","data-item-mode","data-trigger","data-field=\"size\"","triggerProxyClick","dispatchTapSequence","dispatchTouchTap","gf-root-container","gfMenu.classList.add('show')","dismissClosedItem","capturePseudoOrShape","autoCapture: false","MIN_BALL_SIZE = 24","MAX_BALL_SIZE = 40","config.manualShadowSelectors"])assert.ok(original.includes(token),token);
});
