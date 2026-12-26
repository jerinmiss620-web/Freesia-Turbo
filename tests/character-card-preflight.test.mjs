import test from "node:test";
import assert from "node:assert/strict";
import {
  detectRegexPatternReDoS,
  inspectRegexEntryRisk,
  inspectCharacterCardBundle,
  createCharacterPreflightController,
} from "../modules/character-card-preflight.js";
import {
  extractRemoteScriptUrls,
  analyzeExternalFonts,
  analyzeAnimationLoops,
} from "../modules/blackhole-risk-classifier.js";
import { createBlackholeRadar } from "../modules/blackhole-radar.js";

test("detectRegexPatternReDoS catches unbracketed adjacent multi-wildcards like bgm regex", () => {
  const hit = detectRegexPatternReDoS("<bgm>当前bgm[：:].*?(.+?)\\s*[-–—]\\s*(.+?)<\\/bgm>");
  assert.ok(hit);
  assert.equal(hit.kind, "adjacent_wildcards");
  assert.equal(detectRegexPatternReDoS("^hello$"), null);
});

test("analyzeExternalFonts and analyzeAnimationLoops detect custom font URLs and canvas rAF loops", () => {
  const fonts = analyzeExternalFonts("@font-face { font-family: 'X'; src: url('https://files.catbox.moe/5r7lc4.ttf'); }");
  assert.equal(fonts.hasExternalFont, true);
  assert.deepEqual(fonts.cdnUrls, ["https://files.catbox.moe/5r7lc4.ttf"]);

  const raf = analyzeAnimationLoops(`
    function drawWave() {
      requestAnimationFrame(drawWave);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    drawWave();
  `);
  assert.equal(raf.loopCount, 1);
  assert.equal(raf.highImpactCount, 1);
});

test("inspectRegexEntryRisk flags per-floor canvas rAF + backdrop-filter regex bombs and heavy 50KB observer cards", () => {
  const bgmRegex = {
    scriptName: "bgm-黑透-自定义背景",
    disabled: false,
    promptOnly: false,
    runOnEdit: true,
    findRegex: "<bgm>当前bgm[：:].*?(.+?)\\s*[-–—]\\s*(.+?)<\\/bgm>",
    replaceString: `
      <style>
        .a{backdrop-filter:blur(20px)} .b{backdrop-filter:blur(8px)} .c{backdrop-filter:blur(10px)} .d{backdrop-filter:blur(15px)}
      </style>
      <canvas class="wave"></canvas>
      <script>
        function drawMultiLayerWave(){
          requestAnimationFrame(drawMultiLayerWave);
          ctx.clearRect(0, 0, 100, 100);
        }
        drawMultiLayerWave();
      </script>
    `.padEnd(18000, " "),
  };
  const r1 = inspectRegexEntryRisk(bgmRegex, "角色卡自带正则", 0);
  assert.equal(r1.riskLevel, "high");
  assert.ok(r1.redos);
  assert.ok(r1.heavyHtml);
  assert.equal(r1.heavyHtml.backdropCount, 4);
  assert.equal(r1.heavyHtml.rafLoopCount, 1);

  const heavyStatus = {
    scriptName: "凉风有信-动态长度状态栏",
    disabled: false,
    promptOnly: false,
    runOnEdit: true,
    findRegex: "<letter_status>([\\s\\S]*?)</letter_status>",
    replaceString: `
      <style>
        @import url('https://fontsapi.zeoseven.com/417/main/result.css');
        .k1 { animation: f 1s infinite; } .k2 { animation: g 1s infinite; } .k3 { animation: h 1s infinite; }
      </style>
      <script>
        new MutationObserver(() => {}).observe(el, { attributes: true });
        new MutationObserver(() => {}).observe(letter, { childList: true, subtree: true });
        const t = setInterval(() => {}, 400);
      </script>
    `.padEnd(48000, " "),
  };
  const r2 = inspectRegexEntryRisk(heavyStatus, "角色卡自带正则", 1);
  assert.equal(r2.riskLevel, "high");
  assert.equal(r2.heavyHtml.moCount, 2);
  assert.equal(r2.heavyHtml.intervalCount, 1);
});

