import { describe, expect, it } from "vitest";
import {
  STAGE_KEYS,
  acceptanceRate,
  addStageCounts,
  applicationStage,
  countStages,
  countStagesByProgram,
  emptyStageCounts,
  enrollmentRate,
  enrollmentStage,
  everAccepted,
  resolveStagePeople,
  type StageApplicationRow,
  type StageEnrollmentRow,
} from "./stage-counts";

const P = "p1";
const app = (status: string, user: string | null, email?: string | null): StageApplicationRow => ({
  program_id: P,
  status,
  user_id: user,
  applicant_email: email ?? null,
});
const enr = (status: string, user: string | null): StageEnrollmentRow => ({
  program_id: P,
  status,
  user_id: user,
});

function sumOfBuckets(c: ReturnType<typeof emptyStageCounts>) {
  return STAGE_KEYS.reduce((n, k) => n + c[k], 0);
}

describe("applicationStage", () => {
  it("treats every undecided status as applied", () => {
    for (const s of [
      "submitted",
      "waiting_for_references",
      "references_received",
      "interview_scheduled",
      "changes_requested",
      "resubmitted",
    ]) {
      expect(applicationStage(s)).toBe("applied");
    }
  });
  it("maps decisions", () => {
    expect(applicationStage("accepted")).toBe("accepted");
    expect(applicationStage("waitlisted")).toBe("waitlisted");
    expect(applicationStage("rejected")).toBe("declined");
    expect(applicationStage("cancelled")).toBe("withdrawn");
    expect(applicationStage("mystery")).toBe("other");
  });
});

describe("enrollmentStage", () => {
  it("waiting for arrival is accepted, arrived and finished are enrolled", () => {
    expect(enrollmentStage("waiting_for_arrival")).toBe("accepted");
    expect(enrollmentStage("arrived")).toBe("enrolled");
    expect(enrollmentStage("graduated")).toBe("enrolled");
    expect(enrollmentStage("did_not_graduate")).toBe("enrolled");
    expect(enrollmentStage("dismissed")).toBe("left");
    expect(enrollmentStage("decided_to_leave")).toBe("left");
    expect(enrollmentStage("mystery")).toBe("other");
  });
});

