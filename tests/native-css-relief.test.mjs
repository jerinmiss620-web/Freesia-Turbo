import test from "node:test";
import assert from "node:assert/strict";
import { createNativeCssRelief } from "../modules/native-css-relief.js";

function fixture(saved, custom = true) {
  const nodes = [], writes = [];
  const head = {
    insertBefore(node, anchor) {
      node.remove();
      nodes.splice(anchor ? nodes.indexOf(anchor) : nodes.length, 0, node);
      node.parentNode = head;
      writes.push(node.id);
    },
  };
  const doc = {
    head, getElementById: id => nodes.find(n => n.id === id),
    createElement: () => ({
      get nextSibling() { return nodes[nodes.indexOf(this) + 1] || null; },
      remove() {
        if (!this.parentNode) return;
        this.parentNode = null;
        nodes.splice(nodes.indexOf(this), 1);
      },
    }),
  };
  function add(id) {
    const node = Object.assign(doc.createElement(), { id, textContent: "original" });
    head.insertBefore(node, null);
    return node;
  }
  add("native");
  if (custom) add("custom-style");
  writes.length = 0;
  const prefs = new Map();
  if (saved !== undefined) prefs.set("nativeCssRelief", saved);
  const create = () => createNativeCssRelief({ win: { document: doc }, settingsStore: prefs });
  return { nodes, writes, prefs, add, create, control: create() };
}

test("resident CSS is inserted once before the user's theme without touching existing sheets", () => {
  const { nodes, writes, prefs, control } = fixture();
  control.boot();
  control.boot();
  assert.equal(control.enabled(), true);
  assert.deepEqual(writes, ["ft-native-css-relief"]);
  assert.deepEqual(nodes.map(n => n.id), ["native", "ft-native-css-relief", "custom-style"]);
  assert.equal(prefs.size, 0);
  const css = nodes[1].textContent;
  assert.doesNotMatch(css, /!important|#chat|\.mes\s*\{/);
  assert.match(css, /\.popup\[open\]::backdrop/);
  assert.match(css, /@supports \(-webkit-touch-callout: none\)/);
  assert.match(css, /@media screen and \(max-width: 1000px\)/);
  assert.match(css, /--ft-ui-theme-blur-off, blur\(var\(--SmartThemeBlurStrength\)\)/);
  assert.match(css, /\.mes_button,[^{}]+\{\s*filter: none/);
  assert.match(css, /#bg1\s*\{\s*background-attachment: scroll/);
  assert.match(css, /transition-property: var\(--ft-ui-theme-motion-off, opacity, color, background-color, border-color, transform\)/);
  assert.match(css, /#completion_prompt_manager_list li\s*\{\s*contain: layout style/);
  control.destroy();
  control.boot();
  assert.equal(control.setEnabled(true), false);
  assert.deepEqual(nodes.map(n => n.textContent), ["original", "original"]);
});

test("late theme and saved opt-out, either toggle order, reload and teardown", () => {
  const { control, nodes, prefs, add, create } = fixture(undefined, false);
  control.boot();
  add("custom-style");
  prefs.set("nativeCssRelief", false);
  control.boot();
  assert.equal(nodes.length, 2);
  prefs.set("reduceUiThemeEffects", true);
  control.setEnabled(true);
  assert.equal(nodes[1].id, "ft-native-css-relief");
  control.setEnabled(false);
  control.boot();
  assert.equal(prefs.get("reduceUiThemeEffects"), true);
  assert.equal(prefs.get("nativeCssRelief"), false);
  control.destroy();
  const next = create();
  next.boot();
  assert.equal(next.enabled(), false);
  assert.equal(nodes.length, 2);
  next.setEnabled(true);
  next.destroy();
  assert.equal(nodes.length, 2);
  assert.equal(prefs.get("nativeCssRelief"), true);
});