test("extractRemoteScriptUrls strips cache-busting query params and Blackhole Radar inspects fetched text without executing", async () => {
  const loaderCode = `
    const date = new Date();
    const day = date.getDate();
    const hour = date.getHours();
    loadScript([\`https://cdn.jsdelivr.net/gh/baibai-git/baibai_phone/index.js?day=\${day}&hour=\${hour}\`]);
  `;
  const spec = extractRemoteScriptUrls(loaderCode);
  assert.deepEqual(spec.urls, ["https://cdn.jsdelivr.net/gh/baibai-git/baibai_phone/index.js"]);
  assert.equal(spec.hasCacheBusterQuery, true);

  // 1) 未穿透拉取时，绝不能标为 clean，必须进入 unknown_pending 并显式提示远程黑盒
  const offlineRadar = createBlackholeRadar({ fetchFn: async () => ({ ok: false, status: 503 }) });
  const repNoFetch = await offlineRadar.scanBlackholes({
    scriptTrees: [{ type: "script", id: "p1", name: "柏柏小手机", enabled: true, content: loaderCode }],
    resolveRemoteScripts: false,
  });
  assert.equal(repNoFetch.allScriptReports[0].primarySection, "unknown_pending");
  assert.equal(repNoFetch.unknownPendingCount, 1);

  // 2) 开启纯文本穿透拉取后，直接揪出远程包内的切聊全量扫楼 + 短间隔 setInterval -> HIGH
  const remoteBody = `
    eventOn(tavern_events.CHAT_CHANGED, () => {
      const msgs = getChatMessages('0-' + lastId, { role: 'assistant' });
      for (const m of msgs) {}
    });
    setInterval(() => { tick(); }, 1000);
  `;
  const onlineRadar = createBlackholeRadar({
    fetchFn: async (url) => {
      assert.equal(url, "https://cdn.jsdelivr.net/gh/baibai-git/baibai_phone/index.js");
      return { ok: true, status: 200, async text() { return remoteBody; } };
    },
  });
  const repFetched = await onlineRadar.scanBlackholes({
    scriptTrees: [{ type: "script", id: "p1", name: "柏柏小手机", enabled: true, content: loaderCode }],
    resolveRemoteScripts: true,
  });
  assert.equal(repFetched.activeHighPerfCount, 1);
  assert.equal(repFetched.allScriptReports[0].primarySection, "active_high_perf");
});

