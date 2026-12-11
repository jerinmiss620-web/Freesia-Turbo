// Freesia Turbo · modules/panel-image-observer.js (v1.3.10)
// 共享面板动态图片观察协调器：
// - 为 #bg_menu_content / #rm_print_characters_block 等容器提供单一去重的局部 MutationObserver
// - 按独立 consumerKey 引用计数管理生命周期：任一模块开关或卸载互不影响，全部关闭时立刻 disconnect
// - 统一使用 data-ft-lazy-img="1" 标记，杜绝同一张图片被重复扫描、重复设属性或重复统计
// - 仅对 mutation.addedNodes 做 RAF 增量合批处理；通过最多两层局部直接子节点哨兵识别容器/父容器替换

const coordinatorByDoc = new WeakMap();

export function getSharedPanelImageObserver(win = window, doc = document) {
  let coord = coordinatorByDoc.get(doc);
  if (coord) return coord;

  const entries = new Map(); // containerId -> { consumers: Set<string>, observer, observedEl, pendingNodes: Set, batchHandle, taggedCount }

  function scheduleBatch(fn) {
    if (typeof win.requestAnimationFrame === "function") {
      return { kind: "raf", id: win.requestAnimationFrame(fn) };
    }
    return { kind: "timeout", id: win.setTimeout(fn, 16) };
  }

  function cancelBatch(handle) {
    if (!handle) return;
    try {
      if (handle.kind === "raf") win.cancelAnimationFrame?.(handle.id);
      else win.clearTimeout?.(handle.id);
    } catch (_) {}
  }

  function tagSingleImg(img, entry) {
    if (!img || img.nodeType !== 1 || img.tagName !== "IMG") return 0;
    if (
      img.getAttribute("data-ft-lazy-img") === "1" ||
      img.getAttribute("data-ft-opt-img") === "1" ||
      img.getAttribute("data-ft-char-img") === "1"
    ) {
      return 0;
    }
    img.setAttribute("data-ft-lazy-img", "1");
    if (!img.getAttribute("loading")) {
      try { img.loading = "lazy"; } catch (_) {}
      try { img.setAttribute("loading", "lazy"); } catch (_) {}
    }
    if (!img.getAttribute("decoding")) {
      try { img.decoding = "async"; } catch (_) {}
      try { img.setAttribute("decoding", "async"); } catch (_) {}
    }
    entry.taggedCount += 1;
    return 1;
  }

  function tagImagesInNode(node, entry) {
    if (!node || node.nodeType !== 1) return 0;
    let count = 0;
    try {
      if (node.tagName === "IMG") {
        count += tagSingleImg(node, entry);
      } else if (typeof node.querySelectorAll === "function") {
        const imgs = node.querySelectorAll(
          "img:not([data-ft-lazy-img]):not([data-ft-opt-img]):not([data-ft-char-img])"
        );
        for (let i = 0; i < imgs.length; i++) {
          count += tagSingleImg(imgs[i], entry);
        }
      }
    } catch (_) {}
    return count;
  }

  function ensureEntry(containerId) {
    let entry = entries.get(containerId);
    if (!entry) {
      entry = {
        containerId,
        consumers: new Set(),
        observer: null,
        observedEl: null,
        hostObservers: [],
        hostEls: [],
        syncHandle: null,
        pendingNodes: new Set(),
        batchHandle: null,
        taggedCount: 0,
        rebindCount: 0,
        batchFlushes: 0,
        onBatchListeners: new Map(), // consumerKey -> cb(taggedCount, containerEl)
      };
      entries.set(containerId, entry);
    }
    return entry;
  }

  function detachTargetObserver(entry) {
    cancelBatch(entry.batchHandle);
    entry.batchHandle = null;
    entry.pendingNodes.clear();
    if (entry.observer) {
      try { entry.observer.disconnect(); } catch (_) {}
      entry.observer = null;
    }
    entry.observedEl = null;
  }

  function detachHostObserver(entry) {
    cancelBatch(entry.syncHandle);
    entry.syncHandle = null;
    for (const observer of entry.hostObservers || []) {
      try { observer.disconnect(); } catch (_) {}
    }
    entry.hostObservers = [];
    entry.hostEls = [];
  }

  function getLocalHosts(container) {
    const parent = container?.parentElement || null;
    if (!parent || parent === doc.body || parent === doc.documentElement) return [];
    const grand = parent.parentElement;
    const hosts = [parent];
    // 第二层只观察 parent 的直接替换；不使用 subtree，避免监听大型面板内部所有 DOM 变化。
    if (grand && grand !== doc.body && grand !== doc.documentElement && grand !== parent) {
      hosts.push(grand);
    }
    return hosts;
  }

  function ensureHostObserver(entry, container) {
    if (typeof win.MutationObserver !== "function") return;
    const hosts = getLocalHosts(container);
    if (hosts.length === 0) return;
    if (
      entry.hostEls.length === hosts.length &&
      entry.hostEls.every((host, index) => host === hosts[index]) &&
      entry.hostObservers.length === hosts.length
    ) return;

    detachHostObserver(entry);
    for (const host of hosts) {
      const hostObserver = new win.MutationObserver(() => {
        if (entry.consumers.size === 0 || entry.syncHandle) return;
        const current = doc.getElementById(entry.containerId);
        const currentHosts = current ? getLocalHosts(current) : [];
        const sameBinding = current === entry.observedEl &&
          current?.isConnected &&
          currentHosts.length === entry.hostEls.length &&
          currentHosts.every((item, index) => item === entry.hostEls[index]);
        if (sameBinding) return;
        entry.syncHandle = scheduleBatch(() => {
          entry.syncHandle = null;
          if (entry.consumers.size > 0) syncContainer(entry.containerId);
        });
      });
      try {
        hostObserver.observe(host, { childList: true });
        entry.hostObservers.push(hostObserver);
        entry.hostEls.push(host);
      } catch (_) {
        try { hostObserver.disconnect(); } catch (_) {}
      }
    }
    // 若部分局部锚点无法观察，保留成功的观察器；不扩大到 document/body 兜底。
  }

  function detachObserver(entry) {
    detachTargetObserver(entry);
    detachHostObserver(entry);
  }

  function syncContainer(containerId) {
    const entry = entries.get(containerId);
    if (!entry) return false;
    if (entry.consumers.size === 0) {
      detachObserver(entry);
      return false;
    }
    const container = doc.getElementById(containerId);
    if (!container) {
      // 目标暂时不存在时保留仍连接的局部 host watcher，等待面板被重新创建；
      // 同时立即释放已经脱离 DOM 的旧父节点观察器，避免替换后继续持有旧容器链。
      detachTargetObserver(entry);
      const liveObservers = [];
      const liveHosts = [];
      for (let i = 0; i < entry.hostObservers.length; i++) {
        const host = entry.hostEls[i];
        const observer = entry.hostObservers[i];
        if (host?.isConnected) {
          liveHosts.push(host);
          liveObservers.push(observer);
        } else {
          try { observer.disconnect(); } catch (_) {}
        }
      }
      entry.hostEls = liveHosts;
      entry.hostObservers = liveObservers;
      if (entry.hostObservers.length === 0) detachHostObserver(entry);
      return false;
    }
    ensureHostObserver(entry, container);
    if (entry.observedEl === container && entry.observer) {
      return true;
    }

    const wasBound = Boolean(entry.observedEl);
    detachTargetObserver(entry);
    const initialTagged = tagImagesInNode(container, entry);
    // 每次目标容器重新绑定都通知消费者，即使本次没有新图片也要让其重绑尺寸观察器。
    // 第三个参数标记这是容器绑定事件；旧消费者只接收前两个参数时保持兼容。
    for (const cb of entry.onBatchListeners.values()) {
      try { cb(initialTagged, container, true); } catch (_) {}
    }

    if (typeof win.MutationObserver === "function") {
      const flush = () => {
        entry.batchHandle = null;
        if (entry.consumers.size === 0) {
          entry.pendingNodes.clear();
          return;
        }
        const nodes = Array.from(entry.pendingNodes);
        entry.pendingNodes.clear();
        if (nodes.length === 0) return;
        let tagged = 0;
        for (let i = 0; i < nodes.length; i++) {
          tagged += tagImagesInNode(nodes[i], entry);
        }
        if (tagged > 0) {
          entry.batchFlushes += 1;
        }
        for (const cb of entry.onBatchListeners.values()) {
          try { cb(tagged, entry.observedEl); } catch (_) {}
        }
      };

      entry.observer = new win.MutationObserver((mutations) => {
        if (entry.consumers.size === 0) return;
        let queued = false;
        for (let i = 0; i < mutations.length; i++) {
          const added = mutations[i].addedNodes;
          if (!added || added.length === 0) continue;
          for (let j = 0; j < added.length; j++) {
            const node = added[j];
            if (node && node.nodeType === 1) {
              entry.pendingNodes.add(node);
              queued = true;
            }
          }
        }
        if (queued && !entry.batchHandle) {
          entry.batchHandle = scheduleBatch(flush);
        }
      });
      entry.observer.observe(container, { childList: true, subtree: true });
      entry.observedEl = container;
      if (wasBound) entry.rebindCount += 1;
    }
    return Boolean(entry.observer);
  }

  function acquire(containerId, consumerKey, onBatch = null) {
    const entry = ensureEntry(containerId);
    entry.consumers.add(consumerKey);
    if (typeof onBatch === "function") {
      entry.onBatchListeners.set(consumerKey, onBatch);
    } else {
      entry.onBatchListeners.delete(consumerKey);
    }
    return syncContainer(containerId);
  }

  function release(containerId, consumerKey) {
    const entry = entries.get(containerId);
    if (!entry) return;
    entry.consumers.delete(consumerKey);
    entry.onBatchListeners.delete(consumerKey);
    if (entry.consumers.size === 0) {
      detachObserver(entry);
    }
  }

  function getContainerState(containerId) {
    const entry = entries.get(containerId);
    if (!entry) {
      return {
        active: false,
        consumerCount: 0,
        consumers: [],
        observedEl: null,
        taggedCount: 0,
        rebindCount: 0,
        batchFlushes: 0,
      };
    }
    return {
      active: Boolean(entry.observer),
      consumerCount: entry.consumers.size,
      consumers: Array.from(entry.consumers),
      observedEl: entry.observedEl,
      taggedCount: entry.taggedCount,
      rebindCount: entry.rebindCount,
      batchFlushes: entry.batchFlushes,
    };
  }

  coord = {
    acquire,
    release,
    syncContainer,
    getContainerState,
  };
  coordinatorByDoc.set(doc, coord);
  return coord;
}
