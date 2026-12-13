// Only identity comparisons stay local. Never retain an ST file name, message or event payload.
import {rounded} from "./tle-metrics.js";

const id = value => typeof value==="string" || typeof value==="number" ? String(value).trim() : "";
const present = x => x!==undefined && x!==null && x!=="";
const bool = x => typeof x==="boolean" ? x : null;
export function mountedMessages(doc) {
  return doc.getElementById?.("chat")?.querySelectorAll?.(":scope > .mes").length ?? null;
}
export function chatSnapshot(win,ctx,virtual,t,phase,expected) {
  const contextLength=Array.isArray(ctx?.chat) ? ctx.chat.length : null;
  const mounted=mountedMessages(win.document);
  const key=id(ctx?.chatId);
  const home=ctx && "chatId" in ctx && !key && !present(ctx.characterId) && !present(ctx.groupId);
  const same=expected===undefined || id(expected)===key;
  const v=virtual?.() || {};
  const managed=Number.isSafeInteger(v.managed) ? v.managed : null;
  const active=bool(v.active);
  // A transitional array, a partial adapter, or conflicting DOM evidence is not a total.
  const consistent=contextLength!==null && (mounted===null || mounted<=contextLength) &&
    (managed===null || managed<=contextLength) && ctx?.chatIsPartial!==true &&
    (!Number.isSafeInteger(ctx?.totalMes) || ctx.totalMes===contextLength);
  const confirmed=["stable","initial","end"].includes(phase) && key && same && consistent;
  const total=confirmed ? contextLength : null;
  const kind=!same ? "unknown" : home ? "home" : total===null ? "unknown" :
    total===0 ? "empty" : total>=1000 ? "long" : "short";
  return {offsetMs:rounded(t),phase,kind,total,contextLength,mounted,visible:null,
    source:confirmed?"st-context-chat-length":home?"host-home":"unconfirmed",
    confidence:confirmed?"context":"unknown",mountedSource:mounted===null?null:"chat-direct-mes",
    visibleStatus:"not-connected",virtualization:{enabled:bool(v.enabled),active,managed,
      detached:active && managed!==null && mounted!==null ? Math.max(0,managed-mounted) : null,
      source:active===null?"not-connected":"turbo-vEngine"}};
}

// Mirror the ordinary bench's trigger → CHAT_CHANGED → two frames → quiet window.
// Only observe #chat while a transition is pending. No DOM polling in the RAF loop.
export function trackChat({win,context,virtual,start,measured,notify,initial}) {
  const now=()=>win.performance.now()-start;
  const sample=(phase,expected)=>chatSnapshot(win,context(),virtual,now(),phase,expected);
  const data={initial,transitions:[],maxConfirmed:initial.total,dropped:0,unsettled:0};
  let pending=null,trigger=null,observer=null,previous=initial;
  const detach=()=>{observer?.disconnect();observer=null;};
  function cancel() {
    detach();
    if(pending) {
      pending.row.status="interrupted";
      data.unsettled++;
      pending=null;
    }
  }
  function event(key,value) {
    if(key==="CHAT_LOADED") {
      if(pending) pending.row.loaded=sample("loaded",pending.expected);
      return;
    }
    cancel();
    const at=now(),origin=trigger!==null && at-trigger<=300000 ? trigger : null;
    trigger=null;
    const row={before:previous,changed:sample("changed",value),offsetMs:origin??at,
      triggerSource:origin===null?"unobserved":"last-click-or-enter",
      eventMs:origin===null?null:rounded(at-origin),status:"pending"};
    if(data.transitions.length===64) {data.transitions.splice(1,1);data.dropped++;}
    data.transitions.push(row);
    pending={row,expected:value,at,frames:0,last:at};
    notify("changing",row);
  }
  function frame() {
    if(!pending) return;
    const p=pending,{row}=p,t=now();
    if(++p.frames===1) {row.firstFrameMs=rounded(t-row.offsetMs);return;}
    if(p.frames===2) {
      row.secondFrameMs=rounded(t-row.offsetMs);
      p.last=t;
      const chat=win.document.getElementById?.("chat");
      if(chat && win.MutationObserver) {
        observer=new win.MutationObserver(measured(records=>{
          if(pending===p && records.some(r=>r.addedNodes.length || r.removedNodes.length)) p.last=now();
        }));
        observer.observe(chat,{childList:true,subtree:true});
      }
      row.quietSource=observer?"mutation-observer":"two-frames-only";
    }
    const capped=t-p.at>=5000;
    if(!capped && t-p.last<350) return;
    detach();
    pending=null;
    row.settleMs=rounded(p.last-row.offsetMs);
    row.durationMs=rounded(t-row.offsetMs);
    row.status=capped?"timeout":"stable";
    row.stable=sample(capped?"timeout":"stable",p.expected);
    previous=row.stable;
    if(capped) data.unsettled++;
    if(row.stable.total!==null) data.maxConfirmed=Math.max(data.maxConfirmed??0,row.stable.total);
    notify("stable",row);
  }
  return {event,frame,trigger(){trigger=now();},finish(){
    const outstanding=!!pending;
    cancel();
    data.end=sample(outstanding?"pending":"end");
    return data;
  }};
}
