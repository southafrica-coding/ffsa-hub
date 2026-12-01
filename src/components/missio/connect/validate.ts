import { clearedJoinDependents } from "@/lib/missio/connect-join-fields";
import type {
  ConnectAgeRange,
  ConnectBaptismInterest,
  ConnectDraft,
  ConnectFieldErrors,
  ConnectHeardAbout,
  ConnectLifeStage,
  ConnectSubmitBody,
  VisitType,
} from "./types";

const VISIT: ReadonlySet<string> = new Set(["first_time", "been_a_while", "regular"]);

export function phoneLooksOk(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 && /^[+\d\s().-]+$/.test(value.trim());
}

/** A local number (082…) with the wrong digit count, so the error can say how many. */
function localDigits(value: string): number | null {
  const trimmed = value.trim();
  if (!/^0[\d\s()-]*$/.test(trimmed)) return null;
  const count = trimmed.replace(/\D/g, "").length;
  return count === 10 ? null : count;
}

function emailLooksOk(value: string): boolean {
  const trimmed = value.trim();
  const at = trimmed.indexOf("@");
  if (at < 1) return false;
  const domain = trimmed.slice(at + 1);
  return domain.includes(".") && !trimmed.includes(" ");
}

export function validateConnect(draft: ConnectDraft): ConnectFieldErrors {
  const errors: ConnectFieldErrors = {};
  const name = draft.name.trim();
  if (name.length < 2) errors.name = "Enter your name.";
  else if (name.length > 80) errors.name = "Use 80 characters or fewer.";

  const phone = draft.phone.trim();
  if (!phone) errors.phone = "Enter a phone number.";
  else if (localDigits(phone) != null) errors.phone = `That’s ${localDigits(phone)} digits. A South African cellphone number has 10.`;
  else if (!phoneLooksOk(phone)) errors.phone = "That phone number doesn’t look right.";

  const email = draft.email.trim();
  if (email && !emailLooksOk(email)) errors.email = "That email doesn’t look right.";
  else if (email.length > 320) errors.email = "Use 320 characters or fewer.";

  if (!VISIT.has(draft.visitType)) errors.visitType = "Choose one.";

  const area = draft.area.trim();
  if (!area) errors.area = "Enter the area you live in.";
  else if (area.length > 200) errors.area = "Use 200 characters or fewer.";

  if (draft.wantsHouseChurch !== "yes" && draft.wantsHouseChurch !== "no") errors.wantsHouseChurch = "Choose one.";

  if (draft.knowsSomeone === "yes") {
    const names = draft.knowsSomeoneNames.trim();
    if (!names) errors.knowsSomeoneNames = "Enter a name.";
    else if (names.length > 200) errors.knowsSomeoneNames = "Use 200 characters or fewer.";
  }

  if (!draft.ageRange) errors.ageRange = "Choose a range.";
  if (!draft.lifeStage) errors.lifeStage = "Choose one.";
  if (draft.lifeStage === "other") {
    const other = draft.lifeStageOther.trim();
    if (!other) errors.lifeStageOther = "Please tell us.";
    else if (other.length > 200) errors.lifeStageOther = "Use 200 characters or fewer.";
  }

  if (!draft.heardAbout) errors.heardAbout = "Choose one.";
  if (draft.heardAbout === "other") {
    const other = draft.heardAboutOther.trim();
    if (!other) errors.heardAboutOther = "Please tell us.";
    else if (other.length > 200) errors.heardAboutOther = "Use 200 characters or fewer.";
  }

  if (draft.baptized !== "yes" && draft.baptized !== "no") errors.baptized = "Choose one.";
  if (draft.baptized === "no" && !draft.baptismInterest) errors.baptismInterest = "Choose one.";

  if (draft.prayerRequest.trim().length > 1000) errors.prayerRequest = "Use 1,000 characters or fewer.";
  return errors;
}

export function toConnectBody(draft: ConnectDraft): ConnectSubmitBody {
  const prayer = draft.prayerRequest.trim();
  const knowsSomeone = draft.knowsSomeone === "yes" ? true : draft.knowsSomeone === "no" ? false : null;
  const baptized = draft.baptized === "yes";
  const cleared = clearedJoinDependents({
    area: draft.area.trim(),
    knowsSomeone,
    knowsSomeoneNames: draft.knowsSomeoneNames.trim() || null,
    ageRange: draft.ageRange as ConnectAgeRange,
    lifeStage: draft.lifeStage as ConnectLifeStage,
    lifeStageOther: draft.lifeStageOther.trim() || null,
    heardAbout: draft.heardAbout as ConnectHeardAbout,
    heardAboutOther: draft.heardAboutOther.trim() || null,
    baptized,
    baptismInterest: (draft.baptismInterest || null) as ConnectBaptismInterest | null,
  });
  const body: ConnectSubmitBody = {
    name: draft.name.trim(),
    phone: draft.phone.trim(),
    visitType: draft.visitType as VisitType,
    area: cleared.area ?? draft.area.trim(),
    wantsHouseChurch: draft.wantsHouseChurch === "yes",
    knowsSomeone: cleared.knowsSomeone,
    knowsSomeoneNames: cleared.knowsSomeoneNames,
    ageRange: cleared.ageRange as ConnectAgeRange,
    lifeStage: cleared.lifeStage as ConnectLifeStage,
    lifeStageOther: cleared.lifeStageOther,
    heardAbout: cleared.heardAbout as ConnectHeardAbout,
    heardAboutOther: cleared.heardAboutOther,
    baptized: cleared.baptized as boolean,
    baptismInterest: cleared.baptismInterest,
    wantsPrayer: prayer.length > 0,
    website: "",
  };
  const email = draft.email.trim();
  if (email) body.email = email;
  if (prayer) body.prayerRequest = prayer;
  return body;
}
