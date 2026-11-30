import type { OrgCampus } from "@/lib/missio/db-types";
import type { ServeFormQuestions } from "@/lib/missio/serve-form-config";
import type { ServeTeamOption } from "@/lib/missio/serve-teams";
import type {
  AGE_BANDS,
  PERSON_KINDS,
  PERSON_ROLES,
} from "./schema";
import type { PcoInviteDecision, PcoMatchStatus } from "./match-pco";

export type ServeHouseOption = {
  id: string;
  number: number;
  name: string | null;
  campus: OrgCampus;
  label: string;
};

export type ServeJoinPrefill = {
  firstName?: string;
  lastName?: string;
  phone?: string;
  phoneLocked?: boolean;
  email?: string;
};

export type ServeJoinFormView = {
  title: string;
  intro: string;
  questions: ServeFormQuestions;
  teams: readonly ServeTeamOption[];
  houses: ServeHouseOption[];
  prefill: ServeJoinPrefill;
  tokenPresent: boolean;
};

export type ConfirmationPco = {
  status: PcoMatchStatus;
  message: string;
};

export type ConfirmationPerson = {
  name: string;
  roleLabel: string;
  kind: (typeof PERSON_KINDS)[number];
  ageBand?: (typeof AGE_BANDS)[number];
  teams: string[];
  pco: ConfirmationPco;
};

export type ConfirmationView = {
  id: string;
  people: ConfirmationPerson[];
};

export type SignupStatus = "new" | "reviewed" | "invited" | "closed";
export type SignupSource = "open" | "token" | "whatsapp";

export type SignupPersonView = {
  id: string;
  role: (typeof PERSON_ROLES)[number];
  kind: (typeof PERSON_KINDS)[number];
  ageBand: (typeof AGE_BANDS)[number] | null;
  name: string;
  phone: string | null;
  email: string | null;
  teamIds: string[];
  teams: string[];
  pcoStatus: PcoMatchStatus;
  pcoPersonId: string | null;
  pcoPersonName: string | null;
  inviteDecision: PcoInviteDecision;
};

export type SignupView = {
  id: string;
  createdAt: string;
  status: SignupStatus;
  source: SignupSource;
  submitterName: string;
  submitterPhone: string;
  submitterEmail: string | null;
  timeLabels: string[];
  availabilityLabel: string | null;
  experienceLabel: string | null;
  houseLabel: string | null;
  campusLabel: string | null;
  note: string | null;
  threadId: string | null;
  people: SignupPersonView[];
};

export type JoinTokenRow = {
  id: string;
  org_id: string;
  token_hash: string;
  nonce: string;
  phone_e164: string;
  prefill_name: string | null;
  thread_id: string | null;
  expires_at: string;
  used_at: string | null;
};
