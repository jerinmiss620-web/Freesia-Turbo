// Freesia Turbo · modules/chat-media-guard.js
// 可选重卡音画降负：严格限定在 #chat 消息体与同源内嵌 iframe，不改动存档与外层提示音，支持完整还原。

const PREF_AUDIO = "blockCardAudio";
const PREF_ANIM = "freezeCardAnimations";
const PREF_LAYOUT = "stabilizeCardLayout";
const PREF_EFFECTS = "reduceCardEffects";
const HOST_STYLE_ID = "ft-chat-media-guard-style";
const FRAME_STYLE_ATTR = "data-ft-cmg-style";
const AUDIO_BLOCKED_ATTR = "data-ft-audio-blocked";
const LAYOUT_GUARD_ATTR = "data-ft-layout-guarded";
const OVERLAY_GUARD_ATTR = "data-ft-card-overlay";
const EFFECT_BEFORE_ATTR = "data-ft-cmg-blur-before";
const EFFECT_AFTER_ATTR = "data-ft-cmg-blur-after";
const EFFECT_SETTLE_MS = 200;
const EFFECT_BATCH_NODES = 24;
const EFFECT_SCOPE_LIMIT = 180;
const RAF_BURST_INITIAL = 40;
const RAF_BURST_INTERACT = 30;
const RAF_IDLE_RESET_MS = 120;
const RESIZE_STREAK_LIMIT = 6;
const RESIZE_WINDOW_MS = 1500;
const USER_GRACE_MS = 800;

const ST_NATIVE_ROOT_IDS = new Set([
  "sheld",
  "top-bar",
  "top-settings-holder",
  "left-nav-panel",
  "right-nav-panel",
  "background_container",
  "movingDivs",
  "dialogue_popup",
  "shadow_popup",
  "toast-container",
  "world_popup",
  "character_popup",
  "gallery",
  "freesia-turbo-panel",
  "freesia_turbo_drawer",
  "ft-update-modal-backdrop",
  "ft-charpf-modal-backdrop",
  "freesia-turbo-preflight-modal",
]);

const ST_NATIVE_ROOT_ID_RE = /^(?:freesia|ft-|tle-|autoComplete|autocomplete|select2-|tippy-|ui-id-|toast-|extensionsMenu|qr--)/i;
const ST_NATIVE_ROOT_CLASS_RE = /(?:^|\s)(?:autoComplete\w*|autocomplete\w*|select2-(?:container|dropdown)|ui-(?:menu|autocomplete|tooltip|dialog)|tippy-box|popup|dialogue_popup|toast-container|ctx-menu|extensions_menu|tle-chat-fade-edge-overlay)(?:\s|$)/i;

function isNativeOrExcludedHostRoot(el) {
  const id = String(el.id || "");
  if (ST_NATIVE_ROOT_IDS.has(id) || ST_NATIVE_ROOT_ID_RE.test(id)) return true;
  const cls = typeof el.className === "string" ? el.className : "";
  return Boolean(cls && ST_NATIVE_ROOT_CLASS_RE.test(cls));
}

function tryCall(fn, fallback = null) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function isInfiniteAnimation(anim) {
  if (!anim || anim.playState !== "running") return false;
  const iterations = tryCall(() => anim.effect?.getTiming?.()?.iterations, 1);
  return iterations === Infinity;
}

function createSilentAudioNodeStub() {
  const node = {
    connect(target) {
      return target || node;
    },
    disconnect() {},
    start() {},
    stop() {},
    addEventListener() {},
    removeEventListener() {},
    cancelScheduledValues() { return node; },
    setValueAtTime() { return node; },
    linearRampToValueAtTime() { return node; },
    exponentialRampToValueAtTime() { return node; },
  };
  const param = {
    value: 0,
    setValueAtTime() { return param; },
    linearRampToValueAtTime() { return param; },
    exponentialRampToValueAtTime() { return param; },
    cancelScheduledValues() { return param; },
  };
  node.gain = param;
  node.frequency = param;
  node.detune = param;
  node.Q = param;
  node.playbackRate = param;
  node.buffer = null;
  node.loop = false;
  node.fftSize = 2048;
  node.frequencyBinCount = 1024;
  node.getByteFrequencyData = () => {};
  node.getByteTimeDomainData = () => {};
  return node;
}

