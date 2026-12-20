// Freesia Turbo · modules/extension-updater.js
// 扩展面板专属版本检查与更新助手：
//   - 默认零启动请求：仅在用户主动点击「🔄 检查/更新」按钮时按需触发
//   - 通过 GitHub / jsDelivr manifest.json 对比远端最新版本 + 调用 SillyTavern 原生 /api/extensions/discover、/version、/update
//   - 自动识别「非 Git 仓库安装（如 ZIP 直接解压导致扩展管理无更新按钮）」、Git 无法连外网等原因并给出直接解决按钮

export const FREESIA_REPO_URL = "https://github.com/jerinmiss620-web/Freesia-Turbo";
export const FREESIA_ZIP_URL = "https://github.com/jerinmiss620-web/Freesia-Turbo/archive/refs/heads/main.zip";
export const FREESIA_RELEASE_API_URL = "https://api.github.com/repos/jerinmiss620-web/Freesia-Turbo/releases/latest";
export const FREESIA_CHANGELOG_URLS = Object.freeze([
  "https://raw.githubusercontent.com/jerinmiss620-web/Freesia-Turbo/main/CHANGELOG.md",
  "https://cdn.jsdelivr.net/gh/jerinmiss620-web/Freesia-Turbo@main/CHANGELOG.md",
]);
export const FREESIA_CHANGELOG_HTML_URL = `${FREESIA_REPO_URL}/blob/main/CHANGELOG.md`;
export const FREESIA_MANIFEST_URLS = Object.freeze([
  "https://raw.githubusercontent.com/jerinmiss620-web/Freesia-Turbo/main/manifest.json",
  "https://cdn.jsdelivr.net/gh/jerinmiss620-web/Freesia-Turbo@main/manifest.json",
]);

function getSTContext(win) {
  try {
    return win?.SillyTavern?.getContext?.() || null;
  } catch (_) {
    return null;
  }
}

