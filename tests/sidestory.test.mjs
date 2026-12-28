import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {normalizeStoryTags,parseStoryRanges,stripStoryRanges,indexMessage,createStoryIndex,createStoryExclusionPlan,wholeStoryDeletionRule,sliceStoryText,buildNativeStoryPattern} from "../modules/sidestory-parser.js";
import {createSideStoryIsolation,STORY_PREF,STORY_TAG_PREF,STORY_TAG_STORAGE} from "../modules/sidestory-isolation.js";
import {renderStoryMarkdown,selectStorySource,detectStoryTags,storyFavoriteKeys,storyTypography,scaleStoryFontValue} from "../modules/sidestory-reader.js";
import {createRegexShield} from "../modules/regex-shield.js";

const tags=["sidestory","小剧场","番外"];
const strip=(s,opt)=>stripStoryRanges(s,parseStoryRanges(s,tags),opt);
test("Chinese names, exact tag boundaries, inline attributes and case",()=>{
  assert.deepEqual(normalizeStoryTags("<小剧场>, SideStory, <番外>, sidestory, details, div, think"), {tags:["小剧场","sidestory","番外","details","div","think"],rejected:[]});
  assert.equal(strip('前<小剧场 a="1>2">一</小剧场>中<SIDESTORY>二</sidestory>尾<sidestory2>保留</sidestory2>'),'前中尾<sidestory2>保留</sidestory2>');
});
test("nested tags preserve exact external text and capture outer body",()=>{
  const raw="a<sidestory>外<sidestory>内</sidestory><番外>另一层</番外>余</sidestory>b";
  const p=parseStoryRanges(raw,tags);assert.equal(p.ranges.length,1);assert.equal(raw.slice(p.ranges[0].bodyStart,p.ranges[0].bodyEnd),"外<sidestory>内</sidestory><番外>另一层</番外>余");assert.equal(strip(raw),"ab");
});
test("unclosed/misnested finals never swallow normal text, verified preview can temporarily suppress",()=>{
  const s="正文<sidestory>完成</sidestory>中<小剧场>未闭合\n续正文";
  assert.equal(strip(s),"正文中<小剧场>未闭合\n续正文");
  assert.equal(strip(s,{preview:true}),"正文中");
  const bad="正常<sidestory><番外>错</sidestory>保留</番外>结";
  assert.equal(strip(bad),bad);assert.equal(strip(bad,{preview:true}),bad);
  assert.equal(strip("正文<sidestory>未完成"),"正文<sidestory>未完成");
});
test("skip fenced, quoted fenced, inline, indented, escaped, commented and HTML code",()=>{
  const protectedText=[
    "```xml\n<sidestory>代码</sidestory>\n```",
    "~~~xml\n<番外>代码</番外>\n~~~",
    "> ```xml\n> <小剧场>引用代码</小剧场>\n> ```",
    "`<sidestory>代码</sidestory>`",
    "    <sidestory>缩进代码</sidestory>",
    "\\<sidestory>示例\\</sidestory>",
    "<!-- <sidestory>注释</sidestory> -->",
    "<pre><sidestory>代码</sidestory></pre>",
    "<script>const x='<sidestory>代码</sidestory>';</script>"
  ].join("\n\n");
  assert.equal(strip(protectedText+"\n<番外>应剔除</番外>"),protectedText+"\n");
});
test("multiple details including nested details and interstitial prose round-trip exactly",()=>{
  const body="引言\n<details><summary>第一</summary>甲<details>内层</details></details>\n补充\n<details><summary>第二</summary>乙</details>\n结语";
  const mes="<sidestory>"+body+"</sidestory>";
  const parts=indexMessage({mes},tags).parts;
  assert.equal(parts.length,2);assert.equal(parts.map(p=>mes.slice(p.start,p.end)).join(""),body);
  assert.equal(parts[0].title,"第一");assert.equal(parts[1].title,"第二");
  assert.equal(selectStorySource({mes},parts[1],x=>x,tags,true).includes("结语"),true);
});
test("1800 messages: one index parse per unchanged message, updates and swipes invalidate only that message",()=>{
  const chat=Array.from({length:1800},(_,i)=>({mes:"正文<sidestory><details>一</details><details>二</details><details>三</details></sidestory>",swipe_id:0,name:"角色"}));
  const index=createStoryIndex(tags);assert.equal(chat.reduce((n,m)=>n+index.get(m).parts.length,0),5400);
  assert.equal(index.stats().scans,1800);
  chat.forEach(index.get);assert.equal(index.stats().scans,1800);
  chat[1770].mes="<番外>更新</番外>";chat[1771].swipe_id=1;chat.forEach(index.get);assert.equal(index.stats().scans,1802);
  assert.equal(index.get(chat[1770]).parts.length,1);
  assert.equal(index.get({mes:"<番外>隐藏</番外>",name:"角色",is_system:true}).parts.length,1);
  assert.equal(index.get({mes:"<番外>系统</番外>",name:"SillyTavern System",is_system:true}).parts.length,0);
});
test("candidate detection is conservative, only proposes tags, and Markdown preserves paragraphs",()=>{
  assert.deepEqual(detectStoryTags([{mes:"<小剧场>中文</小剧场><sidestory>二</sidestory><state>状态</state>"}]),["小剧场","sidestory"]);
  assert.equal(renderStoryMarkdown("首段\n\n第二段\n第三行\n\n**粗体**"),"<p>首段</p>\n<p>第二段<br>第三行</p>\n<p><strong>粗体</strong></p>");
  assert.match(renderStoryMarkdown("`<img src=x onerror=evil>`"),/&lt;img/);
});

