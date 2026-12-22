// TT 2.5.1 script.js redisplayChat() reports successful bounded renders.
// There is no public callback for this. Never patch the ChatSurface protocol,
// its participants, or the host's ESM bindings. Do not retain log strings.
const completion = /^Rendered bounded projection \((\d{1,8})\/(\d{1,8})\) in (\d{1,5}\.\d{3}) seconds\.$/;

function watchCompletions(win, out, at) {
  try {
    const target = win.console;
    const own = Object.getOwnPropertyDescriptor(target, "info");
    if (own && !own.writable) return;
    const original = target.info;
    if (typeof original !== "function") return;
    let record = line => {
      if (typeof line !== "string" || line.length > 100) return;
      const match = completion.exec(line);
      if (!match || +match[1] > +match[2]) return;
      const toMs = at(), ms = Math.round(+match[3] * 1000);
      out.completed++;
      if (out.renders.length < 16)
        out.renders.push({fromMs:toMs-ms,toMs,ms,mounted:+match[1],total:+match[2]});
      else out.limited = true;
    };
    function info(...args) {
      try { if (args.length === 1) record?.(args[0]); } catch {}
      return Reflect.apply(original, this, args);
    }
    Object.defineProperty(target, "info", {...(own || {writable:true,configurable:true}),value:info});
    out.signal = "listening";
    return () => {
      record = null;
      try {
        if (Object.getOwnPropertyDescriptor(target,"info")?.value !== info) {
          out.signal = "displaced";
          return;
        }
        if (own) Object.defineProperty(target,"info",own);
        else delete target.info;
        out.signal = "restored";
      } catch { out.signal = "restoreFailed"; }
    };
  } catch { /* Locked console: the DOM comparison still works. */ }
}

// Only compare direct message children at observer checkpoints. A reorder,
// a changed set of visible floors and a replacement are different operations.
// IDs stay in this closure. Tokens do not keep detached nodes alive.
export function startSurfaceProbe(win, chat, diagnostic, at) {
  const out = diagnostic.surface = {
    signal:"unavailable", completed:0, renders:[], batches:[],
    replacements:0, repeated:0, lastReplacements:0, fullBatches:0,
  };
  const identities = new WeakMap(), seen = new Map();
  let previous = null, next = 0;
  function sample(t) {
    const children = chat.children;
    if (!children || children.length > 96) { out.domLimited = true; previous = null; seen.clear(); return; }
    const current = new Map();
    for (const node of children) {
      if (!node.classList?.contains("mes")) continue;
      const key = node.getAttribute("mesid");
      if (!/^\d{1,10}$/.test(key) || current.has(key)) {
        out.domLimited = true;
        previous = null;
        seen.clear();
        return;
      }
      if (!identities.has(node)) identities.set(node, ++next);
      current.set(key,{token:identities.get(node),last:node.classList.contains("last_mes")});
    }
    if (!previous) out.initialMounted ??= current.size;
    const batch = {atMs:t,before:previous?.size ?? 0,after:current.size,
      exited:0,entered:0,replaced:0,again:0,last:0};
    for (const [key,row] of current) {
      const old = seen.get(key);
      if (!previous?.has(key)) batch.entered++;
      if (old && old.token !== row.token) {
        batch.replaced++;
        if (old.replaced) batch.again++;
        if (row.last) batch.last++;
        row.replaced = true;
      } else row.replaced = !!old?.replaced;
      seen.set(key,row);
    }
    if (previous) {
      for (const key of previous.keys()) if (!current.has(key)) batch.exited++;
      if (batch.replaced || batch.exited || batch.entered) {
        out.replacements += batch.replaced;
        out.repeated += batch.again;
        out.lastReplacements += batch.last;
        if (!batch.exited && !batch.entered && batch.replaced && batch.replaced === previous.size) out.fullBatches++;
        if (out.batches.length < 24) out.batches.push(batch);
        else out.limited = true;
      }
    }
    if (seen.size > 128) {
      out.domLimited = true;
      seen.clear();
      for (const [key,row] of current) seen.set(key,row);
    }
    previous = current;
  }
  function inspect(t) {
    try { sample(t); } catch { out.domLimited = true; previous = null; seen.clear(); }
  }
  inspect(0);
  const restore = watchCompletions(win,out,at);
  return {
    batch(list,t) {
      if (list.some(m=>m.target === chat && m.type === "childList")) inspect(t);
    },
    stop(part) {
      restore?.();
      inspect(at());
      seen.clear();
      previous = null;
      const gap = diagnostic.gaps[0];
      for (const r of out.renders) {
        if (gap) r.gapOverlapMs = Math.max(0, Math.min(r.toMs,gap.toMs)-Math.max(r.fromMs,gap.fromMs));
        // Only a timing correlation. Async continuations may include unrelated tasks.
        r.listenerWindows = [];
        for (const [event,rows] of Object.entries(part.listeners || {})) {
          for (const row of rows) {
            const end = row.atMs + row.syncMs + (row.afterReturnMs || 0);
            const overlapMs = Math.min(end,r.toMs) - Math.max(row.atMs,r.fromMs);
            if (overlapMs > 0 && r.listenerWindows.length < 8)
              r.listenerWindows.push({event,index:row.index,origin:row.origin,overlapMs});
          }
        }
        r.events = (part.events || []).filter(e=>e.listenersMs != null &&
          e.atMs < r.toMs && e.atMs+e.listenersMs > r.fromMs).map(e=>e.name);
      }
      const last = (part.iframeTimeline || []).filter(r=>r.position==="last" && r.kind==="helperMessage");
      out.lastHelperAdded = last.length;
      out.lastHelperGone = last.filter(r=>r.absentAtMs != null).length;
      if (part.iframeTimelineLimited || part.iframeCensusLimited) out.framesLimited = true;
    },
  };
}

export function surfaceReport(s) {
  if (!s) return [];
  if (s.lastHelperAdded == null) return ["ChatSurface · 收尾未完成，数据可能不全"];
  const status = s.completed ? "收到 " + s.completed + " 条 TT 刷新完成记录" :
    "未捕获 TT 刷新完成记录，无法判断次数";
  const lines = ["ChatSurface · " + status + (s.signal==="restored" ? "" : " · 日志观察受限"),
    "同楼换节点 " + s.replacements + " 次（含再次替换 " + s.repeated + " 次） · 整窗替换 " +
      s.fullBatches + " 批" + (s.domLimited || s.limited ? " · 采样受限" : ""),
    "末楼助手 iframe 新增 " + s.lastHelperAdded + " 个 · 随后离开 " + s.lastHelperGone + " 个" +
      (s.framesLimited ? " · 采样受限" : "")];
  if (s.renders.length) {
    const gaps = s.renders.map(r=>r.gapOverlapMs);
    lines.push("刷新耗时 " + s.renders.map(r=>r.ms).join(" / ") + " ms" +
      (gaps[0]!=null ? " · 与最长停顿分别重叠 " + gaps.join(" / ") + " ms" : "") +
      "。时序重叠不能确定来源。");
  }
  return lines;
}
