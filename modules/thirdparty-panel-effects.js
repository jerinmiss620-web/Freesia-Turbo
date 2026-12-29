// Opt-in, panel-local visual downgrade. No chat listeners or computed-style reads.
import { reduceThemeEffect } from "./theme-effects.js";

const PREF = "reduceThirdPartyPanelEffects";
const MARK = "data-ft-thirdparty-panel";
const GATE_ID = "ft-thirdparty-panel-effects";
const CUT = "--ft-panel-cut", KEEP = "--ft-panel-keep", TIME = "--ft-panel-motion-time", DELAY = "--ft-panel-motion-delay", LOOPS = "--ft-panel-motion-loops";
const EFFECTS = ["backdrop-filter","-webkit-backdrop-filter","box-shadow","text-shadow","filter","-webkit-filter"];
const MOTIONS = [
  ["animation-duration",TIME],["transition-duration",TIME],["animation-delay",DELAY],["transition-delay",DELAY],["animation-iteration-count",LOOPS],
  ["-webkit-animation-duration",TIME],["-webkit-transition-duration",TIME],["-webkit-animation-delay",DELAY],["-webkit-transition-delay",DELAY],["-webkit-animation-iteration-count",LOOPS],
];
const NATIVE = new Set(["chat","sheld","top-bar","top-settings-holder","left-nav-panel","right-nav-panel","background_container","bg1","bg_custom","movingDivs","dialogue_popup","shadow_popup","toast-container","world_popup","character_popup","gallery","extensions_settings","extensions_settings2","send_form","send_textarea","custom-style","customCSS","custom-css","user-custom-css"]);
const PANEL_WORD = /(?:^|[-_])(?:panel|modal|dialog|drawer|popup|popover|window)(?:$|[-_])/i;
const WRAPPER_WORD = /(?:^|[-_])(?:root|container|wrapper|extension|host|app|mount)(?:$|[-_])/i;
const OWN = /^(?:ft[-_]|freesia[-_]turbo|tle[-_]|kz-|ns-|nyb-|ins-|tanuki-phone-)/i;
const CHAT_SELECTOR = /#(?:chat|sheld)\b|\.mes(?:_text|_block|_avatar)?(?![\w-])/i;
const SIMPLE_TOKEN = /^[a-zA-Z_][\w-]*$/;
const MAX_SOURCES = 96, MAX_RULES = 1800, MAX_INLINE = 160, MAX_SHALLOW = 32;
const names = el => [String(el?.id || ""), ...String(el?.getAttribute?.("class") || "").split(/\s+/)].filter(Boolean);
const norm = name => name.replace(/([a-z0-9])([A-Z])/g, "$1-$2");
const namespaced = (name, re) => re.test(norm(name)) && /[-_]/.test(norm(name)) && !/^(?:inline[-_]drawer|drawer[-_]content|right[-_]menu|left[-_]menu)/i.test(name);
const children = el => el?.children || [];
const tag = el => String(el?.tagName || "").toUpperCase();