function mockHost(){
  const eventSource=new EventEmitter(), prefs=new Map(), es={regex:[],disabledExtensions:[]};
  const chat=[{mes:"正文<sidestory>历史</sidestory>续文",name:"角色",swipe_id:0},{mes:"<sidestory>用户原文</sidestory>",is_user:true}];
  const ctx={chat,extensionSettings:es,eventSource,eventTypes:{GENERATION_STARTED:"start",GENERATION_ENDED:"end",GENERATION_STOPPED:"stop",CHAT_CHANGED:"change"},reloadCurrentChat:async()=>{},updateMessageBlock:(id,m)=>{ctx.repaired=m;}};
  let transforms={}, live=true;
  const calls=[];
  const engine={regex_placement:{AI_OUTPUT:2}, getRegexScripts:()=>es.regex,
    runRegexScript(r,raw){if(r.disabled)return raw;return transforms[r.findRegex]?transforms[r.findRegex](raw):raw.replace(/<sidestory>([\s\S]*?)<\/sidestory>/g,"<div>$1</div>");},
    getRegexedString(raw,placement,opt){
      for(const r of es.regex){
        if(r.placement?.includes(placement)&&((opt.isMarkdown&&r.markdownOnly)||(opt.isPrompt&&r.promptOnly))){
          calls.push([r.id,raw]);raw=this.runRegexScript(r,raw);
        }
      }return raw;
    }};
  const shield={async registerOwnedRegexTransforms(records){transforms=records;return {engine,live:()=>live,dispose(){transforms={};}};}};
  const win={document:{querySelector:()=>null},setTimeout};
  const iso=createSideStoryIsolation({win,context:()=>ctx,settingsStore:{get:(k,d)=>prefs.get(k)??d,set:(k,v)=>prefs.set(k,v)},regexShield:shield});
  return {iso,ctx,es,engine,calls,chat,shield,prefs,disableProvider:()=>{live=false;}};
}
test("display and prompt both strip before other regex; raw message untouched; reader bypasses only owned guards",async()=>{
  const h=mockHost();h.es.regex.push({id:"user-styles",findRegex:"user regex",markdownOnly:true,placement:[2]});
  assert.equal((await h.iso.apply({enabled:true,nextTags:tags,reload:false})).ok,true);
  assert.equal(h.iso.active(),true);
  const raw=h.chat[0].mes;
  assert.equal(h.engine.getRegexedString(raw,2,{isMarkdown:true}),"正文续文");
  assert.equal(h.calls.at(-1)[1],"正文续文");
  assert.equal(h.engine.getRegexedString(raw,2,{isPrompt:true}),"正文续文");
  assert.equal(h.engine.getRegexedString(raw,2,{}),raw);
  assert.equal(h.engine.getRegexedString(h.chat[1].mes,1,{isMarkdown:true}),h.chat[1].mes);
  assert.equal(h.iso.readerFormat("<sidestory>原美化</sidestory>"),"<div>原美化</div>");
  assert.equal(h.chat[0].mes,raw);
  const core=[{...h.chat[0],original_mes:raw}];h.iso.promptInterceptor(core);
  assert.equal(core[0].mes,"正文续文");assert.equal(core[0].original_mes,"正文续文");
  h.iso.promptInterceptor(h.chat);assert.equal(h.chat[0].mes,raw);
  assert.equal((await h.iso.apply({enabled:false,nextTags:tags,reload:false})).ok,true);
  assert.deepEqual(h.es.regex.map(r=>r.id),["user-styles"]);assert.equal(h.chat[0].mes,raw);
});
test("unsupported engine, disabled regex, existing standalone rule and changed priority fail closed",async()=>{
  const h=mockHost();
  h.es.disabledExtensions.push("regex");
  assert.equal((await h.iso.apply({enabled:true,nextTags:tags,reload:false})).ok,false);assert.equal(h.es.regex.length,0);
  h.es.disabledExtensions=[];h.es.regex.push({id:"freesia-sidestory-knight-global-regex",disabled:false});
  assert.equal((await h.iso.apply({enabled:true,nextTags:tags,reload:false})).ok,false);assert.equal(h.es.regex.length,1);
  h.es.regex.length=0;await h.iso.apply({enabled:true,nextTags:tags,reload:false});assert.equal(h.iso.active(),true);
  h.es.regex.unshift({id:"other",disabled:true});
  assert.equal(h.iso.active(),false);
  assert.equal(h.engine.getRegexedString(h.chat[0].mes,2,{isMarkdown:true}),h.chat[0].mes);
  h.iso.destroy();assert.deepEqual(h.es.regex.map(r=>r.id),["other"]);
});
test("active stream hides only verified open tail, prompt retains malformed final, single row recovery",async()=>{
  const h=mockHost();await h.iso.apply({enabled:true,nextTags:tags,reload:false});
  h.ctx.eventSource.emit("start","normal",{},false);
  h.chat[0].mes="正文<sidestory>流式未完成";
  h.ctx.streamingProcessor={messageId:0,isFinished:false,isStopped:false,type:"normal"};
  assert.equal(h.engine.getRegexedString(h.chat[0].mes,2,{isMarkdown:true}),"正文");
  assert.equal(h.engine.getRegexedString(h.chat[0].mes,2,{isPrompt:true}),h.chat[0].mes);
  assert.equal((await h.iso.apply({enabled:false,nextTags:tags,reload:false})).ok,false);
  h.ctx.streamingProcessor.isFinished=true;
  h.ctx.eventSource.emit("end");
  await new Promise(r=>setTimeout(r,10));
  assert.equal(h.ctx.repaired,h.chat[0]);assert.equal(h.engine.getRegexedString(h.chat[0].mes,2,{isMarkdown:true}),h.chat[0].mes);
  h.iso.destroy();
});
test("real shared RegexShield provider seam leaves TT shielding and WASM off; two sentinel transforms only", async t=>{
  const source=`export const regex_placement={AI_OUTPUT:2};
  export const RegexProvider={instance:{get(source){const m=/^\\/(.*)\\/([a-z]*)$/.exec(source);return m?new RegExp(m[1],m[2]):new RegExp(source)}}};
  export function getRegexScripts(){return globalThis.__storyTestRules}
  export function runRegexScript(r,raw){return raw.replace(RegexProvider.instance.get(r.findRegex),()=>r.replaceString)}
  export function getRegexedString(raw,p,opt){for(const r of getRegexScripts())if(r.placement.includes(p)&&((r.markdownOnly&&opt.isMarkdown)||(r.promptOnly&&opt.isPrompt)))raw=runRegexScript(r,raw);return raw}`;
  const url="data:text/javascript,"+encodeURIComponent(source)+"#/scripts/extensions/regex/engine.js";
  const engine=await import(url),original=engine.RegexProvider.instance.get;
  const doc=new EventTarget();doc.getElementById=()=>null;doc.querySelector=()=>null;
  const listen=t.mock.method(doc,"addEventListener"),fetch=t.mock.fn(async()=>({ok:false}));
  const prefs=new Map(),rules=[];globalThis.__storyTestRules=rules;
  const c={extensionSettings:{regex:rules,disabledExtensions:[]},eventSource:new EventEmitter(),chat:[]};
  globalThis.window={__TAURITAVERN_HOST__:{},AbortController,RegExp,TextEncoder,TextDecoder,fetch,document:doc,performance:{getEntriesByType:()=>[{name:url}],now:()=>performance.now()},setTimeout,clearTimeout};
  globalThis.document=doc;
  t.after(()=>{delete globalThis.window;delete globalThis.document;delete globalThis.__storyTestRules;});
  const store={get:(k,d)=>prefs.get(k)??d,set:(k,v)=>prefs.set(k,v)};
  const shield=createRegexShield({settingsStore:store});
  const iso=createSideStoryIsolation({win:window,context:()=>c,settingsStore:store,regexShield:shield});
  await shield.boot();assert.equal(engine.RegexProvider.instance.get,original);
  assert.equal((await iso.apply({enabled:true,nextTags:tags,reload:false})).ok,true);
  assert.equal(shield.prefs.enabled,false);assert.equal(listen.mock.calls.length,0);assert.equal(fetch.mock.calls.length,0);
  assert.equal(engine.getRegexedString("a<番外>小说</番外>b",2,{isPrompt:true}),"ab");
  assert.equal("abc".replace(engine.RegexProvider.instance.get("/b/g"),"Z"),"aZc");
  shield.setEnabled(true);await new Promise(r=>setImmediate(r));
  assert.equal(engine.getRegexedString("a<番外>小说</番外>b",2,{isMarkdown:true}),"ab");
  shield.setEnabled(false);assert.equal(engine.getRegexedString("a<番外>小说</番外>b",2,{isPrompt:true}),"ab");
  iso.destroy();assert.equal(rules.length,0);assert.equal(engine.RegexProvider.instance.get,original);
  shield.destroy();
});
test("capture tags are saved even if isolation is unsupported, including pasted pairs",async()=>{
  const h=mockHost();
  h.es.disabledExtensions.push("regex");
  const result=await h.iso.apply({enabled:true,nextTags:"＜小剧场＞</小剧场>, <Theater>",reload:false});
  assert.equal(result.ok,false);assert.equal(result.tagsSaved,true);
  assert.deepEqual(h.prefs.get(STORY_TAG_PREF),["小剧场","theater"]);
  assert.deepEqual(h.iso.snapshot().tags,["小剧场","theater"]);
  const invalid=await h.iso.apply({enabled:false,nextTags:"script",reload:false});
  assert.equal(invalid.tagsSaved,false);assert.deepEqual(h.iso.snapshot().tags,["小剧场","theater"]);
});

