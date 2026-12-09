import { describe, expect, it } from "vitest";
import { applicationAcceptedEmailHtml } from "./application-accepted";

const base = { firstName: "Sam", programName: "Experience 2027" };

describe("applicationAcceptedEmailHtml account paragraph", () => {
  it("with a link: button and fallback link (unchanged)", () => {
    const html = applicationAcceptedEmailHtml({ ...base, inviteUrl: "https://hub.test/setup/abc" });
    expect(html).toContain("Set Up Your Account");
    expect(html).toContain("https://hub.test/setup/abc");
  });

  it("held back: says when to expect the link (unchanged)", () => {
    const html = applicationAcceptedEmailHtml({ ...base, setupInviteOn: "15 January 2027" });
    expect(html).toContain("15 January 2027");
    expect(html).toContain("we'll email you a link to set it up");
  });

  it("no link, no date, no note: the original 'closer to the start' wording (unchanged)", () => {
    expect(applicationAcceptedEmailHtml(base)).toContain("closer to the start");
  });

  it("accountNote already_sent: no promise of a new link, no button", () => {
    const html = applicationAcceptedEmailHtml({ ...base, accountNote: "already_sent" });
    expect(html).toContain("already emailed you a link");
    expect(html).toContain("Forgot password");
    expect(html).not.toContain("closer to the start");
    expect(html).not.toContain("Set Up Your Account");
  });

  it("accountNote none: no account paragraph at all", () => {
    const html = applicationAcceptedEmailHtml({ ...base, accountNote: "none" });
    expect(html).not.toContain("Your FFSA Hub account");
    expect(html).not.toContain("closer to the start");
  });

  it("a date beats the note, so the held wording can never be lost", () => {
    const html = applicationAcceptedEmailHtml({ ...base, setupInviteOn: "1 February 2027", accountNote: "none" });
    expect(html).toContain("1 February 2027");
  });
});
