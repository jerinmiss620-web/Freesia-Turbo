// Freesia Turbo · modules/editor-performance.js (v1.3.16)
// 大文本编辑器与聊天底栏两级防卡顿：
//   - 代码/正则/大弹窗编辑框（>= 16 KB）：关闭折行、拼写检查与自动伸缩，保留原生输入、撤销与 Vue 双向绑定
//   - 聊天底栏 (#send_textarea) 与楼层编辑框 (.edit_textarea)：
//       * 一级防护（>= 4,000 字）：保留自动换行，关闭拼检与自动撑高，开启文字极速渲染通道，并在非 / 命令时隔离冗余 click/mouseup/keyup/selectionchange 扫描
//       * 二级防护（>= 32,768 字，如 285 KB JSON 报告）：自动切入「极速不折行」并隔离超巨量实时 input 扫描，消除光标定位与 Ctrl+A 全选冻死；
//         同时在底栏上方浮现轻量工具条，支持一键切回自动换行或一键清空，发完/删短即刻还原原生状态。

export const LARGE_TEXT = 16_384;
export const CHAT_LARGE_TEXT = 4_000;
export const CHAT_HUGE_TEXT = 32_768;

const CODE_SELECTOR = [
  'textarea.regex_replace_string', 'textarea.regex_trim_strings',
  'textarea#regex_test_input', 'textarea#regex_test_output',
  '.TH-script-editor-container textarea', '.TH-popup textarea.text_pole',
  'dialog.popup textarea.text_pole',
].join(',');

const CHAT_SELECTOR = 'textarea#send_textarea,textarea.edit_textarea';

const CODE_CLASS = 'lt-editor-large';
const CHAT_CLASS = 'lt-editor-chat-large';
const CHAT_NOWRAP_CLASS = 'lt-editor-chat-nowrap';
const CHAT_BAR_ID = 'freesia-turbo-chat-large-bar';

