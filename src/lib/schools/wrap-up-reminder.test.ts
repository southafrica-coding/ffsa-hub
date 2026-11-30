import { describe, expect, it } from "vitest";
import {
  FOLLOW_UP_AFTER_DAYS,
  findDueSchools,
  noticeKind,
  reminderSlackBlocks,
  reminderSubject,
  reminderText,
  wrapUpUrl,
} from "./wrap-up-reminder";

const TODAY = "2026-11-30";
const ended = {
  id: "track",
  name: "Leadership Track Q4/2026",
  wrapped_up_at: null as string | null,
  courses: [{ end_date: "2026-11-20", status: "active" }],
  arrivedCount: 47,
};

describe("findDueSchools", () => {
  it("includes an ended school with arrived students and no wrap-up", () => {
    expect(findDueSchools({ today: TODAY, programs: [ended] })).toEqual([
      {
        programId: "track",
        programName: "Leadership Track Q4/2026",
        endDate: "2026-11-20",
        arrivedCount: 47,
      },
    ]);
  });

  it("is silent after wrap-up, before the end date, or with nobody arrived", () => {
    expect(
      findDueSchools({
        today: TODAY,
        programs: [
          { ...ended, wrapped_up_at: "2026-11-30T08:00:00Z" },
          { ...ended, id: "ffbx", name: "FFBX", courses: [{ end_date: "2026-12-04", status: "active" }], arrivedCount: 43 },
          { ...ended, id: "empty", arrivedCount: 0 },
        ],
      })
    ).toEqual([]);
  });
});

describe("noticeKind", () => {
  const base = {
    today: "2026-11-21",
    endDate: "2026-11-20",
    wrappedUpAt: null as string | null,
    arrivedCount: 47,
    dueSentAt: null as string | null,
    followUpSentAt: null as string | null,
  };

  it("sends the first DM the day after the school ends", () => {
    expect(noticeKind(base)).toBe("due");
  });

  it("does not notify on the end date itself, after wrap-up, or with nobody arrived", () => {
    expect(noticeKind({ ...base, today: "2026-11-20" })).toBeNull();
    expect(noticeKind({ ...base, wrappedUpAt: "2026-11-21T08:00:00Z" })).toBeNull();
    expect(noticeKind({ ...base, arrivedCount: 0 })).toBeNull();
  });

  it("does not follow up on the same day as the first DM, even if the first ping is late", () => {
    expect(noticeKind({ ...base, today: "2026-11-30", dueSentAt: "2026-11-30T07:15:00+02:00" })).toBeNull();
  });

  it(`sends one follow-up ${FOLLOW_UP_AFTER_DAYS} days after the first DM, then stops`, () => {
    expect(noticeKind({ ...base, today: "2026-11-23", dueSentAt: "2026-11-21T07:15:00+02:00" })).toBeNull();
    expect(noticeKind({ ...base, today: "2026-11-24", dueSentAt: "2026-11-21T07:15:00+02:00" })).toBe("follow_up");
    expect(
      noticeKind({
        ...base,
        today: "2026-11-30",
        dueSentAt: "2026-11-21T07:15:00+02:00",
        followUpSentAt: "2026-11-24T07:15:00+02:00",
      })
    ).toBeNull();
  });
});

describe("reminder copy", () => {
  const payload = {
    programId: "track",
    programName: "Leadership Track Q4/2026",
    endDate: "2026-11-20",
    arrivedCount: 47,
    wrapUpUrl: "https://www.ffsahub.com/schools/track?wrapup=1",
  };

  it("names the school and points at the wrap-up screen", () => {
    expect(reminderSubject("Leadership Track Q4/2026")).toBe("Wrap up Leadership Track Q4/2026");
    expect(wrapUpUrl("track", "https://www.ffsahub.com")).toBe(
      "https://www.ffsahub.com/schools/track?wrapup=1"
    );
    const text = reminderText(payload);
    expect(text).toContain("ended on 20 Nov 2026");
    expect(text).toContain("47 students who arrived still don’t");
    expect(text).toContain("https://www.ffsahub.com/schools/track?wrapup=1");
    expect(text).not.toContain("Reminder:");
  });

  it("uses a shorter follow-up when the first DM already went out", () => {
    expect(reminderSubject("Leadership Track Q4/2026", "follow_up")).toBe(
      "Reminder: wrap up Leadership Track Q4/2026"
    );
    const text = reminderText({ ...payload, kind: "follow_up" });
    expect(text).toContain("Reminder: Leadership Track Q4/2026 still hasn’t been wrapped up");
    expect(text).toContain("47 students who arrived still need an outcome recorded");
    expect(text).toContain("https://www.ffsahub.com/schools/track?wrapup=1");
  });

  it("puts a wrap-up button on the Slack blocks", () => {
    const blocks = reminderSlackBlocks(payload) as Array<{ type: string; elements?: Array<{ url?: string }> }>;
    const actions = blocks.find((b) => b.type === "actions");
    expect(actions?.elements?.[0]?.url).toBe("https://www.ffsahub.com/schools/track?wrapup=1");
  });
});
