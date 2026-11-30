import { describe, expect, it } from "vitest";
import { SERVE_TEAMS } from "@/lib/missio/serve-teams";
import {
  formatBlockout,
  formatLastServed,
  formatSaHm,
  formatServiceTimes,
  groupMembersByStatus,
  intlPhoneDigits,
  joinHref,
  mailtoHref,
  planWithServiceTimes,
  publicTeamKey,
  resolvePreselectedTeamId,
  resultWithServiceTimes,
  sundayStatusCopy,
  teamFillState,
  teamHref,
  telHref,
  whatsappHref,
  type PcoRosterMember,
  type PcoSundayTeam,
} from "./sundays-types";

function team(over: Partial<PcoSundayTeam> = {}): PcoSundayTeam {
  return {
    pcoTeamId: "1",
    name: "Hospitality",
    hubTeamId: "hospitality",
    isPublic: true,
    positions: [],
    confirmed: 0,
    pending: 0,
    declined: 0,
    stillNeeded: 0,
    slots: 0,
    ...over,
  };
}

describe("teamFillState", () => {
  it("maps counts to full, short, unfilled, pending, and empty", () => {
    expect(teamFillState(team({ confirmed: 3, pending: 0, stillNeeded: 0, slots: 3 }))).toBe("full");
    expect(teamFillState(team({ confirmed: 1, pending: 1, stillNeeded: 1, slots: 3 }))).toBe("short");
    expect(teamFillState(team({ confirmed: 0, pending: 0, stillNeeded: 2, slots: 2 }))).toBe("unfilled");
    expect(teamFillState(team({ confirmed: 2, pending: 1, stillNeeded: 0, slots: 3 }))).toBe("pending");
    expect(teamFillState(team({ confirmed: 0, pending: 0, stillNeeded: 0, slots: 0 }))).toBe("empty");
  });
});

describe("publicTeamKey", () => {
  it("uses the hub id when it is a known public form key", () => {
    expect(publicTeamKey(team())).toBe("hospitality");
    expect(publicTeamKey(team({ hubTeamId: "tech-team", name: "Audio/Visual" }))).toBe("tech-team");
    expect(publicTeamKey(team({ hubTeamId: "kids-church", name: "Kids Ministry" }))).toBe("kids-church");
    expect(publicTeamKey(team({ hubTeamId: "welcoming", name: "Ushers" }))).toBe("welcoming");
  });

  it("maps from the PCO name when hubTeamId is missing, until Backend adds publicKey", () => {
    expect(publicTeamKey(team({ hubTeamId: null, name: "Audio/Visual" }))).toBe("tech-team");
    expect(publicTeamKey(team({ hubTeamId: null, name: "Setup/Teardown Team (Team 1)" }))).toBe("setup-and-set-down");
    expect(publicTeamKey(team({ hubTeamId: null, name: "Ushers" }))).toBe("welcoming");
    expect(publicTeamKey(team({ hubTeamId: null, name: "Kids Ministry" }))).toBe("kids-church");
  });

  it("returns null for invite-only teams even if they are short", () => {
    expect(publicTeamKey(team({ name: "Worship Team", hubTeamId: null, isPublic: false }))).toBeNull();
    expect(publicTeamKey(team({ name: "Service Leaders", hubTeamId: null, isPublic: false }))).toBeNull();
    expect(publicTeamKey(team({ name: "Host", hubTeamId: null, isPublic: false }))).toBeNull();
  });

  it("builds a join link with the public key preselected", () => {
    expect(joinHref("tech-team")).toBe("/serve/missio/join?team=tech-team");
    expect(teamHref("7652627", "plan-1")).toBe("/missio/sundays/team/7652627?plan=plan-1");
  });
});

describe("resolvePreselectedTeamId", () => {
  it("accepts a known id and the Ushers alias, and ignores anything else", () => {
    expect(resolvePreselectedTeamId("tech-team", SERVE_TEAMS)).toBe("tech-team");
    expect(resolvePreselectedTeamId("ushers", SERVE_TEAMS)).toBe("welcoming");
    expect(resolvePreselectedTeamId("welcoming", SERVE_TEAMS)).toBe("welcoming");
    expect(resolvePreselectedTeamId("worship", SERVE_TEAMS)).toBeNull();
    expect(resolvePreselectedTeamId("", SERVE_TEAMS)).toBeNull();
    expect(resolvePreselectedTeamId(undefined, SERVE_TEAMS)).toBeNull();
    expect(resolvePreselectedTeamId("tech-team", [{ id: "hospitality" }])).toBeNull();
  });
});