const CODE_ATTRIBUTES = { wrap: 'off', spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' };
const CHAT_ATTRIBUTES = { spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off', autocomplete: 'off' };

const INPUT_LISTENER_HINTS = [
  { re: /autoResize|doTextareaAutosize|scrollHeight|setSendFormHeight/i, label: '酒馆原生自动撑高 (Autosize)' },
  { re: /slash|SlashCommand|autocomplete|autoComplete|getSlashCommands/i, label: '斜杠命令 / 宏补全扫描' },
  { re: /token|tokenizer|countTokens|tokenCount/i, label: '实时 Token / 字数统计' },
  { re: /draft|saveDraft|localStorage|sessionStorage/i, label: '输入草稿实时保存' },
  { re: /TavernHelper|酒馆助手|triggerSlash|eventEmit/i, label: '酒馆助手 / 脚本输入监听' },
  { re: /regex|getRegexedString/i, label: '正则相关输入监听' },
  { re: /translate|翻译/i, label: '翻译扩展输入监听' },
];

function getSTContext() {
  try {
    return window.SillyTavern?.getContext?.() || null;
  } catch (_) {
    return null;
  }
}

function classifyElementMode(element) {
  if (!(element instanceof HTMLTextAreaElement)) return null;
  if (element.matches(CHAT_SELECTOR)) {
    return {
      mode: 'chat',
      threshold: CHAT_LARGE_TEXT,
      className: CHAT_CLASS,
      attributes: CHAT_ATTRIBUTES,
    };
  }
  if (element.matches(CODE_SELECTOR)) {
    return {
      mode: 'code',
      threshold: LARGE_TEXT,
      className: CODE_CLASS,
      attributes: CODE_ATTRIBUTES,
    };
  }
  return null;
}

export function createEditorPerformance({ onStatusChange } = {}) {
  let active = false, events, observer, style;
  const owned = new Map(); // HTMLTextAreaElement -> { mode, className, attributesConfig, classPresent, attributes, nowrapApplied, origWrapAttr, userWrapOverride }
  let protectedTotal = 0;
  let chatProtectedTotal = 0;
  let chatHugeAutoNoWrapTotal = 0;
  let shieldedEventsTotal = 0;
  let lastChatPaste = null; // { targetId, chars, paintMs, nowrap, at }
  let stMsgSentUnsub = null;
  let chatBarEl = null;
  const pendingTimers = new Set();

  function emitChange() {
    try { onStatusChange?.(); } catch (_) {}
  }

  function scheduleTimer(fn, ms) {
    const id = window.setTimeout(() => {
      pendingTimers.delete(id);
      if (active) fn();
    }, ms);
    pendingTimers.add(id);
    return id;
  }

  function clearPendingTimers() {
    for (const id of pendingTimers) window.clearTimeout(id);
    pendingTimers.clear();
  }

  function applyNowrapState(element, meta, enableNowrap) {
    const want = Boolean(enableNowrap);
    if (want === Boolean(meta.nowrapApplied)) return;
    if (want) {
      meta.origWrapAttr = element.getAttribute('wrap');
      element.setAttribute('wrap', 'off');
      element.classList.add(CHAT_NOWRAP_CLASS);
      meta.nowrapApplied = true;
    } else {
      element.classList.remove(CHAT_NOWRAP_CLASS);
      if (element.getAttribute('wrap') === 'off') {
        if (meta.origWrapAttr === null || meta.origWrapAttr === undefined) element.removeAttribute('wrap');
        else element.setAttribute('wrap', meta.origWrapAttr);
      }
      meta.nowrapApplied = false;
    }
  }

  function removeChatBar() {
    if (chatBarEl) {
      try { chatBarEl.remove(); } catch (_) {}
      chatBarEl = null;
    }
    const stray = document.getElementById(CHAT_BAR_ID);
    if (stray) {
      try { stray.remove(); } catch (_) {}
    }
  }

  function syncChatBar() {
    if (!active) {
      removeChatBar();
      return;
    }
    const sendEl = document.getElementById('send_textarea');
    const meta = sendEl ? owned.get(sendEl) : null;
    if (!sendEl || !sendEl.isConnected || !meta || meta.mode !== 'chat') {
      removeChatBar();
      return;
    }

    if (!chatBarEl || !chatBarEl.isConnected) {
      removeChatBar();
      const bar = document.createElement('div');
      bar.id = CHAT_BAR_ID;
      bar.className = 'ft-chat-large-bar';
      bar.innerHTML = `
        <span class="ft-clb-text"></span>
        <button type="button" class="ft-clb-btn ft-clb-toggle-wrap"></button>
        <button type="button" class="ft-clb-btn ft-clb-clear">一键清空</button>
      `;
      bar.querySelector('.ft-clb-toggle-wrap')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const el = document.getElementById('send_textarea');
        const m = el ? owned.get(el) : null;
        if (!el || !m) return;
        const nextNowrap = !m.nowrapApplied;
        m.userWrapOverride = nextNowrap ? 'nowrap' : 'wrap';
        applyNowrapState(el, m, nextNowrap);
        syncChatBar();
        emitChange();
      });
      bar.querySelector('.ft-clb-clear')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const el = document.getElementById('send_textarea');
        if (!el) return;
        el.value = '';
        restore(el);
        try {
          el.dispatchEvent(new Event('input', { bubbles: true }));
        } catch (_) {}
        try { el.focus(); } catch (_) {}
      });
      document.body?.appendChild(bar);
      chatBarEl = bar;
    }

    const chars = sendEl.value?.length || 0;
    const textEl = chatBarEl.querySelector('.ft-clb-text');
    const wrapBtn = chatBarEl.querySelector('.ft-clb-toggle-wrap');
    if (textEl) {
      const modeTxt = meta.nowrapApplied ? '极速不折行' : '保留换行';
      const shieldTxt = sendEl.value.trimStart().startsWith('/') ? '命令模式' : '已隔离后台扫描';
      textEl.textContent = `📝 大文本防护 · ${chars.toLocaleString()} 字 · ${modeTxt}（${shieldTxt}）`;
    }
    if (wrapBtn) {
      wrapBtn.textContent = meta.nowrapApplied ? '切回自动换行' : '切极速不折行';
      wrapBtn.title = meta.nowrapApplied
        ? '恢复软折行显示（几十万字超大文本下点光标/全选会明显变慢）'
        : '关闭软折行改为横向滚动，几十万字超大文本点光标与全选可秒响应';
    }

    try {
      const rect = sendEl.getBoundingClientRect?.();
      if (rect && rect.height > 0 && typeof window.innerHeight === 'number') {
        const bottomPx = Math.max(72, Math.min(window.innerHeight - 54, Math.round(window.innerHeight - rect.top + 6)));
        chatBarEl.style.bottom = `${bottomPx}px`;
      }
    } catch (_) {}
  }

  function restore(element, rebind = true) {
    const original = owned.get(element);
    if (!original) return;
    if (original.nowrapApplied) {
      applyNowrapState(element, original, false);
    }
    if (!original.classPresent) element.classList.remove(original.className);
    for (const [key, value] of Object.entries(original.attributesConfig)) {
      // Do not overwrite a newer choice made by the host or another plugin.
      if (element.getAttribute(key) !== value) continue;
      if (original.attributes[key] === null) element.removeAttribute(key);
      else element.setAttribute(key, original.attributes[key]);
    }
    owned.delete(element);
    if (rebind) watchEditorRemoval();
    if (element.id === 'send_textarea') syncChatBar();
    emitChange();
  }

  function prepare(element, length = element?.value?.length) {
    if (!active) return;
    if (element?.isConnected === false) {
      restore(element);
      return;
    }
    const spec = classifyElementMode(element);
    if (!spec) return;
    const len = typeof length === 'number' ? length : (element.value?.length || 0);
    if (len < spec.threshold) {
      restore(element);
      return;
    }

    let meta = owned.get(element);
    if (!meta) {
      meta = {
        mode: spec.mode,
        className: spec.className,
        attributesConfig: spec.attributes,
        classPresent: element.classList.contains(spec.className),
        attributes: Object.fromEntries(Object.keys(spec.attributes).map((key) => [key, element.getAttribute(key)])),
        nowrapApplied: false,
        origWrapAttr: element.getAttribute('wrap'),
        userWrapOverride: null,
      };
      owned.set(element, meta);
      watchEditorRemoval();
      for (const [key, value] of Object.entries(spec.attributes)) element.setAttribute(key, value);
      element.classList.add(spec.className);
      protectedTotal += 1;
      if (spec.mode === 'chat') chatProtectedTotal += 1;
    }

    if (spec.mode === 'chat') {
      const shouldAutoNowrap = len >= CHAT_HUGE_TEXT;
      const wantNowrap =
        meta.userWrapOverride === 'nowrap'
          ? true
          : meta.userWrapOverride === 'wrap'
            ? false
            : shouldAutoNowrap;
      const prevNowrap = meta.nowrapApplied;
      applyNowrapState(element, meta, wantNowrap);
      if (!prevNowrap && meta.nowrapApplied && meta.userWrapOverride === null) {
        chatHugeAutoNoWrapTotal += 1;
      }
      if (element.id === 'send_textarea') syncChatBar();
    }
    emitChange();
  }

  // Watch only direct ancestors of protected editors. Chat insertions never
  // trigger descendant queries. Rebind after a move without retaining old paths.
  function watchEditorRemoval() {
    if (!active) return;
    observer?.disconnect();
    // A second input can arrive before the first removal notification is delivered.
    for (const element of [...owned.keys()]) {
      if (!element.isConnected || !classifyElementMode(element)) restore(element, false);
    }
    if (!owned.size) return;
    observer ??= new MutationObserver((records) => {
      if (!active || !records.some(record => record.removedNodes.length)) return;
      watchEditorRemoval();
    });
    for (const el of owned.keys()) {
      for (let parent = el.parentNode; parent; parent = parent.parentNode) {
        observer.observe(parent, { childList: true });
      }
    }
  }

  function scan(node) {
    for (const el of node.querySelectorAll(`${CHAT_SELECTOR},${CODE_SELECTOR}`)) prepare(el);
  }

  function isAutocompletePopupOpen() {
    try {
      const el = document.querySelector?.('.autoComplete_list:not([hidden]), #send_form .autocomplete:not([hidden])');
      if (!el) return false;
      return el.style?.display !== 'none';
    } catch (_) {
      return false;
    }
  }

  function shouldShieldChatInteraction(element) {
    if (!active || !(element instanceof HTMLTextAreaElement)) return false;
    if (element.id !== 'send_textarea') return false;
    const meta = owned.get(element);
    if (!meta || meta.mode !== 'chat') return false;
    // 保留 / 斜杠命令补全能力，仅隔离普通长文本与 JSON/报告粘贴
    if (String(element.value || '').trimStart().startsWith('/')) return false;
    if (isAutocompletePopupOpen()) return false;
    return true;
  }

  function shieldChatPointerOrKeyEvent(event) {
    const el = event.target;
    if (!shouldShieldChatInteraction(el)) return;
    if (event.type === 'keyup' && (event.key === 'Enter' || event.key === 'Escape')) return;
    // 仅阻断后台冗余 JS 扫描，绝不调用 preventDefault()：
    // 浏览器原生的点击定位光标、拖选、Ctrl+A、复制粘贴、撤销全部保持原生工作。
    event.stopImmediatePropagation();
    shieldedEventsTotal += 1;
  }

  function shieldChatSelectionChange(event) {
    const activeEl = document.activeElement;
    if (!shouldShieldChatInteraction(activeEl)) return;
    event.stopImmediatePropagation();
    shieldedEventsTotal += 1;
  }

  function measureChatPastePaint(element, expectedChars) {
    const t0 = typeof performance?.now === 'function' ? performance.now() : Date.now();
    const finish = () => {
      if (!active) return;
      const t1 = typeof performance?.now === 'function' ? performance.now() : Date.now();
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const meta = owned.get(element);
      lastChatPaste = {
        targetId: element.id || 'edit_textarea',
        chars: element.value?.length || expectedChars,
        paintMs: Number(Math.max(0, t1 - t0).toFixed(1)),
        nowrap: Boolean(meta?.nowrapApplied),
        at: `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
      };
      prepare(element);
      emitChange();
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => scheduleTimer(finish, 0));
      });
    } else {
      scheduleTimer(finish, 16);
    }
  }

  function beforeInsert(event) {
    const element = event.target;
    const spec = classifyElementMode(element);
    if (!spec || element.readOnly || element.disabled) return;
    const inserted = event.clipboardData?.getData('text/plain')
      ?? event.dataTransfer?.getData('text/plain') ?? event.data;
    if (typeof inserted !== 'string') return;
    const selStart = typeof element.selectionStart === 'number' ? element.selectionStart : element.value.length;
    const selEnd = typeof element.selectionEnd === 'number' ? element.selectionEnd : element.value.length;
    const length = element.value.length - Math.max(0, selEnd - selStart) + inserted.length;
    if (length >= spec.threshold) {
      prepare(element, length);
      if (spec.mode === 'chat' && event.type === 'paste') {
        measureChatPastePaint(element, length);
      }
    }
  }

  function onInputCapture(event) {
    const el = event.target;
    if (!(el instanceof HTMLTextAreaElement)) return;
    prepare(el);
    // 超巨量文本 (>= 32 KB) 编辑时，隔离后续后台同步 input 扫描（autosize/补全/全文正则），
    // 发送时酒馆直接读取 #send_textarea.value，不影响发送内容。
    if (shouldShieldChatInteraction(el) && (el.value?.length || 0) >= CHAT_HUGE_TEXT) {
      event.stopImmediatePropagation();
      shieldedEventsTotal += 1;
    }
  }

  function scheduleSendBoxRecheck() {
    const sendEl = document.getElementById('send_textarea');
    if (!sendEl || !owned.has(sendEl)) return;
    scheduleTimer(() => {
      const el = document.getElementById('send_textarea');
      if (el) prepare(el);
    }, 0);
    scheduleTimer(() => {
      const el = document.getElementById('send_textarea');
      if (el) prepare(el);
    }, 120);
  }

  function bindMessageSentWatcher() {
    unbindMessageSentWatcher();
    const ctx = getSTContext();
    const es = ctx?.eventSource;
    const ev = ctx?.event_types?.MESSAGE_SENT || 'message_sent';
    if (!es || typeof es.on !== 'function') return;
    const handler = () => scheduleSendBoxRecheck();
    const unsub = es.on(ev, handler);
    stMsgSentUnsub = () => {
      if (typeof unsub === 'function') {
        try { unsub(); } catch (_) {}
      } else {
        const off = es.removeListener || es.off;
        if (typeof off === 'function') {
          try { off.call(es, ev, handler); } catch (_) {}
        }
      }
    };
  }

  function unbindMessageSentWatcher() {
    if (typeof stMsgSentUnsub === 'function') {
      try { stMsgSentUnsub(); } catch (_) {}
      stMsgSentUnsub = null;
    }
  }

  function inspectChatInputListeners() {
    const el = document.getElementById('send_textarea');
    if (!el) return { found: false, listeners: [], total: 0, note: '当前页面未找到 #send_textarea 输入框' };
    const jq = window.jQuery || window.$;
    const out = [];
    const seen = new Set();

    const collectFromNode = (node, scopeLabel, onlyTargetingSend) => {
      if (!jq?._data || !node) return;
      let evObj = null;
      try { evObj = jq._data(node, 'events'); } catch (_) {}
      if (!evObj) return;
      for (const evType of ['input', 'paste', 'keyup', 'click', 'mouseup', 'change']) {
        const list = Array.isArray(evObj[evType]) ? evObj[evType] : [];
        for (const item of list) {
          if (!item || typeof item.handler !== 'function') continue;
          if (onlyTargetingSend) {
            const sel = String(item.selector || '');
            if (!sel.includes('send_textarea')) continue;
          }
          let src = '';
          try { src = Function.prototype.toString.call(item.handler); } catch (_) {}
          const compact = src.replace(/\s+/g, ' ').trim();
          const fnName = String(item.handler.name || '(anonymous)');
          const key = `${evType}|${scopeLabel}|${fnName}|${compact.slice(0, 80)}`;
          if (seen.has(key)) continue;
          seen.add(key);

          const hints = [];
          for (const h of INPUT_LISTENER_HINTS) {
            if (h.re.test(compact) || h.re.test(fnName)) hints.push(h.label);
          }
          out.push({
            eventType: evType,
            scope: scopeLabel,
            namespace: String(item.namespace || ''),
            selector: String(item.selector || ''),
            fnName,
            guess: hints.length ? hints.join(' / ') : (item.namespace ? `命名空间: ${item.namespace}` : `函数: ${fnName}`),
            snippet: compact.slice(0, 120),
          });
        }
      }
    };

    collectFromNode(el, '#send_textarea 直绑', false);
    collectFromNode(document, 'document 委托', true);
    collectFromNode(document.body, 'body 委托', true);

    const meta = owned.get(el);
    return {
      found: true,
      currentChars: el.value?.length || 0,
      isProtectedNow: Boolean(meta),
      isNowrapNow: Boolean(meta?.nowrapApplied),
      shieldedEventsTotal,
      lastChatPaste: lastChatPaste ? { ...lastChatPaste } : null,
      total: out.length,
      listeners: out,
      note: '仅统计通过 jQuery 挂载在 #send_textarea（及委托）上的输入与光标监听；原生 addEventListener 无法被 JS 枚举。',
    };
  }

  function stop() {
    if (!active && owned.size === 0 && !style && !chatBarEl) return;
    active = false;
    clearPendingTimers();
    unbindMessageSentWatcher();
    events?.abort();
    events = null;
    observer?.disconnect();
    observer = null;
    for (const element of Array.from(owned.keys())) restore(element);
    removeChatBar();
    style?.remove();
    style = null;
    emitChange();
  }

  return {
    start(signal) {
      if (active || signal?.aborted) return;
      active = true;
      events = new AbortController();
      style = document.createElement('style');
      style.dataset.ltEditorPerformance = '';
      style.textContent = `textarea.${CODE_CLASS} {
        white-space: pre !important; overflow-wrap: normal !important;
        word-break: normal !important; overflow: auto !important;
        field-sizing: fixed !important; text-shadow: none !important;
        text-rendering: optimizeSpeed !important; font-kerning: none !important;
        font-variant-ligatures: none !important;
        height: clamp(8rem, 32vh, 24rem); max-height: 70vh !important;
        min-width: 0; max-width: 100%; tab-size: 4;
      }
      textarea#send_textarea.${CHAT_CLASS} {
        field-sizing: fixed !important;
        height: clamp(6.5rem, 24vh, 14rem) !important;
        min-height: 5.5rem !important;
        max-height: 36vh !important;
        overflow-y: auto !important;
        resize: none !important;
        transition: none !important;
        animation: none !important;
        text-shadow: none !important;
        text-rendering: optimizeSpeed !important;
        font-kerning: none !important;
        font-variant-ligatures: none !important;
        letter-spacing: normal !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        contain: layout style;
        overscroll-behavior: contain;
      }
      textarea.edit_textarea.${CHAT_CLASS} {
        field-sizing: fixed !important;
        height: clamp(10rem, 36vh, 24rem) !important;
        max-height: 55vh !important;
        overflow-y: auto !important;
        resize: none !important;
        transition: none !important;
        animation: none !important;
        text-shadow: none !important;
        text-rendering: optimizeSpeed !important;
        font-kerning: none !important;
        font-variant-ligatures: none !important;
        letter-spacing: normal !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        contain: layout style;
        overscroll-behavior: contain;
      }
      textarea#send_textarea.${CHAT_NOWRAP_CLASS},
      textarea.edit_textarea.${CHAT_NOWRAP_CLASS} {
        white-space: pre !important;
        overflow-wrap: normal !important;
        word-break: normal !important;
        overflow: auto !important;
      }
      #${CHAT_BAR_ID} {
        position: fixed;
        left: 50%;
        bottom: 120px;
        transform: translateX(-50%);
        z-index: 4104;
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        max-width: calc(100vw - 20px);
        padding: 5px 10px;
        border-radius: 10px;
        border: 1px solid var(--SmartThemeBorderColor, rgba(127, 127, 127, .35));
        background: rgb(from var(--SmartThemeBlurTintColor, #25252b) r g b / 1);
        color: var(--SmartThemeBodyColor, #f4f4f5);
        box-shadow: 0 1px 2px rgba(0, 0, 0, .28);
        font-family: var(--mainFontFamily, -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif);
        font-size: 12px;
        line-height: 1.4;
      }
      #${CHAT_BAR_ID} .ft-clb-btn {
        border: 0;
        border-radius: 6px;
        padding: 3px 8px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        background: rgba(127, 127, 127, .22);
        color: inherit;
        white-space: nowrap;
      }
      #${CHAT_BAR_ID} .ft-clb-btn:hover {
        background: rgba(127, 127, 127, .34);
      }`;
      document.head.append(style);
      const options = { capture: true, signal: events.signal };
      document.addEventListener('paste', beforeInsert, options);
      document.addEventListener('beforeinput', beforeInsert, options);
      document.addEventListener('input', onInputCapture, options);
      document.addEventListener('change', (event) => prepare(event.target), options);
      document.addEventListener('cut', (event) => {
        const el = event.target;
        if (el instanceof HTMLTextAreaElement && owned.has(el)) {
          scheduleTimer(() => prepare(el), 0);
        }
      }, options);
      document.addEventListener('focusin', (event) => prepare(event.target), options);
      // 隔离大文本状态下的冗余光标/全选后台 JS 扫描（绝不 preventDefault）
      document.addEventListener('click', shieldChatPointerOrKeyEvent, options);
      document.addEventListener('mouseup', shieldChatPointerOrKeyEvent, options);
      document.addEventListener('keyup', shieldChatPointerOrKeyEvent, options);
      document.addEventListener('selectionchange', shieldChatSelectionChange, options);
      document.addEventListener('keydown', (event) => {
        if (event.target?.id === 'send_textarea' && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          scheduleSendBoxRecheck();
        }
      }, options);
      document.addEventListener('click', (event) => {
        if (event.target?.closest?.('#send_but')) {
          scheduleSendBoxRecheck();
        }
      }, options);

      bindMessageSentWatcher();

      // Dynamically mounted editors are prepared by delegated focus/input/paste.
      document.addEventListener('toggle', ({target}) => {
        if (target?.open && target.matches?.('dialog.popup')) scan(target);
      }, options);
      scan(document.body);
      signal?.addEventListener('abort', stop, { once: true });
      emitChange();
    },
    stop,
    rescan: () => { if (active && document.body) scan(document.body); },
    inspectChatInputListeners,
    status: () => {
      let chatEditors = 0;
      let chatNowrapEditors = 0;
      for (const meta of owned.values()) {
        if (meta.mode === 'chat') {
          chatEditors += 1;
          if (meta.nowrapApplied) chatNowrapEditors += 1;
        }
      }
      return {
        active,
        editors: owned.size,
        chatEditors,
        chatNowrapEditors,
        protectedTotal,
        chatProtectedTotal,
        chatHugeAutoNoWrapTotal,
        shieldedEventsTotal,
        thresholdBytes: LARGE_TEXT,
        chatThresholdChars: CHAT_LARGE_TEXT,
        chatHugeThresholdChars: CHAT_HUGE_TEXT,
        lastChatPaste: lastChatPaste ? { ...lastChatPaste } : null,
      };
    },
  };
}

export function createEditorPerformanceController({ settingsStore } = {}) {
  const WIN = window;
  const STORAGE_KEY = 'freesia-turbo-01-opt-editor-perf';
  const DEFAULTS = { enabled: false };
  const listeners = new Set();

  function loadPrefs() {
    if (settingsStore) {
      const saved = settingsStore.get('editorPerf');
      if (saved && typeof saved === 'object') return { ...DEFAULTS, ...saved };
    }
    try {
      const raw = WIN.localStorage?.getItem(STORAGE_KEY);
      if (raw) {
        const obj = JSON.parse(raw);
        if (obj && typeof obj === 'object') return { ...DEFAULTS, ...obj };
      }
    } catch (_) {}
    return { ...DEFAULTS };
  }

  const prefs = loadPrefs();
  function savePrefs() {
    if (settingsStore) settingsStore.set('editorPerf', { ...prefs });
    try { WIN.localStorage?.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch (_) {}
  }

  function notify() {
    for (const fn of listeners) {
      try { fn(); } catch (_) {}
    }
  }

  const engine = createEditorPerformance({ onStatusChange: notify });
  let booted = false;

  function applyState() {
    if (prefs.enabled) {
      if (document.body) engine.start();
      else document.addEventListener('DOMContentLoaded', () => { if (prefs.enabled) engine.start(); }, { once: true });
    } else {
      engine.stop();
    }
    notify();
  }

  return {
    prefs,
    boot() {
      if (booted) return;
      booted = true;
      applyState();
    },
    destroy() {
      booted = false;
      engine.stop();
    },
    setEnabled(val) {
      prefs.enabled = Boolean(val);
      savePrefs();
      applyState();
    },
    rescan: () => engine.rescan(),
    inspectChatInputListeners: () => engine.inspectChatInputListeners(),
    status: () => engine.status(),
    getUiSnapshot: () => ({
      prefs: { ...prefs },
      stats: engine.status(),
    }),
    onChange: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
