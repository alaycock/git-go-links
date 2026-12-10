// Uploads the Chrome zip to the Chrome Web Store and submits it for review.
// Usage: node scripts/publish-chrome.mjs dist/git-go-links-chrome-1.0.1.zip
// Needs CWS_SERVICE_ACCOUNT_KEY (the service account's JSON key) and CWS_PUBLISHER_ID.
// The store reviews the update, then publishes it with the listing's current visibility.
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const ITEM_ID = "cofghjnalijadioehiooaaloaebgmfon";
const API = process.env.CWS_API_BASE || "https://chromewebstore.googleapis.com";
const SCOPE = "https://www.googleapis.com/auth/chromewebstore";

const zip = process.argv[2];
const { CWS_SERVICE_ACCOUNT_KEY: keyJson, CWS_PUBLISHER_ID: publisher } = process.env;
if (!zip || !keyJson || !publisher) {
  console.error("Usage: CWS_SERVICE_ACCOUNT_KEY=… CWS_PUBLISHER_ID=… node scripts/publish-chrome.mjs <zip>");
  process.exit(2);
}
const item = `${API}/v2/publishers/${publisher}/items/${ITEM_ID}`;
const upload = `${API}/upload/v2/publishers/${publisher}/items/${ITEM_ID}:upload`;

// Trades the service account key for an access token, using a signed JWT.
async function accessToken() {
  const key = JSON.parse(keyJson);
  const tokenUri = key.token_uri || "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);
  const encode = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iss: key.client_email, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600 })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(key.private_key, "base64url");
  const res = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Google sign-in failed: ${body.error_description || body.error || res.status}`);
  return body.access_token;
}

const token = await accessToken();

async function call(method, url, body, headers = {}) {
  const res = await fetch(url, { method, body, headers: { Authorization: `Bearer ${token}`, ...headers } });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`${method} ${url.replace(API, "")} failed (${res.status}): ${data.error?.message || text}`);
  return data;
}

const inProgress = (state) => state === "IN_PROGRESS" || state === "UPLOAD_IN_PROGRESS";

console.log(`Uploading ${zip}…`);
let { uploadState: state, crxVersion } = await call("POST", upload, readFileSync(zip), { "Content-Type": "application/zip" });
// Big uploads finish in the background; wait up to five minutes for them.
for (let waited = 0; inProgress(state) && waited < 300; waited += 5) {
  await new Promise((r) => setTimeout(r, Number(process.env.CWS_POLL_MS ?? 5000)));
  ({ lastAsyncUploadState: state } = await call("GET", `${item}:fetchStatus`));
}
if (state !== "SUCCEEDED") throw new Error(`Upload didn't finish: ${state}`);
console.log(`Uploaded${crxVersion ? ` version ${crxVersion}` : ""}.`);

const published = await call("POST", `${item}:publish`, "{}", { "Content-Type": "application/json" });
for (const w of published.warningInfo?.warnings ?? []) console.log(`::warning::${w.reason}: ${w.description}`);
console.log(`Submitted for review. The store says: ${published.state}.`);
