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
function identify(fn, lookup) {
  if (!ids.has(fn)) ids.set(fn, ++nextId);
  let source = "";
  try { source = lookup?.(fn) || ""; } catch {}
  // Export a coarse registration hint only, never extension paths or function text.
  const origin = /^third-party\/(js-slash-runner|tavern[_-]?helper)\//i.test(source) ? "helper" :
    /^third-party\//.test(source) ? "extension" : /^extensions\//.test(source) ? "builtin" :
    /^(scripts\/|script\.js:)/.test(source) ? "host" : "unknown";
  return { id: ids.get(fn), origin };
}

export function mobileTimeline(doc, part, time, lookup) {
  const coverage = { creators: [], events: {}, displaced: false };
  let active = true, running = null;
  const undo = [], created = new WeakMap(), observed = new WeakMap(), pending = [];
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
  let base = time();
  function add(node) {
    const p = part();
    if (!active || !p || observed.has(node)) return;
    const list = p.iframeTimeline ??= [];
    if (list.length >= 12) { p.iframeTimelineLimited = true; return; }
    const birth = created.get(node);
    const row = { createdAtMs: birth ? round(birth.start - base) : null, observedAtMs: round(time() - base) };
    if (birth) {
      row.createSyncMs = round(birth.duration);
      if (birth.running) row.createdIn = birth.running;
    }
    list.push(row);
    const entry = { row, base };
    observed.set(node, entry);
    pending.push(entry);
  }
  function load(node) {
    const entry = observed.get(node);
    if (active && entry && entry.row.loadAtMs == null) entry.row.loadAtMs = round(time() - entry.base);
  }
  function frame(now) {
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
    let previous, returned;
    const close = at => {
      if (previous) previous.afterReturnMs = round(at - returned);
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
        const outer = running;
        running = { event: name, index: i };
        const start = time();
        try { return Reflect.apply(fn, this, args); }
        catch (error) { row.threw = true; throw error; }
        finally {
          running = outer;
          returned = time();
          if (active) {
            row.syncMs = round(returned - start);
            previous = row;
            rows.push(row);
          }
        }
      };
    }
    const p = part();
    (p.listeners ??= {})[name] = rows;
    coverage.events[name] = "sampled";
    return output;
  }
  function tail(es, groups) {
    const targets = new Map(groups.map(group => [group.key, group]));
    for (const group of groups) coverage.events[group.name] = "unavailable";
    if (!groups.length || !es?.events) return;
    // Only during the tail and the first emit per target. Restore slice
    // before TT invokes even the first listener. Never patch Array.prototype.
    const restore = intercept(es, "emit", emit => function (...args) {
      const group = this === es && targets.get(args[0]);
      if (!group) return Reflect.apply(emit, this, args);
      targets.delete(args[0]);
      coverage.events[group.name] = "groupOnly";
      let reset;
      try {
        const bucket = es.events[args[0]];
        if (Array.isArray(bucket) && !Object.hasOwn(bucket, "slice") && bucket.length <= 130) {
          reset = intercept(bucket, "slice", slice => function (...params) {
            const copy = Reflect.apply(slice, this, params);
            if (this !== bucket || params.length || copy === bucket) return copy;
            reset?.();
            try { return instrument(copy, group); } catch { return copy; }
          }, coverage);
        }
      } catch { /* keep original dispatch */ }
      try { return Reflect.apply(emit, this, args); }
      finally { reset?.(); }
    }, coverage);
    if (restore) {
      undo.push(restore);
      for (const group of groups) coverage.events[group.name] = "unseen";
    }
  }
  return { coverage, add, load, frame, tail, phase(start) { base = start; },
    stop() {
      active = false;
      while (undo.length) undo.pop()();
      pending.length = 0;
      part = lookup = null;
    } };
}
