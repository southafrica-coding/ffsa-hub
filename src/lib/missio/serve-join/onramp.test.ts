import { describe, expect, it } from "vitest";
import { HANDOFF_HUMAN, JOIN_URL_PLACEHOLDER, ONRAMP_ASK_NAME_NEW, ONRAMP_ASK_NAME_SERVE, ONRAMP_NAME_RETRY } from "@/lib/missio/whatsapp/bot/copy";
import { decide } from "@/lib/missio/whatsapp/bot/flow";

const teams = [{ id: "welcoming", name: "Welcoming" }];

function text(body: string) {
  return { kind: "text" as const, text: body, replyId: null };
}

function tap(id: string) {
  return { kind: "text" as const, text: null, replyId: id };
}

describe("serve-join WhatsApp on-ramp", () => {
  it("keeps the existing menu when the flag is off (default)", () => {
    const serve = decide({ session: null, inbound: tap("serve"), teams, name: null });
    expect(serve.session && "flow" in serve.session && serve.session.flow).toBe("serve");
    expect(serve.issueJoinLink).toBeUndefined();

    const fresh = decide({ session: null, inbound: tap("new"), teams, name: null });
    expect(fresh.session && "close" in fresh.session && fresh.session.close).toBe("handed_off");
    expect(fresh.issueJoinLink).toBeUndefined();
  });

  it("asks for a name then issues a form link when the flag is on", () => {
    const start = decide({ session: null, inbound: tap("serve"), teams, name: null, onrampEnabled: true });
    expect(start.replies[0]).toMatchObject({ kind: "text", body: ONRAMP_ASK_NAME_SERVE });
    expect(start.session && "flow" in start.session && start.session.flow).toBe("onramp");

    const named = decide({
      session: start.session && "flow" in start.session ? start.session : null,
      inbound: text("Thandi Ndlovu"),
      teams,
      name: null,
      onrampEnabled: true,
    });
    expect(named.issueJoinLink).toEqual({ name: "Thandi Ndlovu" });
    const body = named.replies[0] && named.replies[0].kind === "text" ? named.replies[0].body : "";
    expect(body).toContain(JOIN_URL_PLACEHOLDER);
    expect(body).toContain("Thandi");
  });

  it("uses the warmer ‘I’m new’ prompt, and still hands house/care/feedback to a pastor", () => {
    const start = decide({ session: null, inbound: tap("new"), teams, name: null, onrampEnabled: true });
    expect(start.replies[0]).toMatchObject({ kind: "text", body: ONRAMP_ASK_NAME_NEW });

    const house = decide({ session: null, inbound: tap("house"), teams, name: null, onrampEnabled: true });
    expect(house.session && "close" in house.session && house.session.close).toBe("handed_off");
  });

  it("hands off to a person after two failed name attempts", () => {
    const start = decide({ session: null, inbound: tap("serve"), teams, name: null, onrampEnabled: true });
    const first = decide({
      session: start.session && "flow" in start.session ? start.session : null,
      inbound: text("https://example.com"),
      teams,
      name: null,
      onrampEnabled: true,
    });
    expect(first.replies[0]).toMatchObject({ kind: "text", body: ONRAMP_NAME_RETRY });
    const second = decide({
      session: first.session && "flow" in first.session ? first.session : null,
      inbound: text("123"),
      teams,
      name: null,
      onrampEnabled: true,
    });
    expect(second.replies[0]).toMatchObject({ kind: "text", body: HANDOFF_HUMAN });
    expect(second.session && "close" in second.session && second.session.close).toBe("handed_off");
  });
});
