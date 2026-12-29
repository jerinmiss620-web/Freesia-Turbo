// Static cascade only. ST appends #custom-style to <head> and updates its text in place.
// The optional theme reducer can suppress 1x blur and motion without changing this setting.
const KEY = "nativeCssRelief";
const BLUR = `
    backdrop-filter: var(--ft-ui-theme-blur-off, blur(var(--SmartThemeBlurStrength)));
    -webkit-backdrop-filter: var(--ft-ui-theme-blur-off, blur(var(--SmartThemeBlurStrength)));
`;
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

/* 2. Use the live theme strength once instead of doubling it. */
#character_popup { ${BLUR} }

@media screen and (max-width: 1000px) {
    #character_popup,
    #send_form,
    #right-nav-panel,
    #left-nav-panel,
    #floatingPrompt,
    #cfgConfig,
    #logprobsViewer,
    #movingDivs > div { ${BLUR} }
}

@supports (-webkit-touch-callout: none) {
    #character_popup,
    #world_popup,
    #left-nav-panel,
    #right-nav-panel,
    .drawer-content { ${BLUR} }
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
`;

export function createNativeCssRelief({ win = window, settingsStore, onChange = () => {} } = {}) {
  const doc = win.document;
  let style = null, enabled = false, touched = false, destroyed = false;

  function sync() {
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
    description: "默认开启，常驻生效。去掉部分遮罩毛玻璃和按钮投影，把双倍模糊降回主题设定的强度，减少滚动和列表重绘。保留主题动画，可单独关闭。",
    destroy() {
      destroyed = true;
      enabled = false;
      sync();
    },
  };
}
