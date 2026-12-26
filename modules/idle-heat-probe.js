// Freesia Turbo · modules/idle-heat-probe.js
// 静置热负载探针（5s / 10s / 20s 可选）：
//   在用户静置不操作时，只读采样宿主页与同源消息 iframe 的掉帧、LongTask、
//   CSS/WAAPI 无限动画、backdrop-filter 合成面积、静置 DOM 狂改、气泡增高与在播媒体，
//   为手机空转发热提供可复制的实测证据与针对性降温建议。

import { extractCharacterTavernHelperScripts, inspectRegexEntriesList } from "./character-card-preflight.js";

export const ALLOWED_PROBE_DURATIONS_SEC = [5, 10, 20];
export const DEFAULT_PROBE_DURATION_SEC = 10;

const SELF_UI_SELECTORS = [
  "#freesia-turbo-panel",
  "#freesia-turbo-01-panel",
  "#freesia-turbo-01-min-pill",
  "#freesia-turbo-fab",
  "#freesia-turbo-01-style",
  "#freesia_turbo_drawer",
  "#ft-update-modal-backdrop",
  "#ft-charpf-modal-backdrop",
  "#freesia-turbo-preflight-modal",
];

function tryCall(fn, fallback = null) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export function normalizeProbeDurationSec(rawSec) {
  const n = Number(rawSec);
  if (ALLOWED_PROBE_DURATIONS_SEC.includes(n)) return n;
  return DEFAULT_PROBE_DURATION_SEC;
}

function defaultShouldIgnoreNode(node) {
  if (!node || node.nodeType !== 1) {
    const parent = node?.parentElement || node?.parentNode;
    if (!parent || parent.nodeType !== 1) return false;
    node = parent;
  }
  const id = String(node.id || "");
  if (
    id === "freesia-turbo-panel" ||
    id === "freesia-turbo-01-panel" ||
    id === "freesia-turbo-01-min-pill" ||
    id === "freesia-turbo-fab" ||
    id === "freesia-turbo-01-style" ||
    id === "freesia_turbo_drawer" ||
    id === "ft-update-modal-backdrop" ||
    id === "ft-charpf-modal-backdrop" ||
    id === "freesia-turbo-preflight-modal"
  ) {
    return true;
  }
  if (typeof node.closest === "function") {
    for (const sel of SELF_UI_SELECTORS) {
      if (tryCall(() => node.closest(sel), null)) return true;
    }
  }
  return false;
}

function describeNodeShort(node) {
  if (!node || node.nodeType !== 1) return String(node?.nodeName || "#text");
  const tag = String(node.tagName || node.nodeName || "div").toLowerCase();
  const id = node.id ? `#${String(node.id).slice(0, 28)}` : "";
  const clsRaw = typeof node.className === "string" ? node.className.trim() : "";
  const cls = clsRaw
    ? "." + clsRaw.split(/\s+/).filter(Boolean).slice(0, 2).join(".").slice(0, 32)
    : "";
  return `${tag}${id}${cls}`;
}

function findNearestAncestorId(node, doc) {
  if (!node) return "";
  let cur = node.parentElement || node.parentNode || node.host || null;
  let hops = 0;
  while (cur && hops < 16) {
    if (doc && (cur === doc.body || cur === doc.documentElement)) break;
    if (cur.nodeType === 1 && cur.id) {
      const id = String(cur.id).trim();
      if (id && id !== "body" && id !== "html") return `#${id.slice(0, 48)}`;
    }
    cur = cur.parentElement || cur.parentNode || cur.host || null;
    hops++;
  }
  return "";
}

function classifyHostAnimationScope(target, chatEl) {
  if (!target) return "host";
  if (chatEl && tryCall(() => chatEl.contains(target), false)) {
    return "chat";
  }
  return "host";
}

function collectHostShadowRoots(doc, chatEl, shouldIgnore) {
  const out = [];
  const seen = new Set();
  if (!doc) return out;

  const pushShadow = (host, scopeLabel) => {
    const sr = tryCall(() => host?.shadowRoot, null);
    if (!sr || seen.has(sr)) return;
    if (shouldIgnore(host)) return;
    seen.add(sr);
    out.push({ sr, host, scopeLabel });
    const nested = tryCall(() => Array.from(sr.querySelectorAll?.("*") || []), []);
    const cap = Math.min(nested.length, 160);
    for (let i = 0; i < cap; i++) {
      if (nested[i]?.shadowRoot) pushShadow(nested[i], scopeLabel);
    }
  };

  const rootChildren = tryCall(() => Array.from(doc.documentElement?.children || []), []);
  for (const el of rootChildren) {
    if (el !== doc.head && el !== doc.body && el !== doc.documentElement && el?.shadowRoot) {
      pushShadow(el, "hostOverlay");
    }
  }
  const bodyChildren = tryCall(() => Array.from(doc.body?.children || []), []);
  for (const el of bodyChildren) {
    if (el?.id === "chat" || el?.id === "sheld") continue;
    if (el?.shadowRoot) pushShadow(el, "hostOverlay");
  }
  const chatEls = tryCall(() => Array.from(doc.querySelectorAll?.("#chat .mes_text, #chat .mes_text *") || []), []);
  for (let i = Math.max(0, chatEls.length - 200); i < chatEls.length; i++) {
    if (chatEls[i]?.shadowRoot) pushShadow(chatEls[i], "chat");
  }
  return out;
}

function readAnimationSummary(doc, scopeKind, chatEl, shouldIgnore, shadowEntries = []) {
  const sources = [
    { root: doc, defaultWhere: null, list: tryCall(() => doc?.getAnimations?.() || [], []) },
  ];
  if (scopeKind === "host" && shadowEntries.length) {
    for (const entry of shadowEntries) {
      const sList = tryCall(
        () => entry.sr?.getAnimations?.({ subtree: true }) || entry.sr?.getAnimations?.() || [],
        []
      );
      if (sList.length) sources.push({ root: entry.sr, defaultWhere: entry.scopeLabel || "chat", list: sList });
    }
  }

  let cssInfinite = 0;
  let waapiInfinite = 0;
  let finiteRunning = 0;
  const samples = [];

  for (const src of sources) {
    for (const anim of src.list) {
      if (!anim || anim.playState !== "running") continue;
      const target = anim.effect?.target || null;
      if (scopeKind === "host" && target && shouldIgnore(target)) continue;

      const timing = tryCall(() => anim.effect?.getTiming?.(), null);
      const iterations = timing?.iterations;
      const isInf = iterations === Infinity;
      const isCss = Boolean(anim.animationName);

      if (isInf) {
        if (isCss) cssInfinite++;
        else waapiInfinite++;
        if (samples.length < 10) {
          const where =
            scopeKind === "iframe"
              ? "iframe"
              : src.defaultWhere || classifyHostAnimationScope(target, chatEl);
          samples.push({
            kind: isCss ? "css-infinite" : "waapi-infinite",
            name: isCss ? String(anim.animationName) : "WAAPI(.animate)",
            where,
            target: describeNodeShort(target),
          });
        }
      } else {
        finiteRunning++;
      }
    }
  }

  return { cssInfinite, waapiInfinite, finiteRunning, samples };
}

function readComputedSafe(winObj, el, pseudo = null) {
  if (!winObj || typeof winObj.getComputedStyle !== "function" || !el) return null;
  return tryCall(() => (pseudo ? winObj.getComputedStyle(el, pseudo) : winObj.getComputedStyle(el)), null);
}

export function classifyCssEffectValue(rawVal) {
  const e = String(rawVal || "").replace(/\/\*[\s\S]*?\*\//g, "").trim().toLowerCase();
  if (!e || /^(none|initial)$/.test(e)) return "disabled";
  if (/\b(var|env)\(|^(inherit|unset|revert|revert-layer)$/.test(e)) return "unresolved";
  const fns = [...e.matchAll(/([a-z-]+)\(([^()]*)\)/g)];
  if (fns.length > 0 && fns.map((s) => s[0]).join("").replace(/\s/g, "") === e.replace(/\s/g, "")) {
    const allNeutral = fns.every(([, fn, arg]) => {
      const n = arg.trim();
      const num = parseFloat(n);
      if (["blur", "hue-rotate", "grayscale", "invert", "sepia"].includes(fn)) {
        return /^[-+]?0(?:\.0+)?(?:[a-z%]+)?$/.test(n);
      }
      if (["brightness", "opacity", "contrast", "saturate"].includes(fn)) {
        return /^\d+(?:\.\d+)?%?$/.test(n) && num === (n.endsWith("%") ? 100 : 1);
      }
      if (fn === "drop-shadow") {
        const nums = n.replace(/\([^)]*\)/g, " ").match(/-?\d+(?:\.\d+)?(?:px|rem|em)?/g) || [];
        return nums.length >= 3 && nums.slice(0, 3).every((v) => parseFloat(v) === 0);
      }
      return false;
    });
    if (allNeutral) return "neutral";
  }
  return "effect";
}

function isEffectiveFilterValue(rawVal, requireHeavyFn = false) {
  const cls = classifyCssEffectValue(rawVal);
  if (cls === "disabled" || cls === "neutral") return false;
  if (!requireHeavyFn) return true;
  const fns = [...String(rawVal || "").matchAll(/([a-z-]+)\(([^()]*)\)/gi)];
  return fns.some(([, fn, arg]) => {
    const name = String(fn || "").toLowerCase();
    if (name !== "blur" && name !== "drop-shadow") return false;
    return classifyCssEffectValue(`${name}(${arg})`) === "effect";
  });
}

export function isHeavyBoxShadowValue(rawVal) {
  const raw = String(rawVal || "").trim();
  if (!raw || /^(none|initial)$/i.test(raw)) return false;
  const layers = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
    else if (ch === "," && depth === 0) {
      layers.push(raw.slice(start, i).trim());
      start = i + 1;
    }
  }
  layers.push(raw.slice(start).trim());

  for (const layer of layers) {
    if (!layer || /^(none|initial)$/i.test(layer)) continue;
    const stripped = layer.replace(/\([^)]*\)/g, " ");
    const nums = [];
    const re = /(?:^|\s)(-?\d+(?:\.\d+)?)(px|rem|em|pt)?(?=\s|$)/gi;
    let m;
    while ((m = re.exec(stripped)) !== null) {
      const n = Number(m[1]);
      if (!Number.isFinite(n) || (n !== 0 && !m[2])) continue;
      const u = String(m[2] || "px").toLowerCase();
      nums.push(u === "rem" || u === "em" ? n * 16 : u === "pt" ? n * 1.33 : n);
    }
    const blur = Math.abs(nums[2] || 0);
    const spread = Math.abs(nums[3] || 0);
    if (blur >= 8 || spread >= 6 || (raw.length > 60 && blur > 2)) return true;
  }
  return false;
}

