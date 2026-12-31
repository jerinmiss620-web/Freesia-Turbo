// Only explicit history loads change size. Never write to power_user or chat.
export function pageSize(chat, end, limit, previous) {
  limit = Number(limit);
  const cap = Math.min(end, Number.isInteger(limit) && limit > 0 ? limit : 20, 20);
  let weight = 1;
  for (let i = 1; i <= cap; i++) {
    const text = chat[end-i]?.mes;
    if (typeof text !== "string") return 0;
    const heavy = text.length < 12000 && /\x60\x60\x60\s*html\b|<(?:!doctype|html|iframe|svg|style|script)\b/i.test(text.slice(0,12000));
    const next = text.length >= 12000 || (heavy && text.length >= 4000) ? 10 :
      heavy || text.length >= 3000 ? 4 : text.length >= 800 ? 2 : 1;
    // A heavy row outside the shortened page need not reduce the page to two.
    if (i > Math.floor(20 / next)) return Math.min(i-1, adjusted());
    weight = Math.max(weight,next);
    if (i >= adjusted()) break;
  }
  return adjusted();
  function adjusted() {
    const count = Math.min(cap, Math.floor(20 / weight));
    if (!previous || previous.ms < 90) return count;
    const ceiling = previous.ms >= 240 ? Math.floor(previous.count / 3) : Math.floor(previous.count / 2);
    return Math.min(count, Math.max(2,ceiling));
  }
}

