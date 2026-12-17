import { trackChat } from "./tle-chat.js";
import { round } from "./tle-report.js";
import { TopK, Generations, Interactions, overlap, safeTarget } from "./tle-metrics.js";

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
// The list, toolbar and search field can be siblings. TLE can also expose a
// drawer without firing a click on the native ST icon. Match scoped elements
// before #top-settings-holder, never treat the navigation shell as a resource.
const resourceRoots = [
  ["characters","#rm_print_characters_block"], ["characters","#rm_characters_block"],
  ["characters","#form_character_search_form"], ["characters","#character_search_bar"],
  ["characters","#rm_print_characters_pagination"],
  ["worldbooks","#WorldInfo"], ["worldbooks","#world_popup_entries_list"],
  ["worldbooks","#world_editor_select"], ["worldbooks","#world_info_search"],
];
const resourceKind = target => resourceRoots.find(([,selector])=>target?.closest?.(selector))?.[0];
const controls = [
  ["floor",'[data-chat-tools-page="session.floor"], [data-tle-quick-hide], [data-tle-hidden-range], [data-tle-chat-tools-actions], #tle-chat-tools-range-hint'],
  ["organizer","#tle-organizer-panel, .tle-quick-manager"],
  ["hub","#tle-control-panel"], ["session","#tle-chat-tools-panel, #tle-chat-shortcut"],
  ["search","#tle-global-search-panel"], ["info","#tle-quick-picker, .tle-sidebar-info"],
  ...resourceRoots,
  ["navigation","#tle-navigation-dock-toggle, #tle-drawer-back, #top-settings-holder"],
  ["scroll","#tle-scroll-bottom, #chat"], ["composer","#send_form"],
];
const signals = ["CHAT_CHANGED","CHAT_LOADED","MESSAGE_SENT","MESSAGE_RECEIVED","MESSAGE_DELETED",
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

export function startProbe({win, context, own, start, daily, guide, virtual}) {
  const now = () => win.performance.now();
  const doc = win.document;
  const clean = [], observers = [];
  const generations = new Generations(), interactions = new Interactions(), rawEvents = new TopK();
  const actionDetails = new TopK(), timeline = new TopK(128), counters = {}, opens = new Map();
  const followingFrames=[];
  const overhead = {callbacksMs:0, setupMs:0, cleanupMs:0, callbackCount:0};
  const measured = fn => (...args) => {
    const t=now();
    try { return fn(...args); }
    catch { page.failures++; }
    finally { overhead.callbacksMs+=now()-t; overhead.callbackCount++; }
  };
  const setupAt=now();
  const memoryStart=Number.isFinite(win.performance.memory?.usedJSHeapSize) ? win.performance.memory.usedJSHeapSize : null;
  const page = {longtask:null, longFrame:null, interaction:null, maxFrameGapMs:null,
    frameGapsOver50:0, frames:0, hidden:doc.hidden, samplingMs:0, failures:0,
    capabilities:{}, panelAdapter:{platform:win.__TAURITAVERN__ || win.__TAURI_INTERNALS__ || win.__TAURI__ ? "TT":"ST",
      evidence:"observed-dom-selectors",dataCompletion:"not-connected"}};
  const events = {counts:{}, excludedStarts:{dryRun:0,quiet:0,impersonate:0}, subscriptions:[], firstMs:{}, lastMs:{}, actions:[], dropped:0, scrollEvents:0, inputs:0};
  let closed = false, end = Infinity, lastFrame = null, frame = 0, pending = null;
  const notify=(type,row)=>{if(!closed) guide?.signal(type,row);};
  let chat;
  const on = (obj, name, fn) => {
    fn=measured(fn);
    obj.addEventListener(name,fn,{capture:true,passive:true});
    clean.push(()=>obj.removeEventListener(name,fn,true));
  };
  function watch(type,key) {
    const PO = win.PerformanceObserver;
    page.capabilities[key]={status:"unsupported"};
    if (!PO?.supportedEntryTypes?.includes(type)) return;
    const top = new TopK();
    counters[key]=top;
    function consume(entries) {
      const observed=generations.active ? now()-start : null;
      const sessions=generations.sessions;
      for (const x of entries) {
        if (x.startTime < start || x.startTime >= end || !Number.isFinite(x.duration)) continue;
        if (key==="interaction") {
          if (!own({target:x.target}) && !x.target?.getRootNode?.()?.host?.closest?.("#freesia-turbo-01-panel")) {
            const target=safeTarget(x.target);
            interactions.add(x,start,target);
            rawEvents.add({offsetMs:round(x.startTime-start),durationMs:round(x.duration),
              interactionId:Number.isSafeInteger(x.interactionId)?x.interactionId:null,
              name:/^(click|pointerdown|pointerup|mousedown|mouseup|keydown|keyup|touchstart|touchend|input|beforeinput)$/.test(x.name)?x.name:"other",
              inputDelayMs:round(Math.max(0,x.processingStart-x.startTime)),processingMs:round(Math.max(0,x.processingEnd-x.processingStart)),
              presentationMs:round(Math.max(0,x.startTime+x.duration-x.processingEnd)),target});
          }
          continue;
        }
        const row = {offsetMs:round(x.startTime-start), durationMs:round(x.duration)};
        if (key==="longFrame") {
          row.blockingMs = round(x.blockingDuration);
          row.styleToEndMs = x.styleAndLayoutStart ? round(x.startTime+x.duration-x.styleAndLayoutStart) : null;
          const raw=x.scripts || [];
          const scripts=raw.length>8 ? new TopK(8) : null;
          const details=[];
          let forced=0;
          for (const script of raw) {
            const detail={
              sourceType:String(script.sourceURL || "").startsWith("blob:") ? "blob" : script.sourceURL ? "url" : "unknown",
              charPosition:round(script.sourceCharPosition), durationMs:round(script.duration),
              forcedLayoutMs:round(script.forcedStyleAndLayoutDuration),
              identityStatus:"not-connected", offsetMs:round(script.executionStart-start),
            };
            if(scripts) scripts.add(detail);
            else details.push(detail);
            forced+=detail.forcedLayoutMs||0;
          }
          const retained=scripts?.snapshot();
          row.scripts=retained?.details ?? (details.length>1 ? details.sort((a,b)=>a.offsetMs-b.offsetMs) : details);
          row.scriptsDropped=retained?.dropped ?? 0;
          row.forcedLayoutMs=round(forced);
        }
        // Sessions are ordered and disjoint. Delayed entries may belong to an
        // earlier generation, but scanning can stop once its end precedes this row.
        for (let i=sessions.length-(generations.active?0:1);i>=0;i--) {
          const g=i===sessions.length?generations.active:sessions[i];
          const until=g.observedUntilMs??observed;
          if(until<=row.offsetMs) break;
          const ms=overlap(row,{offsetMs:g.startMs,durationMs:until-g.startMs});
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
      page.capabilities[key]={status:"available"};
    } catch { page[key]=null; page.capabilities[key]={status:"failed"}; }
  }
  // Record a narrow mutation window only on the panel the user just opened.
  // A quiet DOM is a separate observation, not proof that async data is complete.
  let panel=null;
  function endPanel(reason) {
    if (!panel) return;
    try { panel.consume(panel.observer.takeRecords?.() || []); } catch {page.failures++;}
    try { panel.observer.disconnect(); } catch {page.failures++;}
    panel.row.panelEnd=reason;
    retainAction(panel.row);
    panel=null;
  }
  function monitorPanel(selector,row,at) {
    if (!win.MutationObserver || selector.startsWith("body")) return;
    const target=doc.querySelector(selector);
    if (!target) return;
    const consume=measured(records=>{
      if (panel?.row!==row || !records.length) return;
      panel.last=now();
      row.panelMutations+=records.length;
      row.firstPanelChangeMs ??= round(panel.last-at);
      row.lastPanelChangeMs=round(panel.last-at);
      row.domUpdateSpanMs=round(row.lastPanelChangeMs-row.firstPanelChangeMs);
    });
    const observer=new win.MutationObserver(consume);
    try { observer.observe(target,{childList:true,subtree:true,characterData:true}); }
    catch { observer.disconnect(); return; }
    row.panelMutations=0;
    panel={observer,row,at,last:now(),target,consume};
  }
  function tick(ts) {
    if (closed) return;
    if (lastFrame !== null && !doc.hidden) {
      const gap = ts - lastFrame;
      page.frames++;
      guide?.frameGap(gap);
      page.maxFrameGapMs = Math.max(page.maxFrameGapMs || 0,gap);
      if (gap > 50) page.frameGapsOver50++;
    }
    lastFrame = ts;
    chat?.frame();
    for(const item of followingFrames.splice(0)) item.row.postVisibleFrameMs=round(now()-item.at);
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
            followingFrames.push({row,at});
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
    frame = win.requestAnimationFrame(frameTick);
  }
  const frameTick=measured(tick);
  function retainAction(row) {
    if (row.retained) return;
    row.retained=true;
    row.durationMs=row.quietConfirmedMs ?? row.transitionMs ?? row.nextFrameMs ?? 0;
    row.correlation=row.state==="timeout" ? 1 : 0;
    actionDetails.add(row);
    notify("action",row);
  }
  function mark(kind,selector) {
    const at = now();
    endPanel("interrupted");
    if (pending) { pending.row.interrupted=true; retainAction(pending.row); }
    pending=null;
    const row={kind,offsetMs:round(at-start),nextFrameMs:null,transitionMs:null,state:selector?"pending":"event",
      firstVisibleMs:null,postVisibleFrameMs:null,domUpdateSpanMs:null,dataReadyMs:null,dataReadyStatus:"not-connected"};
    pending={row,selector,initial:selector && visible(win,selector),at,checkAt:at};
    notify("click",row);
    return row;
  }
  function resourceSignal(kind,operation) {
    const t=now()-start;
    timeline.add({kind:kind+"-"+operation,offsetMs:t,durationMs:0});
    if(guide?.scene!==kind) return;
    const stats=events.resource ??= {kind,scrollCount:0,inputCount:0,changeCount:0,clickCount:0};
    stats[operation+"Count"]++;
    notify("resource",{kind,operation,offsetMs:t});
  }
  function click(e) {
    if (own(e) || !e.target?.closest) return;
    chat?.trigger();
    if(guide?.scene==="floor" && e.target.closest('[data-chat-tools-tab="session.floor"]')) {mark("floor");return;}
    if(guide?.scene==="info" && e.target.closest(".tle-sidebar-info, #tle-sidebar-info")) {mark("info");return;}
    for (const [kind,trigger,selector] of targets) {
      if (e.target.closest(trigger)) { mark(kind,selector); return; }
    }
    for (const [kind,control] of controls) {
      if (!e.target.closest(control)) continue;
      mark(kind);
      if ((kind==="characters" || kind==="worldbooks") &&
          e.target.closest("button, a, [role=button], .menu_button, .character_select, .world_entry, .inline-drawer-toggle, .tag, .paginationjs-page")) {
        resourceSignal(kind,"click");
      }
      return;
    }
  }
  function bindHost() {
    const {eventSource:bus,event_types:types} = context() || {};
    const off = bus?.removeListener || bus?.off;
    if (!bus?.on || typeof off!=="function") return;
    for (const key of signals) {
      const name = types?.[key];
      if (!name) continue;
      const handler = measured((type,_details,dryRun) => {
        if (closed) return;
        const t=now()-start;
        events.counts[key]=(events.counts[key]||0)+1;
        events.firstMs[key] ??= t;
        events.lastMs[key]=t;
        if (key==="STREAM_TOKEN_RECEIVED") {generations.event(key,t);return;}
        // ST's contract is (type, options, dryRun); never retain options/prompt payloads.
        const kind=key==="GENERATION_STARTED" && typeof type==="string" && type.length<=32 ? type.toLowerCase() : "unknown";
        const excluded=key==="GENERATION_STARTED" ? (dryRun===true ? "dryRun" :
          kind==="quiet" || kind==="impersonate" ? kind : null) : null;
        if(excluded) events.excludedStarts[excluded]++;
        generations.event(key,t,{dryRun:!!excluded,generationType:["normal","swipe","regenerate","continue"].includes(kind)?kind:"unknown"});
        timeline.add({kind:key,offsetMs:t,durationMs:0,correlation:1});
        if (key==="CHAT_CHANGED" || key==="CHAT_LOADED") chat?.event(key,type);
        if (key==="CHAT_CHANGED") {
          notify("chat-changed",{characterId:context()?.characterId??null});
          mark("chat");
        }
        if (key.startsWith("GENERATION_") && !excluded) notify("generation",generations);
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
    const beforeDrain=overhead.callbacksMs;
    if(chat) { try { events.chat=chat.finish(); } catch { page.failures++; } }
    endPanel("stopped");
    if (pending) { retainAction(pending.row); pending=null; }
    for (const fn of clean) { try { fn(); } catch {page.failures++;} }
    if (frame) { try {win.cancelAnimationFrame(frame);} catch {page.failures++;} }
    for (const {obs,consume} of observers) {
      try { consume(obs.takeRecords()); } catch {page.failures++;}
      try { obs.disconnect(); } catch {page.failures++;}
    }
    const drainMs=overhead.callbacksMs-beforeDrain;
    for (const key of ["longtask","longFrame"]) if (page[key]) page[key]=counters[key].snapshot();
    if (page.interaction) page.interaction=interactions.snapshot();
    page.eventTiming=page.interaction ? rawEvents.snapshot() : null;
    events.generation=generations.finish(at-start);
    for(const g of events.generation.sessions) for(const key of ["longtask","longFrame"]) {
      g[key+"Count"]=page[key] ? (g[key+"Count"]||0) : null;
      g[key+"OverlapMs"]=page[key] ? (g[key+"OverlapMs"]||0) : null;
    }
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
      if(guide) {
        chat=trackChat({win,context,virtual,start,measured,notify,initial:guide.initial});
        on(doc,"keydown",e=>{if(e.key==="Enter" && !own(e)) chat.trigger();});
      }
      on(win,"click",click);
      on(doc,"scroll",e=>{
        if(e.target?.id==="chat") {events.scrollEvents++;notify("scroll",events.scrollEvents);timeline.add({kind:"scroll",offsetMs:now()-start,durationMs:0});}
        else if(!own(e)) {
          const kind=resourceKind(e.target);
          if(kind) resourceSignal(kind,"scroll");
        }
      });
      on(doc,"input",e=>{
        if(own(e)) return;events.inputs++;
        for(const [kind,selector] of controls) if(e.target?.closest?.(selector)) {
          mark(kind).operation="search-or-filter-input";
          if(kind==="characters" || kind==="worldbooks") resourceSignal(kind,"input");
          break;
        }
      });
      if(guide?.scene==="characters" || guide?.scene==="worldbooks") on(doc,"change",e=>{
        if(own(e)) return;
        const kind=resourceKind(e.target);
        if(kind===guide.scene) resourceSignal(kind,"change");
      });
      bindHost();
      frame=win.requestAnimationFrame(frameTick);
    }
    overhead.setupMs=now()-setupAt;
    return finish;
  } catch (err) { finish(now()); throw err; }
}
