// Explicit opt-in guided tests. Only counters and machine identifiers are
// exported; never copy configuration values, chat IDs or message contents.
export const behaviorStages=Object.freeze(["quick-switch","plan-apply","floor-hide-virtual","feature-lifecycle"]);
export const isBehavior=s=>behaviorStages.includes(s);
export const isFloorBehavior=s=>s==="floor-hide-virtual";
const labels={preset:"整个预设",model:"模型",connection:"连接配置",reasoning:"推理格式","world-info":"全局世界书",theme:"UI 主题",character:"角色",persona:"User 身份","role-plan":"角色配套方案","prompt-plan":"预设条目方案","role-binding":"角色绑定","theme-binding":"主题绑定背景/脚本",disguise:"伪装侠"};
const quick=new Set(["preset","model","connection","reasoning","world-info","theme","character","persona"]);
const quickPanels={preset:"information.quick.preset",model:"information.quick.api",connection:"information.quick.api",reasoning:"information.quick.reasoning","world-info":"information.quick.world-info",theme:"information.quick.theme",character:"information.quick.character",persona:"persona"};
const plans=new Set(["role-plan","prompt-plan","role-binding","theme-binding"]);
export function behaviorType(s,t){
  if(isFloorBehavior(s))return "floor-hide";
  if(s==="quick-switch")return quick.has(t)||t==="prompt-plan"?t:"preset";
  if(s==="plan-apply")return plans.has(t)?t:"role-plan";
  return Object.hasOwn(labels,t)?t:"role-plan";
}
export function behaviorSelection(scene,type){
  if(!isBehavior(scene))return null;
  if(isFloorBehavior(scene))return "floor-hide";
  return typeof type==="string"&&Object.hasOwn(labels,type)&&behaviorType(scene,type)===type?type:null;
}
export const behaviorLabel=type=>labels[type]||"楼层隐藏";
export function floorPreflight(s,v,total,target){
  return !isFloorBehavior(s)?null:v!==true?"virtualization":!Number.isInteger(total)||total!==target||total<2?"workload":null;
}
const round=v=>Number.isFinite(v)?Math.round(v*10)/10:null;
const hidden=m=>m?.is_system===true||m?.is_system==="true"||m?.is_system===1;
const roots='#tle-quick-picker, #tle-chat-tools-panel, #tle-organizer-panel, .tle-quick-manager, .tle-sidebar-info, #tle-sidebar-info';
const controls='button, [role="button"], .menu_button, [data-value], [role="option"], .select2-results__option, a, select, input[type="checkbox"]';
// Capture only real application controls, not opening/closing the picker,
// editing a scheme, or changing the native preset itself. Native keyboard
// activation produces a click as well; a bare Enter is not an application.
function promptPlanTrigger(e,t){
  if(e.type==="change"){
    const select=t.closest("[data-companion-prompt-quick]");
    return select&&!select.disabled?"prompt-plan-legacy":null;
  }
  if(e.type!=="click")return null;
  const apply=t.closest("[data-tle-prompt-entry-apply]");
  if(apply)return apply.disabled?null:"prompt-plan-manager";
  const option=t.closest('#tle-quick-picker[data-tle-quick-panel="information.quick.preset-scheme"] .tle-quick-option');
  return option&&!option.disabled&&option.getAttribute?.("aria-pressed")!=="true"?"prompt-plan-station":null;
}
const promptPlanPath="信息站 → 预设方案 → 预设方案管理 → 目标条目方案的「应用」";
const mismatchPrompt="检测到预设条目方案的「应用」，但本项测试的是整个预设。若要测试条目方案，请停止本轮，展开并选择「预设条目方案」后重试。";
export function makeBehaviorSteps(scene,type,rounds=3){
  if(isFloorBehavior(scene))return [
    {id:"baseline",text:"专用测试聊天：恢复全部楼层，关闭自动隐藏；打开楼层侠，填写保留数量 X，然后确认。"},
    {id:"baseline-scroll",text:"全部楼层可见：关闭面板，上下滚动并回底，然后确认。",scroll:true},
    {id:"hide",text:"打开楼层侠，点击「隐藏其余楼层」，确认最新 X 楼保留。",action:true},
    {id:"scroll",text:"隐藏状态：关闭面板，重复相同的上下滚动并回底，然后确认。",scroll:true},
    {id:"auto-on",text:"打开楼层侠，勾选自动隐藏，再确认。",action:true},
    {id:"auto-generation",text:"手动发送测试消息，等待真实 AI 回复和自动隐藏完成，再确认。",generation:true},
    {id:"auto-off",text:"打开楼层侠，取消勾选自动隐藏，再确认。",action:true},
    {id:"restore",text:"打开楼层侠 → 楼层范围：起点填 0，终点填当前最后一楼，点击「恢复」。",action:true},
    {id:"cleanup",text:"关闭楼层侠，静置后确认。按需还原测试前设置。",quiet:true},
  ];
  const label=labels[type]||"所选功能",disguise=type==="disguise";
  const baseline=type==="prompt-plan"?"准备：同一测试预设内选两个不同条目状态的方案 A/B，先应用 A，关闭面板后确认。应用不会修改默认方案；请使用测试预设。":type==="role-binding"?"准备：当前角色 A 已有配套方案，确认当前方案已生效。":type==="theme-binding"?"准备：当前角色有包含 UI 主题/背景绑定的配套方案 A，并确认 A 已生效。":"准备 "+label+"："+(disguise?"准备可卸除的测试方案，先卸除。":"选两个可逆状态 A/B，先应用 A。")+"关闭相关面板，确认准备完成.";
  const steps=[{id:"baseline",text:baseline}];
  for(let i=1;i<=rounds;i++){
    const applyText=type==="prompt-plan"?"切换到方案 B："+promptPlanPath+"（也支持旧会话侠下拉框）。":type==="role-binding"?"切换到另一张已绑定不同配套方案的角色卡，等待自动应用完成。":type==="theme-binding"?"通过配套侠应用包含 UI 主题/背景绑定的方案 B。":disguise?"应用伪装侠测试方案。":"通过 "+label+" 切换/应用 B.";
    const restoreText=type==="prompt-plan"?"恢复方案 A："+promptPlanPath+"，使用与切到 B 相同的入口。":type==="role-binding"?"切回原角色 A，等待原配套方案恢复。":type==="theme-binding"?"通过配套侠恢复方案 A。":disguise?"卸除伪装侠测试方案。":"通过同一入口恢复 A.";
    steps.push({id:"apply-b",round:i,action:true,text:"第 "+i+" 轮："+applyText+"确认实际生效。"});
    steps.push({id:"restore-a",round:i,action:true,text:"第 "+i+" 轮："+restoreText+"确认状态已恢复。"});
    if(scene==="feature-lifecycle")steps.push({id:"cleanup",round:i,quiet:true,text:"第 "+i+" 轮：关闭相关面板，静置后确认，记录残留。"});
  }
  if(scene!=="feature-lifecycle")steps.push({id:"cleanup",quiet:true,text:"关闭相关面板，确认已恢复初始状态 A，静置后结算。"});
  return steps;
}
export function createBehaviorGuide({win,context,own,virtual,scene,type,initial,target,elapsed,deadline,complete,issues,rounds=3,checkpoint=()=>null}){
  const steps=makeBehaviorSteps(scene,type,rounds),floor=isFloorBehavior(scene),doc=win.document;
  const records=[],windows=[],clean=[],startVirtual=virtual?.()?.enabled;
  let index=0,pending=null,quietAt=0,base=null,key=null,keep=null,auto=null,genStart=null,genEnd=null,scrollStart=null,scrollEnd=null,scrollCount=0,scrollGap=null,scrollSlow=0,baseRole=null,lastRole=null,roleChanged=false;
  let prompt=steps[0].text,mismatch=null;
  const flag=k=>{if(!issues.includes(k))issues.push(k);};
  const autoState=()=>{const el=doc.querySelector?.("[data-quick-hide-auto]");return typeof el?.checked==="boolean"?el.checked:auto;};
  function snapshot(){
    const c=context(),chat=Array.isArray(c?.chat)?c.chat:null;
    let count=null,prefixHidden=null,latestVisible=null;
    if(floor&&chat){count=0;prefixHidden=true;latestVisible=true;for(let i=0;i<chat.length;i++){
      const h=hidden(chat[i]);count+=Number(h);
      if(i<chat.length-keep&&!h)prefixHidden=false;
      if(i>=chat.length-keep&&h)latestVisible=false;
    }}
    return {total:chat?.length??null,hidden:count,prefixHidden,latestVisible,
      roleChanged:type==="role-binding"&&baseRole!==null?c?.characterId!==baseRole:null,
      mounted:doc.querySelectorAll?.("#chat > .mes")?.length??null,domNodes:doc.getElementsByTagName?.("*")?.length??null,
      styleSheets:doc.styleSheets?.length??null,virtualization:virtual?.()?.enabled??null,autoEnabled:floor?autoState():null,keepCount:keep,lifecycle:checkpoint()};
  }
  function capture(e){
    const step=steps[index],t=e.target;
    if(!step||own(e)||!t?.closest)return;
    if(step.quiet){quietAt=elapsed();return;}
    if(!step.action)return;
    let triggerSource=null;
    if(floor){
      if(step.id==="hide"&&!(e.type==="click"&&t.closest("[data-quick-hide-submit]")))return;
      if(step.id==="restore"&&!(e.type==="click"&&t.closest('[data-chat-action-submit="unhide"]')))return;
      if(["auto-on","auto-off"].includes(step.id)){
        const el=t.closest("[data-quick-hide-auto]");
        if(e.type!=="change"||!el)return;
        auto=Boolean(el.checked);
      }
    }else{
      // Use exact available selectors for the known TLE paths. A human must
      // still confirm semantic application; other controls are not equivalent.
      if(type==="role-binding"){
        return; // Verified from the host chat-change event, not a gallery-card click.
      }else if(type==="disguise"){
        if(!t.closest(step.id==="apply-b"?'[data-mask-hero-action="apply"]':'[data-mask-hero-action="restore"]'))return;
      }else if(type==="prompt-plan"){
        triggerSource=promptPlanTrigger(e,t);
        if(!triggerSource)return;
      }else if(type==="role-plan"||type==="theme-binding"){
        const button=t.closest(".tle-companion-plan .tle-companion-actions button, .tle-companion-plan .tle-companion-actions .menu_button");
        if(!button||String(button.textContent||"").trim()!=="应用")return;
      }else if(quick.has(type)){
        if(type==="preset"&&promptPlanTrigger(e,t)){
          pending=null;mismatch=mismatchPrompt;prompt=mismatch;return;
        }
        const panel=quickPanels[type];
        if(!panel||!t.closest('#tle-quick-picker[data-tle-quick-panel="'+panel+'"] .tle-quick-option'))return;
      }else if(!t.closest(roots)||!t.closest(controls))return;
      if(t.closest('#tle-chat-tools-toggle, [data-chat-tools-tab], [data-tle-preset-scheme-close], [data-tle-preset-scheme-refresh], [data-companion-action="manager"], [data-mask-hero-action="toggle-scope"]'))return;
      if(e.type==="keydown"&&e.key!=="Enter")return;
    }
    const at=elapsed();
    if(pending&&at-pending.at<100){pending.triggers++;return;}
    mismatch=null;
    pending={at,frames:0,secondFrameMs:null,triggers:(pending?.triggers||0)+1,triggerSource};
    prompt="已记录候选操作；确认实际状态正确后点「确认步骤」。";
  }
  function confirm(){
    if(index>=steps.length)return false;
    const step=steps[index],at=elapsed(),reject=text=>{prompt=text;return false;};
    if(step.id==="baseline"&&type==="role-binding"){
      const c=context();if(c?.characterId==null)return reject("当前宿主未提供角色标识，无法核验角色切换。");
      baseRole=c.characterId;lastRole=c.characterId;roleChanged=false;
    }
    if(step.id==="baseline"&&floor){
      const c=context(),x=Number(doc.querySelector?.("[data-quick-hide-count]")?.value);
      if(c?.chatId==null||!Array.isArray(c.chat)||c.chat.length!==target)return reject("未确认目标 "+target+" 楼测试聊天。");
      if(c.chat.some(hidden)||autoState()!==false)return reject("先恢复全部楼层并关闭自动隐藏。");
      if(!Number.isInteger(x)||x<1||x>=target)return reject("填写有效保留数量 X（小于聊天总楼层）。");
      key=[c.chatId,c.characterId,c.groupId];keep=x;
    }
    if(floor){const c=context();if(!key||key[0]!==c?.chatId||key[1]!==c.characterId||key[2]!==c.groupId)return reject("聊天已变化，请返回原测试聊天或停止重试。");}
    if(step.action&&!pending&&mismatch)return reject(mismatch);
    if(step.action&&!pending)return reject(type==="prompt-plan"?"尚未检测到预设条目方案的应用操作。"+promptPlanPath+"，等待生效后确认。":"尚未检测到「"+(labels[type]||type)+"」的实际操作，请按本步骤指引执行后再确认。");
    if(step.action&&pending.secondFrameMs===null)return reject("已检测到操作，请等待后续两帧及实际状态生效，再确认。");
    if(step.scroll&&(scrollCount<2||scrollEnd-scrollStart<500))return reject("未捕获足够滚动，请持续上下滚动至少 0.5 秒后确认。");
    if(step.quiet&&at-quietAt<800)return reject("请静置至少 0.8 秒再确认。");
    const after=snapshot();
    if(floor){
      if(after.virtualization!==startVirtual)return reject("虚拟化设置已变化，请恢复本轮状态。");
      if(step.id==="baseline-scroll"&&(after.total!==target||after.hidden!==0))return reject("基线必须保持全部楼层可见。");
      if(step.id==="scroll"&&(after.total!==target||after.hidden!==target-keep))return reject("滚动期间隐藏状态发生变化。");
      if(type==="role-binding"&&step.id==="apply-b"&&!after.roleChanged)return reject("尚未切换到另一角色，或角色配套方案尚未完成应用。");
      if(type==="role-binding"&&step.id==="restore-a"&&after.roleChanged)return reject("尚未切回原角色 A。");
      if(step.id==="hide"&&(after.total!==target||after.hidden!==target-keep||!after.latestVisible||!after.prefixHidden))return reject("隐藏结果尚不符合保留 X 楼条件。");
      if(step.id==="auto-on"&&after.autoEnabled!==true)return reject("尚未确认自动隐藏开启。");
      if(step.generation&&(genStart===null||genEnd===null||after.total<=target||after.hidden!==after.total-keep||!after.latestVisible||!after.prefixHidden))return reject("尚未验证真实生成完成及自动隐藏结果，请等待或检查。");
      if(step.id==="auto-off"&&after.autoEnabled!==false)return reject("请先关闭自动隐藏。");
      if((step.id==="restore"||step.id==="cleanup")&&after.hidden!==0)return reject("仍有隐藏楼层，请恢复全部。");
      if(step.id==="cleanup"&&after.autoEnabled!==false)return reject("请关闭自动隐藏。");
    }
    if(!base)base=after;
    const row={kind:step.id,round:step.round??null,offsetMs:round(at),confirmation:"user-confirmed",before:records.at(-1)?.after||base,after};
    if(step.action){if(pending.triggerSource)row.triggerSource=pending.triggerSource;row.triggerCount=pending.triggers;row.triggerOffsetMs=round(pending.at);row.secondFrameMs=round(pending.secondFrameMs);row.confirmationMs=round(at-pending.at);
      windows.push({kind:step.id,offsetMs:row.triggerOffsetMs,durationMs:row.secondFrameMs});}
    if(step.scroll){row.scrollCount=scrollCount;row.maxFrameGapMs=round(scrollGap);row.frameGapsOver50=scrollSlow;
      windows.push({kind:step.id==="baseline-scroll"?"unhidden-scroll":"hidden-scroll",offsetMs:round(scrollStart),durationMs:round(scrollEnd-scrollStart)});
      scrollStart=null;scrollEnd=null;scrollCount=0;scrollGap=null;scrollSlow=0;}
    if(step.generation){row.generationEndedMs=round(genEnd);row.generationDurationMs=round(genEnd-genStart);row.confirmationMs=round(at-genEnd);
      windows.push({kind:"generation-active",offsetMs:round(genStart),durationMs:round(genEnd-genStart)});}
    records.push(row);index++;pending=null;mismatch=null;quietAt=at;
    if(index>=steps.length){prompt="全部步骤已确认，正在结算";complete(0);}
    else{const next=steps[index];prompt=next.id==="restore"&&floor?"打开楼层侠 → 楼层范围：起点填 0，终点填 "+Math.max(0,(context()?.chat?.length||1)-1)+"，点击「恢复」。":next.text;deadline("wait");}
    return true;
  }
  function signal(kind,value){
    if(kind==="chat-changed"&&type==="role-binding"){
      const role=value?.characterId,step=steps[index];
      if(role==null||lastRole==null||role===lastRole)return;
      const expected=step?.id==="apply-b"?role!==baseRole:step?.id==="restore-a"?role===baseRole:false;
      if(!expected)return;
      lastRole=role;roleChanged=role!==baseRole;
      const at=elapsed();if(pending&&at-pending.at<100){pending.triggers++;return;}
      pending={at,frames:0,secondFrameMs:null,triggers:1};prompt="已检测到角色切换；确认对应配套方案实际生效后继续。";
    }
    if(kind==="scroll"&&steps[index]?.scroll){const at=elapsed();scrollStart??=at;scrollEnd=at;scrollCount++;}
    if(kind==="generation"&&steps[index]?.generation){
      if(value.active)genStart??=value.active.startMs;
      else if(genStart!==null&&value.lastStatus!=="stopped"&&value.completed>0)genEnd??=elapsed();
    }
    if(kind==="changing"&&floor&&index>0)flag("changed-target");
  }
  return {scene,initial,confirm,signal,uiUpdateBlocked:()=>pending!==null&&pending.secondFrameMs===null,mount(){for(const k of ["click","change","keydown"]){doc.addEventListener(k,capture,true);clean.push(()=>doc.removeEventListener(k,capture,true));}},
    frameGap(gap){if(pending&&pending.secondFrameMs===null&&++pending.frames>=2)pending.secondFrameMs=elapsed()-pending.at;
      if(steps[index]?.scroll&&scrollStart!==null&&Number.isFinite(gap)){scrollGap=Math.max(scrollGap??0,gap);if(gap>50)scrollSlow++;}},
    label(){return Math.min(index+1,steps.length)+"/"+steps.length+" · "+behaviorLabel(type)+" · "+prompt;},setPrompt(v){prompt=v;},
    dispose(){for(const fn of clean.splice(0))try{fn();}catch{}},
    finish(events,duration,reason){
      if(index<steps.length)flag("insufficient-actions");
      const effective=windows.reduce((a,w)=>a+w.durationMs,0);
      return {reason,count:index,goal:steps.length,windows,effectiveMs:round(effective),outsideMs:round(Math.max(0,duration-effective)),
        targetFloors:floor?target:null,confirmedFloors:floor?base?.total??null:null,mode:"guided-behavior",
        behavior:{type,rounds,steps:records,verification:floor?"floor-state-and-user-confirmed":"trigger-and-user-confirmed",initial:base,final:records.at(-1)?.after??null}};
    }};
}
