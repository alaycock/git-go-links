// Chrome runs this as a service worker and needs the import; Firefox loads github.js first itself.
if (typeof importScripts === "function") importScripts("github.js");

// Firefox has promise-based APIs on `browser`; Chrome has them on `chrome`.
const api = globalThis.browser ?? chrome;
const IS_FIREFOX = location.protocol === "moz-extension:";
// Polling is cheap: GitHub doesn't count a 304 (unchanged) reply against the rate limit.
const SYNC_MINUTES = 1;
const GO_PAGE = api.runtime.getURL("go.html");
const NOT_SET_UP = "Not set up yet. Open the extension's settings.";

api.runtime.onInstalled.addListener(async ({ reason }) => {
  await setup();
  if (reason === "install") api.runtime.openOptionsPage();
});
api.runtime.onStartup.addListener(setup);
api.alarms.onAlarm.addListener(() => sync());
// The toolbar button opens the add form with the current page's address filled in.
api.action.onClicked.addListener((tab) => {
  const current = /^https?:/.test(tab?.url ?? "") ? `?url=${encodeURIComponent(tab.url)}` : "";
  api.tabs.create({ url: GO_PAGE + current });
});

api.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type === "sync") {
    sync().then(reply);
    return true;
  }
  if (msg.type === "add") {
    addLink(msg.name, msg.url).then(reply, (e) => reply({ error: e.message }));
    return true;
  }
});

async function setup() {
  await installRedirectRules();
  await api.alarms.create("sync", { periodInMinutes: SYNC_MINUTES });
  await sync();
}

// Sends go/<anything> to go.html, which looks the name up. Browsers sometimes search a typed
// "go/name" instead of opening it, so a Google search for it is caught too.
async function installRedirectRules() {
  const redirect = (id, regexFilter) => ({
    id,
    priority: 1,
    action: { type: "redirect", redirect: { regexSubstitution: `${GO_PAGE}#\\1` } },
    condition: { regexFilter, resourceTypes: ["main_frame"] },
  });
  const rules = [
    redirect(1, "^https?://go/(.*)$"),
    redirect(2, "^https://www\\.google\\.com/search\\?(?:.*&)?q=go%2F([^&]*).*$"),
  ];
  await api.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: rules.map((r) => r.id),
    addRules: rules,
  });
}

let inflight = null;
function sync() {
  inflight ??= fetchLinks().finally(() => (inflight = null));
  return inflight;
}

async function fetchLinks() {
  const { auth, config, etag } = await api.storage.local.get(["auth", "config", "etag"]);
  if (!auth?.token || !config) return setStatus({ error: NOT_SET_UP });

  try {
    const res = await githubFetch(
      auth.token,
      `/repos/${config.repo}/contents/${config.path}?ref=${encodeURIComponent(config.branch)}`,
      { headers: { Accept: "application/vnd.github.raw+json", ...(etag && { "If-None-Match": etag }) } },
    );
    if (res.status === 304) return setStatus({ syncedAt: Date.now(), error: null });

    const links = parseLinks(await res.text());
    await api.storage.local.set({ links, etag: res.headers.get("ETag") });
    return setStatus({ syncedAt: Date.now(), error: null });
  } catch (e) {
    // Keep the last good links so a bad edit or outage doesn't break every go link.
    return setStatus({ error: e.message });
  }
}

// Commits the new link straight to the configured branch, as the signed-in person.
async function addLink(name, url) {
  const { auth, config } = await api.storage.local.get(["auth", "config"]);
  if (!auth?.token || !config) throw new Error(NOT_SET_UP);
  name = name.trim().toLowerCase();
  url = url.trim();
  if (!/^[\w.-]+$/.test(name)) throw new Error("Names can use letters, numbers, dots, dashes and underscores.");
  if (!/^https?:\/\//i.test(url)) throw new Error("The link must start with http:// or https://.");

  let lastSha;
  for (let attempt = 0; attempt < 3; attempt++) {
    const file = await github(
      auth.token,
      `/repos/${config.repo}/contents/${config.path}?ref=${encodeURIComponent(config.branch)}`,
    );
    const text = decodeContent(file.content);
    parseLinks(text); // Don't build on a broken file.
    const data = JSON.parse(text);
    const taken = Object.keys(data).find((key) => key.toLowerCase() === name);
    if (taken) throw new Error(`go/${name} already points to ${data[taken]}. Change it on GitHub.`);

    data[name] = url;
    try {
      await putFile(auth.token, config.repo, {
        path: config.path,
        text: `${JSON.stringify(data, null, 2)}\n`,
        sha: file.sha,
        branch: config.branch,
        message: `Add go/${name}`,
      });
    } catch (e) {
      if (e.status === 403) throw new Error(`You don't have write access to ${config.repo}.`);
      // 409 usually means someone else changed the file since we read it, so read it again.
      // If the file hasn't changed, the 409 has another cause, like branch protection.
      if (e.status !== 409 || file.sha === lastSha) throw e;
      lastSha = file.sha;
      continue;
    }
    // Use the link right away; the next sync fetches the whole file again.
    await api.storage.local.set({ links: parseLinks(JSON.stringify(data)), etag: null });
    sync();
    return { url };
  }
  throw new Error("The links file kept changing while saving. Try again.");
}

function parseLinks(text) {
  const data = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("links.json must be an object of name to URL");
  }
  const links = {};
  for (const [name, url] of Object.entries(data)) {
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
      throw new Error(`"${name}" must point to an http(s) URL`);
    }
    links[name.toLowerCase()] = url;
  }
  return links;
}

async function setStatus(change) {
  const { status } = await api.storage.local.get("status");
  const next = { ...status, ...change };
  await api.storage.local.set({ status: next });
  return next;
}

api.omnibox.onInputChanged.addListener(async (text, suggest) => {
  const { links = {} } = await api.storage.local.get("links");
  const query = text.trim().toLowerCase();
  // Chrome reads the description as XML; Firefox shows it as plain text.
  const xml = (s) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const describe = (name) =>
    IS_FIREFOX ? `${name}  ${links[name]}` : `${xml(name)} <dim>${xml(links[name])}</dim>`;
  suggest(
    Object.keys(links)
      .filter((name) => name.includes(query))
      .slice(0, 8)
      .map((name) => ({ content: name, description: describe(name) })),
  );
});

api.omnibox.onInputEntered.addListener((text, disposition) => {
  const url = `${GO_PAGE}#${encodeURIComponent(text.trim())}`;
  if (disposition === "currentTab") api.tabs.update({ url });
  else api.tabs.create({ url, active: disposition === "newForegroundTab" });
});