test("inspectCharacterCardBundle and preflight controller warn on high-risk card switch and support one-click rescue", async () => {
  const listeners = new Map();
  let vlistOn = false;
  const sessionMap = new Map();
  const bodyChildren = [];
  const doc = {
    body: {
      appendChild(el) { bodyChildren.push(el); },
    },
    getElementById(id) {
      return bodyChildren.find((el) => el.id === id) || null;
    },
    createElement(tag) {
      const el = {
        tagName: tag.toUpperCase(),
        id: "",
        style: {},
        _innerHTML: "",
        _listeners: {},
        addEventListener(ev, fn) { this._listeners[ev] = fn; },
        remove() {
          const i = bodyChildren.indexOf(el);
          if (i >= 0) bodyChildren.splice(i, 1);
        },
        querySelector(sel) {
          const m = sel.match(/^\.(.+)$/);
          if (!m) return null;
          const cls = m[1];
          if (!el._innerHTML.includes(cls)) return null;
          return {
            addEventListener(ev, fn) { el._listeners[`${cls}:${ev}`] = fn; },
          };
        },
      };
      Object.defineProperty(el, "innerHTML", {
        get() { return el._innerHTML; },
        set(v) { el._innerHTML = String(v); },
      });
      return el;
    },
  };

  const ctx = {
    characterId: 0,
    characters: [
      {
        name: "测试黑洞卡",
        avatar: "test_blackhole.png",
        data: {
          name: "测试黑洞卡",
          extensions: {
            regex_scripts: [
              {
                scriptName: "永动播放器",
                disabled: false,
                promptOnly: false,
                runOnEdit: true,
                findRegex: "<bgm>.*?(.+?)\\s*-\\s*(.+?)<\\/bgm>",
                replaceString: `<style>.a{backdrop-filter:blur(20px)}.b{backdrop-filter:blur(10px)}.c{backdrop-filter:blur(8px)}</style><canvas></canvas><script>function loop(){requestAnimationFrame(loop);ctx.clearRect(0,0,10,10);}loop();</script>`.padEnd(16000, " "),
              },
            ],
            tavern_helper: {
              scripts: [
                {
                  id: "s1",
                  name: "外链小手机",
                  enabled: true,
                  content: "loadScript(['https://cdn.jsdelivr.net/gh/example/phone/index.js'])",
                },
              ],
            },
          },
        },
      },
    ],
    extensionSettings: {
      tavern_helper: { render: { enabled: true, allow_streaming: true } },
    },
    event_types: { CHAT_CHANGED: "chat_id_changed" },
    eventSource: {
      on(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
        return () => listeners.get(ev)?.delete(fn);
      },
      off(ev, fn) { listeners.get(ev)?.delete(fn); },
      emit(ev) { for (const fn of listeners.get(ev) || []) fn(); },
    },
  };

  const win = {
    SillyTavern: { getContext: () => ctx },
    sessionStorage: {
      getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
      setItem: (k, v) => sessionMap.set(k, String(v)),
    },
    setTimeout,
    clearTimeout,
  };

  const report = inspectCharacterCardBundle(ctx, { vListEnabled: vlistOn });
  assert.equal(report.hasCharacter, true);
  assert.equal(report.hasHighRisk, true);
  assert.equal(report.thAllowStreaming, true);
  assert.ok(report.items.some((x) => x.kind === "env"));
  assert.ok(report.items.some((x) => x.kind === "regex"));
  assert.ok(report.items.some((x) => x.kind === "script"));

  const ctrl = createCharacterPreflightController({
    getVListEnabled: () => vlistOn,
    setVListEnabled: (v) => { vlistOn = Boolean(v); },
    win,
    doc,
  });
  ctrl.boot();
  assert.equal(ctrl.prefs.autoWarnOnSwitch, false);
  ctrl.setPref("autoWarnOnSwitch", true);
  ctx.eventSource.emit("chat_id_changed");
  await new Promise((r) => setTimeout(r, 340));

  const modal = doc.getElementById("freesia-turbo-preflight-modal");
  assert.ok(modal);
  assert.ok(modal.innerHTML.includes("测试黑洞卡"));
  assert.ok(modal.innerHTML.includes("永动播放器"));

  // 点击“一键开启 DOM 虚拟化”应开启虚拟化并关闭弹窗
  modal._listeners["ft-pf-vlist:click"]();
  assert.equal(vlistOn, true);
  assert.equal(doc.getElementById("freesia-turbo-preflight-modal"), null);

  ctrl.destroy();
  win.__TAURITAVERN_HOST__ = {};
  const tt = createCharacterPreflightController({ win, doc, setRegexShieldEnabled() { assert.fail("TT shield override"); },
    setVListEnabled() { assert.fail("TT vlist override"); } });
  const staticReport = tt.scanCurrentCharacter({ showPopup: true });
  const ttModal = doc.getElementById("freesia-turbo-preflight-modal");
  assert.ok(staticReport.hasHighRisk);
  assert.match(ttModal.innerHTML, /角色卡静态体检/);
  assert.match(ttModal.innerHTML, /本次体检未熔断或停用任何正则/);
  assert.match(ttModal.innerHTML, /加速侠正则盾已关闭/);
  assert.doesNotMatch(ttModal.innerHTML, /ft-pf-regex|ft-pf-vlist|建议开启|极易耗尽/);
  assert.equal(ctx.characters[0].data.extensions.regex_scripts[0].disabled, false);
  tt.destroy();
  assert.equal(listeners.get("chat_id_changed")?.size || 0, 0);
});

