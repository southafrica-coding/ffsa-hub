import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PrayerBurnPanel from "./prayer-burn-panel";
import EvaluationsFunnelPanel from "./evaluations-funnel-panel";
import PcoSchedulePanel from "./pco-schedule-panel";
import type { FunnelListResponse, PcoScheduleResponse, PrayerBurnDto, PrayerBurnSlotDto } from "@/lib/prayer-worship/wave4-types";

const SAMPLE_BURN: PrayerBurnDto = {
  id: "burn-1",
  title: "48-Hour Christmas Prayer Burn",
  startsAt: "2026-12-24T18:00:00Z",
  endsAt: "2026-12-26T18:00:00Z",
  slotMinutes: 60,
  status: "live",
  createdAt: "2026-12-20T08:00:00Z",
};

const SAMPLE_SLOTS: PrayerBurnSlotDto[] = [
  {
    id: "slot-1",
    burnId: "burn-1",
    startsAt: "2026-12-24T18:00:00Z",
    endsAt: "2026-12-24T19:00:00Z",
    worshipLeaderId: "viewer-1",
    worshipLeaderName: "Naledi Khumalo",
    intercessorId: null,
    intercessorName: null,
    notes: "Opening acoustic set",
  },
];

describe("PrayerBurnPanel", () => {
  it("shows 'Live now' badge, 1-tap claim/release buttons, and hides note edit button for ordinary members", () => {
    const html = renderToStaticMarkup(
      <PrayerBurnPanel
        viewerId="viewer-1"
        isStaff={false}
        initialCanManage={false}
        initialBurns={[SAMPLE_BURN]}
        initialSelectedBurn={SAMPLE_BURN}
        initialSlots={SAMPLE_SLOTS}
      />
    );
    expect(html).toContain("48-Hour Christmas Prayer Burn");
    expect(html).toContain("Live now");
    expect(html).toContain("Release");
    expect(html).toContain("Claim");
    expect(html).toContain("Opening acoustic set");
    expect(html).not.toContain("Edit note");
    expect(html).not.toContain("New prayer burn");
  });

  it("shows manager-only note editor and burn creation controls for managers", () => {
    const html = renderToStaticMarkup(
      <PrayerBurnPanel
        viewerId="viewer-1"
        isStaff={true}
        initialCanManage={true}
        initialBurns={[SAMPLE_BURN]}
        initialSelectedBurn={SAMPLE_BURN}
        initialSlots={SAMPLE_SLOTS}
      />
    );
    expect(html).toContain("Edit note");
    expect(html).toContain("New prayer burn");
  });
});

describe("EvaluationsFunnelPanel", () => {
  it("disables self-evaluation on viewer's own application while allowing evaluation of others", () => {
    const funnelData: FunnelListResponse = {
      stages: ["applied", "scheduled", "evaluated", "signed_off", "coaching"],
      counts: { applied: 0, scheduled: 1, evaluated: 1, signed_off: 0, coaching: 0 },
      canManage: true,
      canEvaluate: true,
      scope: "all",
      candidates: [
        {
          id: "app-self",
          applicantId: "viewer-1",
          applicantName: "Naledi Khumalo",
          stage: "evaluated",
          rawStatus: "evaluated",
          evaluatorId: "eval-2",
          evaluatorName: "Sipho Dube",
          background: "Keys & backing vocals",
          decisionNote: null,
          assignedAt: null,
          decidedAt: null,
          createdAt: "2026-12-18T08:00:00Z",
          latestEvaluation: { id: "e1", notes: "Strong dynamics", metAt: null, createdAt: null, evaluatorId: "eval-2" },
          seats: [],
          skills: [{ id: "k1", name: "Keys", category: "Instrument" }],
        },
        {
          id: "app-other",
          applicantId: "applicant-2",
          applicantName: "Liam van der Merwe",
          stage: "scheduled",
          rawStatus: "assigned",
          evaluatorId: "viewer-1",
          evaluatorName: "Naledi Khumalo",
          background: "Electric guitar",
          decisionNote: null,
          assignedAt: null,
          decidedAt: null,
          createdAt: "2026-12-19T08:00:00Z",
          latestEvaluation: null,
          seats: [],
          skills: [{ id: "k2", name: "Electric Guitar", category: "Instrument" }],
        },
      ],
    };

    const html = renderToStaticMarkup(<EvaluationsFunnelPanel viewerId="viewer-1" initialData={funnelData} />);
    expect(html).toContain("You can&#x27;t evaluate your own application");
    expect(html).toContain("Liam van der Merwe");
    expect(html).toContain("Update stage");
  });
});

describe("PcoSchedulePanel", () => {
  it("renders calm fallback when Planning Center is not configured", () => {
    const unconfigured: PcoScheduleResponse = {
      status: "not_configured",
      serviceTypes: [],
      plans: [],
      fetchedAt: "2026-12-24T08:00:00Z",
      error: "Missing PCO_APP_ID",
    };
    const html = renderToStaticMarkup(<PcoSchedulePanel initialSchedule={unconfigured} />);
    expect(html).toContain("Planning Center isn&#x27;t connected yet");
    expect(html).not.toContain("PCO_APP_ID");
  });

  it("renders upcoming Prayer Room and Ministry Nights plan cards", () => {
    const okSchedule: PcoScheduleResponse = {
      status: "ok",
      serviceTypes: [{ key: "prayer_room", id: "st1", name: "Prayer Room" }],
      plans: [
        {
          id: "p1",
          serviceKey: "prayer_room",
          serviceTypeId: "st1",
          serviceTypeName: "Prayer Room",
          title: "Thursday 8am Prayer Set",
          seriesTitle: null,
          dates: "24 Dec 2026",
          sortDate: "2026-12-24T08:00:00Z",
          updatedAt: null,
          assignments: [
            { id: "a1", teamName: "Audio/Visual", positionName: "Lyrics", personName: "Avery Mokoena", status: "confirmed" },
          ],
          items: [
            { id: "i1", title: "Worthy Of It All", itemType: "song", lengthSeconds: 340, keyName: "D", servicePosition: "during", description: null },
          ],
        },
      ],
      fetchedAt: "2026-12-24T08:00:00Z",
    };
    const html = renderToStaticMarkup(<PcoSchedulePanel initialSchedule={okSchedule} />);
    expect(html).toContain("Thursday 8am Prayer Set");
    expect(html).toContain("Avery Mokoena");
    expect(html).toContain("Order of service (1)");
  });
});
