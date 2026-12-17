import { attributionReport, activityReport } from "./tle-analysis.js";
import { TopK } from "./tle-metrics.js";
// Only project numeric counters and machine identifiers. Do not spread host reports:
// a full diagnostics snapshot may contain DOM descriptions and private device data.
export const SCENES = {
  daily: "日常综合", idle: "静置", scroll: "长聊天滚动", chat: "打开 / 切换聊天", roundtrip: "长聊天开关一回合",
  generation: "生成 / 流式输出", navigation: "导航栏", hub: "Engine Hub",
  session: "会话侠", floor: "楼层侠", organizer: "整理侠", search: "全局搜索",
  info: "信息站", picker: "快捷选择器", characters: "角色卡资源管理", worldbooks: "世界书资源管理", longevity: "长时间运行", reload: "刷新启动", enable: "重新启用",
  "quick-switch":"快切执行", "plan-apply":"方案应用与绑定", "floor-hide":"楼层隐藏（虚拟化关）", "floor-hide-virtual":"楼层隐藏（虚拟化开）", "feature-lifecycle":"功能生命周期",
};
export const round = v => Number.isFinite(v) ? Math.round(v * 10) / 10 : null;
export const code = v => typeof v === "string" && /^[\w.:-]{1,128}$/.test(v) ? v : null;
const list = v => Array.isArray(v) ? v : [];
const fields = (v, keys) => Object.fromEntries(keys.split(" ").map(k => [k, round(v?.[k])]));
const ids = (v, keys) => Object.fromEntries(keys.split(" ").map(k => [k, code(v?.[k])]));
const bool = v => typeof v === "boolean" ? v : null;

export function versionSnapshot(live) {
  return {
    version: code(live?.core?.version), api: round(live?.core?.apiVersion),
    ready: bool(live?.core?.ready), health: code(live?.health) || "no-core",
    loader: code(live?.loader?.version), channel: code(live?.loader?.channel),
    bootstrap:code(live?.bootstrap?.version || live?.bootstrapMeta?.version || live?.bootstraps?.[0]?.version),
    packages: list(live?.packages).slice(0,100).map(p => ({
      ...ids(p, "id version status"), enabled: bool(p.enabled),
    })).sort((a,b) => String(a.id).localeCompare(String(b.id))),
  };
}

export function startupReport(raw) {
  if (raw?.schemaVersion !== 1) return null;
  const stages = list(raw.stages).slice(0,256).map(s => ({
    ...ids(s, "name packageId version source route status"),
    ...fields(s, "startOffsetMs durationMs bytes"),
  }));
  const has = name => stages.some(s => s.name === name);
  const sum = name => round(stages.filter(s => s.name === name).reduce((a,s) => a + s.durationMs,0));
  return {
    ...ids(raw, "coreVersion startSource loaderCompletionStatus"),
    ...fields(raw, "loaderToCoreEntryMs coreToReadyMs totalToCoreReadyMs loaderStartupTotalMs postCoreReadyLoaderMs"),
    loader: ids(raw.loader,"version channel"),
    buildIdentity: raw.buildIdentity ? {
      bundleSha256:/^[a-f0-9]{64}$/.test(raw.buildIdentity.bundleSha256||"")?raw.buildIdentity.bundleSha256:null,
      loaderSha256:/^[a-f0-9]{64}$/.test(raw.buildIdentity.loaderSha256||"")?raw.buildIdentity.loaderSha256:null,
      loaderSourceCommit:/^[a-f0-9]{40}$/.test(raw.buildIdentity.loaderSourceCommit||"")?raw.buildIdentity.loaderSourceCommit:null,
      ...ids(raw.buildIdentity,"bundleVersion source format"), revision:Number.isSafeInteger(raw.buildIdentity.revision)?raw.buildIdentity.revision:null,
    } : null,
    allEnabledPackagesReadyMs:round(raw.allEnabledPackagesReadyMs),
    // A blocking update does not prove this is a first install.
    restoreMode: has("core.packages.update") ? "blocking-update" :
      has("core.packages.update.background") ? "local-ready" : "unknown",
    restoreMs: has("core.packages.restore") ? sum("core.packages.restore") : null,
    yieldWaitMs: sum("package.restore.activation-yield"),
    backgroundMs: has("core.packages.update.background") ? sum("core.packages.update.background") : null,
    packages: list(raw.packages).slice(0,100).map(p => ({
      ...ids(p,"packageId version"), ...fields(p,"initMs initCount failedInits"),
    })),
    stages, possiblyTruncated: stages.length === 256,
  };
}

