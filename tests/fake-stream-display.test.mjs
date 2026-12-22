// Run: node --test tests/fake-stream-display.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../modules/fake-stream-display.js", import.meta.url), "utf8");
const { createFakeStreamDisplay } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));

function makeHarness(mode = "tt", type = "normal") {
  const calls = [], chat = [{ mes: "...", swipe_id: 0 }];
  const listeners = new Map();
  const eventSource = {
    on(event, cb) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(cb);
      return () => listeners.get(event)?.delete(cb);
    },
    emit(event) { for (const cb of listeners.get(event) ?? []) cb(); },
    count(event) { return listeners.get(event)?.size ?? 0; },
  };
  // Names and call shape intentionally correspond to TT v2.5.1 public source.
  const chatSurface = { getMessageElement: id => id === 0 ? {} : null };
  const writeStreamingMesText = (el, content, block, opts) => calls.push({ kind: "preview", text: block });
  const messageFormatting = text => text;
  const createStreamingMessageFormatter = () => text => [text];
  class MockReasoningHandler {
    constructor() { this.messageReasoningContentDom = {}; }
    updateDom(messageId, { final = false } = {}) {
      if (final) {
        calls.push({ kind: "reasoning-final", messageId });
      } else {
        const format = createStreamingMessageFormatter();
        this.messageReasoningContentDom.html = messageFormatting(format("reason")[0]);
        calls.push({ kind: "reasoning-preview", messageId });
      }
    }
  }
  const replaceTransientMesTextHtmlWithRuntimePolicy = (dom, html) => calls.push({ kind: "final", text: html });

  class TTProcessor {
    constructor() {
      this.messageId = 0; this.type = type; this.result = ""; this.continueMessage = "";
      this.messageDom = {}; this.isFinished = false; this.isStopped = false;
      this.reasoningCount = 0; this.errorCount = 0; this.stoppedCount = 0;
      this.reasoningHandler = new MockReasoningHandler();
      this.writeMesText = (messageId, text) => {
        const element = chatSurface.getMessageElement(messageId);
        if (!element) return;
        writeStreamingMesText(element, null, text, { fadeIn: false });
      };
    }
    async onProgressStreaming(messageId, text, isFinal) {
      chat[messageId].mes = text;
      this.reasoningCount++;
      this.reasoningHandler.updateDom(messageId, { final: Boolean(isFinal) });
      if (isFinal) {
        replaceTransientMesTextHtmlWithRuntimePolicy(this.messageDom, messageFormatting(text));
      } else {
        this.writeMesText(messageId, text);
      }
    }
    onStopStreaming() { this.isFinished = true; this.stoppedCount++; }
    async onErrorStreaming() {
      this.isStopped = true; this.errorCount++;
      calls.push({ kind: "error-finalization", text: chat[this.messageId].mes });
    }
  }
  class STProcessor {
    constructor() {
      this.messageId = 0; this.type = type; this.result = ""; this.continueMessage = "";
      this.messageTextDom = { innerHTML: "" }; this.isFinished = false;
      this.stoppedCount = 0; this.errorCount = 0;
    }
    async onProgressStreaming(messageId, text, isFinal) {
      this.messageTextDom.innerHTML = messageFormatting(text);
      chat[messageId].mes = text;
      calls.push({ kind: "st", text, isFinal });
    }
    onStopStreaming() { this.isFinished = true; this.stoppedCount++; }
    onErrorStreaming() { this.errorCount++; }
  }
  const p = mode === "tt" ? new TTProcessor() : new STProcessor();
  let processor = null;
  const context = { chat, eventSource, eventTypes: { STREAM_TOKEN_RECEIVED: "stream_token_received" },
    get streamingProcessor() { return processor; } };
  const storage = { value: false, get() { return this.value; }, set(k, value) { this.value = value; } };
  const controller = createFakeStreamDisplay({ getContext: () => context, settingsStore: storage });
  return { p, calls, chat, controller, eventSource, context,
    start() { processor = p; eventSource.emit("stream_token_received"); },
    clear() { processor = null; },
    setProcessor(value) { processor = value; },
  };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test("default OFF; does not affect native TT preview", async () => {
  const h = makeHarness();
  h.controller.boot(); h.start();
  await h.p.onProgressStreaming(0, "native", false);
  assert.equal(h.calls.filter(x => x.kind === "preview").length, 1);
});