test("detectRegexPatternReDoS and inspectRegexEntryRisk do not false-positive on Friedl unrolled loops or line-comment loops", () => {
  // Friedl unrolled loops (no nested backtracking): <Options>, <Memo>
  const friedlOptions = "/<Options>([^<]*(?:<(?!\\/?Options>)[^<]*)*)<\\/Options>/s";
  const friedlMemo =
    "/<Memo>\\s*(?:past:([^p]*(?:p(?!resent:)[^p]*)*))?\\s*(?:present:([^t]*(?:t(?!odo:)[^t]*)*))?\\s*(?:todo:([^<]*(?:<(?!\\/?Memo>)[^<]*)*))?\\s*<\\/Memo>[ \\t\\r\\n]*(?:(?:#[^\\r\\n]*\\r?\\n[ \\t\\r\\n]*)*)/i";

  // Deterministic line-comment loop + negated line classes (> 350 chars)
  const lineCommentLong =
    "/(?:<Erotic_Status>\\s*(?:#[^\\r\\n]*\\r?\\n[ \\t\\r\\n]*)*阶段[：:]([^\\r\\n]*)(?:\\r?\\n[ \\t\\r\\n]*(?:#[^\\r\\n]*\\r?\\n[ \\t\\r\\n]*)*掌控[：:]([^\\r\\n]*))?(?:\\r?\\n[ \\t\\r\\n]*(?:#[^\\r\\n]*\\r?\\n[ \\t\\r\\n]*)*性奋[：:]([^\\r\\n]*))?(?:\\r?\\n[ \\t\\r\\n]*(?:#[^\\r\\n]*\\r?\\n[ \\t\\r\\n]*)*体征[：:]([^\\r\\n]*))?(?:\\r?\\n[ \\t\\r\\n]*(?:#[^\\r\\n]*\\r?\\n[ \\t\\r\\n]*)*体位[：:]([^\\r\\n]*))?\\s*<\\/Erotic_Status>)/i";

  assert.equal(detectRegexPatternReDoS(friedlOptions), null);
  assert.equal(detectRegexPatternReDoS(friedlMemo), null);
  assert.equal(detectRegexPatternReDoS(lineCommentLong), null);

  for (const pat of [friedlOptions, friedlMemo, lineCommentLong]) {
    const risk = inspectRegexEntryRisk(
      {
        scriptName: "安全模板正则",
        disabled: false,
        promptOnly: false,
        runOnEdit: true,
        findRegex: pat,
        replaceString: "<style>.card{color:#222}</style><div>$1</div>".padEnd(11000, " "),
      },
      "全局正则",
      0
    );
    assert.equal(risk.redos, null);
    assert.equal(risk.riskLevel, "none");
  }

  // Real ReDoS patterns must still be flagged
  assert.ok(detectRegexPatternReDoS("(a+)+"));
  assert.ok(detectRegexPatternReDoS("(?:a[^b]*)*"));
  assert.equal(
    detectRegexPatternReDoS("<bgm>当前bgm[：:].*?(.+?)\\s*[-–—]\\s*(.+?)<\\/bgm>")?.kind,
    "adjacent_wildcards"
  );
});

test("detectRegexPatternReDoS denoises whitespace/delimited classes, anchored stubs, and tempered greedy loops", () => {
  // 1) [ \t\u3000\xa0]* + [^§]* + §hs§ anchor must NOT trigger 多段无限通配
  const anchoredStub = "/§hs§([^§]*?)[ \\t\\u3000\\xa0]*(\\d{1,2}[:：]\\d{2})§hw§[ \\t\\u3000\\xa0]*《[^》§]+》[ \\t\\u3000\\xa0]*§\\/hs§/g";
  assert.equal(detectRegexPatternReDoS(anchoredStub), null);

  // 2) Bounded tempered greedy inside lookahead must NOT trigger hazard
  const boundedLookahead = "/^[ \\t\\u3000\\xa0]*([^\\r\\n]*?)$(?=(?:(?!§pub§)[\\s\\S]){0,20000}?§\\/pub§)/gm";
  assert.equal(detectRegexPatternReDoS(boundedLookahead), null);

  // 3) Delimited quote loop & tempered greedy must NOT be mislabeled as exponential nested quantifiers
  const quoteLoop = detectRegexPatternReDoS("/((?:[ \\t\\u3000\\xa0]*「[^\\r\\n]*」[ \\t\\u3000\\xa0]*\\r?\\n(?:[ \\t\\u3000\\xa0]*\\r?\\n)*)+)/g");
  if (quoteLoop) {
    assert.ok(!quoteLoop.reasons.some((r) => /指数级/.test(r)));
  }
  const tempered = detectRegexPatternReDoS("/`{3}((?:(?!`{3}|~{3})[\\s\\S])*?)`{3}/g");
  if (tempered) {
    assert.ok(!tempered.reasons.some((r) => /指数级/.test(r)));
  }
});

