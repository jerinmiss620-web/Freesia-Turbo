// Run: node --test tests/fake-stream-display.test.mjs
// The repository uses browser ESM without package.json "type": "module".
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../modules/fake-stream-display.js", import.meta.url), "utf8");
const { createFakeStreamDisplay } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));

function makeHarness(type = "normal") {
  const listeners = new Map(), calls = [], chat = [{ mes: "..." }];
  const eventSource = {
    on(event, cb) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(cb);
      return () => listeners.get(event)?.delete(cb);
    },
    emit(event) { for (const cb of listeners.get(event) || []) cb(); },
    count(event) { return listeners.get(event)?.size ?? 0; },
  };
  class Processor {
    constructor() { this.messageId = 0; this.type = type; this.result = ""; this.continueMessage = ""; this.errorCount = 0; }
    async onProgressStreaming(id, value, isFinal) {
      // ST's native callback calls messageFormatting( before writing to the DOM.
      calls.push({ id, value, isFinal });
      chat[id].mes = value;
    }
    onErrorStreaming() { this.errorCount++; }
  }
  let current = null;
  const ctx = { chat, eventSource, eventTypes: { STREAM_TOKEN_RECEIVED: "stream_token_received" },
    get streamingProcessor() { return current; } };
  const store = { value: false, get() { return this.value; }, set(key, next) { this.value = next; } };
  const controller = createFakeStreamDisplay({ getContext: () => ctx, settingsStore: store });
  const p = new Processor();
  return { controller, p, ctx, chat, calls, eventSource, store, start() {
    current = p;
    eventSource.emit("stream_token_received");
  }, setProcessor(proc) { current = proc; } };
}

test("disabled by default; native behavior untouched", async () => {
  const h = makeHarness();
  assert.equal(h.controller.snapshot().enabled, false);
  h.controller.boot();
  h.start();
  await h.p.onProgressStreaming(0, "native", false);
  assert.equal(h.calls.length, 1);
});

test("streaming transport is untouched; intermediate formatting skipped, one final pass", async () => {
  const h = makeHarness();
  assert.equal(h.controller.setEnabled(true), true);
  h.start();
  assert.equal(h.controller.snapshot().active, true);
  h.p.result = "part";
  await h.p.onProgressStreaming(0, "part");
  h.p.result = "complete";
  await h.p.onProgressStreaming(0, "complete");
  assert.equal(h.calls.length, 0);
  assert.equal(h.p.result, "complete");
  await h.p.onProgressStreaming(0, "complete", true);
  assert.deepEqual(h.calls.map(x => x.value), ["complete"]);
  assert.equal(h.chat[0].mes, "complete");
  assert.equal(h.controller.snapshot().lastResult.skippedFrames, 2);
  assert.equal(h.controller.snapshot().lastResult.finalPasses, 1);
  assert.equal(Object.hasOwn(h.p, "onProgressStreaming"), false);
});

test("native stop/final processing materializes buffered partial reply", async () => {
  const h = makeHarness(); h.controller.setEnabled(true); h.start();
  h.p.result = "partial";
  await h.p.onProgressStreaming(0, "partial", false);
  await h.p.onProgressStreaming(0, "partial", true);
  assert.equal(h.chat[0].mes, "partial");
});

test("abnormal network error unlocks natively and restores partial reply", async () => {
  const h = makeHarness(); h.controller.setEnabled(true); h.start();
  h.p.result = "partial";
  await h.p.onProgressStreaming(0, "partial", false);
  h.p.onErrorStreaming();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(h.p.errorCount, 1);
  assert.equal(h.chat[0].mes, "partial");
  assert.equal(h.controller.snapshot().lastResult.abnormalFlushes, 1);
});

test("turning off mid-generation immediately restores native handler", async () => {
  const h = makeHarness(); h.controller.setEnabled(true); h.start();
  h.controller.setEnabled(false);
  assert.equal(h.controller.snapshot().active, false);
  await h.p.onProgressStreaming(0, "native again", false);
  assert.equal(h.chat[0].mes, "native again");
  assert.equal(h.eventSource.count("stream_token_received"), 0);
});

test("pre-existing extension override and impersonation are not patched", () => {
  const a = makeHarness(); a.p.onProgressStreaming = async function otherExtension() {};
  a.controller.setEnabled(true); a.start();
  assert.equal(a.controller.snapshot().active, false);
  const b = makeHarness("impersonate");
  b.controller.setEnabled(true); b.start();
  assert.equal(b.controller.snapshot().active, false);
});

test("reject enabling mid-generation; no mutation", () => {
  const h = makeHarness();
  h.setProcessor(h.p);
  assert.equal(h.controller.setEnabled(true), false);
  assert.equal(h.controller.snapshot().enabled, false);
});

test("destroy detaches event handlers and restores native methods", () => {
  const h = makeHarness(); h.controller.setEnabled(true); h.start();
  h.controller.destroy();
  assert.equal(h.eventSource.count("stream_token_received"), 0);
  assert.equal(Object.hasOwn(h.p, "onProgressStreaming"), false);
});
