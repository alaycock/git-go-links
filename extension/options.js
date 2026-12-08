// Firefox has promise-based APIs on `browser`; Chrome has them on `chrome`.
const api = globalThis.browser ?? chrome;
const fields = ["repo", "branch", "path", "token"];
const form = document.getElementById("form");
// Firefox lets people withhold or revoke these, and redirects and sync need all of them.
const origins = api.runtime.getManifest().host_permissions;

api.storage.local.get(["config", "status"]).then(async ({ config, status }) => {
  if (config) for (const f of fields) form.elements[f].value = config[f];
  if (!(await api.permissions.contains({ origins }))) {
    showStatus({ error: "Go links needs access to go/ addresses and GitHub. Save to allow it." });
  } else showStatus(status);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  // Must run before any await, or Firefox refuses to show the prompt.
  if (!(await api.permissions.request({ origins }))) {
    return showStatus({ error: "Go links can't work without that access." });
  }
  const config = Object.fromEntries(fields.map((f) => [f, form.elements[f].value.trim()]));
  // Drop the old ETag so a different repo or file is fetched in full.
  await api.storage.local.set({ config, etag: null });
  showStatus({ error: "Syncing…" });
  showStatus(await api.runtime.sendMessage({ type: "sync" }));
});

async function showStatus(status) {
  const { links = {} } = await api.storage.local.get("links");
  document.getElementById("status").textContent = !status
    ? ""
    : status.error
      ? status.error
      : `Synced ${Object.keys(links).length} links at ${new Date(status.syncedAt).toLocaleTimeString()}.`;
}