const counters = r => fields(r, "calls totalDurationMs maxDurationMs forcedStyleAndLayoutMs");
function rank(rows) {
  return activityReport({rows},"rows").details;
}
export function runtimeReport(raw) {
  if (!raw || !Number.isFinite(raw.sampleDurationMs)) return null;
  const a = raw.attribution, g = raw.generation, t = raw.runtime;
  const operations=activityReport(raw,"operations"), observers=activityReport(raw,"observers");
  return {
    coreVersion: code(raw.coreVersion), durationMs: round(raw.sampleDurationMs),
    timing: fields(t,"longTaskCount longTaskDurationMs longTaskMaxDurationMs longAnimationFrameCount longAnimationFrameDurationMs longAnimationFrameMaxDurationMs memoryDeltaBytes tleActivityDetailsDropped"),
    generation: {
      eventsObserved: bool(g?.eventsObserved), streamEventTrackingAvailable: bool(g?.streamEventTrackingAvailable),
      ...fields(g,"startedCount endedCount stoppedCount interruptedCount activeDurationMs streamEventCount firstStreamEventOffsetMs lastStreamEventOffsetMs longTasksDuringGeneration longTaskDurationDuringGenerationMs longAnimationFramesDuringGeneration longAnimationFrameDurationDuringGenerationMs"),
    },
    observers: observers.details, operations: operations.details,
    capabilities:{operations,observers,scheduler:{status:"not-connected",details:null},
      observerLifecycle:{status:"not-connected",details:null}},
    synchronous: rank(a?.tleSynchronousWork),
    attribution: attributionReport({...a,frames:[...list(raw.longAnimationFrames),...list(a?.worstLongFrames)]}),
    // IDs only have meaning within one sample. Never join anonymous blobs across runs.
    longTasks: retainTasks([...list(raw.longTasks),...list(a?.worstLongTasks)]).map(t => ({
      ...fields(t,"offsetMs durationMs"), duringGeneration: bool(t.duringGeneration),
      activity: list(t.tleActivity).slice(0,6).map(a => ({
        ...ids(a,"kind label"), ...fields(a,"calls overlapDurationMs"),
      })),
    })),
  };
}

function retainTasks(rows) {
  const top=new TopK(), seen=new Set();
  for(const r of rows) {
    const key=r.offsetMs+":"+r.durationMs;
    if(seen.has(key)) continue;seen.add(key);top.add(r);
  }
  return top.snapshot().details;
}

