// Firefox has promise-based APIs on `browser`; Chrome has them on `chrome`.
const api = globalThis.browser ?? chrome;
const $ = (id) => document.getElementById(id);
// Firefox lets people withhold or revoke these, and redirects, sign-in and sync need all of them.
const origins = api.runtime.getManifest().host_permissions;
// Firefox doesn't learn that go is a host from visits, so before anything else it needs either search access,
// to catch searches for go/name, or a one-time about:config setting.
const IS_FIREFOX = location.protocol === "moz-extension:";
const SEARCH_ORIGINS = api.runtime.getManifest().optional_host_permissions ?? [];
const FIREFOX_PREF = "browser.fixup.domainwhitelist.go";
// The pencil icon, built with DOM calls; Firefox's add-on review flags any innerHTML.
function editIcon() {
  const SVG = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const d of ["M12 20h9", "M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"]) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

$("create").href = "https://github.com/new?name=go-links&visibility=private&description=Links%20for%20Git%20Go%20Links";
$("install").href = $("install-more").href = `https://github.com/apps/${GITHUB_APP.slug}/installations/new`;
$("help").href = GUIDE_LINKS.golinks.url;

render();
// Pick up a repo created or granted on GitHub when you come back to this tab.
window.addEventListener("focus", () => $("signed-in").hidden || loadRepos());
window.addEventListener("hashchange", showView);
api.storage.onChanged.addListener((changes) => {
  if (changes.links || changes.groups || changes.config) renderLinks();
  if (changes.status || changes.config || changes.auth) showStatus();
  if (changes.auth) renderAccount();
});

async function render() {
  const { config } = await api.storage.local.get("config");
  renderAccount();
  showView();
  renderLinks();
  showStatus();
  if (!(await api.permissions.contains({ origins }))) {
    $("allow-row").hidden = false;
    return say("Git Go Links needs access to go/ addresses and GitHub.", "error");
  }
  // The toolbar button opens this page with the current tab's address, ready to add.
  const url = new URLSearchParams(location.search).get("url");
  if (url && config) {
    history.replaceState(null, "", location.pathname + "#links");
    openDialog({ url });
  }
}

// An expired sign-in keeps the account and repo, and offers to sign in again instead of signing out.
async function renderAccount() {
  const { auth } = await api.storage.local.get("auth");
  const expired = !!auth?.expired;
  $("signed-out").hidden = !!auth;
  $("signed-in").hidden = !auth;
  $("reauth").hidden = !expired;
  $("sign-out").hidden = expired;
  $("sign-in-again").hidden = !expired;
  $("repo-card").hidden = expired;
  $("account-note").textContent = expired
    ? "Your sign-in expired. Sign in again to keep your links syncing."
    : "Links you add or change are committed as you.";
  // Earlier messages, like "Your links are ready", no longer hold.
  if (expired) say("");
  if (!auth) return;
  $("login").textContent = auth.login;
  $("avatar").src = `https://github.com/${encodeURIComponent(auth.login)}.png?size=80`;
  if (!expired) loadRepos();
}

// Shows #links or #settings; before a repo is chosen, settings is the only useful view.
async function showView() {
  const { config, firefoxSetupDone } = await api.storage.local.get(["config", "firefoxSetupDone"]);
  const setupFirst =
    IS_FIREFOX && !firefoxSetupDone && !(await api.permissions.contains({ origins: SEARCH_ORIGINS }));
  document.body.classList.toggle("setup-first", setupFirst);
  $("firefox-setup").hidden = !setupFirst;
  const view = setupFirst ? "settings" : location.hash.slice(1) || (config ? "links" : "settings");
  for (const name of ["links", "settings"]) $(`view-${name}`).hidden = name !== view;
  for (const a of document.querySelectorAll(".side-nav [data-view]")) {
    a.toggleAttribute("aria-current", a.dataset.view === view);
  }
}

$("allow").addEventListener("click", async () => {
  if (await api.permissions.request({ origins })) location.reload();
});

// Links

let links = {};
let groups = {};

