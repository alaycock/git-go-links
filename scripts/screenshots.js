// Takes the 1280×800 store screenshots in store/, from the real extension with a sample team's links.
// GitHub is faked, so nothing leaves the machine. Run it with `npm run screenshots` after changing the UI.
const path = require("node:path");
const { launch } = require("../tests/helpers");

const OUT = path.resolve(__dirname, "../store");
const SIZE = { width: 1280, height: 800 };

const links = {
  "ai-platform": {
    description: "Links for the AI platform team",
    links: {
      slack: { url: "https://acme.slack.com/archives/C04AIPLAT", description: "#ai-platform channel" },
      docs: { url: "https://docs.acme.dev/ai-platform/", description: "Platform docs" },
      runbooks: { url: "https://docs.acme.dev/ai-platform/runbooks/", description: "What to do when things break" },
      infra: {
        description: "Dashboards and logs",
        links: {
          grafana: "https://grafana.acme.dev/d/ai-platform",
          logs: "https://logs.acme.dev/ai-platform",
          alerts: "https://alerts.acme.dev/ai-platform",
        },
      },
    },
  },
  design: {
    description: "Design team",
    links: {
      figma: { url: "https://www.figma.com/files/team/1234/acme", description: "Design files" },
      brand: { url: "https://brand.acme.dev", description: "Logos, colors and type" },
    },
  },
  golinks: { url: "https://alaycock.github.io/git-go-links/guide/", description: "How to use go links" },
  handbook: { url: "https://www.notion.so/acme/handbook", description: "Team handbook" },
  oncall: { url: "https://acme.pagerduty.com/schedules/P1A2B3C", description: "Who's on call this week" },
  pr: { url: "https://github.com/acme/app/pull", description: "Pull requests, like go/pr/123" },
  roadmap: {
    url: "https://docs.google.com/document/d/1aB2cD3eF4gH5iJ6kL7mN8",
    description: "Product roadmap for this quarter",
  },
  standup: { url: "https://meet.google.com/abc-defg-hij", description: "Daily standup at 9:30" },
};

// A plain initial for the signed-in person's picture, in place of their GitHub avatar.
const AVATAR = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#dbe6fe"/><text x="40" y="52" font-family="-apple-system, Helvetica, sans-serif" font-size="34" font-weight="600" fill="#1d4ed8" text-anchor="middle">S</text></svg>`;

(async () => {
  const { ctx, sw, id } = await launch();
  await ctx.route("https://api.github.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/user/installations") return route.fulfill({ json: { installations: [{ id: 1 }] } });
    if (url.pathname.startsWith("/user/installations/")) {
      return route.fulfill({ json: { repositories: [{ full_name: "acme/go-links", default_branch: "main" }] } });
    }
    route.fulfill({ status: 200, headers: { ETag: '"v1"' }, body: JSON.stringify(links) });
  });
  await ctx.route("https://github.com/*.png*", (route) =>
    route.fulfill({ status: 200, contentType: "image/svg+xml", body: AVATAR }),
  );
  await sw.evaluate(async () => {
    await chrome.storage.local.set({
      auth: { token: "screenshots", login: "sam-rivera" },
      config: { repo: "acme/go-links", branch: "main", path: "links.json" },
    });
    return sync();
  });

  const page = await ctx.newPage();
  await page.setViewportSize(SIZE);
  await page.emulateMedia({ colorScheme: "light" });
  const app = `chrome-extension://${id}/options.html`;
  const go = `chrome-extension://${id}/go.html#`;
  const shot = async (name) => {
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/${name}.png` });
    console.log(`store/${name}.png`);
  };
  const open = async (url, ready) => {
    await page.goto("about:blank");
    await page.goto(url);
    await page.locator(ready).first().waitFor();
  };

  // 1. Every link, with groups nested.
  await open(`${app}#links`, "#links tr.group");
  await shot("screenshot-1-links");

  // 2. A group's own page, go/ai-platform.
  await open(`${go}ai-platform`, "#group-links tbody tr");
  await shot("screenshot-2-group");

  // 3. Adding a link straight from a name that doesn't exist yet, inside a group.
  await open(`${go}ai-platform/oncall`, "#add:not([hidden])");
  await page.fill("#url", "https://acme.pagerduty.com/schedules/AIPLAT");
  await page.fill("#description", "Who's on call for the AI platform");
  await page.locator("#url").blur();
  await shot("screenshot-3-add");

  // 4. Search across names, descriptions and URLs.
  await open(`${app}#links`, "#links tr.group");
  await page.fill("#search", "docs");
  await page.locator("#search").dispatchEvent("input");
  await shot("screenshot-4-search");

  // 5. Settings: signed in, syncing the team's repo.
  await open(`${app}#settings`, "#use");
  await page.locator("#login", { hasText: "sam-rivera" }).waitFor();
  await page.locator("#repo option").first().waitFor({ state: "attached" });
  await shot("screenshot-5-settings");

  await ctx.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
