# Git Go Links

Type `go/name` in Chrome or Firefox to open a shared link. Your team keeps its links in a `links.json` file in a private GitHub repo, and this extension syncs them. There's no server to run.

The [site](https://alaycock.github.io/git-go-links/) has a [setup guide](https://alaycock.github.io/git-go-links/install/) and a [usage guide](https://alaycock.github.io/git-go-links/guide/) written for everyone. `go/install` and `go/golinks` open them, even before setup. The site lives in [`docs`](docs) and is served by GitHub Pages.

## Install

- **Chrome:** install [Git Go Links from the Chrome Web Store](https://chromewebstore.google.com/detail/git-go-links/cofghjnalijadioehiooaaloaebgmfon).
- **From source:** clone this repo and load the `extension` folder.
  - **Chrome:** open `chrome://extensions`, turn on Developer mode, click **Load unpacked**, and pick the folder. To update, pull and click the reload button on the extension's card.
  - **Firefox 140 or later:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and pick `extension/manifest.json`. Firefox removes it when it restarts. To keep it installed, have Mozilla sign it as an [unlisted add-on](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/), which is free, then install the signed `.xpi` file.

## Set up

The extension opens its settings when you install it.

1. Click **Sign in with GitHub** and enter the code it shows on GitHub.
2. Pick the repo for your links. If only one repo the app can reach has a `links.json`, the extension picks it for you; if several do, it asks. To start a new one, use the settings page's links to create a private repo and give the Git Go Links app access to it. To join your team's, ask whoever owns the repo to give the app access to it.
3. Click **Use this repo**. If the repo has no `links.json`, the extension asks before adding one with `go/install`, `go/golinks` and `go/links`, plus a short README if there isn't one. It warns you when the repo already holds other files, since that's usually the wrong repo.

Teammates need write access to the repo to add or change links. The extension commits straight to the default branch, so saving fails if that branch requires pull requests; the error says so.

The extension can only reach repos you've given the Git Go Links app access to, and only their files. Your sign-in stays in your browser. To revoke it, remove Git Go Links under **Applications** in your GitHub settings.

`links.json` holds a format `version` and your `links`, which map names to `http(s)` URLs. A link can also have a description, which shows in the list and in address bar suggestions:

```json
{
  "version": 1,
  "links": {
    "standup": "https://meet.google.com/abc-defg-hij",
    "roadmap": {
      "url": "https://docs.google.com/document/d/...",
      "description": "Product roadmap for this quarter"
    }
  }
}
```

Add, change, or remove links from the extension, or edit the file on GitHub. Names ignore case. Everyone's browser picks up the change within a minute, or right away when they open a name it doesn't know yet. If an edit leaves the file unreadable, like broken JSON, the extension keeps the last good links and shows the error at `go/`. An entry it can't use, like a link that isn't `http(s)`, is left out and listed at the top of `go/`, and everything else keeps working.

## Use

- `go/name` opens the link.
- `go/` opens the links page, where you can search every link by name, description or URL. Press `/` to jump to the search box.
- If you open a name that doesn't exist, the page suggests the five closest names.
- To add a link, open a name that doesn't exist yet, click **New link** on the links page, or click the toolbar button to start from the page you're on.
- To change or delete a link, click the pencil next to it on the links page. To rename one, add the new name and delete the old.
- Every change is committed straight to the links repo's default branch as you, so you need write access to the repo.
- Chrome opens `go/name` as an address once it has visited `http://go/`, which the extension does when it's installed. If history is cleared, open any `http://go/` link once.
- Firefox searches for `go/name` instead of opening it. The settings page asks, once, to let the extension catch those searches on Google, Bing and DuckDuckGo. If you'd rather not grant that, set `browser.fixup.domainwhitelist.go` to `true` in `about:config` instead; the settings page walks you through it.
- Typing `go`, a space, then the name works in both, and suggests names as you type.

## Groups

A group gathers related links under one name. In `links.json`, a group has `links` instead of a `url`, an optional description, and can hold other groups:

```json
{
  "version": 1,
  "links": {
    "payments": {
      "description": "Links for the payments team",
      "links": {
        "slack": "https://acme.slack.com/archives/C0123",
        "docs": { "url": "https://docs.acme.dev/payments", "description": "Payments docs" },
        "infra": {
          "links": {
            "grafana": "https://grafana.acme.dev/d/payments",
            "logs": "https://logs.acme.dev/payments"
          }
        }
      }
    }
  }
}
```

- `go/payments` lists everything in the group as an indented tree, and `go/payments/slack` opens the Slack link. `go/payments/infra` lists just the infra links.
- A name is either a link or a group, never both. Once `payments` is a group, nobody can add a link called `payments`, and a link can't have links inside it.
- To add a link to a group, give it the full name, like `payments/roadmap`. The group is made if it doesn't exist yet, and an empty group without a description goes away when its last link is deleted.
- To describe a group, click the pencil next to it on the links page.
- A group with one item and no description shows on one line, like `infra/grafana`.

## Variables

Anything you type after the name is passed to the link. By default it goes on the end:

| Link | You type | Opens |
|---|---|---|
| `"main": "https://github.com/acme/app/blob/main"` | `go/main/src/app.ts` | `https://github.com/acme/app/blob/main/src/app.ts` |
| `"pr": "https://github.com/acme/app/pull"` | `go/pr/123` | `https://github.com/acme/app/pull/123` |
| `"search": "https://github.com/search?type=code"` | `go/search?q=TODO` | `https://github.com/search?type=code&q=TODO` |

To put it somewhere else, mark the spot with `{*}`:

| Link | You type | Opens |
|---|---|---|
| `"team": "https://github.com/orgs/acme/teams/{*}/members"` | `go/team/design` | `https://github.com/orgs/acme/teams/design/members` |
| `"user": "https://github.com/{*}?tab=repositories"` | `go/user/alaycock` | `https://github.com/alaycock?tab=repositories` |

Every `{*}` gets the whole rest of what you typed, without the leading `/`. If you type nothing after the name, `{*}` is left empty.

To take what you typed one part at a time, use `{1}`, `{2}` and so on. `{1:main}` uses `main` when you leave that part out:

| Link | You type | Opens |
|---|---|---|
| `"compare": "https://github.com/acme/app/compare/{1:main}...{2}"` | `go/compare/abc123` | `https://github.com/acme/app/compare/main...abc123` |
| | `go/compare/abc123/def456` | `https://github.com/acme/app/compare/abc123...def456` |

- When you type fewer parts than the link has variables, the ones with a default keep it, and your parts fill the rest in order.
- The last variable takes any extra parts, slashes included, so `go/compare/main/adam/fix` compares `main` with the `adam/fix` branch.
- A query you type, like `?w=1`, goes on the end.

## Fork it

To run your own copy, [register a GitHub App](https://github.com/settings/apps/new) with device flow on, expiring user tokens off, Contents set to read and write, and webhooks off. Put its client ID and URL slug in `GITHUB_APP` in [`extension/github.js`](extension/github.js). To host your own guides, change `SITE` in [`extension/guides.js`](extension/guides.js).

## Test

```sh
npm install
npx playwright install chromium
npm test
```

The tests load the extension into Chromium with GitHub mocked, and into a real Firefox over WebDriver BiDi. They look for Firefox in its usual place; set `FIREFOX_BIN` to use another. Set `SCREENSHOTS` to a folder to save screenshots of each page. CI runs them on every push and pull request.

## File format and older versions

Teammates update the extension at different times, so `links.json` is read the same careful way by every version:

- Fields and top-level keys a version doesn't know are ignored, and kept when it edits that entry. New optional fields, like tags on a link, need no format change.
- An entry a version can't read, like a new kind of link, is left out and listed on the links page. The rest still work.
- `version` goes up only for a change an older version would get wrong rather than just miss. A version that sees a higher number still opens every link it can, but won't edit the file, and asks to be updated.

The reader is `parseLinks` in [`extension/background.js`](extension/background.js).

## Release

From an up-to-date `main`, run:

```sh
npm run release            # 1.0.0 → 1.0.1
npm run release -- minor   # 1.0.0 → 1.1.0, or major, or an exact version like 1.4.2
```

It shows what it's about to do and asks first. Then it bumps `version` in [`extension/manifest.json`](extension/manifest.json), commits and tags it, and pushes both. The tag starts the release workflow, which runs the tests, attaches a zip for each store to a GitHub release, and submits each zip to its store for review. The command follows the workflow until it's done; Ctrl-C stops watching, not the release. `--dry-run` shows the plan without changing anything.

To build the zips locally, run `npm run package`; they land in `dist/`. [`store/`](store) holds the listing copy, screenshots and promo images.

Each store step is skipped until you add its secrets under the repo's **Settings → Secrets and variables → Actions**. Without them, upload the zips from the release in each store's dashboard.

**Chrome Web Store**

1. In [Google Cloud](https://console.cloud.google.com/), pick or create a project, enable the **Chrome Web Store API**, and create a service account. It needs no roles.
2. Create a JSON key for the service account.
3. In the Chrome Web Store [developer dashboard](https://chrome.google.com/webstore/devconsole), add the service account's email under **Account**. A publisher can have only one.
4. Add two secrets: `CWS_SERVICE_ACCOUNT_KEY`, the whole JSON key file, and `CWS_PUBLISHER_ID`, from the dashboard's publisher settings.

Updates keep the listing's current visibility. If you change visibility in the dashboard, publish once by hand there before the workflow can publish again.

**Firefox Add-ons**

1. On addons.mozilla.org, open [Manage API Keys](https://addons.mozilla.org/developers/addon/api/key/) and generate credentials.
2. Add two secrets: `AMO_API_KEY`, the JWT issuer, and `AMO_API_SECRET`, the JWT secret.

## License

[MIT](LICENSE)
