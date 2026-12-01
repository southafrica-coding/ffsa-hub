import type { PersonRef } from "../house-churches/types";
import type {
  ConnectAgeRange,
  ConnectBaptismInterest,
  ConnectHeardAbout,
  ConnectLifeStage,
} from "@/lib/missio/connect-join-fields";
import { EMPTY_JOIN_FIELDS } from "@/lib/missio/connect-join-fields";

export type { PersonRef };
export { EMPTY_JOIN_FIELDS };

export type VisitType = "first_time" | "been_a_while" | "regular";

export type FollowUpStage = "new" | "contacted" | "visited_house" | "joined";

export type FollowUpSource = "contact" | "connect_response";

export interface FollowUpItem {
  key: string;
  source: FollowUpSource;
  contactId: string | null;
  connectResponseId: string | null;
  followupId: string | null;
  displayName: string;
  phone: string | null;
  email: string | null;
  visitType: VisitType | null;
  wantsHouseChurch: boolean | null;
  wantsPrayer: boolean | null;
  area: string | null;
  knowsSomeone: boolean | null;
  knowsSomeoneNames: string | null;
  ageRange: ConnectAgeRange | null;
  lifeStage: ConnectLifeStage | null;
  lifeStageOther: string | null;
  heardAbout: ConnectHeardAbout | null;
  heardAboutOther: string | null;
  baptized: boolean | null;
  baptismInterest: ConnectBaptismInterest | null;
  stage: FollowUpStage;
  assignedLeader: PersonRef | null;
  submittedAt: string | null;
  /** Null when the route omits it. Only `pending_confirm` changes the card. */
  matchStatus: string | null;
  /** A possible Missio contact for a phone-only connect card. No phone or email. */
  suggestedContact: { contactId: string; displayName: string } | null;
}

export interface FollowUpListResponse {
  people: FollowUpItem[];
  canWrite: boolean;
}

export type TimelineKind = "submitted" | "stage_change" | "note";

export interface TimelineEntry {
  id: string;
  kind: TimelineKind;
  fromStage: FollowUpStage | null;
  toStage: FollowUpStage | null;
  body: string | null;
  by: { displayName: string } | null;
  at: string;
}

export interface FollowUpMutation {
  person: FollowUpItem;
  entry: TimelineEntry;
}

export interface TimelineResponse {
  entries: TimelineEntry[];
}

export interface LeaderListResponse {
  leaders: PersonRef[];
}
