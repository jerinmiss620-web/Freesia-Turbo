// Temporary probes only during a user-started TT generation. Do not modify a
// shared prototype or replace registrations. A later wrapper always wins.
function intercept(target, key, build, status) {
  try {
    const own = Object.getOwnPropertyDescriptor(target, key);
    if (own && !own.writable) return;
    const original = target[key];
    if (typeof original !== "function") return;
    let live = true;
    const hook = build(original);
    const value = function (...args) {
      return Reflect.apply(live ? hook : original, this, args);
    };
    Object.defineProperty(target, key, { ...(own || { configurable: true, writable: true }), value });
    return () => {
      if (!live) return;
      live = false;
      try {
        if (Object.getOwnPropertyDescriptor(target, key)?.value !== value) status.displaced = true;
        else if (own) Object.defineProperty(target, key, own);
        else delete target[key];
      } catch { status.displaced = true; }
    };
  } catch { /* unsupported host, retain group measurements */ }
}

const ids = new WeakMap();
let nextId = 0;
const round = n => Math.round(n * 100) / 100;

// The normal registration parser handles HTTP(S). For TT WebKit custom
// schemes, match the exact local scheme and host, never a shared null origin.
// Only keep a broad hint. No URL, stack or arbitrary extension label is saved.
export function localRegistrationHint(stack, location) {
  if (!location?.host || !location.protocol || /^https?:$/.test(location.protocol)) return "";
  const prefix = location.protocol + "//" + location.host + "/";
  for (const line of String(stack || "").split("\n")) {
    const start = line.indexOf(prefix);
    if (start < 0 || (start && !/[@(\s]/.test(line[start - 1]))) continue;
    const path = line.slice(start + prefix.length).split(/[?#:]/, 1)[0];
    if (/^scripts\/extensions\/third-party\/Freesia-Turbo\//i.test(path) ||
        /^(lib\/eventemitter|.*\/turbo-suite)\.js$/i.test(path)) continue;
    if (/^scripts\/extensions\/third-party\/(js-slash-runner|tavern[_-]?helper)\//i.test(path)) return "helper";
    if (path.startsWith("scripts/extensions/third-party/")) return "extension";
    if (path.startsWith("scripts/extensions/")) return "builtin";
    if (path === "script.js" || path.startsWith("scripts/")) return "host";
    return "";
  }
  return "";
}

function identify(fn, lookup) {
  if (!ids.has(fn)) ids.set(fn, ++nextId);
  let source = "";
  try { source = lookup?.(fn) || ""; } catch {}
  // Export a coarse registration hint only, never extension paths or function text.
  const origin = ["helper", "extension", "builtin", "host"].includes(source) ? source :
    /^third-party\/(js-slash-runner|tavern[_-]?helper)\//i.test(source) ? "helper" :
    /^third-party\//.test(source) ? "extension" : /^extensions\//.test(source) ? "builtin" :
    /^(scripts\/|script\.js:)/.test(source) ? "host" : "unknown";
  return { id: ids.get(fn), origin };
}

export function mobileTimeline(doc, part, time, lookup, owners, chat, chars) {
  const coverage = { creators: [], events: {}, displaced: false };
  let active = true, running = null;
  const undo = [], created = new WeakMap(), observed = new WeakMap(), pending = [];
  // Only keep detached timing records, never a strong reference to a frame.
  const visible = new Set();
  let dirty = true, phaseName = "wait", nextPoint = 6000;
  function census(now) {
    if (!chat || !dirty || !active) return;
    dirty = false;
    const p = part();
    const nodes = chat.getElementsByTagName("iframe");
    const n = nodes.length;
    p.iframePeakObserved = Math.max(p.iframePeakObserved || 0, n);
    p.iframeLastObserved = n;
    if (!visible.size) return;
    // A truncated membership check cannot establish that a node disappeared.
    if (n > 64) { p.iframeCensusLimited = true; return; }
    const present = new Set();
    for (let i = 0; i < n; i++) {
      const entry = observed.get(nodes[i]);
      if (entry) present.add(entry);
    }
    for (const entry of visible) if (!present.has(entry)) {
      entry.row.absentAtMs = round(now - entry.base);
      visible.delete(entry);
    }
  }
  function progress(p) {
    const point = { chunks: p.tokens, batches: p.tailBatches };
    try {
      const length = chars?.();
      if (Number.isSafeInteger(length) && length >= 0) point.messageChars = length;
    } catch { /* a transition may briefly leave the last message unavailable */ }
    return point;
  }
  // Use an absolute clock internally so a frame created just before the tail
  // can have a negative creation offset in that tail's timeline.
  for (const name of ["createElement", "createElementNS"]) {
    const index = name === "createElement" ? 0 : 1;
    const restore = intercept(doc, name, original => function (...args) {
      const tag = args[index];
      if (this !== doc || typeof tag !== "string" || tag.length !== 6 || tag.toLowerCase() !== "iframe")
        return Reflect.apply(original, this, args);
      const start = time();
      const node = Reflect.apply(original, this, args);
      if (active && node && typeof node === "object")
        created.set(node, { start, duration: time() - start, running });
      return node;
    }, coverage);
    if (restore) { undo.push(restore); coverage.creators.push(name); }
  }
  let base = time(), frameCount = 0, frameTime;
  function add(node) {
    const p = part();
    if (!active || !p || observed.has(node)) return;
    const list = p.iframeTimeline ??= [];
    if (list.length >= 12) { p.iframeTimelineLimited = true; return; }
    const birth = created.get(node);
    const row = { createdAtMs: birth ? round(birth.start - base) : null, observedAtMs: round(time() - base) };
    if (phaseName === "stream") row.progress = progress(p);
    try {
      const mes = node.closest?.(".mes");
      if (mes) row.position = mes.classList.contains("last_mes") ? "last" : "earlier";
      if (node.id?.startsWith("TH-message--")) row.kind = "helperMessage";
      else if (node.id?.startsWith("TH-script--")) row.kind = "helperScript";
    } catch {}
    if (birth) {
      row.createSyncMs = round(birth.duration);
      if (birth.running) row.createdIn = birth.running;
    }
    list.push(row);
    const entry = { row, base };
    observed.set(node, entry);
    visible.add(entry);
    dirty = true;
    pending.push(entry);
  }
  function load(node) {
    const entry = observed.get(node);
    if (active && entry && entry.row.loadAtMs == null) entry.row.loadAtMs = round(time() - entry.base);
  }
  function frame(now) {
    frameCount++;
    frameTime = now;
    if (dirty) census(now);
    const at = now - base;
    if (phaseName === "stream" && at >= nextPoint && nextPoint <= 10000) {
      const p = part();
      (p.streamWindow ??= []).push({ atMs: round(at), ...progress(p), frames: p.frames,
        scrolls: p.scrolls, added: p.iframeRebuilds, live: p.iframeLastObserved });
      // Never backfill frames missed during a stall.
      nextPoint = (Math.floor(at / 500) + 1) * 500;
    }
    for (const entry of pending) entry.row.nextFrameAtMs = round(now - entry.base);
    pending.length = 0;
  }

  // TT 2.5.1 dispatches a zero-argument slice of the bucket, awaiting each
  // callback in order. Use its existing continuation to measure the gap to
  // the next listener, without touching thenables or adding any awaits.
  function instrument(copy, group) {
    const { first, last, name } = group;
    if (!Array.isArray(copy) || copy[0] !== first || copy.at(-1) !== last) return copy;
    const output = [...copy];
    let previous, returned, returnedFrame;
    const close = at => {
      if (!previous) return;
      previous.afterReturnMs = round(at - returned);
      previous.afterReturnFrames = frameCount - returnedFrame;
      if (previous.afterReturnFrames) previous.lastFrameAtMs = round(frameTime - base);
    };
    const rows = [];
    for (let i = 1; i < copy.length; i++) {
      const fn = copy[i];
      if (typeof fn !== "function") return copy;
      const end = i === copy.length - 1;
      const label = end ? null : identify(fn, lookup);
      output[i] = function (...args) {
        if (!active) return Reflect.apply(fn, this, args);
        const at = time();
        close(at);
        if (end) return Reflect.apply(fn, this, args);
        const row = { index: i, ...label, atMs: round(at - base) };
        owners?.tag(fn, row);
        const outer = running;
        running = { event: name, index: i };
        const start = time();
        try { return Reflect.apply(fn, this, args); }
        catch (error) { row.threw = true; throw error; }
        finally {
          running = outer;
          returned = time();
          returnedFrame = frameCount;
          if (active) {
            row.syncMs = round(returned - start);
            previous = row;
            rows.push(row);
          }
        }
      };
    }
    // The first marker is already executing. Only modify the private dispatch
    // copy TT is iterating, never the registered callbacks or inspection copies.
    for (let i = 1; i < output.length; i++) copy[i] = output[i];
    (part().listeners ??= {})[name] = rows;
    coverage.events[name] = "sampled";
  }

  const captures = new Map();
  function enter(name) {
    const take = captures.get(name);
    if (!take) return;
    captures.delete(name);
    coverage.events[name] = "groupOnly";
    try { take(); } catch { /* leave group measurements available */ }
  }
  function tail(es, groups) {
    // TT binds emit during ChatSurface construction, before extensions load.
    // Observe the two instance buckets, without reassigning emit. An unrelated
    // slice remains intact unless the first marker runs synchronously in TT.
    for (const group of groups) {
      const { key, name, first, last } = group;
      coverage.events[name] = "unavailable";
      try {
        const bucket = es.events?.[key];
        if (!Array.isArray(bucket) || Object.hasOwn(bucket, "slice") || bucket.length > 130) continue;
        let candidate;
        const reset = intercept(bucket, "slice", slice => function (...args) {
          const copy = Reflect.apply(slice, this, args);
          if (this === bucket && !args.length && copy !== bucket && Array.isArray(copy) &&
              copy.length <= 130 && copy[0] === first && copy.at(-1) === last) {
            candidate = copy;
            queueMicrotask(() => { if (candidate === copy) candidate = null; });
          }
          return copy;
        }, coverage);
        if (!reset) continue;
        undo.push(reset);
        coverage.events[name] = "unseen";
        captures.set(name, () => {
          reset();
          if (candidate && !Object.isFrozen(candidate)) instrument(candidate, group);
          candidate = null;
        });
      } catch { /* no bucket access, keep the existing first/last timers */ }
    }
  }
  return { coverage, add, load, frame, tail, enter,
    dirty() { dirty = true; },
    flush() { census(time()); },
    phase(start, name) { base = start; phaseName = name; dirty = true; },
    stop() {
      if (active) census(time());
      active = false;
      while (undo.length) undo.pop()();
      pending.length = 0;
      captures.clear();
      visible.clear();
      owners = chat = chars = null;
      part = lookup = null;
    } };
}
