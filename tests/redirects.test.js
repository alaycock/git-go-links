// Redirects, variables, sync with ETags, and keeping the last good links.
const { launch, check, run, shots } = require("./helpers");

run(async () => {
  const { ctx, sw } = await launch();
  let links = {
    gh: "https://example.test/github",
    docs: "https://example.test/docs/",
    team: "https://example.test/teams/{*}/members",
    user: "https://example.test/{*}?tab=repos",
    compare: "https://example.test/compare/{1:main}...{2}",
    payments: {
      description: "Links for the payments team",
      links: {
        slack: "https://example.test/pay/slack",
        docs: { url: "https://example.test/pay/docs/", description: "Payments docs" },
        infra: { links: { grafana: "https://example.test/pay/grafana", logs: "https://example.test/pay/logs" } },
        tools: { links: { notebook: "https://example.test/pay/notebook" } },
      },
    },
  };
  let version = 1;
  // When set, served as links.json instead of the links above.
  let raw = null;
  const hits = [];
  await ctx.route("https://api.github.com/**", (route) => {
    const h = route.request().headers();
    hits.push({ url: route.request().url(), auth: h.authorization, inm: h["if-none-match"] });
    if (h["if-none-match"] === `"v${version}"`) return route.fulfill({ status: 304 });
    route.fulfill({ status: 200, headers: { ETag: `"v${version}"` }, body: raw ?? JSON.stringify({ version: 1, links }) });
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
  await go("http://go/compare/abc", "https://example.test/compare/main...abc");
  await go("http://go/compare/abc/def", "https://example.test/compare/abc...def");
  await go("http://go/compare/main/adam/feature?w=1", "https://example.test/compare/main...adam/feature?w=1");

  // Groups: nested in the file, opened with slashes, and listed as an indented tree.
  await go("http://go/payments/slack", "https://example.test/pay/slack");
  await go("http://go/Payments/Slack", "https://example.test/pay/slack");
  await go("http://go/payments/docs/setup?x=1", "https://example.test/pay/docs/setup?x=1");
  await go("http://go/payments/infra/grafana", "https://example.test/pay/grafana");
  const groupRows = async () => {
    await page.locator("#group-links tbody tr").first().waitFor();
    return page.$$eval("#group-links tbody tr", (rows) =>
      rows.map((r) => `${r.cells[0].style.getPropertyValue("--depth")}:${r.cells[0].textContent}`),
    );
  };
  await go("http://go/payments", /go\.html#payments$/);
  const tree = JSON.stringify(await groupRows());
  check("group lists everything as a tree", tree === '["0:docs","0:infra/","1:grafana","1:logs","0:slack","0:tools/notebook"]', tree);
  check("group page shows its description", (await page.textContent("#heading")) === "go/payments" && (await page.textContent("#subheading")) === "Links for the payments team", await page.textContent("#subheading"));
  check("group page folds the add form away", (await page.textContent("#add-title")) === "Add a link to go/payments" && !(await page.isVisible("#url")));
  if (shots) await page.screenshot({ path: `${shots}/group-page.png`, fullPage: true });
  await page.click("#add summary");
  check("group page offers to add inside it", (await page.isVisible("#url")) && (await page.inputValue("#name")) === "payments/");
  if (shots) await page.screenshot({ path: `${shots}/group-page-adding.png`, fullPage: true });
  await page.click("#add summary");
  check("the add form hides again", !(await page.isVisible("#url")));
  check("group rows open links and groups", (await page.getAttribute("#group-links tbody tr:nth-child(1) a", "href")) === "https://example.test/pay/docs/" && (await page.getAttribute("#group-links tbody tr:nth-child(2) a", "href")) === "go.html#payments/infra");
  await page.click("#group-links tbody tr:nth-child(2) a");
  await page.locator("#heading", { hasText: "go/payments/infra" }).waitFor({ timeout: 5000 }).catch(() => {});
  check("clicking a group opens its page", (await page.textContent("#heading")) === "go/payments/infra" && JSON.stringify(await groupRows()) === '["0:grafana","0:logs"]', await page.textContent("#heading"));
  await go("http://go/payments/infra/", /go\.html#payments\/infra\/$/);
  check("nested group lists its links", JSON.stringify(await groupRows()) === '["0:grafana","0:logs"]', JSON.stringify(await groupRows()));
  await go("http://go/payments/roadmap/q3", /go\.html#payments\/roadmap\/q3$/);
  await page.locator("#heading", { hasText: "No go link" }).waitFor();
  check("miss in a group offers to add to the group", (await page.inputValue("#name")) === "payments/roadmap" && (await page.isVisible("#add")), await page.inputValue("#name"));
  check("miss in a group lists the group", (await page.textContent("#group-title")) === "Everything in go/payments" && (await groupRows()).length === 6);

  // A link added on GitHub works at once: a miss forces a sync.
  links = { ...links, fresh: "https://example.test/fresh" };
  version = 2;
  await go("http://go/fresh", "https://example.test/fresh");

  await sw.evaluate(() => sync());
  check("unchanged file is a conditional request", hits.at(-1).inm === '"v2"', hits.at(-1).inm);

  // An entry that can't be used is left out and explained; everything else keeps working.
  links = { ...links, bad: "javascript:alert(1)" };
  version = 3;
  const skippedSync = await sw.evaluate(() => sync());
  check("an unusable entry doesn't stop the sync", !skippedSync.error, skippedSync.error);
  await go("http://go/fresh", "https://example.test/fresh");
  await go("http://go/bad", /go\.html#bad$/);
  await page.locator("#heading", { hasText: "can't be opened" }).waitFor();
  check("a left-out name says why instead of offering to add it", (await page.textContent("#subheading")).includes("http:// or https://") && !(await page.isVisible("#add")), await page.textContent("#subheading"));

  // A file that can't be read at all keeps the last good links and reports the problem.
  raw = '{"version": 1, "links": {';
  version = 4;
  const broken = await sw.evaluate(() => sync());
  check("unreadable file reports an error", broken.error?.includes("isn't valid JSON"), broken.error);
  await go("http://go/fresh", "https://example.test/fresh");
  raw = null;

  await go("http://go/nope", /go\.html#nope$/);
  await page.locator("#heading", { hasText: "No go link" }).waitFor();
  check("miss page offers to add it", await page.isVisible("#add"));
  check("a miss outside groups lists nothing", !(await page.isVisible("#group")));
  check("a miss with nothing close still suggests names", await page.isVisible("#did-you-mean"));
  const icon = await page.evaluate(() => fetch(document.querySelector('link[rel="icon"]').href).then((r) => r.ok));
  check("pages have a favicon", icon);

  await go("http://go/compaer/abc", /go\.html#compaer\/abc$/);
  await page.locator("#heading", { hasText: "No go link" }).waitFor();
  const suggested = await page.$$eval("#did-you-mean a", (links) => links.map((a) => a.textContent));
  check("a typo suggests the close name first, with what followed it", suggested[0] === "go/compare/abc" && suggested.length === 5, JSON.stringify(suggested));
  if (shots) await page.screenshot({ path: `${shots}/did-you-mean.png`, fullPage: true });
  await go("http://go/pay", /go\.html#pay$/);
  await page.locator("#heading", { hasText: "No go link" }).waitFor();
  const started = await page.$$eval("#did-you-mean a", (links) => links.map((a) => a.textContent));
  check("names that start with a miss come first", started[0] === "go/payments" && started.every((s) => s.startsWith("go/payments")), JSON.stringify(started));
  await go("http://go/compaer/abc", /go\.html#compaer\/abc$/);
  await page.locator("#heading", { hasText: "No go link" }).waitFor();
  await page.click("#did-you-mean a");
  await page.waitForURL("https://example.test/compare/main...abc", { timeout: 5000 }).catch(() => {});
  check("clicking the suggestion opens it", page.url() === "https://example.test/compare/main...abc", page.url());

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
