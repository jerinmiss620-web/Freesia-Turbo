// Only manage the two original, transient selection bars. Never copy a button,
// dispatch a proxy click, save selected text, or move nodes out of their owner.
const book = '#be-float-bar';
const comments = '.rdpc-pick-bar[data-rdpc-ui]';
export const selectionBars = book + ',' + comments;

export function mountSelectionBars({win, handle, panel, config, viewport, closePanel}) {
  const doc = win.document;
  const folded = config.selectionMode === 'dock';
  const style = doc.createElement('style');
  style.textContent = `
    body > :is(#be-float-bar,.rdpc-pick-bar[data-rdpc-ui])[data-ft-selection] {
      position:fixed!important; top:var(--ft-select-y,0px)!important; left:var(--ft-select-x,0px)!important;
      right:auto!important; bottom:auto!important; margin:0!important;
      box-sizing:border-box!important; max-width:calc(100vw - 16px)!important;
      flex-wrap:wrap!important; outline:1px solid var(--SmartThemeBorderColor,rgba(128,128,128,.35));
    }
    body > :is(#be-float-bar,.rdpc-pick-bar[data-rdpc-ui])[data-ft-selection="parked"] {
      visibility:hidden!important;pointer-events:none!important;
    }
    body > #be-float-bar[data-ft-selection]::after { display:none!important; }
    body > :is(#be-float-bar,.rdpc-pick-bar[data-rdpc-ui])[data-ft-selection],
    body > :is(#be-float-bar,.rdpc-pick-bar[data-rdpc-ui])[data-ft-selection] * {
      animation:none!important;transition:none!important;box-shadow:none!important;text-shadow:none!important;
      filter:none!important;-webkit-filter:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;
    }
    #st-flat-dock-root .fd-handle[data-ft-pending] {
      padding-bottom:0; min-height:98px;
    }
    #st-flat-dock-root .fd-handle .fd-selection-toggle {
      all:unset; box-sizing:border-box; display:flex; flex:none; justify-content:center;
      align-items:center; width:100%; height:46px; cursor:pointer; touch-action:none;
      border:0!important; padding:0!important; margin:0!important; min-width:0!important;
      color:var(--fd-text); user-select:none; -webkit-user-select:none;
    }
    #st-flat-dock-root .fd-selection-toggle svg {
      display:block; width:18px; height:18px; pointer-events:none;
    }
    #st-flat-dock-root .fd-selection-toggle[aria-expanded="true"] svg {color:var(--fd-accent)}
    #st-flat-dock-root .fd-selection-toggle:focus-visible svg {outline:1px solid var(--fd-accent)}
    #st-flat-dock-root .fd-handle[data-ft-pending] ~ .fd-panel {
      max-width:min(324px,calc(100vw - var(--fd-handle-width) - 20px));
    }
    #st-flat-dock-root .fd-handle[data-ft-pending][data-side="right"] ~ .fd-panel {right:calc(var(--fd-handle-width) + 6px)!important}
    #st-flat-dock-root .fd-handle[data-ft-pending][data-side="left"] ~ .fd-panel {left:calc(var(--fd-handle-width) + 6px)!important}
    #st-flat-dock-root .fd-panel[data-ft-reserved] {
      top:var(--ft-panel-y)!important;max-height:var(--ft-panel-h)!important;
    }
  `;
  doc.head.append(style);

  const bars = new Set();
  let active = false, expanded = false, frame = 0, cleanup = 0;
  const open = () => panel.classList.contains('is-open');
  const shown = el => el.id === 'be-float-bar' ? el.classList.contains('show') : !el.hidden;
  const setPx = (el, key, n) => {
    const value = Math.round(n) + 'px';
    if (el.style.getPropertyValue(key) !== value) el.style.setProperty(key, value);
  };
  function reservePanel(bounds) {
    if (bounds) {
      setPx(panel,'--ft-panel-y',bounds.y);
      setPx(panel,'--ft-panel-h',bounds.h);
      panel.toggleAttribute('data-ft-reserved',true);
    } else if (panel.hasAttribute('data-ft-reserved')) {
      panel.removeAttribute('data-ft-reserved');
      panel.style.removeProperty('--ft-panel-y');
      panel.style.removeProperty('--ft-panel-h');
    }
  }
  // Keep the lower hit target mounted while expanded so a second tap folds
  // just the selection tools. Only the upper half calls the orb launcher.
  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.className = 'fd-selection-toggle';
  trigger.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M3.5 4v14M20.5 6v14M7.5 9V7.5h9V9M12 7.5v9m-2.5 0h5"
          fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
    <g fill="currentColor"><circle cx="3.5" cy="4" r="2.2"/><circle cx="20.5" cy="20" r="2.2"/></g>
  </svg>`;
  trigger.title = '展开或收起选字工具';
  trigger.setAttribute('aria-label','选字工具');
  trigger.addEventListener('click',e => {
    // Pointer taps are handled by the shared drag controller on pointerup.
    if (e.detail === 0) toggle();
  });
  function updateTrigger(available) {
    if (!available) expanded = false;
    handle.toggleAttribute('data-ft-pending',available);
    if (!available) { trigger.remove(); return; }
    if (!trigger.isConnected) handle.append(trigger);
    const value = String(expanded);
    if (trigger.getAttribute('aria-expanded') !== value) trigger.setAttribute('aria-expanded',value);
  }
  function fold() {
    if (!expanded) return;
    expanded = false;
    for (const el of bars) el.dataset.ftSelection = 'parked';
    schedule();
  }
  function toggle() {
    if (!active || !folded || !trigger.isConnected) return;
    if (expanded) { fold(); return; }
    if (open()) closePanel();
    expanded = true;
    schedule();
  }
  function layout() {
    frame = 0;
    const visible = [...bars].filter(el => el.isConnected && shown(el));
    updateTrigger(folded && visible.length > 0);
    const reveal = visible.length && (!folded || expanded);
    for (const el of bars) {
      const state = reveal && shown(el) ? 'shown' : 'parked';
      if (el.dataset.ftSelection !== state) el.dataset.ftSelection = state;
    }
    if (!reveal) { reservePanel(null); return; }

    // Use actual sizes, including custom book buttons, font scaling and wrapping.
    visible.sort((a,b) => Number(a.id === 'be-float-bar') - Number(b.id === 'be-float-bar'));
    const vp = viewport(), gap = 8;
    const sizes = visible.map(el => ({el,w:el.offsetWidth,h:el.offsetHeight}));
    const height = sizes.reduce((sum,r) => sum + r.h + gap, -gap);
    const width = Math.max(...sizes.map(r => r.w));
    const top = vp.top + gap, end = vp.top + vp.height - gap;
    const form = doc.getElementById('send_form')?.getBoundingClientRect();
    const lower = form?.height && form.top > top + height && form.top <= end
      ? form.top - gap : end - Math.min(60, Math.max(0,end-top-height));
    const sel = win.getSelection();
    const rect = sel?.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
    // Native selection menus are outside the DOM. Reserve space for the
    // menu and handles on both sides of the range, including after a flip.
    const safe = win.navigator.maxTouchPoints ? 88 : 48;
    const last = Math.max(top,lower-height);
    const preferred = Math.min(last, Math.max(top, vp.top + vp.height * .73 - height / 2));
    let y = preferred;
    if (rect && rect.height && rect.bottom > vp.top && rect.top < vp.top + vp.height) {
      const below = rect.bottom + safe, above = rect.top - safe - height;
      if (below <= last) y = Math.max(preferred, below);
      else if (above >= top) y = Math.min(preferred, above);
      else y = rect.top - top > lower - rect.bottom ? top : last;
    }
    // Only automatic mode may share the viewport with the orb panel.
    // Keep the grip tappable even if it was dragged next to the selected text.
    const grip = handle.getBoundingClientRect();
    const inset = grip.bottom > y && grip.top < y + height ? grip.width + gap : gap;
    const left = vp.left + (config.side === 'left' ? inset : gap);
    const right = vp.left + vp.width - (config.side === 'right' ? inset : gap);
    const rail = open() ? panel.getBoundingClientRect() : null;
    const xFor = w => Math.max(vp.left+gap, Math.min(right-w, Math.max(left,
      config.selectionAlign === 'right' ? right-w : vp.left + (vp.width-w)/2)));
    const x = xFor(width);
    if (rail && x < rail.right+gap && x+width > rail.left-gap) {
      const above = y-top-gap, below = end-y-height-gap;
      reservePanel(above >= below ? {y:top,h:Math.max(44,above)}
        : {y:y+height+gap,h:Math.max(44,below)});
    } else reservePanel(null);
    for (const {el,w,h} of sizes) {
      setPx(el,'--ft-select-x',xFor(w));
      setPx(el,'--ft-select-y',y);
      y += h + gap;
    }
  }
  function schedule() {
    if (active && !frame) frame = win.requestAnimationFrame(layout);
  }
  const resize = win.ResizeObserver ? new win.ResizeObserver(schedule) : null;
  const status = new win.MutationObserver(schedule);
  function release(el) {
    resize?.unobserve(el);
    el.removeEventListener('pointerdown',preserve,true);
    el.removeAttribute('data-ft-selection');
    el.style.removeProperty('--ft-select-x');
    el.style.removeProperty('--ft-select-y');
    bars.delete(el);
  }
  function discover() {
    for (const el of bars) if (el.parentNode !== doc.body) release(el);
    const candidates = [doc.getElementById('be-float-bar'), ...doc.getElementsByClassName('rdpc-pick-bar')];
    for (const el of candidates) {
      if (!el || el.parentNode !== doc.body || bars.has(el)) continue;
      if (el.matches(book) ? !el.querySelector('.be-fbtn[data-act="excerpt"]')
        : !el.matches(comments) || !el.querySelector('[data-rdpc-pick="manual"]')) continue;
      bars.add(el);
      // The comment bar uses click. Keep focus on the selection until it fires.
      el.addEventListener('pointerdown',preserve,true);
      el.dataset.ftSelection = 'parked';
      resize?.observe(el);
    }
    status.disconnect();
    for (const el of bars) status.observe(el,{attributes:true,attributeFilter:['class','hidden']});
    schedule();
  }
  // Book creates its bar lazily. Listen only for direct body children while
  // a chat selection exists. No subtree scan, polling, or chat DOM observer.
  const mounts = new win.MutationObserver(records => {
    for (const r of records) for (const n of [...r.addedNodes,...r.removedNodes]) {
      if (bars.has(n) || n.matches?.(selectionBars)) { discover(); return; }
    }
  });
  function releaseAll() {
    win.clearTimeout(cleanup);
    cleanup = 0;
    for (const el of bars) release(el);
  }
  function clear(grace = false) {
    active = false;
    mounts.disconnect();
    status.disconnect();
    resize?.disconnect();
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
    // Both owners debounce their hide (120 / 160 ms). Don't flash the old
    // floating coordinates between selection collapse and that final hide.
    if (grace && [...bars].some(shown)) {
      for (const el of bars) el.dataset.ftSelection = 'parked';
      cleanup = win.setTimeout(releaseAll,220);
    } else releaseAll();
    updateTrigger(false);
    doc.removeEventListener('scroll',schedule,true);
    reservePanel(null);

  }
  function changed() {
    const sel = win.getSelection();
    const node = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0).startContainer : null;
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    if (!el?.closest('.mes,.mes_text,.mes_block') || el.isContentEditable) {
      if (active) clear(true);
      return;
    }
    if (!active) {
      if (cleanup) releaseAll();
      active = true;
      doc.addEventListener('scroll',schedule,{capture:true,passive:true});
      mounts.observe(doc.body,{childList:true});
      discover();
    } else schedule();
  }
  function onChatClick(e) {
    if (open() && !active && e.target.closest?.('.mes,.mes_block,.mes_text')) closePanel();
  }
  function preserve(e) {
    if (active && e.cancelable) e.preventDefault();
  }
  handle.addEventListener('pointerdown',preserve,true);
  handle.addEventListener('touchend',preserve,{passive:false});
  doc.addEventListener('selectionchange',changed);
  doc.addEventListener('click',onChatClick,true);
  changed();
  return {
    schedule, clear,
    // A long press starts outside the dock. Defer ordinary chat dismissal to click.
    contains: node => bars.has(node?.closest?.(selectionBars)) || !!node?.closest?.('.mes,.mes_block,.mes_text'),
    toggle, fold,
    destroy() {
      clear();
      doc.removeEventListener('selectionchange',changed);
      doc.removeEventListener('click',onChatClick,true);
      handle.removeEventListener('pointerdown',preserve,true);
      handle.removeEventListener('touchend',preserve);
      style.remove();
    }
  };
}
