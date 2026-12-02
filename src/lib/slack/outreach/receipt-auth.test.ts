import { describe, expect, it, vi } from "vitest";

// lib/supabase/admin.ts is server-only (main #789); vitest has no react-server condition.
vi.mock("server-only", () => ({}));

import { canLog, loggableTeams } from "./receipts";
import { isOutreachLogRole, OUTREACH_LOG_ROLES } from "@/lib/finance/outreach-roles";

type Membership = { teamId: string; role: string };

function admin(opts: { memberships?: Membership[]; finance?: boolean; teams?: { id: string; team_name: string }[] }) {
  const memberships = opts.memberships ?? [];
  const teams = opts.teams ?? [];
  return {
    from(table: string) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const q: any = {
        _eq: {} as Record<string, string>,
        _in: {} as Record<string, string[]>,
        select: () => q,
        eq: (col: string, val: string) => {
          q._eq[col] = val;
          return q;
        },
        in: (col: string, val: string[]) => {
          q._in[col] = val;
          return q;
        },
        is: () => q,
        order: () => q,
        limit: () => q,
        maybeSingle: async () => {
          if (table === "outreach_team_members") {
            const row = memberships.find(
              (m) => m.teamId === q._eq.team_id && (!q._eq.user_id || q._eq.user_id === "u")
            );
            return { data: row ? { role: row.role } : null, error: null };
          }
          if (table === "outreach_user_restrictions") {
            return { data: null, error: null };
          }
          return { data: null, error: null };
        },
        then: (res: (v: unknown) => unknown) => Promise.resolve(q.run()).then(res),
        run() {
          if (table === "outreach_team_members") {
            const allowed = q._in.role ?? OUTREACH_LOG_ROLES;
            const rows = memberships
              .filter((m) => allowed.includes(m.role))
              .map((m) => {
                const team = teams.find((t) => t.id === m.teamId) ?? { id: m.teamId, team_name: m.teamId };
                return { outreach_teams: { id: team.id, team_name: team.team_name } };
              });
            return { data: rows, error: null };
          }
          if (table === "outreach_teams") {
            return { data: teams, error: null };
          }
          if (table === "user_roles") {
            return { data: opts.finance ? [{ role_id: "finance_admin", roles: { name: "finance_admin" } }] : [], error: null };
          }
          if (table === "user_permissions" || table === "role_permissions") {
            return { data: [], error: null };
          }
          return { data: [], error: null };
        },
      };
      return q;
    },
  };
}

const ZAMBIA = "zambia-id";
const BOTSWANA = "botswana-id";
const teams = [
  { id: ZAMBIA, team_name: "Zambia Leadership Track '26" },
  { id: BOTSWANA, team_name: "Botswana Leadership Track '26" },
];

describe("isOutreachLogRole", () => {
  it("includes team members as well as leaders", () => {
    expect(isOutreachLogRole("owner")).toBe(true);
    expect(isOutreachLogRole("co_leader")).toBe(true);
    expect(isOutreachLogRole("team_member")).toBe(true);
    expect(isOutreachLogRole("group_manager")).toBe(false);
    expect(isOutreachLogRole(null)).toBe(false);
  });
});

describe("canLog", () => {
  it("lets a team member log for their own team only", async () => {
    const db = admin({ memberships: [{ teamId: ZAMBIA, role: "team_member" }] });
    expect(await canLog(db, ZAMBIA, "u")).toBe(true);
    expect(await canLog(db, BOTSWANA, "u")).toBe(false);
  });

  it("lets an owner or co-leader log for their team", async () => {
    expect(await canLog(admin({ memberships: [{ teamId: ZAMBIA, role: "owner" }] }), ZAMBIA, "u")).toBe(true);
    expect(await canLog(admin({ memberships: [{ teamId: ZAMBIA, role: "co_leader" }] }), ZAMBIA, "u")).toBe(true);
  });

  it("lets finance staff log for any team, even with no membership", async () => {
    expect(await canLog(admin({ finance: true }), ZAMBIA, "u")).toBe(true);
  });

  it("refuses a missing Hub user and someone with no role on that team", async () => {
    expect(await canLog(admin({ memberships: [{ teamId: ZAMBIA, role: "team_member" }] }), ZAMBIA, null)).toBe(false);
    expect(await canLog(admin({}), ZAMBIA, "u")).toBe(false);
  });
});

describe("loggableTeams", () => {
  it("lists only the slack-enabled teams the person belongs to", async () => {
    const db = admin({
      memberships: [
        { teamId: ZAMBIA, role: "team_member" },
        { teamId: BOTSWANA, role: "co_leader" },
      ],
      teams,
    });
    const list = await loggableTeams(db, "u");
    expect(list.map((t) => t.name).sort()).toEqual([
      "Botswana Leadership Track '26",
      "Zambia Leadership Track '26",
    ]);
  });

  it("does not include a team the person is not on", async () => {
    const db = admin({ memberships: [{ teamId: ZAMBIA, role: "team_member" }], teams });
    const list = await loggableTeams(db, "u");
    expect(list.map((t) => t.id)).toEqual([ZAMBIA]);
  });

  it("lists every team for finance staff", async () => {
    const db = admin({ finance: true, teams });
    const list = await loggableTeams(db, "u");
    expect(list.map((t) => t.id).sort()).toEqual([BOTSWANA, ZAMBIA].sort());
  });
});
