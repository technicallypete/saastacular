// Signed-in screenshot of a web hot-reload preview (OS006; infra/local/web-dev.sh capture). Development only. Runs in
// the pinned browser-test image (infra/compose/browser.yml) in the preview's web network namespace, where the preview's
// TLS proxy listens on 127.0.0.1:543, with the run's identity volume read-only at /identity and the output directory at
// /out. Core names the preview's port (PLATFORM_HOST_PORT), so a loopback forwarder serves that port on 543 here.
// Chromium trusts exactly this stack's leaf key (its SPKI pin), never certificate errors in general, and each run uses
// a new profile. It signs in as the seeded test user alice through the stack's own emulator; her password is read from
// the run's users file and never printed or written. The run fails (exit 1, no screenshot counted) unless the sign-in
// returns to the preview, the signed-in account page renders for that session (200, /account, #account-title) and the
// requested page answers 2xx at the requested path without being sent back to sign-in. A failed run saves a separate
// <project>-<time>-FAILED.png for diagnosis.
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
const stamp = `${project}-${new Date().toISOString().replace(/[:.]/g, "-")}`;
let page;
function check(ok, what) {
  if (!ok) throw new Error(`not signed in or not served: ${what}`);
}
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  page = await context.newPage();
  await page.goto(`${origin}/sign-in?return_to=/account`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.origin === EMULATOR, { timeout: 30000 });
  await page.locator("#email").fill(alice.email);
  await page.getByRole("button", { name: "Continue" }).click();
  const password = page.locator('input[name="password"]');
  await password.fill(alice.password);
  await password.press("Enter");
  await page.waitForURL((u) => u.origin === origin, { timeout: 30000 });
  // The account page redirects an anonymous request to /sign-in, so a 200 at /account with its title is a session.
  const account = await page.goto(`${origin}/account`, { waitUntil: "load" });
  check(account?.status() === 200, `/account answered ${account?.status() ?? "nothing"}`);
  check(new URL(page.url()).pathname === "/account", `/account went to ${new URL(page.url()).pathname}`);
  await page.locator("#account-title").waitFor({ timeout: 15000 });
  const want = new URL(`${origin}${path}`);
  const response = await page.goto(want.href, { waitUntil: "load" });
  const got = new URL(page.url());
  const status = response?.status() ?? null;
  check(status !== null && status >= 200 && status < 300, `${want.pathname} answered ${status ?? "nothing"}`);
  check(got.origin === origin && got.pathname === want.pathname, `${want.pathname} went to ${got.origin}${got.pathname}`);
  const file = `${stamp}.png`;
  await page.screenshot({ path: `/out/${file}` });
  console.log(JSON.stringify({ signedIn: true, url: `${got.origin}${got.pathname}`, status, title: await page.title(), screenshot: file }));
} catch (e) {
  if (page) await page.screenshot({ path: `/out/${stamp}-FAILED.png` }).catch(() => {});
  console.error(`capture failed: ${e.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  server?.close();
}
