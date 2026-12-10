// Releases a new version to both stores with one command:
//
//   npm run release              1.0.0 → 1.0.1
//   npm run release -- minor     1.0.0 → 1.1.0
//   npm run release -- major     1.0.0 → 2.0.0
//   npm run release -- 1.4.2     exactly that version
//
// It bumps the version in extension/manifest.json, commits and tags it, and pushes both to GitHub.
// The tag starts the release workflow, which tests the build, makes a GitHub release with both zips,
// and submits each zip to its store for review. Add --yes to skip the confirmation, --dry-run to only
// show what would happen, and --no-watch to return once pushed instead of following the workflow.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const MANIFEST = "extension/manifest.json";
const STORES = [
  { name: "Chrome Web Store", secrets: ["CWS_SERVICE_ACCOUNT_KEY", "CWS_PUBLISHER_ID"] },
  { name: "Firefox Add-ons", secrets: ["AMO_API_KEY", "AMO_API_SECRET"] },
];

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const bump = args.find((a) => !a.startsWith("-")) ?? "patch";
const dryRun = flag("--dry-run");

const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
const fail = (message) => {
  console.error(`\n✗ ${message}`);
  process.exit(1);
};
// gh is optional: without it, the release still goes out; we just can't check secrets or follow the run.
const gh = (...a) => {
  const r = spawnSync("gh", a, { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
};

// 1. Only release what's on main and already on GitHub, so the tag matches what everyone has.
const branch = git("rev-parse", "--abbrev-ref", "HEAD");
if (branch !== "main") fail(`Switch to main first. You're on ${branch}.`);
if (git("status", "--porcelain", "--untracked-files=no")) fail("Commit or stash your changes first.");
git("fetch", "--quiet", "origin", "main", "--tags");
if (git("rev-list", "--count", "HEAD..origin/main") !== "0") fail("origin/main has commits you don't. Pull first.");

// 2. Work out the new version.
const text = readFileSync(`${root}${MANIFEST}`, "utf8");
const current = JSON.parse(text).version;
const parse = (v) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split(".").map(Number) : null);
const [major, minor, patch] = parse(current) ?? fail(`${MANIFEST} has version ${current}, which isn't x.y.z.`);
const next =
  { patch: `${major}.${minor}.${patch + 1}`, minor: `${major}.${minor + 1}.0`, major: `${major + 1}.0.0` }[bump] ??
  (parse(bump) ? bump : fail(`Use patch, minor, major or a version like 1.2.3, not "${bump}".`));
const compare = (a, b) => a.map((n, i) => n - b[i]).find((d) => d !== 0) ?? 0;
if (compare(parse(next), [major, minor, patch]) <= 0) fail(`${next} isn't newer than ${current}. The stores only accept higher versions.`);
const tag = `v${next}`;
if (git("tag", "--list", tag) || git("ls-remote", "--tags", "origin", tag)) fail(`${tag} already exists.`);

// 3. Say what will happen, including which stores will be skipped for want of secrets.
const repo = gh("repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner");
const secrets = repo ? gh("secret", "list", "--json", "name", "--jq", ".[].name")?.split("\n") : null;
console.log(`\nRelease Git Go Links ${current} → ${next}`);
console.log(`  • Commit "Release ${tag}", tag ${tag}, and push both to origin`);
console.log("  • GitHub runs the tests, then makes a release with both zips");
for (const store of STORES) {
  const missing = secrets && store.secrets.filter((s) => !secrets.includes(s));
  if (!secrets) console.log(`  • Submits to ${store.name}, if its secrets are set`);
  else if (missing.length) console.log(`  • Skips ${store.name}: set ${missing.join(" and ")} in the repo's Actions secrets`);
  else console.log(`  • Submits to ${store.name} for review`);
}
if (dryRun) {
  console.log("\nDry run: nothing changed.");
  process.exit(0);
}
if (!flag("--yes") && !flag("-y")) {
  if (!process.stdin.isTTY) fail("Add --yes to release without a prompt.");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question("\nRelease it? [y/N] ");
  rl.close();
  if (!/^y(es)?$/i.test(answer.trim())) fail("Stopped. Nothing changed.");
}

// 4. Bump, commit, tag and push. Touch only the version line, so the file's formatting stays as it is.
writeFileSync(`${root}${MANIFEST}`, text.replace(`"version": "${current}"`, `"version": "${next}"`));
git("commit", "--quiet", "-m", `Release ${tag}`, "--", MANIFEST);
git("tag", "-a", tag, "-m", tag);
try {
  // Atomic, so GitHub gets both the commit and the tag, or neither.
  execFileSync("git", ["push", "--atomic", "--quiet", "origin", "main", tag], { cwd: root, stdio: "inherit" });
} catch {
  git("tag", "-d", tag);
  git("reset", "--quiet", "--soft", "HEAD~1");
  git("restore", "--staged", "--worktree", MANIFEST);
  fail("Push failed, so nothing was released. Your copy is back as it was.");
}
console.log(`\n✓ Pushed ${tag}.`);

// 5. Follow the release workflow, so you see whether each store got it.
if (!repo || flag("--no-watch")) {
  console.log("The release workflow on GitHub takes it from here.");
  process.exit(0);
}
let run = null;
for (let i = 0; i < 20 && !run; i++) {
  await new Promise((r) => setTimeout(r, 3000));
  run = gh("run", "list", "--workflow", "release.yml", "--branch", tag, "--limit", "1", "--json", "databaseId", "--jq", ".[0].databaseId");
}
if (!run) {
  console.log(`Follow the release at https://github.com/${repo}/actions/workflows/release.yml`);
  process.exit(0);
}
console.log(`Following https://github.com/${repo}/actions/runs/${run} (Ctrl-C stops watching, not the release)\n`);
const watched = spawnSync("gh", ["run", "watch", run, "--exit-status", "--interval", "10"], { cwd: root, stdio: "inherit" });
if (watched.status !== 0) fail(`The release workflow failed. See https://github.com/${repo}/actions/runs/${run}`);
console.log(`\n✓ ${tag} is out for review. Each store publishes it once it's approved.`);
