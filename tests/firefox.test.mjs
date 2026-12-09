// Drives real Firefox over WebDriver BiDi with a throwaway profile; installs the extension as a temporary add-on.
// Uses the real network: GitHub sees a fake token, and links point at example.com.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EXT = fileURLToPath(new URL("../extension", import.meta.url));
// Set FIREFOX_BIN to use another Firefox, such as one installed in CI.
const FIREFOX =
  process.env.FIREFOX_BIN ??
  (process.platform === "darwin" ? "/Applications/Firefox.app/Contents/MacOS/firefox" : "firefox");
const UUID = "11111111-2222-3333-4444-555555555555";
const PORT = 9333;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ffbidi-"));
fs.writeFileSync(
  path.join(profile, "user.js"),
  `user_pref("extensions.webextensions.uuids", ${JSON.stringify(JSON.stringify({ "git-go-links@alaycock": UUID }))});\n` +
    // Grant optional permission requests without the prompt, which WebDriver can't click.
    `user_pref("extensions.webextOptionalPermissionPrompts", false);\n`,
);
const ff = spawn(FIREFOX, [
  "-headless", "-no-remote", "-profile", profile, `--remote-debugging-port=${PORT}`,
], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } });
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error("Firefox never listened")), 60000);
  ff.stderr.on("data", (d) => /BiDi listening/.test(d) && (clearTimeout(t), res()));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!ok) process.exitCode = 1;
};

let ws;
for (let i = 0; i < 20 && !ws; i++) {
  await sleep(300);
  ws = await new Promise((res) => {
    const s = new WebSocket(`ws://127.0.0.1:${PORT}/session`);
    s.onopen = () => res(s);
    s.onerror = () => res(null);
  });
}
let id = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) pending.get(m.id)(m), pending.delete(m.id);
};
const cmd = (method, params = {}) =>
  new Promise((res, rej) => {
    const n = ++id;
    pending.set(n, (m) => (m.type === "error" ? rej(new Error(`${method}: ${m.error} ${m.message}`)) : res(m.result)));
    ws.send(JSON.stringify({ id: n, method, params }));
  });

