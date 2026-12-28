import {captureOrbSkin,normalizeSkin,renderOrbSkin,syncDockTheme} from "./orb-dock-visual.js";
// 悬浮寮 · opt-in display organization. Explicit targets only; never crawl chat.
const ROOT="ft-orb-dock", MARK="data-ft-orb-parked", STYLE="ft-orb-dock-hide";
const MAX_ITEMS=60;
const PROTECTED=[
  "#chat","#send_form","#form_sheld","#top-bar","#top-settings-holder","#nav-toggle",
  "#options","#extensionsMenu","#extensionsMenuButton","#toast-container",".toast",".popup",
  "dialog","[role=dialog]","[role=menu]","[role=tooltip]",".drawer-content",".drawer-toggle",
  "#left-nav-panel","#right-nav-panel","#bg1","#bg_custom","#qr--bar","#qr--modal",
  "#scroll_to_bottom","#avatar_zoom_popup","#character_popup","#WorldInfo",
  "#extensions_settings","#extensions_settings2","#tle-chat-tools-panel","#tle-chat-tools-toggle",
  "#freesia-turbo-01-panel","#freesia-turbo-01-min-pill","#ft-sidestory-reader","#st-flat-dock-root",
  "#"+ROOT
].join(",");
const BLOCKED_TAGS=new Set(["HTML","BODY","HEAD","SCRIPT","STYLE","LINK","META","IFRAME","INPUT","TEXTAREA","SELECT","OPTION","VIDEO","AUDIO","SVG","PATH"]);
const STATIC_CLASS=/^[a-zA-Z_][\w-]*$/;
const TRANSIENT=/^(?:active|open|show|hide|hidden|hover|dragging|done|ready|loading|unread|is-.+|has-.+)$/i;
const text=(node,value)=>{if(node&&node.textContent!==String(value))node.textContent=String(value);};
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const plainKey=ref=>ref?.kind==="id"?"id:"+ref.id:ref?.kind==="child"?"child:"+ref.parentId+":"+ref.tag+":"+ref.classes.join("."):"";
const keyOf=ref=>(ref?.shadowHosts?.length?"shadow:"+JSON.stringify(ref.shadowHosts)+":":"")+plainKey(ref);
const safeName=(value,fallback="悬浮球")=>String(value||fallback).trim().replace(/\s+/g," ").slice(0,80)||fallback;
const parentOf=el=>el?.parentElement||el?.getRootNode?.()?.host||null;
const openScope=(el,doc)=>{let scope=el?.getRootNode?.();while(scope&&scope!==doc){if(!scope.host||scope.host.shadowRoot!==scope)return false;scope=scope.host.getRootNode();}return scope===doc;};
const isProtected=el=>{if(!el||BLOCKED_TAGS.has(String(el.tagName).toUpperCase()))return true;for(let n=el;n;n=n.getRootNode?.()?.host){if(n.closest?.(PROTECTED))return true;}return false;};
const CRITICAL="#chat,#top-bar,#send_form,#form_sheld,#extensions_settings,#extensions_settings2,#"+ROOT;
function looksLikePopup(el){
  const meta=(el.id+" "+el.getAttribute("class")).toLowerCase();
  return /(?:^|[-_\s])(panel|menu|modal|dialog|popup|popover|drawer|tooltip|sheet|dropdown)(?:$|[-_\s])/.test(meta)&&!/(?:orb|ball|fab|launch|trigger|toggle|float|button)/.test(meta);
}
function rectIsOrb(rect,win){return rect&&rect.width>=16&&rect.height>=16&&rect.width<=Math.min(360,win.innerWidth*.9)&&rect.height<=Math.min(320,win.innerHeight*.65);}
function smallSafe(el,win){
  return !isProtected(el)&&!looksLikePopup(el)&&rectIsOrb(el.getBoundingClientRect(),win)&&!el.querySelector?.(CRITICAL);
}
// Walk only the user-picked target's ancestors. A fixed mouse-through shell
// can have an interactive child; never hide its whole panel/sibling menus.
export function pickOrb(target,win){
  const doc=win.document;
  while(target&&target.namespaceURI==="http://www.w3.org/2000/svg")target=target.parentElement;
  if(!target||target.ownerDocument!==doc||!openScope(target,doc)||isProtected(target))return null;
  let interactive=null,semantic=null;
  for(let el=target,i=0;el&&i<16&&el!==doc.body&&el!==doc.documentElement;el=parentOf(el),i++){
    if(isProtected(el))return null;
    const cs=win.getComputedStyle(el),action=el.matches("button,[role=button],a");
    if(cs.pointerEvents!=="none"&&smallSafe(el,win)){
      if(!semantic&&action)semantic=el;
      if(!interactive&&(action||/^(pointer|grab|grabbing)$/.test(cs.cursor)||/(?:orb|ball|fab|launch|trigger)/i.test(el.id+" "+el.getAttribute("class"))))interactive=el;
    }
    if(cs.position==="fixed"||cs.position==="absolute"&&([doc.body,doc.documentElement,doc.getElementById("sheld")].includes(el.parentNode)||el.parentNode?.host)&&(Number(cs.zIndex)>=10||el.parentNode?.host)){
      // A fixed button is the orb, never its inherited-cursor <i>/<span>.
      // For a fixed shell with a separate menu/window, retain that sibling.
      if(cs.pointerEvents!=="none"&&smallSafe(el,win)){
        if(!action&&semantic&&semantic!==el&&Array.from(el.children).some(ch=>!ch.contains(semantic)&&looksLikePopup(ch)))return semantic;
        return el;
      }
      return semantic||interactive;
    }
  }
  return null;
}
function normalizeRef(raw){
  if(!raw||typeof raw!=="object")return null;
  const hosts=raw.shadowHosts;
  if(hosts!==undefined&&(!Array.isArray(hosts)||!hosts.length||hosts.length>5||hosts.some(h=>typeof h!=="string"||!h||h.length>180)))return null;
  const scope=hosts?{shadowHosts:[...hosts]}:{};
  if(raw.kind==="id"&&typeof raw.id==="string"&&raw.id.length>0&&raw.id.length<=180&&/^[A-Z][A-Z0-9-]*$/.test(raw.tag||""))return {kind:"id",id:raw.id,tag:raw.tag,parentId:typeof raw.parentId==="string"?raw.parentId.slice(0,180):"",...scope};
  if(raw.kind==="child"&&typeof raw.parentId==="string"&&raw.parentId.length>0&&raw.parentId.length<=180&&/^[A-Z][A-Z0-9-]*$/.test(raw.tag||"")&&Array.isArray(raw.classes)&&raw.classes.length>0&&raw.classes.length<=3&&raw.classes.every(c=>typeof c==="string"&&STATIC_CLASS.test(c)))return {kind:"child",parentId:raw.parentId,tag:raw.tag,classes:[...raw.classes],...scope};
  return null;
}
function directMatches(parent,ref){return Array.from(parent?.children||[]).filter(e=>e.tagName===ref.tag&&ref.classes.every(c=>e.classList.contains(c)));}
function findScope(ref,doc,watch){
  let scope=doc;
  for(const id of ref?.shadowHosts||[]){
    const host=scope.getElementById(id);if(!host)return null;
    if(host.parentNode)watch?.add(host.parentNode);
    scope=host.shadowRoot;if(!scope)return null;
    watch?.add(scope);
  }
  return scope;
}
function savedParent(ref,scope,doc){return ref.parentId==="$body"?doc.body:ref.parentId==="$root"?scope:ref.parentId?scope.getElementById(ref.parentId):null;}
export function resolveOrb(ref,doc){
  if(!ref)return null;
  const scope=findScope(ref,doc);if(!scope)return null;
  const parent=savedParent(ref,scope,doc);
  if(ref.kind==="id"){
    const el=scope.getElementById(ref.id);
    if(!el||el.tagName!==ref.tag||(ref.parentId&&(!parent||el.parentNode!==parent)))return null;
    return isProtected(el)||looksLikePopup(el)?null:el;
  }
  if(!parent||parent.closest?.(PROTECTED))return null;
  const matches=directMatches(parent,ref);
  const el=matches.length===1?matches[0]:null;
  return el&&!isProtected(el)&&!looksLikePopup(el)?el:null;
}
export function orbIdentity(el,win){
  const doc=win.document,scope=el.getRootNode(),parent=el.parentNode,parentId=parent===doc.body?"$body":parent===scope?"$root":parent?.id||"";
  const hosts=[];
  const unique=(root,id,node)=>{const escaped=win.CSS?.escape?.(id);return root.getElementById(id)===node&&(!escaped||root.querySelectorAll("#"+escaped).length===1);};
  for(let r=scope;r!==doc;){const host=r.host;if(!host?.id||host.id.length>180||host.shadowRoot!==r)return null;r=host.getRootNode();if(!unique(r,host.id,host))return null;hosts.unshift(host.id);}
  const shadowHosts=hosts.length?{shadowHosts:hosts}:{};
  if(el.id&&el.id.length<=180&&unique(scope,el.id,el))return {kind:"id",id:el.id,tag:el.tagName,parentId,...shadowHosts};
  if(parentId){
    const classes=Array.from(el.classList).filter(c=>STATIC_CLASS.test(c)&&!TRANSIENT.test(c)).slice(0,3);
    const ref=normalizeRef({kind:"child",parentId,tag:el.tagName,classes,...shadowHosts});
    if(ref&&resolveOrb(ref,doc)===el)return ref;
  }
  return null;
}
export function normalizeOrbItems(raw){
  const items=[],seen=new Set();
  for(const e of Array.isArray(raw)?raw:[]){
    const ref=normalizeRef(e?.ref),key=keyOf(ref);
    if(!ref||!key||seen.has(key))continue;
    seen.add(key);const skin=normalizeSkin(e.skin);items.push({id:key,ref,name:safeName(e.name,ref.id||ref.classes?.join(".")||"悬浮球"),...(skin?{skin}:{})});
    if(items.length>=MAX_ITEMS)break;
  }
  return items;
}
function explicitBadge(el){
  if(!el)return "";
  const raw=el.getAttribute("data-fm-unread")||el.getAttribute("data-dock-badge")||el.getAttribute("data-unread-count")||el.getAttribute("data-unread");
  if(raw&&raw!=="false"&&raw!=="0"){const n=Number(raw);return Number.isInteger(n)&&n>0?String(Math.min(99,n))+(n>99?"+":""):"•";}
  const status=el.getAttribute("data-dock-status");
  return status==="done"||status==="ready"?"✓":status==="busy"||status==="loading"?"•":"";
}
function labelFor(el){return safeName(el.getAttribute("aria-label")||el.getAttribute("title")||el.getAttribute("data-tooltip")||el.id||Array.from(el.classList||[]).find(c=>!TRANSIENT.test(c)),"悬浮球");}
const ATTRS=["style","hidden",MARK,"data-fm-unread","data-unread","data-unread-count","data-dock-badge","data-dock-status"];
export function createOrbDock({win=window,settingsStore,context=()=>null,onChange=()=>{}}={}){
  const doc=win.document,pref=settingsStore||{get:(_k,d)=>d,set:()=>{}};
  let items=[],enabled=false,disposed=false,loaded=false,touched=false,serial=0,root=null,handle=null,panel=null,picker=null,managing=false;
  let observer=null,scanTimer=null,tailTimer=null,picking=false,tail=false,drag=null,source=null,readyEvent=null,readyOff=null;
  let side="right",top=.42,message="",lastSignature="",suppressClick=false;
  const sheets=new Map();
  const setPref=()=>pref.set("orbDockItems",items.filter(e=>e.ref).map(({ref,name,skin})=>({ref,name,...(skin?{skin:normalizeSkin(skin)}:{})})));
  const el=(tag,cls,txt)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n;};
  function button(label,icon,fn,cls=""){
    const b=el("button","ft-od-btn "+cls);b.type="button";b.title=label;b.setAttribute("aria-label",label);
    if(icon){const i=el("i","fa-solid fa-"+icon);i.setAttribute("aria-hidden","true");b.append(i);}else b.textContent=label;
    b.addEventListener("click",fn);return b;
  }
  function load(force=false){
    if(loaded&&!force)return;
    items=normalizeOrbItems(pref.get("orbDockItems",[])).map(e=>({...e,el:null,taken:false,forced:false,suspended:false}));
    const pos=pref.get("orbDockPosition",{});
    side=pos?.side==="left"?"left":"right";top=clamp(Number.isFinite(pos?.top)?pos.top:.42,.07,.9);
    loaded=true;
  }
  function snapshot(){
    const registered=items.length,parked=enabled?items.filter(e=>e.el?.isConnected&&!e.taken&&!e.suspended&&e.el.getAttribute(MARK)==="1").length:0;
    const pending=enabled?items.filter(e=>!e.el?.isConnected).length:0,taken=enabled?items.filter(e=>e.el?.isConnected&&e.taken).length:0,suspended=enabled?items.filter(e=>e.suspended).length:0;
    return {enabled,registered,parked,pending,taken,suspended,picking,observer:!!observer,open:!!panel};
  }
  function notify(render=true){
    const state=snapshot(),unread=enabled?items.filter(e=>e.el?.isConnected&&!e.taken&&!e.suspended&&explicitBadge(e.el)).length:0;
    if(handle){const count=handle.querySelector(".ft-od-count"),dot=handle.querySelector(".ft-od-dot");text(count,state.parked);if(dot&&dot.hidden!==!unread)dot.hidden=!unread;const label="悬浮寮 · 已收纳 "+state.parked+" 个"+(unread?" · "+unread+" 个有提醒":"");if(handle.title!==label)handle.title=label;if(handle.getAttribute("aria-label")!==label)handle.setAttribute("aria-label",label);}
    if(picker)text(picker.querySelector(".ft-od-pick-status"),"连续点选悬浮球 · 已收纳 "+state.parked+" 个"+(message?" · "+message:""));
    if(render&&panel)renderPanel();
    const sig=JSON.stringify(state);
    if(sig!==lastSignature){lastSignature=sig;try{onChange(state);}catch{}}
  }
  function inject(scope=doc){
    if(sheets.has(scope))return;
    const st=el("style");st.id=STYLE;
    // Scoped to explicitly selected roots. Display:none removes paint for the
    // entire subtree; no global descendant CSS, no modification of theme cards.
    st.textContent=(scope===doc?'html body ':'')+'['+MARK+'="1"]{display:none!important;visibility:hidden!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;box-shadow:none!important;filter:none!important;animation:none!important;transition:none!important;will-change:auto!important;pointer-events:none!important}';
    (scope===doc?(doc.head||doc.documentElement):scope).append(st);sheets.set(scope,st);
  }
  function restore(item){
    item.expansion?.disconnect();item.expansion=null;
    const node=item.el;if(!node)return;
    if(node.getAttribute(MARK)==="1")node.removeAttribute(MARK);
    if(item.forced&&node.style.getPropertyValue("display")==="none"&&node.style.getPropertyPriority("display")==="important"){
      if(item.previousDisplay)node.style.setProperty("display",item.previousDisplay,item.previousPriority||"");else node.style.removeProperty("display");
    }
    item.forced=false;item.previousDisplay="";item.previousPriority="";
  }
  function forceInline(item){
    const node=item.el,d=node.style.getPropertyValue("display"),p=node.style.getPropertyPriority("display");
    if(d==="none"&&p==="important")return;
    item.previousDisplay=d;item.previousPriority=p;item.forced=true;
    node.style.setProperty("display","none","important");
  }
  function hide(item,check=true){
    if(!enabled||item.taken||item.suspended||!item.el?.isConnected)return;
    item.expansion?.disconnect();item.expansion=null;
    const node=item.el;inject(node.getRootNode());if(node.getAttribute(MARK)!=="1")node.setAttribute(MARK,"1");
    if(check&&win.getComputedStyle(node).display!=="none")forceInline(item);
  }
  function hideBatch(entries){
    // All marker writes first, then read computed display once per target.
    // Inline-important fallbacks are applied last: no write/read ping-pong
    // while many registered balls are restored during startup.
    const live=entries.filter(item=>enabled&&!item.taken&&!item.suspended&&item.el?.isConnected);
    for(const item of live)hide(item,false);
    const overrides=live.filter(item=>win.getComputedStyle(item.el).display!=="none");
    for(const item of overrides)forceInline(item);
  }
  function safeSaved(node,ref){
    if(!node||!node.isConnected||node.ownerDocument!==doc||isProtected(node)||looksLikePopup(node)||node.querySelector?.(CRITICAL))return false;
    const style=win.getComputedStyle(node);
    if(style.display==="none")return style.position==="fixed"||style.position==="absolute"||!!(ref.parentId&&parentOf(node)&&win.getComputedStyle(parentOf(node)).position==="fixed");
    return pickOrb(node,win)===node;
  }
  function rebuildObserver(){
    observer?.disconnect();observer=null;
    if(!enabled||!items.length||!win.MutationObserver)return;
    const roots=new Map(),parents=new Set();
    if(doc.body)parents.add(doc.body);
    for(const item of items){
      if(item.el?.isConnected){roots.set(item.el,item);if(item.el.parentNode)parents.add(item.el.parentNode);}
      const scope=findScope(item.ref,doc,parents),p=scope&&item.ref&&savedParent(item.ref,scope,doc);
      if(p&&!p.closest?.(PROTECTED))parents.add(p);
      if(item.el?.isConnected)for(let r=item.el.getRootNode();r?.host;r=r.host.getRootNode()){parents.add(r);if(r.host.parentNode)parents.add(r.host.parentNode);}
    }
    observer=new win.MutationObserver(records=>{
      if(!enabled||disposed)return;
      let changed=false,needsResolve=false;
      for(const m of records){
        if(m.type==="childList"){
          // No walk of added descendants. Only resolve saved exact identifiers
          // when a registered node is missing, or a registered node was removed.
          if(items.some(e=>!e.el?.isConnected&&e.ref||e.el&&!e.el.isConnected))needsResolve=true;
          continue;
        }
        const item=roots.get(m.target);
        if(!item||item.taken||item.suspended)continue;
        if(m.attributeName==="style"||m.attributeName===MARK){
          const node=item.el,d=node.style.getPropertyValue("display"),p=node.style.getPropertyPriority("display");
          const lost=node.getAttribute(MARK)!=="1",override=p==="important"&&d!=="none";
          // Do not fight a script that continuously rewrites important display.
          if(lost||override){
            const now=Date.now();item.rewrites=(item.rewrites||[]).filter(t=>now-t<2000);item.rewrites.push(now);
            if(item.rewrites.length>4){restore(item);item.suspended=true;message="有悬浮球持续抢占显示，已暂停收纳该球，避免额外负担。";changed=true;continue;}
            hide(item,false);if(override)forceInline(item);
          }else if(item.forced&&(d!=="none"||p!=="important")){item.forced=false;item.previousDisplay="";item.previousPriority="";}
        }else{const badge=explicitBadge(item.el);if(item.badge!==badge){item.badge=badge;changed=true;}}
      }
      if(needsResolve&&!scanTimer)scanTimer=win.setTimeout(()=>{scanTimer=null;reconcile();},150);
      if(changed)notify();
    });
    for(const [scope,st] of sheets)if(scope!==doc&&!scope.host?.isConnected){st.remove();sheets.delete(scope);}
    for(const parent of parents)observer.observe(parent,{childList:true});
    for(const [node] of roots)observer.observe(node,{attributes:true,attributeFilter:ATTRS,childList:parents.has(node)});
  }
  function reconcile({retry=false}={}){
    if(!enabled||disposed)return;
    let changed=false;const toHide=[];
    for(const item of items){
      if(item.el&&!item.el.isConnected){restore(item);item.el=null;item.taken=false;item.suspended=false;changed=true;}
      if(!item.el&&item.ref){
        const node=resolveOrb(item.ref,doc);
        if(node&&safeSaved(node,item.ref)&&!items.some(other=>other!==item&&other.el&&(other.el===node||other.el.contains(node)||node.contains(other.el)))){
          item.el=node;item.skin=captureOrbSkin(node,win)||item.skin;item.badge=explicitBadge(node);toHide.push(item);changed=true;
        }
      }
      if(retry&&item.suspended){item.suspended=false;item.rewrites=[];toHide.push(item);changed=true;}
    }
    hideBatch(toHide);
    // The observer's watched parent set may have changed, even for missing IDs.
    rebuildObserver();notify(changed||retry);
  }
  function capture(target){
    if(!enabled||disposed)return false;
    const node=pickOrb(target,win);
    if(!node||items.length>=MAX_ITEMS||items.some(e=>e.el&&(e.el===node||e.el.contains(node)||node.contains(e.el))))return false;
    const ref=orbIdentity(node,win),key=keyOf(ref);
    if(key&&items.some(e=>e.id===key))return false;
    const item={id:key||"session:"+(++serial),ref,name:labelFor(node),el:node,taken:false,forced:false,suspended:false,badge:explicitBadge(node),skin:captureOrbSkin(node,win)};
    items.push(item);hide(item);setPref();rebuildObserver();message=ref?"":"此球仅本页有效";notify();return true;
  }
  // Launch the real original trigger, not a clone and not a "take out"
  // operation. Restore only within the same task so handlers can measure
  // their original anchor; re-park before the browser paints.
  function activate(item){
    if(!enabled||!item.el?.isConnected)return;
    if(item.taken||item.suspended){item.taken=false;item.suspended=false;item.rewrites=[];}
    const node=item.el;
    close();restore(item);
    const rect=node.getBoundingClientRect();
    const target=node.matches("button,[role=button],a,input")?node:node.querySelector("button,[role=button],a")||node;
    const before=Array.from(node.children).filter(c=>c.nodeType===1&&c.getClientRects().length);
    const init={bubbles:true,cancelable:true,composed:true,view:win,button:0,detail:1,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2};
    // Reuse the standalone dock's Pointer/Mouse/Click proxy sequence.
    // Synthetic pointers cannot own native capture: temporarily neutralize
    // capture on only these two selected nodes and restore immediately.
    const patches=[];
    for(const n of new Set([target,node]))for(const key of ["setPointerCapture","releasePointerCapture"]){
      const descriptor=Object.getOwnPropertyDescriptor(n,key);
      try{Object.defineProperty(n,key,{value:()=>{},configurable:true,writable:true});patches.push({n,key,descriptor});}catch{}
    }
    const send=(type,down=false)=>{try{const C=type.startsWith("pointer")?win.PointerEvent:win.MouseEvent;if(C)target.dispatchEvent(new C(type,{...init,buttons:down?1:0,pointerId:1,pointerType:"mouse",isPrimary:true}));}catch{}};
    try{send("pointerdown",true);send("mousedown",true);send("pointerup");send("mouseup");send("click");}
    finally{for(const {n,key,descriptor} of patches)try{if(descriptor)Object.defineProperty(n,key,descriptor);else delete n[key];}catch{}}
    // An orb that turns into its own panel must remain usable until
    // collapsed. Observe just that selected element, not the page.
    if(node.isConnected){
      const after=node.getBoundingClientRect();
      const expanded=()=>{const r=node.getBoundingClientRect();return r.width>rect.width+24||r.height>rect.height+24||Array.from(node.children).some(c=>!before.includes(c)&&c.getClientRects().length&&(/panel|menu|popup|dialog|popover/i.test(c.id+" "+c.className)||c.getBoundingClientRect().width>rect.width+24||c.getBoundingClientRect().height>rect.height+24));};
      if((after.width||after.height)&&expanded()){
        item.taken=true;
        const observers=[];
        const finish=()=>{if(!enabled||!node.isConnected||!item.taken||!expanded()){item.expansion?.disconnect();item.expansion=null;if(enabled&&node.isConnected&&item.taken){item.taken=false;hide(item);notify();}}};
        if(win.ResizeObserver){const ro=new win.ResizeObserver(finish);ro.observe(node);observers.push(ro);}
        if(win.MutationObserver){const mo=new win.MutationObserver(finish);mo.observe(node,{attributes:true,attributeFilter:["class","style","hidden"],childList:true});for(const ch of Array.from(node.children).slice(0,24))mo.observe(ch,{attributes:true,attributeFilter:["class","style","hidden","open"]});observers.push(mo);}
        item.expansion={disconnect:()=>observers.forEach(o=>o.disconnect())};
      }else hide(item);
    }
    notify(false);
  }
  function toggleItem(item){
    if(!enabled||!item.el?.isConnected)return;
    if(item.taken||item.suspended){item.taken=false;item.suspended=false;item.rewrites=[];hide(item);message="已收回 "+item.name;}
    else{restore(item);item.taken=true;message="已取出 "+item.name+"，请直接点击原悬浮球使用。";close();}
    notify();
  }
  function forget(item){
    restore(item);items=items.filter(e=>e!==item);setPref();rebuildObserver();message="已移出收纳："+item.name;notify();
  }
  function move(item,dest){
    const i=items.indexOf(item),j=clamp(dest,0,items.length-1);if(i<0||i===j)return;
    items.splice(i,1);items.splice(j,0,item);setPref();notify();
  }
  function all(take){
    for(const item of items){if(!item.el?.isConnected)continue;item.taken=take;item.suspended=false;item.rewrites=[];if(take)restore(item);}
    if(!take)hideBatch(items);
    message=take?"已取出全部悬浮球，原样式不变。":"已收回全部悬浮球。";notify();
  }
  function savePosition(){pref.set("orbDockPosition",{side,top});}
  function position(){
    if(!root)return;root.dataset.side=side;root.style.setProperty("--ft-od-top",(top*100)+"%");
  }
  function onOutside(e){if(panel&&!root?.contains(e.target)&&!picking)close();}
  function onPanelKey(e){if(panel&&e.key==="Escape"){e.preventDefault();close();}}
  function close(){
    doc.removeEventListener("pointerdown",onOutside,true);doc.removeEventListener("keydown",onPanelKey,true);
    panel?.remove();panel=null;managing=false;notify(false);
  }
  function open(){
    if(!enabled||disposed||!root)return false;
    stopPicker();syncDockTheme(root,win);
    if(!panel){panel=el("section","ft-od-panel");panel.setAttribute("role","dialog");panel.setAttribute("aria-label","悬浮寮");root.append(panel);doc.addEventListener("pointerdown",onOutside,true);doc.addEventListener("keydown",onPanelKey,true);}
    // Only explicit opening/re-matching resolves saved IDs; no background traversal.
    reconcile();renderPanel();notify(false);return true;
  }
  function renderPanel(){
    if(!panel)return;
    panel.replaceChildren();
    panel.dataset.managing=String(managing);
    const row=el("div","ft-od-dock-row"),tools=el("div","ft-od-tools");
    tools.append(button("连续点选收纳","crosshairs",startPicker,"ft-od-pick"),button(managing?"返回图标":"管理","gear",()=>{managing=!managing;renderPanel();},"ft-od-manage"),button("关闭","xmark",close));
    row.append(tools);
    if(!managing){
      for(const item of items){
        const app=button("打开 "+item.name,"circle-dot",()=>activate(item),"ft-od-app");
        app.replaceChildren(renderOrbSkin(doc,item.skin));app.dataset.key=item.id;
        app.disabled=!item.el?.isConnected;
        const badge=explicitBadge(item.el);if(badge)app.append(el("span","ft-od-icon-badge",badge));
        row.append(app);
      }
      panel.append(row);
      if(!items.length)panel.append(el("div","ft-od-note","点击准星连续点选悬浮球"));
      if(message)panel.append(el("div","ft-od-note",message));
      return;
    }
    panel.append(row);
    const actions=el("div","ft-od-actions");
    actions.append(button("重新匹配","rotate",()=>reconcile({retry:true})),button("全部取出","arrow-up-from-bracket",()=>{all(true);close();}),button("全部收回","arrow-down-to-bracket",()=>all(false)));
    panel.append(actions);
    if(message)panel.append(el("div","ft-od-note",message));
    const list=el("div","ft-od-list");list.setAttribute("role","list");
    if(!items.length)list.append(el("div","ft-od-note","暂无收纳项，点击准星选择一个悬浮球。"));
    for(const item of items){
      const r=el("div","ft-od-row");r.dataset.key=item.id;r.setAttribute("role","listitem");
      const grip=button("拖动排序（方向键也可）","grip-vertical",()=>{},"ft-od-grip");
      grip.addEventListener("pointerdown",e=>{if(e.button!==0&&e.pointerType==="mouse")return;try{grip.setPointerCapture(e.pointerId);}catch{};r.dataset.dragging="1";});
      grip.addEventListener("pointerup",e=>{delete r.dataset.dragging;const target=doc.elementFromPoint(e.clientX,e.clientY)?.closest(".ft-od-row");if(target&&list.contains(target))move(item,items.findIndex(it=>it.id===target.dataset.key));});
      grip.addEventListener("pointercancel",()=>delete r.dataset.dragging);
      grip.addEventListener("keydown",e=>{if(e.key==="ArrowUp"||e.key==="ArrowDown"){e.preventDefault();move(item,items.indexOf(item)+(e.key==="ArrowUp"?-1:1));}});
      const name=el("span","ft-od-name",item.name);name.title=item.name+(item.ref?"":"（仅本次页面）");
      const unavailable=!item.el?.isConnected,badge=explicitBadge(item.el);
      const state=el("small","ft-od-item-state",unavailable?"待匹配":item.suspended?"已暂停":item.taken?"已取出":"已收纳"+(badge?" · "+badge:""));
      const detail=el("span","ft-od-detail");detail.append(name,state);
      const action=button(item.taken||item.suspended?"收回":"取出",null,()=>toggleItem(item));action.disabled=unavailable;
      const remove=button("移出收纳（恢复原样）","xmark",()=>forget(item));
      r.append(grip,renderOrbSkin(doc,item.skin),detail,action,remove);list.append(r);
    }
    panel.append(list);
  }
  const TAIL_EVENTS=["pointerup","pointercancel","mousedown","mouseup","click","touchstart","touchend","contextmenu"];
  function swallow(e){if(!tail)return;e.preventDefault();e.stopImmediatePropagation();if(e.type==="click"||e.type==="pointercancel")clearTail();}
  function clearTail(){
    if(tailTimer!==null)win.clearTimeout(tailTimer);tailTimer=null;tail=false;
    for(const type of TAIL_EVENTS)doc.removeEventListener(type,swallow,true);doc.removeEventListener("pointerdown",clearTail,true);
  }
  function stopPicker(){
    if(!picking&&!picker)return;
    picking=false;picker?.remove();picker=null;doc.removeEventListener("pointerdown",onPick,true);doc.removeEventListener("keydown",onPickKey,true);notify(false);
  }
  function onPickKey(e){if(e.key==="Escape"){e.preventDefault();stopPicker();message="";open();}}
  function onPick(e){
    if(!picking||root?.contains(e.target)||e.button!==0&&e.pointerType==="mouse")return;
    e.preventDefault();e.stopImmediatePropagation();
    clearTail();tail=true;for(const type of TAIL_EVENTS)doc.addEventListener(type,swallow,{capture:true,passive:false});
    // Swallow only the selection gesture. A new user interaction clears it.
    doc.addEventListener("pointerdown",clearTail,true);
    tailTimer=win.setTimeout(clearTail,1200);
    const target=(e.composedPath?.()||[e.target]).find(n=>n?.nodeType===1&&n.ownerDocument===doc);
    if(!capture(target)){message="未识别可收纳的球，请继续点选";notify(false);}
  }
  function startPicker(){
    if(!enabled)return;
    if(!win.PointerEvent){message="当前宿主不支持安全点选。";notify();return;}
    close();clearTail();picking=true;message="";syncDockTheme(root,win);
    picker=el("div","ft-od-picker");picker.append(el("span","ft-od-pick-status","连续点选悬浮球"),button("完成点选","check",()=>{stopPicker();message="";open();}));root.append(picker);
    doc.addEventListener("pointerdown",onPick,{capture:true,passive:false});doc.addEventListener("keydown",onPickKey,true);notify(false);
  }
  function mount(){
    if(root||!doc.body)return;
    inject();root=el("div");root.id=ROOT;handle=button("悬浮寮","layer-group",()=>{if(suppressClick){suppressClick=false;return;}if(picking){stopPicker();open();}else if(panel)close();else open();},"ft-od-handle");
    handle.append(el("span","ft-od-count","0"));const dot=el("span","ft-od-dot");dot.hidden=true;handle.append(dot);
    root.append(handle);doc.body.append(root);syncDockTheme(root,win);position();
    handle.addEventListener("pointerdown",e=>{if(e.button!==0&&e.pointerType==="mouse")return;suppressClick=false;drag={id:e.pointerId,x:e.clientX,y:e.clientY,top,side,moved:false};try{handle.setPointerCapture(e.pointerId);}catch{}});
    handle.addEventListener("pointermove",e=>{if(!drag||drag.id!==e.pointerId)return;if(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>6){drag.moved=true;close();}if(drag.moved){top=clamp(drag.top+(e.clientY-drag.y)/Math.max(1,win.innerHeight),.07,.9);side=e.clientX<win.innerWidth/2?"left":"right";position();}});
    handle.addEventListener("pointerup",e=>{if(!drag||drag.id!==e.pointerId)return;const moved=drag.moved;drag=null;if(moved){suppressClick=true;savePosition();}});
    handle.addEventListener("pointercancel",()=>{if(drag?.moved)savePosition();drag=null;});
    notify(false);
  }
  function unbindReady(){
    try{if(typeof readyOff==="function")readyOff();else(source?.removeListener||source?.off)?.call(source,readyEvent,onReady);}catch{}
    source=null;readyEvent=null;readyOff=null;
  }
  function onReady(){if(!enabled||disposed)return;mount();reconcile();}
  function bindReady(){
    const c=context?.(),src=c?.eventSource,event=c?.event_types?.APP_READY;if(!src?.on||!event||source===src)return;
    unbindReady();source=src;readyEvent=event;readyOff=src.on(event,onReady);
  }
  function stop(){
    enabled=false;stopPicker();clearTail();close();
    observer?.disconnect();observer=null;if(scanTimer!==null)win.clearTimeout(scanTimer);scanTimer=null;unbindReady();
    for(const item of items){restore(item);item.el=null;item.taken=false;item.suspended=false;item.rewrites=[];}items=items.filter(e=>e.ref);
    drag=null;root?.remove();root=null;handle=null;for(const st of sheets.values())st.remove();sheets.clear();message="";notify(false);
  }
  function setEnabled(value){
    if(disposed)return false;
    load();touched=true;const want=Boolean(value);pref.set("orbDockEnabled",want);
    if(want){if(!enabled){enabled=true;mount();bindReady();reconcile();}else{mount();notify(false);}}else if(enabled)stop();else notify(false);
    return enabled;
  }
  function boot(){
    if(disposed)return;
    if(!loaded||!touched&&!enabled)load(true);
    if(!touched&&!enabled&&pref.get("orbDockEnabled",false)===true){items=normalizeOrbItems(pref.get("orbDockItems",[])).map(e=>({...e,el:null,taken:false,forced:false,suspended:false}));enabled=true;mount();bindReady();reconcile();}
    else if(enabled){mount();bindReady();}else notify(false);
  }
  function destroy(){if(disposed)return;disposed=true;stop();items=[];}
  return {boot,setEnabled,snapshot,open,close,capture,reconcile,destroy,releaseAll:()=>all(true),recallAll:()=>all(false)};
}
export function orbDockCardMarkup(state={}){
  return '<div class="lt-box lt-boost-box lt-orbdock-card"><div class="lt-row"><label class="lt-switch-label"><input type="checkbox" class="lt-orbdock-chk" '+(state.enabled?"checked":"")+'><span>悬浮寮 · 收纳闲置悬浮球</span></label><span class="lt-badge-pill lt-orbdock-badge"></span></div><div class="lt-sub-status">把不用的悬浮球收起来，减少毛玻璃、动画和阴影的绘制负担。盒内点击图标直接打开原功能，不停止原脚本。</div><div class="lt-row"><button class="lt-btn lt-orbdock-open" type="button" '+(state.enabled?"":"disabled")+'>悬浮球管理</button><span class="lt-sub-status lt-orbdock-status"></span></div></div>';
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
