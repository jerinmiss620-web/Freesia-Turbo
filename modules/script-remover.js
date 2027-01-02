// Freesia Turbo · modules/script-remover.js
// 离线脚本管理 / 卸载钉子户脚本（零依赖酒馆助手 JS-Slash-Runner API）
//   - 直接通过 SillyTavern 原生 getContext() 读写三类脚本存储：
//       1) global:    extensionSettings.tavern_helper.script.scripts (fallback: .scripts) -> saveSettingsDebounced()
//       2) character: characters[characterId].data.extensions.tavern_helper.scripts (fallback: char.extensions...) -> writeExtensionField()
//       3) preset:    chatCompletionSettings.extensions.tavern_helper.scripts -> saveSettingsDebounced()（提示用户覆盖保存预设文件）
//   - 递归遍历文件夹结构，按 ID 精确操作，绝不影响其他脚本与文件夹
//   - 严格只扫描并允许手动清理白名单内的已知硬锁残留键/遮罩，不碰任何正常酒馆配置

export const KNOWN_LOCK_STORAGE_KEYS = Object.freeze([
  "__TV_RT_LK",
  "__ACE_FORCE_TEST",
  "__ACE_FORCE_TEST_IMM",
  "__PPX_FORCE_TEST",
]);

export const KNOWN_LOCK_OVERLAY_IDS = Object.freeze(["__TV_RT_OV"]);

const SCOPE_LABELS = Object.freeze({
  global: "全局 (settings.json)",
  character: "当前角色卡",
  preset: "当前预设",
});

function getSTContext(win) {
  try {
    return win?.SillyTavern?.getContext?.() || null;
  } catch (_) {
    return null;
  }
}

export function isHelperOnline(win) {
  try {
    return (
      typeof win?.TavernHelper?.getScriptTrees === "function" ||
      typeof win?.getScriptTrees === "function"
    );
  } catch (_) {
    return false;
  }
}

function isFolderNode(node) {
  return Boolean(node && typeof node === "object" && node.type === "folder");
}

function isScriptNode(node) {
  if (!node || typeof node !== "object" || isFolderNode(node)) return false;
  return node.type === "script" || "content" in node || typeof node.id === "string";
}

function resolveScopeContainer(ctx, scope) {
  if (!ctx) return null;
  if (scope === "global") {
    const th = ctx.extensionSettings?.tavern_helper;
    if (!th || typeof th !== "object") return null;
    if (Array.isArray(th.script?.scripts)) {
      return {
        scope: "global",
        label: SCOPE_LABELS.global,
        path: "extensionSettings.tavern_helper.script.scripts",
        list: th.script.scripts,
        owner: th,
      };
    }
    if (Array.isArray(th.scripts)) {
      return {
        scope: "global",
        label: SCOPE_LABELS.global,
        path: "extensionSettings.tavern_helper.scripts",
        list: th.scripts,
        owner: th,
      };
    }
    return null;
  }
  if (scope === "preset") {
    const th = ctx.chatCompletionSettings?.extensions?.tavern_helper;
    if (!th || typeof th !== "object" || !Array.isArray(th.scripts)) return null;
    return {
      scope: "preset",
      label: SCOPE_LABELS.preset,
      path: "chatCompletionSettings.extensions.tavern_helper.scripts",
      list: th.scripts,
      owner: th,
    };
  }
  if (scope === "character") {
    const chid = ctx.characterId;
    const charObj = chid !== undefined && chid !== null ? ctx.characters?.[chid] : null;
    if (!charObj || typeof charObj !== "object") return null;
    const dataTh = charObj.data?.extensions?.tavern_helper;
    if (dataTh && typeof dataTh === "object" && Array.isArray(dataTh.scripts)) {
      return {
        scope: "character",
        label: SCOPE_LABELS.character,
        path: "characters[id].data.extensions.tavern_helper.scripts",
        list: dataTh.scripts,
        owner: dataTh,
        characterId: chid,
        charObj,
        charField: "data",
      };
    }
    const rootTh = charObj.extensions?.tavern_helper;
    if (rootTh && typeof rootTh === "object" && Array.isArray(rootTh.scripts)) {
      return {
        scope: "character",
        label: SCOPE_LABELS.character,
        path: "characters[id].extensions.tavern_helper.scripts",
        list: rootTh.scripts,
        owner: rootTh,
        characterId: chid,
        charObj,
        charField: "root",
      };
    }
    return null;
  }
  return null;
}

