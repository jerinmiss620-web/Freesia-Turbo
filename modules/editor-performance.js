// Freesia Turbo · modules/editor-performance.js (v1.2.3)
// 大文本编辑器防卡顿：保留原生编辑、撤销与框架输入事件，仅在超长文本(>=16KB)时限制浏览器折行、拼写检查与自动伸缩布局开销

export const LARGE_TEXT = 16_384;
const SELECTOR = [
  'textarea.regex_replace_string', 'textarea.regex_trim_strings',
  'textarea#regex_test_input', 'textarea#regex_test_output',
  '.TH-script-editor-container textarea', '.TH-popup textarea.text_pole',
  'dialog.popup textarea.text_pole',
].join(',');
const CLASS = 'lt-editor-large';
const ATTRIBUTES = { wrap: 'off', spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' };

export function createEditorPerformance({ onStatusChange } = {}) {
  let active = false, events, observer, style;
  const owned = new Map();
  let protectedTotal = 0;

  function emitChange() {
    try { onStatusChange?.(); } catch (_) {}
  }

  function restore(element) {
    const original = owned.get(element);
    if (!original) return;
    if (!original.classPresent) element.classList.remove(CLASS);
    for (const [key, value] of Object.entries(ATTRIBUTES)) {
      // Do not overwrite a newer choice made by the host or another plugin.
      if (element.getAttribute(key) !== value) continue;
      if (original.attributes[key] === null) element.removeAttribute(key);
      else element.setAttribute(key, original.attributes[key]);
    }
    owned.delete(element);
    emitChange();
  }

  function prepare(element, length = element?.value?.length) {
    if (!(element instanceof HTMLTextAreaElement) || !element.matches(SELECTOR)) return;
    if (length < LARGE_TEXT) { restore(element); return; }
    if (owned.has(element)) return;
    owned.set(element, {
      classPresent: element.classList.contains(CLASS),
      attributes: Object.fromEntries(Object.keys(ATTRIBUTES).map((key) => [key, element.getAttribute(key)])),
    });
    for (const [key, value] of Object.entries(ATTRIBUTES)) element.setAttribute(key, value);
    element.classList.add(CLASS);
    protectedTotal += 1;
    emitChange();
  }

  function scan(node) {
    if (!(node instanceof Element)) return;
    if (node.closest('#chat')) return;
    if (node.matches(SELECTOR)) prepare(node);
    for (const element of node.querySelectorAll(SELECTOR)) prepare(element);
  }

  function beforeInsert(event) {
    const element = event.target;
    if (!(element instanceof HTMLTextAreaElement) || !element.matches(SELECTOR) || element.readOnly || element.disabled) return;
    const inserted = event.clipboardData?.getData('text/plain')
      ?? event.dataTransfer?.getData('text/plain') ?? event.data;
    if (typeof inserted !== 'string') return;
    // Activate before native insertion forces layout. Never preventDefault or
    // synthesize input: Vue v-model, selection replacement and undo stay native.
    const length = element.value.length - (element.selectionEnd - element.selectionStart) + inserted.length;
    if (length >= LARGE_TEXT) prepare(element, length);
  }

  function stop() {
    if (!active && owned.size === 0 && !style) return;
    active = false;
    events?.abort();
    events = null;
    observer?.disconnect();
    observer = null;
    for (const element of Array.from(owned.keys())) restore(element);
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
      style.textContent = `textarea.${CLASS} {
        white-space: pre !important; overflow-wrap: normal !important;
        word-break: normal !important; overflow: auto !important;
        field-sizing: fixed !important; text-shadow: none !important;
        height: clamp(8rem, 32vh, 24rem); max-height: 70vh !important;
        min-width: 0; max-width: 100%; tab-size: 4;
      }`;
      document.head.append(style);
      const options = { capture: true, signal: events.signal };
      document.addEventListener('paste', beforeInsert, options);
      document.addEventListener('beforeinput', beforeInsert, options);
      document.addEventListener('input', (event) => prepare(event.target), options);
      document.addEventListener('focusin', (event) => prepare(event.target), options);
      observer = new MutationObserver((records) => {
        for (const record of records) {
          // Native regex output is written with .text(), not input.
          if (record.target instanceof HTMLTextAreaElement) prepare(record.target);
          for (const node of record.addedNodes) scan(node);
        }
        for (const element of Array.from(owned.keys())) if (!element.isConnected) restore(element);
      });
      observer.observe(document.body, { childList: true, subtree: true });
      scan(document.body);
      signal?.addEventListener('abort', stop, { once: true });
      emitChange();
    },
    stop,
    rescan: () => { if (active && document.body) scan(document.body); },
    status: () => ({ active, editors: owned.size, protectedTotal, thresholdBytes: LARGE_TEXT }),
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
