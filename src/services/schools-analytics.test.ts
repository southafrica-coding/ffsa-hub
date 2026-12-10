import { describe, expect, it, vi } from "vitest";
import { withEnrollmentUserEmails } from "./schools-analytics";

const fakeAdmin = (users: Array<{ id: string; email: string | null }>) => {
  const inSpy = vi.fn(async (_col: string, ids: string[]) => ({
    data: users.filter((u) => ids.includes(u.id)),
    error: null,
  }));
  return {
    admin: { from: () => ({ select: () => ({ in: inSpy }) }) },
    inSpy,
  };
};

describe("withEnrollmentUserEmails", () => {
  it("adds the account email of each enrolled user", async () => {
    const { admin } = fakeAdmin([{ id: "u1", email: "a@x.com" }]);
    const { data, error } = await withEnrollmentUserEmails(
      admin,
      [
        { user_id: "u1", status: "arrived" },
        { user_id: null, status: "arrived" },
      ],
      [{ user_id: null, applicant_email: "a@x.com" }]
    );
    expect(error).toBeNull();
    expect(data.map((r) => r.user_email)).toEqual(["a@x.com", null]);
  });

  it("skips the lookup when no application needs matching by email", async () => {
    const { admin, inSpy } = fakeAdmin([{ id: "u1", email: "a@x.com" }]);
    const { data } = await withEnrollmentUserEmails(
      admin,
      [{ user_id: "u1" }],
      [{ user_id: "u1", applicant_email: "a@x.com" }]
    );
    expect(inSpy).not.toHaveBeenCalled();
    expect(data).toEqual([{ user_id: "u1" }]);
  });

  it("returns the rows untouched with the error when the lookup fails", async () => {
    const admin = {
      from: () => ({ select: () => ({ in: async () => ({ data: null, error: { message: "boom" } }) }) }),
    };
    const rows = [{ user_id: "u1" }];
    const out = await withEnrollmentUserEmails(admin, rows, [{ user_id: null, applicant_email: "a@x.com" }]);
    expect(out.error?.message).toBe("boom");
    expect(out.data).toBe(rows);
  });
});
