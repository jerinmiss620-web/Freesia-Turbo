// Presentation only. Keep the host's nodes, text, swipe data and AI visibility intact.
const PREF = "foldHiddenFloors";
const FLAG = "data-ft-hidden-floor";
const BUTTON = "ft-hidden-toggle";
const rows = '.mes[mesid]';
const candidates = '.mes[is_system="true"][mesid],.mes[' + FLAG + ']';

export function hiddenHistory(ctx, id) {
  const m = ctx?.chat?.[id];
  if (!Number.isInteger(id) || id < 0 || !m || id >= ctx.chat.length - 1 ||
      id === ctx.streamingProcessor?.messageId || m.is_system !== true ||
      m.extra?.type || m.extra?.uses_system_ui || m.extra?.tool_invocations ||
      m.name === "SillyTavern System" || !m.name) return false;
  return m.is_user === true || m.name === ctx.name2 ||
    (ctx.groupId != null && Boolean(m.original_avatar || m.force_avatar));
}

export function createHiddenFloors({ win, context, settingsStore }) {
  const doc = win.document;
  let enabled = false, disposed = false, chat, observer, source, previousLast;
  let dedup = false;
  let opened = new WeakSet();
  const unbind = [];
  const ctx = () => { try { return context(); } catch { return null; } };
  const rowId = row => {
    const id = row.getAttribute("mesid");
    return /^\d+$/.test(id) ? Number(id) : -1;
  };
  function clear(row) {
    row.removeAttribute(FLAG);
    row.querySelector(":scope > .mes_block > ." + BUTTON)?.remove();
  }
  function paint(row, c) {
    const id = rowId(row), msg = c?.chat?.[id];
    if (!enabled || row.getAttribute("is_system") !== "true" || !hiddenHistory(c, id)) {
      if (msg && !msg.is_system) opened.delete(msg);
      if (row.hasAttribute(FLAG)) clear(row);
      return;
    }
    const text = row.querySelector(":scope > .mes_block > .mes_text");
    if (!text) { if (row.hasAttribute(FLAG)) clear(row); return; }
    let btn = row.querySelector(":scope > .mes_block > ." + BUTTON);
    if (row.querySelector(".edit_textarea,.reasoning_edit_textarea")) opened.add(msg);
    if (!btn) {
      btn = doc.createElement("button");
      btn.type = "button";
      btn.className = BUTTON;
      text.before(btn);
    }
    const show = opened.has(msg);
    const label = show ? "（收起此楼）" : "（已折叠，点击查看）";
    if (btn.textContent !== label) btn.textContent = label;
    if (!dedup || btn.getAttribute("aria-expanded") !== String(show)) btn.setAttribute("aria-expanded", String(show));
    const mode = show ? "open" : "folded";
    if (!dedup || row.getAttribute(FLAG) !== mode) row.setAttribute(FLAG, mode);
  }
  function scan() {
    if (!chat) return;
    const c = ctx();
    for (const row of chat.querySelectorAll(candidates)) paint(row, c);
    previousLast = c?.chat?.length - 1;
  }
  function click(event) {
    const btn = event.target.closest?.("." + BUTTON);
    const edit = !btn && event.target.closest?.(".mes_edit,.mes_edit_add_reasoning");
    const row = (btn || edit)?.closest?.(rows);
    if (!row?.hasAttribute(FLAG)) return;
    const c = ctx(), id = rowId(row), msg = c?.chat?.[id];
    if (!hiddenHistory(c, id)) { clear(row); return; }
    if (btn) {
      event.preventDefault();
      event.stopPropagation();
      if (row.querySelector(".edit_textarea,.reasoning_edit_textarea")) return;
    }
    if (btn && opened.has(msg)) opened.delete(msg);
    else opened.add(msg);
    paint(row, c);
  }
  function changed(records) {
    if (!chat || !enabled) return;
    const dirty = new Set();
    let listChanged = false;
    for (const m of records) {
      if (m.type === "attributes") {
        if (m.target.matches(rows)) dirty.add(m.target);
        continue;
      }
      // Do not scan the transcript for streaming text and iframe mutations.
      if (m.target === chat || m.target.matches?.(".mes_list,.mes-list") ||
          m.addedNodes[0]?.matches?.(rows) || m.removedNodes[0]?.matches?.(rows)) {
        listChanged = true;
        for (const node of m.removedNodes) {
          if (node.nodeType !== 1 || chat.contains(node)) continue;
          if (node.hasAttribute(FLAG)) clear(node);
          else if (!node.matches(rows)) for (const row of node.querySelectorAll('.mes[' + FLAG + ']')) clear(row);
        }
        for (const node of m.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.matches(candidates)) dirty.add(node);
          else if (!node.matches(rows)) for (const row of node.querySelectorAll(candidates)) dirty.add(row);
        }
      } else if (m.target.matches?.(".mes,.mes_block")) {
        const row = m.target.closest(rows);
        if (row?.matches(candidates)) dirty.add(row);
      }
    }
    if (!listChanged && !dirty.size) return;
    const c = ctx(), last = c?.chat?.length - 1;
    if (last !== previousLast) {
      for (const id of [previousLast, last]) {
        if (!Number.isInteger(id) || id < 0) continue;
        const row = chat.querySelector('.mes[mesid="' + id + '"]');
        if (row) dirty.add(row);
      }
      previousLast = last;
    }
    for (const row of dirty) if (chat.contains(row)) paint(row, c);
  }
  function detach() {
    observer?.disconnect();
    observer = null;
    chat?.removeEventListener("click", click, true);
    if (chat) chat.removeAttribute("data-ft-fold-active");
    if (chat) for (const row of chat.querySelectorAll('.mes[' + FLAG + ']')) clear(row);
    chat = null;
  }
  function sync() {
    if (!enabled || disposed) return;
    const next = doc.getElementById("chat");
    if (chat !== next) {
      detach();
      chat = next;
      if (chat) {
        chat.setAttribute("data-ft-fold-active", "");
        observer = new win.MutationObserver(changed);
        observer.observe(chat, { subtree: true, childList: true, attributes: true, attributeFilter: ["is_system","mesid"] });
        chat.addEventListener("click", click, true);
      }
    }
    scan();
  }
  function stop() {
    while (unbind.length) unbind.pop()();
    source = null;
    detach();
    opened = new WeakSet();
  }
  function boot() {
    if (disposed) return;
    enabled = settingsStore.get(PREF, false) === true;
    if (!enabled) { stop(); return; }
    const c = ctx();
    if (source !== c?.eventSource) {
      stop();
      source = c?.eventSource;
      if (source?.on) {
        const bus = source, events = c.eventTypes || c.event_types || {};
        const event = events.CHAT_CHANGED || "chat_id_changed";
        const reset = () => { opened = new WeakSet(); sync(); };
        const off = bus.on(event, reset);
        unbind.push(() => {
          if (typeof off === "function") off();
          else if (bus.removeListener) bus.removeListener(event, reset);
          else bus.off?.(event, reset);
        });
      }
    }
    sync();
  }
  // Preserve the viewport on an explicit bulk toggle, without forcing a layout per row.
  function setEnabled(value) {
    if (disposed) return;
    const el = doc.getElementById("chat");
    const box = el?.getBoundingClientRect?.();
    const anchor = box && doc.elementFromPoint?.(box.left + box.width / 2, box.top + 4)?.closest?.(rows);
    const top = anchor?.getBoundingClientRect().top;
    const bottom = el && el.scrollHeight - el.scrollTop - el.clientHeight < 3;
    settingsStore.set(PREF, value === true);
    boot();
    if (bottom) el.scrollTop = el.scrollHeight;
    else if (anchor && el.contains(anchor)) el.scrollTop += anchor.getBoundingClientRect().top - top;
  }
  function snapshot() {
    const host = doc.getElementById("chat");
    return { enabled, mounted: host?.querySelectorAll(rows).length ?? 0,
      folded: host?.querySelectorAll('.mes[' + FLAG + '="folded"]').length ?? 0,
      opened: host?.querySelectorAll('.mes[' + FLAG + '="open"]').length ?? 0 };
  }
  return { boot, setDedup(value) { dedup = value; }, setEnabled, snapshot, enabled: () => enabled,
    destroy() { disposed = true; enabled = false; stop(); } };
}
