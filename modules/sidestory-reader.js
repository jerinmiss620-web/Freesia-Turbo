/*! Freesia Turbo · Copyright (c) 2026 小松鼠 & Gemini · All Rights Reserved · FT-8BA3097C57C47A */
import { deleteStories, hiddenStory } from "./sidestory-deletion.js";
import { createStoryIndex, normalizeStoryTags, parseStoryRanges, isStoryMessage, indexMessage, sliceStoryText, storyLeafTags } from "./sidestory-parser.js";

const READER_ID="ft-sidestory-reader", DRAWER_ID="ft-sidestory-entry", PAGE=40;
const FAVORITES_KEY="freesia.sidestory-knight.favorites.v1";
function favoriteHash(raw){
  const text=String(raw||"").trim();let hash=2166136261;
  const step=text.length>4000?Math.floor(text.length/1000):1;
  for(let i=0;i<text.length;i+=step){hash^=text.charCodeAt(i);hash=Math.imul(hash,16777619);}
  return text.length+"|"+(hash>>>0).toString(36);
}
// Compatible with standalone 番外侠's content-based favorites, including
// details formerly split out of a wrapper. Never match by floor alone.
export function storyFavoriteKeys(entry){
  const raw=entry.rawRef,body=sliceStoryText(raw,entry.start,entry.end,entry.excluded);
  const keys=[favoriteHash(body)];
  const details=parseStoryRanges(body,["details"]).ranges;
  if(details.length===1)keys.push(favoriteHash(body.slice(details[0].start,details[0].end)));
  if(storyLeafTags([entry.tag])[0]==="details")keys.push(favoriteHash(raw.slice(entry.outerStart,entry.outerEnd)));
  return [...new Set(keys)];
}
function storyScrollbar(fg){
  const thumb="color-mix(in srgb,"+fg+" 42%,transparent)";
  return '*{scrollbar-width:thin!important;scrollbar-color:'+thumb+' transparent!important}'+
    '@supports selector(::-webkit-scrollbar){*{scrollbar-width:auto!important;scrollbar-color:auto!important}*::-webkit-scrollbar{width:5px!important;height:5px!important}*::-webkit-scrollbar-track,*::-webkit-scrollbar-corner{background:transparent!important}*::-webkit-scrollbar-thumb{background:'+thumb+'!important;border-radius:8px!important;border:0!important}*::-webkit-scrollbar-button{display:none!important;width:0!important;height:0!important}}';
}
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const BLOCK=new Set("address article aside blockquote dd details div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hr li main ol p pre section summary table tbody td th thead tr ul".split(" "));
const STATIC=new Set([...BLOCK,... "a b br caption code col colgroup del em i img ins kbd mark q s samp small span strong sub sup tfoot u var wbr".split(" ")]);
const DROP=new Set("form button textarea select input iframe embed object canvas svg math video audio base meta link template noscript script".split(" "));
function inlineMd(s){
  // Escape first; only generate our own known inline elements.
  return String(s).split(/(`[^`\n]+`)/g).map((part,i)=>i%2?"<code>"+esc(part.slice(1,-1))+"</code>":esc(part).replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>").replace(/__([^_\n]+)__/g,"<strong>$1</strong>")
    .replace(/\*([^*\n]+)\*/g,"<em>$1</em>").replace(/~~([^~\n]+)~~/g,"<del>$1</del>")).join("");
}
export function renderStoryMarkdown(raw){
  const lines=String(raw||"").replace(/\r\n?/g,"\n").split("\n"),out=[];
  let i=0;
  while(i<lines.length){
    const line=lines[i],s=line.trim();
    if(!s){i++;continue;}
    const fence=/^(`{3,}|~{3,})/.exec(s);
    if(fence){i++;const code=[];while(i<lines.length&&!new RegExp("^"+fence[1][0]+"{"+fence[1].length+",}\\s*$").test(lines[i].trim()))code.push(lines[i++]);if(i<lines.length)i++;out.push("<pre><code>"+esc(code.join("\n"))+"</code></pre>");continue;}
    const h=/^(#{1,6})\s+(.+)$/.exec(s);
    if(h){out.push("<h"+h[1].length+">"+inlineMd(h[2])+"</h"+h[1].length+">");i++;continue;}
    if(/^(?:[-*_]\s*){3,}$/.test(s)){out.push("<hr>");i++;continue;}
    const list=/^(?:[-+*]|\d+\.)\s+/.exec(s);
    if(list){const type=/^\d/.test(s)?"ol":"ul",row=type==="ol"?/^\d+\.\s+/:/^[-+*]\s+/;const items=[];
      while(i<lines.length&&row.test(lines[i].trim()))items.push("<li>"+inlineMd(lines[i++].trim().replace(row,""))+"</li>");
      out.push("<"+type+">"+items.join("")+"</"+type+">");continue;}
    if(/^>\s?/.test(s)){const q=[];while(i<lines.length&&/^>\s?/.test(lines[i].trim()))q.push(inlineMd(lines[i++].trim().replace(/^>\s?/,"")));out.push("<blockquote>"+q.join("<br>")+"</blockquote>");continue;}
    const para=[inlineMd(line)];i++;
    while(i<lines.length&&lines[i].trim()&&!/^(?:#{1,6}\s|>\s?|[-+*]\s|\d+\.\s|`{3,}|~{3,})/.test(lines[i].trim())&&!/^(?:[-*_]\s*){3,}$/.test(lines[i].trim()))para.push(inlineMd(lines[i++]));
    out.push("<p>"+para.join("<br>")+"</p>");
  }
  return out.join("\n");
}
function unwrapFullHtmlFence(raw){
  const m=/^\s*`{3,}(?:html|htm)\s*\r?\n([\s\S]*?)\r?\n`{3,}\s*$/i.exec(raw);
  return m?m[1]:raw;
}
export function selectStorySource(message,entry,format,tags,rich){
  const raw=message.mes,body=sliceStoryText(raw,entry.start,entry.end,entry.excluded);
  if(!rich)return body;
  // Run the original display regex on a complete copy of the selected outer
  // tag, including the exact original attributes, but never the other stories.
  const wrapped=sliceStoryText(raw,entry.outerStart,entry.bodyStart,entry.excluded)+body+sliceStoryText(raw,entry.bodyEnd,entry.outerEnd,entry.excluded);
  const formatted=format(wrapped);
  if(typeof formatted!=="string"||formatted===wrapped||!formatted.trim())return body;
  const p=parseStoryRanges(formatted,tags);
  if(p.ranges.length===1&&formatted.slice(0,p.ranges[0].start).trim()===""&&formatted.slice(p.ranges[0].end).trim()===""){
    return formatted.slice(p.ranges[0].bodyStart,p.ranges[0].bodyEnd);
  }
  return formatted;
}
function safeImage(src){
  const s=String(src||"").trim();
  return /^https:\/\//i.test(s)||/^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(s)?s:"";
}
const READING_SCALES=[0.8,0.9,1,1.1,1.2,1.3];
const readingScale=value=>READING_SCALES.includes(Number(value))?Number(value):1;
const READING_SCALE_OPTIONS=READING_SCALES.map(n=>'<option value="'+n+'">'+(n===1?"跟随酒馆（100%）":Math.round(n*100)+"%")+'</option>').join("");
export function storyTypography(hostSize,scale=1){
  const base=Number(hostSize);
  const size=Math.round(Math.max(12,(Number.isFinite(base)&&base>0?base:15)*readingScale(scale))*1000)/1000;
  return {size,pxScale:Math.round(size/15*10000)/10000};
}
// CSSOM keeps declaration boundaries intact. Scale absolute card typography
// without touching unrelated px widths, margins, or custom theme colours.
export function scaleStoryFontValue(value){
  const v=String(value||"").trim();
  if(!v||/^(?:inherit|initial|unset|revert|revert-layer)$/i.test(v))return v;
  const keywords={xxsmall:".6rem","xx-small":".6rem","x-small":".75rem",small:".89rem",medium:"1rem",large:"1.2rem","x-large":"1.5rem","xx-large":"2rem","xxx-large":"3rem",smaller:".83em",larger:"1.2em"};
  const mapped=keywords[v.toLowerCase()]||v;
  const scaled=mapped.replace(/(^|[^\w.-])(\d*\.?\d+)(px|pt|pc|in|cm|mm|q)\b/gi,(_m,prefix,n,unit)=>prefix+"calc("+n+unit+" * var(--ft-story-px-scale))");
  return "max(12px, "+scaled+")";
}
function normalizeFontStyle(style){
  if(!style)return;
  const value=style.fontSize;if(value)style.setProperty("font-size",scaleStoryFontValue(value),style.getPropertyPriority("font-size"));
  // Common named font-size custom properties, e.g. --card-font-size:14px.
  for(const name of Array.from(style))if(/^--[\w-]*(?:font[-_]?size|text[-_]?size)$/i.test(name)){
    const val=style.getPropertyValue(name).trim();
    if(/^\d*\.?\d+(?:px|pt|pc|in|cm|mm|q)$/i.test(val))style.setProperty(name,scaleStoryFontValue(val),style.getPropertyPriority(name));
  }
}
function normalizeStoryCSS(doc,css){
  const Sheet=doc.defaultView?.CSSStyleSheet;
  if(!Sheet)return css;
  try{
    const sheet=new Sheet();sheet.replaceSync(css);
    const walk=rules=>{for(const r of rules){normalizeFontStyle(r.style);if(r.cssRules)walk(r.cssRules);}};
    walk(sheet.cssRules);
    return Array.from(sheet.cssRules,r=>r.cssText).join("\n");
  }catch{return css;}
}
function normalizedTitle(doc,value){
  const t=doc.createElement("textarea");t.innerHTML=String(value||"").replace(/</g,"&lt;");
  return t.value.normalize("NFKC").replace(/\s+/g," ").trim();
}
// Remove exactly the displayed outer title, not inner details, headings or
// unrelated narrative. Unwrap an outer details so no default "Details" label
// takes the place of the removed summary.
function removeDuplicateStoryTitle(doc,fragment,title){
  const expected=normalizedTitle(doc,title);if(!expected)return;
  const meaningful=parent=>Array.from(parent.childNodes).filter(n=>n.nodeType===3?n.textContent.trim():n.nodeType===1&&!["STYLE","SCRIPT","META","LINK"].includes(n.tagName));
  const matches=node=>{const name=normalizedTitle(doc,node?.textContent);return name===expected||(String(title).length===100&&name.startsWith(expected));};
  const top=meaningful(fragment);
  // Split chapters can retain a genuine introduction before the outer details.
  const outer=top.find(n=>n.nodeType===1&&n.tagName==="DETAILS");
  const summary=outer&&Array.from(outer.children).find(n=>n.tagName==="SUMMARY");
  if(summary&&matches(summary)){
    summary.remove();
    const kids=meaningful(outer),inner=kids.length===1&&kids[0].tagName==="DIV"?kids[0]:null;
    if(inner){
      // The outer summary is gone; its sibling's initial margin no longer
      // separates anything. Keep the card's own padding and inner styling.
      inner.style.removeProperty("margin-top");inner.style.removeProperty("margin-block-start");
      if(inner.style.maxHeight||/^(?:auto|scroll)$/.test(inner.style.overflowY)){
        for(const key of ["max-height","overflow-y","padding-right"])inner.style.removeProperty(key);
        if(/^(?:auto|scroll)$/.test(inner.style.overflow))inner.style.removeProperty("overflow");
      }
    }
    // Retain meaningful wrapper styling while eliminating the collapse control.
    if(outer.hasAttribute("class")||outer.hasAttribute("style")||outer.hasAttribute("id")){
      const replacement=doc.createElement("div");
      for(const attr of Array.from(outer.attributes))if(["class","style","id","dir","title"].includes(attr.name))replacement.setAttribute(attr.name,attr.value);
      replacement.append(...outer.childNodes);outer.replaceWith(replacement);
    }else outer.replaceWith(...outer.childNodes);
    return;
  }
  // The parser already extracted the body of a directly captured <details>.
  let candidate=top[0];
  while(candidate?.nodeType===1&&["DIV","SECTION","ARTICLE","HEADER"].includes(candidate.tagName)){
    const next=meaningful(candidate)[0];if(!next||next.nodeType!==1)break;candidate=next;
  }
  if(candidate?.nodeType===1&&/^(?:SUMMARY|H[1-6])$/.test(candidate.tagName)&&matches(candidate)){
    let parent=candidate.parentNode;candidate.remove();
    // A removed title may have been inside its own padded header wrapper.
    // Walk only its now-empty ancestors; keep any embedded style declarations.
    while(parent&&parent!==fragment&&parent.nodeType===1&&!meaningful(parent).length){
      const next=parent.parentNode;
      for(const style of Array.from(parent.querySelectorAll("style")))parent.before(style);
      parent.remove();parent=next;
    }
  }
}
// white-space:pre-wrap is intentional for mixed-format prose, but an opening
// run of newlines/BRs and empty title paragraphs is not a paragraph break.
// Trim only the leading edge, not paragraphs or the card's internal padding.
function trimStoryOpening(parent){
  for(const node of Array.from(parent.childNodes)){
    if(node.nodeType===8){node.remove();continue;}
    if(node.nodeType===3){
      const value=node.nodeValue||"";
      if(!value.trim()){node.remove();continue;}
      node.nodeValue=value.replace(/^[\t ]*(?:\r?\n[\t ]*)+/,"");return true;
    }
    if(node.nodeType!==1)continue;
    const tag=node.tagName;
    if(tag==="STYLE")continue;
    if(tag==="BR"){node.remove();continue;}
    if(["DIV","SECTION","ARTICLE","HEADER","MAIN","P","SPAN","SUMMARY","H1","H2","H3","H4","H5","H6"].includes(tag)){
      const hasContent=trimStoryOpening(node);
      if(!hasContent&&!node.querySelector("img,hr,table,pre,details")&&!node.hasAttribute("class")&&!node.hasAttribute("id")&&!node.hasAttribute("style")){
        for(const style of Array.from(node.querySelectorAll("style")))node.before(style);
        node.remove();continue;
      }
    }
    return true;
  }
  return false;
}
export function makeStoryDocument(doc,input,{rich=true,theme={},fontSize=15,scale=1,displayTitle=""}={}){
  const raw=unwrapFullHtmlFence(String(input??""));
  const tpl=doc.createElement("template");
  // Markdown containing angle brackets (e.g. math or an example) is not
  // automatically HTML. Require a recognised HTML tag.
  const hasHtml=/<\/?(?:p|div|span|br|details|summary|h[1-6]|table|ul|ol|li|blockquote|strong|em|b|i|img|style|html|body|head|pre|section|article|hr)\b/i.test(raw);
  const guarded=hasHtml?raw.replace(/^(?:[ \t]{0,3})(`{3,}|~{3,})[^\r\n]*\r?\n([\s\S]*?)(?:\r?\n)\1[ \t]*$/gm,(_m,_f,code)=>"<pre><code>"+esc(code)+"</code></pre>"):raw;
  tpl.innerHTML=hasHtml?guarded:renderStoryMarkdown(raw);
  removeDuplicateStoryTitle(doc,tpl.content,displayTitle);
  const result=doc.createElement("div");
  function append(parent,node,pre=false){
    if(node.nodeType===3){
      const value=node.nodeValue||"";
      if(!value.trim()&&/[\r\n]/.test(value)&&
          (BLOCK.has(node.previousSibling?.nodeName?.toLowerCase())||BLOCK.has(node.nextSibling?.nodeName?.toLowerCase())))return;
      if(pre||!value.trim()){parent.append(doc.createTextNode(value));return;}
      const t=doc.createElement("template");t.innerHTML=inlineMd(value);parent.append(t.content);return;
    }
    if(node.nodeType!==1)return;
    const tag=node.localName.toLowerCase();
    if(DROP.has(tag))return;
    if(tag==="style"){if(rich){const el=doc.createElement("style");el.textContent=normalizeStoryCSS(doc,node.textContent);parent.append(el);}return;}
    if(!STATIC.has(tag)){for(const child of node.childNodes)append(parent,child,pre);return;}
    const el=doc.createElement(tag==="a"?"span":tag);
    if(rich){if(node.hasAttribute("class"))el.className=node.getAttribute("class");if(node.hasAttribute("id"))el.id=node.id;if(node.hasAttribute("style")){el.setAttribute("style",node.getAttribute("style"));normalizeFontStyle(el.style);}}
    for(const attr of ["title","alt","colspan","rowspan","start","dir"]){if(node.hasAttribute(attr))el.setAttribute(attr,node.getAttribute(attr));}
    if(tag==="details")el.open=true;
    if(tag==="img"){
      const src=safeImage(node.getAttribute("src"));
      if(!src){parent.append(doc.createTextNode(node.getAttribute("alt")||"[图片未加载]"));return;}
      el.setAttribute("src",src);el.setAttribute("loading","lazy");el.setAttribute("referrerpolicy","no-referrer");
    }
    for(const child of node.childNodes)append(el,child,pre||tag==="pre"||tag==="code");
    parent.append(el);
  }
  for(const node of tpl.content.childNodes)append(result,node);
  trimStoryOpening(result);
  // Reset the first visible block's *external* top margin, not its padding.
  const first=Array.from(result.childNodes).find(n=>n.nodeType===3&&n.textContent.trim()||n.nodeType===1&&n.tagName!=="STYLE");
  if(first?.nodeType===1&&BLOCK.has(first.tagName.toLowerCase()))first.style.setProperty("margin-block-start","0","important");
  // All styles and untrusted markup are contained inside ONE sandboxed
  // document. No executed JS, iframe nesting, forms, or external CSS/fonts.
  // Source styles can change the story, never the host theme.
  const color=v=>/^#[\da-f]{3,8}$|^rgba?\([\d.,%/\s+\-]+\)$|^color\(srgb [\d.e+\-/%\s]+\)$/i.test(v||"")?v:"";
  const fg=color(theme.fg)||"#333333",bg=color(theme.bg)||"#f5f5f5";
  const accent=color(theme.accent)||fg;
  const typography=storyTypography(fontSize,scale);
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'; style-src \'unsafe-inline\'; img-src https: data:; form-action \'none\'; base-uri \'none\'"><style>'+
    ':root{--ft-story-base:'+typography.size+'px;--ft-story-px-scale:'+typography.pxScale+';--ft-story-family:system-ui,sans-serif;--mainFontSize:var(--ft-story-base);--mainFontFamily:var(--ft-story-family);color-scheme:light dark;color:'+fg+';background:'+bg+';font-size:var(--ft-story-base)!important;font-family:var(--ft-story-family)}body{font-size:inherit;font-family:var(--ft-story-family);line-height:1.68;margin:0;padding:2px 12px 16px;overflow-wrap:anywhere;white-space:pre-wrap}'+
    '@media(max-width:480px){body{padding:4px 4px 10px}}'+
    'small,sub,sup,code{font-size:max(12px,.88em)}p{margin:0 0 .95em}p:last-child{margin-bottom:0}h1,h2,h3,h4{line-height:1.38;margin:1.05em 0 .5em;color:'+accent+';font-weight:650}h1:first-child,h2:first-child,h3:first-child,h4:first-child{margin-top:0}h1{font-size:1.24em}h2{font-size:1.14em}h3{font-size:1.05em}h4{font-size:1em}hr{border:0;border-top:1px solid currentColor;opacity:.22;margin:1.1em 0}blockquote{margin:.75em 0;padding:.45em .75em;border-left:2px solid '+accent+';border-radius:0 8px 8px 0;background:rgba(128,128,128,.08)}ul,ol{margin:.6em 0 .9em;padding-left:1.4em}li{margin:.28em 0}code{padding:1px 4px;border-radius:5px;background:rgba(128,128,128,.12);font-family:Consolas,Menlo,monospace}pre{white-space:pre-wrap;overflow:auto;margin:.75em 0;padding:.6em .75em;border-radius:9px;border:1px solid #8884;background:#8881}pre code{padding:0;background:transparent}img{max-width:100%;height:auto;border-radius:8px}table{max-width:100%;border-collapse:collapse;display:block;overflow:auto;margin:.8em 0}td,th{padding:.3em .5em;border:1px solid #8888}details{margin:.5em 0}summary{cursor:pointer}'+
    '</style></head><body>'+result.innerHTML+'<style>'+storyScrollbar(fg)+'</style></body></html>';
}
export function detectStoryTags(chat,plan){
  const seen=new Set();
  let visited=0;
  for(let i=chat.length-1;i>=0&&visited<24;i--){
    const m=chat[i];if(!isStoryMessage(m))continue;visited++;
    const raw=m.mes;const names=new Set();
    for(const match of raw.matchAll(/<([\p{L}_][\p{L}\p{N}_-]{0,63})(?=[\s>])/gu)){
      const name=match[1].toLowerCase();
      if(name==="details"||/(?:side[-_]?story|extra[-_]?story|bonus[-_]?story|theat(?:er|re)|番外|小剧场|外传)/iu.test(name))names.add(name);
    }
    const valid=normalizeStoryTags([...names]).tags;
    if(valid.length)for(const r of parseStoryRanges(raw,valid,{excluded:plan?.ranges(raw)||[]}).ranges)seen.add(r.tag);
  }return [...seen];
}

export function storyChat(win,c){
  if(Array.isArray(c?.chat))return c.chat;
  for(const list of [win.SillyTavern?.chat,win.chat])if(Array.isArray(list))return list;
  return null;
}
// The drawer and performance card share one controller. Only an explicit
// switch enables the optimization; status is derived from verified rules.
export function sideStoryCardMarkup(state={}){
  return `<div class="lt-box lt-boost-box lt-sidestory-card">
    <div class="lt-row"><label class="lt-switch-label" title="番外与小剧场按需渲染"><input type="checkbox" class="lt-sidestory-chk" ${state.requested?"checked":""}><span>📖 番外与小剧场按需渲染 · 正文 DOM / AI 上下文隔离</span></label><span class="lt-badge-pill lt-sidestory-badge"></span></div>
    <div class="lt-sub-status">将番外转入独立阅读窗，减轻长聊天的渲染负担、卡顿及发热，同时减少发给 AI 的历史番外。单独阅读不会改动聊天记录。</div>
    <div class="lt-row"><button type="button" class="lt-btn lt-sidestory-open" ${state.requested?"":"disabled"}>番外阅读器设置</button><span class="lt-sub-status lt-sidestory-status"></span></div>
  </div>`;
}
export function syncSideStoryCard(root,state={}){
  const chk=root?.querySelector(".lt-sidestory-chk"),button=root?.querySelector(".lt-sidestory-open"),badge=root?.querySelector(".lt-sidestory-badge"),status=root?.querySelector(".lt-sidestory-status");
  if(!chk)return;
  const requested=Boolean(state.requested),locked=Boolean(state.busy||state.generating);
  if(chk.checked!==requested)chk.checked=requested;
  if(chk.disabled!==locked)chk.disabled=locked;
  if(button.disabled!==(!requested||Boolean(state.busy)))button.disabled=!requested||Boolean(state.busy);
  const text=state.busy?"应用中":state.pending?"待同步":state.active?"已开启":requested?"未生效":"未开启";
  if(badge.textContent!==text)badge.textContent=text;
  if(badge.classList.contains("on")!==Boolean(state.active))badge.classList.toggle("on",Boolean(state.active));
  const hint=state.busy?"正在应用设置…":state.generating?"生成完成后可切换":state.pending?"请打开设置同步标签":requested&&!state.active?"打开设置查看原因":"";
  if(status.textContent!==hint)status.textContent=hint;
  if(status.hidden!==!hint)status.hidden=!hint;
}
export function bindSideStoryCard(root,{getState,setEnabled,open}){
  const chk=root?.querySelector(".lt-sidestory-chk"),button=root?.querySelector(".lt-sidestory-open");
  if(!chk||!button)return;
  chk.addEventListener("change",async e=>{
    const enabled=e.currentTarget.checked;
    try{await setEnabled?.(enabled);}finally{syncSideStoryCard(root,getState?.());}
  });
  button.addEventListener("click",()=>{if(getState?.()?.requested&&!getState?.()?.busy)open?.();});
  syncSideStoryCard(root,getState?.());
}
export function createSideStoryReader({win,context,isolation,settingsStore,loadHost=async()=>({}),onControlChange=()=>{}}){
  const doc=win.document, pref={get:(k,d)=>settingsStore?.get(k,d)??d,set:(k,v)=>settingsStore?.set(k,v)};
  let dialog=null,frame=null,drawer=null,disposed=false,index=null,indexTags="";
  let entries=[],selected=null,page=0,query="",building=false,malformed=0,buildEpoch=0,pending=null;
  const malformedFloors=new Set();
  let mode=pref.get("sidestoryReadMode","rich"),fontScale=readingScale(pref.get("sidestoryReadingScale",1)),entryMode=pref.get("sidestoryEntryMode",pref.get("sidestoryFloorEntry",true)?"floor":"fab")==="fab"?"fab":"floor",directory=false,openTab="read",dirty=false,applying=false;
  let feedback="",feedbackError=false,scanSummary="",newestFirst=true,activeChatKey=null,draftTags=null;
  let capturePlan=null,planDirty=true,engineReady=false,enginePending=null,deferredAuto=false;
  let source=null,eventCleanups=[],observer=null,chatHost=null,floorRow=null,floorBlock=null,floorTarget=null,floorTimer=null,floorButton=null,fab=null,latestCache=null,generating=false,runtimeEnabled=false,tailGuard=null;
  let favoriteOnly=false,favorites=new Set(),favoriteChat=null,favoriteKeys=new WeakMap(),favoriteCount=0,hiddenCount=0,seenLatest=null,latestNotice=null;
  const enabled=()=>isolation.snapshot().requested===true;
  const favoriteStore=()=>{try{const data=JSON.parse(win.localStorage?.getItem(FAVORITES_KEY)||"null");if(data?.byChat&&typeof data.byChat==="object"&&!Array.isArray(data.byChat))return data.byChat;}catch{}return {};};
  function loadFavorites(key){
    if(favoriteChat===key)return;
    favoriteChat=key;const list=favoriteStore()[key];favorites=new Set(Array.isArray(list)?list.filter(x=>typeof x==="string"):[]);favoriteKeys=new WeakMap();
  }
  function keysFor(entry){let keys=favoriteKeys.get(entry);if(!keys){keys=storyFavoriteKeys(entry);favoriteKeys.set(entry,keys);}return keys;}
  const isFavorite=entry=>!!entry&&favorites.size>0&&keysFor(entry).some(k=>favorites.has(k));
  function saveFavorites(next){
    if(!favoriteChat)return false;
    try{
      const store=favoriteStore();
      if(next.size)Object.defineProperty(store,favoriteChat,{value:[...next],enumerable:true,configurable:true,writable:true});
      else delete store[favoriteChat];
      win.localStorage.setItem(FAVORITES_KEY,JSON.stringify({byChat:store}));
      favorites=next;return true;
    }catch{feedback="收藏保存失败，请检查本机存储空间。";feedbackError=true;win.toastr?.error?.(feedback);updateFeedback();return false;}
  }
  function toggleFavorite(entry){
    if(!entry||!favoriteChat)return;
    const keys=keysFor(entry),next=new Set(favorites);
    if(isFavorite(entry))keys.forEach(k=>next.delete(k));else next.add(keys[0]);
    if(saveFavorites(next)){refreshFavoriteCount();paintDirectory();}
  }
  function refreshFavoriteCount(){favoriteCount=favorites.size?entries.filter(isFavorite).length:0;}
  function refreshDirectoryCounts(){
    hiddenCount=historyLoaded?entries.reduce((n,e)=>n+Number(e.hidden),0):0;
    refreshFavoriteCount();
  }
  function syncFavoriteUi(){
    if(!dialog)return;
    const star=$("favorite"),on=isFavorite(selected);
    star.disabled=!selected;star.setAttribute("aria-pressed",String(on));star.title=on?"取消收藏":"收藏本篇番外";star.setAttribute("aria-label",star.title);
    $("favorites-only").setAttribute("aria-pressed",String(favoriteOnly));
    // Before the first explicit read, the hidden story count is unknown.
    setText($("hidden-only"),"已隐藏"+(building||!historyLoaded&&hasHidden?"":" "+hiddenCount));
    $("hidden-only").setAttribute("aria-pressed",String(hiddenOnly));
    setText($("favorites-only"),"已收藏 "+favoriteCount);setText($("all-stories"),"全部 "+entries.length);$("all-stories").setAttribute("aria-pressed",String(!favoriteOnly&&!hiddenOnly));
    setText($("favorite-stats"),"当前对话："+entries.length+" 篇 · 已收藏 "+favoriteCount+" 篇");
    $("export-fav").disabled=building||(!favoriteCount&&!(!historyLoaded&&hasHidden&&favorites.size));$("export-all").disabled=building||(!entries.length&&!(!historyLoaded&&hasHidden));$("clear-fav").disabled=building||!favorites.size;
  }
  async function exportStories(onlyFavorites){
    const key=currentKey(),local=dialog;
    if(!historyLoaded&&hasHidden)await includeHistory();
    if(!dialog||dialog!==local||key!==currentKey()||activeChatKey!==key)return;
    const list=onlyFavorites?entries.filter(isFavorite):entries;if(!list.length||building)return;
    const sections=list.map((entry,i)=>{
      const raw=sliceStoryText(entry.rawRef,entry.start,entry.end,entry.excluded),tpl=doc.createElement("template");tpl.innerHTML=raw;
      for(const node of tpl.content.querySelectorAll("style,script,iframe,object,template"))node.remove();
      for(const node of tpl.content.querySelectorAll("br,p,div,li,blockquote,tr,summary,h1,h2,h3,h4"))node.append("\n");
      return (i+1)+". "+(entry.title||"番外 "+entry.part)+"（#"+entry.floor+"）\n\n"+(tpl.content.textContent||"").trim();
    });
    const url=win.URL.createObjectURL(new win.Blob([sections.join("\n\n--------------------\n\n")],{type:"text/plain;charset=utf-8"})),a=el("a");
    a.href=url;a.download="Freesia-番外侠-"+(onlyFavorites?"已收藏":"全部番外")+"-"+new Date().toISOString().slice(0,10)+".txt";doc.body.append(a);a.click();a.remove();win.setTimeout(()=>win.URL.revokeObjectURL(url),1000);
    feedback="已导出 "+list.length+" 篇番外。";feedbackError=false;updateFeedback();
  }
  const ctx=()=>{try{return context()||null;}catch{return null;}};
  const chat=()=>storyChat(win,ctx());
  const currentKey=()=>{const c=ctx();let id=c?.chatId;try{id=id||c?.getCurrentChatId?.();}catch{}return id?"chat:"+id:c?.groupId?"group:"+c.groupId:c?.characterId!=null&&c.characterId!==""?"char:"+c.characterId:"default";};
  const isGenerating=()=>{const c=ctx();try{return generating||isolation.snapshot().generating||(typeof c?.isGenerating==="function"?!!c.isGenerating():c?.isGenerating===true);}catch{return generating;}};
  const el=(tag,text,cls)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
  const $=id=>dialog?.querySelector("[data-sr='"+id+"']");
  const icon=(name)=>'<i class="fa-solid fa-'+name+'" aria-hidden="true"></i>';
  const uiIconPaths={
      "book-open":'<path d="M12 6.5C9 4.3 5.8 4.4 3 5.7v13c2.8-1.3 6-1.4 9 .8 3-2.2 6.2-2.1 9-.8v-13c-2.8-1.3-6-1.4-9 .8Zm0 0v13"/>',
      star:'<path d="M12 3.4l2.65 5.38 5.93.86-4.29 4.18 1.01 5.9L12 16.93l-5.3 2.79 1.01-5.9-4.29-4.18 5.93-.86L12 3.4z"/>',
      list:'<path d="M8.5 6.5h11M8.5 12h11M8.5 17.5h11"/><circle cx="4.5" cy="6.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="17.5" r="1.2" fill="currentColor" stroke="none"/>',
      "text-height":'<path d="M3 6h10M8 6v13M5 19h6M18 5v14m-3-11 3-3 3 3m-6 8 3 3 3-3"/>',
      gear:'<path d="m9 3-.6 2.4-2 .9L4 5.5 2.5 8l1.8 1.9v2.3L2.5 14 4 16.5l2.4-.8 2 .9L9 19h3l.6-2.4 2-.9 2.4.8 1.5-2.5-1.8-1.8V9.9L18.5 8 17 5.5l-2.4.8-2-.9L12 3Z" transform="translate(1 1)"/><circle cx="11.5" cy="12" r="3"/>',
      checklist:'<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="m7.5 12 3 3 6-6"/>',
      trash:'<path d="M3.5 6.5h17M9 6V3.5h6V6m-9.5.5 1 14h11l1-14M10 10v7m4-7v7"/>',
      xmark:'<path d="m6 6 12 12M18 6 6 18"/>',
      "chevron-left":'<path d="m15 4-8 8 8 8"/>',
      "chevron-right":'<path d="m9 4 8 8-8 8"/>',
      sort:'<path d="M8 6v12m0 0-3-3m3 3 3-3M16 18V6m0 0-3 3m3-3 3 3"/>',
      search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>'
  };
  const uiIcon=name=>'<svg '+(name==="star"?'class="ft-sr-star-svg" ':'')+'viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">'+uiIconPaths[name]+'</svg>';
  const btn=(id,name,label)=>'<button type="button" class="ft-sr-icon" data-sr="'+id+'" title="'+label+'" aria-label="'+label+'">'+uiIcon(name)+'</button>';
  const setText=(node,value)=>{if(node&&node.textContent!==value)node.textContent=value;};
  let fontObserver=null,fontAttributes=null,frameKey=null,lastFontSignature="";
  const scrollMemory=new Map();
  function entryScrollKey(entry){return currentKey()+"|"+entry.floor+"|"+entry.swipe+"|"+entry.part+"|"+favoriteHash(entry.rawRef);}
  function clearFrame(){
    if(frame&&frameKey){
      try{const scroll=frame.contentDocument?.scrollingElement?.scrollTop||0;scrollMemory.delete(frameKey);if(scroll>0)scrollMemory.set(frameKey,scroll);if(scrollMemory.size>80)scrollMemory.delete(scrollMemory.keys().next().value);}catch{}
    }
    frame?.remove();frame=null;frameKey=null;lastFontSignature="";
  }
  function syncTypography(){
    if(!dialog)return;
    const style=win.getComputedStyle(dialog),base=parseFloat(style.fontSize)||15,font=storyTypography(base,fontScale),family=style.fontFamily;
    const label="阅读字号 "+Math.round(fontScale*100)+"%（"+font.size+"px）";
    $("font").title=label;$("font").setAttribute("aria-label",label);
    const quick=$("quick-size"),settings=$("size");
    if(quick.value!==String(fontScale))quick.value=String(fontScale);
    if(settings.value!==String(fontScale))settings.value=String(fontScale);
    try{
      const root=frame?.contentDocument?.documentElement,signature=font.size+"|"+font.pxScale+"|"+family;
      if(root&&lastFontSignature!==signature){
        const scroller=frame.contentDocument.scrollingElement,position=scroller?.scrollTop||0;
        root.style.setProperty("--ft-story-base",font.size+"px","important");
        root.style.setProperty("--ft-story-px-scale",String(font.pxScale),"important");
        root.style.setProperty("--ft-story-family",family,"important");
        if(position>0&&scroller)scroller.scrollTop=position;
        lastFontSignature=signature;
      }
    }catch{}
  }
  function setReadingScale(value){fontScale=readingScale(value);pref.set("sidestoryReadingScale",fontScale);syncTypography();}
  function watchTypography(){
    if(win.ResizeObserver){fontObserver=new win.ResizeObserver(syncTypography);fontObserver.observe($("font-probe"));}
    if(win.MutationObserver){
      fontAttributes=new win.MutationObserver(syncTypography);
      for(const target of [doc.documentElement,doc.body])fontAttributes.observe(target,{attributes:true,attributeFilter:["style","class"]});
    }
    syncTypography();
  }
  function unwatchTypography(){fontObserver?.disconnect();fontObserver=null;fontAttributes?.disconnect();fontAttributes=null;}
  function closeFontMenu(){if(dialog){$("font-menu").hidden=true;$("font").setAttribute("aria-expanded","false");}}
  function updateFeedback(){
    if(!dialog)return;
    setText($("feedback"),feedback);
    $("feedback").dataset.error=String(feedbackError);
    setText($("summary"),scanSummary);
  }
  function getPlan(refresh=false){
    if(refresh||planDirty||!capturePlan){
      capturePlan=isolation.capturePlan?.()||null;planDirty=false;
      if(dialog){
        const names=capturePlan?.autoTags||[];
        setText($("auto-excluded"),"自动排除："+(names.length?names.map(t=>"<"+t+">").join("、"):"未发现可确认的整块删除规则")+(capturePlan?.native?"":"（仅读取全局规则；其他规则可手动排除）"));
      }
    }
    return capturePlan;
  }
  function ensureEngine(){
    if(engineReady)return Promise.resolve();
    if(!enginePending)enginePending=Promise.resolve(isolation.prepareReaderFormat?.()).catch(()=>false).then(()=>{engineReady=true;planDirty=true;latestCache=null;queueFloor();});
    return enginePending;
  }
  let lastControl=null;
  function getControlState(){const s=isolation.snapshot();return {requested:s.requested,active:s.active,pending:s.pending,busy:applying||s.busy,generating:s.generating};}
  function syncStatus(){
    const s=isolation.snapshot();
    reconcileRuntime();
    if(drawer){
      const checkbox=drawer.querySelector(".ft-sr-enabled"),button=drawer.querySelector(".ft-sr-open");
      if(checkbox.checked!==s.requested)checkbox.checked=s.requested;
      if(checkbox.disabled!==(applying||s.busy||s.generating))checkbox.disabled=applying||s.busy||s.generating;
      if(button.hidden!==!s.requested)button.hidden=!s.requested;
      if(button.disabled!==(!s.requested||applying||s.busy))button.disabled=!s.requested||applying||s.busy;
      setText(drawer.querySelector(".ft-sr-drawer-status"),applying||s.busy?"正在应用设置…":s.pending?"设置待同步":s.active?"已开启":s.requested?"尚未生效，打开设置查看原因":"");
    }
    if(dialog){
      setText($("status"),s.reason);
      $("apply").disabled=false;
      if(!dirty){const text=s.tags.join("\n");if($("tags").value!==text)$("tags").value=text;}
      setText($("saved-tags"),"已生效："+s.tags.map(t=>"<"+t+">").join("、"));
      setText($("saved-excluded"),"手动排除："+((s.excludedTags||[]).map(t=>"<"+t+">").join("、")||"无"));
      $("generic-note").hidden=!s.tags.some(genericTag);
      $("enabled").textContent=s.pending?"待同步":s.active?"已启用":s.requested?"未生效":"未启用";
      $("retry").hidden=!s.requested||s.active&&!s.pending;
      $("retry").disabled=applying||s.busy;
      $("retry").textContent=s.pending?"同步隔离标签":"重新验证隔离";
    }
    const control=getControlState(),previous=lastControl;
    if(!previous||Object.keys(control).some(k=>control[k]!==previous[k])){
      lastControl=control;try{onControlChange(control,previous);}catch{}
    }
  }
  // Every tab keeps the exact indexed entries, never titles or display positions.
  const choices=new Set();
  let historyLoaded=false,hasHidden=false,hiddenOnly=false,managing=false,review=null,saving=false,notice="";
  const readingList=()=>hiddenOnly?entries.filter(e=>e.hidden):entries;
  function resetChoices(){choices.clear();review=null;managing=false;}
  function resetHistory(){
    resetChoices();historyLoaded=hasHidden=hiddenOnly=favoriteOnly=false;notice="";page=0;query="";
    if(dialog)$("search").value="";
  }
  async function includeHistory(){
    if(historyLoaded)return;
    historyLoaded=true;
    await rebuild();
  }
  async function filterStories(filter){
    if(saving)return;
    resetChoices();notice="";page=0;query="";$("search").value="";
    favoriteOnly=filter==="favorite";hiddenOnly=filter==="hidden";
    if(!historyLoaded&&(hiddenOnly||favoriteOnly&&favorites.size&&(hasHidden||building)))await includeHistory();
    if(!dialog)return;
    if(hiddenOnly&&!selected?.hidden)select(entries.find(e=>e.hidden));
    else if(!hiddenOnly&&!selected)select(entries[0]);
    else paintDirectory();
  }
  function previewRemoval(list){
    if(saving||building||!list.length)return;
    review=list;page=0;paintDirectory();
  }
  const genericTag=tag=>["details","summary","div","span","article","section","p","think","thinking","reasoning","status","statusblock","table"].includes(tag);
  function drawManagement(pageItems,total){
    $("confirm-box").hidden=!review;
    $("search").parentElement.hidden=!!review;
    $("sort").disabled=!!review;
    for(const id of ["hidden-only","favorites-only","all-stories"])$(id).disabled=saving;
    const busy=saving||building;
    $("manage").hidden=!managing&&!review&&!notice&&!saving;
    setText($("history-status"),saving?"正在保存…":review?"核对所选篇目":notice);
    $("history-status").hidden=managing&&!review;
    $("start-remove").setAttribute("aria-pressed",String(managing));
    $("start-remove").disabled=busy||!!review||(!managing&&!total);
    $("choose-page").hidden=$("review-remove").hidden=!managing||!!review;
    $("cancel-remove").hidden=!managing&&!review;
    $("cancel-remove").disabled=saving;
    if(managing&&!review){
      const all=pageItems.length>0&&pageItems.every(e=>choices.has(e));
      setText($("choose-page"),all?"取消本页":"全选本页");
      $("choose-page").disabled=!pageItems.length;
      $("choose-page").onclick=()=>{
        for(const e of pageItems)if(all)choices.delete(e);else choices.add(e);
        paintDirectory();
      };
      setText($("review-remove"),"删除 "+choices.size+" 篇");
      $("review-remove").disabled=busy||!choices.size;
    }
    if(review){
      const floors=new Set(review.map(e=>e.floor)).size,stars=review.filter(isFavorite).length;
      const hidden=review.filter(e=>e.hidden).length;
      const scope=hidden===review.length?"个隐藏楼层":hidden?"个楼层（含隐藏楼层）":"个普通楼层";
      setText($("confirm-note"),"将从聊天文件永久删除 "+floors+" "+scope+"中的 "+review.length+" 篇小剧场"+(stars?"（含收藏 "+stars+" 篇）":"")+"。只改当前回复，保留楼层和其他版本。操作不可逆，建议先备份聊天。"+(review.some(e=>genericTag(e.tag))?"请核对通用标签是否误收了状态栏等内容。":""));
      $("confirm-remove").disabled=busy;
    }
  }
  async function commitRemoval(){
    if(!review||saving||building||!dialog)return;
    const local=dialog,batch=review,key=activeChatKey,epoch=buildEpoch;
    const valid=()=>!disposed&&dialog===local&&batch===review&&epoch===buildEpoch&&currentKey()===key&&
      !applying&&!isGenerating()&&!isolation.snapshot().busy&&indexTags===isolation.snapshot().tags.join(",")+"|"+(getPlan(true)?.key||"");
    saving=true;paintDirectory();
    let result="",error=false;
    try{
      const host=await loadHost();
      if(!valid())throw new Error("聊天或设置已变化，或正在生成，请稍后重新选择。");
      const n=await deleteStories(batch,{context:ctx,host,doc,authorized:valid,tags:isolation.snapshot().tags,plan:getPlan()});
      result="已从 "+n+" 个楼层删除 "+batch.length+" 篇小剧场。";
      latestCache=null;queueFloor();
    }catch(err){error=true;result=String(err?.message||"未能删除，请重新打开聊天核对。");}
    finally{saving=false;}
    if(dialog!==local||currentKey()!==key){if(dialog)paintDirectory();return;}
    resetChoices();notice=error?result:"";
    if(error)win.toastr?.warning?.(result);else win.toastr?.success?.(result);
    await rebuild();
  }
  function closeDirectory(){if(!saving)resetChoices();directory=false;if(dialog){$("dir-pane").hidden=true;$("dir-backdrop").hidden=true;$("directory").setAttribute("aria-expanded","false");$("position").setAttribute("aria-expanded","false");}}
  function paintDirectory(){
    if(!dialog)return;
    setText($("progress"),(building?"收录中 · ":"")+entries.length+" 篇"+(malformed?" · "+malformed+" 楼标签异常，原文保留":""));$("progress").classList.toggle("ft-sr-live-count",!building&&!malformed);
    const reading=readingList(),pos=reading.indexOf(selected);
    setText($("position"),(pos>=0?pos+1:0)+" / "+reading.length);
    $("prev").disabled=pos<=0;$("next").disabled=pos<0||pos>=reading.length-1;
    syncFavoriteUi();
    if(!directory)return;
    const q=query.trim().toLowerCase(), eligible=favoriteOnly?entries.filter(isFavorite):reading, filtered=q?eligible.filter(e=>("#"+e.floor+" "+e.title+" "+e.tag).toLowerCase().includes(q)):eligible;
    const matches=review||(newestFirst?filtered:[...filtered].sort((a,b)=>a.floor-b.floor||a.part-b.part));
    const max=Math.max(0,Math.ceil(matches.length/PAGE)-1);page=Math.min(page,max);
    const list=$("list");list.replaceChildren();
    const pageItems=matches.slice(page*PAGE,(page+1)*PAGE);
    drawManagement(pageItems,matches.length);
    for(const entry of pageItems){
      const row=el("div",undefined,"ft-sr-list-row"),fav=isFavorite(entry);
      const b=el("button",undefined,"ft-sr-list-title");b.type="button";
      const name=entry.title||"番外 "+entry.part,top=el("span",undefined,"ft-sr-list-top"),floor=el("span","#"+entry.floor+(entry.partTotal>1?"·"+entry.part:""),"ft-sr-list-floor"),nameEl=el("span",name,"ft-sr-list-name");
      top.append(floor,nameEl);b.append(top);b.title="#"+entry.floor+" · "+name;b.dataset.selected=String(entry===selected);row.dataset.selected=b.dataset.selected;
      const meta=[review?"<"+entry.tag+">":"",entry.partTotal>1?"第 "+entry.part+"/"+entry.partTotal+" 篇":"",entry.hidden?(hiddenOnly&&!review?"":"已隐藏"):entry.floor===entries[0]?.floor?"本轮":""].filter(Boolean).join(" · ");
      if(meta)b.append(el("small",meta,"ft-sr-list-meta"));
      if(review){
        const excerpt=sliceStoryText(entry.rawRef,entry.start,Math.min(entry.end,entry.start+400),entry.excluded)
          .replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim().slice(0,70);
        if(excerpt)b.append(el("small",excerpt,"ft-sr-list-meta"));
        b.disabled=true;row.append(b);list.append(row);continue;
      }
      if(managing){
        const check=el("input");check.type="checkbox";check.checked=choices.has(entry);
        check.setAttribute("aria-label","选择 "+b.title);
        check.onchange=()=>{
          if(check.checked)choices.add(entry);else choices.delete(entry);
          drawManagement(pageItems,matches.length);
        };
        b.onclick=()=>check.click();row.append(check,b);list.append(row);continue;
      }
      b.onclick=()=>{closeDirectory();select(entry);};
      const star=el("button",undefined,"ft-sr-list-star");star.type="button";star.title=fav?"取消收藏":"收藏";star.setAttribute("aria-label",star.title);star.setAttribute("aria-pressed",String(fav));star.innerHTML=uiIcon("star");
      star.onclick=()=>toggleFavorite(entry);row.append(b,star);
      const del=el("button",undefined,"ft-sr-list-star ft-sr-remove");
      del.type="button";del.title="永久删除 "+b.title;del.setAttribute("aria-label",del.title);
      del.innerHTML=uiIcon("trash");del.onclick=()=>previewRemoval([entry]);row.append(del);
      list.append(row);
    }
    if(!matches.length)list.append(el("small",building?"正在收录…":hiddenOnly&&!query?"隐藏的角色楼层中没有匹配的小剧场":favoriteOnly&&!query?"还没有收藏的番外":"没有匹配的篇目","ft-sr-list-empty"));
    setText($("page"),(page+1)+" / "+(max+1));
    $("page-prev").disabled=page===0;$("page-next").disabled=page>=max;
  }
  function samePick(a,b){return !!(a&&b&&a.floor===b.floor&&a.swipe===b.swipe&&a.start===b.start&&a.end===b.end&&a.rawRef===b.rawRef);}
  function select(entry){
    clearFrame();selected=entry||null;
    if(!dialog)return;
    const title=$("title"),mobileTitle=$("mobile-title"),host=$("content"),parts=$("parts");
    parts.replaceChildren();parts.hidden=true;mobileTitle.hidden=true;setText(mobileTitle,"");
    if(!entry){setText(title,openTab==="settings"?"番外阅读器设置":"番外阅读器");title.title=title.textContent;setText($("meta"),building?"正在收录历史番外…":hiddenOnly?"已隐藏 · 0 篇":"当前聊天没有匹配的番外");$("empty").hidden=false;setText($("empty"),building?"正在读取原始消息…":hiddenOnly?"没有匹配的隐藏小剧场，可在目录切回「全部」。":scanSummary||"请在设置中确认捕获标签。");paintDirectory();return;}
    const m=chat()?.[entry.floor];
    if(!m||m.swipe_id!==entry.swipe||m.mes!==entry.rawRef||entry.hidden!==hiddenStory(m)){setText($("meta"),"消息已修改，正在更新…");scheduleRebuild();return;}
    const name=entry.title||"番外 "+entry.part;
    setText(title,openTab==="settings"?"番外阅读器设置":name);title.title=title.textContent;
    setText(mobileTitle,name);mobileTitle.hidden=false;
    $("empty").hidden=true;
    const sameFloor=entries.filter(e=>e.floor===entry.floor);
    const meta=(entry.hidden?"已隐藏 · ":"")+"第 #"+entry.floor+" 楼"+(sameFloor.length>1?" · 第 "+entry.part+"/"+sameFloor.length+" 篇":"")+(m.name?" · "+m.name:"");
    setText($("meta"),meta);$("meta").title=meta;
    if(sameFloor.length>1){parts.hidden=false;for(const part of sameFloor){const b=el("button",String(part.part));b.type="button";b.title=part.title||"本楼番外 "+part.part;b.dataset.selected=String(part===entry);b.onclick=()=>select(part);parts.append(b);}}
    if(openTab!=="read"){paintDirectory();return;}
    const live=chat()||[];let depth=0;for(let i=entry.floor+1;i<live.length;i++)if(!live[i]?.is_system)depth++;
    const rich=mode==="rich";
    const raw=selectStorySource(m,entry,r=>isolation.readerFormat(r,{name:m.name,depth}),isolation.snapshot().tags,rich);
    const st=win.getComputedStyle(dialog),root=win.getComputedStyle(doc.documentElement);
    const theme={fg:root.getPropertyValue("--SmartThemeBodyColor").trim()||st.color,bg:st.backgroundColor,accent:root.getPropertyValue("--SmartThemeQuoteColor").trim()||st.color};
    // Sandbox still forbids all script and navigation; same-origin alone gives
    // the parent read/write access for live typography and scroll restoration.
    frame=el("iframe");frame.title="番外正文";frame.setAttribute("sandbox","allow-same-origin");frame.setAttribute("referrerpolicy","no-referrer");
    const currentFrame=frame;frameKey=entryScrollKey(entry);lastFontSignature="";
    currentFrame.onload=()=>{if(frame!==currentFrame)return;lastFontSignature="";syncTypography();try{const scroller=currentFrame.contentDocument.scrollingElement,saved=scrollMemory.get(frameKey);if(saved>0&&scroller&&scroller.scrollTop===0)scroller.scrollTop=saved;}catch{}};
    frame.srcdoc=makeStoryDocument(doc,raw,{rich,theme,fontSize:parseFloat(win.getComputedStyle(dialog).fontSize)||15,scale:fontScale,displayTitle:entry.title});host.append(frame);
    paintDirectory();
  }
  async function rebuild({latest=false}={}){
    if(!dialog||disposed)return;
    const ticket=++buildEpoch;await ensureEngine();
    if(ticket!==buildEpoch||!dialog||disposed)return;
    const c=chat(),key=currentKey(),tags=isolation.snapshot().tags,plan=getPlan(true),keyTags=tags.join(",")+"|"+(plan?.key||"");
    if(!index||indexTags!==keyTags||activeChatKey!==key){index=createStoryIndex(tags,plan);indexTags=keyTags;}
    if(activeChatKey!==null&&activeChatKey!==key)resetHistory();
    activeChatKey=key;loadFavorites(key);favoriteCount=hiddenCount=0;resetChoices();hasHidden=false;
    const previous=latest?null:selected;entries=[];malformed=0;malformedFloors.clear();building=true;scanSummary="正在收录历史消息…";updateFeedback();clearFrame();selected=null;paintDirectory();
    if(!c){building=false;scanSummary="未读取到宿主聊天数据，请打开一段聊天后重试。";updateFeedback();select(null);return;}
    // Snapshot once. Some host adapters return a fresh array on every call.
    // Only a real chat-key change or a newer rebuild cancels this scan.
    const snapshot=Array.from(c),out=[];let malformedCount=0,actors=0,excludedCount=0,latestSkipped=0;const last=latestActor(snapshot);
    let batchStart=win.performance?.now?.()??Date.now();
    for(let i=snapshot.length-1;i>=0;i--){
      if(ticket!==buildEpoch||!dialog||disposed)return;
      const message=snapshot[i];
      const hidden=message?.is_system===true;
      if(hidden)hasHidden=true;
      // Skip before touching .mes or building an index for a hidden floor.
      if(!hidden||(historyLoaded&&hiddenStory(message))){
        if(isStoryMessage(message))actors++;
        const data=index.get(message);excludedCount+=data.excludedCount||0;if(i===last)latestSkipped=data.excludedCount||0;if(data.malformed){malformedCount++;malformedFloors.add(i);}
        for(let j=0;j<data.parts.length;j++)out.push({...data.parts[j],floor:i,part:j+1,partTotal:data.parts.length,swipe:message.swipe_id,rawRef:message.mes,hidden,owner:message});
      }
      if(i%24===0||(win.performance?.now?.()??Date.now())-batchStart>=10){
        await new Promise(resolve=>win.setTimeout(resolve,0));
        if(ticket!==buildEpoch||!dialog||disposed)return;
        const liveKey=currentKey();if(key!=null&&liveKey!=null&&key!==liveKey){scheduleRebuild();return;}
        batchStart=win.performance?.now?.()??Date.now();
      }
    }
    if(ticket!==buildEpoch||!dialog)return;
    entries=out;malformed=malformedCount;building=false;refreshDirectoryCounts();
    scanSummary="已检查 "+snapshot.length+" 楼（角色消息 "+actors+" 条），收录 "+entries.length+" 篇"+(excludedCount?"；跳过 "+excludedCount+" 个排除区块":"")+(malformed?"；"+malformed+" 楼标签异常":"")+"。";
    if(last>=0){
      const latestEntries=out.filter(e=>e.floor===last),raw=snapshot[last].mes;
      const counts=new Map();for(const e of latestEntries)counts.set(e.tag,(counts.get(e.tag)||0)+1);
      scanSummary+=" 最新角色楼层 #"+last+"："+tags.map(t=>{
        const count=counts.get(t)||0;
        if(count)return "<"+t+"> "+count+" 篇";
        const exists=new RegExp("<"+storyLeafTags([t])[0]+"(?=[\\s/>])","iu").test(raw);
        return "<"+t+"> "+(exists?"有原始标签，未形成完整可收录篇目":"原始消息未找到");
      }).join("；")+(latestSkipped?"；本楼已排除 "+latestSkipped+" 个区块":"")+"。";
    }
    if(hasHidden&&!historyLoaded)scanSummary+=" 隐藏楼层未加载，请在目录点「已隐藏」。";
    const reading=readingList();
    updateFeedback();select(reading.find(e=>samePick(e,previous))||reading[0]);paintDirectory();
    const state=isolation.snapshot();if(state.requested&&state.active&&state.pending&&!applying)queueAutomatic();
  }
  function scheduleRebuild(latest=false){
    if(!dialog||disposed||applying)return;
    ++buildEpoch;
    if(pending!==null)win.clearTimeout(pending);
    pending=win.setTimeout(()=>{pending=null;void rebuild({latest});},100);
  }
  function updateOne(id,{latest=false}={}){
    if(!dialog||disposed||applying)return;
    const c=chat(),key=currentKey(),n=Number(id?.messageId??id?.mesid??id),plan=getPlan();
    if(indexTags!==isolation.snapshot().tags.join(",")+"|"+(plan?.key||"")){scheduleRebuild(latest);return;}
    if(!c||!index||building||pending!==null||key!==activeChatKey||id==null||!Number.isInteger(n)||n<0||!c[n]){scheduleRebuild(latest);return;}
    const msg=c[n],old=entries.filter(e=>e.floor===n),hidden=msg.is_system===true;
    if(hidden)hasHidden=true;
    const data=hidden&&(!historyLoaded||!hiddenStory(msg))?{parts:[]}:index.get(msg);
    if(data.malformed)malformedFloors.add(n);else malformedFloors.delete(n);
    malformed=malformedFloors.size;
    const next=data.parts.map((p,j)=>({...p,floor:n,part:j+1,partTotal:data.parts.length,swipe:msg.swipe_id,rawRef:msg.mes,hidden,owner:msg}));
    if(!latest&&old.length===next.length&&old.every((e,j)=>samePick(e,next[j])&&e.hidden===hidden&&e.owner===msg)){paintDirectory();return;}
    if(old.some(e=>choices.has(e)||review?.includes(e)))resetChoices();
    const previous=selected;
    entries=entries.filter(e=>e.floor!==n).concat(next).sort((a,b)=>b.floor-a.floor||a.part-b.part);refreshDirectoryCounts();
    scanSummary="当前 "+c.length+" 楼，已收录 "+entries.length+" 篇"+(malformed?"；"+malformed+" 楼标签异常":"")+"。";updateFeedback();
    if(hiddenOnly&&!hidden){if(previous?.floor===n)select(readingList()[0]);else paintDirectory();return;}
    if(latest&&next.length)select(next[0]);
    else if(!previous||previous.floor===n)select(next.find(e=>samePick(e,previous))||next.find(e=>e.part===previous?.part)||readingList()[0]);
    else paintDirectory();
  }
  function latestActor(c){for(let i=(c?.length||0)-1;i>=0;i--)if(!c[i]?.is_system&&isStoryMessage(c[i]))return i;return -1;}
  function resetTailGuard(){tailGuard=null;}
  function clockNow(){return typeof win.performance?.now==="function"?win.performance.now():Date.now();}
  function isTailYielded(target){
    return !!tailGuard&&tailGuard.yielded&&tailGuard.target===target&&
      !!floorButton&&floorButton.parentElement===target&&
      target.lastChild===tailGuard.node&&tailGuard.node!==floorButton;
  }
  function isFloorEntrySettled(target){
    return !!floorButton&&floorButton.parentElement===target&&(target.lastChild===floorButton||isTailYielded(target));
  }
  function removeFloor(){resetTailGuard();floorButton?.remove();floorButton=null;}
  function observeFloorMount(row=null,block=null,target=null){
    if(!observer||!chatHost||(floorRow===row&&floorBlock===block&&floorTarget===target))return;
    resetTailGuard();floorRow=row;floorBlock=block;floorTarget=target;
    observer.disconnect();
    // Only direct child mutations on the existing chat root and latest floor.
    // No whole-chat subtree observer, no polling, and no extra observer instance.
    for(const node of new Set([chatHost,row,block,target]))if(node)observer.observe(node,{childList:true});
  }
  function removeFab(){fab?.remove();fab=null;}
  function placeFab(){
    if(!fab)return;
    const saved=pref.get("sidestoryFabPosition",null);
    if(!saved||!Number.isFinite(saved.left)||!Number.isFinite(saved.top))return;
    const w=fab.offsetWidth||46,h=fab.offsetHeight||46;
    fab.style.left=Math.max(6,Math.min(win.innerWidth-w-6,saved.left))+"px";
    fab.style.top=Math.max(6,Math.min(win.innerHeight-h-6,saved.top))+"px";
    fab.style.right="auto";fab.style.bottom="auto";
  }
  function mountFab(){
    if(fab)return;
    fab=el("button",undefined,"ft-sr-fab");fab.id="ft-sidestory-fab";fab.type="button";fab.innerHTML=icon("book-open")+'<span hidden></span>';doc.body.append(fab);placeFab();
    let drag=null,ignoreClick=false;
    fab.addEventListener("pointerdown",e=>{if(e.button!==0)return;const r=fab.getBoundingClientRect();drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:r.left,top:r.top,moved:false};fab.setPointerCapture?.(e.pointerId);});
    fab.addEventListener("pointermove",e=>{if(!drag||drag.id!==e.pointerId)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(!drag.moved&&Math.hypot(dx,dy)<5)return;drag.moved=true;fab.style.left=Math.max(6,Math.min(win.innerWidth-fab.offsetWidth-6,drag.left+dx))+"px";fab.style.top=Math.max(6,Math.min(win.innerHeight-fab.offsetHeight-6,drag.top+dy))+"px";fab.style.right="auto";fab.style.bottom="auto";});
    const end=e=>{if(!drag||drag.id!==e.pointerId)return;if(drag.moved){ignoreClick=true;const r=fab.getBoundingClientRect();pref.set("sidestoryFabPosition",{left:r.left,top:r.top});win.setTimeout(()=>{ignoreClick=false;},0);}drag=null;};
    fab.addEventListener("pointerup",end);fab.addEventListener("pointercancel",end);
    fab.onclick=e=>{e.preventDefault();if(!ignoreClick)openLatest();};
  }
  function openLatest(){hiddenOnly=false;favoriteOnly=false;resetChoices();seenLatest=latestNotice;open({latest:true});updateFloor();}
  function updateFloor(){
    if(disposed||!enabled()){removeFloor();removeFab();return;}
    const host=doc.getElementById("chat"),c=chat(),i=latestActor(c);
    const m=i>=0?c[i]:null,tags=isolation.snapshot().tags,gen=isGenerating();
    if(m&&!engineReady)void ensureEngine();
    const plan=m?getPlan():null,tagKey=tags.join(",")+"|"+(plan?.key||"");
    if(m&&!gen&&(!latestCache||latestCache.raw!==m.mes||latestCache.swipe!==m.swipe_id||latestCache.key!==tagKey))
      latestCache={raw:m.mes,swipe:m.swipe_id,key:tagKey,count:indexMessage(m,tags,plan).parts.length,hash:favoriteHash(m.mes)};
    const count=m&&!gen?latestCache?.count||0:0;
    latestNotice=count?currentKey()+"|"+i+"|"+m.swipe_id+"|"+latestCache.hash:null;
    if(dialog&&openTab==="read")seenLatest=latestNotice;
    const unread=!!latestNotice&&latestNotice!==seenLatest;
    if(entryMode==="fab"){
      removeFloor();mountFab();const badge=fab.querySelector("span");badge.hidden=!count;setText(badge,String(count));if(fab.dataset.unread!==String(unread))fab.dataset.unread=String(unread);
      fab.title=gen?"番外生成中":count?"本轮 "+count+" 篇番外"+(unread?" · 待读":""):"番外阅读器";fab.setAttribute("aria-label",fab.title);
      return;
    }
    removeFab();
    if(!host||i<0){observeFloorMount();removeFloor();return;}
    const row=host.querySelector('.mes[mesid="'+i+'"]');
    const block=row?.querySelector(".mes_block")||row;
    // The entry belongs to the rendered message body, never to the swipe/control row.
    const target=block?.querySelector(":scope > .mes_text")||block?.querySelector(".mes_text")||null;
    observeFloorMount(row,block,target);
    if(!target){removeFloor();return;}
    if(!floorButton){
      floorButton=el("button",undefined,"ft-sr-floor-entry");floorButton.id="ft-sidestory-floor-entry";floorButton.type="button";
      floorButton.innerHTML='<span class="ft-sr-entry-left"><span class="ft-sr-entry-mark" aria-hidden="true">'+uiIcon("book-open")+'</span><span class="ft-sr-entry-title"></span></span><span class="ft-sr-entry-right"><span class="ft-sr-entry-badge" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5L10 17.5L19 7.5"/></svg><span>待读</span></span><small class="ft-sr-entry-count"></small><span class="ft-sr-entry-arrow">'+uiIcon("chevron-right")+'</span></span>';
      floorButton.onclick=e=>{e.preventDefault();e.stopPropagation();openLatest();};
    }
    if(floorButton.parentElement!==target){
      resetTailGuard();
      // A host may clone the old rendered body. Discard its inert copy before moving our live entry.
      const stale=target.querySelector(":scope > #ft-sidestory-floor-entry");
      if(stale&&stale!==floorButton)stale.remove();
      target.append(floorButton);
    }else if(target.lastChild!==floorButton&&!isTailYielded(target)){
      // Yield lastChild to third-party footer bars that keep re-pinning themselves,
      // preventing an infinite DOM ping-pong loop that blocks clicks on both buttons.
      const tail=target.lastChild,now=clockNow();
      if(tailGuard&&tailGuard.target===target&&tailGuard.node===tail&&now-tailGuard.at<=1500){
        tailGuard.count++;tailGuard.at=now;
        if(tailGuard.count>=2)tailGuard.yielded=true;
      }else{
        tailGuard={target,node:tail,at:now,count:1,yielded:false};
      }
      if(!tailGuard.yielded){
        const stale=target.querySelector(":scope > #ft-sidestory-floor-entry");
        if(stale&&stale!==floorButton)stale.remove();
        target.append(floorButton);
      }
    }
    setText(floorButton.querySelector(".ft-sr-entry-title"),gen?"番外准备中…":count?"本轮番外":"往期番外");
    const countEl=floorButton.querySelector(".ft-sr-entry-count");
    setText(countEl,gen?"完成后自动收录":count?count+" 篇":"");
    if(countEl.hidden!==(!gen&&!count))countEl.hidden=!gen&&!count;
    const badge=floorButton.querySelector(".ft-sr-entry-badge"),state=gen?"generating":count?(unread?"ready":"idle"):"archive";
    if(badge.hidden!==!unread)badge.hidden=!unread;
    if(floorButton.dataset.state!==state)floorButton.dataset.state=state;
    if(floorButton.dataset.ready!==String(count>0))floorButton.dataset.ready=String(count>0);
    if(floorButton.dataset.unread!==String(unread))floorButton.dataset.unread=String(unread);
    const label=gen?"番外生成中，点击浏览往期":count?"打开本轮番外 · "+count+" 篇"+(unread?" · 待读":""):"打开往期番外";
    if(floorButton.getAttribute("aria-label")!==label)floorButton.setAttribute("aria-label",label);
    if(floorButton.title!==label)floorButton.title=label;
  }
  function queueFloor(){
    if(disposed||!enabled()||floorTimer!==null)return;
    floorTimer=win.setTimeout(()=>{floorTimer=null;updateFloor();},80);
  }
  function observeChat(){
    const host=doc.getElementById("chat");
    if(host===chatHost)return;
    observer?.disconnect();observer=null;chatHost=host;floorRow=floorBlock=floorTarget=null;
    if(host&&win.MutationObserver&&enabled()&&entryMode==="floor"){
      observer=new win.MutationObserver(records=>{
        if(records.some(r=>{
          if(r.target===chatHost)return [...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&n.classList?.contains("mes"));
          // Host generation already has a completion event; avoid re-inserting on every token.
          if(generating)return false;
          if(r.target===floorTarget)return !!floorButton&&!isFloorEntrySettled(floorTarget);
          if(r.target===floorRow||r.target===floorBlock)return !floorTarget||!floorRow?.contains(floorTarget);
          return false;
        }))queueFloor();
      });
      observer.observe(host,{childList:true});
    }
  }
  function reconcileRuntime(){
    const on=!disposed&&enabled();
    if(on===runtimeEnabled)return;
    runtimeEnabled=on;
    if(on){bindEvents();observeChat();queueFloor();win.addEventListener("resize",placeFab);}
    else{
      close();deferredAuto=false;generating=false;seenLatest=null;latestNotice=null;
      for(const off of eventCleanups.splice(0))off();source=null;observer?.disconnect();observer=null;chatHost=null;floorRow=floorBlock=floorTarget=null;resetTailGuard();
      if(floorTimer!==null){win.clearTimeout(floorTimer);floorTimer=null;}
      win.removeEventListener("resize",placeFab);removeFloor();removeFab();latestCache=null;index=null;
    }
  }
  function bindEvents(){
    if(!enabled())return;
    const c=ctx(),next=c?.eventSource,et=c?.eventTypes||c?.event_types||{};
    if(next===source)return;
    for(const off of eventCleanups.splice(0))off();source=next;
    if(!source?.on)return;
    const bind=(key,fallback,fn)=>{const e=et[key]||fallback,off=source.on(e,fn);const src=source;eventCleanups.push(()=>{try{if(typeof off==="function")off();else(src.removeListener||src.off)?.call(src,e,fn);}catch{}});};
    bind("CHAT_CHANGED","chat_id_changed",()=>{resetHistory();resetTailGuard();generating=false;latestCache=null;planDirty=true;observeChat();queueFloor();scheduleRebuild(true);});
    bind("GENERATION_STARTED","generation_started",(type,opts,dry)=>{if(dry||opts?.dryRun||opts?.quiet_prompt||["quiet","impersonate"].includes(type))return;generating=true;queueFloor();});
    const done=()=>{generating=false;planDirty=true;queueFloor();updateOne(latestActor(chat()),{latest:true});if(deferredAuto)queueAutomatic();};
    bind("GENERATION_ENDED","generation_ended",done);bind("GENERATION_STOPPED","generation_stopped",done);
    for(const [key,fallback] of [["MESSAGE_EDITED","message_edited"],["MESSAGE_UPDATED","message_updated"],["MESSAGE_SWIPED","message_swiped"],["CHARACTER_MESSAGE_RENDERED","character_message_rendered"]])
      bind(key,fallback,id=>{if(!isGenerating()){queueFloor();updateOne(id);}});
    bind("MESSAGE_DELETED","message_deleted",()=>{queueFloor();scheduleRebuild();});
  }
  function showTab(which){
    openTab=which;dialog.dataset.tab=which;closeFontMenu();$("read-pane").hidden=which!=="read";$("settings-pane").hidden=which!=="settings";
    $("settings-tab").hidden=which==="settings";$("read-tab").hidden=which==="read";
    $("directory").hidden=which!=="read";$("font").hidden=which!=="read";$("favorite").hidden=which!=="read";
    if(which==="settings"){clearFrame();closeDirectory();setText($("title"),"番外阅读器设置");}else{seenLatest=latestNotice;select(selected);queueFloor();}syncTypography();
  }
  function queueAutomatic(){
    if(disposed)return;
    const state=isolation.snapshot();
    if(!state.requested){deferredAuto=false;return;}
    if(applying||state.busy||isGenerating()){deferredAuto=true;return;}
    deferredAuto=false;
    if(state.active&&!state.pending)return;
    void apply(true,{auto:true});
  }
  async function applyTags(){
    if(!dialog||disposed||!enabled())return;
    const raw=$("tags").value;
    const result=isolation.saveCaptureTags(raw);
    feedback=result.message;feedbackError=!result.ok||!result.persisted||!!result.rejected?.length;
    if(!result.ok){dirty=true;draftTags=raw;updateFeedback();syncStatus();return;}
    dirty=false;draftTags=null;latestCache=null;planDirty=true;syncStatus();updateFeedback();queueFloor();
    // Capture and its result are independent of native regex registration.
    // Index even if the host is editing, generating, or validating isolation.
    await rebuild({latest:true});
    if(disposed)return;
    if(isolation.snapshot().requested&&isGenerating()){feedback+=" 生成完成后自动安装消除正则。";updateFeedback();}
    queueAutomatic();
  }
  async function apply(enabled,{auto=false}={}){
    if(applying||disposed)return;
    if(dirty&&!auto&&enabled&&dialog){feedback="请先应用修改后的标签，再调整隔离。";feedbackError=true;updateFeedback();return;}
    const local=dialog;
    applying=true;let succeeded=false;syncStatus();
    try{
      const result=await isolation.apply({enabled,nextTags:isolation.snapshot().tags});
      if(disposed)return;
      succeeded=result.ok;
      if(!auto){feedback=result.ok?result.message:"隔离未生效："+result.message;feedbackError=!result.ok;if(!result.ok)win.toastr?.warning?.(result.message);}
      else if(!result.ok){feedback+=" 隔离待同步："+result.message;feedbackError=true;}else{feedback+=" 正文与 AI 上下文消除正则已安装。";feedbackError=false;}
      // A host reload can replace the chat array. Keep the reader open.
      if(dialog&&result.ok)await rebuild({latest:true});
    }catch(err){feedback+=(auto?" 隔离待同步：":"隔离操作失败：")+String(err?.message||err);feedbackError=true;win.toastr?.warning?.(feedback);}
    finally{applying=false;syncStatus();if(dialog){updateFeedback();if(dialog!==local)scheduleRebuild(true);}queueFloor();if(deferredAuto||(succeeded&&isolation.snapshot().pending))queueAutomatic();}
  }
  function open({tab="read",latest=false}={}){
    if(disposed||!enabled())return false;
    if(dialog?.isConnected){showTab(tab);if(latest)void rebuild({latest:true});dialog.focus();return true;}
    doc.getElementById(READER_ID)?.remove();
    dialog=el("dialog");dialog.id=READER_ID;dialog.className="ft-sr-dialog";dialog.setAttribute("aria-label","番外阅读器");
    dialog.innerHTML=`
      <div class="ft-sr-head"><strong class="ft-sr-head-title"><span class="ft-sr-head-mark">${uiIcon("book-open")}</span><span data-sr="title">番外阅读器</span><span class="ft-sr-mobile-brand">番外阅读器</span></strong><div class="ft-sr-actions">
      ${btn("favorite","star","收藏本篇番外")}${btn("font","text-height","切换阅读字号")}${btn("directory","list","番外目录")}${btn("settings-tab","gear","设置")}${btn("read-tab","book-open","返回阅读")}${btn("close","xmark","关闭")}</div></div>
      <span class="ft-sr-font-probe" data-sr="font-probe" aria-hidden="true"></span>
      <div class="ft-sr-font-menu" data-sr="font-menu" hidden><label>阅读字号 <select data-sr="quick-size" aria-label="阅读字号">${READING_SCALE_OPTIONS}</select></label></div>
      <div class="ft-sr-pane" data-sr="read-pane">
        <div class="ft-sr-nav"><div class="ft-sr-meta"><small data-sr="meta">当前对话</small><small class="ft-sr-live-count" data-sr="progress" role="status"></small></div><div class="ft-sr-actions">${btn("prev","chevron-left","上一篇")}<button type="button" data-sr="position" title="打开目录" aria-expanded="false" aria-controls="ft-sr-directory">0 / 0</button>${btn("next","chevron-right","下一篇")}</div></div>
        <div class="ft-sr-parts" data-sr="parts" hidden></div>
        <strong class="ft-sr-mobile-title" data-sr="mobile-title" hidden></strong>
        <div class="ft-sr-stage"><div data-sr="content" class="ft-sr-content"><div data-sr="empty" class="ft-sr-empty"></div></div>
          <div data-sr="dir-backdrop" class="ft-sr-directory-backdrop" hidden></div><aside id="ft-sr-directory" data-sr="dir-pane" class="ft-sr-directory" hidden aria-label="番外目录"><div class="ft-sr-nav ft-sr-directory-head"><div class="ft-sr-filters"><button type="button" data-sr="all-stories" aria-pressed="true">全部</button><button type="button" data-sr="favorites-only" aria-pressed="false">已收藏 0</button><button type="button" data-sr="hidden-only" aria-pressed="false">已隐藏</button></div><div class="ft-sr-actions">${btn("start-remove","checklist","批量选择")}${btn("sort","sort","切换顺序")}${btn("dir-close","xmark","关闭目录")}</div></div>
            <div class="ft-sr-search-wrap"><span class="ft-sr-search-icon">${uiIcon("search")}</span><input type="search" data-sr="search" aria-label="搜索楼层、标题或标签" placeholder="搜索楼层、标题或标签" autocomplete="off"></div>
            <div class="ft-sr-management" data-sr="manage" hidden>
              <span role="status" data-sr="history-status"></span>
              <button type="button" data-sr="choose-page" hidden>全选本页</button>
              <button type="button" data-sr="review-remove" hidden>删除</button>
              <button type="button" data-sr="cancel-remove" hidden>取消</button>
            </div>
            <div data-sr="list" class="ft-sr-list"></div>
            <div class="ft-sr-management" data-sr="confirm-box" hidden>
              <span data-sr="confirm-note"></span><button type="button" data-sr="confirm-remove">确认永久删除</button>
            </div>
            <div class="ft-sr-nav ft-sr-directory-footer">${btn("page-prev","chevron-left","上一页")}<span data-sr="page"></span>${btn("page-next","chevron-right","下一页")}</div>
          </aside></div>
      </div>
      <div data-sr="settings-pane" class="ft-sr-pane ft-sr-settings" hidden>
        <section><strong class="ft-sr-card-title">阅读窗与入口</strong>
          <label class="ft-sr-setting-row"><span><b>阅读入口位置</b><small>二选一，生成新番外后显示本轮篇数。</small></span><select data-sr="entry-mode"><option value="floor">最新楼层底部</option><option value="fab">全局悬浮球</option></select></label>
          <label class="ft-sr-setting-row"><span><b>阅读字号</b><small>默认跟随酒馆字体比例；可独立缩小或放大正文，最小 12px。顶栏也能直接调节。</small></span><select data-sr="size">${READING_SCALE_OPTIONS}</select></label>
          <label class="ft-sr-setting-row"><span><b>阅读模式</b><small>安全静态美化或轻量文字阅读。</small></span><select data-sr="mode"><option value="rich">原版美化</option><option value="light">轻量阅读</option></select></label>
        </section>
        <section><strong class="ft-sr-card-title">捕获标签与历史收录</strong><small>每行一个标签，也支持逗号分隔。填写 section &gt; details 可限定父子结构。功能开启时，应用标签同步正文与上下文消除正则。</small>
          <textarea data-sr="tags" rows="3" aria-label="捕获标签" placeholder="sidestory&#10;section &gt; details&#10;小剧场" autocomplete="off" spellcheck="false"></textarea>
          <div class="ft-sr-actions"><button type="button" class="ft-sr-primary" data-sr="apply">应用标签</button><button type="button" data-sr="detect">识别近期标签</button><button type="button" data-sr="rescan">重新收录历史</button></div>
          <div class="ft-sr-saved" data-sr="saved-tags"></div>
          <div class="ft-sr-note" data-sr="auto-excluded" role="status"></div>
          <label><small>排除外层标签（可选）：其内部即使有捕获标签也不收录。如 branches；每行一个，或逗号分隔。</small><textarea data-sr="excluded-tags" rows="1" aria-label="排除外层标签" placeholder="branches" autocomplete="off" spellcheck="false"></textarea></label>
          <div class="ft-sr-actions"><button type="button" data-sr="apply-excluded">应用排除</button><small data-sr="saved-excluded"></small></div>
          <small data-sr="generic-note" hidden>注意：details 等通用标签可能也包含状态栏或普通折叠内容；开启隔离会同时剔除匹配的全部完整标签，请仅填写确实用于番外的标签。</small>
          <div data-sr="suggest" class="ft-sr-note"></div><div data-sr="feedback" class="ft-sr-status" role="status"></div><div data-sr="summary" class="ft-sr-note" role="status"></div>
        </section>
        <section><div class="ft-sr-card-head"><strong class="ft-sr-card-title">性能优化 · 番外隔离</strong><small data-sr="enabled"></small></div>
          <small>开启后，小剧场不会在聊天正文中重复渲染，而是在阅读窗里按篇加载，减轻长聊天的卡顿、发热与内存压力。内置正则也会从发给 AI 的历史消息中剔除匹配的番外，减少输入 Token；AI 不会记住被排除的番外内容。关闭阅读窗会释放已打开的篇目。单独阅读不会改动原始记录，关闭隔离即可恢复显示。在目录中确认永久删除的内容无法恢复。</small>
          <div data-sr="status" class="ft-sr-status" role="status"></div>
          <div class="ft-sr-actions"><button type="button" data-sr="retry" hidden>重新验证隔离</button></div>
          <small>未验证通过会明确提示，不能算性能优化已生效。代码示例及异常未闭合最终文本不剔除。</small>
        </section>
        <section><strong class="ft-sr-card-title">番外导出与收藏</strong><small data-sr="favorite-stats"></small><div class="ft-sr-actions"><button type="button" data-sr="export-fav">导出收藏 (.txt)</button><button type="button" data-sr="export-all">导出全部 (.txt)</button><button type="button" data-sr="clear-fav">清空本对话收藏</button></div></section></div>`;
    doc.body.append(dialog);dialog.addEventListener("close",close);dialog.addEventListener("cancel",e=>{e.preventDefault();close();});
    $("close").onclick=close;$("read-tab").onclick=()=>showTab("read");$("settings-tab").onclick=()=>showTab("settings");
    const toggle=()=>{closeFontMenu();if(directory){closeDirectory();return;}directory=true;$("dir-pane").hidden=false;$("dir-backdrop").hidden=false;$("directory").setAttribute("aria-expanded","true");$("position").setAttribute("aria-expanded","true");paintDirectory();};
    $("directory").onclick=toggle;$("position").onclick=toggle;$("dir-close").onclick=closeDirectory;$("dir-backdrop").onclick=closeDirectory;$("directory").setAttribute("aria-controls","ft-sr-directory");
    $("favorite").onclick=()=>toggleFavorite(selected);
    $("all-stories").onclick=()=>filterStories("all");
    $("favorites-only").onclick=()=>filterStories("favorite");
    $("hidden-only").onclick=()=>filterStories("hidden");
    $("start-remove").onclick=()=>{if(managing)resetChoices();else managing=true;notice="";paintDirectory();};
    $("cancel-remove").onclick=()=>{if(review)review=null;else resetChoices();paintDirectory();};
    $("review-remove").onclick=()=>previewRemoval([...choices]);
    $("confirm-remove").onclick=commitRemoval;
    $("export-fav").onclick=()=>exportStories(true);$("export-all").onclick=()=>exportStories(false);
    $("clear-fav").onclick=()=>{if(win.confirm("确定清空本对话的全部收藏标记？不会删除番外内容。")&&saveFavorites(new Set())){refreshFavoriteCount();paintDirectory();}};
    $("sort").onclick=()=>{newestFirst=!newestFirst;page=0;paintDirectory();};
    function step(offset){const list=readingList();select(list[list.indexOf(selected)+offset]);}
    $("prev").onclick=()=>step(-1);$("next").onclick=()=>step(1);
    $("page-prev").onclick=()=>{page--;paintDirectory();};$("page-next").onclick=()=>{page++;paintDirectory();};
    $("search").oninput=e=>{query=e.target.value;page=0;paintDirectory();};
    $("mode").value=mode;$("mode").onchange=e=>{mode=e.target.value;pref.set("sidestoryReadMode",mode);};
    $("size").onchange=e=>setReadingScale(e.target.value);
    $("quick-size").onchange=e=>{setReadingScale(e.target.value);closeFontMenu();};
    $("font").onclick=()=>{const open=$("font-menu").hidden;$("font-menu").hidden=!open;$("font").setAttribute("aria-expanded",String(open));if(open)$("quick-size").focus();};
    dialog.addEventListener("pointerdown",e=>{if(!e.target.closest('[data-sr="font"],[data-sr="font-menu"]'))closeFontMenu();});
    $("entry-mode").value=entryMode;$("entry-mode").onchange=e=>{entryMode=e.target.value==="fab"?"fab":"floor";pref.set("sidestoryEntryMode",entryMode);observer?.disconnect();observer=null;chatHost=null;floorRow=floorBlock=floorTarget=null;observeChat();updateFloor();};
    $("tags").oninput=()=>{dirty=true;draftTags=$("tags").value;feedback="标签尚未保存";feedbackError=false;updateFeedback();};
    $("detect").onclick=()=>{const found=detectStoryTags(chat()||[],getPlan(true));$("suggest").replaceChildren();
      if(!found.length){setText($("suggest"),"近期未发现明确标签，请手动填写。");return;}
      $("suggest").append(el("span","候选（点击加入，再应用）："));
      for(const tag of found){const b=el("button",tag);b.type="button";b.onclick=()=>{$("tags").value=[...new Set([...normalizeStoryTags($("tags").value).tags,tag])].join("\n");dirty=true;draftTags=$("tags").value;feedback="标签尚未保存";updateFeedback();};$("suggest").append(b);}
    };
    $("apply").onclick=e=>{e.preventDefault();e.stopPropagation();void applyTags();};
    $("tags").addEventListener("keydown",e=>e.stopPropagation());
    $("excluded-tags").value=(isolation.snapshot().excludedTags||[]).join("\n");
    $("excluded-tags").addEventListener("keydown",e=>e.stopPropagation());
    $("apply-excluded").onclick=e=>{
      e.preventDefault();e.stopPropagation();
      const result=isolation.saveExclusionTags($("excluded-tags").value);
      feedback=result.message;feedbackError=!result.ok||!result.persisted;
      if(result.ok){$("excluded-tags").value=(isolation.snapshot().excludedTags||[]).join("\n");planDirty=true;latestCache=null;queueFloor();void rebuild({latest:true});queueAutomatic();}
      syncStatus();updateFeedback();
    };
    $("retry").onclick=()=>void apply(true);
    $("rescan").onclick=()=>void rebuild({latest:true});
    dirty=draftTags!==null;if(dirty)$("tags").value=draftTags;syncStatus();updateFeedback();showTab(tab);bindEvents();
    if(typeof dialog.showModal==="function")dialog.showModal();else dialog.setAttribute("open","");
    watchTypography();void rebuild({latest});return true;
  }
  function close(){
    if(!dialog)return;
    ++buildEpoch;if(pending!==null){win.clearTimeout(pending);pending=null;}
    resetHistory();unwatchTypography();clearFrame();const d=dialog;dialog=null;d.remove();entries=[];selected=null;building=false;directory=false;page=0;query="";favoriteOnly=false;favoriteChat=null;favorites=new Set();favoriteKeys=new WeakMap();favoriteCount=0;index=null;malformedFloors.clear();activeChatKey=null;scanSummary="";
  }
  function mountDrawer(){
    if(disposed)return false;
    doc.getElementById("ft-sidestory-drawer")?.remove();
    const host=doc.querySelector("#freesia_turbo_drawer .ft-drawer-body");
    reconcileRuntime();if(runtimeEnabled){bindEvents();observeChat();queueFloor();}
    if(!host)return false;
    if(drawer?.isConnected&&drawer.parentElement===host)return true;
    doc.getElementById(DRAWER_ID)?.remove();
    drawer=el("div",undefined,"ft-sr-drawer-entry");drawer.id=DRAWER_ID;
    drawer.innerHTML='<label class="checkbox_label"><input type="checkbox" class="ft-sr-enabled"><span>📖 小剧场单独阅读（长聊天提速）</span></label><div class="ft-drawer-status">把番外放进单独的阅读窗，减少聊天卡顿和发热，也能少占 AI 的输入内容。开启后保留原记录。</div><div class="ft-drawer-row"><button type="button" class="menu_button ft-sr-open" hidden>番外阅读器设置</button><small class="ft-sr-drawer-status" role="status"></small></div>';
    drawer.querySelector(".ft-sr-enabled").onchange=e=>void apply(e.target.checked);
    drawer.querySelector(".ft-sr-open").onclick=()=>open({tab:"settings"});
    const common=host.querySelector(".ft-d-cmg-audio")?.closest("label");if(common)common.before(drawer);else host.append(drawer);
    syncStatus();return true;
  }
  return {open,close,mountDrawer,syncStatus,getControlState,setEnabled:value=>apply(Boolean(value)),destroy(){disposed=true;reconcileRuntime();close();for(const off of eventCleanups.splice(0))off();observer?.disconnect();if(floorTimer!==null)win.clearTimeout(floorTimer);removeFloor();removeFab();win.removeEventListener("resize",placeFab);drawer?.remove();drawer=null;latestCache=null;index=null;}};
}
