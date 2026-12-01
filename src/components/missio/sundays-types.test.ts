import { describe, expect, it } from "vitest";
import { SERVE_TEAMS } from "@/lib/missio/serve-teams";
import {
  formatBlockout,
  formatLastServed,
  formatSaHm,
  formatServiceTimes,
  groupMembersByStatus,
  filledCount,
  sundayTeamNotFound,
  canViewMissioContacts,
  canOpenSundayRoster,
  filterSundayTeamsForViewer,
  intlPhoneDigits,
  joinHref,
  mailtoHref,
  publicTeamKey,
  resolvePreselectedTeamId,
  sundayStatusCopy,
  memberStatusLabel,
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
    publicKey: null,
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

  it("counts fill as confirmed of slots; declined is not filled", () => {
    expect(filledCount(team({ confirmed: 1, pending: 1, declined: 2, stillNeeded: 1, slots: 3 }))).toBe(1);
    expect(filledCount(team({ confirmed: 0, pending: 3, declined: 1, stillNeeded: 0, slots: 3 }))).toBe(0);
  });
});

describe("publicTeamKey", () => {
  it("uses Backend's publicKey for the join link, with no name mapping", () => {
    expect(publicTeamKey(team({ publicKey: "hospitality" }))).toBe("hospitality");
    expect(publicTeamKey(team({ publicKey: "tech", hubTeamId: "tech-team", name: "Audio/Visual" }))).toBe("tech");
    expect(publicTeamKey(team({ publicKey: "kids-church", hubTeamId: "kids-church", name: "Kids Ministry" }))).toBe("kids-church");
    expect(publicTeamKey(team({ publicKey: "ushers", hubTeamId: "welcoming", name: "Ushers" }))).toBe("ushers");
    expect(publicTeamKey(team({ publicKey: "setup", hubTeamId: "setup-and-set-down", name: "Setup/Teardown Team (Team 1)" }))).toBe("setup");
  });

  it("does not invent a key from the team name when publicKey is missing", () => {
    expect(publicTeamKey(team({ publicKey: null, hubTeamId: "tech-team", name: "Audio/Visual", isPublic: true }))).toBeNull();
    expect(publicTeamKey(team({ publicKey: null, hubTeamId: null, name: "Ushers", isPublic: true }))).toBeNull();
  });

  it("returns null for invite-only teams even if they are short", () => {
    expect(publicTeamKey(team({ name: "Worship Team", hubTeamId: null, isPublic: false, publicKey: null }))).toBeNull();
    expect(publicTeamKey(team({ name: "Service Leaders", hubTeamId: null, isPublic: false, publicKey: null }))).toBeNull();
    expect(publicTeamKey(team({ name: "Host", hubTeamId: null, isPublic: false, publicKey: null }))).toBeNull();
  });

  it("builds a join link with the public key preselected", () => {
    expect(joinHref("tech")).toBe("/serve/missio/join?team=tech");
    expect(joinHref("ushers")).toBe("/serve/missio/join?team=ushers");
    expect(teamHref("7652627", "plan-1")).toBe("/missio/sundays/team/7652627?plan=plan-1");
  });
});

describe("resolvePreselectedTeamId", () => {
  it("accepts a known id and the Ushers alias, and ignores anything else", () => {
    expect(resolvePreselectedTeamId("tech-team", SERVE_TEAMS)).toBe("tech-team");
    expect(resolvePreselectedTeamId("tech", SERVE_TEAMS)).toBe("tech-team");
    expect(resolvePreselectedTeamId("ushers", SERVE_TEAMS)).toBe("welcoming");
    expect(resolvePreselectedTeamId("welcoming", SERVE_TEAMS)).toBe("welcoming");
    expect(resolvePreselectedTeamId("setup", SERVE_TEAMS)).toBe("setup-and-set-down");
    expect(resolvePreselectedTeamId("worship", SERVE_TEAMS)).toBeNull();
    expect(resolvePreselectedTeamId("", SERVE_TEAMS)).toBeNull();
    expect(resolvePreselectedTeamId(undefined, SERVE_TEAMS)).toBeNull();
    expect(resolvePreselectedTeamId("tech-team", [{ id: "hospitality" }])).toBeNull();
  });
});

