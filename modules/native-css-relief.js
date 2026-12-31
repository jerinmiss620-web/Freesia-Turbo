/*! Freesia Turbo · Copyright (c) 2026 小松鼠 & Gemini · All Rights Reserved · FT-3841B7C01361F5 */
const KEY = "nativeCssRelief";

// Only change verified native declarations in place. A new selector would introduce
// blur on hosts without the rule or override a later, less specific opt-out.
const BLUR_TARGETS = new Set([
  "#floatingPrompt", "#cfgConfig", "#logprobsViewer",
  "#left-nav-panel", "#right-nav-panel", "#movingDivs>div",
  "#character_popup", "#world_popup", ".drawer-content", "#send_form",
]);
const DOUBLE_BLUR = /^blur\(\s*calc\(\s*(?:var\(\s*--SmartThemeBlurStrength\s*\)\s*\*\s*2|2\s*\*\s*var\(\s*--SmartThemeBlurStrength\s*\))\s*\)\s*\)$/;
const SINGLE_BLUR = "blur(var(--SmartThemeBlurStrength))";

function isNativeSheet(link, doc) {
  if (link.tagName !== "LINK" || !link.relList?.contains("stylesheet")) return false;
  try {
    const url = new URL(link.href, doc.baseURI);
    return ["style.css", "css/mobile-styles.css"].some(path => {
      const expected = new URL(path, doc.baseURI);
      return url.origin === expected.origin && url.pathname === expected.pathname;
    });
  } catch { return false; }
}

function collectBlurRules(rules, targets) {
  for (const rule of rules) {
    const selector = rule.selectorText;
    if (!selector) {
      if (rule.cssRules) collectBlurRules(rule.cssRules, targets);
      continue;
    }
    if (!BLUR_TARGETS.has(selector)) {
      if (!selector.includes(",") && !selector.includes(">")) continue;
      if (!selector.split(",").every(s => BLUR_TARGETS.has(s.trim().replace(/\s*>\s*/g, ">")))) continue;
    }
    const style = rule.style;
    for (const prop of ["backdrop-filter", "-webkit-backdrop-filter"]) {
      const original = style.getPropertyValue(prop);
      if (DOUBLE_BLUR.test(original)) {
        targets.push({style, prop, original, applied: original, priority: style.getPropertyPriority(prop)});
      }
    }
  }
}

// One owner for the overlapping 2x declarations. The theme reducer requests
// "none" first, so it never snapshots 1x as the original value on shutdown.
function createNativeBlur(doc) {
  const sheets = new Map();
  let mode = null;

  function apply(targets, value) {
    for (const entry of targets) {
      const {style, prop, priority, original, applied} = entry;
      try {
        // A third party may have edited the declaration since our last write.
        if (style.getPropertyValue(prop) !== applied || style.getPropertyPriority(prop) !== priority) continue;
        if (applied !== (value ?? original)) {
          style.setProperty(prop, value ?? original, priority);
          entry.applied = style.getPropertyValue(prop);
        }
      } catch { /* Detached or read-only sheet. */ }
    }
  }

  function load(link) {
    const record = sheets.get(link);
    if (!record || !mode || !isNativeSheet(link, doc)) return;
    try {
      const sheet = link.sheet;
      if (!sheet || sheet === record.sheet) return;
      const targets = [];
      collectBlurRules(sheet.cssRules, targets);
      record.sheet = sheet;
      record.targets = targets;
      apply(targets, mode);
    } catch { /* Inaccessible CSSOM: leave the original cascade alone. */ }
  }

  return function syncBlur(value) {
    mode = value;
    for (const [link, record] of sheets) {
      if (!mode || link.parentNode !== doc.head || !isNativeSheet(link, doc)) {
        if (record.load) link.removeEventListener("load", record.load);
        apply(record.targets, null);
        sheets.delete(link);
      } else {
        apply(record.targets, mode);
      }
    }
    if (!mode) return;
    for (const link of doc.head?.children || []) {
      if (!isNativeSheet(link, doc)) continue;
      if (!sheets.has(link)) {
        const record = { sheet: null, targets: [], load: link.sheet ? null : () => load(link) };
        sheets.set(link, record);
        if (record.load) link.addEventListener("load", record.load, { once: true });
      }
      load(link);
    }
  };
}

