// Freesia Turbo · modules/internal-analyzers.js (v1.2.8)
// 统一时间轴三路内部分析器：
//   A. 聊天加载分析器 (chatLoad) — IndexedDB(waitMs + 真实业务回调 + 回调后微任务/任务排空) / LocalForage(createInstance/config/getItem + 定向 Promise 链追踪，零全局 Promise 包装) / JSON解析 / 消息DOM创建 / 图片加载解码 / CHAT_CHANGED(排队/同步/异步分离)
//   B. 虚拟化分析器   (virtualizer) — 仅在深度归因开启时激活，纯时间与计数埋点，零算法干预，结束自动撤销
//   C. 浏览器渲染分析器 (browserRender) — LongTasks / LoAF / Forced Reflow(调用者+模块+滚动重复读取) / Style Injection(零重入防死循环 + 父节点/连接态/哈希归并) / Paint·Composite / CPU Profile

export function createInternalAnalyzers({
  win = window,
  doc = document,
  evidenceUrl,
  evidenceStack,
  evidenceTarget,
  isVirtualizerApplying = () => false,
} = {}) {
  const r1 = (n) => (Number.isFinite(n) ? Number(n.toFixed(1)) : 0);
  const r2 = (n) => (Number.isFinite(n) ? Number(n.toFixed(2)) : 0);
  const now = () => win.performance.now();

  // 缓存原始原生 Node.prototype.textContent getter，确保探针读取 <style> 内容绝不会重入任何 DOM 包装器！
  const NATIVE_TEXT_CONTENT_GET = (() => {
    try {
      return Object.getOwnPropertyDescriptor(win.Node?.prototype || {}, "textContent")?.get || null;
    } catch (_) {
      return null;
    }
  })();

  function safeReadTextContent(node) {
    if (!node) return "";
    try {
      if (NATIVE_TEXT_CONTENT_GET) {
        const v = NATIVE_TEXT_CONTENT_GET.call(node);
        return typeof v === "string" ? v : "";
      }
      const v = node.textContent;
      return typeof v === "string" ? v : "";
    } catch (_) {
      return "";
    }
  }

  function scheduleMacroBoundary(cb) {
    if (typeof win.MessageChannel === "function") {
      try {
        const ch = new win.MessageChannel();
        ch.port1.onmessage = () => {
          ch.port1.onmessage = null;
          try { cb(); } catch (_) {}
        };
        ch.port2.postMessage(0);
        return;
      } catch (_) {}
    }
    win.setTimeout(() => {
      try { cb(); } catch (_) {}
    }, 0);
  }

  function scheduleMicrotaskSafe(cb) {
    if (typeof win.queueMicrotask === "function") {
      win.queueMicrotask(() => {
        try { cb(); } catch (_) {}
      });
    } else {
      Promise.resolve().then(() => {
        try { cb(); } catch (_) {}
      });
    }
  }

  function fnv1aHex(str) {
    let h = 0x811c9dc5;
    const s = String(str || "");
    const len = s.length;
    for (let i = 0; i < len; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  }

  function classifyStackLocation(stackLines) {
    const lines = Array.isArray(stackLines) ? stackLines : [];
    for (let i = 0; i < lines.length; i++) {
      const line = String(lines[i] || "").trim();
      if (!line) continue;
      if (
        /internal-analyzers\.js|evidenceStack|evidenceOperation|Freesia-Turbo\/modules\/turbo-suite\.js:6\d{3}/i.test(line)
      ) {
        continue;
      }
      if (/\/Freesia-Turbo\/modules\/turbo-suite\.js/i.test(line)) {
        const fnM = line.match(/^at\s+([^\s(]+)/);
        const fn = fnM ? fnM[1] : "(anonymous)";
        if (/virtual|applyWindow|measureOuter|measureMounted|syncContainer|rebuildOffsets|collectPinned/i.test(line)) {
          return { caller: `${fn} (turbo-suite.js)`, module: "Freesia-Turbo: Virtualizer" };
        }
        return { caller: `${fn} (turbo-suite.js)`, module: "Freesia-Turbo" };
      }
      const fnMatch = line.match(/^at\s+(?:async\s+)?([^\s(]+)\s*\((.+)\)$/);
      const fnName = fnMatch ? fnMatch[1] : "(anonymous)";
      const loc = fnMatch ? fnMatch[2] : line.replace(/^at\s+/, "");
      if (/\/lib\/jquery/i.test(loc)) continue;
      if (/Tavern-Layout-Engine|\/tle|chat\.scroll-bottom|chat\.fade|information-station/i.test(loc)) {
        const pkg = loc.match(/\/packages\/([^/]+)\//i)?.[1] || "TLE";
        return { caller: `${fnName} (${loc.slice(-70)})`, module: `TLE: ${pkg}` };
      }
      if (/^blob:/i.test(loc)) {
        return { caller: `${fnName} (${loc.slice(0, 60)})`, module: "动态脚本/Blob(TLE或助手)" };
      }
      const tp = loc.match(/\/scripts\/extensions\/third-party\/([^/]+)\//i);
      if (tp) return { caller: `${fnName} (${loc})`, module: `第三方扩展: ${tp[1]}` };
      const bi = loc.match(/\/scripts\/extensions\/([^/]+)\//i);
      if (bi) return { caller: `${fnName} (${loc})`, module: `内置扩展: ${bi[1]}` };
      const sc = loc.match(/\/(script\.js|scripts\/[^:)]+|lib\.js)/i);
      if (sc) return { caller: `${fnName} (${loc})`, module: `酒馆核心: ${sc[1]}` };
      return { caller: `${fnName} (${loc.slice(0, 80)})`, module: "其他脚本" };
    }
    return { caller: "(unknown)", module: "未知来源" };
  }

  function describeNodeWithParent(node) {
    if (!node) return "";
    if (node.nodeType === 11) return "document-fragment";
    if (node.nodeType === 9) return "document";
    return evidenceTarget(node);
  }

  const LAYOUT_FORCE_KEYS = new Set([
    "getBoundingClientRect",
    "getClientRects",
    "offsetWidth:get",
    "offsetHeight:get",
    "offsetTop:get",
    "offsetLeft:get",
    "scrollHeight:get",
    "scrollTop:get",
    "scrollTop:set",
    "clientWidth:get",
    "clientHeight:get",
  ]);
  const STYLE_READ_KEYS = new Set(["getComputedStyle"]);

  const DOM_WRITE_KEYS = new Set([
    "appendChild",
    "insertBefore",
    "removeChild",
    "replaceChild",
    "remove",
    "replaceChildren",
    "append",
    "prepend",
    "insertAdjacentHTML",
    "innerHTML:set",
    "outerHTML:set",
    "style.insertRule",
    "style.deleteRule",
    "style.replaceSync",
    "style.textContent:set",
  ]);

  let session = null;
  let deepHooks = [];
  let deepSessionGen = 0;
  let activeHookToken = null;
  const unrestoredHookRecords = [];
  let lastCleanupReport = { restoredCount: 0, skippedThirdParty: [], totalRetiredUnrestored: 0 };

  function isTokenActive(token) {
    return Boolean(
      token &&
      token.alive &&
      session &&
      session === token.session &&
      session.active &&
      session.deep &&
      session.gen === token.gen
    );
  }
  let imgAbort = null;
  let paintObserver = null;
  let frameRafId = null;
  let dirtyLayoutFlag = false;
  let lastDirtyAt = 0;
  let inDomOpProbe = false;

  let idbReqMeta = new WeakMap();
  let idbPropOrig = new WeakMap();
  let idbListenerWrappers = new WeakMap();
  let lfInstanceMeta = new WeakMap(); // localforage instance -> { id, dbName, storeName, driver, createdDuringSession, creationCaller, creationModule, creationStack, configCalls }

  function makeEmptyVirtualizerBucket() {
    return {
      enabled: false,
      stages: Object.create(null),
      stageSpans: [],
      domMountDetach: {
        detachCalls: 0,
        detachedMesCount: 0,
        detachedSpacerCount: 0,
        detachTotalMs: 0,
        detachMaxMs: 0,
        mountCalls: 0,
        mountedMesCount: 0,
        mountedSpacerCount: 0,
        keptInPlaceCount: 0,
        mountTotalMs: 0,
        mountMaxMs: 0,
        spacerCreateCount: 0,
        spacerUpdateCount: 0,
        spacerRemoveCount: 0,
      },
      heightMeasure: {
        measureOuterCalls: 0,
        measuredNodeCount: 0,
        skippedHiddenCount: 0,
        changedHeightCount: 0,
        measureTotalMs: 0,
        measureMaxMs: 0,
        resizeObserverCallbacks: 0,
        resizeObserverEntries: 0,
        resizeObserverTotalMs: 0,
      },
      windowUpdates: {
        scheduleCalls: 0,
        scheduleCoalescedCount: 0,
        rafDelaySamples: 0,
        rafDelayTotalMs: 0,
        rafDelayMaxMs: 0,
        applyCalls: 0,
        skippedSameSigCount: 0,
        appliedCount: 0,
        events: [],
      },
      scrollRestore: {
        calls: 0,
        bottomModeCount: 0,
        anchorModeCount: 0,
        noopCount: 0,
        totalMs: 0,
        maxMs: 0,
        maxAbsDeltaPx: 0,
        events: [],
      },
      dropped: { stageSpans: 0, windowEvents: 0, scrollEvents: 0 },
    };
  }

  function makeEmptySession(t0, deep, intrusive = false) {
    return {
      gen: ++deepSessionGen,
      active: true,
      deep: Boolean(deep),
      intrusive: Boolean(intrusive),
      t0,
      timeOrigin: win.performance.timeOrigin,
      probeCostMs: 0,

      idb: {
        trackingCapabilities: {
          onsuccess: intrusive ? "unsupported" : deep ? "disabled-safety" : "not-requested",
          onerror: intrusive ? "unsupported" : deep ? "disabled-safety" : "not-requested",
          addEventListener: intrusive ? "unsupported" : deep ? "disabled-safety" : "not-requested",
          removeEventListener: intrusive ? "unsupported" : deep ? "disabled-safety" : "not-requested",
        },
        calls: 0,
        completed: 0,
        errors: 0,
        totalWaitMs: 0,
        maxWaitMs: 0,
        businessCallbackCount: 0,
        totalBusinessCallbackMs: 0,
        maxBusinessCallbackMs: 0,
        totalPostCallbackMicrotaskMs: 0,
        maxPostCallbackMicrotaskMs: 0,
        totalPostCallbackTaskDrainMs: 0,
        maxPostCallbackTaskDrainMs: 0,
        totalPostEventMicrotaskGapMs: 0,
        maxPostEventMicrotaskGapMs: 0,
        entries: [],
        dropped: 0,
      },
      localForage: {
        status: intrusive ? "not-found" : deep ? "disabled-safety" : "not-requested",
        hooksInstalled: [],
        instanceSerial: 0,
        instances: [], // bounded 60
        configCalls: [], // bounded 60
        getItemCalls: 0,
        getItemEntries: [], // bounded 120
        dropped: 0,
      },
      jsonParse: {
        calls: 0,
        trackedCalls: 0,
        totalBytes: 0,
        totalMs: 0,
        maxMs: 0,
        entries: [],
        dropped: 0,
      },
      messageDom: {
        nativeOps: 0,
        mesInsertedCount: 0,
        innerHtmlSetCount: 0,
        innerHtmlTotalMs: 0,
        insertTotalMs: 0,
        maxOpMs: 0,
        firstAt: null,
        lastAt: null,
        entries: [],
        dropped: 0,
      },
      images: {
        decodeCalls: 0,
        decodeFailed: 0,
        decodeTotalMs: 0,
        decodeMaxMs: 0,
        domLoadedCount: 0,
        domErrorCount: 0,
        decodeEntries: [],
        domLoadEntries: [],
        dropped: 0,
      },

      virtualizer: makeEmptyVirtualizerBucket(),

      forcedReflow: {
        calls: 0,
        forcedCalls: 0,
        totalMs: 0,
        maxMs: 0,
        byApi: Object.create(null),
        byModule: Object.create(null),
        entries: [],
        scrollReads: [],
        dropped: 0,
      },
      styleRecalcOps: {
        calls: 0,
        totalMs: 0,
        maxMs: 0,
        entries: [],
        groups: new Map(),
        lastStyleOpAt: 0,
        lastStyleOpEntry: null,
        dropped: 0,
      },
      paintEntries: [],
      frameSamples: {
        count: 0,
        droppedCount: 0,
        maxGapMs: 0,
        lastAt: 0,
        gaps: [],
      },
    };
  }

  /* ══════════════════════════════════════════════════════════════════
     § Virtualizer Profiler 轻量埋点 API（非深度模式单布尔快速返回）
  ══════════════════════════════════════════════════════════════════ */

  const vProf = {
    isActive() {
      return Boolean(session && session.active && session.deep);
    },

    recordStage(stage, startAt, endAt, detail = "") {
      if (!session || !session.active || !session.deep) return;
      const dur = Math.max(0, endAt - startAt);
      const vb = session.virtualizer;
      vb.enabled = true;
      const agg = vb.stages[stage] || (vb.stages[stage] = { calls: 0, totalMs: 0, maxMs: 0 });
      agg.calls += 1;
      agg.totalMs += dur;
      if (dur > agg.maxMs) agg.maxMs = dur;
      if (vb.stageSpans.length < 300) {
        vb.stageSpans.push({ stage, startAt, durationMs: dur, detail });
      } else {
        vb.dropped.stageSpans += 1;
      }
    },

    recordDetach(startAt, endAt, mesCount, spacerCount) {
      if (!session || !session.active || !session.deep) return;
      const dur = Math.max(0, endAt - startAt);
      const d = session.virtualizer.domMountDetach;
      session.virtualizer.enabled = true;
      d.detachCalls += 1;
      d.detachedMesCount += mesCount;
      d.detachedSpacerCount += spacerCount;
      d.detachTotalMs += dur;
      if (dur > d.detachMaxMs) d.detachMaxMs = dur;
    },

    recordMount(startAt, endAt, mesCount, spacerCount, keptInPlaceCount) {
      if (!session || !session.active || !session.deep) return;
      const dur = Math.max(0, endAt - startAt);
      const d = session.virtualizer.domMountDetach;
      session.virtualizer.enabled = true;
      d.mountCalls += 1;
      d.mountedMesCount += mesCount;
      d.mountedSpacerCount += spacerCount;
      d.keptInPlaceCount += keptInPlaceCount;
      d.mountTotalMs += dur;
      if (dur > d.mountMaxMs) d.mountMaxMs = dur;
    },

    recordSpacerOp(kind) {
      if (!session || !session.active || !session.deep) return;
      const d = session.virtualizer.domMountDetach;
      session.virtualizer.enabled = true;
      if (kind === "create") d.spacerCreateCount += 1;
      else if (kind === "update") d.spacerUpdateCount += 1;
      else if (kind === "remove") d.spacerRemoveCount += 1;
    },

    recordHeightMeasure(startAt, endAt, wasHidden, changed) {
      if (!session || !session.active || !session.deep) return;
      const dur = Math.max(0, endAt - startAt);
      const h = session.virtualizer.heightMeasure;
      session.virtualizer.enabled = true;
      h.measureOuterCalls += 1;
      if (wasHidden) h.skippedHiddenCount += 1;
      else h.measuredNodeCount += 1;
      if (changed) h.changedHeightCount += 1;
      h.measureTotalMs += dur;
      if (dur > h.measureMaxMs) h.measureMaxMs = dur;
    },

    recordResizeObserver(startAt, endAt, entryCount) {
      if (!session || !session.active || !session.deep) return;
      const dur = Math.max(0, endAt - startAt);
      const h = session.virtualizer.heightMeasure;
      session.virtualizer.enabled = true;
      h.resizeObserverCallbacks += 1;
      h.resizeObserverEntries += entryCount;
      h.resizeObserverTotalMs += dur;
      this.recordStage("resizeObserverCallback", startAt, endAt, `${entryCount} entries`);
    },

    recordSchedule(coalesced) {
      if (!session || !session.active || !session.deep) return;
      const w = session.virtualizer.windowUpdates;
      session.virtualizer.enabled = true;
      w.scheduleCalls += 1;
      if (coalesced) w.scheduleCoalescedCount += 1;
    },

    recordScheduleRafFire(delayMs) {
      if (!session || !session.active || !session.deep) return;
      const w = session.virtualizer.windowUpdates;
      session.virtualizer.enabled = true;
      w.rafDelaySamples += 1;
      w.rafDelayTotalMs += delayMs;
      if (delayMs > w.rafDelayMaxMs) w.rafDelayMaxMs = delayMs;
    },

    recordWindowUpdate(info) {
      if (!session || !session.active || !session.deep) return;
      const w = session.virtualizer.windowUpdates;
      session.virtualizer.enabled = true;
      w.applyCalls += 1;
      if (info.skipped) w.skippedSameSigCount += 1;
      else w.appliedCount += 1;
      if (w.events.length < 120) {
        w.events.push(info);
      } else {
        session.virtualizer.dropped.windowEvents += 1;
      }
    },

    recordScrollRestore(startAt, endAt, mode, deltaPx) {
      if (!session || !session.active || !session.deep) return;
      const dur = Math.max(0, endAt - startAt);
      const sc = session.virtualizer.scrollRestore;
      session.virtualizer.enabled = true;
      sc.calls += 1;
      if (mode === "bottom") sc.bottomModeCount += 1;
      else if (mode === "anchor") sc.anchorModeCount += 1;
      else sc.noopCount += 1;
      sc.totalMs += dur;
      if (dur > sc.maxMs) sc.maxMs = dur;
      const absD = Math.abs(deltaPx || 0);
      if (absD > sc.maxAbsDeltaPx) sc.maxAbsDeltaPx = absD;
      if (sc.events.length < 80) {
        sc.events.push({ startAt, durationMs: dur, mode, deltaPx: r1(deltaPx || 0) });
      } else {
        session.virtualizer.dropped.scrollEvents += 1;
      }
    },
  };

  /* ══════════════════════════════════════════════════════════════════
     § 安全原型钩子工具（支持原型继承属性隔离定义与 100% 精准还原）
  ══════════════════════════════════════════════════════════════════ */

  function hookMethod(obj, key, wrapperFactory, allowInherited = false, token = activeHookToken) {
    if (!obj) return false;
    try {
      const ownDesc = Object.getOwnPropertyDescriptor(obj, key);
      if (ownDesc) {
        if (!ownDesc.configurable || typeof ownDesc.value !== "function") return false;
        const wrapped = wrapperFactory(ownDesc.value, token);
        const next = { ...ownDesc, value: wrapped };
        Object.defineProperty(obj, key, next);
        deepHooks.push({ obj, key, desc: ownDesc, next, isAccessor: false, wasOwn: true, gen: token?.gen || 0, token });
        return true;
      }
      if (!allowInherited) return false;
      const inheritedFn = obj[key];
      if (typeof inheritedFn !== "function") return false;
      const wrapped = wrapperFactory(inheritedFn, token);
      const next = { configurable: true, writable: true, enumerable: false, value: wrapped };
      Object.defineProperty(obj, key, next);
      deepHooks.push({ obj, key, desc: null, next, isAccessor: false, wasOwn: false, gen: token?.gen || 0, token });
      return true;
    } catch (_) {
      return false;
    }
  }

  function hookAccessor(obj, key, accessorFactory, token = activeHookToken) {
    if (!obj) return false;
    try {
      const desc = Object.getOwnPropertyDescriptor(obj, key);
      if (!desc || !desc.configurable || (typeof desc.get !== "function" && typeof desc.set !== "function")) {
        return false;
      }
      const patched = accessorFactory(desc, token);
      if (!patched) return false;
      const next = {
        configurable: true,
        enumerable: desc.enumerable,
        get: patched.get || desc.get,
        set: patched.set || desc.set,
      };
      Object.defineProperty(obj, key, next);
      deepHooks.push({ obj, key, desc, next, isAccessor: true, wasOwn: true, gen: token?.gen || 0, token });
      return true;
    } catch (_) {
      return false;
    }
  }

  function getCaptureFlag(options) {
    if (typeof options === "boolean") return options;
    if (options && typeof options === "object") return Boolean(options.capture);
    return false;
  }

  function getListenerBucket(target, type, capture) {
    let typeMap = idbListenerWrappers.get(target);
    if (!typeMap) {
      typeMap = new Map();
      idbListenerWrappers.set(target, typeMap);
    }
    let capMap = typeMap.get(type);
    if (!capMap) {
      capMap = new Map();
      typeMap.set(type, capMap);
    }
    let fnMap = capMap.get(capture);
    if (!fnMap) {
      fnMap = new Map();
      capMap.set(capture, fnMap);
    }
    return fnMap;
  }

  /* ══════════════════════════════════════════════════════════════════
     § LocalForage 定向实例与 Promise 链追踪器（零全局 Promise.prototype 修改！）
  ══════════════════════════════════════════════════════════════════ */

  function readLocalForageConfig(inst) {
    const cfg = inst?._config || {};
    return {
      dbName: String(cfg.name || ""),
      storeName: String(cfg.storeName || ""),
      driver: String(cfg.driver || inst?._driver || ""),
    };
  }

  function ensureLfInstanceRecord(inst, curSess, createdDuringSession = false, initStack = null) {
    if (!inst || typeof inst !== "object") return null;
    let rec = lfInstanceMeta.get(inst);
    const cfg = readLocalForageConfig(inst);
    if (!rec) {
      const stack = initStack || [];
      const loc = stack.length ? classifyStackLocation(stack) : { caller: "(created-before-deep-session)", module: "" };
      rec = {
        id: `LF#${++curSess.localForage.instanceSerial}`,
        dbName: cfg.dbName,
        storeName: cfg.storeName,
        driver: cfg.driver,
        createdDuringSession,
        creationCaller: loc.caller,
        creationModule: loc.module,
        creationStack: stack,
        configCalls: 0,
      };
      lfInstanceMeta.set(inst, rec);
      if (curSess.localForage.instances.length < 60) {
        curSess.localForage.instances.push(rec);
      }
    } else {
      if (cfg.dbName) rec.dbName = cfg.dbName;
      if (cfg.storeName) rec.storeName = cfg.storeName;
      if (cfg.driver) rec.driver = cfg.driver;
    }
    return rec;
  }

  function createTargetedLocalForagePromise(rawPromise, getItemEntry, curSess) {
    // 仅针对当前这一条 localforage.getItem() 返回的 Promise 创建定向子类，绝不触碰全局 Promise.prototype！
    class TrackedLocalForagePromise extends Promise {
      static get [Symbol.species]() {
        return Promise;
      }

      then(onFulfilled, onRejected) {
        const tp0 = now();
        const regStack = evidenceStack().slice(0, 8);
        const loc = classifyStackLocation(regStack);
        curSess.probeCostMs += now() - tp0;

        const wrapReaction = (fn, reactionKind) => {
          if (typeof fn !== "function") return fn;
          const fnName = String(fn.name || "(anonymous)");
          return function (valOrErr) {
            const tH0 = now();
            let ret;
            let threw = false;
            let errorName = "";
            try {
              ret = fn(valOrErr);
              return ret;
            } catch (err) {
              threw = true;
              errorName = String(err?.name || "Error").slice(0, 80);
              throw err;
            } finally {
              const tH1 = now();
              const syncHandlerMs = Math.max(0, tH1 - tH0);
              const hasAsyncFollowUp = Boolean(ret && typeof ret.then === "function");
              const chainRec = {
                kind: reactionKind,
                handlerName: fnName,
                caller: loc.caller,
                module: loc.module,
                registeredStack: regStack,
                startAt: tH0,
                syncHandlerMs,
                awaitMicrotaskMs: 0,
                fullTaskDrainMs: 0,
                hasAsyncFollowUp,
                asyncFollowUpWallMs: null,
                succeeded: !threw,
                errorName,
              };
              if (getItemEntry.promiseChain.length < 24) {
                getItemEntry.promiseChain.push(chainRec);
              }
              getItemEntry.thenSyncTotalMs += syncHandlerMs;

              // 严格在 onFulfilled 返回之后排入微任务：
              // 若调用方使用 `await getItem()`，V8 内部 resolve 函数已将 async 续体入队，
              // 本微任务严格排在该续体之后执行，从而精准测出 `await` 续体的完整耗时！
              scheduleMicrotaskSafe(() => {
                const mtMs = Math.max(0, now() - tH1);
                chainRec.awaitMicrotaskMs = mtMs;
                if (mtMs > getItemEntry.awaitMicrotaskMaxMs) {
                  getItemEntry.awaitMicrotaskMaxMs = mtMs;
                }
              });

              // 排入零延迟 MessageChannel 宏任务，测出本轮宏任务微任务检查点的完整排空时间（覆盖多跳 await 链）
              scheduleMacroBoundary(() => {
                const drainMs = Math.max(0, now() - tH0);
                chainRec.fullTaskDrainMs = drainMs;
                if (drainMs > getItemEntry.fullTaskDrainMs) {
                  getItemEntry.fullTaskDrainMs = drainMs;
                }
                const drainEnd = tH0 + drainMs;
                if (drainEnd > getItemEntry.drainEndAt) {
                  getItemEntry.drainEndAt = drainEnd;
                }
              });

              // 若下游返回了新的 Promise，被动观测其异步完成墙钟（不改变返回值、不包装全局 Promise）
              if (hasAsyncFollowUp) {
                const tAsync0 = tH1;
                try {
                  ret.then(
                    () => {
                      const w = Math.max(0, now() - tAsync0);
                      chainRec.asyncFollowUpWallMs = w;
                      if (w > getItemEntry.asyncFollowUpMaxMs) getItemEntry.asyncFollowUpMaxMs = w;
                    },
                    () => {
                      const w = Math.max(0, now() - tAsync0);
                      chainRec.asyncFollowUpWallMs = w;
                      if (w > getItemEntry.asyncFollowUpMaxMs) getItemEntry.asyncFollowUpMaxMs = w;
                    }
                  );
                } catch (_) {}
              }
            }
          };
        };

        return super.then(wrapReaction(onFulfilled, "fulfilled"), wrapReaction(onRejected, "rejected"));
      }
    }

    return new TrackedLocalForagePromise((resolve, reject) => {
      rawPromise.then(
        (val) => {
          const tRes = now();
          getItemEntry.resolvedAt = tRes;
          getItemEntry.dbWaitMs = Math.max(0, tRes - getItemEntry.startAt);
          getItemEntry.status = "resolved";
          getItemEntry.valueType = val === null ? "null" : Array.isArray(val) ? `array(${val.length})` : typeof val;
          resolve(val);
        },
        (err) => {
          const tRej = now();
          getItemEntry.resolvedAt = tRej;
          getItemEntry.dbWaitMs = Math.max(0, tRej - getItemEntry.startAt);
          getItemEntry.status = "rejected";
          getItemEntry.errorName = String(err?.name || "Error").slice(0, 80);
          reject(err);
        }
      );
    });
  }

  function installLocalForageHooks(token) {
    if (!isTokenActive(token)) return;
    const lf = win.localforage;
    if (!lf || typeof lf !== "object") {
      token.session.localForage.status = "not-found";
      return;
    }

    const lfProto = Object.getPrototypeOf(lf);
    const installed = [];

    // 记录默认 localforage 实例配置
    ensureLfInstanceRecord(lf, token.session, false, null);

    const wrapCreateInstance = (origCreate) => function (...args) {
      const inst = origCreate.apply(this, args);
      if (isTokenActive(token) && inst) {
        const curSess = token.session;
        try {
          const tp0 = now();
          const st = evidenceStack().slice(0, 10);
          curSess.probeCostMs += now() - tp0;
          const opt = args[0] && typeof args[0] === "object" ? args[0] : {};
          const rec = ensureLfInstanceRecord(inst, curSess, true, st);
          if (rec) {
            if (!rec.dbName && opt.name) rec.dbName = String(opt.name);
            if (!rec.storeName && opt.storeName) rec.storeName = String(opt.storeName);
            if (!rec.driver && opt.driver) rec.driver = String(opt.driver);
          }
        } catch (_) {}
      }
      return inst;
    };

    const wrapConfig = (origConfig) => function (...args) {
      const res = origConfig.apply(this, args);
      if (isTokenActive(token)) {
        const curSess = token.session;
        try {
          const tp0 = now();
          const st = evidenceStack().slice(0, 8);
          const loc = classifyStackLocation(st);
          curSess.probeCostMs += now() - tp0;
          const rec = ensureLfInstanceRecord(this, curSess, false, null);
          if (rec) rec.configCalls += 1;
          const opt = args[0] && typeof args[0] === "object" ? args[0] : {};
          if (curSess.localForage.configCalls.length < 60) {
            curSess.localForage.configCalls.push({
              startAt: now(),
              instanceId: rec?.id || "",
              dbName: String(opt.name || rec?.dbName || ""),
              storeName: String(opt.storeName || rec?.storeName || ""),
              driver: String(opt.driver || rec?.driver || ""),
              caller: loc.caller,
              module: loc.module,
              stack: st,
            });
          }
        } catch (_) {}
      }
      return res;
    };

    const wrapGetItem = (origGetItem) => function (key, callback, ...rest) {
      if (!isTokenActive(token)) {
        return origGetItem.apply(this, arguments);
      }
      const curSess = token.session;
      const tCall0 = now();
      const tp0 = now();
      const callStack = evidenceStack().slice(0, 10);
      const loc = classifyStackLocation(callStack);
      curSess.probeCostMs += now() - tp0;

      const instRec = ensureLfInstanceRecord(this, curSess, false, null);
      const cfg = readLocalForageConfig(this);
      curSess.localForage.getItemCalls += 1;

      const entry = {
        id: `LF-GET#${curSess.localForage.getItemCalls}`,
        instanceId: instRec?.id || "",
        dbName: cfg.dbName || instRec?.dbName || "",
        storeName: cfg.storeName || instRec?.storeName || "",
        driver: cfg.driver || instRec?.driver || "",
        key: String(key ?? "").slice(0, 160),
        caller: loc.caller,
        module: loc.module,
        callStack,
        startAt: tCall0,
        resolvedAt: null,
        drainEndAt: tCall0,
        dbWaitMs: 0,
        nodeCallbackMs: 0,
        thenSyncTotalMs: 0,
        awaitMicrotaskMaxMs: 0,
        fullTaskDrainMs: 0,
        asyncFollowUpMaxMs: 0,
        status: "pending",
        valueType: "",
        errorName: "",
        promiseChain: [],
      };
      if (curSess.localForage.getItemEntries.length < 120) {
        curSess.localForage.getItemEntries.push(entry);
      } else {
        curSess.localForage.dropped += 1;
      }

      // 若调用方传入了 Node 风格 callback(err, value)，包裹计时并保持原语义
      let nextArgs = arguments;
      if (typeof callback === "function") {
        const wrappedNodeCb = function (err, val) {
          const tNc0 = now();
          try {
            return callback.apply(this, arguments);
          } finally {
            entry.nodeCallbackMs += Math.max(0, now() - tNc0);
          }
        };
        nextArgs = [key, wrappedNodeCb, ...rest];
      }

      const rawPromise = origGetItem.apply(this, nextArgs);
      if (rawPromise && typeof rawPromise.then === "function") {
        try {
          return createTargetedLocalForagePromise(rawPromise, entry, curSess);
        } catch (_) {
          return rawPromise;
        }
      }
      return rawPromise;
    };

    // 优先挂在 LocalForage.prototype 上（同时捕获启动时已创建的实例和新实例）
    const targets = [];
    if (lfProto && lfProto !== Object.prototype) targets.push([lfProto, "proto"]);
    targets.push([lf, "root"]);

    for (const [obj, tag] of targets) {
      if (Object.getOwnPropertyDescriptor(obj, "createInstance")) {
        if (hookMethod(obj, "createInstance", wrapCreateInstance)) installed.push(`${tag}.createInstance`);
      }
      if (Object.getOwnPropertyDescriptor(obj, "config")) {
        if (hookMethod(obj, "config", wrapConfig)) installed.push(`${tag}.config`);
      }
      if (Object.getOwnPropertyDescriptor(obj, "getItem")) {
        if (hookMethod(obj, "getItem", wrapGetItem)) installed.push(`${tag}.getItem`);
      }
    }

    session.localForage.hooksInstalled = installed;
    session.localForage.status = installed.length > 0 ? "tracked" : "unsupported";
  }

  /* ══════════════════════════════════════════════════════════════════
     § 深度归因临时钩子安装与完整还原
  ══════════════════════════════════════════════════════════════════ */

  function installDeepAnalyzerHooks() {
    removeDeepAnalyzerHooks();
    if (!session || !session.deep) return;

    const token = { gen: session.gen, session, alive: true };
    activeHookToken = token;

    idbReqMeta = new WeakMap();
    idbPropOrig = new WeakMap();
    idbListenerWrappers = new WeakMap();
    lfInstanceMeta = new WeakMap();

    // 1. JSON.parse 探针（强绑定本轮 session generation，旧轮次结束后永久直通失效）
    hookMethod(win.JSON, "parse", (origParse) => function (...args) {
      if (!isTokenActive(token)) return origParse.apply(this, args);
      const curSess = token.session;
      const raw = args[0];
      const byteLen = typeof raw === "string" ? raw.length : 0;
      const t0 = now();
      try {
        return origParse.apply(this, args);
      } finally {
        const dur = now() - t0;
        const jp = curSess.jsonParse;
        jp.calls += 1;
        jp.totalBytes += byteLen;
        jp.totalMs += dur;
        if (dur > jp.maxMs) jp.maxMs = dur;
        if (byteLen >= 2048 || dur >= 0.8) {
          jp.trackedCalls += 1;
          if (jp.entries.length < 150) {
            const tp0 = now();
            const st = dur >= 2 || byteLen >= 65536 ? evidenceStack().slice(0, 8) : [];
            curSess.probeCostMs += now() - tp0;
            jp.entries.push({ startAt: t0, durationMs: dur, bytes: byteLen, stack: st });
          } else {
            jp.dropped += 1;
          }
        }
      }
    }, false, token);

    // 2. IndexedDB 深度归因（严格修正微任务测量顺序：在业务回调 return 之后入队微任务 + 宏任务边界）
    const idbCaps = session.idb.trackingCapabilities;

    function createIdbBusinessWrapper({ meta, callbackType, origHandler, isObjectListener, regStack, regCaller }) {
      const cbName = isObjectListener
        ? `${origHandler.constructor?.name || "Object"}.handleEvent`
        : String(origHandler.name || "(anonymous)");

      const wrapped = function (...evArgs) {
        const curSess = meta.sess;
        if (!isTokenActive(token) || curSess !== token.session) {
          return isObjectListener
            ? origHandler.handleEvent.apply(origHandler, evArgs)
            : origHandler.apply(this, evArgs);
        }
        const tCb0 = now();
        let ret;
        let succeeded = true;
        let errorName = "";
        try {
          ret = isObjectListener
            ? origHandler.handleEvent.apply(origHandler, evArgs)
            : origHandler.apply(this, evArgs);
          return ret;
        } catch (err) {
          succeeded = false;
          errorName = String(err?.name || "Error").slice(0, 80);
          throw err;
        } finally {
          const tAfterSync = now();
          const execMs = Math.max(0, tAfterSync - tCb0);
          const hasAsyncFollowUp = Boolean(ret && typeof ret.then === "function");
          const cbRec = {
            dbName: meta.entry.dbName,
            storeName: meta.entry.storeName,
            op: meta.entry.op,
            callbackType,
            callbackName: cbName,
            registeredAt: regCaller,
            startAt: tCb0,
            executionMs: execMs,
            postCallbackMicrotaskMs: 0,
            postCallbackTaskDrainMs: 0,
            stack: regStack,
            succeeded,
            errorName,
            hasAsyncFollowUp,
          };
          if (meta.entry.callbacks.length < 20) {
            meta.entry.callbacks.push(cbRec);
          }
          meta.entry.businessCallbackMs += execMs;
          meta.entry.hasTrackedBusinessCallback = true;
          curSess.idb.businessCallbackCount += 1;
          curSess.idb.totalBusinessCallbackMs += execMs;
          if (execMs > curSess.idb.maxBusinessCallbackMs) {
            curSess.idb.maxBusinessCallbackMs = execMs;
          }

          // 关键修复：微任务严格在业务回调返回之后入队，排在业务回调 resolve() 触发的 .then() 之后！
          scheduleMicrotaskSafe(() => {
            const mtMs = Math.max(0, now() - tAfterSync);
            cbRec.postCallbackMicrotaskMs = mtMs;
            if (mtMs > meta.entry.postCallbackMicrotaskMs) {
              meta.entry.postCallbackMicrotaskMs = mtMs;
            }
            curSess.idb.totalPostCallbackMicrotaskMs += mtMs;
            if (mtMs > curSess.idb.maxPostCallbackMicrotaskMs) {
              curSess.idb.maxPostCallbackMicrotaskMs = mtMs;
            }
          });

          // 宏任务边界：完整测出该 IDB 回调触发的所有微任务（含多跳 await 链）何时彻底排空
          scheduleMacroBoundary(() => {
            const drainMs = Math.max(0, now() - tAfterSync);
            cbRec.postCallbackTaskDrainMs = drainMs;
            if (drainMs > meta.entry.postCallbackTaskDrainMs) {
              meta.entry.postCallbackTaskDrainMs = drainMs;
            }
            curSess.idb.totalPostCallbackTaskDrainMs += drainMs;
            if (drainMs > curSess.idb.maxPostCallbackTaskDrainMs) {
              curSess.idb.maxPostCallbackTaskDrainMs = drainMs;
            }
          });
        }
      };
      return wrapped;
    }

    if (win.IDBRequest?.prototype) {
      for (const propName of ["onsuccess", "onerror"]) {
        const ok = hookAccessor(win.IDBRequest.prototype, propName, (origDesc) => {
          if (typeof origDesc.set !== "function") return null;
          return {
            get() {
              const saved = idbPropOrig.get(this);
              if (saved && propName in saved) return saved[propName];
              return origDesc.get ? origDesc.get.call(this) : null;
            },
            set(fn) {
              if (!isTokenActive(token)) {
                return origDesc.set.call(this, fn);
              }
              const meta = idbReqMeta.get(this);
              if (!meta || meta.sess !== token.session || !meta.sess?.active || typeof fn !== "function") {
                const saved = idbPropOrig.get(this);
                if (saved) delete saved[propName];
                return origDesc.set.call(this, fn);
              }
              let saved = idbPropOrig.get(this);
              if (!saved) {
                saved = {};
                idbPropOrig.set(this, saved);
              }
              saved[propName] = fn;
              const tp0 = now();
              const regStack = evidenceStack().slice(0, 8);
              const { caller: regCaller } = classifyStackLocation(regStack);
              meta.sess.probeCostMs += now() - tp0;
              const wrapped = createIdbBusinessWrapper({
                meta,
                callbackType: propName,
                origHandler: fn,
                isObjectListener: false,
                regStack,
                regCaller,
              });
              return origDesc.set.call(this, wrapped);
            },
          };
        });
        idbCaps[propName] = ok ? "tracked" : "unsupported";
      }

      // 仅挂载在 IDBRequest.prototype 上（绝不修改全局 EventTarget.prototype！）
      const okAdd = hookMethod(
        win.IDBRequest.prototype,
        "addEventListener",
        (origAdd) => function (type, listener, options) {
          if (
            !isTokenActive(token) ||
            (type !== "success" && type !== "error") ||
            !listener
          ) {
            return origAdd.call(this, type, listener, options);
          }
          const meta = idbReqMeta.get(this);
          if (!meta || meta.sess !== token.session || !meta.sess?.active || listener.__ftIdbPassiveProbe) {
            return origAdd.call(this, type, listener, options);
          }
          const isFn = typeof listener === "function";
          const isObj = !isFn && typeof listener === "object" && typeof listener.handleEvent === "function";
          if (!isFn && !isObj) {
            return origAdd.call(this, type, listener, options);
          }
          const capture = getCaptureFlag(options);
          const bucket = getListenerBucket(this, type, capture);
          if (bucket.has(listener)) {
            return origAdd.call(this, type, bucket.get(listener), options);
          }
          const tp0 = now();
          const regStack = evidenceStack().slice(0, 8);
          const { caller: regCaller } = classifyStackLocation(regStack);
          meta.sess.probeCostMs += now() - tp0;
          const wrapped = createIdbBusinessWrapper({
            meta,
            callbackType: isObj ? `addEventListener:${type}:handleEvent` : `addEventListener:${type}:fn`,
            origHandler: listener,
            isObjectListener: isObj,
            regStack,
            regCaller,
          });
          bucket.set(listener, wrapped);
          return origAdd.call(this, type, wrapped, options);
        },
        true
      );

      const okRem = hookMethod(
        win.IDBRequest.prototype,
        "removeEventListener",
        (origRem) => function (type, listener, options) {
          if ((type === "success" || type === "error") && listener) {
            const capture = getCaptureFlag(options);
            const typeMap = idbListenerWrappers.get(this);
            const capMap = typeMap?.get(type);
            const fnMap = capMap?.get(capture);
            const wrapped = fnMap?.get(listener);
            if (wrapped) {
              fnMap.delete(listener);
              return origRem.call(this, type, wrapped, options);
            }
          }
          return origRem.call(this, type, listener, options);
        },
        true
      );

      idbCaps.addEventListener = okAdd ? "tracked" : "unsupported";
      idbCaps.removeEventListener = okRem ? "tracked" : "unsupported";
    }

    const wrapIdbRead = (opName) => (origFn) => function (...args) {
      const req = origFn.apply(this, args);
      if (!isTokenActive(token) || !req || typeof req.addEventListener !== "function") {
        return req;
      }
      try {
        const curSess = token.session;
        const tStart = now();
        let storeName = "";
        let dbName = "";
        try {
          storeName = String(this?.name || this?.objectStore?.name || "");
          dbName = String(this?.transaction?.db?.name || this?.objectStore?.transaction?.db?.name || "");
        } catch (_) {}
        curSess.idb.calls += 1;
        const tp0 = now();
        const reqStack = evidenceStack().slice(0, 8);
        curSess.probeCostMs += now() - tp0;
        const entry = {
          op: opName,
          dbName,
          storeName,
          startAt: tStart,
          readyAt: null,
          waitMs: 0,
          businessCallbackMs: 0,
          postCallbackMicrotaskMs: 0,
          postCallbackTaskDrainMs: 0,
          postEventMicrotaskGapMs: 0,
          hasTrackedBusinessCallback: false,
          status: "pending",
          stack: reqStack,
          callbacks: [],
        };
        if (curSess.idb.entries.length < 200) curSess.idb.entries.push(entry);
        else curSess.idb.dropped += 1;

        idbReqMeta.set(req, { entry, sess: curSess });

        const makeProbe = (statusLabel) => {
          const fn = () => {
            const tDone = now();
            entry.readyAt = tDone;
            entry.waitMs = Math.max(0, tDone - tStart);
            entry.status = statusLabel;
            curSess.idb.completed += 1;
            if (statusLabel === "error") curSess.idb.errors += 1;
            curSess.idb.totalWaitMs += entry.waitMs;
            if (entry.waitMs > curSess.idb.maxWaitMs) curSess.idb.maxWaitMs = entry.waitMs;

            // 仅在无业务回调接管时作为参考间隔，且明确区分命名 postEventMicrotaskGapMs
            scheduleMicrotaskSafe(() => {
              const gapMs = Math.max(0, now() - tDone);
              entry.postEventMicrotaskGapMs = gapMs;
              curSess.idb.totalPostEventMicrotaskGapMs += gapMs;
              if (gapMs > curSess.idb.maxPostEventMicrotaskGapMs) {
                curSess.idb.maxPostEventMicrotaskGapMs = gapMs;
              }
            });
          };
          fn.__ftIdbPassiveProbe = true;
          return fn;
        };
        req.addEventListener("success", makeProbe("ok"), { once: true });
        req.addEventListener("error", makeProbe("error"), { once: true });
      } catch (_) {}
      return req;
    };

    if (win.IDBObjectStore?.prototype) {
      for (const op of ["get", "getAll", "getAllKeys", "count", "openCursor", "openKeyCursor"]) {
        hookMethod(win.IDBObjectStore.prototype, op, wrapIdbRead(`store.${op}`));
      }
    }
    if (win.IDBIndex?.prototype) {
      for (const op of ["get", "getAll", "openCursor"]) {
        hookMethod(win.IDBIndex.prototype, op, wrapIdbRead(`index.${op}`));
      }
    }
    if (win.IDBFactory?.prototype) {
      hookMethod(win.IDBFactory.prototype, "open", wrapIdbRead("db.open"));
    }

    // 3. 定向 LocalForage 实例 & getItem Promise 链追踪
    installLocalForageHooks(token);

    // 4. 图片解码探针
    if (win.HTMLImageElement?.prototype) {
      hookMethod(win.HTMLImageElement.prototype, "decode", (origDecode) => function (...args) {
        if (!isTokenActive(token)) return origDecode.apply(this, args);
        const curSess = token.session;
        const t0 = now();
        const src = evidenceUrl(this?.currentSrc || this?.src || "");
        curSess.images.decodeCalls += 1;
        const p = origDecode.apply(this, args);
        if (p && typeof p.then === "function") {
          return p.then(
            (v) => {
              const dur = now() - t0;
              curSess.images.decodeTotalMs += dur;
              if (dur > curSess.images.decodeMaxMs) curSess.images.decodeMaxMs = dur;
              if (curSess.images.decodeEntries.length < 120) {
                curSess.images.decodeEntries.push({
                  startAt: t0,
                  durationMs: dur,
                  src,
                  w: this?.naturalWidth || 0,
                  h: this?.naturalHeight || 0,
                  ok: true,
                });
              } else {
                curSess.images.dropped += 1;
              }
              return v;
            },
            (err) => {
              const dur = now() - t0;
              curSess.images.decodeFailed += 1;
              curSess.images.decodeTotalMs += dur;
              if (curSess.images.decodeEntries.length < 120) {
                curSess.images.decodeEntries.push({ startAt: t0, durationMs: dur, src, ok: false });
              }
              throw err;
            }
          );
        }
        return p;
      });
    }

    // 5. #chat 图片 load / error 捕获监听
    const chatEl = doc.getElementById("chat");
    if (chatEl) {
      imgAbort = new win.AbortController();
      const sig = { capture: true, passive: true, signal: imgAbort.signal };
      const onImgDone = (ok) => (e) => {
        if (!isTokenActive(token)) return;
        const curSess = token.session;
        const t = e.target;
        if (!t || t.nodeType !== 1 || t.tagName !== "IMG") return;
        if (ok) curSess.images.domLoadedCount += 1;
        else curSess.images.domErrorCount += 1;
        if (curSess.images.domLoadEntries.length < 120) {
          curSess.images.domLoadEntries.push({
            at: now(),
            ok,
            src: evidenceUrl(t.currentSrc || t.src || ""),
            w: t.naturalWidth || 0,
            h: t.naturalHeight || 0,
          });
        }
      };
      chatEl.addEventListener("load", onImgDone(true), sig);
      chatEl.addEventListener("error", onImgDone(false), sig);
    }
  }

  function removeDeepAnalyzerHooks() {
    if (activeHookToken) {
      activeHookToken.alive = false;
      activeHookToken = null;
    }
    const skippedThirdParty = [];
    let restoredCount = 0;
    for (let i = deepHooks.length - 1; i >= 0; i--) {
      const h = deepHooks[i];
      if (h.token) h.token.alive = false;
      const { obj, key, desc, next, isAccessor, wasOwn, gen } = h;
      try {
        const cur = Object.getOwnPropertyDescriptor(obj, key);
        if (!cur) continue;
        const matches = isAccessor
          ? cur.get === next.get && cur.set === next.set
          : cur.value === next.value;
        if (!matches) {
          const rec = { key, gen, reason: "third-party-wrapper-detected", retiredAt: Date.now() };
          skippedThirdParty.push(rec);
          unrestoredHookRecords.push(rec);
          continue;
        }
        if (wasOwn && desc) {
          Object.defineProperty(obj, key, desc);
        } else {
          delete obj[key];
        }
        restoredCount += 1;
      } catch (_) {
        const rec = { key, gen, reason: "restore-error", retiredAt: Date.now() };
        skippedThirdParty.push(rec);
        unrestoredHookRecords.push(rec);
      }
    }
    deepHooks = [];
    lastCleanupReport = {
      restoredCount,
      skippedThirdParty,
      totalRetiredUnrestored: unrestoredHookRecords.length,
    };
    if (imgAbort) {
      try { imgAbort.abort(); } catch (_) {}
      imgAbort = null;
    }
  }

  function startRenderMonitors() {
    stopRenderMonitors();
    if (!session) return;

    try {
      const supported = win.PerformanceObserver?.supportedEntryTypes || [];
      if (supported.includes("paint")) {
        paintObserver = new win.PerformanceObserver((list) => {
          if (!session || !session.active) return;
          for (const e of list.getEntries()) {
            if (e.startTime >= session.t0 - 10) {
              session.paintEntries.push({ name: e.name, startAt: e.startTime, durationMs: e.duration || 0 });
            }
          }
        });
        paintObserver.observe({ type: "paint", buffered: false });
      }
    } catch (_) {
      paintObserver = null;
    }

    session.frameSamples.lastAt = now();
    const tick = (ts) => {
      if (!session || !session.active) {
        frameRafId = null;
        return;
      }
      const fs = session.frameSamples;
      const gap = ts - fs.lastAt;
      fs.lastAt = ts;
      fs.count += 1;
      if (gap > fs.maxGapMs) fs.maxGapMs = gap;
      if (gap > 24) {
        fs.droppedCount += Math.max(1, Math.round(gap / 16.67) - 1);
        if (fs.gaps.length < 100) {
          fs.gaps.push({ startAt: ts - gap, durationMs: gap });
        }
      }
      frameRafId = win.requestAnimationFrame(tick);
    };
    frameRafId = win.requestAnimationFrame(tick);
  }

  function stopRenderMonitors() {
    if (paintObserver) {
      try { paintObserver.disconnect(); } catch (_) {}
      paintObserver = null;
    }
    if (frameRafId !== null) {
      win.cancelAnimationFrame(frameRafId);
      frameRafId = null;
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     § 零重入 DOM / STYLE / Forced Reflow 深度操作采集
  ══════════════════════════════════════════════════════════════════ */

  function onDeepDomOp(label, startAt, durationMs, target, argNodes = null, receiverNode = null, expectedGen = null) {
    if (inDomOpProbe || !session || !session.active || !session.intrusive) return;
    if (expectedGen !== null && session.gen !== expectedGen) return;
    inDomOpProbe = true;
    try {
      // 1. STYLE 注入与修改（排除纯读取 style.textContent:get，使用原生 getter 防重入死循环！）
      if (label.startsWith("style.") && label !== "style.textContent:get" && label !== "style.querySelector" && label !== "style.querySelectorAll") {
        const tp0 = now();
        const parentNode = receiverNode && receiverNode !== target ? receiverNode : target?.parentNode || null;
        const inConnectedDom = Boolean(target?.isConnected || parentNode?.isConnected);
        if (inConnectedDom) {
          dirtyLayoutFlag = true;
          lastDirtyAt = startAt + durationMs;
        }
        const cssText = safeReadTextContent(target);
        const contentLength = cssText.length;
        const contentHash = contentLength > 0 ? fnv1aHex(cssText) : "00000000";
        const stack = evidenceStack().slice(0, 14);
        const { caller, module: modName } = classifyStackLocation(stack);
        const parentTarget = describeNodeWithParent(parentNode);
        const targetStr = evidenceTarget(target) || "style";

        const sr = session.styleRecalcOps;
        sr.calls += 1;
        sr.totalMs += durationMs;
        if (durationMs > sr.maxMs) sr.maxMs = durationMs;

        const entry = {
          label,
          startAt,
          durationMs,
          parentTarget,
          target: targetStr,
          inConnectedDom,
          contentLength,
          contentHash,
          caller,
          module: modName,
          triggeredStyleCalc: false,
        };
        sr.lastStyleOpAt = startAt + durationMs;
        sr.lastStyleOpEntry = entry;

        if (sr.entries.length < 150) sr.entries.push(entry);
        else sr.dropped += 1;

        const gKey = `${modName}|${caller}|${contentHash}`;
        let grp = sr.groups.get(gKey);
        if (!grp) {
          grp = {
            module: modName,
            caller,
            contentHash,
            contentLength,
            count: 0,
            connectedCount: 0,
            detachedCount: 0,
            totalMs: 0,
            maxMs: 0,
            firstAt: startAt,
            lastAt: startAt,
            sampleParentTarget: parentTarget,
            sampleTarget: targetStr,
            sampleStack: stack,
          };
          sr.groups.set(gKey, grp);
        }
        grp.count += 1;
        if (inConnectedDom) grp.connectedCount += 1;
        else grp.detachedCount += 1;
        grp.totalMs += durationMs;
        if (durationMs > grp.maxMs) grp.maxMs = durationMs;
        grp.lastAt = startAt;

        session.probeCostMs += now() - tp0;
        return;
      }

      // 2. DOM 写入
      if (DOM_WRITE_KEYS.has(label)) {
        dirtyLayoutFlag = true;
        lastDirtyAt = startAt + durationMs;

        if (!isVirtualizerApplying()) {
          const chatEl = doc.getElementById("chat");
          const isInChat =
            chatEl &&
            target &&
            (target === chatEl ||
              (target.nodeType === 1 && (target.classList?.contains("mes") || chatEl.contains(target))));
          if (isInChat) {
            const md = session.messageDom;
            md.nativeOps += 1;
            if (md.firstAt === null) md.firstAt = startAt;
            md.lastAt = startAt + durationMs;
            if (durationMs > md.maxOpMs) md.maxOpMs = durationMs;

            if (label === "innerHTML:set" || label === "outerHTML:set" || label === "insertAdjacentHTML") {
              md.innerHtmlSetCount += 1;
              md.innerHtmlTotalMs += durationMs;
            } else {
              md.insertTotalMs += durationMs;
            }

            if (Array.isArray(argNodes)) {
              for (let i = 0; i < argNodes.length; i++) {
                const nd = argNodes[i];
                if (nd?.nodeType === 1 && nd.classList?.contains("mes")) {
                  md.mesInsertedCount += 1;
                }
              }
            }

            if (durationMs >= 2 && md.entries.length < 200) {
              const tp0 = now();
              const st = durationMs >= 4 ? evidenceStack().slice(0, 8) : [];
              session.probeCostMs += now() - tp0;
              md.entries.push({
                label,
                startAt,
                durationMs,
                target: evidenceTarget(target),
                stack: st,
              });
            } else if (durationMs >= 2) {
              md.dropped += 1;
            }
          }
        }
        return;
      }

      // 3. 强制布局与滚动读取归因
      const isLayoutForce = LAYOUT_FORCE_KEYS.has(label);
      const isStyleRead = STYLE_READ_KEYS.has(label);
      if (isLayoutForce || isStyleRead) {
        const hasPendingDomWrite = Boolean(dirtyLayoutFlag);
        const triggeredForcedLayout = Boolean(
          (isLayoutForce && (hasPendingDomWrite || durationMs >= 1.5)) ||
          (isStyleRead && durationMs >= 1.0)
        );
        const inVirt = Boolean(isVirtualizerApplying());
        const targetStr = evidenceTarget(target);

        const fr = session.forcedReflow;
        const isScrollMetric =
          (label === "scrollHeight:get" ||
            label === "scrollTop:get" ||
            label === "scrollTop:set" ||
            label === "clientHeight:get") &&
          (targetStr === "div#chat" || targetStr === "div#user_avatar_block" || targetStr === "div#rm_print_characters_block");

        if (triggeredForcedLayout || isScrollMetric) {
          if (isLayoutForce && hasPendingDomWrite && durationMs >= 0.2) {
            dirtyLayoutFlag = false;
          }
          if (triggeredForcedLayout && durationMs >= 1.0 && session.styleRecalcOps.lastStyleOpEntry) {
            if (startAt - session.styleRecalcOps.lastStyleOpAt <= 16) {
              session.styleRecalcOps.lastStyleOpEntry.triggeredStyleCalc = true;
            }
          }

          fr.calls += 1;
          if (triggeredForcedLayout) fr.forcedCalls += 1;
          fr.totalMs += durationMs;
          if (durationMs > fr.maxMs) fr.maxMs = durationMs;

          const agg = fr.byApi[label] || (fr.byApi[label] = { calls: 0, forcedCalls: 0, totalMs: 0, maxMs: 0 });
          agg.calls += 1;
          if (triggeredForcedLayout) agg.forcedCalls += 1;
          agg.totalMs += durationMs;
          if (durationMs > agg.maxMs) agg.maxMs = durationMs;

          const needStack = durationMs >= 1.0 || isScrollMetric;
          let stack = [];
          let caller = "";
          let modName = inVirt ? "Freesia-Turbo: Virtualizer" : "";
          if (needStack) {
            const tp0 = now();
            stack = evidenceStack().slice(0, 10);
            const loc = classifyStackLocation(stack);
            caller = loc.caller;
            modName = inVirt ? "Freesia-Turbo: Virtualizer" : loc.module;
            session.probeCostMs += now() - tp0;

            const mAgg = fr.byModule[modName] || (fr.byModule[modName] = { calls: 0, totalMs: 0, maxMs: 0 });
            mAgg.calls += 1;
            mAgg.totalMs += durationMs;
            if (durationMs > mAgg.maxMs) mAgg.maxMs = durationMs;
          }

          if (isScrollMetric && fr.scrollReads.length < 200) {
            fr.scrollReads.push({
              label,
              target: targetStr,
              startAt,
              durationMs,
              hasPendingDomWrite,
              triggeredForcedLayout,
              inVirtualizer: inVirt,
              caller,
              module: modName,
            });
          }

          if (durationMs >= 1.0 && fr.entries.length < 200) {
            fr.entries.push({
              label,
              startAt,
              durationMs,
              target: targetStr,
              caller,
              module: modName,
              hasPendingDomWrite,
              triggeredForcedLayout,
              inVirtualizer: inVirt,
              sinceDirtyMs: hasPendingDomWrite ? r1(Math.max(0, startAt - lastDirtyAt)) : null,
              stack,
            });
          } else if (durationMs >= 1.0) {
            fr.dropped += 1;
          }
        }
      }
    } finally {
      inDomOpProbe = false;
    }
  }

  function beginSession(t0, deep, { intrusive = false } = {}) {
    discardSession();
    dirtyLayoutFlag = false;
    lastDirtyAt = 0;
    inDomOpProbe = false;
    // Native deep mode preserves the host API identities and executes no IDB / JSON /
    // LocalForage / image-decode wrappers. Intrusive hooks are retained solely for
    // isolated developer investigations, never selected by the benchmark UI.
    session = makeEmptySession(t0, deep, Boolean(deep && intrusive));
    startRenderMonitors();
    if (session.intrusive) installDeepAnalyzerHooks();
  }

  function freezeSession() {
    if (session) session.active = false;
    stopRenderMonitors();
    removeDeepAnalyzerHooks();
    dirtyLayoutFlag = false;
    inDomOpProbe = false;
  }

  function discardSession() {
    freezeSession();
    session = null;
  }

  function finalizeSession({
    t0,
    tEvent,
    tRaf1,
    tPaint,
    tEnd,
    preEmitMs,
    forensicEvidence,
    paintProbe,
    chatChangedListeners,
    chatLoadedListeners,
    rawEvents,
    resourceEntries,
  }) {
    const s = session;
    if (s) s.active = false;
    stopRenderMonitors();
    removeDeepAnalyzerHooks();
    session = null;
    dirtyLayoutFlag = false;
    inDomOpProbe = false;

    if (!s) return null;

    const rel = (ts) => (Number.isFinite(ts) ? r1(Math.max(0, ts - t0)) : null);
    const totalWindowMs = r1(Math.max(0, tEnd - t0));
    const inWin = (ts) => Number.isFinite(ts) && ts >= t0 - 20 && ts <= tEnd + 5;

    const phaseBounds = [
      ["A.读盘插DOM", t0, preEmitMs === null ? tEvent : t0 + preEmitMs],
      ["B.监听排队", preEmitMs === null ? tEvent : t0 + preEmitMs, tEvent],
      ["C1.帧前排空", tEvent, tRaf1],
      ["C2.首帧绘制", tRaf1, tPaint],
      ["D.异步稳定", tPaint, tEnd],
    ];
    const tagPhase = (at) => {
      if (preEmitMs !== null && at < t0 + preEmitMs) return "A.读盘插DOM";
      if (at < tEvent) return "B.监听排队";
      if (at < tRaf1) return "C1.帧前排空";
      if (at <= tPaint + 4) return "C2.首帧绘制";
      return "D.异步稳定";
    };

    const mergedResMap = new Map();
    const pushRes = (url, initiatorType, startTime, duration, transferSize, decodedBodySize) => {
      if (!inWin(startTime)) return;
      const key = `${url}|${Math.round(startTime * 100)}|${Math.round((duration || 0) * 10)}|${decodedBodySize || 0}`;
      if (!mergedResMap.has(key)) {
        mergedResMap.set(key, {
          url,
          initiatorType: initiatorType || "",
          startTime,
          duration: duration || 0,
          transferSize: transferSize || 0,
          decodedBodySize: decodedBodySize || 0,
        });
      }
    };
    for (const r of forensicEvidence?.resourceTiming || []) {
      pushRes(r.url, r.initiatorType, r.startTime, r.duration, r.transferSize, r.decodedBodySize);
    }
    for (const r of resourceEntries || []) {
      pushRes(evidenceUrl(r.name), r.initiatorType, r.startTime, r.duration, r.transferSize, r.decodedBodySize);
    }
    const imgResources = Array.from(mergedResMap.values())
      .filter((r) => {
        const u = String(r.url || "");
        return (
          r.initiatorType === "img" ||
          /\/(thumbnail|avatars|characters|User(?:%20|\s)Avatars|backgrounds)\b|\.(png|jpe?g|webp|gif|avif|svg)(?:\?|$)/i.test(u)
        );
      })
      .sort((a, b) => a.startTime - b.startTime)
      .slice(0, 200)
      .map((r) => ({
        url: r.url,
        offsetMs: rel(r.startTime),
        durationMs: r1(r.duration),
        transferSize: r.transferSize || 0,
        decodedBodySize: r.decodedBodySize || 0,
      }));

    const ccEmitEv = (rawEvents || []).find((e) => /^chat_id_changed(?:\s*\(wait\))?$/i.test(e.name));
    const ccEmitStartOffset = ccEmitEv ? ccEmitEv.offsetMs : preEmitMs;
    const ownerRepeatMap = new Map();
    for (const lr of chatChangedListeners || []) {
      const k = `${lr.extLabel || lr.guess}|${lr.fnName || ""}|${lr.sourcePath || ""}`;
      ownerRepeatMap.set(k, (ownerRepeatMap.get(k) || 0) + 1);
    }
    const ccQueueEntries = (chatChangedListeners || []).map((lr) => {
      const k = `${lr.extLabel || lr.guess}|${lr.fnName || ""}|${lr.sourcePath || ""}`;
      const queueWaitMs = ccEmitStartOffset !== null ? r1(Math.max(0, lr.offsetMs - ccEmitStartOffset)) : null;
      const syncCpuMs = r1(lr.syncMs);
      const asyncCompletionMs = r1(Math.max(0, lr.totalMs - lr.syncMs));
      return {
        index: lr.index,
        owner: lr.extLabel || lr.guess,
        fnName: lr.fnName || "(anonymous)",
        sourcePath: lr.sourcePath || "",
        offsetMs: lr.offsetMs,
        queueWaitMs,
        queueDelayMs: queueWaitMs,
        syncCpuMs,
        syncMs: syncCpuMs,
        asyncCompletionMs,
        asyncWallMs: asyncCompletionMs,
        totalWallMs: r1(lr.totalMs),
        totalMs: r1(lr.totalMs),
        repeatCount: ownerRepeatMap.get(k) || 1,
        triggeredUrls: lr.triggeredUrls || [],
      };
    });

    const sortedBySyncMs = ccQueueEntries
      .slice()
      .sort((a, b) => b.syncCpuMs - a.syncCpuMs)
      .slice(0, 10)
      .map((x) => ({ index: x.index, owner: x.owner, fnName: x.fnName, sourcePath: x.sourcePath, syncCpuMs: x.syncCpuMs, queueWaitMs: x.queueWaitMs }));

    const sortedByAsyncMs = ccQueueEntries
      .slice()
      .sort((a, b) => b.asyncCompletionMs - a.asyncCompletionMs)
      .slice(0, 10)
      .map((x) => ({ index: x.index, owner: x.owner, fnName: x.fnName, sourcePath: x.sourcePath, asyncCompletionMs: x.asyncCompletionMs, triggeredUrls: x.triggeredUrls }));

    const fetchJsonReads = (forensicEvidence?.fetches || [])
      .filter((f) => f.responseReadWallMs > 0 || (f.reads && f.reads.length > 0))
      .slice(0, 60)
      .map((f) => ({
        url: f.url,
        method: f.method,
        offsetMs: rel(f.startAt),
        responseReadWallMs: r1(f.responseReadWallMs),
        bytes: f.bytes || 0,
      }));

    const idbEntriesClean = s.idb.entries.filter((e) => inWin(e.startAt)).map((e) => ({
      op: e.op,
      dbName: e.dbName,
      storeName: e.storeName,
      offsetMs: rel(e.startAt),
      waitMs: r1(e.waitMs),
      businessCallbackMs: r2(e.businessCallbackMs),
      postCallbackMicrotaskMs: r2(e.postCallbackMicrotaskMs),
      postCallbackTaskDrainMs: r2(e.postCallbackTaskDrainMs),
      postEventMicrotaskGapMs: r2(e.postEventMicrotaskGapMs),
      status: e.status,
      phase: tagPhase(e.startAt),
      stack: e.stack,
      callbacks: (e.callbacks || []).map((cb) => ({
        dbName: cb.dbName,
        storeName: cb.storeName,
        op: cb.op,
        callbackType: cb.callbackType,
        callbackName: cb.callbackName,
        registeredAt: cb.registeredAt,
        offsetMs: rel(cb.startAt),
        executionMs: r2(cb.executionMs),
        postCallbackMicrotaskMs: r2(cb.postCallbackMicrotaskMs),
        postCallbackTaskDrainMs: r2(cb.postCallbackTaskDrainMs),
        stack: cb.stack,
        succeeded: cb.succeeded,
        errorName: cb.errorName,
        hasAsyncFollowUp: cb.hasAsyncFollowUp,
      })),
    }));

    // LocalForage 下游业务函数时间窗关联（把 resolvedAt..drainEndAt 内真正执行的业务函数与事件串起来）
    const forensicOps = forensicEvidence?.operations || [];
    const forensicEvents = forensicEvidence?.events || [];

    function correlateDownstreamWork(resAt, drainEndAt) {
      if (!Number.isFinite(resAt)) return null;
      const winEnd = Math.max(resAt + 5, drainEndAt || resAt + 5);
      const inSpan = (ts) => Number.isFinite(ts) && ts >= resAt - 2 && ts <= winEnd + 2;

      const emittedEvents = forensicEvents
        .filter((ev) => inSpan(ev.startAt))
        .slice(0, 15)
        .map((ev) => ({
          name: ev.name,
          offsetMs: rel(ev.startAt),
          syncMs: r2(ev.syncMs),
          totalMs: r2(ev.totalMs),
        }));

      // 从 slow operations + messageDom + forcedReflow 提取该时间窗内实际跑过的业务函数
      const fnAgg = new Map();
      const addFnHit = (caller, modName, label, durMs) => {
        const k = `${modName}|${caller}|${label}`;
        const row = fnAgg.get(k) || { module: modName, caller, operation: label, calls: 0, totalMs: 0, maxMs: 0 };
        row.calls += 1;
        row.totalMs = r2(row.totalMs + (durMs || 0));
        row.maxMs = r2(Math.max(row.maxMs, durMs || 0));
        fnAgg.set(k, row);
      };

      for (const op of forensicOps) {
        if (!inSpan(op.startAt)) continue;
        const loc = classifyStackLocation(op.stack);
        addFnHit(loc.caller, loc.module, op.label, op.durationMs);
      }
      for (const rf of s.forcedReflow.entries) {
        if (!inSpan(rf.startAt)) continue;
        addFnHit(rf.caller || "(unknown)", rf.module || "未知来源", `reflow:${rf.label}`, rf.durationMs);
      }

      const businessFunctions = Array.from(fnAgg.values())
        .sort((a, b) => b.totalMs - a.totalMs || b.calls - a.calls)
        .slice(0, 15);

      return {
        windowStartOffsetMs: rel(resAt),
        windowEndOffsetMs: rel(winEnd),
        windowSpanMs: r1(Math.max(0, winEnd - resAt)),
        emittedEvents,
        matchedBusinessFunctions: businessFunctions,
      };
    }

    const lfEntriesClean = s.localForage.getItemEntries
      .filter((e) => inWin(e.startAt))
      .map((e) => {
        const matchedIdb = idbEntriesClean.find(
          (idb) =>
            idb.dbName === e.dbName &&
            idb.storeName === e.storeName &&
            Math.abs((idb.offsetMs ?? 0) - (rel(e.startAt) ?? 0)) <= 40
        );
        const effDrainMs = Math.max(
          e.thenSyncTotalMs,
          e.awaitMicrotaskMaxMs,
          e.fullTaskDrainMs,
          matchedIdb?.postCallbackTaskDrainMs || 0
        );
        const drainEnd = e.resolvedAt !== null ? Math.max(e.drainEndAt, e.resolvedAt + effDrainMs) : null;
        return {
          id: e.id,
          instanceId: e.instanceId,
          dbName: e.dbName,
          storeName: e.storeName,
          driver: e.driver,
          key: e.key,
          caller: e.caller,
          module: e.module,
          callStack: e.callStack,
          offsetMs: rel(e.startAt),
          resolvedOffsetMs: rel(e.resolvedAt),
          phase: tagPhase(e.startAt),
          status: e.status,
          valueType: e.valueType,
          errorName: e.errorName,
          timings: {
            dbWaitMs: r2(e.dbWaitMs),
            idbSyncCallbackMs: matchedIdb ? r2(matchedIdb.businessCallbackMs) : null,
            nodeCallbackMs: r2(e.nodeCallbackMs),
            thenSyncTotalMs: r2(e.thenSyncTotalMs),
            awaitMicrotaskMaxMs: r2(e.awaitMicrotaskMaxMs),
            fullTaskDrainMs: r2(e.fullTaskDrainMs),
            asyncFollowUpMaxMs: r2(e.asyncFollowUpMaxMs),
          },
          promiseChain: e.promiseChain.map((c) => ({
            kind: c.kind,
            handlerName: c.handlerName,
            caller: c.caller,
            module: c.module,
            offsetMs: rel(c.startAt),
            syncHandlerMs: r2(c.syncHandlerMs),
            awaitMicrotaskMs: r2(c.awaitMicrotaskMs),
            fullTaskDrainMs: r2(c.fullTaskDrainMs),
            hasAsyncFollowUp: c.hasAsyncFollowUp,
            asyncFollowUpWallMs: c.asyncFollowUpWallMs !== null ? r2(c.asyncFollowUpWallMs) : null,
            succeeded: c.succeeded,
            errorName: c.errorName,
            registeredStack: c.registeredStack,
          })),
          downstreamAttribution:
            e.resolvedAt !== null && effDrainMs >= 5 ? correlateDownstreamWork(e.resolvedAt, drainEnd) : null,
        };
      });

    const chatLoadAnalyzer = {
      mode: s.intrusive ? "deep-intrusive" : s.deep ? "deep-native" : "standard",
      synchronousProbeStatus: s.intrusive ? "enabled" : s.deep ? "disabled-safety" : "not-requested",
      indexedDB: {
        status: s.intrusive ? "enabled" : s.deep ? "disabled-safety" : "not-requested",
        trackingCapabilities: s.idb.trackingCapabilities,
        calls: s.idb.calls,
        completed: s.idb.completed,
        errors: s.idb.errors,
        totalWaitMs: r1(s.idb.totalWaitMs),
        maxWaitMs: r1(s.idb.maxWaitMs),
        businessCallbackCount: s.idb.businessCallbackCount,
        totalBusinessCallbackMs: r2(s.idb.totalBusinessCallbackMs),
        maxBusinessCallbackMs: r2(s.idb.maxBusinessCallbackMs),
        totalPostCallbackMicrotaskMs: r2(s.idb.totalPostCallbackMicrotaskMs),
        maxPostCallbackMicrotaskMs: r2(s.idb.maxPostCallbackMicrotaskMs),
        totalPostCallbackTaskDrainMs: r2(s.idb.totalPostCallbackTaskDrainMs),
        maxPostCallbackTaskDrainMs: r2(s.idb.maxPostCallbackTaskDrainMs),
        totalPostEventMicrotaskGapMs: r2(s.idb.totalPostEventMicrotaskGapMs),
        maxPostEventMicrotaskGapMs: r2(s.idb.maxPostEventMicrotaskGapMs),
        dropped: s.idb.dropped,
        entries: idbEntriesClean,
      },
      localForage: {
        status: s.localForage.status,
        hooksInstalled: s.localForage.hooksInstalled,
        attributionNote:
          "localForage getItem() 内部的 IDBRequest.onsuccess 仅负责 resolve Promise；实际耗时需看 promiseChain 与 downstreamAttribution 中关联的业务函数，并结合 Chrome DevTools Performance CPU Profile 交叉验证。",
        instances: s.localForage.instances,
        configCalls: s.localForage.configCalls.filter((c) => inWin(c.startAt)).map((c) => ({
          offsetMs: rel(c.startAt),
          instanceId: c.instanceId,
          dbName: c.dbName,
          storeName: c.storeName,
          driver: c.driver,
          caller: c.caller,
          module: c.module,
          stack: c.stack,
        })),
        getItemCalls: s.localForage.getItemCalls,
        dropped: s.localForage.dropped,
        getItems: lfEntriesClean,
      },
      jsonParse: {
        status: s.intrusive ? "enabled" : s.deep ? "disabled-safety" : "not-requested",
        calls: s.jsonParse.calls,
        trackedCalls: s.jsonParse.trackedCalls,
        totalBytes: s.jsonParse.totalBytes,
        totalMs: r1(s.jsonParse.totalMs),
        maxMs: r1(s.jsonParse.maxMs),
        dropped: s.jsonParse.dropped,
        entries: s.jsonParse.entries.filter((e) => inWin(e.startAt)).map((e) => ({
          offsetMs: rel(e.startAt),
          durationMs: r2(e.durationMs),
          bytes: e.bytes,
          phase: tagPhase(e.startAt),
          stack: e.stack,
        })),
        responseJsonReads: fetchJsonReads,
      },
      messageDom: {
        status: s.intrusive ? "enabled" : s.deep ? "disabled-safety" : "not-requested",
        nativeOps: s.messageDom.nativeOps,
        mesInsertedCount: s.messageDom.mesInsertedCount,
        innerHtmlSetCount: s.messageDom.innerHtmlSetCount,
        innerHtmlTotalMs: r1(s.messageDom.innerHtmlTotalMs),
        insertTotalMs: r1(s.messageDom.insertTotalMs),
        maxOpMs: r1(s.messageDom.maxOpMs),
        firstOffsetMs: rel(s.messageDom.firstAt),
        lastOffsetMs: rel(s.messageDom.lastAt),
        dropped: s.messageDom.dropped,
        entries: s.messageDom.entries.filter((e) => inWin(e.startAt)).map((e) => ({
          label: e.label,
          offsetMs: rel(e.startAt),
          durationMs: r2(e.durationMs),
          target: e.target,
          phase: tagPhase(e.startAt),
          stack: e.stack,
        })),
      },
      images: {
        decodeProbeStatus: s.intrusive ? "enabled" : s.deep ? "disabled-safety" : "not-requested",
        resourceCount: imgResources.length,
        resourceTotalTransferBytes: imgResources.reduce((a, b) => a + b.transferSize, 0),
        resourceMaxDurationMs: r1(imgResources.reduce((a, b) => Math.max(a, b.durationMs), 0)),
        decodeCalls: s.images.decodeCalls,
        decodeFailed: s.images.decodeFailed,
        decodeTotalMs: r1(s.images.decodeTotalMs),
        decodeMaxMs: r1(s.images.decodeMaxMs),
        domLoadedCount: s.images.domLoadedCount,
        domErrorCount: s.images.domErrorCount,
        resources: imgResources,
        decodeEntries: s.images.decodeEntries.map((e) => ({
          offsetMs: rel(e.startAt),
          durationMs: r2(e.durationMs),
          src: e.src,
          w: e.w || 0,
          h: e.h || 0,
          ok: e.ok,
        })),
        domLoadEntries: s.images.domLoadEntries.filter((e) => inWin(e.at)).map((e) => ({
          offsetMs: rel(e.at),
          src: e.src,
          w: e.w,
          h: e.h,
          ok: e.ok,
        })),
      },
      chatChangedQueue: {
        phaseSeparationNote: "queueWaitMs(排队等待)、syncCpuMs(同步主线程执行)与 asyncCompletionMs(异步完成墙钟)相互独立，绝不累加为总CPU；B阶段监听排队与A阶段长任务分属不同阶段。",
        emitOffsetMs: ccEmitStartOffset,
        listenerCount: ccQueueEntries.length,
        totalSyncCpuMs: r1(ccQueueEntries.reduce((a, b) => a + b.syncCpuMs, 0)),
        totalSyncMs: r1(ccQueueEntries.reduce((a, b) => a + b.syncCpuMs, 0)),
        maxAsyncCompletionMs: r1(ccQueueEntries.reduce((a, b) => Math.max(a, b.asyncCompletionMs), 0)),
        totalWallMs: r1(ccQueueEntries.reduce((a, b) => a + b.totalWallMs, 0)),
        sortedBySyncMs,
        sortedByAsyncMs,
        listeners: ccQueueEntries,
        chatLoadedCount: (chatLoadedListeners || []).length,
      },
    };

    const vb = s.virtualizer;
    const stagesSummary = {};
    for (const [name, agg] of Object.entries(vb.stages)) {
      stagesSummary[name] = {
        calls: agg.calls,
        totalMs: r2(agg.totalMs),
        maxMs: r2(agg.maxMs),
        avgMs: agg.calls > 0 ? r2(agg.totalMs / agg.calls) : 0,
      };
    }

    const longTasksRaw = forensicEvidence?.longTasks || [];
    const maxExternalLtMs = longTasksRaw.reduce((a, b) => Math.max(a, b.duration || 0), 0);
    const vApplyMaxMs = stagesSummary.applyWindow?.maxMs || 0;

    const virtualizerProfiler = {
      active: Boolean(s.deep && vb.enabled),
      deepModeRequired: !s.deep,
      stages: stagesSummary,
      domMountDetach: {
        ...vb.domMountDetach,
        detachTotalMs: r2(vb.domMountDetach.detachTotalMs),
        detachMaxMs: r2(vb.domMountDetach.detachMaxMs),
        mountTotalMs: r2(vb.domMountDetach.mountTotalMs),
        mountMaxMs: r2(vb.domMountDetach.mountMaxMs),
      },
      heightMeasure: {
        ...vb.heightMeasure,
        measureTotalMs: r2(vb.heightMeasure.measureTotalMs),
        measureMaxMs: r2(vb.heightMeasure.measureMaxMs),
        resizeObserverTotalMs: r2(vb.heightMeasure.resizeObserverTotalMs),
      },
      windowUpdates: {
        scheduleCalls: vb.windowUpdates.scheduleCalls,
        scheduleCoalescedCount: vb.windowUpdates.scheduleCoalescedCount,
        rafDelaySamples: vb.windowUpdates.rafDelaySamples,
        rafDelayAvgMs:
          vb.windowUpdates.rafDelaySamples > 0
            ? r2(vb.windowUpdates.rafDelayTotalMs / vb.windowUpdates.rafDelaySamples)
            : 0,
        rafDelayMaxMs: r2(vb.windowUpdates.rafDelayMaxMs),
        applyCalls: vb.windowUpdates.applyCalls,
        skippedSameSigCount: vb.windowUpdates.skippedSameSigCount,
        appliedCount: vb.windowUpdates.appliedCount,
        events: vb.windowUpdates.events.filter((e) => inWin(e.startAt)).map((e) => ({
          ...e,
          offsetMs: rel(e.startAt),
          durationMs: r2(e.durationMs),
          phase: tagPhase(e.startAt),
        })),
      },
      scrollRestore: {
        calls: vb.scrollRestore.calls,
        bottomModeCount: vb.scrollRestore.bottomModeCount,
        anchorModeCount: vb.scrollRestore.anchorModeCount,
        noopCount: vb.scrollRestore.noopCount,
        totalMs: r2(vb.scrollRestore.totalMs),
        maxMs: r2(vb.scrollRestore.maxMs),
        maxAbsDeltaPx: r1(vb.scrollRestore.maxAbsDeltaPx),
        events: vb.scrollRestore.events.filter((e) => inWin(e.startAt)).map((e) => ({
          offsetMs: rel(e.startAt),
          durationMs: r2(e.durationMs),
          mode: e.mode,
          deltaPx: e.deltaPx,
          phase: tagPhase(e.startAt),
        })),
      },
      healthSummary: {
        unnecessaryWindowUpdates: vb.windowUpdates.skippedSameSigCount,
        duplicateHeightMeasureHint: vb.heightMeasure.measureOuterCalls > 24,
        redundantMountDetach: vb.domMountDetach.mountCalls > 1 || (vb.domMountDetach.detachCalls > (stagesSummary.preDetachBulk ? 2 : 1)),
        scrollRestoreLayoutMs: r2(vb.scrollRestore.totalMs),
        rafDelayCausedExternally: Boolean(
          vb.windowUpdates.rafDelayMaxMs > 50 && maxExternalLtMs > vApplyMaxMs * 2
        ),
        rafDelayNote:
          vb.windowUpdates.rafDelayMaxMs > 50 && maxExternalLtMs > vApplyMaxMs * 2
            ? `最大 rAF 延迟 ${r1(vb.windowUpdates.rafDelayMaxMs)}ms 主要由外部主线程长任务(${r1(maxExternalLtMs)}ms)阻塞所致，非虚拟化本身引起`
            : "rAF 调度正常",
      },
      stageSpans: vb.stageSpans.filter((sp) => inWin(sp.startAt)).map((sp) => ({
        stage: sp.stage,
        offsetMs: rel(sp.startAt),
        durationMs: r2(sp.durationMs),
        detail: sp.detail,
        phase: tagPhase(sp.startAt),
      })),
      dropped: vb.dropped,
    };

    const longFramesRaw = forensicEvidence?.longFrames || [];
    const loafForcedLayoutMs = longFramesRaw.reduce(
      (sum, f) => sum + (f.scripts || []).reduce((a, sc) => a + (sc.forcedStyleAndLayoutMs || 0), 0),
      0
    );
    const loafStyleLayoutMs = longFramesRaw.reduce((sum, f) => {
      if (f.styleAndLayoutStart && f.renderStart && f.renderStart >= f.styleAndLayoutStart) {
        return sum + (f.renderStart - f.styleAndLayoutStart);
      }
      return sum;
    }, 0);
    const loafPaintCompositeMs = longFramesRaw.reduce((sum, f) => {
      const fEnd = f.startAt + f.durationMs;
      if (f.renderStart && fEnd >= f.renderStart) {
        return sum + (fEnd - f.renderStart);
      }
      return sum;
    }, 0);

    const byApiClean = {};
    for (const [k, v] of Object.entries(s.forcedReflow.byApi)) {
      byApiClean[k] = { calls: v.calls, forcedCalls: v.forcedCalls, totalMs: r2(v.totalMs), maxMs: r2(v.maxMs) };
    }
    const byModuleClean = {};
    for (const [k, v] of Object.entries(s.forcedReflow.byModule)) {
      byModuleClean[k] = { calls: v.calls, totalMs: r2(v.totalMs), maxMs: r2(v.maxMs) };
    }

    const scrollReadsInWin = s.forcedReflow.scrollReads.filter((x) => inWin(x.startAt)).map((x) => ({
      label: x.label,
      target: x.target,
      offsetMs: rel(x.startAt),
      durationMs: r2(x.durationMs),
      hasPendingDomWrite: x.hasPendingDomWrite,
      triggeredForcedLayout: x.triggeredForcedLayout,
      inVirtualizer: x.inVirtualizer,
      caller: x.caller,
      module: x.module,
      phase: tagPhase(x.startAt),
    }));
    const chatScrollHeightReads = scrollReadsInWin.filter((x) => x.target === "div#chat" && x.label === "scrollHeight:get");
    const scrollHeightRepeatSummary = {
      chatScrollHeightReadCount: chatScrollHeightReads.length,
      chatScrollHeightTotalMs: r2(chatScrollHeightReads.reduce((a, b) => a + b.durationMs, 0)),
      byModule: (() => {
        const m = {};
        for (const r of chatScrollHeightReads) {
          const k = r.module || "未知来源";
          const row = m[k] || (m[k] = { calls: 0, totalMs: 0, maxMs: 0 });
          row.calls += 1;
          row.totalMs = r2(row.totalMs + r.durationMs);
          row.maxMs = r2(Math.max(row.maxMs, r.durationMs));
        }
        return m;
      })(),
      reads: scrollReadsInWin,
    };

    const overlapsAnyLongTask = (tStart, tEndOp) =>
      longTasksRaw.some((lt) => tStart <= lt.startAt + (lt.duration || 0) && tEndOp >= lt.startAt);

    const styleInjectionGroups = Array.from(s.styleRecalcOps.groups.values())
      .map((g) => ({
        module: g.module,
        caller: g.caller,
        contentHash: g.contentHash,
        contentLength: g.contentLength,
        count: g.count,
        connectedCount: g.connectedCount,
        detachedCount: g.detachedCount,
        totalMs: r2(g.totalMs),
        maxMs: r2(g.maxMs),
        firstOffsetMs: rel(g.firstAt),
        lastOffsetMs: rel(g.lastAt),
        overlapsLongTask: overlapsAnyLongTask(g.firstAt, g.lastAt),
        sampleParentTarget: g.sampleParentTarget,
        sampleTarget: g.sampleTarget,
        sampleStack: g.sampleStack,
      }))
      .sort((a, b) => b.count - a.count || b.totalMs - a.totalMs);

    const browserRenderAnalyzer = {
      longTasks: {
        count: longTasksRaw.length,
        totalMs: r1(longTasksRaw.reduce((a, b) => a + (b.duration || 0), 0)),
        maxMs: r1(longTasksRaw.reduce((a, b) => Math.max(a, b.duration || 0), 0)),
        entries: longTasksRaw.map((lt) => ({
          offsetMs: rel(lt.startAt),
          durationMs: r1(lt.duration),
          attribution: lt.attribution || "",
          phase: tagPhase(lt.startAt),
          phaseOverlapMs: lt.phaseOverlapMs || null,
        })),
      },
      loaf: {
        supported: Boolean(forensicEvidence?.capabilities?.longAnimationFrame),
        caveat: "Long Animation Frame 仅反映浏览器选定的顶层脚本入口归因，不等同于完整 CPU 调用树。",
        frameCount: longFramesRaw.length,
        totalDurationMs: r1(longFramesRaw.reduce((a, b) => a + (b.durationMs || 0), 0)),
        totalBlockingMs: r1(longFramesRaw.reduce((a, b) => a + (b.blockingDurationMs || 0), 0)),
        frames: longFramesRaw.map((f) => ({
          offsetMs: rel(f.startAt),
          durationMs: r1(f.durationMs),
          blockingDurationMs: r1(f.blockingDurationMs || 0),
          renderStartOffsetMs: rel(f.renderStart),
          styleAndLayoutStartOffsetMs: rel(f.styleAndLayoutStart),
          scriptCount: f.scriptCount,
          phaseOverlapMs: f.phaseOverlapMs || null,
          scripts: (f.scripts || []).slice(0, 20).map((sc) => ({
            offsetMs: rel(sc.startAt),
            durationMs: r1(sc.durationMs),
            forcedStyleAndLayoutMs: r1(sc.forcedStyleAndLayoutMs || 0),
            source: sc.source,
            functionName: sc.functionName,
            line: sc.sourceLineNumber,
            col: sc.sourceColumnNumber,
            charPos: sc.sourceCharPosition,
            invokerType: sc.invokerType,
            invoker: sc.invoker,
          })),
        })),
      },
      forcedReflow: {
        synchronousProbeStatus: s.intrusive ? "enabled" : s.deep ? "disabled-safety" : "not-requested",
        loafForcedStyleAndLayoutMs: r1(loafForcedLayoutMs),
        probeCalls: s.forcedReflow.calls,
        forcedCalls: s.forcedReflow.forcedCalls,
        probeTotalMs: r2(s.forcedReflow.totalMs),
        probeMaxMs: r2(s.forcedReflow.maxMs),
        byApi: byApiClean,
        byModule: byModuleClean,
        scrollHeightRepeatSummary,
        dropped: s.forcedReflow.dropped,
        entries: s.forcedReflow.entries.filter((e) => inWin(e.startAt)).map((e) => ({
          label: e.label,
          offsetMs: rel(e.startAt),
          durationMs: r2(e.durationMs),
          target: e.target,
          caller: e.caller,
          module: e.module,
          hasPendingDomWrite: e.hasPendingDomWrite,
          triggeredForcedLayout: e.triggeredForcedLayout,
          inVirtualizer: e.inVirtualizer,
          sinceDirtyMs: e.sinceDirtyMs,
          phase: tagPhase(e.startAt),
          stack: e.stack,
        })),
      },
      styleRecalc: {
        synchronousProbeStatus: s.intrusive ? "enabled" : s.deep ? "disabled-safety" : "not-requested",
        loafStyleAndLayoutWindowMs: r1(loafStyleLayoutMs),
        styleSheetMutations: paintProbe?.styleOpsCount ?? 0,
        rootAttrFlips: paintProbe?.rootFlipsCount ?? 0,
        styleApiCalls: s.styleRecalcOps.calls,
        styleApiTotalMs: r2(s.styleRecalcOps.totalMs),
        styleInjectionGroupCount: styleInjectionGroups.length,
        styleInjectionGroups,
        styleOps: paintProbe?.styleOps || [],
        rootFlips: paintProbe?.rootFlips || [],
        dropped: s.styleRecalcOps.dropped,
        styleApiEntries: s.styleRecalcOps.entries.filter((e) => inWin(e.startAt)).map((e) => ({
          label: e.label,
          offsetMs: rel(e.startAt),
          durationMs: r2(e.durationMs),
          parentTarget: e.parentTarget,
          target: e.target,
          inConnectedDom: e.inConnectedDom,
          contentLength: e.contentLength,
          contentHash: e.contentHash,
          caller: e.caller,
          module: e.module,
          triggeredStyleCalc: e.triggeredStyleCalc,
          phase: tagPhase(e.startAt),
        })),
      },
      paintComposite: {
        c1QueueMs: paintProbe?.c1QueueMs ?? r1(Math.max(0, tRaf1 - tEvent)),
        c2FrameMs: paintProbe?.c2FrameMs ?? r1(Math.max(0, tPaint - tRaf1)),
        loafRenderToFrameEndMs: r1(loafPaintCompositeMs),
        sampledFrames: s.frameSamples.count,
        estimatedDroppedFrames: s.frameSamples.droppedCount,
        maxFrameGapMs: r1(s.frameSamples.maxGapMs),
        longFrameGaps: s.frameSamples.gaps.filter((g) => inWin(g.startAt)).map((g) => ({
          offsetMs: rel(g.startAt),
          durationMs: r1(g.durationMs),
          phase: tagPhase(g.startAt),
        })),
        browserPaintEntries: s.paintEntries.map((pe) => ({
          name: pe.name,
          offsetMs: rel(pe.startAt),
          durationMs: r1(pe.durationMs),
        })),
      },
      cpuProfile: forensicEvidence?.cpuProfile || { status: "not-requested" },
    };

    const unifiedEvents = [];
    const pushU = (analyzer, category, offsetMs, durationMs, label, detail = "") => {
      if (offsetMs === null || offsetMs === undefined) return;
      if (offsetMs > totalWindowMs + 4) return;
      unifiedEvents.push({
        analyzer,
        category,
        offsetMs: r1(offsetMs),
        durationMs: r2(durationMs || 0),
        phase: tagPhase(t0 + offsetMs),
        label,
        detail,
      });
    };

    for (const e of chatLoadAnalyzer.indexedDB.entries) {
      pushU(
        "chatLoad",
        "indexedDB",
        e.offsetMs,
        e.waitMs,
        `IDB ${e.op} ${e.dbName}.${e.storeName}`,
        `等待 ${e.waitMs}ms / 同步回调 ${e.businessCallbackMs}ms / 回调后微任务 ${e.postCallbackMicrotaskMs}ms / 排空 ${e.postCallbackTaskDrainMs}ms`
      );
      for (const cb of e.callbacks) {
        if (cb.executionMs >= 1 || cb.postCallbackMicrotaskMs >= 5 || cb.postCallbackTaskDrainMs >= 5) {
          pushU(
            "chatLoad",
            "indexedDBCallback",
            cb.offsetMs,
            cb.executionMs,
            `IDB回调 ${cb.callbackType} ${cb.callbackName}`,
            `同步 ${cb.executionMs}ms / 微任务 ${cb.postCallbackMicrotaskMs}ms / 排空 ${cb.postCallbackTaskDrainMs}ms`
          );
        }
      }
    }
    for (const lf of chatLoadAnalyzer.localForage.getItems) {
      pushU(
        "chatLoad",
        "localForageGetItem",
        lf.offsetMs,
        lf.timings.dbWaitMs,
        `LF.getItem ${lf.dbName}.${lf.storeName}[${lf.key.slice(0, 32)}]`,
        `调用者 ${lf.caller} · DB等 ${lf.timings.dbWaitMs}ms / then同步 ${lf.timings.thenSyncTotalMs}ms / await微任务 ${lf.timings.awaitMicrotaskMaxMs}ms / 排空 ${lf.timings.fullTaskDrainMs}ms`
      );
    }
    for (const e of chatLoadAnalyzer.jsonParse.entries) {
      pushU("chatLoad", "jsonParse", e.offsetMs, e.durationMs, `JSON.parse (${e.bytes}B)`, `${e.durationMs}ms`);
    }
    for (const e of chatLoadAnalyzer.messageDom.entries) {
      pushU("chatLoad", "messageDom", e.offsetMs, e.durationMs, `DOM ${e.label} ${e.target}`, `${e.durationMs}ms`);
    }
    for (const e of chatLoadAnalyzer.images.decodeEntries) {
      pushU("chatLoad", "imageDecode", e.offsetMs, e.durationMs, `img.decode ${e.src}`, `${e.w}x${e.h}`);
    }
    for (const im of chatLoadAnalyzer.images.resources) {
      if (im.durationMs >= 20 || im.transferSize >= 512 * 1024) {
        pushU("chatLoad", "imageLoad", im.offsetMs, im.durationMs, `img ${im.url}`, `${Math.round(im.transferSize / 1024)}KB / ${im.durationMs}ms`);
      }
    }
    for (const lr of chatLoadAnalyzer.chatChangedQueue.listeners) {
      if (lr.totalWallMs >= 1) {
        pushU(
          "chatLoad",
          "chatChanged",
          lr.offsetMs,
          lr.totalWallMs,
          `CHAT_CHANGED #${lr.index} ${lr.owner}`,
          `同步 ${lr.syncCpuMs}ms / 异步 ${lr.asyncCompletionMs}ms / 排队 +${lr.queueWaitMs ?? 0}ms`
        );
      }
    }
    for (const sp of virtualizerProfiler.stageSpans) {
      pushU("virtualizer", "stage", sp.offsetMs, sp.durationMs, `v.${sp.stage}`, sp.detail);
    }
    for (const w of virtualizerProfiler.windowUpdates.events) {
      pushU("virtualizer", "windowUpdate", w.offsetMs, w.durationMs, `v.window [${w.winStart}..${w.winEnd}]`, `挂载 ${w.mountedCount} / 离屏 ${w.detachedCount}${w.skipped ? " (跳过)" : ""}`);
    }
    for (const sc of virtualizerProfiler.scrollRestore.events) {
      pushU("virtualizer", "scrollRestore", sc.offsetMs, sc.durationMs, `v.scrollRestore (${sc.mode})`, `delta ${sc.deltaPx}px`);
    }
    for (const lt of browserRenderAnalyzer.longTasks.entries) {
      pushU("browserRender", "longTask", lt.offsetMs, lt.durationMs, `LongTask`, lt.attribution);
    }
    for (const f of browserRenderAnalyzer.loaf.frames) {
      pushU("browserRender", "loaf", f.offsetMs, f.durationMs, `LoAF (${f.scriptCount} scripts)`, `blocking ${f.blockingDurationMs}ms`);
    }
    for (const fr of browserRenderAnalyzer.forcedReflow.entries) {
      pushU(
        "browserRender",
        "forcedReflow",
        fr.offsetMs,
        fr.durationMs,
        `ForcedReflow ${fr.label} ${fr.target}`,
        `${fr.module}${fr.hasPendingDomWrite ? " · 写后读" : ""}`
      );
    }
    for (const grp of styleInjectionGroups) {
      pushU(
        "browserRender",
        "styleInjectionGroup",
        grp.firstOffsetMs,
        grp.totalMs,
        `STYLE×${grp.count} #${grp.contentHash} (${grp.contentLength}B)`,
        `${grp.module} · 已连DOM:${grp.connectedCount}/离屏:${grp.detachedCount}`
      );
    }
    for (const fg of browserRenderAnalyzer.paintComposite.longFrameGaps) {
      pushU("browserRender", "frameDrop", fg.offsetMs, fg.durationMs, `FrameGap`, `${fg.durationMs}ms`);
    }

    unifiedEvents.sort((a, b) => a.offsetMs - b.offsetMs);

    const diagnosticsMeta = {
      synchronousProbeStatus: s.intrusive ? "enabled" : s.deep ? "disabled-safety" : "not-requested",
      analyzerProbeCostMs: r2(s.probeCostMs),
      forensicProbeCostMs: r2(forensicEvidence?.probeCostMs || 0),
      totalProbeCostMs: r2(s.probeCostMs + (forensicEvidence?.probeCostMs || 0)),
      dropped: {
        idb: s.idb.dropped,
        localForage: s.localForage.dropped,
        jsonParse: s.jsonParse.dropped,
        messageDom: s.messageDom.dropped,
        images: s.images.dropped,
        virtualizer: vb.dropped,
        forcedReflow: s.forcedReflow.dropped,
        styleRecalc: s.styleRecalcOps.dropped,
        forensic: forensicEvidence?.dropped || {},
      },
      cleanupReport: {
        restoredCount: lastCleanupReport.restoredCount,
        skippedThirdParty: lastCleanupReport.skippedThirdParty.slice(),
      },
      timingSemantics: {
        noNestedDoubleCount: true,
        waitVsCpuVsAsyncSeparated: true,
        idbBusinessCallbackSeparatedFromMicrotaskDrain: true,
        localForageTargetedPromiseTrackingOnly: true,
      },
    };

    return {
      timeline: {
        timeOrigin: s.timeOrigin,
        t0: r2(t0),
        totalMs: totalWindowMs,
        boundaries: phaseBounds.map(([name, startAt, endAt]) => ({
          name,
          offsetStartMs: rel(startAt),
          offsetEndMs: rel(endAt),
          durationMs: r1(Math.max(0, endAt - startAt)),
        })),
        unifiedEventCount: unifiedEvents.length,
        unifiedEvents: unifiedEvents.slice(0, 1000),
      },
      chatLoad: chatLoadAnalyzer,
      virtualizer: virtualizerProfiler,
      browserRender: browserRenderAnalyzer,
      diagnosticsMeta,
    };
  }

  return {
    vProf,
    beginSession,
    freezeSession,
    discardSession,
    onDeepDomOp,
    finalizeSession,
    getCurrentForcedLayoutMs: () => (session?.intrusive ? session.forcedReflow.totalMs : null),
    getCleanupReport: () => ({
      restoredCount: lastCleanupReport.restoredCount,
      skippedThirdParty: lastCleanupReport.skippedThirdParty.slice(),
      totalRetiredUnrestored: unrestoredHookRecords.length,
    }),
    getUnrestoredHookRecords: () => unrestoredHookRecords.slice(),
    getCurrentSessionGen: () => (session ? session.gen : null),
    getSessionStatsSnapshot: () => {
      if (!session) return null;
      return {
        gen: session.gen,
        active: Boolean(session.active),
        deep: Boolean(session.deep),
        intrusive: Boolean(session.intrusive),
        jsonParseCalls: session.jsonParse.calls,
        idbCalls: session.idb.calls,
        localForageGetItemCalls: session.localForage.getItemCalls,
        imageDecodeCalls: session.images.decodeCalls,
        domLoadedCount: session.images.domLoadedCount,
        domErrorCount: session.images.domErrorCount,
        domStyleOps: session.styleRecalcOps.calls,
        forcedReflowCalls: session.forcedReflow.calls,
      };
    },
    getActiveHookCount: () => deepHooks.length,
    isActive: () => Boolean(session && session.active),
  };
}
