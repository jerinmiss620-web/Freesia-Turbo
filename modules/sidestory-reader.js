import { createStoryIndex, normalizeStoryTags, parseStoryRanges, isStoryMessage } from "./sidestory-parser.js";

const READER_ID="ft-sidestory-reader", DRAWER_ID="ft-sidestory-drawer", PAGE=40;
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const BLOCK=new Set("address article aside blockquote dd details div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hr li main ol p pre section summary table tbody td th thead tr ul".split(" "));
const STATIC=new Set([...BLOCK,... "a b br caption code col colgroup del em i img ins kbd mark q s samp small span strong sub sup tfoot u var wbr".split(" ")]);
const DROP=new Set("script iframe object embed link meta base form input button select textarea audio video canvas svg math template noscript".split(" "));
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
  const raw=message.mes,body=raw.slice(entry.start,entry.end);
  if(!rich)return body;
  // Run the original display regex on a complete copy of the selected outer
  // tag, including the exact original attributes, but never the other stories.
  const wrapped=raw.slice(entry.outerStart,entry.bodyStart)+body+raw.slice(entry.bodyEnd,entry.outerEnd);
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
export function makeStoryDocument(doc,input,{rich=true,theme={}}={}){
  const raw=unwrapFullHtmlFence(String(input??""));
  const tpl=doc.createElement("template");
  // Markdown containing angle brackets (e.g. math or an example) is not
  // automatically HTML. Require a recognised HTML tag.
  const hasHtml=/<\/?(?:p|div|span|br|details|summary|h[1-6]|table|ul|ol|li|blockquote|strong|em|b|i|img|style|html|body|head|pre|section|article|hr)\b/i.test(raw);
  const guarded=hasHtml?raw.replace(/^(?:[ \t]{0,3})(`{3,}|~{3,})[^\r\n]*\r?\n([\s\S]*?)(?:\r?\n)\1[ \t]*$/gm,(_m,_f,code)=>"<pre><code>"+esc(code)+"</code></pre>"):raw;
  tpl.innerHTML=hasHtml?guarded:renderStoryMarkdown(raw);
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
    if(tag==="style"){if(rich){const el=doc.createElement("style");el.textContent=node.textContent;parent.append(el);}return;}
    if(!STATIC.has(tag)){for(const child of node.childNodes)append(parent,child,pre);return;}
    const el=doc.createElement(tag==="a"?"span":tag);
    if(rich){if(node.hasAttribute("class"))el.className=node.getAttribute("class");if(node.hasAttribute("id"))el.id=node.id;if(node.hasAttribute("style"))el.setAttribute("style",node.getAttribute("style"));}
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
  // All styles and untrusted markup are contained inside ONE sandboxed
  // document. No executed JS, iframe nesting, forms, or external CSS/fonts.
  // Source styles can change the story, never the host theme.
  const color=v=>/^#[\da-f]{3,8}$|^rgba?\([\d.,%\s]+\)$/i.test(v||"")?v:"";
  const fg=color(theme.fg)||"#333333",bg=color(theme.bg)||"#f5f5f5";
  const accent=color(theme.accent)||fg;
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src https: data:; form-action \'none\'; base-uri \'none\'"><style>'+
    ':root{color-scheme:light dark;color:'+fg+';background:'+bg+'}body{font:16px/1.8 system-ui,sans-serif;margin:0;padding:16px;overflow-wrap:anywhere;white-space:pre-wrap}p{margin:0 0 1em}h1,h2,h3,h4{line-height:1.35;margin:.8em 0 .4em;color:'+accent+'}hr{border:0;border-top:1px solid currentColor;opacity:.25}blockquote{margin:1em 0;padding:0 .8em;border-left:2px solid currentColor}pre{white-space:pre-wrap;overflow:auto}img{max-width:100%;height:auto}table{max-width:100%;border-collapse:collapse;display:block;overflow:auto}td,th{padding:.3em .5em;border:1px solid #8888}details{margin:.5em 0}summary{cursor:pointer}'+
    '</style></head><body>'+result.innerHTML+'</body></html>';
}
export function detectStoryTags(chat){
  const seen=new Set();
  let visited=0;
  for(let i=chat.length-1;i>=0&&visited<24;i--){
    const m=chat[i];if(!isStoryMessage(m))continue;visited++;
    const raw=m.mes;const names=new Set();
    for(const match of raw.matchAll(/<([\p{L}_][\p{L}\p{N}_-]{0,63})(?=[\s>])/gu)){
      const name=match[1].toLowerCase();
      if(/(?:side[-_]?story|extra[-_]?story|bonus[-_]?story|theat(?:er|re)|番外|小剧场|外传)/iu.test(name))names.add(name);
    }
    const valid=normalizeStoryTags([...names]).tags;
    if(valid.length)for(const r of parseStoryRanges(raw,valid).ranges)seen.add(r.tag);
  }return [...seen];
}

export function createSideStoryReader({win,context,isolation}){
  const doc=win.document;let dialog=null,frame=null,drawer=null,disposed=false,index=null,indexKey="",chatRef=null,closedChatRef=null;
  let entries=[],selected=null,page=0,query="",building=false,malformed=0,malformedFloors=new Set(),buildEpoch=0,cleanups=[],pending=null,activeChatKey=null;
  let mode="rich",directory=false,openTab="read",configDirty=false;
  const ctx=()=>{try{return context()||null;}catch{return null;}};
  const chat=()=>ctx()?.chat||[];
  const hostGenerating=()=>{const c=ctx();try{return typeof c?.isGenerating==="function"?!!c.isGenerating():c?.isGenerating===true;}catch{return false;}};
  const currentKey=()=>ctx()?.chatId??ctx()?.getCurrentChatId?.()??null;
  const el=(tag,text,cls)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
  const $=id=>dialog?.querySelector("[data-sr='"+id+"']");
  function clearFrame(){frame?.remove();frame=null;}
  function syncStatus(){
    const s=isolation.snapshot();
    if(drawer)drawer.querySelector(".ft-sr-drawer-status").textContent=s.reason;
    if(dialog){
      $("status").textContent=s.reason;
      $("apply").disabled=s.busy||s.generating;
      if(!configDirty){$("enabled").checked=s.requested;$("tags").value=s.tags.join(", ");}
    }
  }
  function select(entry){
    clearFrame();selected=entry||null;
    if(!dialog)return;
    const title=$("title"),host=$("content");
    if(!entry){$("prev").disabled=$("next").disabled=true;title.textContent=building?"正在索引历史番外…":"当前聊天没有匹配的番外";return;}
    const m=chat()[entry.floor];
    if(m!==entry.message||m.swipe_id!==entry.swipe||m.mes!==entry.rawRef){title.textContent="消息已修改，正在更新…";scheduleRebuild();return;}
    title.textContent="#"+entry.floor+" · "+(entry.title||"番外 "+entry.part);
    if(openTab!=="read")return;
    const rich=mode==="rich";
    const liveChat=chat();let depth=0;for(let i=entry.floor+1;i<liveChat.length;i++)if(!liveChat[i]?.is_system)depth++;
    const source=selectStorySource(m,entry,r=>isolation.readerFormat(r,{name:m.name,depth}),isolation.snapshot().tags,rich);
    const st=win.getComputedStyle(doc.body),rootSt=win.getComputedStyle(doc.documentElement);
    const theme={fg:rootSt.getPropertyValue("--SmartThemeBodyColor").trim()||st.color,bg:rootSt.getPropertyValue("--SmartThemeBlurTintColor").trim()||st.backgroundColor,accent:rootSt.getPropertyValue("--SmartThemeQuoteColor").trim()||st.color};
    frame=el("iframe");frame.title="番外正文";frame.setAttribute("sandbox","");frame.setAttribute("referrerpolicy","no-referrer");
    frame.srcdoc=makeStoryDocument(doc,source,{rich,theme});host.append(frame);
    const pos=entries.indexOf(entry);$("prev").disabled=pos<=0;$("next").disabled=pos<0||pos>=entries.length-1;
    if(directory)paintDirectory();
  }
  function paintDirectory(){
    if(!dialog)return;
    $("progress").textContent=(building?"索引中 · ":"")+entries.length+" 篇"+(malformed?" · "+malformed+" 楼标签未闭合/异常，原文保留":"");
    $("prev").disabled=!selected||entries.indexOf(selected)<=0;$("next").disabled=!selected||entries.indexOf(selected)>=entries.length-1;
    if(!directory)return;
    const q=query.trim().toLowerCase(), matches=q?entries.filter(e=>("#"+e.floor+" "+e.title+" "+e.tag).toLowerCase().includes(q)):entries;
    const max=Math.max(0,Math.ceil(matches.length/PAGE)-1);page=Math.min(page,max);
    const list=$("list");list.replaceChildren();
    for(const entry of matches.slice(page*PAGE,(page+1)*PAGE)){
      const b=el("button","#"+entry.floor+" · "+(entry.title||"番外 "+entry.part),"menu_button");b.type="button";b.dataset.selected=String(entry===selected);
      b.addEventListener("click",()=>select(entry));list.append(b);
    }
    $("page").textContent=(page+1)+" / "+(max+1);
    $("page-prev").disabled=page===0;$("page-next").disabled=page>=max;
    $("next").disabled=!selected||entries.indexOf(selected)>=entries.length-1;
  }
  function samePick(entry,previous){return previous&&entry.message===previous.message&&entry.swipe===previous.swipe&&entry.start===previous.start&&entry.end===previous.end;}
  async function rebuild(){
    if(!dialog||disposed)return;
    const ticket=++buildEpoch,c=chat(),key=currentKey(),tags=isolation.snapshot().tags,keyTags=tags.join(",");
    if(!index||(chatRef||closedChatRef?.deref())!==c||keyTags!==indexKey){index=createStoryIndex(tags);indexKey=keyTags;}
    chatRef=c;closedChatRef=null;
    const previous=selected;entries=[];malformedFloors.clear();malformed=0;building=true;paintDirectory();
    let restored=false,first=null,lastPaint=0,batchStart=win.performance?.now?.()??Date.now();
    for(let i=c.length-1;i>=0;i--){
      if(ticket!==buildEpoch||!dialog||disposed||chat()!==c||currentKey()!==key)return;
      const message=c[i], data=index.get(message);if(data.malformed){malformedFloors.add(i);malformed++;}
      for(let j=0;j<data.parts.length;j++){
        const entry={...data.parts[j],floor:i,part:j+1,message,swipe:message.swipe_id,rawRef:message.mes};
        entries.push(entry);first??=entry;
        if(!previous&&!selected){select(entry);restored=true;}
        if(samePick(entry,previous)){selected=entry;if(previous.rawRef!==entry.rawRef||previous.floor!==entry.floor)select(entry);restored=true;}
      }
      if(i%24===0||(win.performance?.now?.()??Date.now())-batchStart>=10){
        if(Date.now()-lastPaint>120){paintDirectory();lastPaint=Date.now();}
        await new Promise(resolve=>win.setTimeout(resolve,0));batchStart=win.performance?.now?.()??Date.now();
      }
    }
    if(ticket!==buildEpoch||!dialog)return;
    building=false;
    if(!restored){select(first);if(!first)selected=null;}
    paintDirectory();
  }
  function scheduleRebuild(){
    if(!dialog||disposed)return;
    if(pending!==null)win.clearTimeout(pending);
    pending=win.setTimeout(()=>{pending=null;void rebuild();},100);
  }
  function updateOne(id){
    if(!dialog||!index||building||id==null||!Number.isInteger(Number(id))){scheduleRebuild();return;}
    const i=Number(id),m=chat()[i];if(i<0||!m||chatRef!==chat()){scheduleRebuild();return;}
    const old=entries.filter(e=>e.floor===i);
    if(old.length&&old.every(e=>e.message===m&&e.rawRef===m.mes&&e.swipe===m.swipe_id))return;
    const data=index.get(m);
    if(data.malformed)malformedFloors.add(i);else malformedFloors.delete(i);malformed=malformedFloors.size;
    const next=data.parts.map((p,j)=>({...p,floor:i,part:j+1,message:m,swipe:m.swipe_id,rawRef:m.mes}));
    entries=entries.filter(e=>e.floor!==i).concat(next).sort((a,b)=>b.floor-a.floor||a.part-b.part);
    if(selected?.floor===i||!selected){const choice=next.find(e=>e.part===selected?.part)||next[0]||entries[0];select(choice);}
    paintDirectory();
  }
  function bindOpenEvents(){
    const c=ctx(),source=c?.eventSource,et=c?.eventTypes||c?.event_types||{};
    if(!source?.on)return;
    const bind=(key,fn)=>{const e=et[key];if(!e)return;const off=source.on(e,fn);cleanups.push(()=>{try{if(typeof off==="function")off();else(source.removeListener||source.off)?.call(source,e,fn);}catch{}});};
    bind("CHAT_CHANGED",()=>{if(activeChatKey!=null&&currentKey()===activeChatKey){index=null;chatRef=null;indexKey="";scheduleRebuild();}else{close();index=null;chatRef=null;closedChatRef=null;indexKey="";}});
    for(const key of ["MESSAGE_EDITED","MESSAGE_UPDATED","MESSAGE_SWIPED","CHARACTER_MESSAGE_RENDERED"])bind(key,id=>{if(!isolation.snapshot().generating&&!hostGenerating())updateOne(id);});
    bind("MESSAGE_DELETED",scheduleRebuild);
    bind("GENERATION_ENDED",()=>updateOne(chat().length-1));
    bind("GENERATION_STOPPED",()=>updateOne(chat().length-1));
  }
  function showTab(which){
    openTab=which;
    $("read-pane").hidden=which!=="read";$("settings-pane").hidden=which!=="settings";
    $("read-tab").setAttribute("aria-pressed",String(which==="read"));$("settings-tab").setAttribute("aria-pressed",String(which==="settings"));
    if(which==="settings")clearFrame();
    else if(selected)select(selected);
  }
  function open(){
    if(disposed)return false;
    if(dialog?.isConnected){dialog.focus();return true;}
    doc.getElementById(READER_ID)?.remove();
    dialog=el("dialog");dialog.id=READER_ID;dialog.className="ft-sr-dialog";
    dialog.setAttribute("aria-label","番外与小剧场按需渲染");
    dialog.innerHTML=`
      <div class="ft-sr-head"><strong>番外与小剧场</strong><button type="button" class="menu_button" data-sr="close" aria-label="关闭">×</button></div>
      <div class="ft-sr-row"><button type="button" class="menu_button" data-sr="read-tab">阅读</button><button type="button" class="menu_button" data-sr="settings-tab">设置</button></div>
      <div class="ft-sr-pane" data-sr="read-pane">
        <div class="ft-sr-row"><button type="button" class="menu_button" data-sr="directory">目录</button><button type="button" class="menu_button" data-sr="prev" title="较新一篇">上一篇</button><button type="button" class="menu_button" data-sr="next" title="较早一篇">下一篇</button>
        <select data-sr="mode" aria-label="阅读模式"><option value="rich">原版美化</option><option value="light">轻量阅读</option></select></div>
        <div data-sr="progress" class="ft-sr-note"></div>
        <div data-sr="dir-pane" class="ft-sr-directory" hidden>
          <input type="search" data-sr="search" placeholder="搜索标题、楼层或标签" aria-label="搜索番外目录">
          <div data-sr="list" class="ft-sr-list"></div>
          <div class="ft-sr-row"><button type="button" class="menu_button" data-sr="page-prev">上一页</button><span data-sr="page"></span><button type="button" class="menu_button" data-sr="page-next">下一页</button></div>
        </div>
        <strong class="ft-sr-title" data-sr="title">正在索引历史番外…</strong><div data-sr="content" class="ft-sr-content"></div>
      </div>
      <div data-sr="settings-pane" class="ft-sr-pane" hidden>
        <p>在正文格式化、重卡美化及发送给 AI 的上下文组装之前剔除匹配的小剧场。减少 DOM、iframe、显存及历史输入 Token；原始聊天记录完整保留，不修改 UI 主题。仅打开阅读器时渲染一篇，关闭即卸载。</p>
        <label class="checkbox_label"><input type="checkbox" data-sr="enabled"> 启用正文与 AI 上下文番外隔离</label>
        <label>捕获标签（中文、英文均可，逗号分隔）<input type="text" data-sr="tags" placeholder="sidestory, 小剧场, 番外"></label>
        <div class="ft-sr-row"><button type="button" class="menu_button" data-sr="detect">识别近期标签</button><button type="button" class="menu_button" data-sr="apply">应用并重新载入聊天</button></div>
        <div class="ft-sr-note" data-sr="suggest" role="status"></div>
        <div data-sr="status" class="ft-sr-note" role="status"></div>
        <p class="ft-sr-note">仅处理明确配置且完整闭合的标签；代码示例、无效标签和异常未闭合的最终消息保留。阅读时可尝试应用原显示正则，脚本及内嵌 iframe 不执行。旧宿主不支持时仅提供阅读功能。</p>
      </div>`;
    doc.body.append(dialog);dialog.addEventListener("close",close);dialog.addEventListener("cancel",e=>{e.preventDefault();close();});
    $("close").onclick=close;$("read-tab").onclick=()=>showTab("read");$("settings-tab").onclick=()=>showTab("settings");
    $("directory").onclick=()=>{directory=!directory;$("dir-pane").hidden=!directory;paintDirectory();};
    $("prev").onclick=()=>select(entries[entries.indexOf(selected)-1]);$("next").onclick=()=>select(entries[entries.indexOf(selected)+1]);
    $("page-prev").onclick=()=>{page--;paintDirectory();};$("page-next").onclick=()=>{page++;paintDirectory();};
    $("search").oninput=e=>{query=e.target.value;page=0;paintDirectory();};
    $("mode").value=mode;$("mode").onchange=e=>{mode=e.target.value;select(selected);};
    $("tags").oninput=()=>{configDirty=true;};$("enabled").onchange=()=>{configDirty=true;};
    $("detect").onclick=()=>{
      const found=detectStoryTags(chat());$("suggest").replaceChildren();
      if(!found.length){$("suggest").textContent="近期未发现明确的番外标签，可手动填写。";return;}
      $("suggest").append(el("span","候选（点击加入，不自动生效）："));
      for(const tag of found){const b=el("button",tag,"menu_button");b.type="button";b.onclick=()=>{$("tags").value=[...new Set([...normalizeStoryTags($("tags").value).tags,tag])].join(", ");configDirty=true;};$("suggest").append(b);}
    };
    $("apply").onclick=async()=>{
      const local=dialog;const enabled=$("enabled").checked,nextTags=$("tags").value;
      $("apply").disabled=true;
      const result=await isolation.apply({enabled,nextTags});
      if(dialog!==local)return;
      $("suggest").textContent=result.message;configDirty=!result.ok;syncStatus();if(result.ok){selected=null;clearFrame();void rebuild();}
    };
    activeChatKey=currentKey();openTab="read";configDirty=false;syncStatus();showTab("read");bindOpenEvents();
    if(typeof dialog.showModal==="function")dialog.showModal();else dialog.setAttribute("open","");
    void rebuild();return true;
  }
  function close(){
    if(!dialog)return;
    ++buildEpoch;if(pending!==null){win.clearTimeout(pending);pending=null;}
    for(const off of cleanups.splice(0))off();clearFrame();
    const d=dialog;dialog=null;d.remove();entries=[];selected=null;building=false;directory=false;page=0;query="";activeChatKey=null;
    // No strong reference to an old conversation once the reader is closed.
    // Weak-key parser cache survives a same-chat reopen; old chats can be GC'd.
    if(chatRef&&typeof win.WeakRef==="function")closedChatRef=new win.WeakRef(chatRef);
    else{closedChatRef=null;index=null;indexKey="";}
    chatRef=null;
  }
  function mountDrawer(){
    if(disposed)return false;
    const host=doc.getElementById("extensions_settings2")||doc.getElementById("extensions_settings");
    if(!host)return false;
    if(drawer?.isConnected)return true;
    doc.getElementById(DRAWER_ID)?.remove();
    drawer=el("div",undefined,"extension_container");drawer.id=DRAWER_ID;
    drawer.innerHTML=`<div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>Freesia · 番外与小剧场按需渲染</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><div class="inline-drawer-content"><div class="ft-drawer-body"><div class="ft-drawer-status">性能优化：从正文 DOM 和 AI 上下文提前剔除小剧场；只在独立阅读窗口按需渲染一篇，关闭即释放。保留原始记录和主题样式。</div><button type="button" class="menu_button ft-sr-open">打开番外阅读器与设置</button><div class="ft-drawer-status ft-sr-drawer-status" role="status"></div></div></div></div>`;
    drawer.querySelector(".ft-sr-open").onclick=open;host.append(drawer);syncStatus();return true;
  }
  return {open,close,mountDrawer,syncStatus,destroy(){disposed=true;close();drawer?.remove();drawer=null;index=null;chatRef=null;closedChatRef=null;}};
}
