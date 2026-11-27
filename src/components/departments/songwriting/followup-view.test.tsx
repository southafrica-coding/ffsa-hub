import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { errorCopy } from "@/components/song-library/client";
import { FollowUpView } from "./followup-view";
import { LeadLoadError } from "./lead-view";
import { EMPTY_SONGWRITING, type SongwritingLead } from "./types";

const STAMP = "2026-11-26T08:00:00.000Z";
const PHONE = "082 555 0100";

const lead: SongwritingLead = {
  id: "55555555-5555-4555-8555-555555555555",
  label: "Visitor from Italy",
  kind: "person",
  contact_user_id: null,
  source_training_id: null,
  nation_id: null,
  note: `Please call ${PHONE} this afternoon`,
  owner_user_id: "11111111-1111-4111-8111-111111111111",
  owner_name: "Mika (example)",
  status: "to_contact",
  last_contact_at: null,
  created_by: "11111111-1111-4111-8111-111111111111",
  created_at: STAMP,
  updated_at: STAMP,
};

describe("FollowUpView list", () => {
  it("does not show the lead note (a phone number typed in it stays off the list)", () => {
    const html = renderToStaticMarkup(
      <FollowUpView
        slug="prayer_and_worship"
        uploadHref="/departments/prayer_and_worship/songwriting/library/upload"
        initial={{
          ...EMPTY_SONGWRITING,
          leads: [lead],
          viewer: { user_id: lead.created_by!, is_admin: true, is_leader: true, edit_rule: "rls" },
        }}
      />
    );
    expect(html).toContain("Visitor from Italy");
    expect(html).toContain("Mika (example)");
    expect(html).not.toContain(PHONE);
    expect(html).not.toContain(lead.note);
  });
});

describe("LeadLoadError", () => {
  it("maps a failed load by code only and offers Retry", () => {
    const html = renderToStaticMarkup(<LeadLoadError code="network" onRetry={() => undefined} />);
    expect(html).toContain(errorCopy("network"));
    expect(html).toContain("Retry");
    expect(html).not.toContain("ECONNREFUSED");
  });

  it("does not render an unknown code or server text", () => {
    const html = renderToStaticMarkup(<LeadLoadError code="mystery_server_phrase" onRetry={() => undefined} />);
    expect(html).not.toContain("mystery_server_phrase");
    expect(html).toContain("That didn");
    expect(html).toContain("Please try again.");
    expect(html).toContain("Retry");
  });
});
