// Signed-in screenshot of a web hot-reload preview (OS006; infra/local/web-dev.sh capture). Development only. Runs in
// the pinned browser-test image (infra/compose/browser.yml) in the preview's web network namespace, where the preview's
// TLS proxy listens on 127.0.0.1:543, with the run's identity volume read-only at /identity and the output directory at
// /out. Core names the preview's port (PLATFORM_HOST_PORT), so a loopback forwarder serves that port on 543 here.
// Chromium trusts exactly this stack's leaf key (its SPKI pin), never certificate errors in general, and each run uses
// a new profile. It signs in as the seeded test user alice through the stack's own emulator; her password is read from
// the run's users file and never printed or written.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import net from "node:net";

const { chromium } = createRequire("/app/")("@playwright/test");

const port = Number(process.env.WEB_DEV_HTTPS_PORT);
const project = process.env.WEB_DEV_PROJECT;
const path = process.env.CAPTURE_PATH || "/account";
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("WEB_DEV_HTTPS_PORT is required");
if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(project ?? "")) throw new Error("WEB_DEV_PROJECT is required");
if (!/^\/[A-Za-z0-9._~/?=&%-]*$/.test(path)) throw new Error("CAPTURE_PATH must be a path");

const EMULATOR = "http://emulator:4100";
const origin = `https://org-a.localhost:${port}`;
const pin = readFileSync("/identity/spki.txt", "utf8").trim();
if (!/^[A-Za-z0-9+/]{43}=$/.test(pin)) throw new Error("/identity/spki.txt is not an SPKI pin");
const alice = JSON.parse(readFileSync("/identity/browser/users.json", "utf8")).users.find((u) => u.name === "alice");
if (!alice) throw new Error("the run's users file has no alice");

function forward() {
  if (port === 543) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const srv = net.createServer((c) => {
      const u = net.connect(543, "127.0.0.1");
      c.pipe(u).pipe(c);
      c.on("error", () => u.destroy());
      u.on("error", () => c.destroy());
    });
    srv.once("error", reject);
    srv.listen(port, "127.0.0.1", () => resolve(srv));
  });
}

const server = await forward();
const browser = await chromium.launch({ args: [`--ignore-certificate-errors-spki-list=${pin}`] });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(`${origin}/sign-in?return_to=${encodeURIComponent(path)}`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.origin === EMULATOR, { timeout: 30000 });
  await page.locator("#email").fill(alice.email);
  await page.getByRole("button", { name: "Continue" }).click();
  const password = page.locator('input[name="password"]');
  await password.fill(alice.password);
  await password.press("Enter");
  await page.waitForURL((u) => u.origin === origin, { timeout: 30000 });
  const response = await page.goto(`${origin}${path}`, { waitUntil: "load" });
  const file = `${project}-${new Date().toISOString().replace(/[:.]/g, "-")}.png`;
  await page.screenshot({ path: `/out/${file}` });
  const u = new URL(page.url());
  console.log(JSON.stringify({ url: `${u.origin}${u.pathname}`, status: response?.status() ?? null, title: await page.title(), screenshot: file }));
} finally {
  await browser.close();
  server?.close();
}