async function renderLinks() {
  const stored = await api.storage.local.get(["links", "groups", "config"]);
  const { config } = stored;
  links = stored.links ?? {};
  groups = stored.groups ?? {};
  const count = Object.keys(links).length;
  $("links-setup").hidden = !!config;
  $("links-panel").hidden = !config;
  $("links-actions").hidden = !config;
  $("links-summary").textContent = config
    ? `${count} ${count === 1 ? "link" : "links"} in ${config.repo}`
    : "Type go/name in your address bar to open one.";
  if (config) $("edit-file").href = `https://github.com/${config.repo}/edit/${config.branch}/${config.path}`;
  filterLinks();
}

// Without a search, everything shows as a tree. A search lists the matching links and groups by full name.
function filterLinks() {
  const query = $("search").value.trim().toLowerCase();
  const items = query
    ? [...Object.keys(groups), ...Object.keys(links)]
        .sort()
        .map((name) =>
          links[name]
            ? { name, label: name, ...links[name] }
            : { name, label: name, group: true, ...groups[name], count: countLinks(links, name) },
        )
        .filter((item) => [item.name, item.url ?? "", item.description].some((text) => text.toLowerCase().includes(query)))
    : treeRows(links, groups);

  $("links").tBodies[0].replaceChildren(...items.map(listRow));
  $("links").hidden = items.length === 0;
  $("no-matches").hidden = items.length > 0;
  $("no-matches").textContent = query
    ? `No links match "${$("search").value.trim()}".`
    : "No links yet. Click New link to add the first one.";
}

// Top-level names show in full, like go/standup; names inside a group show relative to it.
function listRow(item) {
  const row = treeRow(item, {
    label: item.depth ? item.label : `go/${item.label}`,
    actions(cell) {
      cell.className = "row-actions";
      const edit = document.createElement("button");
      edit.className = "ghost icon-button";
      edit.append(editIcon());
      edit.setAttribute("aria-label", `Edit go/${item.name}`);
      edit.title = item.group ? "Edit description" : "Edit";
      edit.addEventListener("click", () => openDialog(item));
      cell.append(edit);
    },
  });
  if (!item.group) row.querySelector("a").target = "_blank";
  return row;
}

$("search").addEventListener("input", filterLinks);
document.addEventListener("keydown", (event) => {
  const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName);
  if (event.key === "/" && !typing && !$("view-links").hidden && !$("link-dialog").open) {
    event.preventDefault();
    $("search").focus();
  }
});

// The add and edit dialog. Editing keeps the name; to rename, add the new name and delete the old.
// For a group, it edits only the description, and only an empty group can be deleted.
let editing = null;
let editingGroup = false;

function openDialog({ name = "", url = "", description = "", group = false, count = 0 } = {}) {
  editing = name || null;
  editingGroup = group;
  $("dialog-title").textContent = editing ? `Edit go/${name}` : "New go link";
  $("link-name").value = name;
  $("link-name").readOnly = !!editing;
  $("url-field").hidden = group;
  $("link-url").required = !group;
  $("link-url").value = url;
  $("link-description").value = description;
  $("link-description").placeholder = group
    ? "What's in this group, like links for the AI platform team"
    : "What it's for, so teammates can find it";
  $("delete-link").hidden = !editing || (group && count > 0);
  $("delete-link").textContent = "Delete";
  dialogSay("");
  $("link-dialog").showModal();
  (group ? $("link-description") : editing ? $("link-url") : $("link-name")).focus();
}

function dialogSay(text, tone = "info") {
  $("dialog-status").textContent = text;
  $("dialog-status").dataset.tone = tone;
}

async function saveChange(message, done) {
  const buttons = $("link-form").querySelectorAll("button");
  for (const b of buttons) b.disabled = true;
  dialogSay("Saving to GitHub…");
  const result = await api.runtime.sendMessage(message);
  for (const b of buttons) b.disabled = false;
  if (result.error) return dialogSay(result.error, "error");
  $("link-dialog").close();
  say(done, "success");
}

$("new-link").addEventListener("click", () => openDialog());
$("cancel").addEventListener("click", () => $("link-dialog").close());

$("link-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $("link-name").value.trim().toLowerCase();
  if (editingGroup) {
    return saveChange({ type: "describe", name, description: $("link-description").value }, `Saved go/${name}.`);
  }
  saveChange(
    {
      type: editing ? "update" : "add",
      name,
      url: $("link-url").value,
      description: $("link-description").value,
    },
    editing ? `Saved go/${name}.` : `Added go/${name}.`,
  );
});