test("explicit details and second tag work with comma, newlines, pasted attributes and nesting",()=>{
  const expected=["details","小剧场"];
  for(const raw of ["details, 小剧场","details\n小剧场","<details open class='story'>，＜小剧场＞</小剧场>","&lt;details&gt;\n小剧场"]){
    assert.deepEqual(normalizeStoryTags(raw),{tags:expected,rejected:[]});
  }
  const msg={mes:"正文<details open><summary>番外标题</summary>第一段<details><summary>内嵌</summary>内部</details>末尾</details><小剧场>第二篇</小剧场>正文"};
  const parts=indexMessage(msg,expected).parts;
  assert.equal(parts.length,2);assert.equal(parts[0].title,"番外标题");assert.equal(parts[1].tag,"小剧场");
  assert.equal(stripStoryRanges(msg.mes,parseStoryRanges(msg.mes,expected)),"正文正文");
});
test("capture save is immediate during generation and persists across controller recreation with stale host settings",async()=>{
  const h=mockHost(),memory=new Map();
  const win={document:{querySelector:()=>null},setTimeout,localStorage:{getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)}};
  const store={get:(k,d)=>h.prefs.get(k)??d,set:(k,v)=>h.prefs.set(k,v)};
  const iso=createSideStoryIsolation({win,context:()=>h.ctx,settingsStore:store,regexShield:h.shield});
  await iso.apply({enabled:true,nextTags:"sidestory",reload:false});
  h.ctx.eventSource.emit("start","normal",{},false);
  const result=iso.saveCaptureTags("details, 小剧场, script");
  assert.equal(result.ok,true);assert.equal(result.persisted,true);assert.deepEqual(result.rejected,["script"]);
  assert.deepEqual(iso.snapshot().tags,["details","小剧场"]);assert.deepEqual(iso.snapshot().isolationTags,["sidestory"]);assert.equal(iso.snapshot().pending,true);
  assert.equal((await iso.apply({enabled:true,reload:false})).ok,false);
  assert.deepEqual(JSON.parse(memory.get(STORY_TAG_STORAGE)).tags,["details","小剧场"]);
  iso.destroy();h.prefs.set(STORY_TAG_PREF,["sidestory"]);
  const reopened=createSideStoryIsolation({win,context:()=>h.ctx,settingsStore:store,regexShield:h.shield});
  assert.deepEqual(reopened.snapshot().tags,["details","小剧场"]);
  assert.equal(reopened.saveCaptureTags("script, ???").ok,false);
  assert.deepEqual(reopened.snapshot().tags,["details","小剧场"]);reopened.destroy();
});

