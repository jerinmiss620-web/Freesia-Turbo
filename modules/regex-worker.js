// Freesia Turbo — 独立正则离屏隔离与排毒 Worker
self.onmessage = function (ev) {
  const { id, source, flags, input, collectSpans } = ev.data || {};
  if (!id) return;
  // 先向主线程回报已真正开始执行，避免 Worker 冷启动/排队耗时被误算进 150ms 正则执行预算
  self.postMessage({ id, type: "started" });
  const t0 = performance.now();
  try {
    const re = new RegExp(source, flags);
    if (!collectSpans) {
      // Benchmark the actual global scan (including failed suffix searches),
      // not just the first match. No spans/captures are transferred. Repeated
      // timings reduce timer/JIT noise, within the unchanged Worker deadline.
      const times = [];
      let matched = false, truncated = false;
      for (let round = 0; round < 3; round++) {
        const start = performance.now();
        re.lastIndex = 0;
        let count = 0;
        while (count < 5000) {
          const m = re.exec(input);
          if (!m) break;
          matched = true;
          count++;
          if (!re.global) break;
          if (m[0].length === 0) {
            if (re.lastIndex >= input.length) break;
            const cp = input.codePointAt(re.lastIndex);
            re.lastIndex += (re.unicode || re.unicodeSets) && cp > 0xffff ? 2 : 1;
          }
        }
        if (count >= 5000) truncated = true;
        const elapsed = performance.now() - start;
        times.push(elapsed);
        if (elapsed >= 40 || truncated) break;
      }
      const sorted = times.slice().sort((a,b) => a-b);
      self.postMessage({ id, ok: true, matched, truncated, ms: sorted[Math.floor(sorted.length / 2)] });
      return;
    }
    const spans = [];
    const isGlobal = flags.includes("g");
    re.lastIndex = 0;
    let guard = 0;
    while (guard++ < 5000) {
      const m = re.exec(input);
      if (!m) break;
      const groups = [];
      for (let i = 0; i < m.length; i++) groups.push(m[i]);
      spans.push({
        start: m.index,
        end: m.index + m[0].length,
        groups,
        namedGroups: m.groups ? Object.assign({}, m.groups) : undefined,
      });
      if (!isGlobal) break;
      if (m[0].length === 0) {
        if (re.lastIndex >= input.length) break;
        re.lastIndex += 1;
      }
    }
    self.postMessage({ id, ok: true, spans, ms: performance.now() - t0 });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: String((err && err.message) || err),
      ms: performance.now() - t0,
    });
  }
};
