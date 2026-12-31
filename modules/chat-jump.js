// Freesia Turbo · Chat navigation. Never reparse a command or edit its arguments.
// ST's aliases share the same command object. Delegate the final highlight and
// return value to the original handler once the requested message is mounted.
export function createChatJump({win, context, loadHost, external, virtual, prepare, paging}) {
  let bound, generation = 0;
  const key = c => c?.getCurrentChatId?.() ?? c?.chatId;
  function unbind() {
    generation++;
    if (bound && bound.command.callback === bound.wrapper) {
      try { bound.command.callback = bound.original; } catch {}
    }
    bound = null;
  }
  function bind() {
    const command = context()?.SlashCommandParser?.commands?.["chat-jump"];
    if (!command || typeof command.callback !== "function" || command === bound?.command) return;
    unbind();
    const original = command.callback;
    async function wrapper(...args) {
      const native = () => original.apply(this,args);
      if (bound?.wrapper !== wrapper) return native();
      const ticket = ++generation;
      const c = context(), data = c?.chat, id = Number(args[1]);
      const box = win.document.getElementById("chat");
      if (!box || !Array.isArray(data) || !Number.isSafeInteger(id) || id < 0 || !data[id] || external()) return native();
      const useWindow = virtual();
      const first = () => Number(box.querySelector(":scope > .mes[mesid]")?.getAttribute("mesid"));
      if (!useWindow && (!paging() || !(first() - id > 32))) return native();
      const current = key(c), message = data[id], length = data.length;
      function valid() {
        const live = context();
        return ticket === generation && box === win.document.getElementById("chat") &&
          live?.chat === data && data.length === length && key(live) === current && data[id] === message &&
          virtual() === useWindow && !external();
      }
      let host;
      try { host = await loadHost(); } catch { if (valid()) return native(); return ""; }
      if (!valid()) return "";
      if (host.chat && host.chat !== data) return native();
      let loaded = false;
      if (useWindow) {
        const result = prepare(box, data, id, host);
        if (!result) return native();
        // Flush the history display observer BEFORE calculating the final top.
        await Promise.resolve();
        loaded = result.loaded;
        if (!valid() || result.el.parentElement !== box) return "";
      } else {
        if (typeof host.showMoreMessages !== "function") return native();
        // Without virtualization the host must keep a contiguous message list.
        // Yield between bounded native pages, and stop if the host makes no progress.
        let end = first();
        while (end > id) {
          if (!valid() || !paging()) return "";
          await host.showMoreMessages(Math.min(32,end-id));
          if (!valid()) return "";
          const next = first();
          if (!(next < end)) return "";
          end = next;
          if (end > id) await new Promise(resolve => win.setTimeout(resolve,0));
        }
      }
      if (!valid()) return "";
      const el = box.querySelector(':scope > .mes[mesid="' + id + '"]');
      if (!el) return "";
      const delta = el.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientTop || 0);
      if (Math.abs(delta) > 0.5) {
        const top = Math.max(0,box.scrollTop + delta);
        if (typeof box.scrollTo === "function") box.scrollTo({top,behavior:"instant"});
        else box.scrollTop = top;
      }
      // An async MORE_MESSAGES_LOADED listener can yield to the virtualizer.
      // Set the viewport first so a pending scroll frame retains the target.
      if (loaded) {
        host.refreshSwipeButtons?.();
        const event = (c.eventTypes ?? c.event_types)?.MORE_MESSAGES_LOADED;
        if (event) await c.eventSource?.emit?.(event);
        if (!valid() || el.parentElement !== box) return "";
      }
      return native();
    }
    try {
      command.callback = wrapper;
      bound = {command, original, wrapper};
    } catch { /* A read-only host keeps its own handler. */ }
  }
  return {bind,unbind};
}
