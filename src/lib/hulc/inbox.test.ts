import { describe, expect, it } from "vitest";
import { displayName, ownerOption, reasonLine, suggestOwner, toInboxPerson } from "./inbox";
import type { InboxPersonRow, TeamRow } from "./store";

const team = (over: Partial<TeamRow>): TeamRow => ({
  user_id: "u",
  display_name: "Someone",
  roles: ["core_team"],
  active_count: 0,
  cap: 5,
  at_cap: false,
  ...over,
});

const person = (over: Partial<InboxPersonRow> = {}): InboxPersonRow => ({
  id: "p1",
  campus_id: "c1",
  first_name: "Lerato",
  last_name: "mokoena",
  stage: "new",
  side_state: null,
  first_source: "connect_card",
  created_at: "2026-12-02T10:00:00Z",
  is_minor: false,
  owner_user_id: null,
  responses: [{ response: "gave_life" }, { response: "need_prayer" }],
  captures: [{ night: { night_type: { name: "Jesus Night" } } }],
  ...over,
});

describe("inbox helpers", () => {
  it("shows first name and surname initial only", () => {
    expect(displayName(" Lerato ", "mokoena")).toBe("Lerato M.");
    expect(displayName("Sipho", null)).toBe("Sipho");
  });

  it("the reason line names responses, night and source, never prayer text", () => {
    expect(reasonLine(person())).toBe("Gave their life, Needs prayer · Jesus Night · scanned");
    expect(reasonLine(person({ first_source: "host_added", responses: [], captures: [] }))).toBe("added by host");
  });

  it("an under-18's inbox line hides their responses", () => {
    const row = toInboxPerson(person({ is_minor: true }), [], Date.parse("2026-12-02T15:30:00Z"));
    expect(row.summary).toBe("Jesus Night · scanned");
    expect(row.waitingHours).toBe(5);
    expect(row.isMinor).toBe(true);
    expect(JSON.stringify(row)).not.toContain("mokoena");
  });

  it("the cap comes from hulc_owner_load; captains rank as captains", () => {
    expect(ownerOption(team({ at_cap: true, active_count: 5 })).atCap).toBe(true);
    expect(ownerOption(team({ roles: ["captain", "core_team"], cap: null, active_count: 12 }))).toMatchObject({ role: "captain", atCap: false });
    expect(ownerOption(team({ roles: ["follow_up_helper"] })).role).toBe("follow_up_helper");
  });

  it("suggests the least-busy core team member below the cap", () => {
    const rows = [
      team({ user_id: "a", display_name: "A", active_count: 3 }),
      team({ user_id: "b", display_name: "B", active_count: 1 }),
      team({ user_id: "c", display_name: "C", active_count: 0, at_cap: true }),
    ];
    expect(suggestOwner(rows)?.userId).toBe("b");
  });

  it("falls back to the least-busy captain when all core team are at the cap", () => {
    const rows = [
      team({ user_id: "core", active_count: 5, at_cap: true }),
      team({ user_id: "cap1", roles: ["captain"], display_name: "Cap 1", active_count: 9, cap: null }),
      team({ user_id: "cap2", roles: ["captain"], display_name: "Cap 2", active_count: 7, cap: null }),
    ];
    expect(suggestOwner(rows)?.userId).toBe("cap2");
    expect(suggestOwner([])).toBeNull();
  });
});
