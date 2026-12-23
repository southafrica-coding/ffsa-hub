#!/usr/bin/env node
/**
 * 390px overflow + screenshot + First-Time User QC runner for PR reviews.
 *
 *   BASE_URL=http://127.0.0.1:3000 node scripts/qa/overflow-audit.mjs /departments /services
 *   QA_ROUTES=/departments,/services npm run qa:overflow
 *
 * Starts nothing by itself: point BASE_URL at a local or preview server.
 * Set QA_STORAGE_STATE to a Playwright storage file when the routes need a session.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3000";
const routes = (process.argv.slice(2).length ? process.argv.slice(2) : (process.env.QA_ROUTES || "/login,/departments,/services").split(","))
  .map((r) => r.trim())
  .filter(Boolean);

const JARGON = [
  "STAFF_LANGUAGE",
  "FFSA staff with ministries under them",
  "not in the live schema",
  "module you already have",
  "This tab only points at that cycle",
  "Preview the Slack messages",
];

const outDir = path.join(process.cwd(), "e2e", "test-results", "qa-shots");
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  storageState: process.env.QA_STORAGE_STATE || undefined,
});
const page = await context.newPage();
const findings = [];
let overflowFailed = false;

for (const route of routes) {
  const url = new URL(route, BASE_URL).toString();
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForTimeout(500);
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
    text: document.body?.innerText || "",
  }));
  const shot = path.join(outDir, `${route.replace(/\W+/g, "-") || "root"}-390x844.png`);
  await page.screenshot({ path: shot, fullPage: true });

  const overflow = metrics.scrollWidth > metrics.viewportWidth;
  if (overflow) overflowFailed = true;
  const jargon = JARGON.filter((phrase) => metrics.text.includes(phrase));
  findings.push({
    route,
    status: response?.status() ?? null,
    overflow,
    scrollWidth: metrics.scrollWidth,
    viewportWidth: metrics.viewportWidth,
    jargon,
    screenshot: shot,
  });
  const mark = overflow ? "OVERFLOW" : "ok";
  console.log(`${mark} ${route}  scrollWidth=${metrics.scrollWidth} viewport=${metrics.viewportWidth} jargon=${jargon.join("|") || "-"}`);
}

const reportPath = path.join(process.cwd(), "e2e", "test-results", "qc-findings.json");
fs.writeFileSync(reportPath, JSON.stringify({ baseURL: BASE_URL, findings }, null, 2));
console.log(`wrote ${reportPath}`);
await browser.close();
process.exit(overflowFailed ? 1 : 0);