// Asks once more before deleting, in the button itself.
$("delete-link").addEventListener("click", () => {
  if ($("delete-link").textContent !== "Confirm delete") {
    $("delete-link").textContent = "Confirm delete";
    return;
  }
  saveChange({ type: editingGroup ? "removeGroup" : "remove", name: editing }, `Deleted go/${editing}.`);
});

$("firefox-allow").addEventListener("click", async () => {
  // Must run before any await, or Firefox refuses to show the prompt.
  // Asks for the go/ and GitHub access too, so signing in doesn't prompt a second time.
  if (!(await api.permissions.request({ origins: [...origins, ...SEARCH_ORIGINS] }))) return;
  say("Done. Try typing go/golinks in the address bar.", "success");
  showView();
});

$("copy-pref").addEventListener("click", async () => {
  await navigator.clipboard.writeText(FIREFOX_PREF);
  $("copy-pref").textContent = "Copied";
});

$("firefox-done").addEventListener("click", async () => {
  await api.storage.local.set({ firefoxSetupDone: true });
  say("Done. Try typing go/golinks in the address bar.", "success");
  showView();
});

// Settings

for (const id of ["refresh", "refresh-more"]) {
  $(id).addEventListener("click", async (event) => {
    event.preventDefault();
    say("Checking GitHub…");
    const count = await loadRepos();
    if (count !== undefined) say(count ? "" : "Still no repos. Choose one on GitHub, then refresh.", "error");
  });
}

const SIGN_IN_BUTTONS = ["sign-in", "sign-in-again", "reauth-sign-in"];
for (const id of SIGN_IN_BUTTONS) $(id).addEventListener("click", signIn);