function protectedNode(el, doc) {
  if (!el || el.nodeType !== 1) return true;
  if (NATIVE.has(el.id) || names(el).some(n => OWN.test(n)) || el.hasAttribute?.("data-ft-card-overlay")) return true;
  if (["HEAD","BODY","HTML","IFRAME","SCRIPT","STYLE","LINK","TEMPLATE"].includes(tag(el))) return true;
  if (el.closest?.("#chat,.mes,.mes_text,.mes_block,[data-ft-card-overlay]")) return true;
  const chat = doc.getElementById?.("chat");
  return !!chat && (el === chat || el.contains?.(chat));
}
export function isThirdPartyPanel(el, doc, owner=null) {
  if (protectedNode(el, doc)) return false;
  const tokens = names(el);
  // Native ST popups often have generated ids; don't treat those as plugin UI.
  if (tokens.includes("popup") && !owner && !el.hasAttribute?.("data-extension-id") && !el.hasAttribute?.("data-script-id")) return false;
  if (tokens.some(n => namespaced(n, PANEL_WORD))) return true;
  if (owner && tokens.some(n=>/^(?:panel|modal|dialog|drawer|popup|popover|window)$/i.test(n))) return true;
  const explicit = el.hasAttribute?.("data-extension-id") || el.hasAttribute?.("data-script-id");
  return (explicit || (el.id && SIMPLE_TOKEN.test(el.id))) &&
    (tag(el) === "DIALOG" || /^(?:dialog|alertdialog)$/.test(el.getAttribute?.("role") || ""));
}
function isWrapper(el, doc) {
  if (protectedNode(el, doc)) return false;
  return !!el.shadowRoot || el.hasAttribute?.("data-extension-id") || el.hasAttribute?.("data-script-id") ||
    names(el).some(n => namespaced(n, WRAPPER_WORD));
}
function anchorsFor(el) {
  const out = [];
  if (SIMPLE_TOKEN.test(el.id || "")) out.push("#"+el.id);
  for (const token of String(el.getAttribute?.("class") || "").split(/\s+/)) {
    if (SIMPLE_TOKEN.test(token) && namespaced(token,PANEL_WORD)) out.push("."+token);
  }
  return out;
}
function stylesheetSource(node, doc) {
  if (node?.nodeType !== 1 || OWN.test(node.id || "") || NATIVE.has(node.id) ||
      node.hasAttribute?.("data-ui-theme") || node.hasAttribute?.("data-ft-cmg-style")) return false;
  if (tag(node) === "STYLE") return !node.closest?.("#chat,.mes,.mes_text,.mes_block");
  if (tag(node) !== "LINK" || !node.relList?.contains("stylesheet")) return false;
  try {
    const u = new URL(node.href, doc.baseURI);
    return u.origin === new URL(doc.baseURI).origin && /\/scripts\/extensions\/third-party\//i.test(u.pathname);
  } catch { return false; }
}
function rulesOf(sheet) { try { return sheet?.cssRules || null; } catch { return null; } }
function collectRules(sheet) {
  const out = [];
  let visited = 0;
  function walk(list, depth) {
    if (!list || depth > 10) return;
    for (const rule of list) {
      if (++visited > MAX_RULES) return;
      if (typeof rule.selectorText === "string" && rule.style && !CHAT_SELECTOR.test(rule.selectorText)) {
        out.push({selector:rule.selectorText,style:rule.style});
      }
      if (visited < MAX_RULES) walk(rulesOf(rule), depth+1);
    }
  }
  walk(rulesOf(sheet),0);
  return out;
}

// Keep original declarations outside marked panels. The empty / guaranteed-invalid
// custom property switch selects exactly one branch, preserving the CSS cascade.
function gateCss(global) {
  const motionReset=`${TIME}:initial!important;${DELAY}:initial!important;${LOOPS}:initial!important`;
  return (global ? `:root{${CUT}: ;${KEEP}:initial;${TIME}:initial;${DELAY}:initial;${LOOPS}:initial}` : "") +
    `[${MARK}]{${CUT}:initial!important;${KEEP}: !important;${TIME}:1ms!important;${DELAY}:0ms!important;${LOOPS}:1!important}` +
    `.fa-spin,.fa-spinner{${motionReset}}`;
}
function patchDeclaration(style, changes, resolve = raw=>raw) {
  if (!style || changes.has(style)) return;
  const list = [];
  const use = (prop, next) => {
    const old = style.getPropertyValue(prop);
    if (!old || !next || next === old || old.includes("--ft-panel-")) return;
    const priority = style.getPropertyPriority(prop);
    try {
      style.setProperty(prop,next,priority);
      const applied = style.getPropertyValue(prop);
      if (applied !== old) list.push({prop,old,priority,applied});
    } catch {}
  };
  for (const prop of EFFECTS) {
    const raw = style.getPropertyValue(prop);
    const reduced = reduceThemeEffect(prop,resolve(raw));
    if (reduced !== null) use(prop,`var(${CUT}, ${reduced}) var(${KEEP}, ${raw})`);
  }
  // Preserve animation-name / transition-property and therefore completion
  // events (some extensions use them to remove modal nodes). Longhands exposed
  // by the browser's CSSOM for ordinary shorthand declarations are included.
  // Unresolved var() shorthands aren't guessed because doing so can break UI.
  for (const [prop,variable] of MOTIONS) {
    const raw=style.getPropertyValue(prop);
    if (raw && !/^(?:0(?:ms|s)?|1)$/.test(raw.trim())) use(prop,`var(${variable}, ${raw})`);
  }
  if (list.length) changes.set(style,list);
}
function restoreStyle(style,list) {
  for (const {prop,old,priority,applied} of list.reverse()) {
    try {
      if (style.getPropertyValue(prop) === applied && style.getPropertyPriority(prop) === priority) style.setProperty(prop,old,priority);
    } catch {}
  }
}
function restore(changes) {
  for (const [style,list] of changes) restoreStyle(style,list);
  changes.clear();
}
function resolveWhole(raw, read, depth=0) {
  if(depth>=5)return raw;
  const m=/^var\(\s*(--[\w-]+)(?:\s*,\s*([\s\S]+))?\)$/i.exec(raw.trim());
  if(!m)return raw;
  const value=read(m[1])?.trim() || m[2]?.trim();
  return value && value!==raw ? resolveWhole(value,read,depth+1) : raw;
}

