// Adding, editing, deleting and searching links, and the built-in guides before setup.
const { launch, check, run, shots } = require("./helpers");

run(async () => {
  const { ctx, sw, id } = await launch();
  // A tiny stateful GitHub: the file, its sha, and switches for failure cases.
  // `file` is the links in links.json; `envelope` is everything else at the top, like the version.
  let file = { gh: "https://example.test/github" };
  let envelope = { version: 1 };
  const fileText = () => JSON.stringify({ ...envelope, links: file });
  let sha = "s1";
  let n = 1;
  const puts = [];
  const mode = { concurrentEdit: false, forbidden: false, protectedBranch: false };
  await ctx.route("https://api.github.com/**", (route) => {
    const req = route.request();
    const h = req.headers();
    if (req.method() === "PUT") {
      const body = JSON.parse(req.postData());
      puts.push(body);
      if (mode.forbidden) return route.fulfill({ status: 403, json: { message: "Resource not accessible by personal access token" } });
      if (mode.protectedBranch) return route.fulfill({ status: 409, json: { message: "Repository rule violations found" } });
      if (mode.concurrentEdit) {
        mode.concurrentEdit = false;
        file = { ...file, other: "https://example.test/other" };
        sha = `s${++n}`;
      }
      if (body.sha !== sha) return route.fulfill({ status: 409, json: { message: `links.json does not match ${body.sha}` } });
      ({ links: file, ...envelope } = JSON.parse(Buffer.from(body.content, "base64").toString()));
      sha = `s${++n}`;
      return route.fulfill({ status: 200, json: { content: { sha } } });
    }
    const path = new URL(req.url()).pathname;
    if (path === "/user/installations") return route.fulfill({ json: { installations: [{ id: 1 }] } });
    if (path === "/user/installations/1/repositories") {
      // A full first page, so the links repo is only on page 2.
      const page = new URL(req.url()).searchParams.get("page");
      const filler = Array.from({ length: 100 }, (_, i) => ({ full_name: `acme/repo-${String(i).padStart(3, "0")}`, default_branch: "main" }));
      return route.fulfill({ json: { repositories: page === "1" ? filler : [{ full_name: "alaycock/golinks-data", default_branch: "main" }] } });
    }
    if (h.accept.includes("raw")) {
      if (h["if-none-match"] === `"${sha}"`) return route.fulfill({ status: 304 });
      return route.fulfill({ status: 200, headers: { ETag: `"${sha}"` }, body: fileText() });
    }
    route.fulfill({ status: 200, json: { sha, content: Buffer.from(fileText()).toString("base64").replace(/(.{60})/g, "$1\n") } });
  });
  await ctx.route("https://example.test/**", (r) => r.fulfill({ status: 200, body: "landed" }));

  const setupStatus = await sw.evaluate(async () => {
    await chrome.storage.local.set({ auth: { token: "test-token", login: "tester" }, config: { repo: "alaycock/golinks-data", branch: "main", path: "links.json" } });
    return sync();
  });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && console.log("console error:", m.text()));
  check("setup sync works", !setupStatus.error, JSON.stringify(setupStatus));


  // Add from the miss page, then carry on to the link.
  await page.goto("http://go/newlink/extra").catch(() => {});
  await page.locator("#heading", { hasText: "No go link" }).waitFor();
  check("miss page prefills name", (await page.inputValue("#name")) === "newlink");
  await page.fill("#url", "https://example.test/new");
  await page.click("#add-form button");
  await page.waitForURL("https://example.test/new/extra", { timeout: 5000 }).catch(() => {});
  check("adding from miss page opens the link", page.url() === "https://example.test/new/extra", page.url());
  const put = puts.at(-1);
  check("commit goes to the branch with the file's sha", put.branch === "main" && put.sha === "s1" && put.message === "Add go/newlink", JSON.stringify({ branch: put.branch, sha: put.sha, message: put.message }));
  check("file keeps existing links", JSON.stringify(file) === JSON.stringify({ gh: "https://example.test/github", newlink: "https://example.test/new" }), JSON.stringify(file));
  console.log("file on GitHub:\n" + Buffer.from(put.content, "base64").toString().trimEnd());

  const app = `chrome-extension://${id}/options.html`;
  // Saves through the dialog and returns the page's status line, or the dialog's on failure.
  const save = async () => {
    await page.click("#save-link");
    for (let i = 0; i < 50; i++) {
      await page.waitForTimeout(100);
      const state = await page.$eval("#link-dialog", (d) => ({ open: d.open, text: document.getElementById("dialog-status").textContent }));
      if (!state.open) return page.textContent("#status");
      if (state.text && !state.text.startsWith("Saving")) return state.text;
    }
    return "timed out";
  };
  const addInApp = async (name, url, description = "") => {
    await page.goto("about:blank");
    await page.goto(app + "#links");
    await page.locator("#links-summary", { hasText: /links? in/ }).waitFor();
    await page.click("#new-link");
    await page.fill("#link-name", name);
    await page.fill("#link-url", url);
    await page.fill("#link-description", description);
    return save();
  };

  await page.goto(`chrome-extension://${id}/go.html`);
  await page.waitForURL(/options\.html/);
  check("go/ opens the links page", page.url().includes("options.html"), page.url());

  let msg = await addInApp("Team-Docs", "https://example.test/team");
  check("adding in the app", msg === "Added go/team-docs.", msg);
  await page.locator("#links td", { hasText: "go/team-docs" }).waitFor({ timeout: 3000 }).catch(() => {});
  check("list shows the new link", (await page.locator("#links td", { hasText: "go/team-docs" }).count()) === 1);

  msg = await addInApp("wiki", "https://example.test/wiki", "  Team wiki and onboarding  ");
  check("adds with a description", msg === "Added go/wiki." && JSON.stringify(file.wiki) === JSON.stringify({ url: "https://example.test/wiki", description: "Team wiki and onboarding" }), JSON.stringify(file.wiki));
  check("plain links stay plain", typeof file.gh === "string" && typeof file["team-docs"] === "string");
  await page.locator("#links td", { hasText: "Team wiki and onboarding" }).waitFor({ timeout: 3000 }).catch(() => {});
  check("list shows the description", (await page.locator("#links td", { hasText: "Team wiki and onboarding" }).count()) === 1);
  await page.goto("http://go/wiki").catch(() => {});
  await page.waitForURL("https://example.test/wiki", { timeout: 5000 }).catch(() => {});
  check("described link opens", page.url() === "https://example.test/wiki", page.url());

  msg = await addInApp("GH", "https://example.test/elsewhere");
  check("refuses a taken name", msg.includes("already points to"), msg);

  mode.concurrentEdit = true;
  const putsBefore = puts.length;
  msg = await addInApp("c1", "https://example.test/c1");
  check("retries after someone else's edit", msg === "Added go/c1." && puts.length === putsBefore + 2, msg);
  check("keeps the other edit", file.other === "https://example.test/other" && file.c1 === "https://example.test/c1");

  mode.forbidden = true;
  msg = await addInApp("ro", "https://example.test/ro");
  check("read-only token explains itself", msg.includes("write access"), msg);
  mode.forbidden = false;

  mode.protectedBranch = true;
  msg = await addInApp("pb", "https://example.test/pb");
  check("protected branch explains itself without looping", msg.includes("requires pull requests") && msg.includes("rule"), msg);
  mode.protectedBranch = false;

  const putCount = puts.length;
  await page.fill("#link-name", "bad name");
  await page.fill("#link-url", "https://example.test/x");
  await page.click("#save-link");
  await page.waitForTimeout(500);
  check("form blocks a bad name", !(await page.$eval("#link-name", (el) => el.validity.valid)) && puts.length === putCount);

  // Grouped names: parts joined by single slashes.
  const validity = await page.$eval("#link-name", (el) =>
    ["payments/slack", "a/b/c", "a//b", "/a", "a/"].map((v) => ((el.value = v), el.validity.valid)),
  );
  check("form accepts grouped names only", JSON.stringify(validity) === "[true,true,false,false,false]", JSON.stringify(validity));
  const result = (fn) => sw.evaluate(fn).then(() => "ok", (e) => e.message);
  const refused = await result(() => addLink("a//b", "https://example.test/x"));
  check("background refuses an empty part", refused.includes("with / to group"), refused);

  // Groups: nested in the file, made on demand, and reserved: a name is a link or a group, not both.
  check("adds into a new group", (await result(() => addLink("Payments/Slack", "https://example.test/slack"))) === "ok" && JSON.stringify(file["payments"]) === '{"links":{"slack":"https://example.test/slack"}}', JSON.stringify(file["payments"]));
  check("adds into an existing group", (await result(() => addLink("payments/infra/grafana", "https://example.test/grafana"))) === "ok" && file["payments"].links.infra.links.grafana === "https://example.test/grafana", JSON.stringify(file["payments"]));
  const asLink = await result(() => addLink("payments", "https://example.test/x"));
  check("a group's name can't be a link", asLink.includes("is a group"), asLink);
  const underLink = await result(() => addLink("gh/sub", "https://example.test/x"));
  check("a link can't hold links", underLink.includes("is a link, so it can't hold"), underLink);
  check("describes a group", (await result(() => describeGroup("payments", "payments team"))) === "ok" && JSON.stringify(Object.keys(file["payments"])) === '["description","links"]' && file["payments"].description === "payments team", JSON.stringify(file["payments"]));
  const stored = await sw.evaluate(() => chrome.storage.local.get(["links", "groups"]));
  check("stores nested names flat", stored.links["payments/infra/grafana"]?.url === "https://example.test/grafana" && stored.groups["payments"]?.description === "payments team" && stored.groups["payments/infra"]?.description === "", JSON.stringify(stored.groups));
  check("deleting the last link drops an undescribed group", (await result(() => removeLink("payments/infra/grafana"))) === "ok" && !("infra" in file["payments"].links), JSON.stringify(file["payments"]));
  const notEmpty = await result(() => removeGroup("payments"));
  check("a group with links can't be deleted", notEmpty.includes("still has links") && "payments" in file, notEmpty);
  await result(() => removeLink("payments/slack"));
  check("a described group stays when empty", JSON.stringify(file["payments"]) === '{"description":"payments team","links":{}}', JSON.stringify(file["payments"]));
  check("an empty group can be deleted", (await result(() => removeGroup("payments"))) === "ok" && !("payments" in file), JSON.stringify(Object.keys(file)));
  // The file format: a version reads what it can of a newer file, and leaves out the rest with a reason.
  const parsed = await sw.evaluate(() => {
    const read = (text) => {
      try {
        return parseLinks(text);
      } catch (e) {
        return e.message;
      }
    };
    return {
      old: read('{"gh": "https://x.test"}'),
      badVersion: read('{"version": "1", "links": {}}'),
      future: read(JSON.stringify({ version: 2, settings: { x: 1 }, links: {
        a: "https://x.test/a",
        b: { alias: "a" },
        c: { url: "https://x.test/c", tags: ["t"], description: { en: "C" } },
        g: { owner: "sam", links: { d: "mailto:x@x.test" } },
      } })),
      mistakes: read(JSON.stringify({ version: 1, links: {
        "a/b": "https://x.test", both: { url: "https://x.test", links: {} }, dup: "https://x.test/1", DUP: "https://x.test/2", ok: "https://x.test/ok",
      } })),
    };
  });
  check("the old format says what to change", typeof parsed.old === "string" && parsed.old.includes('"version": 1'), parsed.old);
  check("a version that isn't a number is refused", parsed.badVersion.includes("whole number"), parsed.badVersion);
  check("a newer file opens what this version understands", Object.keys(parsed.future.links).join() === "a,c" && parsed.future.links.c.description === "" && "g" in parsed.future.groups && parsed.future.newer, JSON.stringify(parsed.future));
  check("entries it can't read are listed with a reason", parsed.future.skipped.map((e) => e.name).join() === "b,g/d" && parsed.future.skipped[0].reason.includes("Update"), JSON.stringify(parsed.future.skipped));
  check("mistakes are left out, not fatal", Object.keys(parsed.mistakes.links).join() === "dup,ok" && parsed.mistakes.skipped.map((e) => e.name).join() === "a/b,both,DUP", JSON.stringify(parsed.mistakes));

  // Editing keeps what this version doesn't know about, so it can't undo a newer version's work.
  envelope = { version: 1, settings: { theme: "dark" } };
  file = {
    ...file,
    tagged: { url: "https://example.test/t", tags: ["ops"] },
    team: { owner: "sam", links: { a: "https://example.test/a" } },
    later: { alias: "gh" },
  };
  sha = `s${++n}`;
  await result(() => updateLink("tagged", "https://example.test/t2", "Tagged"));
  check("editing a link keeps fields it doesn't know", JSON.stringify(file.tagged) === JSON.stringify({ url: "https://example.test/t2", description: "Tagged", tags: ["ops"] }), JSON.stringify(file.tagged));
  await result(() => removeLink("team/a"));
  check("a group holding other fields isn't pruned", JSON.stringify(file.team) === '{"owner":"sam","links":{}}', JSON.stringify(file.team));
  await result(() => describeGroup("team", "The team"));
  check("describing a group keeps fields it doesn't know", JSON.stringify(file.team) === '{"description":"The team","owner":"sam","links":{}}', JSON.stringify(file.team));
  check("the rest of the file is kept", JSON.stringify(envelope) === '{"version":1,"settings":{"theme":"dark"}}' && JSON.stringify(file.later) === '{"alias":"gh"}', JSON.stringify({ envelope, later: file.later }));
  const takenName = await result(() => addLink("later", "https://example.test/x"));
  check("a name it can't read isn't free to take", takenName.includes("already in links.json"), takenName);

  // A newer format is read but not edited, and the links page says so.
  envelope = { version: 2 };
  sha = `s${++n}`;
  const newerEdit = await result(() => addLink("nope", "https://example.test/nope"));
  check("a newer format won't be edited", newerEdit.includes("newer version") && !("nope" in file), newerEdit);
  await sw.evaluate(() => sync());
  const notes = await ctx.newPage();
  await notes.goto(`chrome-extension://${id}/options.html#links`);
  await notes.locator("#file-notes").waitFor();
  const noteText = await notes.textContent("#file-notes");
  check("the links page says what was left out, and why", noteText.includes("newer version") && noteText.includes("go/later") && noteText.includes("1 entry"), noteText);
  if (shots) await notes.screenshot({ path: `${shots}/file-notes.png` });
  await notes.close();
  envelope = { version: 1 };
  for (const name of ["tagged", "team", "later"]) delete file[name];
  sha = `s${++n}`;
  await sw.evaluate(() => sync());

  // The links page shows groups as a tree, and a group's pencil edits only its description.
  await result(() => addLink("payments/slack", "https://example.test/slack"));
  await result(() => addLink("payments/docs", "https://example.test/docs"));
  await result(() => describeGroup("payments", "payments team"));
  await page.goto("about:blank");
  await page.goto(app + "#links");
  await page.locator("#links tr.group", { hasText: "go/payments/" }).waitFor();
  const listed = await page.$$eval("#links tbody tr", (rows) => rows.map((r) => r.cells[0].textContent));
  check("links page nests the group", listed.join(",").includes("go/payments/,docs,slack"), listed.join(","));
  await page.click('button[aria-label="Edit go/payments"]');
  check("group dialog edits just the description", (await page.isHidden("#url-field")) && (await page.inputValue("#link-description")) === "payments team" && (await page.isHidden("#delete-link")));
  await page.fill("#link-description", "Everything for the payments team");
  await page.click("#save-link");
  await page.locator("#status", { hasText: "Saved go/payments." }).waitFor();
  check("group dialog saves the description", file["payments"].description === "Everything for the payments team", JSON.stringify(file["payments"]));
  await page.fill("#search", "everything for");
  const found = await page.$$eval("#links tbody tr", (rows) => rows.map((r) => r.cells[0].textContent));
  check("search finds groups by description", JSON.stringify(found) === '["go/payments/"]', JSON.stringify(found));
  await page.click("#links tr.group a");
  await page.locator("#heading", { hasText: "go/payments" }).waitFor({ timeout: 5000 }).catch(() => {});
  check("clicking a group on the links page opens its page", page.url().endsWith("go.html#payments") && (await page.textContent("#heading")) === "go/payments", page.url());
  await sw.evaluate(async () => {
    await removeLink("payments/slack");
    await removeLink("payments/docs");
    await removeGroup("payments");
  });

  // Edit: change the URL and description, keeping the name.
  await page.goto("about:blank");
  await page.goto(app + "#links");
  await page.locator("#links td", { hasText: "go/wiki" }).waitFor();
  await page.click('button[aria-label="Edit go/wiki"]');
  check("edit fills the dialog", (await page.inputValue("#link-url")) === "https://example.test/wiki" && (await page.inputValue("#link-description")) === "Team wiki and onboarding" && (await page.$eval("#link-name", (el) => el.readOnly)));
  await page.fill("#link-url", "https://example.test/wiki2");
  await page.fill("#link-description", "");
  msg = await save();
  check("edit saves", msg === "Saved go/wiki." && file.wiki === "https://example.test/wiki2" && puts.at(-1).message === "Update go/wiki", `${msg} ${JSON.stringify(file.wiki)}`);

  // Delete asks once more, in the button.
  await page.click('button[aria-label="Edit go/team-docs"]');
  await page.click("#delete-link");
  check("delete asks to confirm", (await page.textContent("#delete-link")) === "Confirm delete" && file["team-docs"]);
  await page.click("#delete-link");
  await page.locator("#status", { hasText: "Deleted" }).waitFor({ timeout: 5000 }).catch(() => {});
  check("delete removes it", !("team-docs" in file) && puts.at(-1).message === "Remove go/team-docs", JSON.stringify(Object.keys(file)));
  await page.waitForTimeout(300);
  check("list drops it", (await page.locator("#links td", { hasText: "go/team-docs" }).count()) === 0);

  // Search across name, description and URL.
  await page.keyboard.press("/");
  check("slash focuses search", await page.$eval("#search", (el) => el === document.activeElement));
  await page.keyboard.type("othe");
  const shown = await page.locator("#links tbody tr").count();
  check("search filters", shown === 1 && (await page.locator("#links td", { hasText: "go/other" }).count()) === 1, String(shown));
  await page.fill("#search", "zzz");
  check("no matches says so", (await page.isVisible("#no-matches")) && (await page.textContent("#no-matches")).includes("zzz"));
  await page.fill("#search", "");

  await page.goto(`${app}?url=${encodeURIComponent("https://example.test/page")}`);
  await page.locator("#link-dialog[open]").waitFor({ timeout: 3000 }).catch(() => {});
  check("toolbar prefill opens the dialog", (await page.inputValue("#link-url")) === "https://example.test/page");

  await page.goto("http://go/c1").catch(() => {});
  await page.waitForURL("https://example.test/c1", { timeout: 5000 }).catch(() => {});
  check("new link works right away", page.url() === "https://example.test/c1", page.url());

  // Screenshots: miss page, the list, and the dialog.
  await page.goto(`chrome-extension://${id}/go.html#nothing`);
  await page.locator("#heading", { hasText: "No go link" }).waitFor();
  await page.fill("#url", "https://example.test/nothing");
  await page.fill("#description", "Something new");
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    shots && await page.screenshot({ path: `${shots}/go-miss-${scheme}.png`, fullPage: true });
  }
  await page.goto(app + "#links");
  await page.locator("#links td", { hasText: "go/wiki" }).waitFor();
  await page.mouse.move(600, 300);
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    shots && await page.screenshot({ path: `${shots}/app-links-${scheme}.png`, fullPage: true });
  }
  await page.click('button[aria-label="Edit go/wiki"]');
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    shots && await page.screenshot({ path: `${shots}/app-dialog-${scheme}.png` });
  }
  await page.keyboard.press("Escape");
  await page.goto(app + "#settings");
  await page.waitForTimeout(300);
  await page.emulateMedia({ colorScheme: "light" });
  shots && await page.screenshot({ path: `${shots}/app-settings-light.png`, fullPage: true });
  check("repo list includes repos past the first 100", (await page.locator("#repo option").count()) === 101 && (await page.inputValue("#repo")) === "alaycock/golinks-data", String(await page.locator("#repo option").count()));
  await page.goto(app + "#links");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#links td", { hasText: "go/wiki" }).waitFor();
  shots && await page.screenshot({ path: `${shots}/app-links-phone.png`, fullPage: true });

  // Before setup, only the built-in guides work.
  await page.setViewportSize({ width: 1280, height: 800 });
  await sw.evaluate(() => chrome.storage.local.remove(["config", "links"]));
  await ctx.route("https://alaycock.github.io/**", (r) => r.fulfill({ status: 200, body: "guide" }));
  await page.goto("http://go/install").catch(() => {});
  await page.waitForURL("https://alaycock.github.io/git-go-links/install/", { timeout: 5000 }).catch(() => {});
  check("go/install works before setup", page.url() === "https://alaycock.github.io/git-go-links/install/", page.url());
  await page.goto("http://go/golinks").catch(() => {});
  await page.waitForURL("https://alaycock.github.io/git-go-links/guide/", { timeout: 5000 }).catch(() => {});
  check("go/golinks works before setup", page.url() === "https://alaycock.github.io/git-go-links/guide/", page.url());
  await page.goto("http://go/wiki").catch(() => {});
  await page.locator("#setup").waitFor({ timeout: 5000 }).catch(() => {});
  check("other names point to setup", (await page.isVisible("#setup")) && !(await page.isVisible("#add")));
  shots && await page.screenshot({ path: `${shots}/go-not-set-up-light.png`, fullPage: true });
  await page.goto(app);
  await page.waitForTimeout(300);
  check("app opens on settings before setup", await page.isVisible("#view-settings"));
  await ctx.close();
});
