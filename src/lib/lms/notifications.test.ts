import { describe, expect, it, vi } from "vitest";
import {
  buildGradeReleasedMessage,
  escapeHtml,
  escapeSlackMrkdwn,
  findDueSoonReminders,
  notifyAssignmentPublished,
  notifyGradeReleased,
} from "./notifications";

describe("lms/notifications", () => {
  it("escapes Slack mrkdwn (&, <, >) and HTML safely", () => {
    expect(escapeSlackMrkdwn("Acts 1 & 2 <script> > all")).toBe(
      "Acts 1 &amp; 2 &lt;script&gt; &gt; all"
    );
    expect(escapeHtml('<a href="x">O\'Brien & Co</a>')).toBe(
      "&lt;a href=&quot;x&quot;&gt;O&#39;Brien &amp; Co&lt;/a&gt;"
    );

    const msg = buildGradeReleasedMessage(
      {
        studentUserId: "u1",
        enrollmentId: "e1",
        assignmentId: "a1",
        assignmentTitle: "Q&A <1> > 0",
        courseId: "c1",
        courseTitle: "Faith & Works",
        points: 45,
        maxPoints: 50,
        feedback: "Great <work> & depth!",
      },
      "https://ffsa-hub.vercel.app"
    );
    expect(msg.slackText).toContain("Q&amp;A &lt;1&gt; &gt; 0");
    expect(msg.slackText).toContain("Faith &amp; Works");
    expect(msg.slackText).toContain("Great &lt;work&gt; &amp; depth!");
  });

  it("selects due-soon reminders idempotently within window and skips submitted/duplicates", () => {
    const now = new Date("2026-12-23T12:00:00.000Z");
    const candidates = [
      {
        assignmentId: "a1",
        assignmentTitle: "Due in 6h",
        courseId: "c1",
        courseTitle: "DTS",
        programId: "p1",
        programName: "DTS",
        enrollmentId: "e1",
        studentUserId: "u1",
        dueAt: "2026-12-23T18:00:00.000Z",
        hasSubmitted: false,
      },
      {
        assignmentId: "a2",
        assignmentTitle: "Already submitted",
        courseId: "c1",
        courseTitle: "DTS",
        programId: "p1",
        programName: "DTS",
        enrollmentId: "e1",
        studentUserId: "u1",
        dueAt: "2026-12-23T18:00:00.000Z",
        hasSubmitted: true,
      },
      {
        assignmentId: "a3",
        assignmentTitle: "Too far out (48h)",
        courseId: "c1",
        courseTitle: "DTS",
        programId: "p1",
        programName: "DTS",
        enrollmentId: "e1",
        studentUserId: "u1",
        dueAt: "2026-12-25T12:00:00.000Z",
        hasSubmitted: false,
      },
      {
        assignmentId: "a4",
        assignmentTitle: "Already reminded",
        courseId: "c1",
        courseTitle: "DTS",
        programId: "p1",
        programName: "DTS",
        enrollmentId: "e1",
        studentUserId: "u1",
        dueAt: "2026-12-23T20:00:00.000Z",
        hasSubmitted: false,
      },
    ];

    const { reminders, skippedDuplicate } = findDueSoonReminders(candidates, {
      now,
      windowHours: 24,
      alreadySentKeys: new Set(["lms_due_soon:a4:e1:24h"]),
    });

    expect(reminders).toHaveLength(1);
    expect(reminders[0].assignmentId).toBe("a1");
    expect(reminders[0].hoursUntilDue).toBe(6);
    expect(reminders[0].dedupeKey).toBe("lms_due_soon:a1:e1:24h");
    expect(skippedDuplicate).toBe(1);
  });

  it("respects muted_modules ('training') and never sends live Slack/email when unconfigured", async () => {
    const inserted: unknown[] = [];
    const fakeAdmin = {
      from(table: string) {
        if (table === "enrollments") {
          return {
            select: () => ({
              eq: () => ({
                is: async () => ({
                  data: [
                    { id: "e1", user_id: "u1", status: "enrolled", removed_at: null },
                    { id: "e2", user_id: "u2", status: "enrolled", removed_at: null },
                  ],
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "users") {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  { id: "u1", email: "u1@example.com", slack_user_id: "U1", is_active: true },
                  { id: "u2", email: "u2@example.com", slack_user_id: "U2", is_active: true },
                ],
                error: null,
              }),
            }),
          };
        }
        if (table === "notification_preferences") {
          return {
            select: () => ({
              in: async () => ({
                data: [{ user_id: "u2", muted_modules: ["training"] }],
                error: null,
              }),
            }),
          };
        }
        if (table === "notifications") {
          return {
            insert: async (row: unknown) => {
              inserted.push(row);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    };

    const slackPost = vi.fn();
    const sendEmail = vi.fn();

    const res = await notifyAssignmentPublished(
      {
        assignmentId: "a1",
        assignmentTitle: "Week 1",
        courseId: "c1",
        courseTitle: "DTS",
        programId: "p1",
        dueAt: null,
      },
      {
        admin: fakeAdmin,
        slackToken: undefined,
        isEmailReady: () => false,
        slackClient: { openConversation: vi.fn(), postMessage: slackPost } as never,
        sendEmail: sendEmail as never,
      }
    );

    expect(res.recipients).toBe(2);
    expect(res.skippedMuted).toBe(1);
    expect(res.inApp).toBe(1);
    expect(res.slack).toBe(0);
    expect(res.email).toBe(0);
    expect(inserted).toHaveLength(1);
    expect(slackPost).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("never throws if admin client errors on notifyGradeReleased", async () => {
    const brokenAdmin = {
      from() {
        throw new Error("DB down");
      },
    };
    const res = await notifyGradeReleased(
      {
        studentUserId: "u1",
        enrollmentId: "e1",
        assignmentId: "a1",
        assignmentTitle: "Essay",
        courseId: "c1",
        courseTitle: "SBS",
        points: 90,
        maxPoints: 100,
      },
      { admin: brokenAdmin }
    );
    expect(res.inApp).toBe(0);
    expect(res.slack).toBe(0);
    expect(res.email).toBe(0);
  });
});
