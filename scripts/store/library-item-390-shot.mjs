#!/usr/bin/env node
// Render the real LibraryItemCard (plus StoreHeader and AccountTabs) at 390px
// in light and html.dark, and write PNGs under docs/store-year-end-review/.

import { createServer as createViteServer } from "vite";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const outDir = path.join(root, "docs/store-year-end-review");
const cssPath = "/tmp/library-item-390.css";

const FONT_CSS = `
@font-face { font-family: "Roboto"; font-style: normal; font-weight: 100 900; font-display: swap; src: url("/fonts/roboto.ttf") format("truetype"); }
@font-face { font-family: "Roboto Condensed"; font-style: normal; font-weight: 100 900; font-display: swap; src: url("/fonts/roboto-condensed.ttf") format("truetype"); }
@font-face { font-family: "Roboto Mono"; font-style: normal; font-weight: 100 900; font-display: swap; src: url("/fonts/roboto-mono.ttf") format("truetype"); }
:root {
  --font-roboto: "Roboto", sans-serif;
  --font-roboto-condensed: "Roboto Condensed", "Arial Narrow", sans-serif;
  --font-roboto-mono: "Roboto Mono", monospace;
}
html, body { margin: 0; padding: 0; background: rgb(var(--c-paper)); }
body { width: 390px; }
`;

function pageHtml(markup, css, dark) {
  return `<!doctype html>
<html lang="en"${dark ? ' class="dark"' : ""}>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=390, initial-scale=1" />
  <title>My Library · Year-End Review 2026${dark ? " · dark" : ""}</title>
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
    const mod = await vite.ssrLoadModule("/scripts/store/library-item-390-harness.tsx");
    return mod.renderMarkup();
  } finally {
    await vite.close();
  }
}

function compileCss() {
  const bin = path.join(root, "node_modules/.bin/tailwindcss");
  execFileSync(bin, ["-c", path.join(root, "tailwind.config.ts"), "-i", path.join(root, "src/app/globals.css"), "-o", cssPath, "--minify"], {
    cwd: root,
    stdio: "inherit",
  });
}

function startStaticServer(htmlByPath, extraFiles) {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (htmlByPath[url.pathname]) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(htmlByPath[url.pathname]);
        return;
      }
      const file = extraFiles[url.pathname];
      if (file) {
        try {
          const buf = await readFile(file.path);
          res.writeHead(200, { "Content-Type": file.type, "Cache-Control": "public, max-age=60" });
          res.end(buf);
        } catch {
          res.writeHead(404);
          res.end("missing");
        }
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

function spawnChrome(port) {
  const args = [
    "--headless=new",
    `--remote-debugging-port=${port}`,
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--font-render-hinting=none",
    "--force-device-scale-factor=2",
    "--window-size=390,900",
    "about:blank",
  ];
  const child = spawn("google-chrome", args, { stdio: ["ignore", "pipe", "pipe"] });
  return child;
}

async function waitForJson(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Chrome DevTools not ready at ${url}`);
}

async function cdpShot(cdpHttp, pageUrl, outPng) {
  const version = await waitForJson(`${cdpHttp}/json/version`);
  const wsUrl = version.webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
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

  const { sessionId } = await send("Target.attachToBrowserTarget");
  // Use a page target
  const targets = await fetch(`${cdpHttp}/json/list`).then((r) => r.json());
  let page = targets.find((t) => t.type === "page");
  if (!page) {
    const created = await send("Target.createTarget", { url: "about:blank" });
    await new Promise((r) => setTimeout(r, 200));
    const again = await fetch(`${cdpHttp}/json/list`).then((r) => r.json());
    page = again.find((t) => t.id === created.targetId) || again.find((t) => t.type === "page");
  }
  const attached = await send("Target.attachToTarget", { targetId: page.id, flatten: true });
  const sid = attached.sessionId;
  const sessionSend = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const thisId = ++id;
      pending.set(thisId, { resolve, reject });
      ws.send(JSON.stringify({ id: thisId, method, params, sessionId: sid }));
    });

  await sessionSend("Page.enable");
  await sessionSend("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 900,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await sessionSend("Page.navigate", { url: pageUrl });
  await sessionSend("Page.waitForNetworkIdle", { timeout: 5000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 400));
  await sessionSend("Runtime.evaluate", { expression: "document.fonts.ready.then(() => true)", awaitPromise: true });
  const measured = await sessionSend("Runtime.evaluate", {
    expression: "Math.ceil((document.body.firstElementChild?.getBoundingClientRect().bottom || document.body.scrollHeight) + 16)",
    returnByValue: true,
  });
  const height = Math.max(Number(measured.result?.value) || 0, 1);
  await sessionSend("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height,
    deviceScaleFactor: 2,
    mobile: true,
  });
  const shot = await sessionSend("Page.captureScreenshot", { format: "png", fromSurface: true });
  await writeFile(outPng, Buffer.from(shot.data, "base64"));
  ws.close();
  return height;
}

const FONTS = {
  "/fonts/roboto.ttf": {
    path: "/usr/share/fonts/truetype/sand-box/google/Roboto/Roboto-VariableFont_wdth,wght.ttf",
    type: "font/ttf",
  },
  "/fonts/roboto-condensed.ttf": {
    path: "/usr/share/fonts/truetype/sand-box/google/Roboto Condensed/RobotoCondensed-VariableFont_wght.ttf",
    type: "font/ttf",
  },
  "/fonts/roboto-mono.ttf": {
    path: "/usr/share/fonts/truetype/sand-box/google/Roboto Mono/RobotoMono-VariableFont_wght.ttf",
    type: "font/ttf",
  },
};

async function main() {
  await mkdir(outDir, { recursive: true });
  console.log("compiling tailwind…");
  compileCss();
  const css = await readFile(cssPath, "utf8");
  console.log("rendering LibraryItemCard…");
  const markup = await renderMarkup();
  if (!markup.includes("Your PDF") || !markup.includes("Year-End Review 2026")) {
    throw new Error(`expected real card markup, got: ${markup.slice(0, 400)}`);
  }

  const light = pageHtml(markup, css, false);
  const dark = pageHtml(markup, css, true);
  await writeFile("/tmp/library-item-390.html", light);
  await writeFile("/tmp/library-item-390-dark.html", dark);

  const extra = {
    ...FONTS,
    "/brand/ff-mark-black.png": { path: path.join(root, "public/brand/ff-mark-black.png"), type: "image/png" },
    "/brand/ff-wordmark-black.png": { path: path.join(root, "public/brand/ff-wordmark-black.png"), type: "image/png" },
    "/brand/ff-mark-white.png": { path: path.join(root, "public/brand/ff-mark-white.png"), type: "image/png" },
    "/brand/ff-wordmark-white.png": { path: path.join(root, "public/brand/ff-wordmark-white.png"), type: "image/png" },
  };

  const { server, port } = await startStaticServer(
    { "/light": light, "/dark": dark },
    extra
  );

  const cdpPort = 9229;
  const chrome = spawnChrome(cdpPort);
  let stderr = "";
  chrome.stderr.on("data", (d) => {
    stderr += d.toString();
  });
  try {
    await cdpShot(`http://127.0.0.1:${cdpPort}`, `http://127.0.0.1:${port}/light`, path.join(outDir, "library-item-390.png"));
    await cdpShot(`http://127.0.0.1:${cdpPort}`, `http://127.0.0.1:${port}/dark`, path.join(outDir, "library-item-390-dark.png"));
    console.log("wrote library-item-390.png and library-item-390-dark.png");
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
