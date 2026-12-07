import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));
vi.mock("@/components/missio/sunday-feedback/open-form", () => ({
  OpenLinkForm: (props: unknown) => ({ type: "OpenLinkForm", props }),
  OpenLinkState: (props: unknown) => ({ type: "OpenLinkState", props }),
}));

import Page from "./page";

// Freeze the clock on Wednesday 2 Dec 2026 12:00 SAST, inside the open window
// for Sunday 2026-11-29 (Sunday 00:00 SAST to the next Saturday 23:59:59 SAST).
// Without this the hard-coded Sunday expired on 6 Dec 2026 and the page showed
// the closed state instead of the form.
const NOW = new Date("2026-12-02T12:00:00+02:00");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
const search = (sunday?: string | string[], team?: string | string[]) => Promise.resolve({ sunday, team });

describe("/missio/sunday-feedback/open page", () => {
  it("is a 404 while the open-link flag is off, whatever the other flags say", async () => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "");
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_ENABLED", "true");
    vi.stubEnv("PCO_SUNDAYS_ENABLED", "true");
    await expect(Page({ searchParams: search("2026-11-29") })).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("passes a valid &team= to the form and ignores a bad one", async () => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "true");
    const initial = async (team?: string | string[]) => {
      const el = (await Page({ searchParams: search("2026-11-29", team) })) as unknown as { props: { initialTeam?: string; sunday?: string } };
      expect(el.props.sunday).toBe("2026-11-29");
      return el.props.initialTeam;
    };
    expect(await initial("worship")).toBe("worship");
    expect(await initial(["welcoming"])).toBe("welcoming");
    for (const bad of [undefined, "", "Worship", "nope", "worship,host", ["worship", "host"]]) expect(await initial(bad), String(bad)).toBe("");
  });

  it("shows a closed state (not the form) for a missing, non-Sunday, future or old date", async () => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "true");
    for (const value of [undefined, "2026-11-30", "nope", ["a", "b"], "2099-01-03", "2020-01-05"]) {
      const el = (await Page({ searchParams: search(value as string) })) as unknown as { type: { name?: string } | string };
      const kind = typeof el.type === "function" ? (el.type as { name: string }).name : el.type;
      expect(String(kind), String(value)).toMatch(/OpenLinkState/);
    }
  });
});