const branchDeletion={id:"preset-delete-branches",findRegex:String.raw`/\s*<branches>[\s\S]*?</branches>\s*/g`,replaceString:"",placement:[2],promptOnly:true,disabled:false,minDepth:null,maxDepth:null,substituteRegex:0};
test("explicit prompt removal of branches excludes nested details but keeps legitimate stories and original raw",()=>{
  const raw="正文<枝杈>无关</枝杈><branches><details><summary>分支选项</summary>误捕获</details></branches><details><summary>真番外</summary>真正内容</details>";
  const plan=createStoryExclusionPlan({rules:[branchDeletion],captureTags:["details"]});
  assert.deepEqual(plan.autoTags,["branches"]);
  const indexed=indexMessage({mes:raw},["details"],plan);
  assert.equal(indexed.parts.length,1);assert.equal(indexed.parts[0].title,"真番外");assert.equal(indexed.excludedCount,1);
  assert.equal(selectStorySource({mes:raw},indexed.parts[0],x=>x,["details"],false),"<summary>真番外</summary>真正内容");
  assert.match(raw,/误捕获/);
  const embedded="<sidestory>引言<details><summary>第一篇</summary>正文<branches><details>误捕获</details></branches>结尾</details><details><summary>第二篇</summary>第二篇正文</details></sidestory>";
  const p=createStoryExclusionPlan({rules:[branchDeletion],captureTags:["sidestory","details"]});
  const result=indexMessage({mes:embedded},["sidestory","details"],p);
  assert.equal(result.parts.length,2);for(const e of result.parts)assert.doesNotMatch(selectStorySource({mes:embedded},e,x=>x,["sidestory","details"],true),/误捕获|<branches>/);
});
test("exclusion honours only enabled applicable exact removal; own story deletion does not prevent archive",()=>{
  for(const patch of [{disabled:true},{replaceString:"保留"},{placement:[1]},{promptOnly:false,markdownOnly:false},{maxDepth:1},{minDepth:1},{findRegex:"/<branches>.*<\/branches>/g"}]){
    assert.equal(wholeStoryDeletionRule({...branchDeletion,...patch}),null);
  }
  assert.ok(wholeStoryDeletionRule({...branchDeletion,findRegex:String.raw`/\s*<branches>[\s\S]*?<\/branches>\s*/g`}));
  const storyDelete={...branchDeletion,findRegex:String.raw`/<details>[\s\S]*?<\/details>/g`};
  const raw="<branches><details>A</details></branches><details>B</details>";
  assert.equal(indexMessage({mes:raw},["details"],createStoryExclusionPlan({rules:[storyDelete],captureTags:["details"]})).parts.length,2);
  const manually=createStoryExclusionPlan({rules:[],captureTags:["details"],manualTags:["branches"]});
  assert.equal(indexMessage({mes:raw},["details"],manually).parts.length,1);
  const missing="<branches>".repeat(20000)+"<details>正常番外</details>";
  assert.equal(createStoryExclusionPlan({rules:[branchDeletion],captureTags:["details"]}).ranges(missing).length,0);
});
test("native allowed regex list includes preset branch deletion without rerunning it; manual exclusion persists",async()=>{
  const h=mockHost();
  let allowedCalls=0;const engine={getRegexScripts(opts){assert.equal(opts.allowedOnly,true);allowedCalls++;return [branchDeletion];}};
  const iso=createSideStoryIsolation({win:{document:{querySelector:()=>null},setTimeout},context:()=>h.ctx,settingsStore:{get:(k,d)=>h.prefs.get(k)??d,set:(k,v)=>h.prefs.set(k,v)},regexShield:{getReaderRegexEngine:async()=>engine}});
  iso.saveCaptureTags("details");await iso.prepareReaderFormat();
  const plan=iso.capturePlan();assert.equal(plan.native,true);assert.deepEqual(plan.autoTags,["branches"]);assert.ok(allowedCalls);
  iso.saveExclusionTags("choices");assert.deepEqual(iso.snapshot().excludedTags,["choices"]);assert.equal(indexMessage({mes:"<choices><details>A</details></choices><details>B</details>"},["details"],iso.capturePlan()).parts.length,1);
  assert.deepEqual(h.prefs.get("sidestoryExcludedContainers"),["choices"]);iso.destroy();
});

