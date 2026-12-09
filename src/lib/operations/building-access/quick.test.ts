import { vi, describe, expect, it } from "vitest";
// main has no vitest alias for server-only (the Departments stack adds one); mock it like the rest of main.
vi.mock("server-only", () => ({}));
import { demoSeed } from "./demo";
import { liveAreas } from "./context";
import { QUICK_COMMANDS, quickAlarmBody, quickAlarmView, shouldShowA2hsHint } from "./quick";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

describe("/alarm quick view (r10)", () => {
  it("offers Arm, Stay and Disarm only", () => {
    expect([...QUICK_COMMANDS]).toEqual(["arm", "stay", "disarm"]);
  });

  it("an onboarded person on the list sees exactly the areas the server gave", () => {
    const snap = demoSeed("member");
    const v = quickAlarmView(snap);
    expect(v.kind).toBe("ready");
    if (v.kind === "ready") expect(v.areas.map((a) => a.area)).toEqual(snap.areas.map((a) => a.area));
  });

  it("area filtering: only OLARM_AREAS reach the page (liveAreas), even when the cache holds more", () => {
    const cached = [
      { area: 1, label: "Main building", state: "armed" as const },
      { area: 2, label: "Offices", state: "disarmed" as const },
      { area: 5, label: "Gate", state: "armed" as const },
    ];
    const areas = liveAreas(cached, { VERCEL_ENV: "production", OLARM_API_TOKEN: "t".repeat(40), OLARM_DEVICE_ID: "dev-1", OLARM_AREAS: "2:Offices" });
    const v = quickAlarmView({ ...demoSeed("member"), areas, alarmControl: "live" });
    expect(v.kind === "ready" && v.areas.map((a) => a.area)).toEqual([2]);
  });

  it("no access: not on the list, or on it but not onboarded; nothing about the alarm", () => {
    const school = demoSeed("school");
    const v = quickAlarmView(school);
    expect(v).toEqual({ kind: "no_access", reason: "not_on_list" });
    const returner = quickAlarmView(demoSeed("returner"));
    expect(returner).toEqual({ kind: "no_access", reason: "not_onboarded" });
  });

  it("no access wins over not connected; allowed + off says not connected", () => {
    expect(quickAlarmView({ ...demoSeed("school"), alarmControl: "off" }).kind).toBe("no_access");
    expect(quickAlarmView({ ...demoSeed("member"), alarmControl: "off" })).toEqual({ kind: "not_connected" });
  });

  it("posts the same body as the OPS alarm screen: confirm only on disarm", () => {
    expect(quickAlarmBody("arm", 1)).toEqual({ command: "arm", area: 1, confirm: false });
    expect(quickAlarmBody("stay", 2)).toEqual({ command: "stay", area: 2, confirm: false });
    expect(quickAlarmBody("disarm", 1)).toEqual({ command: "disarm", area: 1, confirm: true });
  });
});

describe("Add to Home Screen hint (r10)", () => {
  it("iPhone Safari, not yet on the home screen, not dismissed", () => {
    expect(shouldShowA2hsHint({ userAgent: IPHONE_SAFARI, standalone: false, dismissed: false })).toBe(true);
  });
  it("hidden once dismissed, when opened from the home screen, and off iOS Safari", () => {
    expect(shouldShowA2hsHint({ userAgent: IPHONE_SAFARI, standalone: false, dismissed: true })).toBe(false);
    expect(shouldShowA2hsHint({ userAgent: IPHONE_SAFARI, standalone: true, dismissed: false })).toBe(false);
    expect(shouldShowA2hsHint({ userAgent: IPHONE_CHROME, standalone: false, dismissed: false })).toBe(false);
    expect(shouldShowA2hsHint({ userAgent: ANDROID, standalone: false, dismissed: false })).toBe(false);
  });
  it("iPadOS Safari reports a Mac: the touch check catches it", () => {
    const ipad = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
    expect(shouldShowA2hsHint({ userAgent: ipad, standalone: false, dismissed: false, touchMac: true })).toBe(true);
    expect(shouldShowA2hsHint({ userAgent: ipad, standalone: false, dismissed: false })).toBe(false);
  });
});
