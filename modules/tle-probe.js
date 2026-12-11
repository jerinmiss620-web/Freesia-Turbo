import { round } from "./tle-report.js";

// All listeners, animation callbacks and observers belong to a single bounded measurement.
const targets = [
  ["hub","#tle-nav-entry","#tle-control-panel"],
  ["organizer","#tle-organizer-entry, #tle-organizer-toggle","#tle-organizer-panel"],
  ["session","#tle-chat-tools-toggle","#tle-chat-tools-panel"],
  ["search","#tle-workspace-search","#tle-global-search-panel"],
  ["navigation","#tle-mobile-hamburger","body[data-tle-overlay=open]"],
  ["info",".tle-sidebar-info .tle-info-copy","#tle-quick-picker"],
];
const controls = [
  ["floor",'[data-chat-tools-page="session.floor"], [data-tle-quick-hide], [data-tle-hidden-range], [data-tle-chat-tools-actions], #tle-chat-tools-range-hint'],
  ["organizer","#tle-organizer-panel, .tle-quick-manager"],
  ["hub","#tle-control-panel"], ["session","#tle-chat-tools-panel, #tle-chat-shortcut"],
  ["search","#tle-global-search-panel"], ["info","#tle-quick-picker, .tle-sidebar-info"],
  ["navigation","#tle-navigation-dock-toggle, #tle-drawer-back, #top-settings-holder"],
  ["scroll","#tle-scroll-bottom, #chat"], ["composer","#send_form"],
];
const signals = ["CHAT_CHANGED","MESSAGE_SENT","MESSAGE_RECEIVED","MESSAGE_DELETED",
  "MESSAGE_SWIPED","CHARACTER_MESSAGE_RENDERED","USER_MESSAGE_RENDERED","GENERATION_STARTED",
  "GENERATION_STOPPED","GENERATION_ENDED","STREAM_TOKEN_RECEIVED"];
const maxDetails = 64;
function visible(win, selector) {
  const node = win.document.querySelector(selector);
  if (!node || node.hidden) return false;
  if (selector.startsWith("body")) return true; // overlay state only
  if (node.checkVisibility && !node.checkVisibility({visibilityProperty:true, opacityProperty:true})) return false;
  const b = node.getBoundingClientRect();
  return b.width>0 && b.height>0 && b.right>0 && b.bottom>0 && b.left<win.innerWidth && b.top<win.innerHeight;
}

