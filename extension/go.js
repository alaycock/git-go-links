// Firefox has promise-based APIs on `browser`; Chrome has them on `chrome`.
const api = globalThis.browser ?? chrome;
const $ = (id) => document.getElementById(id);
// The redirect rule puts everything after "go/" in the hash, e.g. "docs/setup?x=1".
const requested = decodeURIComponent(location.hash.slice(1));
const [, name, suffix] = requested.match(/^([^/?#]*)(.*)$/);

open();

async function open() {
  if (!name) return location.replace("options.html");

  let target = await lookup();
  if (!target) {
    // A link added in the last minute may not have synced yet.
    await api.runtime.sendMessage({ type: "sync" });
    target = await lookup();
  }
  if (target) return location.replace(target);

  const { config } = await api.storage.local.get("config");
  $("heading").textContent = `No go link named "${name}"`;
  $("setup").hidden = !!config;
  $("add").hidden = !config;
  document.body.hidden = false;
  if (config) $("url").focus();
}

$("name").value = name;
$("guide").href = GUIDE_LINKS.install.url;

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
  // If you got here by opening go/<name>, carry on to it.
  if (added === name.toLowerCase()) return location.replace(withSuffix(result.url, suffix));
  say(`Added go/${added}.`, "success");
  event.target.reset();
});

// Before setup, only the built-in guides work.
async function lookup() {
  const { links = {}, config } = await api.storage.local.get(["links", "config"]);
  const url = (config ? links : GUIDE_LINKS)[name.toLowerCase()]?.url;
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
