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
  if (reason !== "install") return;
  // Chrome treats go/name as an address once it has visited the go host, so open settings through it.
  // Firefox doesn't learn from visits; its settings page explains the one-time setup instead.
  if (IS_FIREFOX) api.runtime.openOptionsPage();
  else api.tabs.create({ url: "http://go/" });
});
api.runtime.onStartup.addListener(setup);
api.alarms.onAlarm.addListener(() => sync());
// The toolbar button opens the links page's add dialog with the current page's address filled in.
api.action.onClicked.addListener((tab) => {
  const current = /^https?:/.test(tab?.url ?? "") ? `?url=${encodeURIComponent(tab.url)}` : "";
  api.tabs.create({ url: api.runtime.getURL("options.html") + current });
});

const actions = {
  sync: () => sync(),
  add: (msg) => addLink(msg.name, msg.url, msg.description),
  update: (msg) => updateLink(msg.name, msg.url, msg.description),
  remove: (msg) => removeLink(msg.name),
  describe: (msg) => describeGroup(msg.name, msg.description),
  removeGroup: (msg) => removeGroup(msg.name),
};
api.runtime.onMessage.addListener((msg, _sender, reply) => {
  const action = actions[msg.type];
  if (!action) return;
  action(msg).then(reply, (e) => reply({ error: e.message }));
  return true;
});

async function setup() {
  // Fetch the file in full after an install, update or restart, so stored links match this version's format.
  await api.storage.local.remove("etag");
  await installRedirectRules();
  await api.alarms.create("sync", { periodInMinutes: SYNC_MINUTES });
  await sync();
}

// Firefox's Google, Bing and DuckDuckGo searches, with q=go%2F<rest> anywhere in the query string.
const SEARCH_FILTER =
  "^https://(?:www\\.google\\.com/search|www\\.bing\\.com/search|duckduckgo\\.com/)\\?(?:.*&)?q=go%2F([^&]*).*$";

// Sends go/<anything> to go.html, which looks the name up.
// Firefox searches a typed go/name instead of opening it unless about:config says otherwise, so there a
// search for go/name is caught too. That rule only fires once the person grants the optional search access.
async function installRedirectRules() {
  const redirect = (id, regexFilter) => ({
    id,
    priority: 1,
    action: { type: "redirect", redirect: { regexSubstitution: `${GO_PAGE}#\\1` } },
    condition: { regexFilter, resourceTypes: ["main_frame"] },
  });
  const rules = [redirect(1, "^https?://go/(.*)$")];
  if (IS_FIREFOX) rules.push(redirect(2, SEARCH_FILTER));
  // Replace every existing rule, including ones older versions added.
  const existing = await api.declarativeNetRequest.getDynamicRules();
  await api.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((rule) => rule.id),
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
      `/repos/${config.repo}/contents/${config.path}?ref=${encodeURIComponent(config.branch)}`,
      { headers: { Accept: "application/vnd.github.raw+json", ...(etag && { "If-None-Match": etag }) } },
    );
    if (res.status === 304) return setStatus({ syncedAt: Date.now(), error: null });

    await api.storage.local.set({ ...toStore(parseLinks(await res.text())), etag: res.headers.get("ETag") });
    return setStatus({ syncedAt: Date.now(), error: null });
  } catch (e) {
    // Keep the last good links so a bad edit or outage doesn't break every go link.
    return setStatus({ error: e.message });
  }
}

async function addLink(name, url, description) {
  ({ name, url, description } = checkLink(name, url, description));
  await changeLinks((data) => {
    const parts = name.split("/");
    const last = parts.pop();
    // Groups along the way are made as needed, but a name that's already a link can't hold others.
    let map = data;
    for (let i = 0; i < parts.length; i++) {
      const key = findKey(map, parts[i]);
      if (key === undefined) {
        map[parts[i]] = { links: {} };
        map = map[parts[i]].links;
      } else if (isGroup(map[key])) {
        map = map[key].links;
      } else if (isLink(map[key])) {
        throw new Error(`go/${parts.slice(0, i + 1).join("/")} is a link, so it can't hold other links. Pick another name.`);
      } else {
        throw new Error(`go/${parts.slice(0, i + 1).join("/")} is already in links.json. Pick another name.`);
      }
    }
    const taken = findKey(map, last);
    if (taken !== undefined && isGroup(map[taken])) {
      throw new Error(`go/${name} is a group. Add your link inside it, like go/${name}/something.`);
    }
    if (taken !== undefined && isLink(map[taken])) {
      throw new Error(`go/${name} already points to ${map[taken].url ?? map[taken]}. Edit it in the list instead.`);
    }
    if (taken !== undefined) throw new Error(`go/${name} is already in links.json. Pick another name.`);
    map[last] = entry(url, description);
    return `Add go/${name}`;
  });
  return { url };
}

async function updateLink(name, url, description) {
  ({ name, url, description } = checkLink(name, url, description));
  await changeLinks((data) => {
    const found = locate(data, name);
    if (!found || isGroup(found.map[found.key])) throw new Error(`go/${name} was removed. Add it again instead.`);
    found.map[found.key] = entry(url, description, found.map[found.key]);
    return `Update go/${name}`;
  });
  return { url };
}