test("TT v2.5.1: keeps canonical chat/reasoning updates, removes preview formatting only", async () => {
  const h = makeHarness();
  assert.equal(h.controller.setEnabled(true), true);
  h.start();
  assert.equal(h.controller.snapshot().active, true);
  assert.match(h.controller.snapshot().reason, /TT/);
  h.p.result = "part";
  await h.p.onProgressStreaming(0, "part", false);
  h.p.result = "complete";
  await h.p.onProgressStreaming(0, "complete", false);
  assert.equal(h.chat[0].mes, "complete");
  assert.equal(h.p.reasoningCount, 2);
  assert.equal(h.calls.filter(x => x.kind === "preview").length, 0);
  assert.equal(h.calls.filter(x => x.kind === "reasoning-preview").length, 0);
  await h.p.onProgressStreaming(0, "complete", true);
  assert.equal(h.calls.filter(x => x.kind === "final").length, 1);
  assert.equal(h.controller.snapshot().lastResult.skippedFrames, 2);
  assert.equal(h.controller.snapshot().lastResult.skippedReasoningDom, 2);
  assert.equal(h.controller.snapshot().lastResult.finalReasoningDom, 1);
  assert.equal(h.calls.filter(x => x.kind === "reasoning-final").length, 1);
  assert.equal(h.controller.snapshot().lastResult.finalPasses, 1);
  assert.equal(h.controller.snapshot().lastResult.mode, "tt");
  assert.equal(Object.hasOwn(h.p, "onProgressStreaming"), false);
  assert.equal(Object.hasOwn(h.p, "writeMesText"), true);
  assert.equal(Object.hasOwn(h.p.reasoningHandler, "updateDom"), false);
});

test("TT: stop retains partial output and native stop remains synchronous", async () => {
  const h = makeHarness(); h.controller.setEnabled(true); h.start();
  h.p.result = "partial";
  await h.p.onProgressStreaming(0, "partial", false);
  assert.equal(h.p.onStopStreaming(), undefined);
  assert.equal(h.p.stoppedCount, 1);
  await tick();
  assert.equal(h.calls.filter(x => x.kind === "final").length, 0);
  await h.p.onProgressStreaming(0, h.p.result, true); // native onFinishStreaming
  assert.equal(h.calls.filter(x => x.kind === "final").length, 1);
  assert.equal(h.calls.find(x => x.kind === "final").text, "partial");
  assert.equal(h.controller.snapshot().lastResult.state, "stopped");
});

test("TT: native async error finalization gets all buffered text", async () => {
  const h = makeHarness(); h.controller.setEnabled(true); h.start();
  h.p.result = "par";
  await h.p.onProgressStreaming(0, "par", false);
  h.p.result = "partial-last-chunk";
  await h.p.onErrorStreaming();
  assert.equal(h.p.errorCount, 1);
  assert.equal(h.calls.find(x => x.kind === "error-finalization").text, "partial-last-chunk");
  assert.equal(h.controller.snapshot().lastResult.state, "error");
  assert.equal(h.calls.filter(x => x.kind === "final").length, 1);
});

test("TT: changing swipe during stop prevents delayed overwrite of a different swipe", async () => {
  const h = makeHarness("tt", "swipe"); h.controller.setEnabled(true); h.start();
  h.p.result = "old swipe";
  await h.p.onProgressStreaming(0, "old swipe", false);
  h.p.onStopStreaming();
  h.chat[0].swipe_id = 1;
  await h.p.onProgressStreaming(0, h.p.result, true);
  await tick();
  assert.equal(h.calls.filter(x => x.kind === "final").length, 0);
});

test("TT: unsupported writer or existing third-party override falls back native", async () => {
  const h = makeHarness(); h.p.writeMesText = () => h.calls.push({ kind: "other" });
  h.controller.setEnabled(true); h.start();
  assert.equal(h.controller.snapshot().active, false);
  const x = makeHarness(); x.p.onProgressStreaming = async function otherExtension() {};
  x.controller.setEnabled(true); x.start();
  assert.equal(x.controller.snapshot().active, false);
});