const CSS = `
/* 1. Remove extra overlay and menu blur. */
.bg_example .jg-menu,
.bg_folder_tile .bg_folder_tile_menu,
.info-block,
.list-group,
body .ui-widget-content,
.select2-dropdown,
.autoComplete,
.autoComplete-details,
.streaming-display,
#preloader,
#shadow_popup,
#shadow_character_popup,
#character_popup_ok,
#shadow_select_chat_popup,
#bulk_tag_shadow_popup,
.popup[open]::backdrop {
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
}

@media screen and (max-width: 1000px) {
    .bg_example .mobile-only-menu-toggle,
    .bg_folder_tile .mobile-only-menu-toggle {
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
    }
}

/* Only the inner background library overrides theme effects. Layered important
   declarations take precedence over unlayered theme overrides, including hover. */
@layer ft-native-backgrounds {
    #bg_tabs.ui-widget-content {
        background-color: transparent !important;
    }

    #bg_tabs .bg_tab_panel {
        border: 0 !important;
    }

    #bg_tabs,
    #bg_tabs :is(.bg_tabs_list, .bg_tab_button, .bg_tab_panel, .bg_list),
    #bg_menu_content,
    #bg_custom_content,
    #bg_folder_grid,
    :is(#backgrounds-button, #Backgrounds, #bg_tabs, #bg_menu_content, #bg_custom_content, #bg_folder_grid)
        :is(.bg_example, .bg_example_img, .thumbnail-clipper, .BGSampleTitle,
            .bg_folder_tile, .bg_folder_tile_cover, .bg_folder_tile_overlay,
            .jg-menu, .bg_folder_tile_menu, .mobile-only-menu-toggle, .jg-button),
    #bg_tabs .bg_example::before,
    #bg_tabs .bg_example::after {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        box-shadow: none !important;
        text-shadow: none !important;
    }

    #bg_tabs .bg_example.locked-background::after,
    #bg_tabs .bg_example.selected-background::before,
    #bg_tabs .bg_example.folder-group-selected::before {
        filter: none !important;
    }
}

/* 3. Keep ordinary selector specificity so hover and disabled states still win. */
.drag-grabber,
.dragClose,
.draggable,
.ch_fav_icon,
.group_select .group_fav_icon,
.mes_button,
.extraMesButtons > div,
.mes_edit_buttons,
.mes_img_swipe_counter,
body:not(.waifuMode) .zoomed_avatar,
body.waifuMode .zoomed_avatar,
body.waifuMode .expression-holder,
.bg_example.locked-background::after,
.bg_example.selected-background::before,
#Backgrounds.bg-selection-mode #bg_menu_content .bg_example.folder-group-selected::before,
#completion_prompt_manager #completion_prompt_manager_list li.completion_prompt_manager_prompt span span span,
#completion_prompt_manager .completion_prompt_manager_header_advanced span {
    filter: none;
}

/* 4. Avoid fixed background attachment while scrolling. */
body,
#bg1 {
    background-attachment: scroll;
}

/* 5. Leave timing and easing alone. */
.drag-grabber,
body .panelControlBar,
#character_popup .editor_maximize,
.right_menu_button,
.floating_panel_close,
.floating_panel_maximize,
.dragClose,
input[type="range"],
.note-link-span,
.mes_buttons,
.extraMesButtons,
.mes .mes_img_container,
.mes .mes_video_container,
#extensions_settings .inline-drawer-toggle.inline-drawer-header,
#extensions_settings2 .inline-drawer-toggle.inline-drawer-header,
#user-settings-block h4,
.standoutHeader,
.drawer-icon.openIcon,
.drawer-icon.closedIcon,
#groupMemberListPopoutClose {
    transition-property: var(--ft-ui-theme-motion-off, opacity, color, background-color, border-color, transform);
}

/* 6. No paint clipping or containment on chat messages. */
#bg_menu_content .bg_example,
#bg_menu_content .bg_folder_tile,
#rm_print_characters_block .character_select,
#rm_print_characters_block .group_select,
#world_popup_entries_list .world_entry,
#completion_prompt_manager_list li {
    contain: layout style;
}

/* Prevent large slash-command autocomplete lists (e.g. 1800 floors in /chat-jump)
   from forcing full-document layout while typing or deleting digits. */
.autoComplete,
.autoComplete-details {
    contain: layout style;
}

.autoComplete > li,
.autoComplete_list > li {
    contain: layout style;
    content-visibility: auto;
    contain-intrinsic-size: auto 32px;
}
`;

export function createNativeCssRelief({ win = window, settingsStore, onChange = () => {} } = {}) {
  const doc = win.document;
  const syncBlur = createNativeBlur(doc);
  let themeReduced = false;
  let style = null, enabled = false, touched = false, destroyed = false;

  function updateBlur() {
    syncBlur(themeReduced ? "none" : enabled ? SINGLE_BLUR : null);
  }

  function sync() {
    updateBlur();
    if (!enabled) {
      style?.remove();
      style = null;
      return;
    }
    if (!doc.head) return;
    if (!style) {
      style = doc.createElement("style");
      style.id = "ft-native-css-relief";
      style.textContent = CSS;
    }
    const custom = doc.getElementById("custom-style");
    const anchor = custom?.parentNode === doc.head ? custom : null;
    if (style.parentNode !== doc.head || (anchor && style.nextSibling !== anchor)) {
      doc.head.insertBefore(style, anchor);
    }
  }

  function boot() {
    if (destroyed) return;
    // Re-read settings at APP_READY if the store was unavailable at startup.
    if (!touched) enabled = settingsStore?.get(KEY, true) !== false;
    sync();
  }

  function setEnabled(value) {
    if (destroyed) return false;
    touched = true;
    value = Boolean(value);
    if (enabled === value) return enabled;
    enabled = value;
    sync();
    settingsStore?.set(KEY, enabled);
    onChange();
    return enabled;
  }

  return {
    boot, setEnabled, enabled: () => enabled,
    setThemeReduced(value) {
      if (destroyed) return;
      themeReduced = value;
      updateBlur();
    },
    description: "默认开启，常驻生效。背景库内层、缩略图和菜单在任何主题下都去掉毛玻璃与阴影，保留外层抽屉的主题效果。其他指定面板仅将原生双倍模糊降回主题强度，不新增模糊。可单独关闭。",
    destroy() {
      destroyed = true;
      themeReduced = false;
      enabled = false;
      sync();
    },
  };
}
