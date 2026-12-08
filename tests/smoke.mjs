// Loads the site with the real Privy bundle in a headless browser and reports what happened.
// Run by the "build" workflow after `npm run build`. It checks that the bundle starts without errors.
import { chromium } from "playwright";
import { spawn } from "node:child_process";

const PORT = 4179;
const srv = spawn("node", ["server.js"], { env: { ...process.env, PORT: String(PORT) }, stdio: "inherit" });
await new Promise((r) => setTimeout(r, 1500));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [], logs = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") logs.push(m.type() + ": " + m.text().slice(0, 300)); });
page.on("requestfailed", (r) => logs.push("request failed: " + r.url().slice(0, 120)));
let ok = false;
try {
  await page.goto("http://localhost:" + PORT + "/markets", { waitUntil: "load" });
  await page.waitForFunction(() => !!window.TesseraPrivy, null, { timeout: 30000 });
  await page.waitForTimeout(8000);
  const state = await page.evaluate(() => { const s = window.TesseraPrivy.state; return { ready: s.ready, authenticated: s.authenticated, address: s.address, error: s.error }; });
  console.log("privy state:", JSON.stringify(state));
  await page.click("[data-sign]");
  await page.waitForTimeout(4000);
  console.log("dialogs after pressing Sign:", await page.evaluate(() => Array.from(document.querySelectorAll('[role="dialog"]')).map((d) => (d.innerText || "").replace(/\s+/g, " ").slice(0, 300))));
  ok = true;
} catch (e) { errors.push("smoke: " + e); }
console.log("page errors:", errors);
console.log("console:", logs.slice(0, 40));
await browser.close(); srv.kill();
process.exit(ok && !errors.length ? 0 : 1);
