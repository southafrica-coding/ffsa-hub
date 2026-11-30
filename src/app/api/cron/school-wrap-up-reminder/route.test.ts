import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/slack/client", () => ({
  postMessage: vi.fn(),
  openConversation: vi.fn(),
}));

import { GET } from "./route";
import { collectDueWrapUps, deliverNotices, memoryNoticeStore } from "@/lib/schools/wrap-up-reminder-delivery";

type SlackResult = { ok: boolean; ts?: string; error?: string };

const school = {
  programId: "track",
  programName: "Leadership Track Q4/2026",
  endDate: "2026-11-20",
  arrivedCount: 47,
};

const leaders = [
  { id: "u-leader", email: "leader@ffsa.test", slack_user_id: "U1" },
  { id: "u-staff", email: "staff@ffsa.test", slack_user_id: "U2" },
];

describe("GET /api/cron/school-wrap-up-reminder", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.stubEnv("VERCEL_ENV", "production");
  });

  it("returns 401 without a matching cron secret", async () => {
    vi.stubEnv("SCHOOL_WRAP_UP_REMINDERS", "1");
    const res = await GET(new Request("http://localhost/api/cron/school-wrap-up-reminder"));
    expect(res.status).toBe(401);
  });

  it("is skipped when the feature flag is off, even with a valid secret", async () => {
    vi.stubEnv("SCHOOL_WRAP_UP_REMINDERS", "");
    const res = await GET(
      new Request("http://localhost/api/cron/school-wrap-up-reminder", {
        headers: { authorization: "Bearer s3cret" },
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, skipped: true, reason: "disabled" });
  });

  it("refuses to send from a preview deployment, even when the flag is on", async () => {
    vi.stubEnv("SCHOOL_WRAP_UP_REMINDERS", "1");
    vi.stubEnv("VERCEL_ENV", "preview");
    const res = await GET(
      new Request("http://localhost/api/cron/school-wrap-up-reminder", {
        headers: { authorization: "Bearer s3cret" },
      })
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "preview_writes_disabled" });
  });
});

