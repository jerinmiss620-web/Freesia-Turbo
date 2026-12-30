// Thin integration only. Original visual/behavior/config lives in orb-dock-original.js.
import {mountOriginalOrbDock} from "./orb-dock-original.js";
const text=(node,value)=>{if(node&&node.textContent!==String(value))node.textContent=String(value);};
export function createOrbDock({win=window,settingsStore,onChange=()=>{}}={}){
  const pref=settingsStore||{get:(_k,d)=>d,set:()=>{}};
  let engine=null,disposed=false,touched=false,wanted=false;
  const snapshot=()=>engine?.snapshot()||{enabled:false,registered:0,parked:0,picking:false,open:false};
  const notify=()=>{try{onChange(snapshot());}catch{}};
  function start(){
    if(engine||disposed||!win.document.body)return Boolean(engine);
    try{
      engine=mountOriginalOrbDock({win,legacyItems:pref.get("orbDockItems",[])||[],legacyPosition:pref.get("orbDockPosition",{}),
        onChange:notify,onDestroyed:()=>{engine=null;notify();}});
      notify();return true;
    }catch(error){console.error("[Freesia Turbo] 悬浮寮启动失败",error);notify();return false;}
  }
  function setEnabled(value){
    if(disposed)return false;
    wanted=Boolean(value);touched=true;pref.set("orbDockEnabled",wanted);
    if(wanted){if(!start()){wanted=false;pref.set("orbDockEnabled",false);}}
    else {const old=engine;engine=null;old?.destroy();notify();}
    return Boolean(engine);
  }
  function boot(){
    if(disposed)return;
    if(!touched)wanted=pref.get("orbDockEnabled",false)===true;
    if(wanted&&!engine&&!win.__ST_FLAT_DOCK_DESTROY__)start();else notify();
  }
  function destroy(){if(disposed)return;disposed=true;const old=engine;engine=null;old?.destroy();notify();}
  return {boot,setEnabled,snapshot,open:()=>{if(!engine)return false;engine.open();return true;},close:()=>engine?.close(),capture:target=>engine?.capture(target)||false,reconcile:()=>engine?.reconcile(),performance:()=>engine?.performance(),destroy};
}
export function orbDockCardMarkup(state={}){
  return '<div class="lt-box lt-boost-box lt-orbdock-card"><div class="lt-row"><label class="lt-switch-label"><input type="checkbox" class="lt-orbdock-chk" '+(state.enabled?"checked":"")+'><span>悬浮寮 · 悬浮球收纳与渲染减负</span></label><span class="lt-badge-pill lt-orbdock-badge"></span></div><div class="lt-sub-status">按需将常用悬浮球收纳到贴边栏，点击图标即可使用。收纳时真正隐藏原球体（display:none），减少其毛玻璃、持续动画、重阴影等绘制与 GPU 合成负担，尤其适合长期同时开启多个带特效的悬浮球。原脚本功能照常运行，不强停后台定时器；实际减负取决于原球体的特效。点「悬浮球管理」里的齿轮，可调横竖排列、外观、大小和触发方式，也可开启书摘与晋江段评的选字工具栏收纳。</div><div class="lt-row"><button class="lt-btn lt-orbdock-open" type="button" '+(state.enabled?"":"disabled")+'>悬浮球管理</button><span class="lt-sub-status lt-orbdock-status"></span></div></div>';
}
export function syncOrbDockCard(root,s={}){
  const chk=root?.querySelector(".lt-orbdock-chk");if(!chk)return;
  if(chk.checked!==Boolean(s.enabled))chk.checked=Boolean(s.enabled);
  const b=root.querySelector(".lt-orbdock-open");if(b.disabled===Boolean(s.enabled))b.disabled=!s.enabled;
  const badge=root.querySelector(".lt-orbdock-badge");text(badge,s.enabled?"已开启":"未开启");
  text(root.querySelector(".lt-orbdock-status"),s.enabled?"已收纳 "+(s.parked||0)+" 个"+(s.pending?" · 待匹配 "+s.pending+" 个":""):"开启后按需点选");
}
export function bindOrbDockCard(root,{snapshot,setEnabled,open}={}){
  const chk=root?.querySelector(".lt-orbdock-chk");if(!chk)return;
  chk.addEventListener("change",()=>{setEnabled?.(chk.checked);syncOrbDockCard(root,snapshot?.());});
  root.querySelector(".lt-orbdock-open")?.addEventListener("click",()=>open?.());
  syncOrbDockCard(root,snapshot?.());
}