describe("phone and email link builders", () => {
  it("builds tel: and wa.me only from a complete +E.164 phoneE164 value", () => {
    expect(intlPhoneDigits("+27820000101")).toBe("27820000101");
    expect(whatsappHref("+27820000101")).toBe("https://wa.me/27820000101");
    expect(telHref("+27820000101")).toBe("tel:+27820000101");
  });

  it("never puts raw PCO text, a 0-local number, an extension, or a short number into an href", () => {
    for (const value of ["javascript:alert(1)", "+27 82 123 4567 ext 2", "123", "082 000 0101", "abc", "ext. 12"]) {
      expect(telHref(value)).toBeNull();
      expect(whatsappHref(value)).toBeNull();
      expect(intlPhoneDigits(value)).toBeNull();
    }
    expect(telHref(null)).toBeNull();
    expect(whatsappHref("")).toBeNull();
  });

  it("encodes mailto addresses, keeps @, and rejects ?, & or a comma", () => {
    expect(mailtoHref("jamie.calder@example.com")).toBe("mailto:jamie.calder@example.com");
    expect(mailtoHref("a+tag@example.com")).toBe("mailto:a%2Btag@example.com");
    expect(mailtoHref("jamie.calder@example.com?cc=other@example.com")).toBeNull();
    expect(mailtoHref("jamie.calder@example.com&subject=Hi")).toBeNull();
    expect(mailtoHref("jamie.calder@example.com,other@example.com")).toBeNull();
    expect(mailtoHref(null)).toBeNull();
    expect(mailtoHref("not-an-email")).toBeNull();
  });
});

describe("filterSundayTeamsForViewer", () => {
  it("returns every team for a team_leader, including when ledTeamIds are set", () => {
    const teams = [
      { pcoTeamId: "av", name: "Audio/Visual" },
      { pcoTeamId: "ushers", name: "Ushers" },
    ];
    const viewer = { roles: ["team_leader"], ledTeamIds: ["only-av-hub-id"] };
    expect(filterSundayTeamsForViewer(teams, viewer)).toEqual(teams);
    expect(filterSundayTeamsForViewer(teams, viewer)).not.toBe(teams);
    expect(filterSundayTeamsForViewer(teams, { roles: ["pastor"] })).toEqual(teams);
    expect(filterSundayTeamsForViewer(teams)).toEqual(teams);
  });
});

describe("canViewMissioContacts and team-page 404", () => {
  it("is pastor and team_leader only, matching who can open the roster", () => {
    expect(canViewMissioContacts("pastor")).toBe(true);
    expect(canViewMissioContacts("team_leader")).toBe(true);
    expect(canViewMissioContacts(["volunteer", "pastor"])).toBe(true);
    expect(canViewMissioContacts("coach")).toBe(false);
    expect(canViewMissioContacts("house_church_leader")).toBe(false);
    expect(canViewMissioContacts("volunteer")).toBe(false);
    expect(canViewMissioContacts([])).toBe(false);
    expect(canViewMissioContacts(null)).toBe(false);
    expect(canOpenSundayRoster("pastor")).toBe(true);
    expect(canOpenSundayRoster("team_leader")).toBe(true);
    expect(canOpenSundayRoster(["coach", "team_leader"])).toBe(true);
    expect(canOpenSundayRoster("coach")).toBe(false);
    expect(canOpenSundayRoster("house_church_leader")).toBe(false);
    expect(canOpenSundayRoster(null)).toBe(false);
  });

  it("404s the team page when the flag is off or the team is missing", () => {
    expect(sundayTeamNotFound(false)).toBe(true);
    expect(sundayTeamNotFound(true, "not_found")).toBe(true);
    expect(sundayTeamNotFound(true, "ok")).toBe(false);
    expect(sundayTeamNotFound(true, "unavailable")).toBe(false);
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

  it("does not invent a clock when the plan has no service times", () => {
    expect(formatServiceTimes([])).toBeNull();
    expect(formatServiceTimes(undefined)).toBeNull();
  });

  it("uses generic copy for every status and never echoes a server sentence", () => {
    for (const status of ["ok", "disabled", "not_configured", "no_upcoming_plan", "unavailable", "not_found"] as const) {
      const copy = sundayStatusCopy(status);
      expect(copy.title.length).toBeGreaterThan(0);
      const text = copy.title + copy.body + (copy.body2 ?? "");
      expect(text).not.toMatch(/ECONNREFUSED|status 500|TypeError|stack/i);
      expect(text).not.toMatch(/last plan/i);
    }
  });

  it("does not promise a last-plan fallback when Planning Center is unavailable", () => {
    const copy = sundayStatusCopy("unavailable");
    expect(copy.body).toBe("Planning Center didn’t respond. Try again in a few minutes.");
    expect(copy.body + (sundayStatusCopy("ok").body)).not.toMatch(/last plan/i);
  });

  it("labels an unscheduled roster member as not on this Sunday", () => {
    expect(memberStatusLabel("not_scheduled")).toBe("Not on this Sunday");
    expect(memberStatusLabel("pending")).toBe("Pending");
    expect(memberStatusLabel("confirmed")).toBe("Confirmed");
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
      phoneE164: null,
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