function collectElementCompositorCost(winObj, el, whereLabel, viewportArea, out, maxSamples = 8) {
  const rect = tryCall(() => el.getBoundingClientRect?.(), null);
  const w = Number(rect?.width) || 0;
  const h = Number(rect?.height) || 0;
  if (rect && w <= 0 && h <= 0) return;
  const area = Math.round(Math.max(0, w * h));

  for (const pseudo of [null, "::before", "::after"]) {
    const cs = readComputedSafe(winObj, el, pseudo);
    if (!cs) continue;
    if (pseudo) {
      const content = String(cs.content || "none").trim();
      if (!content || content === "none") continue;
    }
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;

    const bf = String(cs.backdropFilter || cs.webkitBackdropFilter || "none").trim();
    const flt = String(cs.filter || "none").trim();
    const bs = String(cs.boxShadow || "none").trim();

    const hasBf = isEffectiveFilterValue(bf, false);
    const hasHeavyFilter = isEffectiveFilterValue(flt, true);
    const hasHeavyShadow = isHeavyBoxShadowValue(bs);

    if (!hasBf && !hasHeavyFilter && !hasHeavyShadow) continue;
    const targetTag = pseudo ? `${describeNodeShort(el)}${pseudo}` : describeNodeShort(el);

    if (hasBf && (w > 0 || h > 0)) {
      out.backdropCount++;
      out.backdropAreaPx += area;
      if (out.samples.length < maxSamples) {
        out.samples.push({
          type: "backdrop-filter",
          where: whereLabel,
          target: targetTag,
          areaPx: area,
          value: bf.slice(0, 48),
        });
      }
    }
    if (hasHeavyFilter) out.filterBlurCount++;
    if (hasHeavyShadow) out.heavyShadowCount++;
  }
}

export function scanHostThemeCompositorCost(winObj, doc, viewportArea, shouldIgnore = defaultShouldIgnoreNode) {
  const out = {
    backdropCount: 0,
    backdropAreaPx: 0,
    backdropViewportRatio: 0,
    filterBlurCount: 0,
    heavyShadowCount: 0,
    samples: [],
    activeAreas: new Set(),
    styleAudit: { activeEffectDecls: 0, disabledOrNeutralDecls: 0, customCssActiveDecls: 0 },
  };
  if (!doc || !winObj) return out;

  const themeRoots = [
    "#bg1",
    "#bg_custom",
    "#background_container",
    "#sheld",
    "#top-bar",
    "#top-settings-holder",
    "#send_form",
    "#left-nav-panel",
    "#right-nav-panel",
  ];
  const candidates = [];
  if (doc.body) candidates.push(doc.body);
  for (const sel of themeRoots) {
    const rootEl = tryCall(() => doc.querySelector?.(sel), null);
    if (!rootEl) continue;
    candidates.push(rootEl);
    if (sel === "#send_form" || sel === "#top-bar" || sel === "#bg1") {
      const nested = tryCall(() => Array.from(rootEl.querySelectorAll?.("*") || []), []);
      for (let i = 0; i < Math.min(nested.length, 32); i++) candidates.push(nested[i]);
    }
  }
  const mesNodes = tryCall(() => Array.from(doc.querySelectorAll?.("#chat > .mes") || []), []);
  for (let i = Math.max(0, mesNodes.length - 16); i < mesNodes.length; i++) {
    const mes = mesNodes[i];
    candidates.push(mes);
    const wrap = tryCall(() => mes.querySelector?.(".mes_block"), null);
    if (wrap) candidates.push(wrap);
  }

  const visited = new Set();
  for (const el of candidates) {
    if (!el || el.nodeType !== 1 || visited.has(el)) continue;
    visited.add(el);
    if (shouldIgnore(el)) continue;
    if (tryCall(() => el.closest?.(".mes_text"), null)) continue;

    const beforeBf = out.backdropCount;
    const beforeFlt = out.filterBlurCount;
    const beforeBs = out.heavyShadowCount;
    collectElementCompositorCost(winObj, el, "hostTheme", viewportArea, out, 8);
    if (out.backdropCount > beforeBf || out.filterBlurCount > beforeFlt || out.heavyShadowCount > beforeBs) {
      out.activeAreas.add(describeNodeShort(el));
    }
  }

  const sheets = tryCall(() => Array.from(doc.styleSheets || []), []);
  const walkRules = (rules, isCustom) => {
    if (!rules) return;
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      if (!r) continue;
      if (r.style) {
        const bf = String(r.style.backdropFilter || r.style.webkitBackdropFilter || "").trim();
        const flt = String(r.style.filter || "").trim();
        const bs = String(r.style.boxShadow || "").trim();
        for (const [kind, val] of [["bf", bf], ["flt", flt], ["bs", bs]]) {
          if (!val) continue;
          if (kind === "bf") {
            const cls = classifyCssEffectValue(val);
            if (cls === "disabled" || cls === "neutral") out.styleAudit.disabledOrNeutralDecls++;
            else if (cls === "effect") {
              out.styleAudit.activeEffectDecls++;
              if (isCustom) out.styleAudit.customCssActiveDecls++;
            }
          } else if (kind === "flt") {
            const cls = classifyCssEffectValue(val);
            if (cls === "disabled" || cls === "neutral") out.styleAudit.disabledOrNeutralDecls++;
            else if (cls === "effect" && isEffectiveFilterValue(val, true)) {
              out.styleAudit.activeEffectDecls++;
              if (isCustom) out.styleAudit.customCssActiveDecls++;
            }
          } else {
            if (/^(none|initial)$/i.test(val)) out.styleAudit.disabledOrNeutralDecls++;
            else if (isHeavyBoxShadowValue(val)) {
              out.styleAudit.activeEffectDecls++;
              if (isCustom) out.styleAudit.customCssActiveDecls++;
            }
          }
        }
      }
      const nested = tryCall(() => r.cssRules, null);
      if (nested && nested.length) walkRules(nested, isCustom);
    }
  };
  for (const sheet of sheets) {
    const owner = tryCall(() => sheet?.ownerNode, null);
    if (owner && (shouldIgnore(owner) || owner.id === "ft-chat-media-guard-style")) continue;
    const isCustom = Boolean(owner?.id === "custom-style" || owner?.id === "user_css");
    const rules = tryCall(() => sheet?.cssRules, null);
    if (rules) walkRules(rules, isCustom);
  }

  out.backdropViewportRatio = viewportArea > 0 ? Number((out.backdropAreaPx / viewportArea).toFixed(3)) : 0;
  return {
    ...out,
    activeAreas: Array.from(out.activeAreas).slice(0, 8),
  };
}

