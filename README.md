# Go links

Type `go/name` in Chrome to open a shared link. Your team keeps its links in a `links.json` file in a private GitHub repo, and this extension syncs them. There's no server to run.

## Set up a links repo

Create a private GitHub repo with a `links.json` that maps names to `http(s)` URLs:

```json
{
  "standup": "https://meet.google.com/abc-defg-hij",
  "roadmap": "https://docs.google.com/document/d/..."
}
```

To add or change a link, edit the file on GitHub. Names ignore case. Everyone's browser picks up the change within a minute, or right away when they open a name it doesn't know yet. If an edit breaks the file, the extension keeps the last good links and shows the error at `go/`.

## Install

1. Clone this repo.
2. In Chrome, open `chrome://extensions`, turn on Developer mode, click **Load unpacked**, and pick the `extension` folder.
3. Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with access to only your links repo and **Contents: Read-only**. If the repo belongs to an organization, the organization may need to approve the token.
4. In the extension's options, enter the links repo as `owner/name` and the token, then click **Save and sync**.

The token stays in your browser and is sent only to api.github.com. To update the extension, pull and click the reload button on its card in `chrome://extensions`.

## Use

- `go/name` opens the link.
- `go/name/more/path` adds `/more/path` to the link, and `go/name?q=x` adds the query.
- `go/` lists every link.
- If Chrome searches `go/name` instead of opening it, type `go`, a space, then the name. This also suggests names as you type.

## License

[MIT](LICENSE)