export function createThirdPartyPanelEffects({win=window,settingsStore,onChange=()=>{}}={}) {
  const doc = win.document;
  let enabled=false, touched=false, destroyed=false, mountObserver=null, sourceObserver=null, timer=null, globalGate=null, flushing=false;
  const roots=new Map(), wrappers=new Set(), sources=new Map(), gates=new Map(), anchors=new Set(), queuedSources=new Set(), pendingInline=new Map(), pendingPrune=new Set();
  const isLive = node => node?.isConnected !== false;
  function installGate(shadow) {
    if (!shadow || gates.has(shadow)) return;
    const style=doc.createElement("style");
    style.id=GATE_ID;style.textContent=gateCss(false);
    shadow.appendChild(style);gates.set(shadow,style);
  }
  function queue() {
    if (!enabled || timer!==null || flushing) return;
    timer=win.setTimeout(flush,24);
  }
  function addSource(node, local=false, panelOwned=false) {
    if (!stylesheetSource(node,doc)) return;
    const previous=sources.get(node);
    if(previous){
      if(panelOwned && !previous.panelOwned){previous.panelOwned=true;queuedSources.add(previous);queue();}
      return;
    }
    if(sources.size>=MAX_SOURCES)return;
    const record={node,local,panelOwned,sheet:null,text:null,rules:null,patches:new Map(),load:null,owned:false};
    sources.set(node,record);
    if (tag(node)==="STYLE") sourceObserver?.observe(node,{childList:true,characterData:true,subtree:true});
    else {record.load=()=>{queuedSources.add(record);queue();};node.addEventListener?.("load",record.load);}
    queuedSources.add(record);queue();
  }
  function addAdopted(sheet) {
    if (!sheet || sources.has(sheet) || sources.size>=MAX_SOURCES) return;
    const record={node:null,local:true,sheet,text:null,rules:null,patches:new Map(),owned:false};
    sources.set(sheet,record);queuedSources.add(record);queue();
  }
  function matchesAnchor(selector) {
    const tokens=selector.match(/[#.][a-zA-Z_][\w-]*/g) || [];
    return tokens.some(token=>anchors.has(token));
  }
  function processSource(record) {
    if (!roots.size) return;
    const sheet=record.node ? record.node.sheet : record.sheet;
    if (!rulesOf(sheet)) return;
    const text=record.node?.textContent ?? null;
    if (record.local && record.node && !gates.has(record.node.getRootNode?.())) return;
    if (!record.rules || sheet!==record.sheet || text!==record.text) {
      // Unknown injected styles are not parsed unless the actual CSS contains a
      // recognized panel anchor. Linked extension sheets have no inline text.
      if (!record.local && !record.panelOwned && text && ![...anchors].some(anchor=>text.includes(anchor))) {
        restore(record.patches);record.rules=null;record.sheet=sheet;record.text=text;record.owned=false;return;
      }
      restore(record.patches);
      record.sheet=sheet;record.text=text;record.rules=collectRules(sheet);record.owned=false;
    }
    if (record.owned) return;
    if (!record.local && !record.panelOwned && !record.rules.some(rule=>matchesAnchor(rule.selector))) return;
    record.owned=true;
    // Resolve only unambiguous custom-property definitions from this sheet;
    // never read computed styles, and retain unresolved/local dynamic values.
    const vars=new Map();
    const readVar=name=>{
      if(!vars.has(name)){
        const found=new Set(record.rules.map(r=>r.style.getPropertyValue(name).trim()).filter(Boolean));
        vars.set(name,found.size===1?[...found][0]:"");
      }
      return vars.get(name);
    };
    for (const {selector,style} of record.rules) {
      // Do not modify unscoped global rules, even in a third-party host sheet.
      // Shadow sheets are isolated; the variables still gate them to marked panels.
      if (record.local || /[#.][a-zA-Z_][\w-]*/.test(selector)) patchDeclaration(style,record.patches,raw=>resolveWhole(raw,readVar));
    }
  }
  function scanInline(seed,record,limit=MAX_INLINE) {
    const todo=[seed];let count=0;
    while(todo.length && count++<limit) {
      const el=todo.pop();
      if (tag(el)==="STYLE" || tag(el)==="LINK") {addSource(el,!!el.getRootNode?.()?.host,true);continue;}
      if (el?.nodeType!==1 || !isLive(el) || tag(el)==="IFRAME" || protectedNode(el,doc)) continue;
      if (!record.seen.has(el) && record.inline.size<MAX_INLINE*2) {
        record.seen.add(el);
        patchDeclaration(el.style,record.inline,raw=>resolveWhole(raw,name=>el.style?.getPropertyValue(name)||record.el.style?.getPropertyValue(name)));
        if(record.inline.has(el.style))record.owners.set(el.style,el);
      }
      if (el.shadowRoot) {
        installGate(el.shadowRoot);
        record.observer?.observe(el.shadowRoot,{childList:true,subtree:true});
        for(const sheet of el.shadowRoot.adoptedStyleSheets || []) addAdopted(sheet);
        for (const child of Array.from(children(el.shadowRoot)).slice(0,MAX_SHALLOW).reverse()) todo.push(child);
      }
      for (const child of Array.from(children(el)).slice(0,MAX_SHALLOW).reverse()) todo.push(child);
    }
  }
  function register(el,owner=null) {
    if (roots.has(el) || !isThirdPartyPanel(el,doc,owner)) return;
    // Do not put separate observers on nested panels that already have a marked ancestor.
    if (el.closest?.("["+MARK+"]")) return;
    const shadow=el.getRootNode?.()?.host ? el.getRootNode() : null;
    if (shadow) installGate(shadow);
    const rootAnchors=[...anchorsFor(el),...(owner?anchorsFor(owner):[])];
    const record={el,shadow,anchors:rootAnchors,inline:new Map(),owners:new Map(),seen:new WeakSet(),observer:null};
    roots.set(el,record);el.setAttribute(MARK,"");
    for (const anchor of rootAnchors) anchors.add(anchor);
    if (win.MutationObserver) {
      record.observer=new win.MutationObserver(mutations=>{
        if(!enabled || !isLive(el)) return;
        let batch=pendingInline.get(record);
        if(!batch) pendingInline.set(record,batch=new Set());
        for(const m of mutations){
          for(const n of m.addedNodes || []) if(n.nodeType===1 && batch.size<MAX_SHALLOW) batch.add(n);
          if(m.removedNodes?.length)pendingPrune.add(record);
        }
        if(batch.size || pendingPrune.has(record)) queue();
      });
      record.observer.observe(el,{childList:true,subtree:true});
    }
    scanInline(el,record);
    for (const source of sources.values()) queuedSources.add(source);
    queue();
  }
  function inspectMount(el,depth=0,owner=null) {
    if (stylesheetSource(el,doc)) {addSource(el,!!el.getRootNode?.()?.host);return;}
    if (isThirdPartyPanel(el,doc,owner)) {register(el,owner);return;}
    if (depth>=2 || !isWrapper(el,doc)) return;
    if (!wrappers.has(el)) {
      wrappers.add(el);
      mountObserver?.observe(el,{childList:true});
      if(el.shadowRoot) mountObserver?.observe(el.shadowRoot,{childList:true});
    }
    for(const child of Array.from(children(el)).slice(0,MAX_SHALLOW)) inspectMount(child,depth+1,el);
    if (el.shadowRoot) {
      for(const child of Array.from(children(el.shadowRoot)).slice(0,MAX_SHALLOW)) inspectMount(child,depth+1,el);
      if (Array.from(roots.keys()).some(root=>root.getRootNode?.()===el.shadowRoot)) {
        installGate(el.shadowRoot);
        for(const sheet of el.shadowRoot.adoptedStyleSheets || []) addAdopted(sheet);
      }
    }
  }
  function prune() {
    let rebindMount=false,rebindSource=false,removedRoot=false;
    for(const [el,record] of roots) if(!isLive(el) || protectedNode(el,doc)) {
      record.observer?.disconnect();restore(record.inline);el.removeAttribute(MARK);pendingInline.delete(record);pendingPrune.delete(record);roots.delete(el);removedRoot=true;
    }
    if(removedRoot){anchors.clear();for(const record of roots.values())for(const anchor of record.anchors)anchors.add(anchor);}
    for(const record of pendingPrune){
      for(const [style,el] of record.owners){
        let cur=el;
        while(cur && cur!==record.el && !record.el.contains?.(cur))cur=cur.getRootNode?.()?.host;
        if(!isLive(el)||!cur){restoreStyle(style,record.inline.get(style));record.inline.delete(style);record.owners.delete(style);record.seen.delete(el);}
      }
    }
    pendingPrune.clear();
    for(const [key,record] of sources) if(record.node && !isLive(record.node)) {
      if(record.load)record.node.removeEventListener?.("load",record.load);
      restore(record.patches);queuedSources.delete(record);sources.delete(key);rebindSource=true;
    }
    for(const wrapper of wrappers)if(!isLive(wrapper)){wrappers.delete(wrapper);rebindMount=true;}
    for(const [shadow,style] of gates) if(!isLive(shadow.host)) {style.remove();gates.delete(shadow);}
    for(const [key,record] of sources)if(!record.node && ![...gates.keys()].some(sr=>(sr.adoptedStyleSheets||[]).includes(key))){
      restore(record.patches);queuedSources.delete(record);sources.delete(key);
    }
    // MutationObserver has no unobserve(); reconnect only after a tracked target
    // was actually detached, so detached roots/sheets cannot accumulate.
    if(rebindMount && mountObserver){
      mountObserver.disconnect();mountObserver.observe(doc.head,{childList:true});mountObserver.observe(doc.body,{childList:true});
      for(const wrapper of wrappers){mountObserver.observe(wrapper,{childList:true});if(wrapper.shadowRoot)mountObserver.observe(wrapper.shadowRoot,{childList:true});}
    }
    if(rebindSource && sourceObserver){
      sourceObserver.disconnect();
      for(const record of sources.values())if(tag(record.node)==="STYLE")sourceObserver.observe(record.node,{childList:true,characterData:true,subtree:true});
    }
  }
  function flush() {
    timer=null;if(!enabled)return;
    flushing=true;
    try{
    prune();
    for(const [record,batch] of pendingInline) {
      if(roots.has(record.el)){
        let remaining=MAX_INLINE;
        for(const node of batch) {if(remaining<=0)break;scanInline(node,record,Math.min(remaining,MAX_SHALLOW));remaining-=MAX_SHALLOW;}
      }
    }
    pendingInline.clear();
    const batch=[...queuedSources];queuedSources.clear();
    // A stylesheet is processed once, not once per mounted panel or message.
    for(const record of batch) processSource(record);
    }finally{flushing=false;}
    if(queuedSources.size || pendingInline.size || pendingPrune.size)queue();
  }
  function start() {
    if(globalGate || !doc.head || !doc.body)return;
    globalGate=doc.createElement("style");globalGate.id=GATE_ID;globalGate.textContent=gateCss(true);doc.head.appendChild(globalGate);
    if(win.MutationObserver) {
      sourceObserver=new win.MutationObserver(records=>{
        if(!roots.size)return;
        for(const m of records){
          const node=tag(m.target)==="STYLE"?m.target:m.target.parentNode;
          const record=sources.get(node);
          if(record)queuedSources.add(record);
        }
        if(queuedSources.size)queue();
      });
      mountObserver=new win.MutationObserver(records=>{
        if(!enabled)return;
        let removed=false;
        for(const m of records){
          const owner=wrappers.has(m.target)?m.target:wrappers.has(m.target?.host)?m.target.host:null;
          for(const n of m.addedNodes || []) if(n.nodeType===1) inspectMount(n,owner?1:0,owner);
          if(m.removedNodes?.length)removed=true;
        }
        if(removed)queue();
      });
      mountObserver.observe(doc.head,{childList:true});mountObserver.observe(doc.body,{childList:true});
    }
    for(const node of children(doc.head))addSource(node);
    for(const node of children(doc.body))inspectMount(node);
    queue();
  }
  function stop() {
    mountObserver?.disconnect();mountObserver=null;sourceObserver?.disconnect();sourceObserver=null;
    if(timer!==null)win.clearTimeout(timer);timer=null;
    for(const [el,record] of roots){record.observer?.disconnect();restore(record.inline);el.removeAttribute(MARK);}
    for(const record of sources.values()){if(record.load)record.node.removeEventListener?.("load",record.load);restore(record.patches);}
    for(const style of gates.values())style.remove();
    globalGate?.remove();globalGate=null;
    roots.clear();wrappers.clear();sources.clear();gates.clear();anchors.clear();queuedSources.clear();pendingInline.clear();pendingPrune.clear();
  }
  function setEnabled(value) {
    if(destroyed)return false;touched=true;
    value=Boolean(value);if(enabled===value)return enabled;
    enabled=value;settingsStore?.set(PREF,value);
    if(enabled)start();else stop();
    onChange();return enabled;
  }
  function boot() {
    if(destroyed)return;
    if(!touched)enabled=settingsStore?.get(PREF,false)===true;
    if(enabled)start();else if(globalGate)stop();
  }
  return {boot,setEnabled,enabled:()=>enabled,snapshot:()=>({enabled,panels:roots.size,sources:[...sources.values()].filter(r=>r.owned).length}),destroy(){if(destroyed)return;destroyed=true;enabled=false;stop();}};
}
