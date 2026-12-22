// Only detach native button boxes. Keep row IDs, sorting and group UI intact.
const KEY = '__freesiaScopedPanelLite1';
const PREF = 'scopedRegexLite';
const MIN = 100;

export function createRegexPanelLite({ win, settingsStore, changed = () => {} }) {
  let engine, count = 0, destroyed = false, notice = '';
  function publish(n = 0) {
    count = n;
    if (!destroyed) changed();
  }
  function stop() {
    const current = engine;
    engine = null;
    current?.dispose();
    if (win[KEY] === current) delete win[KEY];
    publish();
  }
  function enable(value, persist = true) {
    if (destroyed) return;
    notice = '';
    if (!value) {
      if (persist) settingsStore?.set(PREF, false);
      stop();
      return;
    }
    if (engine) return;
    if (win[KEY] || win.__freesiaScopedPanelAB1) {
      notice = '请先关闭独立轻量版及对照脚本，再开启此项。';
      win.toastr?.info?.(notice);
      publish();
      return;
    }
    try {
      engine = start(win, publish, () => {
        notice = '已暂停，请检查独立脚本或面板兼容性。';
        stop();
      }, persist ? 0 : 700);
      win[KEY] = engine;
      if (persist) settingsStore?.set(PREF, true);
      publish();
    } catch {
      notice = '当前环境未能启动正则列表轻量化。';
      stop();
    }
  }
  return {
    boot() { if (settingsStore?.get(PREF, false) === true) enable(true, false); },
    setEnabled: enable,
    enabled: () => !!engine,
    status: () => notice || (engine ? `当前移开 ${count} 行按钮区，进入正则管理时还原。` : '未开启'),
    destroy() { destroyed = true; stop(); },
  };
}

