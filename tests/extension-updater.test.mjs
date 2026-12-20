import test from "node:test";
import assert from "node:assert/strict";
import {
  compareSemver,
  inferExtensionNameFromUrl,
  toApiExtensionName,
  matchInstalledExtension,
  extractChangelogSection,
  createExtensionUpdater,
} from "../modules/extension-updater.js";

test("compareSemver, inferExtensionNameFromUrl, and matchInstalledExtension resolve global and renamed folders", () => {
  assert.equal(compareSemver("1.4.19", "1.4.18"), 1);
  assert.equal(compareSemver("1.4.18", "1.4.18"), 0);
  assert.equal(compareSemver("1.4.9", "1.4.18"), -1);
  assert.equal(compareSemver("v1.5.0", "1.4.99"), 1);

  assert.equal(
    inferExtensionNameFromUrl("http://127.0.0.1:8000/scripts/extensions/third-party/Freesia-Turbo/modules/extension-updater.js"),
    "third-party/Freesia-Turbo"
  );

  const matched = matchInstalledExtension(
    [{ name: "third-party/Freesia-Turbo", type: "global" }],
    "http://127.0.0.1:8000/scripts/extensions/third-party/Freesia-Turbo/modules/extension-updater.js"
  );
  assert.equal(toApiExtensionName("third-party/Freesia-Turbo"), "Freesia-Turbo");
  assert.deepEqual(matched, {
    extensionName: "third-party/Freesia-Turbo",
    apiExtensionName: "Freesia-Turbo",
    type: "global",
    global: true,
    foundInDiscover: true,
  });
});