describe("phone and email link builders", () => {
  it("normalises a leading 0 to the 27 country code and digits-only WhatsApp links", () => {
    expect(intlPhoneDigits("082 000 0101")).toBe("27820000101");
    expect(whatsappHref("082 000 0101")).toBe("https://wa.me/27820000101");
    expect(telHref("082 000 0101")).toBe("tel:+27820000101");
  });

  it("keeps an international number that is already in 27… form", () => {
    expect(intlPhoneDigits("+27 82 000 0101")).toBe("27820000101");
    expect(whatsappHref("+27 82 000 0101")).toBe("https://wa.me/27820000101");
  });

  it("returns null for empty or unusable values", () => {
    expect(intlPhoneDigits(null)).toBeNull();
    expect(intlPhoneDigits("abc")).toBeNull();
    expect(whatsappHref("")).toBeNull();
    expect(telHref(null)).toBeNull();
    expect(mailtoHref(null)).toBeNull();
    expect(mailtoHref("not-an-email")).toBeNull();
    expect(mailtoHref("jamie.calder@example.com")).toBe("mailto:jamie.calder@example.com");
  });
});

describe("plan times and status copy", () => {
  it("formats service times in SAST and skips a missing list", () => {
    // 7:00 UTC on 6 Dec 2026 is 09:00 SAST.
    expect(formatSaHm("2026-12-06T07:00:00Z")).toBe("09:00");
    expect(
      formatServiceTimes([{ kind: "service", name: null, startsAt: "2026-12-06T07:00:00Z", endsAt: "2026-12-06T09:00:00Z" }])
    ).toBe("09:00");
    expect(formatServiceTimes([])).toBeNull();
    expect(
      formatServiceTimes([{ kind: "rehearsal", name: null, startsAt: "2026-12-05T16:00:00Z", endsAt: null }])
    ).toBe("Rehearsal 18:00");
  });

  it("fills missing serviceTimes on a loader plan so the UI never invents a clock", () => {
    const plan = planWithServiceTimes({
      id: "p1",
      title: "Sunday",
      seriesTitle: "BIG CHURCH DECEMBER",
      dates: "December 6, 2026",
      sortDate: "2026-12-06T07:00:00Z",
    });
    expect(plan?.serviceTimes).toEqual([]);
    expect(formatServiceTimes(plan?.serviceTimes)).toBeNull();
    const result = resultWithServiceTimes({
      status: "ok",
      serviceTypeId: "1846441",
      plan: { id: "p1", title: null, seriesTitle: "BIG CHURCH DECEMBER", dates: "December 6, 2026", sortDate: "2026-12-06T07:00:00Z" },
      teams: [],
      unmatchedHubTeamIds: [],
      fetchedAt: "2026-11-30T15:12:00Z",
    });
    expect(result.plan?.seriesTitle).toBe("BIG CHURCH DECEMBER");
    expect(result.plan?.serviceTimes).toEqual([]);
  });

  it("uses generic copy for every status and never echoes a server sentence", () => {
    for (const status of ["ok", "disabled", "not_configured", "no_upcoming_plan", "unavailable", "not_found"] as const) {
      const copy = sundayStatusCopy(status);
      expect(copy.title.length).toBeGreaterThan(0);
      expect(copy.title + copy.body + (copy.body2 ?? "")).not.toMatch(/ECONNREFUSED|status 500|TypeError|stack/i);
    }
  });

  it("hides a null last-served date and treats null blockouts as unavailable, not none", () => {
    expect(formatLastServed(null)).toBeNull();
    expect(formatLastServed("2026-11-01T08:00:00Z")).toMatch(/Nov 2026/);
    const line = formatBlockout({
      startsAt: "2026-12-13T00:00:00Z",
      endsAt: "2026-12-20T00:00:00Z",
      reason: "Away",
      repeats: true,
    });
    expect(line).toContain("Away");
    expect(line).toContain("repeats");
  });
});

describe("groupMembersByStatus", () => {
  it("keeps Backend's status order", () => {
    const member = (status: PcoRosterMember["selectedPlan"]["status"], name: string): PcoRosterMember => ({
      pcoPersonId: name,
      name,
      positions: [],
      selectedPlan: { status, positions: [], declineReason: null },
      email: null,
      phone: null,
      lastServedAt: null,
      blockouts: [],
      upcoming: [],
    });
    const groups = groupMembersByStatus([
      member("declined", "A"),
      member("confirmed", "B"),
      member("not_scheduled", "C"),
      member("pending", "D"),
    ]);
    expect(groups.map((group) => group.status)).toEqual(["confirmed", "pending", "declined", "not_scheduled"]);
  });
});
