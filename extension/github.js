// GitHub calls shared by the background script and the settings page.
// Sign-in and token renewal use the GitHub App's device flow, which needs only its public client ID, never a secret.
const GITHUB_APP = { clientId: "Iv23liP6eXX198VgI2ih", slug: "git-go-links" };

class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const EXPIRED = "Your GitHub sign-in expired or was revoked. Sign in again in settings.";
// GitHub's tokens last 8 hours; renew a little early so a request never races the expiry.
const RENEW_EARLY_MS = 5 * 60 * 1000;

// Posts to GitHub's sign-in endpoints. Returns the reply, including OAuth errors like authorization_pending.
async function oauthPost(path, body) {
  const res = await fetch(`https://github.com${path}`, {
    method: "POST",
    headers: { Accept: "application/json" },
    body: new URLSearchParams({ client_id: GITHUB_APP.clientId, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !data.error) throw new Error(`GitHub sign-in failed: GitHub returned ${res.status}`);
  return data;
}

// What we store from a token reply. GitHub leaves out the expiry fields when tokens don't expire.
function tokenFields(reply) {
  return {
    token: reply.access_token,
    refreshToken: reply.refresh_token,
    expiresAt: reply.expires_in ? Date.now() + reply.expires_in * 1000 : undefined,
  };
}

// Marks the sign-in expired, so the settings page offers to sign in again, and returns the error to throw.
async function signInExpired(auth) {
  if (auth && !auth.expired) await api.storage.local.set({ auth: { ...auth, expired: true } });
  return new GitHubError(EXPIRED, 401);
}

// Returns the stored token, renewing it when it's about to expire or GitHub just rejected it.
// Each refresh token works once, so a lock stops the settings page and background renewing together.
function accessToken(rejected) {
  return navigator.locks.request("github-token", async () => {
    const { auth } = await api.storage.local.get("auth");
    if (!auth?.token) throw new GitHubError(EXPIRED, 401);
    if (auth.expired) throw await signInExpired(auth);
    const due = auth.expiresAt && Date.now() > auth.expiresAt - RENEW_EARLY_MS;
    if (!due && auth.token !== rejected) return auth.token;
    if (!auth.refreshToken) throw await signInExpired(auth);
    // Device-flow tokens renew without the client secret.
    const reply = await oauthPost("/login/oauth/access_token", {
      grant_type: "refresh_token",
      refresh_token: auth.refreshToken,
    });
    if (!reply.access_token) throw await signInExpired(auth);
    await api.storage.local.set({ auth: { ...auth, ...tokenFields(reply) } });
    return reply.access_token;
  });
}

// Returns the response, including a 304; throws GitHubError for other failures.
async function githubFetch(path, init = {}) {
  const send = (token) =>
    fetch(`https://api.github.com${path}`, {
      cache: "no-store",
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...init.headers,
      },
    });
  const token = await accessToken();
  let res = await send(token);
  if (res.status === 401) res = await send(await accessToken(token));
  if (res.ok || res.status === 304) return res;
  if (res.status === 401) {
    throw await navigator.locks.request("github-token", async () => signInExpired((await api.storage.local.get("auth")).auth));
  }
  const { message } = await res.json().catch(() => ({}));
  throw new GitHubError(`GitHub returned ${res.status}${message ? `: ${message}` : ""}`, res.status);
}

async function github(path, init) {
  return (await githubFetch(path, init)).json();
}

// Creates or updates a file with one commit. Omit sha to create; omit branch to use the default branch.
function putFile(repo, { path, text, sha, branch, message }) {
  const bytes = new TextEncoder().encode(text);
  return github(`/repos/${repo}/contents/${path}`, {
    method: "PUT",
    body: JSON.stringify({
      message,
      content: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")),
      ...(sha && { sha }),
      ...(branch && { branch }),
    }),
  });
}

function decodeContent(base64) {
  return new TextDecoder().decode(Uint8Array.from(atob(base64.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
}
