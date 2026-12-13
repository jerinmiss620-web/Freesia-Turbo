// Bounded, sample-local data structures. No host APIs or event payloads are retained.
export const number = v => Number.isFinite(v) ? v : null;
export const identifier = v => typeof v === "string" && /^[\w.:-]{1,128}$/.test(v) ? v : null;
export const rounded = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null;

export class TopK {
  constructor(limit = 64) {
    this.limit = Math.max(8, limit);
    const n = this.limit - 2, small = Math.floor(n / 6);
    this.buckets = [["durationMs", n - small * 3], ["blockingMs", small],
      ["forcedLayoutMs", small], ["correlation", small]].map(([key, size]) => ({key, size, rows:[], low:0, threshold:Infinity}));
    this.count = 0; this.totalMs = 0; this.maxMs = 0; this.blockingMs = 0; this.forcedLayoutMs = 0;
  }
  add(row) {
    this.count++;
    this.first ??= row; this.last = row;
    this.totalMs += Math.max(0, number(row.durationMs) ?? 0);
    this.maxMs = Math.max(this.maxMs, row.durationMs || 0);
    this.blockingMs += row.blockingMs || 0;
    this.forcedLayoutMs += row.forcedLayoutMs || 0;
    // Once every bucket is full, the vast majority of rows affect only the
    // totals and last sample. Avoid dynamic property lookups for those rows.
    const buckets=this.buckets;
    if(this.count>buckets[0].size && (row.durationMs||0)<=buckets[0].threshold &&
       (row.blockingMs||0)<=buckets[1].threshold && (row.forcedLayoutMs||0)<=buckets[2].threshold &&
       (row.correlation||0)<=buckets[3].threshold) return;
    for (const b of buckets) {
      const score = row[b.key] || 0;
      if (b.rows.length < b.size) {
        if(score<b.threshold) {b.low=b.rows.length;b.threshold=score;}
        b.rows.push(row);
      } else if(score>b.threshold) {
        // Most entries cannot enter a full bucket. Scan only after a replacement.
        b.rows[b.low]=row;b.low=0;b.threshold=b.rows[0][b.key]||0;
        for(let i=1;i<b.rows.length;i++) {
          const value=b.rows[i][b.key]||0;
          if(value<b.threshold) {b.low=i;b.threshold=value;}
        }
      }
    }
  }
  snapshot() {
    const details = [...new Set([this.first, this.last, ...this.buckets.flatMap(b => b.rows)])].filter(Boolean)
      .sort((a,b) => a.offsetMs - b.offsetMs);
    return {count:this.count, totalMs:rounded(this.totalMs), maxMs:rounded(this.maxMs),
      blockingMs:rounded(this.blockingMs), forcedLayoutMs:rounded(this.forcedLayoutMs),
      details, dropped:this.count-details.length, limit:this.limit, retention:"top-k-multi-criteria-first-last"};
  }
}

export class Generations {
  constructor(limit = 256) {
    this.limit = limit; this.sessions = []; this.active = null; this.count = 0;
    this.completed = 0; this.stopped = 0; this.interrupted = 0; this.duplicates = 0;
    this.orphanEnds = 0; this.orphanStreams = 0; this.dropped = 0;
  }
  event(type, at, meta = {}) {
    if (type === "GENERATION_STARTED") {
      // ST emits type/dryRun, never retain arbitrary arguments or text.
      if (meta.dryRun) return;
      if (this.active) {
        if (at === this.active.startMs && !this.active.streamEvents && meta.generationType===this.active.generationType) { this.duplicates++; return; }
        this.close(at, "superseded");
      }
      this.active = {id:++this.count, startMs:at, firstStreamMs:null, lastStreamMs:null,
        endMs:null, status:"active", streamEvents:0, maxStreamGapMs:0, startObserved:true,generationType:meta.generationType};
    } else if (type === "STREAM_TOKEN_RECEIVED") {
      if (!this.active) { this.orphanStreams++; return; }
      const s = this.active;
      if (s.lastStreamMs !== null) s.maxStreamGapMs = Math.max(s.maxStreamGapMs, at-s.lastStreamMs);
      s.firstStreamMs ??= at; s.lastStreamMs = at; s.streamEvents++;
    } else if (type === "GENERATION_ENDED" || type === "GENERATION_STOPPED") {
      if (this.active) this.close(at, type === "GENERATION_ENDED" ? "completed" : "stopped");
      else if (type === "GENERATION_ENDED" && this.lastStatus === "stopped") this.lastStatus = "ended-after-stop";
      else this.orphanEnds++;
    }
  }
  close(at, status) {
    const s = this.active; if (!s) return;
    Object.assign(s, {endMs:status === "sample-ended" ? null : at, observedUntilMs:at, status,
      activeMs:Math.max(0,at-s.startMs), streamHz:at>s.startMs ? s.streamEvents*1000/(at-s.startMs) : null});
    if (status === "completed") this.completed++;
    else if (status === "stopped") this.stopped++;
    else if (status === "superseded") this.interrupted++;
    if (this.sessions.length < this.limit) this.sessions.push(s);
    else { this.sessions[this.limit-1] = s; this.dropped++; }
    this.lastStatus = status; this.active = null;
  }
  finish(at) {
    this.close(at,"sample-ended");
    return {sessions:this.sessions, started:this.count, completed:this.completed, stopped:this.stopped,
      interrupted:this.interrupted, duplicateStarts:this.duplicates, orphanEnds:this.orphanEnds,
      orphanStreams:this.orphanStreams, dropped:this.dropped, limit:this.limit,
      incomplete:this.sessions.some(s=>s.status==="sample-ended" || s.status==="superseded")};
  }
}