describe("countStages", () => {
  it("does not count an accepted person in applied", () => {
    const c = countStages([app("submitted", "a"), app("accepted", "b")], []);
    expect(c.applied).toBe(1);
    expect(c.accepted).toBe(1);
    expect(c.total).toBe(2);
  });

  it("counts a person once when they have an application and an enrolment", () => {
    const c = countStages(
      [app("accepted", "a"), app("accepted", "b")],
      [enr("waiting_for_arrival", "a"), enr("arrived", "b")]
    );
    expect(c.accepted).toBe(1); // a: accepted, not arrived
    expect(c.enrolled).toBe(1); // b: arrived, no longer accepted
    expect(c.total).toBe(2);
    expect(sumOfBuckets(c)).toBe(c.total);
  });

  it("enrolled can no longer exceed accepted-or-enrolled people (50 applied / 37 accepted / 47 enrolled shape)", () => {
    // 47 people arrived; 37 of them still have an accepted application,
    // 10 had it cancelled afterwards, and 3 were added with no application.
    const apps: StageApplicationRow[] = [];
    const enrs: StageEnrollmentRow[] = [];
    for (let i = 0; i < 37; i++) {
      apps.push(app("accepted", `acc${i}`));
      enrs.push(enr("arrived", `acc${i}`));
    }
    for (let i = 0; i < 7; i++) {
      apps.push(app("cancelled", `can${i}`));
      enrs.push(enr("arrived", `can${i}`));
    }
    for (let i = 0; i < 3; i++) enrs.push(enr("arrived", `direct${i}`));
    for (let i = 0; i < 3; i++) apps.push(app("submitted", `new${i}`));
    const c = countStages(apps, enrs);
    expect(c.enrolled).toBe(47);
    expect(c.accepted).toBe(0);
    expect(c.applied).toBe(3);
    expect(c.withdrawn).toBe(0);
    expect(c.total).toBe(50);
    expect(sumOfBuckets(c)).toBe(50);
  });

  it("an enrolment with no application is one person", () => {
    const c = countStages([], [enr("arrived", "x"), enr("arrived", "y")]);
    expect(c.enrolled).toBe(2);
    expect(c.total).toBe(2);
  });

  it("orphan enrolments (no user) each count once", () => {
    const c = countStages([], [enr("arrived", null), enr("waiting_for_arrival", null)]);
    expect(c.enrolled).toBe(1);
    expect(c.accepted).toBe(1);
    expect(c.total).toBe(2);
  });

  it("counts declined, withdrawn, waitlisted and left separately", () => {
    const c = countStages(
      [app("rejected", "r"), app("cancelled", "c"), app("waitlisted", "w"), app("accepted", "l")],
      [enr("dismissed", "l")]
    );
    expect(c).toMatchObject({ declined: 1, withdrawn: 1, waitlisted: 1, left: 1, accepted: 0, total: 4 });
  });

  it("keeps the furthest-along application when a person has several", () => {
    const c = countStages([app("cancelled", "a"), app("accepted", "a"), app("rejected", "a")], []);
    expect(c.accepted).toBe(1);
    expect(c.total).toBe(1);
  });

  it("matches an email-only application to the same person's account in that school", () => {
    const c = countStages(
      [app("accepted", "u1", "Sam@Example.com"), app("submitted", null, " sam@example.com ")],
      []
    );
    expect(c.total).toBe(1);
    expect(c.accepted).toBe(1);
  });

  it("counts different anonymous applicants separately", () => {
    const c = countStages([app("submitted", null, "a@x.com"), app("submitted", null, "b@x.com"), app("submitted", null, null), app("submitted", null, null)], []);
    expect(c.applied).toBe(4);
    expect(c.total).toBe(4);
  });

  it("puts unknown statuses in other so the total still equals the sum", () => {
    const c = countStages([app("weird", "a")], [enr("odd", "b")]);
    expect(c.other).toBe(2);
    expect(c.total).toBe(2);
    expect(sumOfBuckets(c)).toBe(2);
  });

  it("is all zeros with no rows", () => {
    expect(countStages([], [])).toEqual(emptyStageCounts());
  });
});

describe("countStagesByProgram", () => {
  it("keeps programs apart and gives every listed program an entry", () => {
    const m = countStagesByProgram(
      [
        { program_id: "a", status: "submitted", user_id: "u" },
        { program_id: "b", status: "accepted", user_id: "u" },
        { program_id: "zzz", status: "accepted", user_id: "ignored" },
      ],
      [{ program_id: "b", status: "arrived", user_id: "u" }],
      ["a", "b", "c"]
    );
    expect(m.get("a")).toMatchObject({ applied: 1, total: 1 });
    expect(m.get("b")).toMatchObject({ enrolled: 1, accepted: 0, total: 1 });
    expect(m.get("c")).toEqual(emptyStageCounts());
    expect(m.has("zzz")).toBe(false);
  });

  it("the same person in two schools counts once in each", () => {
    const m = countStagesByProgram(
      [
        { program_id: "a", status: "accepted", user_id: "u" },
        { program_id: "b", status: "accepted", user_id: "u" },
      ],
      [],
      ["a", "b"]
    );
    expect(addStageCounts(m.values())).toMatchObject({ accepted: 2, total: 2 });
  });
});