test("scoped section > details captures and strips only direct children, retains surrounding prose",()=>{
 const tags=normalizeStoryTags("section > details, 小剧场").tags;
 assert.deepEqual(tags,["section > details","小剧场"]);
 const raw="<details>外层状态</details><section>普通文字<details><summary>番外</summary>内部<details>嵌套</details></details>结尾<div><details>非直接子标签</details></div></section><小剧场>另一篇</小剧场>";
 const parsed=parseStoryRanges(raw,tags);
 assert.equal(parsed.ranges.length,2);
 assert.equal(stripStoryRanges(raw,parsed),"<details>外层状态</details><section>普通文字结尾<div><details>非直接子标签</details></div></section>");
 assert.equal(indexMessage({mes:raw},tags).parts[0].tag,"section > details");
});
test("native regex fallback installs real display/prompt patterns and removes stored stories before render",async()=>{
 const h=mockHost(),store={get:(k,d)=>h.prefs.get(k)??d,set:(k,v)=>h.prefs.set(k,v)};
 const engine={getRegexScripts:()=>h.es.regex,runRegexScript(rule,raw){const p=rule.findRegex,last=p.lastIndexOf("/");return raw.replace(new RegExp(p.slice(1,last),p.slice(last+1)),rule.replaceString);},getRegexedString(raw,p,opt){for(const r of h.es.regex)if(!r.disabled&&r.placement.includes(p)&&((opt.isMarkdown&&r.markdownOnly)||(opt.isPrompt&&r.promptOnly)))raw=this.runRegexScript(r,raw);return raw;}};
 const iso=createSideStoryIsolation({win:{document:{querySelector:()=>null},setTimeout},context:()=>h.ctx,settingsStore:store,regexShield:{getReaderRegexEngine:async()=>engine,registerOwnedRegexTransforms:async()=>null}});
 iso.saveCaptureTags("details");assert.equal(iso.requestAutomaticIsolation(),false);
 assert.equal((await iso.apply({enabled:true,reload:false})).ok,true);
 assert.equal(iso.snapshot().installMode,"native");assert.equal(h.es.regex.length,2);assert.ok(h.es.regex.every(r=>r.findRegex.includes("details")));
 const raw="正文<details><summary>番外</summary>外层<details>内层</details>结尾</details>续文";
 assert.equal(engine.getRegexedString(raw,2,{isMarkdown:true}),"正文续文");
 assert.equal(engine.getRegexedString(raw,2,{isPrompt:true}),"正文续文");
 assert.match(iso.readerFormat(raw),/番外/);assert.equal(h.es.regex[0].disabled,false);
 assert.equal(engine.getRegexedString("正文<details>未完成",2,{isMarkdown:true}),"正文<details>未完成");
 await iso.apply({enabled:true,nextTags:"section > details",reload:false});
 assert.equal(iso.snapshot().active,true);assert.equal(engine.getRegexedString("<details>普通</details><section><details>番外</details></section>",2,{isMarkdown:true}),"<details>普通</details>");
 await iso.apply({enabled:false,reload:false});assert.equal(h.es.regex.length,0);assert.equal(iso.requestAutomaticIsolation(),false);
 iso.destroy();
});

