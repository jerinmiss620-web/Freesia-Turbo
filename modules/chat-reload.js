// Page-local correlation only. Never serialize identity, DOM, event payloads or message objects.
const WINDOW_MS = 15000;
const PAIR_MS = 3000;
const KEEP = 5;

// Async stacks are optional. Only keep known host function names, never URLs or arguments.
function hostFrames() {
  try {
    const stack = new Error().stack || "";
    return [...new Set(stack.match(/\b(?:reloadCurrentChatUnsafe|reloadCurrentChat|getChatResult|getChat|getGroupChat|sendMessageAsUser|generateFromChatInput)\b/g) || [])];
  } catch { return []; }
}

function snapshot(ctx) {
  const id = ctx?.getCurrentChatId?.() ?? ctx?.chatId;
  if (id == null || id === "" || !Array.isArray(ctx.chat)) return null;
  const key = JSON.stringify([ctx.groupId != null ? ["group", ctx.groupId] : ["character", ctx.characterId], String(id)]);
  const count = ctx.chat.length;
  const anchors = new WeakSet();
  for (const row of [ctx.chat[0], ctx.chat[1]]) {
    if (row && typeof row === "object") anchors.add(row);
  }
  return { key, id:String(id), count, anchors };
}

// Look only at a few direct children. Reordering or rotating the virtual window
// is not enough: the same floor numbers must reappear as different nodes.
function sample(chat) {
  const rows = new Map();
  let el = chat?.lastElementChild;
  for (let i = 0; el && i < 12 && rows.size < 6; i++, el = el.previousElementSibling) {
    if (!el.classList?.contains("mes")) continue;
    const id = el.getAttribute("mesid");
    if (/^\d+$/.test(id)) rows.set(id, el);
  }
  return rows;
}

function phase(t) {
  if (t.GENERATION_ENDED != null) return "生成收尾";
  if (t.STREAM_TOKEN_RECEIVED != null) return "已收到流式分块";
  if (t.GENERATION_STARTED != null) return "生成已开始，未见首块";
  if (t.MESSAGE_SENT != null) return "已发出消息，未见生成开始";
  if (t.send != null) return "点击发送，未见生成开始";
  return "未关联发送";
}

export function reloadSummary(r) {
  const label = r.signals.CHAT_LOADED != null ? "同一聊天重新加载" :
    r.signals.CHAT_CHANGED != null ? "同一聊天再次触发变更" : "同楼层节点批量替换";
  const offset = r.signals.send != null ? " · 点击后 " + r.ms + " ms" : "";
  return new Date(r.at).toLocaleString() + " · " + label + offset + " · " + r.phase;
}

export function reloadReport(records) {
  return ["# 加速侠 · 聊天重载线索（同一页面内）",
    "每条的时间以首个观测事件为零点，单位 ms。未观测到事件不代表它没有发生。",
    "同 ID 也可能是手动或脚本刷新。节点替换可来自虚拟化，不能单独证明聊天重载或应用闪退。",
    ...records.map(r => reloadSummary(r) + "\n" + JSON.stringify(r))].join("\n\n");
}

