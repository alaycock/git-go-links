// Firefox has promise-based APIs on `browser`; Chrome has them on `chrome`.
const api = globalThis.browser ?? chrome;
const $ = (id) => document.getElementById(id);
// Firefox lets people withhold or revoke these, and redirects, sign-in and sync need all of them.
const origins = api.runtime.getManifest().host_permissions;

$("create").href = "https://github.com/new?name=go-links&visibility=private&description=Links%20for%20Git%20Go%20Links";
$("install").href = $("install-more").href = `https://github.com/apps/${GITHUB_APP.slug}/installations/new`;

render();
// Pick up a repo created or granted on GitHub when you come back to this tab.
window.addEventListener("focus", () => $("signed-in").hidden || loadRepos());
for (const id of ["refresh", "refresh-more"]) {
  $(id).addEventListener("click", async (event) => {
    event.preventDefault();
    say("Checking GitHub…");
    const count = await loadRepos();
    if (count !== undefined) say(count ? "" : "Still no repos. Choose one on GitHub, then refresh.");
  });
}

async function render() {
  const { auth, status } = await api.storage.local.get(["auth", "status"]);
  $("signed-out").hidden = !!auth;
  $("signed-in").hidden = !auth;
  if (auth) {
    $("login").textContent = auth.login;
    loadRepos();
  }
  if (!(await api.permissions.contains({ origins }))) {
    $("allow").hidden = false;
    return say("Git Go Links needs access to go/ addresses and GitHub.");
  }
  showStatus(status);
}

$("allow").addEventListener("click", async () => {
  if (await api.permissions.request({ origins })) location.reload();
});

$("sign-in").addEventListener("click", async () => {
  // Must run before any await, or Firefox refuses to show the prompt.
  if (!(await api.permissions.request({ origins }))) return say("Git Go Links can't work without that access.");
  $("sign-in").disabled = true;
  try {
    const token = await deviceFlow();
    const { login } = await github(token, "/user");
    await api.storage.local.set({ auth: { token, login } });
    say("");
    render();
  } catch (e) {
    say(e.message);
  } finally {
    $("sign-in").disabled = false;
    $("device").hidden = true;
  }
});

$("sign-out").addEventListener("click", async (event) => {
  event.preventDefault();
  await api.storage.local.remove(["auth", "config", "links", "etag", "status"]);
  say("Signed out. To revoke access fully, remove Git Go Links from your GitHub settings under Applications.");
  render();
});

// GitHub's device flow: show a code, the person enters it on GitHub, and we poll for the token.
async function deviceFlow() {
  const post = async (url, body) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new URLSearchParams({ client_id: GITHUB_APP.clientId, ...body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && !data.error) throw new Error(`GitHub sign-in failed: GitHub returned ${res.status}`);
    return data;
  };
  const device = await post("https://github.com/login/device/code", {});
  if (device.error) throw new Error(`GitHub sign-in failed: ${device.error_description ?? device.error}`);

  $("user-code").textContent = device.user_code;
  $("verify").href = device.verification_uri;
  $("device").hidden = false;
  await navigator.clipboard.writeText(device.user_code).catch(() => {});
  api.tabs.create({ url: device.verification_uri });

  let wait = device.interval * 1000;
  const deadline = Date.now() + device.expires_in * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, wait));
    const result = await post("https://github.com/login/oauth/access_token", {
      device_code: device.device_code,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    });
    if (result.access_token) return result.access_token;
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
  const { auth, config } = await api.storage.local.get(["auth", "config"]);
  try {
    const { installations } = await github(auth.token, "/user/installations?per_page=100");
    const repos = [];
    for (const { id } of installations) {
      const { repositories } = await github(auth.token, `/user/installations/${id}/repositories?per_page=100`);
      repos.push(...repositories);
    }
    repos.sort((a, b) => a.full_name.localeCompare(b.full_name));

    const select = $("repo");
    const keep = select.value || config?.repo;
    select.replaceChildren(
      ...repos.map((r) => new Option(r.full_name, r.full_name, false, r.full_name === keep)),
    );
    for (const [i, r] of repos.entries()) select.options[i].dataset.branch = r.default_branch;
    $("no-repos").hidden = repos.length > 0;
    $("has-repos").hidden = repos.length === 0;
    return repos.length;
  } catch (e) {
    say(e.message);
  }
}

$("use").addEventListener("click", async () => {
  const { auth } = await api.storage.local.get("auth");
  const option = $("repo").selectedOptions[0];
  const repo = option.value;
  const branch = option.dataset.branch;
  $("use").disabled = true;
  say(`Setting up ${repo}…`);
  try {
    await addStarterFiles(auth.token, repo, branch);
    // Drop the old repo's links and ETag so the new one is fetched in full.
    await api.storage.local.set({ config: { repo, branch, path: "links.json" }, links: {}, etag: null });
    showStatus(await api.runtime.sendMessage({ type: "sync" }));
  } catch (e) {
    say(e.message);
  } finally {
    $("use").disabled = false;
  }
});

// Sets up a repo that has no links.json: adds one with a starter link, plus a README if it has none.
async function addStarterFiles(token, repo, branch) {
  const found = (path) =>
    githubFetch(token, path).then(
      () => true,
      (e) => (e.status === 404 ? false : Promise.reject(e)),
    );
  // A brand-new repo has no branch yet; the first commit creates the default one.
  const hasBranch = await found(`/repos/${repo}/branches/${encodeURIComponent(branch)}`);
  const exists = async (path) =>
    hasBranch && found(`/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`);
  const add = (path, text) =>
    putFile(token, repo, { path, text, branch: hasBranch ? branch : undefined, message: `Add ${path}` });

  if (await exists("links.json")) return;
  const fileUrl = `https://github.com/${repo}/blob/${branch}/links.json`;
  await add("links.json", `${JSON.stringify({ links: fileUrl }, null, 2)}\n`);
  if (await exists("README.md")) return;
  await add(
    "README.md",
    "# Git Go Links\n\n" +
      "This repo holds go links for the [Git Go Links extension](https://github.com/alaycock/git-go-links). " +
      "Each entry in `links.json` maps a name to a URL, so `go/name` opens it.\n\n" +
      "Add links from the extension, or edit `links.json` here.\n",
  );
}

function say(text) {
  $("status").textContent = text;
}

async function showStatus(status) {
  const { links = {} } = await api.storage.local.get("links");
  if (!status) return say("");
  say(
    status.error ||
      `Synced ${Object.keys(links).length} links at ${new Date(status.syncedAt).toLocaleTimeString()}.`,
  );
}
