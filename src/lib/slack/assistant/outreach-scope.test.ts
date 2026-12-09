import { describe, expect, it } from "vitest";
import { isOpenSlackTeam, resolveOutreachScope } from "./outreach";

const ZAMBIA = {
  id: "zambia-id",
  team_name: "Zambia Leadership Track '26",
  country: "Zambia",
  slack_enabled: true,
  archived_at: null as string | null,
  status: "active" as string | null,
};

function admin(opts: {
  linked?: typeof ZAMBIA | null;
  memberships?: { role: string; team: typeof ZAMBIA }[];
  finance?: boolean;
  allTeams?: typeof ZAMBIA[];
}) {
  const memberships = opts.memberships ?? [];
  return {
    from(table: string) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const q: any = {
        _eq: {} as Record<string, string>,
        select: () => q,
        eq: (col: string, val: string) => {
          q._eq[col] = val;
          return q;
        },
        in: () => q,
        is: () => q,
        neq: () => q,
        limit: () => q,
        maybeSingle: async () => {
          if (table === "outreach_teams") return { data: opts.linked ?? null, error: null };
          if (table === "outreach_team_members") {
            const row = memberships.find((m) => !q._eq.team_id || m.team.id === q._eq.team_id);
            return { data: row ? { role: row.role } : null, error: null };
          }
          if (table === "outreach_user_restrictions") return { data: null, error: null };
          return { data: null, error: null };
        },
        then: (res: (v: unknown) => unknown) => Promise.resolve(q.run()).then(res),
        run() {
          if (table === "outreach_team_members") {
            return {
              data: memberships.map((m) => ({ role: m.role, outreach_teams: m.team })),
              error: null,
            };
          }
          if (table === "outreach_teams") {
            return { data: opts.allTeams ?? [], error: null };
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

describe("resolveOutreachScope — receipts", () => {
  it("lets a team member log a receipt in a DM for their own team only", async () => {
    const r = await resolveOutreachScope(admin({ memberships: [{ role: "team_member", team: ZAMBIA }] }), {
      hubUserId: "u",
      channelId: "D123",
      isDM: true,
      purpose: "receipts",
    });
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") {
      expect(r.scope.teams.map((t) => t.id)).toEqual([ZAMBIA.id]);
      expect(r.scope.teams[0].role).toBe("team_member");
    }
  });

  it("lets a team member log a receipt in the team's channel", async () => {
    const r = await resolveOutreachScope(
      admin({ linked: ZAMBIA, memberships: [{ role: "team_member", team: ZAMBIA }] }),
      { hubUserId: "u", channelId: "C123", isDM: false, purpose: "receipts" }
    );
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") expect(r.scope.teams[0].role).toBe("team_member");
  });

  it("refuses a receipt in another team's channel", async () => {
    const other = { ...ZAMBIA, id: "eswatini-id", team_name: "Eswatini Leadership Track 26'" };
    const r = await resolveOutreachScope(admin({ linked: other, memberships: [{ role: "team_member", team: ZAMBIA }] }), {
      hubUserId: "u",
      channelId: "C999",
      isDM: false,
      purpose: "receipts",
    });
    expect(r.kind).toBe("refuse");
  });
});

describe("resolveOutreachScope — budget questions", () => {
  it("does not open budget Q&A to a team member; tells them to send a photo instead", async () => {
    const r = await resolveOutreachScope(admin({ memberships: [{ role: "team_member", team: ZAMBIA }] }), {
      hubUserId: "u",
      channelId: "D123",
      isDM: true,
      purpose: "ask",
    });
    expect(r.kind).toBe("refuse");
    if (r.kind === "refuse") {
      expect(r.reason).toMatch(/send a photo of the slip/);
      expect(r.reason).toMatch(/Zambia Leadership Track '26/);
    }
  });

  it("still lets a co-leader ask budget questions", async () => {
    const r = await resolveOutreachScope(admin({ memberships: [{ role: "co_leader", team: ZAMBIA }] }), {
      hubUserId: "u",
      channelId: "D123",
      isDM: true,
    });
    expect(r.kind).toBe("ok");
  });

  it("is none for someone who is not on any outreach team", async () => {
    const r = await resolveOutreachScope(admin({}), {
      hubUserId: "u",
      channelId: "D123",
      isDM: true,
    });
    expect(r.kind).toBe("none");
  });
});

describe("resolveOutreachScope — archived and closed teams", () => {
  it("refuses a receipt in an archived team's channel", async () => {
    const archived = { ...ZAMBIA, archived_at: "2026-12-01T00:00:00Z", status: "active" };
    const r = await resolveOutreachScope(
      admin({ linked: archived, memberships: [{ role: "team_member", team: archived }] }),
      { hubUserId: "u", channelId: "C123", isDM: false, purpose: "receipts" }
    );
    expect(r.kind).toBe("refuse");
    if (r.kind === "refuse") expect(r.reason).toMatch(/archived/i);
  });

  it("refuses a receipt in a closed team's channel", async () => {
    const closed = { ...ZAMBIA, slack_enabled: true, status: "closed" };
    const r = await resolveOutreachScope(
      admin({ linked: closed, memberships: [{ role: "owner", team: closed }] }),
      { hubUserId: "u", channelId: "C123", isDM: false, purpose: "receipts" }
    );
    expect(r.kind).toBe("refuse");
    if (r.kind === "refuse") expect(r.reason).toMatch(/closed/i);
  });
});

describe("isOpenSlackTeam", () => {
  it("allows only non-archived, slack-enabled teams that are not closed", () => {
    expect(isOpenSlackTeam({ slack_enabled: true, archived_at: null, status: "active" })).toBe(true);
    expect(isOpenSlackTeam({ slack_enabled: true, archived_at: null, status: "review" })).toBe(true);
    expect(isOpenSlackTeam({ slack_enabled: true, archived_at: "2026-12-01", status: "active" })).toBe(false);
    expect(isOpenSlackTeam({ slack_enabled: false, archived_at: null, status: "active" })).toBe(false);
    expect(isOpenSlackTeam({ slack_enabled: true, archived_at: null, status: "closed" })).toBe(false);
    expect(isOpenSlackTeam({})).toBe(false);
  });
});
