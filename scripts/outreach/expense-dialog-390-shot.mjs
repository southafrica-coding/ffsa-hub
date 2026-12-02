#!/usr/bin/env node
// Render the real Edit Expense dialog fields at 390px and write
// docs/outreach/expense-dialog-390.png. Dummy figures only.

import { createServer as createViteServer } from "vite";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const outDir = path.join(root, "docs/outreach");
const cssPath = "/tmp/expense-dialog-390.css";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const FONT_CSS = `
html, body { margin: 0; padding: 0; background: #F4F2EA; width: 100%; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
`;

function pageHtml(markup, css) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Edit Expense · 390</title>
  <style>${FONT_CSS}</style>
  <style>${css}</style>
</head>
<body>${markup}</body>
</html>`;
}

async function renderMarkup() {
  const vite = await createViteServer({
    configFile: false,
    root,
    appType: "custom",
    server: { middlewareMode: true, hmr: false },
    esbuild: { jsx: "automatic", tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } } },
    resolve: {
      alias: {
        "@": path.join(root, "src"),
        "next/link": path.join(root, "scripts/store/shot-shims/next-link.tsx"),
        "next/image": path.join(root, "scripts/store/shot-shims/next-image.tsx"),
        "next/navigation": path.join(root, "scripts/store/shot-shims/next-navigation.ts"),
        "next/font/google": path.join(root, "src/test/next-font-google.ts"),
        "server-only": path.join(root, "scripts/store/shot-shims/server-only.ts"),
      },
    },
    ssr: { external: ["react", "react-dom", "react-dom/server"] },
    logLevel: "error",
  });
  try {
    const mod = await vite.ssrLoadModule("/scripts/outreach/expense-dialog-390-harness.tsx");
    return mod.renderMarkup();
  } finally {
    await vite.close();
  }
}

function compileCss() {
  const bin = path.join(root, "node_modules/.bin/tailwindcss");
  execFileSync(
    bin,
    ["-c", path.join(root, "tailwind.config.ts"), "-i", path.join(root, "src/app/globals.css"), "-o", cssPath, "--minify"],
    { cwd: root, stdio: "inherit" }
  );
}

function startStaticServer(html) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port });
    });
  });
}

async function waitForJson(url, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Chrome DevTools not ready at ${url}`);
}

async function cdpSession(cdpHttp) {
  const version = await waitForJson(`${cdpHttp}/json/version`);
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const thisId = ++id;
      pending.set(thisId, { resolve, reject });
      ws.send(JSON.stringify({ id: thisId, method, params }));
    });
  const targets = await fetch(`${cdpHttp}/json/list`).then((r) => r.json());
  let page = targets.find((t) => t.type === "page");
  if (!page) {
    const created = await send("Target.createTarget", { url: "about:blank" });
    await new Promise((r) => setTimeout(r, 200));
    const again = await fetch(`${cdpHttp}/json/list`).then((r) => r.json());
    page = again.find((t) => t.id === created.targetId) || again.find((t) => t.type === "page");
  }
  const attached = await send("Target.attachToTarget", { targetId: page.id, flatten: true });
  const sessionSend = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const thisId = ++id;
      pending.set(thisId, { resolve, reject });
      ws.send(JSON.stringify({ id: thisId, method, params, sessionId: attached.sessionId }));
    });
  await sessionSend("Page.enable");
  return { ws, sessionSend };
}

async function main() {
  await mkdir(outDir, { recursive: true });
  console.log("compiling tailwind…");
  compileCss();
  const css = await readFile(cssPath, "utf8");
  console.log("rendering expense dialog…");
  const markup = await renderMarkup();
  if (!markup.includes("Edit Expense") || !markup.includes("NumberInput") && !markup.includes("729.19")) {
    throw new Error(`expected real dialog markup, got: ${markup.slice(0, 500)}`);
  }
  if (!markup.includes("data-shell-main")) {
    throw new Error("missing data-shell-main");
  }

  const html = pageHtml(markup, css);
  await writeFile("/tmp/expense-dialog-390.html", html);
  const { server, port } = await startStaticServer(html);

  const cdpPort = 9334;
  const chrome = spawn(CHROME, [
    "--headless=new",
    `--remote-debugging-port=${cdpPort}`,
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    "--user-data-dir=/tmp/expense-dialog-390-chrome",
    "--force-device-scale-factor=2",
    "--window-size=430,1800",
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  chrome.stderr.on("data", (d) => { stderr += d.toString(); });

  try {
    const { ws, sessionSend } = await cdpSession(`http://127.0.0.1:${cdpPort}`);
    const overflowAt = {};
    for (const w of [360, 390, 430]) {
      await sessionSend("Page.navigate", { url: `http://127.0.0.1:${port}/` });
      await sessionSend("Emulation.setDeviceMetricsOverride", {
        width: w, height: 1800, deviceScaleFactor: 2, mobile: true,
      });
      await new Promise((r) => setTimeout(r, 400));
      const measured = await sessionSend("Runtime.evaluate", {
        expression: `(() => {
          const shell = document.querySelector("[data-shell-main]");
          const shellOverflow = !!shell && shell.scrollWidth > shell.clientWidth;
          const doc = document.documentElement;
          const pageOverflow = doc.scrollWidth > doc.clientWidth || doc.scrollWidth > window.innerWidth;
          return {
            width: window.innerWidth,
            docSw: doc.scrollWidth,
            docCw: doc.clientWidth,
            shellSw: shell && shell.scrollWidth,
            shellCw: shell && shell.clientWidth,
            overflows: shellOverflow || pageOverflow,
          };
        })()`,
        returnByValue: true,
      });
      overflowAt[w] = measured.result?.value ?? measured.result;
    }

    await sessionSend("Emulation.setDeviceMetricsOverride", {
      width: 390, height: 1800, deviceScaleFactor: 2, mobile: true,
    });
    const hRes = await sessionSend("Runtime.evaluate", {
      expression: "Math.ceil((document.querySelector('[data-shell-main]')?.getBoundingClientRect().bottom || document.body.scrollHeight) + 8)",
      returnByValue: true,
    });
    const height = Math.max(Number(hRes.result?.value) || 900, 1);
    await sessionSend("Emulation.setDeviceMetricsOverride", {
      width: 390, height, deviceScaleFactor: 2, mobile: true,
    });
    const shot = await sessionSend("Page.captureScreenshot", { format: "png", fromSurface: true });
    const outPng = path.join(outDir, "expense-dialog-390.png");
    await writeFile(outPng, Buffer.from(shot.data, "base64"));
    ws.close();
    console.log(JSON.stringify({ outPng, height, overflowAt }, null, 2));
    const bad = Object.entries(overflowAt).filter(([, v]) => v && v.overflows);
    if (bad.length) {
      console.error("OVERFLOW at", bad);
      process.exitCode = 2;
    }
  } catch (err) {
    console.error(stderr);
    throw err;
  } finally {
    chrome.kill("SIGTERM");
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