export function smartPaging({win,context,host,blocked,changed}) {
  const doc = win.document;
  if (typeof host.showMoreMessages !== "function") return null;
  let busy = false, stopped = false, previous;
  const click = e => {
    if (stopped || e.defaultPrevented || e.button > 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const button = e.target?.id === "show_more_messages" ? e.target : e.target?.closest?.("#show_more_messages");
    if (!button || button.parentElement?.id !== "chat") return;
    const c = context(), chat = c?.chat;
    if (!chat?.length || blocked() || (host.chat && host.chat !== chat)) return;
    const first = button.parentElement.querySelector(":scope > .mes[mesid]");
    const end = Number(first?.getAttribute("mesid"));
    if (!Number.isInteger(end) || end < 1 || end > chat.length) return;
    const key = c.getCurrentChatId?.() ?? c.chatId;
    const prior = previous?.key === key && previous?.first === end ? previous : null;
    const count = pageSize(chat,end,c.powerUserSettings?.chat_truncation,prior);
    if (!count) return;
    // The host dispatches this exact button at document bubble phase.
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    busy = true;
    const start = win.performance.now();
    (async () => {
      try {
        await host.showMoreMessages(count);
        const live = context();
        if (stopped || live?.chat !== chat || (live?.getCurrentChatId?.() ?? live?.chatId) !== key) return;
        const ms = Math.round(win.performance.now() - start);
        previous = {key,first:end-count,count,ms};
        changed("上次加载 " + count + " 楼 · 酒馆加载耗时 " + ms + " ms");
      } catch (error) {
        previous = null;
        if (!stopped) changed("加载失败，请关闭智能分页后重试。");
        console.warn("[Freesia Turbo] 加载历史消息失败",error);
      } finally { busy = false; }
    })();
  };
  doc.addEventListener("click",click,true);
  return () => { stopped = true; doc.removeEventListener("click",click,true); };
}

// ST 1.20.1 awaits these UI steps after context composition. Never wrap render(),
// tryGenerate(), token accounting, preset assignment or the event bus.
export function deferPreset({win,manager,changed}) {
  const box = manager?.containerElement;
  const keys = ["renderPromptManager","renderPromptManagerListItems","makeDraggable"];
  if (!box?.isConnected || box.id !== "completion_prompt_manager" || !win.ResizeObserver ||
      !Object.isExtensible(manager) || keys.some(k => Object.hasOwn(manager,k) || typeof manager[k] !== "function")) return null;
  const source = Function.prototype.toString.call(manager.render || (()=>{}));
  if (!/await this\.renderPromptManager\(\);\s*await this\.renderPromptManagerListItems\(\);\s*this\.makeDraggable\(\)/.test(source)) return null;
  const [header,rows,drag] = keys.map(k => manager[k]);
  let pending = 0, stopped = false, running = null;
  const visible = () => box.isConnected && box.getClientRects().length > 0;
  const own = () => keys.every((k,i)=>manager[k] === hooks[i]);
  const flush = () => {
    if (!pending || running) return running;
    const count = pending;
    pending = 0;
    const scroll = box.closest(".scrollableInner");
    const y = scroll?.scrollTop;
    running = (async () => {
      await header.call(manager);
      await rows.call(manager);
      drag.call(manager);
      if (scroll && y != null) scroll.scrollTop = y;
      if (!stopped) changed("已合并 " + count + " 次后台列表刷新");
    })().catch(error => {
      if (!stopped) changed("刷新失败，请关闭此项并重新打开预设。");
      console.warn("[Freesia Turbo] 预设列表刷新失败",error);
    }).finally(() => { running = null; if (pending && (stopped || visible())) flush(); });
    return running;
  };
  const observer = new win.ResizeObserver(() => { if (!stopped && pending && visible()) flush(); });
  const hooks = [
    async function(...args) {
      if (!stopped && this === manager && own() && box === manager.containerElement && box.isConnected &&
          manager.serviceSettings?.prompts?.length >= 100 && !visible()) {
        if (++pending === 1) changed("预设面板隐藏，等待打开后刷新");
        return;
      }
      pending = 0;
      if (running) await running;
      return header.apply(this,args);
    },
    function(...args) { if (!pending || stopped || this !== manager) return rows.apply(this,args); },
    function(...args) { if (!pending || stopped || this !== manager) return drag.apply(this,args); },
  ];
  const stop = () => {
    stopped = true;
    observer.disconnect();
    keys.forEach((k,i)=>{ if (manager[k] === hooks[i]) delete manager[k]; });
    if (pending && box.isConnected && manager.containerElement === box) flush();
  };
  try {
    keys.forEach((k,i)=>{ manager[k] = hooks[i]; });
    observer.observe(box);
    return stop;
  } catch { stop(); return null; }
}

// Never hide a message or replace theme rules. Only resume animations we paused.
export function sleepHistory({win}) {
  const chat = win.document.getElementById("chat");
  if (!chat || !win.IntersectionObserver || !win.MutationObserver || !win.Element?.prototype?.getAnimations) return null;
  const paused = new Map(), outside = new Set();
  let stopped = false;
  function newest() {
    let last = chat.lastElementChild;
    while (last && !last.matches(".mes")) last = last.previousElementSibling;
    return last;
  }
  let tail = newest();
  function wake(row) {
    const owned = paused.get(row);
    paused.delete(row);
    if (!owned) return;
    for (const animation of owned) {
      try {
        if (animation.playState === "paused") animation.play();
      } catch {}
    }
  }
  function sleep(row) {
    if (stopped || !row?.isConnected || row === tail ||
        row.contains(win.document.activeElement)) return;
    const body = row.querySelector(".mes_text");
    if (!body) return;
    // Restrict this to repeating CSS animations in the message body, including
    // CSS animated SVG. No transitions, one-shots, JS timelines or frame access.
    let animations;
    try { animations = body.getAnimations({subtree:true}); } catch { return; }
    for (const a of animations) {
      try {
        if (!a.animationName || a.playState !== "running" || a.effect?.getTiming().iterations !== Infinity ||
            !body.contains(a.effect.target) || a.effect.pseudoElement || a.timeline !== win.document.timeline) continue;
        a.pause();
        if (!paused.has(row)) paused.set(row,new Set());
        paused.get(row).add(a);
      } catch {}
    }
  }
  const io = new win.IntersectionObserver(entries => {
    if (stopped) return;
    for (const {target:row,isIntersecting} of entries) {
      if (row.parentElement !== chat || isIntersecting) { outside.delete(row); wake(row); }
      else { outside.add(row); sleep(row); }
    }
  },{root:chat,rootMargin:"160px 0px"});
  const mo = new win.MutationObserver(records => {
    if (stopped) return;
    const old = tail;
    tail = newest();
    if (old !== tail) {
      wake(tail);
      if (outside.has(old)) sleep(old);
    }
    for (const m of records) {
      for (const row of m.removedNodes) {
        if (!row.matches?.(".mes")) continue;
        io.unobserve(row); outside.delete(row); wake(row);
      }
      for (const row of m.addedNodes) if (row.matches?.(".mes")) io.observe(row);
    }
  });
  function start(event) {
    const row = event.target.closest?.(".mes");
    if (!outside.has(row) || row === tail) return;
    if (event.type === "focusin") wake(row);
    else if (!paused.has(row)) sleep(row);
  }
  for (const row of chat.querySelectorAll(":scope > .mes")) io.observe(row);
  mo.observe(chat,{childList:true});
  chat.addEventListener("animationstart",start);
  chat.addEventListener("focusin",start);
  return () => {
    stopped = true;
    io.disconnect(); mo.disconnect();
    chat.removeEventListener("animationstart",start);
    chat.removeEventListener("focusin",start);
    for (const row of paused.keys()) wake(row);
    outside.clear();
  };
}

const options = [
  ["smartPage","历史消息智能分页","点击加载更多时按内容和上批耗时调整，每批最多 20 楼，不超过原设置。"],
  ["presetQueue","ST 大预设按需刷新","100 条起合并隐藏期间的列表重建。依赖后台列表的脚本请保持关闭。"],
  ["quietWrites","减少重复 DOM 写入","跳过加速侠面板中未改变的内容。楼层折叠标记始终自动去重。"],
  ["sleepHistory","屏外历史动画休眠","只暂停远离视口的历史正文无限 CSS 动画，靠近时恢复。"],
];

export function createRenderBudget({win,settingsStore,context,managed,blocked,changed,loadHost,loadManager}) {
  const tt = () => !!(win.__TAURITAVERN__ || win.__TAURITAVERN_HOST__);
  const jobs = new Map(), notes = new Map();
  let root, disposed = false;
  const list = () => options.filter(([id])=>id !== "presetQueue" || !tt());
  const enabled = id => jobs.has(id);
  function conflict() {
    const api = win.__TAURITAVERN__?.api?.chatSurface;
    try { return managed() || blocked() || (tt() && api?.isManagedOwnershipRequired?.() !== false); }
    catch { return true; }
  }
  function refresh() {
    if (!root) return;
    for (const [id,,hint] of list()) {
      const field = root.querySelector('[data-budget="'+id+'"]');
      if (!field) continue;
      field.checked = enabled(id);
      const el = root.querySelector('[data-budget-note="'+id+'"]');
      const value = id === "smartPage" && enabled(id) && conflict()
        ? "当前聊天由其他虚拟化管理或状态未知，已避让。" : notes.get(id) || hint;
      if (el.textContent !== value) el.textContent = value;
    }
  }
  async function set(id,on,save=true) {
    if (disposed || !list().some(([key])=>key===id)) return;
    const old = jobs.get(id);
    if (save) settingsStore?.set(id,on);
    if (on && old) return;
    notes.delete(id);
    if (!on) {
      jobs.delete(id);
      old?.stop?.();
      refresh(); changed();
      return;
    }
    const job = {};
    jobs.set(id,job);
    const live = () => !disposed && jobs.get(id) === job;
    const report = value => { if (live()) { notes.set(id,value); refresh(); } };
    try {
      if (id === "smartPage") {
        const host = await loadHost();
        if (!live()) return;
        job.stop = smartPaging({win,context,host,blocked:conflict,changed:report});
      } else if (id === "presetQueue") {
        const manager = await loadManager();
        if (!live()) return;
        job.stop = deferPreset({win,manager,changed:report});
      } else if (id === "quietWrites") {
        // Panel reads enabled("quietWrites") directly. No listener to release.
        job.stop = () => {};
      } else job.stop = sleepHistory({win});
    } catch (error) { console.warn("[Freesia Turbo]",id,error); }
    if (!live()) return;
    if (!job.stop) {
      jobs.delete(id);
      if (save) settingsStore?.set(id,false);
      notes.set(id,"当前宿主未就绪或不支持，已保留原生行为。");
    }
    refresh(); changed();
  }
  const renderMarkupList = (items, inline = false) =>
    items
      .map(
        ([id, label, hint]) =>
          '<div class="' + (inline ? "lt-sub-section" : "lt-box lt-boost-box") + '"><label class="lt-switch-label"><input type="checkbox" data-budget="' +
          id +
          '"><span>' +
          label +
          '</span></label><div class="lt-sub-status" data-budget-note="' +
          id +
          '">' +
          hint +
          "</div></div>"
      )
      .join("");

  return {
    enabled, refresh,
    summary: () => ({total:list().length,names:list().filter(([id])=>enabled(id)).map(([,label])=>label)}),
    markup: () => renderMarkupList(list()),
    markupFor: (ids) => {
      const wanted = new Set(Array.isArray(ids) ? ids : []);
      return renderMarkupList(list().filter(([id]) => wanted.has(id)));
    },
    inlineMarkupFor: (ids) => {
      const wanted = new Set(Array.isArray(ids) ? ids : []);
      return renderMarkupList(list().filter(([id]) => wanted.has(id)), true);
    },
    bind(node) {
      root = node;
      for (const field of node.querySelectorAll("[data-budget]")) field.onchange = () => set(field.dataset.budget,field.checked);
      refresh();
    },
    boot() {
      for (const [id] of list()) if (settingsStore?.get(id,false) === true) set(id,true,false);
    },
    destroy() {
      disposed = true;
      for (const job of jobs.values()) job.stop?.();
      jobs.clear(); root = null;
    },
  };
}
