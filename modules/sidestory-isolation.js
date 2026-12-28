import { DEFAULT_STORY_TAGS, normalizeStoryTags, parseStoryRanges, stripStoryRanges, createStoryExclusionPlan } from "./sidestory-parser.js";

export const STORY_PREF = "sidestoryIsolation";
export const STORY_TAG_PREF = "sidestoryTags";
export const STORY_EXCLUSION_PREF = "sidestoryExcludedContainers";
export const STORY_TAG_STORAGE = "freesia-turbo:sidestory-tags:v2";
export const STORY_INTERCEPTOR = "FreesiaTurboSideStoryPrompt";
const IDS = ["d17796af-9a0a-4a18-a3b3-5d6731dfe101","d17796af-9a0a-4a18-a3b3-5d6731dfe102"];
const MARKERS = ["/(?!)freesia_turbo_sidestory_display_v1/g","/(?!)freesia_turbo_sidestory_prompt_v1/g"];
const LEGACY = "freesia-sidestory-knight-global-regex";
const isOwn = r => IDS.includes(r?.id);
function markerRecords(){
  return IDS.map((id,i)=>({id,scriptName:"Freesia 加速侠 · 番外隔离（托管："+(i===0?"显示":"上下文")+"）",
    findRegex:MARKERS[i],replaceString:"",trimStrings:[],placement:[2],disabled:false,markdownOnly:i===0,promptOnly:i===1,
    runOnEdit:true,substituteRegex:0,minDepth:null,maxDepth:null}));
}
function validRecord(r,i){
  return r?.id===IDS[i]&&r.findRegex===MARKERS[i]&&!r.disabled&&r.markdownOnly===(i===0)&&r.promptOnly===(i===1)&&
    r.placement?.length===1&&r.placement[0]===2&&r.runOnEdit===true&&Number(r.substituteRegex)===0&&r.minDepth==null&&r.maxDepth==null;
}
function removeOwned(ctx){
  const list=ctx?.extensionSettings?.regex;
  if(!Array.isArray(list))return;
  // Preserve the array identity for existing native manager references.
  for(let i=list.length-1;i>=0;i--)if(isOwn(list[i]))list.splice(i,1);
}
function actorMessage(m){return m&&!m.is_user&&!m.is_system&&typeof m.mes==="string";}

