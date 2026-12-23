import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

// The Training home's Applied / Accepted / Enrolled numbers, and what they do
// when the service-role email lookup behind them fails (Review round 2).

const state = vi.hoisted(() => ({
  lookup: "ok" as "ok" | "fails" | "no-key",
  adminBuilt: 0,
  apps: [] as Array<Record<string, unknown>>,
  enrols: [] as Array<Record<string, unknown>>,
}));

vi.mock("next/link", () => ({ default: "a" }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("REDIRECT"); } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getSession: async () => ({ data: { session: { user: { id: "viewer" } } } }) },
    // The page's own reads (courses, leaders, pipeline column): nothing to see.
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "in", "neq", "order", "is", "limit"]) q[m] = () => q;
      q.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], count: 0, error: null });
      return q;
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    state.adminBuilt++;
    if (state.lookup === "no-key") throw new Error("Missing Supabase admin environment variables");
    return {
      from: () => ({
        select: () => ({
          in: async () =>
            state.lookup === "fails"
              ? { data: null, error: { message: "users lookup down" } }
              : { data: [{ id: "u1", email: "ann@x.com" }], error: null },
        }),
      }),
    };
  },
}));
vi.mock("@/lib/auth/schools-program-access", () => ({ canCreateProgram: () => false }));
vi.mock("@/lib/schools/program-staff-access", () => ({
  canOpenSchools: async () => ({ open: true, hasModuleAccess: true, staffProgramIds: [], schools: {} }),
  programsVisibleOnSchoolsHome: (rows: unknown[]) => rows,
}));
vi.mock("@/lib/schools/admin-notes", () => ({ adminNotesByResponse: async () => new Map() }));
vi.mock("@/lib/visas/access", () => ({ getVisaAccess: async () => ({ open: false }) }));
vi.mock("@/services/schools", () => ({
  getPrograms: async () => ({
    data: [{ id: "p1", name: "School One", code: "S1", wrapped_up_at: null }],
    error: null,
    count: 1,
  }),
}));
vi.mock("@/services/schools-analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/schools-analytics")>()),
  getApplicationStatusRows: async () => ({ data: state.apps, error: null }),
  getEnrollmentStatusRows: async () => ({ data: state.enrols, error: null }),
}));
vi.mock("@/components/ffsa", () => ({
  Masthead: () => null,
  NeedsYou: () => null,
  NeedsYouAction: () => null,
  Chip: () => null,
}));
vi.mock("./applicant-pipeline", () => ({ ApplicantPipeline: () => null }));
vi.mock("./create-program-form", () => ({ CreateProgramForm: () => null }));
vi.mock("./programs-table", () => ({ ProgramsTable: function ProgramsTable() { return null; } }));

import SchoolsPage from "./(index)/page";

type Node = ReactElement<{ children?: unknown; stats?: Record<string, Record<string, unknown>> }>;

/** The `stats` prop the page hands the programs table. */
function statsOf(tree: unknown): Record<string, Record<string, unknown>> | undefined {
  const walk = (node: unknown): Node | null => {
    if (!node || typeof node !== "object") return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = walk(child);
        if (found) return found;
      }
      return null;
    }
    const el = node as Node;
    if (typeof el.type === "function" && el.type.name === "ProgramsTable") return el;
    return walk(el.props?.children);
  };
  return walk(tree)?.props.stats;
}

const run = async () => statsOf(await SchoolsPage({ searchParams: Promise.resolve({}) }));

beforeEach(() => {
  state.lookup = "ok";
  state.adminBuilt = 0;
  // One person, applied through the public form (email only) and then enrolled.
  state.apps = [{ id: "a1", program_id: "p1", status: "accepted", user_id: null, applicant_email: "Ann@X.com" }];
  state.enrols = [{ program_id: "p1", status: "arrived", user_id: "u1", person_email: null }];
});

describe("/schools home counts", () => {
  it("counts the applicant and their enrolment as one enrolled person when the email lookup works", async () => {
    const stats = await run();
    expect(stats?.p1).toMatchObject({ applied: 0, accepted: 0, enrolled: 1 });
  });

  it("shows the counts as unavailable, not as a number, when the email lookup fails", async () => {
    state.lookup = "fails";
    const stats = await run();
    expect(stats?.p1).toMatchObject({ applied: null, accepted: null, enrolled: null });
  });

  it("does the same, without breaking the page, when the service key is missing", async () => {
    state.lookup = "no-key";
    const stats = await run();
    expect(stats?.p1).toMatchObject({ applied: null, accepted: null, enrolled: null });
  });

  it("never builds the service client when no application needs matching by email", async () => {
    state.lookup = "no-key"; // building it would throw
    state.apps = [{ id: "a1", program_id: "p1", status: "accepted", user_id: "u1", applicant_email: "ann@x.com" }];
    const stats = await run();
    expect(state.adminBuilt).toBe(0);
    expect(stats?.p1).toMatchObject({ applied: 0, accepted: 0, enrolled: 1 });
  });
});
