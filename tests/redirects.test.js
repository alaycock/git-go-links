// Redirects, variables, sync with ETags, and keeping the last good links.
const { launch, check, run } = require("./helpers");

run(async () => {
  const { ctx, sw } = await launch();
  let links = {
    gh: "https://example.test/github",
    docs: "https://example.test/docs/",
    team: "https://example.test/teams/{*}/members",
    user: "https://example.test/{*}?tab=repos",
  };
  let version = 1;
  const hits = [];
  await ctx.route("https://api.github.com/**", (route) => {
    const h = route.request().headers();
    hits.push({ url: route.request().url(), auth: h.authorization, inm: h["if-none-match"] });
    if (h["if-none-match"] === `"v${version}"`) return route.fulfill({ status: 304 });
    route.fulfill({ status: 200, headers: { ETag: `"v${version}"` }, body: JSON.stringify(links) });
  });
  await ctx.route("https://example.test/**", (r) => r.fulfill({ status: 200, body: "landed" }));

  const status = await sw.evaluate(async () => {
    await chrome.storage.local.set({
      auth: { token: "test-token", login: "tester" },
      config: { repo: "acme/golinks", branch: "main", path: "links.json" },
    });
    return sync();
  });
  check("first sync works", !status.error, JSON.stringify(status));
  check("sync reads the file on the branch with the token", hits.at(-1).url.endsWith("/repos/acme/golinks/contents/links.json?ref=main") && hits.at(-1).auth === "Bearer test-token", JSON.stringify(hits.at(-1)));

  const page = await ctx.newPage();
  const go = async (url, expect) => {
    await page.goto(url).catch(() => {});
    await page.waitForURL(expect, { timeout: 5000 }).catch(() => {});
    check(`${url} opens ${expect}`, typeof expect === "string" ? page.url() === expect : expect.test(page.url()), page.url());
  };
  await go("http://go/gh", "https://example.test/github");
  await go("http://go/GH", "https://example.test/github");
  await go("http://go/docs/setup?x=1", "https://example.test/docs/setup?x=1");
  await go("http://go/team/design", "https://example.test/teams/design/members");
  await go("http://go/user/alaycock", "https://example.test/alaycock?tab=repos");

  // A link added on GitHub works at once: a miss forces a sync.
  links = { ...links, fresh: "https://example.test/fresh" };
  version = 2;
  await go("http://go/fresh", "https://example.test/fresh");

  await sw.evaluate(() => sync());
  check("unchanged file is a conditional request", hits.at(-1).inm === '"v2"', hits.at(-1).inm);

  // A bad edit keeps the last good links and reports the problem.
  links = { bad: "javascript:alert(1)" };
  version = 3;
  const broken = await sw.evaluate(() => sync());
  check("bad file reports an error", broken.error?.includes("http(s) URL"), broken.error);
  await go("http://go/fresh", "https://example.test/fresh");

  await go("http://go/nope", /go\.html#nope$/);
  await page.locator("#heading", { hasText: "No go link" }).waitFor();
  check("miss page offers to add it", await page.isVisible("#add"));

  await go("http://go/", /options\.html$/);

  // Updating replaces rules older versions added, like 1.0's Google search rule.
  const rules = await sw.evaluate(async () => {
    await chrome.declarativeNetRequest.updateDynamicRules({
      addRules: [{ id: 2, priority: 1, action: { type: "block" }, condition: { urlFilter: "old-rule", resourceTypes: ["main_frame"] } }],
    });
    await setup();
    return (await chrome.declarativeNetRequest.getDynamicRules()).map((rule) => rule.condition.regexFilter ?? rule.condition.urlFilter);
  });
  check("setup leaves only the go/ rule", JSON.stringify(rules) === JSON.stringify(["^https?://go/(.*)$"]), JSON.stringify(rules));
  await ctx.close();
});
