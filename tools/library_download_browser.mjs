// Driven by tools/test_library_download.py: pages of the library's offline
// download, opened FROM DISK (file://) in headless Chrome, as a teacher who
// was sent the zip would open them. cfg: { pages: [{ name, url, steps: [{ name,
// js, until?, ms? }] }] } — each step's js is evaluated (awaited); with
// `until`, that expression is waited for (up to ms) before js runs.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const WebSocket = require("ws");
const cfg = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const chromePath = process.argv[3];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const port = 9300 + Math.floor(Math.random() * 400);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "libdl-browser-"));
const chrome = spawn(chromePath, ["--headless=new", "--remote-debugging-port=" + port,
  "--user-data-dir=" + prof, "--no-first-run", "about:blank"], { stdio: "ignore" });
const out = {};
try {
  let url;
  for (let k = 0; k < 75 && !url; k++) {
    await sleep(200);
    try { url = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl; } catch (e) { /* not up yet */ }
  }
  const ws = new WebSocket(url);
  await new Promise((r) => ws.on("open", r));
  let id = 0; const waiting = {}; const errors = [];
  ws.on("message", (m) => {
    const d = JSON.parse(m);
    if (d.id && waiting[d.id]) { waiting[d.id](d); delete waiting[d.id]; }
    if (d.method === "Runtime.exceptionThrown") errors.push((d.params.exceptionDetails.exception || {}).description || d.params.exceptionDetails.text);
    if (d.method === "Log.entryAdded" && d.params.entry.level === "error") errors.push(d.params.entry.text + " " + (d.params.entry.url || ""));
  });
  const send = (method, params = {}, sessionId) => new Promise((r) => {
    const i = ++id; waiting[i] = (d) => r(d.result || {}); ws.send(JSON.stringify({ id: i, method, params, sessionId }));
  });
  for (const p of cfg.pages) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId: S } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Runtime.enable", {}, S);
    await send("Log.enable", {}, S);
    await send("Page.enable", {}, S);
    await send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false }, S);
    errors.length = 0;
    await send("Page.navigate", { url: p.url }, S);
    await sleep(800);
    const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true, userGesture: true }, S)).result?.value;
    for (const st of p.steps) {
      if (st.until) {
        for (let t = 0; t < (st.ms || 15000); t += 200) { if (await ev(st.until)) break; await sleep(200); }
      }
      out[p.name + "." + st.name] = await ev(st.js);
    }
    out[p.name + ".errors"] = errors.slice();
    await send("Target.closeTarget", { targetId });
  }
} catch (e) {
  out.error = String(e && e.stack || e);
} finally {
  chrome.kill();
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* left */ }
}
console.log(JSON.stringify(out));