function scanVisualCompositorCost(winObj, doc, scopeKind, viewportArea, shouldIgnore, shadowEntries = []) {
  if (!doc) return { backdropCount: 0, backdropAreaPx: 0, backdropViewportRatio: 0, filterBlurCount: 0, heavyShadowCount: 0, canvasCount: 0, samples: [] };

  const out = {
    backdropCount: 0,
    backdropAreaPx: 0,
    filterBlurCount: 0,
    heavyShadowCount: 0,
    samples: [],
  };

  const candidates = [];
  if (scopeKind === "iframe") {
    const all = tryCall(() => Array.from(doc.querySelectorAll?.("*") || []), []);
    const limit = Math.min(all.length, 320);
    for (let i = 0; i < limit; i++) candidates.push(all[i]);
  } else {
    // 宿主页按热点区域限定扫描范围，避免千楼全遍历带来探针自身开销
    const rootChildren = tryCall(() => Array.from(doc.documentElement?.children || []), []);
    for (const el of rootChildren) {
      if (el !== doc.head && el !== doc.body && el !== doc.documentElement) {
        candidates.push(el);
      }
    }
    const bodyChildren = tryCall(() => Array.from(doc.body?.children || []), []);
    for (const el of bodyChildren) {
      if (el.id === "chat" || el.id === "sheld") continue;
      candidates.push(el);
      const nested = tryCall(() => Array.from(el.querySelectorAll?.("*") || []), []);
      for (let i = 0; i < Math.min(nested.length, 48); i++) candidates.push(nested[i]);
    }
    const chatEls = tryCall(() => Array.from(doc.querySelectorAll?.("#chat .mes_text *") || []), []);
    for (let i = Math.max(0, chatEls.length - 180); i < chatEls.length; i++) {
      candidates.push(chatEls[i]);
    }
    for (const entry of shadowEntries) {
      const sEls = tryCall(() => Array.from(entry.sr?.querySelectorAll?.("*") || []), []);
      for (let i = 0; i < Math.min(sEls.length, 120); i++) {
        candidates.push(sEls[i]);
      }
    }
  }

  const visited = new Set();
  for (const el of candidates) {
    if (!el || el.nodeType !== 1 || visited.has(el)) continue;
    visited.add(el);
    if (scopeKind === "host" && shouldIgnore(el)) continue;
    collectElementCompositorCost(winObj, el, scopeKind, viewportArea, out, 8);
  }

  const canvases = tryCall(() => Array.from(doc.querySelectorAll?.(scopeKind === "iframe" ? "canvas" : "#chat canvas, body > * canvas, html > div canvas") || []), []);
  if (scopeKind === "host" && shadowEntries.length) {
    for (const entry of shadowEntries) {
      const sCanvases = tryCall(() => Array.from(entry.sr?.querySelectorAll?.("canvas") || []), []);
      for (const sc of sCanvases) canvases.push(sc);
    }
  }
  let canvasCount = 0;
  for (const cv of canvases) {
    if (scopeKind === "host" && shouldIgnore(cv)) continue;
    canvasCount++;
  }

  return {
    backdropCount: out.backdropCount,
    backdropAreaPx: out.backdropAreaPx,
    backdropViewportRatio: viewportArea > 0 ? Number((out.backdropAreaPx / viewportArea).toFixed(3)) : 0,
    filterBlurCount: out.filterBlurCount,
    heavyShadowCount: out.heavyShadowCount,
    canvasCount,
    samples: out.samples,
  };
}

function countPlayingMedia(doc, scopeKind, shouldIgnore, shadowEntries = []) {
  if (!doc) return { playingAudioCount: 0, playingVideoCount: 0, items: [] };
  const els = tryCall(() => Array.from(doc.querySelectorAll?.("audio, video") || []), []);
  if (scopeKind === "host" && shadowEntries.length) {
    for (const entry of shadowEntries) {
      const sMedia = tryCall(() => Array.from(entry.sr?.querySelectorAll?.("audio, video") || []), []);
      for (const sm of sMedia) els.push(sm);
    }
  }
  let playingAudioCount = 0;
  let playingVideoCount = 0;
  const items = [];
  for (const el of els) {
    if (scopeKind === "host" && shouldIgnore(el)) continue;
    if (el.paused === false && el.ended !== true) {
      if (el.nodeName === "AUDIO") playingAudioCount++;
      else playingVideoCount++;
      if (items.length < 6) {
        items.push({
          tag: el.nodeName.toLowerCase(),
          where: scopeKind,
          src: String(el.currentSrc || el.getAttribute?.("src") || "").slice(0, 80),
        });
      }
    }
  }
  return { playingAudioCount, playingVideoCount, items };
}

function readFrameHeightPx(frame) {
  const rectH = Number(tryCall(() => frame?.getBoundingClientRect?.()?.height, 0));
  if (Number.isFinite(rectH) && rectH > 0) return Math.round(rectH);
  const styleH = parseFloat(frame?.style?.height || "");
  return Number.isFinite(styleH) && styleH > 0 ? Math.round(styleH) : 0;
}

function getFloorLabelForFrame(frame, idx) {
  const mes = tryCall(() => frame?.closest?.(".mes"), null);
  const mesId = mes?.getAttribute?.("mesid");
  const title = frame?.getAttribute?.("title") || frame?.id || "";
  if (mesId != null && mesId !== "") {
    return `#${mesId}楼 iframe${title ? `(${title.slice(0, 18)})` : ""}`;
  }
  return `iframe#${idx + 1}${title ? `(${title.slice(0, 18)})` : ""}`;
}