async function signIn() {
  // Must run before any await, or Firefox refuses to show the prompt.
  const allowed = api.permissions.request({ origins });
  if (location.hash !== "#settings") location.hash = "settings";
  if (!(await allowed)) return say("Git Go Links can't work without that access.", "error");
  for (const id of SIGN_IN_BUTTONS) $(id).disabled = true;
  // Show the code in whichever account card is showing.
  ($("signed-in").hidden ? $("signed-out") : $("account")).append($("device"));
  try {
    const reply = await deviceFlow();
    const res = await fetch("https://api.github.com/user", {
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${reply.access_token}` },
    });
    if (!res.ok) throw new Error(`GitHub sign-in failed: GitHub returned ${res.status}`);
    const { login } = await res.json();
    await api.storage.local.set({ auth: { ...tokenFields(reply), login } });
    say("");
    // Signing in again picks up syncing where it stopped.
    const { config } = await api.storage.local.get("config");
    if (config) api.runtime.sendMessage({ type: "sync" });
  } catch (e) {
    say(e.message, "error");
  } finally {
    for (const id of SIGN_IN_BUTTONS) $(id).disabled = false;
    $("device").hidden = true;
  }
}

$("sign-out").addEventListener("click", async () => {
  await api.storage.local.remove(["auth", "config", "links", "groups", "etag", "status"]);
  say("Signed out. To revoke access fully, remove Git Go Links from your GitHub settings under Applications.");
  render();
});

// GitHub's page for entering the code, opened beside this one so the code stays in view.
let githubWindow = null;

async function openBeside(url) {
  try {
    const current = await api.windows.getCurrent();
    const size = { url, type: "popup", width: 480, height: Math.min(760, current.height) };
    const place = { left: Math.max(current.left, current.left + current.width - 520), top: current.top + 60 };
    // Chrome refuses a position it thinks is mostly off-screen, so fall back to letting it choose.
    const opened = await api.windows.create({ ...size, ...place }).catch(() => api.windows.create(size));
    githubWindow = opened.id;
  } catch {
    // Firefox for Android has no windows, only tabs.
    api.tabs.create({ url });
  }
}

$("verify").addEventListener("click", (event) => {
  event.preventDefault();
  openBeside($("verify").href);
});

// GitHub's device flow: show a code, the person enters it on GitHub, and we poll for the token.
async function deviceFlow() {
  try {
    return await pollDeviceFlow();
  } finally {
    // Done with GitHub's page, whether approved or not.
    if (githubWindow !== null) api.windows.remove(githubWindow).catch(() => {});
    githubWindow = null;
  }
}

async function pollDeviceFlow() {
  const device = await oauthPost("/login/device/code", {});
  if (device.error) throw new Error(`GitHub sign-in failed: ${device.error_description ?? device.error}`);

  $("user-code").textContent = device.user_code;
  $("verify").href = device.verification_uri;
  $("device").hidden = false;
  await navigator.clipboard.writeText(device.user_code).catch(() => {});
  openBeside(device.verification_uri);

  let wait = device.interval * 1000;
  const deadline = Date.now() + device.expires_in * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, wait));
    const result = await oauthPost("/login/oauth/access_token", {
      device_code: device.device_code,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    });
    if (result.access_token) return result;
    if (result.error === "slow_down") wait = (result.interval ?? wait / 1000 + 5) * 1000;
    else if (result.error !== "authorization_pending") {
      throw new Error(`GitHub sign-in failed: ${result.error_description ?? result.error}`);
    }
  }
  throw new Error("The sign-in code expired. Try again.");
}

let loading = null;
function loadRepos() {
  loading ??= listRepos().finally(() => (loading = null));
  return loading;
}

async function listRepos() {
  const { config } = await api.storage.local.get("config");
  try {
    const installations = await allPages("/user/installations", "installations");
    const repos = [];
    for (const { id } of installations) {
      repos.push(...(await allPages(`/user/installations/${id}/repositories`, "repositories")));
    }
    repos.sort((a, b) => a.full_name.localeCompare(b.full_name));

    const select = $("repo");
    const keep = select.value || config?.repo;
    select.replaceChildren(
      ...repos.map((r) => new Option(r.full_name, r.full_name, false, r.full_name === keep)),
    );
    for (const [i, r] of repos.entries()) select.options[i].dataset.branch = r.default_branch;
    $("current").textContent = config
      ? `Syncing ${config.repo} (${config.branch} branch).`
      : repos.length
        ? "Pick a repo to start syncing your go links."
        : "Choose the repo for your go links. GitHub asks you to give the Git Go Links app access to it.";
    $("no-repos").hidden = repos.length > 0;
    $("has-repos").hidden = repos.length === 0;
    return repos.length;
  } catch (e) {
    sayError(e);
  }
}

// GitHub returns at most 100 items a page, so keep asking until a page comes back short.
async function allPages(path, key) {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = (await github(`${path}?per_page=100&page=${page}`))[key];
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

// Picking a repo with no links.json asks first, since setting it up commits to it.
let pendingRepo = null;

$("use").addEventListener("click", async () => {
  const option = $("repo").selectedOptions[0];
  const repo = option.value;
  const branch = option.dataset.branch;
  hideConfirm();
  $("use").disabled = true;
  say(`Checking ${repo}…`);
  try {
    const found = await inspectRepo(repo, branch);
    if (found.hasLinks) return await useRepo(repo, branch);
    say("");
    pendingRepo = { repo, branch, ...found };
    showConfirm(pendingRepo);
  } catch (e) {
    sayError(e);
  } finally {
    $("use").disabled = false;
  }
});

function showConfirm({ repo, branch, empty, hasReadme }) {
  const readme = hasReadme ? "" : " It'll add a short README too.";
  $("confirm").dataset.tone = empty ? "" : "warn";
  if (empty) {
    $("confirm-title").textContent = `Set up ${repo} for go links?`;
    $("confirm-text").textContent =
      `Git Go Links will add links.json, the file that holds your go links, with a few starter links.${readme}`;
    $("confirm-yes").textContent = "Set up repo";
    $("confirm-no").textContent = "Cancel";
  } else {
    $("confirm-title").textContent = `${repo} already has other files`;
    $("confirm-text").textContent =
      "It has no go links yet, so it might not be the repo you meant. If you use it, Git Go Links will add " +
      `links.json, the file that holds your go links, to its ${branch} branch.${readme}`;
    $("confirm-yes").textContent = "Use it anyway";
    $("confirm-no").textContent = "Choose another repo";
  }
  $("confirm").hidden = false;
  $("confirm-yes").focus();
}

function hideConfirm() {
  pendingRepo = null;
  $("confirm").hidden = true;
}

$("confirm-no").addEventListener("click", () => {
  hideConfirm();
  $("repo").focus();
});
$("repo").addEventListener("change", hideConfirm);

$("confirm-yes").addEventListener("click", async () => {
  const pending = pendingRepo;
  if (!pending) return;
  $("confirm-yes").disabled = true;
  say(`Setting up ${pending.repo}…`);
  try {
    await addStarterFiles(pending);
    hideConfirm();
    await useRepo(pending.repo, pending.branch);
  } catch (e) {
    sayError(e);
  } finally {
    $("confirm-yes").disabled = false;
  }
});

async function useRepo(repo, branch) {
  // Drop the old repo's links and ETag so the new one is fetched in full.
  await api.storage.local.set({ config: { repo, branch, path: "links.json" }, links: {}, groups: {}, etag: null });
  const status = await api.runtime.sendMessage({ type: "sync" });
  say(status.error ? "" : `Syncing ${repo}. Your links are ready.`, "success");
  loadRepos();
}

// What GitHub's new-repo form can add. A repo with anything else is probably in use for something else.
const STARTER_SAFE = /^(readme|license|licence|copying)(\.[\w.-]+)?$|^\.git(ignore|attributes)$/i;

// Looks at the top of the repo: whether it has links.json, a README, and anything beyond starter files.
async function inspectRepo(repo, branch) {
  // A brand-new repo has no branch yet; the first commit creates the default one.
  const hasBranch = await githubFetch(`/repos/${repo}/branches/${encodeURIComponent(branch)}`).then(
    () => true,
    (e) => (e.status === 404 ? false : Promise.reject(e)),
  );
  const root = hasBranch ? await github(`/repos/${repo}/contents/?ref=${encodeURIComponent(branch)}`) : [];
  const has = (name) => root.some((item) => item.type === "file" && item.name === name);
  return {
    hasBranch,
    hasLinks: has("links.json"),
    hasReadme: has("README.md"),
    empty: root.every((item) => item.type === "file" && STARTER_SAFE.test(item.name)),
  };
}

// Adds links.json with starter links, plus a README if the repo has none.
async function addStarterFiles({ repo, branch, hasBranch, hasReadme }) {
  const add = (path, text) =>
    putFile(repo, { path, text, branch: hasBranch ? branch : undefined, message: `Add ${path}` });
  const starter = {
    ...GUIDE_LINKS,
    links: { url: `https://github.com/${repo}/blob/${branch}/links.json`, description: "Add, change or remove go links" },
  };
  await add("links.json", `${JSON.stringify(starter, null, 2)}\n`);
  if (hasReadme) return;
  await add(
    "README.md",
    "# Git Go Links\n\n" +
      "This repo holds go links for the [Git Go Links extension](https://github.com/alaycock/git-go-links). " +
      "Each entry in `links.json` maps a name to a URL, or to a URL and description, so `go/name` opens it.\n\n" +
      "Add links from the extension, or edit `links.json` here.\n",
  );
}

// Status

// Whether the notice shows a sync error, which clears once a sync works again.
let syncError = false;

// The sign-in banner covers an expired sign-in, so errors saying so aren't repeated.
function sayError(e) {
  if (e.status !== 401) say(e.message, "error");
}

function say(text, tone = "info") {
  syncError = false;
  $("status").textContent = text;
  $("status").dataset.tone = tone;
}

$("sync-now").addEventListener("click", async () => {
  $("sync-now").disabled = true;
  $("sync-text").textContent = "Syncing…";
  await api.runtime.sendMessage({ type: "sync" });
  $("sync-now").disabled = false;
  showStatus();
});

async function showStatus() {
  const { status = {}, config, auth } = await api.storage.local.get(["status", "config", "auth"]);
  $("sync-now").hidden = !config;
  // Until a repo is chosen, the settings view already says what to do.
  const tone = !config ? "off" : status.error ? "error" : status.syncedAt ? "ok" : "off";
  $("sync-state").dataset.tone = tone;
  $("sync-text").textContent = {
    off: config ? "Not synced yet" : "Not set up",
    error: "Sync problem",
    ok: `Synced ${new Date(status.syncedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`,
  }[tone];
  $("sync-state").title = status.error ?? "";
  // The sign-in banner covers an expired sign-in.
  if (config && status.error && !auth?.expired) {
    say(status.error, "error");
    syncError = true;
  } else if (syncError) say("");
}