test("ST: intermediate formatting suppressed, native finalization preserved", async () => {
  const h = makeHarness("st"); h.controller.setEnabled(true); h.start();
  h.p.result = "one"; await h.p.onProgressStreaming(0, "one", false);
  h.p.result = "finished"; await h.p.onProgressStreaming(0, "finished", true);
  assert.equal(h.calls.filter(x => x.kind === "st").length, 1);
  assert.equal(h.chat[0].mes, "finished");
  assert.equal(h.controller.snapshot().lastResult.mode, "st");
});

test("ST: stop path materializes received buffered content", async () => {
  const h = makeHarness("st"); h.controller.setEnabled(true); h.start();
  h.p.result = "partial"; await h.p.onProgressStreaming(0, "partial", false);
  h.p.onStopStreaming(); await tick();
  await h.p.onProgressStreaming(0, h.p.result, true);
  assert.equal(h.chat[0].mes, "partial");
  assert.equal(h.calls.filter(x => x.kind === "st").length, 1);
});

test("TT: disabling mid-generation immediately restores writer and method hooks", async () => {
  const h = makeHarness(); h.controller.setEnabled(true); h.start();
  h.controller.setEnabled(false);
  assert.equal(h.controller.snapshot().active, false);
  await h.p.onProgressStreaming(0, "native again", false);
  assert.equal(h.calls.filter(x => x.kind === "preview").length, 1);
  assert.equal(h.calls.filter(x => x.kind === "reasoning-preview").length, 1);
  assert.equal(Object.hasOwn(h.p, "onProgressStreaming"), false);
  assert.equal(Object.hasOwn(h.p.reasoningHandler, "updateDom"), false);
  assert.equal(h.eventSource.count("stream_token_received"), 0);
});

test("does not intercept impersonation and rejects enabling halfway through a generation", () => {
  const h = makeHarness("tt", "impersonate");
  h.controller.setEnabled(true); h.start();
  assert.equal(h.controller.snapshot().active, false);
  const x = makeHarness();
  x.setProcessor(x.p);
  assert.equal(x.controller.setEnabled(true), false);
});

test("destroy detaches hooks and listeners without touching new owners", () => {
  const h = makeHarness(); h.controller.setEnabled(true); h.start();
  h.controller.destroy();
  assert.equal(h.eventSource.count("stream_token_received"), 0);
  assert.equal(Object.hasOwn(h.p, "onProgressStreaming"), false);
});

test("TT: disconnect after an already committed frame still displays the partial reply", async () => {
  const h = makeHarness(); h.controller.setEnabled(true); h.start();
  h.p.result = "received";
  await h.p.onProgressStreaming(0, h.p.result, false);
  await h.p.onErrorStreaming();
  assert.deepEqual(h.calls.filter(x => x.kind === "final").map(x => x.text), ["received"]);
  assert.equal(h.p.errorCount, 1);
});

test("TT: a continuation stopped before another preview keeps its entire prefix once", async () => {
  const h = makeHarness("tt", "continue");
  h.p.continueMessage = "旧文"; h.controller.setEnabled(true); h.start();
  h.p.result = "续文";
  h.p.onStopStreaming();
  await tick();
  await h.p.onProgressStreaming(0, h.p.continueMessage + h.p.result, true);
  assert.deepEqual(h.calls.filter(x => x.kind === "final").map(x => x.text), ["旧文续文"]);
});

test("TT: stopping then changing chats does not write to a new message at the same index", async () => {
  const h = makeHarness(); h.controller.setEnabled(true); h.start();
  h.p.result = "previous"; h.p.onStopStreaming();
  h.context.chat = [{ mes: "new" }];
  await h.p.onProgressStreaming(0, h.p.result, true);
  assert.equal(h.calls.length, 0);
  assert.equal(h.controller.snapshot().active, false);
});

