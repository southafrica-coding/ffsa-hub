import type {
  ConnectAgeRange,
  ConnectBaptismInterest,
  ConnectHeardAbout,
  ConnectLifeStage,
} from "@/lib/missio/connect-join-fields";

export type { ConnectAgeRange, ConnectBaptismInterest, ConnectHeardAbout, ConnectLifeStage };

export type VisitType = "first_time" | "been_a_while" | "regular";

export type YesNo = "yes" | "no";

export type ConnectField =
  | "name"
  | "phone"
  | "email"
  | "visitType"
  | "area"
  | "wantsHouseChurch"
  | "knowsSomeone"
  | "knowsSomeoneNames"
  | "ageRange"
  | "lifeStage"
  | "lifeStageOther"
  | "heardAbout"
  | "heardAboutOther"
  | "baptized"
  | "baptismInterest"
  | "notes"
  | "prayerRequest";

export type ConnectFieldErrors = Partial<Record<ConnectField, string>>;

/** Body for POST /api/missio/connect. `website` is the honeypot and is always empty. */
export interface ConnectSubmitBody {
  name: string;
  phone: string;
  email?: string | null;
  visitType: VisitType;
  area: string;
  wantsHouseChurch: boolean;
  knowsSomeone: boolean | null;
  knowsSomeoneNames: string | null;
  ageRange: ConnectAgeRange;
  lifeStage: ConnectLifeStage;
  lifeStageOther: string | null;
  heardAbout: ConnectHeardAbout;
  heardAboutOther: string | null;
  baptized: boolean;
  baptismInterest: ConnectBaptismInterest | null;
  wantsPrayer?: boolean;
  prayerRequest?: string;
  notes?: string;
  website: "";
}

export interface ConnectDraft {
  name: string;
  phone: string;
  email: string;
  visitType: VisitType | "";
  area: string;
  wantsHouseChurch: YesNo | "";
  knowsSomeone: YesNo | "";
  knowsSomeoneNames: string;
  ageRange: ConnectAgeRange | "";
  lifeStage: ConnectLifeStage | "";
  lifeStageOther: string;
  heardAbout: ConnectHeardAbout | "";
  heardAboutOther: string;
  baptized: YesNo | "";
  baptismInterest: ConnectBaptismInterest | "";
  prayerRequest: string;
}

export const EMPTY_CONNECT_DRAFT: ConnectDraft = {
  name: "",
  phone: "",
  email: "",
  visitType: "",
  area: "",
  wantsHouseChurch: "",
  knowsSomeone: "",
  knowsSomeoneNames: "",
  ageRange: "",
  lifeStage: "",
  lifeStageOther: "",
  heardAbout: "",
  heardAboutOther: "",
  baptized: "",
  baptismInterest: "",
  prayerRequest: "",
};