async function removeLink(name) {
  name = name.trim().toLowerCase();
  await changeLinks((data) => {
    const found = locate(data, name);
    if (!found || isGroup(found.map[found.key])) return null;
    delete found.map[found.key];
    pruneGroups(data, name);
    return `Remove go/${name}`;
  });
  return {};
}

// Sets or clears a group's description, like "Links for the payments team".
async function describeGroup(name, description = "") {
  name = name.trim().toLowerCase();
  description = description.trim();
  await changeLinks((data) => {
    const found = locate(data, name);
    if (!found || !isGroup(found.map[found.key])) throw new Error(`go/${name} isn't a group anymore.`);
    const group = found.map[found.key];
    if ((group.description ?? "") === description) return null;
    // Keep "description" first and "links" last so the file reads top-down, and anything else in between.
    const { description: _, links, ...rest } = group;
    found.map[found.key] = { ...(description && { description }), ...rest, links };
    return `Describe go/${name}`;
  });
  return {};
}

// Only an empty group can be removed, so a slip can't take a whole group's links with it.
async function removeGroup(name) {
  name = name.trim().toLowerCase();
  await changeLinks((data) => {
    const found = locate(data, name);
    if (!found || !isGroup(found.map[found.key])) return null;
    if (Object.keys(found.map[found.key].links).length) throw new Error(`go/${name} still has links. Remove them first.`);
    delete found.map[found.key];
    pruneGroups(data, name);
    return `Remove go/${name}`;
  });
  return {};
}

function checkLink(name, url, description = "") {
  name = name.trim().toLowerCase();
  url = url.trim();
  description = description.trim();
  // A slash puts the link in a group: "payments/slack" is listed at go/payments.
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(name)) {
    throw new Error("Names can use letters, numbers, dots, dashes and underscores, with / to group them.");
  }
  if (!/^https?:\/\//i.test(url)) throw new Error("The link must start with http:// or https://.");
  return { name, url, description };
}

// A link as it's saved: just the URL when that's all there is. Fields this version doesn't know, perhaps
// added by a newer version, are kept.
function entry(url, description, old) {
  const { url: _, description: __, ...rest } = isMap(old) ? old : {};
  const saved = { url, ...(description && { description }), ...rest };
  return Object.keys(saved).length === 1 ? url : saved;
}
const isMap = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const isGroup = (value) => isMap(value) && "links" in value;
const isLink = (value) => typeof value === "string" || (isMap(value) && "url" in value);
const findKey = (map, part) => Object.keys(map).find((key) => key.toLowerCase() === part);

// Finds a name in the nested file: { map, key } holds it, or undefined if it isn't there.
function locate(data, name) {
  const parts = name.split("/");
  let map = data;
  for (let i = 0; i < parts.length; i++) {
    const key = findKey(map, parts[i]);
    if (key === undefined) return undefined;
    if (i === parts.length - 1) return { map, key };
    if (!isGroup(map[key])) return undefined;
    map = map[key].links;
  }
}

// After a removal, drops groups along the name that are left empty, unless they hold anything else, like a
// description.
function pruneGroups(data, name) {
  const parts = name.split("/");
  for (let n = parts.length - 1; n > 0; n--) {
    const found = locate(data, parts.slice(0, n).join("/"));
    const group = found && found.map[found.key];
    if (!isGroup(group) || Object.keys(group.links).length || Object.keys(group).length > 1) return;
    delete found.map[found.key];
  }
}

// Commits a change to links.json straight to the configured branch, as the signed-in person.
// `edit` changes the file's links in place and returns the commit message, or null to change nothing.
async function changeLinks(edit) {
  const { auth, config } = await api.storage.local.get(["auth", "config"]);
  if (!auth?.token || !config) throw new Error(NOT_SET_UP);

  let lastSha;
  for (let attempt = 0; attempt < 3; attempt++) {
    const file = await github(
      `/repos/${config.repo}/contents/${config.path}?ref=${encodeURIComponent(config.branch)}`,
    );
    const text = decodeContent(file.content);
    // Don't build on a broken file, or one in a format this version might get wrong.
    if (parseLinks(text).newer) throw new Error(NEWER_FORMAT);
    const data = JSON.parse(text);
    const message = edit(data.links);
    if (!message) return;
    try {
      await putFile(config.repo, {
        path: config.path,
        text: `${JSON.stringify(data, null, 2)}\n`,
        sha: file.sha,
        branch: config.branch,
        message,
      });
    } catch (e) {
      if (e.status === 403) throw new Error(`You don't have write access to ${config.repo}.`);
      // 409 usually means someone else changed the file since we read it, so read it again.
      if (e.status === 409 && file.sha !== lastSha) {
        lastSha = file.sha;
        continue;
      }
      // A refusal that isn't a stale file comes from a branch rule, like requiring pull requests.
      if (e.status === 409 || (e.status === 422 && /protected|rule/i.test(e.message))) {
        throw new Error(
          `GitHub won't let the extension save to the ${config.branch} branch of ${config.repo}, ` +
            "usually because it requires pull requests. Ask a repo admin to allow direct changes " +
            `to ${config.path}, or edit it on GitHub. (${e.message})`,
        );
      }
      throw e;
    }
    // Use the change right away; the next sync fetches the whole file again.
    await api.storage.local.set({ ...toStore(parseLinks(JSON.stringify(data))), etag: null });
    sync();
    return;
  }
  throw new Error("The links file kept changing while saving. Try again.");
}