test("bundled TT requires matching host and writer properties", async () => {
  const build = () => {
    const h = makeHarness(), surface = {getMessageElement: () => ({})}, config = {};
    h.p.writeMesText = (i, t) => {
      const el = surface.getMessageElement(i);
      const {is_system, is_user} = h.chat[i];
      h.calls.push({el, t, is_system, is_user, fadeIn: config.stream_fade_in});
    };
    h.p.setFirstSwipe = () => {};
    h.p.reasoningHandler.process = async () => {};
    Object.getPrototypeOf(h.p).onProgressStreaming = async function(i, t, final) {
      await this.reasoningHandler.process(i);
      if (final) h.calls.push({kind:"final", dom:this.messageDom, body:this.messageTextDom, t});
      else this.writeMesText(i,t);
      this.setFirstSwipe(i);
    };
    h.controller.setEnabled(true); h.start();
    return h;
  };
  assert.equal(build().controller.snapshot().active, false);
  globalThis.__TAURITAVERN__ = {};
  try {
    const h = build();
    assert.equal(h.controller.snapshot().active, true);
    await h.p.onProgressStreaming(0, "partial", false);
    assert.equal(h.calls.length, 0);
    await h.p.onProgressStreaming(0, "done", true);
    assert.equal(h.calls.length, 1);
    assert.equal(h.controller.snapshot().lastResult.skippedFrames, 1);
    const other = makeHarness();
    other.p.writeMesText = (i,t) => other.calls.push({i,t});
    other.controller.setEnabled(true); other.start();
    assert.equal(other.controller.snapshot().active, false);
  } finally { delete globalThis.__TAURITAVERN__; }
});

test("timed native preview keeps output and restores the original writer", async () => {
  const h = makeHarness(), original = h.p.writeMesText;
  h.start();
  let tick = 0;
  const read = h.controller.measurePreview(() => tick += 2);
  await h.p.onProgressStreaming(0, "a", false);
  await h.p.onProgressStreaming(0, "ab", false);
  await h.p.onProgressStreaming(0, "abc", true);
  assert.deepEqual(read(), {requested:false, mode:"native", chars:3, calls:2, syncMs:4,
    maxMs:2, skipped:0, reasoningSkipped:0});
  assert.equal(h.p.writeMesText, original);
  assert.deepEqual(h.calls.filter(c => c.kind === "preview").map(c => c.text), ["a", "ab"]);
});

test("measurement can start before attach, uses the current processor and never reuses old counts", async () => {
  const h = makeHarness();
  h.controller.setEnabled(true); h.setProcessor(h.p);
  const read = h.controller.measurePreview(Date.now);
  h.start();
  await h.p.onProgressStreaming(0, "a", false);
  await h.p.onProgressStreaming(0, "ab", true);
  const {finalMs,...result}=read();
  assert.ok(Number.isFinite(finalMs) && finalMs >= 0);
  assert.deepEqual(result, {requested:true, mode:"deferred", chars:2, skipped:1, reasoningSkipped:1});
  h.setProcessor({messageId:0});
  assert.equal(h.controller.measurePreview(Date.now)().mode, "unavailable");
});

test("a replacement writer, lost or disabled hook cannot be reported as a successful skip", async () => {
  for (const enabled of [false,true]) {
    const h = makeHarness();
    h.controller.setEnabled(enabled); h.start();
    const read = h.controller.measurePreview(Date.now);
    const replacement = () => {};
    h.p.writeMesText = replacement;
    await h.p.onProgressStreaming(0, "end", true);
    assert.equal(read().mode,"unavailable");
    assert.equal(h.p.writeMesText,replacement);
  }
});

test("ST measurement preserves async progress, excludes final and restores the prototype",async ()=>{
  const h=makeHarness("st"); h.start();
  const before=h.p.onProgressStreaming;
  let clock=0;
  const stop=h.controller.measurePreview(()=>clock+=3);
  await h.p.onProgressStreaming(0,"a",false);
  await h.p.onProgressStreaming(0,"ab",false);
  await h.p.onProgressStreaming(0,"abc",true);
  assert.deepEqual(stop(),{mode:"native",requested:false,scope:"st-progress",elapsedMs:6,maxMs:3,calls:2,chars:3});
  assert.equal(before,h.p.onProgressStreaming);
  assert.equal(Object.hasOwn(h.p,"onProgressStreaming"),false);
  assert.equal(h.chat[0].mes,"abc");
});

test("ST measurement reads the correct processor before its first progress call",async ()=>{
  const h=makeHarness("st");h.controller.setEnabled(true);h.setProcessor(h.p);
  const stop=h.controller.measurePreview(Date.now);h.start();
  await h.p.onProgressStreaming(0,"a",false);
  await h.p.onProgressStreaming(0,"ab",true);
  assert.equal(h.calls.length,1);
  const {finalMs,...result}=stop();
  assert.ok(Number.isFinite(finalMs) && finalMs >= 0);
  assert.deepEqual(result,{mode:"deferred",requested:true,scope:"st-progress",skipped:1,chars:2,reasoningSkipped:0});
});