export function median(values) {
  const a = values.filter(Number.isFinite).sort((x,y) => x-y);
  if (!a.length) return null;
  return round((a[(a.length-1)>>1] + a[a.length>>1]) / 2);
}
export function summarize(run) {
  const {scene, environment:e, before, after, page, startup:s, runtime:r, events, issues} = run;
  const seconds = run.durationMs / 1000;
  const rate = v => Number.isFinite(v) && seconds > 0 ? round(v / seconds) : null;
  const opens=events.actions.filter(x=>x.kind===scene && x.state==="open");
  const metrics = {
    coreReadyMs: s?.totalToCoreReadyMs ?? null, allEnabledPackagesReadyMs: s?.allEnabledPackagesReadyMs ?? null, restoreMs: s?.restoreMs ?? null,
    yieldWaitMs: s?.yieldWaitMs ?? null,
    longTaskMsPerSec: rate(page.longtask?.totalMs), maxLongTaskMs: page.longtask?.maxMs ?? null,
    longFrameMsPerSec: rate(page.longFrame?.totalMs), maxLongFrameMs: page.longFrame?.maxMs ?? null,
    blockingMsPerSec: rate(page.longFrame?.blockingMs),
    maxFrameGapMs: page.maxFrameGapMs, maxInteractionMs: page.interaction?.maxMs ?? null,
    observerCallsPerSec: r?.capabilities?.observers?.status==="available" ? rate(r.capabilities.observers.calls) : null,
    panelMedianMs: median(opens.map(x=>x.transitionMs)),
    firstOpenInRunMs: opens[0]?.transitionMs ?? null,
    repeatOpenMedianMs: median(opens.slice(1).map(x=>x.transitionMs)),
    panelLastChangeMs: median(opens.map(x=>x.lastPanelChangeMs)),
    frameGapsOver50PerSec: Number.isFinite(page.maxFrameGapMs) && page.frames ? rate(page.frameGapsOver50) : null,
    generationActiveMs: r?.generation?.activeDurationMs ?? null,
    generationFrameMs: r?.generation?.longAnimationFrameDurationDuringGenerationMs ?? null,
    forcedLayoutMsPerSec: r?.attribution?.status && r.attribution.status!=="loaf-unavailable" ? rate(r.attribution.forcedStyleAndLayoutMs) : null,
  };
  const guide=run.guide, chat=events.chat;
  // Raw page and Core spans include the operator. Restrict comparative metrics to
  // effective windows. Don't extrapolate when Top-K dropped any relevant records.
  if(guide) {
    const windows=guide.windows;
    const inside=x=>windows.some(w=>x.offsetMs>=w.offsetMs && x.offsetMs<w.offsetMs+w.durationMs);
    const subset=b=>b && !b.dropped && Array.isArray(b.details) ? b.details.filter(inside) : null;
    const perSecond=(items,key)=>items && guide.effectiveMs>0 ?
      round(items.reduce((n,x)=>n+(x[key]||0),0)*1000/guide.effectiveMs):null;
    const peak=items=>items ? Math.max(0,...items.map(x=>x.durationMs||0)):null;
    if(guide.mode!=="timed") {
      const tasks=subset(page.longtask),frames=subset(page.longFrame);
      Object.assign(metrics,{longTaskMsPerSec:perSecond(tasks,"durationMs"),maxLongTaskMs:peak(tasks),
        longFrameMsPerSec:perSecond(frames,"durationMs"),maxLongFrameMs:peak(frames),
        blockingMsPerSec:perSecond(frames,"blockingMs"),maxInteractionMs:peak(subset(page.interaction)),
        forcedLayoutMsPerSec:perSecond(frames,"forcedLayoutMs"),observerCallsPerSec:null,
        frameGapsOver50PerSec:guide.activeFrameGapsOver50!=null && guide.effectiveMs>0?round(guide.activeFrameGapsOver50*1000/guide.effectiveMs):null,maxFrameGapMs:guide.activeMaxFrameGapMs??null});
      if(!guide.effectiveMs) for(const k of ["maxLongTaskMs","maxLongFrameMs","maxInteractionMs"]) metrics[k]=null;
    }
    metrics.effectiveMs=guide.effectiveMs;
    if(scene==="scroll") {
      metrics.scrollSpanMs=guide.scrollSpanMs;
      metrics.scrollEvents=guide.count;
    }
    metrics.hostReadyMs=run.hostReadyMs??null;
    for(const kind of ["open","switch","close"]) {
      const rows=chat?.transitions.filter(x=>x.operation===kind && x.eventMs!==null) || [];
      for(const field of ["eventMs","secondFrameMs","settleMs"]) metrics[kind+"_"+field]=median(rows.map(x=>x[field]));
    }
    if(scene==="roundtrip") {
      const a=metrics.open_secondFrameMs,b=metrics.close_secondFrameMs;
      metrics.roundtripFrameMs=a!=null && b!=null?round(a+b):null;
    }
    if(scene==="generation") {
      metrics.generationActiveMs=guide.effectiveMs;
      metrics.firstStreamMs=median(events.generation.sessions.filter(x=>x.firstStreamMs!=null).map(x=>x.firstStreamMs-x.startMs));
      metrics.maxStreamGapMs=median(events.generation.sessions.filter(x=>x.streamEvents>1).map(x=>x.maxStreamGapMs));
    }
  }
  // Separate evidence quality and workloads. A matching group is never a causal claim.
  // Whole-document DOM count includes our growing report UI; it is evidence, not workload identity.
  const {mountedDom, ...conditions}=e;
  if(guide) {
    delete conditions.mounted;
    conditions.protocol=guide.behavior?"guided-behavior-v1":"guided-v1";
    if(guide.behavior){conditions.behaviorType=guide.behavior.type;conditions.rounds=guide.behavior.rounds;}
    conditions.goal=guide.goal;
    if(scene==="characters" || scene==="worldbooks") conditions.resourcePath=guide.windows.map(w=>w.kind);
    if(chat) {
      const path=chat.transitions.filter(x=>x.operation).map(x=>[x.operation,x.stable?.kind,x.stable?.total]);
      const target=scene==="scroll" || scene==="roundtrip";
      const sample=target && chat.initial.total!==guide.targetFloors ?
        chat.transitions.find(x=>x.stable?.total===guide.targetFloors)?.stable : chat.initial;
      conditions.floors=target?guide.targetFloors:chat.maxConfirmed;
      conditions.entry=target?sample?.kind:chat.initial.kind;
      conditions.active=sample?.virtualization?.active??null;
      if(scene!=="scroll") conditions.path=path;
      if(scene==="generation") conditions.generation=events.generation.sessions.map(x=>[x.generationType,x.status,x.streamEvents>0]);
      if(scene==="daily" || scene==="longevity") conditions.path=chat.transitions.map(x=>[x.stable?.kind,x.stable?.total]);
    }
  }
  const group = JSON.stringify([scene, run.requestedSeconds, conditions, after, before?.version,
    s?.restoreMode, s?.startSource, !!s?.stages.some(t=>t.name==="core.startup-performance-sampler.start"),
    !!r, !!page.longtask, !!page.longFrame, !!page.interaction, run.control,
    s?.buildIdentity?.bundleSha256??null,s?.buildIdentity?.loaderSha256??null,s?.buildIdentity?.revision??null]);
  const reasons=[];
  if(page.lifecycle) reasons.push("lifecycle-probe-enabled");
  if(guide?.behavior) reasons.push("guided-behavior-confirmation");
  const patch=/^2\.0\.(\d+)$/.exec(String(after.loader||""));
  if(s && after.channel==="stable" && patch && Number(patch[1])>=11 &&
      (!s.buildIdentity?.bundleSha256 || !s.buildIdentity?.loaderSha256 || s.buildIdentity.revision==null))
    reasons.push("missing-build-identity");
  if (!e.workload?.deviceId) reasons.push("missing-device-id");
  if (!e.workload?.taskId) reasons.push("missing-workload-id");
  if (e.hostVersionStatus!=="available") reasons.push("missing-host-version");
  if (guide) {
    if(!["cold","warm","repeat"].includes(e.workload?.cache)) reasons.push("missing-cache");
    if(typeof e.boosts?.vlist!=="boolean" || (chat && typeof conditions.active!=="boolean")) reasons.push("missing-virtualization");
    if(!run.control && (!after.version || !after.loader || !after.channel || !after.packages?.length)) reasons.push("missing-tle-version");
    if(!guide.effectiveMs) reasons.push("missing-window");
    if(scene==="scroll" && (!guide.scrollSpanMs || guide.count<2)) reasons.push("insufficient-scroll");
    if(chat && chat.initial?.virtualization?.enabled!==chat.end?.virtualization?.enabled) reasons.push("changed-virtualization");
    if(chat && (conditions.entry==="unknown" || (conditions.floors==null && conditions.entry!=="home") ||
        chat.transitions.some(x=>x.stable?.kind==="unknown"))) reasons.push("missing-chat-size");
    if(chat && chat.transitions.some(x=>!x.operation) && ["roundtrip","chat"].includes(scene)) reasons.push("mixed-workload");
    if(scene==="generation" && chat?.transitions.length) reasons.push("mixed-workload");
  } else {
    if(e.floors===null) reasons.push("missing-chat-size");
    if(e.workload?.cache==="unknown" || e.turbo && !e.workload?.cache) reasons.push("missing-cache");
    if(e.turbo && !guide) reasons.push("legacy-schema");
  }
  if (["characters","worldbooks"].includes(scene) && !e.workload?.resourceScale) reasons.push("missing-resource-scale");
  if (run.endFloors!==e.floors && !["generation","chat","roundtrip","scroll"].includes(scene)) reasons.push("changed-chat-size");
  return {id:run.id, scene, group, version:run.control ? "关闭对照" : after.version, metrics, issues, durationMs:run.durationMs,
    quality:run.quality?.status ?? "legacy",comparisonEligible:!issues.length&&!reasons.length,comparisonReasons:reasons,
    comparisonPlan:run.comparison?.plan??null,comparisonCohort:run.comparison?.cohort??null,
    comparisonVerified:run.comparison?.verification??null};
}

