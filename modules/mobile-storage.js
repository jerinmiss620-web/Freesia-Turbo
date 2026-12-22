// Optional, scoped to one test in the host realm. No enumeration, extra reads,
// serialization of application values or recording of keys in the report.
const safe = fn => { try { return fn(); } catch { return null; } };
const round = n => Math.round(n * 100) / 100;

function availability(desc) {
  if (!desc) return "missing";
  if (!Object.hasOwn(desc, "value")) return "accessor";
  if (!desc.writable) return "readonly";
  if (typeof desc.value !== "function") return "notCallable";
  return "ok";
}

// Inspect descriptors only. Never send a test write or install a hook while armed.
export function unavailableWrites(win) {
  return ["setItem", "put", "add"].filter(key => safe(() => availability(
    Object.getOwnPropertyDescriptor(win[key === "setItem" ? "Storage" : "IDBObjectStore"]?.prototype, key)
  )) !== "ok");
}

function counters() {
  return { reads: 0, writes: 0, readChars: 0, writeChars: 0, largestWriteChars: 0,
    errors: 0, quotaErrors: 0, syncMs: 0, maxSyncMs: 0 };
}

export function observeStorage(win, phase, ownPrefix, blackBoxKey) {
  const local = safe(() => win.localStorage), session = safe(() => win.sessionStorage);
  const patches = [];
  const coverage = { local: Boolean(local), session: Boolean(session), methods: [], chained: [],
    skipped: [], skipReasons: {}, displaced: false };
  const slots = new Map();
  let active = true, current = null, totals;
  const clock = () => win.performance.now();
  function record(area, read, key, value, elapsed, error) {
    const part = phase();
    if (!part) return;
    if (current !== part) {
      current = part;
      slots.clear();
      totals = { local: 0, session: 0, idb: 0 };
      part.io = { local: counters(), session: counters(), idb: counters(), traceReads: 0, truncated: false };
    }
    const io = part.io, count = io[area];
    totals[area] += elapsed;
    count.syncMs = round(totals[area]);
    count.maxSyncMs = Math.max(count.maxSyncMs, round(elapsed));
    if (error) {
      count.errors++;
      if (error.name === "QuotaExceededError") count.quotaErrors++;
      return;
    }
    if (read) {
      count.reads++;
      if (area !== "idb" && typeof value === "string") count.readChars += value.length;
      // TT eventemitter.js checks this flag once per event.
      if (area === "local" && key === "eventTracing") io.traceReads++;
      return;
    }
    count.writes++;
    // A separate, optional Turbo monitor writes a small pulse every 1.5 s.
    // Keep it in API totals, but never rank it as an application payload.
    const pulse = area === "local" && blackBoxKey && key === blackBoxKey;
    if (pulse) io.blackBoxWrites = (io.blackBoxWrites || 0) + 1;
    if (area === "idb" || typeof value !== "string") return;
    const size = value.length;
    count.writeChars += size;
    count.largestWriteChars = Math.max(count.largestWriteChars, size);
    if (pulse) {
      io.blackBoxChars = (io.blackBoxChars || 0) + size;
      return;
    }
    if (typeof key !== "string" || key.length > 128) { io.truncated = true; return; }
    const id = area + "/" + key;
    let row = slots.get(id);
    if (!row) {
      if (slots.size >= 48) { io.truncated = true; return; }
      row = { area, slot: slots.size + 1, writes: 0, chars: 0, firstChars: size, lastChars: size, increases: 0 };
      slots.set(id, row);
    }
    row.writes++;
    row.chars += size;
    if (size > row.lastChars) row.increases++;
    row.lastChars = size;
    if (!io.mostWritten || row.chars > io.mostWritten.chars) io.mostWritten = row;
    if (!io.mostFrequent || row.writes > io.mostFrequent.writes) io.mostFrequent = row;
  }
  function install(proto, name, idb, read) {
    const desc = safe(() => Object.getOwnPropertyDescriptor(proto, name));
    const orig = desc?.value;
    const status = availability(desc);
    if (status !== "ok") return status;
    const native = safe(() => Function.prototype.toString.call(orig).includes("[native code]"));
    // Observe a pre-existing write wrapper as one call. Do not bypass it,
    // bind a different receiver, touch IDB payloads or await its return.
    if (!native && read) return "wrappedRead";
    const wrapped = function (...args) {
      const area = idb ? "idb" : this === local ? "local" : this === session ? "session" : null;
      if (!active || !area || (!idb && typeof args[0] === "string" && args[0].startsWith(ownPrefix)))
        return Reflect.apply(orig, this, args);
      const t = clock();
      let result, error;
      try { result = Reflect.apply(orig, this, args); return result; }
      catch (e) { error = e; throw e; }
      finally {
        try { if (active) record(area, read, args[0], read ? result : args[1], clock() - t, error); }
        catch { /* diagnostics never alter return values or exceptions */ }
      }
    };
    Object.defineProperty(proto, name, { ...desc, value: wrapped });
    if (!native) coverage.chained.push(name);
    patches.push(() => {
      if (Object.getOwnPropertyDescriptor(proto, name)?.value === wrapped) Object.defineProperty(proto, name, desc);
      else coverage.displaced = true;
    });
    return "ok";
  }
  for (const [iface, methods] of [["Storage", ["getItem", "setItem"]], ["IDBObjectStore", ["get", "getAll", "openCursor", "put", "add"]]]) {
    for (const name of methods) {
      const status = safe(() => install(win[iface]?.prototype, name, iface === "IDBObjectStore", !["put","add","setItem"].includes(name)));
      if (status === "ok") coverage.methods.push(name);
      else {
        coverage.skipped.push(name);
        coverage.skipReasons[name] = status || "installFailed";
      }
    }
  }
  return { coverage, stop() {
    active = false;
    while (patches.length) if (!safe(() => { patches.pop()(); return true; })) coverage.displaced = true;
    slots.clear();
    current = phase = null;
  } };
}
