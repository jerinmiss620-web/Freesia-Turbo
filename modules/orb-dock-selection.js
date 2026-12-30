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
    #st-flat-dock-root .fd-handle[data-ft-pending]::after {
      content:"选字";color:var(--fd-accent);font-size:12px;line-height:1.2;writing-mode:vertical-rl;
    }
    #st-flat-dock-root .fd-panel[data-ft-reserved] {
      top:var(--ft-panel-y)!important;max-height:var(--ft-panel-h)!important;
    }
  `;
  doc.head.append(style);

  const bars = new Set();
  let active = false, openedForSelection = false, frame = 0, cleanup = 0;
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
  function layout() {
    frame = 0;
    const visible = [...bars].filter(el => el.isConnected && shown(el));
    handle.toggleAttribute('data-ft-pending', folded && visible.length > 0 && !open());
    const reveal = visible.length && (!folded || open());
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
    const bottomY = Math.max(top, lower-height);
    const atTop = rect && rect.bottom + gap > bottomY && rect.top - top > lower - rect.bottom;
    let y = atTop ? top : bottomY;
    const right = config.side === 'right';
    // If the two columns won't fit (e.g. horizontal dock), give the dock
    // the remaining vertical space and let its own scroll container handle overflow.
    const room = open() && panel.offsetWidth + width + 30 > vp.width;
    reservePanel(room ? (atTop
      ? {y:y+height+gap,h:Math.max(44,end-y-height-gap)}
      : {y:top,h:Math.max(44,y-top-gap)}) : null);
    for (const {el,w,h} of sizes) {
      setPx(el,'--ft-select-x',vp.left + (right ? gap : Math.max(gap,vp.width-gap-w)));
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
    handle.removeAttribute('data-ft-pending');
    reservePanel(null);
    if (openedForSelection && open()) closePanel();
    openedForSelection = false;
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
    toggle() { openedForSelection = active && folded && !open(); },
    closed() { openedForSelection = false; schedule(); },
    destroy() {
      openedForSelection = false;
      clear();
      doc.removeEventListener('selectionchange',changed);
      doc.removeEventListener('click',onChatClick,true);
      handle.removeEventListener('pointerdown',preserve,true);
      handle.removeEventListener('touchend',preserve);
      style.remove();
    }
  };
}
