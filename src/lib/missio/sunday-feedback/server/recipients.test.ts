import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
import { DEFAULT_PCO_SUNDAYS_CONFIG } from "@/lib/missio/serve-join/pco-services";
import {
  contactsFromPeople,
  emailsFromPeople,
  isLeadPosition,
  loadLastSundayRecipients,
  lookupLeadContacts,
  pickWhatsAppPhone,
  toWhatsAppE164,
} from "./recipients";
import { PLAN_22, PLAN_29, pcoFake } from "./testing/pco-fake";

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
    expect(found.planId).toBe(PLAN_29);
    expect(found.leads.every((l) => /^[0-9]+$/.test(l.pcoTeamId) && /^[0-9]+$/.test(l.pcoPersonId))).toBe(true);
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
    expect(pco.requests.some((r) => r.url.includes(`/plans/${PLAN_29}/team_members`))).toBe(true);
    expect(pco.requests.some((r) => r.url.includes(`/plans/${PLAN_22}/`))).toBe(false);
  });

  it("no plan on that Sunday → no_plan (never falls back to an older plan)", async () => {
    const pco = pcoFake({ plans: [[PLAN_22, "2026-11-22T07:30:00Z"]] });
    expect(await loadLastSundayRecipients("2026-11-29", DEFAULT_PCO_SUNDAYS_CONFIG, "Basic x", pco.deps)).toEqual({
      status: "no_plan",
      serviceDate: "2026-11-29",
    });
  });

  it("a plan just after midnight UTC on Saturday is still Sunday in SAST", async () => {
    const pco = pcoFake({ plans: [[PLAN_29, "2026-11-28T22:30:00Z"]] });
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

  it("normalises with the Missio WhatsApp helper (thread keys use the same one)", async () => {
    const { whatsAppE164 } = await import("@/lib/missio/whatsapp/phone");
    const cases: Array<[string, string | null]> = [
      ["+270821110002", "+27821110002"], // +27 with the local 0 kept
      ["+27 (0)82 111 0002", "+27821110002"],
      ["082 111 0002", "+27821110002"], // local 0…
      ["0821110002", "+27821110002"],
      [" 082  111\t0002 ", "+27821110002"], // spaces and tabs
      ["82 111 0002", "+27821110002"], // nine digits, no 0
      ["0027 82 111 0002", "+27821110002"],
      ["27821110002", "+27821110002"],
      ["+27 82 111 0002", "+27821110002"],
      ["+44 20 7946 0958", "+442079460958"],
      ["12345", null],
      ["082 111 000", null],
      ["call me", null],
    ];
    for (const [raw, want] of cases) {
      expect(toWhatsAppE164(raw)).toBe(want);
      expect(toWhatsAppE164(raw)).toBe(whatsAppE164(raw));
    }
  });

  it("People phones in +270…, local and spaced forms come out as the thread's E.164", async () => {
    const pco = pcoFake();
    const contacts = await lookupLeadContacts(["1004", "1006", "1007"], "Basic x", pco.deps);
    expect(contacts.get("1004")?.e164).toBe("+27821110004"); // "+270821110004"
    expect(contacts.get("1006")?.e164).toBe("+27821110006"); // "+27 (0)82 111 0006"
    expect(contacts.get("1007")?.e164).toBe("+27821110007"); // "82 111 0007"
  });

  it("pickWhatsAppPhone", () => {
    expect(pickWhatsAppPhone([])).toBeNull();
    expect(contactsFromPeople({}).size).toBe(0);
  });
});

describe("emailsFromPeople (the Remind button's live People read; never stored)", () => {
  const person = (id: string, emailIds: string[]) => ({ id, type: "Person", relationships: { emails: { data: emailIds.map((e) => ({ id: e, type: "Email" })) } } });
  const email = (id: string, attributes: Record<string, unknown>) => ({ id, type: "Email", attributes });

  it("prefers the primary address, skips blocked and malformed ones, lower-cases", () => {
    const out = emailsFromPeople({
      data: [person("1", ["a", "b", "c"]), person("2", ["d"]), person("3", []), person("4", ["e"])],
      included: [
        email("a", { address: "Work@Example.org", primary: false }),
        email("b", { address: "Primary@Example.org", primary: true }),
        email("c", { address: "blocked@example.org", primary: true, blocked: true }),
        email("d", { address: "not-an-email" }),
        email("e", { address: "only@example.org" }),
      ],
    } as never);
    expect(out.get("1")).toBe("primary@example.org");
    expect(out.get("2")).toBeNull();
    expect(out.get("3")).toBeNull();
    expect(out.get("4")).toBe("only@example.org");
    expect(emailsFromPeople({}).size).toBe(0);
  });
});