export function createChatReloadTrace({win, context, version, load, save, changed, pulse = () => null, now = Date.now}) {
  let records = load();
  records = Array.isArray(records) ? records.filter(r => r?.signals && Number.isFinite(r.at)).slice(0, KEEP) : [];
  let run, baseline, pair, observer, timer, failed = false;
  const safe = fn => (...args) => { try { fn(...args); } catch { reset(); } };
  function disconnect() {
    observer?.disconnect();
    observer = null;
    if (timer != null) win.clearTimeout(timer);
    timer = null;
  }
  function reset() {
    disconnect();
    run = baseline = pair = null;
  }
  function persist() {
    failed = !save(records);
    changed();
  }
  function start(s, event, time) {
    reset();
    baseline = s;
    run = { start:s, time, signals:{[event]:0}, errors:0 };
    return run;
  }
  function note(r, event, time) {
    r.signals[event] ??= Math.max(0, time - r.time);
  }
  function record(r, s, event, time, ctx) {
    note(r, event, time);
    if (!r.report) {
      r.report = {
        version, at:time, ms:time-r.time, phase:phase(r.signals),
        host:win.__TAURITAVERN__ || win.__TAURITAVERN_HOST__ ? "TT" : "ST",
        visibility:win.document.visibilityState, floorsBefore:r.start.count,
        floorsAtEvent:s.count, errors:r.errors, sentPosition:r.position,
      };
      records.unshift(r.report);
      records.length = Math.min(KEEP, records.length);
    }
    if (event === "DOM_BATCH") r.report.dom = r.dom;
    else {
      const frames = hostFrames();
      if (frames.length) r.report.hostFrames = [...new Set([...(r.report.hostFrames || []), ...frames])];
      r.report.floorsAfterLoad = s.count;
      r.report.firstRowsReplaced = r.start.count >= 2 && s.count >= 2
        ? !r.start.anchors.has(ctx.chat[0]) && !r.start.anchors.has(ctx.chat[1]) : null;
    }
    const p = pulse();
    if (p && r.signals.GENERATION_STARTED != null && !r.report.generation) {
      r.report.generation = {chunks:p.tokenCount, maxFrameGapMs:p.maxFrameGapMs, iframeRebuilds:p.iframeRebuilds};
    }
    r.report.signals = {...r.signals};
    persist();
  }

  function watch(r) {
    const chat = win.document.getElementById("chat");
    const before = sample(chat);
    if (before.size >= 2 && win.MutationObserver) {
      observer = new win.MutationObserver(safe(() => {
        if (run !== r || now()-r.time > WINDOW_MS) return;
        const after = sample(chat);
        let replaced = 0;
        for (const [id, node] of before) {
          if (after.has(id) && after.get(id) !== node) replaced++;
        }
        if (replaced < Math.max(2, Math.ceil(before.size * 2/3))) return;
        const s = snapshot(context());
        if (s?.key !== r.start.key) return reset();
        observer.disconnect();
        observer = null;
        r.dom = {sampled:before.size, replaced};
        before.clear();
        record(r, s, "DOM_BATCH", now());
      }));
      observer.observe(chat, {childList:true});
    }
    timer = win.setTimeout(() => {
      if (run !== r) return;
      disconnect();
      if (r.signals.GENERATION_STARTED == null && r.signals.STREAM_TOKEN_RECEIVED == null) run = null;
    }, WINDOW_MS);
  }

  function send(e) {
    if (!e.target?.closest?.("#send_but")) return;
    const time = now();
    const s = snapshot(context());
    if (!s) return reset();
    watch(start(s, "send", time));
  }

  function signal(event, index) {
    const time = now();
    if (event === "STREAM_TOKEN_RECEIVED" && !run) {
      const s = snapshot(context());
      if (!s) return;
      start(s, event, time);
    }
    if (event === "GENERATION_STARTED" || event === "MESSAGE_SENT") {
      const s = snapshot(context());
      if (!s) return reset();
      if (!run || run.signals.GENERATION_ENDED != null || s.key !== run.start.key || (run.signals.GENERATION_STARTED == null && time-run.time > WINDOW_MS)
          || (event === "GENERATION_STARTED" && run.signals.GENERATION_STARTED != null)) {
        watch(start(s, event, time));
      }
      if (event === "MESSAGE_SENT" && Number.isInteger(index)) {
        run.position = index === s.count-1 ? "last" : "other";
      }
    }
    if (!run) return;
    if (event === "GENERATION_ENDED" && run.signals.GENERATION_STARTED == null && run.signals.STREAM_TOKEN_RECEIVED == null) return;
    note(run, event, time);
    if (event === "STREAM_TOKEN_RECEIVED" || event === "GENERATION_ENDED") disconnect();
  }

  function chatEvent(event, id) {
    const ctx = context(), s = snapshot(ctx), time = now();
    if (!s || (event === "CHAT_CHANGED" && id != null &&
        ["string","number"].includes(typeof id) && String(id) !== s.id)) return reset();
    const old = baseline;
    baseline = s;
    // TT normally emits CHAT_CHANGED and then CHAT_LOADED for one getChat().
    if (pair && pair.start.key === s.key && time - pair.pairedAt <= PAIR_MS &&
        pair.signals[event] == null) {
      record(pair, s, event, time, ctx);
      pair = null;
      return;
    }
    pair = null;
    let r = run;
    run = null;
    disconnect();
    if (!old || old.key !== s.key) return;
    if (r && r.signals.GENERATION_STARTED == null && r.signals.STREAM_TOKEN_RECEIVED == null && time-r.time > WINDOW_MS) r = null;
    // Outside a send, require replacement of both historical message objects.
    if (!r) {
      if (old.count < 2 || s.count < 2 || old.anchors.has(ctx.chat[0]) || old.anchors.has(ctx.chat[1])) return;
      r = {start:old,time,signals:{},errors:0};
    }
    r.pairedAt = time;
    pair = r;
    record(r, s, event, time, ctx);
  }

  return {
    send:safe(send), signal:safe(signal), chatEvent:safe(chatEvent), reset,
    error() { if (run) run.errors++; },
    finish() { disconnect(); run = null; },
    finishTail() {
      // A click can open the next trace before the previous 5 s timer fires.
      if (run?.signals.GENERATION_ENDED != null) { disconnect(); run = null; }
    },
    clear() { records = []; pair = null; if (run) run.report = null; persist(); },
    records:() => records, failed:() => failed,
  };
}
