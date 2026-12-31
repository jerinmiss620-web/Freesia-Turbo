/*! Freesia Turbo · Copyright (c) 2026 小松鼠 & Gemini · All Rights Reserved · FT-A436B3E8BAC524 */
// 用户原版《酒馆助手脚本-悬浮寮.json》完整实现（原始内容 SHA-256:
// a47696a7266d85607fa13ae28d106ee99d90505ac141aa916e21af721ec84758）。
// 接入层只负责原生扩展的显式启停、迁移及清理；原版交互、样式与代理保留。
import { mountSelectionBars, selectionBars } from './orb-dock-selection.js';

export function mountOriginalOrbDock({win=window,onChange=()=>{},onDestroyed=()=>{},legacyItems=[],legacyPosition}={}) {
  const doc=win.document;
  const MutationObserver=win.MutationObserver, ShadowRoot=win.ShadowRoot;
  let destroyed=false;
  const pendingTimers=new Set(), transientListeners=new Set(), jailSheets=new Set();
  function setTimeout(fn,ms){if(destroyed)return null;const id=win.setTimeout(()=>{pendingTimers.delete(id);if(!destroyed)fn();},ms);pendingTimers.add(id);return id;}
  function clearTimeout(id){win.clearTimeout(id);pendingTimers.delete(id);}
  const NS = 'st-flat-dock';
  const STORAGE_KEY = 'st_flat_dock_config_v1';
  const JAIL_CLASS = 'st-flat-dock-jailed';
  const JAIL_ATTR = 'data-st-flat-jailed';
  const STYLE_ID = 'st-flat-dock-style';
  const ROOT_ID = 'st-flat-dock-root';
  const PROBE_ID = 'st-flat-dock-probe';
  const MIN_BALL_SIZE = 24;
  const MAX_BALL_SIZE = 40;
  const DEFAULT_BALL_SIZE = 30;

  if (typeof win.__ST_FLAT_DOCK_DESTROY__ === 'function') {
    try { win.__ST_FLAT_DOCK_DESTROY__(); } catch (_) {}
  }

  const PALETTE = [
    '#C98E8E', '#8EA895', '#9E91B8', '#87A3BC', '#C2B39E', '#BA8A7A',
    '#798DA1', '#96A080', '#AD8C9B', '#C4AE88', '#5C626E', '#8A7B94',
  ];

  const NATIVE_BLOCK_SELECTORS = [
    selectionBars,
    `#${ROOT_ID}`,
    `#${PROBE_ID}`,
    '#tle-chat-tools-toggle', '#tle-chat-tools-panel',
    '.tle-session-shortcut-button', '[data-tle-session-shortcut]',
    '#top-bar', '#top-settings-holder', '#nav-toggle', '#send_form', '#form_sheld',
    '#options', '#extensionsMenu', '#extensionsMenuButton', '#toast-container',
    '.toast', '.popup', '.swal2-container', '#dialogue_popup', '#shadow_popup',
    '#loading_spinner', '#left-nav-panel', '#right-nav-panel', '#bg_menu',
    '#bg1', '#bg_custom', '.drawer-content', '.drawer-toggle', '#qr--bar',
    '#qr--modal', '.select2-container', '.mes_buttons', '.extraMesButtons',
    '.swipe_left', '.swipe_right', '#scroll_to_bottom', '#avatar_zoom_popup',
    '#character_popup', '#WorldInfo',
    '#chat', '#extensions_settings', '#extensions_settings2',
    '#freesia-turbo-01-panel', '#freesia-turbo-01-min-pill', '#ft-sidestory-reader', '#ft-orb-dock',
  ];

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'LINK', 'META', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE',
    'AUDIO', 'VIDEO', 'SOURCE', 'IFRAME', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'BR', 'HR',
  ]);

  const GENERIC_WORDS = new Set([
    'draggable', 'drag', 'floating', 'float', 'fixed', 'ball', 'fab',
    'trigger', 'toggle', 'launch', 'open', 'show', 'hide', 'active',
    'icon', 'btn', 'button', 'widget', 'menu', 'panel', 'item',
    'root', 'wrapper', 'container', 'main', 'box', 'span', 'div',
    'custom', 'st', 'ui',
  ]);

  const FA_ANIM_CLASSES = [
    'fa-spin', 'fa-pulse', 'fa-spin-pulse', 'fa-spin-reverse',
    'fa-beat', 'fa-beat-fade', 'fa-bounce', 'fa-fade', 'fa-flip', 'fa-shake',
  ];

  const LEADING_VERB_RE = /^(?:打开|展开|开启|关闭|收起|切换|显示|隐藏|呼出|进入|查看|点此|点击)\s*/;
  const BADGE_CLASS_RE = /(?:^|[-_\s])(badge|unread|notif|notify|alert|dot|red-dot|reddot|ping|count|counter|msg-count|pill-badge|status-dot|done-badge|check-badge)(?:$|[-_\s])/i;
  const BUSY_CLASS_RE = /(?:^|[-_\s])(loading|running|generating|working|processing|pending|busy|spinning|fa-spinner|fa-circle-notch|fa-sync|fa-arrows-rotate)(?:$|[-_\s])/i;
  const DONE_CLASS_RE = /(?:^|[-_\s])(done|complete|completed|finished|ready|success|has-done|has-result|is-done|is-ready|is-complete|fa-check|fa-circle-check|fa-check-circle)(?:$|[-_\s])/i;
  const UNREAD_CLASS_RE = /(?:^|[-_\s])(has-unread|has-new|has-msg|has-message|has-notify|unread|new-msg|notify-active)(?:$|[-_\s])/i;
  const BUSY_TEXT_RE = /(?:生成中|总结中|整理中|处理中|运行中|加载中|loading|generating|summarizing)/i;
  const DONE_TEXT_RE = /(?:已完成|总结完成|生成完成|整理完成|已总结|已生成|总结好了|新摘要|新番外|可查看|finished|completed)/i;
  const UNREAD_TEXT_RE = /(?:未读|新消息|新私信|新通知|条消息|有新提醒|unread)/i;

  function clampSize(val, fallback = DEFAULT_BALL_SIZE) {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(MIN_BALL_SIZE, Math.min(MAX_BALL_SIZE, n));
  }

  function loadConfig() {
    const defaults = {
      schema: 7,
      side: 'right',
      direction: 'horizontal',
      selectionMode: 'off',
      selectionAlign: 'center',
      topRatio: 0.42,
      theme: 'st',         // 'st' | 'light' | 'dark'
      renderMode: 'skin',  // 'skin' | 'letter'
      defaultSize: DEFAULT_BALL_SIZE,
      showSubLabel: false,
      enableNotify: true,
      autoCapture: false,
      items: {},           // { [fp]: { mode?, trigger?, size?, label?, color?, order? } }
      whitelist: [],
      manualSelectors: [],
      manualShadowSelectors: [],
    };
    try {
      const raw = win.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        // Existing standalone configuration is authoritative. Only migrate the
        // former integrated dock's explicit IDs on a fresh install.
        const escape=win.CSS?.escape;
        if(escape)for(const entry of legacyItems||[]){
          const ref=entry?.ref;
          if(ref?.kind!=='id'||typeof ref.id!=='string'||!ref.id||ref.id.length>180)continue;
          const selector='#'+escape(ref.id);
          if(Array.isArray(ref.shadowHosts)&&ref.shadowHosts.length&&ref.shadowHosts.every(h=>typeof h==='string'&&h.length&&h.length<=180)){
            defaults.manualShadowSelectors.push({hosts:ref.shadowHosts.slice(0,5),selector});
          }else if(!defaults.manualSelectors.includes(selector))defaults.manualSelectors.push(selector);
        }
        if(legacyPosition?.side==='left')defaults.side='left';
        if(Number.isFinite(legacyPosition?.top))defaults.topRatio=Math.max(.08,Math.min(.88,legacyPosition.top));
        return defaults;
      }
      const parsed = JSON.parse(raw);
      const merged = {
        ...defaults,
        ...parsed,
        direction: parsed.direction === 'vertical' ? 'vertical' : 'horizontal',
        selectionAlign: parsed.selectionAlign === 'right' ? 'right' : 'center',
        selectionMode: ['auto','dock'].includes(parsed.selectionMode) ? parsed.selectionMode : 'off',
        defaultSize: clampSize(parsed.defaultSize, DEFAULT_BALL_SIZE),
        items: parsed.items && typeof parsed.items === 'object' ? parsed.items : {},
        whitelist: Array.isArray(parsed.whitelist) ? parsed.whitelist : [],
        manualSelectors: Array.isArray(parsed.manualSelectors) ? parsed.manualSelectors : [],
        manualShadowSelectors: Array.isArray(parsed.manualShadowSelectors) ? parsed.manualShadowSelectors.filter(x=>Array.isArray(x?.hosts)&&x.hosts.length>0&&x.hosts.length<=5&&x.hosts.every(h=>typeof h==='string'&&h.length>0&&h.length<=180)&&typeof x.selector==='string') : [],
      };
      if (!parsed.schema || parsed.schema < 3) {
        merged.theme = 'st';
        merged.renderMode = 'skin';
      }
      merged.schema = 7;
      return merged;
    } catch (_) {
      return defaults;
    }
  }

  let config = loadConfig();
  // Persist migrated selectors once, not on each scan.
  if (legacyItems.length) saveConfig();
  function saveConfig() {
    try { win.localStorage.setItem(STORAGE_KEY, JSON.stringify(config)); } catch (_) {}
  }

  const registry = new Map();
  const jailedElements = new Set();
  const elementGuards = new Map();
  const dirtyNotifs = new Set(), outsideRecall = new Set();
  let outsideBound=false;
  const affectedScopes = new Map(), watchedScopes = new Map(), addedRoots = new Set(), knownMounts=new Map();
  const expandedItems=new Set();let expansionObserver=null, expansionResize=null, expansionTimer=null;
  const visitedFrames = new WeakMap();
  let guardObserver=null, badgeObserver=null, scopeObserver=null, rebuildQueued=false;
  let notifTimer=null, incrementalTimer=null, viewportFrame=null;
  let badgeSignature='', snapshotSignature='';
  const perf={fullScans:0,incrementalScans:0,notificationChecks:0,notificationFlushes:0,scopeChecks:0,panelRenders:0};
  const reapplyingGuard = new WeakSet();
  const autoCollapsedOnce = new WeakSet();
  const injectedRoots = new WeakSet();

  let currentBgRgb = { r: 28, g: 28, b: 30 };
  let currentThemeTileHex = '#4E82C6';
  let isOpen = false;
  let isReleaseMode = false;
  let isSettingsOpen = false;
  let settingsTab = 'general';
  let isPickerMode = false;
  let selectedFp = null;
  let scanTimer = null;
  let suppressAutoScanUntil = 0;
  let chatChangedHandler = null;
  const timers = [];

  // ===== 色彩与基础工具 =====
  const clampByte = (n) => Math.max(0, Math.min(255, Math.round(n)));
  const parsePx = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const luminance = ({ r, g, b }) => (r * 299 + g * 587 + b * 114) / 1000;

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h);
  }

  function rgbToHex({ r, g, b }) {
    const h = (v) => clampByte(v).toString(16).padStart(2, '0').toUpperCase();
    return `#${h(r)}${h(g)}${h(b)}`;
  }

  function hexToRgb(hex) {
    const c = String(hex || '').replace('#', '');
    if (!/^[0-9a-fA-F]{6}$/.test(c)) return null;
    return { r: parseInt(c.slice(0, 2), 16), g: parseInt(c.slice(2, 4), 16), b: parseInt(c.slice(4, 6), 16), a: 1 };
  }

  function normalizeHex(val) {
    const s = String(val || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
    if (/^[0-9a-fA-F]{6}$/.test(s)) return '#' + s.toUpperCase();
    return null;
  }

  function parseCssColor(str) {
    if (!str) return null;
    const s = String(str).trim();
    if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    let m = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
    if (m) {
      let a = 1;
      if (m[4] !== undefined) a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      return { r: parseFloat(m[1]), g: parseFloat(m[2]), b: parseFloat(m[3]), a: Math.max(0, Math.min(1, a)) };
    }
    m = s.match(/^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i);
    if (m) {
      let a = 1;
      if (m[4] !== undefined) a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      return { r: parseFloat(m[1]) * 255, g: parseFloat(m[2]) * 255, b: parseFloat(m[3]) * 255, a: Math.max(0, Math.min(1, a)) };
    }
    return hexToRgb(s);
  }

  function mixRgb(a, b, w) {
    const t = Math.max(0, Math.min(1, w));
    return { r: clampByte(a.r * (1 - t) + b.r * t), g: clampByte(a.g * (1 - t) + b.g * t), b: clampByte(a.b * (1 - t) + b.b * t) };
  }

  function flattenOverBase(rgba, base) {
    if (!rgba || rgba.a <= 0.01) return null;
    if (rgba.a >= 0.99) return { r: clampByte(rgba.r), g: clampByte(rgba.g), b: clampByte(rgba.b) };
    return {
      r: clampByte(rgba.r * rgba.a + base.r * (1 - rgba.a)),
      g: clampByte(rgba.g * rgba.a + base.g * (1 - rgba.a)),
      b: clampByte(rgba.b * rgba.a + base.b * (1 - rgba.a)),
    };
  }

  function getContrastText(hex) {
    const rgb = hexToRgb(hex);
    return rgb && luminance(rgb) >= 158 ? '#1C1C1E' : '#FFFFFF';
  }

  function cssEscape(str) {
    if (win.CSS && typeof win.CSS.escape === 'function') return win.CSS.escape(str);
    return String(str).replace(/([^\w-])/g, '\\$1');
  }

  function escHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function getElClassStr(node) {
    if (!node) return '';
    if (typeof node.className === 'string') return node.className;
    if (node.className && typeof node.className.baseVal === 'string') return node.className.baseVal;
    return '';
  }

  function isBadgeNode(node) {
    if (!node || node.nodeType !== 1) return false;
    const idCls = `${node.id || ''} ${getElClassStr(node)}`;
    return BADGE_CLASS_RE.test(idCls) ||
      node.hasAttribute('data-badge') ||
      node.hasAttribute('data-unread') ||
      node.hasAttribute('data-count');
  }

  function isInBadge(node, rootEl) {
    let cur = node;
    while (cur && cur !== rootEl) {
      if (isBadgeNode(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function getVisibleNonBadgeText(el) {
    let out = '';
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) { out += node.nodeValue || ''; return; }
      if (node.nodeType !== 1) return;
      if (node !== el && isBadgeNode(node)) return;
      if (SKIP_TAGS.has(node.tagName) || node.tagName.toLowerCase() === 'svg') return;
      for (const ch of node.childNodes) walk(ch);
    };
    walk(el);
    return out.replace(/\s+/g, ' ').trim();
  }

  function cleanTitleText(raw) {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\s*[·•|/]\s*(?:可拖动|可拖拽|拖拽移动|拖动).*$/i, '')
      .replace(LEADING_VERB_RE, '')
      .trim();
  }

  function getRawHint(el) {
    const candidates = [
      el.getAttribute('title'), el.getAttribute('aria-label'), el.getAttribute('data-tooltip'),
      el.getAttribute('data-title'), el.getAttribute('data-name'),
      getVisibleNonBadgeText(el), el.querySelector('img')?.getAttribute('alt'),
    ];
    for (const c of candidates) {
      const t = cleanTitleText(c);
      if (t) return t.slice(0, 24);
    }
    if (el.id) return `#${el.id}`;
    const cls = Array.from(el.classList || []).find((x) => !x.startsWith(NS));
    return cls ? `.${cls}` : el.tagName.toLowerCase();
  }

  function extractDefaultLabel(el, fallbackIndex) {
    const sources = [
      el.getAttribute('title'), el.getAttribute('aria-label'), el.getAttribute('data-tooltip'),
      el.getAttribute('data-title'), el.getAttribute('data-name'),
      getVisibleNonBadgeText(el), el.querySelector('img')?.getAttribute('alt'),
    ];
    for (const raw of sources) {
      const text = cleanTitleText(raw);
      if (!text) continue;
      const zh = text.match(/[\u4e00-\u9fa5]/);
      if (zh) return zh[0];
      const en = text.match(/[A-Za-z]/);
      if (en) return en[0].toUpperCase();
    }
    const tokens = [el.id || '', ...Array.from(el.classList || [])].join(' ')
      .split(/[^A-Za-z0-9\u4e00-\u9fa5]+/).filter(Boolean);
    for (const tk of tokens) {
      if (GENERIC_WORDS.has(tk.toLowerCase()) || /^\d+$/.test(tk)) continue;
      const zh = tk.match(/[\u4e00-\u9fa5]/);
      if (zh) return zh[0];
      const en = tk.match(/[A-Za-z]/);
      if (en) return en[0].toUpperCase();
    }
    return String(fallbackIndex);
  }

  function computeBaseFingerprint(el, isIframe) {
    const prefix = isIframe ? 'ifr:' : 'top:';
    if (el.id && !/^\d{6,}$/.test(el.id)) return `${prefix}id:${el.id}`;
    for (const attr of ['data-id', 'data-script-id', 'data-extension', 'data-name', 'data-ny-campus-launch']) {
      const val = el.getAttribute(attr);
      if (val) return `${prefix}${attr}:${val}`;
    }
    const parentId = el.parentElement?.id ? `${el.parentElement.id}>` : '';
    const classes = Array.from(el.classList || [])
      .filter((c) => c !== JAIL_CLASS && !/^(active|open|show|hide|hover|dragging|expanded|collapsed|done|ready|loading|unread|has-unread|has-new)$/i.test(c))
      .sort().slice(0, 4).join('.');
    const hint = cleanTitleText(
      el.getAttribute('title') || el.getAttribute('aria-label') || getVisibleNonBadgeText(el).replace(/\s+/g, '').slice(0, 12)
    );
    if (classes) return `${prefix}${parentId}${el.tagName}.${classes}:${hint}`;
    if (hint) return `${prefix}${parentId}${el.tagName}:txt:${hint}`;
    return `${prefix}${parentId}${el.tagName}:pos:${Math.round(el.offsetLeft || 0)}_${Math.round(el.offsetTop || 0)}`;
  }

  function computeUniqueFingerprint(el, isIframe) {
    const base = computeBaseFingerprint(el, isIframe);
    if (!registry.has(base) || registry.get(base).el === el) return base;
    let idx = 2;
    while (registry.has(`${base}#${idx}`) && registry.get(`${base}#${idx}`).el !== el) idx++;
    return `${base}#${idx}`;
  }

  function buildSelector(el) {
    if (el.id) return `#${cssEscape(el.id)}`;
    if (el.hasAttribute('data-ny-campus-launch')) return '[data-ny-campus-launch]';
    const classes = Array.from(el.classList || [])
      .filter((c) => c !== JAIL_CLASS && !/^(active|open|show|hide|hover|dragging|done|ready|loading|unread)$/i.test(c))
      .slice(0, 3);
    if (classes.length) {
      const prefix = el.parentElement?.id ? `#${cssEscape(el.parentElement.id)} > ` : '';
      return `${prefix}${el.tagName.toLowerCase()}.${classes.map(cssEscape).join('.')}`;
    }
    const parent = el.parentElement;
    if (parent && parent.id) {
      const idx = Array.from(parent.children).indexOf(el) + 1;
      return `#${cssEscape(parent.id)} > ${el.tagName.toLowerCase()}:nth-child(${idx})`;
    }
    return null;
  }

  // Exact host path for manually captured open Shadow DOM balls such as 通讯侠.
  function shadowSelection(el) {
    const hosts=[];let r=el?.getRootNode?.();
    while(r?.host){const host=r.host;if(!host.id||host.shadowRoot!==r)return null;hosts.unshift(host.id);r=host.getRootNode();}
    const selector=buildSelector(el);
    return hosts.length&&selector&&r===doc?{hosts,selector}:null;
  }
  function shadowScope(entry){let r=doc;for(const id of entry.hosts){r=r.getElementById(id)?.shadowRoot;if(!r)return null;}return r;}
  function rememberPicked(el){
    const shadow=shadowSelection(el),sel=buildSelector(el);
    if(shadow){if(!config.manualShadowSelectors.some(v=>JSON.stringify(v)===JSON.stringify(shadow)))config.manualShadowSelectors.push(shadow);}
    else if(el.getRootNode()===doc&&sel&&!config.manualSelectors.includes(sel))config.manualSelectors.push(sel);
    saveConfig();
  }

  // ===== 样式注入（悬浮寮 · iMessage 纯平五无标准 + 移动端安全视口适配） =====
  function injectJailStyle(targetRoot) {
    if (!targetRoot || injectedRoots.has(targetRoot)) return;
    const isShadow = typeof ShadowRoot !== 'undefined' && targetRoot instanceof ShadowRoot;
    const ownerDoc = isShadow ? targetRoot.ownerDocument : targetRoot;
    const container = isShadow ? targetRoot : (targetRoot.head || targetRoot.documentElement);
    if (!container) return;
    const existing = isShadow ? targetRoot.querySelector(`#${STYLE_ID}-jail`) : targetRoot.getElementById(`${STYLE_ID}-jail`);
    if (!existing) {
      const st = ownerDoc.createElement('style');
      st.id = `${STYLE_ID}-jail`;
      st.textContent = `
        .${JAIL_CLASS}, [${JAIL_ATTR}="1"] {
          display: none !important;
          visibility: hidden !important;
          backdrop-filter: none !important;
          -webkit-backdrop-filter: none !important;
          filter: none !important;
          box-shadow: none !important;
          animation: none !important;
          transition: none !important;
          will-change: auto !important;
          pointer-events: none !important;
        }
        #st-gf-pet-main .gf-root-container:has(#gf-visual.${JAIL_CLASS}),
        #st-gf-pet-main .gf-root-container:has(#gf-visual[${JAIL_ATTR}="1"]) {
          pointer-events: none !important;
        }
        #st-gf-pet-main .gf-root-container:has(#gf-visual.${JAIL_CLASS}) #gf-menu,
        #st-gf-pet-main .gf-root-container:has(#gf-visual[${JAIL_ATTR}="1"]) #gf-menu,
        #st-gf-pet-main .gf-root-container:has(#gf-visual.${JAIL_CLASS}) #gf-bubble,
        #st-gf-pet-main .gf-root-container:has(#gf-visual[${JAIL_ATTR}="1"]) #gf-bubble {
          pointer-events: auto !important;
        }
      `;
      container.appendChild(st);jailSheets.add(st);
    }
    injectedRoots.add(targetRoot);
  }

  function injectMainStyle() {
    injectJailStyle(doc);
    const old = doc.getElementById(STYLE_ID);
    if (old) old.remove();

    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${PROBE_ID} {
        position: absolute !important; width: 0 !important; height: 0 !important;
        visibility: hidden !important; pointer-events: none !important; overflow: hidden !important;
      }
      #${ROOT_ID} {
        --fd-handle-width: 26px;
        --fd-bg: #1C1C1E;
        --fd-surface: #2C2C2E;
        --fd-pill: #3A3A3C;
        --fd-border: #3E3E42;
        --fd-text: #F2F2F7;
        --fd-muted: #98989D;
        --fd-accent: #5C8FD6;
        --fd-accent-text: #FFFFFF;
        --fd-danger: #C85C5C;
        --fd-done: #5C9E76;
        --fd-busy: #C69A4F;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Microsoft YaHei", sans-serif;
        font-size: 13px;
        line-height: 1.35;
        color: var(--fd-text);
        box-sizing: border-box;
      }
      #${ROOT_ID}[data-theme="light"] {
        --fd-bg: #FFFFFF;
        --fd-surface: #F2F2F7;
        --fd-pill: #E5E5EA;
        --fd-border: #DFDFE4;
        --fd-text: #1C1C1E;
        --fd-muted: #7C7C82;
        --fd-accent: #4E86D4;
        --fd-accent-text: #FFFFFF;
      }
      #${ROOT_ID}[data-theme="dark"] {
        --fd-bg: #1C1C1E;
        --fd-surface: #2C2C2E;
        --fd-pill: #3A3A3C;
        --fd-border: #3E3E42;
        --fd-text: #F2F2F7;
        --fd-muted: #98989D;
        --fd-accent: #5C8FD6;
        --fd-accent-text: #FFFFFF;
      }
      #${ROOT_ID} *, #${ROOT_ID} *::before, #${ROOT_ID} *::after {
        box-sizing: border-box;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        box-shadow: none !important;
        filter: none !important;
        -webkit-filter: none !important;
        text-shadow: none !important;
        animation: none !important;
        transition: none !important;
        will-change: auto !important;
      }

      /* 靠边 iMessage 胶囊把手 */
      #${ROOT_ID} .fd-handle {
        position: fixed !important;
        z-index: 2147483000;
        width: var(--fd-handle-width);
        min-height: 58px;
        padding: 7px 0;
        background: var(--fd-bg);
        color: var(--fd-text);
        border: 1px solid var(--fd-border);
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 5px;
        cursor: pointer;
        user-select: none;
        -webkit-user-select: none;
        touch-action: none;
      }
      #${ROOT_ID} .fd-handle[data-side="right"] { right: 0; left: auto; border-right: none; border-radius: 14px 0 0 14px; }
      #${ROOT_ID} .fd-handle[data-side="left"] { left: 0; right: auto; border-left: none; border-radius: 0 14px 14px 0; }
      #${ROOT_ID} .fd-handle.has-alert-unread { border-color: var(--fd-danger); }
      #${ROOT_ID} .fd-handle.has-alert-done { border-color: var(--fd-done); }
      #${ROOT_ID} .fd-handle.has-alert-busy { border-color: var(--fd-busy); }
      #${ROOT_ID} .fd-handle-alerts { display: none; flex-direction: column; align-items: center; gap: 3px; }
      #${ROOT_ID} .fd-handle-alerts.is-visible { display: flex; }
      #${ROOT_ID} .fd-handle-pill {
        min-width: 16px; height: 16px; padding: 0 3px; border-radius: 999px;
        font-size: 10px; font-weight: 700; line-height: 16px; text-align: center; color: #FFFFFF;
      }
      #${ROOT_ID} .fd-handle-dot { width: 8px; height: 8px; border-radius: 50%; }
      #${ROOT_ID} .fd-handle-pill.is-unread, #${ROOT_ID} .fd-handle-dot.is-unread { background: var(--fd-danger); }
      #${ROOT_ID} .fd-handle-pill.is-done, #${ROOT_ID} .fd-handle-dot.is-done { background: var(--fd-done); }
      #${ROOT_ID} .fd-handle-pill.is-busy, #${ROOT_ID} .fd-handle-dot.is-busy { background: var(--fd-busy); }
      #${ROOT_ID} .fd-handle-bar { width: 3px; height: 14px; border-radius: 999px; background: var(--fd-pill); }
      #${ROOT_ID} .fd-handle-count {
        min-width: 18px; height: 18px; padding: 0 4px; border-radius: 999px;
        background: var(--fd-accent); color: var(--fd-accent-text);
        font-size: 11px; font-weight: 700; line-height: 18px; text-align: center;
      }

      /* 悬浮寮 iMessage 极简单行一体化胶囊面板（适配 24~40px 球体） */
      #${ROOT_ID} .fd-panel {
        position: fixed !important;
        z-index: 2147483001;
        width: fit-content;
        max-width: min(324px, calc(100vw - 24px));
        max-height: min(68vh, 400px);
        padding: 7px 9px;
        background: var(--fd-bg);
        border: 1px solid var(--fd-border);
        border-radius: 22px;
        display: none;
        overflow-y: auto;
        overscroll-behavior: contain;
        -webkit-overflow-scrolling: touch;
      }
      #${ROOT_ID} .fd-panel.is-open { display: block; }
      #${ROOT_ID} .fd-panel.is-release-mode { border-color: var(--fd-danger); }

      #${ROOT_ID} .fd-dock-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
      }
      #${ROOT_ID} .fd-tools {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
      }
      #${ROOT_ID} .fd-panel.fd-vertical { width:max-content; max-height:min(76vh,640px); }
      #${ROOT_ID} .fd-vertical .fd-dock-row, #${ROOT_ID} .fd-vertical .fd-tools {
        flex-direction:column; flex-wrap:nowrap;
      }
      #${ROOT_ID} .fd-vertical .fd-sep { width:20px; height:1px; margin:1px 0; }
      #${ROOT_ID} .fd-selection-choice { flex-wrap:wrap; border-radius:8px; }
      #${ROOT_ID} .fd-sep {
        width: 1px;
        height: 18px;
        background: var(--fd-border);
        flex-shrink: 0;
        margin: 0 1px;
      }
      #${ROOT_ID} .fd-count-chip {
        min-width: 22px;
        height: 22px;
        padding: 0 6px;
        border-radius: 999px;
        background: var(--fd-accent);
        color: var(--fd-accent-text);
        font-size: 11px;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      #${ROOT_ID} .fd-icon-btn {
        appearance: none;
        flex: 0 0 26px !important;
        width: 26px !important;
        min-width: 26px !important;
        max-width: 26px !important;
        height: 26px !important;
        min-height: 26px !important;
        max-height: 26px !important;
        aspect-ratio: 1 / 1;
        padding: 0 !important;
        margin: 0 !important;
        border-radius: 50% !important;
        border: 1px solid var(--fd-border);
        background: var(--fd-surface);
        color: var(--fd-text);
        font-size: 12px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
      }
      #${ROOT_ID} .fd-icon-btn.is-danger-active {
        background: var(--fd-danger);
        border-color: var(--fd-danger);
        color: #FFFFFF;
      }

      #${ROOT_ID} .fd-app {
        display: inline-flex; flex-direction: column; align-items: center; gap: 3px;
        background: transparent !important; border: none !important; padding: 0 !important; margin: 0 !important;
        cursor: pointer; color: var(--fd-text); min-width: 0; flex-shrink: 0;
      }
      #${ROOT_ID} .fd-stage {
        min-width: 32px; min-height: 32px; padding: 2px; display: flex; align-items: center;
        justify-content: center; position: relative; flex-shrink: 0; border-radius: 11px;
      }
      #${ROOT_ID} .fd-ball-wrap {
        position: relative; display: flex; align-items: center; justify-content: center; flex-shrink: 0;
      }
      #${ROOT_ID} .fd-app.is-selected .fd-stage {
        outline: 2px solid var(--fd-accent); outline-offset: 1px; border-radius: 11px;
      }
      #${ROOT_ID} .fd-app.is-summoned .fd-stage {
        outline: 2px solid var(--fd-accent); outline-offset: 1px; border-radius: 11px;
      }
      #${ROOT_ID} .fd-app.is-release-target .fd-stage {
        outline: 1.5px solid var(--fd-danger); outline-offset: 0px; border-radius: 11px;
      }

      /* 紧贴球体右上角的纯平通知角标 */
      #${ROOT_ID} .fd-notif-badge {
        position: absolute; top: -4px; right: -4px; z-index: 5;
        border: 1.5px solid var(--fd-bg); color: #FFFFFF; font-weight: 700;
        display: flex; align-items: center; justify-content: center;
        pointer-events: none; line-height: 1;
      }
      #${ROOT_ID} .fd-notif-badge.is-count { min-width: 16px; height: 16px; padding: 0 3px; border-radius: 999px; font-size: 10px; background: var(--fd-danger); }
      #${ROOT_ID} .fd-notif-badge.is-dot { width: 11px; height: 11px; border-radius: 50%; background: var(--fd-danger); }
      #${ROOT_ID} .fd-notif-badge.is-done { width: 16px; height: 16px; border-radius: 50%; font-size: 10px; background: var(--fd-done); }
      #${ROOT_ID} .fd-notif-badge.is-busy { min-width: 16px; height: 16px; padding: 0 2px; border-radius: 999px; font-size: 10px; background: var(--fd-busy); }
      #${ROOT_ID} .fd-notif-badge.is-out { min-width: 16px; height: 16px; padding: 0 2px; border-radius: 999px; font-size: 9px; background: var(--fd-accent); color: var(--fd-accent-text); }
      #${ROOT_ID} .fd-notif-badge.is-release { width: 16px; height: 16px; border-radius: 50%; font-size: 11px; background: var(--fd-danger); color: #FFFFFF; }

      /* 纯字模式 */
      #${ROOT_ID} .fd-icon {
        border: 1px solid var(--fd-border);
        display: flex; align-items: center; justify-content: center; font-weight: 700;
        letter-spacing: 0.01em; user-select: none; -webkit-user-select: none; overflow: hidden;
      }

      /* 原皮继承模式 */
      #${ROOT_ID} .fd-skin-box {
        display: flex; align-items: center; justify-content: center;
        overflow: hidden; user-select: none; -webkit-user-select: none;
        pointer-events: none; line-height: 1;
      }
      #${ROOT_ID} .fd-skin-box img {
        max-width: 100% !important; max-height: 100% !important;
        width: 100% !important; height: 100% !important;
        object-fit: contain !important; display: block !important; pointer-events: none !important;
      }
      #${ROOT_ID} .fd-skin-box svg {
        max-width: 82% !important; max-height: 82% !important;
        display: block !important; flex-shrink: 0 !important; pointer-events: none !important;
      }
      #${ROOT_ID} .fd-skin-fg {
        display: flex; align-items: center; justify-content: center;
        line-height: 1; pointer-events: none;
      }

      #${ROOT_ID} .fd-app-sub {
        width: 100%; font-size: 12px; color: var(--fd-muted); text-align: center;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }

      /* iOS / iMessage 分组设置小弹窗 */
      #${ROOT_ID} .fd-modal-wrap {
        position: fixed !important;
        inset: auto !important;
        left: 0;
        top: 0;
        width: 100vw;
        height: 100dvh;
        max-width: none !important;
        max-height: none !important;
        margin: 0 !important;
        transform: none !important;
        translate: none !important;
        zoom: 1 !important;
        z-index: 2147483003 !important;
        display: none !important;
        flex-direction: column !important;
        align-items: center !important;
        justify-content: center !important;
        padding: max(14px, env(safe-area-inset-top, 0px)) 12px max(14px, env(safe-area-inset-bottom, 0px)) !important;
        background: transparent !important;
        overflow: hidden !important;
      }
      #${ROOT_ID} .fd-modal-wrap.is-open { display: flex !important; }
      #${ROOT_ID} .fd-modal {
        position: relative !important;
        inset: auto !important;
        margin: auto !important;
        transform: none !important;
        translate: none !important;
        width: min(338px, 100%) !important;
        max-width: 100% !important;
        min-height: 0 !important;
        flex: 0 1 auto !important;
        background: var(--fd-surface);
        border: 1px solid var(--fd-border);
        border-radius: 22px;
        display: flex !important;
        flex-direction: column !important;
        overflow: hidden !important;
      }
      #${ROOT_ID} .fd-modal-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 10px 12px; background: var(--fd-bg);
        border-bottom: 1px solid var(--fd-border); flex-shrink: 0 !important;
      }
      #${ROOT_ID} .fd-seg-bar {
        display: inline-flex; padding: 2px; border-radius: 999px;
        background: var(--fd-surface); border: 1px solid var(--fd-border); gap: 2px;
      }
      #${ROOT_ID} .fd-seg-tab {
        appearance: none; border: none !important; background: transparent; color: var(--fd-muted);
        font-size: 12px; font-weight: 600; line-height: 1; margin: 0 !important;
        padding: 6px 12px !important; border-radius: 999px !important; cursor: pointer; white-space: nowrap;
      }
      #${ROOT_ID} .fd-seg-tab.is-active { background: var(--fd-accent); color: var(--fd-accent-text); }

      #${ROOT_ID} .fd-modal-body {
        flex: 1 1 auto !important;
        min-height: 0 !important;
        padding: 12px;
        overflow-y: auto !important;
        overflow-x: hidden !important;
        overscroll-behavior: contain;
        -webkit-overflow-scrolling: touch;
        display: flex; flex-direction: column; gap: 10px;
      }
      #${ROOT_ID} .fd-group {
        background: var(--fd-bg);
        border: 1px solid var(--fd-border);
        border-radius: 16px;
        overflow: hidden;
        flex-shrink: 0;
      }
      #${ROOT_ID} .fd-group-row {
        display: flex; align-items: center; justify-content: space-between;
        gap: 8px; padding: 10px 12px; flex-wrap: wrap;
        border-bottom: 1px solid var(--fd-border);
      }
      #${ROOT_ID} .fd-group-row:last-child { border-bottom: none; }
      #${ROOT_ID} .fd-label { font-size: 12px; font-weight: 500; color: var(--fd-text); }
      #${ROOT_ID} .fd-sub-label { font-size: 12px; color: var(--fd-muted); }

      #${ROOT_ID} .fd-seg {
        display: inline-flex; padding: 2px; border-radius: 999px;
        background: var(--fd-surface); border: 1px solid var(--fd-border); gap: 2px;
      }
      #${ROOT_ID} .fd-pill-btn {
        appearance: none; border: none !important; background: transparent; color: var(--fd-muted);
        font-size: 12px; font-weight: 600; line-height: 1; margin: 0 !important;
        padding: 5px 10px !important; border-radius: 999px !important; cursor: pointer; white-space: nowrap;
      }
      #${ROOT_ID} .fd-pill-btn.is-active { background: var(--fd-accent); color: var(--fd-accent-text); }
      #${ROOT_ID} .fd-btn {
        appearance: none; border: 1px solid var(--fd-border);
        background: var(--fd-surface); color: var(--fd-text);
        font-size: 12px; font-weight: 600; line-height: 1; margin: 0 !important;
        padding: 6px 11px !important; border-radius: 999px !important; cursor: pointer; white-space: nowrap;
      }
      #${ROOT_ID} .fd-btn.is-active { background: var(--fd-accent); color: var(--fd-accent-text); border-color: var(--fd-accent); }
      #${ROOT_ID} .fd-btn.is-danger { background: var(--fd-danger); color: #FFFFFF; border-color: var(--fd-danger); }

      /* 纯平尺寸滑条控件（24~40px，正圆 -/+ 与固定滑条宽） */
      #${ROOT_ID} .fd-size-ctrl {
        display: inline-flex; align-items: center; flex-wrap: nowrap; gap: 7px; flex-shrink: 0;
      }
      #${ROOT_ID} .fd-step-btn {
        appearance: none;
        flex: 0 0 24px !important;
        width: 24px !important;
        min-width: 24px !important;
        max-width: 24px !important;
        height: 24px !important;
        min-height: 24px !important;
        max-height: 24px !important;
        aspect-ratio: 1 / 1;
        padding: 0 !important;
        margin: 0 !important;
        border-radius: 50% !important;
        border: 1px solid var(--fd-border) !important;
        background: var(--fd-surface) !important;
        color: var(--fd-text) !important;
        font-size: 14px !important;
        font-weight: 700;
        line-height: 1 !important;
        display: inline-flex !important;
        align-items: center;
        justify-content: center;
        cursor: pointer;
      }
      #${ROOT_ID} input[type="range"].fd-range {
        -webkit-appearance: none !important;
        appearance: none !important;
        flex: 0 0 84px !important;
        width: 84px !important;
        min-width: 84px !important;
        max-width: 84px !important;
        height: 4px !important;
        min-height: 4px !important;
        padding: 0 !important;
        margin: 0 !important;
        border: none !important;
        border-radius: 999px !important;
        background: var(--fd-pill) !important;
        outline: none !important;
        cursor: pointer;
      }
      #${ROOT_ID} input[type="range"].fd-range::-webkit-slider-thumb {
        -webkit-appearance: none !important;
        appearance: none !important;
        width: 14px !important;
        height: 14px !important;
        border-radius: 50% !important;
        background: var(--fd-accent) !important;
        border: 2px solid var(--fd-bg) !important;
        cursor: pointer;
      }
      #${ROOT_ID} input[type="range"].fd-range::-moz-range-thumb {
        width: 14px !important;
        height: 14px !important;
        border-radius: 50% !important;
        background: var(--fd-accent) !important;
        border: 2px solid var(--fd-bg) !important;
        cursor: pointer;
      }
      #${ROOT_ID} .fd-size-val {
        flex-shrink: 0; min-width: 34px; text-align: right; font-size: 12px; font-weight: 600; color: var(--fd-text);
      }

      /* 静态 iOS 胶囊开关 */
      #${ROOT_ID} .fd-switch {
        appearance: none;
        flex: 0 0 42px !important;
        width: 42px !important;
        min-width: 42px !important;
        height: 24px !important;
        min-height: 24px !important;
        padding: 2px !important;
        margin: 0 !important;
        border-radius: 999px !important;
        border: 1px solid var(--fd-border);
        background: var(--fd-pill);
        display: inline-flex !important;
        align-items: center;
        justify-content: flex-start;
        cursor: pointer;
      }
      #${ROOT_ID} .fd-switch.is-on {
        background: var(--fd-done); border-color: var(--fd-done); justify-content: flex-end;
      }
      #${ROOT_ID} .fd-switch-knob {
        flex: 0 0 18px; width: 18px; height: 18px; border-radius: 50%; background: #FFFFFF; display: block; pointer-events: none;
      }

      #${ROOT_ID} .fd-mini-grid {
        display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px 6px;
        padding: 10px 8px; border-radius: 16px; background: var(--fd-bg);
        border: 1px solid var(--fd-border); flex-shrink: 0;
      }
      #${ROOT_ID} .fd-editor-meta {
        font-size: 12px; color: var(--fd-muted); max-width: 160px;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      #${ROOT_ID} .fd-input {
        width: 80px !important; padding: 5px 9px !important; margin: 0 !important;
        font-size: 12px; border-radius: 999px !important;
        border: 1px solid var(--fd-border); background: var(--fd-surface);
        color: var(--fd-text); outline: none;
      }
      #${ROOT_ID} .fd-swatches { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; width: 100%; }
      #${ROOT_ID} .fd-swatch {
        height: 24px !important; min-height: 24px !important; padding: 0 !important; margin: 0 !important;
        border-radius: 999px !important; border: 1px solid var(--fd-border); cursor: pointer;
      }
      #${ROOT_ID} .fd-swatch.is-active { outline: 2px solid var(--fd-text); outline-offset: 1px; }

      /* 抓捕顶部胶囊提示条 */
      #${ROOT_ID} .fd-picker-bar {
        position: fixed !important; top: max(10px, env(safe-area-inset-top, 0px)); left: 50%; transform: translateX(-50%);
        z-index: 2147483004; background: var(--fd-accent); color: var(--fd-accent-text);
        border: 1px solid var(--fd-border); border-radius: 999px; padding: 8px 16px;
        font-size: 12px; font-weight: 600; display: none; align-items: center; gap: 10px;
        cursor: pointer; white-space: nowrap;
      }
      #${ROOT_ID} .fd-picker-bar.is-active { display: flex; }
    `;
    (doc.head || doc.documentElement).appendChild(style);
  }

  // ===== 酒馆主题变量同步（压成 100% 不透明实色） =====
  function resolveCssExprColor(probeEl, expr) {
    probeEl.style.color = '';
    probeEl.style.color = expr;
    return parseCssColor(win.getComputedStyle(probeEl).color);
  }

  function syncThemeColors(rootEl, probeEl) {
    rootEl.setAttribute('data-theme', config.theme);
    const vars = ['--fd-bg', '--fd-surface', '--fd-pill', '--fd-border', '--fd-text', '--fd-muted', '--fd-accent', '--fd-accent-text'];
    if (config.theme === 'light') {
      currentBgRgb = { r: 255, g: 255, b: 255 };
      currentThemeTileHex = '#4E86D4';
      vars.forEach((v) => rootEl.style.removeProperty(v));
      return;
    }
    if (config.theme === 'dark') {
      currentBgRgb = { r: 28, g: 28, b: 30 };
      currentThemeTileHex = '#5C8FD6';
      vars.forEach((v) => rootEl.style.removeProperty(v));
      return;
    }

    const blurTint = resolveCssExprColor(probeEl, 'var(--SmartThemeBlurTintColor)');
    const chatTint = resolveCssExprColor(probeEl, 'var(--SmartThemeChatTintColor)');
    const botTint = resolveCssExprColor(probeEl, 'var(--SmartThemeBotMesBlurTintColor)');
    const bodyText = resolveCssExprColor(probeEl, 'var(--SmartThemeBodyColor)');
    const borderRaw = resolveCssExprColor(probeEl, 'var(--SmartThemeBorderColor)');
    const accentRaw = resolveCssExprColor(probeEl, 'var(--SmartThemeQuoteColor, var(--SmartThemeEmColor))');

    let textRgb = (bodyText && bodyText.a > 0.05)
      ? { r: clampByte(bodyText.r), g: clampByte(bodyText.g), b: clampByte(bodyText.b) }
      : { r: 242, g: 242, b: 247 };

    let bgCandidate = null;
    for (const c of [blurTint, chatTint, botTint]) {
      if (c && c.a > 0.02) {
        bgCandidate = { r: clampByte(c.r), g: clampByte(c.g), b: clampByte(c.b) };
        break;
      }
    }
    if (!bgCandidate) {
      bgCandidate = luminance(textRgb) > 140 ? { r: 30, g: 30, b: 34 } : { r: 248, g: 248, b: 250 };
    }
    if (bgCandidate.r < 12 && bgCandidate.g < 12 && bgCandidate.b < 12) {
      bgCandidate = { r: 28, g: 28, b: 32 };
    }
    if (Math.abs(luminance(bgCandidate) - luminance(textRgb)) < 60) {
      textRgb = luminance(bgCandidate) >= 150 ? { r: 28, g: 28, b: 30 } : { r: 242, g: 242, b: 247 };
    }

    const surfaceRgb = mixRgb(bgCandidate, textRgb, 0.07);
    const pillRgb = mixRgb(bgCandidate, textRgb, 0.14);
    const mutedRgb = mixRgb(textRgb, bgCandidate, 0.38);

    let borderRgb = mixRgb(bgCandidate, textRgb, 0.22);
    if (borderRaw && borderRaw.a > 0.05) {
      const flatBorder = flattenOverBase(borderRaw, bgCandidate);
      if (flatBorder && Math.abs(luminance(flatBorder) - luminance(bgCandidate)) >= 16) borderRgb = flatBorder;
    }

    let accentRgb = mixRgb(bgCandidate, textRgb, 0.72);
    if (accentRaw && accentRaw.a > 0.1) {
      const flatAccent = flattenOverBase(accentRaw, bgCandidate);
      if (flatAccent && Math.abs(luminance(flatAccent) - luminance(bgCandidate)) >= 28) accentRgb = flatAccent;
    }

    const accentHex = rgbToHex(accentRgb);
    currentBgRgb = bgCandidate;
    currentThemeTileHex = accentHex;

    rootEl.style.setProperty('--fd-bg', rgbToHex(bgCandidate));
    rootEl.style.setProperty('--fd-surface', rgbToHex(surfaceRgb));
    rootEl.style.setProperty('--fd-pill', rgbToHex(pillRgb));
    rootEl.style.setProperty('--fd-border', rgbToHex(borderRgb));
    rootEl.style.setProperty('--fd-text', rgbToHex(textRgb));
    rootEl.style.setProperty('--fd-muted', rgbToHex(mutedRgb));
    rootEl.style.setProperty('--fd-accent', accentHex);
    rootEl.style.setProperty('--fd-accent-text', getContrastText(accentHex));
  }

  // ===== 高保真皮肤采集 =====
  function bakeSvgTree(origNode, cloneNode, targetWin) {
    if (!origNode || !cloneNode || origNode.nodeType !== 1) return;
    let cs;
    try { cs = targetWin.getComputedStyle(origNode); } catch (_) { return; }

    cloneNode.removeAttribute('id');
    cloneNode.removeAttribute('class');
    cloneNode.removeAttribute('style');

    const props = [
      'fill', 'fillOpacity', 'fillRule',
      'stroke', 'strokeWidth', 'strokeOpacity',
      'strokeLinecap', 'strokeLinejoin', 'strokeMiterlimit', 'strokeDasharray',
      'color', 'opacity', 'visibility', 'display',
    ];
    for (const p of props) {
      const val = cs[p];
      if (val && val !== 'normal' && val !== 'auto') cloneNode.style[p] = val;
    }
    cloneNode.style.filter = 'none';
    cloneNode.style.animation = 'none';
    cloneNode.style.transition = 'none';

    const ok = origNode.children || [];
    const ck = cloneNode.children || [];
    for (let i = 0; i < Math.min(ok.length, ck.length); i++) {
      bakeSvgTree(ok[i], ck[i], targetWin);
    }
  }

  function decodeCssContent(raw) {
    if (!raw || raw === 'none' || raw === 'normal') return '';
    const t = raw.trim();
    if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
      return t.slice(1, -1).replace(/\\(.)/g, '$1');
    }
    return '';
  }

  function findFirstNonBadge(el, selector) {
    for (const node of el.querySelectorAll(selector)) {
      if (!isInBadge(node, el)) return node;
    }
    return null;
  }

  function capturePseudoOrShape(el, targetWin) {
    const nodes = [el];
    const desc = el.querySelectorAll('*');
    for (let i = 0; i < Math.min(desc.length, 12); i++) {
      const n = desc[i];
      if (!SKIP_TAGS.has(n.tagName) && !isInBadge(n, el)) nodes.push(n);
    }
    for (const node of nodes) {
      for (const pseudo of ['::before', '::after']) {
        let pcs;
        try { pcs = targetWin.getComputedStyle(node, pseudo); } catch (_) { continue; }
        if (!pcs || pcs.display === 'none' || pcs.visibility === 'hidden' || parseFloat(pcs.opacity) < 0.05) continue;
        const txt = decodeCssContent(pcs.content);
        if (txt && txt.trim()) {
          return {
            kind: 'text', text: txt, color: pcs.color || '',
            fontFamily: pcs.fontFamily || '', fontWeight: pcs.fontWeight || '700',
            fontStyle: pcs.fontStyle || 'normal',
          };
        }
        const hasBg = (parseCssColor(pcs.backgroundColor)?.a || 0) > 0.05 || (pcs.backgroundImage && pcs.backgroundImage !== 'none');
        const maskImg = pcs.maskImage || pcs.webkitMaskImage || '';
        const hasShape = (pcs.clipPath && pcs.clipPath !== 'none') || (maskImg && maskImg !== 'none');
        if (hasBg && hasShape) {
          const pw = parsePx(pcs.width) || 20;
          const ph = parsePx(pcs.height) || 20;
          return {
            kind: 'css-shape',
            aspect: pw / Math.max(ph, 1),
            backgroundColor: pcs.backgroundColor,
            backgroundImage: pcs.backgroundImage !== 'none' ? pcs.backgroundImage : '',
            clipPath: pcs.clipPath !== 'none' ? pcs.clipPath : '',
            maskImage: maskImg !== 'none' ? maskImg : '',
            borderRadius: pcs.borderRadius || '0px',
          };
        }
      }
    }
    for (let i = 1; i < nodes.length; i++) {
      const ch = nodes[i];
      let ccs;
      try { ccs = targetWin.getComputedStyle(ch); } catch (_) { continue; }
      if (ccs.display === 'none' || ccs.visibility === 'hidden') continue;
      const hasBg = (parseCssColor(ccs.backgroundColor)?.a || 0) > 0.05 || (ccs.backgroundImage && ccs.backgroundImage !== 'none');
      const maskImg = ccs.maskImage || ccs.webkitMaskImage || '';
      const hasShape = (ccs.clipPath && ccs.clipPath !== 'none') || (maskImg && maskImg !== 'none');
      if (hasBg && hasShape) {
        const cr = ch.getBoundingClientRect();
        const cw = cr.width || parsePx(ccs.width) || 20;
        const chh = cr.height || parsePx(ccs.height) || 20;
        return {
          kind: 'css-shape',
          aspect: cw / Math.max(chh, 1),
          backgroundColor: ccs.backgroundColor,
          backgroundImage: ccs.backgroundImage !== 'none' ? ccs.backgroundImage : '',
          clipPath: ccs.clipPath !== 'none' ? ccs.clipPath : '',
          maskImage: maskImg !== 'none' ? maskImg : '',
          borderRadius: ccs.borderRadius || '0px',
        };
      }
    }
    return null;
  }

  function captureSkin(el, targetDoc) {
    const targetWin = targetDoc.defaultView || win;
    let cs;
    try { cs = targetWin.getComputedStyle(el); } catch (_) { return null; }

    const rect = el.getBoundingClientRect();
    const origW = Math.max(12, rect.width || parsePx(cs.width) || 48);
    const origH = Math.max(12, rect.height || parsePx(cs.height) || 48);
    const origMin = Math.min(origW, origH);

    const radiiMeta = [
      cs.borderTopLeftRadius, cs.borderTopRightRadius,
      cs.borderBottomRightRadius, cs.borderBottomLeftRadius,
    ].map((r) => {
      const s = String(r || '0px');
      if (s.includes('%')) return { raw: s };
      const px = parsePx(s);
      if (px >= origMin * 0.46) return { raw: '50%' };
      return { ratio: px / origMin };
    });

    const bgColor = parseCssColor(cs.backgroundColor);
    const bgImage = cs.backgroundImage && cs.backgroundImage !== 'none' ? cs.backgroundImage : '';
    const bgSize = cs.backgroundSize || 'cover';
    const bgPosition = cs.backgroundPosition || 'center';
    const bgRepeat = cs.backgroundRepeat || 'no-repeat';
    const textColor = parseCssColor(cs.color);
    const borderWidth = Math.min(1.5, parsePx(cs.borderTopWidth));
    const borderColor = parseCssColor(cs.borderTopColor);
    const clipPath = cs.clipPath && cs.clipPath !== 'none' ? cs.clipPath : '';

    let fg = null;
    const imgEl = el.tagName === 'IMG' ? el : findFirstNonBadge(el, 'img');
    const canvasEl = !imgEl ? (el.tagName === 'CANVAS' ? el : findFirstNonBadge(el, 'canvas')) : null;
    const svgEl = (!imgEl && !canvasEl) ? findFirstNonBadge(el, 'svg') : null;
    const iconEl = (!imgEl && !canvasEl && !svgEl)
      ? (/\bfa-|\bicon\b|material-icons/i.test(getElClassStr(el))
          ? el
          : findFirstNonBadge(el, 'i[class*="fa-"], span[class*="fa-"], i[class*="icon"], .material-icons'))
      : null;

    if (imgEl && imgEl.getAttribute('src')) {
      fg = { kind: 'img', imgSrc: imgEl.currentSrc || imgEl.src || imgEl.getAttribute('src') || '' };
    } else if (canvasEl) {
      try {
        const dataUrl = canvasEl.toDataURL();
        if (dataUrl && dataUrl.length > 64) fg = { kind: 'img', imgSrc: dataUrl };
      } catch (_) {}
    } else if (svgEl) {
      const clone = svgEl.cloneNode(true);
      bakeSvgTree(svgEl, clone, targetWin);
      const sr = svgEl.getBoundingClientRect();
      const scs = targetWin.getComputedStyle(svgEl);
      const sw = sr.width || parsePx(scs.width) || parsePx(svgEl.getAttribute('width')) || 22;
      const sh = sr.height || parsePx(scs.height) || parsePx(svgEl.getAttribute('height')) || 22;
      if (!clone.getAttribute('viewBox') && sw > 0 && sh > 0) {
        clone.setAttribute('viewBox', `0 0 ${Math.round(sw)} ${Math.round(sh)}`);
      }
      clone.removeAttribute('width');
      clone.removeAttribute('height');
      fg = { kind: 'svg', innerHtml: clone.outerHTML, aspect: sw / Math.max(sh, 1) };
    } else if (iconEl) {
      const ics = targetWin.getComputedStyle(iconEl);
      const kept = Array.from(iconEl.classList || []).filter((c) => !FA_ANIM_CLASSES.includes(c));
      fg = {
        kind: 'icon-font',
        tagName: iconEl.tagName === 'I' ? 'i' : 'span',
        className: kept.join(' '),
        color: ics.color || cs.color || '',
        text: iconEl.textContent || '',
      };
    }

    if (!fg) {
      const ps = capturePseudoOrShape(el, targetWin);
      if (ps) {
        fg = ps;
      } else {
        const rawTxt = getVisibleNonBadgeText(el).replace(/\s+/g, '').trim();
        if (rawTxt) {
          let holder = el;
          for (const ch of el.querySelectorAll('*')) {
            if (!isInBadge(ch, el) && !SKIP_TAGS.has(ch.tagName) && (ch.textContent || '').trim() === rawTxt) holder = ch;
          }
          const hcs = targetWin.getComputedStyle(holder);
          fg = {
            kind: 'text',
            text: Array.from(rawTxt).slice(0, 3).join(''),
            color: hcs.color || cs.color || '',
            fontFamily: hcs.fontFamily || cs.fontFamily || '',
            fontWeight: hcs.fontWeight || '700',
            fontStyle: hcs.fontStyle || 'normal',
          };
        }
      }
    }

    const hasBg = (bgColor && bgColor.a > 0.02) || Boolean(bgImage);
    return {
      hasVisual: Boolean(fg) || hasBg,
      fg, radiiMeta, clipPath,
      bgColor, bgImage, bgSize, bgPosition, bgRepeat,
      textColor, borderWidth, borderColor,
    };
  }

  function resolveBorderRadius(radiiMeta, size) {
    if (!Array.isArray(radiiMeta) || radiiMeta.length !== 4) return '50%';
    return radiiMeta.map((m) => m.raw ? m.raw : `${Math.round(m.ratio * size * 10) / 10}px`).join(' ');
  }

  function buildSkinElement(item, size) {
    const skin = item.skin;
    if (!skin || !skin.hasVisual) return null;

    if (skin.fg?.kind === 'img' && item.el?.isConnected) {
      const liveImg = item.el.tagName === 'IMG' ? item.el : findFirstNonBadge(item.el, 'img');
      const liveSrc = liveImg && (liveImg.currentSrc || liveImg.src || liveImg.getAttribute('src'));
      if (liveSrc) skin.fg.imgSrc = liveSrc;
    }

    const box = doc.createElement('div');
    box.className = 'fd-skin-box';
    box.style.width = `${size}px`;
    box.style.height = `${size}px`;
    box.style.borderRadius = resolveBorderRadius(skin.radiiMeta, size);
    if (skin.clipPath) box.style.clipPath = skin.clipPath;

    const isCutoutImg = skin.fg?.kind === 'img' && (!skin.bgColor || skin.bgColor.a <= 0.02) && !skin.bgImage;
    if (!isCutoutImg) {
      const flatBg = flattenOverBase(skin.bgColor, currentBgRgb);
      if (flatBg) box.style.backgroundColor = rgbToHex(flatBg);
      if (skin.bgImage) {
        if (!flatBg) box.style.backgroundColor = rgbToHex(currentBgRgb);
        box.style.backgroundImage = skin.bgImage;
        box.style.backgroundSize = skin.bgImage.includes('url(') && skin.bgSize === 'auto' ? 'contain' : skin.bgSize;
        box.style.backgroundPosition = skin.bgPosition;
        box.style.backgroundRepeat = skin.bgRepeat;
      }
      if (skin.borderWidth > 0 && skin.borderColor && skin.borderColor.a > 0.04) {
        const flatBorder = flattenOverBase(skin.borderColor, currentBgRgb);
        if (flatBorder) box.style.border = `${Math.min(1, skin.borderWidth)}px solid ${rgbToHex(flatBorder)}`;
      }
    }

    if (skin.textColor && skin.textColor.a > 0.05) box.style.color = rgbToHex(skin.textColor);

    const fg = skin.fg;
    if (fg) {
      if (fg.kind === 'img' && fg.imgSrc) {
        const img = doc.createElement('img');
        img.src = fg.imgSrc;
        img.alt = item.hint || '';
        img.draggable = false;
        box.appendChild(img);
      } else if (fg.kind === 'svg' && fg.innerHtml) {
        box.innerHTML = fg.innerHtml;
        const svgNode = box.querySelector('svg');
        if (svgNode) {
          const maxDim = Math.max(13, Math.round(size * 0.62));
          const asp = Math.max(0.4, Math.min(2.5, fg.aspect || 1));
          const sw = asp >= 1 ? maxDim : Math.max(10, Math.round(maxDim * asp));
          const sh = asp >= 1 ? Math.max(10, Math.round(maxDim / asp)) : maxDim;
          svgNode.setAttribute('width', String(sw));
          svgNode.setAttribute('height', String(sh));
          svgNode.style.width = `${sw}px`;
          svgNode.style.height = `${sh}px`;
        }
      } else if (fg.kind === 'icon-font') {
        const ic = doc.createElement(fg.tagName || 'i');
        ic.className = fg.className;
        ic.textContent = fg.text || '';
        if (fg.color) ic.style.color = fg.color;
        ic.style.fontSize = `${Math.max(12, Math.round(size * 0.52))}px`;
        box.appendChild(ic);
      } else if (fg.kind === 'css-shape') {
        const sh = doc.createElement('div');
        const maxDim = Math.max(12, Math.round(size * 0.58));
        const asp = Math.max(0.4, Math.min(2.5, fg.aspect || 1));
        sh.style.width = `${asp >= 1 ? maxDim : Math.max(10, Math.round(maxDim * asp))}px`;
        sh.style.height = `${asp >= 1 ? Math.max(10, Math.round(maxDim / asp)) : maxDim}px`;
        if (fg.backgroundColor) sh.style.backgroundColor = fg.backgroundColor;
        if (fg.backgroundImage) sh.style.backgroundImage = fg.backgroundImage;
        if (fg.clipPath) sh.style.clipPath = fg.clipPath;
        if (fg.maskImage) {
          sh.style.maskImage = fg.maskImage;
          sh.style.webkitMaskImage = fg.maskImage;
          sh.style.maskSize = 'contain';
          sh.style.webkitMaskSize = 'contain';
          sh.style.maskRepeat = 'no-repeat';
          sh.style.webkitMaskRepeat = 'no-repeat';
          sh.style.maskPosition = 'center';
          sh.style.webkitMaskPosition = 'center';
        }
        if (fg.borderRadius) sh.style.borderRadius = fg.borderRadius;
        box.appendChild(sh);
      } else if (fg.kind === 'text' && fg.text) {
        const sp = doc.createElement('span');
        sp.className = 'fd-skin-fg';
        sp.textContent = fg.text;
        if (fg.color) sp.style.color = fg.color;
        if (fg.fontFamily) sp.style.fontFamily = fg.fontFamily;
        sp.style.fontWeight = fg.fontWeight || '700';
        sp.style.fontStyle = fg.fontStyle || 'normal';
        const len = Array.from(fg.text).length;
        const fs = len <= 1 ? Math.max(12, Math.round(size * 0.54))
          : (len === 2 ? Math.max(10, Math.round(size * 0.36)) : Math.max(9, Math.round(size * 0.28)));
        sp.style.fontSize = `${fs}px`;
        box.appendChild(sp);
      }
    }
    return box;
  }

  // ===== 通知与完成状态检测 =====
  function isChildShown(node, targetWin) {
    if (!node || node.hidden) return false;
    if (node.style && (node.style.display === 'none' || node.style.visibility === 'hidden')) return false;
    const cls = getElClassStr(node);
    if (/(?:^|\s)(?:hidden|hide|d-none|is-hidden|invisible)(?:\s|$)/i.test(cls)) return false;
    try {
      const cs = targetWin.getComputedStyle(node);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return false;
    } catch (_) {}
    return true;
  }

  function detectNotification(item) {
    if (!config.enableNotify) return null;
    perf.notificationChecks++;
    const el = item.el;
    if (!el || !el.isConnected) return null;
    const targetWin = item.doc.defaultView || win;

    const explicitBadge = el.getAttribute('data-fm-unread') || el.getAttribute('data-dock-badge') || el.getAttribute('data-unread');
    if (explicitBadge && explicitBadge !== '0' && explicitBadge !== 'false') {
      const num = parseInt(explicitBadge, 10);
      return (Number.isFinite(num) && num > 0) ? { type: 'count', count: num } : { type: 'dot' };
    }
    const explicitStatus = (el.getAttribute('data-dock-status') || '').toLowerCase();
    if (explicitStatus === 'done' || explicitStatus === 'ready') return { type: 'done' };
    if (explicitStatus === 'busy' || explicitStatus === 'loading') return { type: 'busy' };

    let countVal = 0;
    let hasDot = false;
    let isBusy = false;
    let isDone = false;

    const selfCls = getElClassStr(el);
    const metaText = `${el.getAttribute('title') || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-tooltip') || ''}`;

    if (BUSY_CLASS_RE.test(selfCls) || BUSY_TEXT_RE.test(metaText)) isBusy = true;
    if (DONE_CLASS_RE.test(selfCls) || DONE_TEXT_RE.test(metaText)) isDone = true;
    if (UNREAD_CLASS_RE.test(selfCls) || UNREAD_TEXT_RE.test(metaText)) {
      const m = metaText.match(/(\d+)\s*(?:条|封|个)?\s*(?:未读|新消息|新私信|新通知|消息)/);
      if (m && parseInt(m[1], 10) > 0) countVal = Math.max(countVal, parseInt(m[1], 10));
      else hasDot = true;
    }

    const nodes = el.querySelectorAll('*');
    for (let i = 0; i < Math.min(nodes.length, 25); i++) {
      const n = nodes[i];
      if (SKIP_TAGS.has(n.tagName) || !isChildShown(n, targetWin)) continue;
      const cls = getElClassStr(n);
      const txt = (n.textContent || '').trim();

      if (BUSY_CLASS_RE.test(cls)) isBusy = true;
      if (DONE_CLASS_RE.test(cls) || /^[✓✔✅]$/.test(txt)) isDone = true;

      if (isBadgeNode(n)) {
        const attrNum = parseInt(n.getAttribute('data-unread') || n.getAttribute('data-count') || n.getAttribute('data-badge') || '', 10);
        if (Number.isFinite(attrNum) && attrNum > 0) countVal = Math.max(countVal, attrNum);
        else if (/^\d{1,3}\+?$/.test(txt) && parseInt(txt, 10) > 0) countVal = Math.max(countVal, parseInt(txt, 10));
        else if (/^[✓✔✅]$/.test(txt) || /done|check|ready|success/i.test(cls)) isDone = true;
        else if (txt !== '0') hasDot = true;
      }
    }

    if (isBusy) { item.wasBusy = true; item.doneLatched = false; }
    else if (item.wasBusy) { item.wasBusy = false; item.doneLatched = true; }

    if (countVal > 0) return { type: 'count', count: countVal };
    if (isBusy) return { type: 'busy' };
    if (isDone || item.doneLatched) return { type: 'done' };
    if (hasDot) return { type: 'dot' };
    return null;
  }

  function refreshItemNotif(fp) {
    const item = registry.get(fp);
    if (!item) return false;
    const prev = item.notif, next = detectNotification(item);
    if ((prev?.type || '') === (next?.type || '') && (prev?.count || 0) === (next?.count || 0)) return false;
    item.notif = next;return true;
  }

  function refreshOpenBadges(changed){
    if(!isOpen||isReleaseMode)return;
    // Update only the changed little badges. Keep original icon, skin, button,
    // ordering, settings, and scroll position, even under many notifications.
    for(const btn of panel.querySelectorAll('.fd-app[data-fp]')){
      const fp=btn.getAttribute('data-fp');if(!changed.has(fp))continue;
      const item=registry.get(fp),wrap=btn.querySelector('.fd-ball-wrap');if(!item||!wrap)continue;
      wrap.querySelector('.fd-notif-badge')?.remove();
      const badge=createNotifBadgeEl(item);if(badge)wrap.append(badge);
    }
  }
  function scheduleItemNotifCheck(fp) {
    if (!config.enableNotify || destroyed || !registry.has(fp)) return;
    dirtyNotifs.add(fp);
    if(notifTimer!==null)return;
    notifTimer=setTimeout(()=>{
      notifTimer=null;perf.notificationFlushes++;
      const changed=new Set();
      for(const id of dirtyNotifs)if(refreshItemNotif(id))changed.add(id);
      dirtyNotifs.clear();
      if(changed.size){updateHandleBadge();refreshOpenBadges(changed);}
    },160);
  }
  function cancelNotifWork(){
    if(notifTimer!==null)clearTimeout(notifTimer);notifTimer=null;dirtyNotifs.clear();
  }

  function createNotifBadgeEl(item) {
    if (item.tempReleased) {
      const b = doc.createElement('span');
      b.className = 'fd-notif-badge is-out';
      b.textContent = '出';
      return b;
    }
    const notif = item.notif;
    if (!notif || !config.enableNotify) return null;
    const b = doc.createElement('span');
    if (notif.type === 'count') { b.className = 'fd-notif-badge is-count'; b.textContent = notif.count > 99 ? '99+' : String(notif.count); }
    else if (notif.type === 'done') { b.className = 'fd-notif-badge is-done'; b.textContent = '✓'; }
    else if (notif.type === 'busy') { b.className = 'fd-notif-badge is-busy'; b.textContent = '…'; }
    else { b.className = 'fd-notif-badge is-dot'; }
    return b;
  }

  // ===== 雷达抓捕、关禁闭与安全就近定位 =====
  function isNativeProtected(el) {
    if (!el || el.nodeType !== 1 || SKIP_TAGS.has(el.tagName)) return true;
    for(let n=el;n;n=n.getRootNode?.()?.host) for (const sel of NATIVE_BLOCK_SELECTORS) {
      try { if (n.matches(sel) || n.closest(sel)) return true; } catch (_) {}
    }
    return false;
  }

  function unwrapTriggerIfContainerHasSiblingPanel(el, targetWin) {
    const children = Array.from(el.children || []);
    if (children.length < 2) return el;
    let hasSiblingPanel = false;
    let triggerBtn = null;
    for (const ch of children) {
      const idCls = `${ch.id || ''} ${getElClassStr(ch)}`;
      const role = ch.getAttribute('role') || '';
      const isPanelLike = /panel|menu|modal|drawer|popup|window|dialog|list|content|toast|bubble/i.test(idCls) ||
        role === 'group' || role === 'menu' || role === 'dialog';
      const isTriggerLike = (ch.tagName === 'BUTTON' || ch.getAttribute('role') === 'button') &&
        (/ball|launch|toggle|fab|trigger|btn/i.test(idCls) || ch.hasAttribute('aria-expanded'));
      if (isPanelLike) hasSiblingPanel = true;
      else if (isTriggerLike) triggerBtn = triggerBtn ? 'MULTIPLE' : ch;
      else {
        const cs = targetWin.getComputedStyle(ch);
        if (cs.display !== 'none' && cs.visibility !== 'hidden') {
          const r = ch.getBoundingClientRect();
          if (r.width >= 18 && r.width <= 240 && r.height >= 18 && r.height <= 240) {
            triggerBtn = triggerBtn ? 'MULTIPLE' : ch;
          }
        }
      }
    }
    return (hasSiblingPanel && triggerBtn && triggerBtn !== 'MULTIPLE') ? triggerBtn : el;
  }

  function isFloatingCandidate(el, targetDoc, isIframe, inFixedWrapper = false) {
    if (!el || el.nodeType !== 1) return false;
    if (jailedElements.has(el) || el.classList.contains(JAIL_CLASS)) return false;
    if (el.closest && el.closest(`.${JAIL_CLASS}`)) return false;
    if (el.getAttribute('data-st-flat-released') === '1' || el.closest?.('[data-st-flat-released="1"]')) return false;
    if (!isIframe && isNativeProtected(el)) return false;
    if (SKIP_TAGS.has(el.tagName)) return false;
    for (const item of registry.values()) { if (item.el === el) return false; }

    // 避免把刚弹出的桌宠/插件小菜单、气泡对话当成悬浮球误抓
    const idCls = `${el.id || ''} ${getElClassStr(el)}`;
    const role = el.getAttribute('role') || '';
    if (
      (/(?:^|[-_\s])(dialog|modal|menu|panel|popup|popover|drawer|bubble|tooltip|sheet|context|dropdown)(?:$|[-_\s])/i.test(idCls) ||
        role === 'dialog' || role === 'menu' || role === 'tooltip') &&
      !/(?:ball|fab|toggle|trigger|launch|pet|float)/i.test(idCls)
    ) {
      return false;
    }

    const targetWin = targetDoc.defaultView || win;
    let cs;
    try { cs = targetWin.getComputedStyle(el); } catch (_) { return false; }

    if (inFixedWrapper && el.tagName === 'BUTTON' && el.getAttribute('aria-expanded') === 'true') return true;
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return false;
    if (cs.pointerEvents === 'none') return false;

    const pos = cs.position;
    const z = parseInt(cs.zIndex, 10);
    const isFixed = pos === 'fixed';
    const isTopAbsolute = pos === 'absolute' && !Number.isNaN(z) && z >= 50 &&
      (el.parentElement === targetDoc.body || el.parentElement === targetDoc.documentElement || el.parentElement?.id === 'sheld');
    const isInteractiveInFixedShell = inFixedWrapper &&
      (el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'button');
    if (!isFixed && !isTopAbsolute && !isInteractiveInFixedShell) return false;

    const r = el.getBoundingClientRect();
    const vw = targetWin.innerWidth || 1000;
    const vh = targetWin.innerHeight || 800;
    if (r.width < 18 || r.height < 18 || r.width > vw * 0.45 || r.height > vh * 0.45) return false;
    // 保护顶部左右角落的常用功能快捷按钮，避免自动抓捕误伤
    if (!isIframe && r.top < 56 && r.height <= 60 && (r.left < 220 || r.right > vw - 220)) return false;

    const isActionTag = el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'button';
    if (isActionTag && r.width <= 220 && r.height <= 220) return true;
    return (r.width <= 150 && r.height <= 180) || (r.width <= 180 && r.height <= 72);
  }

  function setInlineIfChanged(el,property,value,priority=''){
    if(el.style.getPropertyValue(property)!==value||el.style.getPropertyPriority(property)!==priority)el.style.setProperty(property,value,priority);
  }
  function enforceJailStyles(el) {
    if (!el || !jailedElements.has(el)) return;
    reapplyingGuard.add(el);
    try {
      if (!el.classList.contains(JAIL_CLASS)) el.classList.add(JAIL_CLASS);
      if (el.getAttribute(JAIL_ATTR) !== '1') el.setAttribute(JAIL_ATTR, '1');
      if (el.style.getPropertyValue('display') !== 'none' || el.style.getPropertyPriority('display') !== 'important') {
        el.style.setProperty('display', 'none', 'important');
      }
      if (el.style.getPropertyValue('visibility') !== 'hidden' || el.style.getPropertyPriority('visibility') !== 'important') {
        el.style.setProperty('visibility', 'hidden', 'important');
      }
      if (el.id === 'gf-visual') {
        const gfContainer = el.closest?.('.gf-root-container');
        if (gfContainer) {
          setInlineIfChanged(gfContainer,'pointer-events','none','important');
          const gfMenu = gfContainer.querySelector('#gf-menu');
          if (gfMenu) setInlineIfChanged(gfMenu,'pointer-events','auto','important');
          const gfBubble = gfContainer.querySelector('#gf-bubble');
          if (gfBubble) setInlineIfChanged(gfBubble,'pointer-events','auto','important');
        }
      }
    } finally {
      reapplyingGuard.delete(el);
    }
  }

  function restoreOriginalDisplay(el) {
    reapplyingGuard.add(el);
    try {
      el.classList.remove(JAIL_CLASS);
      el.removeAttribute(JAIL_ATTR);
      if (el.id === 'gf-visual') {
        const gfContainer = el.closest?.('.gf-root-container');
        if (gfContainer) gfContainer.style.removeProperty('pointer-events');
      }
      const origD = el.dataset.stFlatOrigDisplay;
      const origDPrio = el.dataset.stFlatOrigDisplayPrio;
      if (origD) el.style.setProperty('display', origD, origDPrio || '');
      else el.style.removeProperty('display');

      const origV = el.dataset.stFlatOrigVis;
      const origVPrio = el.dataset.stFlatOrigVisPrio;
      if (origV) el.style.setProperty('visibility', origV, origVPrio || '');
      else el.style.removeProperty('visibility');
    } finally {
      reapplyingGuard.delete(el);
    }
  }

  function findMovableHost(el, targetWin) {
    let cur = el;
    const vp = getViewportBox();
    for (let i = 0; i < 3 && cur && cur !== doc.body && cur !== doc.documentElement; i++) {
      let cs;
      try { cs = targetWin.getComputedStyle(cur); } catch (_) { break; }
      if (cs.position === 'fixed') {
        const r = cur.getBoundingClientRect();
        // 不移动全屏宿主容器（如 100vw×100vh 的覆盖层）
        if (r.width < vp.width * 0.72 && r.height < vp.height * 0.72) return cur;
        return null;
      }
      if (cs.position === 'absolute') {
        const r = cur.getBoundingClientRect();
        const parent = cur.parentElement;
        if (parent && r.width < vp.width * 0.72 && r.height < vp.height * 0.72) {
          let pcs = null;
          try { pcs = targetWin.getComputedStyle(parent); } catch (_) {}
          if (pcs && pcs.position === 'fixed' && pcs.pointerEvents === 'none') return cur;
        }
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function saveOriginalPosition(item, targetEl) {
    if (!targetEl || item.savedPos) return;
    const st = targetEl.style;
    item.savedPos = {
      target: targetEl,
      left: [st.getPropertyValue('left'), st.getPropertyPriority('left')],
      top: [st.getPropertyValue('top'), st.getPropertyPriority('top')],
      right: [st.getPropertyValue('right'), st.getPropertyPriority('right')],
      bottom: [st.getPropertyValue('bottom'), st.getPropertyPriority('bottom')],
    };
  }

  function restoreOriginalPosition(item) {
    if (!item?.savedPos) return;
    const saved = item.savedPos;
    const el = saved.target;
    item.savedPos = null;
    if (!el || !el.isConnected) return;
    reapplyingGuard.add(el);
    try {
      for (const prop of ['left', 'top', 'right', 'bottom']) {
        const [val, prio] = saved[prop];
        if (val) el.style.setProperty(prop, val, prio || '');
        else el.style.removeProperty(prop);
      }
    } finally {
      reapplyingGuard.delete(el);
    }
  }

  // 安全差值移位：兼容 transform: translate(...) 桌宠，绝不叠加坐标导致飞出屏幕，也不锁死 !important
  function relocateNearDock(item, targetWin, anchor) {
    if (!item?.el || !anchor) return false;
    const moveEl = findMovableHost(item.el, targetWin);
    if (!moveEl) return false;

    let cs;
    try { cs = targetWin.getComputedStyle(moveEl); } catch (_) { return false; }

    const beforeRect = moveEl.getBoundingClientRect();
    if (beforeRect.width < 4 || beforeRect.height < 4) return false;

    const elW = Math.max(24, beforeRect.width);
    const elH = Math.max(24, beforeRect.height);
    const vp = getViewportBox();

    const ref = anchor.btnRect || anchor.panelRect || anchor.handleRect;
    let tx;
    let ty;
    if (ref && ref.width > 0) {
      tx = Math.round(ref.left + ref.width / 2 - elW / 2);
      ty = Math.round(ref.top + ref.height / 2 - elH / 2);
    } else {
      tx = anchor.side === 'right' ? Math.round(vp.left + vp.width - elW - 32) : vp.left + 32;
      ty = Math.round(vp.top + vp.height * config.topRatio);
    }

    const padX = Math.min(20, Math.round(vp.width * 0.05));
    const minX = vp.left + padX;
    const maxX = Math.max(minX, vp.left + vp.width - elW - padX);
    const minY = vp.top + 56;
    const maxY = Math.max(minY, vp.top + vp.height - elH - 36);
    tx = Math.max(minX, Math.min(maxX, tx));
    ty = Math.max(minY, Math.min(maxY, ty));

    const curLeft = parsePx(cs.left);
    const curTop = parsePx(cs.top);
    const nextLeft = Math.round(curLeft + (tx - beforeRect.left));
    const nextTop = Math.round(curTop + (ty - beforeRect.top));

    saveOriginalPosition(item, moveEl);
    reapplyingGuard.add(moveEl);
    try {
      moveEl.style.setProperty('left', `${nextLeft}px`);
      moveEl.style.setProperty('top', `${nextTop}px`);
      moveEl.style.setProperty('right', 'auto');
      moveEl.style.setProperty('bottom', 'auto');
    } finally {
      reapplyingGuard.delete(moveEl);
    }

    // 二次校验：若移位后因特殊 CSS 跑出屏幕，立即回滚原坐标
    const check = moveEl.getBoundingClientRect();
    if (
      check.right < vp.left + 8 || check.left > vp.left + vp.width - 8 ||
      check.bottom < vp.top + 8 || check.top > vp.top + vp.height - 8
    ) {
      restoreOriginalPosition(item);
      return false;
    }
    return true;
  }

  function isAncestorHiddenByDisplay(el, targetWin) {
    let cur = el?.parentElement || el?.getRootNode?.()?.host;
    while (cur && cur !== doc.body && cur !== doc.documentElement) {
      if (cur.hidden) return true;
      if (cur.style && cur.style.display === 'none') return true;
      try {
        const cs=targetWin.getComputedStyle(cur);if(cs.display==='none'||cs.visibility==='hidden'||parseFloat(cs.opacity)<.05)return true;
      } catch (_) {}
      cur = cur.parentElement || cur.getRootNode?.()?.host;
    }
    return false;
  }

  function isElementNormallyVisible(el, targetWin) {
    if (!el || !el.isConnected || el.hidden) return false;
    if (isAncestorHiddenByDisplay(el, targetWin)) return false;
    if (!jailedElements.has(el) && !el.classList.contains(JAIL_CLASS)) {
      if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) return false;
      const cls = getElClassStr(el);
      if (/(?:^|\s)(?:hidden|hide|d-none|is-hidden|invisible|closed|is-closed)(?:\s|$)/i.test(cls)) return false;
      try {
        const cs = targetWin.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return false;
      } catch (_) {}
    }
    return true;
  }

  function dismissClosedItem(fp, keepScriptDisplayNone = false) {
    const item = registry.get(fp);
    if (!item) return;
    const el = item.el;
    if (el) {
      restoreOriginalPosition(item);
      detachElementGuard(el);
      jailedElements.delete(el);
      const keepDisplay=keepScriptDisplayNone&&el.style.display==='none'&&el.style.getPropertyPriority('display')==='';
      const keepVisibility=keepScriptDisplayNone&&el.style.visibility==='hidden'&&el.style.getPropertyPriority('visibility')==='';
      restoreOriginalDisplay(el);
      if(keepDisplay)setInlineIfChanged(el,'display','none');
      if(keepVisibility)setInlineIfChanged(el,'visibility','hidden');
      delete el.dataset.stFlatOrigDisplay;
      delete el.dataset.stFlatOrigDisplayPrio;
      delete el.dataset.stFlatOrigVis;
      delete el.dataset.stFlatOrigVisPrio;
    }
    registry.delete(fp);
    outsideRecall.delete(item);unwatchExpansion(item);syncOutsideListener();
    watchClosedItem(item);
    if (selectedFp === fp) selectedFp = null;
    if (registry.size === 0) isReleaseMode = false;
    updateHandleBadge();
    if (isOpen) { renderPanel(); positionPanel(); }
    if (isSettingsOpen) renderSettingsModal();
  }

  function releaseItemCompletely(item) {
    if (!item) return;
    if (!config.whitelist.includes(item.fp)) config.whitelist.push(item.fp);
    knownMounts.delete(item.fp);
    const sel = item.el ? buildSelector(item.el) : null;
    config.manualSelectors = config.manualSelectors.filter((s) => {
      if (sel && s === sel) return false;
      if (!item.el) return true;
      try {
        const matched = Array.from(doc.querySelectorAll(s));
        if (matched.some((n) => n === item.el || n.contains(item.el) || item.el.contains(n))) return false;
      } catch (_) {}
      return true;
    });
    config.manualShadowSelectors=config.manualShadowSelectors.filter(entry=>{
      try{return !Array.from(shadowScope(entry)?.querySelectorAll(entry.selector)||[]).some(n=>n===item.el||n.contains(item.el)||item.el?.contains(n));}catch{return true;}
    });
    saveConfig();
    queueObserverRebuild();
    try { item.el?.setAttribute('data-st-flat-released', '1'); } catch (_) {}
    if (item.el) unjailElement(item.el);
    registry.delete(item.fp);
    if (selectedFp === item.fp) selectedFp = null;
    if (registry.size === 0) isReleaseMode = false;
    updateHandleBadge();
  }

  // Three shared observers, regardless of ball count. No document/chat subtree
  // observer. Guard attributes, optional notification subtrees, and direct
  // ancestor/lifecycle records are deliberately separated.
  const ROOT_GUARD_ATTRS=['style','class','hidden',JAIL_ATTR];
  const NOTIF_ATTRS=['class','style','hidden','id','title','aria-label','data-tooltip','data-dock-badge','data-dock-status','data-unread','data-fm-unread','data-count','data-badge'];
  function visibilityStyleChanged(m){
    const old=String(m.oldValue||''),st=m.target.style;
    if(!st)return false;
    const prop=name=>{const re=new RegExp('(?:^|;)\\s*'+name+'\\s*:\\s*([^;]*)','ig');let match,value='';while((match=re.exec(old)))value=match[1].replace(/\s*!important\s*$/i,'').trim();return value;};
    const opacity=value=>value!==''&&Number(value)<.05;
    return prop('display')!==st.display||prop('visibility')!==st.visibility||opacity(prop('opacity'))!==opacity(st.opacity);
  }
  function composedParent(n){return n?.parentNode||n?.host||null;}
  function ownership(n){
    for(let cur=n?.nodeType===1?n:n?.parentElement;cur;cur=composedParent(cur)){
      const record=elementGuards.get(cur);if(record&&!record.closed)return record;
      if(cur===doc.body||cur===doc.documentElement||cur.nodeType===9)break;
    }return null;
  }
  function stillJailed(el){
    return el.classList.contains(JAIL_CLASS)&&el.getAttribute(JAIL_ATTR)==='1'&&
      el.style.getPropertyValue('display')==='none'&&el.style.getPropertyPriority('display')==='important'&&
      el.style.getPropertyValue('visibility')==='hidden'&&el.style.getPropertyPriority('visibility')==='important';
  }
  function nativeClosed(el){
    return el.hidden||(el.style.display==='none'&&el.style.getPropertyPriority('display')==='')||
      (el.style.visibility==='hidden'&&el.style.getPropertyPriority('visibility')==='')||
      /(?:^|\s)(?:hidden|hide|d-none|is-hidden|closed|is-closed)(?:\s|$)/i.test(getElClassStr(el));
  }
  function reopenKnown(record){
    const el=record.el;if(!record.closed||destroyed)return;
    if(!el.isConnected||(!record.forceManual&&!config.autoCapture)){detachElementGuard(el);return;}
    if(!isElementNormallyVisible(el,record.doc.defaultView||win))return;
    detachElementGuard(el);
    if(jailElement(el,record.doc,record.isIframe,record.forceManual))refreshDockAfterMembership();
  }
  function handleGuardMutations(records){
    const changed=new Map();
    for(const m of records){const r=elementGuards.get(m.target);if(!r)continue;
      if(r.closed&&m.attributeName==='style'&&!visibilityStyleChanged(m))continue;
      changed.set(r.el,r);}
    for(const r of changed.values()){
      if(elementGuards.get(r.el)!==r)continue;
      const el=r.el,item=registry.get(r.fp);
      if(r.closed){reopenKnown(r);continue;}
      if(!item||!jailedElements.has(el)||reapplyingGuard.has(el)||item.probing)continue;
      if(item.tempReleased){if(item.autoRecallOnOutside)scheduleExpansionCheck();continue;}
      if(nativeClosed(el)){dismissClosedItem(r.fp,true);continue;}
      if(!stillJailed(el))enforceJailStyles(el);
    }
  }
  function handleBadgeMutations(records){
    if(!config.enableNotify)return;
    for(const m of records){
      const r=ownership(m.target);if(!r)continue;
      const item=registry.get(r.fp);
      if(!item||item.probing||item.tempReleased)continue;
      if(m.type==='attributes'){
        if(m.attributeName==='style'&&(m.target===r.el||!visibilityStyleChanged(m)))continue;
        if(m.attributeName==='class'&&m.target===r.el){
          const trim=v=>String(v||'').split(/\s+/).filter(c=>c&&c!==JAIL_CLASS).join(' ');
          if(trim(m.oldValue)===trim(getElClassStr(r.el)))continue;
        }
      }
      scheduleItemNotifCheck(r.fp);
    }
  }
  function watchScope(node,needAttrs=false){
    if(!node)return;
    const owner=node.ownerDocument||doc,attrs=needAttrs&&node.nodeType===1&&node!==owner.body&&node!==owner.documentElement;
    if(watchedScopes.has(node)&&(!attrs||watchedScopes.get(node)))return;
    if(!scopeObserver)scopeObserver=new MutationObserver(handleScopeMutations);
    scopeObserver.observe(node,attrs?{childList:true,attributes:true,attributeFilter:['style','hidden','class'],attributeOldValue:true}:{childList:true});
    watchedScopes.set(node,attrs);
  }
  function indexScopes(record){
    if(!record.el.isConnected)return;
    for(let n=composedParent(record.el);n&&n.nodeType!==9;n=composedParent(n)){
      if(n===doc.documentElement||n===doc.body||n.nodeType===1||n.nodeType===11){
        let records=affectedScopes.get(n);if(!records)affectedScopes.set(n,records=new Set());records.add(record);watchScope(n,true);
      }
      if(n===doc.documentElement||n===record.doc.documentElement)break;
    }
  }
  function watchDiscovery(){
    if(!config.autoCapture&&!config.manualSelectors.length&&!config.manualShadowSelectors.length)return;
    watchScope(doc.body);watchScope(doc.documentElement);watchScope(doc.getElementById('sheld'));
    for(const entry of config.manualShadowSelectors){
      const scope=shadowScope(entry);if(scope)watchScope(scope);
    }
    for(const [fp,entry] of knownMounts){
      if(!entry.forceManual&&!config.autoCapture){knownMounts.delete(fp);continue;}
      entry.parents=entry.parents.filter(n=>n.isConnected);
      if(!entry.parents.length){knownMounts.delete(fp);continue;}
      for(const n of entry.parents)watchScope(n);
    }
  }
  function rememberMount(item){
    // A re-created ball may have the same ID but a new DOM node. Retain only
    // the narrow previously selected mount path, not a document subtree.
    const parents=[];
    for(let n=composedParent(item.el);n&&n.nodeType!==9&&parents.length<6;n=composedParent(n)){
      parents.push(n);if(n===item.doc.body||n===item.doc.documentElement)break;
    }
    knownMounts.set(item.fp,{parents,forceManual:item.forceManual,id:item.el.id||'',shadow:shadowSelection(item.el),doc:item.doc,isIframe:item.isIframe});
  }
  function observeRecord(record){
    if(!guardObserver)guardObserver=new MutationObserver(handleGuardMutations);
    guardObserver.observe(record.el,{attributes:true,attributeFilter:ROOT_GUARD_ATTRS,attributeOldValue:true});
    if(config.enableNotify&&!record.closed){
      if(!badgeObserver)badgeObserver=new MutationObserver(handleBadgeMutations);
      badgeObserver.observe(record.el,{attributes:true,attributeFilter:NOTIF_ATTRS,attributeOldValue:true,childList:true,characterData:true,subtree:true});
    }
    indexScopes(record);
  }
  function queueObserverRebuild(){
    if(rebuildQueued||destroyed)return;rebuildQueued=true;
    Promise.resolve().then(()=>{
      rebuildQueued=false;if(destroyed)return;
      // Drain meaningful pending records before reconnecting; membership
      // changes do not discard another ball's close/unread event.
      const g=guardObserver?.takeRecords()||[],b=badgeObserver?.takeRecords()||[],a=scopeObserver?.takeRecords()||[];
      if(g.length)handleGuardMutations(g);if(b.length)handleBadgeMutations(b);if(a.length)handleScopeMutations(a);
      guardObserver?.disconnect();badgeObserver?.disconnect();scopeObserver?.disconnect();
      guardObserver=badgeObserver=scopeObserver=null;affectedScopes.clear();watchedScopes.clear();
      for(const record of elementGuards.values())observeRecord(record);
      watchDiscovery();
    });
  }
  function attachElementGuard(el, fp) {
    if(elementGuards.has(el))return;
    const item=registry.get(fp);if(!item)return;
    const record={el,fp,doc:item.doc,isIframe:item.isIframe,forceManual:item.forceManual,closed:false};
    elementGuards.set(el,record);observeRecord(record);
  }
  function detachElementGuard(el) {
    const record=elementGuards.get(el);if(!record)return;
    elementGuards.delete(el);dirtyNotifs.delete(record.fp);
    for(const records of affectedScopes.values())records.delete(record);
    queueObserverRebuild();
  }
  function watchClosedItem(item){
    if(destroyed||!item.el?.isConnected||(!item.forceManual&&!config.autoCapture))return;
    const record={el:item.el,fp:item.fp,doc:item.doc,isIframe:item.isIframe,forceManual:item.forceManual,closed:true};
    elementGuards.set(item.el,record);observeRecord(record);
  }
  function handleScopeMutations(records){
    const affected=new Set();
    for(const m of records){
      const entries=affectedScopes.get(m.target);
      if(m.type==='attributes'){
        if(m.attributeName==='style'&&!visibilityStyleChanged(m))continue;
        if(m.attributeName==='class'&&m.oldValue===getElClassStr(m.target))continue;
        if(entries)for(const r of entries)affected.add(r);
      }else{
        // Unrelated additions into body do not cause 24 visibility/layout
        // checks. Only a registered node's own removal/reparent needs one.
        if(m.removedNodes.length&&entries)for(const r of entries){
          if(!r.el.isConnected||Array.from(m.removedNodes).some(n=>n===r.el||n.nodeType===1&&n.contains(r.el)||n===r.el.getRootNode()?.host))affected.add(r);
        }
        if(config.autoCapture||config.manualSelectors.length||config.manualShadowSelectors.length)
          for(const n of m.addedNodes)if(n.nodeType===1&&!isNativeProtected(n)&&!n.closest?.('.'+JAIL_CLASS))addedRoots.add(n);
      }
    }
    for(const r of affected){
      if(elementGuards.get(r.el)!==r)continue;
      if(r.closed){reopenKnown(r);continue;}
      const item=registry.get(r.fp);if(!item||item.probing)continue;
      perf.scopeChecks++;if(!r.el.isConnected||!isElementNormallyVisible(r.el,r.doc.defaultView||win))dismissClosedItem(r.fp);
      else {indexScopes(r);}
    }
    if(addedRoots.size)scheduleIncrementalScan();
  }

  function jailElement(rawEl, targetDoc, isIframe, forceManual = false) {
    if (!rawEl || rawEl.nodeType !== 1) return false;
    if (!isIframe && isNativeProtected(rawEl)) return false;

    const targetWin = targetDoc.defaultView || win;
    const gfVisual = rawEl.classList?.contains('gf-root-container') ? rawEl.querySelector('#gf-visual') : null;
    const el = gfVisual || (forceManual ? rawEl : unwrapTriggerIfContainerHasSiblingPanel(rawEl, targetWin));
    if (jailedElements.has(el) || el.classList.contains(JAIL_CLASS)) return false;
    if(elementGuards.get(el)?.closed)detachElementGuard(el);
    for (const it of registry.values()) { if (it.el === el) return false; }

    const fp = computeUniqueFingerprint(el, isIframe);
    if (!forceManual && config.whitelist.includes(fp)) return false;
    if (forceManual) config.whitelist = config.whitelist.filter((x) => x !== fp);

    const skin = captureSkin(el, targetDoc);
    const rootNode = typeof el.getRootNode === 'function' ? el.getRootNode() : targetDoc;
    injectJailStyle(rootNode || targetDoc);

    el.dataset.stFlatOrigDisplay = el.style.getPropertyValue('display') || '';
    el.dataset.stFlatOrigDisplayPrio = el.style.getPropertyPriority('display') || '';
    el.dataset.stFlatOrigVis = el.style.getPropertyValue('visibility') || '';
    el.dataset.stFlatOrigVisPrio = el.style.getPropertyPriority('visibility') || '';

    jailedElements.add(el);
    enforceJailStyles(el);

    if (!forceManual && el.getAttribute('aria-expanded') === 'true' && !autoCollapsedOnce.has(el)) {
      autoCollapsedOnce.add(el);
      const siblingCollapse = el.parentElement?.querySelector('.nyb-collapse, [aria-label*="收起"], [data-action="collapse"]');
      setTimeout(() => { try { if (siblingCollapse?.isConnected) siblingCollapse.click(); } catch (_) {} }, 60);
    }

    const item = {
      fp, el, doc: targetDoc, isIframe, forceManual,
      defaultLabel: extractDefaultLabel(el, registry.size + 1),
      hint: getRawHint(el),
      autoColor: PALETTE[hashString(fp) % PALETTE.length],
      skin,
      notif: null,
      wasBusy: false,
      doneLatched: false,
      tempReleased: false,
      autoRecallOnOutside: false,
      probing: false,
      savedPos: null,
      addedAt: Date.now() + registry.size,
    };
    item.notif = detectNotification(item);
    registry.set(fp, item);
    rememberMount(item);
    try { attachElementGuard(el, fp); } catch (_) {}
    return true;
  }

  function unjailElement(el) {
    if (!el) return;
    for (const item of registry.values()) {
      if (item.el === el){restoreOriginalPosition(item);outsideRecall.delete(item);unwatchExpansion(item);}
    }
    syncOutsideListener();
    detachElementGuard(el);
    jailedElements.delete(el);
    restoreOriginalDisplay(el);
    delete el.dataset.stFlatOrigDisplay;
    delete el.dataset.stFlatOrigDisplayPrio;
    delete el.dataset.stFlatOrigVis;
    delete el.dataset.stFlatOrigVisPrio;
  }

  function scheduleExpansionCheck(){
    if(expansionTimer!==null||!expandedItems.size)return;
    expansionTimer=setTimeout(()=>{
      expansionTimer=null;
      for(const item of [...expandedItems]){
        if(!item.el?.isConnected||!item.tempReleased){unwatchExpansion(item);continue;}
        const base=item.expansionBaseline,el=item.el,w=item.doc.defaultView||win;
        if(!base)continue;
        if(!isElementNormallyVisible(el,w)){dismissClosedItem(item.fp,true);continue;}
        const r=el.getBoundingClientRect();
        if(r.width<=base.w+24&&r.height<=base.h+24&&countVisibleDescendants(el,w)<=base.visible)recallItem(item);
      }
    },90);
  }
  function rebuildExpansionWatch(){
    expansionObserver?.disconnect();expansionResize?.disconnect();
    expansionObserver=expansionResize=null;
    if(!expandedItems.size||destroyed)return;
    expansionObserver=new MutationObserver(scheduleExpansionCheck);
    if(win.ResizeObserver)expansionResize=new win.ResizeObserver(scheduleExpansionCheck);
    for(const item of expandedItems){
      const el=item.el;if(!el?.isConnected)continue;
      expansionObserver.observe(el,{attributes:true,attributeFilter:['style','class','hidden','open','aria-expanded'],childList:true});
      expansionResize?.observe(el);
      // The standalone proxy already bounds its visible-descendant inspection
      // to 40 nodes. Observe only those while the selected app is expanded.
      for(const n of Array.from(el.querySelectorAll('*')).slice(0,40)){
        if(SKIP_TAGS.has(n.tagName))continue;
        expansionObserver.observe(n,{attributes:true,attributeFilter:['style','class','hidden','open','aria-expanded'],childList:true});
      }
    }
  }
  function watchExpansion(item){if(!item.expansionBaseline)return;expandedItems.add(item);rebuildExpansionWatch();}
  function unwatchExpansion(item){if(!expandedItems.delete(item))return;item.expansionBaseline=null;rebuildExpansionWatch();}
  function releaseTemporarily(item, autoRecallOnOutside) {
    if (!item?.el?.isConnected) return;
    item.tempReleased = true;
    item.autoRecallOnOutside = Boolean(autoRecallOnOutside);
    if(item.autoRecallOnOutside){outsideRecall.add(item);watchExpansion(item);}else outsideRecall.delete(item);syncOutsideListener();
    restoreOriginalDisplay(item.el);
    updateHandleBadge();
    if (isOpen) renderPanel();
  }

  function recallItem(item) {
    if (!item?.el?.isConnected) return;
    item.tempReleased = false;
    item.autoRecallOnOutside = false;
    outsideRecall.delete(item);unwatchExpansion(item);syncOutsideListener();
    restoreOriginalPosition(item);
    jailedElements.add(item.el);
    enforceJailStyles(item.el);
    updateHandleBadge();
    if (isOpen) renderPanel();
  }

  // ===== 桌宠级强化代理点击（差值就近 + Pointer/Mouse + 移动端 Touch 回退） =====
  function withSafePointerCapture(nodes, fn) {
    const patches = [];
    for (const n of nodes) {
      if (!n) continue;
      const hadSet = Object.prototype.hasOwnProperty.call(n, 'setPointerCapture');
      const hadRel = Object.prototype.hasOwnProperty.call(n, 'releasePointerCapture');
      const prevSet = n.setPointerCapture;
      const prevRel = n.releasePointerCapture;
      try {
        n.setPointerCapture = () => {};
        n.releasePointerCapture = () => {};
        patches.push({ n, hadSet, hadRel, prevSet, prevRel });
      } catch (_) {}
    }
    try { return fn(); }
    finally {
      for (const p of patches) {
        try {
          if (p.hadSet) p.n.setPointerCapture = p.prevSet; else delete p.n.setPointerCapture;
          if (p.hadRel) p.n.releasePointerCapture = p.prevRel; else delete p.n.releasePointerCapture;
        } catch (_) {}
      }
    }
  }

  function countVisibleDescendants(el, targetWin) {
    let count = 0;
    const nodes = el.querySelectorAll('*');
    for (let i = 0; i < Math.min(nodes.length, 40); i++) {
      const n = nodes[i];
      if (SKIP_TAGS.has(n.tagName)) continue;
      if (isChildShown(n, targetWin)) {
        const r = n.getBoundingClientRect();
        if (r.width >= 10 && r.height >= 10) count++;
      }
    }
    return count;
  }

  // 检测外部弹层/菜单/弹窗变化（含 ShadowRoot 面板），用来判断点击是否已经生效
  function getExternalPopupSignature(targetDoc, excludeEl) {
    const targetWin = targetDoc.defaultView || win;
    const sig = [];
    const parents = [targetDoc.body, targetDoc.documentElement].filter(Boolean);
    for (const parent of parents) {
      for (const ch of Array.from(parent.children)) {
        if (ch === root || ch === probe || ch === excludeEl || ch.tagName === 'HEAD' || ch.tagName === 'BODY' || SKIP_TAGS.has(ch.tagName)) continue;
        if (ch.id === 'sheld' || ch.id === 'top-bar' || ch.id === 'top-settings-holder') continue;
        let cs;
        try { cs = targetWin.getComputedStyle(ch); } catch (_) { continue; }
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
        const r = ch.getBoundingClientRect();
        if (r.width >= 20 && r.height >= 20) {
          sig.push(`${ch.tagName}#${ch.id}:${Math.round(r.width)}x${Math.round(r.height)}`);
        }
        if (cs.pointerEvents === 'none') {
          const kids = ch.shadowRoot ? Array.from(ch.shadowRoot.children) : Array.from(ch.children);
          for (const k of kids) {
            if (k === excludeEl || SKIP_TAGS.has(k.tagName)) continue;
            let kcs;
            try { kcs = targetWin.getComputedStyle(k); } catch (_) { continue; }
            if (kcs.display === 'none' || kcs.visibility === 'hidden' || parseFloat(kcs.opacity) < 0.05) continue;
            const kr = k.getBoundingClientRect();
            if (kr.width >= 20 && kr.height >= 20) {
              sig.push(`s:${k.tagName}#${k.id}.${getElClassStr(k)}:${Math.round(kr.width)}x${Math.round(kr.height)}`);
            }
          }
        }
      }
    }
    return sig.join('|');
  }

  // 获取宿主容器内可见的兄弟弹层节点（如桌宠容器内与本体同级的菜单/气泡）
  function getVisibleSiblingPopups(el, targetWin) {
    const out = [];
    const parents = [];
    const p1 = el?.parentElement;
    if (p1 && p1 !== doc.body && p1 !== doc.documentElement && p1.id !== 'sheld') {
      parents.push({ parent: p1, skip: el });
      const p2 = p1.parentElement;
      if (p2 && p2 !== doc.body && p2 !== doc.documentElement && p2.id !== 'sheld') {
        const vp = getViewportBox();
        const r2 = p2.getBoundingClientRect();
        if (r2.width < vp.width * 0.72 && r2.height < vp.height * 0.72) {
          parents.push({ parent: p2, skip: p1 });
        }
      }
    }
    for (const { parent, skip } of parents) {
      for (const ch of Array.from(parent.children)) {
        if (ch === skip || SKIP_TAGS.has(ch.tagName)) continue;
        let cs;
        try { cs = targetWin.getComputedStyle(ch); } catch (_) { continue; }
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const r = ch.getBoundingClientRect();
        if (r.width >= 12 && r.height >= 12) out.push({ node: ch, cs, rect: r });
      }
    }
    return out;
  }

  // 检测宿主容器内兄弟节点弹层变化
  function getSiblingPopupSignature(el, targetWin) {
    return getVisibleSiblingPopups(el, targetWin)
      .map(({ node: ch, cs, rect: r }) => {
        const visFlag = parseFloat(cs.opacity) >= 0.05 ? 'v' : 'h';
        return `${ch.tagName}#${ch.id}.${getElClassStr(ch)}:${cs.display}:${visFlag}:${Math.round(r.width)}x${Math.round(r.height)}`;
      })
      .join('|');
  }

  // 若新展开的菜单/气泡溢出视口（如桌宠靠右边缘导致 left:100% 菜单飞出屏幕），自动将宿主容器拉回视口内
  function ensurePopupInViewport(item, targetWin, popups) {
    if (!popups || !popups.length) return false;
    const moveEl = findMovableHost(item.el, targetWin);
    if (!moveEl) return false;
    const vp = getViewportBox();
    let minL = Infinity;
    let minT = Infinity;
    let maxR = -Infinity;
    let maxB = -Infinity;
    for (const p of popups) {
      const r = p.node.getBoundingClientRect();
      if (r.width < 12 || r.height < 12) continue;
      if (r.left < minL) minL = r.left;
      if (r.top < minT) minT = r.top;
      if (r.right > maxR) maxR = r.right;
      if (r.bottom > maxB) maxB = r.bottom;
    }
    if (!Number.isFinite(minL)) return false;
    const pad = 12;
    let dx = 0;
    let dy = 0;
    if (maxR > vp.left + vp.width - pad) dx = (vp.left + vp.width - pad) - maxR;
    if (minL + dx < vp.left + pad) dx = (vp.left + pad) - minL;
    if (maxB > vp.top + vp.height - pad) dy = (vp.top + vp.height - pad) - maxB;
    if (minT + dy < vp.top + pad) dy = (vp.top + pad) - minT;
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return false;
    let cs;
    try { cs = targetWin.getComputedStyle(moveEl); } catch (_) { return false; }
    const curLeft = parsePx(cs.left);
    const curTop = parsePx(cs.top);
    saveOriginalPosition(item, moveEl);
    reapplyingGuard.add(moveEl);
    try {
      moveEl.style.setProperty('left', `${Math.round(curLeft + dx)}px`);
      moveEl.style.setProperty('top', `${Math.round(curTop + dy)}px`);
      moveEl.style.setProperty('right', 'auto');
      moveEl.style.setProperty('bottom', 'auto');
    } finally {
      reapplyingGuard.delete(moveEl);
    }
    return true;
  }

  function resolveHitTarget(el, targetWin) {
    if (el.tagName === 'BUTTON' || el.tagName === 'A') return el;

    // 优先跳过像关闭/静音这类小辅助按钮，命中主体可点元素
    const btns = Array.from(el.querySelectorAll('button, [role="button"], a'))
      .filter((b) => {
        if (isInBadge(b, el) || !isChildShown(b, targetWin)) return false;
        if (targetWin.getComputedStyle(b).pointerEvents === 'none') return false;
        const idCls = `${b.id || ''} ${getElClassStr(b)} ${b.getAttribute('aria-label') || ''}`;
        if (/close|dismiss|mute|hide|remove|delete|关闭|隐藏/i.test(idCls)) return false;
        const r = b.getBoundingClientRect();
        return r.width >= 20 && r.height >= 20;
      });
    if (btns.length === 1 && !el.onclick) return btns[0];

    const visuals = Array.from(el.querySelectorAll('img, canvas, svg'))
      .filter((v) => !isInBadge(v, el) && isChildShown(v, targetWin) && targetWin.getComputedStyle(v).pointerEvents !== 'none');
    if (visuals.length === 1) return visuals[0];

    // 若唯一可见视觉元素自身设置了 pointer-events: none（如防拖拽桌宠图片），命中其在 el 内部最近的非 none 包装层
    const allVisuals = Array.from(el.querySelectorAll('img, canvas, svg'))
      .filter((v) => !isInBadge(v, el) && isChildShown(v, targetWin));
    if (allVisuals.length === 1) {
      let cur = allVisuals[0].parentElement;
      while (cur && cur !== el) {
        if (targetWin.getComputedStyle(cur).pointerEvents !== 'none') return cur;
        cur = cur.parentElement;
      }
    }

    return el;
  }

  function dispatchTapSequence(target, hostEl, targetWin, cx, cy, onDone, fireDblClick = false) {
    const evtInit = {
      bubbles: true, cancelable: true, composed: true, view: targetWin,
      clientX: cx, clientY: cy, screenX: cx, screenY: cy, button: 0, buttons: 1,
    };
    const nodes = target === hostEl ? [hostEl] : [target, hostEl];
    const targetDoc = target.ownerDocument || doc;
    const moveTypes = ['mousemove', 'pointermove', 'touchmove'];
    // 拦截按下到抬起间隙中的真实鼠标/触控微移，防止桌宠拖拽逻辑误判 hasMoved=true 而吞掉点击
    const blockTrustedMove = (ev) => { if (ev && ev.isTrusted) ev.stopImmediatePropagation(); };
    const stopGuard = () => {moveTypes.forEach((t) => targetDoc.removeEventListener(t, blockTrustedMove, true));transientListeners.delete(stopGuard);};
    const startGuard = () => {moveTypes.forEach((t) => targetDoc.addEventListener(t, blockTrustedMove, true));transientListeners.add(stopGuard);};

    const fireDown = () => withSafePointerCapture(nodes, () => {
      try {
        if (typeof targetWin.PointerEvent === 'function') {
          target.dispatchEvent(new targetWin.PointerEvent('pointerdown', { ...evtInit, pointerId: 1, isPrimary: true }));
        }
        target.dispatchEvent(new targetWin.MouseEvent('mousedown', evtInit));
      } catch (_) {}
    });

    const fireUpClick = (detail = 1) => withSafePointerCapture(nodes, () => {
      try {
        if (typeof targetWin.PointerEvent === 'function') {
          target.dispatchEvent(new targetWin.PointerEvent('pointerup', { ...evtInit, buttons: 0, pointerId: 1, isPrimary: true }));
        }
        target.dispatchEvent(new targetWin.MouseEvent('mouseup', { ...evtInit, buttons: 0, detail }));
        target.dispatchEvent(new targetWin.MouseEvent('click', { ...evtInit, buttons: 0, detail }));
      } catch (_) {
        try { target.click(); } catch (__) {}
      }
    });

    startGuard();
    fireDown();
    setTimeout(() => {
      fireUpClick(1);
      if (fireDblClick) {
        setTimeout(() => {
          fireDown();
          setTimeout(() => {
            fireUpClick(2);
            try { target.dispatchEvent(new targetWin.MouseEvent('dblclick', { ...evtInit, buttons: 0, detail: 2 })); } catch (_) {}
            stopGuard();
            onDone();
          }, 16);
        }, 24);
      } else {
        stopGuard();
        onDone();
      }
    }, 16);
  }

  function dispatchTouchTap(target, targetWin, cx, cy, onDone) {
    const targetDoc = target.ownerDocument || doc;
    const moveTypes = ['mousemove', 'pointermove', 'touchmove'];
    const blockTrustedMove = (ev) => { if (ev && ev.isTrusted) ev.stopImmediatePropagation(); };
    const stopGuard = () => {moveTypes.forEach((t) => targetDoc.removeEventListener(t, blockTrustedMove, true));transientListeners.delete(stopGuard);};
    try {
      moveTypes.forEach((t) => targetDoc.addEventListener(t, blockTrustedMove, true));transientListeners.add(stopGuard);
      const touchObj = typeof targetWin.Touch === 'function'
        ? new targetWin.Touch({
            identifier: 1,
            target,
            clientX: cx,
            clientY: cy,
            pageX: cx + (targetWin.scrollX || 0),
            pageY: cy + (targetWin.scrollY || 0),
            screenX: cx,
            screenY: cy,
            radiusX: 4,
            radiusY: 4,
            force: 1,
          })
        : { identifier: 1, target, clientX: cx, clientY: cy, pageX: cx, pageY: cy, screenX: cx, screenY: cy };

      const makeTouchEvt = (type, active) => {
        if (typeof targetWin.TouchEvent === 'function') {
          try {
            return new targetWin.TouchEvent(type, {
              bubbles: true,
              cancelable: true,
              composed: true,
              touches: active ? [touchObj] : [],
              targetTouches: active ? [touchObj] : [],
              changedTouches: [touchObj],
            });
          } catch (_) {}
        }
        const ev = new targetWin.Event(type, { bubbles: true, cancelable: true, composed: true });
        try {
          Object.defineProperty(ev, 'touches', { value: active ? [touchObj] : [] });
          Object.defineProperty(ev, 'targetTouches', { value: active ? [touchObj] : [] });
          Object.defineProperty(ev, 'changedTouches', { value: [touchObj] });
        } catch (_) {}
        return ev;
      };

      target.dispatchEvent(makeTouchEvt('touchstart', true));
      setTimeout(() => {
        try { target.dispatchEvent(makeTouchEvt('touchend', false)); } catch (_) {}
        stopGuard();
        onDone();
      }, 16);
    } catch (_) {
      stopGuard();
      onDone();
    }
  }

  function triggerProxyClick(item, anchor) {
    const el = item.el;
    if (!el || !el.isConnected) { pruneDeadItems(); renderPanel(); return; }

    if (item.tempReleased) {
      recallItem(item);
      return;
    }

    // 暂停自动扫描 1.8 秒，防止桌宠新弹出的小菜单被误收进悬浮寮
    suppressAutoScanUntil = Date.now() + 1800;

    item.doneLatched = false;
    item.notif = detectNotification(item);
    updateHandleBadge();

    const targetWin = item.doc.defaultView || win;
    const triggerMode = config.items[item.fp]?.trigger || 'auto';

    if (triggerMode === 'summon') {
      restoreOriginalDisplay(el);
      relocateNearDock(item, targetWin, anchor);
      releaseTemporarily(item, false);
      return;
    }

    // 桌宠小江 2.0 专属直连切换：直接切换 #gf-menu 并同步校准视口位置，避免触发拖拽状态与 savePos 污染
    const gfPetRoot = el.closest?.('#st-gf-pet-main');
    if (gfPetRoot) {
      const gfContainer = gfPetRoot.querySelector('.gf-root-container');
      const gfMenu = gfPetRoot.querySelector('#gf-menu');
      if (gfContainer && gfMenu) {
        const gfVisualNode = gfPetRoot.querySelector('#gf-visual');
        if (el === gfContainer && gfVisualNode) {
          detachElementGuard(gfContainer);
          restoreOriginalDisplay(gfContainer);
          jailedElements.delete(gfContainer);
          item.el = gfVisualNode;
          jailedElements.add(gfVisualNode);
          enforceJailStyles(gfVisualNode);
          attachElementGuard(gfVisualNode, item.fp);
        }
        gfContainer.style.setProperty('pointer-events', 'none', 'important');
        gfMenu.style.setProperty('pointer-events', 'auto', 'important');
        const gfBubbleNode = gfPetRoot.querySelector('#gf-bubble');
        if (gfBubbleNode) gfBubbleNode.style.setProperty('pointer-events', 'auto', 'important');
        if (gfMenu.classList.contains('show')) {
          gfMenu.classList.remove('show');
          return;
        }
        const vp = getViewportBox();
        const ref = anchor?.btnRect || anchor?.panelRect || anchor?.handleRect;
        const prevTrans = gfContainer.style.transition;
        reapplyingGuard.add(gfContainer);
        try {
          gfContainer.style.setProperty('transition', 'none', 'important');
          gfContainer.style.setProperty('margin', '0');
          gfContainer.style.setProperty('right', 'auto');
          gfContainer.style.setProperty('bottom', 'auto');
          const cw = gfContainer.getBoundingClientRect().width || 140;
          const ch = gfContainer.getBoundingClientRect().height || 140;
          const initLeft = ref ? Math.round(ref.left + ref.width / 2 - cw / 2) : Math.round(vp.left + vp.width / 2 - cw / 2);
          const initTop = ref ? Math.round(ref.top + ref.height / 2 - ch / 2) : Math.round(vp.top + vp.height * 0.4);
          gfContainer.style.setProperty('left', `${initLeft}px`);
          gfContainer.style.setProperty('top', `${initTop}px`);
          gfMenu.classList.add('show');
          const mr = gfMenu.getBoundingClientRect();
          const pad = 12;
          let dx = 0;
          let dy = 0;
          if (mr.right > vp.left + vp.width - pad) dx = (vp.left + vp.width - pad) - mr.right;
          if (mr.left + dx < vp.left + pad) dx = (vp.left + pad) - mr.left;
          if (mr.bottom > vp.top + vp.height - pad) dy = (vp.top + vp.height - pad) - mr.bottom;
          if (mr.top + dy < vp.top + pad) dy = (vp.top + pad) - mr.top;
          if (dx !== 0 || dy !== 0) {
            gfContainer.style.setProperty('left', `${Math.round(initLeft + dx)}px`);
            gfContainer.style.setProperty('top', `${Math.round(initTop + dy)}px`);
          }
        } finally {
          if (prevTrans) gfContainer.style.transition = prevTrans;
          else gfContainer.style.removeProperty('transition');
          reapplyingGuard.delete(gfContainer);
        }
        return;
      }
    }

    item.probing = true;
    const prevInlineOpacity = el.style.getPropertyValue('opacity');
    const prevInlineOpacityPrio = el.style.getPropertyPriority('opacity');
    const prevInlinePE = el.style.getPropertyValue('pointer-events');
    const prevInlinePEPrio = el.style.getPropertyPriority('pointer-events');
    item.proxyCleanup=()=>{
      if(prevInlineOpacity)el.style.setProperty('opacity',prevInlineOpacity,prevInlineOpacityPrio||'');else el.style.removeProperty('opacity');
      if(prevInlinePE)el.style.setProperty('pointer-events',prevInlinePE,prevInlinePEPrio||'');else el.style.removeProperty('pointer-events');
      item.proxyCleanup=null;item.probing=false;
    };

    restoreOriginalDisplay(el);
    reapplyingGuard.add(el);
    try {
      el.style.setProperty('opacity', '0', 'important');
      el.style.setProperty('pointer-events', 'auto', 'important');
    } finally {
      reapplyingGuard.delete(el);
    }

    if (el.getBoundingClientRect().width < 4) {
      reapplyingGuard.add(el);
      try { el.style.setProperty('display', 'block', 'important'); } finally { reapplyingGuard.delete(el); }
    }

    relocateNearDock(item, targetWin, anchor);

    const rect = el.getBoundingClientRect();
    const vp = getViewportBox();
    const cx = (rect.width > 0 && rect.left + rect.width / 2 >= vp.left && rect.left <= vp.left + vp.width)
      ? Math.round(rect.left + rect.width / 2) : Math.round(vp.left + vp.width / 2);
    const cy = (rect.height > 0 && rect.top + rect.height / 2 >= vp.top && rect.top <= vp.top + vp.height)
      ? Math.round(rect.top + rect.height / 2) : Math.round(vp.top + vp.height / 2);

    const beforeW = rect.width;
    const beforeH = rect.height;
    const beforeDescCount = el.querySelectorAll('*').length;
    const beforeVisCount = countVisibleDescendants(el, targetWin);
    const beforeExternalSig = getExternalPopupSignature(item.doc, el);
    const beforeSiblingSig = getSiblingPopupSignature(el, targetWin);
    const clickTarget = resolveHitTarget(el, targetWin);

    const finalize = (grew, revealedInternal, siblingOpened = false) => {
      item.probing = false;
      if (!el.isConnected) return;

      reapplyingGuard.add(el);
      try {
        if (prevInlineOpacity) el.style.setProperty('opacity', prevInlineOpacity, prevInlineOpacityPrio || '');
        else el.style.removeProperty('opacity');
        if (prevInlinePE) el.style.setProperty('pointer-events', prevInlinePE, prevInlinePEPrio || '');
        else el.style.removeProperty('pointer-events');
      } finally {
        reapplyingGuard.delete(el);
      }

      item.proxyCleanup=null;
      if (el.hidden || isAncestorHiddenByDisplay(el,targetWin)) { dismissClosedItem(item.fp); return; }
      if (grew || revealedInternal) {
        item.expansionBaseline={w:beforeW,h:beforeH,visible:beforeVisCount};
        releaseTemporarily(item, true);
        const childPopups = Array.from(el.children || [])
          .filter((ch) => !SKIP_TAGS.has(ch.tagName) && isChildShown(ch, targetWin))
          .map((node) => ({ node }));
        if (childPopups.length) ensurePopupInViewport(item, targetWin, childPopups);
      } else if (siblingOpened) {
        const visibleSibs = getVisibleSiblingPopups(el, targetWin);
        ensurePopupInViewport(item, targetWin, visibleSibs);
        enforceJailStyles(el);
      } else {
        restoreOriginalPosition(item);
        enforceJailStyles(el);
      }
    };

    const inspectOutcome = () => {
      const afterRect = el.getBoundingClientRect();
      const afterDescCount = el.querySelectorAll('*').length;
      const afterVisCount = countVisibleDescendants(el, targetWin);
      const afterExternalSig = getExternalPopupSignature(item.doc, el);
      const afterSiblingPopups = getVisibleSiblingPopups(el, targetWin);
      const afterSiblingSig = afterSiblingPopups
        .map(({ node: ch, cs, rect: r }) => {
          const visFlag = parseFloat(cs.opacity) >= 0.05 ? 'v' : 'h';
          return `${ch.tagName}#${ch.id}.${getElClassStr(ch)}:${cs.display}:${visFlag}:${Math.round(r.width)}x${Math.round(r.height)}`;
        })
        .join('|');
      const grew = (afterRect.width - beforeW > 32) || (afterRect.height - beforeH > 32);
      const revealedInternal = (afterVisCount > beforeVisCount) || (afterDescCount > beforeDescCount);
      const externalChanged = afterExternalSig !== beforeExternalSig;
      const siblingChanged = afterSiblingSig !== beforeSiblingSig;
      const siblingOpened = siblingChanged && afterSiblingPopups.length > 0;
      return { grew, revealedInternal, externalChanged, siblingChanged, siblingOpened };
    };

    dispatchTapSequence(clickTarget, el, targetWin, cx, cy, () => {
      setTimeout(() => {
        if (!el.isConnected) { item.probing = false; return; }
        const first = inspectOutcome();
        if (first.grew || first.revealedInternal || first.externalChanged || first.siblingChanged || triggerMode === 'dblclick') {
          finalize(first.grew, first.revealedInternal, first.siblingOpened);
          return;
        }

        // 若常规 Pointer/Mouse/Click 无响应（常见于移动端仅绑 touchstart/touchend 的桌宠），自动补发一次触屏轻点
        dispatchTouchTap(clickTarget, targetWin, cx, cy, () => {
          setTimeout(() => {
            if (!el.isConnected) { item.probing = false; return; }
            const second = inspectOutcome();
            finalize(second.grew, second.revealedInternal, second.siblingOpened);
          }, 110);
        });
      }, 100);
    }, triggerMode === 'dblclick');
  }

  function pruneDeadItems() {
    let changed = false;
    for (const [fp, item] of Array.from(registry.entries())) {
      const targetWin = item.doc?.defaultView || win;
      if (!item.el || !item.el.isConnected) {
        if (item.el) {
          unjailElement(item.el);
        }
        registry.delete(fp);
        if (selectedFp === fp) selectedFp = null;
        changed = true;
      } else if (!item.tempReleased && !item.probing && !isElementNormallyVisible(item.el, targetWin)) {
        dismissClosedItem(fp);
        changed = true;
      }
    }
    if (registry.size === 0) isReleaseMode = false;
    return changed;
  }

  function scanSubtreeShallow(node, targetDoc, isIframe, depth, inFixedWrapper = false) {
    if (!node || node.nodeType !== 1 || depth > 3 || jailedElements.has(node)) return false;
    if (!isIframe && isNativeProtected(node)) return false;
    if (node.id === 'chat' || node.id === 'sheld' || node.tagName === 'HEAD' || node.tagName === 'BODY') return false;

    const targetWin = targetDoc.defaultView || win;
    let cs = null;
    try { cs = targetWin.getComputedStyle(node); } catch (_) {}

    const isFixedShell = cs && cs.position === 'fixed' && cs.pointerEvents === 'none';
    if (!isFixedShell && isFloatingCandidate(node, targetDoc, isIframe, inFixedWrapper)) {
      return jailElement(node, targetDoc, isIframe, false);
    }

    let found = false;
    const nextInFixed = inFixedWrapper || isFixedShell;
    for (const ch of Array.from(node.children || [])) {
      if (scanSubtreeShallow(ch, targetDoc, isIframe, depth + 1, nextInFixed)) found = true;
    }
    if (node.shadowRoot && depth <= 1) {
      for (const ch of Array.from(node.shadowRoot.children || [])) {
        if (scanSubtreeShallow(ch, targetDoc, isIframe, depth + 1, nextInFixed)) found = true;
      }
    }
    return found;
  }

  function refreshDockAfterMembership(){
    updateHandleBadge();
    if(isOpen)renderPanel();
    if(isSettingsOpen)renderSettingsModal();
  }
  function matchManual(n, targetDoc, isIframe=false){
    if(jailedElements.has(n)||isNativeProtected(n)||!isElementNormallyVisible(n,targetDoc.defaultView||win))return false;
    return jailElement(n,targetDoc,isIframe,true);
  }
  function querySaved(scope,sel){
    if(/^#[a-zA-Z_][\w-]*$/.test(sel)&&scope.getElementById){const hit=scope.getElementById(sel.slice(1));return hit?[hit]:[];}
    return scope.querySelectorAll(sel);
  }
  function scanRemembered(){
    let changed=false;
    for(const sel of config.manualSelectors){
      try{for(const n of querySaved(doc,sel))if(matchManual(n,doc))changed=true;}catch(_){}
    }
    for(const entry of config.manualShadowSelectors){
      try{const scope=shadowScope(entry);if(scope){watchScope(scope);for(const n of querySaved(scope,entry.selector))if(matchManual(n,doc))changed=true;}}catch(_){}
    }
    return changed;
  }
  function scanAll(includeIframes = true, forceFrames = true) {
    perf.fullScans++;
    let changed = pruneDeadItems();
    changed=scanRemembered()||changed;

    if (config.autoCapture) {
      if (doc.documentElement) {
        for (const child of Array.from(doc.documentElement.children)) {
          if (child.tagName === 'HEAD' || child.tagName === 'BODY') continue;
          if (scanSubtreeShallow(child, doc, false, 0, false)) changed = true;
        }
      }
      if (doc.body) {
        for (const child of Array.from(doc.body.children)) {
          if (scanSubtreeShallow(child, doc, false, 0, false)) changed = true;
        }
      }
      const sheld = doc.getElementById('sheld');
      if (sheld) {
        for (const child of Array.from(sheld.children)) {
          if (child.id === 'chat' || child.id === 'form_sheld') continue;
          if (scanSubtreeShallow(child, doc, false, 0, false)) changed = true;
        }
      }
      if (includeIframes) {
        doc.querySelectorAll('#chat iframe').forEach((ifr) => {
          try {
            const idoc = ifr.contentDocument;
            if (!idoc || (!forceFrames && visitedFrames.get(ifr)===idoc)) return;
            visitedFrames.set(ifr,idoc);
            for (const child of Array.from(idoc.documentElement?.children || [])) {
              if (child.tagName === 'HEAD' || child.tagName === 'BODY') continue;
              if (scanSubtreeShallow(child, idoc, true, 0, false)) changed = true;
            }
            for (const child of Array.from(idoc.body?.children || [])) {
              if (scanSubtreeShallow(child, idoc, true, 0, false)) changed = true;
            }
          } catch (_) {}
        });
      }
    }

    watchDiscovery();
    if(changed)refreshDockAfterMembership();
  }
  function scheduleIncrementalScan(){
    if(incrementalTimer!==null)return;
    incrementalTimer=setTimeout(()=>{
      incrementalTimer=null;const candidates=[...addedRoots];addedRoots.clear();
      const allowAuto=Date.now()>=suppressAutoScanUntil;
      perf.incrementalScans++;
      let changed=false;
      for(const n of candidates){
        if(!n.isConnected||isNativeProtected(n)||jailedElements.has(n))continue;
        // Only inspect newly added roots. For exact IDs use the document index,
        // not a full-document query; for other saved selectors scope to n.
        if(n.getRootNode()===doc)for(const sel of config.manualSelectors){
          try{
            if(/^#[a-zA-Z_][\w-]*$/.test(sel)){const hit=doc.getElementById(sel.slice(1));if(hit&&(hit===n||n.contains(hit))&&matchManual(hit,doc))changed=true;}
            else {if(n.matches(sel)&&matchManual(n,doc))changed=true;for(const hit of n.querySelectorAll(sel))if(matchManual(hit,doc))changed=true;}
          }catch(_){}
        }
        if(config.autoCapture&&allowAuto&&scanSubtreeShallow(n,n.ownerDocument,n.ownerDocument!==doc,0,false))changed=true;
      }
      for(const entry of config.manualShadowSelectors){
        try{const scope=shadowScope(entry);if(scope){watchScope(scope);for(const n of querySaved(scope,entry.selector))if(!jailedElements.has(n)&&matchManual(n,doc))changed=true;}}catch(_){}
      }
      // Formerly captured auto-selected IDs are known exact targets, not newly
      // guessed popup controls. Reattach them even during the proxy's
      // short auto-discovery suppression interval.
      if(config.autoCapture)for(const entry of knownMounts.values()){
        if(entry.forceManual||!entry.id)continue;
        try{const scope=entry.shadow?shadowScope(entry.shadow):entry.doc,el=scope?.getElementById(entry.id);
          if(el&&!jailedElements.has(el)&&isElementNormallyVisible(el,entry.doc.defaultView||win)&&jailElement(el,entry.doc,entry.isIframe,false))changed=true;
        }catch(_){}
      }
      watchDiscovery();if(changed)refreshDockAfterMembership();
    },300);
  }

  function scheduleScan(delay = 320, includeIframes = false, fromAutoObserver = false) {
    if (fromAutoObserver && Date.now() < suppressAutoScanUntil) return;
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      if (fromAutoObserver && Date.now() < suppressAutoScanUntil) return;
      scanAll(includeIframes,false);
    }, delay);
  }

  // ===== UI 构建 =====
  injectMainStyle();

  const oldProbe = doc.getElementById(PROBE_ID);
  if (oldProbe) oldProbe.remove();
  const probe = doc.createElement('div');
  probe.id = PROBE_ID;
  (doc.body || doc.documentElement).appendChild(probe);

  const oldRoot = doc.getElementById(ROOT_ID);
  if (oldRoot) oldRoot.remove();
  const root = doc.createElement('div');
  root.id = ROOT_ID;
  root.setAttribute('data-theme', config.theme);

  const handle = doc.createElement('div');
  handle.className = 'fd-handle';
  handle.setAttribute('data-side', config.side);
  handle.title = '悬浮寮（可上下拖动换边）';
  handle.innerHTML = `<div class="fd-handle-alerts"></div><div class="fd-handle-bar"></div><div class="fd-handle-count">0</div>`;

  const panel = doc.createElement('div');
  panel.className = 'fd-panel';

  const modalWrap = doc.createElement('div');
  modalWrap.className = 'fd-modal-wrap';

  const pickerBar = doc.createElement('div');
  pickerBar.className = 'fd-picker-bar';
  pickerBar.innerHTML = `<span>连续点选悬浮球即可抓捕</span><span style="text-decoration:underline;">完成</span>`;

  root.append(handle, panel, modalWrap, pickerBar);
  (doc.documentElement || doc.body).appendChild(root);
  syncThemeColors(root, probe);

  let selection = null;
  function syncSelectionMode() {
    selection?.destroy();
    selection = config.selectionMode === 'off' ? null : mountSelectionBars({
      win, handle, panel, config, viewport:getViewportBox, closePanel
    });
  }

  function getViewportBox() {
    const vv = win.visualViewport;
    return {
      left: Math.round(vv?.offsetLeft || 0),
      top: Math.round(vv?.offsetTop || 0),
      width: Math.round(vv?.width || win.innerWidth || doc.documentElement.clientWidth || 360),
      height: Math.round(vv?.height || win.innerHeight || doc.documentElement.clientHeight || 640),
    };
  }

  function positionHandle() {
    const vp = getViewportBox();
    const topPx = Math.round(Math.min(Math.max(52, vp.height - 110), Math.max(52, vp.height * config.topRatio)));
    setInlineIfChanged(handle,'top',`${vp.top + topPx}px`);
    if(handle.getAttribute('data-side')!==config.side)handle.setAttribute('data-side', config.side);
  }

  function positionPanel() {
    const vp = getViewportBox();
    const hRect = handle.getBoundingClientRect();
    if (config.side === 'right') { panel.style.right = '12px'; panel.style.left = 'auto'; }
    else { panel.style.left = '12px'; panel.style.right = 'auto'; }
    if (config.direction === 'vertical') panel.style.maxHeight = Math.round(Math.min(640,vp.height * 0.76)) + 'px';
    else panel.style.removeProperty('max-height');
    const panelH = panel.offsetHeight || 52;
    let top = hRect.top - 4;
    if (top + panelH > vp.top + vp.height - 16) top = vp.top + vp.height - panelH - 16;
    if (top < vp.top + 16) top = vp.top + 16;
    panel.style.top = `${Math.round(top)}px`;
    selection?.schedule();
  }

  function positionModal() {
    if (!isSettingsOpen) return;
    const vp = getViewportBox();
    modalWrap.style.setProperty('left', `${vp.left}px`, 'important');
    modalWrap.style.setProperty('top', `${vp.top}px`, 'important');
    modalWrap.style.setProperty('width', `${vp.width}px`, 'important');
    modalWrap.style.setProperty('height', `${vp.height}px`, 'important');

    const modalEl = modalWrap.querySelector('.fd-modal');
    if (modalEl) {
      const maxH = Math.max(220, vp.height - 32);
      modalEl.style.setProperty('max-height', `${maxH}px`, 'important');
    }
  }

  function updateHandleBadge() {
    const countEl = handle.querySelector('.fd-handle-count');
    if (countEl && countEl.textContent!==String(registry.size)) countEl.textContent = String(registry.size);
    const state=snapshot(),sig=JSON.stringify([state.enabled,state.registered,state.parked,state.open,state.picking]);
    if(sig!==snapshotSignature){snapshotSignature=sig;try{onChange(state);}catch(_){}}

    const alertBox = handle.querySelector('.fd-handle-alerts');
    if (!alertBox) return;
    let totalUnread = 0;
    let hasDot = false;
    let hasDone = false;
    let hasBusy = false;

    if(config.enableNotify)for (const item of registry.values()) {
      const n = item.notif;
      if (!n) continue;
      if (n.type === 'count') totalUnread += n.count;
      else if (n.type === 'dot') hasDot = true;
      else if (n.type === 'done') hasDone = true;
      else if (n.type === 'busy') hasBusy = true;
    }

    const nextSig=JSON.stringify([Math.min(totalUnread,100),hasDot,hasDone,hasBusy]);
    if(nextSig===badgeSignature)return;badgeSignature=nextSig;
    alertBox.innerHTML = '';
    handle.classList.remove('has-alert-unread', 'has-alert-done', 'has-alert-busy');
    if (totalUnread > 0) {
      const p = doc.createElement('span');
      p.className = 'fd-handle-pill is-unread';
      p.textContent = totalUnread > 99 ? '99' : String(totalUnread);
      alertBox.appendChild(p);
      handle.classList.add('has-alert-unread');
    } else if (hasDot) {
      const d = doc.createElement('span');
      d.className = 'fd-handle-dot is-unread';
      alertBox.appendChild(d);
      handle.classList.add('has-alert-unread');
    }

    if (hasDone) {
      const p = doc.createElement('span');
      p.className = 'fd-handle-pill is-done';
      p.textContent = '✓';
      alertBox.appendChild(p);
      if (!totalUnread && !hasDot) handle.classList.add('has-alert-done');
    } else if (hasBusy) {
      const d = doc.createElement('span');
      d.className = 'fd-handle-dot is-busy';
      alertBox.appendChild(d);
      if (!totalUnread && !hasDot) handle.classList.add('has-alert-busy');
    }

    alertBox.classList.toggle('is-visible', alertBox.children.length > 0);
  }

  function getOrderedItems() {
    return Array.from(registry.values()).sort((a, b) => {
      const oa = config.items[a.fp]?.order ?? a.addedAt;
      const ob = config.items[b.fp]?.order ?? b.addedAt;
      return oa - ob;
    });
  }

  function getEffectiveItemMode(item) {
    const savedMode = config.items[item.fp]?.mode;
    const wanted = (savedMode && savedMode !== 'auto') ? savedMode : config.renderMode;
    return (wanted === 'skin' && item.skin?.hasVisual) ? 'skin' : 'letter';
  }

  function getItemSize(item) {
    const custom = config.items[item.fp]?.size;
    return clampSize(custom, clampSize(config.defaultSize, DEFAULT_BALL_SIZE));
  }

  function getItemLetterDisplay(item) {
    const saved = config.items[item.fp] || {};
    const label = (saved.label && saved.label.trim()) ? saved.label.trim() : item.defaultLabel;
    const color = normalizeHex(saved.color) || (config.theme === 'st' ? currentThemeTileHex : item.autoColor);
    return { label, color, textColor: getContrastText(color) };
  }

  function renderStageContent(stageEl, item, showBadge = true, releaseMode = false) {
    stageEl.innerHTML = '';
    const size = getItemSize(item);
    const wrap = doc.createElement('div');
    wrap.className = 'fd-ball-wrap';
    wrap.style.width = `${size}px`;
    wrap.style.height = `${size}px`;

    const mode = getEffectiveItemMode(item);
    let rendered = false;
    if (mode === 'skin') {
      const skinEl = buildSkinElement(item, size);
      if (skinEl) { wrap.appendChild(skinEl); rendered = true; }
    }
    if (!rendered) {
      const { label, color, textColor } = getItemLetterDisplay(item);
      const icon = doc.createElement('div');
      icon.className = 'fd-icon';
      icon.style.width = `${size}px`;
      icon.style.height = `${size}px`;
      icon.style.borderRadius = `${Math.round(size * 0.28)}px`;
      icon.style.backgroundColor = color;
      icon.style.color = textColor;
      const len = Array.from(label).length;
      const fs = len <= 1 ? Math.max(12, Math.round(size * 0.50))
        : (len === 2 ? Math.max(10, Math.round(size * 0.36)) : Math.max(9, Math.round(size * 0.28)));
      icon.style.fontSize = `${fs}px`;
      icon.textContent = label;
      wrap.appendChild(icon);
    }

    if (releaseMode) {
      const b = doc.createElement('span');
      b.className = 'fd-notif-badge is-release';
      b.textContent = '×';
      wrap.appendChild(b);
    } else if (showBadge) {
      const badge = createNotifBadgeEl(item);
      if (badge) wrap.appendChild(badge);
    }
    stageEl.appendChild(wrap);
  }

  // ===== 极简单行一体化主面板 =====
  function renderPanel() {
    if(!isOpen)return;
    perf.panelRenders++;
    syncThemeColors(root, probe);
    const ordered = getOrderedItems();
    if (ordered.length === 0) isReleaseMode = false;
    updateHandleBadge();

    panel.classList.toggle('is-release-mode', isReleaseMode);
    panel.classList.toggle('fd-vertical',config.direction === 'vertical');
    panel.innerHTML = '';

    const row = doc.createElement('div');
    row.className = 'fd-dock-row';

    const tools = doc.createElement('div');
    tools.className = 'fd-tools';
    tools.innerHTML = `
      <span class="fd-count-chip" title="悬浮寮已收纳数量">${ordered.length}</span>
      <button type="button" class="fd-icon-btn" data-act="pick" title="抓捕悬浮球"><i class="fa-solid fa-crosshairs"></i></button>
      <button type="button" class="fd-icon-btn ${isReleaseMode ? 'is-danger-active' : ''}" data-act="release-mode" title="${isReleaseMode ? '退出放生模式' : '快速放生（点击后再点图标立马放生）'}"><i class="fa-solid fa-arrow-up-right-from-square"></i></button>
      <button type="button" class="fd-icon-btn" data-act="settings" title="悬浮寮设置"><i class="fa-solid fa-gear"></i></button>
    `;
    tools.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = e.target.closest('[data-act]');
      if (!btn || !tools.contains(btn)) return;
      const act = btn.getAttribute('data-act');
      if (act === 'pick') { isReleaseMode = false; enterPickerMode(); }
      else if (act === 'release-mode') {
        if (ordered.length === 0) return;
        isReleaseMode = !isReleaseMode;
        renderPanel();
        positionPanel();
      }
      else if (act === 'settings') { isReleaseMode = false; openSettingsModal(); }
    });
    row.appendChild(tools);

    if (ordered.length > 0) {
      const sep = doc.createElement('span');
      sep.className = 'fd-sep';
      row.appendChild(sep);

      ordered.forEach((item) => {
        const appBtn = doc.createElement('button');
        appBtn.type = 'button';
        appBtn.className = `fd-app${item.tempReleased ? ' is-summoned' : ''}${isReleaseMode ? ' is-release-target' : ''}`;
        appBtn.setAttribute('data-fp', item.fp);
        appBtn.title = isReleaseMode
          ? `点击立即放生：${item.hint}`
          : (item.tempReleased ? `${item.hint}（点击收回悬浮寮）` : item.hint);

        const stage = doc.createElement('div');
        stage.className = 'fd-stage';
        renderStageContent(stage, item, true, isReleaseMode);
        appBtn.appendChild(stage);

        if (config.showSubLabel) {
          const sub = doc.createElement('div');
          sub.className = 'fd-app-sub';
          sub.style.maxWidth = `${Math.max(38, getItemSize(item) + 10)}px`;
          sub.textContent = item.hint;
          appBtn.appendChild(sub);
        }

        appBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (isReleaseMode) {
            releaseItemCompletely(item);
            renderPanel();
            positionPanel();
            return;
          }
          const anchor = {
            side: config.side,
            btnRect: appBtn.getBoundingClientRect(),
            panelRect: panel.getBoundingClientRect(),
            handleRect: handle.getBoundingClientRect(),
          };
          closePanel();
          // 延迟 16ms 等当前点击事件完全结束，避免冒泡触发桌宠的“点空白关闭”
          setTimeout(() => triggerProxyClick(item, anchor), 16);
        });
        row.appendChild(appBtn);
      });
    }
    panel.appendChild(row);
    selection?.schedule();
  }

  // ===== iOS 分组设置小弹窗 =====
  function openSettingsModal() {
    closePanel();
    pruneDeadItems();
    const ordered = getOrderedItems();
    if (!selectedFp && ordered.length) selectedFp = ordered[0].fp;
    isSettingsOpen = true;
    modalWrap.classList.add('is-open');
    renderSettingsModal();
    positionModal();
  }

  function closeSettingsModal() {
    isSettingsOpen = false;
    modalWrap.classList.remove('is-open');
    modalWrap.innerHTML = '';
  }

  function renderSettingsModal() {
    if (!isSettingsOpen) return;
    syncThemeColors(root, probe);
    const ordered = getOrderedItems();
    if (selectedFp && !registry.has(selectedFp)) selectedFp = ordered[0]?.fp || null;
    if (!selectedFp && ordered.length) selectedFp = ordered[0].fp;

    modalWrap.innerHTML = '';
    const modal = doc.createElement('div');
    modal.className = 'fd-modal';

    const head = doc.createElement('div');
    head.className = 'fd-modal-head';
    head.innerHTML = `
      <div class="fd-seg-bar">
        <button type="button" class="fd-seg-tab ${settingsTab === 'general' ? 'is-active' : ''}" data-tab="general">悬浮寮外观</button>
        <button type="button" class="fd-seg-tab ${settingsTab === 'items' ? 'is-active' : ''}" data-tab="items">球体管理 (${ordered.length})</button>
      </div>
      <button type="button" class="fd-icon-btn" data-act="close" title="关闭"><i class="fa-solid fa-xmark"></i></button>
    `;
    head.addEventListener('click', (e) => {
      const tabBtn = e.target.closest('[data-tab]');
      if (tabBtn && head.contains(tabBtn)) { settingsTab = tabBtn.getAttribute('data-tab'); renderSettingsModal(); return; }
      const closeBtn = e.target.closest('[data-act="close"]');
      if (closeBtn && head.contains(closeBtn)) closeSettingsModal();
    });
    modal.appendChild(head);

    const body = doc.createElement('div');
    body.className = 'fd-modal-body';

    if (settingsTab === 'general') {
      const defSize = clampSize(config.defaultSize, DEFAULT_BALL_SIZE);
      body.innerHTML = `
        <div class="fd-group">
          <div class="fd-group-row">
            <span class="fd-label">悬浮球排列方向</span>
            <div class="fd-seg">
              ${[['horizontal','横向'],['vertical','纵向']].map(([value,label]) =>
                `<button type="button" class="fd-pill-btn ${config.direction===value?'is-active':''}" data-direction="${value}" aria-pressed="${config.direction===value}">${label}</button>`).join('')}
            </div>
          </div>
          <div class="fd-group-row">
            <span class="fd-label">选字工具栏收纳</span>
            <div class="fd-seg fd-selection-choice">
              ${[['off','关闭'],['auto','自动排列'],['dock','收纳至悬浮寮']].map(([value,label]) =>
                `<button type="button" class="fd-pill-btn ${config.selectionMode===value?'is-active':''}" data-selection-mode="${value}" aria-pressed="${config.selectionMode===value}">${label}</button>`).join('')}
            </div>
            <div class="fd-sub-label">仅支持书摘和晋江段评。选「收纳至悬浮寮」后，把手上半打开悬浮球，下半的文字选择图标只打开选字工具。两种模式都会去掉工具栏的毛玻璃、阴影、动画和滤镜。</div>
          </div>
          <div class="fd-group-row">
            <span class="fd-label">选字工具位置</span>
            <div class="fd-seg">
              ${[['center','中下居中'],['right','靠右对齐']].map(([value,label]) =>
                `<button type="button" class="fd-pill-btn ${config.selectionAlign===value?'is-active':''}" data-selection-align="${value}" aria-pressed="${config.selectionAlign===value}">${label}</button>`).join('')}
            </div>
            <div class="fd-sub-label">优先显示在屏幕中下方。选区靠下时，尽量移到上方，给系统选字菜单留出空间。</div>
          </div>
          <div class="fd-group-row">
            <span class="fd-label">面板配色</span>
            <div class="fd-seg">
              <button type="button" class="fd-pill-btn ${config.theme === 'st' ? 'is-active' : ''}" data-set-theme="st">主题</button>
              <button type="button" class="fd-pill-btn ${config.theme === 'light' ? 'is-active' : ''}" data-set-theme="light">浅色</button>
              <button type="button" class="fd-pill-btn ${config.theme === 'dark' ? 'is-active' : ''}" data-set-theme="dark">深色</button>
            </div>
          </div>
          <div class="fd-group-row">
            <span class="fd-label">全局外观</span>
            <div class="fd-seg">
              <button type="button" class="fd-pill-btn ${config.renderMode === 'skin' ? 'is-active' : ''}" data-set-rmode="skin">原皮</button>
              <button type="button" class="fd-pill-btn ${config.renderMode === 'letter' ? 'is-active' : ''}" data-set-rmode="letter">纯字</button>
            </div>
          </div>
          <div class="fd-group-row">
            <span class="fd-label">默认大小</span>
            <div class="fd-size-ctrl">
              <button type="button" class="fd-step-btn" data-gsize-step="-1">−</button>
              <input type="range" class="fd-range" min="${MIN_BALL_SIZE}" max="${MAX_BALL_SIZE}" step="1" value="${defSize}" data-field="defaultSize" />
              <button type="button" class="fd-step-btn" data-gsize-step="1">+</button>
              <span class="fd-size-val" data-gsize-val>${defSize}px</span>
            </div>
          </div>
          <div class="fd-group-row">
            <span class="fd-label">图标底字</span>
            <button type="button" class="fd-switch ${config.showSubLabel ? 'is-on' : ''}" data-act="toggle-sub" aria-label="图标底字"><span class="fd-switch-knob"></span></button>
          </div>
          <div class="fd-group-row">
            <span class="fd-label">通知与完成角标</span>
            <button type="button" class="fd-switch ${config.enableNotify ? 'is-on' : ''}" data-act="toggle-notif" aria-label="通知与完成角标"><span class="fd-switch-knob"></span></button>
          </div>
          <div class="fd-group-row">
            <span class="fd-label">自动抓捕悬浮球</span>
            <button type="button" class="fd-switch ${config.autoCapture ? 'is-on' : ''}" data-act="toggle-auto" aria-label="自动抓捕悬浮球"><span class="fd-switch-knob"></span></button>
          </div>
        </div>
        <div class="fd-group">
          <div class="fd-group-row">
            <button type="button" class="fd-btn" data-act="scan"><i class="fa-solid fa-rotate"></i> 重新扫描</button>
            <button type="button" class="fd-btn" data-act="clear-wl">清空放生 (${config.whitelist.length})</button>
          </div>
        </div>
      `;

      const gRange = body.querySelector('[data-field="defaultSize"]');
      const gValEl = body.querySelector('[data-gsize-val]');
      const applyDefaultSize = (next) => {
        const clamped = clampSize(next, DEFAULT_BALL_SIZE);
        config.defaultSize = clamped;
        saveConfig();
        if (gRange) gRange.value = String(clamped);
        if (gValEl) gValEl.textContent = `${clamped}px`;
      };
      if (gRange) {
        gRange.addEventListener('input', () => applyDefaultSize(gRange.value));
      }

      body.addEventListener('click', (e) => {
        const stepBtn = e.target.closest('[data-gsize-step]');
        if (stepBtn && body.contains(stepBtn)) {
          applyDefaultSize(config.defaultSize + parseInt(stepBtn.getAttribute('data-gsize-step'), 10));
          return;
        }
        const choice = e.target.closest('[data-direction],[data-selection-mode],[data-selection-align]');
        if (choice && body.contains(choice)) {
          if (choice.dataset.direction) config.direction = choice.dataset.direction;
          else if (choice.dataset.selectionAlign) {
            config.selectionAlign = choice.dataset.selectionAlign;
            selection?.schedule();
          }
          else {
            config.selectionMode = choice.dataset.selectionMode;
            syncSelectionMode();
          }
          saveConfig();
          for (const button of choice.parentElement.children) {
            button.classList.toggle('is-active',button===choice);
            button.setAttribute('aria-pressed',String(button===choice));
          }
          return;
        }
        const tBtn = e.target.closest('[data-set-theme]');
        if (tBtn && body.contains(tBtn)) {
          config.theme = tBtn.getAttribute('data-set-theme');
          saveConfig();
          renderSettingsModal();
          return;
        }
        const mBtn = e.target.closest('[data-set-rmode]');
        if (mBtn && body.contains(mBtn)) {
          config.renderMode = mBtn.getAttribute('data-set-rmode');
          saveConfig();
          renderSettingsModal();
          return;
        }
        const actBtn = e.target.closest('[data-act]');
        if (!actBtn || !body.contains(actBtn)) return;
        const act = actBtn.getAttribute('data-act');
        if (act === 'toggle-sub') {
          config.showSubLabel = !config.showSubLabel;
          saveConfig();
          renderSettingsModal();
        } else if (act === 'toggle-notif') {
          config.enableNotify = !config.enableNotify;
          if(!config.enableNotify){badgeObserver?.disconnect();badgeObserver=null;cancelNotifWork();}
          else for(const record of elementGuards.values())observeRecord(record);
          saveConfig();
          for (const item of registry.values()) item.notif = detectNotification(item);
          updateHandleBadge();
          renderSettingsModal();
        } else if (act === 'toggle-auto') {
          config.autoCapture = !config.autoCapture;
          saveConfig();
          if (config.autoCapture) scanAll(true);
          else {for(const record of [...elementGuards.values()])if(record.closed&&!record.forceManual)detachElementGuard(record.el);queueObserverRebuild();}
          renderSettingsModal();
        } else if (act === 'scan') {
          scanAll(true);
          renderSettingsModal();
        } else if (act === 'clear-wl') {
          config.whitelist = [];
          saveConfig();
          scanAll(true);
          renderSettingsModal();
        }
      });
    } else {
      if (ordered.length === 0) {
        body.innerHTML = `<div class="fd-empty">悬浮寮当前没有已抓捕的悬浮球</div>`;
      } else {
        const miniGrid = doc.createElement('div');
        miniGrid.className = 'fd-mini-grid';
        ordered.forEach((item) => {
          const appBtn = doc.createElement('button');
          appBtn.type = 'button';
          appBtn.className = `fd-app${selectedFp === item.fp ? ' is-selected' : ''}`;
          appBtn.setAttribute('data-fp', item.fp);
          appBtn.title = item.hint;
          const stage = doc.createElement('div');
          stage.className = 'fd-stage';
          renderStageContent(stage, item, false);
          appBtn.appendChild(stage);
          appBtn.addEventListener('click', () => { selectedFp = item.fp; renderSettingsModal(); });
          miniGrid.appendChild(appBtn);
        });
        body.appendChild(miniGrid);

        const selItem = selectedFp ? registry.get(selectedFp) : null;
        if (selItem) {
          const saved = config.items[selItem.fp] || {};
          const itemMode = saved.mode || 'auto';
          const triggerMode = saved.trigger || 'auto';
          const itemSize = getItemSize(selItem);
          const effectiveMode = getEffectiveItemMode(selItem);
          const { label, color } = getItemLetterDisplay(selItem);

          const group = doc.createElement('div');
          group.className = 'fd-group';
          group.innerHTML = `
            <div class="fd-group-row">
              <div class="fd-editor-meta" title="${escHtml(selItem.hint)}">${escHtml(selItem.hint)}</div>
              <div style="display:flex;gap:4px;">
                <button type="button" class="fd-btn" data-move="-1">前移</button>
                <button type="button" class="fd-btn" data-move="1">后移</button>
              </div>
            </div>
            <div class="fd-group-row">
              <span class="fd-sub-label">大小</span>
              <div class="fd-size-ctrl">
                <button type="button" class="fd-step-btn" data-size-step="-1">−</button>
                <input type="range" class="fd-range" min="${MIN_BALL_SIZE}" max="${MAX_BALL_SIZE}" step="1" value="${itemSize}" data-field="size" />
                <button type="button" class="fd-step-btn" data-size-step="1">+</button>
                <span class="fd-size-val" data-size-val>${itemSize}px</span>
              </div>
            </div>
            <div class="fd-group-row">
              <span class="fd-sub-label">外观</span>
              <div class="fd-seg">
                <button type="button" class="fd-pill-btn ${itemMode === 'auto' ? 'is-active' : ''}" data-item-mode="auto">全局</button>
                <button type="button" class="fd-pill-btn ${itemMode === 'skin' ? 'is-active' : ''}" data-item-mode="skin">原皮</button>
                <button type="button" class="fd-pill-btn ${itemMode === 'letter' ? 'is-active' : ''}" data-item-mode="letter">纯字</button>
              </div>
            </div>
            <div class="fd-group-row">
              <span class="fd-sub-label">触发</span>
              <div class="fd-seg">
                <button type="button" class="fd-pill-btn ${triggerMode === 'auto' ? 'is-active' : ''}" data-trigger="auto">单击</button>
                <button type="button" class="fd-pill-btn ${triggerMode === 'dblclick' ? 'is-active' : ''}" data-trigger="dblclick">双击</button>
                <button type="button" class="fd-pill-btn ${triggerMode === 'summon' ? 'is-active' : ''}" data-trigger="summon">召唤</button>
              </div>
            </div>
          `;

          const sRange = group.querySelector('[data-field="size"]');
          const sValEl = group.querySelector('[data-size-val]');
          const applyItemSize = (next) => {
            const clamped = clampSize(next, DEFAULT_BALL_SIZE);
            applyItemPatch(selItem.fp, { size: clamped });
            if (sRange) sRange.value = String(clamped);
            if (sValEl) sValEl.textContent = `${clamped}px`;
            updateModalSingleVisual(selItem.fp);
          };
          if (sRange) {
            sRange.addEventListener('input', () => applyItemSize(sRange.value));
          }
          group.querySelectorAll('[data-size-step]').forEach((btn) => {
            btn.addEventListener('click', () => applyItemSize(getItemSize(selItem) + parseInt(btn.getAttribute('data-size-step'), 10)));
          });

          group.querySelectorAll('[data-move]').forEach((btn) => {
            btn.addEventListener('click', () => {
              moveItemOrder(selItem.fp, parseInt(btn.getAttribute('data-move'), 10));
              renderSettingsModal();
            });
          });
          group.querySelectorAll('[data-item-mode]').forEach((btn) => {
            btn.addEventListener('click', () => {
              applyItemPatch(selItem.fp, { mode: btn.getAttribute('data-item-mode') });
              renderSettingsModal();
            });
          });
          group.querySelectorAll('[data-trigger]').forEach((btn) => {
            btn.addEventListener('click', () => {
              applyItemPatch(selItem.fp, { trigger: btn.getAttribute('data-trigger') });
              renderSettingsModal();
            });
          });

          if (effectiveMode === 'letter') {
            const inputRow = doc.createElement('div');
            inputRow.className = 'fd-group-row';
            inputRow.innerHTML = `
              <label style="font-size:12px;display:flex;align-items:center;gap:5px;">
                字 <input type="text" class="fd-input" maxlength="3" data-field="label" value="${escHtml(label)}" placeholder="1~3字" />
              </label>
              <label style="font-size:12px;display:flex;align-items:center;gap:5px;">
                色 <input type="text" class="fd-input" maxlength="7" data-field="hex" value="${escHtml(color)}" placeholder="#87A3BC" />
              </label>
            `;
            group.appendChild(inputRow);

            const swRow = doc.createElement('div');
            swRow.className = 'fd-group-row';
            const swatches = doc.createElement('div');
            swatches.className = 'fd-swatches';
            PALETTE.forEach((hex) => {
              const sw = doc.createElement('button');
              sw.type = 'button';
              sw.className = `fd-swatch${color.toUpperCase() === hex.toUpperCase() ? ' is-active' : ''}`;
              sw.style.backgroundColor = hex;
              sw.title = hex;
              sw.addEventListener('click', () => {
                applyItemPatch(selItem.fp, { color: hex });
                const hi = group.querySelector('[data-field="hex"]');
                if (hi) hi.value = hex;
                swatches.querySelectorAll('.fd-swatch').forEach((n) => n.classList.toggle('is-active', n === sw));
                updateModalSingleVisual(selItem.fp);
              });
              swatches.appendChild(sw);
            });
            swRow.appendChild(swatches);
            group.appendChild(swRow);

            group.querySelector('[data-field="label"]').addEventListener('input', (e) => {
              applyItemPatch(selItem.fp, { label: e.target.value });
              updateModalSingleVisual(selItem.fp);
            });
            group.querySelector('[data-field="hex"]').addEventListener('input', (e) => {
              const valid = normalizeHex(e.target.value);
              if (!valid) return;
              applyItemPatch(selItem.fp, { color: valid });
              updateModalSingleVisual(selItem.fp);
            });
          }

          const ops = doc.createElement('div');
          ops.className = 'fd-group-row';
          ops.innerHTML = `
            <button type="button" class="fd-btn" data-act="reset-one">恢复默认</button>
            <button type="button" class="fd-btn is-danger" data-act="release">放生</button>
          `;
          ops.querySelector('[data-act="reset-one"]').addEventListener('click', () => {
            delete config.items[selItem.fp];
            saveConfig();
            renderSettingsModal();
          });
          ops.querySelector('[data-act="release"]').addEventListener('click', () => {
            releaseItemCompletely(selItem);
            renderSettingsModal();
          });
          group.appendChild(ops);
          body.appendChild(group);
        }
      }
    }

    modal.appendChild(body);
    modalWrap.appendChild(modal);
    positionModal();
  }

  modalWrap.addEventListener('click', (e) => {
    if (e.target === modalWrap) closeSettingsModal();
  });

  function applyItemPatch(fp, patch) {
    config.items[fp] = { ...(config.items[fp] || {}), ...patch };
    saveConfig();
  }

  function updateModalSingleVisual(fp) {
    const item = registry.get(fp);
    if (!item) return;
    const btn = modalWrap.querySelector(`.fd-app[data-fp="${cssEscape(fp)}"]`);
    const stage = btn?.querySelector('.fd-stage');
    if (stage) renderStageContent(stage, item, false);
  }

  function moveItemOrder(fp, delta) {
    const list = getOrderedItems();
    const idx = list.findIndex((x) => x.fp === fp);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= list.length) return;
    const [moved] = list.splice(idx, 1);
    list.splice(targetIdx, 0, moved);
    list.forEach((it, i) => { config.items[it.fp] = { ...(config.items[it.fp] || {}), order: i + 1 }; });
    saveConfig();
  }

  function openPanel() {
    if(destroyed)return;
    selection?.fold();
    exitPickerMode();
    closeSettingsModal();
    scanAll(false);
    isOpen = true;
    syncOutsideListener();
    panel.classList.add('is-open');
    for(const item of registry.values())refreshItemNotif(item.fp);
    renderPanel();
    positionPanel();
  }

  function closePanel() {
    isOpen = false;
    selection?.schedule();
    isReleaseMode = false;
    syncOutsideListener();
    panel.classList.remove('is-open', 'is-release-mode');
    // Hidden original skins are not needed until the user opens the dock.
    if(panel.childNodes.length)panel.replaceChildren();
  }

  // ===== 手动点选抓捕 =====
  function findPickableTarget(el) {
    let cur = el;
    let interactive=null;
    for (let i = 0; i < 12 && cur && cur !== doc.body && cur !== doc.documentElement; i++) {
      if (isNativeProtected(cur)) return null;
      const cs = win.getComputedStyle(cur);
      const r = cur.getBoundingClientRect();
      if(!interactive&&cur.matches?.('button,[role=button],a')&&r.width>=16&&r.height>=16&&r.width<=260&&r.height<=260)interactive=cur;
      if ((cs.position === 'fixed' || cs.position === 'absolute') && r.width <= 260 && r.height <= 260 && r.width >= 16 && r.height >= 16) {
        return unwrapTriggerIfContainerHasSiblingPanel(cur, win);
      }
      if(cs.position==='fixed'&&cs.pointerEvents==='none'&&interactive)return interactive;
      cur = cur.parentElement || cur.getRootNode?.()?.host;
    }
    return el&&!isNativeProtected(el)?el:null;
  }

  const PICKER_DOWN_EVENTS = win.PointerEvent ? ['pointerdown'] : ['mousedown', 'touchstart'];
  const PICKER_TAIL_EVENTS = ['pointerup', 'pointercancel', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click'];
  let pickerTailTimer = null;

  function swallowPickerTail(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if(e.type==='click'||e.type==='pointercancel')clearPickerTail();
  }

  function clearPickerTail(){
    if(pickerTailTimer)clearTimeout(pickerTailTimer);pickerTailTimer=null;
    PICKER_TAIL_EVENTS.forEach(ev=>doc.removeEventListener(ev,swallowPickerTail,true));
  }
  function armPickerTailGuard() {
    clearPickerTail();
    PICKER_TAIL_EVENTS.forEach((ev) => doc.addEventListener(ev, swallowPickerTail, { capture: true, passive: false }));
    pickerTailTimer = setTimeout(() => {
      pickerTailTimer = null;
      PICKER_TAIL_EVENTS.forEach((ev) => doc.removeEventListener(ev, swallowPickerTail, { capture: true }));
    }, 320);
  }

  function capture(target) {
    if(destroyed)return false;
    const chosen=findPickableTarget(target);
    if(!chosen||!isElementNormallyVisible(chosen,win))return false;
    chosen.removeAttribute('data-st-flat-released');
    if(!jailElement(chosen,doc,false,true))return false;
    rememberPicked(chosen);watchDiscovery();updateHandleBadge();
    if(isOpen)renderPanel();return true;
  }
  function onPickerDown(e) {
    if (!isPickerMode || (e.pointerType==='mouse'&&e.button!==0)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    clearPickerTail();
    if (pickerBar.contains(e.target) || handle.contains(e.target)) {
      exitPickerMode();armPickerTailGuard();openPanel();return;
    }
    const path=typeof e.composedPath==='function'?e.composedPath():[e.target];
    const el=path.find(n=>n&&n.nodeType===1)||e.target;
    if(capture(el))pickerBar.firstElementChild.textContent='已收纳 '+registry.size+' 个 · 继续点选';
    else pickerBar.firstElementChild.textContent='未抓捕 · 请继续点选悬浮球';
    armPickerTailGuard();
  }
  function onPickerKey(e){if(e.key==='Escape'&&isPickerMode){e.preventDefault();exitPickerMode();clearPickerTail();openPanel();}}
  function enterPickerMode() {
    closePanel();
    closeSettingsModal();
    isPickerMode = true;
    pickerBar.firstElementChild.textContent='连续点选悬浮球即可抓捕';
    doc.addEventListener('keydown',onPickerKey,true);
    syncThemeColors(root, probe);
    pickerBar.classList.add('is-active');
    PICKER_DOWN_EVENTS.forEach((ev) => doc.addEventListener(ev, onPickerDown, { capture: true, passive: false }));
  }

  function exitPickerMode() {
    isPickerMode = false;
    doc.removeEventListener('keydown',onPickerKey,true);
    pickerBar.classList.remove('is-active');
    PICKER_DOWN_EVENTS.forEach((ev) => doc.removeEventListener(ev, onPickerDown, { capture: true }));
  }

  // ===== 把手拖动与点击 =====
  let dragState = null;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    dragState = { selectionTap: !!e.target.closest?.('.fd-selection-toggle'), pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origTop: handle.getBoundingClientRect().top, moved: false };
    try { handle.setPointerCapture(e.pointerId); } catch (_) {}
  });

  handle.addEventListener('pointermove', (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) > 6) {
      dragState.moved = true;
      if (isOpen) closePanel();
    }
    if (dragState.moved) {
      const vp = getViewportBox();
      handle.style.top = `${Math.round(Math.min(vp.top + vp.height - 110, Math.max(vp.top + 52, dragState.origTop + dy)))}px`;
    }
  });

  function finishDrag(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const st = dragState;
    dragState = null;
    try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
    if (st.moved) {
      const vp = getViewportBox();
      config.side = e.clientX < vp.left + vp.width / 2 ? 'left' : 'right';
      const relTop = handle.getBoundingClientRect().top - vp.top;
      config.topRatio = Math.min(0.88, Math.max(0.08, relTop / Math.max(1, vp.height)));
      saveConfig();
      positionHandle();
      selection?.schedule();
    } else {
      if (e.type === 'pointercancel') return;
      // Pointer capture retargets pointerup to the parent, so remember the
      // pressed half on pointerdown. A drag must never open either drawer.
      if (st.selectionTap) { selection?.toggle(); return; }
      if (isOpen) closePanel();
      else openPanel();
    }
  }
  handle.addEventListener('pointerup', finishDrag);
  handle.addEventListener('pointercancel', finishDrag);

  function onDocPointerDown(e) {
    if (isOpen && !root.contains(e.target) && !selection?.contains(e.target)) closePanel();
    if (!root.contains(e.target)) {
      for (const item of outsideRecall) {
        if (!item.tempReleased || !item.autoRecallOnOutside || !item.el) continue;
        const insideEl = item.el.contains(e.target);
        const insideHost = item.savedPos?.target && item.savedPos.target.contains(e.target);
        if (!insideEl && !insideHost) {
          setTimeout(() => {
            if (item.tempReleased && item.autoRecallOnOutside) recallItem(item);
          }, 120);
        }
      }
    }
  }
  function syncOutsideListener(){
    const need=!destroyed&&(isOpen||outsideRecall.size>0);if(need===outsideBound)return;outsideBound=need;
    if(need)doc.addEventListener('pointerdown',onDocPointerDown,true);else doc.removeEventListener('pointerdown',onDocPointerDown,true);
  }

  function onViewportChange() {
    selection?.schedule();
    if(viewportFrame!==null)return;viewportFrame=win.requestAnimationFrame(()=>{viewportFrame=null;if(destroyed)return;positionHandle();if(isOpen)positionPanel();if(isSettingsOpen)positionModal();});
  }
  win.addEventListener('resize', onViewportChange);
  win.visualViewport?.addEventListener('resize', onViewportChange);
  win.visualViewport?.addEventListener('scroll', onViewportChange);

  // Discovery is only active for remembered targets or explicit auto-capture.
  watchDiscovery();

  try {
    const ctx = win.SillyTavern?.getContext?.();
    if (ctx?.eventSource && ctx.event_types?.CHAT_CHANGED) {
      chatChangedHandler = () => { selection?.clear(); syncThemeColors(root, probe); if(config.autoCapture||config.manualSelectors.length||config.manualShadowSelectors.length||registry.size)scheduleScan(800, config.autoCapture, false); };
      ctx.eventSource.on(ctx.event_types.CHAT_CHANGED, chatChangedHandler);
    }
  } catch (_) {}

  syncSelectionMode();
  positionHandle();
  if(config.autoCapture||config.manualSelectors.length||config.manualShadowSelectors.length){
    scanAll(config.autoCapture,false);
    // One late-load fallback for extensions that mount after APP_READY.
    timers.push(setTimeout(()=>{syncThemeColors(root,probe);scanAll(config.autoCapture,false);},3500));
  }

  function destroy() {
    if(destroyed)return;destroyed=true;
    selection?.destroy();
    selection = null;
    exitPickerMode();
    if (pickerTailTimer) {
      clearTimeout(pickerTailTimer);
      pickerTailTimer = null;
      PICKER_TAIL_EVENTS.forEach((ev) => doc.removeEventListener(ev, swallowPickerTail, { capture: true }));
    }
    if (scanTimer) clearTimeout(scanTimer);
    timers.forEach((t) => clearTimeout(t));
    for(const id of pendingTimers)clearTimeout(id);
    for(const stop of [...transientListeners])stop();
    for(const item of registry.values())item.proxyCleanup?.();
    cancelNotifWork();
    if(incrementalTimer!==null)clearTimeout(incrementalTimer);addedRoots.clear();
    if(viewportFrame!==null)win.cancelAnimationFrame(viewportFrame);viewportFrame=null;
    guardObserver?.disconnect();badgeObserver?.disconnect();scopeObserver?.disconnect();
    guardObserver=badgeObserver=scopeObserver=null;affectedScopes.clear();watchedScopes.clear();knownMounts.clear();
    expansionObserver?.disconnect();expansionResize?.disconnect();expandedItems.clear();expansionObserver=expansionResize=null;
    if(expansionTimer!==null)clearTimeout(expansionTimer);expansionTimer=null;
    outsideRecall.clear();syncOutsideListener();
    doc.removeEventListener('pointerdown', onDocPointerDown, true);
    win.removeEventListener('resize', onViewportChange);
    win.visualViewport?.removeEventListener('resize', onViewportChange);
    win.visualViewport?.removeEventListener('scroll', onViewportChange);
    try {
      const ctx = win.SillyTavern?.getContext?.();
      if (ctx?.eventSource && chatChangedHandler && ctx.event_types?.CHAT_CHANGED) {
        ctx.eventSource.removeListener(ctx.event_types.CHAT_CHANGED, chatChangedHandler);
      }
    } catch (_) {}
    for (const el of Array.from(jailedElements)) unjailElement(el);
    for (const item of registry.values()) {
      if (item.tempReleased && item.el) unjailElement(item.el);
    }
    elementGuards.clear();
    registry.clear();
    root.remove();
    probe.remove();
    const st = doc.getElementById(STYLE_ID);
    if (st) st.remove();
    for(const st of jailSheets)st.remove();jailSheets.clear();
    win.removeEventListener('unload',destroy);win.removeEventListener('pagehide',destroy);
    if(win.__ST_FLAT_DOCK_DESTROY__===destroy)delete win.__ST_FLAT_DOCK_DESTROY__;
    try{onDestroyed();}catch(_){}
  }

  function snapshot(){
    const parked=Array.from(registry.values()).filter(item=>item.el?.isConnected&&!item.tempReleased&&!item.probing&&item.el.getAttribute(JAIL_ATTR)==='1').length;
    return {enabled:!destroyed,registered:registry.size,parked,picking:isPickerMode,open:isOpen};
  }
  win.__ST_FLAT_DOCK_DESTROY__ = destroy;
  win.addEventListener('unload', destroy);
  win.addEventListener('pagehide', destroy);
  return {snapshot,open:openPanel,close:closePanel,capture,reconcile:()=>scanAll(false),performance:()=>({...perf,observers:Number(!!guardObserver)+Number(!!badgeObserver)+Number(!!scopeObserver),watchedTargets:elementGuards.size,outsideListener:outsideBound,expandedWatches:expandedItems.size}),destroy};
}
