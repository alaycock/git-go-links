# Store listings

Copy for the Chrome Web Store and Firefox Add-ons forms. Build the packages with `node scripts/package.mjs`, which writes a zip for each store to `dist/`.

## Both stores

- **Name:** Git Go Links
- **Summary:** Type go/name in the address bar to open a link from your team's GitHub repo.
- **Homepage:** https://alaycock.github.io/git-go-links/
- **Support:** https://github.com/alaycock/git-go-links/issues
- **Privacy policy:** https://alaycock.github.io/git-go-links/privacy/
- **License:** MIT

**Description:** in [`chrome-description.txt`](chrome-description.txt), plain text for the Chrome Web Store. [`firefox-description.md`](firefox-description.md) has the same wording in Markdown for Firefox Add-ons. Open either file and copy all of it.

## Chrome Web Store

Live at https://chromewebstore.google.com/detail/git-go-links/cofghjnalijadioehiooaaloaebgmfon

Upload `dist/git-go-links-chrome-<version>.zip`.

**Store listing**

- **Category:** Productivity → Tools
- **Language:** English
- **Screenshots (1280×800):** `screenshot-1-links.png` to `screenshot-5-settings.png`
- **Small promo tile (440×280):** `promo-small-440x280.png`
- **Marquee promo tile (1400×560):** `promo-marquee-1400x560.png`

**Privacy practices**

- **Single purpose:** Open short go/ links from a team's shared list of links, stored in a GitHub repo.
- **storage:** Keeps the GitHub sign-in, the chosen repo, and a local copy of the links so they open instantly.
- **alarms:** Checks GitHub for changed links once a minute.
- **activeTab:** When you click the toolbar button, reads the current page's address so you can save it as a new link.
- **declarativeNetRequestWithHostAccess:** Redirects addresses that start with go/ to the matching link. Only touches go/ addresses.
- **Host permissions:**
  - `http://go/*`, `https://go/*`: the go/ addresses the extension opens.
  - `https://api.github.com/*`: reads and saves the links file in the user's GitHub repo.
  - `https://github.com/*`: GitHub sign-in (device flow).
- **Remote code:** No, I am not using remote code.
- **Data usage:** check **Authentication information** only. Tick all three certifications.

**Test instructions** (optional field)

```text
go/install and go/golinks open the guides without signing in. To test the rest, click "Sign in with GitHub" on the settings page, approve the code on GitHub, then click "Create a private repo", give the Git Go Links app access to it, and click "Use this repo", then "Set up repo" to confirm. The extension adds starter links; type go/links to open the links file.
```

## Firefox Add-ons

Live at https://addons.mozilla.org/firefox/addon/git-go-links/

Upload `dist/git-go-links-firefox-<version>.zip`, and choose **On this site** so it's listed.

- **Source code:** No to "Do you use any of the following". The JavaScript, HTML and CSS ship as written, with no bundler, minifier or template engine. `scripts/package.mjs` only copies the folder and drops the other browser's keys from `manifest.json`.
- **Categories:** Search Tools
- **Data collection:** declared in the manifest as authentication information.
- **Optional permissions:** `www.google.com`, `www.bing.com` and `duckduckgo.com`, requested from the settings page to catch searches for go/ names. The Chrome package doesn't include them.

**Description:** in [`firefox-description.md`](firefox-description.md). Its first paragraph is the first 250 characters the form asks to make count.

**Notes to reviewer**

```text
No build step: the package is the extension folder from https://github.com/alaycock/git-go-links as written. go/install and go/golinks open the guides without signing in. Everything else needs a GitHub sign-in through GitHub's device flow; the token is stored in browser.storage.local and sent only to api.github.com.

Firefox searches for go/name instead of opening it. On install, the settings page (the #firefox-setup card in options.html) asks the user to click "Allow go/ links", which requests the optional host permissions for www.google.com, www.bing.com and duckduckgo.com. A declarativeNetRequest rule (SEARCH_FILTER in background.js) then redirects only searches whose q parameter starts with go/ to the extension's go.html; other searches are untouched, and nothing is read or stored. Without that access the rule never fires.

Users who decline can expand "Change a Firefox setting instead", which shows how to set browser.fixup.domainwhitelist.go to true in about:config themselves. The extension never reads or sets that preference: "Copy" puts its name on the clipboard and "I've done this" only stores a flag in browser.storage.local.

To test: click "Allow go/ links" on the settings page, then type go/install in the address bar.
```
