// Firefox has promise-based APIs on `browser`; Chrome has them on `chrome`.
const api = globalThis.browser ?? chrome;
// The redirect rule puts everything after "go/" in the hash, e.g. "docs/setup?x=1".
const requested = decodeURIComponent(location.hash.slice(1));
const [, name, suffix] = requested.match(/^([^/?#]*)(.*)$/);

open();

async function open() {
  if (!name) return showIndex("All go links");

  let target = await lookup();
  if (!target) {
    // A link added in the last minute may not have synced yet.
    await api.runtime.sendMessage({ type: "sync" });
    target = await lookup();
  }
  if (target) location.replace(target);
  else showIndex(`No go link named "${name}"`);
}

const form = document.getElementById("add-form");
const nameInput = document.getElementById("name");
const urlInput = document.getElementById("url");
nameInput.value = name;
urlInput.value = new URLSearchParams(location.search).get("url") ?? "";
(name ? urlInput : nameInput).focus();

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = document.getElementById("add-status");
  status.textContent = "Saving to GitHub…";
  const added = nameInput.value.trim().toLowerCase();
  const result = await api.runtime.sendMessage({ type: "add", name: added, url: urlInput.value });
  if (result.error) return (status.textContent = result.error);
  // If you got here by opening go/<name>, carry on to it.
  if (added === name.toLowerCase()) return location.replace(withSuffix(result.url, suffix));
  status.textContent = `Added go/${added}.`;
  form.reset();
  showIndex(document.getElementById("heading").textContent);
});

async function lookup() {
  const { links = {} } = await api.storage.local.get("links");
  const url = links[name.toLowerCase()];
  return url && withSuffix(url, suffix);
}

// A {*} in the link takes whatever follows the name. Without one, go/docs/setup opens
// <docs URL>/setup, and go/docs?q=x adds q=x to its query.
function withSuffix(url, suffix) {
  if (url.includes("{*}")) return url.replaceAll("{*}", suffix.replace(/^\//, ""));
  if (!suffix || suffix === "/") return url;
  if (suffix.startsWith("?")) return url + (url.includes("?") ? "&" : "?") + suffix.slice(1);
  return url.replace(/\/$/, "") + suffix;
}

async function showIndex(heading) {
  const { links = {}, config, status = {} } = await api.storage.local.get(["links", "config", "status"]);
  document.getElementById("heading").textContent = heading;
  document.getElementById("message").textContent = status.error
    ? `Sync problem: ${status.error}`
    : `${Object.keys(links).length} links, synced ${status.syncedAt ? new Date(status.syncedAt).toLocaleString() : "never"}.`;

  if (config) {
    document.getElementById("edit").href =
      `https://github.com/${config.repo}/edit/${config.branch}/${config.path}`;
  }
  document.getElementById("actions").hidden = false;

  const body = document.querySelector("#links tbody");
  body.replaceChildren();
  for (const key of Object.keys(links).sort()) {
    const row = body.insertRow();
    row.insertCell().textContent = `go/${key}`;
    const a = document.createElement("a");
    a.href = a.textContent = links[key];
    row.insertCell().append(a);
  }
  document.getElementById("links").hidden = body.rows.length === 0;
}
