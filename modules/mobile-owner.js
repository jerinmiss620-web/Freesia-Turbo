// Optional, page-local attribution for freshly bound Tavern Helper 4.13.1
// scripts. Observe registration only. Never replace the registered listener,
// run it to identify it, inspect its source or retain the iframe/window.
const localLabels = new WeakMap();
export const localOwnerLabel = row => localLabels.get(row);

export function trackHelperOwners(win, bus) {
  const owners = new WeakMap(), labels = new Map(), undo = [];
  const status = { methods: 0, linked: 0, displaced: false };
  const api = win.TavernHelper?._bind;
  if (!api || !bus?.events) return null;
  let live = true;
  function observe(receiver, event) {
    if (event !== "message_received" && event !== "character_message_rendered") return;
    const el = receiver?.frameElement;
    if (!el || el.ownerDocument !== win.document || el.contentWindow !== receiver) return;
    const id = el.id;
    if (typeof id !== "string" || id.length > 512 || !id.startsWith("TH-script--")) return;
    const end = id.lastIndexOf("--");
    if (end <= 11 || end + 2 === id.length) return;
    const current = bus.events[event] ?? [];
    if (!Array.isArray(current) || current.length > 128) return;
    const before = new Set(current);
    return () => {
      const after = bus.events[event];
      if (!Array.isArray(after) || after.length > 129) return;
      const added = after.filter(fn => !before.has(fn));
      if (added.length !== 1 || typeof added[0] !== "function") return;
      if (!labels.has(id) && labels.size < 128) {
        labels.set(id, { slot: labels.size + 1, label: id.slice(11, end).replace(/[\u0000-\u001f\u007f]/g," ").slice(0,70) });
      }
      if (!labels.has(id)) return;
      owners.set(added[0], labels.get(id));
      status.linked++;
    };
  }
  // Capture only synchronous registration deltas. Already bound methods in
  // old frames retain their identity and cannot be attributed retroactively.
  for (const key of ["_eventOn", "_eventOnce", "_eventMakeFirst", "_eventMakeLast"]) {
    try {
      const desc = Object.getOwnPropertyDescriptor(api, key);
      if (!desc?.writable || typeof desc.value !== "function") continue;
      const wrapped = function (...args) {
        let done;
        if (live) try { done = observe(this, args[0]); } catch {}
        const result = Reflect.apply(desc.value, this, args);
        if (live && done) try { done(); } catch {}
        return result;
      };
      Object.defineProperty(api, key, { ...desc, value: wrapped });
      undo.push(() => {
        if (Object.getOwnPropertyDescriptor(api, key)?.value === wrapped) Object.defineProperty(api, key, desc);
        else status.displaced = true;
      });
      status.methods++;
    } catch { /* unsupported binding */ }
  }
  if (!undo.length) return null;
  return {
    status,
    tag(fn, row) {
      const owner = owners.get(fn);
      if (!live || !owner) return;
      row.origin = "helper";
      row.scriptSlot = owner.slot;
      localLabels.set(row, owner.label);
    },
    stop() {
      live = false;
      while (undo.length) try { undo.pop()(); } catch { status.displaced = true; }
      labels.clear();
      win = bus = null;
    }
  };
}
