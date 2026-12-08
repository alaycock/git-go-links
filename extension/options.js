const fields = ["repo", "branch", "path", "token"];
const form = document.getElementById("form");

chrome.storage.local.get(["config", "status"]).then(({ config, status }) => {
  if (config) for (const f of fields) form.elements[f].value = config[f];
  showStatus(status);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const config = Object.fromEntries(fields.map((f) => [f, form.elements[f].value.trim()]));
  // Drop the old ETag so a different repo or file is fetched in full.
  await chrome.storage.local.set({ config, etag: null });
  showStatus({ error: "Syncing…" });
  showStatus(await chrome.runtime.sendMessage({ type: "sync" }));
});

async function showStatus(status) {
  const { links = {} } = await chrome.storage.local.get("links");
  document.getElementById("status").textContent = !status
    ? ""
    : status.error
      ? status.error
      : `Synced ${Object.keys(links).length} links at ${new Date(status.syncedAt).toLocaleTimeString()}.`;
}
