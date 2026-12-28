import { createStoryIndex, normalizeStoryTags, parseStoryRanges, isStoryMessage, indexMessage, sliceStoryText, storyLeafTags } from "./sidestory-parser.js";

const READER_ID="ft-sidestory-reader", DRAWER_ID="ft-sidestory-entry", PAGE=40;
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
export function makeStoryDocument(doc,input,{rich=true,theme={},fontSize=16}={}){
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
    ':root{color-scheme:light dark;color:'+fg+';background:'+bg+'}body{font:'+([14,16,18,20].includes(fontSize)?fontSize:16)+'px/1.8 system-ui,sans-serif;margin:0;padding:16px;overflow-wrap:anywhere;white-space:pre-wrap}small,sub,sup,code{font-size:max(12px,.9em)}p{margin:0 0 1em}h1,h2,h3,h4{line-height:1.35;margin:.8em 0 .4em;color:'+accent+'}hr{border:0;border-top:1px solid currentColor;opacity:.25}blockquote{margin:1em 0;padding:0 .8em;border-left:2px solid currentColor}pre{white-space:pre-wrap;overflow:auto}img{max-width:100%;height:auto}table{max-width:100%;border-collapse:collapse;display:block;overflow:auto}td,th{padding:.3em .5em;border:1px solid #8888}details{margin:.5em 0}summary{cursor:pointer}'+
    '</style></head><body>'+result.innerHTML+'</body></html>';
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
export function createSideStoryReader({win,context,isolation,settingsStore}){
  const doc=win.document, pref={get:(k,d)=>settingsStore?.get(k,d)??d,set:(k,v)=>settingsStore?.set(k,v)};
  let dialog=null,frame=null,drawer=null,disposed=false,index=null,indexTags="";
  let entries=[],selected=null,page=0,query="",building=false,malformed=0,buildEpoch=0,pending=null;
  const malformedFloors=new Set();
  let mode=pref.get("sidestoryReadMode","rich"),fontSize=pref.get("sidestoryFontSize",16),floorEnabled=pref.get("sidestoryFloorEntry",true),directory=false,openTab="read",dirty=false,applying=false;
  let feedback="",feedbackError=false,scanSummary="",newestFirst=true,activeChatKey=null,draftTags=null;
  let capturePlan=null,planDirty=true,engineReady=false,enginePending=null,deferredAuto=false;
  let source=null,eventCleanups=[],observer=null,chatHost=null,floorTimer=null,floorButton=null,latestCache=null,generating=false;
  const ctx=()=>{try{return context()||null;}catch{return null;}};
  const chat=()=>storyChat(win,ctx());
  const currentKey=()=>{const c=ctx();try{return c?.getCurrentChatId?.()||c?.chatId||c?.groupId||null;}catch{return c?.chatId||null;}};
  const isGenerating=()=>{const c=ctx();try{return generating||isolation.snapshot().generating||(typeof c?.isGenerating==="function"?!!c.isGenerating():c?.isGenerating===true);}catch{return generating;}};
  const el=(tag,text,cls)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
  const $=id=>dialog?.querySelector("[data-sr='"+id+"']");
  const icon=(name)=>'<i class="fa-solid fa-'+name+'" aria-hidden="true"></i>';
  const btn=(id,name,label)=>'<button type="button" class="menu_button ft-sr-icon" data-sr="'+id+'" title="'+label+'" aria-label="'+label+'">'+icon(name)+'</button>';
  const setText=(node,value)=>{if(node&&node.textContent!==value)node.textContent=value;};
  function clearFrame(){frame?.remove();frame=null;}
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
  function syncStatus(){
    const s=isolation.snapshot();
    if(drawer)setText(drawer.querySelector(".ft-sr-drawer-status"),s.pending?"捕获已更新 · 隔离待同步":s.active?"正文与上下文隔离已启用":s.requested?"隔离未生效 · 可正常阅读":"仅阅读 · 未启用隔离");
    if(dialog){
      setText($("status"),s.reason);
      $("apply").disabled=false;
      $("isolation-apply").disabled=applying||s.busy;
      if(!dirty){const text=s.tags.join("\n");if($("tags").value!==text)$("tags").value=text;}
      setText($("saved-tags"),"已生效："+s.tags.map(t=>"<"+t+">").join("、"));
      setText($("saved-excluded"),"手动排除："+((s.excludedTags||[]).map(t=>"<"+t+">").join("、")||"无"));
      $("generic-note").hidden=!s.tags.some(t=>["details","summary","div","span","article","section","p","think","thinking","reasoning","status","statusblock","table"].includes(t));
      if(!applying)$("isolation-apply").textContent=s.requested?"关闭隔离（仅阅读）":"启用隔离";
      $("enabled").textContent=s.pending?"待同步":s.active?"已启用":s.requested?"未生效":"未启用";
      $("retry").hidden=!s.requested||s.active&&!s.pending;
      $("retry").disabled=applying||s.busy;
      $("retry").textContent=s.pending?"同步隔离标签":"重新验证隔离";
    }
  }
  function closeDirectory(){directory=false;if(dialog){$("dir-pane").hidden=true;$("directory").setAttribute("aria-expanded","false");}}
  function paintDirectory(){
    if(!dialog)return;
    setText($("progress"),(building?"收录中 · ":"")+entries.length+" 篇"+(malformed?" · "+malformed+" 楼标签异常，原文保留":""));
    const pos=entries.indexOf(selected);setText($("position"),pos>=0?(pos+1)+" / "+entries.length:"0 / "+entries.length);
    $("prev").disabled=pos<=0;$("next").disabled=pos<0||pos>=entries.length-1;
    if(!directory)return;
    const q=query.trim().toLowerCase(), filtered=q?entries.filter(e=>("#"+e.floor+" "+e.title+" "+e.tag).toLowerCase().includes(q)):entries;
    const matches=newestFirst?filtered:[...filtered].sort((a,b)=>a.floor-b.floor||a.part-b.part);
    const max=Math.max(0,Math.ceil(matches.length/PAGE)-1);page=Math.min(page,max);
    const list=$("list");list.replaceChildren();
    for(const entry of matches.slice(page*PAGE,(page+1)*PAGE)){
      const b=el("button","#"+entry.floor+" · "+(entry.title||"番外 "+entry.part),"menu_button");b.type="button";b.title=b.textContent;b.dataset.selected=String(entry===selected);
      b.onclick=()=>{closeDirectory();select(entry);};list.append(b);
    }
    if(!matches.length)list.append(el("small",building?"正在收录…":"没有匹配的篇目"));
    setText($("page"),(page+1)+" / "+(max+1));
    $("page-prev").disabled=page===0;$("page-next").disabled=page>=max;
  }
  function samePick(a,b){return !!(a&&b&&a.floor===b.floor&&a.swipe===b.swipe&&a.start===b.start&&a.end===b.end&&a.rawRef===b.rawRef);}
  function select(entry){
    clearFrame();selected=entry||null;
    if(!dialog)return;
    const title=$("title"),host=$("content"),parts=$("parts");
    parts.replaceChildren();parts.hidden=true;
    if(!entry){setText(title,building?"正在收录历史番外…":"当前聊天没有匹配的番外");$("empty").hidden=false;setText($("empty"),building?"正在读取原始消息…":scanSummary||"请在设置中确认捕获标签。");paintDirectory();return;}
    const m=chat()?.[entry.floor];
    if(!m||m.swipe_id!==entry.swipe||m.mes!==entry.rawRef){setText(title,"消息已修改，正在更新…");scheduleRebuild();return;}
    setText(title,"#"+entry.floor+" · "+(entry.title||"番外 "+entry.part));
    $("empty").hidden=true;
    const sameFloor=entries.filter(e=>e.floor===entry.floor);
    if(sameFloor.length>1){parts.hidden=false;for(const part of sameFloor){const b=el("button",String(part.part),"menu_button");b.type="button";b.title=part.title||"本楼番外 "+part.part;b.dataset.selected=String(part===entry);b.onclick=()=>select(part);parts.append(b);}}
    if(openTab!=="read"){paintDirectory();return;}
    const live=chat()||[];let depth=0;for(let i=entry.floor+1;i<live.length;i++)if(!live[i]?.is_system)depth++;
    const rich=mode==="rich";
    const raw=selectStorySource(m,entry,r=>isolation.readerFormat(r,{name:m.name,depth}),isolation.snapshot().tags,rich);
    const st=win.getComputedStyle(doc.body),root=win.getComputedStyle(doc.documentElement);
    const theme={fg:root.getPropertyValue("--SmartThemeBodyColor").trim()||st.color,bg:root.getPropertyValue("--SmartThemeBlurTintColor").trim()||st.backgroundColor,accent:root.getPropertyValue("--SmartThemeQuoteColor").trim()||st.color};
    frame=el("iframe");frame.title="番外正文";frame.setAttribute("sandbox","");frame.setAttribute("referrerpolicy","no-referrer");
    frame.srcdoc=makeStoryDocument(doc,raw,{rich,theme,fontSize});host.append(frame);
    paintDirectory();
  }
  async function rebuild({latest=false}={}){
    if(!dialog||disposed)return;
    const ticket=++buildEpoch;await ensureEngine();
    if(ticket!==buildEpoch||!dialog||disposed)return;
    const c=chat(),key=currentKey(),tags=isolation.snapshot().tags,plan=getPlan(true),keyTags=tags.join(",")+"|"+(plan?.key||"");
    if(!index||indexTags!==keyTags||activeChatKey!==key){index=createStoryIndex(tags,plan);indexTags=keyTags;}
    activeChatKey=key;
    const previous=latest?null:selected;entries=[];malformed=0;malformedFloors.clear();building=true;scanSummary="正在收录历史消息…";updateFeedback();clearFrame();selected=null;paintDirectory();
    if(!c){building=false;scanSummary="未读取到宿主聊天数据，请打开一段聊天后重试。";updateFeedback();select(null);return;}
    // Snapshot once. Some host adapters return a fresh array on every call.
    // Only a real chat-key change or a newer rebuild cancels this scan.
    const snapshot=Array.from(c),out=[];let malformedCount=0,actors=0,excludedCount=0,latestSkipped=0;const last=latestActor(snapshot);
    let batchStart=win.performance?.now?.()??Date.now();
    for(let i=snapshot.length-1;i>=0;i--){
      if(ticket!==buildEpoch||!dialog||disposed)return;
      const message=snapshot[i];if(isStoryMessage(message))actors++;
      const data=index.get(message);excludedCount+=data.excludedCount||0;if(i===last)latestSkipped=data.excludedCount||0;if(data.malformed){malformedCount++;malformedFloors.add(i);}
      for(let j=0;j<data.parts.length;j++)out.push({...data.parts[j],floor:i,part:j+1,swipe:message.swipe_id,rawRef:message.mes});
      if(i%24===0||(win.performance?.now?.()??Date.now())-batchStart>=10){
        await new Promise(resolve=>win.setTimeout(resolve,0));
        if(ticket!==buildEpoch||!dialog||disposed)return;
        const liveKey=currentKey();if(key!=null&&liveKey!=null&&key!==liveKey){scheduleRebuild();return;}
        batchStart=win.performance?.now?.()??Date.now();
      }
    }
    if(ticket!==buildEpoch||!dialog)return;
    entries=out;malformed=malformedCount;building=false;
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
    updateFeedback();select(entries.find(e=>samePick(e,previous))||entries[0]);paintDirectory();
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
    const msg=c[n],old=entries.filter(e=>e.floor===n),data=index.get(msg);
    if(data.malformed)malformedFloors.add(n);else malformedFloors.delete(n);
    malformed=malformedFloors.size;
    const next=data.parts.map((p,j)=>({...p,floor:n,part:j+1,swipe:msg.swipe_id,rawRef:msg.mes}));
    if(!latest&&old.length===next.length&&old.every((e,j)=>samePick(e,next[j]))){paintDirectory();return;}
    const previous=selected;
    entries=entries.filter(e=>e.floor!==n).concat(next).sort((a,b)=>b.floor-a.floor||a.part-b.part);
    scanSummary="当前 "+c.length+" 楼，已收录 "+entries.length+" 篇"+(malformed?"；"+malformed+" 楼标签异常":"")+"。";updateFeedback();
    if(latest&&next.length)select(next[0]);
    else if(!previous||previous.floor===n)select(next.find(e=>samePick(e,previous))||next.find(e=>e.part===previous?.part)||entries[0]);
    else paintDirectory();
  }
  function latestActor(c){for(let i=(c?.length||0)-1;i>=0;i--)if(isStoryMessage(c[i]))return i;return -1;}
  function removeFloor(){floorButton?.remove();floorButton=null;}
  function updateFloor(){
    if(disposed||!floorEnabled){removeFloor();return;}
    const host=doc.getElementById("chat"),c=chat(),i=latestActor(c);
    if(!host||i<0){removeFloor();return;}
    const row=host.querySelector('.mes[mesid="'+i+'"]'),target=row?.querySelector(".mes_block")||row;
    if(!target){removeFloor();return;}
    const m=c[i],tags=isolation.snapshot().tags;
    if(!engineReady)void ensureEngine();const plan=getPlan(),tagKey=tags.join(",")+"|"+(plan?.key||"");
    // Never parse a growing streaming buffer. Capture once on completion.
    const gen=isGenerating();
    if(!gen&&(!latestCache||latestCache.raw!==m.mes||latestCache.swipe!==m.swipe_id||latestCache.key!==tagKey))
      latestCache={raw:m.mes,swipe:m.swipe_id,key:tagKey,count:indexMessage(m,tags,plan).parts.length};
    const count=gen?0:latestCache?.count||0;
    if(!floorButton){floorButton=el("button",undefined,"ft-sr-floor-entry");floorButton.id="ft-sidestory-floor-entry";floorButton.type="button";floorButton.innerHTML=icon("book-open")+'<span></span><small></small>'+icon("chevron-right");floorButton.onclick=e=>{e.preventDefault();e.stopPropagation();open({latest:true});};}
    if(floorButton.parentElement!==target)target.append(floorButton);
    setText(floorButton.querySelector("span"),gen?"番外阅读 · 生成中":count?"本轮番外":"番外阅读器");
    setText(floorButton.querySelector("small"),gen?"完成后自动收录":count?count+" 篇":"往期");
    if(floorButton.dataset.ready!==String(count>0))floorButton.dataset.ready=String(count>0);
  }
  function queueFloor(){
    if(disposed||floorTimer!==null)return;
    floorTimer=win.setTimeout(()=>{floorTimer=null;updateFloor();},80);
  }
  function observeChat(){
    const host=doc.getElementById("chat");if(host===chatHost)return;
    observer?.disconnect();observer=null;chatHost=host;
    if(host&&win.MutationObserver&&floorEnabled){
      observer=new win.MutationObserver(records=>{
        if(records.some(r=>[...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&n.classList?.contains("mes"))))queueFloor();
      });
      observer.observe(host,{childList:true});
    }
  }
  function bindEvents(){
    const c=ctx(),next=c?.eventSource,et=c?.eventTypes||c?.event_types||{};
    if(next===source)return;
    for(const off of eventCleanups.splice(0))off();source=next;
    if(!source?.on)return;
    const bind=(key,fallback,fn)=>{const e=et[key]||fallback,off=source.on(e,fn);const src=source;eventCleanups.push(()=>{try{if(typeof off==="function")off();else(src.removeListener||src.off)?.call(src,e,fn);}catch{}});};
    bind("CHAT_CHANGED","chat_id_changed",()=>{generating=false;latestCache=null;planDirty=true;observeChat();queueFloor();scheduleRebuild(true);});
    bind("GENERATION_STARTED","generation_started",(type,opts,dry)=>{if(dry||opts?.dryRun||opts?.quiet_prompt||["quiet","impersonate"].includes(type))return;generating=true;queueFloor();});
    const done=()=>{generating=false;planDirty=true;queueFloor();updateOne(latestActor(chat()),{latest:true});if(deferredAuto)queueAutomatic();};
    bind("GENERATION_ENDED","generation_ended",done);bind("GENERATION_STOPPED","generation_stopped",done);
    for(const [key,fallback] of [["MESSAGE_EDITED","message_edited"],["MESSAGE_UPDATED","message_updated"],["MESSAGE_SWIPED","message_swiped"],["CHARACTER_MESSAGE_RENDERED","character_message_rendered"]])
      bind(key,fallback,id=>{if(!isGenerating()){queueFloor();updateOne(id);}});
    bind("MESSAGE_DELETED","message_deleted",()=>{queueFloor();scheduleRebuild();});
  }
  function showTab(which){
    openTab=which;$("read-pane").hidden=which!=="read";$("settings-pane").hidden=which!=="settings";
    $("settings-tab").hidden=which==="settings";$("read-tab").hidden=which==="read";
    $("directory").hidden=which!=="read";$("font").hidden=which!=="read";
    if(which==="settings"){clearFrame();closeDirectory();}else select(selected);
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
    if(!dialog||disposed)return;
    const raw=$("tags").value;
    const result=isolation.saveCaptureTags(raw);
    feedback=result.message;feedbackError=!result.ok||!result.persisted||!!result.rejected?.length;
    if(!result.ok){dirty=true;draftTags=raw;updateFeedback();syncStatus();return;}
    dirty=false;draftTags=null;latestCache=null;planDirty=true;isolation.requestAutomaticIsolation?.();syncStatus();updateFeedback();queueFloor();
    // Capture and its result are independent of native regex registration.
    // Index even if the host is editing, generating, or validating isolation.
    await rebuild({latest:true});
    if(disposed)return;
    if(isolation.snapshot().requested&&isGenerating()){feedback+=" 生成完成后自动安装消除正则。";updateFeedback();}
    queueAutomatic();
  }
  async function apply(enabled,{auto=false}={}){
    if(applying||disposed)return;
    if(dirty&&!auto){feedback="请先应用修改后的标签，再调整隔离。";feedbackError=true;updateFeedback();return;}
    const local=dialog;
    applying=true;let succeeded=false;syncStatus();
    try{
      const result=await isolation.apply({enabled,nextTags:isolation.snapshot().tags});
      if(disposed)return;
      succeeded=result.ok;
      if(!auto){feedback=result.ok?result.message:"隔离未生效："+result.message;feedbackError=!result.ok;}
      else if(!result.ok){feedback+=" 隔离待同步："+result.message;feedbackError=true;}else{feedback+=" 正文与 AI 上下文消除正则已安装。";feedbackError=false;}
      // A host reload can replace the chat array. Keep the reader open.
      if(dialog&&result.ok)await rebuild({latest:true});
    }catch(err){feedback+=(auto?" 隔离待同步：":"隔离操作失败：")+String(err?.message||err);feedbackError=true;}
    finally{applying=false;if(dialog){syncStatus();updateFeedback();if(dialog!==local)scheduleRebuild(true);}queueFloor();if(deferredAuto||(succeeded&&isolation.snapshot().pending))queueAutomatic();}
  }
  function open({tab="read",latest=false}={}){
    if(disposed)return false;
    if(dialog?.isConnected){showTab(tab);if(latest)void rebuild({latest:true});dialog.focus();return true;}
    doc.getElementById(READER_ID)?.remove();
    dialog=el("dialog");dialog.id=READER_ID;dialog.className="ft-sr-dialog";dialog.setAttribute("aria-label","番外阅读器");
    dialog.innerHTML=`
      <div class="ft-sr-head"><strong>${icon("book-open")} <span>番外阅读器</span></strong><div class="ft-sr-actions">
      ${btn("font","text-height","切换阅读字号")}${btn("directory","list","番外目录")}${btn("settings-tab","gear","设置")}${btn("read-tab","book-open","返回阅读")}${btn("close","xmark","关闭")}</div></div>
      <div class="ft-sr-pane" data-sr="read-pane">
        <div class="ft-sr-nav"><small data-sr="progress" role="status"></small><div class="ft-sr-actions">${btn("prev","chevron-left","上一篇")}<button type="button" class="menu_button" data-sr="position" title="打开目录">0 / 0</button>${btn("next","chevron-right","下一篇")}</div></div>
        <strong class="ft-sr-title" data-sr="title">正在收录历史番外…</strong><div class="ft-sr-parts" data-sr="parts" hidden></div>
        <div class="ft-sr-stage"><div data-sr="content" class="ft-sr-content"><div data-sr="empty" class="ft-sr-empty"></div></div>
          <aside data-sr="dir-pane" class="ft-sr-directory" hidden aria-label="番外目录"><div class="ft-sr-nav"><strong>番外目录</strong><div class="ft-sr-actions">${btn("sort","sort","切换顺序")}${btn("dir-close","xmark","关闭目录")}</div></div>
            <input type="search" data-sr="search" placeholder="搜索楼层、标题或标签"><div data-sr="list" class="ft-sr-list"></div>
            <div class="ft-sr-nav">${btn("page-prev","chevron-left","上一页")}<span data-sr="page"></span>${btn("page-next","chevron-right","下一页")}</div>
          </aside></div>
      </div>
      <div data-sr="settings-pane" class="ft-sr-pane ft-sr-settings" hidden>
        <section><strong class="standoutHeader">阅读窗与入口</strong>
          <label class="ft-sr-setting-row"><span><b>最新角色楼层快捷入口</b><small>本轮生成结束就能直接打开阅读；无需返回扩展设置。</small></span><input type="checkbox" data-sr="floor"></label>
          <label class="ft-sr-setting-row"><span><b>阅读字号</b><small>阅读窗顶栏也可以切换。</small></span><select data-sr="size"><option value="14">小</option><option value="16">标准</option><option value="18">大</option><option value="20">特大</option></select></label>
          <label class="ft-sr-setting-row"><span><b>阅读模式</b><small>安全静态美化或轻量文字阅读。</small></span><select data-sr="mode"><option value="rich">原版美化</option><option value="light">轻量阅读</option></select></label>
        </section>
        <section><strong class="standoutHeader">捕获标签与历史收录</strong><small>每行一个标签，也支持逗号分隔。填写 section &gt; details 可限定父子结构。应用标签自动安装正文与上下文消除正则。</small>
          <textarea data-sr="tags" rows="3" aria-label="捕获标签" placeholder="sidestory&#10;section &gt; details&#10;小剧场" autocomplete="off" spellcheck="false"></textarea>
          <div class="ft-sr-actions"><button type="button" class="menu_button ft-sr-primary" data-sr="apply">应用标签</button><button type="button" class="menu_button" data-sr="detect">识别近期标签</button><button type="button" class="menu_button" data-sr="rescan">重新收录历史</button></div>
          <div class="ft-sr-saved" data-sr="saved-tags"></div>
          <div class="ft-sr-note" data-sr="auto-excluded" role="status"></div>
          <label><small>排除外层标签（可选）：其内部即使有捕获标签也不收录。如 branches；每行一个，或逗号分隔。</small><textarea data-sr="excluded-tags" rows="1" aria-label="排除外层标签" placeholder="branches" autocomplete="off" spellcheck="false"></textarea></label>
          <div class="ft-sr-actions"><button type="button" class="menu_button" data-sr="apply-excluded">应用排除</button><small data-sr="saved-excluded"></small></div>
          <small data-sr="generic-note" hidden>注意：details 等通用标签可能也包含状态栏或普通折叠内容；开启隔离会同时剔除匹配的全部完整标签，请仅填写确实用于番外的标签。</small>
          <div data-sr="suggest" class="ft-sr-note"></div><div data-sr="feedback" class="ft-sr-status" role="status"></div><div data-sr="summary" class="ft-sr-note" role="status"></div>
        </section>
        <section><div class="ft-sr-nav"><strong class="standoutHeader">性能优化 · 番外隔离</strong><small data-sr="enabled"></small></div>
          <small>应用标签默认自动启用两条内置消除正则，在正文渲染及 AI 历史上下文组装前移除完整番外，减少重卡 DOM 和输入 Token。原始聊天不删改，主题样式不变；阅读窗只渲染一篇，关闭即卸载。</small>
          <div data-sr="status" class="ft-sr-status" role="status"></div>
          <div class="ft-sr-actions"><button type="button" class="menu_button" data-sr="isolation-apply"></button><button type="button" class="menu_button" data-sr="retry" hidden>重新验证隔离</button></div>
          <small>只有主动关闭隔离才进入纯阅读模式。未验证通过会明确提示，不能算性能优化已生效。代码示例及异常未闭合最终文本不剔除。</small>
        </section></div>`;
    doc.body.append(dialog);dialog.addEventListener("close",close);dialog.addEventListener("cancel",e=>{e.preventDefault();close();});
    $("close").onclick=close;$("read-tab").onclick=()=>showTab("read");$("settings-tab").onclick=()=>showTab("settings");
    const toggle=()=>{directory=!directory;$("dir-pane").hidden=!directory;$("directory").setAttribute("aria-expanded",String(directory));paintDirectory();};
    $("directory").onclick=toggle;$("position").onclick=toggle;$("dir-close").onclick=closeDirectory;
    $("sort").onclick=()=>{newestFirst=!newestFirst;page=0;paintDirectory();};
    $("prev").onclick=()=>select(entries[entries.indexOf(selected)-1]);$("next").onclick=()=>select(entries[entries.indexOf(selected)+1]);
    $("page-prev").onclick=()=>{page--;paintDirectory();};$("page-next").onclick=()=>{page++;paintDirectory();};
    $("search").oninput=e=>{query=e.target.value;page=0;paintDirectory();};
    $("mode").value=mode;$("mode").onchange=e=>{mode=e.target.value;pref.set("sidestoryReadMode",mode);};
    $("size").value=String(fontSize);$("size").onchange=e=>{fontSize=Number(e.target.value);pref.set("sidestoryFontSize",fontSize);};
    $("font").onclick=()=>{const sizes=[14,16,18,20];fontSize=sizes[(sizes.indexOf(fontSize)+1)%sizes.length];$("size").value=String(fontSize);pref.set("sidestoryFontSize",fontSize);select(selected);};
    $("floor").checked=floorEnabled;$("floor").onchange=e=>{floorEnabled=e.target.checked;pref.set("sidestoryFloorEntry",floorEnabled);observer?.disconnect();observer=null;chatHost=null;observeChat();updateFloor();};
    $("tags").oninput=()=>{dirty=true;draftTags=$("tags").value;feedback="标签尚未保存";feedbackError=false;updateFeedback();};
    $("detect").onclick=()=>{const found=detectStoryTags(chat()||[],getPlan(true));$("suggest").replaceChildren();
      if(!found.length){setText($("suggest"),"近期未发现明确标签，请手动填写。");return;}
      $("suggest").append(el("span","候选（点击加入，再应用）："));
      for(const tag of found){const b=el("button",tag,"menu_button");b.type="button";b.onclick=()=>{$("tags").value=[...new Set([...normalizeStoryTags($("tags").value).tags,tag])].join("\n");dirty=true;draftTags=$("tags").value;feedback="标签尚未保存";updateFeedback();};$("suggest").append(b);}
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
    $("isolation-apply").onclick=()=>void apply(!isolation.snapshot().requested);
    $("retry").onclick=()=>void apply(true);
    $("rescan").onclick=()=>void rebuild({latest:true});
    dirty=draftTags!==null;if(dirty)$("tags").value=draftTags;syncStatus();updateFeedback();showTab(tab);bindEvents();
    if(typeof dialog.showModal==="function")dialog.showModal();else dialog.setAttribute("open","");
    void rebuild({latest});return true;
  }
  function close(){
    if(!dialog)return;
    ++buildEpoch;if(pending!==null){win.clearTimeout(pending);pending=null;}
    clearFrame();const d=dialog;dialog=null;d.remove();entries=[];selected=null;building=false;directory=false;page=0;query="";index=null;malformedFloors.clear();activeChatKey=null;scanSummary="";
  }
  function mountDrawer(){
    if(disposed)return false;
    doc.getElementById("ft-sidestory-drawer")?.remove();
    const host=doc.querySelector("#freesia_turbo_drawer .ft-drawer-body");
    bindEvents();observeChat();queueFloor();
    if(!host)return false;
    if(drawer?.isConnected&&drawer.parentElement===host)return true;
    doc.getElementById(DRAWER_ID)?.remove();
    drawer=el("div",undefined,"ft-sr-drawer-entry");drawer.id=DRAWER_ID;
    drawer.innerHTML='<div class="ft-drawer-row"><button type="button" class="menu_button ft-sr-open">'+icon("book-open")+' 番外阅读器与设置</button><small class="ft-sr-drawer-status"></small></div><div class="ft-drawer-status">按需阅读小剧场；启用隔离可减少正文 DOM 与 AI 历史输入，不改原始记录。</div>';
    drawer.querySelector(".ft-sr-open").onclick=()=>open({tab:"settings"});host.append(drawer);syncStatus();return true;
  }
  return {open,close,mountDrawer,syncStatus,destroy(){disposed=true;close();for(const off of eventCleanups.splice(0))off();observer?.disconnect();if(floorTimer!==null)win.clearTimeout(floorTimer);removeFloor();drawer?.remove();drawer=null;latestCache=null;index=null;}};
}
