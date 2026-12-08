// Shared setup for the Chromium tests: load the extension, mock the network, report checks.
// Lets ctx.route() mock requests from the extension's service worker. Must be set before Playwright loads.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = "1";
const path = require("node:path");
const { chromium } = require("playwright");

const EXT = path.resolve(__dirname, "../extension");
// Set SCREENSHOTS to a folder to save screenshots while the tests run.
const shots = process.env.SCREENSHOTS;

async function launch() {
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  return { ctx, sw, id: new URL(sw.url()).host };
}

function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!ok) process.exitCode = 1;
}

function run(test) {
  test().catch((e) => {
    console.error("FAILED:", e);
    process.exit(1);
  });
}

module.exports = { launch, check, run, shots };
