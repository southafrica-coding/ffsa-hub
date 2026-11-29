import { describe, expect, it, vi } from "vitest";
import { PCO_SEARCH_CALL_CAP } from "./constants";
import { inviteDecision, matchAllPeople, matchPerson, PcoUnavailableError, type PcoPersonHit, type PcoSearchPort } from "./match-pco";

const thandi: PcoPersonHit = {
  id: "pco-1",
  name: "Thandi Ndlovu",
  emails: ["thandi@example.com"],
  phonesE164: ["+27823607001"],
};

function port(hits: { email?: PcoPersonHit[]; phone?: PcoPersonHit[] }): PcoSearchPort {
  return {
    searchByEmail: vi.fn(async () => hits.email ?? []),
    searchByPhoneE164: vi.fn(async () => hits.phone ?? []),
  };
}

describe("matchPerson", () => {
  it("does not call Planning Center when the flag is off", async () => {
    const search = port({ email: [thandi] });
    const result = await matchPerson({ email: "thandi@example.com", phone: "+27823607001", kind: "adult" }, search, false);
    expect(result).toEqual({ status: "skipped", person: null, reason: "flag_off" });
    expect(search.searchByEmail).not.toHaveBeenCalled();
    expect(search.searchByPhoneE164).not.toHaveBeenCalled();
  });

  it("matches on email first and does not need the phone", async () => {
    const search = port({ email: [thandi] });
    const result = await matchPerson({ email: "thandi@example.com", phone: "+27820000000", kind: "adult" }, search, true);
    expect(result.status).toBe("matched");
    expect(result.person?.id).toBe("pco-1");
    expect(search.searchByPhoneE164).not.toHaveBeenCalled();
  });

  it("falls back to an exact E.164 phone match", async () => {
    const search = port({ email: [], phone: [thandi] });
    const result = await matchPerson({ email: "other@example.com", phone: "082 360 7001", kind: "adult" }, search, true);
    expect(result.status).toBe("matched");
    expect(result.person?.id).toBe("pco-1");
  });

  it("never matches on name alone", async () => {
    const search = port({ email: [thandi], phone: [thandi] });
    const result = await matchPerson({ email: undefined, phone: undefined, kind: "adult" }, search, true);
    expect(result).toEqual({ status: "not_found", person: null, reason: "no_contact" });
    expect(search.searchByEmail).not.toHaveBeenCalled();
  });

  it("marks a child without contact details for a guardian invite, not a child invite", async () => {
    const result = await matchPerson({ kind: "child" }, port({}), true);
    expect(result).toEqual({ status: "not_found", person: null, reason: "child_no_contact" });
    expect(inviteDecision({ match: result, inviteEnabled: true })).toBe("not_applicable");
  });

  it("returns ambiguous when two exact email hits remain", async () => {
    const search = port({
      email: [thandi, { ...thandi, id: "pco-2", name: "Thandi N." }],
    });
    const result = await matchPerson({ email: "thandi@example.com", kind: "adult" }, search, true);
    expect(result.status).toBe("ambiguous");
    expect(result.person).toBeNull();
  });

  it("queues an invite only when the invite flag is on and there was no match", async () => {
    const miss = await matchPerson({ email: "nobody@example.com", kind: "adult" }, port({}), true);
    expect(inviteDecision({ match: miss, inviteEnabled: false })).toBe("blocked_flag_off");
    expect(inviteDecision({ match: miss, inviteEnabled: true })).toBe("queued");
    const hit = await matchPerson({ email: "thandi@example.com", kind: "adult" }, port({ email: [thandi] }), true);
    expect(inviteDecision({ match: hit, inviteEnabled: true })).toBe("not_applicable");
  });

  it("matches a list of people in order", async () => {
    const search = port({ email: [thandi] });
    const results = await matchAllPeople(
      [
        { role: "submitter", kind: "adult", firstName: "Thandi", lastName: undefined, phone: undefined, teamIds: ["welcoming"], email: "thandi@example.com" },
        { role: "child", kind: "child", firstName: "Lerato", lastName: undefined, phone: undefined, email: undefined, teamIds: ["kids-church"], ageBand: "6-11" },
      ],
      search,
      true
    );
    expect(results.map((row) => row.status)).toEqual(["matched", "not_found"]);
    expect(results[1]?.reason).toBe("child_no_contact");
  });

  it("caps the number of Planning Center searches per submit", async () => {
    const search = port({});
    const people = Array.from({ length: PCO_SEARCH_CALL_CAP + 2 }, (_, i) => ({
      role: "other" as const,
      kind: "adult" as const,
      firstName: `Person${i}`,
      lastName: undefined,
      phone: undefined,
      email: `p${i}@example.com`,
      teamIds: ["welcoming"] as string[],
    }));
    await matchAllPeople(people, search, true);
    expect(search.searchByEmail).toHaveBeenCalledTimes(PCO_SEARCH_CALL_CAP);
    expect(search.searchByPhoneE164).not.toHaveBeenCalled();
  });

  it("does not treat a Planning Center 403 or outage as not found", async () => {
    const port: PcoSearchPort = {
      searchByEmail: async () => {
        throw new PcoUnavailableError(403);
      },
      searchByPhoneE164: async () => {
        throw new PcoUnavailableError(403);
      },
    };
    const result = await matchPerson(
      { email: "thandi@example.com", phone: null, kind: "adult" },
      port,
      true
    );
    expect(result.status).toBe("skipped");
    expect(result.reason).toBe("unavailable");
    expect(result.person).toBe(null);
  });
});