test("createExtensionUpdater handles up_to_date, Git update, and ZIP non-git-repo diagnosis", async () => {
  const makeWin = (routes) => ({
    SillyTavern: {
      getContext: () => ({
        getRequestHeaders: () => ({ "X-CSRF-Token": "tok" }),
      }),
    },
    fetch: async (url, init = {}) => {
      const handler = routes[url] || Object.entries(routes).find(([k]) => String(url).startsWith(k))?.[1];
      if (!handler) {
        if (String(url).startsWith("https://raw.githubusercontent.com") || String(url).includes("CHANGELOG.md")) {
          return new Response("Not Found", { status: 404 });
        }
        throw new Error("unexpected url " + url);
      }
      return handler(url, init);
    },
  });

  // 1. Up to date
  const upToDateUpdater = createExtensionUpdater({
    currentVersion: "1.4.19",
    moduleUrl: "http://127.0.0.1:8000/scripts/extensions/third-party/Freesia-Turbo/modules/extension-updater.js",
    win: makeWin({
      "/api/extensions/discover": async () => new Response(JSON.stringify([{ name: "third-party/Freesia-Turbo", type: "local" }]), { status: 200 }),
      "https://cdn.jsdelivr.net": async () => new Response(JSON.stringify({ version: "1.4.19" }), { status: 200 }),
      "/api/extensions/version": async () => new Response(JSON.stringify({ isUpToDate: true, currentBranchName: "main", remoteUrl: "https://github.com/jerinmiss620-web/Freesia-Turbo" }), { status: 200 }),
    }),
  });
  const r1 = await upToDateUpdater.checkAndUpdate();
  assert.equal(r1.status, "up_to_date");

  // 2. Git repo outdated -> triggers /api/extensions/update with global=true
  let updateBody = null;
  const gitOutdatedUpdater = createExtensionUpdater({
    currentVersion: "1.4.18",
    moduleUrl: "http://127.0.0.1:8000/scripts/extensions/third-party/Freesia-Turbo/modules/extension-updater.js",
    win: makeWin({
      "/api/extensions/discover": async () => new Response(JSON.stringify([{ name: "third-party/Freesia-Turbo", type: "global" }]), { status: 200 }),
      "https://cdn.jsdelivr.net": async () => new Response(JSON.stringify({ version: "1.4.19" }), { status: 200 }),
      "/api/extensions/version": async () => new Response(JSON.stringify({ isUpToDate: false, currentBranchName: "main", remoteUrl: "https://github.com/jerinmiss620-web/Freesia-Turbo" }), { status: 200 }),
      "/api/extensions/update": async (_url, init) => {
        updateBody = JSON.parse(init.body);
        return new Response(JSON.stringify({ isUpToDate: true }), { status: 200 });
      },
    }),
  });
  const r2 = await gitOutdatedUpdater.checkAndUpdate();
  assert.equal(r2.status, "updated");
  assert.deepEqual(updateBody, { extensionName: "Freesia-Turbo", global: true });
  assert.deepEqual(r2.actions, ["reload"]);

  // 3. Installed via ZIP (not a git repo) -> clear diagnosis + copy_git / download_zip
  const zipUpdater = createExtensionUpdater({
    currentVersion: "1.4.18",
    moduleUrl: "http://127.0.0.1:8000/scripts/extensions/third-party/Freesia-Turbo/modules/extension-updater.js",
    win: makeWin({
      "/api/extensions/discover": async () => new Response(JSON.stringify([{ name: "third-party/Freesia-Turbo", type: "local" }]), { status: 200 }),
      "https://cdn.jsdelivr.net": async () => new Response(JSON.stringify({ version: "1.4.19" }), { status: 200 }),
      "/api/extensions/version": async () => new Response(JSON.stringify({ error: "Extension is not a git repository" }), { status: 400 }),
    }),
  });
  const r3 = await zipUpdater.checkAndUpdate();
  assert.equal(r3.status, "not_git_repo");
  assert.deepEqual(r3.actions, ["copy_git", "download_zip"]);
  assert.match(r3.message, /Git/);

  // 4. Up to date on non-git repo should NOT force copy_git action button
  const upToDateNonGit = createExtensionUpdater({
    currentVersion: "1.4.19",
    moduleUrl: "http://127.0.0.1:8000/scripts/extensions/third-party/Freesia-Turbo/modules/extension-updater.js",
    win: makeWin({
      "/api/extensions/discover": async () => new Response(JSON.stringify([{ name: "third-party/Freesia-Turbo", type: "local" }]), { status: 200 }),
      "https://cdn.jsdelivr.net": async () => new Response(JSON.stringify({ version: "1.4.19" }), { status: 200 }),
      "/api/extensions/version": async () => new Response(JSON.stringify({ error: "not a git repository" }), { status: 400 }),
    }),
  });
  const r4 = await upToDateNonGit.checkAndUpdate();
  assert.equal(r4.status, "up_to_date");
  assert.equal(r4.gitCheckFailed, true);
  assert.doesNotMatch(r4.message, /^✅/);
  assert.deepEqual(r4.actions, []);
  assert.equal(r4.isNotGit, true);

  // 5. Two-step Tavern-Helper style flow: checkForUpdate (with release notes) -> performUpdate
  let twoStepUpdateBody = null;
  const twoStepUpdater = createExtensionUpdater({
    currentVersion: "1.4.18",
    moduleUrl: "http://127.0.0.1:8000/scripts/extensions/third-party/Freesia-Turbo/modules/extension-updater.js",
    win: makeWin({
      "/api/extensions/discover": async () => new Response(JSON.stringify([{ name: "third-party/Freesia-Turbo", type: "global" }]), { status: 200 }),
      "https://cdn.jsdelivr.net": async () => new Response(JSON.stringify({ version: "1.4.20" }), { status: 200 }),
      "/api/extensions/version": async () => new Response(JSON.stringify({ isUpToDate: false, currentBranchName: "main", remoteUrl: "https://github.com/jerinmiss620-web/Freesia-Turbo" }), { status: 200 }),
      "https://api.github.com/repos/jerinmiss620-web/Freesia-Turbo/releases/latest": async () =>
        new Response(JSON.stringify({ tag_name: "v1.4.20", name: "v1.4.20", body: "### 修复\n- 按钮防竖排换行" }), { status: 200 }),
      "/api/extensions/update": async (_url, init) => {
        twoStepUpdateBody = JSON.parse(init.body);
        return new Response(JSON.stringify({ isUpToDate: true }), { status: 200 });
      },
    }),
  });
  const checkRes = await twoStepUpdater.checkForUpdate();
  assert.equal(checkRes.status, "update_available");
  assert.equal(checkRes.remoteVersion, "1.4.20");
  assert.equal(checkRes.releaseNotes?.version, "1.4.20");
  assert.match(checkRes.releaseNotes?.body || "", /按钮防竖排换行/);

  const applyRes = await twoStepUpdater.performUpdate(checkRes.extInfo);
  assert.equal(applyRes.status, "updated");
  assert.deepEqual(twoStepUpdateBody, { extensionName: "Freesia-Turbo", global: true });
  assert.deepEqual(applyRes.actions, ["reload"]);

  // 6. checkForUpdate degrades cleanly when GitHub Releases API returns 404
  const noReleaseUpdater = createExtensionUpdater({
    currentVersion: "1.4.18",
    moduleUrl: "http://127.0.0.1:8000/scripts/extensions/third-party/Freesia-Turbo/modules/extension-updater.js",
    win: makeWin({
      "/api/extensions/discover": async () => new Response(JSON.stringify([{ name: "third-party/Freesia-Turbo", type: "local" }]), { status: 200 }),
      "https://cdn.jsdelivr.net": async () => new Response(JSON.stringify({ version: "1.4.20" }), { status: 200 }),
      "/api/extensions/version": async () => new Response(JSON.stringify({ isUpToDate: false, currentBranchName: "main", remoteUrl: "https://github.com/jerinmiss620-web/Freesia-Turbo" }), { status: 200 }),
      "https://api.github.com/repos/jerinmiss620-web/Freesia-Turbo/releases/latest": async () => new Response("Not Found", { status: 404 }),
    }),
  });
  const noRelRes = await noReleaseUpdater.checkForUpdate();
  assert.equal(noRelRes.status, "update_available");
  assert.equal(noRelRes.releaseNotes, null);

  // 7. Picks highest semver when jsDelivr CDN is stale (1.4.19) and raw.githubusercontent.com is fresh (1.4.20)
  const staleCdnUpdater = createExtensionUpdater({
    currentVersion: "1.4.19",
    moduleUrl: "http://127.0.0.1:8000/scripts/extensions/third-party/Freesia-Turbo/modules/extension-updater.js",
    win: makeWin({
      "/api/extensions/discover": async () => new Response(JSON.stringify([{ name: "third-party/Freesia-Turbo", type: "local" }]), { status: 200 }),
      "https://cdn.jsdelivr.net": async () => new Response(JSON.stringify({ version: "1.4.19" }), { status: 200 }),
      "https://raw.githubusercontent.com": async () => new Response(JSON.stringify({ version: "1.4.20" }), { status: 200 }),
      "/api/extensions/version": async () => new Response(JSON.stringify({ error: "fatal: unable to access repo" }), { status: 403 }),
    }),
  });
  const staleRes = await staleCdnUpdater.checkAndUpdate({ autoUpdate: false });
  assert.equal(staleRes.remoteVersion, "1.4.20");
  assert.equal(staleRes.status, "permission_error");
  assert.match(staleRes.message, /fatal: unable to access repo/);
  assert.doesNotMatch(staleRes.message, /缺少 \.git 记录/);

  // 7b. Verify /api/extensions/version receives stripped folder name (no slash) and 404 maps to path_error
  let capturedVersionBody = null;
  const pathErrUpdater = createExtensionUpdater({
    currentVersion: "1.4.20",
    moduleUrl: "http://127.0.0.1:8000/scripts/extensions/third-party/Freesia-Turbo/modules/extension-updater.js",
    win: makeWin({
      "/api/extensions/discover": async () => new Response(JSON.stringify([{ name: "third-party/Freesia-Turbo", type: "local" }]), { status: 200 }),
      "https://raw.githubusercontent.com/jerinmiss620-web/Freesia-Turbo/main/manifest.json": async () => new Response(JSON.stringify({ version: "1.4.22" }), { status: 200 }),
      "/api/extensions/version": async (_url, init) => {
        capturedVersionBody = JSON.parse(init.body);
        return new Response("Directory does not exist at /x/Freesia-Turbo", { status: 404 });
      },
    }),
  });
  const pathErrRes = await pathErrUpdater.checkAndUpdate({ autoUpdate: false });
  assert.deepEqual(capturedVersionBody, { extensionName: "Freesia-Turbo", global: false });
  assert.equal(pathErrRes.status, "path_error");
  assert.doesNotMatch(pathErrRes.message, /缺少 \.git 记录/);

  // 8. extractChangelogSection & checkForUpdate prefers CHANGELOG.md over GitHub Releases API
  const sampleMd = "# Changelog\n\n## v1.4.21 (2026-12-20)\n\n### ✨ 改进\n- 脚本执事 v2\n\n## v1.4.20\n\n- 旧说明\n";
  const sec21 = extractChangelogSection(sampleMd, "1.4.21");
  assert.equal(sec21?.version, "1.4.21");
  assert.match(sec21?.body || "", /脚本执事 v2/);
  assert.doesNotMatch(sec21?.body || "", /旧说明/);
  assert.equal(extractChangelogSection(sampleMd, "9.9.9"), null);

  let ghApiCalled = false;
  const changelogUpdater = createExtensionUpdater({
    currentVersion: "1.4.20",
    moduleUrl: "http://127.0.0.1:8000/scripts/extensions/third-party/Freesia-Turbo/modules/extension-updater.js",
    win: makeWin({
      "/api/extensions/discover": async () => new Response(JSON.stringify([{ name: "third-party/Freesia-Turbo", type: "global" }]), { status: 200 }),
      "https://raw.githubusercontent.com/jerinmiss620-web/Freesia-Turbo/main/manifest.json": async () => new Response(JSON.stringify({ version: "1.4.21" }), { status: 200 }),
      "https://cdn.jsdelivr.net/gh/jerinmiss620-web/Freesia-Turbo@main/manifest.json": async () => new Response(JSON.stringify({ version: "1.4.21" }), { status: 200 }),
      "https://raw.githubusercontent.com/jerinmiss620-web/Freesia-Turbo/main/CHANGELOG.md": async () => new Response(sampleMd, { status: 200 }),
      "https://api.github.com/repos/jerinmiss620-web/Freesia-Turbo/releases/latest": async () => { ghApiCalled = true; return new Response("Not Found", { status: 404 }); },
      "/api/extensions/version": async () => new Response(JSON.stringify({ isUpToDate: false, currentBranchName: "main", remoteUrl: "https://github.com/jerinmiss620-web/Freesia-Turbo" }), { status: 200 }),
    }),
  });
  const clRes = await changelogUpdater.checkForUpdate();
  assert.equal(clRes.status, "update_available");
  assert.equal(clRes.releaseNotes?.version, "1.4.21");
  assert.match(clRes.releaseNotes?.body || "", /脚本执事 v2/);
  assert.equal(ghApiCalled, false);
});
