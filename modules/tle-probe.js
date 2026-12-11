import { round } from "./tle-report.js";
import { TopK, Generations, Interactions, overlap } from "./tle-metrics.js";

// All listeners, animation callbacks and observers belong to a single bounded measurement.
const targets = [
  ["hub","#tle-nav-entry","#tle-control-panel"],
  ["organizer","#tle-organizer-entry, #tle-organizer-toggle","#tle-organizer-panel"],
  ["session","#tle-chat-tools-toggle","#tle-chat-tools-panel"],
  ["search","#tle-workspace-search","#tle-global-search-panel"],
  ["navigation","#tle-mobile-hamburger","body[data-tle-overlay=open]"],
  ["picker",".tle-sidebar-info .tle-info-copy","#tle-quick-picker"],
  ["characters","#rightNavDrawerIcon","#rm_print_characters_block"],
  ["worldbooks","#WIDrawerIcon","#WorldInfo"],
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
  const generations = new Generations(), interactions = new Interactions();
  const actionDetails = new TopK(), timeline = new TopK(128), counters = {}, opens = new Map();
  const overhead = {callbacksMs:0, setupMs:0, cleanupMs:0, callbackCount:0};
  const measured = fn => (...args) => {
    const t=now();
    try { return fn(...args); } finally { overhead.callbacksMs+=now()-t; overhead.callbackCount++; }
  };
  const setupAt=now();
  const memoryStart=Number.isFinite(win.performance.memory?.usedJSHeapSize) ? win.performance.memory.usedJSHeapSize : null;
  const page = {longtask:null, longFrame:null, interaction:null, maxFrameGapMs:null,
    frameGapsOver50:0, frames:0, hidden:doc.hidden, samplingMs:0};
  const events = {counts:{}, subscriptions:[], firstMs:{}, lastMs:{}, actions:[], dropped:0, scrollEvents:0, inputs:0};
  let closed = false, end = Infinity, lastFrame = null, frame = 0, pending = null;
  const on = (obj, name, fn) => {
    fn=measured(fn);
    obj.addEventListener(name,fn,{capture:true,passive:true});
    clean.push(()=>obj.removeEventListener(name,fn,true));
  };
  function watch(type,key) {
    const PO = win.PerformanceObserver;
    if (!PO?.supportedEntryTypes?.includes(type)) return;
    const top = new TopK();
    counters[key]=top;
    function consume(entries) {
      for (const x of entries) {
        if (x.startTime < start || x.startTime >= end || !Number.isFinite(x.duration)) continue;
        if (key==="interaction") {
          if (!own({target:x.target}) && !x.target?.getRootNode?.()?.host?.closest?.("#freesia-turbo-01-panel")) interactions.add(x,start);
          continue;
        }
        const row = {offsetMs:round(x.startTime-start), durationMs:round(x.duration)};
        if (key==="longFrame") {
          row.blockingMs = round(x.blockingDuration);
          row.styleToEndMs = x.styleAndLayoutStart ? round(x.startTime+x.duration-x.styleAndLayoutStart) : null;
          const scripts = new TopK(8);
          for (const script of x.scripts || []) scripts.add({
            sourceType:String(script.sourceURL || "").startsWith("blob:") ? "blob" : script.sourceURL ? "url" : "unknown",
            charPosition:round(script.sourceCharPosition), durationMs:round(script.duration),
            forcedLayoutMs:round(script.forcedStyleAndLayoutDuration),
            identityStatus:"not-connected", offsetMs:round(script.executionStart-start),
          });
          const retained=scripts.snapshot();
          row.scripts = retained.details; row.scriptsDropped = retained.dropped;
          row.forcedLayoutMs = scripts.forcedLayoutMs;
        }
        for (const g of [...generations.sessions, generations.active].filter(Boolean)) {
          const ms=overlap(row,{offsetMs:g.startMs,durationMs:(g.observedUntilMs??now()-start)-g.startMs});
          if (!ms) continue;
          g[key+"Count"]=(g[key+"Count"]||0)+1;
          g[key+"OverlapMs"]=(g[key+"OverlapMs"]||0)+ms;
          row.correlation=1;
        }
        top.add(row);
      }
    }
    try {
      const consumeMeasured=measured(consume);
      const obs = new PO(l => { if (!closed) consumeMeasured(l.getEntries()); });
      observers.push({obs,consume:consumeMeasured});
      obs.observe(type==="event" ? {type,durationThreshold:16} : {type});
      page[key] = {status:"available"};
    } catch { page[key]=null; }
  }
  // Record a narrow mutation window only on the panel the user just opened.
  // A quiet DOM is a separate observation, not proof that async data is complete.
  let panel=null;
  function endPanel(reason) {
    if (!panel) return;
    panel.observer.disconnect();
    panel.row.panelEnd=reason;
    retainAction(panel.row);
    panel=null;
  }
  function monitorPanel(selector,row,at) {
    if (!win.MutationObserver || selector.startsWith("body")) return;
    const target=doc.querySelector(selector);
    if (!target) return;
    const observer=new win.MutationObserver(measured(records=>{
      if (panel?.row!==row) return;
      panel.last=now();
      row.panelMutations+=records.length;
      row.firstPanelChangeMs ??= round(panel.last-at);
      row.lastPanelChangeMs=round(panel.last-at);
      row.domUpdateSpanMs=round(row.lastPanelChangeMs-row.firstPanelChangeMs);
    }));
    try { observer.observe(target,{childList:true,subtree:true,characterData:true}); }
    catch { observer.disconnect(); return; }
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
      if (panel.row.postVisibleFrameMs===null) panel.row.postVisibleFrameMs=round(now()-panel.at);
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
      if (!selector) { retainAction(row); pending=null; }
      else if (now()-at>2500) { row.state="timeout"; retainAction(row); pending=null; }
      else if (now()>=pending.checkAt) {
        const current = visible(win,selector);
        if (current!==initial) {
          row.state=current?"open":"closed";
          row.transitionMs=round(now()-at);
          if (current) {
            row.firstVisibleMs=row.transitionMs;
            row.openOrdinal=(opens.get(row.kind)||0)+1;
            opens.set(row.kind,row.openOrdinal);
            row.cacheState=row.openOrdinal===1 ? "unknown-first-in-sample" : "repeat-in-sample";
            monitorPanel(selector,row,at);
          } else row.closeMs=row.transitionMs;
          if (!panel || panel.row!==row) retainAction(row);
          pending=null;
        } else pending.checkAt=now()+50;
      }
    }
    frame = win.requestAnimationFrame(measured(tick));
  }
  function retainAction(row) {
    if (row.retained) return;
    row.retained=true;
    row.durationMs=row.quietConfirmedMs ?? row.transitionMs ?? row.nextFrameMs ?? 0;
    row.correlation=row.state==="timeout" ? 1 : 0;
    actionDetails.add(row);
  }
  function mark(kind,selector) {
    const at = now();
    endPanel("interrupted");
    if (pending) { pending.row.interrupted=true; retainAction(pending.row); }
    pending=null;
    const row={kind,offsetMs:round(at-start),nextFrameMs:null,transitionMs:null,state:selector?"pending":"event",
      firstVisibleMs:null,postVisibleFrameMs:null,domUpdateSpanMs:null,dataReadyMs:null,dataReadyStatus:"not-connected"};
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
      const handler = measured((type,dryRun) => {
        if (closed) return;
        const t=round(now()-start);
        events.counts[key]=(events.counts[key]||0)+1;
        events.firstMs[key] ??= t;
        events.lastMs[key]=t;
        generations.event(key,t,{dryRun:dryRun===true});
        if (key!=="STREAM_TOKEN_RECEIVED") timeline.add({kind:key,offsetMs:t,durationMs:0,correlation:1});
        if (key==="CHAT_CHANGED") mark("chat");
      });
      try {
        bus.on(name,handler);
        clean.push(()=>off.call(bus,name,handler));
        events.subscriptions.push(key);
      } catch { /* unavailable on this host */ }
    }
  }
  function finish(at) {
    if (closed) return null;
    const cleanupAt=now();
    end=at;
    closed=true;
    endPanel("stopped");
    if (pending) { retainAction(pending.row); pending=null; }
    for (const fn of clean) { try { fn(); } catch {} }
    if (frame) win.cancelAnimationFrame(frame);
    const beforeDrain=overhead.callbacksMs;
    for (const {obs,consume} of observers) {
      try { consume(obs.takeRecords()); } catch {}
      try { obs.disconnect(); } catch {}
    }
    const drainMs=overhead.callbacksMs-beforeDrain;
    for (const key of ["longtask","longFrame"]) if (page[key]) page[key]=counters[key].snapshot();
    if (page.interaction) page.interaction=interactions.snapshot();
    events.generation=generations.finish(at-start);
    events.actions=actionDetails.snapshot().details;
    events.actionStats=actionDetails.snapshot(); events.dropped=events.actionStats.dropped;
    events.timeline=timeline.snapshot();
    page.maxFrameGapMs=round(page.maxFrameGapMs);
    const memoryEnd=Number.isFinite(win.performance.memory?.usedJSHeapSize) ? win.performance.memory.usedJSHeapSize : null;
    page.memory={status:memoryStart===null || memoryEnd===null ? "unsupported" : "available",
      beforeBytes:memoryStart,afterBytes:memoryEnd,deltaBytes:memoryStart!==null && memoryEnd!==null ? memoryEnd-memoryStart : null};
    overhead.cleanupMs=now()-cleanupAt;
    page.overhead={...overhead, totalMs:overhead.setupMs+overhead.callbacksMs+overhead.cleanupMs-drainMs,
      scope:"Turbo setup, callbacks and cleanup; Core and report serialization separate"};
    page.samplingMs=round(page.overhead.totalMs);
    page.overhead.ratio=(at-start)>0 ? page.overhead.totalMs/(at-start) : null;
    return {page,events};
  }
  try {
    on(doc,"visibilitychange",()=>{ page.hidden ||= doc.hidden; lastFrame=null; });
    watch("longtask","longtask");
    watch("long-animation-frame","longFrame");
    watch("event","interaction");
    if (daily) {
      on(win,"click",click);
      on(doc,"scroll",e=>{ if (e.target?.id==="chat") { events.scrollEvents++; timeline.add({kind:"scroll",offsetMs:now()-start,durationMs:0}); } });
      on(doc,"input",e=>{ if (!own(e)) events.inputs++; });
      bindHost();
      frame=win.requestAnimationFrame(measured(tick));
    }
    overhead.setupMs=now()-setupAt;
    return finish;
  } catch (err) { finish(now()); throw err; }
}
