// Driven by tools/test_unit_fold_browser.py: a class's page, the teacher's
// and a student's, in Chrome — the counts, folding, a reload, a moved row.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const WebSocket = require("ws");
const cfg = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9700 + Math.floor(Math.random() * 150);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "unit-fold-"));
const chrome = spawn(process.argv[3], ["--headless=new", "--remote-debugging-port=" + port, "--user-data-dir=" + prof, "--no-first-run"], { stdio: "ignore" });
const out = { errors: [] };
try {
  let url;
  for (let k = 0; k < 75 && !url; k++) { await sleep(200); try { url = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl; } catch (e) { /* not up yet */ } }
  const ws = new WebSocket(url); await new Promise((r) => ws.on("open", r));
  let id = 0; const waiting = {};
  ws.on("message", (m) => { const d = JSON.parse(m); if (d.id && waiting[d.id]) { waiting[d.id](d); delete waiting[d.id]; }
    if (d.method === "Runtime.exceptionThrown") out.errors.push(d.params.exceptionDetails.exception?.description?.slice(0, 200)); });
  const send = (method, params = {}, sessionId) => new Promise((r) => { const i = ++id; waiting[i] = (d) => r(d.result || {}); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  async function page(cookie) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId: S } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Network.enable", {}, S); await send("Runtime.enable", {}, S); await send("Page.enable", {}, S);
    await send("Network.setCookie", { name: "session", value: cookie, url: cfg.base }, S);
    const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }, S)).result?.value;
    ev.go = async (u) => { await send("Page.navigate", { url: cfg.base + u }, S); for (let k = 0; k < 100; k++) { await sleep(100); if (await ev("document.readyState === 'complete' && !!document.querySelector('.unit-fold')")) break; } await sleep(200); };
    ev.shot = async (n) => { if (process.env.FOLD_SHOTS) fs.writeFileSync(path.join(process.env.FOLD_SHOTS, n + ".png"), Buffer.from((await send("Page.captureScreenshot", { format: "png" }, S)).data, "base64")); };
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, S);
    return ev;
  }
  const t = await page(cfg.teacher), T = (out.teacher = {});
  const ROWS = "[...document.querySelectorAll('.class-list tbody tr')]";
  const SHOWN = `${ROWS}.filter(r => r.getClientRects().length).length`;
  const COUNTS = "[...document.querySelectorAll('.class-list .unit-count')].map(e => e.textContent)";
  await t.go("/teacher/class/" + cfg.class);
  T.counts = await t(COUNTS); T.shownBefore = await t(SHOWN);
  await t("document.querySelector('.class-list .unit-fold').click(); 1");
  T.shownFolded = await t(SHOWN); T.expanded = await t("document.querySelector('.class-list .unit-fold').getAttribute('aria-expanded')");
  await t.shot("teacher-folded"); T.unit2Hidden = await t(`${ROWS}.slice(1, 3).every(r => !r.getClientRects().length)`);
  await t.go("/teacher/class/" + cfg.class); T.shownReload = await t(SHOWN);
  // A row moved under the folded heading, as a drag leaves it.
  await t(`(() => { const r = ${ROWS}; r[0].parentNode.insertBefore(r[4], r[1]); return 1; })()`); await sleep(100);
  T.movedHidden = await t(`!${ROWS}[1].getClientRects().length`); T.countsMoved = await t(COUNTS);
  await t("document.querySelector('.class-list .unit-fold').click(); 1"); T.shownOpen = await t(SHOWN);

  const s = await page(cfg.student), St = (out.student = {});
  const CARDS = "[...document.querySelectorAll('.stream > article')].map(a => !a.getClientRects().length)";
  await s.go("/class/" + cfg.class);
  St.counts = await s("[...document.querySelectorAll('.stream .unit-count')].map(e => e.textContent)");
  await s("document.querySelectorAll('.stream .unit-fold')[1].click(); 1"); St.folded = await s(CARDS); await sleep(500); await s("document.querySelectorAll('.stream-group')[0].scrollIntoView(); 1"); await s.shot("student-folded");
  await s.go("/class/" + cfg.class); St.reload = await s(CARDS);
} catch (e) { out.crash = String(e && e.stack || e); } finally { chrome.kill(); try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* closing */ } }
console.log(JSON.stringify(out)); process.exit(0);