test("inspectRegexEntryRisk detects 100vh iframe stretch loops and host.parent escaped players", () => {
  const vhCard = inspectRegexEntryRisk(
    {
      scriptName: "开场白",
      disabled: false,
      promptOnly: false,
      markdownOnly: true,
      maxDepth: null,
      findRegex: "/【开场】/s",
      replaceString: `<!DOCTYPE html><html><head><style>
        body { min-height: 100vh; padding: 12px; }
        @media screen and (max-width: 600px) { .card-container { height: 100vh; } }
      </style></head><body><div class="card-container"></div></body></html>`,
    },
    "测试正则",
    0
  );
  assert.equal(vhCard.riskLevel, "high");
  assert.equal(vhCard.heavyHtml?.hasVhLoopRisk, true);
  assert.ok(vhCard.tags.includes("100vh 撑高死循环线索"));

  const escapedPlayer = inspectRegexEntryRisk(
    {
      scriptName: "开场音乐播放器",
      disabled: false,
      promptOnly: false,
      markdownOnly: true,
      maxDepth: null,
      findRegex: "/<mp3_player>(.*?)<\\/mp3_player>/s",
      replaceString: `<!DOCTYPE html><html><body><script>
        let host = window;
        while (host.parent !== host && host.parent.document.body) host = host.parent;
        const s = host.document.createElement('script');
        host.document.body.appendChild(s);
        function refresh(){ requestAnimationFrame(refresh); }
        refresh();
      </script></body></html>`,
    },
    "测试正则",
    1
  );
  assert.equal(escapedPlayer.riskLevel, "high");
  assert.equal(escapedPlayer.heavyHtml?.hasHostEscape, true);
  assert.ok(escapedPlayer.tags.includes("宿主页逃逸注入线索"));
});

