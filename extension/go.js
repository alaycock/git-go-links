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
    // The list comes first; adding is folded away below it and starts the name inside the group.
    $("add").before($("group"));
    $("add").open = false;
    $("add-title").textContent = `Add a link to go/${found.group}`;
    $("name").value = `${found.group}/`;
    $("add").hidden = !config;
    document.body.hidden = false;
    return;
  }

  missing = found;
  $("heading").textContent = `No go link named "${found.name}"`;
  const close = similarNames([...Object.keys(found.groups), ...Object.keys(found.links)], found.name.toLowerCase());
  $("did-you-mean").append(
    ...close.flatMap((name, i) => {
      const link = document.createElement("a");
      link.href = `go.html#${encodeURI(name + found.suffix)}`;
      link.textContent = `go/${name}${found.suffix}`;
      return [i === 0 ? "" : i === close.length - 1 ? " or " : ", ", link];
    }),
    "?",
  );
  $("did-you-mean").hidden = !close.length;
  $("name").value = found.name;
  $("setup").hidden = !!config;
  $("add").hidden = !config;
  if (found.parent) showGroup(found, found.parent, `Everything in go/${found.parent}`);
  document.body.hidden = false;
  if (config) $("url").focus();
}

$("guide").href = GUIDE_LINKS.install.url;

$("add").addEventListener("toggle", () => $("add").open && $("url").focus());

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

// A {*} in the link takes whatever follows the name, and {1}, {2}… take its parts one by one. Without
// either, go/docs/setup opens <docs URL>/setup, and go/docs?q=x adds q=x to its query.
function withSuffix(url, suffix) {
  if (url.includes("{*}")) return url.replaceAll("{*}", suffix.replace(/^\//, ""));
  if (/\{\d+(:[^}]*)?\}/.test(url)) return withParts(url, suffix);
  if (!suffix || suffix === "/") return url;
  if (suffix.startsWith("?")) return url + (url.includes("?") ? "&" : "?") + suffix.slice(1);
  return url.replace(/\/$/, "") + suffix;
}

// Fills {1}, {2}… with the parts after the name; {1:main} falls back to main. With fewer parts than
// variables, defaults are kept from the left so the parts fill the rest, and the last variable takes any
// extra parts, slashes and all. A query or fragment goes on the end.
function withParts(url, suffix) {
  const [, path, end] = suffix.match(/^([^?#]*)(.*)$/);
  const parts = path.split("/").filter(Boolean);
  const variables = new Map([...url.matchAll(/\{(\d+)(?::([^}]*))?\}/g)].map((m) => [Number(m[1]), m[2]]));
  const numbers = [...variables.keys()].sort((a, b) => a - b);
  let skip = Math.max(0, numbers.length - parts.length);
  const values = {};
  for (const n of numbers) {
    const fallback = variables.get(n);
    if (skip && fallback !== undefined) skip--, (values[n] = fallback);
    else values[n] = parts.shift() ?? fallback ?? "";
  }
  if (parts.length) values[numbers.at(-1)] += `/${parts.join("/")}`;
  return withSuffix(url.replace(/\{(\d+)(?::[^}]*)?\}/g, (_, n) => values[n]), end);
}

// Names close to a missing one, closest first, for "Did you mean". Counts a swapped pair of letters as one typo.
function similarNames(names, name) {
  const limit = name.length <= 3 ? 1 : name.length <= 7 ? 2 : 3;
  return names
    .map((other) => ({ other, distance: typos(name, other) }))
    .filter(({ distance }) => distance <= limit)
    .sort((a, b) => a.distance - b.distance || a.other.localeCompare(b.other))
    .slice(0, 5)
    .map(({ other }) => other);
}

function typos(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
