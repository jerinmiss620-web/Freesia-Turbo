import { startSurfaceProbe, surfaceReport } from "./surface-probe.js";

// A bounded five-second trace. WebKit may lack both performance entry types.
// Do not fetch scripts, collect message IDs, or force style/layout reads.
const round = Math.round;
function origin(url) {
  if (typeof url !== "string" || !url) return "unknown";
  if (/freesia[-_]turbo/i.test(url)) return "turbo";
  if (/JS-Slash-Runner|tavern[-_]helper/i.test(url)) return "helper";
  if (/^blob:|^data:/.test(url)) return "embedded";
  if (/third-party/i.test(url)) return "extension";
  return "other";
}
function largest(list, item, key, limit) {
  if (list.length >= limit && item[key] <= list.at(-1)[key]) return;
  list.push(item);
  list.sort((a,b)=>b[key]-a[key]);
  if (list.length > limit) list.pop();
}

export function startTailProbe(win, chat, part, zero, clock, managedTT = false) {
  const result = part.diagnostic = {
    observer:"unavailable", tasks:[], gaps:[], queueSamples:0, maxTimerDelayMs:null,
    mutations:[], earlierRowsRemoved:0, earlierTextsReplaced:0, initialEarlierRows:0,
  };
  let live=true, observer, timer, scheduled, sawHidden=false;
  const at = () => round(clock()-zero);
  const rows = chat.getElementsByClassName?.("mes");
  const earlier = new Map();
  if (rows) {
    result.limited = rows.length > 48;
    for (let i=Math.max(0,rows.length-48); i<rows.length-1; i++) {
      const row = rows[i];
      if (!row || row.classList?.contains("last_mes")) continue;
      earlier.set(row,row.querySelector?.(".mes_text"));
    }
    result.initialEarlierRows = earlier.size;
  }
  function inspectRows(t) {
    if (!earlier.size || typeof chat.contains !== "function") return;
    for (const [row,text] of earlier) {
      if (!chat.contains(row)) result.earlierRowsRemoved++;
      else if (text && !row.contains(text)) result.earlierTextsReplaced++;
      else continue;
      earlier.delete(row);
      result.firstEarlierChangeAtMs ??= t;
    }
  }
  function receive(entries) {
    for (const e of entries) {
      if (!live || e.startTime+e.duration<=zero || e.startTime>zero+5000) continue;
      const row={atMs:round(e.startTime-zero),ms:round(e.duration)};
      if (e.entryType==="long-animation-frame") {
        if (e.styleAndLayoutStart > 0)
          row.layoutToEndMs = Math.max(0,round(e.startTime+e.duration-e.styleAndLayoutStart));
        row.scripts=[];
        for (const script of e.scripts || []) {
          largest(row.scripts,{origin:origin(script.sourceURL),ms:round(script.duration),
            forcedLayoutMs:round(script.forcedStyleAndLayoutDuration || 0)}, "ms", 4);
        }
      }
      largest(result.tasks,row,"ms",8);
    }
  }
  for (const type of ["long-animation-frame","longtask"]) {
    try {
      if (!win.PerformanceObserver?.supportedEntryTypes?.includes(type)) continue;
      observer = new win.PerformanceObserver(list=>receive(list.getEntries()));
      observer.observe({type});
      result.observer=type;
      break;
    } catch { observer?.disconnect(); observer=null; }
  }
  function tick() {
    if (!live) return;
    const now = at();
    if (!win.document.hidden && !sawHidden) {
      const delay = Math.max(0,now-scheduled);
      result.queueSamples++;
      if (result.maxTimerDelayMs == null || delay > result.maxTimerDelayMs) {
        result.maxTimerDelayMs = delay;
        result.timerDueAtMs = scheduled;
        result.timerRanAtMs = now;
      }
    }
    sawHidden = false;
    if (now < 2000) { scheduled=now+50; timer=win.setTimeout(tick,50); }
  }
  scheduled = at()+50;
  timer = win.setTimeout(tick,50);
  const surface = managedTT ? startSurfaceProbe(win,chat,result,at) : null;
  return {
    visibility(){ sawHidden=true; },
    frame(from,to){
      if (to-from>=80 && from>=zero)
        largest(result.gaps,{fromMs:round(from-zero),toMs:round(to-zero),ms:round(to-from)},"ms",8);
    },
    batch(list, tail, created){
      if (!list.length) return;
      const t=at();
      surface?.batch(list,t);
      if (t > 2000) return;
      if (list.some(m=>m.removedNodes?.length)) inspectRows(t);
      const row={atMs:t,changes:list.length,tail,addedFrames:created};
      const prev=result.mutations.at(-1);
      if (prev && t-prev.atMs<8) {
        prev.changes+=list.length;
        prev.tail ||= tail;
        prev.addedFrames+=created;
      } else if (result.mutations.length<36) result.mutations.push(row);
      else result.mutationsLimited=true;
    },
    stop(){
      surface?.stop(part);
      win.clearTimeout(timer);
      if (observer) {
        try { receive(observer.takeRecords()); } catch {}
        observer.disconnect();
      }
      live=false;
      inspectRows(at());
      earlier.clear();
      for (const gap of result.gaps) {
        const hits=[];
        for (const [event,rows] of Object.entries(part.listeners || {})) {
          for (const row of rows) {
            const end=row.atMs+row.syncMs;
            if (row.syncMs>0 && row.atMs<gap.toMs && end>gap.fromMs)
              hits.push({event,index:row.index,stage:"sync",ms:row.syncMs});
            if (row.afterReturnMs>0 && end<gap.toMs && end+row.afterReturnMs>gap.fromMs)
              hits.push({event,index:row.index,stage:"afterReturn",ms:row.afterReturnMs});
          }
        }
        gap.listenerWindows=hits.slice(0,12);
      }
    },
  };
}

export function tailReport(h) {
  const tail=h?.parts?.tail, d=tail?.diagnostic;
  if (!d) return "";
  if (h.background) return "收尾测试曾切后台，帧与计时器间隔不宜比较。";
  const gap=d.gaps[0], first=tail.iframeTimeline?.find(r=>r.createdAtMs!=null)?.createdAtMs;
  const lines=[
    "收尾排查 · " + (d.queueSamples ? "前 2 秒定时器最大延迟 " + d.maxTimerDelayMs + " ms" : "定时器样本不足") +
      " · " + (d.observer==="unavailable" ? "未提供浏览器长任务数据" : d.observer + " 记录 " + d.tasks.length + " 条"),
    "历史楼层样本 " + d.initialEarlierRows + " · 移出 " + d.earlierRowsRemoved +
      " · 正文节点替换 " + d.earlierTextsReplaced +
      (d.firstEarlierChangeAtMs!=null ? " · 首次观察 +" + d.firstEarlierChangeAtMs + " ms" : ""),
  ];
  lines.push(...surfaceReport(d.surface));
  if (gap && first!=null && first>=gap.toMs)
    lines.push("最长收尾停顿结束后才观测到首个新 iframe 创建。");
  else if (gap && first!=null && first>=gap.fromMs)
    lines.push("观察到 iframe 创建和最长收尾停顿重叠。");
  if (gap && d.maxTimerDelayMs>=80 && d.timerDueAtMs<gap.toMs && d.timerRanAtMs>gap.fromMs)
    lines.push("同一时段定时器也被推迟，优先检查主线程任务。");
  return lines.join("\n");
}