export function flattenScriptTree(nodes, scope = "global", folder = "") {
  const out = [];
  if (!Array.isArray(nodes)) return out;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (!node || typeof node !== "object") continue;
    if (isFolderNode(node)) {
      const fName = String(node.name || "未命名文件夹");
      const nextFolder = folder ? `${folder}/${fName}` : fName;
      out.push(...flattenScriptTree(node.scripts, scope, nextFolder));
    } else if (isScriptNode(node)) {
      const content = typeof node.content === "string" ? node.content : "";
      const info = typeof node.info === "string" ? node.info : "";
      const hasHardLockHint =
        /ACE84|ACE\s*内核|请勿关闭或删除|__TV_RT_LK|__TV_RT_OV|Kernel\s+Protection/i.test(
          `${node.name || ""}\n${info}\n${content.slice(0, 2000)}`
        );
      out.push({
        scope,
        folder,
        id: typeof node.id === "string" ? node.id : "",
        name: String(node.name || "未命名脚本"),
        enabled: node.enabled !== false,
        info,
        contentLen: content.length,
        hasHardLockHint,
      });
    }
  }
  return out;
}

export function countScriptsRecursive(nodes) {
  if (!Array.isArray(nodes)) return 0;
  let total = 0;
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    if (isFolderNode(node)) total += countScriptsRecursive(node.scripts);
    else if (isScriptNode(node)) total += 1;
  }
  return total;
}

export function findScriptNodeById(nodes, targetId) {
  if (!Array.isArray(nodes) || !targetId) return null;
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    if (isFolderNode(node)) {
      const hit = findScriptNodeById(node.scripts, targetId);
      if (hit) return hit;
    } else if (isScriptNode(node) && node.id === targetId) {
      return node;
    }
  }
  return null;
}

export function removeScriptsFromTree(nodes, ids) {
  const idSet = ids instanceof Set ? ids : new Set(Array.isArray(ids) ? ids : [ids]);
  const removed = [];
  const beforeCount = countScriptsRecursive(nodes);

  const walk = (arr) => {
    if (!Array.isArray(arr)) return arr;
    const out = [];
    for (const node of arr) {
      if (!node || typeof node !== "object") {
        out.push(node);
        continue;
      }
      if (isFolderNode(node)) {
        const nextScripts = Array.isArray(node.scripts) ? walk(node.scripts) : node.scripts;
        out.push({ ...node, scripts: nextScripts });
      } else if (isScriptNode(node) && typeof node.id === "string" && idSet.has(node.id)) {
        removed.push(node);
      } else {
        out.push(node);
      }
    }
    return out;
  };

  const next = walk(nodes);
  const afterCount = countScriptsRecursive(next);
  if (beforeCount - afterCount !== removed.length) {
    throw new Error(`安全校验中止：删除前后脚本数量不一致（${beforeCount} -> ${afterCount}，待删 ${removed.length}）`);
  }
  return { next, removed, beforeCount, afterCount };
}

export function setScriptEnabledInTree(nodes, targetId, enabled) {
  let updated = null;
  const walk = (arr) => {
    if (!Array.isArray(arr)) return arr;
    return arr.map((node) => {
      if (!node || typeof node !== "object") return node;
      if (isFolderNode(node) && Array.isArray(node.scripts)) {
        return { ...node, scripts: walk(node.scripts) };
      }
      if (isScriptNode(node) && node.id === targetId) {
        updated = { ...node, enabled: Boolean(enabled) };
        return updated;
      }
      return node;
    });
  };
  const next = walk(nodes);
  return { next, updated };
}

export function buildScriptBackupJson(node) {
  if (!node || typeof node !== "object") {
    throw new Error("未找到可备份的脚本对象");
  }
  return JSON.stringify(node, null, 2);
}

export function scanLockRemnants(win) {
  const storageKeys = [];
  const overlayIds = [];
  try {
    const ls = win?.localStorage;
    if (ls && typeof ls.getItem === "function") {
      for (const key of KNOWN_LOCK_STORAGE_KEYS) {
        if (ls.getItem(key) !== null) storageKeys.push(key);
      }
    }
  } catch (_) {}
  try {
    const doc = win?.document;
    if (doc && typeof doc.getElementById === "function") {
      for (const id of KNOWN_LOCK_OVERLAY_IDS) {
        if (doc.getElementById(id)) overlayIds.push(id);
      }
    }
  } catch (_) {}
  return { storageKeys, overlayIds, hasAny: storageKeys.length > 0 || overlayIds.length > 0 };
}

