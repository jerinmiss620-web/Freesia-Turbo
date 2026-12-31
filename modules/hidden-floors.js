/*! Freesia Turbo · Copyright (c) 2026 小松鼠 & Gemini · All Rights Reserved · FT-History-19 */
const PREF = "foldHiddenFloors";
const CONFIG = "historyFloorDisplay";
const FLAG = "data-ft-hidden-floor";
const RAW_FLAG = "data-ft-hidden-raw";
const BUTTON = "ft-hidden-toggle";
const RAW_BTN = "ft-hidden-raw";
const ACTIVE = "data-ft-fold-active";
const CHAT_GAP = "data-ft-chat-gap";
const NAME = "data-ft-full-name";
const rows = '.mes[mesid]';
const candidates = '.mes[is_system="true"][mesid],.mes[' + FLAG + '],.mes[' + RAW_FLAG + ']';
const editor = ".edit_textarea,.reasoning_edit_textarea";
const modes = new Set(["off", "fold", "auto", "light"]);
function limit(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 && n <= 99999 ? n : 100;
}
export function hiddenHistory(ctx, id) {
  const m = ctx?.chat?.[id];
  if (!Number.isInteger(id) || id < 0 || !m || id >= ctx.chat.length - 1 ||
      id === ctx.streamingProcessor?.messageId || m.is_system !== true ||
      m.extra?.type || m.extra?.uses_system_ui || m.extra?.tool_invocations ||
      m.extra?.isSmallSys || m.role === "system" || m.role === "tool" || m.tool_calls ||
      !m.name || /^(?:SillyTavern System|system)$/i.test(m.name)) return false;
  // Old character names and temporary display identities can differ from name2.
  return m.is_user === true || m.name === ctx.name2 ||
    ((m.is_user === false || m.role === "assistant") && typeof m.mes === "string") ||
    (ctx.groupId != null && Boolean(m.original_avatar || m.force_avatar));
}

export const historyMarkup = `
  <label class="ft-history-field"><span>历史楼层轻量化</span>
    <select data-m="fold" aria-label="历史楼层轻量化">
      <option value="off">关闭</option><option value="fold">仅折叠</option>
      <option value="auto">自动轻量化</option><option value="light">始终轻量化</option>
    </select>
  </label>
  <label class="ft-history-field" data-m="foldRange" hidden><span>聊天达到</span>
    <input class="lt-input text_pole" data-m="foldLimit" type="number" min="1" max="99999" step="1" inputmode="numeric" value="100" aria-label="自动轻量化起始楼数"><span>楼时启用</span>
  </label>
  <div class="lt-sub-status">作用：将已对 AI 隐藏的历史消息收起为紧凑双行卡片（楼层号 / 时长 / token、名字 / 时间），跳过隐藏正文与头像排版，并去掉动画、毛玻璃、阴影等高耗特效，降低长聊滑动时的布局和绘制压力。</div>
  <div class="lt-sub-status">说明：不删除原生 DOM 节点、不改聊天记录，也不拦截首次格式化、正则执行或 iframe 内部内存；长聊天建议搭配「长聊天滑动提速（DOM 虚拟化）」一起使用。</div>
  <div class="lt-sub-status" data-m="foldStatus"></div>`;

export function syncHistoryFields(root, controller, busy = false) {
  const el = key => root?.querySelector('[data-m="' + key + '"]');
  const {mode, threshold} = controller?.preferences?.() ?? {mode:"auto", threshold:100};
  const select = el("fold"), number = el("foldLimit"), range = el("foldRange"), status = el("foldStatus");
  if (!select || !number || !range || !status) return;
  if (select.value !== mode) select.value = mode;
  if (number.value !== String(threshold) && number.ownerDocument?.activeElement !== number) number.value = String(threshold);
  if (range.hidden !== (mode !== "auto")) range.hidden = mode !== "auto";
  for (const field of [select, number]) if (field.disabled !== busy) field.disabled = busy;
  const total = controller?.chatLength?.() ?? 0;
  const note = mode === "off" ? "当前状态：已关闭。" :
    mode === "fold" ? "当前状态：仅折叠已对 AI 隐藏的历史消息，保留原主题外观。" :
    !total ? "当前状态：打开聊天后，按设置精简已对 AI 隐藏的历史消息。" :
    mode === "auto" && total < threshold ? `当前 ${total} 楼，达到 ${threshold} 楼后自动轻量化。` :
    `当前 ${total} 楼，轻量化已启用。点右上角箭头查看正文和操作按钮，长正文可滚动。`;
  if (status.textContent !== note) status.textContent = note;
}
export function bindHistoryFields(root, controller, refresh) {
  const select = root.querySelector('[data-m="fold"]');
  const number = root.querySelector('[data-m="foldLimit"]');
  if (!select || !number) return;
  select.onchange = number.onchange = () => {
    number.value = String(limit(number.value));
    controller?.configure(select.value, Number(number.value));
    refresh();
  };
}