test("legacy auto-enabled preferences cannot enable story feature; explicit opt-in persists, removes only owned rules on disabled boot",async()=>{
  const h=mockHost(),store={get:(k,d)=>h.prefs.get(k)??d,set:(k,v)=>h.prefs.set(k,v)};
  await h.iso.apply({enabled:true,reload:false});const owned=h.es.regex.map(r=>({...r}));
  h.iso.destroy();h.prefs.delete(STORY_PREF);h.prefs.set("sidestoryIsolation",true);h.prefs.set(STORY_TAG_PREF,["details"]);
  h.es.regex.push(...owned,{id:"user-regex"});let saveCount=0;h.ctx.saveSettingsDebounced=()=>saveCount++;
  const fresh=createSideStoryIsolation({win:{document:{querySelector:()=>null},setTimeout},context:()=>h.ctx,settingsStore:store,regexShield:h.shield});
  assert.equal(fresh.snapshot().requested,false);assert.deepEqual(fresh.snapshot().tags,["details"]);
  await fresh.boot();assert.deepEqual(h.es.regex.map(r=>r.id),["user-regex"]);assert.equal(saveCount,1);
  assert.equal(h.ctx.eventSource.listenerCount("start"),0);fresh.saveCaptureTags("小剧场");assert.equal(fresh.requestAutomaticIsolation(),false);
  assert.equal(fresh.snapshot().requested,false);assert.equal(h.es.regex.length,1);
  assert.equal((await fresh.apply({enabled:true,nextTags:"sidestory",reload:false})).ok,true);
  assert.equal(h.prefs.get(STORY_PREF),true);
  await fresh.apply({enabled:false,reload:false});assert.equal(h.prefs.get(STORY_PREF),false);
  assert.equal(h.ctx.eventSource.listenerCount("start"),0);fresh.destroy();
});

