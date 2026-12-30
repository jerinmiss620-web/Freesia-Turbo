import test from "node:test";
import assert from "node:assert/strict";
import { createThemeEffects } from "../modules/theme-effects.js";
import { createNativeCssRelief } from "../modules/native-css-relief.js";

function fixture(saved, custom = true) {
  const nodes = [], writes = [];
  const head = {
    children: nodes,
    appendChild(node) { this.insertBefore(node, null); },
    insertBefore(node, anchor) {
      node.remove();
      nodes.splice(anchor ? nodes.indexOf(anchor) : nodes.length, 0, node);
      node.parentNode = head;
      writes.push(node.id);
    },
  };
  const doc = {
    head, baseURI: "https://st.example/app/", getElementById: id => nodes.find(n => n.id === id),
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
  return { doc, nodes, writes, prefs, add, create, control: create() };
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
  assert.doesNotMatch(css, /#chat|\.mes\s*\{/);
  assert.doesNotMatch(css.replace(/@layer ft-native-backgrounds \{[\s\S]*?\n\}/, ""), /!important/);
  assert.match(css, /\.popup\[open\]::backdrop/);
  assert.doesNotMatch(css, /blur\(/);
  assert.match(css, /@media screen and \(max-width: 1000px\)/);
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

const double = "blur(calc(var(--SmartThemeBlurStrength) * 2))";
const single = "blur(var(--SmartThemeBlurStrength))";
function rule(selectorText, value, property = "backdrop-filter") {
  return { selectorText, style: {
    writes: 0, value,
    getPropertyValue(p) { return p === property ? this.value : ""; },
    getPropertyPriority(p) { return p === property ? "important" : ""; },
    setProperty(p, next, priority) {
      assert.equal(p, property);
      assert.equal(priority, "important");
      this.value = next;
      this.writes++;
    },
  }};
}
function link(f, href, rules) {
  return Object.assign(f.add(href), {
    tagName: "LINK", href, relList: { contains: s => s === "stylesheet" }, isConnected: true,
    sheet: {cssRules: rules}, addEventListener() {}, removeEventListener() {},
  });
}

test("reduce only confirmed native 2x rules, including nested mobile and prefixed WebKit rules", () => {
  const f = fixture();
  const popup = rule("#character_popup", double);
  const mobile = rule("#right-nav-panel, #movingDivs > div", double);
  const webkit = rule("#world_popup, .drawer-content", "blur(calc(2 * var(--SmartThemeBlurStrength)))", "-webkit-backdrop-filter");
  const untouched = ["", "none", single, "blur(0px)", "blur(12px)", double + " saturate(2)", "var(--custom)"]
    .map(value => rule("#character_popup", value));
  untouched.push(rule("#character_popup, .foreign", double), rule(".foreign", double));
  link(f, "style.css?v=10", [popup, ...untouched]);
  link(f, "css/mobile-styles.css", [{cssRules:[mobile,{cssRules:[webkit]}]}]);
  for (const href of ["css/user.css", "extensions/style.css", "https://foreign.example/app/style.css"]) {
    const foreign = rule("#character_popup", double);
    untouched.push(foreign);
    link(f, href, [foreign]);
  }
  f.control.boot();
  f.control.boot();
  for (const r of [popup, mobile, webkit]) {
    assert.equal(r.style.value, single);
    assert.equal(r.style.writes, 1);
  }
  for (const r of untouched) assert.equal(r.style.writes, 0);
  mobile.style.value = "none";
  f.control.destroy();
  assert.equal(popup.style.value, double);
  assert.equal(mobile.style.value, "none");
  assert.equal(webkit.style.value, "blur(calc(2 * var(--SmartThemeBlurStrength)))");
});

test("the two reducers restore the correct native value in either toggle order", () => {
  const f = fixture(undefined, false);
  const popup = rule("#character_popup", double);
  link(f, "style.css", [popup]);
  const theme = createThemeEffects({ win:{document:f.doc}, nativeCssRelief:f.control });
  f.control.boot();
  theme.setEnabled(true);
  assert.equal(popup.style.value, "none");
  f.control.setEnabled(false);
  assert.equal(popup.style.value, "none");
  theme.setEnabled(false);
  assert.equal(popup.style.value, double);
  theme.setEnabled(true);
  f.control.setEnabled(true);
  assert.equal(popup.style.value, "none");
  theme.setEnabled(false);
  assert.equal(popup.style.value, single);
  f.control.destroy();
  theme.destroy();
  assert.equal(popup.style.value, double);
});

test("unreadable sheets are skipped and a late native link is handled once", () => {
  const f = fixture();
  const popup = rule("#character_popup", double);
  const pending = link(f, "style.css", []);
  const inaccessible = link(f, "css/mobile-styles.css", []);
  Object.defineProperty(inaccessible.sheet, "cssRules", {get() { throw Error("blocked"); }});
  const events = new EventTarget();
  pending.sheet = null;
  pending.addEventListener = events.addEventListener.bind(events);
  pending.removeEventListener = events.removeEventListener.bind(events);
  f.control.boot();
  pending.sheet = {cssRules:[popup]};
  events.dispatchEvent(new Event("load"));
  assert.equal(popup.style.value, single);
  f.control.destroy();
  events.dispatchEvent(new Event("load"));
  assert.equal(popup.style.value, double);
});

test("only the inner background library forces blur and shadows off, even on glass themes", () => {
  const { nodes, control } = fixture();
  control.boot();
  const css = nodes[1].textContent.match(/@layer ft-native-backgrounds \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(css);
  assert.match(css, /#bg_tabs\.ui-widget-content\s*\{\s*background-color: transparent !important/);
  assert.match(css, /#bg_tabs \.bg_tab_panel\s*\{\s*border: 0 !important/);
  const rule = css.split("}").find(s => s.includes("backdrop-filter:"));
  for (const name of ["#bg_tabs", ".bg_tab_panel", "#bg_menu_content", "#bg_custom_content", "#bg_folder_grid",
    ".bg_example", ".bg_folder_tile", ".jg-menu", ".bg_folder_tile_menu", ".mobile-only-menu-toggle"]) {
    assert.ok(rule.includes(name), name);
  }
  for (const prop of ["backdrop-filter", "-webkit-backdrop-filter", "box-shadow", "text-shadow"]) {
    assert.ok(rule.includes(prop + ": none !important"), prop);
  }
  assert.doesNotMatch(css, /\.drawer-content|outline:|background-image:|pointer-events:|display:/);
  control.setEnabled(false);
  assert.deepEqual(nodes.map(node => node.id), ["native", "custom-style"]);
});
