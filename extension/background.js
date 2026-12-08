// Firefox has promise-based APIs on `browser`; Chrome has them on `chrome`.
const api = globalThis.browser ?? chrome;
const IS_FIREFOX = location.protocol === "moz-extension:";
// Polling is cheap: GitHub doesn't count a 304 (unchanged) reply against the rate limit.
const SYNC_MINUTES = 1;
const GO_PAGE = api.runtime.getURL("go.html");

api.runtime.onInstalled.addListener(setup);
api.runtime.onStartup.addListener(setup);
api.alarms.onAlarm.addListener(() => sync());
api.action.onClicked.addListener(() => api.tabs.create({ url: GO_PAGE }));

api.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type === "sync") {
    sync().then(reply);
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
  const { config, etag } = await api.storage.local.get(["config", "etag"]);
  if (!config?.token) return setStatus({ error: "Not set up yet. Open the extension's options." });

  const url =
    `https://api.github.com/repos/${config.repo}/contents/${config.path}` +
    `?ref=${encodeURIComponent(config.branch)}`;
  try {
    const res = await fetch(url, {
      cache: "no-store",
      headers: {
        Accept: "application/vnd.github.raw+json",
        Authorization: `Bearer ${config.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(etag && { "If-None-Match": etag }),
      },
    });
    if (res.status === 304) return setStatus({ syncedAt: Date.now(), error: null });
    if (!res.ok) throw new Error(`GitHub returned ${res.status} for ${config.repo}/${config.path}`);

    const links = parseLinks(await res.text());
    await api.storage.local.set({ links, etag: res.headers.get("ETag") });
    return setStatus({ syncedAt: Date.now(), error: null });
  } catch (e) {
    // Keep the last good links so a bad edit or outage doesn't break every go link.
    return setStatus({ error: e.message });
  }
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
