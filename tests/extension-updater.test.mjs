import test from "node:test";
import assert from "node:assert/strict";
import {
  compareSemver,
  inferExtensionNameFromUrl,
  matchInstalledExtension,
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
  assert.deepEqual(matched, {
    extensionName: "third-party/Freesia-Turbo",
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
      if (!handler) throw new Error("unexpected url " + url);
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
  assert.deepEqual(updateBody, { extensionName: "third-party/Freesia-Turbo", global: true });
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
});