export function cleanLockRemnants(win, { keys = KNOWN_LOCK_STORAGE_KEYS, removeOverlays = true } = {}) {
  const removedKeys = [];
  const removedOverlays = [];
  try {
    const ls = win?.localStorage;
    if (ls && typeof ls.removeItem === "function") {
      for (const key of keys) {
        if (!KNOWN_LOCK_STORAGE_KEYS.includes(key)) continue;
        if (ls.getItem?.(key) !== null) {
          ls.removeItem(key);
          removedKeys.push(key);
        }
      }
    }
  } catch (_) {}
  if (removeOverlays) {
    try {
      const doc = win?.document;
      if (doc && typeof doc.getElementById === "function") {
        for (const id of KNOWN_LOCK_OVERLAY_IDS) {
          const el = doc.getElementById(id);
          if (el) {
            el.remove?.();
            removedOverlays.push(id);
          }
        }
      }
    } catch (_) {}
  }
  return { ok: true, removedKeys, removedOverlays };
}

export function createScriptRemover({ win, getContext = null } = {}) {
  const resolveCtx = () => (typeof getContext === "function" ? getContext() : getSTContext(win));

  function readAll() {
    const ctx = resolveCtx();
    const helperOnline = isHelperOnline(win);
    const remnants = scanLockRemnants(win);
    if (!ctx) {
      return {
        ok: false,
        reason: "no_context",
        helperOnline,
        scripts: [],
        counts: { global: 0, character: 0, preset: 0 },
        paths: { global: "", character: "", preset: "" },
        canWrite: { global: false, character: false, preset: false },
        remnants,
      };
    }

    const g = resolveScopeContainer(ctx, "global");
    const c = resolveScopeContainer(ctx, "character");
    const p = resolveScopeContainer(ctx, "preset");

    const globalScripts = g ? flattenScriptTree(g.list, "global") : [];
    const charScripts = c ? flattenScriptTree(c.list, "character") : [];
    const presetScripts = p ? flattenScriptTree(p.list, "preset") : [];

    return {
      ok: true,
      helperOnline,
      scripts: [...globalScripts, ...charScripts, ...presetScripts],
      counts: {
        global: globalScripts.length,
        character: charScripts.length,
        preset: presetScripts.length,
      },
      paths: {
        global: g?.path || "",
        character: c?.path || "",
        preset: p?.path || "",
      },
      canWrite: {
        global: Boolean(g && (typeof ctx.saveSettingsDebounced === "function" || typeof win?.saveSettingsDebounced === "function")),
        character: Boolean(c && typeof ctx.writeExtensionField === "function"),
        preset: Boolean(p && (typeof ctx.saveSettingsDebounced === "function" || typeof win?.saveSettingsDebounced === "function")),
      },
      remnants,
    };
  }

  function exportScriptJson({ scope, id }) {
    const ctx = resolveCtx();
    const container = resolveScopeContainer(ctx, scope);
    if (!container) throw new Error(`未找到 ${SCOPE_LABELS[scope] || scope} 脚本列表`);
    const node = findScriptNodeById(container.list, id);
    if (!node) throw new Error(`未在 ${container.label} 中找到 ID 为 ${id} 的脚本`);
    return {
      node,
      filename: `tavern-helper-backup-${scope}-${String(node.name || "script").replace(/[\\/:*?"<>|\r\n]+/g, "_").slice(0, 40)}-${id.slice(0, 8)}.json`,
      json: buildScriptBackupJson(node),
    };
  }

  async function persistContainer(ctx, container) {
    if (container.scope === "character") {
      if (typeof ctx.writeExtensionField !== "function") {
        throw new Error("未检测到酒馆 writeExtensionField 接口，无法写回角色卡");
      }
      await ctx.writeExtensionField(container.characterId, "tavern_helper", container.owner);
      return { savedMode: "writeExtensionField", needsManualPresetSave: false };
    }
    const saveFn = typeof ctx.saveSettingsDebounced === "function"
      ? ctx.saveSettingsDebounced.bind(ctx)
      : typeof win?.saveSettingsDebounced === "function"
        ? win.saveSettingsDebounced.bind(win)
        : null;
    if (!saveFn) {
      throw new Error("未检测到酒馆 saveSettingsDebounced 接口，请手动触发一次保存");
    }
    saveFn();
    return {
      savedMode: "saveSettingsDebounced",
      needsManualPresetSave: container.scope === "preset",
    };
  }

  async function removeById({ scope, id }) {
    if (!id || typeof id !== "string") {
      return { ok: false, reason: "invalid_id", message: "缺少脚本 ID，已取消删除以防误删" };
    }
    const ctx = resolveCtx();
    const container = resolveScopeContainer(ctx, scope);
    if (!container) {
      return { ok: false, reason: "scope_missing", message: `未找到 ${SCOPE_LABELS[scope] || scope} 脚本存储` };
    }
    const targetNode = findScriptNodeById(container.list, id);
    if (!targetNode) {
      return { ok: false, reason: "not_found", message: `在 ${container.label} 中未找到该脚本（ID: ${id}）` };
    }

    const backupJson = buildScriptBackupJson(targetNode);
    const { next, removed } = removeScriptsFromTree(container.list, [id]);
    if (!removed.length) {
      return { ok: false, reason: "not_removed", message: "未匹配到要删除的脚本" };
    }

    // 原地替换数组内容，保持 SillyTavern 内外对象引用一致
    container.list.splice(0, container.list.length, ...next);

    let saveInfo;
    try {
      saveInfo = await persistContainer(ctx, container);
    } catch (err) {
      return {
        ok: false,
        reason: "save_failed",
        backupJson,
        removedName: String(targetNode.name || ""),
        message: `内存已移除「${targetNode.name || id}」，但写入失败：${String(err?.message || err)}`,
      };
    }

    // 立即回读核验是否仍存在（捕获活跃内存劫持/自复活）
    const verifyContainer = resolveScopeContainer(resolveCtx(), scope);
    const stillThere = verifyContainer ? findScriptNodeById(verifyContainer.list, id) : null;
    if (stillThere) {
      return {
        ok: false,
        reason: "still_present",
        backupJson,
        removedName: String(targetNode.name || ""),
        message: `检测到「${targetNode.name || id}」删除后立刻重新出现，可能存在活跃脚本自复活；请先关闭酒馆助手并刷新页面后再试！`,
      };
    }

    const tailTip = saveInfo.needsManualPresetSave
      ? "（若要同步更新硬盘上的预设 JSON 文件，请手动点一次「保存预设」）"
      : "（请等待约 2 秒后再刷新页面或重新开启酒馆助手）";
    return {
      ok: true,
      scope,
      id,
      removedName: String(targetNode.name || ""),
      backupJson,
      helperOnline: isHelperOnline(win),
      ...saveInfo,
      message: `已从「${container.label}」精确移除「${targetNode.name || id}」并触发保存${tailTip}`,
    };
  }

  async function toggleById({ scope, id, enabled }) {
    if (!id || typeof id !== "string") {
      return { ok: false, reason: "invalid_id", message: "缺少脚本 ID" };
    }
    const ctx = resolveCtx();
    const container = resolveScopeContainer(ctx, scope);
    if (!container) {
      return { ok: false, reason: "scope_missing", message: `未找到 ${SCOPE_LABELS[scope] || scope} 脚本存储` };
    }
    const { next, updated } = setScriptEnabledInTree(container.list, id, enabled);
    if (!updated) {
      return { ok: false, reason: "not_found", message: `未找到脚本（ID: ${id}）` };
    }
    container.list.splice(0, container.list.length, ...next);
    const saveInfo = await persistContainer(ctx, container);
    const verified = findScriptNodeById(resolveScopeContainer(resolveCtx(), scope)?.list, id);
    if (!verified || verified.enabled !== Boolean(enabled)) {
      return {
        ok: false,
        reason: "verify_failed",
        message: `切换「${updated.name || id}」状态后回读不一致，可能被活跃脚本拦截，请先关闭酒馆助手再操作。`,
      };
    }
    return {
      ok: true,
      scope,
      id,
      name: String(updated.name || ""),
      enabled: Boolean(enabled),
      ...saveInfo,
      message: `已${enabled ? "启用" : "停用"}「${updated.name || id}」${saveInfo.needsManualPresetSave ? "（请手动覆盖保存预设文件）" : "（已触发保存）"}`,
    };
  }

  return {
    readAll,
    exportScriptJson,
    removeById,
    toggleById,
    cleanRemnants: (opts) => cleanLockRemnants(win, opts),
  };
}
