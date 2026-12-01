import { describe, expect, it } from "vitest";
import { renderEmailShell } from "../shell";
import { changesRequestedEmailGuarantees } from "@/lib/schools/change-requests";
import { applicationChangesRequestedEmailHtml } from "./application-changes-requested";
import { applicationResubmittedEmailHtml } from "./application-resubmitted";

describe("application changes-requested email", () => {
  const html = applicationChangesRequestedEmailHtml({
    firstName: "Thandi",
    programName: "Leadership Track Q1 2027",
    requesterName: "Danielle",
    note: "Please upload a clearer passport photo.",
    sectionLabels: ["Faith & church", "Passport & travel"],
    updateUrl: "https://www.ffsahub.com/apply/update/tok_abc",
    expiresAt: "2026-12-14T09:20:00.000Z",
    siteUrl: "https://www.ffsahub.com",
  });

  it("includes the note, flagged sections, the Update my application button, and the expiry", () => {
    expect(html).toContain("Please upload a clearer passport photo.");
    expect(html).toContain("Faith &amp; church");
    expect(html).toContain("Passport &amp; travel");
    expect(html).toContain("Update my application");
    expect(html).toContain("https://www.ffsahub.com/apply/update/tok_abc");
    expect(html).toMatch(/expires on 14 Dec 2026/);
    expect(html).toMatch(/don'?t need a Hub account/i);
  });

  it("keeps the CTA and expiry when a leader rewrites the body", () => {
    const guaranteed = changesRequestedEmailGuarantees({
      updateUrl: "https://www.ffsahub.com/apply/update/tok_abc",
      expiresAt: "2026-12-14T09:20:00.000Z",
    });
    const custom = renderEmailShell({
      eyebrow: "Update needed",
      heading: "Custom heading",
      bodyHtml: "<p>A leader rewrote this entirely and left out the link.</p>",
      notice: guaranteed.notice,
      cta: guaranteed.cta,
      siteUrl: "https://www.ffsahub.com",
    });
    expect(custom).toContain("A leader rewrote this entirely");
    expect(custom).toContain("Update my application");
    expect(custom).toContain("https://www.ffsahub.com/apply/update/tok_abc");
    expect(custom).toMatch(/expires on 14 Dec 2026/);
  });
});

describe("application resubmitted staff email", () => {
  it("names the applicant and links to the school", () => {
    const html = applicationResubmittedEmailHtml({
      staffFirstName: "Danielle",
      applicantName: "Thandi Mokoena",
      programName: "Leadership Track Q1 2027",
      reviewUrl: "https://www.ffsahub.com/schools/prog-1",
      siteUrl: "https://www.ffsahub.com",
    });
    expect(html).toContain("Thandi Mokoena");
    expect(html).toContain("Open the application");
    expect(html).toContain("https://www.ffsahub.com/schools/prog-1");
  });
});
