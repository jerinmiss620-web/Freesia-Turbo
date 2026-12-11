// Only project numeric counters and machine identifiers. Do not spread host reports:
// a full diagnostics snapshot may contain DOM descriptions and private device data.
export const SCENES = {
  daily: "日常综合", idle: "静置", scroll: "长聊天滚动", chat: "打开 / 切换聊天",
  generation: "生成 / 流式输出", navigation: "导航栏", hub: "Engine Hub",
  session: "会话侠", floor: "楼层侠", organizer: "整理侠", search: "全局搜索",
  info: "信息站 / 快切", reload: "刷新启动", enable: "重新启用",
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
  return list(rows).slice(0,100).map(r => ({
    ...ids(r,"kind label"), ...counters(r), ...fields(r,"records addedNodes removedNodes"),
  }));
}
export function runtimeReport(raw) {
  if (!raw || !Number.isFinite(raw.sampleDurationMs)) return null;
  const a = raw.attribution, g = raw.generation, t = raw.runtime;
  return {
    coreVersion: code(raw.coreVersion), durationMs: round(raw.sampleDurationMs),
    timing: fields(t,"longTaskCount longTaskDurationMs longTaskMaxDurationMs longAnimationFrameCount longAnimationFrameDurationMs longAnimationFrameMaxDurationMs memoryDeltaBytes tleActivityDetailsDropped"),
    generation: {
      eventsObserved: bool(g?.eventsObserved), streamEventTrackingAvailable: bool(g?.streamEventTrackingAvailable),
      ...fields(g,"startedCount endedCount stoppedCount interruptedCount activeDurationMs streamEventCount firstStreamEventOffsetMs lastStreamEventOffsetMs longTasksDuringGeneration longTaskDurationDuringGenerationMs longAnimationFramesDuringGeneration longAnimationFrameDurationDuringGenerationMs"),
    },
    observers: rank(raw.observers), operations: rank(raw.operations),
    synchronous: rank(a?.tleSynchronousWork),
    attribution: {
      status: code(a?.status),
      ...fields(a,"framesProcessed framesWithScriptEvidence forcedStyleAndLayoutMs blockingDurationMs renderPhaseMs styleAndLayoutPhaseMs sourceIdentityOverflowEntries longTaskObserverProcessingMs longFrameObserverProcessingMs"),
      owners: list(a?.owners).slice(0,30).map(r => ({owner: code(r.owner), ...counters(r)})),
      functions: list(a?.functions).slice(0,80).map(r => ({
        ...ids(r,"sourceId owner evidence moduleId moduleVersion function"),
        ...fields(r,"sourceCharPosition sourceLineNumber sourceColumnNumber"), ...counters(r),
      })),
      verifiedModules: list(a?.sources).filter(r => r.evidence === "verified-loader-registration" && r.moduleId)
        .slice(0,100).map(r => ({...ids(r,"moduleId moduleVersion"), ...counters(r)})),
    },
    // IDs only have meaning within one sample. Never join anonymous blobs across runs.
    longTasks: list(raw.longTasks).slice(0,60).map(t => ({
      ...fields(t,"offsetMs durationMs"), duringGeneration: bool(t.duringGeneration),
      activity: list(t.tleActivity).slice(0,6).map(a => ({
        ...ids(a,"kind label"), ...fields(a,"calls overlapDurationMs"),
      })),
    })),
  };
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
    coreReadyMs: s?.totalToCoreReadyMs ?? null, restoreMs: s?.restoreMs ?? null,
    yieldWaitMs: s?.yieldWaitMs ?? null,
    longTaskMsPerSec: rate(page.longtask?.totalMs), maxLongTaskMs: page.longtask?.maxMs ?? null,
    longFrameMsPerSec: rate(page.longFrame?.totalMs), maxLongFrameMs: page.longFrame?.maxMs ?? null,
    blockingMsPerSec: rate(page.longFrame?.blockingMs),
    maxFrameGapMs: page.maxFrameGapMs, maxInteractionMs: page.interaction?.maxMs ?? null,
    observerCallsPerSec: r ? rate(r.observers.reduce((v,o)=>v+o.calls,0)) : null,
    panelMedianMs: median(opens.map(x=>x.transitionMs)),
    firstOpenInRunMs: opens[0]?.transitionMs ?? null,
    repeatOpenMedianMs: median(opens.slice(1).map(x=>x.transitionMs)),
    panelLastChangeMs: median(opens.map(x=>x.lastPanelChangeMs)),
    frameGapsOver50PerSec: Number.isFinite(page.maxFrameGapMs) && page.frames ? rate(page.frameGapsOver50) : null,
    generationActiveMs: r?.generation?.activeDurationMs ?? null,
    generationFrameMs: r?.generation?.longAnimationFrameDurationDuringGenerationMs ?? null,
    forcedLayoutMsPerSec: r?.attribution?.status && r.attribution.status!=="loaf-unavailable" ? rate(r.attribution.forcedStyleAndLayoutMs) : null,
  };
  // Separate evidence quality and workloads. A matching group is never a causal claim.
  const group = JSON.stringify([scene, run.requestedSeconds, e, after, before?.version,
    s?.restoreMode, s?.startSource, !!s?.stages.some(t=>t.name==="core.startup-performance-sampler.start"),
    !!r, !!page.longtask, !!page.longFrame, !!page.interaction, run.control]);
  return {id:run.id, scene, group, version:run.control ? "关闭对照" : after.version, metrics, issues, durationMs:run.durationMs};
}

export function compareGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.issues.length) continue;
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
