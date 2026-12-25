// Freesia Turbo · modules/chat-media-guard.js
// 可选重卡音画降负：严格限定在 #chat 消息体与同源内嵌 iframe，不改动存档与外层提示音，支持完整还原。

const PREF_AUDIO = "blockCardAudio";
const PREF_ANIM = "freezeCardAnimations";
const HOST_STYLE_ID = "ft-chat-media-guard-style";
const FRAME_STYLE_ATTR = "data-ft-cmg-style";
const AUDIO_BLOCKED_ATTR = "data-ft-audio-blocked";

function tryCall(fn, fallback = null) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function isInfiniteCssAnimation(anim) {
  if (!anim || !anim.animationName || anim.playState !== "running") return false;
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

function createSilentHtmlAudioConstructor(onBlocked) {
  return function SilentHtmlAudioStub(initialSrc) {
    const state = {
      src: initialSrc ? String(initialSrc) : "",
      paused: true,
      muted: true,
      volume: 0,
      preload: "none",
      autoplay: false,
      loop: false,
      currentTime: 0,
      duration: NaN,
      readyState: 0,
      networkState: 0,
    };
    onBlocked?.();
    return {
      get src() { return state.src; },
      set src(v) { state.src = v == null ? "" : String(v); },
      get currentSrc() { return ""; },
      get paused() { return true; },
      get muted() { return true; },
      set muted(_) {},
      get volume() { return 0; },
      set volume(_) {},
      get preload() { return "none"; },
      set preload(_) {},
      get autoplay() { return false; },
      set autoplay(_) {},
      get loop() { return state.loop; },
      set loop(v) { state.loop = Boolean(v); },
      get currentTime() { return state.currentTime; },
      set currentTime(v) { state.currentTime = Number(v) || 0; },
      get duration() { return NaN; },
      get readyState() { return 0; },
      get networkState() { return 0; },
      play() { return Promise.resolve(); },
      pause() {},
      load() {},
      canPlayType() { return ""; },
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return false; },
    };
  };
}

/**
 * Create the optional chat media guard controller (blocks card audio loading/playback
 * and/or freezes infinite CSS animations inside #chat and same-origin message iframes).
 */