describe("addStageCounts and rates", () => {
  it("total of the sum equals the sum of the buckets", () => {
    const a = countStages([app("submitted", "1"), app("rejected", "2")], []);
    const b = countStages([app("accepted", "3")], [enr("arrived", "3"), enr("dismissed", "4")]);
    const s = addStageCounts([a, b]);
    expect(s.total).toBe(a.total + b.total);
    expect(sumOfBuckets(s)).toBe(s.total);
  });

  it("acceptance rate is accepted-ever over decided", () => {
    const c = { ...emptyStageCounts(), accepted: 2, enrolled: 5, left: 1, declined: 2, applied: 10, total: 20 };
    expect(everAccepted(c)).toBe(8);
    expect(acceptanceRate(c)).toBe(80);
    expect(enrollmentRate(c)).toBe(63);
  });

  it("rates are null with nothing to divide by", () => {
    const c = { ...emptyStageCounts(), applied: 4, total: 4 };
    expect(acceptanceRate(c)).toBeNull();
    expect(enrollmentRate(c)).toBeNull();
  });
});

describe("one person across an application with no user id and an enrolment (Review round 1)", () => {
  const withEmail = (status: string, user: string | null, user_email: string | null, person_email: string | null = null): StageEnrollmentRow => ({
    program_id: P,
    status,
    user_id: user,
    user_email,
    person_email,
  });

  it("null-user application + enrolment of the same account email is one person, enrolled", () => {
    const c = countStages(
      [app("accepted", null, "sam@x.com")],
      [withEmail("arrived", "u1", "sam@x.com")]
    );
    expect(c).toMatchObject({ accepted: 0, enrolled: 1, total: 1 });
  });

  it("matches the email whatever its case or spacing", () => {
    const c = countStages(
      [app("accepted", null, "  Sam@X.com ")],
      [withEmail("waiting_for_arrival", "u1", "sAM@x.COM")]
    );
    expect(c).toMatchObject({ accepted: 1, enrolled: 0, total: 1 });
  });

  it("an orphaned enrolment (account deleted) is matched by person_email to the application", () => {
    const c = countStages(
      [app("accepted", null, "gone@x.com")],
      [withEmail("arrived", null, null, "GONE@x.com")]
    );
    expect(c).toMatchObject({ accepted: 0, enrolled: 1, total: 1 });
  });

  it("an orphaned enrolment with no email at all is still one person, and does not swallow strangers", () => {
    const c = countStages([app("accepted", null, "a@x.com")], [withEmail("arrived", null, null, null)]);
    expect(c).toMatchObject({ accepted: 1, enrolled: 1, total: 2 });
  });

  it("different people with different emails stay different people", () => {
    const c = countStages(
      [app("accepted", null, "a@x.com"), app("submitted", null, "b@x.com")],
      [withEmail("arrived", "u1", "someone-else@x.com")]
    );
    expect(c).toMatchObject({ applied: 1, accepted: 1, enrolled: 1, total: 3 });
  });

  it("the same email in another school does not link people across schools", () => {
    const apps: StageApplicationRow[] = [{ ...app("accepted", null, "sam@x.com"), program_id: "p2" }];
    const result = countStagesByProgram(apps, [withEmail("arrived", "u1", "sam@x.com")], [P, "p2"]);
    expect(result.get(P)).toMatchObject({ enrolled: 1, total: 1 });
    expect(result.get("p2")).toMatchObject({ accepted: 1, total: 1 });
  });

  it("stays the sum of the buckets", () => {
    const c = countStages(
      [app("accepted", null, "a@x.com"), app("rejected", null, "r@x.com"), app("cancelled", "u9", null)],
      [withEmail("arrived", "u1", "a@x.com"), withEmail("dismissed", null, null, "d@x.com")]
    );
    expect(sumOfBuckets(c)).toBe(c.total);
  });

  it("an accepted application whose enrolment was dismissed is left, not accepted", () => {
    const people = resolveStagePeople(
      [app("accepted", null, "d@x.com")],
      [withEmail("dismissed", "u1", "d@x.com")],
      [P]
    ).get(P)!;
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ stage: "left", userId: "u1" });
    expect(people[0].applications).toHaveLength(1);
    expect(people[0].enrollment?.status).toBe("dismissed");
  });
});
