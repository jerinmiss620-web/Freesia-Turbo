// Explicit opt-in: downgrade host theme declarations once per stylesheet, not per chat node.
// Never observe #chat, walk message DOM or install broad replacement selectors.
const KEY = "reduceUiThemeEffects";
const MOTION_VAR = "--ft-ui-theme-motion-off";
const THEME_STYLE_IDS = new Set(["custom-style", "customCSS", "custom-css", "user-custom-css"]);
const EFFECTS = ["backdrop-filter", "-webkit-backdrop-filter", "box-shadow", "text-shadow", "filter", "-webkit-filter"];
const MOTION = ["animation", "-webkit-animation", "transition", "-webkit-transition"];
const MOTION_LONG = ["animation-name", "-webkit-animation-name", "transition-property", "-webkit-transition-property"];

function splitCss(value, comma = false) {
  const result = [];
  let start = 0, depth = 0, quote = "", escape = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (escape) { escape = false; continue; }
    if (c === "\\") { escape = true; continue; }
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && (comma ? c === "," : /\s/.test(c))) {
      const part = value.slice(start, i).trim();
      if (part) result.push(part);
      start = i + 1;
    }
  }
  const tail = value.slice(start).trim();
  if (tail) result.push(tail);
  return result;
}

// Conservative: retain small shadows and color-only filters, even in mixed lists.
function lengthPx(token) {
  const m = /^(-?(?:\d+(?:\.\d*)?|\.\d+))(px|rem|em|pt)?$/i.exec(token);
  if (!m || (!m[2] && Number(m[1]) !== 0)) return null;
  return Number(m[1]) * ({ rem: 16, em: 16, pt: 4/3 }[m[2]?.toLowerCase()] || 1);
}
function shadowHeavy(layer, box) {
  const numbers = splitCss(layer).map(lengthPx).filter(n => n !== null);
  if (numbers.length < 2) return false;
  const [x, y, blur = 0, spread = 0] = numbers.map(Math.abs);
  return blur >= 8 || (box && spread >= 6) || (blur > 0 && Math.max(x, y) >= 8);
}
export function reduceThemeEffect(property, raw) {
  const value = String(raw || "").trim();
  if (!value || /^(none|initial|inherit|unset|revert(?:-layer)?)$/i.test(value)) return null;
  if (property.includes("backdrop-filter")) return "none";
  if (property === "box-shadow" || property === "text-shadow") {
    const layers = splitCss(value, true);
    const kept = layers.filter(layer => !shadowHeavy(layer, property === "box-shadow"));
    if (kept.length > 3) kept.length = 3;
    // ST's native text shadow width is a live theme slider. Cap the CSS
    // expression itself, preserving small values and future slider changes.
    const reduced = kept.map(layer => layer.replace(/calc\(\s*var\(\s*--shadowWidth\s*\)\s*\*\s*1px\s*\)/gi, m => `min(${m}, 4px)`));
    return reduced.length !== layers.length || reduced.some((layer,i) => layer !== kept[i])
      ? reduced.join(", ") || "none" : null;
  }
  if (property === "filter" || property === "-webkit-filter") {
    const tokens = splitCss(value);
    const kept = tokens.filter(token => {
      let m = /^blur\((.*)\)$/i.exec(token);
      if (m) return !(Math.abs(lengthPx(m[1].trim()) ?? 0) >= 4);
      m = /^drop-shadow\((.*)\)$/i.exec(token);
      return !m || !shadowHeavy(m[1], false);
    });
    let drops = 0;
    const limited = kept.filter(token => !/^drop-shadow\(/i.test(token) || ++drops <= 3);
    return limited.length !== tokens.length ? limited.join(" ") || "none" : null;
  }
  return null;
}

function isThemeSource(node, doc) {
  const tag = node?.tagName?.toUpperCase();
  if (tag === "STYLE") return THEME_STYLE_IDS.has(node.id) || node.hasAttribute("data-ui-theme");
  if (tag !== "LINK" || !node.relList?.contains("stylesheet")) return false;
  try {
    const url = new URL(node.href, doc.baseURI);
    const base = new URL("style.css", doc.baseURI);
    return url.origin === base.origin && url.pathname === base.pathname;
  } catch { return false; }
}

// Resolve simple root theme value references when the *whole declaration* uses a
// variable. Keep color variables in literal shadow lists and don't guess local vars.
function resolveWholeVariable(raw, read, depth = 0) {
  if (depth >= 5) return raw;
  const m = /^var\(\s*(--[\w-]+)(?:\s*,\s*([\s\S]+))?\)$/i.exec(raw.trim());
  if (!m) return raw;
  const next = read(m[1]).trim() || m[2]?.trim();
  return next && next !== raw ? resolveWholeVariable(next, read, depth + 1) : raw;
}

export function createThemeEffects({ win = window, settingsStore, nativeCssRelief, onChange = () => {} } = {}) {
  const doc = win.document;
  let enabled = false, touched = false, destroyed = false, observer = null, motionStyle = null;
  const sources = new Map();
  function undo(record) {
    for (const {style, prop, old, priority, applied} of record.patches.reverse()) {
      try {
        if (style.getPropertyValue(prop) === applied && style.getPropertyPriority(prop) === priority) {
          style.setProperty(prop, old, priority);
        }
      } catch {}
    }
    record.patches.length = 0;
  }
  function accessRules(sheet) {
    try { return sheet?.cssRules || null; } catch { return null; }
  }
  function apply(node, record) {
    if (!enabled || !node.isConnected) return;
    const sheet = node.sheet;
    const rules = accessRules(sheet);
    if (!rules || record.sheet === sheet && record.text === node.textContent) return;
    undo(record);
    record.sheet = sheet;
    record.text = node.textContent;
    const pending = [];
    // Root declarations can be read without forcing style or layout on a
    // loaded conversation. Do not use getComputedStyle, even for root variables.
    const rootRules = Array.from(rules).filter(rule => /^(?::root|html|body)$/i.test(rule.selectorText || "") && rule.style);
    const vars = new Map();
    const readVar = name => {
      if (!vars.has(name)) {
        const inline = doc.body?.style?.getPropertyValue(name) || doc.documentElement?.style?.getPropertyValue(name);
        const values = new Set(rootRules.map(rule => rule.style.getPropertyValue(name).trim()).filter(Boolean));
        vars.set(name, inline || (values.size === 1 ? [...values][0] : ""));
      }
      return vars.get(name);
    };
    const plan = (style, prop, next) => {
      const old = style.getPropertyValue(prop);
      if (old && next && next !== old) pending.push({style, prop, old, priority: style.getPropertyPriority(prop), next});
    };
    const walk = (list, depth = 0) => {
      if (depth > 12) return;
      for (const rule of list) {
        // CSSStyleRule only; not keyframes, @font-face or @property descriptors.
        if (typeof rule.selectorText === "string" && rule.style) {
          const style = rule.style;
          for (const prop of EFFECTS) {
            const raw = style.getPropertyValue(prop);
            if (!raw) continue;
            const resolved = prop.includes("backdrop-filter") ? raw : resolveWholeVariable(raw, readVar);
            plan(style, prop, reduceThemeEffect(prop, resolved));
          }
          // Use existing declarations; an inherited custom property suppresses
          // motion unless the subject is a Font Awesome spinner. No new theme
          // selector and no changes to specificity or declaration priority.
          for (let i = 0; i < MOTION.length; i++) {
            const shorthand = MOTION[i], longhand = MOTION_LONG[i];
            const long = style.getPropertyValue(longhand);
            const prop = long ? longhand : shorthand;
            const raw = long || style.getPropertyValue(shorthand);
            if (raw && raw !== "none" && !raw.includes(MOTION_VAR)) {
              plan(style, prop, `var(${MOTION_VAR}, ${raw})`);
            }
          }
        }
        // Nested @media / @supports / @layer (including CSS nesting), never @import
        // from an unverified source or card/frame content.
        const nested = accessRules(rule);
        if (nested) walk(nested, depth + 1);
      }
    };
    walk(rules);
    for (const p of pending) {
      try {
        p.style.setProperty(p.prop, p.next, p.priority);
        const applied = p.style.getPropertyValue(p.prop);
        if (applied !== p.old) record.patches.push({...p, applied});
      } catch {}
    }
  }
  function add(node) {
    if (!isThemeSource(node, doc) || sources.has(node)) return;
    const record = {sheet:null, text:null, patches:[], load:null, observer:null};
    sources.set(node, record);
    if (node.tagName.toUpperCase() === "STYLE" && win.MutationObserver) {
      record.observer = new win.MutationObserver(() => apply(node, record));
      record.observer.observe(node, {childList:true, characterData:true, subtree:true});
    } else {
      record.load = () => apply(node, record);
      node.addEventListener("load", record.load);
    }
    apply(node, record);
  }
  function remove(node, record) {
    record.observer?.disconnect();
    if (record.load) node.removeEventListener("load", record.load);
    undo(record);
    sources.delete(node);
  }
  function start() {
    if (!doc.head || motionStyle) return;
    nativeCssRelief?.setThemeReduced(true);
    motionStyle = doc.createElement("style");
    motionStyle.id = "ft-ui-theme-effects";
    // A guaranteed-invalid custom property on spinners activates the original
    // declaration fallback, preserving their animation and transition values.
    motionStyle.textContent = `:root{${MOTION_VAR}:none!important}.fa-spin,.fa-spinner{${MOTION_VAR}:initial!important}`;
    doc.head.appendChild(motionStyle);
    for (const node of doc.head.children) add(node);
    for (const id of THEME_STYLE_IDS) add(doc.getElementById?.(id));
    if (win.MutationObserver) {
      observer = new win.MutationObserver(records => {
        if (!enabled) return;
        for (const mutation of records) {
          for (const node of mutation.removedNodes) {
            const record = sources.get(node);
            if (record && node.parentNode !== doc.head) remove(node, record);
          }
          for (const node of mutation.addedNodes) if (node.parentNode === doc.head) add(node);
        }
      });
      observer.observe(doc.head, {childList:true});
    }
  }
  function stop() {
    observer?.disconnect(); observer = null;
    for (const [node, record] of sources) remove(node, record);
    motionStyle?.remove(); motionStyle = null;
    nativeCssRelief?.setThemeReduced(false);
  }
  function setEnabled(value) {
    if (destroyed) return false;
    touched = true;
    value = Boolean(value);
    if (enabled === value) return enabled;
    enabled = value;
    settingsStore?.set(KEY, enabled);
    if (enabled) start(); else stop();
    onChange();
    return enabled;
  }
  function boot() {
    if (destroyed) return;
    if (!touched) enabled = settingsStore?.get(KEY, false) === true;
    if (enabled) start(); else if (motionStyle) stop();
  }
  return {boot, setEnabled, enabled:()=>enabled, destroy() {
    if (destroyed) return;
    destroyed = true; enabled = false; stop();
  }};
}
