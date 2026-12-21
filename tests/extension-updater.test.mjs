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

function fixture(channel = "main", type = "local") {
  const requests = [];
  const state = {
    branch: channel, url: "https://github.com/jerinmiss620-web/Freesia-Turbo.git",
    listed: true, commit: true, fail: false, generating: false, notes: true,
  };
  const win = {
    SillyTavern: { getContext: () => ({ getRequestHeaders: () => ({ "X-CSRF-Token": "test" }),
      streamingProcessor: state.generating }) },
    fetch: async (url, opts) => {
      const body = opts.body && JSON.parse(opts.body);
      requests.push({ url, body, opts });
      if (url === "/api/extensions/discover")
        return Response.json(state.listed ? [{ name: "third-party/Freesia-Turbo", type }] : []);
      if (url === "/api/extensions/version")
        return Response.json({ currentBranchName: state.branch, remoteUrl: state.url, isUpToDate: false });
      if (url === "/api/extensions/switch") {
        if (state.fail) return new Response("denied", {status:403});
        if (state.commit) state.branch = body.branch;
        return new Response(null, {status:204});
      }
      if (url === "/api/extensions/update") return Response.json({isUpToDate: true});
      if (url.includes("manifest.json")) return Response.json({version:"2.0.0"});
      if (url.includes("CHANGELOG.md")) return new Response(state.notes ? "## v2.0.0\n- 渠道说明" : "");
      throw new Error(url);
    },
  };
  const api = createExtensionUpdater({ win, channel, currentVersion: "1.4.25",
    moduleUrl: "http://tt.local/scripts/extensions/third-party/Freesia-Turbo/index.js" });
  return { requests, state, api, writes: () => requests.filter(r => /\/(switch|update|delete|install)$/.test(r.url)) };
}

test("switch TT channels in place for local and global installs, confirm readback and require reload", async () => {
  for (const [from, to, type] of [["main","tt-mobile-guard","global"],["tt-mobile-guard","main","local"]]) {
    const f = fixture(from, type);
    assert.equal(f.requests.length, 0);
    const result = await f.api.switchChannel(to);
    assert.equal(result.status, "updated");
    assert.deepEqual(result.actions, ["reload"]);
    assert.equal(f.requests.at(-1).url, "/api/extensions/version");
    const [write] = f.writes();
    assert.equal(write.url, "/api/extensions/switch");
    assert.equal(write.opts.headers["X-CSRF-Token"], "test");
    assert.deepEqual(write.body, { extensionName: "Freesia-Turbo", global: type === "global", branch: to });
    await f.api.performUpdate(); await f.api.switchChannel(to);
    assert.equal(f.writes().length, 1);
  }
});

test("no writes for unknown target, absent install, foreign repo, unknown branch or active generation", async () => {
  const f = fixture();
  for (const b of ["main", "toString", "untrusted"]) await f.api.switchChannel(b);
  assert.equal(f.requests.length, 0);
  for (const overrides of [{ listed:false }, { url:"" }, { url:"https://github.com/other/Freesia-Turbo" },
    { branch:"development" }, { generating:true }]) {
    const g = fixture();
    Object.assign(g.state, overrides);
    assert.equal((await g.api.switchChannel("tt-mobile-guard")).status, "switch_failed");
    assert.equal(g.writes().length, 0);
  }
});

test("204 alone does not prove switch, concurrent clicks serialize, explicit errors are actionable", async () => {
  const f = fixture();
  f.state.fail = true;
  const denied = await f.api.switchChannel("tt-mobile-guard");
  assert.equal(denied.status, "switch_failed");
  assert.match(denied.message, /403/);
  f.state.fail = f.state.commit = false;
  const pending = f.api.switchChannel("tt-mobile-guard");
  assert.equal((await f.api.switchChannel("tt-mobile-guard")).status, "busy");
  assert.equal((await pending).status, "reload_required");
  assert.equal(f.writes().length, 2);
});

test("experimental checks isolate manifest, notes and zip; no stable release fallback or stale update", async () => {
  const f = fixture("tt-mobile-guard");
  const result = await f.api.checkForUpdate();
  assert.equal(result.status, "update_available");
  assert.match(result.releaseNotes.htmlUrl, /tt-mobile-guard\/CHANGELOG/);
  assert.match(f.api.zipUrl, /tt-mobile-guard\.zip$/);
  f.state.notes = false;
  assert.equal(await f.api.fetchLatestReleaseNotes("2.0.0"), null);
  const external = f.requests.filter(x => x.url.startsWith("https://"));
  assert.ok(external.length >= 6 && external.every(x => x.url.includes("tt-mobile-guard/")));
  f.state.branch = "main";
  assert.equal((await f.api.performUpdate(result.extInfo)).status, "update_failed");
  assert.equal((await f.api.checkAndUpdate()).status, "branch_mismatch");
  assert.equal(f.writes().length, 0);
});
