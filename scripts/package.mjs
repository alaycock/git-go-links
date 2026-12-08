// Builds store-ready zips in dist/: one for the Chrome Web Store, one for Firefox Add-ons.
// Each gets a manifest with only its own browser's keys, so neither store warns about the other's.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// fileURLToPath decodes %20 and friends, so paths with spaces work.
const root = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(readFileSync(`${root}extension/manifest.json`, "utf8"));
rmSync(`${root}dist`, { recursive: true, force: true });

const targets = {
  chrome: (m) => {
    delete m.background.scripts;
    delete m.browser_specific_settings;
    // Only Firefox asks for search access; Chrome opens go/ addresses once it has visited one.
    delete m.optional_host_permissions;
  },
  firefox: (m) => {
    delete m.background.service_worker;
  },
};

for (const [browser, adjust] of Object.entries(targets)) {
  const dir = `${root}dist/${browser}`;
  mkdirSync(dir, { recursive: true });
  cpSync(`${root}extension`, dir, { recursive: true });
  const m = structuredClone(manifest);
  adjust(m);
  writeFileSync(`${dir}/manifest.json`, `${JSON.stringify(m, null, 2)}\n`);
  const zip = `${root}dist/git-go-links-${browser}-${manifest.version}.zip`;
  execFileSync("zip", ["-qrX", zip, ".", "-x", ".*"], { cwd: dir });
  console.log(zip);
}
