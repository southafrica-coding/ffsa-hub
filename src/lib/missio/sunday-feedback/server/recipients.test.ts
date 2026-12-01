import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
import { DEFAULT_PCO_SUNDAYS_CONFIG } from "@/lib/missio/serve-join/pco-services";
import {
  contactsFromPeople,
  isLeadPosition,
  loadLastSundayRecipients,
  lookupLeadContacts,
  pickWhatsAppPhone,
  toWhatsAppE164,
} from "./recipients";
import { pcoFake } from "./testing/pco-fake";

describe("isLeadPosition (last whole word is lead, leader or host; case-insensitive)", () => {
  it.each([
    "Lead",
    "Leader",
    "Host",
    "Service Host",
    "lead",
    "LEADER",
    "Team Lead",
    "Co-Lead",
    "Audio/Visual Lead",
    "Setup/Teardown Lead",
    "Worship Leader",
    "Service Leader",
    "Intercession Lead (AM)",
    "  Kids   Leader  ",
  ])("matches %s", (name) => expect(isLeadPosition(name)).toBe(true));

  it.each([
    "Lead Vocals",
    "Lead Guitar",
    "Lead Usher",
    "Leaders",
    "Leadership Team",
    "Hostess",
    "Hospitality",
    "Camera",
    "Misleader",
    "",
    "(Lead)",
  ])("does not match %s", (name) => expect(isLeadPosition(name)).toBe(false));

  it("ignores non-strings", () => {
    expect(isLeadPosition(null)).toBe(false);
    expect(isLeadPosition(undefined)).toBe(false);
  });
});

describe("loadLastSundayRecipients", () => {
  it("picks confirmed leads on last Sunday's past plan, on all nine teams, one per team and person", async () => {
    const pco = pcoFake();
    const found = await loadLastSundayRecipients("2026-11-29", DEFAULT_PCO_SUNDAYS_CONFIG, "Basic x", pco.deps);
    expect(found.status).toBe("ok");
    if (found.status !== "ok") return;
    expect(found.planId).toBe("P29");
    const keys = found.leads.map((l) => `${l.pcoTeamId}:${l.pcoPersonId}`).sort();
    expect(keys).toEqual(["1:1001", "2:1002", "3:1003", "4:1004", "5:1005", "6:1006", "7:1007", "8:1008", "9:1001", "9:1009"].sort());
    expect(new Set(found.leads.map((l) => l.pcoTeamId)).size).toBe(9);
    // Not picked: unconfirmed, declined, non-lead positions.
    for (const id of ["2001", "2002", "2003", "2004", "2005"]) expect(found.leads.some((l) => l.pcoPersonId === id)).toBe(false);
    // Hub team slug from the PCO Sundays config; PCO-only teams stay null.
    expect(found.leads.find((l) => l.pcoTeamId === "1")).toMatchObject({ hubTeamId: "tech-team", teamName: "Audio/Visual", position: "Audio/Visual Lead" });
    expect(found.leads.find((l) => l.pcoTeamId === "9" && l.pcoPersonId === "1009")).toMatchObject({ hubTeamId: null, teamName: "Host" });
    expect(found.leads.find((l) => l.pcoPersonId === "1005")!.position).toBe("Intercession Lead");
  });

  it("uses the past plan dated that Sunday (SAST), via read-only GETs", async () => {
    const pco = pcoFake();
    await loadLastSundayRecipients("2026-11-29", DEFAULT_PCO_SUNDAYS_CONFIG, "Basic x", pco.deps);
    expect(pco.requests.every((r) => r.method === "GET")).toBe(true);
    const plansUrl = new URL(pco.requests[0].url);
    expect(plansUrl.searchParams.get("filter")).toBe("past");
    expect(plansUrl.searchParams.get("order")).toBe("-sort_date");
    expect(pco.requests.some((r) => r.url.includes("/plans/P29/team_members"))).toBe(true);
    expect(pco.requests.some((r) => r.url.includes("/plans/P22/"))).toBe(false);
  });

  it("no plan on that Sunday → no_plan (never falls back to an older plan)", async () => {
    const pco = pcoFake({ plans: [["P22", "2026-11-22T07:30:00Z"]] });
    expect(await loadLastSundayRecipients("2026-11-29", DEFAULT_PCO_SUNDAYS_CONFIG, "Basic x", pco.deps)).toEqual({
      status: "no_plan",
      serviceDate: "2026-11-29",
    });
  });

  it("a plan just after midnight UTC on Saturday is still Sunday in SAST", async () => {
    const pco = pcoFake({ plans: [["P29", "2026-11-28T22:30:00Z"]] });
    const found = await loadLastSundayRecipients("2026-11-29", DEFAULT_PCO_SUNDAYS_CONFIG, "Basic x", pco.deps);
    expect(found.status).toBe("ok");
  });
});

describe("live phone lookup", () => {
  it("reads phones live from People (GET), mobile first; nothing is kept beyond the returned map", async () => {
    const pco = pcoFake();
    const contacts = await lookupLeadContacts(["1001", "1002", "1003", "1009", "1001", "bad"], "Basic x", pco.deps);
    expect(contacts.get("1001")).toEqual({ e164: "+27821110001", firstName: "Thandi", name: "Thandi Mokoena" });
    expect(contacts.get("1002")?.e164).toBe("+27821110002");
    expect(contacts.get("1003")?.e164).toBeNull();
    expect(contacts.get("1009")?.e164).toBeNull(); // only number is blocked
    const people = pco.requests.filter((r) => r.url.includes("/people/v2/people"));
    expect(people).toHaveLength(1);
    expect(new URL(people[0].url).searchParams.get("where[id]")).toBe("1001,1002,1003,1009");
    expect(people.every((r) => r.method === "GET")).toBe(true);
  });

  it("pickWhatsAppPhone / toWhatsAppE164", () => {
    expect(toWhatsAppE164("082 123 4567")).toBe("+27821234567");
    expect(toWhatsAppE164("27821234567")).toBe("+27821234567");
    expect(toWhatsAppE164("+44 20 7946 0958")).toBe("+442079460958");
    expect(toWhatsAppE164("12345")).toBeNull();
    expect(pickWhatsAppPhone([])).toBeNull();
    expect(contactsFromPeople({}).size).toBe(0);
  });
});
