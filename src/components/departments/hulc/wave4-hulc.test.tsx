// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CampusInbox } from "./campus-inbox";
import { CoreHome } from "./core-home";
import { PersonScreen } from "./person-screen";
import { AgreementScreen } from "./agreement-screen";
import { INBOX, CORE, PERSON, AGREEMENT } from "./copy";
import { telHref, safeWhatsAppHref, isInboxOverdue48h, isMyPersonOverdue48h, type HulcInboxWave4, type HulcMyPersonWave4 } from "./wave4-types";
import type { HulcPersonDetail } from "@/lib/hulc/contract";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function mount(el: ReactElement): HTMLDivElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(el);
  });
  return host;
}

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
});

describe("HULC Wave 3 & PR #895 alignment", () => {
  it("telHref formats SA and international numbers safely and rejects short values", () => {
    expect(telHref("+27 82 555 0100")).toBe("tel:+27825550100");
    expect(telHref("082 555 0100")).toBe("tel:0825550100");
    expect(telHref("123")).toBeNull();
    expect(telHref(null)).toBeNull();
  });

  it("CampusInbox renders Over 48h pill and WhatsApp quick-link from PR #895 payload, and clear empty state", () => {
    const inbox: HulcInboxWave4 = {
      campusId: "c1",
      campusName: "Ridgeview Campus",
      overdueAfterHours: 48,
      viewer: { userId: "u1", canAssignOthers: true },
      owners: [
        { userId: "u2", name: "Thabo Mokoena", role: "core_team", activeCount: 2, atCap: false },
      ],
      reconnectRequests: [],
      people: [
        {
          id: "p1",
          campusId: "c1",
          displayName: "Naledi D.",
          stage: "new",
          sideState: null,
          source: "connect_card",
          isMinor: false,
          ownerUserId: null,
          waitingHours: 52,
          hoursWaiting: 52,
          isOverdue48h: true,
          summary: "Gave life",
          createdAt: "2026-12-21T10:00:00Z",
          suggested: { userId: "u2", name: "Thabo Mokoena", role: "core_team", activeCount: 2, atCap: false },
          whatsappTemplate: {
            message: "Hi Naledi! It's Lerato from HULC Ridgeview Campus.",
            url: "https://wa.me/27825550100?text=Hi%20Naledi",
            phoneE164: "+27825550100",
            templateVersion: "sa-warm-draft-2026-12",
          },
        },
      ],
    };

    expect(isInboxOverdue48h(inbox.people[0]!)).toBe(true);

    const el = mount(<CampusInbox state="ready" inbox={inbox} onAssign={vi.fn()} />);
    expect(el.textContent).toContain(INBOX.over48h);
    const waLink = el.querySelector('[data-testid="inbox-whatsapp"]');
    expect(waLink?.getAttribute("href")).toBe("https://wa.me/27825550100?text=Hi%20Naledi");

    act(() => {
      root!.render(<CampusInbox state="ready" inbox={{ ...inbox, people: [] }} onAssign={vi.fn()} />);
    });
    expect(el.textContent).toContain("Everyone has a follow-up owner");
  });

  it("CoreHome renders Over 48h pill and WhatsApp quick-link from PR #895 my-people payload", () => {
    const people: HulcMyPersonWave4[] = [
      {
        id: "p2",
        campusId: "c1",
        displayName: "Sipho Khumalo",
        stage: "assigned",
        sideState: null,
        source: "connect_card",
        summary: "Gave life",
        isMinor: false,
        createdAt: "2026-12-21T08:00:00Z",
        ownerAssignedAt: "2026-12-21T09:00:00Z",
        nextStep: "Send welcome WhatsApp",
        nextStepAt: null,
        hoursWaiting: 50,
        isOverdue48h: true,
        whatsappTemplate: {
          message: "Hi Sipho!",
          url: "https://wa.me/27825550101?text=Hi%20Sipho",
          phoneE164: "+27825550101",
          templateVersion: "sa-warm-draft-2026-12",
        },
      },
    ];

    expect(isMyPersonOverdue48h(people[0]!)).toBe(true);

    const el = mount(<CoreHome state="ready" people={people} capped={true} />);
    expect(el.textContent).toContain(CORE.overdue48h);
    const wa = el.querySelector('[data-testid="my-people-whatsapp"]');
    expect(wa?.getAttribute("href")).toBe("https://wa.me/27825550101?text=Hi%20Sipho");
  });

  it("PersonScreen renders clickable tel: links and no ugly placeholder/draft labels", () => {
    const adult: HulcPersonDetail = {
      id: "p3",
      access: "full",
      campusId: "c1",
      campusName: "Ridgeview Campus",
      firstName: "Naledi",
      lastName: "Dlamini",
      isMinor: false,
      stage: "assigned",
      sideState: null,
      ownerUserId: "u1",
      ownerName: "Thabo",
      nextStep: null,
      nextStepAt: null,
      schoolName: null,
      residence: null,
      yearOfStudy: null,
      source: "connect_card",
      createdAt: "2026-12-21T10:00:00Z",
      optedOut: false,
      contact: {
        whatsapp: "+27825550199",
        email: "naledi@example.test",
        guardianName: null,
        guardianWhatsapp: null,
        guardianRelationship: null,
      },
      responses: ["gave_life"],
      prayerNeeds: [],
      whatsappLink: "https://wa.me/27825550199?text=Hi",
      timeline: [],
    };

    const el = mount(
      <PersonScreen
        person={adult}
        isCaptain={true}
        viewerUserId="u1"
        onStage={vi.fn().mockResolvedValue(true)}
        onNextStep={vi.fn().mockResolvedValue(true)}
        onLogContact={vi.fn().mockResolvedValue(true)}
        onReverseOptOut={vi.fn().mockResolvedValue(true)}
        onUnassign={vi.fn().mockResolvedValue(true)}
      />
    );

    const phoneLink = el.querySelector('[data-testid="contact-phone-link"]');
    expect(phoneLink?.getAttribute("href")).toBe("tel:+27825550199");
    expect(el.textContent).not.toMatch(/Draft wording|Placeholder wording|PROVISIONAL/i);
    expect(PERSON.placeholderLabel).toBe("Suggested first message");
  });

  it("S7: safeWhatsAppHref only accepts https://wa.me/<digits> links", () => {
    expect(safeWhatsAppHref("https://wa.me/27825550100?text=Hi%20Naledi")).toBe("https://wa.me/27825550100?text=Hi%20Naledi");
    expect(safeWhatsAppHref("https://wa.me/27825550100")).toBe("https://wa.me/27825550100");
    expect(safeWhatsAppHref("http://wa.me/27825550100")).toBeNull();
    expect(safeWhatsAppHref("javascript:alert(1)")).toBeNull();
    expect(safeWhatsAppHref("https://evil.example/wa.me/27825550100")).toBeNull();
    expect(safeWhatsAppHref(null)).toBeNull();
  });

  it("AgreementScreen shows warm confidentiality header without Draft wording or PROVISIONAL", () => {
    const el = mount(<AgreementScreen version="v1" onAgree={vi.fn()} />);
    expect(el.textContent).toContain(AGREEMENT.draftNote);
    expect(el.textContent).not.toMatch(/Draft wording|PROVISIONAL/i);
  });
});