export function compareGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.issues.length || row.comparisonEligible===false) continue;
    if (!groups.has(row.group)) groups.set(row.group, []);
    groups.get(row.group).push(row);
  }
  return [...groups.values()].map(items => {
    const {scene,version,group,metrics} = items[0];
    const stats = {};
    for (const key of Object.keys(metrics)) {
      const values = items.map(x => x.metrics[key]).filter(Number.isFinite).sort((a,b)=>a-b);
      if (!values.length) continue;
      stats[key] = { n:values.length, median:median(values), max:values.at(-1),
        p95:values.length < 20 ? null : values[Math.ceil(values.length * .95)-1] };
    }
    return {scene, version, conditions:JSON.parse(group), ids:items.map(x=>x.id), stats};
  });
}

export function compareCohorts(rows) {
  const order=["pure-st","stable-current","test-latest"];
  const buckets=new Map();
  for(const row of rows) {
    const cohortId=row.comparisonCohort==="stable-0475"?"stable-current":row.comparisonCohort;
    if(!row.comparisonEligible || row.comparisonPlan!=="three-way-v1" ||
       row.comparisonVerified!=="verified" || !order.includes(cohortId)) continue;
    let tuple;
    try { tuple=JSON.parse(row.group); } catch { continue; }
    if(!Array.isArray(tuple) || tuple.length<12 || !tuple[2] || typeof tuple[2]!=="object") continue;
    const conditions={...tuple[2]};
    // Generation length varies between manual runs. The task identifier and
    // measured host conditions remain the workload key; never compare startup
    // readiness boundaries as if APP_READY and Core Ready were the same event.
    delete conditions.generation;
    const key=JSON.stringify(canonical([tuple[0],tuple[1],conditions,tuple[9],tuple[10],tuple[11]]));
    if(!buckets.has(key)) buckets.set(key,{scene:tuple[0],conditions,cohorts:{}});
    const bucket=buckets.get(key);
    (bucket.cohorts[cohortId]??=[]).push(row);
  }
  const output=[];
  // Distinct Core/Loader fingerprints must never share a cohort median.
  const partitions=items=>{
    const groups=new Map();
    for(const row of items||[]) {
      const tuple=JSON.parse(row.group);
      const fingerprint=[tuple[3]||{},tuple[13]??null,tuple[14]??null,tuple[15]??null];
      const key=JSON.stringify(canonical(fingerprint));
      if(!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(row);
    }
    return groups.size?[...groups.values()]:[[]];
  };
  for(const base of buckets.values()) {
   for(const stable of partitions(base.cohorts["stable-current"])) {
    for(const test of partitions(base.cohorts["test-latest"])) {
    const bucket={...base,cohorts:{"pure-st":base.cohorts["pure-st"],"stable-current":stable,"test-latest":test}};
    const present=order.filter(id=>bucket.cohorts[id]?.length);
    if(present.length<2) continue;
    const cohorts={};
    for(const id of present) {
      const items=bucket.cohorts[id], names=new Set(items.flatMap(x=>Object.keys(x.metrics||{}))), metrics={};
      for(const name of names) {
        const values=items.map(x=>x.metrics?.[name]).filter(Number.isFinite).sort((a,b)=>a-b);
        if(values.length) metrics[name]={n:values.length,median:median(values),max:values.at(-1),
          p95:values.length<20?null:values[Math.ceil(values.length*.95)-1]};
      }
      cohorts[id]={n:items.length,version:items.map(x=>x.version).find(Boolean)??null,
        ids:items.map(x=>x.id),metrics};
    }
    const deltas={};
    const addDelta=(key,beforeId,afterId)=>{
      const beforeGroup=cohorts[beforeId],afterGroup=cohorts[afterId];
      if(!beforeGroup||!afterGroup) return;
      const metrics={};
      // APP_READY (pure ST) and Loader → Core Ready (TLE) have different
      // start/end contracts. Keep them visible as separate readings.
      if(bucket.scene!=="reload") for(const name of Object.keys(beforeGroup.metrics)) {
        const before=beforeGroup.metrics[name]?.median,after=afterGroup.metrics[name]?.median;
        if(!Number.isFinite(before)||!Number.isFinite(after)) continue;
        metrics[name]={before,after,delta:round(after-before),percent:before===0?null:round((after-before)/before*100)};
      }
      deltas[key]={before:beforeId,after:afterId,metrics};
    };
    addDelta("stable-vs-pure-st","pure-st","stable-current");
    addDelta("test-vs-pure-st","pure-st","test-latest");
    addDelta("test-vs-stable","stable-current","test-latest");
    output.push({scene:bucket.scene,conditions:bucket.conditions,cohorts,
      complete:order.every(id=>!!cohorts[id]),missing:order.filter(id=>!cohorts[id]),deltas});
    }
   }
  }
  return output;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value==="object") return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
  return value;
}
export function compareVariants(rows,dimension="version") {
  if (!["version","settings","modules","virtualization","control"].includes(dimension)) throw Error("Unknown comparison dimension");
  const groups=compareGroups(rows.filter(r=>r.comparisonEligible===true)), out=[];
  const key=g=>{
    const conditions=JSON.parse(JSON.stringify(g.conditions));
    if(dimension==="version") {delete conditions[2].turbo;delete conditions[3].version;conditions[4]=null;}
    if(dimension==="settings") {
      const vlist=conditions[2].boosts?.vlist;
      delete conditions[2].boosts;
      if(vlist!=null) conditions[2].vlist=vlist;
    }
    if(dimension==="virtualization") {delete conditions[2].boosts?.vlist;delete conditions[2].active;}
    if(dimension==="control") {
      conditions[3]=conditions[4]=conditions[8]=conditions[12]=null;
    }
    if(dimension==="modules") delete conditions[3].packages;
    return JSON.stringify(canonical(conditions));
  };
  for(let i=0;i<groups.length;i++) for(let j=i+1;j<groups.length;j++) {
    const a=groups[i],b=groups[j];if(key(a)!==key(b)) continue;
    if(dimension==="control" && (a.conditions[12]===b.conditions[12] || ["enable","reload"].includes(a.scene))) continue;
    if(dimension==="virtualization" && a.conditions[2].boosts?.vlist===b.conditions[2].boosts?.vlist) continue;
    const metrics={};
    for(const name of Object.keys(a.stats)) {
      const x=a.stats[name].median,y=b.stats[name]?.median;
      if(!Number.isFinite(y)) continue;
      metrics[name]={before:x,after:y,delta:round(y-x),percent:x===0?null:round((y-x)/x*100)};
    }
    out.push({dimension,descriptiveOnly:a.ids.length<2 || b.ids.length<2,beforeIds:a.ids,afterIds:b.ids,metrics,
      note:"Matched declared workload and observed conditions; differences do not prove causation."});
  }
  return out;
}
