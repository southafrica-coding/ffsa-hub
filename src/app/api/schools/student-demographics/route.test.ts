import { beforeEach, describe, expect, it, vi } from "vitest";

type Enr = { program_id: string; user_id: string | null; status: string; person_email: string | null };
type App = {
  program_id: string;
  user_id: string | null;
  status: string;
  applicant_email: string | null;
  applicant_info: { nationality?: string; gender?: string } | null;
};

const state = vi.hoisted(() => ({
  enrols: [] as Array<Enr>,
  apps: [] as Array<App>,
  users: [] as Array<{ id: string; email: string | null; gender: string | null; nationality: string | null }>,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "viewer" } } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/auth/schools-count-scopes", () => ({
  getSchoolsCountScopes: async () => ({ globalLevel: "view", programLevels: {} }),
}));
vi.mock("@/services/school-billing", () => ({ getCountryTierMap: async () => ({}) }));
vi.mock("@/services/schools-analytics", () => ({
  getScopedPrograms: async () => ({ data: [{ id: "p1", name: "School One", code: "S1" }], error: null }),
  withEnrollmentUserEmails: async (_a: unknown, rows: Array<{ user_id: string | null }>) => ({
    data: rows.map((r) => ({
      ...r,
      user_email: state.users.find((u) => u.id === r.user_id)?.email ?? null,
    })),
    error: null,
  }),
}));
vi.mock("@/services/schools-demographics", () => ({
  getEnrollmentPeople: async () => ({ data: state.enrols, error: null }),
  getApplicantPeople: async () => ({ data: state.apps, error: null }),
  getUserDemographics: async () => ({ data: state.users, error: null }),
}));

import { GET } from "./route";

const app = (status: string, user_id: string | null, email: string | null, info: App["applicant_info"] = null): App => ({
  program_id: "p1",
  user_id,
  status,
  applicant_email: email,
  applicant_info: info,
});
const enr = (status: string, user_id: string | null, person_email: string | null = null): Enr => ({
  program_id: "p1",
  user_id,
  status,
  person_email,
});

beforeEach(() => {
  state.enrols = [];
  state.apps = [];
  state.users = [];
});

describe("GET /api/schools/student-demographics", () => {
  it("counts exactly the people who are Accepted or Enrolled, each once", async () => {
    state.users = [
      { id: "u1", email: "sam@x.com", gender: "male", nationality: "ZA" },
      { id: "u2", email: "kim@x.com", gender: "female", nationality: "US" },
      { id: "u3", email: "lee@x.com", gender: "female", nationality: "US" },
    ];
    state.apps = [
      app("accepted", null, "SAM@x.com"), // same person as enrolled u1: counted once
      app("accepted", "u2", "kim@x.com"), // enrolment dismissed: left, not counted
      app("accepted", "u3", "lee@x.com"), // accepted, no enrolment row: counted
      app("submitted", null, "new@x.com"), // applied: not counted
      app("rejected", null, "no@x.com"), // declined: not counted
    ];
    state.enrols = [enr("arrived", "u1"), enr("dismissed", "u2")];
    const body = await (await GET()).json();
    expect(body.population.overall.total).toBe(2);
    expect(body.population.overall.genders).toMatchObject({ male: 1, female: 1 });
    expect(body.population.perProgram[0].total).toBe(2);
  });

  it("uses nationality from the application when the enrolment has none", async () => {
    state.users = [{ id: "u1", email: "sam@x.com", gender: null, nationality: null }];
    state.apps = [app("accepted", null, "sam@x.com", { nationality: "Brazil", gender: "male" })];
    state.enrols = [enr("arrived", "u1")];
    const body = await (await GET()).json();
    expect(body.population.overall.total).toBe(1);
    expect(body.population.overall.genders).toMatchObject({ male: 1 });
    expect(body.population.overall.nationalities[0]).toMatchObject({ country: "Brazil" });
  });

  it("matches an orphaned enrolment to its application by person_email", async () => {
    state.apps = [app("accepted", null, "gone@x.com")];
    state.enrols = [enr("arrived", null, "Gone@x.com")];
    const body = await (await GET()).json();
    expect(body.population.overall.total).toBe(1);
  });
});