function summarizeCharacterContext(ctx) {
  if (!ctx) return { hasCharacter: false, charName: "", floorCount: 0, enabledScriptCount: 0, heavyRegexCount: 0, scripts: [], heavyRegexes: [] };
  const chid = ctx.characterId;
  const charObj = chid !== undefined && chid !== null ? ctx.characters?.[chid] : null;
  const charName = String(charObj?.name || ctx.name2 || "");
  const floorCount = Array.isArray(ctx.chat) ? ctx.chat.length : 0;
  const rawScripts = charObj ? extractCharacterTavernHelperScripts(charObj) : [];
  const enabledScripts = rawScripts
    .filter((s) => s && typeof s.content === "string" && s.enabled !== false)
    .map((s) => ({
      name: String(s.name || "未命名脚本"),
      chars: s.content.length,
      hasSetInterval: /\bsetInterval\s*\(/.test(s.content),
      hasMutationObserver: /\bMutationObserver\b/.test(s.content),
      hasBackdrop: /backdrop-filter/i.test(s.content),
      hasWaapiAnimate: /\.animate\s*\(/.test(s.content),
    }));
  const rawRx = charObj?.data?.extensions?.regex_scripts || charObj?.extensions?.regex_scripts || [];
  const rxRisks = Array.isArray(rawRx) ? inspectRegexEntriesList(rawRx, "当前角色卡自带正则") : [];
  return {
    hasCharacter: Boolean(charObj || charName),
    charName,
    floorCount,
    enabledScriptCount: enabledScripts.length,
    heavyRegexCount: rxRisks.filter((r) => r.riskLevel === "high" || r.riskLevel === "medium").length,
    scripts: enabledScripts,
    heavyRegexes: rxRisks.slice(0, 8).map((r) => ({
      name: r.name,
      riskLevel: r.riskLevel,
      kb: Number(((r.replaceLength || 0) / 1024).toFixed(1)),
      tags: r.tags || [],
    })),
  };
}

export function estimateFrameBudgetMs(gaps = []) {
  if (!Array.isArray(gaps) || gaps.length < 10) return 16.67;
  const sorted = gaps.filter((g) => Number.isFinite(g) && g > 0).sort((a, b) => a - b);
  if (sorted.length < 10) return 16.67;
  const p20 = sorted[Math.floor((sorted.length - 1) * 0.2)];
  if (p20 >= 28 && p20 <= 40) return 33.33;
  if (p20 > 6 && p20 < 24) return 16.67;
  return Math.max(16.67, Math.min(40, p20));
}

export function summarizeAdaptiveFrames(gaps = [], elapsedMs = 1000, overrideBudgetMs = null) {
  const totalFrames = Array.isArray(gaps) ? gaps.length : 0;
  const rawBudget =
    Number.isFinite(overrideBudgetMs) && overrideBudgetMs > 0
      ? overrideBudgetMs
      : estimateFrameBudgetMs(gaps);
  const budgetMs = rawBudget >= 28 && rawBudget <= 40 ? 33.33 : Math.max(16.67, Math.min(40, rawBudget));
  const nominalHz = budgetMs >= 28 ? Math.max(24, Math.round(1000 / budgetMs)) : 60;
  const slowThresholdMs = budgetMs <= 20 ? 20 : Math.round(budgetMs * 1.35);
  const jankThresholdMs = budgetMs <= 20 ? 50 : Math.round(budgetMs * 2.5);
  const freezeThresholdMs = budgetMs <= 22 ? 100 : Math.round(budgetMs * 4.0);

  let slowFrames = 0;
  let jankFrames = 0;
  let freezeFrames = 0;
  let maxGapMs = 0;
  for (let i = 0; i < totalFrames; i++) {
    const g = gaps[i];
    if (!Number.isFinite(g) || g <= 0) continue;
    if (g > maxGapMs) maxGapMs = g;
    if (g > slowThresholdMs) slowFrames++;
    if (g > jankThresholdMs) jankFrames++;
    if (g > freezeThresholdMs) freezeFrames++;
  }
  const avgFps = totalFrames > 0 ? Number(((totalFrames * 1000) / Math.max(100, elapsedMs)).toFixed(1)) : 0;
  return {
    totalFrames,
    slowFrames,
    jankFrames,
    freezeFrames,
    maxGapMs,
    avgFps,
    budgetMs: Number(budgetMs.toFixed(1)),
    nominalHz,
    slowThresholdMs,
    jankThresholdMs,
    freezeThresholdMs,
  };
}

function gradeVerdict(report, guardPrefs = null) {
  const findings = [];
  const recKeys = new Set();
  const durationSec = Math.max(1, report.durationMs / 1000);
  const domRate = report.domMutations.totalRecords / durationSec;
  const longTaskCount = report.longTasks.count;
  const tbtMs = report.longTasks.tbtMs;
  const jankFrames = report.frames.jankFrames;
  const slowFrames = report.frames.slowFrames;
  const peakInfinite = report.animations.peakCssInfinite + report.animations.peakWaapiInfinite;
  const maxGrowth = report.framesGrowth.maxDeltaPx;
  const playingCount = report.media.peakPlayingAudio + report.media.peakPlayingVideo;
  const bfRatio = report.compositor.peakBackdropViewportRatio;
  const animGuardOn = Boolean(guardPrefs?.freezeCardAnimations);

  let severityScore = 0;

  if (report.animations.peakCssInfinite > 0 || report.animations.peakWaapiInfinite > 0) {
    severityScore += 3;
    findings.push(
      `静置期间仍有 ${peakInfinite} 个无限循环动画在后台运行（CSS @keyframes ${report.animations.peakCssInfinite} 个 · WAAPI .animate ${report.animations.peakWaapiInfinite} 个），会持续唤醒 GPU 合成帧。`
    );
    recKeys.add("freezeCardAnimations");
  }
  if (report.compositor.peakBackdropCount > 0 && (bfRatio >= 0.2 || report.compositor.peakBackdropCount >= 3)) {
    severityScore += bfRatio >= 0.5 ? 3 : 2;
    findings.push(
      `发现 ${report.compositor.peakBackdropCount} 处高开销毛玻璃（backdrop-filter）合成层，累计遮罩约 ${Math.round(bfRatio * 100)}% 视口面积，手机 GPU 实时模糊功耗极高。`
    );
    recKeys.add("reduceCardEffects");
  } else if (report.compositor.peakFilterBlurCount >= 3 || report.compositor.peakCanvasCount >= 1) {
    severityScore += 1;
    findings.push(
      `存在 ${report.compositor.peakFilterBlurCount} 处 blur/drop-shadow 滤镜层与 ${report.compositor.peakCanvasCount} 个 <canvas> 画布。`
    );
    if (report.compositor.peakFilterBlurCount >= 3) recKeys.add("reduceCardEffects");
    if (report.compositor.peakCanvasCount >= 1) recKeys.add("freezeCardAnimations");
  }

  const totalFrames = report.frames.totalFrames || 0;
  const slowFrameRatio = totalFrames > 0 ? slowFrames / totalFrames : 0;
  const jankFrameRatio = totalFrames > 0 ? jankFrames / totalFrames : 0;
  const freezeFrames = report.frames.freezeFrames || 0;
  const cardDomRecords = report.domMutations.chatRecords + report.domMutations.frameRecords;
  const cardDomRate = cardDomRecords / durationSec;
  const hostDomRecords = report.domMutations.hostOverlayRecords || 0;
  const hostDomRate = hostDomRecords / durationSec;
  const activeHostSec = report.domMutations.activeHostSeconds;
  const activeCardSec = report.domMutations.activeCardSeconds;
  const noopAttrRecords = report.domMutations.noopAttrRecords || 0;
  const periodicNoop = Array.isArray(report.domMutations.periodicNoopContainers)
    ? report.domMutations.periodicNoopContainers
    : [];
  const hasPeriodicNoop = periodicNoop.length > 0;
  const sustainedThresholdSec = Math.min(3, Math.max(2, Math.ceil(durationSec * 0.4)));
  const hostDomIsSustained =
    typeof activeHostSec === "number"
      ? activeHostSec >= sustainedThresholdSec || hostDomRecords >= 60
      : hostDomRecords >= 30 || hostDomRate >= 5;
  const isHostBurstOnly =
    cardDomRecords === 0 &&
    hostDomRecords > 0 &&
    !hostDomIsSustained &&
    !hasPeriodicNoop &&
    hostDomRecords < 45;

  let hostPulseCandidate = false;
  const noopSuffix = noopAttrRecords > 0 ? `（其中同值冗余属性覆写 ${noopAttrRecords} 次）` : "";

  if (
    cardDomRate >= 1.5 ||
    (cardDomRecords >= 15 && (typeof activeCardSec !== "number" || activeCardSec >= 1)) ||
    (!isHostBurstOnly && (domRate >= 4 || (domRate >= 2.0 && report.domMutations.totalRecords >= 20)))
  ) {
    severityScore += cardDomRate >= 4 || (!isHostBurstOnly && domRate >= 4) ? 3 : 2;
    const animAlreadyClearedNote =
      animGuardOn && peakInfinite === 0 && report.domMutations.frameRecords > 0
        ? "（「🧊 冻结无限动画与帧循环」已开启且无限动画为 0，此处多来自状态栏等内置 setInterval 定时刷新）"
        : "";
    findings.push(
      `未操作情况下，${durationSec.toFixed(0)} 秒内发生 ${report.domMutations.totalRecords} 次 DOM 改动（约 ${domRate.toFixed(1)} 次/秒，宿主页 #chat ${report.domMutations.chatRecords} · 宿主浮窗/head ${report.domMutations.hostOverlayRecords} · iframe ${report.domMutations.frameRecords}）${noopSuffix}，说明后台定时器或循环在反复重绘。${animAlreadyClearedNote}`
    );
    if (report.domMutations.frameRecords > 0 && (!animGuardOn || peakInfinite > 0)) {
      recKeys.add("freezeCardAnimations");
    }
  } else if (cardDomRecords >= 5 || (!isHostBurstOnly && domRate > 1.5)) {
    severityScore += 1;
    findings.push(
      `静置 ${durationSec.toFixed(0)} 秒检测到 ${report.domMutations.totalRecords} 次后台 DOM 变动（约 ${domRate.toFixed(1)} 次/秒，#chat ${report.domMutations.chatRecords} · 宿主浮窗/head ${report.domMutations.hostOverlayRecords} · iframe ${report.domMutations.frameRecords}）${noopSuffix}，多由低频定时器引起。`
    );
  } else if (hasPeriodicNoop) {
    severityScore += noopAttrRecords >= 20 || periodicNoop.some((c) => (c.activeSeconds || 0) >= 3) ? 2 : 1;
  } else if (report.domMutations.totalRecords >= 5) {
    hostPulseCandidate = true;
  }

  if (hasPeriodicNoop) {
    if (severityScore === 0) severityScore += 1;
    for (const c of periodicNoop.slice(0, 3)) {
      const targetName = c.containerId || c.label;
      const attrsText = c.attrNames?.length ? `（高频属性：${c.attrNames.join(" / ")}）` : "";
      findings.push(
        `检测到 \`${targetName}\` 存在重复同值属性覆写（${c.count} 次${attrsText}），疑似后台定时刷新未加脏检查或关闭态未停表。`
      );
    }
  }

  if (maxGrowth >= 80) {
    severityScore += 3;
    findings.push(
      `静置期间消息 iframe 高度自己继续拉长了 +${maxGrowth}px，实锤存在 100vh 撑高重排死循环。`
    );
    recKeys.add("stabilizeCardLayout");
  }

  if (playingCount > 0) {
    severityScore += 2;
    findings.push(`静置期间仍有 ${playingCount} 个音视频实例正在后台播放，持续占用音频解码线程。`);
    recKeys.add("blockCardAudio");
  }

  const nominalHz = report.frames.nominalHz || 60;
  const highFps = report.frames.avgFps >= nominalHz * 0.9;
  const sporadicHostPulseOnly =
    cardDomRecords === 0 &&
    !hostDomIsSustained &&
    !hasPeriodicNoop &&
    peakInfinite === 0 &&
    report.compositor.peakBackdropCount === 0 &&
    report.compositor.peakFilterBlurCount < 3 &&
    report.compositor.peakCanvasCount === 0 &&
    maxGrowth < 80 &&
    playingCount === 0 &&
    highFps &&
    longTaskCount === 0 &&
    freezeFrames === 0;

  const severeJank = sporadicHostPulseOnly
    ? (jankFrames >= 12 && jankFrameRatio >= 0.015)
    : jankFrames >= 4;

  if (longTaskCount >= 3 || tbtMs >= 250 || severeJank || freezeFrames >= 2) {
    severityScore += 3;
    findings.push(
      `主线程明显卡顿：检测到 ${longTaskCount} 次 >50ms 长任务（阻塞 ${Math.round(tbtMs)}ms，最长 ${Math.round(report.longTasks.maxDurationMs)}ms）、掉帧 ${jankFrames} 次 / 慢帧 ${slowFrames} 次（最高帧间隔 ${Math.round(report.frames.maxGapMs)}ms）。`
    );
  } else if (
    longTaskCount > 0 ||
    freezeFrames >= 1 ||
    (totalFrames < 100 && (slowFrames >= 6 || jankFrames >= 1)) ||
    (!sporadicHostPulseOnly && ((jankFrames >= 3 && jankFrameRatio >= 0.004) || (slowFrames >= 6 && slowFrameRatio >= 0.05)))
  ) {
    severityScore += 1;
    findings.push(
      `存在轻度卡顿波动：长任务 ${longTaskCount} 次、慢帧 ${slowFrames} 次（最高帧间隔 ${Math.round(report.frames.maxGapMs)}ms）。`
    );
  }

  if (hostPulseCandidate) {
    const burstNote = isHostBurstOnly ? "集中于单次 UI 状态同步脉冲" : `约 ${domRate.toFixed(1)} 次/秒`;
    const noopPulseNote = noopAttrRecords > 0 ? `，含同值冗余覆写 ${noopAttrRecords} 次` : "";
    const tailConclusion =
      severityScore === 0
        ? "属正常轻量 UI 联动，不会造成持续耗电温热。"
        : "该外层 UI 脉冲本身负载轻微（总体判定主要受上述其他负载项影响）。";
    findings.push(
      `静置 ${durationSec.toFixed(0)} 秒仅检测到 ${report.domMutations.totalRecords} 次宿主外层浮窗/扩展主题微调（${burstNote}${noopPulseNote}，角色卡正文 #chat 与 iframe 均为 0），${tailConclusion}`
    );
  }

  if (report.characterContext.enabledScriptCount > 0 && severityScore >= 2) {
    const busyScripts = report.characterContext.scripts.filter(
      (s) => s.hasSetInterval || s.hasMutationObserver || s.hasBackdrop || s.hasWaapiAnimate
    );
    if (busyScripts.length > 0) {
      findings.push(
        `当前角色卡「${report.characterContext.charName || "当前角色"}」启用着 ${busyScripts.length} 个带定时器/监听/特效的助手脚本：${busyScripts.map((s) => `${s.name}(${(s.chars / 1024).toFixed(0)}KB)`).join("、")}。`
      );
    }
  }

  if (findings.length === 0) {
    findings.push("静置采样期间未检测到后台动画空转、DOM 狂改、长任务或拉高循环，当前页面静置功耗极低。");
  }

  let level = "cool";
  let label = "🟢 凉爽极低（静置无空转）";
  if (severityScore >= 6) {
    level = "critical";
    label = "🔴 实锤高热空转（静置也在烧 GPU/CPU）";
  } else if (severityScore >= 3) {
    level = "hot";
    label = "🟠 持续耗电温热（存在后台重绘/合成负担）";
  } else if (severityScore >= 1) {
    level = "warm";
    label = "🟡 轻度后台活动（长时间静置仍可能微温）";
  }

  const RECOMMENDATION_MAP = {
    blockCardAudio: "开启「🔇 禁止角色卡音乐加载与发声」切断背景音乐/解码线程",
    freezeCardAnimations: "开启「🧊 冻结无限动画与帧循环」停掉 CSS/WAAPI 无限动画与 rAF 循环",
    stabilizeCardLayout: "开启「📐 阻止卡片无限撑高」锁住 100vh 高度防止继续延申重排",
    reduceCardEffects: "开启「🫥 降级卡片毛玻璃与重阴影」撤掉手机端高耗电 backdrop-filter 模糊层",
  };
  const recommendations = Array.from(recKeys).map((k) => ({ key: k, text: RECOMMENDATION_MAP[k] }));
  if (report.characterContext.enabledScriptCount > 0 && severityScore >= 3) {
    recommendations.push({
      key: "scriptInspect",
      text: "宿主页自带助手脚本若仍频繁唤醒，可在酒馆助手中按需暂时停用非必要脚本，或复制取证报告核对",
    });
  }

  return { level, label, score: severityScore, findings, recommendations };
}

export function formatIdleHeatMarkdown(report, { version = "" } = {}) {
  if (!report) return "# Freesia Turbo 静置热负载取证报告\n\n暂无采样记录。";
  const dur = (report.durationMs / 1000).toFixed(1);
  const lines = [
    `# Freesia Turbo 静置热负载实时取证报告${version ? ` (v${version})` : ""}`,
    `采样时长：${dur} 秒（${report.startedAt || "-"} → ${report.finishedAt || "-"}）| 综合判定：**${report.verdict?.label || "-"}**`,
    report.characterContext?.hasCharacter
      ? `当前角色：**${report.characterContext.charName || "未知"}**（${report.characterContext.floorCount} 楼 · 角色配套启用脚本 ${report.characterContext.enabledScriptCount} 个 · 重型/高危正则 ${report.characterContext.heavyRegexCount} 条）`
      : "当前未进入具体角色聊天。",
    "",
    "## 📊 实测硬指标（用户静置未操作期间）",
    `- 帧率与掉帧：平均 **${report.frames.avgFps} FPS**（${(report.frames.nominalHz && report.frames.nominalHz !== 60) ? `基准约 ${report.frames.nominalHz}Hz/${report.frames.budgetMs}ms · ` : ""}总帧数 ${report.frames.totalFrames} · 慢帧 >${report.frames.slowThresholdMs ?? 20}ms: ${report.frames.slowFrames} · 掉帧 >${report.frames.jankThresholdMs ?? 50}ms: ${report.frames.jankFrames} · 冻帧 >${report.frames.freezeThresholdMs ?? 100}ms: ${report.frames.freezeFrames} · 最大帧间隔 ${Math.round(report.frames.maxGapMs)}ms）`,
    `- 主线程长任务（LongTask）：**${report.longTasks.count} 次**（阻塞累计 TBT ${Math.round(report.longTasks.tbtMs)}ms · 最长单次 ${Math.round(report.longTasks.maxDurationMs)}ms${report.longTasks.supported ? "" : " · 当前浏览器不支持 PerformanceObserver longtask"}）`,
    `- 后台无限循环动画峰值：CSS @keyframes **${report.animations.peakCssInfinite}** 个 · WAAPI \`.animate()\` **${report.animations.peakWaapiInfinite}** 个（另有有限动画 ${report.animations.peakFiniteRunning} 个）`,
    `- GPU 合成模糊/特效峰值：\`backdrop-filter\` **${report.compositor.peakBackdropCount}** 处（累计模糊面积约 **${Math.round(report.compositor.peakBackdropViewportRatio * 100)}% 视口** / ${report.compositor.peakBackdropAreaPx} px²）· \`blur/drop-shadow\` **${report.compositor.peakFilterBlurCount}** 处 · 重阴影 **${report.compositor.peakHeavyShadowCount}** 处 · \`<canvas>\` **${report.compositor.peakCanvasCount}** 个`,
    `- 静置 DOM 变动：**${report.domMutations.totalRecords} 次**（${(report.domMutations.noopAttrRecords || 0) > 0 ? `其中同值冗余覆写 **${report.domMutations.noopAttrRecords} 次** · ` : ""}变动节点 ${report.domMutations.totalMutatedNodes} 个 · 宿主页 #chat ${report.domMutations.chatRecords} · 宿主浮窗/head ${report.domMutations.hostOverlayRecords} · 同源 iframe ${report.domMutations.frameRecords}）`,
    `- 气泡增高与在播媒体：iframe 最大自增高 **+${report.framesGrowth.maxDeltaPx}px** · 正在播放媒体（音频 ${report.media.peakPlayingAudio} / 视频 ${report.media.peakPlayingVideo}）`,
    "",
  ];

  if (report.animations.samples?.length) {
    lines.push("## 🎞️ 抓到的运行中无限动画样本");
    for (const s of report.animations.samples) {
      lines.push(`- [${s.where}] \`${s.target}\` → **${s.name}** (${s.kind})`);
    }
    lines.push("");
  }

  if (report.compositor.samples?.length) {
    lines.push("## 🌫️ 抓到的高开销毛玻璃合成层样本");
    for (const s of report.compositor.samples) {
      lines.push(`- [${s.where}] \`${s.target}\` → \`${s.value}\` (面积 ${s.areaPx} px²)`);
    }
    lines.push("");
  }

  if (report.domMutations.hotTargets?.length) {
    const durSec = Math.max(1, (report.durationMs || 1000) / 1000);
    const rate = (report.domMutations.totalRecords || 0) / durSec;
    const cardN = (report.domMutations.chatRecords || 0) + (report.domMutations.frameRecords || 0);
    const activeHostSec = report.domMutations.activeHostSeconds;
    const hasPeriodicNoop = (report.domMutations.periodicNoopContainers?.length || 0) > 0;
    const sustained =
      cardN >= 10 ||
      hasPeriodicNoop ||
      (rate >= 2.0 &&
        (typeof activeHostSec !== "number"
          ? report.domMutations.totalRecords >= 30 || rate >= 5
          : activeHostSec >= Math.min(3, Math.max(2, Math.ceil(durSec * 0.4))) || report.domMutations.hostOverlayRecords >= 60));
    const heading = sustained
      ? "## 🔁 静置期间仍在狂改 DOM 的位置排行"
      : "## 🔁 静置期间少量外层 UI 变动位置（非异常空转）";
    lines.push(heading);
    for (const t of report.domMutations.hotTargets) {
      const extras = [];
      if (t.ancestorId && !t.label.includes(t.ancestorId)) extras.push(`所属容器 \`${t.ancestorId}\``);
      else if (t.containerId && !t.label.includes(t.containerId)) extras.push(`所属容器 \`${t.containerId}\``);
      if (t.noopAttrCount > 0) extras.push(`同值冗余覆写 ${t.noopAttrCount} 次`);
      if (t.attrNames?.length) extras.push(`高频属性: \`${t.attrNames.join(" / ")}\``);
      const extraText = extras.length ? `（${extras.join(" · ")}）` : "";
      lines.push(`- **${t.bucket}** \`${t.label}\`：${t.count} 次变更${extraText}`);
    }
    lines.push("");
  }

  if (report.characterContext?.scripts?.length) {
    lines.push(`## 🧩 当前角色卡启用助手脚本 (${report.characterContext.scripts.length} 个)`);
    for (const s of report.characterContext.scripts) {
      const flags = [
        s.hasSetInterval ? "setInterval" : "",
        s.hasMutationObserver ? "MutationObserver" : "",
        s.hasBackdrop ? "backdrop-filter" : "",
        s.hasWaapiAnimate ? ".animate()" : "",
      ].filter(Boolean);
      lines.push(`- **${s.name}** (${(s.chars / 1024).toFixed(1)}KB)${flags.length ? ` · 含 ${flags.join(" / ")}` : ""}`);
    }
    lines.push("");
  }

  lines.push("## 🩺 诊断结论与整治建议");
  for (const f of report.verdict?.findings || []) lines.push(`- ${f}`);
  for (const r of report.verdict?.recommendations || []) lines.push(`- 建议：${r.text}`);

  return lines.join("\n");
}

/**
 * 创建「静置热负载探针」控制器：按 5/10/20 秒窗口采样静置功耗与 GPU/CPU 热源。
 */
export function createIdleHeatProbe({
  win = typeof window !== "undefined" ? window : globalThis,
  context,
  shouldIgnoreNode = defaultShouldIgnoreNode,
  getGuardPrefs = null,
} = {}) {
  const doc = win?.document || null;
  let running = false;
  let runToken = 0;
  let activeCleanup = null;
  let activePromise = null;
  let lastReport = null;
  let lastDurationSec = DEFAULT_PROBE_DURATION_SEC;
  const progressListeners = new Set();

  function emitProgress(payload) {
    for (const fn of progressListeners) {
      tryCall(() => fn(payload));
    }
  }

  function snapshotNow() {
    const innerW = Number(tryCall(() => win.innerWidth, 0)) || 390;
    const innerH = Number(tryCall(() => win.innerHeight, 0)) || 844;
    const viewportArea = Math.max(1, innerW * innerH);
    const chatEl = tryCall(() => doc?.getElementById?.("chat"), null);
    const shadowEntries = collectHostShadowRoots(doc, chatEl, shouldIgnoreNode);

    const hostAnim = readAnimationSummary(doc, "host", chatEl, shouldIgnoreNode, shadowEntries);
    const hostComp = scanVisualCompositorCost(win, doc, "host", viewportArea, shouldIgnoreNode, shadowEntries);
    const hostMedia = countPlayingMedia(doc, "host", shouldIgnoreNode, shadowEntries);

    let cssInfinite = hostAnim.cssInfinite;
    let waapiInfinite = hostAnim.waapiInfinite;
    let finiteRunning = hostAnim.finiteRunning;
    const animSamples = [...hostAnim.samples];

    let backdropCount = hostComp.backdropCount;
    let backdropAreaPx = hostComp.backdropAreaPx;
    let filterBlurCount = hostComp.filterBlurCount;
    let heavyShadowCount = hostComp.heavyShadowCount;
    let canvasCount = hostComp.canvasCount;
    const compSamples = [...hostComp.samples];

    let playingAudio = hostMedia.playingAudioCount;
    let playingVideo = hostMedia.playingVideoCount;
    const mediaItems = [...hostMedia.items];

    const frameHeights = new Map();
    const frames = tryCall(() => Array.from(doc?.querySelectorAll?.("#chat iframe") || []), []);
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      frameHeights.set(f, { label: getFloorLabelForFrame(f, i), height: readFrameHeightPx(f) });
      const idoc = tryCall(() => f.contentDocument, null);
      const iwin = tryCall(() => f.contentWindow, null) || win;
      if (!idoc) continue;

      const fAnim = readAnimationSummary(idoc, "iframe", null, shouldIgnoreNode);
      cssInfinite += fAnim.cssInfinite;
      waapiInfinite += fAnim.waapiInfinite;
      finiteRunning += fAnim.finiteRunning;
      for (const s of fAnim.samples) {
        if (animSamples.length < 12) animSamples.push({ ...s, where: getFloorLabelForFrame(f, i) });
      }

      const fComp = scanVisualCompositorCost(iwin, idoc, "iframe", viewportArea, shouldIgnoreNode);
      backdropCount += fComp.backdropCount;
      backdropAreaPx += fComp.backdropAreaPx;
      filterBlurCount += fComp.filterBlurCount;
      heavyShadowCount += fComp.heavyShadowCount;
      canvasCount += fComp.canvasCount;
      for (const s of fComp.samples) {
        if (compSamples.length < 10) compSamples.push({ ...s, where: getFloorLabelForFrame(f, i) });
      }

      const fMedia = countPlayingMedia(idoc, "iframe", shouldIgnoreNode);
      playingAudio += fMedia.playingAudioCount;
      playingVideo += fMedia.playingVideoCount;
      mediaItems.push(...fMedia.items);
    }

    return {
      cssInfinite,
      waapiInfinite,
      finiteRunning,
      animSamples,
      backdropCount,
      backdropAreaPx,
      backdropViewportRatio: Number((backdropAreaPx / viewportArea).toFixed(3)),
      filterBlurCount,
      heavyShadowCount,
      canvasCount,
      compSamples,
      playingAudio,
      playingVideo,
      mediaItems,
      frameHeights,
      frameCount: frames.length,
    };
  }

  function start(options = {}) {
    if (running && activePromise) return activePromise;
    if (running) return Promise.resolve(lastReport);
    const durationSec = normalizeProbeDurationSec(options.durationSec ?? lastDurationSec);
    lastDurationSec = durationSec;
    const warmupMs = Math.max(0, Math.min(1500, Number(options.warmupMs) || 0));
    const durationMs = durationSec * 1000;
    const token = ++runToken;
    running = true;

    const nowFn = () => (typeof win?.performance?.now === "function" ? win.performance.now() : Date.now());
    const startWall = new Date().toISOString();
    const startTs = nowFn();
    const warmupEndTs = startTs + warmupMs;
    const isInWarmup = () => warmupMs > 0 && nowFn() < warmupEndTs;

    const frameGaps = [];
    const longTaskMetrics = { supported: false, count: 0, totalDurationMs: 0, tbtMs: 0, maxDurationMs: 0 };
    const domStats = {
      totalRecords: 0,
      totalMutatedNodes: 0,
      chatRecords: 0,
      hostOverlayRecords: 0,
      frameRecords: 0,
      noopAttrRecords: 0,
      hostOverlayNoopAttrRecords: 0,
      activeHostSeconds: new Set(),
      activeCardSeconds: new Set(),
      targetCounts: new Map(),
      noopGroups: new Map(),
    };

    const initialSnap = snapshotNow();
    const peaks = {
      cssInfinite: initialSnap.cssInfinite,
      waapiInfinite: initialSnap.waapiInfinite,
      finiteRunning: initialSnap.finiteRunning,
      animSamples: new Map(initialSnap.animSamples.map((s) => [`${s.where}|${s.target}|${s.name}`, s])),
      backdropCount: initialSnap.backdropCount,
      backdropAreaPx: initialSnap.backdropAreaPx,
      backdropViewportRatio: initialSnap.backdropViewportRatio,
      filterBlurCount: initialSnap.filterBlurCount,
      heavyShadowCount: initialSnap.heavyShadowCount,
      canvasCount: initialSnap.canvasCount,
      compSamples: new Map(initialSnap.compSamples.map((s) => [`${s.where}|${s.target}|${s.value}`, s])),
      playingAudio: initialSnap.playingAudio,
      playingVideo: initialSnap.playingVideo,
      frameCount: initialSnap.frameCount,
    };

    const mergeSnapshot = (snap) => {
      peaks.cssInfinite = Math.max(peaks.cssInfinite, snap.cssInfinite);
      peaks.waapiInfinite = Math.max(peaks.waapiInfinite, snap.waapiInfinite);
      peaks.finiteRunning = Math.max(peaks.finiteRunning, snap.finiteRunning);
      for (const s of snap.animSamples) {
        const k = `${s.where}|${s.target}|${s.name}`;
        if (!peaks.animSamples.has(k) && peaks.animSamples.size < 16) peaks.animSamples.set(k, s);
      }
      peaks.backdropCount = Math.max(peaks.backdropCount, snap.backdropCount);
      peaks.backdropAreaPx = Math.max(peaks.backdropAreaPx, snap.backdropAreaPx);
      peaks.backdropViewportRatio = Math.max(peaks.backdropViewportRatio, snap.backdropViewportRatio);
      peaks.filterBlurCount = Math.max(peaks.filterBlurCount, snap.filterBlurCount);
      peaks.heavyShadowCount = Math.max(peaks.heavyShadowCount, snap.heavyShadowCount);
      peaks.canvasCount = Math.max(peaks.canvasCount, snap.canvasCount);
      for (const s of snap.compSamples) {
        const k = `${s.where}|${s.target}|${s.value}`;
        if (!peaks.compSamples.has(k) && peaks.compSamples.size < 12) peaks.compSamples.set(k, s);
      }
      peaks.playingAudio = Math.max(peaks.playingAudio, snap.playingAudio);
      peaks.playingVideo = Math.max(peaks.playingVideo, snap.playingVideo);
      peaks.frameCount = Math.max(peaks.frameCount, snap.frameCount);
    };

    const observers = [];
    const recordMutationBatch = (bucket, records, labelPrefix = "") => {
      const warmupNow = isInWarmup();
      const secBucket = Math.floor(Math.max(0, nowFn() - (warmupMs > 0 ? warmupEndTs : startTs)) / 1000);
      const attrBatchCounts = new Map();
      for (const m of records) {
        if (m?.type !== "attributes" || !m.target || !m.attributeName) continue;
        let byAttr = attrBatchCounts.get(m.target);
        if (!byAttr) {
          byAttr = new Map();
          attrBatchCounts.set(m.target, byAttr);
        }
        byAttr.set(m.attributeName, (byAttr.get(m.attributeName) || 0) + 1);
      }
      const batchSeenNoopGroups = new Set();

      for (const m of records) {
        if (bucket !== "iframe" && shouldIgnoreNode(m.target)) continue;
        if (bucket === "hostOverlay" && warmupNow) continue;

        let attrName = "";
        let isNoopAttr = false;
        if (m.type === "attributes" && m.attributeName) {
          attrName = String(m.attributeName);
          const batchCount = attrBatchCounts.get(m.target)?.get(attrName) || 0;
          if (batchCount === 1 && m.oldValue !== undefined) {
            const curVal = tryCall(
              () => (typeof m.target?.getAttribute === "function" ? m.target.getAttribute(attrName) : undefined),
              undefined
            );
            if (curVal !== undefined && curVal === m.oldValue) {
              isNoopAttr = true;
            }
          }
        }

        domStats.totalRecords++;
        const nodeCount = (m.addedNodes?.length || 0) + (m.removedNodes?.length || 0);
        domStats.totalMutatedNodes += nodeCount || 1;
        if (isNoopAttr) {
          domStats.noopAttrRecords++;
          if (bucket === "hostOverlay") domStats.hostOverlayNoopAttrRecords++;
        }
        if (bucket === "chat") {
          domStats.chatRecords++;
          domStats.activeCardSeconds.add(secBucket);
        } else if (bucket === "hostOverlay") {
          domStats.hostOverlayRecords++;
          domStats.activeHostSeconds.add(secBucket);
        } else {
          domStats.frameRecords++;
          domStats.activeCardSeconds.add(secBucket);
        }

        const label = `${labelPrefix}${describeNodeShort(m.target)}`;
        const selfId = m.target?.nodeType === 1 && m.target.id ? `#${String(m.target.id).trim().slice(0, 48)}` : "";
        const ancestorId = findNearestAncestorId(m.target, bucket === "iframe" ? null : doc);
        const containerId = selfId || ancestorId;
        const key = `${bucket}::${label}`;
        let prev = domStats.targetCounts.get(key);
        if (!prev) {
          prev = {
            bucket,
            label,
            count: 0,
            noopAttrCount: 0,
            ancestorId,
            containerId,
            attrCounts: new Map(),
          };
          domStats.targetCounts.set(key, prev);
        }
        prev.count++;
        if (isNoopAttr) prev.noopAttrCount++;
        if (!prev.ancestorId && ancestorId) prev.ancestorId = ancestorId;
        if (!prev.containerId && containerId) prev.containerId = containerId;
        if (attrName) {
          let attrEntry = prev.attrCounts.get(attrName);
          if (!attrEntry) {
            attrEntry = { name: attrName, count: 0, noopCount: 0 };
            prev.attrCounts.set(attrName, attrEntry);
          }
          attrEntry.count++;
          if (isNoopAttr) attrEntry.noopCount++;
        }

        if (isNoopAttr) {
          const groupTarget = containerId || label;
          const groupKey = `${bucket}::${groupTarget}`;
          let group = domStats.noopGroups.get(groupKey);
          if (!group) {
            group = {
              bucket,
              containerId,
              label: groupTarget,
              count: 0,
              batches: 0,
              seconds: new Set(),
              attrCounts: new Map(),
              targets: new Set(),
            };
            domStats.noopGroups.set(groupKey, group);
          }
          group.count++;
          group.seconds.add(secBucket);
          group.targets.add(label);
          if (!batchSeenNoopGroups.has(groupKey)) {
            batchSeenNoopGroups.add(groupKey);
            group.batches++;
          }
          group.attrCounts.set(attrName, (group.attrCounts.get(attrName) || 0) + 1);
        }
      }
    };

    if (typeof win?.MutationObserver === "function" && doc) {
      const chatEl = tryCall(() => doc.getElementById?.("chat"), null);
      if (chatEl) {
        const moChat = new win.MutationObserver((recs) => recordMutationBatch("chat", recs));
        tryCall(() => moChat.observe(chatEl, { childList: true, subtree: true, characterData: true }));
        observers.push(moChat);
      }
      if (doc.body) {
        const moBody = new win.MutationObserver((recs) => {
          const nonChat = recs.filter((r) => !chatEl || !tryCall(() => chatEl.contains(r.target), false));
          if (nonChat.length) recordMutationBatch("hostOverlay", nonChat);
        });
        tryCall(() => moBody.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeOldValue: true }));
        observers.push(moBody);
      }
      if (doc.documentElement) {
        const moRoot = new win.MutationObserver((recs) => {
          const filtered = recs.filter((r) => r.target !== doc.body && (!chatEl || !tryCall(() => chatEl.contains(r.target), false)));
          if (filtered.length) recordMutationBatch("hostOverlay", filtered);
        });
        tryCall(() => moRoot.observe(doc.documentElement, { childList: true }));
        observers.push(moRoot);
      }
      if (doc.head) {
        const moHead = new win.MutationObserver((recs) => recordMutationBatch("hostOverlay", recs, "head:"));
        tryCall(() => moHead.observe(doc.head, { childList: true }));
        observers.push(moHead);
      }
      const shadowEntries = collectHostShadowRoots(doc, chatEl, shouldIgnoreNode);
      for (const entry of shadowEntries) {
        if (entry.scopeLabel !== "chat") continue;
        const prefix = `${describeNodeShort(entry.host)}#shadow `;
        const moShadow = new win.MutationObserver((recs) => recordMutationBatch("chat", recs, prefix));
        tryCall(() => moShadow.observe(entry.sr, { childList: true, subtree: true, attributes: true, attributeOldValue: true, characterData: true }));
        observers.push(moShadow);
      }
      const frames = tryCall(() => Array.from(doc.querySelectorAll?.("#chat iframe") || []), []);
      frames.forEach((f, idx) => {
        const idoc = tryCall(() => f.contentDocument, null);
        const rootTarget = idoc?.documentElement || idoc?.body;
        if (!rootTarget) return;
        const prefix = getFloorLabelForFrame(f, idx) + " ";
        const moFrame = new win.MutationObserver((recs) => recordMutationBatch("iframe", recs, prefix));
        tryCall(() => moFrame.observe(rootTarget, { childList: true, subtree: true, attributes: true, attributeOldValue: true, characterData: true }));
        observers.push(moFrame);
      });
    }

    let perfObs = null;
    if (typeof win?.PerformanceObserver === "function") {
      try {
        perfObs = new win.PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const d = Number(entry?.duration) || 0;
            if (d <= 0) continue;
            longTaskMetrics.count++;
            longTaskMetrics.totalDurationMs += d;
            longTaskMetrics.tbtMs += Math.max(0, d - 50);
            if (d > longTaskMetrics.maxDurationMs) longTaskMetrics.maxDurationMs = d;
          }
        });
        perfObs.observe({ entryTypes: ["longtask"] });
        longTaskMetrics.supported = true;
      } catch {
        longTaskMetrics.supported = false;
        tryCall(() => perfObs?.disconnect?.());
        perfObs = null;
      }
    }

    let rafId = 0;
    let lastRafTs = 0;
    let warmupFramesCleared = warmupMs <= 0;
    const rafStep = (ts) => {
      if (!running || token !== runToken) return;
      const curTs = typeof ts === "number" && ts > 0 ? ts : nowFn();
      if (isInWarmup()) {
        lastRafTs = curTs;
      } else if (!warmupFramesCleared) {
        warmupFramesCleared = true;
        lastRafTs = curTs;
      } else if (lastRafTs > 0) {
        const gap = Math.max(0, curTs - lastRafTs);
        if (frameGaps.length < 4000) frameGaps.push(gap);
      }
      lastRafTs = curTs;
      if (typeof win?.requestAnimationFrame === "function") {
        rafId = win.requestAnimationFrame(rafStep);
      }
    };
    if (typeof win?.requestAnimationFrame === "function") {
      rafId = win.requestAnimationFrame(rafStep);
    }

    const p = new Promise((resolve) => {
      let tickTimer = null;
      let finishTimer = null;
      let settled = false;

      const teardownAndResolve = (cancelled = false) => {
        if (settled) return;
        settled = true;
        running = false;
        if (tickTimer != null) tryCall(() => win.clearInterval(tickTimer));
        if (finishTimer != null) tryCall(() => win.clearTimeout(finishTimer));
        if (rafId && typeof win?.cancelAnimationFrame === "function") tryCall(() => win.cancelAnimationFrame(rafId));
        for (const mo of observers) tryCall(() => mo.disconnect());
        observers.length = 0;
        tryCall(() => perfObs?.disconnect?.());
        activeCleanup = null;
        activePromise = null;

        const endSnap = snapshotNow();
        mergeSnapshot(endSnap);

        let maxDeltaPx = 0;
        const heightChanges = [];
        for (const [frame, startInfo] of initialSnap.frameHeights) {
          const endInfo = endSnap.frameHeights.get(frame);
          if (!endInfo) continue;
          const deltaPx = endInfo.height - startInfo.height;
          if (deltaPx > maxDeltaPx) maxDeltaPx = deltaPx;
          if (Math.abs(deltaPx) >= 8) {
            heightChanges.push({
              label: endInfo.label,
              fromPx: startInfo.height,
              toPx: endInfo.height,
              deltaPx,
            });
          }
        }

        const nowEnd = nowFn();
        const measureBaseTs = warmupMs > 0 && nowEnd >= warmupEndTs ? warmupEndTs : startTs;
        const elapsedMs = Math.max(100, Math.round(nowEnd - measureBaseTs));
        const framesSummary = summarizeAdaptiveFrames(frameGaps, elapsedMs);

        const hotTargets = Array.from(domStats.targetCounts.values())
          .sort((a, b) => b.count - a.count)
          .slice(0, 6)
          .map((t) => {
            const topAttrs = Array.from(t.attrCounts.values())
              .sort((a, b) => b.count - a.count || b.noopCount - a.noopCount)
              .slice(0, 5);
            return {
              bucket: t.bucket,
              label: t.label,
              count: t.count,
              noopAttrCount: t.noopAttrCount,
              ancestorId: t.ancestorId || "",
              containerId: t.containerId || "",
              topAttrs,
              attrNames: topAttrs.map((a) => a.name),
            };
          });

        const periodicNoopContainers = Array.from(domStats.noopGroups.values())
          .filter((g) => (g.seconds.size >= 2 && g.count >= 2) || (g.batches >= 3 && g.count >= 4))
          .sort((a, b) => b.count - a.count)
          .slice(0, 6)
          .map((g) => {
            const topAttrs = Array.from(g.attrCounts.entries())
              .sort((a, b) => b[1] - a[1])
              .slice(0, 5)
              .map(([name, count]) => ({ name, count }));
            return {
              bucket: g.bucket,
              containerId: g.containerId,
              label: g.label,
              count: g.count,
              batches: g.batches,
              activeSeconds: g.seconds.size,
              attrNames: topAttrs.map((a) => a.name),
              topAttrs,
              targets: Array.from(g.targets).slice(0, 4),
            };
          });

        const ctx = tryCall(() => (typeof context === "function" ? context() : null), null);
        const characterContext = summarizeCharacterContext(ctx);

        const report = {
          durationSec,
          durationMs: elapsedMs,
          cancelled,
          startedAt: startWall,
          finishedAt: new Date().toISOString(),
          frames: framesSummary,
          longTasks: { ...longTaskMetrics },
          animations: {
            peakCssInfinite: peaks.cssInfinite,
            peakWaapiInfinite: peaks.waapiInfinite,
            peakFiniteRunning: peaks.finiteRunning,
            samples: Array.from(peaks.animSamples.values()),
          },
          compositor: {
            peakBackdropCount: peaks.backdropCount,
            peakBackdropAreaPx: peaks.backdropAreaPx,
            peakBackdropViewportRatio: peaks.backdropViewportRatio,
            peakFilterBlurCount: peaks.filterBlurCount,
            peakHeavyShadowCount: peaks.heavyShadowCount,
            peakCanvasCount: peaks.canvasCount,
            samples: Array.from(peaks.compSamples.values()),
          },
          domMutations: {
            totalRecords: domStats.totalRecords,
            totalMutatedNodes: domStats.totalMutatedNodes,
            chatRecords: domStats.chatRecords,
            hostOverlayRecords: domStats.hostOverlayRecords,
            frameRecords: domStats.frameRecords,
            noopAttrRecords: domStats.noopAttrRecords,
            hostOverlayNoopAttrRecords: domStats.hostOverlayNoopAttrRecords,
            activeHostSeconds: domStats.activeHostSeconds.size,
            activeCardSeconds: domStats.activeCardSeconds.size,
            hotTargets,
            periodicNoopContainers,
          },
          framesGrowth: {
            maxDeltaPx,
            frameCount: peaks.frameCount,
            changes: heightChanges,
          },
          media: {
            peakPlayingAudio: peaks.playingAudio,
            peakPlayingVideo: peaks.playingVideo,
          },
          characterContext,
        };
        const activeGuardPrefs = tryCall(() => (typeof getGuardPrefs === "function" ? getGuardPrefs() : null), null);
        report.verdict = gradeVerdict(report, activeGuardPrefs);
        lastReport = report;
        emitProgress({
          running: false,
          cancelled,
          elapsedSec: Number((elapsedMs / 1000).toFixed(1)),
          durationSec,
          report,
        });
        resolve(report);
      };

      activeCleanup = teardownAndResolve;

      emitProgress({
        running: true,
        elapsedSec: 0,
        durationSec,
        stats: {
          infiniteAnims: peaks.cssInfinite + peaks.waapiInfinite,
          backdropCount: peaks.backdropCount,
          longTasks: 0,
          domMutations: 0,
        },
      });

      const sampleIntervalMs = 1000;
      tickTimer = win.setInterval(() => {
        if (!running || token !== runToken) return;
        if (!isInWarmup()) {
          const snap = snapshotNow();
          mergeSnapshot(snap);
        }
        const elapsedSec = isInWarmup()
          ? 0
          : Math.min(durationSec, Math.max(1, Math.round((nowFn() - warmupEndTs) / 1000)));
        emitProgress({
          running: true,
          elapsedSec,
          durationSec,
          stats: {
            infiniteAnims: peaks.cssInfinite + peaks.waapiInfinite,
            backdropCount: peaks.backdropCount,
            longTasks: longTaskMetrics.count,
            domMutations: domStats.totalRecords,
          },
        });
      }, sampleIntervalMs);

      finishTimer = win.setTimeout(() => teardownAndResolve(false), durationMs + warmupMs);
    });
    activePromise = p;
    return p;
  }

  function stop() {
    if (!running || !activeCleanup) return false;
    activeCleanup(true);
    return true;
  }

  function setDurationSec(sec) {
    lastDurationSec = normalizeProbeDurationSec(sec);
    return lastDurationSec;
  }

  function onProgress(fn) {
    if (typeof fn !== "function") return () => {};
    progressListeners.add(fn);
    return () => progressListeners.delete(fn);
  }

  function getState() {
    return {
      running,
      durationSec: lastDurationSec,
      lastReport,
    };
  }

  function destroy() {
    if (running && activeCleanup) activeCleanup(true);
    progressListeners.clear();
  }

  return {
    start,
    stop,
    setDurationSec,
    onProgress,
    getState,
    destroy,
  };
}

