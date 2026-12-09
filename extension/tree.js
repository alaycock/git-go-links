// Lays out links and groups as an indented tree, for the links page and group pages.
// `links` and `groups` are the flat maps the background stores, keyed by names like "ai-platform/slack".

const parentOf = (name) => (name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "");
const countLinks = (links, group) => Object.keys(links).filter((name) => name.startsWith(`${group}/`)).length;

// Rows under `root` ("" for everything), in order: { name, label, depth, url, description } for a link,
// or { name, label, depth, group: true, description, count } for a group, where count is only used to tell
// whether it's empty (only an empty group can be deleted). A group with one item and no description folds
// into it, so a lone "infra" > "grafana" shows as "infra/grafana".
function treeRows(links, groups, root = "") {
  const names = [...Object.keys(groups), ...Object.keys(links)];
  const childrenOf = (group) => names.filter((name) => parentOf(name) === group).sort();
  const rows = [];
  const add = (name, depth, parent) => {
    while (groups[name] && !groups[name].description && childrenOf(name).length === 1) name = childrenOf(name)[0];
    const label = parent ? name.slice(parent.length + 1) : name;
    if (links[name]) return rows.push({ name, label, depth, ...links[name] });
    rows.push({ name, label, depth, group: true, description: groups[name].description, count: countLinks(links, name) });
    for (const child of childrenOf(name)) add(child, depth + 1, name);
  };
  for (const child of childrenOf(root)) add(child, 0, root);
  return rows;
}

// A table row for a tree row. Links open their URL; groups open their own page, go/<group>.
// `label` overrides the name shown; `actions` fills a third cell, for the links page's edit buttons.
function treeRow(item, { label = item.label, actions } = {}) {
  const row = document.createElement("tr");
  if (item.group) row.className = "group";
  const nameCell = row.insertCell();
  nameCell.className = "name";
  nameCell.style.setProperty("--depth", item.depth ?? 0);
  const open = document.createElement("a");
  open.href = item.group ? `go.html#${item.name}` : item.url.replace(/\{(\*|\d+)(?::([^}]*))?\}/g, (_, n, fallback) => fallback ?? "");
  open.textContent = item.group ? `${label}/` : label;
  open.title = `go/${item.name}`;
  nameCell.append(open);

  // The description and URL share one line to keep long lists compact; a group shows just its description.
  const opens = document.createElement("div");
  opens.className = "opens";
  if (item.description) {
    const text = document.createElement("span");
    text.className = "description";
    text.textContent = text.title = item.description;
    opens.append(text);
  }
  if (!item.group) {
    const shown = document.createElement("span");
    shown.className = "url";
    shown.textContent = shown.title = item.url;
    opens.append(shown);
  }
  row.insertCell().append(opens);

  if (actions) actions(row.insertCell(), item);
  return row;
}