test("preflight modal clamps cleanly to visualViewport bounds and uses safe flex-start + margin:auto centering", () => {
  const vvListeners = new Map();
  const bodyChildren = [];
  const doc = {
    body: {
      appendChild(el) { bodyChildren.push(el); },
    },
    getElementById(id) { return bodyChildren.find((x) => x.id === id) || null; },
    createElement() {
      const cardStub = { style: {} };
      const el = {
        id: "",
        style: {},
        innerHTML: "",
        remove() {
          const i = bodyChildren.indexOf(el);
          if (i >= 0) bodyChildren.splice(i, 1);
        },
        addEventListener() {},
        querySelector(sel) {
          return sel === "#freesia-turbo-preflight-card" ? cardStub : null;
        },
      };
      return el;
    },
  };
  const win = {
    visualViewport: {
      height: 500,
      width: 390,
      offsetTop: 40,
      offsetLeft: 0,
      addEventListener(ev, fn) { vvListeners.set(ev, fn); },
      removeEventListener(ev, fn) { if (vvListeners.get(ev) === fn) vvListeners.delete(ev); },
    },
    addEventListener() {},
    removeEventListener() {},
    SillyTavern: {
      getContext: () => ({
        characterId: 0,
        characters: [{
          name: "安全居中测试卡",
          avatar: "safe_center.png",
          data: {
            name: "安全居中测试卡",
            extensions: {
              regex_scripts: [{
                scriptName: "高危正则",
                disabled: false,
                promptOnly: false,
                runOnEdit: true,
                findRegex: "<bgm>.*?(.+?)\\s*-\\s*(.+?)<\\/bgm>",
                replaceString: "<style>.a{backdrop-filter:blur(20px)}.b{backdrop-filter:blur(10px)}.c{backdrop-filter:blur(8px)}</style><canvas></canvas><script>function loop(){requestAnimationFrame(loop);ctx.clearRect(0,0,10,10);}loop();</script>".padEnd(16000, " "),
              }],
            },
          },
        }],
      }),
    },
  };

  const ctrl = createCharacterPreflightController({ win, doc });
  ctrl.scanCurrentCharacter({ showPopup: true });
  const modal = doc.getElementById("freesia-turbo-preflight-modal");
  assert.ok(modal);
  assert.match(modal.style.cssText, /align-items:flex-start !important/);
  assert.match(modal.style.cssText, /overflow-y:auto !important/);
  assert.match(modal.style.cssText, /top:40px !important/);
  assert.match(modal.style.cssText, /height:500px !important/);
  assert.match(modal.innerHTML, /max-height:464px/);
  assert.match(modal.innerHTML, /margin:auto !important/);
  assert.match(modal.innerHTML, /flex:1 1 auto;min-height:0/);

  win.visualViewport.height = 760;
  win.visualViewport.offsetTop = 0;
  vvListeners.get("resize")?.();
  assert.match(modal.style.cssText, /top:0px !important/);
  assert.match(modal.style.cssText, /height:760px !important/);
  assert.equal(modal.querySelector("#freesia-turbo-preflight-card").style.maxHeight, "724px");

  ctrl.destroy();
  assert.equal(vvListeners.size, 0);
});

test("preflight separates long literal-anchored regex from high-backtracking ReDoS cues", () => {
  const prefix =
    `^\\s*<status_panel>[ \\t]*\\r?\\n+` +
    `时间[：:][ \\t]*([^\\r\\n]+)\\r?\\n+` +
    `地点[：:][ \\t]*([^\\r\\n]+)\\r?\\n+` +
    `状态[：:][ \\t]*([\\s\\S]*?)\\r?\\n+` +
    `心情[：:][ \\t]*([^\\r\\n]+)\\r?\\n+` +
    `天气[：:][ \\t]*([^\\r\\n]+)\\r?\\n+` +
    `服装[：:][ \\t]*([^\\r\\n]+)\\r?\\n+` +
    `日程[：:][ \\t]*([\\s\\S]*?)\\r?\\n+` +
    `备忘_`;
  const suffix = `[：:][ \\t]*([^\\r\\n]+)\\r?\\n+结语[：:][ \\t]*([^\\r\\n]+)<\\/status_panel>\\s*$`;
  const safe550 = prefix + "A".repeat(550 - prefix.length - suffix.length) + suffix;
  assert.equal(safe550.length, 550);
  assert.equal(detectRegexPatternReDoS(safe550), null);

  const safeRisk = inspectRegexEntryRisk({
    scriptName: "花语境 · 状态栏1",
    disabled: false,
    promptOnly: false,
    findRegex: safe550,
    replaceString: "<div class='card'>$1</div>",
  }, "当前角色卡", 0);
  assert.equal(safeRisk.riskLevel, "info");
  assert.equal(safeRisk.redos, null);
  assert.ok(safeRisk.tags.includes("长正则表达式(550字符)"));
  assert.ok(!safeRisk.tags.includes("正则高回溯线索"));

  const overlappingOld =
    `<status>\\s*时间[：:]([^\\r\\n]+)\\s*地点[：:]([^\\r\\n]+)\\s*人物[：:]([^\\r\\n]+)\\s*<\\/status>`;
  assert.ok(detectRegexPatternReDoS(overlappingOld));
  const oldRisk = inspectRegexEntryRisk({
    scriptName: "花语境 · 状态栏2",
    disabled: false,
    promptOnly: false,
    findRegex: overlappingOld,
    replaceString: "<div>$1</div>",
  }, "当前角色卡", 1);
  assert.equal(oldRisk.riskLevel, "medium");
  assert.ok(oldRisk.tags.includes("正则高回溯线索"));

  const multiLazy = `<a>([\\s\\S]*?)<b>([\\s\\S]*?)<c>([\\s\\S]*?)<\\/c>`;
  assert.ok(detectRegexPatternReDoS(multiLazy));

  const wrappedLazy = `<a>\\s*([\\s\\S]*?)\\s*<\\/a>`;
  assert.ok(detectRegexPatternReDoS(wrappedLazy));
});