function createSilentAudioContextClass(onBlocked) {
  return class SilentAudioContextStub {
    constructor() {
      this.state = "suspended";
      this.sampleRate = 44100;
      this.currentTime = 0;
      this.destination = createSilentAudioNodeStub();
      this.listener = createSilentAudioNodeStub();
      onBlocked?.();
    }
    resume() { return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
    createGain() { return createSilentAudioNodeStub(); }
    createOscillator() { return createSilentAudioNodeStub(); }
    createBiquadFilter() { return createSilentAudioNodeStub(); }
    createAnalyser() { return createSilentAudioNodeStub(); }
    createBufferSource() { return createSilentAudioNodeStub(); }
    createMediaElementSource() { return createSilentAudioNodeStub(); }
    createMediaStreamSource() { return createSilentAudioNodeStub(); }
    createDynamicsCompressor() { return createSilentAudioNodeStub(); }
    createPanner() { return createSilentAudioNodeStub(); }
    createStereoPanner() { return createSilentAudioNodeStub(); }
    createDelay() { return createSilentAudioNodeStub(); }
    createConvolver() { return createSilentAudioNodeStub(); }
    createChannelSplitter() { return createSilentAudioNodeStub(); }
    createChannelMerger() { return createSilentAudioNodeStub(); }
    createPeriodicWave() { return {}; }
    createBuffer(channels = 1, length = 1, sampleRate = 44100) {
      return {
        duration: length / (sampleRate || 44100),
        length,
        numberOfChannels: channels,
        sampleRate,
        getChannelData: () => new Float32Array(length),
      };
    }
    decodeAudioData() {
      return Promise.resolve(this.createBuffer(1, 0, this.sampleRate));
    }
    addEventListener() {}
    removeEventListener() {}
  };
}

function createSilentHtmlAudioConstructor(onBlocked, { isBlocked, getOrigCtor, registerStub } = {}) {
  return function SilentHtmlAudioStub(initialSrc) {
    const state = {
      src: initialSrc ? String(initialSrc) : "",
      userMuted: null,
      userVolume: null,
      userPreload: null,
      userAutoplay: false,
      loop: false,
      currentTime: 0,
      listeners: [],
      realAudio: null,
    };
    const blockedNow = () => (typeof isBlocked === "function" ? Boolean(isBlocked()) : true);
    const promote = () => {
      if (state.realAudio || blockedNow()) return state.realAudio;
      const OrigCtor = typeof getOrigCtor === "function" ? getOrigCtor() : null;
      if (typeof OrigCtor !== "function") return null;
      const real = tryCall(() => (state.src ? new OrigCtor(state.src) : new OrigCtor()), null);
      if (!real) return null;
      state.realAudio = real;
      tryCall(() => { real.loop = state.loop; });
      if (state.userVolume !== null) tryCall(() => { real.volume = state.userVolume; });
      if (state.userMuted !== null) tryCall(() => { real.muted = state.userMuted; });
      if (state.userPreload !== null) tryCall(() => { real.preload = state.userPreload; });
      if (state.userAutoplay) tryCall(() => { real.autoplay = true; });
      if (state.currentTime > 0) tryCall(() => { real.currentTime = state.currentTime; });
      for (const entry of state.listeners) {
        tryCall(() => real.addEventListener?.(entry.type, entry.fn, entry.opts));
      }
      return real;
    };
    const suspend = () => {
      const real = state.realAudio;
      if (!real) return;
      tryCall(() => real.pause?.());
      const curSrc = tryCall(() => real.getAttribute?.("src") || real.src || "", "");
      if (curSrc) state.src = curSrc;
      tryCall(() => { real.muted = true; });
      tryCall(() => { real.autoplay = false; });
      tryCall(() => { real.preload = "none"; });
      tryCall(() => real.removeAttribute?.("src"));
      tryCall(() => real.load?.());
    };
    const resume = () => {
      if (blockedNow()) return;
      if (!state.realAudio) {
        promote();
        return;
      }
      const real = state.realAudio;
      tryCall(() => { real.muted = state.userMuted !== null ? state.userMuted : false; });
      tryCall(() => { real.autoplay = Boolean(state.userAutoplay); });
      tryCall(() => { real.preload = state.userPreload !== null ? state.userPreload : ""; });
      if (state.src) {
        tryCall(() => { real.src = state.src; });
        tryCall(() => real.load?.());
      }
    };
    registerStub?.({ promote, suspend, resume });
    onBlocked?.();
    return {
      get src() {
        if (blockedNow()) return "";
        return state.realAudio ? state.realAudio.src : state.src;
      },
      set src(v) {
        state.src = v == null ? "" : String(v);
        if (!blockedNow()) {
          const real = promote();
          if (real) real.src = state.src;
        }
      },
      get currentSrc() {
        if (blockedNow()) return "";
        return state.realAudio ? state.realAudio.currentSrc : "";
      },
      get paused() {
        if (blockedNow()) return true;
        return state.realAudio ? state.realAudio.paused : true;
      },
      get ended() {
        if (blockedNow()) return false;
        return state.realAudio ? state.realAudio.ended : false;
      },
      get muted() {
        if (blockedNow()) return true;
        return state.realAudio ? state.realAudio.muted : (state.userMuted ?? false);
      },
      set muted(v) {
        state.userMuted = Boolean(v);
        if (!blockedNow() && state.realAudio) state.realAudio.muted = state.userMuted;
      },
      get volume() {
        if (blockedNow()) return 0;
        return state.realAudio ? state.realAudio.volume : (state.userVolume ?? 1);
      },
      set volume(v) {
        const n = Number(v);
        if (Number.isFinite(n)) {
          state.userVolume = n;
          if (!blockedNow() && state.realAudio) state.realAudio.volume = n;
        }
      },
      get preload() {
        if (blockedNow()) return "none";
        return state.realAudio ? state.realAudio.preload : (state.userPreload ?? "");
      },
      set preload(v) {
        state.userPreload = v == null ? "" : String(v);
        if (!blockedNow() && state.realAudio) state.realAudio.preload = state.userPreload;
      },
      get autoplay() {
        if (blockedNow()) return false;
        return state.realAudio ? state.realAudio.autoplay : state.userAutoplay;
      },
      set autoplay(v) {
        state.userAutoplay = Boolean(v);
        if (!blockedNow() && state.realAudio) state.realAudio.autoplay = state.userAutoplay;
      },
      get loop() {
        return state.realAudio ? state.realAudio.loop : state.loop;
      },
      set loop(v) {
        state.loop = Boolean(v);
        if (state.realAudio) state.realAudio.loop = state.loop;
      },
      get currentTime() {
        return state.realAudio ? state.realAudio.currentTime : state.currentTime;
      },
      set currentTime(v) {
        state.currentTime = Number(v) || 0;
        if (state.realAudio) state.realAudio.currentTime = state.currentTime;
      },
      get duration() {
        if (blockedNow()) return NaN;
        return state.realAudio ? state.realAudio.duration : NaN;
      },
      get readyState() {
        if (blockedNow()) return 0;
        return state.realAudio ? state.realAudio.readyState : 0;
      },
      get networkState() {
        if (blockedNow()) return 0;
        return state.realAudio ? state.realAudio.networkState : 0;
      },
      play() {
        if (blockedNow()) {
          onBlocked?.();
          return Promise.resolve();
        }
        const real = promote();
        return real ? real.play() : Promise.resolve();
      },
      pause() {
        if (state.realAudio) state.realAudio.pause();
      },
      load() {
        if (blockedNow()) return;
        const real = promote();
        real?.load?.();
      },
      canPlayType(t) {
        if (blockedNow()) return "";
        const real = promote();
        return real ? real.canPlayType(t) : "";
      },
      addEventListener(type, fn, opts) {
        if (typeof fn !== "function") return;
        state.listeners.push({ type, fn, opts });
        state.realAudio?.addEventListener?.(type, fn, opts);
      },
      removeEventListener(type, fn, opts) {
        state.listeners = state.listeners.filter(
          (entry) => !(entry.type === type && entry.fn === fn && entry.opts === opts)
        );
        state.realAudio?.removeEventListener?.(type, fn, opts);
      },
      dispatchEvent(ev) {
        return state.realAudio ? Boolean(state.realAudio.dispatchEvent?.(ev)) : false;
      },
    };
  };
}

/**
 * Create the optional chat media guard controller (blocks card audio loading/playback
 * including host-escaped players & TavernHelper.playAudio, freezes infinite CSS/WAAPI/rAF
 * animations, stabilizes 100vh / runaway iframe height loops, and downgrades heavy GPU
 * backdrop-filter blur effects inside #chat, same-origin iframes, and escaped overlays).
 */
export function createChatMediaGuard({ win = window, context, settingsStore, onStateChange } = {}) {
  const doc = win.document;
  const prefs = {
    blockCardAudio: false,
    freezeCardAnimations: false,
    stabilizeCardLayout: false,
    reduceCardEffects: false,
  };

  let disposed = false;
  let chatEl = null;
  let chatObserver = null;
  let bodyObserver = null;
  let rootObserver = null;
  let docAnimListenerBound = false;
  let eventBus = null;
  let offChatChanged = null;
  let animScanScheduled = false;
  let origWinAudioPlayDesc = null;
  let patchedWinProto = null;
  let savedThAudio = null;
  let origHostAnimateDesc = null;
  let patchedHostAnimateProto = null;
  let origHostAttachShadowDesc = null;
  let patchedHostAttachShadowProto = null;
  let rescanTimer = null;
  let syncChatScheduled = false;
  const hostEffectsSavedStyles = [];
  let patchedHostEffectOwners = new WeakSet();
  let applyingHostEffects = false;
  // Real hosts: never perform GPU degradation from the native chat insertion
  // callback or a MutationObserver microtask. Headless/minimal hosts without
  // a frame scheduler retain the synchronous fallback.
  const deferredEffects = typeof win.requestAnimationFrame === "function" && typeof win.setTimeout === "function" && typeof win.clearTimeout === "function";
  const effectJobs = new Map();
  const hostScanKey = {};
  const overlayScanKey = {};
  let effectTimer = null;
  let observedEffects = null;
  let observedBodies = new Set();
  const visibleEffectBodies = new Set();
  let hostEffectSeen = new WeakSet();
  let hostStyleWrites = new WeakMap();
  let hostOwnerScopes = new WeakMap();
  const hostEffectTouched = new Set();
  const hostPseudoMarkers = new Map();

  const listeners = new Set();
  const savedAudioState = new WeakMap();
  const savedSourceState = new WeakMap();
  const savedSourceHooks = new WeakMap();
  const savedAudioHooks = new WeakMap();
  const blockedAudioSet = new Set();
  const lazyAudioStubs = new Set();
  const guardedAudioInstances = new WeakSet();
  const audioAbortedOnce = new WeakSet();
  const audioMutationWindow = new WeakMap();
  const countedAudioSources = new WeakSet();
  const pausedAnimations = new Set();
  const hostOverlayRoots = new Set();
  const shadowEffectStyles = new Map();
  const overlayShadowStates = new Map();
  const chatShadowStates = new Map();
  const frameStates = new Map();

  let blockedJsAudioCount = 0;

  function emitChange() {
    for (const fn of listeners) {
      try { fn(); } catch {}
    }
    try { onStateChange?.(); } catch {}
  }

  function ctx() {
    return tryCall(() => (typeof context === "function" ? context() : null), null);
  }

  function anyEnabled() {
    return Boolean(
      prefs.blockCardAudio ||
      prefs.freezeCardAnimations ||
      prefs.stabilizeCardLayout ||
      prefs.reduceCardEffects
    );
  }

  function countActiveAudios() {
    let domCount = 0;
    for (const el of blockedAudioSet) {
      if (el?.isConnected !== false) {
        domCount++;
      } else if (guardedAudioInstances.has(el)) {
        // Detached JS <audio> instances must remain tracked so unchecking restores them cleanly.
        if (savedAudioState.get(el)?.hadSrcAttr) domCount++;
      } else {
        blockedAudioSet.delete(el);
      }
    }
    return domCount + blockedJsAudioCount;
  }

  function countFrozenAnimations() {
    let active = 0;
    for (const anim of pausedAnimations) {
      const target = anim?.effect?.target;
      if (anim.playState === "paused" && (!target || target.isConnected !== false)) {
        active++;
      } else if (anim.playState === "finished" || target?.isConnected === false) {
        pausedAnimations.delete(anim);
      }
    }
    for (const [frame, st] of frameStates) {
      if (frame?.isConnected !== false) {
        if (st?.heldRafCount > 0) active += st.heldRafCount;
        if (st?.heldTimerCount > 0) active += st.heldTimerCount;
      }
    }
    return active;
  }

  function countStabilizedLayouts() {
    let n = 0;
    for (const [frame, st] of frameStates) {
      if (frame?.isConnected !== false && (st?.layoutFixCount > 0 || st?.layoutBreakerTripped)) {
        n++;
      }
    }
    return n;
  }

  function countReducedEffects() {
    let n = 0;
    for (const [frame, st] of frameStates) {
      if (frame?.isConnected !== false && st?.effectsPatched) n++;
    }
    for (const el of hostOverlayRoots) {
      if (el?.isConnected !== false) n++;
      else hostOverlayRoots.delete(el);
    }
    for (const [sr, st] of chatShadowStates) {
      if (st?.host?.isConnected !== false) {
        if (st?.effectsPatched) n++;
      } else {
        cleanupChatShadowState(sr);
      }
    }
    for (const el of hostEffectTouched) if (el?.isConnected !== false) n++;
    return n;
  }

  function countGuardedFrames() {
    let n = 0;
    for (const [frame, st] of frameStates) {
      if (frame?.isConnected !== false && st?.doc) n++;
    }
    return n;
  }

  function ensureHostStyle() {
    if (!doc?.head) return;
    let style = doc.getElementById(HOST_STYLE_ID);
    const rules = [];
    if (prefs.blockCardAudio) {
      rules.push(`#chat audio[${AUDIO_BLOCKED_ATTR}]{opacity:.45 !important;pointer-events:none !important;}`);
    }
    if (prefs.reduceCardEffects) {
      rules.push(
        // Only individually verified card pseudos are matched. No descendant
        // wildcard, :not() set, or broad host selector during native insertion.
        `[${EFFECT_BEFORE_ATTR}]::before,[${EFFECT_AFTER_ATTR}]::after{backdrop-filter:none !important;-webkit-backdrop-filter:none !important;}`
      );
    }
    if (rules.length === 0) {
      style?.remove();
      return;
    }
    if (!style) {
      style = doc.createElement("style");
      style.id = HOST_STYLE_ID;
      doc.head.appendChild(style);
    }
    const css = rules.join("\n");
    if (style.textContent !== css) style.textContent = css;
  }

  function splitTopLevelCss(str, delimiter) {
    const out = [];
    const s = String(str || "");
    let depth = 0;
    let quote = "";
    let start = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quote) {
        if (ch === "\\" && i + 1 < s.length) {
          i++;
          continue;
        }
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === "\"" || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === "(") {
        depth++;
        continue;
      }
      if (ch === ")") {
        if (depth > 0) depth--;
        continue;
      }
      if (depth === 0) {
        const isSplit = delimiter === "," ? ch === "," : /\s/.test(ch);
        if (isSplit) {
          const part = s.slice(start, i).trim();
          if (part) out.push(part);
          start = i + 1;
        }
      }
    }
    const tail = s.slice(start).trim();
    if (tail) out.push(tail);
    return out;
  }

  function extractShadowLengthsPx(layer) {
    const stripped = String(layer || "").replace(/\([^)]*\)/g, " ");
    const lengths = [];
    const re = /(?:^|\s)(-?\d+(?:\.\d+)?)(px|rem|em|pt|vh|vw|vmin|vmax)?(?=\s|$)/gi;
    let m;
    while ((m = re.exec(stripped)) !== null) {
      const num = Number(m[1]);
      if (!Number.isFinite(num)) continue;
      const unit = String(m[2] || "px").toLowerCase();
      if (num !== 0 && !m[2]) continue;
      const px = unit === "rem" || unit === "em" ? num * 16 : unit === "pt" ? num * 1.33 : num;
      lengths.push(px);
    }
    return lengths;
  }

  function downgradeBoxShadowValue(value) {
    const raw = String(value || "").trim();
    if (!raw || /^none$/i.test(raw)) return null;
    const layers = splitTopLevelCss(raw, ",");
    if (layers.length === 0) return null;

    let anyHeavy = raw.length > 60;
    const kept = [];
    for (const layer of layers) {
      const nums = extractShadowLengthsPx(layer);
      const ox = Math.abs(nums[0] || 0);
      const oy = Math.abs(nums[1] || 0);
      const blur = Math.abs(nums[2] || 0);
      const spread = Math.abs(nums[3] || 0);
      const layerHeavy = blur >= 8 || spread >= 6 || (blur > 0 && (ox >= 8 || oy >= 8));
      if (layerHeavy) {
        anyHeavy = true;
      } else if (blur <= 4 && spread <= 2 && ox <= 2 && oy <= 2) {
        kept.push(layer);
      }
    }
    if (!anyHeavy) return null;
    if (kept.length > 0) {
      const candidate = kept.join(", ");
      return candidate.length <= 60 ? candidate : kept[0];
    }
    return "none";
  }

  function downgradeFilterValue(value) {
    const raw = String(value || "").trim();
    if (!raw || /^none$/i.test(raw) || !/(?:blur|drop-shadow)\(/i.test(raw)) return null;
    const tokens = splitTopLevelCss(raw, "space");
    if (tokens.length === 0) return null;
    let changed = false;
    const kept = [];
    for (const tok of tokens) {
      if (/^drop-shadow\(/i.test(tok)) {
        changed = true;
        continue;
      }
      if (/^blur\(/i.test(tok)) {
        if (/^blur\(\s*0(?:[a-z%]+)?\s*\)$/i.test(tok)) {
          kept.push(tok);
        } else {
          changed = true;
        }
        continue;
      }
      kept.push(tok);
    }
    if (!changed) return null;
    return kept.length > 0 ? kept.join(" ") : "none";
  }

  function patchEffectStyleDecl(style, savedList, patchedSet, ownerKey) {
    if (!style || (patchedSet && patchedSet.has(ownerKey))) return 0;
    let changed = 0;

    for (const [prop, cssProp] of [
      ["backdropFilter", "backdrop-filter"],
      ["webkitBackdropFilter", "-webkit-backdrop-filter"],
    ]) {
      const { value, priority } = readStyleDecl(style, prop, cssProp);
      if (value && !/^none$/i.test(value.trim())) {
        savedList.push({ style, prop, cssProp, value, priority, owner: ownerKey, applied: "none" });
        writeStyleDecl(style, prop, cssProp, "none", "important");
        changed++;
      }
    }

    const bs = readStyleDecl(style, "boxShadow", "box-shadow");
    const nextBs = downgradeBoxShadowValue(bs.value);
    if (nextBs !== null && nextBs !== bs.value) {
      savedList.push({ style, prop: "boxShadow", cssProp: "box-shadow", value: bs.value, priority: bs.priority, owner: ownerKey, applied: nextBs });
      writeStyleDecl(style, "boxShadow", "box-shadow", nextBs, "important");
      changed++;
    }

    const flt = readStyleDecl(style, "filter", "filter");
    const nextFlt = downgradeFilterValue(flt.value);
    if (nextFlt !== null && nextFlt !== flt.value) {
      savedList.push({ style, prop: "filter", cssProp: "filter", value: flt.value, priority: flt.priority, owner: ownerKey, applied: nextFlt });
      writeStyleDecl(style, "filter", "filter", nextFlt, "important");
      changed++;
    }

    if (changed > 0 && patchedSet) patchedSet.add(ownerKey);
    return changed;
  }

  function restoreSavedStyleList(savedList) {
    if (!Array.isArray(savedList) || savedList.length === 0) return;
    const items = savedList.splice(0);
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      tryCall(() => {
        const live = readStyleDecl(item.style, item.prop, item.cssProp);
        if (item.applied !== undefined && (live.value !== item.applied || live.priority !== "important")) return;
        writeStyleDecl(item.style, item.prop, item.cssProp, item.value, item.priority);
      });
    }
  }

  function walkEffectCssRules(rules, savedList, patchedSet) {
    if (!rules) return;
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (!rule) continue;
      if (rule.style) {
        patchEffectStyleDecl(rule.style, savedList, patchedSet, rule);
      }
      const nested = tryCall(() => rule.cssRules, null);
      if (nested && nested.length) walkEffectCssRules(nested, savedList, patchedSet);
    }
  }

  function isThemeMessageShell(el) {
    const classes = String(el?.className || "").split(/\s+/);
    return ["mes", "mes_block", "mes_text", "mesAvatarWrapper"].some(name => classes.includes(name));
  }

  function patchComputedEffects(rootContainer, viewWin, savedList, patchedSet, maxNodes = 320, suppliedTargets = null) {
    if (!viewWin || typeof viewWin.getComputedStyle !== "function" || !rootContainer || !savedList) return;
    const targets = suppliedTargets || [
      ...(rootContainer.nodeType === 1 ? [rootContainer] : rootContainer.body ? [rootContainer.body] : []),
      ...collectSubtreeElements(rootContainer.body || rootContainer.documentElement || rootContainer, maxNodes),
    ];
    const writes = [];
    const pseudoWrites = [];
    const hostLight = savedList === hostEffectsSavedStyles;
    // Read all computed values first. Interleaving reads with writes used to
    // invalidate the entire layout again for each subsequent element.
    for (const el of targets) {
      if (!el || el.nodeType !== 1 || !el.style || (patchedSet && patchedSet.has(el))) continue;
      if (viewWin === win && isThemeMessageShell(el)) continue;
      if (el.hasAttribute?.(FRAME_STYLE_ATTR) || el.id === HOST_STYLE_ID || /^(?:STYLE|SCRIPT|LINK|TEMPLATE)$/.test(el.nodeName)) continue;
      const cs = tryCall(() => viewWin.getComputedStyle(el), null);
      if (!cs) continue;
      function plan(prop, cssProp, next) {
        if (next === null) return;
        const orig = readStyleDecl(el.style, prop, cssProp);
        if (orig.value === next && orig.priority === "important") return;
        writes.push({ el, style: el.style, prop, cssProp, value: orig.value, priority: orig.priority, applied: next });
      }
      const bfVal = String(cs.backdropFilter || cs.webkitBackdropFilter || "none").trim();
      if (bfVal && !/^none$/i.test(bfVal) && !/^blur\(0(?:px)?\)$/i.test(bfVal)) {
        plan("backdropFilter", "backdrop-filter", "none");
        plan("webkitBackdropFilter", "-webkit-backdrop-filter", "none");
      }
      plan("boxShadow", "box-shadow", downgradeBoxShadowValue(cs.boxShadow));
      plan("filter", "filter", downgradeFilterValue(cs.filter));
      if (hostLight) {
        for (const [pseudo, attr] of [["::before", EFFECT_BEFORE_ATTR], ["::after", EFFECT_AFTER_ATTR]]) {
          if (el.hasAttribute?.(attr)) continue;
          const css = tryCall(() => viewWin.getComputedStyle(el, pseudo), null);
          const content = String(css?.content || "").trim();
          const blur = String(css?.backdropFilter || css?.webkitBackdropFilter || "none").trim();
          if (content && content !== "none" && content !== "normal" && blur !== "none" && !/^blur\(0(?:px)?\)$/i.test(blur)) pseudoWrites.push({el, attr});
        }
      }
    }
    for (const w of writes) {
      savedList.push({ ...w, owner: w.el });
      writeStyleDecl(w.style, w.prop, w.cssProp, w.applied, "important");
      patchedSet?.add(w.el);
      if (hostLight) hostEffectTouched.add(w.el);
    }
    for (const {el, attr} of pseudoWrites) {
      let attrs = hostPseudoMarkers.get(el);
      if (!attrs) hostPseudoMarkers.set(el, attrs = new Set());
      attrs.add(attr);
      el.setAttribute?.(attr, "1");
      hostEffectTouched.add(el);
    }
    if (hostLight) for (const el of targets) {
      if (hostEffectTouched.has(el)) hostStyleWrites.set(el, el.style?.cssText ?? el.getAttribute?.("style"));
    }
  }

  function armEffectWork(delay = 16, postpone = false) {
    if (!deferredEffects || disposed || !prefs.reduceCardEffects || !effectJobs.size) return;
    if (effectTimer !== null) {
      if (!postpone) return;
      win.clearTimeout(effectTimer);
    }
    effectTimer = win.setTimeout(() => {
      effectTimer = null;
      if (disposed || !prefs.reduceCardEffects) return;
      const first = effectJobs.entries().next().value;
      if (first) {
        effectJobs.delete(first[0]);
        tryCall(first[1]);
      }
      armEffectWork();
    }, delay);
  }

  function queueEffectJob(key, job, settle = false) {
    if (disposed || !prefs.reduceCardEffects) return;
    if (!deferredEffects) { job(); return; }
    effectJobs.set(key, job);
    armEffectWork(settle ? EFFECT_SETTLE_MS : 16, settle);
  }

  function resetHostEffectWork() {
    if (effectTimer !== null) win.clearTimeout?.(effectTimer);
    effectTimer = null;
    effectJobs.clear();
    observedEffects?.disconnect?.();
    observedEffects = null;
    observedBodies.clear();
    visibleEffectBodies.clear();
    hostEffectSeen = new WeakSet();
    hostStyleWrites = new WeakMap();
    hostOwnerScopes = new WeakMap();
    for (const [el, attrs] of hostPseudoMarkers) for (const attr of attrs) el.removeAttribute?.(attr);
    hostPseudoMarkers.clear();
    hostEffectTouched.clear();
  }

  function pruneHostEffects() {
    // Virtualized/detached nodes must not remain retained by a saved-style
    // array. Restore before discarding, so a recycled floor starts clean.
    const detached = [];
    const retained = [];
    const valid = el => isLightCardTarget(el, hostOwnerScopes.get(el) || null);
    for (const item of hostEffectsSavedStyles) {
      if (!valid(item.owner)) {
        detached.push(item);
        hostEffectSeen.delete(item.owner);
        patchedHostEffectOwners.delete(item.owner);
      } else retained.push(item);
    }
    if (detached.length) {
      hostEffectsSavedStyles.length = 0;
      for (const item of retained) hostEffectsSavedStyles.push(item);
      restoreSavedStyleList(detached);
    }
    for (const el of hostEffectTouched) {
      if (!valid(el)) {
        for (const attr of hostPseudoMarkers.get(el) || []) el.removeAttribute?.(attr);
        hostPseudoMarkers.delete(el);
        hostEffectTouched.delete(el);
        hostEffectSeen.delete(el);
      }
    }
    for (const [frame] of frameStates) if (frame.isConnected === false || !isInsideMesTextOrShadow(frame)) {
      // When other features are enabled their native frame lifecycle owns cleanup.
      if (!prefs.blockCardAudio && !prefs.freezeCardAnimations && !prefs.stabilizeCardLayout) cleanupFrameState(frame);
    }
    for (const [sr, st] of chatShadowStates) if (st.host?.isConnected === false) cleanupChatShadowState(sr);
  }

  function isConfirmedCardOverlay(el) {
    // Position:fixed, a ShadowRoot or an html/body child alone is not proof
    // of card ownership. Only previously supported, identifiable card roots.
    const id = String(el?.id || "");
    return !ST_NATIVE_ROOT_IDS.has(id) && /^(?:kz-|ns-|nyb-|ins-|tanuki-phone-)/i.test(id);
  }

  function isLightCardTarget(el, overlay = null) {
    return Boolean(el && el.isConnected !== false && !isThemeMessageShell(el) &&
      (overlay ? isConfirmedCardOverlay(overlay) && overlay.contains?.(el) : isInsideMesTextOrShadow(el)));
  }

  function queueHostEffectScope(root, overlay = null) {
    if (!root || !prefs.reduceCardEffects) return;
    let targets = null;
    let cursor = 0;
    const run = () => {
      if (root.isConnected === false || !(overlay ? isConfirmedCardOverlay(overlay) && overlay.contains?.(root) : isInsideMesTextOrShadow(root))) return;
      if (!targets) targets = [root, ...collectSubtreeElements(root, EFFECT_SCOPE_LIMIT)];
      const batch = [];
      const end = deferredEffects ? Math.min(cursor + EFFECT_BATCH_NODES, targets.length) : targets.length;
      for (; cursor < end; cursor++) {
        const el = targets[cursor];
        if (el?.isConnected === false || hostEffectSeen.has(el)) continue;
        hostEffectSeen.add(el);
        if (el?.nodeName === "IFRAME" && !overlay && isInsideMesTextOrShadow(el)) trackIframe(el);
        if (el?.shadowRoot && !overlay && isInsideMesTextOrShadow(el)) trackChatShadowRoot(el.shadowRoot, el);
        if (isLightCardTarget(el, overlay)) { hostOwnerScopes.set(el, overlay); batch.push(el); }
      }
      if (batch.length) {
        if (typeof win.getComputedStyle === "function") patchComputedEffects(root, win, hostEffectsSavedStyles, patchedHostEffectOwners, batch.length, batch);
        else for (const el of batch) {
          if (patchEffectStyleDecl(el.style, hostEffectsSavedStyles, patchedHostEffectOwners, el)) hostEffectTouched.add(el);
        }
      }
      if (cursor < targets.length) queueEffectJob(root, run);
    };
    // Initial discovery does not read or write any computed style.
    queueEffectJob(root, run);
  }

  function queueHostEffectScan(settle = true) {
    if (!prefs.reduceCardEffects || !chatEl) return;
    queueEffectJob(hostScanKey, () => {
      if (!chatEl) return;
      pruneHostEffects();
      const bodies = Array.from(tryCall(() => chatEl.querySelectorAll?.(".mes_text") || [], []));
      if (deferredEffects && bodies.length > 24 && typeof win.IntersectionObserver === "function") {
        if (!observedEffects) observedEffects = new win.IntersectionObserver(entries => {
          for (const e of entries) {
            if (e.isIntersecting && observedBodies.has(e.target)) {
              visibleEffectBodies.add(e.target);
              queueHostEffectScope(e.target);
            } else {
              visibleEffectBodies.delete(e.target);
              effectJobs.delete(e.target);
            }
          }
        }, { root: chatEl, rootMargin: "160px 0px" });
        const next = new Set(bodies);
        for (const b of observedBodies) if (!next.has(b)) {
          observedEffects.unobserve(b);
          visibleEffectBodies.delete(b);
        }
        for (const b of next) if (!observedBodies.has(b)) observedEffects.observe(b);
        observedBodies = next;
        // A visible body may have gained new content without crossing an IO boundary.
        for (const b of visibleEffectBodies) if (next.has(b)) queueHostEffectScope(b);
      } else {
        observedEffects?.disconnect?.();
        observedEffects = null;
        observedBodies.clear();
        visibleEffectBodies.clear();
        for (const body of bodies.slice(-24)) queueHostEffectScope(body);
      }
    }, settle);
  }

  function patchScopedEffects(rootContainer, savedList, patchedSet, extraSheets = null, viewWin = null, maxComputed = 320) {
    if (!prefs.reduceCardEffects || !rootContainer || !savedList) return;
    const sheets = [];
    if (extraSheets) {
      for (const s of tryCall(() => Array.from(extraSheets), [])) sheets.push(s);
    }
    const styleTags = tryCall(() => Array.from(rootContainer.querySelectorAll?.("style") || []), []);
    for (const tag of styleTags) {
      if (tag?.hasAttribute?.(FRAME_STYLE_ATTR) || tag?.id === HOST_STYLE_ID) continue;
      if (tag?.sheet && !sheets.includes(tag.sheet)) sheets.push(tag.sheet);
    }
    for (const sheet of sheets) {
      // A style element in light DOM can target the entire host, not just its card.
      // Keep its rules intact and downgrade only actual card descendants.
      if (viewWin === win && rootContainer.nodeType === 1) continue;
      const ownerNode = tryCall(() => sheet?.ownerNode, null);
      if (ownerNode?.hasAttribute?.(FRAME_STYLE_ATTR) || ownerNode?.id === HOST_STYLE_ID) continue;
      const rules = tryCall(() => sheet?.cssRules, null);
      if (rules) walkEffectCssRules(rules, savedList, patchedSet);
    }

    const inlineNodes = [];
    if (rootContainer.nodeType === 1 && rootContainer.style) inlineNodes.push(rootContainer);
    if (rootContainer.documentElement?.style) inlineNodes.push(rootContainer.documentElement);
    if (rootContainer.body?.style) inlineNodes.push(rootContainer.body);
    const styledEls = tryCall(() => Array.from(rootContainer.querySelectorAll?.("[style]") || []), []);
    for (const el of styledEls) {
      if (el?.style) inlineNodes.push(el);
    }
    for (const el of inlineNodes) {
      if (viewWin === win && isThemeMessageShell(el)) continue;
      patchEffectStyleDecl(el.style, savedList, patchedSet, el);
    }
    if (viewWin) {
      patchComputedEffects(rootContainer, viewWin, savedList, patchedSet, maxComputed);
    }
  }

  function saveSourceOriginal(sourceEl) {
    if (!sourceEl || savedSourceState.has(sourceEl)) return;
    savedSourceState.set(sourceEl, {
      hadSrcAttr: Boolean(sourceEl.hasAttribute?.("src")),
      srcAttr: sourceEl.getAttribute?.("src") ?? null,
      hadSrcsetAttr: Boolean(sourceEl.hasAttribute?.("srcset")),
      srcsetAttr: sourceEl.getAttribute?.("srcset") ?? null,
    });
  }

  function isAudioMutationCoolingDown(audioEl) {
    if (!audioEl) return false;
    const now = Date.now();
    const rec = audioMutationWindow.get(audioEl);
    if (!rec || now - rec.start > 500) {
      audioMutationWindow.set(audioEl, { start: now, count: 1 });
      return false;
    }
    rec.count++;
    return rec.count > 10;
  }

  function guardSourceElement(sourceEl) {
    if (!sourceEl || savedSourceHooks.has(sourceEl)) return;
    const origSetAttr = sourceEl.setAttribute;
    const origRemoveAttr = sourceEl.removeAttribute;
    savedSourceHooks.set(sourceEl, {
      origSrcDesc: Object.getOwnPropertyDescriptor(sourceEl, "src") || null,
      hasOwnSetAttr: Object.prototype.hasOwnProperty.call(sourceEl, "setAttribute"),
      origSetAttr,
      hasOwnRemoveAttr: Object.prototype.hasOwnProperty.call(sourceEl, "removeAttribute"),
      origRemoveAttr,
    });
    try {
      Object.defineProperty(sourceEl, "src", {
        configurable: true,
        get() { return ""; },
        set(val) {
          const prev = savedSourceState.get(sourceEl) || {};
          if (val != null && String(val)) {
            savedSourceState.set(sourceEl, { ...prev, hadSrcAttr: true, srcAttr: String(val) });
          }
        },
      });
    } catch {}
    if (typeof origSetAttr === "function") {
      try {
        sourceEl.setAttribute = function guardedSourceSetAttr(name, value) {
          const key = String(name || "").toLowerCase();
          if (prefs.blockCardAudio && (key === "src" || key === "srcset")) {
            const prev = savedSourceState.get(sourceEl) || {};
            if (value != null && String(value)) {
              if (key === "src") savedSourceState.set(sourceEl, { ...prev, hadSrcAttr: true, srcAttr: String(value) });
              else savedSourceState.set(sourceEl, { ...prev, hadSrcsetAttr: true, srcsetAttr: String(value) });
            }
            return;
          }
          return origSetAttr.call(this, name, value);
        };
      } catch {}
    }
    if (typeof origRemoveAttr === "function") {
      try {
        sourceEl.removeAttribute = function guardedSourceRemoveAttr(name) {
          const key = String(name || "").toLowerCase();
          if (prefs.blockCardAudio && (key === "src" || key === "srcset")) return;
          return origRemoveAttr.call(this, name);
        };
      } catch {}
    }
  }

  function restoreSourceOriginal(sourceEl) {
    const hook = savedSourceHooks.get(sourceEl);
    if (hook) {
      savedSourceHooks.delete(sourceEl);
      if (hook.origSrcDesc) {
        try { Object.defineProperty(sourceEl, "src", hook.origSrcDesc); } catch {}
      } else {
        try { delete sourceEl.src; } catch {}
      }
      if (hook.hasOwnSetAttr) {
        try { sourceEl.setAttribute = hook.origSetAttr; } catch {}
      } else {
        try { delete sourceEl.setAttribute; } catch {}
      }
      if (hook.hasOwnRemoveAttr) {
        try { sourceEl.removeAttribute = hook.origRemoveAttr; } catch {}
      } else {
        try { delete sourceEl.removeAttribute; } catch {}
      }
    }
    const saved = savedSourceState.get(sourceEl);
    if (!saved) return;
    savedSourceState.delete(sourceEl);
    if (saved.hadSrcAttr && saved.srcAttr != null) {
      sourceEl.setAttribute?.("src", saved.srcAttr);
    }
    if (saved.hadSrcsetAttr && saved.srcsetAttr != null) {
      sourceEl.setAttribute?.("srcset", saved.srcsetAttr);
    }
  }

  function saveAudioOriginal(audioEl) {
    if (!audioEl || savedAudioState.has(audioEl)) return;
    const hadAttr = Boolean(audioEl.hasAttribute?.("src"));
    const attrSrc = audioEl.getAttribute?.("src") ?? null;
    const propSrc = hadAttr ? "" : String(tryCall(() => audioEl.src, "") || tryCall(() => audioEl.currentSrc, "") || "").trim();
    savedAudioState.set(audioEl, {
      hadSrcAttr: hadAttr || Boolean(propSrc),
      srcAttr: hadAttr ? attrSrc : (propSrc || null),
      hadAutoplayAttr: Boolean(audioEl.hasAttribute?.("autoplay")),
      autoplay: Boolean(audioEl.autoplay),
      hadPreloadAttr: Boolean(audioEl.hasAttribute?.("preload")),
      preloadAttr: audioEl.getAttribute?.("preload") ?? null,
      muted: Boolean(audioEl.muted),
    });
  }

  function neutralizeAudioElement(audioEl, guardInstance = true) {
    if (!audioEl || audioEl.nodeName !== "AUDIO") return false;
    if (isAudioMutationCoolingDown(audioEl)) return false;

    const alreadyGuarded = guardedAudioInstances.has(audioEl);
    saveAudioOriginal(audioEl);

    const sources = tryCall(() => Array.from(audioEl.querySelectorAll?.("source") || []), []);
    let hadMedia = Boolean(audioEl.getAttribute?.("src") || audioEl.currentSrc);
    let dirty = Boolean(
      audioEl.hasAttribute?.("src") ||
      audioEl.hasAttribute?.("autoplay") ||
      audioEl.getAttribute?.("preload") !== "none" ||
      audioEl.getAttribute?.(AUDIO_BLOCKED_ATTR) !== "1"
    );

    for (const srcEl of sources) {
      saveSourceOriginal(srcEl);
      if (srcEl.hasAttribute?.("src")) {
        hadMedia = true;
        dirty = true;
        srcEl.removeAttribute("src");
      }
      if (srcEl.hasAttribute?.("srcset")) {
        hadMedia = true;
        dirty = true;
        srcEl.removeAttribute("srcset");
      }
      if (guardInstance) guardSourceElement(srcEl);
    }

    if (!dirty && alreadyGuarded) {
      return false;
    }

    const hookBefore = savedAudioHooks.get(audioEl);
    const origPause = hookBefore?.origPause || audioEl.pause;
    const origLoad = hookBefore?.origLoad || audioEl.load;
    const origSetAttr = hookBefore?.origSetAttr || audioEl.setAttribute;
    const origRemoveAttr = hookBefore?.origRemoveAttr || audioEl.removeAttribute;

    audioEl.autoplay = false;
    if (audioEl.hasAttribute?.("autoplay")) {
      tryCall(() => origRemoveAttr?.call(audioEl, "autoplay"));
    }
    audioEl.muted = true;
    audioEl.preload = "none";
    if (audioEl.getAttribute?.("preload") !== "none") {
      tryCall(() => origSetAttr?.call(audioEl, "preload", "none"));
    }
    if (audioEl.hasAttribute?.("src")) {
      hadMedia = true;
      tryCall(() => origRemoveAttr?.call(audioEl, "src"));
    }
    if (audioEl.getAttribute?.(AUDIO_BLOCKED_ATTR) !== "1") {
      tryCall(() => origSetAttr?.call(audioEl, AUDIO_BLOCKED_ATTR, "1"));
    }
    tryCall(() => origPause?.call(audioEl));
    blockedAudioSet.add(audioEl);

    if (guardInstance && !alreadyGuarded) {
      guardDetachedAudioInstance(audioEl, origSetAttr);
    }

    // Abort in-flight load at most once AFTER instance hooks are active so synchronous/async error handlers cannot re-assign src.
    if (hadMedia && !audioAbortedOnce.has(audioEl)) {
      audioAbortedOnce.add(audioEl);
      tryCall(() => origLoad?.call(audioEl));
    }
    return true;
  }

  function restoreAudioElement(audioEl) {
    if (!audioEl) return;
    const sources = tryCall(() => Array.from(audioEl.querySelectorAll?.("source") || []), []);
    for (const srcEl of sources) {
      restoreSourceOriginal(srcEl);
    }
    audioAbortedOnce.delete(audioEl);
    audioMutationWindow.delete(audioEl);
    if (guardedAudioInstances.has(audioEl)) {
      guardedAudioInstances.delete(audioEl);
      const hook = savedAudioHooks.get(audioEl);
      savedAudioHooks.delete(audioEl);
      if (hook) {
        if (hook.origSrcDesc) {
          try { Object.defineProperty(audioEl, "src", hook.origSrcDesc); } catch {}
        } else {
          try { delete audioEl.src; } catch {}
        }
        if (hook.hasOwnSetAttr) {
          try { audioEl.setAttribute = hook.origSetAttr; } catch {}
        } else {
          try { delete audioEl.setAttribute; } catch {}
        }
        if (hook.hasOwnRemoveAttr) {
          try { audioEl.removeAttribute = hook.origRemoveAttr; } catch {}
        } else {
          try { delete audioEl.removeAttribute; } catch {}
        }
        if (hook.hasOwnPlay) {
          try { audioEl.play = hook.origPlay; } catch {}
        } else {
          try { delete audioEl.play; } catch {}
        }
        if (hook.hasOwnLoad) {
          try { audioEl.load = hook.origLoad; } catch {}
        } else {
          try { delete audioEl.load; } catch {}
        }
      } else {
        try { delete audioEl.src; } catch {}
        try { delete audioEl.setAttribute; } catch {}
        try { delete audioEl.removeAttribute; } catch {}
        try { delete audioEl.play; } catch {}
        try { delete audioEl.load; } catch {}
      }
    }
    const saved = savedAudioState.get(audioEl);
    audioEl.removeAttribute?.(AUDIO_BLOCKED_ATTR);
    blockedAudioSet.delete(audioEl);
    if (!saved) return;
    savedAudioState.delete(audioEl);

    audioEl.muted = saved.muted;
    audioEl.autoplay = saved.autoplay;
    if (saved.hadAutoplayAttr) audioEl.setAttribute?.("autoplay", "");
    else audioEl.removeAttribute?.("autoplay");

    if (saved.hadPreloadAttr && saved.preloadAttr != null) {
      audioEl.preload = saved.preloadAttr;
      audioEl.setAttribute?.("preload", saved.preloadAttr);
    } else {
      audioEl.preload = "";
      audioEl.removeAttribute?.("preload");
    }

    if (saved.hadSrcAttr && saved.srcAttr != null) {
      audioEl.setAttribute?.("src", saved.srcAttr);
    }
    if (saved.hadSrcAttr || sources.some((s) => s.hasAttribute?.("src"))) {
      tryCall(() => audioEl.load?.());
    }
  }

  function guardDetachedAudioInstance(audioEl, origSetAttribute) {
    if (!audioEl || guardedAudioInstances.has(audioEl)) return;
    guardedAudioInstances.add(audioEl);
    saveAudioOriginal(audioEl);
    const origSetAttr = typeof origSetAttribute === "function" ? origSetAttribute : audioEl.setAttribute;
    const origRemoveAttr = audioEl.removeAttribute;
    savedAudioHooks.set(audioEl, {
      origSrcDesc: Object.getOwnPropertyDescriptor(audioEl, "src") || null,
      hasOwnSetAttr: Object.prototype.hasOwnProperty.call(audioEl, "setAttribute"),
      origSetAttr,
      hasOwnRemoveAttr: Object.prototype.hasOwnProperty.call(audioEl, "removeAttribute"),
      origRemoveAttr,
      hasOwnPlay: Object.prototype.hasOwnProperty.call(audioEl, "play"),
      origPlay: audioEl.play,
      hasOwnLoad: Object.prototype.hasOwnProperty.call(audioEl, "load"),
      origLoad: audioEl.load,
      origPause: audioEl.pause,
    });
    if (audioEl.getAttribute?.(AUDIO_BLOCKED_ATTR) !== "1") {
      tryCall(() => origSetAttr?.call(audioEl, AUDIO_BLOCKED_ATTR, "1"));
    }
    audioEl.preload = "none";
    audioEl.muted = true;
    audioEl.autoplay = false;
    blockedAudioSet.add(audioEl);

    try {
      audioEl.play = function guardedInstancePlay() {
        if (prefs.blockCardAudio) return Promise.resolve();
        const hook = savedAudioHooks.get(this);
        if (typeof hook?.origPlay === "function") return hook.origPlay.apply(this, arguments);
        return Promise.resolve();
      };
    } catch {}
    try {
      audioEl.load = function guardedInstanceLoad() {
        if (prefs.blockCardAudio) return;
        const hook = savedAudioHooks.get(this);
        if (typeof hook?.origLoad === "function") return hook.origLoad.apply(this, arguments);
      };
    } catch {}

    try {
      Object.defineProperty(audioEl, "src", {
        configurable: true,
        get() {
          return "";
        },
        set(val) {
          const prev = savedAudioState.get(audioEl) || {};
          if (val != null && String(val)) {
            savedAudioState.set(audioEl, { ...prev, hadSrcAttr: true, srcAttr: String(val) });
          }
          if (!countedAudioSources.has(audioEl) && val) {
            countedAudioSources.add(audioEl);
            blockedJsAudioCount++;
          }
        },
      });
    } catch {}

    if (typeof origSetAttr === "function") {
      try {
        audioEl.setAttribute = function guardedSetAttribute(name, value) {
          const key = String(name || "").toLowerCase();
          if (prefs.blockCardAudio && key === "src") {
            const prev = savedAudioState.get(audioEl) || {};
            if (value != null && String(value)) {
              savedAudioState.set(audioEl, { ...prev, hadSrcAttr: true, srcAttr: String(value) });
            }
            if (!countedAudioSources.has(audioEl) && value) {
              countedAudioSources.add(audioEl);
              blockedJsAudioCount++;
            }
            return;
          }
          if (prefs.blockCardAudio && key === "autoplay") {
            const prev = savedAudioState.get(audioEl) || {};
            savedAudioState.set(audioEl, { ...prev, hadAutoplayAttr: true, autoplay: true });
            return;
          }
          if (prefs.blockCardAudio && (key === "preload" || key === "muted")) {
            return;
          }
          return origSetAttr.call(this, name, value);
        };
      } catch {}
    }

    if (typeof origRemoveAttr === "function") {
      try {
        audioEl.removeAttribute = function guardedRemoveAttribute(name) {
          const key = String(name || "").toLowerCase();
          if (prefs.blockCardAudio && (key === "src" || key === "autoplay" || key === "preload" || key === "muted")) {
            return;
          }
          return origRemoveAttr.call(this, name);
        };
      } catch {}
    }
  }

  function isNativeHostAudio(audioEl) {
    const id = String(audioEl?.id || "");
    if (id === "audio_message_sound" || id === "tts_audio" || /^audio_/i.test(id)) {
      return true;
    }
    const rawSrc = String(
      tryCall(() => audioEl.getAttribute?.("src"), null) ||
      tryCall(() => audioEl.currentSrc, null) ||
      ""
    ).trim();
    if (/^(?:blob:|\/?sounds\/|\/?assets\/)/i.test(rawSrc)) {
      return true;
    }
    return false;
  }

  function isCardEscapedHostAudio(audioEl) {
    if (!audioEl || audioEl.nodeName !== "AUDIO") return false;
    if (isInsideChatOrShadow(audioEl)) return false;

    const id = String(audioEl.id || "");
    if (/^ins-persistent-audio/i.test(id)) return true;
    if (
      tryCall(
        () => win.__insMp3PersistentV2?.audio === audioEl || win.__insMp3Persistent?.audio === audioEl,
        false
      )
    ) {
      return true;
    }
    if (isNativeHostAudio(audioEl)) return false;

    const isDirectBodyChild = Boolean(doc?.body && audioEl.parentElement === doc.body);
    const isDetachedHost = audioEl.isConnected === false && !audioEl.parentElement;
    if (!isDirectBodyChild && !isDetachedHost) return false;

    if (isDirectBodyChild && (audioEl.style?.display === "none" || audioEl.hasAttribute?.("hidden"))) return true;
    const rawSrc = String(
      tryCall(() => audioEl.getAttribute?.("src"), null) ||
      tryCall(() => audioEl.src, null) ||
      tryCall(() => audioEl.currentSrc, null) ||
      ""
    ).trim();
    if (/^https?:\/\//i.test(rawSrc)) {
      const origin = tryCall(() => win.location?.origin, "");
      if (!origin || origin === "null" || !rawSrc.startsWith(origin)) return true;
    }
    return false;
  }

  function guardEscapedHostAudio(audioEl) {
    if (!isCardEscapedHostAudio(audioEl)) return false;
    const changed = neutralizeAudioElement(audioEl);
    guardDetachedAudioInstance(audioEl, audioEl.setAttribute);
    return changed;
  }

  function scanHostEscapedAudios() {
    if (!prefs.blockCardAudio) return false;
    let changed = false;
    const knownGlobals = [
      tryCall(() => win.__insMp3PersistentV2?.audio, null),
      tryCall(() => win.__insMp3Persistent?.audio, null),
    ];
    for (const el of knownGlobals) {
      if (el && guardEscapedHostAudio(el)) changed = true;
    }
    const bodyChildren = tryCall(() => Array.from(doc?.body?.children || []), []);
    for (const child of bodyChildren) {
      if (child?.nodeName === "AUDIO" && guardEscapedHostAudio(child)) {
        changed = true;
      }
    }
    return changed;
  }

  function restoreAllBlockedAudio() {
    for (const audioEl of Array.from(blockedAudioSet)) {
      restoreAudioElement(audioEl);
    }
    blockedAudioSet.clear();
    for (const stubCtrl of Array.from(lazyAudioStubs)) {
      tryCall(() => stubCtrl.resume?.());
    }
    blockedJsAudioCount = 0;
  }

  function scanAudioSubtree(root, guardInstances = true) {
    if (!prefs.blockCardAudio || !root) return false;
    let changed = false;
    const blockOne = (audio) => {
      if (!audio || isNativeHostAudio(audio)) return false;
      return neutralizeAudioElement(audio, guardInstances);
    };
    if (root.nodeName === "AUDIO") {
      changed = blockOne(root) || changed;
    } else if (root.nodeName === "SOURCE") {
      const parentAudio = root.closest?.("audio");
      if (parentAudio) changed = blockOne(parentAudio) || changed;
    }
    const audios = tryCall(() => root.querySelectorAll?.("audio") || [], []);
    for (const audio of audios) {
      changed = blockOne(audio) || changed;
    }
    return changed;
  }

  function installHostAudioPlayHook() {
    if (!prefs.blockCardAudio) {
      uninstallHostAudioPlayHook();
      return;
    }
    const proto = win.HTMLAudioElement?.prototype;
    if (!proto || origWinAudioPlayDesc) return;
    const desc = Object.getOwnPropertyDescriptor(proto, "play") ||
      (win.HTMLMediaElement?.prototype ? Object.getOwnPropertyDescriptor(win.HTMLMediaElement.prototype, "play") : null);
    if (!desc || typeof desc.value !== "function" || desc.configurable === false) return;

    const targetProto = Object.prototype.hasOwnProperty.call(proto, "play")
      ? proto
      : win.HTMLMediaElement.prototype;
    const targetDesc = Object.getOwnPropertyDescriptor(targetProto, "play");
    if (!targetDesc || targetDesc.configurable === false) return;

    const origFn = targetDesc.value;
    origWinAudioPlayDesc = targetDesc;
    patchedWinProto = targetProto;

    Object.defineProperty(targetProto, "play", {
      configurable: true,
      writable: targetDesc.writable !== false,
      enumerable: targetDesc.enumerable,
      value: function guardedHostPlay(...args) {
        if (prefs.blockCardAudio && this?.nodeName === "AUDIO") {
          if (blockedAudioSet.has(this) || (!isNativeHostAudio(this) && isInsideChatOrShadow(this))) {
            ensureShadowRootTrackedForNode(this);
            neutralizeAudioElement(this);
            guardDetachedAudioInstance(this, this.setAttribute);
            return Promise.resolve();
          }
          if (isCardEscapedHostAudio(this)) {
            guardEscapedHostAudio(this);
            return Promise.resolve();
          }
        }
        return origFn.apply(this, args);
      },
    });
  }

  function uninstallHostAudioPlayHook() {
    if (!patchedWinProto || !origWinAudioPlayDesc) return;
    try {
      Object.defineProperty(patchedWinProto, "play", origWinAudioPlayDesc);
    } catch {}
    patchedWinProto = null;
    origWinAudioPlayDesc = null;
  }

  function installTavernHelperAudioHook() {
    if (!prefs.blockCardAudio) {
      uninstallTavernHelperAudioHook();
      return;
    }
    const th = tryCall(() => win.TavernHelper, null);
    if (th && typeof th.playAudio === "function" && (!savedThAudio || savedThAudio.th !== th)) {
      uninstallTavernHelperAudioHook();
      const origDesc = Object.getOwnPropertyDescriptor(th, "playAudio");
      const origFn = th.playAudio;
      const entry = { th, origDesc, origFn, globalDesc: null, globalFn: null, hasGlobal: false };
      try {
        Object.defineProperty(th, "playAudio", {
          configurable: true,
          writable: true,
          value: function guardedThPlayAudio(...args) {
            if (prefs.blockCardAudio) {
              blockedJsAudioCount++;
              tryCall(() => th.pauseAudio?.(args[0]));
              return Promise.resolve();
            }
            return origFn.apply(this ?? th, args);
          },
        });
        savedThAudio = entry;
      } catch {
        try {
          th.playAudio = function guardedThPlayAudioFallback(...args) {
            if (prefs.blockCardAudio) {
              blockedJsAudioCount++;
              tryCall(() => th.pauseAudio?.(args[0]));
              return Promise.resolve();
            }
            return origFn.apply(this ?? th, args);
          };
          savedThAudio = entry;
        } catch {}
      }
      if (savedThAudio && typeof win.playAudio === "function" && win.playAudio === origFn) {
        const gDesc = Object.getOwnPropertyDescriptor(win, "playAudio");
        savedThAudio.hasGlobal = true;
        savedThAudio.globalDesc = gDesc || null;
        savedThAudio.globalFn = win.playAudio;
        try {
          win.playAudio = th.playAudio;
        } catch {}
      }
    }
  }

  function uninstallTavernHelperAudioHook() {
    if (!savedThAudio) return;
    const { th, origDesc, origFn, hasGlobal, globalDesc, globalFn } = savedThAudio;
    savedThAudio = null;
    if (th) {
      if (origDesc) {
        try { Object.defineProperty(th, "playAudio", origDesc); } catch {
          try { th.playAudio = origFn; } catch {}
        }
      } else {
        try { th.playAudio = origFn; } catch {}
      }
    }
    if (hasGlobal) {
      if (globalDesc) {
        try { Object.defineProperty(win, "playAudio", globalDesc); } catch {
          try { win.playAudio = globalFn; } catch {}
        }
      } else {
        try { win.playAudio = globalFn; } catch {}
      }
    }
  }

  function isHostEscapedOverlayRoot(el, allowStyleRead = true) {
    if (!el || el.nodeType !== 1) return false;
    const tag = String(el.nodeName || "");
    if (tag === "HEAD" || tag === "BODY" || tag === "SCRIPT" || tag === "STYLE" || tag === "LINK") return false;
    if (isNativeOrExcludedHostRoot(el)) return false;
    if (chatEl && (el === chatEl || tryCall(() => chatEl.contains(el), false))) return false;
    if (!prefs.freezeCardAnimations && prefs.reduceCardEffects) return isConfirmedCardOverlay(el);
    if (doc?.documentElement && el.parentElement === doc.documentElement) return true;
    if (doc?.body && el.parentElement === doc.body) {
      if (el.shadowRoot) return true;
      const id = String(el.id || "");
      if (/^(?:kz-|ns-|nyb-|ins-|tanuki-phone-)/i.test(id)) return true;
      if (el.style?.position === "fixed") return true;
      if (!allowStyleRead) return false;
      const cs = tryCall(() => win.getComputedStyle?.(el), null);
      if (cs?.position === "fixed") return true;
    }
    return false;
  }

  function getTopHostInsideChat(node) {
    if (!node || !chatEl) return null;
    let cur = node;
    for (let i = 0; i < 12 && cur; i++) {
      if (tryCall(() => chatEl.contains(cur), false)) return cur;
      const root = tryCall(() => cur.getRootNode?.(), null);
      if (!root || root === doc || !root.host || root.host === cur) break;
      cur = root.host;
    }
    return null;
  }

  function isInsideChatOrShadow(node) {
    return Boolean(getTopHostInsideChat(node));
  }

  function isInsideMesTextOrShadow(node) {
    const topInChat = getTopHostInsideChat(node);
    return Boolean(topInChat && tryCall(() => topInChat.closest?.(".mes_text"), null));
  }

  function ensureShadowRootTrackedForNode(node) {
    if (!node || !chatEl) return;
    let cur = node;
    for (let i = 0; i < 12 && cur; i++) {
      const root = tryCall(() => cur.getRootNode?.(), null);
      if (!root || root === doc || !root.host || root.host === cur) break;
      if (isInsideChatOrShadow(root.host)) {
        trackChatShadowRoot(root, root.host);
      }
      cur = root.host;
    }
  }

  function syncChatShadowState(st) {
    if (!st || !st.sr) return;
    const { sr, host } = st;
    if (host?.isConnected === false) {
      cleanupChatShadowState(sr);
      return;
    }

    if (!st.listenersAttached) {
      st.listenersAttached = true;
      for (const ev of ["play", "playing", "loadstart"]) {
        sr.addEventListener?.(ev, onChatAudioEvent, true);
      }
      st.onAnim = (ev) => onCaptureAnimationStart(sr, false, ev);
      sr.addEventListener?.("animationstart", st.onAnim, true);
      if (win.MutationObserver) {
        st.mo = new win.MutationObserver((records) => {
          let needAnim = false;
          for (const m of records) {
            if (m.type === "attributes") {
              if (
                prefs.blockCardAudio &&
                (m.target?.nodeName === "AUDIO" || m.target?.nodeName === "SOURCE") &&
                (!m.target.hasAttribute?.(AUDIO_BLOCKED_ATTR) || m.target.hasAttribute?.("src") || m.target.hasAttribute?.("autoplay"))
              ) {
                scanAudioSubtree(m.target, true);
              } else {
                if (prefs.freezeCardAnimations && (m.attributeName === "class" || m.attributeName === "style")) {
                  needAnim = true;
                }
                if (prefs.reduceCardEffects && !applyingHostEffects && m.attributeName === "style" && isInsideMesTextOrShadow(host)) {
                  st.patchedEffectOwners?.delete?.(m.target);
                  queueEffectJob(sr, () => { if (chatShadowStates.get(sr) === st) syncChatShadowState(st); });
                }
              }
              continue;
            }
            for (const add of m.addedNodes) {
              if (add?.nodeType !== 1) continue;
              if (add.hasAttribute?.(FRAME_STYLE_ATTR)) continue;
              if (prefs.blockCardAudio) scanAudioSubtree(add, true);
              scanShadowRootsInSubtree(add);
              if (prefs.freezeCardAnimations) needAnim = true;
              if (prefs.reduceCardEffects && isInsideMesTextOrShadow(host)) queueEffectJob(sr, () => { if (chatShadowStates.get(sr) === st) syncChatShadowState(st); });
            }
          }
          if (needAnim) scheduleAnimationScan();
        });
        tryCall(() => st.mo.observe(sr, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["src", "srcset", "autoplay", "style", "class"],
        }));
      }
    }

    const rules = [];
    if (prefs.blockCardAudio) {
      rules.push(`audio[${AUDIO_BLOCKED_ATTR}]{opacity:.45 !important;pointer-events:none !important;}`);
    }
    if (prefs.reduceCardEffects && !isThemeMessageShell(host) && isInsideMesTextOrShadow(host)) {
      rules.push("*,*::before,*::after{backdrop-filter:none !important;-webkit-backdrop-filter:none !important;}");
      st.effectsSavedStyles ||= [];
      st.patchedEffectOwners ||= new WeakSet();
      queueEffectJob(st, () => {
        if (chatShadowStates.get(sr) !== st || host.isConnected === false || !isInsideMesTextOrShadow(host)) return;
        applyingHostEffects = true;
        try {
          patchScopedEffects(sr, st.effectsSavedStyles, st.patchedEffectOwners, sr.styleSheets, win, 160);
          st.effectsPatched = true;
        } finally { applyingHostEffects = false; }
      });
    } else {
      restoreSavedStyleList(st.effectsSavedStyles);
      st.patchedEffectOwners = null;
      st.effectsPatched = false;
    }

    if (rules.length > 0 && doc?.createElement) {
      if (!st.styleEl) {
        const s = doc.createElement("style");
        s.setAttribute?.(FRAME_STYLE_ATTR, "shadow");
        st.styleEl = s;
        tryCall(() => sr.appendChild?.(s));
      }
      const css = rules.join("\n");
      if (st.styleEl.textContent !== css) st.styleEl.textContent = css;
    } else if (st.styleEl) {
      tryCall(() => st.styleEl.remove?.());
      st.styleEl = null;
    }

    if (prefs.blockCardAudio) {
      scanAudioSubtree(sr, true);
    }
    if (prefs.freezeCardAnimations && isInsideMesTextOrShadow(host)) {
      const sList = tryCall(() => sr.getAnimations?.({ subtree: true }) || [], []);
      for (const anim of sList) {
        pauseAnimationIfMatching(anim, sr, false);
      }
    }
  }

  function collectSubtreeElements(root, maxNodes = 600) {
    if (!root) return [];
    const directChildren = tryCall(() => Array.from(root.children || []), []);
    if (directChildren.length) {
      const out = [];
      const stack = [];
      for (let i = directChildren.length - 1; i >= 0; i--) stack.push(directChildren[i]);
      while (stack.length && out.length < maxNodes) {
        const cur = stack.pop();
        if (!cur || cur.nodeType !== 1) continue;
        out.push(cur);
        const kids = tryCall(() => cur.children, null);
        if (kids && kids.length) {
          for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
        }
      }
      return out;
    }
    const all = tryCall(() => Array.from(root.querySelectorAll?.("*") || []), []);
    return all.length > maxNodes ? all.slice(all.length - maxNodes) : all;
  }

  function trackChatShadowRoot(sr, host) {
    if (!sr || !host || !anyEnabled()) return;
    if (!isInsideChatOrShadow(host)) return;
    let st = chatShadowStates.get(sr);
    if (!st) {
      st = { sr, host, mo: null, onAnim: null, styleEl: null, listenersAttached: false, effectsPatched: false };
      chatShadowStates.set(sr, st);
    } else {
      st.host = host;
    }
    syncChatShadowState(st);
    const nested = collectSubtreeElements(sr, 240);
    for (const el of nested) {
      if (el?.shadowRoot) trackChatShadowRoot(el.shadowRoot, el);
    }
  }

  function cleanupChatShadowState(sr) {
    const st = chatShadowStates.get(sr);
    if (!st) return;
    chatShadowStates.delete(sr);
    effectJobs.delete(st);
    effectJobs.delete(sr);
    st.mo?.disconnect?.();
    st.mo = null;
    if (st.listenersAttached) {
      for (const ev of ["play", "playing", "loadstart"]) {
        sr.removeEventListener?.(ev, onChatAudioEvent, true);
      }
      if (st.onAnim) sr.removeEventListener?.("animationstart", st.onAnim, true);
      st.listenersAttached = false;
    }
    if (st.styleEl) {
      tryCall(() => st.styleEl.remove?.());
      st.styleEl = null;
    }
    restoreSavedStyleList(st.effectsSavedStyles);
    st.patchedEffectOwners = null;
    st.effectsPatched = false;
  }

  function cleanupAllChatShadows() {
    for (const sr of Array.from(chatShadowStates.keys())) {
      cleanupChatShadowState(sr);
    }
  }

  function syncAllChatShadows() {
    for (const [sr, st] of Array.from(chatShadowStates.entries())) {
      syncChatShadowState(st);
      if (st.host?.isConnected === false) cleanupChatShadowState(sr);
    }
  }

  function scanShadowRootsInSubtree(root, maxNodes = 600) {
    if (!root || !anyEnabled() || !chatEl) return;
    if (root.shadowRoot) {
      trackChatShadowRoot(root.shadowRoot, root);
    }
    let scopeEls = [];
    if (root === chatEl) {
      const mesList = tryCall(() => Array.from(chatEl.querySelectorAll?.(".mes_text") || []), []);
      for (const mes of mesList) {
        if (mes?.shadowRoot) trackChatShadowRoot(mes.shadowRoot, mes);
        const kids = collectSubtreeElements(mes, maxNodes);
        for (const k of kids) scopeEls.push(k);
      }
    } else {
      scopeEls = collectSubtreeElements(root, maxNodes);
    }
    const start = scopeEls.length > maxNodes ? scopeEls.length - maxNodes : 0;
    for (let i = start; i < scopeEls.length; i++) {
      const el = scopeEls[i];
      if (el?.shadowRoot) trackChatShadowRoot(el.shadowRoot, el);
    }
  }

  function findEscapedOverlayAncestor(target) {
    if (!target || isInsideChatOrShadow(target)) return null;
    let cur = target;
    for (let i = 0; i < 20 && cur; i++) {
      for (const overlay of hostOverlayRoots) {
        if (overlay?.isConnected === false) continue;
        if (cur === overlay || tryCall(() => overlay.contains?.(cur), false)) return overlay;
      }
      if ((doc?.body && cur.parentElement === doc.body) || (doc?.documentElement && cur.parentElement === doc.documentElement)) {
        if (isHostEscapedOverlayRoot(cur)) return cur;
      }
      if (cur.parentElement) {
        cur = cur.parentElement;
        continue;
      }
      const root = tryCall(() => cur.getRootNode?.(), null);
      if (!root || root === doc || !root.host || root.host === cur) break;
      cur = root.host;
    }
    return null;
  }

  function trackOverlayShadowRoot(sr, host, overlay) {
    if (!sr || !host || !(prefs.freezeCardAnimations || prefs.reduceCardEffects)) return;
    let st = overlayShadowStates.get(sr);
    if (!st) {
      st = { sr, host, overlay: overlay || host, onAnim: null, styleEl: null, listenersAttached: false };
      overlayShadowStates.set(sr, st);
    } else {
      st.host = host;
      if (overlay) st.overlay = overlay;
    }
    if (!st.listenersAttached) {
      st.listenersAttached = true;
      st.onAnim = (ev) => onCaptureAnimationStart(sr, false, ev);
      sr.addEventListener?.("animationstart", st.onAnim, true);
    }
    const reduceOverlay = prefs.reduceCardEffects && isConfirmedCardOverlay(st.overlay);
    if (reduceOverlay && doc?.createElement && !shadowEffectStyles.has(host)) {
      if (!st.styleEl) {
        const s = doc.createElement("style");
        s.setAttribute?.(FRAME_STYLE_ATTR, "effects");
        s.textContent = "*,*::before,*::after{backdrop-filter:none !important;-webkit-backdrop-filter:none !important;}";
        st.styleEl = s;
        tryCall(() => sr.appendChild?.(s));
      }
    } else if (st.styleEl && (!reduceOverlay || shadowEffectStyles.has(host))) {
      tryCall(() => st.styleEl.remove?.());
      st.styleEl = null;
    }
    if (reduceOverlay) {
      st.effectsSavedStyles ||= [];
      st.patchedEffectOwners ||= new WeakSet();
      queueEffectJob(st, () => {
        if (overlayShadowStates.get(sr) !== st || host.isConnected === false || !isConfirmedCardOverlay(st.overlay)) return;
        applyingHostEffects = true;
        try {
          patchScopedEffects(sr, st.effectsSavedStyles, st.patchedEffectOwners, sr.styleSheets, win, 120);
        } finally { applyingHostEffects = false; }
      });
    } else {
      restoreSavedStyleList(st.effectsSavedStyles);
      st.patchedEffectOwners = null;
    }
    if (prefs.freezeCardAnimations) {
      const sList = tryCall(() => sr.getAnimations?.({ subtree: true }) || [], []);
      for (const anim of sList) {
        pauseAnimationIfMatching(anim, sr, false);
      }
    }
    const nested = collectSubtreeElements(sr, 120);
    for (const el of nested) {
      if (el?.shadowRoot) trackOverlayShadowRoot(el.shadowRoot, el, st.overlay);
    }
  }

  function cleanupOverlayShadowState(sr) {
    const st = overlayShadowStates.get(sr);
    if (!st) return;
    overlayShadowStates.delete(sr);
    effectJobs.delete(st);
    if (st.listenersAttached) {
      if (st.onAnim) sr.removeEventListener?.("animationstart", st.onAnim, true);
      st.listenersAttached = false;
    }
    if (st.styleEl) {
      tryCall(() => st.styleEl.remove?.());
      st.styleEl = null;
    }
    restoreSavedStyleList(st.effectsSavedStyles);
    st.patchedEffectOwners = null;
  }

  function cleanupAllOverlayShadows() {
    for (const sr of Array.from(overlayShadowStates.keys())) {
      cleanupOverlayShadowState(sr);
    }
  }

  function installHostAttachShadowHook() {
    if (!anyEnabled()) {
      uninstallHostAttachShadowHook();
      return;
    }
    const proto = win.Element?.prototype;
    if (!proto || origHostAttachShadowDesc) return;
    const desc = Object.getOwnPropertyDescriptor(proto, "attachShadow");
    if (!desc || typeof desc.value !== "function" || desc.configurable === false) return;
    const origFn = desc.value;
    origHostAttachShadowDesc = desc;
    patchedHostAttachShadowProto = proto;
    Object.defineProperty(proto, "attachShadow", {
      configurable: true,
      writable: desc.writable !== false,
      enumerable: desc.enumerable,
      value: function guardedHostAttachShadow(init) {
        const sr = origFn.call(this, init);
        if (anyEnabled() && sr) {
          const host = this;
          queueMicrotask(() => {
            if (disposed || !anyEnabled()) return;
            if (isInsideChatOrShadow(host)) {
              trackChatShadowRoot(sr, host);
            } else if (prefs.freezeCardAnimations || prefs.reduceCardEffects) {
              const overlay = findEscapedOverlayAncestor(host);
              if (overlay) {
                hostOverlayRoots.add(overlay);
                syncOverlayEffects(overlay);
                trackOverlayShadowRoot(sr, host, overlay);
                if (prefs.freezeCardAnimations) scheduleAnimationScan();
              }
            }
          });
        }
        return sr;
      },
    });
  }

  function uninstallHostAttachShadowHook() {
    if (!patchedHostAttachShadowProto || !origHostAttachShadowDesc) return;
    try {
      Object.defineProperty(patchedHostAttachShadowProto, "attachShadow", origHostAttachShadowDesc);
    } catch {}
    patchedHostAttachShadowProto = null;
    origHostAttachShadowDesc = null;
  }

  function isInsideCardHostScope(target) {
    if (!target) return false;
    if (isInsideMesTextOrShadow(target)) return true;
    const rootNode = tryCall(() => target.getRootNode?.(), null);
    const host = rootNode && rootNode !== doc ? rootNode.host : null;
    for (const overlay of hostOverlayRoots) {
      if (overlay?.isConnected === false) continue;
      if (target === overlay || tryCall(() => overlay.contains?.(target), false) || (host && (host === overlay || tryCall(() => overlay.contains?.(host), false)))) {
        return true;
      }
    }
    if (host && isHostEscapedOverlayRoot(host)) {
      hostOverlayRoots.add(host);
      return true;
    }
    return false;
  }

  function syncOverlayEffects(el) {
    if (!el || el.nodeType !== 1) return;
    if (prefs.reduceCardEffects && isConfirmedCardOverlay(el)) {
      tryCall(() => el.setAttribute?.(OVERLAY_GUARD_ATTR, "1"));
      if (el.shadowRoot && !shadowEffectStyles.has(el)) {
        const s = doc.createElement("style");
        s.setAttribute(FRAME_STYLE_ATTR, "effects");
        s.textContent = "*,*::before,*::after{backdrop-filter:none !important;-webkit-backdrop-filter:none !important;}";
        tryCall(() => el.shadowRoot.appendChild(s));
        shadowEffectStyles.set(el, s);
      }
      queueHostEffectScope(el, el);
    } else {
      tryCall(() => el.removeAttribute?.(OVERLAY_GUARD_ATTR));
      const s = shadowEffectStyles.get(el);
      if (s) {
        shadowEffectStyles.delete(el);
        tryCall(() => s.remove?.());
      }
    }
    if (prefs.freezeCardAnimations || prefs.reduceCardEffects) {
      if (el.shadowRoot) trackOverlayShadowRoot(el.shadowRoot, el, el);
      const kids = collectSubtreeElements(el, 80);
      for (const k of kids) {
        if (k?.shadowRoot) trackOverlayShadowRoot(k.shadowRoot, k, el);
      }
    }
  }

  function scanHostEscapedOverlays() {
    if (!doc) return;
    const candidates = [];
    for (const el of tryCall(() => Array.from(doc.documentElement?.children || []), [])) candidates.push(el);
    for (const el of tryCall(() => Array.from(doc.body?.children || []), [])) candidates.push(el);
    for (const el of candidates) {
      if (isHostEscapedOverlayRoot(el)) {
        hostOverlayRoots.add(el);
        syncOverlayEffects(el);
      }
    }
    for (const el of Array.from(hostOverlayRoots)) {
      if (el?.isConnected === false) {
        hostOverlayRoots.delete(el);
        const s = shadowEffectStyles.get(el);
        if (s) {
          shadowEffectStyles.delete(el);
          tryCall(() => s.remove?.());
        }
      } else {
        syncOverlayEffects(el);
      }
    }
  }

  function clearHostOverlayMarkers() {
    for (const el of Array.from(hostOverlayRoots)) {
      tryCall(() => el.removeAttribute?.(OVERLAY_GUARD_ATTR));
      const s = shadowEffectStyles.get(el);
      if (s) {
        shadowEffectStyles.delete(el);
        tryCall(() => s.remove?.());
      }
    }
    for (const [sr, st] of Array.from(overlayShadowStates.entries())) {
      if (st.styleEl) {
        tryCall(() => st.styleEl.remove?.());
        st.styleEl = null;
      }
      restoreSavedStyleList(st.effectsSavedStyles);
      st.patchedEffectOwners = null;
      if (!prefs.freezeCardAnimations) cleanupOverlayShadowState(sr);
    }
  }

  function installHostWaapiHook() {
    if (!prefs.freezeCardAnimations) {
      uninstallHostWaapiHook();
      return;
    }
    const proto = win.Element?.prototype;
    if (!proto || origHostAnimateDesc) return;
    const desc = Object.getOwnPropertyDescriptor(proto, "animate");
    if (!desc || typeof desc.value !== "function" || desc.configurable === false) return;
    const origFn = desc.value;
    origHostAnimateDesc = desc;
    patchedHostAnimateProto = proto;
    Object.defineProperty(proto, "animate", {
      configurable: true,
      writable: desc.writable !== false,
      enumerable: desc.enumerable,
      value: function guardedHostAnimate(keyframes, options) {
        const anim = origFn.call(this, keyframes, options);
        if (prefs.freezeCardAnimations && anim && isInsideCardHostScope(this)) {
          ensureShadowRootTrackedForNode(this);
          const iters = typeof options === "number" ? options : options?.iterations;
          if (iters === Infinity || isInfiniteAnimation(anim)) {
            tryCall(() => anim.pause?.());
            if (anim.playState === "paused") pausedAnimations.add(anim);
          }
        }
        return anim;
      },
    });
  }

  function uninstallHostWaapiHook() {
    if (!patchedHostAnimateProto || !origHostAnimateDesc) return;
    try {
      Object.defineProperty(patchedHostAnimateProto, "animate", origHostAnimateDesc);
    } catch {}
    patchedHostAnimateProto = null;
    origHostAnimateDesc = null;
  }

  function pauseAnimationIfMatching(anim, scopeRoot, requireMesText) {
    if (!prefs.freezeCardAnimations || !isInfiniteAnimation(anim)) return false;
    const target = anim.effect?.target;
    if (requireMesText) {
      if (!target || !scopeRoot?.contains?.(target)) return false;
      if (!target.closest?.(".mes_text")) return false;
    } else if (scopeRoot && target && !scopeRoot.contains?.(target)) {
      return false;
    }
    tryCall(() => anim.pause?.());
    if (anim.playState === "paused") {
      pausedAnimations.add(anim);
      return true;
    }
    return false;
  }

  function scanAnimationsInHost() {
    if (!prefs.freezeCardAnimations) return;
    if (chatEl) {
      scanShadowRootsInSubtree(chatEl);
      const bodies = tryCall(() => chatEl.querySelectorAll(".mes_text") || [], []);
      for (const body of bodies) {
        const list = tryCall(() => body.getAnimations?.({ subtree: true }) || [], []);
        for (const anim of list) {
          pauseAnimationIfMatching(anim, body, false);
        }
      }
      for (const [sr, st] of Array.from(chatShadowStates.entries())) {
        if (st?.host?.isConnected === false) {
          cleanupChatShadowState(sr);
          continue;
        }
        if (!isInsideMesTextOrShadow(st.host)) continue;
        const sList = tryCall(() => sr.getAnimations?.({ subtree: true }) || [], []);
        for (const anim of sList) {
          pauseAnimationIfMatching(anim, sr, false);
        }
      }
    }
    scanHostEscapedOverlays();
    for (const overlay of hostOverlayRoots) {
      const list = tryCall(() => overlay.getAnimations?.({ subtree: true }) || [], []);
      for (const anim of list) {
        pauseAnimationIfMatching(anim, overlay, false);
      }
      if (overlay.shadowRoot?.getAnimations) {
        const sList = tryCall(() => overlay.shadowRoot.getAnimations({ subtree: true }) || [], []);
        for (const anim of sList) {
          pauseAnimationIfMatching(anim, null, false);
        }
      }
    }
    for (const [sr, st] of Array.from(overlayShadowStates.entries())) {
      if (st?.host?.isConnected === false) {
        cleanupOverlayShadowState(sr);
        continue;
      }
      const sList = tryCall(() => sr.getAnimations?.({ subtree: true }) || [], []);
      for (const anim of sList) {
        pauseAnimationIfMatching(anim, sr, false);
      }
    }
  }

  function scanAnimationsInFrameDoc(idoc) {
    if (!prefs.freezeCardAnimations || !idoc) return;
    const list = tryCall(() => idoc.getAnimations?.() || idoc.documentElement?.getAnimations?.({ subtree: true }) || [], []);
    for (const anim of list) {
      pauseAnimationIfMatching(anim, idoc.documentElement || idoc, false);
    }
    const frameEls = collectSubtreeElements(idoc.documentElement || idoc, 320);
    for (const el of frameEls) {
      if (el?.shadowRoot?.getAnimations) {
        const sList = tryCall(() => el.shadowRoot.getAnimations({ subtree: true }) || [], []);
        for (const anim of sList) {
          pauseAnimationIfMatching(anim, el.shadowRoot, false);
        }
      }
    }
  }

  function resumeAllPausedAnimations() {
    for (const anim of Array.from(pausedAnimations)) {
      try {
        if (anim.playState === "paused") anim.play?.();
      } catch {}
    }
    pausedAnimations.clear();
  }

  function scheduleAnimationScan() {
    if (!prefs.freezeCardAnimations || animScanScheduled || disposed) return;
    animScanScheduled = true;
    queueMicrotask(() => {
      animScanScheduled = false;
      if (disposed || !prefs.freezeCardAnimations) return;
      scanAnimationsInHost();
      for (const [frame, state] of frameStates) {
        if (frame.isConnected && state.doc) scanAnimationsInFrameDoc(state.doc);
      }
    });
  }

  function onCaptureAudioEvent(event) {
    if (!prefs.blockCardAudio) return;
    const target = event?.target;
    if (!target) return;
    const audio = target.nodeName === "AUDIO" ? target : target.nodeName === "SOURCE" ? target.closest?.("audio") : null;
    if (!audio || isNativeHostAudio(audio)) return;
    ensureShadowRootTrackedForNode(audio);
    neutralizeAudioElement(audio, true);
    event.stopImmediatePropagation?.();
  }

  function onCaptureAnimationStart(scopeRoot, requireMesText, event) {
    if (!prefs.freezeCardAnimations) return;
    const target = event?.target;
    if (requireMesText && !isInsideMesTextOrShadow(target)) return;
    const anims = tryCall(() => target?.getAnimations?.({ subtree: false }) || [], []);
    let pausedAny = false;
    for (const anim of anims) {
      if (pauseAnimationIfMatching(anim, scopeRoot, requireMesText)) pausedAny = true;
    }
    if (!pausedAny) scheduleAnimationScan();
  }

  function computeHostVhBase() {
    const rawH =
      Number(tryCall(() => win.innerHeight, 0)) ||
      Number(tryCall(() => win.visualViewport?.height, 0)) ||
      Number(tryCall(() => doc?.documentElement?.clientHeight, 0)) ||
      760;
    return Math.max(480, Math.min(Math.round(rawH * 0.82), 760));
  }

  function isRootLayoutSelector(selectorText) {
    return String(selectorText || "")
      .split(",")
      .some((part) => /^(?:html|body|:root)$/i.test(part.trim()));
  }

  function readStyleDecl(style, prop, cssProp) {
    if (!style) return { value: "", priority: "" };
    if (typeof style.getPropertyValue === "function") {
      return {
        value: String(style.getPropertyValue(cssProp) || ""),
        priority: String(style.getPropertyPriority?.(cssProp) || ""),
      };
    }
    return { value: String(style[prop] || ""), priority: "" };
  }

  function writeStyleDecl(style, prop, cssProp, value, priority = "") {
    if (!style) return;
    if (typeof style.setProperty === "function") {
      if (value) style.setProperty(cssProp, value, priority || "");
      else style.removeProperty?.(cssProp);
      return;
    }
    style[prop] = value || "";
  }

  function patchStyleVhProps(style, isRoot, hostVhBase, savedList, patchedSet, ownerKey) {
    if (!style || (patchedSet && patchedSet.has(ownerKey))) return 0;
    const props = [
      ["minHeight", "min-height"],
      ["height", "height"],
      ["maxHeight", "max-height"],
    ];
    let changed = 0;
    for (const [prop, cssProp] of props) {
      const { value, priority } = readStyleDecl(style, prop, cssProp);
      if (!value || !/-?\d+(?:\.\d+)?vh\b/i.test(value)) continue;
      const nextVal =
        isRoot && prop === "minHeight"
          ? "0px"
          : value.replace(/(-?\d+(?:\.\d+)?)vh\b/gi, (_, num) => {
              const px = Math.round((hostVhBase * Number(num)) / 100);
              return `${px}px`;
            });
      if (nextVal === value) continue;
      savedList.push({ style, prop, cssProp, value, priority, owner: ownerKey, applied: "none" });
      writeStyleDecl(style, prop, cssProp, nextVal, priority);
      changed++;
    }
    if (changed > 0 && patchedSet) patchedSet.add(ownerKey);
    return changed;
  }

  function stabilizeFrameLayout(idoc, st) {
    if (!prefs.stabilizeCardLayout || !idoc) return;
    if (!st.layoutSavedStyles) st.layoutSavedStyles = [];
    if (!st.patchedLayoutOwners) st.patchedLayoutOwners = new WeakSet();
    const hostVhBase = computeHostVhBase();
    let fixes = 0;
    let sawInaccessibleSheet = false;

    const walkRules = (rules) => {
      if (!rules) return;
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (!rule) continue;
        if (rule.style) {
          fixes += patchStyleVhProps(
            rule.style,
            isRootLayoutSelector(rule.selectorText),
            hostVhBase,
            st.layoutSavedStyles,
            st.patchedLayoutOwners,
            rule
          );
        }
        const nested = tryCall(() => rule.cssRules, null);
        if (nested && nested.length) walkRules(nested);
      }
    };

    const sheets = tryCall(() => Array.from(idoc.styleSheets || []), []);
    for (const sheet of sheets) {
      try {
        const rules = sheet?.cssRules;
        if (rules) walkRules(rules);
      } catch {
        sawInaccessibleSheet = true;
      }
    }

    const inlineNodes = [];
    if (idoc.documentElement) inlineNodes.push(idoc.documentElement);
    if (idoc.body) inlineNodes.push(idoc.body);
    const styledEls = tryCall(() => Array.from(idoc.querySelectorAll?.("[style]") || []), []);
    for (const el of styledEls) inlineNodes.push(el);
    for (const el of inlineNodes) {
      if (!el?.style) continue;
      const isRoot = el === idoc.documentElement || el === idoc.body;
      fixes += patchStyleVhProps(
        el.style,
        isRoot,
        hostVhBase,
        st.layoutSavedStyles,
        st.patchedLayoutOwners,
        el
      );
    }

    if (sawInaccessibleSheet) {
      const styleTarget = idoc.head || idoc.documentElement;
      if (styleTarget && !idoc.querySelector?.(`[${FRAME_STYLE_ATTR}="layout"]`)) {
        const styleEl = idoc.createElement("style");
        styleEl.setAttribute(FRAME_STYLE_ATTR, "layout");
        styleEl.textContent = "html,body{min-height:0 !important;}";
        styleTarget.appendChild(styleEl);
        fixes++;
      }
    }

    if (fixes > 0) {
      st.layoutFixCount = (st.layoutFixCount || 0) + fixes;
      tryCall(() => idoc.documentElement?.setAttribute?.(LAYOUT_GUARD_ATTR, "1"));
    }

    if (!st.unpatchLayout) {
      st.unpatchLayout = () => {
        const saved = st.layoutSavedStyles?.splice(0) || [];
        for (let i = saved.length - 1; i >= 0; i--) {
          const item = saved[i];
          tryCall(() => writeStyleDecl(item.style, item.prop, item.cssProp, item.value, item.priority));
        }
        st.patchedLayoutOwners = null;
        st.layoutFixCount = 0;
        tryCall(() => idoc.documentElement?.removeAttribute?.(LAYOUT_GUARD_ATTR));
        tryCall(() => idoc.querySelectorAll?.(`[${FRAME_STYLE_ATTR}="layout"]`)?.forEach((el) => el.remove()));
      };
      st.cleanupFns?.push(st.unpatchLayout);
    }
  }

  function readFrameHeight(frame) {
    const inlineH = parseFloat(frame?.style?.height || "");
    if (Number.isFinite(inlineH) && inlineH > 0) return inlineH;
    const attrH = parseFloat(tryCall(() => frame?.getAttribute?.("height"), "") || "");
    if (Number.isFinite(attrH) && attrH > 0) return attrH;
    const rectH = Number(tryCall(() => frame?.getBoundingClientRect?.()?.height, 0));
    return Number.isFinite(rectH) && rectH > 0 ? rectH : 0;
  }

  function ensureFrameResizeBreaker(frame, st) {
    if (!prefs.stabilizeCardLayout) {
      st.unpatchFrameResize?.();
      st.unpatchFrameResize = null;
      return;
    }
    if (st.resizeBreaker) {
      st.resizeBreaker.check();
      return;
    }

    const hostCapPx = Math.max(
      480,
      Math.min(Math.round((Number(tryCall(() => win.innerHeight, 0)) || 760) * 0.88), 860)
    );
    const runawayAbsHeight = Math.max(
      2200,
      (Number(tryCall(() => win.innerHeight, 0)) || 760) * 3
    );

    const state = {
      lastHeight: readFrameHeight(frame),
      stableHeight: 0,
      streak: 0,
      lastGrowAt: 0,
      lastInteractAt: 0,
      ro: null,
      check() {
        if (!prefs.stabilizeCardLayout || st.layoutBreakerTripped || !frame.isConnected) return;
        const h = readFrameHeight(frame);
        if (!Number.isFinite(h) || h <= 0) return;
        if (h <= state.lastHeight + 2) {
          if (h > 0 && h <= hostCapPx) state.stableHeight = h;
          state.lastHeight = h;
          return;
        }
        const now = Date.now();
        if (now - state.lastInteractAt < USER_GRACE_MS) {
          state.streak = 0;
          state.lastHeight = h;
          if (h <= hostCapPx) state.stableHeight = h;
          return;
        }
        state.streak = now - state.lastGrowAt <= RESIZE_WINDOW_MS ? state.streak + 1 : 1;
        state.lastGrowAt = now;
        if (state.stableHeight === 0 && state.lastHeight > 0 && state.lastHeight <= hostCapPx) {
          state.stableHeight = state.lastHeight;
        }
        state.lastHeight = h;

        if (state.streak >= RESIZE_STREAK_LIMIT || (state.streak >= 3 && h >= runawayAbsHeight)) {
          const capPx =
            state.stableHeight >= 320 ? Math.min(state.stableHeight, hostCapPx) : hostCapPx;
          st.savedFrameBox = {
            height: readStyleDecl(frame.style, "height", "height"),
            maxHeight: readStyleDecl(frame.style, "maxHeight", "max-height"),
            overflowY: readStyleDecl(frame.style, "overflowY", "overflow-y"),
            hadScrolling: Boolean(frame.hasAttribute?.("scrolling")),
            scrolling: frame.getAttribute?.("scrolling") ?? null,
          };
          writeStyleDecl(frame.style, "maxHeight", "max-height", `${capPx}px`, "important");
          writeStyleDecl(frame.style, "height", "height", `${capPx}px`, "important");
          writeStyleDecl(frame.style, "overflowY", "overflow-y", "auto", "important");
          tryCall(() => frame.setAttribute?.("scrolling", "yes"));
          tryCall(() => frame.setAttribute?.(LAYOUT_GUARD_ATTR, "1"));
          st.layoutBreakerTripped = true;
          emitChange();
        }
      },
    };

    if (state.lastHeight > 0 && state.lastHeight <= hostCapPx) {
      state.stableHeight = state.lastHeight;
    }

    const markInteract = (e) => {
      if (e && e.isTrusted === false) return;
      state.lastInteractAt = Date.now();
    };
    frame.addEventListener?.("pointerdown", markInteract, true);
    frame.addEventListener?.("click", markInteract, true);

    if (typeof win.ResizeObserver === "function") {
      try {
        state.ro = new win.ResizeObserver(() => state.check());
        state.ro.observe(frame);
      } catch {}
    }

    st.resizeBreaker = state;
    st.unpatchFrameResize = () => {
      state.ro?.disconnect?.();
      frame.removeEventListener?.("pointerdown", markInteract, true);
      frame.removeEventListener?.("click", markInteract, true);
      if (st.savedFrameBox) {
        const b = st.savedFrameBox;
        st.savedFrameBox = null;
        writeStyleDecl(frame.style, "height", "height", b.height.value, b.height.priority);
        writeStyleDecl(frame.style, "maxHeight", "max-height", b.maxHeight.value, b.maxHeight.priority);
        writeStyleDecl(frame.style, "overflowY", "overflow-y", b.overflowY.value, b.overflowY.priority);
        if (b.hadScrolling && b.scrolling != null) frame.setAttribute?.("scrolling", b.scrolling);
        else frame.removeAttribute?.("scrolling");
      }
      tryCall(() => frame.removeAttribute?.(LAYOUT_GUARD_ATTR));
      st.layoutBreakerTripped = false;
      st.resizeBreaker = null;
    };
  }

  function patchFrameRaf(frame, iwin, idoc, st) {
    if (!prefs.freezeCardAnimations) {
      if (st.unpatchRaf) {
        st.unpatchRaf();
        st.unpatchRaf = null;
      }
      return;
    }
    if ((st.rafPatched && iwin?.requestAnimationFrame === st.rafWrapperFn) || typeof iwin?.requestAnimationFrame !== "function") return;
    if (st.rafPatched) {
      st.unpatchRaf?.();
      st.unpatchRaf = null;
    }

    const origRafDesc = Object.getOwnPropertyDescriptor(iwin, "requestAnimationFrame");
    const origCafDesc = Object.getOwnPropertyDescriptor(iwin, "cancelAnimationFrame");
    const origRaf = iwin.requestAnimationFrame.bind(iwin);
    const origCaf = typeof iwin.cancelAnimationFrame === "function" ? iwin.cancelAnimationFrame.bind(iwin) : null;

    let burstRemaining = RAF_BURST_INITIAL;
    let extBurstRemaining = 8;
    let extWindowStart = Date.now();
    let inRafDepth = 0;
    let heldSeq = 0;
    const heldQueue = new Map();
    const activePromotedIds = new Map();

    const syncHeldCount = () => {
      const prev = st.heldRafCount || 0;
      const next = heldQueue.size;
      st.heldRafCount = next;
      if ((prev === 0) !== (next === 0)) emitChange();
    };

    const runOrigRaf = (cb, promotedFakeId = 0) => {
      const realId = origRaf((ts) => {
        if (promotedFakeId) activePromotedIds.delete(promotedFakeId);
        inRafDepth++;
        try {
          cb(ts);
        } finally {
          inRafDepth--;
        }
      });
      if (promotedFakeId) activePromotedIds.set(promotedFakeId, realId);
      return realId;
    };

    const grantInteractBurst = (e) => {
      if (!prefs.freezeCardAnimations || (e && e.isTrusted === false)) return;
      burstRemaining = Math.max(burstRemaining, RAF_BURST_INTERACT);
      extBurstRemaining = Math.max(extBurstRemaining, 8);
      if (st.resizeBreaker) st.resizeBreaker.lastInteractAt = Date.now();
      if (heldQueue.size === 0) return;
      const queued = Array.from(heldQueue.entries());
      heldQueue.clear();
      syncHeldCount();
      for (const [fakeId, cb] of queued) {
        if (burstRemaining <= 0) {
          heldQueue.set(fakeId, cb);
          syncHeldCount();
          continue;
        }
        burstRemaining--;
        runOrigRaf(cb, fakeId);
      }
    };

    const onVisibilityRestore = () => {
      const curDoc = tryCall(() => frame.contentDocument, null) || idoc;
      if (!prefs.freezeCardAnimations || curDoc.hidden) return;
      grantInteractBurst({ isTrusted: true });
    };

    for (const ev of ["pointerdown", "click", "keydown"]) {
      idoc.addEventListener?.(ev, grantInteractBurst, true);
    }
    idoc.addEventListener?.("visibilitychange", onVisibilityRestore);

    let wrapperFn = null;
    try {
      wrapperFn = function guardedRequestAnimationFrame(cb) {
        if (!prefs.freezeCardAnimations || typeof cb !== "function") {
          return origRaf(cb);
        }
        const now = Date.now();
        if (now - extWindowStart > 200) {
          extWindowStart = now;
          extBurstRemaining = 8;
          // Only refill chained animation burst when no animation loop was already frozen.
          if (heldQueue.size === 0 && inRafDepth === 0) {
            burstRemaining = Math.max(burstRemaining, RAF_BURST_INITIAL);
          }
        }
        // If the frame already navigated (e.g. about:blank -> srcdoc) before onLoad fired, re-bind onto the live Document/Window first.
        const curDoc = tryCall(() => frame.contentDocument, null) || idoc;
        if (curDoc !== idoc) {
          st.unpatchDoc?.();
          st.doc = null;
          st.win = null;
          patchFrameContext(frame, st);
          if (typeof iwin.requestAnimationFrame === "function" && iwin.requestAnimationFrame !== wrapperFn) {
            return iwin.requestAnimationFrame(cb);
          }
          const liveProtoRaf = tryCall(() => iwin.Window?.prototype?.requestAnimationFrame, null);
          if (typeof liveProtoRaf === "function") return liveProtoRaf.call(iwin, cb);
        }
        const isHidden = Boolean(curDoc.hidden);
        if (inRafDepth === 0) {
          // Non-chained external callbacks (ResizeObserver, img.onload, font load, TH auto-height) must never be starved.
          if (extBurstRemaining > 0 || curDoc !== idoc) {
            if (extBurstRemaining > 0) extBurstRemaining--;
            if (burstRemaining > 0) burstRemaining--;
            return runOrigRaf(cb);
          }
        }
        if (!isHidden && burstRemaining > 0) {
          burstRemaining--;
          return runOrigRaf(cb);
        }
        const fakeId = 1073741824 + (++heldSeq);
        heldQueue.set(fakeId, cb);
        syncHeldCount();
        return fakeId;
      };
      Object.defineProperty(iwin, "requestAnimationFrame", {
        configurable: true,
        writable: true,
        value: wrapperFn,
      });
    } catch {
      for (const ev of ["pointerdown", "click", "keydown"]) {
        idoc.removeEventListener?.(ev, grantInteractBurst, true);
      }
      idoc.removeEventListener?.("visibilitychange", onVisibilityRestore);
      return;
    }

    if (origCaf) {
      try {
        Object.defineProperty(iwin, "cancelAnimationFrame", {
          configurable: true,
          writable: true,
          value: function guardedCancelAnimationFrame(id) {
            if (heldQueue.has(id)) {
              heldQueue.delete(id);
              syncHeldCount();
              return;
            }
            if (activePromotedIds.has(id)) {
              const realId = activePromotedIds.get(id);
              activePromotedIds.delete(id);
              origCaf(realId);
              return;
            }
            origCaf(id);
          },
        });
      } catch {}
    }

    st.rafPatched = true;
    st.rafWrapperFn = wrapperFn;
    st.unpatchRaf = () => {
      st.rafPatched = false;
      st.rafWrapperFn = null;
      for (const ev of ["pointerdown", "click", "keydown"]) {
        idoc.removeEventListener?.(ev, grantInteractBurst, true);
      }
      idoc.removeEventListener?.("visibilitychange", onVisibilityRestore);
      if (origRafDesc) {
        try { Object.defineProperty(iwin, "requestAnimationFrame", origRafDesc); } catch {}
      } else {
        try { delete iwin.requestAnimationFrame; } catch {}
      }
      if (origCafDesc) {
        try { Object.defineProperty(iwin, "cancelAnimationFrame", origCafDesc); } catch {}
      } else {
        try { delete iwin.cancelAnimationFrame; } catch {}
      }
      const pending = Array.from(heldQueue.values());
      heldQueue.clear();
      activePromotedIds.clear();
      st.heldRafCount = 0;
      if (!disposed && frame.isConnected && !prefs.freezeCardAnimations) {
        for (const cb of pending) {
          tryCall(() => origRaf(cb));
        }
      }
    };
    st.cleanupFns?.push(st.unpatchRaf);
  }

  function patchFrameTimers(frame, iwin, idoc, st) {
    if (!prefs.freezeCardAnimations) {
      if (st.unpatchTimers) {
        st.unpatchTimers();
        st.unpatchTimers = null;
      }
      return;
    }
    if (st.timersPatched || !iwin || !idoc) return;

    const origSiDesc = Object.getOwnPropertyDescriptor(iwin, "setInterval");
    const origCiDesc = Object.getOwnPropertyDescriptor(iwin, "clearInterval");
    const rawSi = typeof iwin.setInterval === "function" ? iwin.setInterval : null;
    const rawCi = typeof iwin.clearInterval === "function" ? iwin.clearInterval : null;
    if (!rawSi || !rawCi) return;
    if (origSiDesc && origSiDesc.configurable === false) return;
    if (origCiDesc && origCiDesc.configurable === false) return;

    const origSi = rawSi.bind(iwin);
    const origCi = rawCi.bind(iwin);
    const FAST_INTERVAL_THRESHOLD_MS = 180;
    const FAST_MAX_IDLE_TICKS = 120;
    const SLOW_GRACE_MS = 2500;
    const INTERACT_GRACE_MS = 4000;

    let activeUntil = Date.now() + SLOW_GRACE_MS;
    let nextVirtualId = 1073741824;
    const entries = new Map();

    const syncHeldTimers = () => {
      let n = 0;
      for (const e of entries.values()) {
        if (e.paused && !e.cleared) n++;
      }
      st.heldTimerCount = n;
    };

    const pauseEntry = (e) => {
      if (!e || e.cleared || e.paused) return;
      if (e.realId !== null) {
        tryCall(() => origCi(e.realId));
        e.realId = null;
      }
      e.paused = true;
      syncHeldTimers();
    };

    const startEntry = (e) => {
      if (!e || e.cleared) return;
      e.paused = false;
      if (e.realId === null) {
        e.realId = origSi(e.runner, e.delay);
      }
      syncHeldTimers();
    };

    const wakeTimers = (runCatchup = false) => {
      activeUntil = Math.max(activeUntil, Date.now() + INTERACT_GRACE_MS);
      if (idoc.hidden) return;
      for (const e of entries.values()) {
        if (e.cleared) continue;
        e.idleTicks = 0;
        if (e.paused) {
          startEntry(e);
          if (runCatchup && typeof e.fn === "function") {
            tryCall(() => e.fn(...e.args));
          }
        }
      }
    };

    const onInteract = () => wakeTimers(false);
    const onVisChange = () => {
      if (!idoc.hidden) {
        wakeTimers(true);
      } else {
        for (const e of entries.values()) pauseEntry(e);
      }
    };

    for (const ev of ["pointerdown", "click", "keydown", "touchstart"]) {
      idoc.addEventListener?.(ev, onInteract, true);
    }
    idoc.addEventListener?.("visibilitychange", onVisChange);

    try {
      Object.defineProperty(iwin, "setInterval", {
        configurable: true,
        writable: true,
        value: function guardedSetInterval(fn, delay, ...args) {
          if (!prefs.freezeCardAnimations || typeof fn !== "function") {
            return origSi(fn, delay, ...args);
          }
          const ms = Math.max(0, Number(delay) || 0);
          activeUntil = Math.max(activeUntil, Date.now() + SLOW_GRACE_MS);
          const entry = {
            id: ++nextVirtualId,
            fn,
            args,
            delay: ms,
            realId: null,
            paused: false,
            cleared: false,
            totalTicks: 0,
            idleTicks: 0,
            runner: null,
          };
          entry.runner = () => {
            if (entry.cleared) return;
            if (!prefs.freezeCardAnimations || disposed || !frame.isConnected) {
              if (!prefs.freezeCardAnimations && entry.paused) startEntry(entry);
              return;
            }
            if (idoc.hidden) {
              pauseEntry(entry);
              return;
            }
            const now = Date.now();
            entry.totalTicks++;
            const isFast = entry.delay < FAST_INTERVAL_THRESHOLD_MS;
            const withinGrace = now <= activeUntil;
            const allowIdleFast = isFast && entry.idleTicks < FAST_MAX_IDLE_TICKS;
            if (!withinGrace && entry.totalTicks > 1 && !allowIdleFast) {
              pauseEntry(entry);
              return;
            }
            if (withinGrace) entry.idleTicks = 0;
            else entry.idleTicks++;
            tryCall(() => entry.fn(...entry.args));
            if (
              prefs.freezeCardAnimations &&
              !entry.cleared &&
              Date.now() > activeUntil &&
              (!isFast || entry.idleTicks >= FAST_MAX_IDLE_TICKS)
            ) {
              pauseEntry(entry);
            }
          };
          entry.realId = origSi(entry.runner, ms);
          entries.set(entry.id, entry);
          return entry.id;
        },
      });

      Object.defineProperty(iwin, "clearInterval", {
        configurable: true,
        writable: true,
        value: function guardedClearInterval(id) {
          const e = entries.get(id);
          if (e) {
            e.cleared = true;
            if (e.realId !== null) {
              tryCall(() => origCi(e.realId));
              e.realId = null;
            }
            entries.delete(id);
            syncHeldTimers();
            return;
          }
          return origCi(id);
        },
      });
    } catch {
      for (const ev of ["pointerdown", "click", "keydown", "touchstart"]) {
        idoc.removeEventListener?.(ev, onInteract, true);
      }
      idoc.removeEventListener?.("visibilitychange", onVisChange);
      return;
    }

    st.timersPatched = true;
    st.heldTimerCount = 0;
    st.wakeTimers = wakeTimers;
    st.unpatchTimers = () => {
      st.timersPatched = false;
      st.wakeTimers = null;
      st.heldTimerCount = 0;
      for (const ev of ["pointerdown", "click", "keydown", "touchstart"]) {
        idoc.removeEventListener?.(ev, onInteract, true);
      }
      idoc.removeEventListener?.("visibilitychange", onVisChange);
      if (origSiDesc) {
        try { Object.defineProperty(iwin, "setInterval", origSiDesc); } catch {}
      } else {
        try { delete iwin.setInterval; } catch {}
      }
      if (origCiDesc) {
        try { Object.defineProperty(iwin, "clearInterval", origCiDesc); } catch {}
      } else {
        try { delete iwin.clearInterval; } catch {}
      }
      for (const e of entries.values()) {
        if (e.realId !== null) {
          tryCall(() => origCi(e.realId));
          e.realId = null;
        }
        if (!e.cleared && !disposed && frame.isConnected && !prefs.freezeCardAnimations && typeof e.fn === "function") {
          tryCall(() => origSi(e.fn, e.delay, ...e.args));
        }
      }
      entries.clear();
    };
    st.cleanupFns?.push(st.unpatchTimers);
  }

  function patchFrameWaapi(iwin, st) {
    if (!prefs.freezeCardAnimations) {
      if (st.unpatchWaapi) {
        st.unpatchWaapi();
        st.unpatchWaapi = null;
      }
      return;
    }
    const proto = iwin?.Element?.prototype;
    if (st.waapiPatched || !proto) return;
    const origAnimateDesc = Object.getOwnPropertyDescriptor(proto, "animate");
    if (!origAnimateDesc || typeof origAnimateDesc.value !== "function" || origAnimateDesc.configurable === false) return;
    const origFn = origAnimateDesc.value;

    try {
      Object.defineProperty(proto, "animate", {
        configurable: true,
        writable: origAnimateDesc.writable !== false,
        enumerable: origAnimateDesc.enumerable,
        value: function guardedFrameAnimate(keyframes, options) {
          const anim = origFn.call(this, keyframes, options);
          if (prefs.freezeCardAnimations && anim) {
            const iters = typeof options === "number" ? options : options?.iterations;
            if (iters === Infinity || isInfiniteAnimation(anim)) {
              tryCall(() => anim.pause?.());
              if (anim.playState === "paused") pausedAnimations.add(anim);
            }
          }
          return anim;
        },
      });
    } catch {
      return;
    }

    st.waapiPatched = true;
    st.unpatchWaapi = () => {
      st.waapiPatched = false;
      try {
        Object.defineProperty(proto, "animate", origAnimateDesc);
      } catch {}
    };
    st.cleanupFns?.push(st.unpatchWaapi);
  }

  function freezeFrameInfiniteCssRules(idoc, st) {
    if (!prefs.freezeCardAnimations || !idoc) return;
    if (!st.animSavedStyles) st.animSavedStyles = [];
    if (!st.patchedAnimOwners) st.patchedAnimOwners = new WeakSet();

    const collectInfinite = (rules, out, stateRef) => {
      if (!rules) return;
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (!rule) continue;
        if (rule.style) {
          const iter = readStyleDecl(rule.style, "animationIterationCount", "animation-iteration-count").value.trim().toLowerCase();
          const anim = readStyleDecl(rule.style, "animation", "animation").value;
          const isInf = iter === "infinite" || /\binfinite\b/i.test(anim);
          if (isInf) {
            stateRef.hasInfinite = true;
            out.infiniteRules.push(rule);
          } else {
            const ps = readStyleDecl(rule.style, "animationPlayState", "animation-play-state").value.trim().toLowerCase();
            if (ps === "running" && (!iter || iter === "infinite")) {
              out.runningRules.push(rule);
            }
          }
        }
        const nested = tryCall(() => rule.cssRules, null);
        if (nested && nested.length) collectInfinite(nested, out, stateRef);
      }
    };

    const sheets = tryCall(() => Array.from(idoc.styleSheets || []), []);
    for (const sheet of sheets) {
      let rules;
      try { rules = sheet?.cssRules; } catch { continue; }
      if (!rules) continue;
      const bucket = { infiniteRules: [], runningRules: [] };
      const stateRef = { hasInfinite: false };
      collectInfinite(rules, bucket, stateRef);
      const targets = stateRef.hasInfinite ? [...bucket.infiniteRules, ...bucket.runningRules] : bucket.infiniteRules;
      for (const rule of targets) {
        if (st.patchedAnimOwners.has(rule)) continue;
        const { value, priority } = readStyleDecl(rule.style, "animationPlayState", "animation-play-state");
        st.animSavedStyles.push({ style: rule.style, value, priority });
        st.patchedAnimOwners.add(rule);
        writeStyleDecl(rule.style, "animationPlayState", "animation-play-state", "paused", "important");
      }
    }

    if (!st.unpatchAnimRules) {
      st.unpatchAnimRules = () => {
        const saved = st.animSavedStyles?.splice(0) || [];
        for (let i = saved.length - 1; i >= 0; i--) {
          const item = saved[i];
          writeStyleDecl(item.style, "animationPlayState", "animation-play-state", item.value, item.priority);
        }
        st.patchedAnimOwners = new WeakSet();
      };
      st.cleanupFns?.push(st.unpatchAnimRules);
    }
  }

  function reduceFrameEffects(idoc, st) {
    if (!prefs.reduceCardEffects || !idoc) return;
    queueEffectJob(st, () => {
      if (st.doc !== idoc || !prefs.reduceCardEffects) return;
      applyFrameEffects(idoc, st);
    });
  }

  function applyFrameEffects(idoc, st) {
    if (!prefs.reduceCardEffects || !idoc) return;
    st.effectsSavedStyles ||= [];
    st.patchedEffectOwners ||= new WeakSet();
    st.frameShadows ||= new Set();
    st.applyingEffects = true;
    try {
      const styleTarget = idoc.head || idoc.documentElement;
      if (styleTarget) {
        let styleEl = idoc.querySelector?.(`[${FRAME_STYLE_ATTR}="effects"]`);
        if (!styleEl) {
          styleEl = idoc.createElement("style");
          styleEl.setAttribute(FRAME_STYLE_ATTR, "effects");
          styleEl.textContent = "*,*::before,*::after{backdrop-filter:none !important;-webkit-backdrop-filter:none !important;}";
          styleTarget.appendChild(styleEl);
        } else if (styleEl.parentElement && styleEl.parentElement !== styleTarget) {
          styleTarget.appendChild(styleEl);
        }
      }
      patchScopedEffects(idoc, st.effectsSavedStyles, st.patchedEffectOwners, idoc.styleSheets, st.win, 320);
      const frameEls = collectSubtreeElements(idoc.documentElement || idoc, 320);
      for (const el of frameEls) {
        if (el?.shadowRoot) {
          st.frameShadows.add(el.shadowRoot);
          if (!el.shadowRoot.querySelector?.(`[${FRAME_STYLE_ATTR}="effects"]`)) {
            const s = idoc.createElement("style");
            s.setAttribute(FRAME_STYLE_ATTR, "effects");
            s.textContent = "*,*::before,*::after{backdrop-filter:none !important;-webkit-backdrop-filter:none !important;}";
            tryCall(() => el.shadowRoot.appendChild(s));
          }
          patchScopedEffects(el.shadowRoot, st.effectsSavedStyles, st.patchedEffectOwners, el.shadowRoot.styleSheets, st.win, 160);
        }
      }
      st.effectsPatched = true;
    } finally {
      st.applyingEffects = false;
    }
    if (!st.unpatchEffects) {
      st.unpatchEffects = () => {
        st.effectsPatched = false;
        st.applyingEffects = true;
        try {
          restoreSavedStyleList(st.effectsSavedStyles);
          st.patchedEffectOwners = null;
          tryCall(() => idoc.querySelectorAll?.(`[${FRAME_STYLE_ATTR}="effects"]`)?.forEach((el) => el.remove()));
          if (st.frameShadows) {
            for (const sr of st.frameShadows) {
              tryCall(() => sr.querySelectorAll?.(`[${FRAME_STYLE_ATTR}="effects"]`)?.forEach((el) => el.remove()));
            }
            st.frameShadows.clear();
          }
        } finally {
          st.applyingEffects = false;
        }
      };
      st.cleanupFns?.push(st.unpatchEffects);
    }
  }

  function cleanupFrameState(frame) {
    const st = frameStates.get(frame);
    if (!st) return;
    frameStates.delete(frame);
    effectJobs.delete(st);
    tryCall(() => st.onDetach?.());
  }

  function patchFrameContext(frame, st) {
    const idoc = tryCall(() => frame.contentDocument, null);
    const iwin = tryCall(() => frame.contentWindow, null);
    if (!idoc || !iwin) return;

    const rootReplaced = Boolean(
      st.doc === idoc &&
      st.observedRoot &&
      idoc.documentElement &&
      st.observedRoot !== idoc.documentElement
    );
    if ((st.doc && st.doc !== idoc) || rootReplaced) {
      // Document inside iframe navigated/rebuilt (e.g. about:blank -> srcdoc, or document.open()).
      st.unpatchDoc?.();
      st.doc = null;
      st.win = null;
      st.observedRoot = null;
    }

    const docAlreadyBound = st.doc === idoc && st.win === iwin;
    st.doc = idoc;
    st.win = iwin;
    st.observedRoot = idoc.documentElement || st.observedRoot || null;

    const cleanupFns = docAlreadyBound ? st.cleanupFns : [];
    if (!docAlreadyBound) {
      st.cleanupFns = cleanupFns;
      const frameAudioListener = (e) => onCaptureAudioEvent(e);
      const frameAnimListener = (e) => onCaptureAnimationStart(idoc.documentElement || idoc, false, e);
      for (const ev of ["play", "playing", "loadstart"]) {
        idoc.addEventListener?.(ev, frameAudioListener, true);
      }
      idoc.addEventListener?.("animationstart", frameAnimListener, true);

      const onDomReady = () => {
        if (!disposed && anyEnabled() && frame.isConnected) {
          patchFrameContext(frame, st);
        }
      };
      if (idoc.readyState === "loading") {
        idoc.addEventListener?.("DOMContentLoaded", onDomReady, { once: true });
      }

      const frameProto = iwin.Element?.prototype;
      const origFrameShadowDesc = frameProto ? Object.getOwnPropertyDescriptor(frameProto, "attachShadow") : null;
      if (origFrameShadowDesc && typeof origFrameShadowDesc.value === "function" && origFrameShadowDesc.configurable !== false) {
        const origAttachShadow = origFrameShadowDesc.value;
        try {
          Object.defineProperty(frameProto, "attachShadow", {
            configurable: true,
            writable: origFrameShadowDesc.writable !== false,
            enumerable: origFrameShadowDesc.enumerable,
            value: function guardedFrameAttachShadow(init) {
              const sr = origAttachShadow.call(this, init);
              if (sr && !disposed && anyEnabled() && frame.isConnected) {
                st.frameShadows ||= new Set();
                st.frameShadows.add(sr);
                queueMicrotask(() => {
                  if (disposed || !anyEnabled() || !frame.isConnected) return;
                  if (prefs.reduceCardEffects) reduceFrameEffects(idoc, st);
                  if (prefs.blockCardAudio) scanAudioSubtree(sr, true);
                  if (prefs.freezeCardAnimations) scheduleAnimationScan();
                });
              }
              return sr;
            },
          });
          cleanupFns.push(() => {
            try { Object.defineProperty(frameProto, "attachShadow", origFrameShadowDesc); } catch {}
          });
        } catch {}
      }

      const origDocOpenDesc = Object.getOwnPropertyDescriptor(idoc, "open");
      const protoDocOpen = tryCall(() => idoc.open, null);
      if (typeof protoDocOpen === "function") {
        try {
          Object.defineProperty(idoc, "open", {
            configurable: true,
            writable: true,
            value: function guardedDocOpen(...args) {
              const res = protoDocOpen.apply(this, args);
              if (!disposed && anyEnabled() && frame.isConnected) {
                queueMicrotask(() => {
                  if (!disposed && anyEnabled() && frame.isConnected) patchFrameContext(frame, st);
                });
                if (!st.reopenTimer) {
                  st.reopenTimer = win.setTimeout(() => {
                    st.reopenTimer = null;
                    if (!disposed && anyEnabled() && frame.isConnected) patchFrameContext(frame, st);
                  }, 40);
                }
              }
              return res;
            },
          });
          cleanupFns.push(() => {
            if (origDocOpenDesc) {
              try { Object.defineProperty(idoc, "open", origDocOpenDesc); } catch {}
            } else {
              try { delete idoc.open; } catch {}
            }
          });
        } catch {}
      }

      const frameMo = win.MutationObserver
        ? new win.MutationObserver((records) => {
            let needAnim = false;
            let needLayout = false;
            let needEffects = false;
            for (const m of records) {
              if (m.type === "attributes") {
                if (prefs.blockCardAudio && (m.target.nodeName === "AUDIO" || m.target.nodeName === "SOURCE")) {
                  if (!m.target.hasAttribute?.(AUDIO_BLOCKED_ATTR) || m.target.hasAttribute?.("src") || m.target.hasAttribute?.("autoplay")) {
                    scanAudioSubtree(m.target);
                  }
                } else {
                  if (prefs.freezeCardAnimations && (m.attributeName === "class" || m.attributeName === "style")) {
                    needAnim = true;
                  }
                  if (prefs.stabilizeCardLayout && m.attributeName === "style") {
                    needLayout = true;
                  }
                  if (prefs.reduceCardEffects && !st.applyingEffects && (m.attributeName === "style" || m.attributeName === "class")) {
                    if (m.attributeName === "style") st.patchedEffectOwners?.delete?.(m.target);
                    needEffects = true;
                  }
                }
                continue;
              }
              if (prefs.reduceCardEffects && !st.applyingEffects) {
                for (const rem of m.removedNodes) {
                  if (rem?.nodeType !== 1) continue;
                  if (rem.getAttribute?.(FRAME_STYLE_ATTR) === "effects" || rem.querySelector?.(`[${FRAME_STYLE_ATTR}="effects"]`)) {
                    needEffects = true;
                    break;
                  }
                }
              }
              for (const n of m.addedNodes) {
                if (n?.nodeType !== 1) continue;
                if (n.hasAttribute?.(FRAME_STYLE_ATTR)) continue;
                if (prefs.blockCardAudio) scanAudioSubtree(n);
                if (prefs.freezeCardAnimations) {
                  needAnim = true;
                  if (n.nodeName === "STYLE") freezeFrameInfiniteCssRules(idoc, st);
                }
                if (prefs.stabilizeCardLayout) needLayout = true;
                if (prefs.reduceCardEffects && !st.applyingEffects) needEffects = true;
              }
            }
            if (needAnim) scheduleAnimationScan();
            if (needLayout) stabilizeFrameLayout(idoc, st);
            if (needEffects) reduceFrameEffects(idoc, st);
          })
        : null;
      if (frameMo && (idoc.documentElement || idoc.body)) {
        frameMo.observe(idoc.documentElement || idoc.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["src", "srcset", "autoplay", "style", "class"],
        });
      }

      st.unpatchDoc = () => {
        if (st.reopenTimer) {
          win.clearTimeout(st.reopenTimer);
          st.reopenTimer = null;
        }
        if (st.pendingSrcdocTimer) {
          win.clearTimeout(st.pendingSrcdocTimer);
          st.pendingSrcdocTimer = null;
        }
        idoc.removeEventListener?.("DOMContentLoaded", onDomReady);
        for (const fn of cleanupFns.splice(0)) tryCall(fn);
        for (const ev of ["play", "playing", "loadstart"]) {
          idoc.removeEventListener?.(ev, frameAudioListener, true);
        }
        idoc.removeEventListener?.("animationstart", frameAnimListener, true);
        frameMo?.disconnect();
        idoc.querySelectorAll?.(`[${FRAME_STYLE_ATTR}]`)?.forEach((el) => el.remove());
      };
    }

    // Apply or remove audio patches in this iframe context.
    if (prefs.blockCardAudio) {
      if (!st.audioPatched) {
        st.audioPatched = true;
        const origAudioFn = typeof iwin.Audio === "function" ? iwin.Audio : null;
        const origAudioDesc = Object.getOwnPropertyDescriptor(iwin, "Audio");
        const origAcDesc = Object.getOwnPropertyDescriptor(iwin, "AudioContext");
        const origWacDesc = Object.getOwnPropertyDescriptor(iwin, "webkitAudioContext");
        const origCreateDesc = Object.getOwnPropertyDescriptor(idoc, "createElement");
        const origCreateFn = typeof idoc.createElement === "function" ? idoc.createElement.bind(idoc) : null;
        const audioProto = iwin.HTMLAudioElement?.prototype;
        const mediaProto = iwin.HTMLMediaElement?.prototype;
        const iHtmlProto = audioProto && Object.prototype.hasOwnProperty.call(audioProto, "play")
          ? audioProto
          : (mediaProto || audioProto);
        const origFramePlayDesc = iHtmlProto ? Object.getOwnPropertyDescriptor(iHtmlProto, "play") : null;

        const bumpCount = () => { blockedJsAudioCount++; };
        try {
          Object.defineProperty(iwin, "Audio", {
            configurable: true,
            writable: true,
            value: createSilentHtmlAudioConstructor(bumpCount, {
              isBlocked: () => prefs.blockCardAudio,
              getOrigCtor: () => origAudioFn,
              registerStub: (ctrl) => lazyAudioStubs.add(ctrl),
            }),
          });
        } catch {}
        try {
          const SilentAC = createSilentAudioContextClass(bumpCount);
          if ("AudioContext" in iwin) {
            Object.defineProperty(iwin, "AudioContext", { configurable: true, writable: true, value: SilentAC });
          }
          if ("webkitAudioContext" in iwin) {
            Object.defineProperty(iwin, "webkitAudioContext", { configurable: true, writable: true, value: SilentAC });
          }
        } catch {}
        if (origCreateFn) {
          try {
            Object.defineProperty(idoc, "createElement", {
              configurable: true,
              writable: true,
              value: function guardedFrameCreateElement(tagName, options) {
                const el = origCreateFn(tagName, options);
                if (prefs.blockCardAudio && String(tagName || "").toLowerCase() === "audio" && el) {
                  guardDetachedAudioInstance(el, el.setAttribute);
                }
                return el;
              },
            });
          } catch {}
        }
        if (origFramePlayDesc && typeof origFramePlayDesc.value === "function" && origFramePlayDesc.configurable !== false) {
          const origPlay = origFramePlayDesc.value;
          try {
            Object.defineProperty(iHtmlProto, "play", {
              configurable: true,
              writable: origFramePlayDesc.writable !== false,
              enumerable: origFramePlayDesc.enumerable,
              value: function guardedFramePlay(...args) {
                if (prefs.blockCardAudio && this?.nodeName === "AUDIO") {
                  neutralizeAudioElement(this, true);
                  return Promise.resolve();
                }
                return origPlay.apply(this, args);
              },
            });
          } catch {}
        }

        const restoreAudioPatches = () => {
          st.audioPatched = false;
          if (origAudioDesc) try { Object.defineProperty(iwin, "Audio", origAudioDesc); } catch {}
          else try { delete iwin.Audio; } catch {}
          if (origAcDesc) try { Object.defineProperty(iwin, "AudioContext", origAcDesc); } catch {}
          else try { delete iwin.AudioContext; } catch {}
          if (origWacDesc) try { Object.defineProperty(iwin, "webkitAudioContext", origWacDesc); } catch {}
          else try { delete iwin.webkitAudioContext; } catch {}
          if (origCreateDesc) try { Object.defineProperty(idoc, "createElement", origCreateDesc); } catch {}
          else try { delete idoc.createElement; } catch {}
          if (origFramePlayDesc && iHtmlProto) try { Object.defineProperty(iHtmlProto, "play", origFramePlayDesc); } catch {}
          idoc.querySelectorAll?.(`[${FRAME_STYLE_ATTR}="audio"]`)?.forEach((el) => el.remove());
        };
        st.unpatchAudio = restoreAudioPatches;
        cleanupFns.push(restoreAudioPatches);
      }

      const styleTarget = idoc.head || idoc.documentElement;
      if (styleTarget && !idoc.querySelector?.(`[${FRAME_STYLE_ATTR}="audio"]`)) {
        const styleEl = idoc.createElement("style");
        styleEl.setAttribute(FRAME_STYLE_ATTR, "audio");
        styleEl.textContent = `audio[${AUDIO_BLOCKED_ATTR}]{opacity:.45 !important;pointer-events:none !important;}`;
        styleTarget.appendChild(styleEl);
      }
      scanAudioSubtree(idoc.documentElement || idoc, true);
    } else if (st.unpatchAudio) {
      st.unpatchAudio();
      st.unpatchAudio = null;
    }

    const isPendingSrcdocPlaceholder = Boolean(
      tryCall(() => frame.hasAttribute?.("srcdoc"), false) &&
      tryCall(() => String(idoc.URL || ""), "") === "about:blank"
    );

    if (prefs.freezeCardAnimations && !isPendingSrcdocPlaceholder) {
      patchFrameRaf(frame, iwin, idoc, st);
      patchFrameTimers(frame, iwin, idoc, st);
      patchFrameWaapi(iwin, st);
      freezeFrameInfiniteCssRules(idoc, st);
      scanAnimationsInFrameDoc(idoc);
    } else if (!prefs.freezeCardAnimations) {
      if (st.unpatchRaf) {
        st.unpatchRaf();
        st.unpatchRaf = null;
      }
      if (st.unpatchTimers) {
        st.unpatchTimers();
        st.unpatchTimers = null;
      }
      if (st.unpatchWaapi) {
        st.unpatchWaapi();
        st.unpatchWaapi = null;
      }
      if (st.unpatchAnimRules) {
        st.unpatchAnimRules();
        st.unpatchAnimRules = null;
      }
    }

    if (prefs.stabilizeCardLayout) {
      stabilizeFrameLayout(idoc, st);
    } else if (st.unpatchLayout) {
      st.unpatchLayout();
      st.unpatchLayout = null;
    }

    if (prefs.reduceCardEffects) {
      reduceFrameEffects(idoc, st);
    } else if (st.unpatchEffects) {
      st.unpatchEffects();
      st.unpatchEffects = null;
    }

    if (isPendingSrcdocPlaceholder && !st.pendingSrcdocTimer && win?.setTimeout) {
      st.pendingSrcdocTimer = win.setTimeout(() => {
        st.pendingSrcdocTimer = null;
        if (!disposed && anyEnabled() && frame.isConnected) {
          patchFrameContext(frame, st);
        }
      }, 60);
    }
  }

  function trackIframe(frame) {
    if (!frame || frame.nodeName !== "IFRAME") return;
    let st = frameStates.get(frame);
    if (!st) {
      const onLoad = () => {
        if (!disposed && anyEnabled() && frame.isConnected) {
          ensureFrameResizeBreaker(frame, st);
          patchFrameContext(frame, st);
        }
      };
      frame.addEventListener?.("load", onLoad);
      st = {
        doc: null,
        win: null,
        audioPatched: false,
        rafPatched: false,
        timersPatched: false,
        waapiPatched: false,
        effectsPatched: false,
        heldRafCount: 0,
        heldTimerCount: 0,
        wakeTimers: null,
        layoutFixCount: 0,
        layoutBreakerTripped: false,
        unpatchAudio: null,
        unpatchRaf: null,
        unpatchTimers: null,
        unpatchWaapi: null,
        unpatchLayout: null,
        unpatchEffects: null,
        unpatchFrameResize: null,
        unpatchDoc: null,
        cleanupFns: [],
        onDetach() {
          frame.removeEventListener?.("load", onLoad);
          st.unpatchFrameResize?.();
          st.unpatchFrameResize = null;
          st.unpatchDoc?.();
          st.doc = null;
          st.win = null;
        },
      };
      frameStates.set(frame, st);
    }
    ensureFrameResizeBreaker(frame, st);
    patchFrameContext(frame, st);
  }

  function scanSubtreeIframes(root) {
    if (!root) return;
    if (root.nodeName === "IFRAME") trackIframe(root);
    const frames = tryCall(() => root.querySelectorAll?.("iframe") || [], []);
    for (const f of frames) trackIframe(f);
  }

  function onChatAudioEvent(e) {
    onCaptureAudioEvent(e);
  }

  function onChatAnimStart(e) {
    onCaptureAnimationStart(chatEl, true, e);
  }

  function onDocOverlayAnimStart(e) {
    if (!prefs.freezeCardAnimations || !e?.target) return;
    if (isInsideChatOrShadow(e.target)) return;
    const overlay = findEscapedOverlayAncestor(e.target);
    if (!overlay) return;
    if (!hostOverlayRoots.has(overlay)) {
      hostOverlayRoots.add(overlay);
      syncOverlayEffects(overlay);
    }
    onCaptureAnimationStart(null, false, e);
  }

  let pendingBodyOverlayChecks = new Set();
  let pendingBodyOverlayTimer = null;

  function flushPendingBodyOverlayChecks() {
    pendingBodyOverlayTimer = null;
    if (disposed || (!prefs.freezeCardAnimations && !prefs.reduceCardEffects)) {
      pendingBodyOverlayChecks.clear();
      return;
    }
    const batch = Array.from(pendingBodyOverlayChecks);
    pendingBodyOverlayChecks.clear();
    let found = false;
    for (const el of batch) {
      if (!el?.isConnected || el.parentElement !== doc?.body) continue;
      if (isHostEscapedOverlayRoot(el, true)) {
        hostOverlayRoots.add(el);
        syncOverlayEffects(el);
        found = true;
      }
    }
    if (found && prefs.freezeCardAnimations) scheduleAnimationScan();
  }

  function queueBodyOverlayCheck(el) {
    if (!el || isNativeOrExcludedHostRoot(el)) return;
    pendingBodyOverlayChecks.add(el);
    if (pendingBodyOverlayTimer != null) return;
    if (typeof win.setTimeout === "function") {
      pendingBodyOverlayTimer = win.setTimeout(flushPendingBodyOverlayChecks, 80);
    }
  }

  function detachBodyObserver() {
    if (pendingBodyOverlayTimer != null) {
      win.clearTimeout?.(pendingBodyOverlayTimer);
      pendingBodyOverlayTimer = null;
    }
    pendingBodyOverlayChecks.clear();
    bodyObserver?.disconnect();
    bodyObserver = null;
    rootObserver?.disconnect();
    rootObserver = null;
    if (docAnimListenerBound) {
      doc?.removeEventListener?.("animationstart", onDocOverlayAnimStart, true);
      docAnimListenerBound = false;
    }
    cleanupAllOverlayShadows();
  }

  function syncBodyObserver() {
    const needHostObs = Boolean(!disposed && (prefs.blockCardAudio || prefs.freezeCardAnimations || prefs.reduceCardEffects));
    if (!needHostObs || !doc?.body) {
      detachBodyObserver();
      return;
    }
    if (prefs.freezeCardAnimations) {
      if (!docAnimListenerBound && doc?.addEventListener) {
        doc.addEventListener("animationstart", onDocOverlayAnimStart, true);
        docAnimListenerBound = true;
      }
    } else if (docAnimListenerBound) {
      doc?.removeEventListener?.("animationstart", onDocOverlayAnimStart, true);
      docAnimListenerBound = false;
    }
    if (!prefs.freezeCardAnimations && !prefs.reduceCardEffects) {
      cleanupAllOverlayShadows();
    }
    if (prefs.blockCardAudio) scanHostEscapedAudios();
    if (prefs.freezeCardAnimations) scanHostEscapedOverlays();
    else if (prefs.reduceCardEffects) queueEffectJob(overlayScanKey, scanHostEscapedOverlays, true);
    if (!bodyObserver && win.MutationObserver) {
      bodyObserver = new win.MutationObserver((records) => {
        for (const m of records) {
          for (const add of m.addedNodes) {
            if (add?.nodeType !== 1) continue;
            if (prefs.blockCardAudio && add.nodeName === "AUDIO") guardEscapedHostAudio(add);
            if (prefs.freezeCardAnimations || prefs.reduceCardEffects) {
              // Fast path avoids synchronous getComputedStyle inside MutationObserver
              // microtasks (which forced multi-second layouts during ST autocomplete).
              if (isHostEscapedOverlayRoot(add, false)) {
                hostOverlayRoots.add(add);
                syncOverlayEffects(add);
                if (prefs.freezeCardAnimations) scheduleAnimationScan();
              } else if (prefs.freezeCardAnimations && !isNativeOrExcludedHostRoot(add)) {
                queueBodyOverlayCheck(add);
              }
            }
          }
        }
      });
      bodyObserver.observe(doc.body, { childList: true });
    }
    if (!rootObserver && win.MutationObserver && doc.documentElement) {
      rootObserver = new win.MutationObserver((records) => {
        for (const m of records) {
          for (const add of m.addedNodes) {
            if (add?.nodeType !== 1) continue;
            if ((prefs.freezeCardAnimations || prefs.reduceCardEffects) && isHostEscapedOverlayRoot(add, false)) {
              hostOverlayRoots.add(add);
              syncOverlayEffects(add);
              if (prefs.freezeCardAnimations) scheduleAnimationScan();
            }
          }
        }
      });
      rootObserver.observe(doc.documentElement, { childList: true });
    }
  }

  function detachChat() {
    resetHostEffectWork();
    restoreSavedStyleList(hostEffectsSavedStyles);
    patchedHostEffectOwners = new WeakSet();
    chatObserver?.disconnect();
    chatObserver = null;
    detachBodyObserver();
    cleanupAllChatShadows();
    if (chatEl) {
      for (const ev of ["play", "playing", "loadstart"]) {
        chatEl.removeEventListener?.(ev, onChatAudioEvent, true);
      }
      chatEl.removeEventListener?.("animationstart", onChatAnimStart, true);
    }
    for (const frame of Array.from(frameStates.keys())) {
      cleanupFrameState(frame);
    }
    chatEl = null;
  }

  function syncChat() {
    if (disposed || !anyEnabled()) {
      detachChat();
      ensureHostStyle();
      uninstallHostAudioPlayHook();
      uninstallTavernHelperAudioHook();
      uninstallHostWaapiHook();
      uninstallHostAttachShadowHook();
      return;
    }

    ensureHostStyle();
    installHostAttachShadowHook();
    if (prefs.blockCardAudio) {
      installHostAudioPlayHook();
      installTavernHelperAudioHook();
    } else {
      uninstallHostAudioPlayHook();
      uninstallTavernHelperAudioHook();
    }
    if (prefs.freezeCardAnimations) installHostWaapiHook();
    else uninstallHostWaapiHook();

    syncBodyObserver();

    const nextChat = doc?.getElementById?.("chat") || null;
    if (chatEl !== nextChat) {
      detachChat();
      syncBodyObserver();
      chatEl = nextChat;
      if (chatEl) {
        for (const ev of ["play", "playing", "loadstart"]) {
          chatEl.addEventListener?.(ev, onChatAudioEvent, true);
        }
        chatEl.addEventListener?.("animationstart", onChatAnimStart, true);

        if (win.MutationObserver) {
          chatObserver = new win.MutationObserver((records) => {
            let needAnim = false;
            let effectRescan = false;
            const effectRoots = new Set();
            const otherGuards = prefs.blockCardAudio || prefs.freezeCardAnimations || prefs.stabilizeCardLayout;
            for (const m of records) {
              if (m.type === "attributes") {
                if (m.target?.nodeName === "IFRAME") {
                  if (m.attributeName === "style" || m.attributeName === "height") {
                    if (prefs.stabilizeCardLayout) {
                      const st = frameStates.get(m.target);
                      if (st) ensureFrameResizeBreaker(m.target, st);
                      else trackIframe(m.target);
                    }
                  } else if (otherGuards || !deferredEffects) {
                    trackIframe(m.target);
                  } else if (prefs.reduceCardEffects) {
                    hostEffectSeen.delete(m.target);
                    effectRescan = true;
                  }
                } else if (
                  prefs.blockCardAudio &&
                  (m.target?.nodeName === "AUDIO" || m.target?.nodeName === "SOURCE") &&
                  (!m.target.hasAttribute?.(AUDIO_BLOCKED_ATTR) || m.target.hasAttribute?.("src") || m.target.hasAttribute?.("autoplay"))
                ) {
                  scanAudioSubtree(m.target);
                } else {
                  if (prefs.freezeCardAnimations && (m.attributeName === "class" || m.attributeName === "style")) {
                    needAnim = true;
                  }
                  if (prefs.reduceCardEffects && !applyingHostEffects && (m.attributeName === "style" || m.attributeName === "class") &&
                      !isThemeMessageShell(m.target) && isInsideMesTextOrShadow(m.target)) {
                    // A MutationObserver delivers our own writes asynchronously,
                    // after the old applyingHostEffects boolean is already false.
                    if (m.attributeName === "style" && hostStyleWrites.has(m.target) &&
                        hostStyleWrites.get(m.target) === (m.target.style?.cssText ?? m.target.getAttribute?.("style"))) continue;
                    patchedHostEffectOwners.delete(m.target);
                    hostEffectSeen.delete(m.target);
                    effectRoots.add(m.target);
                  }
                }
                continue;
              }
              if (prefs.reduceCardEffects && (m.addedNodes.length || m.removedNodes.length)) effectRescan = true;
              if (otherGuards || !deferredEffects) for (const rem of m.removedNodes) {
                if (rem?.nodeType !== 1) continue;
                if (rem.nodeName === "IFRAME" && !chatEl?.contains(rem)) cleanupFrameState(rem);
                else if (rem.querySelectorAll) {
                  for (const rf of rem.querySelectorAll("iframe")) {
                    if (!chatEl?.contains(rf)) cleanupFrameState(rf);
                  }
                }
              }
              for (const add of m.addedNodes) {
                if (add?.nodeType !== 1) continue;
                if (add.hasAttribute?.(FRAME_STYLE_ATTR) || add.id === HOST_STYLE_ID) continue;
                if (otherGuards || !deferredEffects) scanSubtreeIframes(add);
                if (prefs.blockCardAudio || prefs.freezeCardAnimations || !deferredEffects) scanShadowRootsInSubtree(add);
                if (prefs.blockCardAudio) scanAudioSubtree(add);
                if (prefs.freezeCardAnimations) needAnim = true;

              }
            }
            if (needAnim) scheduleAnimationScan();
            if (effectRescan) queueHostEffectScan(true);
            for (const er of effectRoots) {
              queueHostEffectScope(er);
            }
            if (effectRoots.size && deferredEffects) armEffectWork(EFFECT_SETTLE_MS, true);
          });
          chatObserver.observe(chatEl, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["src", "srcset", "autoplay", "srcdoc", "style", "height", "class"],
          });
        }
      }
    }

    if (chatEl) {
      if (prefs.blockCardAudio || prefs.freezeCardAnimations || prefs.stabilizeCardLayout || !deferredEffects) scanSubtreeIframes(chatEl);
      if (prefs.blockCardAudio || prefs.freezeCardAnimations || !deferredEffects) scanShadowRootsInSubtree(chatEl);
      if (prefs.blockCardAudio) scanAudioSubtree(chatEl);
      if (prefs.freezeCardAnimations) scanAnimationsInHost();
      if (prefs.reduceCardEffects) queueHostEffectScan(true);
    }
    syncAllChatShadows();
  }

  function applyCurrentPrefs() {
    if (!prefs.blockCardAudio) {
      uninstallHostAudioPlayHook();
      uninstallTavernHelperAudioHook();
      for (const [, st] of frameStates) {
        if (st.unpatchAudio) {
          st.unpatchAudio();
          st.unpatchAudio = null;
        }
      }
      restoreAllBlockedAudio();
    } else {
      for (const stubCtrl of Array.from(lazyAudioStubs)) {
        tryCall(() => stubCtrl.suspend?.());
      }
    }
    if (!prefs.freezeCardAnimations) {
      uninstallHostWaapiHook();
      resumeAllPausedAnimations();
      for (const [, st] of frameStates) {
        if (st.unpatchRaf) {
          st.unpatchRaf();
          st.unpatchRaf = null;
        }
        if (st.unpatchTimers) {
          st.unpatchTimers();
          st.unpatchTimers = null;
        }
        if (st.unpatchWaapi) {
          st.unpatchWaapi();
          st.unpatchWaapi = null;
        }
        if (st.unpatchAnimRules) {
          st.unpatchAnimRules();
          st.unpatchAnimRules = null;
        }
      }
    }
    if (!prefs.stabilizeCardLayout) {
      for (const [, st] of frameStates) {
        if (st.unpatchLayout) {
          st.unpatchLayout();
          st.unpatchLayout = null;
        }
        if (st.unpatchFrameResize) {
          st.unpatchFrameResize();
          st.unpatchFrameResize = null;
        }
      }
    }
    if (!prefs.reduceCardEffects) {
      resetHostEffectWork();
      clearHostOverlayMarkers();
      restoreSavedStyleList(hostEffectsSavedStyles);
      patchedHostEffectOwners = new WeakSet();
      for (const [, st] of frameStates) {
        if (st.unpatchEffects) {
          st.unpatchEffects();
          st.unpatchEffects = null;
        }
      }
    }
    ensureHostStyle();
    if (!anyEnabled()) {
      detachChat();
      return;
    }
    syncChat();
  }

  function wakeAllFrameTimers(runCatchup = true) {
    if (disposed || !prefs.freezeCardAnimations) return;
    for (const [frame, st] of frameStates) {
      if (frame?.isConnected !== false && typeof st?.wakeTimers === "function") {
        tryCall(() => st.wakeTimers(runCatchup));
      }
    }
  }

  function scheduleSyncChat() {
    if (disposed || !anyEnabled() || syncChatScheduled) return;
    syncChatScheduled = true;
    queueMicrotask(() => {
      syncChatScheduled = false;
      if (!disposed && anyEnabled()) syncChat();
    });
    if (!rescanTimer && win?.setTimeout) {
      rescanTimer = win.setTimeout(() => {
        rescanTimer = null;
        if (!disposed && anyEnabled()) syncChat();
      }, 120);
    }
  }

  function ensureEventSubscription() {
    const c = ctx();
    if (!c?.eventSource?.on || eventBus === c.eventSource) return;
    offChatChanged?.();
    eventBus = c.eventSource;
    const et = c.eventTypes || c.event_types || {};
    const onMessageOrGenWake = () => {
      scheduleSyncChat();
      if (prefs.freezeCardAnimations && win?.setTimeout) {
        win.setTimeout(() => wakeAllFrameTimers(true), 100);
      }
    };
    const events = [
      [et.CHAT_CHANGED || "chat_id_changed", () => { if (!disposed && anyEnabled()) { syncChat(); scheduleSyncChat(); wakeAllFrameTimers(true); } }],
      [et.CHAT_LOADED || "chatLoaded", onMessageOrGenWake],
      [et.CHARACTER_MESSAGE_RENDERED || "character_message_rendered", onMessageOrGenWake],
      [et.MESSAGE_RECEIVED || "message_received", onMessageOrGenWake],
      [et.MESSAGE_UPDATED || "message_updated", onMessageOrGenWake],
      [et.MESSAGE_SWIPED || "message_swiped", onMessageOrGenWake],
      [et.GENERATION_ENDED || "generation_ended", onMessageOrGenWake],
      [et.MORE_MESSAGES_LOADED || "more_messages_loaded", scheduleSyncChat],
    ];
    const cleanups = [];
    for (const [ev, handler] of events) {
      if (!ev) continue;
      const off = eventBus.on(ev, handler);
      cleanups.push(() => {
        if (typeof off === "function") off();
        else if (eventBus?.removeListener) eventBus.removeListener(ev, handler);
        else eventBus?.off?.(ev, handler);
      });
    }
    offChatChanged = () => {
      for (const fn of cleanups) tryCall(fn);
    };
  }

  function boot() {
    if (disposed) return;
    prefs.blockCardAudio = settingsStore?.get?.(PREF_AUDIO, false) === true;
    prefs.freezeCardAnimations = settingsStore?.get?.(PREF_ANIM, false) === true;
    prefs.stabilizeCardLayout = settingsStore?.get?.(PREF_LAYOUT, false) === true;
    prefs.reduceCardEffects = settingsStore?.get?.(PREF_EFFECTS, false) === true;
    ensureEventSubscription();
    applyCurrentPrefs();
    emitChange();
  }

  function setPref(key, value) {
    if (
      disposed ||
      (key !== PREF_AUDIO && key !== PREF_ANIM && key !== PREF_LAYOUT && key !== PREF_EFFECTS)
    ) {
      return;
    }
    const next = Boolean(value);
    if (prefs[key] === next) return;
    prefs[key] = next;
    settingsStore?.set?.(key, next);
    ensureEventSubscription();
    applyCurrentPrefs();
    emitChange();
  }

  function getUiSnapshot() {
    return {
      prefs: { ...prefs },
      stats: {
        blockedAudioCount: countActiveAudios(),
        frozenAnimationCount: countFrozenAnimations(),
        stabilizedLayoutCount: countStabilizedLayouts(),
        reducedEffectCount: countReducedEffects(),
        guardedFrameCount: countGuardedFrames(),
      },
    };
  }

  function onChange(fn) {
    if (typeof fn !== "function") return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function destroy() {
    if (disposed) return;
    disposed = true;
    if (rescanTimer && win?.clearTimeout) {
      win.clearTimeout(rescanTimer);
      rescanTimer = null;
    }
    prefs.blockCardAudio = false;
    prefs.freezeCardAnimations = false;
    prefs.stabilizeCardLayout = false;
    prefs.reduceCardEffects = false;
    offChatChanged?.();
    offChatChanged = null;
    eventBus = null;
    applyCurrentPrefs();
    lazyAudioStubs.clear();
    listeners.clear();
  }

  return {
    prefs,
    boot,
    destroy,
    setPref,
    onChange,
    getUiSnapshot,
    rescan: () => { if (!disposed && anyEnabled()) syncChat(); },
  };
}