const tags = new Set(["button","input","textarea","select","a","div","span","body","section"]);
const knownTargets = new Set(["chat","send_textarea","send_but","tle-control-panel","tle-chat-tools-panel",
  "tle-organizer-panel","tle-global-search-panel","tle-quick-picker","rm_print_characters_block","WorldInfo"]);
export function safeTarget(target) {
  if (knownTargets.has(target?.id)) return "#" + target.id;
  const tag = target?.tagName?.toLowerCase();
  return tags.has(tag) ? tag : null;
}
const eventNames = new Set(["click","pointerdown","pointerup","mousedown","mouseup","keydown","keyup","touchstart","touchend","input","beforeinput"]);
export class Interactions {
  constructor(limit = 16384) { this.limit=limit; this.rows=new Map(); this.events=0; this.unidentified=0; this.overflow=0; }
  add(x, start, target=safeTarget(x.target)) {
    this.events++;
    if (!Number.isSafeInteger(x.interactionId) || x.interactionId <= 0) { this.unidentified++; return; }
    let row = this.rows.get(x.interactionId);
    if (!row && this.rows.size >= this.limit) { this.overflow++; return; }
    const name = eventNames.has(x.name) ? x.name : "other";
    if (!row) {
      row = {interactionId:x.interactionId, offsetMs:x.startTime-start, durationMs:0, types:[], eventCount:0};
      this.rows.set(x.interactionId,row);
    }
    row.eventCount++;
    if (!row.types.includes(name)) row.types.push(name);
    row.offsetMs = Math.min(row.offsetMs,x.startTime-start);
    row.endMs = Math.max(row.endMs || 0,x.startTime-start+x.duration);
    // The longest constituent event represents interaction latency; do not sum pointerup/click.
    if (x.duration >= row.durationMs) {
      row.durationMs=x.duration;
      row.inputDelayMs=rounded(Math.max(0,x.processingStart-x.startTime));
      row.processingMs=rounded(Math.max(0,x.processingEnd-x.processingStart));
      row.presentationMs=rounded(Math.max(0,x.startTime+x.duration-x.processingEnd));
      row.target=target;
      row.representative=name;
    }
  }
  snapshot() {
    const top = new TopK();
    for (const row of this.rows.values()) top.add(row);
    return {...top.snapshot(), count:this.overflow ? null : this.rows.size,
      observedUniqueLowerBound:this.rows.size, eventCount:this.events, unidentifiedEvents:this.unidentified,
      overflowEvents:this.overflow, status:this.overflow ? "partial" : "available", identityLimit:this.limit};
  }
}

export function overlap(a,b) {
  return Math.max(0, Math.min(a.offsetMs+a.durationMs,b.offsetMs+b.durationMs)-Math.max(a.offsetMs,b.offsetMs));
}
export function unionMs(rows) {
  const intervals = rows.filter(r=>Number.isFinite(r.offsetMs)&&Number.isFinite(r.durationMs))
    .map(r=>[r.offsetMs,r.offsetMs+r.durationMs]).sort((a,b)=>a[0]-b[0]);
  let total=0, end=-Infinity;
  for (const [a,b] of intervals) { total+=Math.max(0,b-Math.max(a,end)); end=Math.max(end,b); }
  return rounded(total);
}

export function generationConsistency(host, core, excludedStarts={}) {
  const pairs = [["GENERATION_STARTED","startedCount"],["GENERATION_ENDED","endedCount"],
    ["GENERATION_STOPPED","stoppedCount"],["STREAM_TOKEN_RECEIVED","streamEventCount"]];
  const excluded=["dryRun","quiet","impersonate"].reduce((n,k)=>n+(Number.isFinite(excludedStarts[k])?excludedStarts[k]:0),0);
  const differences = pairs.map(([event,metric])=>({event,host:host[event] || 0,core:number(core?.[metric]),
    excluded:event==="GENERATION_STARTED"?excluded:0,
    delta:Number.isFinite(core?.[metric]) ? (host[event] || 0)-core[metric] : null}));
  for(const d of differences) d.comparableDelta=d.delta===null?null:d.delta-d.excluded;
  return {status:differences.some(x=>x.comparableDelta!==null && x.comparableDelta!==0) ? "mismatch" :
    differences.every(x=>x.delta!==null) ? (differences.some(x=>x.delta)?"explained-filter-difference":"consistent") : "unavailable", differences,
    note:"Raw event counts have different filters/windows; a mismatch is evidence, not a correction."};
}

export function quality(run) {
  const issues = [...new Set(run.issues || [])];
  const invalid = run.durationMs<=0 || issues.some(x=>["no-signal","not-idle","tle-present","wrong-workload","changed-target","no-window"].includes(x));
  return {status:invalid ? "invalid" : issues.length ? "partial" : "complete", issues,
    duration:{requestedMs:run.requestedSeconds*1000, actualMs:run.durationMs, early:issues.includes("short")},
    generation:{completed:run.events?.generation?.completed ?? null,
      stopped:run.events?.generation?.stopped ?? null, incomplete:run.events?.generation?.incomplete ?? null},
    formalComparison:!invalid && !issues.length};
}