try {
  await cmd("session.new", { capabilities: {} });
  const { extension } = await cmd("webExtension.install", { extensionData: { type: "path", path: EXT } });
  console.log("installed:", extension);
  const { contexts } = await cmd("browsingContext.getTree");
  const context = contexts[0].context;

  const evaluate = async (expression) => {
    const r = await cmd("script.evaluate", { expression, target: { context }, awaitPromise: true });
    if (r.type === "exception") throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };
  const urlNow = async () => (await cmd("browsingContext.getTree", { root: context })).contexts[0].url;
  const go = async (url, expect) => {
    await cmd("browsingContext.navigate", { context, url, wait: "none" }).catch((e) => console.log("nav:", e.message));
    let now;
    for (let i = 0; i < 40; i++) {
      now = await urlNow();
      if (now === expect || (expect instanceof RegExp && expect.test(now))) break;
      await sleep(250);
    }
    check(`${url} opens ${expect}`, now === expect || (expect instanceof RegExp && expect.test(now)), now);
  };

  // Options page: real click, so the permission request has a user gesture.
  // BiDi refuses to navigate straight to moz-extension URLs, so enter through the go/ redirect.
  await sleep(1500);
  await go("http://go/", /options\.html$/);
  for (let i = 0; i < 40 && !(await urlNow()).endsWith("options.html"); i++) await sleep(250);
  await sleep(500);
  const text = (id) => evaluate(`document.getElementById("${id}").textContent`);
  const waitText = async (id, done) => {
    let t = "";
    for (let i = 0; i < 60 && !done(t); i++) (await sleep(250)), (t = await text(id));
    return t;
  };
  // checkVisibility also sees through a closed <details>, which offsetParent doesn't.
  const visible = (id) => evaluate(`document.getElementById("${id}").checkVisibility()`);
  // A real click, for buttons that ask for permissions, which needs a user gesture.
  const realClick = async (selector) => {
    const { nodes } = await cmd("browsingContext.locateNodes", { context, locator: { type: "css", value: selector } });
    await cmd("input.performActions", {
      context,
      actions: [{ type: "pointer", id: "mouse", actions: [
        { type: "pointerMove", x: 0, y: 0, origin: { type: "element", element: { sharedId: nodes[0].sharedId } } },
        { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 },
      ] }],
    });
  };
  const searchAccess = () =>
    evaluate(`browser.permissions.contains({ origins: browser.runtime.getManifest().optional_host_permissions })`);
  check("Firefox setup comes first", await visible("firefox-setup"));
  check("sign-in waits for the Firefox setup", !(await visible("sign-in")) && !(await visible("links")));
  check("the about:config steps start folded away", (await visible("firefox-allow")) && !(await visible("firefox-done")));
  await realClick("#firefox-allow");
  for (let i = 0; i < 20 && (await visible("firefox-setup")); i++) await sleep(250);
  check("allowing hides the Firefox setup", !(await visible("firefox-setup")));
  check("allowing grants search access", await searchAccess());
  check("then settings open signed out", await visible("sign-in"));


  // Real click (sign-in asks for permissions), against real github.com.
  await realClick("#sign-in");
  const signIn = await waitText("status", (t) => t.includes("sign-in failed") || t.includes("Enter"));
  const code = await text("user-code");
  check("sign-in reaches github.com", signIn.includes("sign-in failed") || /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code), signIn || code);

  // Signed-in state with a fake token: settings and background both reach the GitHub API.
  await evaluate(`browser.storage.local.set({ auth: { token: "not-a-real-token", login: "tester" }, config: { repo: "alaycock/golinks-data", branch: "main", path: "links.json" } })`);
  await evaluate(`location.reload()`).catch(() => {});
  await sleep(1000);
  check("settings show signed in", (await text("login")) === "tester", await text("login"));
  const banner = await waitText("reauth", (t) => t.includes("expired"));
  check("a rejected sign-in offers to sign in again", banner.includes("Sign in again") && (await visible("sign-in-again")) && !(await visible("sign-out")), banner);
  const synced = await evaluate(`browser.runtime.sendMessage({ type: "sync" }).then((s) => s.error)`);
  check("background sync loads shared GitHub code", synced?.includes("Sign in again"), synced);

  await evaluate(`browser.storage.local.set({ links: {
    gh: { url: "https://example.com/github", description: "" },
    docs: { url: "https://example.com/docs/", description: "Team docs" },
    team: { url: "https://example.com/teams/{*}/members", description: "" },
    compare: { url: "https://example.com/compare/{1:main}...{2}", description: "" },
  } })`);

  await go("http://go/gh", "https://example.com/github");
  await go("http://go/docs/setup?x=1", "https://example.com/docs/setup?x=1");
  await go("http://go/team/design", "https://example.com/teams/design/members");
  await go("http://go/compare/abc", "https://example.com/compare/main...abc");
  await go("http://go/compare/abc/def", "https://example.com/compare/abc...def");

  // With search access, Firefox's searches for go/ names open the link too.
  await go("https://www.google.com/search?client=firefox-b-d&q=go%2Fgh", "https://example.com/github");
  await go("https://www.bing.com/search?pc=MOZI&form=MOZLBR&q=go%2Fteam%2Fdesign", "https://example.com/teams/design/members");
  await go("https://duckduckgo.com/?t=ffab&q=go%2Fdocs%2Fsetup", "https://example.com/docs/setup");
  await go("http://go/nope", /go\.html#nope$/);
  await sleep(1500);
  check("miss page offers to add it", await evaluate(`!document.getElementById("add").hidden`));
  await go("http://go/comapre/abc", /go\.html#comapre\/abc$/);
  await sleep(1500);
  const suggested = await evaluate(`document.getElementById("did-you-mean").textContent`);
  check("a typo suggests the close name", suggested === "Did you mean go/compare/abc?", suggested);
  await go("http://go/nope", /go\.html#nope$/);
  await sleep(1500);
  // Adding a link reaches real GitHub, which rejects the fake token.
  await evaluate(`document.getElementById("url").value = "https://example.com/new"; document.getElementById("add-form").requestSubmit()`);
  let added = "";
  for (let i = 0; i < 40 && (!added || added.startsWith("Saving")); i++) {
    await sleep(250);
    added = await evaluate(`document.getElementById("add-status").textContent`);
  }
  check("add on miss page reaches GitHub", added.includes("Sign in again"), added);
  check("miss page prefills the name", (await evaluate(`document.getElementById("name").value`)) === "nope");

  // The links page: list, search and the edit dialog.
  await go("http://go/", /options\.html$/);
  await sleep(800);
  const listed = await evaluate(`document.querySelectorAll("#links tbody tr").length`);
  check("links page lists links", listed === 4, String(listed));
  const shown = await evaluate(`(() => { const s = document.getElementById("search"); s.value = "team docs"; s.dispatchEvent(new Event("input")); return document.querySelectorAll("#links tbody tr").length; })()`);
  check("search filters by description", shown === 1, String(shown));
  const dialog = await evaluate(`(() => { document.querySelector('[aria-label="Edit go/docs"]').click(); return document.getElementById("link-dialog").open && document.getElementById("link-url").value; })()`);
  check("edit dialog opens with the link", dialog === "https://example.com/docs/", String(dialog));

  // Taking the search access away brings the setup back, and the about:config route also finishes it.
  await evaluate(`browser.permissions.remove({ origins: browser.runtime.getManifest().optional_host_permissions })`);
  await evaluate(`location.reload()`).catch(() => {});
  await sleep(1000);
  check("revoking search access shows the setup again", await visible("firefox-setup"));
  await evaluate(`document.getElementById("firefox-manual").open = true`);
  check("the about:config steps unfold", await visible("firefox-done"));
  await evaluate(`document.getElementById("firefox-done").click()`);
  await sleep(300);
  check("done hides the Firefox setup", !(await visible("firefox-setup")));

  // Before setup, the built-in guides still work.
  await evaluate(`browser.storage.local.remove(["config", "links"])`);
  await go("http://go/install", /^https:\/\/alaycock\.github\.io\/git-go-links\/install\/$/);
} catch (e) {
  console.log("FAILED:", e.message);
  process.exitCode = 1;
} finally {
  ff.kill();
  ws?.close();
  setTimeout(() => fs.rmSync(profile, { recursive: true, force: true }), 1000);
}
