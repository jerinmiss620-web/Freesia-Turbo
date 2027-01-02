import test from "node:test";
import assert from "node:assert/strict";
import {
  createScriptRemover,
  removeScriptsFromTree,
  setScriptEnabledInTree,
  flattenScriptTree,
  cleanLockRemnants,
} from "../modules/script-remover.js";

function makeFixture() {
  let savedSettings = 0;
  let wroteCharField = null;
  const store = new Map([
    ["__TV_RT_LK", "locked"],
    ["normal_setting", "keep-me"],
  ]);
  const overlay = { id: "__TV_RT_OV", removed: false, remove() { this.removed = true; } };
  const aceScript = {
    type: "script",
    enabled: true,
    name: "ACE 内核护盾 · 内存金库引擎",
    id: "ace-id-1",
    content: "/* ACE84_S1 */ console.log(1);",
    info: "请勿关闭或删除",
  };
  const normalScript = {
    type: "script",
    enabled: true,
    name: "正常美化",
    id: "ok-id-1",
    content: "console.log(2);",
    info: "",
  };
  const folder = {
    type: "folder",
    enabled: true,
    name: "杂项",
    id: "folder-1",
    scripts: [aceScript, normalScript],
  };
  const topScript = {
    type: "script",
    enabled: false,
    name: "顶层工具",
    id: "top-id-1",
    content: "console.log(3);",
    info: "",
  };
  const charScript = {
    type: "script",
    enabled: true,
    name: "开场白交互目录控制",
    id: "char-id-1",
    content: "console.log(4);",
    info: "",
  };
  const presetScript = {
    type: "script",
    enabled: true,
    name: "预设脚本",
    id: "preset-id-1",
    content: "console.log(5);",
    info: "",
  };
  const ctx = {
    characterId: 0,
    extensionSettings: {
      tavern_helper: {
        script: {
          scripts: [folder, topScript],
        },
      },
    },
    chatCompletionSettings: {
      extensions: {
        tavern_helper: {
          scripts: [presetScript],
        },
      },
    },
    characters: [
      {
        data: {
          extensions: {
            tavern_helper: {
              scripts: [charScript],
            },
          },
        },
      },
    ],
    saveSettingsDebounced() { savedSettings += 1; },
    async writeExtensionField(chid, key, val) {
      wroteCharField = { chid, key, val };
    },
  };
  const win = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      removeItem: (k) => { store.delete(k); },
    },
    document: {
      getElementById: (id) => (id === "__TV_RT_OV" && !overlay.removed ? overlay : null),
    },
    SillyTavern: { getContext: () => ctx },
  };
  return {
    win,
    ctx,
    store,
    overlay,
    get savedSettings() { return savedSettings; },
    get wroteCharField() { return wroteCharField; },
  };
}

test("reads all 3 script scopes when TavernHelper is completely disabled", () => {
  const f = makeFixture();
  const mgr = createScriptRemover({ win: f.win });
  const snap = mgr.readAll();
  assert.equal(snap.ok, true);
  assert.equal(snap.helperOnline, false);
  assert.deepEqual(snap.counts, { global: 3, character: 1, preset: 1 });
  const ace = snap.scripts.find((s) => s.id === "ace-id-1");
  assert.ok(ace);
  assert.equal(ace.folder, "杂项");
  assert.equal(ace.hasHardLockHint, true);
  assert.deepEqual(snap.remnants.storageKeys, ["__TV_RT_LK"]);
  assert.deepEqual(snap.remnants.overlayIds, ["__TV_RT_OV"]);
});

test("removes nested global script by ID, preserves folder and siblings, and triggers save", async () => {
  const f = makeFixture();
  const mgr = createScriptRemover({ win: f.win });
  const res = await mgr.removeById({ scope: "global", id: "ace-id-1" });
  assert.equal(res.ok, true);
  assert.equal(f.savedSettings, 1);
  assert.ok(JSON.parse(res.backupJson).id === "ace-id-1");
  const after = mgr.readAll();
  assert.equal(after.counts.global, 2);
  assert.equal(after.scripts.find((s) => s.id === "ace-id-1"), undefined);
  assert.ok(after.scripts.find((s) => s.id === "ok-id-1" && s.folder === "杂项"));
  assert.ok(after.scripts.find((s) => s.id === "top-id-1"));
});

test("removes character script via writeExtensionField and preset script with manual save hint", async () => {
  const f = makeFixture();
  const mgr = createScriptRemover({ win: f.win });
  const cRes = await mgr.removeById({ scope: "character", id: "char-id-1" });
  assert.equal(cRes.ok, true);
  assert.equal(cRes.savedMode, "writeExtensionField");
  assert.equal(f.wroteCharField?.key, "tavern_helper");
  assert.equal(f.wroteCharField?.val.scripts.length, 0);

  const pRes = await mgr.removeById({ scope: "preset", id: "preset-id-1" });
  assert.equal(pRes.ok, true);
  assert.equal(pRes.needsManualPresetSave, true);
  assert.equal(f.savedSettings, 1);
});

test("toggles enabled state offline and verifies persistence in memory", async () => {
  const f = makeFixture();
  const mgr = createScriptRemover({ win: f.win });
  const off = await mgr.toggleById({ scope: "global", id: "ace-id-1", enabled: false });
  assert.equal(off.ok, true);
  assert.equal(off.enabled, false);
  assert.equal(mgr.readAll().scripts.find((s) => s.id === "ace-id-1")?.enabled, false);
  const on = await mgr.toggleById({ scope: "global", id: "ace-id-1", enabled: true });
  assert.equal(on.ok, true);
  assert.equal(mgr.readAll().scripts.find((s) => s.id === "ace-id-1")?.enabled, true);
});

test("cleanLockRemnants only deletes allowlisted lock keys and overlays", () => {
  const f = makeFixture();
  const res = cleanLockRemnants(f.win);
  assert.deepEqual(res.removedKeys, ["__TV_RT_LK"]);
  assert.deepEqual(res.removedOverlays, ["__TV_RT_OV"]);
  assert.equal(f.store.get("normal_setting"), "keep-me");
  assert.equal(f.overlay.removed, true);
});

test("pure tree helpers preserve unmatched nodes", () => {
  const tree = [
    { type: "folder", name: "A", scripts: [{ type: "script", id: "1", name: "one", content: "" }] },
    { type: "script", id: "2", name: "two", content: "" },
  ];
  assert.equal(flattenScriptTree(tree, "global").length, 2);
  const toggled = setScriptEnabledInTree(tree, "1", false);
  assert.equal(toggled.updated.enabled, false);
  const removed = removeScriptsFromTree(tree, ["1"]);
  assert.equal(removed.removed.length, 1);
  assert.equal(removed.afterCount, 1);
  assert.equal(removed.next[0].type, "folder");
  assert.equal(removed.next[0].scripts.length, 0);
});
