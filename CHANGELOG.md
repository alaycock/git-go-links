# Changelog

## 1.1.0 (2026-12-10)

### Breaking

- `links.json` now holds a format version, with your links inside `links`:

  ```json
  { "version": 1, "links": { "standup": "https://meet.google.com/abc-defg-hij" } }
  ```

  To update a file from 1.0.0, move everything into `"links"` and add `"version": 1`. Version 1.1.0 can't read the old format, and 1.0.0 can't read the new one. Newer versions will keep reading this one (see [File format and older versions](README.md#file-format-and-older-versions)).

### Added

- **Numbered variables.** `{1}`, `{2}` and so on take the parts typed after a link's name, one at a time. `{1:main}` uses `main` when that part is left out, and the last variable takes any extra parts. For example, `go/compare/abc123` can open `compare/main...abc123`.
- **Suggestions for a mistyped name.** Opening a name that doesn't exist suggests the closest ones, so `go/enrichment` finds `go/enrichment-status`.
- **Finds your team's repo after sign-in.** If only one repo the app can reach has a `links.json`, the extension uses it, and teammates don't have to pick it.
- **Entries a version can't read are left out, not fatal.** The links page lists them with a reason, and `go/<name>` says why it can't open. Every other link keeps working.
- The extension's pages have its icon in the tab.

### Changed

- **Clearer repo picker.** Each repo is marked "in use", "has go links" or "not set up". The button says what it will do: **In use**, **Use this repo**, **Switch to this repo**, or **Set up this repo…**. When no repo has go links, nothing is picked until you choose.
- **Unfinished setup is easy to spot.** Until a repo is chosen, the repo card is outlined with a **Not set up** badge. The sidebar shows a box when setup isn't finished, sign-in has expired or syncing fails, with a button to fix it.
- **Group pages list the links first.** The add form is folded below the list, and long names, descriptions and URLs wrap instead of being cut off.
- **GitHub's sign-in page opens in a small window** beside the code it asks for, and closes when you're done. Firefox for Android still uses a tab.
- **Editing keeps what this version doesn't know.** Editing a link or group no longer drops fields added by a newer version or by hand.

### Fixed

- **Sign-in no longer stops after eight hours.** GitHub sign-ins expire after eight hours, and 1.0.0 then stopped syncing. The extension now renews the sign-in before it expires. If it can't, it shows **Sign in again** and keeps your repo, so syncing picks up where it left off.

## 1.0.0 (2026-12-08)

First release.

- Type `go/name` to open a link from your team's `links.json` in a GitHub repo, or type `go` and a space to search your links from the address bar.
- Add, edit and delete links from the extension. Each change is committed to the repo as you.
- Group related links under one name, with descriptions, and nest groups.
- Pass extra words to a link: `go/pr/123` opens pull request 123, and `{*}` places them anywhere in the URL.
- In Firefox, one click lets the extension open go/ names that Firefox would otherwise search for.
