import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createThemeEffects, reduceThemeEffect} from "../modules/theme-effects.js";

function decl(init) {
  const values = new Map(Object.entries(init).map(([k,v]) => [k, Array.isArray(v) ? v : [v,""]]));
  let writes = 0;
  return {getPropertyValue:p=>values.get(p)?.[0]||"", getPropertyPriority:p=>values.get(p)?.[1]||"",
    setProperty(p,v,priority){writes++;values.set(p,[v,priority||""]);}, get writes(){return writes;}};
}
function fixture({saved = false} = {}) {
  const observers = [];
  class Observer {
    constructor(fn) {this.fn=fn;observers.push(this);}
    observe(target,config){this.target=target;this.config=config;}
    disconnect(){this.disconnected=true;}
  }
  const make = (tagName,id,style,selector=".mes") => ({
    tagName,id,textContent:"initial",isConnected:true,hasAttribute:()=>false,
    sheet:{cssRules:[{selectorText:selector,style}]},
    addEventListener(){},removeEventListener(){},remove(){this.parentNode?.removeChild(this);}
  });
  const host = decl({"box-shadow":["0 2px 20px #000","important"],"text-shadow":"0 0 calc(var(--shadowWidth) * 1px) red",
    "backdrop-filter":"blur(10px)","animation-name":"pulse","transition-property":"opacity, transform"});
  const custom = decl({"filter":"brightness(.8) blur(10px)","animation":"var(--motion)",
    "text-shadow":"0 0 18px black, 0 1px 2px #fff"});
  const card = decl({"filter":"blur(10px)","animation-name":"pulse"});
  const native=make("LINK","",host);native.href="https://example.test/style.css?v=3";native.relList={contains:v=>v==="stylesheet"};
  const theme=make("STYLE","custom-style",custom);
  const unrelated=make("STYLE","card-style",card);
  const head={children:[],appendChild(n){this.children.push(n);n.parentNode=this;n.isConnected=true;},
    removeChild(n){this.children=this.children.filter(x=>x!==n);n.parentNode=null;n.isConnected=false;}};
  for(const n of [native,theme,unrelated])head.appendChild(n);
  const doc={head,baseURI:"https://example.test/",documentElement:{style:decl({})},body:{style:decl({})},
    getElementById:id=>head.children.find(n=>n.id===id),
    createElement:tag=>make(tag.toUpperCase(),"",decl({})),
    querySelectorAll(){throw Error("DOM scan forbidden");}};
  const prefs=new Map([["reduceUiThemeEffects",saved]]);
  const controller=createThemeEffects({win:{document:doc,MutationObserver:Observer,getComputedStyle(){throw Error("style flush forbidden");}},
    settingsStore:{get:(k,d)=>prefs.get(k)??d,set:(k,v)=>prefs.set(k,v)}});
  return {controller,prefs,head,host,custom,card,theme,native,observers,make};
}
test("heavy effects only, including text shadows, mixed filters and native live shadow slider",()=>{
  assert.equal(reduceThemeEffect("box-shadow","0 1px 2px rgba(0,0,0,.8)"),null);
  assert.equal(reduceThemeEffect("box-shadow","0 0 16px red, 0 1px 2px rgba(0,0,0,.8)"),"0 1px 2px rgba(0,0,0,.8)");
  assert.equal(reduceThemeEffect("text-shadow","0 0 14px red"),"none");
  assert.equal(reduceThemeEffect("text-shadow","0 0 calc(var(--shadowWidth) * 1px) red"),"0 0 min(calc(var(--shadowWidth) * 1px), 4px) red");
  assert.equal(reduceThemeEffect("filter","blur(1px) brightness(.8) drop-shadow(0 1px 2px red)"),null);
  assert.equal(reduceThemeEffect("filter","blur(9px) saturate(.8) drop-shadow(0 0 12px red)"),"saturate(.8)");
  assert.equal(reduceThemeEffect("-webkit-backdrop-filter","blur(var(--SmartThemeBlurStrength))"),"none");
});
test("default-off and no allocation, no mutation, no observer",()=>{
  const f=fixture(); f.controller.boot();
  assert.equal(f.controller.enabled(),false);
  assert.equal(f.head.children.length,3);
  assert.equal(f.observers.length,0);
  assert.equal(f.host.writes,0);assert.equal(f.custom.writes,0);
  f.controller.destroy();
});
test("native and actual ST custom-style only; preserve spinner fallback and priorities, restore on close",()=>{
  const f=fixture();f.controller.boot();f.controller.setEnabled(true);
  assert.equal(f.host.getPropertyValue("box-shadow"),"none");
  assert.equal(f.host.getPropertyPriority("box-shadow"),"important");
  assert.equal(f.host.getPropertyValue("backdrop-filter"),"none");
  assert.equal(f.host.getPropertyValue("animation-name"),"var(--ft-ui-theme-motion-off, pulse)");
  assert.equal(f.host.getPropertyValue("transition-property"),"var(--ft-ui-theme-motion-off, opacity, transform)");
  assert.equal(f.custom.getPropertyValue("animation"),"var(--ft-ui-theme-motion-off, var(--motion))");
  assert.equal(f.custom.getPropertyValue("filter"),"brightness(.8)");
  assert.equal(f.custom.getPropertyValue("text-shadow"),"0 1px 2px #fff");
  assert.equal(f.card.writes,0);
  const css=f.head.children.find(n=>n.id==="ft-ui-theme-effects").textContent;
  assert.match(css,/\.fa-spin,\.fa-spinner\{--ft-ui-theme-motion-off:initial!important\}/);
  assert.ok(f.observers.every(o=>o.target===f.head||o.target===f.theme));
  assert.equal(f.observers.find(o=>o.target===f.head).config.subtree,undefined);
  f.controller.setEnabled(false);
  assert.equal(f.host.getPropertyValue("animation-name"),"pulse");
  assert.equal(f.host.getPropertyValue("box-shadow"),"0 2px 20px #000");
  assert.equal(f.host.getPropertyPriority("box-shadow"),"important");
  assert.equal(f.custom.getPropertyValue("filter"),"brightness(.8) blur(10px)");
  assert.equal(f.head.children.length,3);
  assert.ok(f.observers.every(o=>o.disconnected));
  assert.equal(f.prefs.get("reduceUiThemeEffects"),false);
});
test("unrelated head mutations and arbitrary chat churn do not reprocess sheets; real source update reapplies",()=>{
  const f=fixture({saved:true}); f.controller.boot();
  const writes=f.host.writes+f.custom.writes;
  const h=f.observers.find(o=>o.target===f.head);
  const t=f.observers.find(o=>o.target===f.theme);
  for(let i=0;i<1800;i++){
    const n=f.make("STYLE","message-"+i,decl({"filter":"blur(16px)"}));
    n.parentNode=f.head;h.fn([{addedNodes:[n],removedNodes:[]}]);
  }
  t.fn([]);f.controller.boot();
  assert.equal(f.host.writes+f.custom.writes,writes);
  const newStyle=decl({"box-shadow":"0 0 30px black","animation-name":"spin"});
  f.theme.sheet={cssRules:[{selectorText:".fa-spin",style:newStyle}]};
  f.theme.textContent="changed theme";
  t.fn([]);
  assert.equal(newStyle.getPropertyValue("box-shadow"),"none");
  assert.equal(newStyle.getPropertyValue("animation-name"),"var(--ft-ui-theme-motion-off, spin)");
  f.controller.destroy();
  assert.equal(newStyle.getPropertyValue("box-shadow"),"0 0 30px black");
  assert.equal(newStyle.getPropertyValue("animation-name"),"spin");
});
test("switch is separately wired in both UIs and not in card guard or chat lifecycle",()=>{
  const index=readFileSync(new URL("../index.js",import.meta.url),"utf8");
  const suite=readFileSync(new URL("../modules/turbo-suite.js",import.meta.url),"utf8");
  const module=readFileSync(new URL("../modules/theme-effects.js",import.meta.url),"utf8");
  assert.match(index,/ft-d-theme-effects/);
  assert.match(suite,/lt-theme-effects-chk/);
  assert.match(index,/默认关闭。开启后去除 UI 主题毛玻璃/);
  assert.match(suite,/会改变 UI 主题视觉效果/);
  assert.doesNotMatch(module,/CHAT_CHANGED|requestAnimationFrame|setInterval|querySelectorAll\(/);
});