test("standalone favorites hash remains discoverable from wrapper details and interstitial prose",()=>{
 const raw="<sidestory>引言<details><summary>A</summary>甲</details>补充<details><summary>B</summary>乙</details>结语</sidestory>";
 const legacy="<details><summary>A</summary>甲</details>";let hash=2166136261;
 for(const char of legacy){hash^=char.charCodeAt(0);hash=Math.imul(hash,16777619);}
 const entry={...indexMessage({mes:raw},["sidestory"]).parts[0],rawRef:raw};
 assert.ok(storyFavoriteKeys(entry).includes(legacy.length+"|"+(hash>>>0).toString(36)));
});


test("reading typography follows host, reduces and enlarges proportionally, with 12px floor",()=>{
  assert.deepEqual(storyTypography(18),{size:18,pxScale:1.2});
  assert.equal(storyTypography(20,.8).size,16);
  assert.equal(storyTypography(13,.8).size,12);
  assert.equal(storyTypography(20,1.3).size,26);
  assert.equal(storyTypography(20,99).size,20);
  assert.match(scaleStoryFontValue("18px"),/max\(12px, calc\(18px \* var\(--ft-story-px-scale\)\)\)/);
  assert.equal(scaleStoryFontValue(".9em"),"max(12px, .9em)");
  assert.equal(scaleStoryFontValue("inherit"),"inherit");
});
