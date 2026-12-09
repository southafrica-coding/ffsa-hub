import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { gradeToPoints as fromLib } from "@/lib/schools/grade-points";
import { recordCurrencyForOrg as fromShared } from "@/lib/finance/org-shared";

// The service-role client must never reach a browser bundle. admin.ts carries
// `import "server-only"`, so a client import now fails the build; the two
// client components that used to pull it in lazily import pure modules.
const read = (p: string) => readFileSync(path.resolve(__dirname, "../..", p), "utf8");

describe("service-role client stays server-only", () => {
  it("admin.ts imports server-only first", () => {
    expect(read("lib/supabase/admin.ts").split("\n")[0]).toBe('import "server-only";');
  });

  it("the grades matrix and finance projects list import pure modules", () => {
    const matrix = read("app/(admin)/schools/[programId]/grades-matrix.tsx");
    const projects = read("app/(admin)/finance/projects/projects-list.tsx");
    expect(matrix).not.toMatch(/@\/services\/schools"/);
    expect(matrix).toMatch(/@\/lib\/schools\/grade-points"/);
    expect(projects).not.toMatch(/@\/lib\/finance\/orgs"/);
    expect(projects).toMatch(/@\/lib\/finance\/org-shared"/);
  });

  it("the pure modules import nothing", () => {
    for (const p of ["lib/schools/grade-points.ts", "lib/finance/org-shared.ts", "lib/consent/unavailable.ts"]) {
      expect(read(p)).not.toMatch(/^import /m);
    }
  });

  it("server callers still get the same helpers through the old paths", async () => {
    const schools = await import("@/services/schools");
    expect(schools.gradeToPoints).toBe(fromLib);
    expect(schools.gradeToPoints("B+")).toBe(3.3);
    expect(schools.gradeToPoints("W")).toBeNull();
  });

  it("finance orgs re-exports the shared rules", async () => {
    const orgs = await import("@/lib/finance/orgs");
    expect(orgs.recordCurrencyForOrg).toBe(fromShared);
    expect(orgs.recordCurrencyForOrg("usa")).toBe("USD");
    expect(orgs.FINANCE_PROJECT_TYPE_LABELS.asset).toBe("Asset");
  });
});
