import { describe, expect, it, vi } from "vitest";
import { mapApplicationRowToFunnelDto, mapRawStatusToStage, mapStageToRawStatuses, notifyEvaluationStageChange, validateFunnelTransition } from "./_lib";

describe("evaluations 4-stage funnel mapping", () => {
  it("maps the existing application statuses", () => {
    expect(mapRawStatusToStage("applied")).toBe("applied");
    expect(mapRawStatusToStage("pending")).toBe("applied");
    expect(mapRawStatusToStage("assigned")).toBe("scheduled");
    expect(mapRawStatusToStage("evaluated")).toBe("evaluated");
    expect(mapRawStatusToStage("approved")).toBe("signed_off");
    expect(mapRawStatusToStage("denied")).toBe("coaching");
    expect(mapRawStatusToStage("withdrawn")).toBeNull();
    expect(mapStageToRawStatuses("applied")).toEqual(["applied", "pending"]);
  });

  it("hides withdrawn applications from the funnel DTO", () => {
    expect(mapApplicationRowToFunnelDto({ id: "a", applicant_id: "u", status: "withdrawn" })).toBeNull();
  });

  it("hides evaluator notes from applicants", () => {
    const dto = mapApplicationRowToFunnelDto(
      { id: "a", applicant_id: "u", status: "evaluated", decision_note: "secret", evaluations: [{ id: "e", notes: "private", created_at: "1" }] },
      { includePrivateNotes: false }
    );
    expect(dto?.latestEvaluation?.notes).toBeNull();
    expect(dto?.decisionNote).toBeNull();
  });
});

describe("evaluations funnel transitions", () => {
  it("allows the planned path and coaching retries", () => {
    expect(validateFunnelTransition("applied", "scheduled")).toEqual({ ok: true });
    expect(validateFunnelTransition("scheduled", "evaluated")).toEqual({ ok: true });
    expect(validateFunnelTransition("evaluated", "signed_off")).toEqual({ ok: true });
    expect(validateFunnelTransition("evaluated", "coaching")).toEqual({ ok: true });
    expect(validateFunnelTransition("coaching", "scheduled")).toEqual({ ok: true });
    expect(validateFunnelTransition("coaching", "evaluated")).toEqual({ ok: true });
  });

  it("rejects jumps, repeats, and leaving signed_off", () => {
    const jump = validateFunnelTransition("applied", "signed_off");
    expect(!jump.ok && jump.status).toBe(400);
    const same = validateFunnelTransition("scheduled", "scheduled");
    expect(!same.ok && same.status).toBe(409);
    const reopen = validateFunnelTransition("signed_off", "coaching");
    expect(!reopen.ok && reopen.status).toBe(409);
    expect(validateFunnelTransition("coaching", "signed_off").ok).toBe(false);
  });
});

describe("evaluations Slack DM alerts", () => {
  function deps() {
    return {
      lookupUserByEmail: vi.fn(async (email: string) => ({ ok: true, user: { id: email } })),
      openConversation: vi.fn(async (uid: string) => ({ ok: true, channel: { id: `D_${uid}` } })),
      postMessage: vi.fn(async () => ({ ok: true })),
    };
  }

  it("skips when Slack is not configured", async () => {
    const res = await notifyEvaluationStageChange({ nextStage: "signed_off", applicantName: "Joy", applicantEmail: "joy@example.org", env: {} });
    expect(res).toEqual({ ok: false, skipped: "not_configured", sent: 0, targets: [] });
  });

  it("DMs evaluator and applicant on scheduled, escaping text and keeping notes off the applicant DM", async () => {
    const d = deps();
    const res = await notifyEvaluationStageChange({
      nextStage: "scheduled", applicantName: "Sam & <Keys>", applicantEmail: "sam@example.org",
      evaluatorName: "Jaden", evaluatorEmail: "eval@example.org", evaluatorNote: "Check timing & <dynamics>",
      slackDeps: d, env: { SLACK_BOT_TOKEN: "x" },
    });
    expect(res.sent).toBe(2);
    const calls = d.postMessage.mock.calls as unknown as Array<[{ channel: string; blocks: unknown[] }]>;
    const evalMsg = JSON.stringify(calls.find((c) => c[0].channel.includes("eval"))![0].blocks);
    const appMsg = JSON.stringify(calls.find((c) => c[0].channel.includes("sam"))![0].blocks);
    expect(evalMsg).toContain("Sam &amp; &lt;Keys&gt;");
    expect(evalMsg).toContain("Check timing &amp; &lt;dynamics&gt;");
    expect(appMsg).not.toContain("dynamics");
  });

  it("never throws when Slack errors", async () => {
    const d = deps();
    d.lookupUserByEmail.mockRejectedValue(new Error("boom"));
    const res = await notifyEvaluationStageChange({ nextStage: "coaching", applicantName: "Luke", applicantEmail: "luke@example.org", slackDeps: d, env: { SLACK_BOT_TOKEN: "x" } });
    expect(res.sent).toBe(0);
    expect(res.targets[0].ok).toBe(false);
  });
});