export function scanCompositorBuckets(winObj, doc, shouldIgnore = defaultShouldIgnoreNode) {
  const innerW = Number(tryCall(() => winObj?.innerWidth, 0)) || 390;
  const innerH = Number(tryCall(() => winObj?.innerHeight, 0)) || 844;
  const viewportArea = Math.max(1, innerW * innerH);
  const chatEl = tryCall(() => doc?.getElementById?.("chat"), null);
  const shadowEntries = collectHostShadowRoots(doc, chatEl, shouldIgnore);

  const cardHost = scanVisualCompositorCost(winObj, doc, "host", viewportArea, shouldIgnore, shadowEntries);
  const theme = scanHostThemeCompositorCost(winObj, doc, viewportArea, shouldIgnore);

  let iframeBackdrop = 0;
  let iframeAreaPx = 0;
  let iframeFilter = 0;
  let iframeShadow = 0;
  let iframeCanvas = 0;
  const cardSamples = [...cardHost.samples];
  const frames = tryCall(() => Array.from(doc?.querySelectorAll?.("#chat iframe") || []), []);
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const idoc = tryCall(() => f.contentDocument, null);
    const iwin = tryCall(() => f.contentWindow, null) || winObj;
    if (!idoc) continue;
    const fc = scanVisualCompositorCost(iwin, idoc, "iframe", viewportArea, shouldIgnore);
    iframeBackdrop += fc.backdropCount;
    iframeAreaPx += fc.backdropAreaPx;
    iframeFilter += fc.filterBlurCount;
    iframeShadow += fc.heavyShadowCount;
    iframeCanvas += fc.canvasCount;
    for (const s of fc.samples) {
      if (cardSamples.length < 10) cardSamples.push({ ...s, where: getFloorLabelForFrame(f, i) });
    }
  }

  const cardBackdrop = cardHost.backdropCount + iframeBackdrop;
  const cardAreaPx = cardHost.backdropAreaPx + iframeAreaPx;
  return {
    viewportArea,
    card: {
      backdropCount: cardBackdrop,
      backdropAreaPx: cardAreaPx,
      backdropViewportRatio: viewportArea > 0 ? Number((cardAreaPx / viewportArea).toFixed(3)) : 0,
      filterBlurCount: cardHost.filterBlurCount + iframeFilter,
      heavyShadowCount: cardHost.heavyShadowCount + iframeShadow,
      canvasCount: cardHost.canvasCount + iframeCanvas,
      samples: cardSamples,
    },
    theme,
  };
}
