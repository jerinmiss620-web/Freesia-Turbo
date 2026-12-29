import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createThirdPartyPanelEffects,isThirdPartyPanel} from "../modules/thirdparty-panel-effects.js";

function decl(init={}) {
  const values=new Map(Object.entries(init).map(([k,v])=>[k,Array.isArray(v)?v:[v,""]]));
  let writes=0;
  return {getPropertyValue:p=>values.get(p)?.[0]||"",getPropertyPriority:p=>values.get(p)?.[1]||"",
    setProperty(p,v,q){writes++;values.set(p,[v,q||""]);},get writes(){return writes;}};
}
function fixture(saved=false) {
  const observers=[],jobs=new Map(),prefs=new Map([["reduceThirdPartyPanelEffects",saved]]);let sequence=0;
  class Observer {
    constructor(fn){this.fn=fn;this.targets=new Map();observers.push(this);}
    observe(n,c){this.targets.set(n,c);}
    disconnect(){this.targets.clear();}
  }
  const doc={baseURI:"https://test.local/",getElementById:id=>id==="chat"?chat:null,querySelectorAll(){throw Error("DOM scan forbidden");}};
  function make(tag="div",id="",classes="",style=decl()) {
    const attrs=new Map();if(classes)attrs.set("class",classes);
    const el={nodeType:1,tagName:tag.toUpperCase(),id,style,children:[],parentNode:null,textContent:"",_live:false,
      get isConnected(){return this.parentNode?.isConnected??this._live;},
      getAttribute:k=>attrs.get(k)??null,hasAttribute:k=>attrs.has(k),setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k),
      appendChild(n){this.children.push(n);n.parentNode=this;return n;},
      removeChild(n){this.children=this.children.filter(x=>x!==n);n.parentNode=null;},
      remove(){this.parentNode?.removeChild(this);},
      contains(n){for(let p=n;p;p=p.parentNode)if(p===this)return true;return false;},
      closest(sel){for(let p=this;p&&p.nodeType===1;p=p.parentNode){for(const token of sel.split(",")){
        if(token.startsWith("#")&&p.id===token.slice(1))return p;
        if(token.startsWith(".")&&(p.getAttribute("class")||"").split(/\s+/).includes(token.slice(1)))return p;
        if(token.startsWith("[")&&p.hasAttribute(token.slice(1,-1)))return p;
      }}return null;},
      getRootNode(){let p=this;while(p.parentNode)p=p.parentNode;return p.host?p:doc;},
      addEventListener(){},removeEventListener(){}};
    return el;
  }
  function shadow(host){
    const sr={nodeType:11,host,children:[],adoptedStyleSheets:[],get isConnected(){return host.isConnected;},
      appendChild(n){this.children.push(n);n.parentNode=this;return n;},
      removeChild(n){this.children=this.children.filter(x=>x!==n);n.parentNode=null;}};
    host.shadowRoot=sr;return sr;
  }
  function css(id,rules){
    const node=make("style",id);node.sheet={cssRules:rules.map(([selectorText,style])=>({selectorText,style}))};
    node.textContent=rules.map(([s])=>s+"{...}").join("\n");return node;
  }
  doc.head=make("head");doc.body=make("body");doc.head._live=doc.body._live=true;
  doc.createElement=t=>make(t);
  const chat=make("div","chat");const shell=make("div","sheld");shell.appendChild(chat);doc.body.appendChild(shell);
  const controller=createThirdPartyPanelEffects({win:{document:doc,MutationObserver:Observer,setTimeout:fn=>{jobs.set(++sequence,fn);return sequence;},clearTimeout:id=>jobs.delete(id),getComputedStyle(){throw Error("computed style forbidden");}},settingsStore:{get:(k,d)=>prefs.get(k)??d,set:(k,v)=>prefs.set(k,v)}});
  const drain=()=>{let loops=0;while(jobs.size){assert.ok(++loops<10,"no idle loop");const batch=[...jobs.values()];jobs.clear();for(const cb of batch)cb();}};
  const emit=(target,addedNodes=[],removedNodes=[])=>{for(const o of observers){for(const [node,conf] of o.targets){if(node===target||conf.subtree&&node.contains?.(target)){o.fn([{target,addedNodes,removedNodes}]);break;}}}};
  return {doc,chat,shell,make,shadow,css,controller,observers,jobs,prefs,drain,emit};
}
test("default-off: no gate, timers, observers or style writes",()=>{
  const f=fixture();const panel=f.make("div","my-plugin-panel","",decl({"box-shadow":"0 0 20px red"}));f.doc.body.appendChild(panel);
  f.controller.boot();assert.equal(f.controller.enabled(),false);
  assert.equal(f.observers.length,0);assert.equal(f.jobs.size,0);assert.equal(panel.style.writes,0);assert.equal(f.doc.head.children.length,0);
  f.controller.destroy();
});
test("scoped heavy effects, same stylesheet shared with other UI, native and chat untouched, restore",()=>{
  const f=fixture();const panel=f.make("div","helper-panel",null,decl({"backdrop-filter":["blur(14px)","important"]}));f.doc.body.appendChild(panel);
  const child=panel.appendChild(f.make("div","","helper-content",decl({"text-shadow":"0 0 16px #000"})));
  const native=f.make("div","left-nav-panel","",decl({"filter":"blur(10px)"}));f.doc.body.appendChild(native);
  const card=f.make("div","kz-status-panel","",decl({"box-shadow":"0 0 20px red"}));f.doc.body.appendChild(card);
  const popup=f.make("dialog","generated-popup","popup",decl({"filter":"blur(10px)"}));f.doc.body.appendChild(popup);
  const message=f.chat.appendChild(f.make("div","fake-panel","mes_text",decl({"filter":"blur(10px)"})));
  const rootStyle=decl({"box-shadow":["0 0 20px #000","important"],"animation-name":"pulse","animation-duration":"2s","animation-iteration-count":"infinite","animation-delay":"1s","transition-property":"opacity","transition-duration":"300ms"});
  const mixed=decl({"filter":"brightness(.8) blur(12px)","text-shadow":"0 1px 2px #000","box-shadow":"0 1px 2px #000"});
  const forbidden=decl({"box-shadow":"0 0 20px red"});
  const theme=decl({"box-shadow":"0 0 20px red"});
  f.doc.head.appendChild(f.css("helper-styles",[["#helper-panel",rootStyle],[".shared-helper-content",mixed],["#chat .mes_text",forbidden],["*",forbidden]]));
  f.doc.head.appendChild(f.css("custom-style",[["#helper-panel",theme]]));
  f.controller.boot();f.controller.setEnabled(true);f.drain();
  assert.equal(f.controller.snapshot().panels,1);
  assert.equal(panel.hasAttribute("data-ft-thirdparty-panel"),true);
  assert.equal(rootStyle.getPropertyValue("box-shadow"),"var(--ft-panel-cut, none) var(--ft-panel-keep, 0 0 20px #000)");
  assert.equal(rootStyle.getPropertyPriority("box-shadow"),"important");
  assert.equal(rootStyle.getPropertyValue("animation-name"),"pulse");
  assert.equal(rootStyle.getPropertyValue("transition-property"),"opacity");
  assert.equal(rootStyle.getPropertyValue("animation-duration"),"var(--ft-panel-motion-time, 2s)");
  assert.equal(rootStyle.getPropertyValue("animation-delay"),"var(--ft-panel-motion-delay, 1s)");
  assert.equal(rootStyle.getPropertyValue("animation-iteration-count"),"var(--ft-panel-motion-loops, infinite)");
  assert.equal(rootStyle.getPropertyValue("transition-duration"),"var(--ft-panel-motion-time, 300ms)");
  assert.equal(mixed.getPropertyValue("filter"),"var(--ft-panel-cut, brightness(.8)) var(--ft-panel-keep, brightness(.8) blur(12px))");
  assert.equal(mixed.getPropertyValue("text-shadow"),"0 1px 2px #000");
  assert.equal(mixed.getPropertyValue("box-shadow"),"0 1px 2px #000");
  assert.match(child.style.getPropertyValue("text-shadow"),/var\(--ft-panel-cut, none\)/);
  for(const item of [native.style,card.style,popup.style,message.style,forbidden,theme])assert.equal(item.writes,0);
  const gate=f.doc.head.children.find(x=>x.id==="ft-thirdparty-panel-effects").textContent;
  assert.match(gate,/:root\{--ft-panel-cut: ;--ft-panel-keep:initial;--ft-panel-motion-time:initial/);
  assert.match(gate,/\[data-ft-thirdparty-panel\]\{--ft-panel-cut:initial!important;--ft-panel-keep: !important;--ft-panel-motion-time:1ms!important;--ft-panel-motion-delay:0ms!important;--ft-panel-motion-loops:1!important\}/);
  assert.match(gate,/\.fa-spin,\.fa-spinner\{--ft-panel-motion-time:initial!important;--ft-panel-motion-delay:initial!important;--ft-panel-motion-loops:initial!important\}/);
  assert.ok(f.observers.every(o=>!o.targets.has(f.chat)&&!o.targets.has(f.shell)));
  f.controller.setEnabled(false);
  assert.equal(rootStyle.getPropertyValue("box-shadow"),"0 0 20px #000");
  assert.equal(rootStyle.getPropertyPriority("box-shadow"),"important");
  assert.equal(panel.style.getPropertyValue("backdrop-filter"),"blur(14px)");
  assert.equal(child.style.getPropertyValue("text-shadow"),"0 0 16px #000");
  assert.equal(panel.hasAttribute("data-ft-thirdparty-panel"),false);
  assert.ok(f.observers.every(o=>o.targets.size===0));
  assert.equal(f.prefs.get("reduceThirdPartyPanelEffects"),false);
});
test("dynamic script panel + style insertion, no reprocessing on 1800 unobserved chat changes, removal releases inline declarations",()=>{
  const f=fixture(true);f.controller.boot();f.drain();
  const style=decl({"box-shadow":"0 0 30px #000"});
  const source=f.css("dynamic-style",[["#script-window",style]]);f.doc.head.appendChild(source);f.emit(f.doc.head,[source]);
  const panel=f.make("div","script-window","",decl({"filter":"blur(8px)"}));f.doc.body.appendChild(panel);f.emit(f.doc.body,[panel]);f.drain();
  assert.match(style.getPropertyValue("box-shadow"),/var\(--ft-panel-cut, none\)/);
  const written=style.writes;
  for(let i=0;i<1800;i++){const n=f.make("div","message-"+i,"mes_text");f.chat.appendChild(n);f.emit(f.chat,[n]);}
  assert.equal(f.jobs.size,0);assert.equal(style.writes,written);
  const child=f.make("div","","child",decl({"backdrop-filter":"blur(8px)"}));panel.appendChild(child);f.emit(panel,[child]);f.drain();
  assert.match(child.style.getPropertyValue("backdrop-filter"),/var\(--ft-panel-cut, none\)/);
  child.remove();f.emit(panel,[],[child]);f.drain();assert.equal(child.style.getPropertyValue("backdrop-filter"),"blur(8px)");
  panel.remove();f.emit(f.doc.body,[],[panel]);f.drain();
  assert.equal(f.controller.snapshot().panels,0);assert.equal(panel.style.getPropertyValue("filter"),"blur(8px)");
  assert.ok(f.observers.every(o=>!o.targets.has(panel)));
  f.controller.destroy();assert.equal(style.getPropertyValue("box-shadow"),"0 0 30px #000");
});
test("open shadow root and adopted styles, generic inner panel inside identified wrapper",()=>{
  const f=fixture(true);const host=f.make("div","messenger-extension");f.doc.body.appendChild(host);
  const sr=f.shadow(host);
  const raw=decl({"filter":"drop-shadow(0 0 18px #000)","animation-name":"spin"});
  const style=f.css("messenger-style",[[".panel",raw]]);
  sr.appendChild(style);
  const panel=sr.appendChild(f.make("div","","panel",decl({"box-shadow":"0 0 30px red"})));
  const adopted=decl({"text-shadow":"0 0 12px red"});
  sr.adoptedStyleSheets.push({cssRules:[{selectorText:".panel .text",style:adopted}]});
  f.controller.boot();f.drain();
  assert.equal(panel.hasAttribute("data-ft-thirdparty-panel"),true);
  assert.ok(sr.children.some(n=>n.id==="ft-thirdparty-panel-effects"));
  assert.match(raw.getPropertyValue("filter"),/var\(--ft-panel-cut, none\)/);
  assert.match(adopted.getPropertyValue("text-shadow"),/var\(--ft-panel-cut, none\)/);
  host.remove();f.emit(f.doc.body,[],[host]);f.drain();
  assert.equal(f.controller.snapshot().panels,0);
  assert.equal(raw.getPropertyValue("filter"),"drop-shadow(0 0 18px #000)");
  assert.equal(adopted.getPropertyValue("text-shadow"),"0 0 12px red");
  assert.ok(f.observers.every(o=>!o.targets.has(host)&&!o.targets.has(sr)));
  f.controller.destroy();
});
test("stylesheet text refresh and only unambiguous declared variables",()=>{
  const f=fixture(true);const panel=f.make("div","helper-dialog");f.doc.body.appendChild(panel);
  const variables=decl({"--heavy-shadow":"0 0 30px red"});const style=decl({"box-shadow":"var(--heavy-shadow)"});
  const source=f.css("helper-style",[["#helper-dialog",style],[":root",variables]]);f.doc.head.appendChild(source);
  f.controller.boot();f.drain();assert.match(style.getPropertyValue("box-shadow"),/var\(--ft-panel-cut, none\)/);
  const next=decl({"text-shadow":"0 0 14px red"});
  source.sheet={cssRules:[{selectorText:"#helper-dialog",style:next}]};source.textContent="#helper-dialog{text-shadow:0 0 14px red}";
  f.emit(source);f.drain();assert.equal(style.getPropertyValue("box-shadow"),"var(--heavy-shadow)");assert.match(next.getPropertyValue("text-shadow"),/var\(--ft-panel-cut, none\)/);
  f.controller.destroy();assert.equal(next.getPropertyValue("text-shadow"),"0 0 14px red");
});
test("both UI switches and intentional lack of chat lifecycle, computed style and global wildcard",()=>{
  const mod=readFileSync(new URL("../modules/thirdparty-panel-effects.js",import.meta.url),"utf8");
  const index=readFileSync(new URL("../index.js",import.meta.url),"utf8");
  const suite=readFileSync(new URL("../modules/turbo-suite.js",import.meta.url),"utf8");
  assert.match(index,/ft-d-panel-effects/);assert.match(suite,/lt-panel-effects-chk/);
  assert.match(index,/与 UI 主题和角色卡降级独立/);assert.match(suite,/会改变第三方面板外观/);
  assert.doesNotMatch(mod,/CHAT_CHANGED|querySelectorAll\(|getComputedStyle\(|setInterval\(|requestAnimationFrame\(/);
});
