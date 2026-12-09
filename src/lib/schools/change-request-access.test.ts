import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ canManage: false }));

vi.mock("@/lib/auth/check-schools-access", () => ({
  userCanManageProgram: async () => h.canManage,
}));

const { userCanRequestApplicationChanges } = await import("./change-request-access");

const APP = { user_id: "applicant", program_id: "p1", assigned_staff_id: "staff" };
const client = {} as never;

beforeEach(() => {
  h.canManage = false;
});

describe("userCanRequestApplicationChanges", () => {
  it("refuses the applicant themselves even if they also lead the program", async () => {
    h.canManage = true;
    expect(await userCanRequestApplicationChanges(client, "applicant", APP)).toBe(false);
  });

  it("allows a program manager who is not the applicant", async () => {
    h.canManage = true;
    expect(await userCanRequestApplicationChanges(client, "leader", APP)).toBe(true);
  });

  it("allows the assigned staff member", async () => {
    expect(await userCanRequestApplicationChanges(client, "staff", APP)).toBe(true);
  });

  it("refuses a view-only reader who is neither a manager nor assigned", async () => {
    expect(await userCanRequestApplicationChanges(client, "viewer", APP)).toBe(false);
  });
});
