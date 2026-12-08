// GitHub calls shared by the background script and the settings page.
// Sign-in uses the GitHub App's device flow, which needs only its public client ID, never a secret.
const GITHUB_APP = { clientId: "REPLACE_WITH_CLIENT_ID", slug: "alaycock-golinks" };

class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// Returns the response, including a 304; throws GitHubError for other failures.
async function githubFetch(token, path, init = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    cache: "no-store",
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...init.headers,
    },
  });
  if (res.ok || res.status === 304) return res;
  if (res.status === 401) throw new GitHubError("Your GitHub sign-in expired or was revoked. Sign in again in settings.", 401);
  const { message } = await res.json().catch(() => ({}));
  throw new GitHubError(`GitHub returned ${res.status}${message ? `: ${message}` : ""}`, res.status);
}

async function github(token, path, init) {
  return (await githubFetch(token, path, init)).json();
}

// Creates or updates a file with one commit. Omit sha to create; omit branch to use the default branch.
function putFile(token, repo, { path, text, sha, branch, message }) {
  const bytes = new TextEncoder().encode(text);
  return github(token, `/repos/${repo}/contents/${path}`, {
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