test("preflight tightens host audio escape advice, adds 0-floor iframe note, and avoids 。； punctuation", () => {
  const nonAudioOpeningHtml = [
    "```html",
    "<!DOCTYPE html>",
    "<html><body><div class=\"opening-guide\">",
    `<script>`,
    `const st = window.parent.getComputedStyle(window.parent.document.documentElement);`,
    `const box = window.parent.document.getElementById('send_textarea');`,
    `const btn = document.createElement('button');`,
    `if (box) box.value = st.getPropertyValue('--SmartThemeBodyColor') || 'hi';`,
    `<\/script>`,
    "</div></body></html>",
    "```",
  ].join("\n").padEnd(16000, " ");

  const nonAudioContext = {
    name2: "花语境",
    chat: new Array(20).fill({ mes: "msg" }),
    characterId: 0,
    characters: [{
      name: "花语境",
      data: {
        extensions: {
          regex_scripts: [{
            scriptName: "花语境 · 开场引导",
            disabled: false,
            promptOnly: false,
            markdownOnly: true,
            minDepth: 0,
            maxDepth: null,
            findRegex: "<opening>([\\s\\S]*?)<\\/opening>",
            replaceString: nonAudioOpeningHtml,
          }],
        },
      },
    }],
  };

  const nonAudioBundle = inspectCharacterCardBundle(nonAudioContext);
  const openingItem = nonAudioBundle.items.find((it) => it.title.includes("花语境 · 开场引导"));
  assert.ok(openingItem);
  assert.ok(!openingItem.detail.includes("音乐播放器"));
  assert.ok(!openingItem.detail.includes("。；"));
  assert.ok(openingItem.detail.includes("宿主页"));
  assert.ok(openingItem.detail.includes("若查找词仅匹配 0 楼开场白，实际通常只渲染 1 个 iframe，请结合「测下一次生成」或实际楼层数确认"));
  assert.ok(!nonAudioBundle.recommendations.some((r) => r.includes("禁止角色卡音乐加载与发声")));

  const audioHostHtml = [
    "```html",
    "<!DOCTYPE html>",
    "<div class=\"player\">",
    `  <script>`,
    `    const hostDoc = window.parent.document;`,
    `    const audio = new Audio("https://example.com/bgm.mp3");`,
    `    hostDoc.body.appendChild(document.createElement("div"));`,
    `    audio.play();`,
    `  <\/script>`,
    `  <audio src="https://example.com/bgm.mp3"></audio>`,
    "</div>",
    "```",
  ].join("\n").padEnd(16000, " ");

  const audioBundle = inspectCharacterCardBundle({
    ...nonAudioContext,
    characters: [{
      name: "花语境",
      data: {
        extensions: {
          regex_scripts: [{
            scriptName: "音乐宿主注入",
            disabled: false,
            promptOnly: false,
            markdownOnly: true,
            minDepth: 0,
            maxDepth: null,
            findRegex: "<bgm>([\\s\\S]*?)<\\/bgm>",
            replaceString: audioHostHtml,
          }],
        },
      },
    }],
  });
  const audioItem = audioBundle.items.find((it) => it.title.includes("音乐宿主注入"));
  assert.ok(audioItem);
  assert.ok(audioItem.detail.includes("音频/播放器"));
  assert.ok(audioItem.detail.includes("禁止角色卡音乐加载与发声"));
  assert.ok(!audioItem.detail.includes("。；"));
  assert.ok(audioBundle.recommendations.some((r) => r.includes("禁止角色卡音乐加载与发声")));
});


