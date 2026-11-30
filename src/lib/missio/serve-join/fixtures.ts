import { defaultServeFormConfig, DEFAULT_SERVE_FORM_INTRO, DEFAULT_SERVE_FORM_TITLE } from "@/lib/missio/serve-form-config";
import { SERVE_TEAMS, SETUP_AND_SET_DOWN_NOTE } from "@/lib/missio/serve-teams";
import { houseChurchLabel } from "./labels";
import type { ConfirmationView, ServeJoinFormView, SignupView } from "./types";

const HOUSES = [
  { id: "11111111-1111-4111-8111-111111111111", number: 1, name: null, campus: "potch" as const },
  { id: "22222222-2222-4222-8222-222222222222", number: 7, name: "Riverside", campus: "potch" as const },
  { id: "33333333-3333-4333-8333-333333333333", number: 2, name: null, campus: "jhb" as const },
];

export function fixtureFormView(prefill = true): ServeJoinFormView {
  return {
    title: DEFAULT_SERVE_FORM_TITLE,
    intro: DEFAULT_SERVE_FORM_INTRO,
    questions: defaultServeFormConfig().questions,
    teams: SERVE_TEAMS,
    houses: HOUSES.map((house) => ({ ...house, label: houseChurchLabel(house) })),
    prefill: prefill
      ? { firstName: "Thandi", lastName: "Ndlovu", phone: "+27 82 360 7001", phoneLocked: true }
      : {},
    tokenPresent: prefill,
  };
}

export function fixtureConfirmation(): ConfirmationView {
  return {
    id: "preview-confirmation",
    people: [
      {
        name: "Thandi Ndlovu",
        roleLabel: "You",
        kind: "adult",
        teams: ["Welcoming (served before)", "Hospitality"],
        pco: {
          status: "matched",
          message: "A pastor will follow up about Planning Center for each person.",
        },
      },
      {
        name: "Sipho Ndlovu",
        roleLabel: "Spouse",
        kind: "adult",
        teams: ["Setup and set down (not before)"],
        pco: {
          status: "not_found",
          message: "A pastor will follow up about Planning Center for each person.",
        },
      },
      {
        name: "Lerato Ndlovu",
        roleLabel: "Child",
        kind: "child",
        ageBand: "6-11",
        teams: ["Kids Church"],
        pco: {
          status: "not_found",
          message: "A pastor will follow up about Planning Center for each person.",
        },
      },
    ],
  };
}

export function fixtureSignups(): SignupView[] {
  return [
    {
      id: "preview-signup-1",
      createdAt: "2026-11-29T12:04:00.000Z",
      status: "new",
      source: "whatsapp",
      submitterName: "Thandi Ndlovu",
      submitterPhone: "082 360 7001",
      submitterEmail: "thandi@example.com",
      timeLabels: ["Sunday service", "Before Sunday service"],
      availabilityLabel: "Most Sundays",
      experienceLabel: "Yes",
      houseLabel: "House 7 — Riverside (Missio Potch)",
      campusLabel: "Missio Potch",
      note: "Happy to help with coffee after the gathering too.",
      threadId: "preview-thread-thandi",
      people: [
        {
          id: "p1",
          role: "submitter",
          kind: "adult",
          ageBand: null,
          name: "Thandi Ndlovu",
          phone: "082 360 7001",
          email: "thandi@example.com",
          teamIds: ["welcoming", "hospitality"],
          teams: ["Welcoming (served before)", "Hospitality"],
          pcoStatus: "matched",
          pcoPersonId: "123",
          pcoPersonName: "Thandi Ndlovu",
          inviteDecision: "not_applicable",
        },
        {
          id: "p2",
          role: "spouse",
          kind: "adult",
          ageBand: null,
          name: "Sipho Ndlovu",
          phone: "082 360 7002",
          email: "sipho@example.com",
          teamIds: ["setup-and-set-down"],
          teams: ["Setup and set down (not before)"],
          pcoStatus: "not_found",
          pcoPersonId: null,
          pcoPersonName: null,
          inviteDecision: "blocked_flag_off",
        },
        {
          id: "p3",
          role: "child",
          kind: "child",
          ageBand: "6-11",
          name: "Lerato Ndlovu",
          phone: null,
          email: null,
          teamIds: ["kids-church"],
          teams: ["Kids Church"],
          pcoStatus: "not_found",
          pcoPersonId: null,
          pcoPersonName: null,
          inviteDecision: "not_applicable",
        },
      ],
    },
    {
      id: "preview-signup-2",
      createdAt: "2026-11-28T16:20:00.000Z",
      status: "reviewed",
      source: "open",
      submitterName: "Sam Dlamini",
      submitterPhone: "071 555 0100",
      submitterEmail: "sam@example.com",
      timeLabels: ["Sunday service"],
      availabilityLabel: "Once or twice a month",
      experienceLabel: "A little",
      houseLabel: null,
      campusLabel: "Missio JHB",
      note: null,
      threadId: null,
      people: [
        {
          id: "p4",
          role: "submitter",
          kind: "adult",
          ageBand: null,
          name: "Sam Dlamini",
          phone: "071 555 0100",
          email: "sam@example.com",
          teamIds: ["tech-team"],
          teams: ["Tech team"],
          pcoStatus: "skipped",
          pcoPersonId: null,
          pcoPersonName: null,
          inviteDecision: "blocked_flag_off",
        },
      ],
    },
    {
      id: "preview-signup-3",
      createdAt: "2026-11-26T07:12:00.000Z",
      status: "closed",
      source: "open",
      submitterName: "Amina Jacobs",
      submitterPhone: "083 441 2209",
      submitterEmail: "amina@example.com",
      timeLabels: ["Sunday service"],
      availabilityLabel: "Most Sundays",
      experienceLabel: "Yes",
      houseLabel: "House 2 (Missio Potch)",
      campusLabel: "Missio Potch",
      note: null,
      threadId: null,
      people: [
        {
          id: "p5",
          role: "submitter",
          kind: "adult",
          ageBand: null,
          name: "Amina Jacobs",
          phone: "083 441 2209",
          email: "amina@example.com",
          teamIds: ["welcoming", "hospitality"],
          teams: ["Welcoming (served before)", "Hospitality"],
          pcoStatus: "matched",
          pcoPersonId: "456",
          pcoPersonName: "Amina Jacobs",
          inviteDecision: "not_applicable",
        },
      ],
    },
  ];
}

export function fixtureFormSettings() {
  const config = defaultServeFormConfig();
  const descriptions: Record<string, string> = {
    intercession: "Pray during the gathering",
    "kids-church": "Serve with the children",
    welcoming: "Meet people at the door",
    hospitality: "Coffee, tea, and a table after",
    "setup-and-set-down": SETUP_AND_SET_DOWN_NOTE,
    "tech-team": "Sound and visuals",
  };
  return {
    config: {
      ...config,
      teams: config.teams.map((team) => ({ ...team, description: descriptions[team.id] ?? team.description })),
    },
    persisted: false,
    unapplied: false,
  };
}