export function createChatMediaGuard({ win = window, context, settingsStore, onStateChange } = {}) {
  const doc = win.document;
  const prefs = {
    blockCardAudio: false,
    freezeCardAnimations: false,
  };

  let disposed = false;
  let chatEl = null;
  let chatObserver = null;
  let eventBus = null;
  let offChatChanged = null;
  let animScanScheduled = false;
  let origWinAudioPlayDesc = null;
  let patchedWinProto = null;

  const listeners = new Set();
  const savedAudioState = new WeakMap();
  const savedSourceState = new WeakMap();
  const blockedAudioSet = new Set();
  const guardedAudioInstances = new WeakSet();
  const countedAudioSources = new WeakSet();
  const pausedAnimations = new Set();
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
    return Boolean(prefs.blockCardAudio || prefs.freezeCardAnimations);
  }

  function countActiveAudios() {
    let domCount = 0;
    for (const el of blockedAudioSet) {
      if (el?.isConnected !== false) domCount++;
      else blockedAudioSet.delete(el);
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
    return active;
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
    if (!prefs.blockCardAudio) {
      style?.remove();
      return;
    }
    if (!style) {
      style = doc.createElement("style");
      style.id = HOST_STYLE_ID;
      doc.head.appendChild(style);
    }
    style.textContent = `#chat audio[${AUDIO_BLOCKED_ATTR}]{opacity:.45 !important;pointer-events:none !important;}`;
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

  function restoreSourceOriginal(sourceEl) {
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
    savedAudioState.set(audioEl, {
      hadSrcAttr: Boolean(audioEl.hasAttribute?.("src")),
      srcAttr: audioEl.getAttribute?.("src") ?? null,
      hadAutoplayAttr: Boolean(audioEl.hasAttribute?.("autoplay")),
      autoplay: Boolean(audioEl.autoplay),
      hadPreloadAttr: Boolean(audioEl.hasAttribute?.("preload")),
      preloadAttr: audioEl.getAttribute?.("preload") ?? null,
      muted: Boolean(audioEl.muted),
    });
  }

  function neutralizeAudioElement(audioEl) {
    if (!audioEl || audioEl.nodeName !== "AUDIO") return false;
    saveAudioOriginal(audioEl);

    const sources = tryCall(() => Array.from(audioEl.querySelectorAll?.("source") || []), []);
    let hadMedia = Boolean(audioEl.getAttribute?.("src") || audioEl.currentSrc);

    for (const srcEl of sources) {
      saveSourceOriginal(srcEl);
      if (srcEl.hasAttribute?.("src")) {
        hadMedia = true;
        srcEl.removeAttribute("src");
      }
      if (srcEl.hasAttribute?.("srcset")) {
        hadMedia = true;
        srcEl.removeAttribute("srcset");
      }
    }

    audioEl.autoplay = false;
    audioEl.removeAttribute?.("autoplay");
    audioEl.muted = true;
    audioEl.preload = "none";
    audioEl.setAttribute?.("preload", "none");
    if (audioEl.hasAttribute?.("src")) {
      hadMedia = true;
      audioEl.removeAttribute("src");
    }
    tryCall(() => audioEl.pause?.());
    if (hadMedia) {
      tryCall(() => audioEl.load?.());
    }
    audioEl.setAttribute?.(AUDIO_BLOCKED_ATTR, "1");
    blockedAudioSet.add(audioEl);
    return true;
  }

  function restoreAudioElement(audioEl) {
    if (!audioEl) return;
    const sources = tryCall(() => Array.from(audioEl.querySelectorAll?.("source") || []), []);
    for (const srcEl of sources) {
      restoreSourceOriginal(srcEl);
    }
    if (guardedAudioInstances.has(audioEl)) {
      guardedAudioInstances.delete(audioEl);
      try { delete audioEl.src; } catch {}
      try { delete audioEl.setAttribute; } catch {}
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
    audioEl.setAttribute?.(AUDIO_BLOCKED_ATTR, "1");
    audioEl.preload = "none";
    audioEl.muted = true;
    audioEl.autoplay = false;
    blockedAudioSet.add(audioEl);

    try {
      Object.defineProperty(audioEl, "src", {
        configurable: true,
        get() {
          return "";
        },
        set(val) {
          const prev = savedAudioState.get(audioEl) || {};
          if (!prev.hadSrcAttr && val) {
            savedAudioState.set(audioEl, { ...prev, hadSrcAttr: true, srcAttr: String(val) });
          }
          if (!countedAudioSources.has(audioEl) && val) {
            countedAudioSources.add(audioEl);
            blockedJsAudioCount++;
          }
        },
      });
    } catch {}

    if (typeof origSetAttribute === "function") {
      try {
        audioEl.setAttribute = function guardedSetAttribute(name, value) {
          const key = String(name || "").toLowerCase();
          if (key === "src") {
            const prev = savedAudioState.get(audioEl) || {};
            if (!prev.hadSrcAttr && value != null) {
              savedAudioState.set(audioEl, { ...prev, hadSrcAttr: true, srcAttr: String(value) });
            }
            if (!countedAudioSources.has(audioEl) && value) {
              countedAudioSources.add(audioEl);
              blockedJsAudioCount++;
            }
            return;
          }
          if (key === "autoplay") {
            const prev = savedAudioState.get(audioEl) || {};
            savedAudioState.set(audioEl, { ...prev, hadAutoplayAttr: true, autoplay: true });
            return;
          }
          return origSetAttribute.call(this, name, value);
        };
      } catch {}
    }
  }

  function restoreAllBlockedAudio() {
    for (const audioEl of Array.from(blockedAudioSet)) {
      restoreAudioElement(audioEl);
    }
    blockedAudioSet.clear();
    blockedJsAudioCount = 0;
  }

  function scanAudioSubtree(root) {
    if (!prefs.blockCardAudio || !root) return false;
    let changed = false;
    if (root.nodeName === "AUDIO") {
      changed = neutralizeAudioElement(root) || changed;
    } else if (root.nodeName === "SOURCE") {
      const parentAudio = root.closest?.("audio");
      if (parentAudio) changed = neutralizeAudioElement(parentAudio) || changed;
    }
    const audios = tryCall(() => root.querySelectorAll?.("audio") || [], []);
    for (const audio of audios) {
      changed = neutralizeAudioElement(audio) || changed;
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
        if (
          prefs.blockCardAudio &&
          this?.nodeName === "AUDIO" &&
          (blockedAudioSet.has(this) || (chatEl && tryCall(() => chatEl.contains(this), false)))
        ) {
          neutralizeAudioElement(this);
          return Promise.resolve();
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

  function pauseAnimationIfMatching(anim, scopeRoot, requireMesText) {
    if (!prefs.freezeCardAnimations || !isInfiniteCssAnimation(anim)) return false;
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
    if (!prefs.freezeCardAnimations || !chatEl) return;
    const bodies = tryCall(() => chatEl.querySelectorAll(".mes_text") || [], []);
    for (const body of bodies) {
      const list = tryCall(() => body.getAnimations?.({ subtree: true }) || [], []);
      for (const anim of list) {
        pauseAnimationIfMatching(anim, body, false);
      }
    }
  }

  function scanAnimationsInFrameDoc(idoc) {
    if (!prefs.freezeCardAnimations || !idoc) return;
    const list = tryCall(() => idoc.getAnimations?.() || idoc.documentElement?.getAnimations?.({ subtree: true }) || [], []);
    for (const anim of list) {
      pauseAnimationIfMatching(anim, idoc.documentElement || idoc, false);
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
    if (!audio) return;
    neutralizeAudioElement(audio);
    event.stopImmediatePropagation?.();
  }

  function onCaptureAnimationStart(scopeRoot, requireMesText, event) {
    if (!prefs.freezeCardAnimations) return;
    const target = event?.target;
    if (requireMesText && !target?.closest?.(".mes_text")) return;
    const anims = tryCall(() => target?.getAnimations?.({ subtree: false }) || [], []);
    let pausedAny = false;
    for (const anim of anims) {
      if (pauseAnimationIfMatching(anim, scopeRoot, requireMesText)) pausedAny = true;
    }
    if (!pausedAny) scheduleAnimationScan();
  }

  function cleanupFrameState(frame) {
    const st = frameStates.get(frame);
    if (!st) return;
    frameStates.delete(frame);
    tryCall(() => st.onDetach?.());
  }

  function patchFrameContext(frame, st) {
    const idoc = tryCall(() => frame.contentDocument, null);
    const iwin = tryCall(() => frame.contentWindow, null);
    if (!idoc || !iwin) return;

    if (st.doc && st.doc !== idoc) {
      // Document inside iframe navigated/rebuilt (e.g. about:blank -> srcdoc).
      st.unpatchDoc?.();
      st.doc = null;
      st.win = null;
    }

    const docAlreadyBound = st.doc === idoc && st.win === iwin;
    st.doc = idoc;
    st.win = iwin;

    const cleanupFns = docAlreadyBound ? st.cleanupFns : [];
    if (!docAlreadyBound) {
      st.cleanupFns = cleanupFns;
      const frameAudioListener = (e) => onCaptureAudioEvent(e);
      const frameAnimListener = (e) => onCaptureAnimationStart(idoc.documentElement || idoc, false, e);
      for (const ev of ["play", "playing", "loadstart"]) {
        idoc.addEventListener?.(ev, frameAudioListener, true);
      }
      idoc.addEventListener?.("animationstart", frameAnimListener, true);

      const frameMo = win.MutationObserver
        ? new win.MutationObserver((records) => {
            let needAnim = false;
            for (const m of records) {
              if (m.type === "attributes") {
                if (prefs.blockCardAudio && (m.target.nodeName === "AUDIO" || m.target.nodeName === "SOURCE")) {
                  if (!m.target.hasAttribute?.(AUDIO_BLOCKED_ATTR) || m.target.hasAttribute?.("src") || m.target.hasAttribute?.("autoplay")) {
                    scanAudioSubtree(m.target);
                  }
                }
                continue;
              }
              for (const n of m.addedNodes) {
                if (n?.nodeType !== 1) continue;
                if (prefs.blockCardAudio) scanAudioSubtree(n);
                if (prefs.freezeCardAnimations) needAnim = true;
              }
            }
            if (needAnim) scheduleAnimationScan();
          })
        : null;
      if (frameMo && (idoc.documentElement || idoc.body)) {
        frameMo.observe(idoc.documentElement || idoc.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["src", "srcset", "autoplay"],
        });
      }

      st.unpatchDoc = () => {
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
        const origAudioDesc = Object.getOwnPropertyDescriptor(iwin, "Audio");
        const origAcDesc = Object.getOwnPropertyDescriptor(iwin, "AudioContext");
        const origWacDesc = Object.getOwnPropertyDescriptor(iwin, "webkitAudioContext");
        const origCreateDesc = Object.getOwnPropertyDescriptor(idoc, "createElement");
        const origCreateFn = typeof idoc.createElement === "function" ? idoc.createElement.bind(idoc) : null;
        const iHtmlProto = iwin.HTMLAudioElement?.prototype || iwin.HTMLMediaElement?.prototype;
        const origFramePlayDesc = iHtmlProto ? Object.getOwnPropertyDescriptor(iHtmlProto, "play") : null;

        const bumpCount = () => { blockedJsAudioCount++; };
        try {
          Object.defineProperty(iwin, "Audio", {
            configurable: true,
            writable: true,
            value: createSilentHtmlAudioConstructor(bumpCount),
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
                  neutralizeAudioElement(this);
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
          if (origAcDesc) try { Object.defineProperty(iwin, "AudioContext", origAcDesc); } catch {}
          if (origWacDesc) try { Object.defineProperty(iwin, "webkitAudioContext", origWacDesc); } catch {}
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
      scanAudioSubtree(idoc.documentElement || idoc);
    } else if (st.unpatchAudio) {
      st.unpatchAudio();
      st.unpatchAudio = null;
    }

    if (prefs.freezeCardAnimations) {
      scanAnimationsInFrameDoc(idoc);
    }
  }

  function trackIframe(frame) {
    if (!frame || frame.nodeName !== "IFRAME") return;
    let st = frameStates.get(frame);
    if (!st) {
      const onLoad = () => {
        if (!disposed && anyEnabled() && frame.isConnected) {
          patchFrameContext(frame, st);
        }
      };
      frame.addEventListener?.("load", onLoad);
      st = {
        doc: null,
        win: null,
        audioPatched: false,
        unpatchAudio: null,
        unpatchDoc: null,
        cleanupFns: [],
        onDetach() {
          frame.removeEventListener?.("load", onLoad);
          st.unpatchDoc?.();
          st.doc = null;
          st.win = null;
        },
      };
      frameStates.set(frame, st);
    }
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

  function detachChat() {
    chatObserver?.disconnect();
    chatObserver = null;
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
      return;
    }

    ensureHostStyle();
    if (prefs.blockCardAudio) installHostAudioPlayHook();
    else uninstallHostAudioPlayHook();

    const nextChat = doc?.getElementById?.("chat") || null;
    if (chatEl !== nextChat) {
      detachChat();
      chatEl = nextChat;
      if (chatEl) {
        for (const ev of ["play", "playing", "loadstart"]) {
          chatEl.addEventListener?.(ev, onChatAudioEvent, true);
        }
        chatEl.addEventListener?.("animationstart", onChatAnimStart, true);

        if (win.MutationObserver) {
          chatObserver = new win.MutationObserver((records) => {
            let needAnim = false;
            for (const m of records) {
              if (m.type === "attributes") {
                if (m.target?.nodeName === "IFRAME") {
                  trackIframe(m.target);
                } else if (
                  prefs.blockCardAudio &&
                  (m.target?.nodeName === "AUDIO" || m.target?.nodeName === "SOURCE") &&
                  (!m.target.hasAttribute?.(AUDIO_BLOCKED_ATTR) || m.target.hasAttribute?.("src") || m.target.hasAttribute?.("autoplay"))
                ) {
                  scanAudioSubtree(m.target);
                }
                continue;
              }
              for (const rem of m.removedNodes) {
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
                scanSubtreeIframes(add);
                if (prefs.blockCardAudio) scanAudioSubtree(add);
                if (prefs.freezeCardAnimations) needAnim = true;
              }
            }
            if (needAnim) scheduleAnimationScan();
          });
          chatObserver.observe(chatEl, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["src", "srcset", "autoplay", "srcdoc"],
          });
        }
      }
    }

    if (chatEl) {
      scanSubtreeIframes(chatEl);
      if (prefs.blockCardAudio) scanAudioSubtree(chatEl);
      if (prefs.freezeCardAnimations) scanAnimationsInHost();
    }
  }

  function applyCurrentPrefs() {
    if (!prefs.blockCardAudio) {
      uninstallHostAudioPlayHook();
      for (const [, st] of frameStates) {
        if (st.unpatchAudio) {
          st.unpatchAudio();
          st.unpatchAudio = null;
        }
      }
      restoreAllBlockedAudio();
      ensureHostStyle();
    }
    if (!prefs.freezeCardAnimations) {
      resumeAllPausedAnimations();
    }
    if (!anyEnabled()) {
      detachChat();
      return;
    }
    syncChat();
  }

  function ensureEventSubscription() {
    const c = ctx();
    if (!c?.eventSource?.on || eventBus === c.eventSource) return;
    offChatChanged?.();
    eventBus = c.eventSource;
    const ev = c.eventTypes?.CHAT_CHANGED || c.event_types?.CHAT_CHANGED || "chat_id_changed";
    const handler = () => {
      if (!disposed && anyEnabled()) syncChat();
    };
    const off = eventBus.on(ev, handler);
    offChatChanged = () => {
      if (typeof off === "function") off();
      else if (eventBus.removeListener) eventBus.removeListener(ev, handler);
      else eventBus.off?.(ev, handler);
    };
  }

  function boot() {
    if (disposed) return;
    prefs.blockCardAudio = settingsStore?.get?.(PREF_AUDIO, false) === true;
    prefs.freezeCardAnimations = settingsStore?.get?.(PREF_ANIM, false) === true;
    ensureEventSubscription();
    applyCurrentPrefs();
    emitChange();
  }

  function setPref(key, value) {
    if (disposed || (key !== PREF_AUDIO && key !== PREF_ANIM)) return;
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
    prefs.blockCardAudio = false;
    prefs.freezeCardAnimations = false;
    offChatChanged?.();
    offChatChanged = null;
    eventBus = null;
    applyCurrentPrefs();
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
