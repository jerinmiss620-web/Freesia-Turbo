import {TopK, identifier as code, number, rounded, overlap, unionMs} from "./tle-metrics.js";

const list = x => Array.isArray(x) ? x : [];
const numeric = (x,keys) => Object.fromEntries(keys.split(" ").map(k=>[k,number(x?.[k])]));
const ids = (x,keys) => Object.fromEntries(keys.split(" ").map(k=>[k,code(x?.[k])]));
const counters = "calls totalDurationMs maxDurationMs forcedStyleAndLayoutMs";
const evidenceOwners = {"verified-loader-registration":"tle-module", "same-origin-helper-path":"tavern-helper",
  "same-origin-extension-path":"extension", "same-origin-host-path":"host-or-library",
  "repository-path":"tle-repository", "extension-protocol":"browser-extension"};
function identity(row) {
  const v=ids(row,"sourceId moduleId moduleVersion function evidence");
  // Core already redacts URLs. Extract only the extension directory identifier, never the path.
  v.extensionId=code(typeof row?.source==="string" ? row.source.match(/\/(?:third-party)\/([\w.-]{1,100})\//)?.[1] : null);
  v.owner=evidenceOwners[v.evidence] || "unknown";
  if (v.evidence!=="verified-loader-registration" || !v.moduleId) {
    v.moduleId=null; v.moduleVersion=null;
    if (v.owner==="tle-module") v.owner="unknown";
  }
  return {...v,...numeric(row,"sourceCharPosition sourceLineNumber sourceColumnNumber")};
}
function retain(rows,limit=64) {
  const top=new TopK(limit);
  for (const row of rows) top.add({...row,durationMs:row.totalDurationMs ?? row.durationMs,
    forcedLayoutMs:row.forcedStyleAndLayoutMs ?? row.forcedLayoutMs});
  const retained=top.snapshot();
  retained.details.sort((a,b)=>(b.totalDurationMs ?? b.durationMs ?? 0)-(a.totalDurationMs ?? a.durationMs ?? 0));
  return retained;
}

export function attributionReport(raw) {
  const sources=list(raw?.sources).map(r=>({...identity(r),...numeric(r,counters)}));
  const functions=list(raw?.functions).map(r=>({...identity(r),...numeric(r,counters)}));
  const identities=new Map();
  for (const row of [...sources,...functions]) {
    if (!row.sourceId) continue;
    const previous=identities.get(row.sourceId);
    if (previous?.conflict) continue;
    if (previous?.moduleId && row.moduleId && (previous.moduleId!==row.moduleId || previous.moduleVersion!==row.moduleVersion)) {
      identities.set(row.sourceId,{sourceId:row.sourceId,owner:"unknown",evidence:"conflicting-registration",moduleId:null,moduleVersion:null,conflict:true});
    } else if (!previous || row.moduleId) identities.set(row.sourceId,identity(row));
  }
  for (const row of [...sources,...functions]) {
    const known=identities.get(row.sourceId);
    if (known) for(const key of ["owner","evidence","moduleId","moduleVersion"]) row[key]=known[key];
  }
  // Sources and functions summarize the SAME scripts. Use sources per identity when present;
  // fall back to functions only for missing source identities. Never add both representations.
  const covered=new Set(sources.map(x=>x.sourceId).filter(Boolean));
  const moduleRows=[...sources,...functions.filter(x=>!x.sourceId || !covered.has(x.sourceId))];
  const modules=new Map();
  for(const row of moduleRows) {
    if (row.evidence!=="verified-loader-registration" || !row.moduleId) continue;
    const key=row.moduleId+"@"+row.moduleVersion;
    if (!modules.has(key)) modules.set(key,{moduleId:row.moduleId,moduleVersion:row.moduleVersion,evidence:row.evidence,
      calls:0,totalDurationMs:0,maxDurationMs:0,forcedStyleAndLayoutMs:0});
    const out=modules.get(key);
    for(const k of ["calls","totalDurationMs","forcedStyleAndLayoutMs"]) out[k]+=row[k] || 0;
    out.maxDurationMs=Math.max(out.maxDurationMs,row.maxDurationMs || 0);
  }
  const total=number(raw?.scriptDurationMs);
  const knownMs=moduleRows.filter(x=>x.owner!=="unknown").reduce((sum,x)=>sum+(x.totalDurationMs || 0),0);
  const unknownMs=total===null ? null : Math.max(0,total-knownMs);
  const ranked=retain(sources), fnRank=retain(functions,80), modRank=retain([...modules.values()]);
  const sourceMap=[...identities.values()].slice(0,512);
  const longFrames=retainFrames(raw?.frames,sourceMap);
  return {
    status:code(raw?.status),
    ...numeric(raw,"framesProcessed framesWithScriptEvidence forcedStyleAndLayoutMs blockingDurationMs renderPhaseMs styleAndLayoutPhaseMs sourceIdentityOverflowEntries longTaskObserverProcessingMs longFrameObserverProcessingMs"),
    owners:list(raw?.owners).slice(0,30).map(r=>({owner:code(r.owner),...numeric(r,counters)})),
    sources:ranked.details,functions:fnRank.details,verifiedModules:modRank.details,identities:sourceMap,
    retention:{sources:ranked,functions:fnRank,modules:modRank},longFrames,
    coverage:{scope:"browser-exposed-script-duration",scriptMs:total,attributedMs:total===null?null:Math.min(total,knownMs),
      unknownMs,percent:total>0?rounded(Math.min(100,knownMs/total*100)):null,
      frames: number(raw?.framesProcessed),framesWithScripts:number(raw?.framesWithScriptEvidence),
      note:"Not CPU utilization. Frames without scripts and browser/renderer work remain unassigned."},
  };
}

function retainFrames(frames,identities) {
  const top=new TopK(), seen=new Set(), map=new Map(identities.map(x=>[x.sourceId,x]));
  for(const frame of list(frames)) {
    const key=frame.offsetMs+":"+frame.durationMs;
    if(seen.has(key)) continue; seen.add(key);
    const scripts=new TopK(16);
    for(const s of list(frame.scripts)) {
      const own=identity(s), known=map.get(own.sourceId);
      scripts.add({...own,...(known ? ids(known,"sourceId owner evidence moduleId moduleVersion") : {}),
        ...numeric(s,"durationMs executionOffsetMs"),
        offsetMs:number(s.executionOffsetMs),forcedLayoutMs:number(s.forcedStyleAndLayoutDurationMs ?? s.forcedStyleAndLayoutMs)});
    }
    top.add({...numeric(frame,"offsetMs durationMs blockingDurationMs forcedStyleAndLayoutMs"),
      blockingMs:number(frame.blockingDurationMs),forcedLayoutMs:scripts.forcedLayoutMs,
      scripts:scripts.snapshot().details,scriptsDropped:scripts.snapshot().dropped});
  }
  return top.snapshot();
}

export function activityReport(raw,key) {
  const data=raw?.[key];
  const provided=Array.isArray(data), top=new TopK();
  let calls=0, totalMs=0, maxMs=0;
  for(const r of list(data)) {
    const row={...ids(r,"kind label moduleId moduleVersion observerType operation"),
      ...numeric(r,counters+" records addedNodes removedNodes p95Ms registered active disconnected cleanupCount")};
    row.averageMs=row.calls>0 && row.totalDurationMs!==null ? row.totalDurationMs/row.calls : null;
    calls+=row.calls||0; totalMs+=row.totalDurationMs||0; maxMs=Math.max(maxMs,row.maxDurationMs||0);
    top.add({...row,durationMs:row.totalDurationMs,forcedLayoutMs:row.forcedStyleAndLayoutMs});
  }
  return {status:provided?"available":"not-connected", activity:provided?(calls?"observed":"zero-observed"):null,
    scope:"explicitly-instrumented-callbacks-only", coverage:"partial-module-instrumentation",
    calls:provided?calls:null,totalMs:provided?totalMs:null,maxMs:provided?maxMs:null,
    details:top.snapshot().details,retention:top.snapshot(),
    unavailableFields:["module-version-unless-provided","p95-unless-provided","observer-registration-lifecycle","scheduler-lifecycle"]};
}

export function buildTimeline(run) {
  const rows=[];
  const add=(kind,items,shift=0)=>{for(const r of items||[]) if(Number.isFinite(r.offsetMs)) rows.push({...r,
    kind,offsetMs:r.offsetMs+shift,durationMs:r.durationMs ?? 0});};
  add("longtask",run.page.longtask?.details);add("long-frame",run.page.longFrame?.details);
  add("interaction",run.page.interaction?.details);add("panel",run.events.actions);
  for(const r of run.events.timeline?.details || []) rows.push(r);
  add("chat-transition",run.events.chat?.transitions);
  add("effective-window",run.guide?.windows);
  // Preserve the monotonic start measured around Core.start(), never join via wall clock.
  if (Number.isFinite(run.coreClock?.offsetMs)) {
    add("core-long-frame",run.runtime?.attribution?.longFrames?.details,run.coreClock.offsetMs);
    add("core-longtask",run.runtime?.longTasks,run.coreClock.offsetMs);
  }
  for (const g of run.events.generation?.sessions || []) rows.push({kind:"generation",id:g.id,offsetMs:g.startMs,durationMs:g.activeMs,status:g.status});
  rows.sort((a,b)=>a.offsetMs-b.offsetMs);
  const correlations=[];
  for(let i=0;i<rows.length;i++) {
    if (!/longtask|long-frame/.test(rows[i].kind)) continue;
    const related=[];
    for(let j=0;j<rows.length;j++) {
      if(i===j) continue;
      const ms=overlap(rows[i],rows[j]);
      const point=rows[j].durationMs===0 && rows[j].offsetMs>=rows[i].offsetMs && rows[j].offsetMs<=rows[i].offsetMs+rows[i].durationMs;
      if(ms || point) related.push({index:j,overlapMs:rounded(ms)});
      if(related.length===32) break;
    }
    correlations.push({index:i,related});
  }
  return {clock:"sample-relative-monotonic-ms",rows,correlations,
    retainedBusyUnionMs:unionMs(rows.filter(r=>/longtask|long-frame/.test(r.kind))),
    complete:false,note:"Bounded retained evidence only. Overlap is not causation; durations across categories must not be summed."};
}

// Join only time-stamped retained details. Whole-run rankings cannot identify
// the module responsible for an individual transition.
export function windowEvidence(run) {
  const shift=run.coreClock?.offsetMs;
  const frames=run.runtime?.attribution?.longFrames;
  return (run.guide?.windows||[]).map(w=>{
    function observed(bucket) {
      if(!bucket || !Array.isArray(bucket.details)) return null;
      const overlaps=bucket.details.map(x=>overlap(x,w)).filter(ms=>ms>0);
      return {count:overlaps.length,overlapMs:rounded(overlaps.reduce((a,b)=>a+b,0)),
        maxOverlapMs:rounded(Math.max(0,...overlaps)),truncated:!!bucket.dropped};
    }
    const modules=new Map();
    let unassigned=0;
    if(Number.isFinite(shift)) for(const frame of frames?.details||[]) {
      if(!Number.isFinite(frame.offsetMs) || !overlap({offsetMs:shift+frame.offsetMs,durationMs:frame.durationMs},w)) continue;
      for(const script of frame.scripts||[]) {
        if(!Number.isFinite(script.executionOffsetMs) || !Number.isFinite(script.durationMs)) continue;
        const ms=overlap({offsetMs:shift+script.executionOffsetMs,durationMs:script.durationMs},w);
        if(!ms) continue;
        if(script.evidence!=="verified-loader-registration" || !script.moduleId) {unassigned+=ms;continue;}
        const id=script.moduleId;
        modules.set(id,(modules.get(id)||0)+ms);
      }
    }
    return {...w,longtask:observed(run.page.longtask),longFrame:observed(run.page.longFrame),
      coreScripts:Number.isFinite(shift) && frames?.details?.length ? {
        scope:"retained-timestamped-long-frame-scripts-only",unassignedMs:rounded(unassigned),
        verified:[...modules].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([moduleId,ms])=>({moduleId,overlapMs:rounded(ms)}))
      }:null};
  });
}


export function reportSections(run) {
  return {windows:windowEvidence(run),startup:run.startup,mainThread:run.page.longtask,framesAndInteraction:{frames:run.page.longFrame,interaction:run.page.interaction},
    sources:run.runtime?.attribution?.sources ?? null,modules:run.runtime?.attribution?.verifiedModules ?? null,
    background:run.runtime?.capabilities ?? {status:"not-connected"}, lifecycle:run.page.lifecycle??null,
    forcedLayout:{ms:run.page.longFrame?.forcedLayoutMs ?? null,scope:"browser-long-frames"},
    panels:run.events.actions,generation:run.events.generation,memory:run.page.memory,
    quality:run.quality,coverage:run.runtime?.attribution?.coverage ?? null};
}