function start(W, publish, interrupted, delay) {
  const D = W.document;
  const by = id => D.getElementById(id);
  const events = new W.AbortController(), opts = {capture:true,signal:events.signal};
  const parked = new Map(), subscriptions = [];
  let list, panel, drawer, content, icon, root, timer, stopped = false;
  let tries = 0, es;
  let lastCount = 0;
  function status() {
    if (!stopped && lastCount !== parked.size) {
      lastCount = parked.size;
      publish(lastCount);
    }
  }

  // Never replace, move or sort a row. A marker belongs to one original parent only.
  function putBack(row, record) {
    parked.delete(row);
    const {mark, box, id} = record;
    if (mark.parentNode !== row) return;
    if (row.id !== id || box.parentNode || row.querySelector('.disable_regex')) {
      mark.remove();
      return;
    }
    mark.replaceWith(box);
  }
  function restore() {
    if (!parked.size) return;
    for (const [row, record] of parked) putBack(row, record);
    status();
  }
  function schedule(delay = 550) {
    W.clearTimeout(timer);
    if (!stopped) timer = W.setTimeout(() => {
      try { settle(); } catch { interrupted(); }
    }, delay);
  }
  function show() {
    if (stopped) return;
    try { restore(); schedule(850); } catch { interrupted(); }
  }
  function isOpenPanel() {
    return panel?.classList.contains('openDrawer') || panel?.classList.contains('pinnedOpen');
  }
  function folded() {
    return icon?.classList.contains('down') && !icon.classList.contains('up');
  }
  const layoutObserver = new W.MutationObserver(() => {
    if (stopped) return;
    if (isOpenPanel() && !folded()) show();
    else schedule();
  });
  const rowObserver = new W.MutationObserver(records => {
    if (stopped) return;
    // A grouping pass can move the same rows to different parents. Recheck
    // after it finishes, without mutating an unchanged group a second time.
    if (records.some(r => r.type === 'childList')) schedule();
  });
  function bindList(next) {
    const parent = by('rm_extensions_block');
    const holder = next?.closest('#regex_container');
    const inner = next?.closest('.inline-drawer');
    const body = next?.closest('.inline-drawer-content');
    const arrow = inner?.querySelector('.inline-drawer-toggle .inline-drawer-icon');
    if (list === next && root === holder && panel === parent && drawer === inner &&
        content === body && icon === arrow) return;
    layoutObserver.disconnect();
    rowObserver.disconnect();
    restore();
    list = next; root = holder; panel = parent; drawer = inner; content = body; icon = arrow;
    if (!list) return;
    rowObserver.observe(list,{childList:true,subtree:true});
    // Watch direct ancestors for replacement only, never observe the chat or body.
    for (let n = list.parentElement; n && n !== D.body; n = n.parentElement) {
      rowObserver.observe(n,{childList:true});
      if (n === panel || n === root) break;
    }
    for (const node of new Set([panel,icon,content,drawer,root,list])) {
      if (node) layoutObserver.observe(node,{attributes:true,attributeFilter:['class','style','hidden','aria-expanded']});
    }
  }
  function findBox(row) {
    const check = row.querySelector('input.disable_regex');
    if (!row.id || !check || check.closest('.regex-script-label') !== row) return;
    let box = check;
    while (box.parentElement && box.parentElement !== row) box = box.parentElement;
    if (box.parentElement !== row || !box.querySelector('.regex_script_buttons') ||
        !box.querySelector('.edit_existing_regex') || !box.querySelector('.delete_regex') ||
        box.querySelector('.regex_bulk_checkbox,.regex_script_name,.regex-script-label,iframe,script,textarea,video,audio,canvas,[contenteditable]')) return;
    return box;
  }
  function bindHost() {
    const c = W.SillyTavern?.getContext?.();
    if (!c?.eventSource?.on || es === c.eventSource) return;
    unbindHost();
    es = c.eventSource;
    for (const key of ['CHAT_CHANGED','APP_READY','CHARACTER_DELETED']) {
      const name = (c.eventTypes || c.event_types)?.[key];
      if (!name) continue;
      const fn = () => { tries=0; schedule(); };
      const off = es.on(name,fn);
      subscriptions.push(typeof off === 'function' ? off : () => (es.off || es.removeListener)?.call(es,name,fn));
    }
  }
  function unbindHost() {
    for (const off of subscriptions.splice(0)) { try {off();} catch {} }
    es = null;
  }
  function settle() {
    if (stopped) return;
    if (W.__freesiaScopedPanelAB1) { interrupted(); return; }
    bindHost();
    bindList(by('saved_scoped_scripts'));
    if (!list && tries++ < 15) schedule(1000);
    if (!list) return;
    if (!root || !panel || !panel.contains(list) || !root.contains(list) ||
        (isOpenPanel() && !folded()) || list.getClientRects().length ||
        list.contains(D.activeElement) || by('regex_bulk_edit')?.checked ||
        list.querySelector('.regex_bulk_checkbox:checked,.ui-sortable-helper,.ui-sortable-placeholder,input[name="regex_expand"]:checked')) {
      restore();
      return;
    }
    for (const [row, record] of parked) {
      if (!list.contains(row) || record.mark.parentNode !== row || record.id !== row.id) putBack(row,record);
    }
    const rows = list.querySelectorAll('.regex-script-label');
    if (rows.length < MIN) {restore();status();return;}
    for (const row of rows) {
      if (parked.has(row)) continue;
      const box = findBox(row);
      if (!box) continue;
      const mark = D.createComment('ft-regex-lite');
      parked.set(row,{id:row.id,box,mark});
      box.replaceWith(mark);
    }
    rowObserver.takeRecords();
    status();
  }
  function intent(event) {
    if (stopped) return;
    const target = event.target;
    if (!list?.isConnected) { if (target?.closest?.("#extensions-settings-button")) schedule(); return; }
    if (!parked.size) return;
    if (root?.contains(target) || drawer?.contains(target) ||
        (!folded() && target?.closest?.('#extensions-settings-button > .drawer-toggle'))) show();
  }
  function dispose() {
    if (stopped) return;
    stopped = true;
    events.abort();
    W.clearTimeout(timer);
    rowObserver.disconnect();
    layoutObserver.disconnect();
    unbindHost();
    restore();
  }
  for (const type of ['pointerdown','click','focusin','inline-drawer-toggle']) W.addEventListener(type,intent,opts);
  schedule(delay);
  return { dispose, stop: interrupted };
}