export function createHiddenFloors({win,context,settingsStore}) {
  const doc = win.document;
  let mode = "auto", threshold = 100, active = "", disposed = false;
  let chat, observer, source, previousLast, streamingId;
  let opened = new WeakSet(), raw = new WeakSet();
  // Reuse buttons on virtual remount. No detached node is held by a strong key.
  const buttons = new WeakMap(), rawButtons = new WeakMap(), titles = new WeakMap();
  const unbind = [];
  const ctx = () => { try { return context(); } catch { return null; } };
  const effective = c => mode === "fold" ? "fold" :
    mode === "light" || (mode === "auto" && c?.chat?.length >= threshold) ? "light" : "";
  function rowId(row) {
    const id = row.getAttribute("mesid");
    return /^\d+$/.test(id) ? Number(id) : -1;
  }
  function releaseName(row) {
    const entry = titles.get(row);
    if (entry) {
      if (entry.el.getAttribute("title") === entry.ours) {
        if (entry.old == null) entry.el.removeAttribute("title");
        else entry.el.setAttribute("title",entry.old);
      }
      titles.delete(row);
    }
    if (row.hasAttribute(NAME)) row.removeAttribute(NAME);
  }
  function labelName(row, msg) {
    const el = row.querySelector(":scope > .mes_block > .ch_name .name_text");
    const name = el?.textContent?.trim() || msg.name;
    const prev = titles.get(row);
    if (prev && (prev.el !== el || prev.msg !== msg)) releaseName(row);
    if (!el || !name || el.getAttribute("title") === name) return;
    const old = titles.get(row)?.old ?? (titles.has(row) ? null : el.getAttribute("title"));
    titles.set(row,{el,old,ours:name,msg});
    el.setAttribute("title",name);
  }
  function clear(row) {
    releaseName(row);
    row.removeAttribute(FLAG);
    row.removeAttribute(RAW_FLAG);
    row.querySelector(":scope > .mes_block > ." + BUTTON)?.remove();
    row.querySelector(":scope > .mes_block > ." + RAW_BTN)?.remove();
  }
  function paintRawButton(row, text, isRaw) {
    let rawBtn = row.querySelector(":scope > .mes_block > ." + RAW_BTN);
    if (!rawBtn) {
      rawBtn = rawButtons.get(row);
      if (!rawBtn || rawBtn.isConnected) {
        rawBtn = doc.createElement("button");
        rawBtn.type = "button";
        rawBtn.className = RAW_BTN;
        rawButtons.set(row, rawBtn);
      }
      text.before(rawBtn);
    }
    const label = isRaw ? "恢复轻量化" : "查看原楼层效果";
    const hint = isRaw ? "收起回轻量化卡片" : "临时恢复此楼完整的原生渲染效果（不改动聊天记录）";
    if (rawBtn.textContent !== label) rawBtn.textContent = label;
    if (rawBtn.getAttribute("aria-label") !== label) rawBtn.setAttribute("aria-label", label);
    if (rawBtn.title !== hint) rawBtn.title = hint;
    if (rawBtn.getAttribute("data-ft-raw") !== (isRaw ? "on" : "off")) rawBtn.setAttribute("data-ft-raw", isRaw ? "on" : "off");
  }
  function paint(row,c) {
    const id = rowId(row), msg = c?.chat?.[id];
    if (!active || !hiddenHistory(c,id)) {
      if (msg && !msg.is_system) { opened.delete(msg); raw.delete(msg); }
      if (row.hasAttribute(FLAG) || row.hasAttribute(RAW_FLAG)) clear(row);
      return;
    }
    const text = row.querySelector(":scope > .mes_block > .mes_text");
    if (!text || row.querySelector(editor)) {
      if (row.hasAttribute(FLAG) || row.hasAttribute(RAW_FLAG)) clear(row);
      return;
    }
    const lite = active === "light";
    if (lite && raw.has(msg)) {
      releaseName(row);
      row.removeAttribute(FLAG);
      row.querySelector(":scope > .mes_block > ." + BUTTON)?.remove();
      paintRawButton(row, text, true);
      if (!row.hasAttribute(RAW_FLAG)) row.setAttribute(RAW_FLAG, "");
      return;
    }
    if (row.hasAttribute(RAW_FLAG)) row.removeAttribute(RAW_FLAG);
    let btn = row.querySelector(":scope > .mes_block > ." + BUTTON);
    if (!btn) {
      btn = buttons.get(row);
      if (!btn || btn.isConnected) {
        btn = doc.createElement("button");
        btn.type = "button";
        btn.className = BUTTON;
        buttons.set(row,btn);
      }
      text.before(btn);
    }
    const show = opened.has(msg);
    const label = lite ? (show ? "收起" : "展开") : (show ? "（收起此楼）" : "（已折叠，点击查看）");
    const classes = lite ? BUTTON + " fa-solid fa-chevron-" + (show ? "up" : "down") : BUTTON;
    if (btn.className !== classes) btn.className = classes;
    const caption = lite ? "" : label;
    if (btn.textContent !== caption) btn.textContent = caption;
    if (btn.getAttribute("aria-label") !== label) btn.setAttribute("aria-label",label);
    if (btn.title !== label) btn.title = label;
    if (btn.getAttribute("aria-expanded") !== String(show)) btn.setAttribute("aria-expanded",String(show));
    const state = show ? "open" : "folded";
    if (row.getAttribute(FLAG) !== state) row.setAttribute(FLAG,state);
    if (lite && show) paintRawButton(row, text, false);
    else row.querySelector(":scope > .mes_block > ." + RAW_BTN)?.remove();
    if (lite) labelName(row,msg);
    else releaseName(row);
  }
  // One pair of viewport reads for a bulk change, never measure every row.
  function keepPlace(apply) {
    const el = doc.getElementById("chat");
    if (!el) return apply();
    const box = el.getBoundingClientRect?.();
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 3;
    let anchor;
    if (!bottom && box) {
      const x=box.left+box.width/2, y=box.top+6;
      anchor = doc.elementFromPoint?.(x,y)?.closest?.(rows);
      if (!anchor || !el.contains(anchor)) anchor = doc.elementsFromPoint?.(x,y).find(e => e.matches(rows) && el.contains(e));
    }
    const top = anchor?.getBoundingClientRect().top;
    apply();
    if (bottom) el.scrollTop = el.scrollHeight;
    else if (anchor && el.contains(anchor)) {
      const next = anchor.getBoundingClientRect();
      // If the old offset exceeds the new card height, keep the same floor in view.
      const target = top + next.height < box.top + 12 ? box.top : top;
      el.scrollTop += next.top - target;
    }
  }
  function syncGapFlag() {
    if (!chat) return;
    let hasGap = false;
    try {
      const gap = win.getComputedStyle?.(chat)?.rowGap;
      hasGap = Number.isFinite(parseFloat(gap)) && parseFloat(gap) >= 2;
    } catch {}
    if (hasGap) {
      if (chat.getAttribute?.(CHAT_GAP) !== "1") chat.setAttribute?.(CHAT_GAP, "1");
    } else if (chat.hasAttribute?.(CHAT_GAP)) {
      chat.removeAttribute?.(CHAT_GAP);
    }
  }
  function scan(c) {
    if (!chat) return;
    const before = active;
    active = effective(c);
    previousLast = c?.chat?.length - 1;
    streamingId = c?.streamingProcessor?.messageId;
    if (!active) {
      if (before || chat.hasAttribute?.(ACTIVE)) {
        chat.removeAttribute(ACTIVE);
        chat.removeAttribute?.(CHAT_GAP);
        for (const row of chat.querySelectorAll('.mes[' + FLAG + '],.mes[' + RAW_FLAG + ']')) clear(row);
      }
      return;
    }
    if (chat.getAttribute?.(ACTIVE) !== active) chat.setAttribute(ACTIVE,active);
    if (active === "light") syncGapFlag();
    else chat.removeAttribute?.(CHAT_GAP);
    // A row detached during /hide can retain its old DOM attribute.
    // The live message is authoritative. Never change the host's hidden flag.
    for (const row of chat.querySelectorAll(rows)) paint(row,c);
  }
  function click(event) {
    const t = event.target;
    const rawBtn = t.closest?.("." + RAW_BTN);
    const btn = !rawBtn && t.closest?.("." + BUTTON);
    const edit = !rawBtn && !btn && t.closest?.(".mes_edit,.mes_edit_add_reasoning");
    const row = (rawBtn || btn || edit || t).closest?.(rows);
    if (!row || (!row.hasAttribute(FLAG) && !row.hasAttribute(RAW_FLAG))) return;
    const c = ctx(), id = rowId(row), msg = c?.chat?.[id];
    if (!hiddenHistory(c,id)) { clear(row); return; }
    if (rawBtn) {
      event.preventDefault();
      event.stopPropagation();
      if (row.querySelector(editor)) return;
      if (raw.has(msg)) {
        raw.delete(msg);
        opened.delete(msg);
      } else {
        raw.add(msg);
      }
      paint(row,c);
      return;
    }
    if (!row.hasAttribute(FLAG)) return;
    if (edit) {
      // Restore native controls before ST handles the edit. Do not change the
      // user's expansion choice. A cancelled/no-op edit must also recover.
      clear(row);
      win.requestAnimationFrame?.(() => {
        if (active && chat?.contains(row) && !row.querySelector(editor)) paint(row,ctx());
      });
      return;
    }
    if (!btn) {
      if (active !== "light" || t.closest?.("a,button,input,select,textarea,[contenteditable=true],.for_checkbox,.mes_buttons")) return;
      if (t.closest?.(".name_text")) {
        event.stopPropagation();
        if (row.hasAttribute(NAME)) row.removeAttribute(NAME);
        else row.setAttribute(NAME,"");
        return;
      }
      if (opened.has(msg) || win.getSelection?.()?.isCollapsed === false) return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (row.querySelector(editor)) return;
    if (opened.has(msg)) opened.delete(msg);
    else opened.add(msg);
    paint(row,c);
  }
  function reconcile(c,dirty) {
    const last = c?.chat?.length - 1, stream = c?.streamingProcessor?.messageId;
    if (active !== effective(c)) return keepPlace(() => scan(c));
    if (!active) return;
    if (last !== previousLast || stream !== streamingId) {
      for (const id of new Set([previousLast,last,streamingId,stream])) {
        if (!Number.isInteger(id) || id < 0) continue;
        const row = chat.querySelector('.mes[mesid="' + id + '"]');
        if (row) dirty.add(row);
      }
      previousLast = last;
      streamingId = stream;
    }
    for (const row of dirty) if (chat.contains(row)) paint(row,c);
  }
  function changed(records) {
    if (!chat || mode === "off") return;
    if (!active) {
      // Below threshold the host events and list changes suffice. Ignore body updates.
      if (records.some(m => m.type === "childList" &&
          (m.target === chat || m.addedNodes[0]?.matches?.(rows)))) {
        const c = ctx();
        if (effective(c)) keepPlace(() => scan(c));
      }
      return;
    }
    const dirty = new Set();
    let listChanged = false;
    for (const m of records) {
      if (m.type === "attributes") {
        if (m.target.matches(rows) || m.target.hasAttribute(FLAG) || m.target.hasAttribute(RAW_FLAG)) dirty.add(m.target);
        continue;
      }
      // The controller's own button insertion/removal is not a host edit.
      if (m.addedNodes.length + m.removedNodes.length === 1) {
        const cl = (m.addedNodes[0] ?? m.removedNodes[0])?.classList;
        if (cl?.contains(BUTTON) || cl?.contains(RAW_BTN)) continue;
      }
      if (m.target === chat || m.target.matches?.(".mes_list,.mes-list") ||
          m.addedNodes[0]?.matches?.(rows) || m.removedNodes[0]?.matches?.(rows)) {
        listChanged = true;
        for (const node of m.removedNodes) {
          if (node.nodeType !== 1 || chat.contains(node)) continue;
          if (node.hasAttribute(FLAG) || node.hasAttribute(RAW_FLAG)) clear(node);
          else if (!node.matches(rows)) for (const row of node.querySelectorAll('.mes[' + FLAG + '],.mes[' + RAW_FLAG + ']')) clear(row);
        }
        for (const node of m.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.matches(rows)) dirty.add(node);
          else for (const row of node.querySelectorAll(rows)) dirty.add(row);
        }
      } else if (m.target.matches?.(".mes,.mes_block,.mes_text,.mes_reasoning,.ch_name,.name_text") ||
                 m.addedNodes[0]?.matches?.(editor) || m.removedNodes[0]?.matches?.(editor)) {
        const row = m.target.closest(rows);
        if (row?.matches(candidates)) dirty.add(row);
      }
    }
    if (listChanged || dirty.size) reconcile(ctx(),dirty);
  }
  function detach() {
    observer?.disconnect();
    observer = null;
    chat?.removeEventListener("click",click,true);
    if (chat) {
      chat.removeAttribute(ACTIVE);
      chat.removeAttribute?.(CHAT_GAP);
      for (const row of chat.querySelectorAll('.mes[' + FLAG + '],.mes[' + RAW_FLAG + ']')) clear(row);
    }
    chat = null;
    active = "";
  }
  function sync() {
    if (mode === "off" || disposed) return;
    const next = doc.getElementById("chat");
    if (chat !== next) {
      detach();
      chat = next;
      if (chat) {
        observer = new win.MutationObserver(changed);
        observer.observe(chat,{subtree:true,childList:true,attributes:true,attributeFilter:["is_system","mesid"]});
        chat.addEventListener("click",click,true);
      }
    }
    scan(ctx());
  }
  function stop() {
    while (unbind.length) unbind.pop()();
    source = null;
    detach();
    opened = new WeakSet();
    raw = new WeakSet();
  }
  function boot() {
    if (disposed) return;
    const config = settingsStore.get(CONFIG);
    const legacy = settingsStore.get(PREF);
    mode = modes.has(config?.mode) ? config.mode :
      legacy === true ? "fold" :
      legacy === false ? "off" :
      "auto";
    threshold = limit(config?.threshold);
    if (mode === "off") { stop(); return; }
    const c = ctx();
    if (source !== c?.eventSource) {
      stop();
      source = c?.eventSource;
      if (source?.on) {
        const bus = source, events = c.eventTypes || c.event_types || {};
        function on(event,fn) {
          if (!event) return;
          const off = bus.on(event,fn);
          unbind.push(() => {
            if (typeof off === "function") off();
            else if (bus.removeListener) bus.removeListener(event,fn);
            else bus.off?.(event,fn);
          });
        }
        on(events.CHAT_CHANGED || "chat_id_changed", () => { opened = new WeakSet(); raw = new WeakSet(); sync(); });
        // Virtual hosts may add a message without mounting a new DOM row.
        for (const event of new Set([events.MESSAGE_SENT,events.MESSAGE_RECEIVED,events.MESSAGE_DELETED,
            events.GENERATION_STARTED,events.GENERATION_ENDED,events.GENERATION_STOPPED])) {
          on(event, () => { if (chat) reconcile(ctx(),new Set()); });
        }
      }
    }
    sync();
  }
  function configure(next,count = threshold) {
    if (disposed || !modes.has(next)) return;
    count = limit(count);
    if (mode === next && threshold === count) return;
    const apply = () => {
      settingsStore.set(CONFIG,{mode:next,threshold:count});
      boot();
    };
    keepPlace(apply);
  }
  function snapshot() {
    const host = doc.getElementById("chat");
    return { enabled:!!active, mounted:host?.querySelectorAll(rows).length ?? 0,
      folded:host?.querySelectorAll('.mes[' + FLAG + '="folded"]').length ?? 0,
      opened:host?.querySelectorAll('.mes[' + FLAG + '="open"]').length ?? 0 };
  }
  return {boot,configure,snapshot,chatLength:()=>ctx()?.chat?.length ?? 0,preferences:()=>({mode,threshold}),enabled:()=>!!active,
    currentMode:()=>active || "off",setEnabled:value=>configure(value ? "fold" : "off"),
    destroy(){disposed=true;mode="off";stop();}};
}