export function createSideStoryIsolation({win,context,settingsStore,regexShield,onChange=()=>{}}){
  let stored;
  // Mirror capture choices locally just like the original standalone reader,
  // so delayed/missing host settings cannot restore the default on reload.
  try{stored=JSON.parse(win.localStorage?.getItem(STORY_TAG_STORAGE)||"null");}catch{}
  let captureTags=normalizeStoryTags(stored?.tags||settingsStore.get(STORY_TAG_PREF,DEFAULT_STORY_TAGS)).tags;
  if(!captureTags.length)captureTags=[...DEFAULT_STORY_TAGS];
  let excludedTags=normalizeStoryTags(stored?.excluded??settingsStore.get(STORY_EXCLUSION_PREF,[])).tags;
  let tags=[...captureTags];
  const pendingTags=()=>tags.join(",")!==captureTags.join(",");
  const needleFor=()=>new RegExp("<(?:"+tags.join("|")+")(?=[\\s/>])","iu");
  let needle=needleFor();
  let requested=settingsStore.get(STORY_PREF,false)===true, binding=null,boundContext=null, disposed=false, busy=false, epoch=0, bypass=0;
  let reason=requested?"正在检测宿主渲染接口":"未启用：仅阅读，不剔除正文或上下文";
  let generating=false, previewOwner=null, previewRepairPending=null, eventCleanups=[], eventSource=null;
  let filterCalls=0,removed=0;
  const ctx=()=>{try{return context()||null;}catch{return null;}};
  const notify=()=>{try{onChange(snapshot());}catch{}};
  function recordStatus(){
    const c=ctx(),es=c?.extensionSettings;
    if(!binding?.live?.()||!es||es!==boundContext?.extensionSettings)return false;
    if(es.disabledExtensions?.includes("regex"))return false;
    return validRecord(es.regex?.[0],0)&&validRecord(es.regex?.[1],1);
  }
  const active=()=>requested&&recordStatus();
  function snapshot(){
    return {requested, active:active(), busy,tags:[...captureTags],isolationTags:[...tags],pending:requested&&pendingTags(),generating,
      excludedTags:[...excludedTags],reason:requested&&pendingTags()?"捕获标签已保存；隔离仍使用旧标签，请同步隔离后刷新聊天。":requested&&!busy&&binding&&!active()?"番外隔离规则已被移动、停用或替换；请重新应用，当前不剔除内容":reason,
      filterCalls,removed};
  }
  function parse(raw){
    return parseStoryRanges(raw,tags,{excluded:probe?[]:filterPlan?.ranges(raw)||[]});
  }
  let probe=false, readerEngine=null, readerEnginePromise=null, filterPlan=null;
  function currentRules(){
    const c=ctx(),es=c?.extensionSettings;
    if(es?.disabledExtensions?.includes("regex"))return {rules:[],native:false};
    const engine=binding?.engine||readerEngine;
    if(typeof engine?.getRegexScripts==="function"){
      try{const rules=engine.getRegexScripts({allowedOnly:true});if(Array.isArray(rules))return {rules,native:true};}catch{}
    }
    return {rules:Array.isArray(es?.regex)?es.regex:[],native:false};
  }
  function capturePlan(){
    const {rules,native}=currentRules();
    const plan=createStoryExclusionPlan({rules,captureTags,manualTags:excludedTags});
    filterPlan=createStoryExclusionPlan({rules,captureTags:tags,manualTags:excludedTags});
    return {...plan,native};
  }
  function transform(raw,mode){
    if(disposed||bypass||(!probe&&!active()))return raw;
    if(typeof raw!=="string"||!raw.includes("<")||!needle.test(raw))return raw;
    const parsed=parse(raw);
    let preview=false;
    if(mode==="display"&&generating&&parsed.unfinished!==null){
      const c=ctx(),p=c?.streamingProcessor,m=c?.chat?.[p?.messageId];
      // Tail suppression only on the exact active actor buffer, not history or
      // prompts. On a stopped/malformed final response the original tail stays.
      preview=Boolean(p&&p.isFinished===false&&p.isStopped===false&&actorMessage(m)&&m.mes===raw&&
        ["normal","continue","swipe","regenerate",undefined].includes(p.type));
      if(preview)previewOwner={chat:c.chat,id:p.messageId,message:m};
    }
    const out=stripStoryRanges(raw,parsed,{preview});
    if(out!==raw&&!probe){filterCalls++;removed+=raw.length-out.length;}
    return out;
  }
  function bindEvents(){
    const c=ctx(),source=c?.eventSource,et=c?.eventTypes||c?.event_types||{};
    if(source===eventSource)return;
    for(const off of eventCleanups.splice(0))off();
    eventSource=source;
    if(!source?.on)return;
    const bind=(ev,fn)=>{
      if(!ev)return;const off=source.on(ev,fn);
      eventCleanups.push(()=>{try{if(typeof off==="function")off();else (source.removeListener||source.off)?.call(source,ev,fn);}catch{}});
    };
    bind(et.GENERATION_STARTED||"generation_started",(type,options,dryRun)=>{
      if(dryRun||options?.dryRun||options?.quiet_prompt||["quiet","impersonate"].includes(type))return;
      generating=true;previewOwner=null;capturePlan();notify();
    });
    const end=()=>{
      generating=false;
      // Re-render precisely one interrupted, unclosed tail if it was hidden
      // in a confirmed streaming preview. Do not rescan/reload the transcript.
      const owner=previewOwner;previewOwner=null;
      if(owner&&active()&&ctx()?.chat===owner.chat&&owner.chat[owner.id]===owner.message&&parse(owner.message.mes).malformed){
        const ticket={};previewRepairPending=ticket;
        win.setTimeout(()=>{
          if(previewRepairPending!==ticket||disposed||generating||!active()||ctx()?.chat!==owner.chat||owner.chat[owner.id]!==owner.message)return;
          previewRepairPending=null;
          try{ctx()?.updateMessageBlock?.(owner.id,owner.message);}catch{}
        },0);
      }
      notify();
    };
    bind(et.GENERATION_ENDED||"generation_ended",end);
    bind(et.GENERATION_STOPPED||"generation_stopped",end);
    bind(et.CHAT_CHANGED||"chat_id_changed",()=>{generating=false;previewOwner=null;previewRepairPending=null;capturePlan();notify();});
  }
  function stop(){
    removeOwned(boundContext); if(ctx()?.extensionSettings!==boundContext?.extensionSettings)removeOwned(ctx());
    binding?.dispose();binding=null;boundContext=null;previewOwner=null;previewRepairPending=null;
  }
  async function install(){
    const ticket=++epoch;
    stop(); busy=true;reason="正在验证显示与上下文剔除接口";notify();
    let handle;
    try{
      const c=ctx(),es=c?.extensionSettings;
      if(!c||!es||!Array.isArray(es.regex)||es.disabledExtensions?.includes("regex"))throw Error("宿主正则扩展未启用或未初始化");
      if(es.regex.some(r=>r?.id===LEGACY&&!r.disabled))throw Error("检测到独立番外侠的全局隐藏正则，请先关闭或移除该条正则，避免重复处理");
      handle=await regexShield.registerOwnedRegexTransforms({[MARKERS[0]]:raw=>transform(raw,"display"),[MARKERS[1]]:raw=>transform(raw,"prompt")});
      if(ticket!==epoch||disposed||!requested||ctx()?.extensionSettings!==es){handle?.dispose();return false;}
      const engine=handle?.engine;
      if(!handle?.live()||typeof engine?.getRegexScripts!=="function"||engine.regex_placement?.AI_OUTPUT!==2)throw Error("宿主没有可验证的正则处理接口（旧版 ST / 部分 TT）");
      readerEngine=engine;capturePlan();
      const records=markerRecords(), tag=tags[0], sample="FT正文<"+tag+">FT番外</"+tag+">FT续文";
      // The exact native regex callback must traverse the owned scoped seam.
      probe=true;
      try{for(const r of records)if(engine.runRegexScript(r,sample)!=="FT正文FT续文")throw Error("宿主正则自检未通过");}
      finally{probe=false;}
      es.regex.unshift(...records);
      const ordered=engine.getRegexScripts({allowedOnly:true});
      if(ordered?.[0]!==records[0]||ordered?.[1]!==records[1]){removeOwned(c);throw Error("无法确认优先于其他显示/提示词正则执行");}
      binding=handle;boundContext=c;handle=null;
      if(!active())throw Error("托管规则状态未通过验证");
      reason="已启用：完整番外在正文创建与上下文组装之前剔除；历史原文保留";
      return true;
    }catch(err){
      handle?.dispose();if(ticket===epoch){stop();reason="未生效："+String(err?.message||err);}
      return false;
    }finally{
      if(ticket===epoch){busy=false;notify();}
    }
  }
  function isGeneratingNow(){
    const c=ctx(),p=c?.streamingProcessor;
    let hostGenerating=false;
    try{hostGenerating=typeof c?.isGenerating==="function"?Boolean(c.isGenerating()):c?.isGenerating===true;}catch{}
    return generating||hostGenerating||Boolean(p&&p.isFinished===false&&!p.isStopped&&p.messageId>=0);
  }
  function saveCaptureTags(nextTags){
    if(disposed)return {ok:false,tagsSaved:false,message:"阅读器已卸载"};
    const valid=normalizeStoryTags(nextTags);
    if(!valid.tags.length)return {ok:false,tagsSaved:false,rejected:valid.rejected,message:valid.rejected.length?"没有可用标签："+valid.rejected.join("、")+"。原已保存设置未改动。":"请至少填写一个捕获标签。原已保存设置未改动。"};
    captureTags=[...valid.tags];capturePlan();
    let localSaved=false,hostSaved=false;
    try{
      const json=JSON.stringify({tags:captureTags,excluded:excludedTags});
      win.localStorage?.setItem(STORY_TAG_STORAGE,json);
      localSaved=win.localStorage?.getItem(STORY_TAG_STORAGE)===json;
    }catch{}
    try{settingsStore.set(STORY_TAG_PREF,[...captureTags]);hostSaved=JSON.stringify(settingsStore.get(STORY_TAG_PREF,[]))===JSON.stringify(captureTags);}catch{}
    notify();
    return {ok:true,tagsSaved:true,persisted:localSaved||hostSaved,tags:[...captureTags],rejected:valid.rejected,message:(localSaved||hostSaved?"标签已保存":"标签已在本次会话生效，持久化失败")+"："+captureTags.map(t=>"<"+t+">").join("、")+(valid.rejected.length?"；以下无效或代码保护标签未采纳："+valid.rejected.join("、"):"")+"。"};
  }
  function saveExclusionTags(input){
    const valid=normalizeStoryTags(input);
    if(!valid.tags.length&&valid.rejected.length)return {ok:false,message:"排除标签无效："+valid.rejected.join("、")+"，原设置未改动。"};
    excludedTags=[...valid.tags];
    let localSaved=false,hostSaved=false;
    try{const json=JSON.stringify({tags:captureTags,excluded:excludedTags});win.localStorage?.setItem(STORY_TAG_STORAGE,json);localSaved=win.localStorage?.getItem(STORY_TAG_STORAGE)===json;}catch{}
    try{settingsStore.set(STORY_EXCLUSION_PREF,[...excludedTags]);hostSaved=JSON.stringify(settingsStore.get(STORY_EXCLUSION_PREF,[]))===JSON.stringify(excludedTags);}catch{}
    capturePlan();notify();
    return {ok:true,persisted:localSaved||hostSaved,message:(localSaved||hostSaved?"已保存手动排除":"手动排除已在本次会话生效")+"："+(excludedTags.map(t=>"<"+t+">").join("、")||"无")+(valid.rejected.length?"；未采纳："+valid.rejected.join("、"):"")+"。"};
  }
  function isEditingMessage(){
    const nodes=win.document?.querySelectorAll?.("#chat .edit_textarea,#chat .reasoning_edit_textarea");
    if(!nodes)return Boolean(win.document?.querySelector?.("#chat .edit_textarea:not([hidden]),#chat .reasoning_edit_textarea:not([hidden])"));
    return [...nodes].some(node=>!node.hidden&&node.getClientRects().length>0);
  }
  async function apply({enabled,nextTags=captureTags,reload=true}){
    if(disposed||busy)return {ok:false,tagsSaved:false,message:"隔离正在处理，请稍后同步"};
    if((requested||enabled)&&(isGeneratingNow()||isEditingMessage()))return {ok:false,tagsSaved:false,message:"请先停止生成并退出消息编辑，再同步隔离；已保存的捕获标签不受影响"};
    const saved=saveCaptureTags(nextTags);
    if(!saved.ok)return saved;
    const previousRequested=requested, previousActive=active(), previousTags=tags.join(",");
    tags=[...captureTags];needle=needleFor();requested=!!enabled;capturePlan();
    settingsStore.set(STORY_PREF,requested);
    bindEvents();
    let ok=true;
    if(requested)ok=await install();else{++epoch;stop();for(const off of eventCleanups.splice(0))off();eventSource=null;reason="未启用：仅阅读，不剔除正文或上下文";notify();}
    if(reload&&(previousActive||ok&&requested)&&(previousRequested!==requested||previousActive!==active()||previousTags!==tags.join(",")||ok&&requested)){
      const c=ctx();
      if(c?.chat?.length && typeof c.reloadCurrentChat==="function"){
        busy=true;notify();
        try {await c.reloadCurrentChat();}
        catch{reason+="；当前页面未刷新，请重新打开聊天";}
        finally{busy=false;notify();}
      } else if(c?.chat?.length)reason+="；请重新打开聊天以刷新现有楼层";
    }
    notify();return {...saved,ok,tagsSaved:true,tags:[...captureTags],isolationActive:active(),message:reason};
  }
  async function boot(){
    if(disposed)return;
    if(requested)bindEvents();
    if(active()||busy)return;
    if(requested){await install();if(active()&&ctx()?.chat?.length){reason+="；如果已有历史楼层显示番外，请重新打开聊天";notify();}}
    else{removeOwned(ctx());notify();}
  }
  function promptInterceptor(coreChat){
    // ST passes a request-local copy after prompt regex; original_mes is a
    // separate continuation/prefill path. Never mutate a stored chat array or
    // a retained message object. Other providers can add content later.
    const c=ctx();
    if(!active()||!Array.isArray(coreChat)||coreChat===c?.chat)return;
    for(let i=0;i<coreChat.length;i++){
      const m=coreChat[i];if(!actorMessage(m))continue;
      const mes=transform(m.mes,"prompt"), original=m.original_mes===m.mes?mes:typeof m.original_mes==="string"?transform(m.original_mes,"prompt"):m.original_mes;
      if(mes!==m.mes||original!==m.original_mes)coreChat[i]={...m,mes,...(typeof m.original_mes==="string"?{original_mes:original}:{})};
    }
  }
  function readerFormat(raw,{name,depth}={}){
    // Apply other display-only regex on demand, not our own stripping rule or
    // non-display regex. No host messageFormatter call, which could mutate #0.
    const engine=binding?.engine||readerEngine;
    if(!engine?.getRegexedString)return raw;
    bypass++;
    try{return engine.getRegexedString(raw,2,{isMarkdown:true,characterOverride:name,depth})||raw;}
    catch{return raw;}
    finally{bypass--;}
  }
  async function prepareReaderFormat(){
    if(binding?.engine||readerEngine)return false;
    if(!readerEnginePromise)readerEnginePromise=Promise.resolve().then(()=>regexShield.getReaderRegexEngine?.()).then(engine=>{if(!disposed&&engine)readerEngine=engine;return !!engine;}).catch(()=>false);
    return readerEnginePromise;
  }
  return {boot,apply,saveCaptureTags,saveExclusionTags,capturePlan,snapshot,active,readerFormat,prepareReaderFormat,promptInterceptor,
    destroy(){disposed=true;++epoch;stop();for(const off of eventCleanups.splice(0))off();eventSource=null;}};
}
