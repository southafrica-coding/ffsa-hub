import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AlarmShortcutCard } from "./alarm-shortcut-card";

describe("Dashboard Alarm shortcut card (r10, carve-out)", () => {
  it("someone with alarm control gets a big link to /alarm", () => {
    const html = renderToStaticMarkup(<AlarmShortcutCard shortcut={{ show: true, demo: false, areaCount: 2 }} />);
    expect(html).toContain('href="/alarm"');
    expect(html).toContain('data-testid="alarm-shortcut"');
    expect(html).not.toContain("Demo");
  });

  it("the preview card says Demo", () => {
    expect(renderToStaticMarkup(<AlarmShortcutCard shortcut={{ show: true, demo: true, areaCount: 2 }} />)).toContain("· Demo");
  });

  it("no control: nothing at all in the HTML", () => {
    expect(renderToStaticMarkup(<AlarmShortcutCard shortcut={{ show: false }} />)).toBe("");
  });

  it("the dashboard decides it on the server, hidden on any error", () => {
    const page = readFileSync(path.join(__dirname, "page.tsx"), "utf8");
    expect(page).not.toMatch(/^"use client"/);
    expect(page).toMatch(/alarmShortcutFor\(supabase, authUser\?\.id\)\.catch\(\(\) => NO_ALARM_SHORTCUT\)/);
    expect(page).toMatch(/<AlarmShortcutCard shortcut=\{alarm\} \/>/);
  });
});
