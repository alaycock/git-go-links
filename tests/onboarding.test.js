// Sign-in with the device flow, renewing the token, choosing a repo, starter files, and signing out.
const { launch, check, run, shots } = require("./helpers");

run(async () => {
  const { ctx, sw, id } = await launch();

  // Mock GitHub: device flow on github.com, and a small API with two repos.
  const polls = [];
  let installations = [];
  const repos = {
    "alaycock/golinks-data": { branch: "main", files: {} },
    "alaycock/other": { branch: "trunk", files: { "links.json": { text: '{"version":1,"links":{"wiki":"https://example.test/wiki"}}', sha: "o1" } } },
    "alaycock/app": { branch: "main", files: { "README.md": { text: "# App", sha: "a1" }, "package.json": { text: "{}", sha: "a2" } } },
    "alaycock/fresh": { branch: "main", files: { "readme.rst": { text: "Fresh", sha: "f1" }, LICENSE: { text: "MIT", sha: "f2" } } },
  };
  const puts = [];
  let n = 0;
  // GitHub's tokens: one live access token, and a single-use refresh token that rotates both.
  let tokenValid = true;
  let access = "ghu_0";
  let refresh = "ghr_0";
  const refreshes = [];
  // Sign-in waits for this, as GitHub waits for you to enter the code.
  let approved = false;
  await ctx.route("https://github.com/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/login/device/code") {
      const body = new URLSearchParams(route.request().postData());
      return route.fulfill({ json: { device_code: "dc1", user_code: "WXYZ-1234", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 0, client_id: body.get("client_id") } });
    }
    if (url.pathname === "/login/oauth/access_token") {
      const body = new URLSearchParams(route.request().postData());
      if (body.get("grant_type") === "refresh_token") {
        refreshes.push(Object.fromEntries(body));
        if (!tokenValid || body.get("refresh_token") !== refresh) return route.fulfill({ json: { error: "bad_refresh_token" } });
        access = `ghu_${refreshes.length}`;
        refresh = `ghr_${refreshes.length}`;
        return route.fulfill({ json: { access_token: access, refresh_token: refresh, expires_in: 28800, refresh_token_expires_in: 15897600, token_type: "bearer" } });
      }
      if (!approved) return route.fulfill({ json: { error: "authorization_pending" } });
      polls.push(body.get("grant_type"));
      if (polls.length <= 2) return route.fulfill({ json: { error: "authorization_pending" } });
      if (polls.length === 3) return route.fulfill({ json: { error: "slow_down", interval: 0 } });
      return route.fulfill({ json: { access_token: access, refresh_token: refresh, expires_in: 28800, refresh_token_expires_in: 15897600, token_type: "bearer" } });
    }
    route.fulfill({ status: 200, body: `github page ${url.pathname}` });
  });
  await ctx.route("https://api.github.com/**", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const h = req.headers();
    if (!tokenValid || h.authorization !== `Bearer ${access}`) return route.fulfill({ status: 401, json: { message: "Bad credentials" } });
    const p = url.pathname;
    if (p === "/user") return route.fulfill({ json: { login: "alaycock" } });
    if (p === "/user/installations") return route.fulfill({ json: { installations } });
    if (p === "/user/installations/1/repositories") {
      return route.fulfill({ json: { repositories: Object.entries(repos).map(([full_name, r]) => ({ full_name, default_branch: r.branch })) } });
    }
    let m = p.match(/^\/repos\/([^/]+\/[^/]+)\/branches\/(.+)$/);
    if (m) {
      const r = repos[m[1]];
      return Object.keys(r.files).length && m[2] === r.branch ? route.fulfill({ json: { name: r.branch } }) : route.fulfill({ status: 404, json: { message: "Branch not found" } });
    }
    m = p.match(/^\/repos\/([^/]+\/[^/]+)\/contents\/?$/);
    if (m) return route.fulfill({ json: Object.keys(repos[m[1]].files).map((name) => ({ name, type: "file" })) });
    m = p.match(/^\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/);
    if (m) {
      const r = repos[m[1]];
      const file = r.files[m[2]];
      if (req.method() === "PUT") {
        const body = JSON.parse(req.postData());
        puts.push({ repo: m[1], path: m[2], ...body });
        if (file && body.sha !== file.sha) return route.fulfill({ status: 409, json: { message: "sha mismatch" } });
        r.files[m[2]] = { text: Buffer.from(body.content, "base64").toString(), sha: `s${++n}` };
        return route.fulfill({ status: 201, json: { content: { sha: r.files[m[2]].sha } } });
      }
      if (!file) return route.fulfill({ status: 404, json: { message: "Not Found" } });
      if (h.accept.includes("raw")) {
        if (h["if-none-match"] === `"${file.sha}"`) return route.fulfill({ status: 304 });
        return route.fulfill({ headers: { ETag: `"${file.sha}"` }, body: file.text });
      }
      return route.fulfill({ json: { sha: file.sha, content: Buffer.from(file.text).toString("base64") } });
    }
    route.fulfill({ status: 404, json: { message: `unmocked ${p}` } });
  });
  await ctx.route("https://example.test/**", (r) => r.fulfill({ status: 200, body: "landed" }));

  const shoot = async (p, name) => {
    for (const scheme of ["light", "dark"]) {
      await p.emulateMedia({ colorScheme: scheme });
      if (shots) await p.screenshot({ path: `${shots}/${name}-${scheme}.png` });
    }
    await p.emulateMedia({ colorScheme: "light" });
  };

  // Installing opens the settings page.
  let page = ctx.pages().find((p) => p.url().endsWith("options.html"));
  for (let i = 0; i < 20 && !page; i++) {
    await new Promise((r) => setTimeout(r, 250));
    page = ctx.pages().find((p) => p.url().endsWith("options.html"));
  }
  check("install opens settings", !!page);
  check("Chrome skips the Firefox setup", page && (await page.locator("#firefox-setup").isHidden()));
  page ??= await ctx.newPage();
  if (!page.url().endsWith("options.html")) await page.goto(`chrome-extension://${id}/options.html`);
  page.on("console", (m) => m.type() === "error" && console.log("console error:", m.text()));

  await page.locator("#sign-in").waitFor();
  await shoot(page, "settings-signed-out");
  check("signed out shows sign-in", await page.isVisible("#sign-in"));
  check("sidebar warns setup isn't done", (await page.getAttribute("#sync", "data-tone")) === "warn" && (await page.textContent("#sync-detail")).includes("Sign in with GitHub"));
  check("no Finish setup link on the settings page itself", await page.isHidden("#sync-setup"));
  await page.goto(`chrome-extension://${id}/options.html#links`);
  await page.locator("#sync-setup").waitFor();
  check("other pages link to finish setup", (await page.getAttribute("#sync-setup", "href")) === "#settings");
  await page.click("#sync-setup");
  await page.locator("#sign-in").waitFor();
  const githubTab = ctx.waitForEvent("page");
  await page.click("#sign-in");
  const opened = await githubTab;
  check("opens GitHub's device page", decodeURIComponent(opened.url()).includes("login/device"), opened.url());
  const popups = () => sw.evaluate(async () => (await chrome.windows.getAll({ populate: true })).filter((w) => w.type === "popup").map((w) => w.tabs[0]?.pendingUrl ?? w.tabs[0]?.url));
  const during = await popups();
  check("GitHub's page opens in its own window", during.length === 1 && decodeURIComponent(during[0]).includes("login/device"), JSON.stringify(during));
  approved = true;
  check("shows the code", (await page.textContent("#user-code")) === "WXYZ-1234");
  await shoot(page, "settings-device");
  await page.locator("#login", { hasText: "alaycock" }).waitFor({ timeout: 10000 });
  await page.waitForTimeout(200);
  check("GitHub's window closes once approved", (await popups()).length === 0);
  check("signed in after polling", polls.length === 4 && polls.every((g) => g === "urn:ietf:params:oauth:grant-type:device_code"), `${polls.length} polls`);
  const stored = (await sw.evaluate(() => chrome.storage.local.get("auth"))).auth;
  const hours = (stored.expiresAt - Date.now()) / 3600e3;
  check("sign-in keeps the refresh token and expiry", stored.refreshToken === "ghr_0" && hours > 7.9 && hours <= 8, JSON.stringify({ ...stored, hours }));
  await page.waitForTimeout(300);
  check("sidebar asks for a repo once signed in", (await page.getAttribute("#sync", "data-tone")) === "warn" && (await page.textContent("#sync-detail")).includes("Choose the repo"));
  check("no repos: shows the choose button, hides the picker", (await page.isVisible("#install")) && !(await page.isVisible("#repo")));
  await page.click("#refresh");
  await page.locator("#status", { hasText: "Still no repos" }).waitFor();
  check("refresh with none says so", true);
  await shoot(page, "settings-no-repos");
  check("create link", (await page.getAttribute("#create", "href")).startsWith("https://github.com/new?name=go-links&visibility=private"));
  check("install link", (await page.getAttribute("#install", "href")) === "https://github.com/apps/git-go-links/installations/new");

  // Granting the app access on GitHub, then coming back to the tab.
  installations = [{ id: 1 }];
  await page.click("#refresh");
  await page.locator("#repo option", { hasText: "alaycock/golinks-data" }).waitFor({ state: "attached" });
  check("repos appear after refresh", (await page.locator("#repo option").count()) === 4);
  await page.locator("#status", { hasText: "Found your team's go links in alaycock/other" }).waitFor({ timeout: 10000 });
  const found = (await sw.evaluate(() => chrome.storage.local.get("config"))).config;
  check("the only repo with links.json is picked for you", found?.repo === "alaycock/other" && found.branch === "trunk" && (await page.inputValue("#repo")) === "alaycock/other", JSON.stringify(found));
  check("picking it for you writes nothing", puts.length === 0, `${puts.length} writes`);
  const labels = await page.$$eval("#repo option", (os) => os.map((o) => o.textContent));
  check("the picker says which repos have go links", JSON.stringify(labels) === JSON.stringify(["alaycock/app — not set up", "alaycock/fresh — not set up", "alaycock/golinks-data — not set up", "alaycock/other — in use"]), JSON.stringify(labels));
  check("the repo in use can't be used again", (await page.isDisabled("#use")) && (await page.textContent("#use")) === "In use");
  check("a chosen repo clears the setup warning", (await page.isHidden("#repo-badge")) && !(await page.getAttribute("#repo-card", "class")).includes("needs-setup"));
  await page.selectOption("#repo", "alaycock/golinks-data");
  check("a repo without go links offers to set it up", (await page.isEnabled("#use")) && (await page.textContent("#use")) === "Set up this repo…", await page.textContent("#use"));

  await page.selectOption("#repo", "alaycock/golinks-data");
  await page.click("#use");
  await page.locator("#confirm-title", { hasText: "Set up alaycock/golinks-data for go links?" }).waitFor({ timeout: 10000 });
  check("new repo asks first, without writing", puts.length === 0 && (await page.textContent("#confirm-text")).includes("short README"));
  await shoot(page, "settings-confirm-new");
  await page.click("#confirm-yes");
  await page.locator("#status", { hasText: "links are ready" }).waitFor({ timeout: 10000 });
  check("empty repo gets starter files", puts.map((p) => `${p.path}:${p.branch ?? "default"}`).join(",") === "links.json:default,README.md:default", puts.map((p) => p.path).join(","));
  const starter = JSON.parse(repos["alaycock/golinks-data"].files["links.json"].text);
  const readme = repos["alaycock/golinks-data"].files["README.md"].text;
  check("the starter README says how to install and edit", readme.includes("](https://alaycock.github.io/git-go-links/install/)") && readme.includes('"version": 1') && readme.includes("[`links.json`](links.json)"), readme);
  check("starter has the guides and the file link", starter.version === 1 && JSON.stringify(Object.keys(starter.links)) === '["install","golinks","links"]' && starter.links.install.url === "https://alaycock.github.io/git-go-links/install/", Object.keys(starter).join(","));
  await page.locator("#sync-text", { hasText: "Synced" }).waitFor({ timeout: 5000 });
  check("sidebar shows synced", (await page.textContent("#sync-text")).startsWith("Synced "), await page.textContent("#sync-text"));
  check("synced sidebar is quiet", (await page.getAttribute("#sync", "data-tone")) === "ok" && (await page.isHidden("#sync-detail")));
  await shoot(page, "settings-repo");
  console.log("starter links.json:", repos["alaycock/golinks-data"].files["links.json"].text.trim().replace(/\n\s*/g, " "));

  const go = await ctx.newPage();
  await go.goto("http://go/links").catch(() => {});
  await go.waitForURL("https://github.com/alaycock/golinks-data/blob/main/links.json", { timeout: 5000 }).catch(() => {});
  check("go/links opens the file", go.url() === "https://github.com/alaycock/golinks-data/blob/main/links.json", go.url());

  await go.goto(`chrome-extension://${id}/options.html`);
  await go.locator("#links td", { hasText: "go/install" }).waitFor();
  const listed = await go.textContent("#links tbody");
  check("starter links show in the list", listed.includes("Add, change or remove go links") && listed.includes("How to set up Git Go Links") && listed.includes("go/golinks"));

  // Adding a link with the app sign-in.
  await go.goto("http://go/standup").catch(() => {});
  await go.locator("#heading", { hasText: "No go link" }).waitFor();
  await go.fill("#url", "https://example.test/standup");
  await go.click("#add-form button");
  await go.waitForURL("https://example.test/standup", { timeout: 5000 }).catch(() => {});
  const lastPut = puts.at(-1);
  check("add commits to main", go.url() === "https://example.test/standup" && lastPut.branch === "main" && lastPut.message === "Add go/standup", `${go.url()} ${lastPut.branch}`);

  // Switching to a repo that already has links.json adds nothing.
  const before = puts.length;
  await page.selectOption("#repo", "alaycock/other");
  await page.click("#use");
  await page.locator("#status", { hasText: "Syncing alaycock/other" }).waitFor({ timeout: 10000 });
  await page.waitForTimeout(300);
  check("existing repo untouched", puts.length === before, `${puts.length - before} writes`);
  await page.goto(`chrome-extension://${id}/options.html#links`);
  await page.locator("#links-summary", { hasText: "alaycock/other" }).waitFor({ timeout: 5000 });
  check("existing repo's links", (await page.textContent("#links-summary")) === "1 link in alaycock/other", await page.textContent("#links-summary"));
  await page.goto(`chrome-extension://${id}/options.html#settings`);
  await go.goto("http://go/wiki").catch(() => {});
  await go.waitForURL("https://example.test/wiki", { timeout: 5000 }).catch(() => {});
  check("old repo's links dropped, new ones work", go.url() === "https://example.test/wiki", go.url());

  // A repo already in use, with no links.json, warns, and backing out writes nothing.
  const beforeApp = puts.length;
  await page.selectOption("#repo", "alaycock/app");
  await page.click("#use");
  await page.locator("#confirm-title", { hasText: "alaycock/app already has other files" }).waitFor({ timeout: 10000 });
  check("repo in use warns", (await page.getAttribute("#confirm", "data-tone")) === "warn" && (await page.textContent("#confirm-yes")) === "Use it anyway");
  await shoot(page, "settings-confirm-in-use");
  await page.click("#confirm-no");
  const kept = await sw.evaluate(() => chrome.storage.local.get("config"));
  check("backing out writes nothing", puts.length === beforeApp && kept.config.repo === "alaycock/other" && (await page.isHidden("#confirm")), `${puts.length - beforeApp} writes, ${kept.config.repo}`);

  // Going ahead anyway adds links.json and keeps the repo's README.
  await page.click("#use");
  await page.locator("#confirm-yes", { hasText: "Use it anyway" }).waitFor({ timeout: 10000 });
  await page.click("#confirm-yes");
  await page.locator("#status", { hasText: "Syncing alaycock/app" }).waitFor({ timeout: 10000 });
  check("use it anyway adds links.json only", puts.slice(beforeApp).map((p) => `${p.repo}:${p.path}`).join(",") === "alaycock/app:links.json");

  // A repo with only a README and license counts as new.
  const beforeFresh = puts.length;
  await page.selectOption("#repo", "alaycock/fresh");
  await page.click("#use");
  await page.locator("#confirm-title", { hasText: "Set up alaycock/fresh for go links?" }).waitFor({ timeout: 10000 });
  check("near-empty repo skips the README line", !(await page.textContent("#confirm-text")).includes("README"));
  await page.click("#confirm-yes");
  await page.locator("#status", { hasText: "Syncing alaycock/fresh" }).waitFor({ timeout: 10000 });
  const added = puts.slice(beforeFresh).map((p) => `${p.repo}:${p.path}`).join(",");
  check("near-empty repo gets links.json only", added === "alaycock/fresh:links.json", added);

  // A token about to expire renews before use, without the client secret.
  await sw.evaluate(async () => {
    const { auth } = await chrome.storage.local.get("auth");
    await chrome.storage.local.set({ auth: { ...auth, expiresAt: Date.now() + 60e3 }, etag: null });
  });
  let synced = await sw.evaluate(() => sync());
  let auth = (await sw.evaluate(() => chrome.storage.local.get("auth"))).auth;
  check("expiring token renews before syncing", !synced.error && refreshes.length === 1 && auth.token === "ghu_1" && auth.refreshToken === "ghr_1" && auth.login === "alaycock", JSON.stringify({ synced, auth }));
  check("renewal sends no client secret", refreshes[0].refresh_token === "ghr_0" && !("client_secret" in refreshes[0]) && !!refreshes[0].client_id, JSON.stringify(refreshes[0]));

  // A token GitHub rejects early renews, then the request is retried.
  access = "ghu_revoked";
  synced = await sw.evaluate(async () => { await chrome.storage.local.set({ etag: null }); return sync(); });
  auth = (await sw.evaluate(() => chrome.storage.local.get("auth"))).auth;
  check("rejected token renews and retries", !synced.error && refreshes.length === 2 && auth.token === "ghu_2", JSON.stringify({ synced, auth }));

  // The settings page and background renewing at once spend the refresh token only once.
  await sw.evaluate(async () => {
    const { auth } = await chrome.storage.local.get("auth");
    await chrome.storage.local.set({ auth: { ...auth, expiresAt: Date.now() }, etag: null });
  });
  const [fromPage, fromBackground] = await Promise.all([page.evaluate(() => github("/user")), sw.evaluate(() => sync())]);
  check("renewing at once uses the refresh token once", refreshes.length === 3 && fromPage.login === "alaycock" && !fromBackground.error, JSON.stringify({ refreshes: refreshes.length, fromBackground }));

  // A revoked sign-in says so.
  tokenValid = false;
  const status = await sw.evaluate(async () => { await chrome.storage.local.set({ etag: null }); return sync(); });
  check("revoked sign-in explains itself", status.error?.includes("Sign in again"), status.error);

  // The settings page offers to sign in again, in place of signing out, and keeps the repo.
  await page.locator("#reauth").waitFor();
  await shoot(page, "settings-expired");
  check("sidebar says you're signed out", (await page.getAttribute("#sync", "data-tone")) === "error" && (await page.textContent("#sync-text")) === "Signed out" && (await page.isVisible("#sync-sign-in")));
  await shoot(page, "sidebar-signed-out");
  check("expired sign-in shows the banner", (await page.textContent("#reauth")).includes("stopped syncing"));
  check("expired sign-in swaps sign out for sign in again", (await page.isVisible("#sign-in-again")) && !(await page.isVisible("#sign-out")) && !(await page.isVisible("#repo-card")));
  check("expired sign-in doesn't repeat the error", (await page.textContent("#status")) === "", await page.textContent("#status"));
  await page.goto(`chrome-extension://${id}/options.html#links`);
  await page.locator("#reauth").waitFor();
  check("banner shows on the links page too", await page.isVisible("#reauth-sign-in"));

  // Signing in from the banner opens the code in settings, then syncing resumes.
  tokenValid = true;
  await page.click("#reauth-sign-in");
  await page.locator("#account #user-code").waitFor();
  check("signing in again shows the code in the account card", page.url().endsWith("#settings"), page.url());
  await page.locator("#reauth").waitFor({ state: "hidden", timeout: 10000 });
  await page.locator("#sign-out").waitFor();
  auth = (await sw.evaluate(() => chrome.storage.local.get("auth"))).auth;
  const repoKept = (await sw.evaluate(() => chrome.storage.local.get("config"))).config;
  check("signing in again clears the expiry and keeps the repo", !auth.expired && auth.login === "alaycock" && repoKept?.repo === "alaycock/fresh", JSON.stringify({ auth, repoKept }));
  await page.locator("#sync-text", { hasText: "Synced" }).waitFor({ timeout: 10000 });
  check("syncing resumes", true);

  await page.reload();
  await page.locator("#login").waitFor();
  await page.click("#sign-out");
  await page.locator("#sign-in").waitFor();
  const left = await sw.evaluate(() => chrome.storage.local.get(null));
  check("sign out clears auth and repo", !left.auth && !left.config && !left.links, Object.keys(left).join(","));

  // Every repo has links.json by now, so signing in again asks which one instead of picking.
  await page.click("#sign-in");
  await page.locator("#current", { hasText: "4 repos have go links" }).waitFor({ timeout: 10000 });
  const unpicked = (await sw.evaluate(() => chrome.storage.local.get("config"))).config;
  check("several repos with links.json: shows the first without using it", !unpicked && (await page.inputValue("#repo")) === "alaycock/app", JSON.stringify(unpicked));
  check("several repos: setup is plainly unfinished", (await page.textContent("#current")).startsWith("Setup isn't finished.") && (await page.isVisible("#repo-badge")) && (await page.getAttribute("#repo-card", "class")).includes("needs-setup"));
  check("several repos: the button uses the shown repo", (await page.isEnabled("#use")) && (await page.textContent("#use")) === "Use this repo");
  await shoot(page, "settings-several");

  // With no links.json anywhere, nothing is picked until you choose.
  for (const r of Object.values(repos)) delete r.files["links.json"];
  await page.click("#refresh-more");
  await page.locator("#current", { hasText: "None of your repos have go links yet" }).waitFor({ timeout: 10000 });
  check("no repos with links.json: nothing is picked", (await page.inputValue("#repo")) === "" && (await page.isDisabled("#use")));
  check("no repos with links.json: setup is plainly unfinished", await page.isVisible("#repo-badge"));
  await shoot(page, "settings-none");

  await ctx.close();
});