export function startProbe({win, context, own, start, daily}) {
  const now = () => win.performance.now();
  const doc = win.document;
  const clean = [], observers = [];
  const page = {longtask:null, longFrame:null, interaction:null, maxFrameGapMs:null,
    frameGapsOver50:0, frames:0, hidden:doc.hidden, samplingMs:0};
  const events = {
    counts:{}, subscriptions:[], firstMs:{}, lastMs:{}, actions:[], dropped:0, scrollEvents:0, inputs:0,
    generation:{
      rawStartedCount:0, ignoredStartedCount:0, startedCount:0, completedCount:0,
      endedCount:0, stoppedCount:0, interruptedCount:0, active:false,
      streamEventCount:0, streamEventsOutsideGenerationCount:0,
    },
  };
  let closed = false, end = Infinity, lastFrame = null, frame = 0, pending = null;
  const on = (obj, name, fn) => {
    obj.addEventListener(name,fn,{capture:true,passive:true});
    clean.push(()=>obj.removeEventListener(name,fn,true));
  };
  function watch(type,key) {
    const PO = win.PerformanceObserver;
    if (!PO?.supportedEntryTypes?.includes(type)) return;
    const stats = {count:0, totalMs:0, maxMs:0, details:[], dropped:0};
    if (key==="longFrame") stats.blockingMs = 0;
    function consume(entries) {
      const at = now();
      for (const x of entries) {
        if (x.startTime < start || x.startTime >= end || !Number.isFinite(x.duration)) continue;
        if (key==="interaction" && (own({target:x.target}) || x.target?.getRootNode?.()?.host?.closest?.("#freesia-turbo-01-panel"))) continue;
        stats.count++;
        stats.totalMs += x.duration;
        stats.maxMs = Math.max(stats.maxMs, x.duration);
        if (key==="longFrame") stats.blockingMs += x.blockingDuration || 0;
        if (stats.details.length >= maxDetails) { stats.dropped++; continue; }
        const row = {offsetMs:round(x.startTime-start), durationMs:round(x.duration)};
        if (key==="longFrame") {
          row.blockingMs = round(x.blockingDuration);
          row.styleToEndMs = x.styleAndLayoutStart ? round(x.startTime+x.duration-x.styleAndLayoutStart) : null;
          row.scripts = Array.from(x.scripts || []).slice(0,6).map(s=>({
            sourceType: String(s.sourceURL || "").startsWith("blob:") ? "blob" : s.sourceURL ? "url" : "unknown",
            charPosition:round(s.sourceCharPosition), durationMs:round(s.duration),
            forcedLayoutMs:round(s.forcedStyleAndLayoutDuration),
          }));
        } else if (key==="interaction") {
          row.name = x.name;
          row.delayMs = round(x.processingStart-x.startTime);
          row.handlerMs = round(x.processingEnd-x.processingStart);
        }
        stats.details.push(row);
      }
      page.samplingMs += now()-at;
    }
    try {
      const obs = new PO(l => { if (!closed) consume(l.getEntries()); });
      obs.observe(type==="event" ? {type,durationThreshold:16} : {type});
      page[key] = stats;
      observers.push({obs,consume});
    } catch { /* unsupported is null, not zero */ }
  }
  // Record a narrow mutation window only on the panel the user just opened.
  // A quiet DOM is a separate observation, not proof that async data is complete.
  let panel=null;
  function endPanel(reason) {
    if (!panel) return;
    panel.observer.disconnect();
    panel.row.panelEnd=reason;
    panel=null;
  }
  function monitorPanel(selector,row,at) {
    if (!win.MutationObserver || selector.startsWith("body")) return;
    const target=doc.querySelector(selector);
    if (!target) return;
    const observer=new win.MutationObserver(records=>{
      if (panel?.row!==row) return;
      panel.last=now();
      row.panelMutations+=records.length;
    });
    try { observer.observe(target,{childList:true,subtree:true,characterData:true}); }
    catch { return; }
    row.panelMutations=0;
    panel={observer,row,at,last:now(),target};
  }
  function tick(ts) {
    if (closed) return;
    if (lastFrame !== null && !doc.hidden) {
      const gap = ts - lastFrame;
      page.frames++;
      page.maxFrameGapMs = Math.max(page.maxFrameGapMs || 0,gap);
      if (gap > 50) page.frameGapsOver50++;
    }
    lastFrame = ts;
    if (panel) {
      if (!panel.target.isConnected) endPanel("removed");
      else if (now()-panel.at>4000) endPanel("timeout");
      else if (now()-panel.last>=180) {
        panel.row.lastPanelChangeMs=round(panel.last-panel.at);
        panel.row.quietConfirmedMs=round(now()-panel.at);
        endPanel("quiet");
      }
    }
    if (pending) {
      const {row,selector,initial,at} = pending;
      if (row.nextFrameMs===null) row.nextFrameMs = round(now()-at);
      if (!selector) pending=null;
      else if (now()-at>2500) { row.state="timeout"; pending=null; }
      else if (now()>=pending.checkAt) {
        const current = visible(win,selector);
        if (current!==initial) {
          row.state=current?"open":"closed";
          row.transitionMs=round(now()-at);
          if (current) monitorPanel(selector,row,at);
          pending=null;
        } else pending.checkAt=now()+50;
      }
    }
    frame = win.requestAnimationFrame(tick);
  }
  function mark(kind,selector) {
    const at = now();
    endPanel("interrupted");
    if (pending) pending.row.interrupted=true;
    pending=null;
    if (events.actions.length>=maxDetails) { events.dropped++; return; }
    const row={kind,offsetMs:round(at-start),nextFrameMs:null,transitionMs:null,state:selector?"pending":"event"};
    events.actions.push(row);
    pending={row,selector,initial:selector && visible(win,selector),at,checkAt:at};
  }
  function click(e) {
    if (own(e) || !e.target?.closest) return;
    for (const [kind,trigger,selector] of targets) {
      if (e.target.closest(trigger)) { mark(kind,selector); return; }
    }
    for (const [kind,control] of controls) {
      if (e.target.closest(control)) { mark(kind); return; }
    }
  }
  function bindHost() {
    const {eventSource:bus,event_types:types} = context() || {};
    const off = bus?.removeListener || bus?.off;
    if (!bus?.on || typeof off!=="function") return;
    for (const key of signals) {
      const name = types?.[key];
      if (!name) continue;
      const handler = (...args) => {
        if (closed) return;
        const t=round(now()-start);
        events.counts[key]=(events.counts[key]||0)+1;
        events.firstMs[key] ??= t;
        events.lastMs[key]=t;
        if (key==="GENERATION_STARTED") {
          // Match the Core sampler: dry runs and quiet/impersonation requests are not user generations.
          const [type,_details,dryRun] = args;
          const kind=String(type||"unknown").toLowerCase();
          events.generation.rawStartedCount += 1;
          if (dryRun === true || kind === "quiet" || kind === "impersonate") {
            events.generation.ignoredStartedCount += 1;
            return;
          }
          if (events.generation.active) events.generation.interruptedCount += 1;
          events.generation.startedCount += 1;
          events.generation.active = true;
        } else if (key==="GENERATION_ENDED" || key==="GENERATION_STOPPED") {
          if (events.generation.active) {
            events.generation.active = false;
            events.generation.completedCount += 1;
            if (key==="GENERATION_ENDED") events.generation.endedCount += 1;
            else events.generation.stoppedCount += 1;
          }
        } else if (key==="STREAM_TOKEN_RECEIVED") {
          events.generation.streamEventCount += 1;
          if (!events.generation.active) events.generation.streamEventsOutsideGenerationCount += 1;
        }
        if (key==="CHAT_CHANGED") mark("chat");
      };
      try {
        bus.on(name,handler);
        clean.push(()=>off.call(bus,name,handler));
        events.subscriptions.push(key);
      } catch { /* unavailable on this host */ }
    }
  }
  function finish(at) {
    if (closed) return null;
    end=at;
    closed=true;
    endPanel("stopped");
    for (const fn of clean) { try { fn(); } catch {} }
    if (frame) win.cancelAnimationFrame(frame);
    for (const {obs,consume} of observers) {
      try { consume(obs.takeRecords()); } catch {}
      try { obs.disconnect(); } catch {}
    }
    for (const s of [page.longtask,page.longFrame,page.interaction]) {
      if (!s) continue;
      for (const k of ["totalMs","maxMs","blockingMs"]) if (k in s) s[k]=round(s[k]);
    }
    page.maxFrameGapMs=round(page.maxFrameGapMs);
    page.samplingMs=round(page.samplingMs);
    return {page,events};
  }
  try {
    on(doc,"visibilitychange",()=>{ page.hidden ||= doc.hidden; lastFrame=null; });
    watch("longtask","longtask");
    watch("long-animation-frame","longFrame");
    watch("event","interaction");
    if (daily) {
      on(win,"click",click);
      on(doc,"scroll",e=>{ if (e.target?.id==="chat") events.scrollEvents++; });
      on(doc,"input",e=>{ if (!own(e)) events.inputs++; });
      bindHost();
      frame=win.requestAnimationFrame(tick);
    }
    return finish;
  } catch (err) { finish(now()); throw err; }
}