export function compareSemver(a, b) {
  const pa = String(a || "").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function inferExtensionNameFromUrl(moduleUrl) {
  try {
    const pathname = decodeURIComponent(new URL(String(moduleUrl || ""), "http://localhost").pathname);
    const marker = "/scripts/extensions/";
    const idx = pathname.indexOf(marker);
    if (idx !== -1) {
      let rel = pathname.slice(idx + marker.length);
      rel = rel.replace(/\/modules\/[^/]+$/, "").replace(/\/index\.js$/, "").replace(/\/+$/, "");
      if (rel) return rel;
    }
  } catch (_) {}
  return "third-party/Freesia-Turbo";
}

export function toApiExtensionName(extensionName) {
  const raw = String(extensionName || "").trim().replace(/^\/+|\/+$/g, "");
  if (!raw) return "Freesia-Turbo";
  const withoutPrefix = raw.replace(/^third-party\//i, "");
  const parts = withoutPrefix.split("/").filter(Boolean);
  return parts[parts.length - 1] || "Freesia-Turbo";
}

export function matchInstalledExtension(discoveredList, moduleUrl) {
  const inferred = inferExtensionNameFromUrl(moduleUrl);
  const baseFolder = toApiExtensionName(inferred);
  const rows = Array.isArray(discoveredList) ? discoveredList : [];

  for (const item of rows) {
    const name = typeof item === "string" ? item : item?.name;
    const type = typeof item === "object" && item?.type ? String(item.type) : "";
    if (name === inferred) {
      return {
        extensionName: name,
        apiExtensionName: toApiExtensionName(name),
        type,
        global: type === "global",
        foundInDiscover: true,
      };
    }
  }

  for (const item of rows) {
    const name = typeof item === "string" ? item : item?.name;
    const type = typeof item === "object" && item?.type ? String(item.type) : "";
    if (typeof name === "string" && name.split("/").pop()?.toLowerCase() === baseFolder.toLowerCase()) {
      return {
        extensionName: name,
        apiExtensionName: toApiExtensionName(name),
        type,
        global: type === "global",
        foundInDiscover: true,
      };
    }
  }

  return {
    extensionName: inferred,
    apiExtensionName: baseFolder,
    type: "",
    global: false,
    foundInDiscover: false,
  };
}

async function fetchWithTimeout(fetchFn, url, options = {}, timeoutMs = 8000) {
  if (typeof AbortController !== "function") {
    return fetchFn(url, options);
  }
  const ac = new AbortController();
  const timer = setTimeout(() => {
    try { ac.abort(); } catch (_) {}
  }, timeoutMs);
  try {
    return await fetchFn(url, { ...options, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function extractChangelogSection(markdown, targetVersion = "") {
  const text = String(markdown || "").replace(/\r\n/g, "\n");
  if (!text.trim()) return null;
  const headingRe = /^##\s+v?(\d+(?:\.\d+)+)\b([^\n]*)$/gm;
  const sections = [];
  let match;
  while ((match = headingRe.exec(text)) !== null) {
    sections.push({
      version: match[1].trim(),
      title: `v${match[1].trim()}${match[2] || ""}`.trim(),
      bodyStart: match.index + match[0].length,
      headingStart: match.index,
    });
  }
  if (sections.length === 0) return null;
  const normalizedTarget = String(targetVersion || "").trim().replace(/^v/i, "");
  let chosenIdx = -1;
  if (normalizedTarget) {
    chosenIdx = sections.findIndex((s) => compareSemver(s.version, normalizedTarget) === 0);
  } else {
    chosenIdx = 0;
  }
  if (chosenIdx === -1) return null;
  const current = sections[chosenIdx];
  const next = sections[chosenIdx + 1];
  const body = text.slice(current.bodyStart, next ? next.headingStart : text.length).trim();
  return {
    version: current.version,
    title: current.title,
    body,
    htmlUrl: FREESIA_CHANGELOG_HTML_URL,
  };
}

export function createExtensionUpdater({
  currentVersion = "0.0.0",
  moduleUrl = import.meta.url,
  win = typeof window !== "undefined" ? window : globalThis,
} = {}) {
  const WIN = win;
  let inFlight = null;

  function getFetch() {
    const fn = WIN?.fetch || globalThis.fetch;
    if (typeof fn !== "function") throw new Error("当前环境不支持 fetch");
    return fn.bind(WIN || globalThis);
  }

  function buildPostHeaders() {
    const ctx = getSTContext(WIN);
    try {
      const h = ctx?.getRequestHeaders?.();
      if (h && typeof h === "object") {
        return { "Content-Type": "application/json", ...h };
      }
    } catch (_) {}
    return { "Content-Type": "application/json" };
  }

  async function fetchRemoteManifest() {
    const fetchFn = getFetch();
    const errors = [];
    const ts = Date.now();
    const settled = await Promise.all(
      FREESIA_MANIFEST_URLS.map(async (baseUrl) => {
        const sep = baseUrl.includes("?") ? "&" : "?";
        const url = `${baseUrl}${sep}_ft=${ts}`;
        try {
          const resp = await fetchWithTimeout(fetchFn, url, { method: "GET", cache: "no-store" }, 8000);
          if (!resp || !resp.ok) {
            return { ok: false, error: `${baseUrl} -> HTTP ${resp ? resp.status : "unknown"}` };
          }
          const data = await resp.json();
          if (data && typeof data.version === "string" && data.version.trim()) {
            return { ok: true, version: data.version.trim(), source: baseUrl, manifest: data };
          }
          return { ok: false, error: `${baseUrl} -> 缺少 version 字段` };
        } catch (err) {
          return { ok: false, error: `${baseUrl} -> ${String(err?.message || err)}` };
        }
      })
    );

    let best = null;
    for (const r of settled) {
      if (r.ok) {
        if (!best || compareSemver(r.version, best.version) > 0) best = r;
      } else {
        errors.push(r.error);
      }
    }
    if (best) return best;
    return { ok: false, version: null, errors };
  }

  async function discoverLocalExtension() {
    try {
      const fetchFn = getFetch();
      const resp = await fetchWithTimeout(
        fetchFn,
        "/api/extensions/discover",
        { method: "GET", cache: "no-store", credentials: "same-origin" },
        5000
      );
      if (!resp || !resp.ok) {
        return matchInstalledExtension([], moduleUrl);
      }
      const list = await resp.json();
      return matchInstalledExtension(list, moduleUrl);
    } catch (_) {
      return matchInstalledExtension([], moduleUrl);
    }
  }

  async function checkLocalGitVersion(extInfo) {
    const fetchFn = getFetch();
    const apiName = extInfo?.apiExtensionName || toApiExtensionName(extInfo?.extensionName);
    try {
      const resp = await fetchWithTimeout(
        fetchFn,
        "/api/extensions/version",
        {
          method: "POST",
          headers: buildPostHeaders(),
          credentials: "same-origin",
          body: JSON.stringify({
            extensionName: apiName,
            global: Boolean(extInfo.global),
          }),
        },
        10000
      );
      let payload = null;
      let rawText = "";
      try {
        rawText = await resp.text();
        payload = rawText ? JSON.parse(rawText) : null;
      } catch (_) {}

      const errMsg = String(payload?.error || payload?.message || (!resp.ok ? rawText || `HTTP ${resp.status}` : "")).trim();
      const isPathError = resp.status === 404 || /directory does not exist/i.test(errMsg);
      const isPermissionError = resp.status === 403 || /forbidden|no permission/i.test(errMsg);
      const isNotGit = !isPathError && !isPermissionError && /not a git repository|does not appear to be a git|no remote|missing.*git|directory is not a git/i.test(errMsg);
      if (!resp.ok || errMsg) {
        return {
          ok: false,
          gitSupported: !isNotGit && !isPathError && !isPermissionError && Boolean(payload?.remoteUrl),
          isNotGit,
          isPathError,
          isPermissionError,
          status: resp.status,
          error: errMsg || `HTTP ${resp.status}`,
          payload,
        };
      }
      const hasRepoMeta = Boolean(payload && (payload.remoteUrl || payload.currentCommitHash || payload.currentBranchName));
      return {
        ok: true,
        gitSupported: hasRepoMeta,
        isNotGit: !hasRepoMeta,
        isPathError: false,
        isPermissionError: false,
        isUpToDate: payload?.isUpToDate,
        remoteUrl: payload?.remoteUrl || "",
        currentBranchName: payload?.currentBranchName || "",
        payload,
      };
    } catch (err) {
      return {
        ok: false,
        gitSupported: false,
        isNotGit: false,
        isPathError: false,
        isPermissionError: false,
        error: String(err?.message || err),
      };
    }
  }

  async function runServerExtensionUpdate(extInfo) {
    const fetchFn = getFetch();
    const apiName = extInfo?.apiExtensionName || toApiExtensionName(extInfo?.extensionName);
    const resp = await fetchWithTimeout(
      fetchFn,
      "/api/extensions/update",
      {
        method: "POST",
        headers: buildPostHeaders(),
        credentials: "same-origin",
        body: JSON.stringify({
          extensionName: apiName,
          global: Boolean(extInfo.global),
        }),
      },
      20000
    );
    let payload = null;
    let rawText = "";
    try {
      rawText = await resp.text();
      payload = rawText ? JSON.parse(rawText) : null;
    } catch (_) {}
    if (!resp.ok || payload?.error) {
      const msg = String(payload?.error || payload?.message || rawText || `HTTP ${resp.status}`).trim();
      return { ok: false, error: msg, status: resp.status };
    }
    return { ok: true, payload };
  }

  async function checkAndUpdate({ autoUpdate = true } = {}) {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const extInfo = await discoverLocalExtension();
      const [remote, gitVer] = await Promise.all([
        fetchRemoteManifest(),
        checkLocalGitVersion(extInfo),
      ]);

      const remoteVer = remote.ok ? remote.version : null;
      const remoteNewer = remoteVer ? compareSemver(remoteVer, currentVersion) > 0 : false;
      const gitOutdated = gitVer.ok && gitVer.isUpToDate === false;
      const isGlobalNonThirdParty = extInfo.extensionName && !extInfo.extensionName.startsWith("third-party/");

      if (!remote.ok && !gitVer.ok) {
        return {
          status: "network_error",
          currentVersion,
          remoteVersion: null,
          extInfo,
          actions: ["copy_git", "download_zip"],
          message: `⚠️ 无法连接 GitHub / jsDelivr 检查更新（${gitVer.error || remote.errors.join("；")}）。若你在国内网络环境且未给 Git/终端配置代理，酒馆扩展管理也会检查不到更新。`,
        };
      }

      if (!remoteNewer && !gitOutdated) {
        if (!gitVer.ok) {
          const reasonLabel = gitVer.isPathError
            ? `酒馆未找到扩展目录（${gitVer.error}）`
            : gitVer.isPermissionError
              ? `没有更新全局扩展的权限（${gitVer.error}）`
              : gitVer.isNotGit
                ? "当前目录缺少 .git 仓库记录（无法原地 git pull）"
                : `本地 Git 检查失败：${gitVer.error || "未知原因"}`;
          return {
            status: gitVer.isPathError ? "path_error" : gitVer.isPermissionError ? "permission_error" : "up_to_date",
            currentVersion,
            remoteVersion: remoteVer || currentVersion,
            extInfo,
            isNotGit: Boolean(gitVer.isNotGit),
            gitCheckFailed: true,
            actions: [],
            message: `ℹ️ 远端最新版本为 v${remoteVer || currentVersion}（本地 v${currentVersion}），但${reasonLabel}。`,
          };
        }
        return {
          status: "up_to_date",
          currentVersion,
          remoteVersion: remoteVer || currentVersion,
          extInfo,
          isNotGit: false,
          gitCheckFailed: false,
          actions: [],
          message: `✅ 当前已是最新版本 v${currentVersion}`,
        };
      }

      const targetLabel = remoteVer ? `v${remoteVer}` : "新版本";
      if (gitVer.isPathError) {
        return {
          status: "path_error",
          currentVersion,
          remoteVersion: remoteVer,
          extInfo,
          actions: ["download_zip"],
          message: `🆕 发现新版 ${targetLabel}（当前 v${currentVersion}），但酒馆后端未找到扩展目录「${extInfo.apiExtensionName || toApiExtensionName(extInfo.extensionName)}」（${gitVer.error}）。请确认扩展安装路径与 global 设置。`,
        };
      }
      if (gitVer.isPermissionError) {
        return {
          status: "permission_error",
          currentVersion,
          remoteVersion: remoteVer,
          extInfo,
          actions: [],
          message: `🆕 发现新版 ${targetLabel}（当前 v${currentVersion}），但当前账号无权更新全局扩展（${gitVer.error}）。请使用管理员账号更新。`,
        };
      }
      if (!gitVer.gitSupported || gitVer.isNotGit) {
        const dirNote = isGlobalNonThirdParty
          ? `且目录位于「${extInfo.extensionName}」（非 third-party/ 目录）`
          : gitVer.isNotGit
            ? `（目录「${extInfo.extensionName}」内缺少 .git 记录，常见于下载 ZIP 压缩包直接解压安装）`
            : `（本地 Git 状态检查失败：${gitVer.error || "未知原因"}）`;
        return {
          status: gitVer.isNotGit ? "not_git_repo" : "update_check_failed",
          currentVersion,
          remoteVersion: remoteVer,
          extInfo,
          actions: ["copy_git", "download_zip"],
          message: gitVer.isNotGit
            ? `🆕 发现新版 ${targetLabel}（当前 v${currentVersion}），但酒馆无法原地 git 更新${dirNote}——这也是「扩展管理」里不显示更新按钮的原因。请点下方「📋 复制 Git 安装链接」到「扩展管理 → 安装扩展」重装，或下载最新 ZIP 覆盖解压后刷新。`
            : `🆕 发现新版 ${targetLabel}（当前 v${currentVersion}），但本地 Git 状态检查失败${dirNote}。请勿急着重装，可先确认终端/Git 代理或查看酒馆后台日志。`,
        };
      }

      if (!autoUpdate) {
        return {
          status: "update_available",
          currentVersion,
          remoteVersion: remoteVer,
          extInfo,
          actions: ["update_now"],
          message: `🆕 发现新版 ${targetLabel}（当前 v${currentVersion}），可点击立即更新。`,
        };
      }

      const upd = await runServerExtensionUpdate(extInfo);
      if (!upd.ok) {
        return {
          status: "update_failed",
          currentVersion,
          remoteVersion: remoteVer,
          extInfo,
          error: upd.error,
          actions: ["copy_git", "download_zip"],
          message: `⚠️ 发现新版 ${targetLabel}，但调用酒馆自动更新失败：${upd.error}。可尝试手动复制 Git 链接重装或下载最新 ZIP 覆盖。`,
        };
      }

      return {
        status: "updated",
        currentVersion,
        remoteVersion: remoteVer,
        extInfo,
        actions: ["reload"],
        message: `✅ 已通过酒馆 Git 接口更新至 ${targetLabel}！请点击下方「🔄 刷新酒馆页面」加载新版本。`,
      };
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  async function fetchChangelogFromRepo(targetVersion = "") {
    const fetchFn = getFetch();
    const ts = Date.now();
    const results = await Promise.all(
      FREESIA_CHANGELOG_URLS.map(async (baseUrl) => {
        const sep = baseUrl.includes("?") ? "&" : "?";
        const url = `${baseUrl}${sep}_ft=${ts}`;
        try {
          const resp = await fetchWithTimeout(fetchFn, url, { method: "GET", cache: "no-store" }, 6000);
          if (!resp || !resp.ok) return null;
          const md = await resp.text();
          return extractChangelogSection(md, targetVersion);
        } catch (_) {
          return null;
        }
      })
    );
    return results.find(Boolean) || null;
  }

  async function fetchLatestReleaseNotes(targetVersion = "") {
    // 优先读取仓库内置 CHANGELOG.md（零 API 限流、随 git push 自动同步）
    const fromChangelog = await fetchChangelogFromRepo(targetVersion);
    if (fromChangelog) return fromChangelog;

    const fetchFn = getFetch();
    try {
      const resp = await fetchWithTimeout(
        fetchFn,
        FREESIA_RELEASE_API_URL,
        {
          method: "GET",
          cache: "no-store",
          headers: { Accept: "application/vnd.github+json" },
        },
        5000
      );
      if (!resp || !resp.ok) return null;
      const data = await resp.json();
      if (!data || typeof data !== "object") return null;
      const tag = String(data.tag_name || data.name || "").trim();
      const body = String(data.body || "").trim();
      return {
        version: tag.replace(/^v/i, ""),
        title: String(data.name || tag || "更新日志").trim(),
        body,
        htmlUrl: String(data.html_url || FREESIA_REPO_URL).trim(),
      };
    } catch (_) {
      return null;
    }
  }

  async function checkForUpdate() {
    const res = await checkAndUpdate({ autoUpdate: false });
    if (res && (res.status === "update_available" || res.status === "not_git_repo")) {
      const releaseNotes = await fetchLatestReleaseNotes(res.remoteVersion || "");
      return { ...res, releaseNotes };
    }
    return { ...res, releaseNotes: null };
  }

  async function performUpdate(extInfoOverride = null) {
    const extInfo = extInfoOverride && extInfoOverride.extensionName
      ? extInfoOverride
      : await discoverLocalExtension();
    const upd = await runServerExtensionUpdate(extInfo);
    if (!upd.ok) {
      return {
        status: "update_failed",
        currentVersion,
        extInfo,
        error: upd.error,
        actions: ["copy_git", "download_zip"],
        message: `⚠️ 调用酒馆原地更新失败：${upd.error}。可检查代理网络，或下载最新 ZIP 覆盖解压。`,
      };
    }
    return {
      status: "updated",
      currentVersion,
      extInfo,
      actions: ["reload"],
      message: "✅ 已通过酒馆 Git 接口原地更新完成！刷新酒馆页面即可生效。",
    };
  }

  return {
    checkAndUpdate,
    checkForUpdate,
    performUpdate,
    fetchLatestReleaseNotes,
    discoverLocalExtension,
    fetchRemoteManifest,
    repoUrl: FREESIA_REPO_URL,
    zipUrl: FREESIA_ZIP_URL,
  };
}