// links.json looks like { "version": 1, "links": { ... } }. Each entry in links is a link, either a URL or
// { "url": ..., "description": ... }, or a group, { "description": ..., "links": { ... } }, and groups nest.
//
// Teammates won't all have the same version of the extension, so the format grows without breaking older ones:
// - Fields and top-level keys a version doesn't know are ignored, and kept when it edits the entry.
// - Entries it can't read are skipped and listed, and the rest still work.
// - "version" goes up only for a change older versions would get wrong, not just miss. A version that sees a
//   higher number still opens what it can, but won't edit the file.
const FORMAT = 1;
const NEWER_FORMAT =
  "Your team's links.json was saved by a newer version of Git Go Links. Update the extension to change links.";

// Returns flat maps, links, name -> { url, description }, and groups, name -> { description }, with nested
// names joined by slashes, like "payments/slack". Also skipped, [{ name, reason }], and newer, true when the
// file is in a format past this version's. Throws only when nothing in the file can be trusted.
function parseLinks(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`links.json isn't valid JSON: ${e.message}`);
  }
  if (!isMap(data) || !("version" in data)) {
    throw new Error('links.json needs to look like { "version": 1, "links": { ... } }, with your links inside "links".');
  }
  if (!Number.isInteger(data.version) || data.version < 1) {
    throw new Error(`links.json has version ${JSON.stringify(data.version)}, but it should be a whole number, like 1.`);
  }
  if (!isMap(data.links)) throw new Error('links.json needs its links in "links", as an object of name to URL.');

  const links = {};
  const groups = {};
  const skipped = [];
  (function read(map, prefix) {
    for (const [key, value] of Object.entries(map)) {
      const shown = prefix + key;
      const name = shown.toLowerCase();
      const skip = (reason) => skipped.push({ name: shown, reason });
      if (!/^[\w.-]+$/.test(key)) {
        skip("Names can only use letters, numbers, dots, dashes and underscores. Nest it in a group for a slash.");
      } else if (name in links || name in groups) {
        skip("It's in links.json twice, ignoring case.");
      } else if (isGroup(value)) {
        if ("url" in value) skip("It has both a url and links. It can be a link or a group, not both.");
        else if (!isMap(value.links)) skip("Its links need to be an object of name to URL.");
        else {
          groups[name] = { description: asText(value.description) };
          read(value.links, `${shown}/`);
        }
      } else if (!isLink(value)) {
        skip(isMap(value) ? "This version of Git Go Links doesn't know this kind of entry. Update it to use this." : "It needs to be a URL.");
      } else {
        const url = typeof value === "string" ? value : value.url;
        if (typeof url === "string" && /^https?:\/\//i.test(url)) {
          links[name] = { url, description: isMap(value) ? asText(value.description) : "" };
        } else skip("It needs to point to an http:// or https:// URL.");
      }
    }
  })(data.links, "");
  return { links, groups, skipped, newer: data.version > FORMAT };
}

// A description that isn't text, perhaps from a newer version, is left out rather than refused.
const asText = (value) => (typeof value === "string" ? value : "");

// What the pages read: links and groups to open, plus what was left out and why.
const toStore = ({ links, groups, skipped, newer }) => ({ links, groups, skipped, newerFormat: newer });

async function setStatus(change) {
  const { status } = await api.storage.local.get("status");
  const next = { ...status, ...change };
  await api.storage.local.set({ status: next });
  return next;
}

api.omnibox.onInputChanged.addListener(async (text, suggest) => {
  const { links = {}, groups = {} } = await api.storage.local.get(["links", "groups"]);
  const query = text.trim().toLowerCase();
  // Chrome reads the description as XML; Firefox shows it as plain text.
  const xml = (s) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const detail = (name) =>
    links[name] ? links[name].description || links[name].url : groups[name].description || "Group of links";
  const describe = (name) =>
    IS_FIREFOX ? `${name}  ${detail(name)}` : `${xml(name)} <dim>${xml(detail(name))}</dim>`;
  suggest(
    [...Object.keys(groups), ...Object.keys(links)]
      .filter((name) => name.includes(query))
      .sort()
      .slice(0, 8)
      .map((name) => ({ content: name, description: describe(name) })),
  );
});

api.omnibox.onInputEntered.addListener((text, disposition) => {
  const url = `${GO_PAGE}#${encodeURIComponent(text.trim())}`;
  if (disposition === "currentTab") api.tabs.update({ url });
  else api.tabs.create({ url, active: disposition === "newForegroundTab" });
});