describe("deliverNotices", () => {
  it("DMs each leader once, skips a second run the same day, then sends a follow-up later", async () => {
    const slack = vi.fn(async (..._args: unknown[]): Promise<SlackResult> => ({ ok: true, ts: "123.456" }));
    const store = memoryNoticeStore();
    const recipients = async () => [leaders[0], { ...leaders[0] }, leaders[1]];

    const first = await deliverNotices({
      schools: [school],
      today: "2026-11-21",
      recipientsFor: recipients,
      store,
      sender: { slack },
    });
    expect(first).toEqual({ schools: 1, slacks: 2, emails: 0, skipped: 1, failed: 0 });
    expect(slack).toHaveBeenCalledTimes(2);
    expect(slack.mock.calls[0][0]).toBe("U1");
    expect(slack.mock.calls[0][1]).toContain("ended on 20 Nov 2026");
    expect(slack.mock.calls[0][1]).toContain("https://www.ffsahub.com/schools/track?wrapup=1");
    expect(slack.mock.calls[1][0]).toBe("U2");

    const sameDay = await deliverNotices({
      schools: [school],
      today: "2026-11-21",
      recipientsFor: recipients,
      store,
      sender: { slack },
    });
    expect(sameDay.slacks).toBe(0);
    expect(sameDay.failed).toBe(0);
    expect(slack).toHaveBeenCalledTimes(2);

    const tooSoon = await deliverNotices({
      schools: [school],
      today: "2026-11-23",
      recipientsFor: recipients,
      store,
      sender: { slack },
    });
    expect(tooSoon.slacks).toBe(0);

    const follow = await deliverNotices({
      schools: [school],
      today: "2026-11-24",
      recipientsFor: recipients,
      store,
      sender: { slack },
    });
    expect(follow.slacks).toBe(2);
    expect(slack).toHaveBeenCalledTimes(4);
    expect(slack.mock.calls[2][1]).toContain("still hasn’t been wrapped up");

    const after = await deliverNotices({
      schools: [school],
      today: "2026-11-30",
      recipientsFor: recipients,
      store,
      sender: { slack },
    });
    expect(after.slacks).toBe(0);
    expect(slack).toHaveBeenCalledTimes(4);
  });

  it("unclaims a failed DM so the next run can retry, and does not ping unlinked leaders", async () => {
    const slack = vi.fn(async (..._args: unknown[]): Promise<SlackResult> => ({ ok: false, error: "slack_down" }));
    const store = memoryNoticeStore();
    const first = await deliverNotices({
      schools: [school],
      today: "2026-11-21",
      recipientsFor: async () => [
        leaders[0],
        { id: "u-unlinked", email: "none@ffsa.test", slack_user_id: null },
      ],
      store,
      sender: { slack },
    });
    expect(first).toMatchObject({ slacks: 0, failed: 1, skipped: 1 });

    slack.mockResolvedValue({ ok: true, ts: "9.9" });
    const retry = await deliverNotices({
      schools: [school],
      today: "2026-11-21",
      recipientsFor: async () => [
        leaders[0],
        { id: "u-unlinked", email: "none@ffsa.test", slack_user_id: null },
      ],
      store,
      sender: { slack },
    });
    expect(retry.slacks).toBe(1);
    expect(retry.failed).toBe(0);
  });

  it("does not email on the live Slack-only path, and a failed optional email does not abort later DMs", async () => {
    const slack = vi.fn(async (..._args: unknown[]): Promise<SlackResult> => ({ ok: true, ts: "1" }));
    const email = vi.fn()
      .mockRejectedValueOnce(new Error("resend down"))
      .mockResolvedValueOnce({ error: { message: "bounce" } });

    const silent = await deliverNotices({
      schools: [school],
      today: "2026-11-21",
      recipientsFor: async () => [leaders[0]],
      store: memoryNoticeStore(),
      sender: { slack, email },
    });
    expect(silent.slacks).toBe(1);
    expect(silent.emails).toBe(0);
    expect(email).not.toHaveBeenCalled();

    const continued = await deliverNotices({
      schools: [school],
      today: "2026-11-21",
      recipientsFor: async () => leaders,
      store: memoryNoticeStore(),
      sender: { slack, email },
      sendEmail: true,
    });
    expect(continued).toMatchObject({ slacks: 2, emails: 0, failed: 0 });
    expect(email).toHaveBeenCalledTimes(2);
    expect(slack).toHaveBeenCalledTimes(3);
  });

  it("stays silent when no school is due", async () => {
    const slack = vi.fn(async (..._args: unknown[]): Promise<SlackResult> => ({ ok: true }));
    const silent = await deliverNotices({
      schools: [],
      today: "2026-11-21",
      recipientsFor: async () => [leaders[0]],
      store: memoryNoticeStore(),
      sender: { slack },
    });
    expect(silent).toEqual({ schools: 0, slacks: 0, emails: 0, skipped: 0, failed: 0 });
    expect(slack).not.toHaveBeenCalled();
  });
});

describe("collectDueWrapUps", () => {
  function admin(rows: {
    programs?: unknown[];
    courses?: unknown[];
    enrollments?: unknown[];
  }) {
    return {
      from(table: string) {
        const q: Record<string, unknown> = {
          select() { return q; },
          eq() { return q; },
          in() { return q; },
          is() { return q; },
          then(resolve: (v: unknown) => unknown) {
            const data =
              table === "programs" ? rows.programs ?? []
              : table === "billing_courses" ? rows.courses ?? []
              : table === "enrollments" ? rows.enrollments ?? []
              : [];
            return Promise.resolve({ data, error: null }).then(resolve);
          },
        };
        return q;
      },
    };
  }

  it("returns only ended, unwrapped schools with arrived students", async () => {
    const due = await collectDueWrapUps(
      admin({
        programs: [
          { id: "track", name: "Leadership Track Q4/2026", wrapped_up_at: null },
          { id: "done", name: "Done", wrapped_up_at: "2026-11-29T00:00:00Z" },
          { id: "ffbx", name: "FFBX", wrapped_up_at: null },
        ],
        courses: [
          { program_id: "track", end_date: "2026-11-20", status: "active" },
          { program_id: "done", end_date: "2026-11-20", status: "active" },
          { program_id: "ffbx", end_date: "2026-12-04", status: "active" },
        ],
        enrollments: [
          { program_id: "track", status: "arrived", removed_at: null },
          { program_id: "track", status: "arrived", removed_at: null },
          { program_id: "done", status: "arrived", removed_at: null },
        ],
      }),
      "2026-11-30"
    );
    expect(due).toEqual([
      {
        programId: "track",
        programName: "Leadership Track Q4/2026",
        endDate: "2026-11-20",
        arrivedCount: 2,
      },
    ]);
  });
});
