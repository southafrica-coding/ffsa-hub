import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AlarmShortcutCard } from "./alarm-shortcut-card";
import { BuildingAccessLinkCard } from "./building-access-link-card";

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

describe("Dashboard Building access link (access admins)", () => {
  it("shown: a plain link to /operations/access, not the alarm", () => {
    const html = renderToStaticMarkup(<BuildingAccessLinkCard show />);
    expect(html).toContain('href="/operations/access"');
    expect(html).toContain('data-testid="building-access-link"');
    expect(html).toContain("Building access");
    expect(html).not.toContain('href="/alarm"');
  });

  it("not an access admin: nothing at all in the HTML", () => {
    expect(renderToStaticMarkup(<BuildingAccessLinkCard show={false} />)).toBe("");
  });

  it("the dashboard decides it on the server from isAdmin, and the alarm rules stay as they were", () => {
    const page = readFileSync(path.join(__dirname, "page.tsx"), "utf8");
    expect(page).toMatch(/accessNavFor\(supabase, authUser\?\.id\)\.catch\(\(\) => NO_ACCESS_NAV\)/);
    expect(page).toMatch(/<BuildingAccessLinkCard show=\{accessNav\.isAdmin\} \/>/);
    expect(page).toMatch(/alarmShortcutFor\(supabase, authUser\?\.id\)\.catch\(\(\) => NO_ALARM_SHORTCUT\)/);
    expect(page).toMatch(/<AlarmShortcutCard shortcut=\{alarm\} \/>/);
  });
});
