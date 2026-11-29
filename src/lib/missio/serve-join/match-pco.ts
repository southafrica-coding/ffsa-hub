import { whatsAppE164 } from "@/lib/missio/whatsapp/phone";
import { PCO_SEARCH_CALL_CAP } from "./constants";
import { PCO_MATCH_ENABLED } from "./flags";
import type { JoinPersonInput } from "./schema";

export type PcoPersonHit = {
  id: string;
  name: string;
  emails: string[];
  phonesE164: string[];
};

/**
 * Port so tests can mock Planning Center. The live adapter is only used when
 * PCO_MATCH_ENABLED is on and credentials are present.
 */
export type PcoSearchPort = {
  searchByEmail(email: string): Promise<PcoPersonHit[]>;
  searchByPhoneE164(e164: string): Promise<PcoPersonHit[]>;
};

export type PcoMatchStatus = "matched" | "not_found" | "ambiguous" | "skipped";

export type PcoMatchResult = {
  status: PcoMatchStatus;
  person: PcoPersonHit | null;
  /** Why a live lookup did not run. */
  reason?: "flag_off" | "no_contact" | "child_no_contact" | "unavailable";
};

/** The People API was unreachable or refused the request (for example a 403). */
export class PcoUnavailableError extends Error {
  readonly status?: number;
  constructor(status?: number) {
    super("pco_unavailable");
    this.name = "PcoUnavailableError";
    this.status = status;
  }
}

function normEmail(email: string): string {
  return email.trim().toLowerCase();
}

function uniqueHits(hits: PcoPersonHit[]): PcoPersonHit[] {
  const seen = new Set<string>();
  const out: PcoPersonHit[] = [];
  for (const hit of hits) {
    if (seen.has(hit.id)) continue;
    seen.add(hit.id);
    out.push(hit);
  }
  return out;
}

function pickExactEmail(hits: PcoPersonHit[], email: string): PcoPersonHit[] {
  const want = normEmail(email);
  return hits.filter((hit) => hit.emails.some((value) => normEmail(value) === want));
}

function pickExactPhone(hits: PcoPersonHit[], e164: string): PcoPersonHit[] {
  return hits.filter((hit) => hit.phonesE164.includes(e164));
}

/**
 * Match one person: email first, then E.164 phone. Never name alone.
 * Ambiguous when more than one exact hit remains.
 */
export async function matchPerson(
  person: { email?: string | null; phone?: string | null; kind: "adult" | "child" },
  port: PcoSearchPort,
  enabled: boolean = PCO_MATCH_ENABLED
): Promise<PcoMatchResult> {
  if (!enabled) {
    return { status: "skipped", person: null, reason: "flag_off" };
  }

  const email = person.email?.trim() || undefined;
  const phone = person.phone ? whatsAppE164(person.phone) ?? undefined : undefined;

  if (!email && !phone) {
    return {
      status: "not_found",
      person: null,
      reason: person.kind === "child" ? "child_no_contact" : "no_contact",
    };
  }

  try {
    if (email) {
      const emailHits = pickExactEmail(uniqueHits(await port.searchByEmail(email)), email);
      if (emailHits.length === 1) return { status: "matched", person: emailHits[0] };
      if (emailHits.length > 1) return { status: "ambiguous", person: null };
    }

    if (phone) {
      const phoneHits = pickExactPhone(uniqueHits(await port.searchByPhoneE164(phone)), phone);
      if (phoneHits.length === 1) return { status: "matched", person: phoneHits[0] };
      if (phoneHits.length > 1) return { status: "ambiguous", person: null };
    }
  } catch (caught) {
    if (caught instanceof PcoUnavailableError) {
      return { status: "skipped", person: null, reason: "unavailable" };
    }
    throw caught;
  }

  return { status: "not_found", person: null };
}

function withSearchCap(port: PcoSearchPort, cap: number = PCO_SEARCH_CALL_CAP): PcoSearchPort {
  let remaining = cap;
  return {
    async searchByEmail(email: string) {
      if (remaining <= 0) return [];
      remaining -= 1;
      return port.searchByEmail(email);
    },
    async searchByPhoneE164(e164: string) {
      if (remaining <= 0) return [];
      remaining -= 1;
      return port.searchByPhoneE164(e164);
    },
  };
}

export async function matchAllPeople(
  people: JoinPersonInput[],
  port: PcoSearchPort,
  enabled: boolean = PCO_MATCH_ENABLED
): Promise<PcoMatchResult[]> {
  const capped = withSearchCap(port);
  const results: PcoMatchResult[] = [];
  for (const person of people) {
    results.push(await matchPerson(person, capped, enabled));
  }
  return results;
}

export type PcoInviteDecision = "not_applicable" | "queued" | "blocked_flag_off";

/** v1 never sends a WhatsApp invite. When the invite flag is off, queue nothing. */
export function inviteDecision(args: {
  match: PcoMatchResult;
  inviteEnabled: boolean;
}): PcoInviteDecision {
  if (args.match.status === "matched") return "not_applicable";
  if (args.match.reason === "child_no_contact") {
    // Children without a phone/email: the confirmation tells the guardian.
    return "not_applicable";
  }
  if (!args.inviteEnabled) return "blocked_flag_off";
  return "queued";
}
