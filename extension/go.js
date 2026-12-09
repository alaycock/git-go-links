// Firefox has promise-based APIs on `browser`; Chrome has them on `chrome`.
const api = globalThis.browser ?? chrome;
const $ = (id) => document.getElementById(id);
// The redirect rule puts everything after "go/" in the hash, e.g. "docs/setup?x=1".
const requested = decodeURIComponent(location.hash.slice(1));

// Set when there's no link, so adding one can carry on to it.
let missing = null;

open();
// Group pages link to other groups on this same page, so a new hash means a new lookup.
window.addEventListener("hashchange", () => location.reload());

async function open() {
  if (!/^[^?#]*[^/?#]/.test(requested)) return location.replace("options.html");

  let found = await lookup();
  if (!found.url && found.group === undefined) {
    // A link added in the last minute may not have synced yet.
    await api.runtime.sendMessage({ type: "sync" });
    found = await lookup();
  }
  if (found.url) return location.replace(found.url);

  const { config } = await api.storage.local.get("config");
  if (found.group !== undefined) {
    const { description } = found.groups[found.group];
    document.title = `go/${found.group} · Git Go Links`;
    $("heading").textContent = `go/${found.group}`;
    $("subheading").textContent = description;
    $("subheading").hidden = !description;
    showGroup(found, found.group, "");
    // The list comes first; adding folds away below it and starts the name inside the group.
    $("add-open-row").before($("group"));
    $("add-title").textContent = $("add-open").textContent = `Add a link to go/${found.group}`;
    $("name").value = `${found.group}/`;
    $("add-open-row").hidden = !config;
    document.body.hidden = false;
    return;
  }

  missing = found;
  $("heading").textContent = `No go link named "${found.name}"`;
  $("name").value = found.name;
  $("setup").hidden = !!config;
  $("add").hidden = !config;
  if (found.parent) showGroup(found, found.parent, `Everything in go/${found.parent}`);
  document.body.hidden = false;
  if (config) $("url").focus();
}

$("guide").href = GUIDE_LINKS.install.url;

$("add-open").addEventListener("click", () => {
  $("add-open-row").hidden = true;
  $("add").hidden = false;
  $("url").focus();
});

$("add-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const say = (text, tone) => (($("add-status").textContent = text), ($("add-status").dataset.tone = tone));
  const button = event.target.querySelector("button");
  say("Saving to GitHub…", "info");
  button.disabled = true;
  const added = $("name").value.trim().toLowerCase();
  const result = await api.runtime.sendMessage({
    type: "add",
    name: added,
    url: $("url").value,
    description: $("description").value,
  });
  button.disabled = false;
  if (result.error) return say(result.error, "error");
  // If you got here by opening go/<name>, carry on to it. On a group page, show the list with the new link.
  if (added === missing?.name.toLowerCase()) return location.replace(withSuffix(result.url, missing.suffix));
  if (!missing) return location.reload();
  say(`Added go/${added}.`, "success");
  event.target.reset();
});

// Before setup, only the built-in guides work.
async function lookup() {
  const stored = await api.storage.local.get(["links", "groups", "config"]);
  const links = stored.config ? (stored.links ?? {}) : GUIDE_LINKS;
  const groups = stored.config ? (stored.groups ?? {}) : {};
  return { links, groups, ...resolve(links, groups, requested) };
}

// Works out what go/<requested> means by walking its parts: groups lead further in, and the first link
// found opens, with whatever follows passed on to it. Returns { url } to open, { group } to list, or a
// miss, { name, suffix, parent }, where parent is the group it would go in.
function resolve(links, groups, requested) {
  const [, path, rest] = requested.match(/^([^?#]*)(.*)$/);
  const trimmed = path.replace(/\/+$/, "");
  const parts = trimmed.split("/");
  const name = (n) => parts.slice(0, n).join("/").toLowerCase();
  // What follows the first n parts.
  const tail = (n) => (n < parts.length ? `/${parts.slice(n).join("/")}` : "") + path.slice(trimmed.length) + rest;
  for (let n = 1; n <= parts.length; n++) {
    if (links[name(n)]) return { url: withSuffix(links[name(n)].url, tail(n)) };
    if (!groups[name(n)]) return { name: name(n), suffix: tail(n), parent: n > 1 ? name(n - 1) : undefined };
  }
  return { group: name(parts.length) };
}

// Lists everything in a group as an indented tree, named relative to the group.
function showGroup({ links, groups }, group, title) {
  $("group-title").textContent = title;
  $("group-title").hidden = !title;
  $("group-links").tBodies[0].replaceChildren(...treeRows(links, groups, group).map((item) => treeRow(item)));
  $("group").hidden = false;
}

// A {*} in the link takes whatever follows the name. Without one, go/docs/setup opens
// <docs URL>/setup, and go/docs?q=x adds q=x to its query.
function withSuffix(url, suffix) {
  if (url.includes("{*}")) return url.replaceAll("{*}", suffix.replace(/^\//, ""));
  if (!suffix || suffix === "/") return url;
  if (suffix.startsWith("?")) return url + (url.includes("?") ? "&" : "?") + suffix.slice(1);
  return url.replace(/\/$/, "") + suffix;
}
