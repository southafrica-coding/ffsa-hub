import "server-only";
import { PCO_FETCH_TIMEOUT_MS } from "./constants";
import { PCO_MATCH_ENABLED } from "./flags";
import { PcoUnavailableError, type PcoPersonHit, type PcoSearchPort } from "./match-pco";

const PCO_PEOPLE = "https://api.planningcenteronline.com/people/v2/people";

type PcoListResponse = {
  data?: Array<{
    id?: string;
    attributes?: { name?: string | null };
    relationships?: Record<string, unknown>;
  }>;
  included?: Array<{
    type?: string;
    id?: string;
    attributes?: { address?: string | null; number?: string | null };
  }>;
};

/**
 * HTTP Basic header for the Planning Center Personal Access Token, or null when
 * PCO_APP_ID / PCO_SECRET are not both set. Shared by People and Services.
 * Never log the return value.
 */
export function pcoBasicAuth(
  env: Readonly<Record<string, string | undefined>> = process.env
): string | null {
  const appId = env.PCO_APP_ID?.trim();
  const secret = env.PCO_SECRET?.trim();
  if (!appId || !secret) return null;
  return `Basic ${Buffer.from(`${appId}:${secret}`, "utf8").toString("base64")}`;
}

/**
 * Live Planning Center People search. Only constructed when PCO_MATCH_ENABLED
 * is on and PCO_APP_ID / PCO_SECRET are set. Default flags keep this unused.
 * Never log credential values.
 */
export function livePcoSearchPort(): PcoSearchPort | null {
  if (!PCO_MATCH_ENABLED) return null;
  const auth = pcoBasicAuth();
  if (!auth) {
    console.error("[missio-serve-join] PCO_MATCH_ENABLED is on but PCO_APP_ID or PCO_SECRET is missing");
    return null;
  }
  return {
    searchByEmail: (email) => search(auth, "search_name_or_email", email),
    searchByPhoneE164: (e164) => search(auth, "search_phone_number_e164", e164),
  };
}

async function search(auth: string, where: string, value: string): Promise<PcoPersonHit[]> {
  // Same per-process PCO budget as the Services and roster reads. Lazy import
  // because pco-services imports pcoBasicAuth from this file.
  const { sharedLimiter } = await import("./pco-services");
  try {
    await sharedLimiter.take();
  } catch {
    console.error("[missio-serve-join] PCO search skipped (rate limit)");
    throw new PcoUnavailableError(429);
  }
  const url = new URL(PCO_PEOPLE);
  url.searchParams.set(`where[${where}]`, value);
  url.searchParams.set("include", "emails,phone_numbers");
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Authorization: auth, Accept: "application/vnd.api+json" },
      cache: "no-store",
      signal: AbortSignal.timeout(PCO_FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    console.error("[missio-serve-join] PCO search failed", error instanceof Error ? error.message : "network");
    throw new PcoUnavailableError();
  }
  if (!response.ok) {
    console.error(`[missio-serve-join] PCO search failed (${response.status})`);
    throw new PcoUnavailableError(response.status);
  }
  const body = (await response.json()) as PcoListResponse;
  const emailsById = new Map<string, string[]>();
  const phonesById = new Map<string, string[]>();
  // included rows are flattened per person by the caller matching relationship ids if present;
  // when include is used, attributes can also land on included by type.
  for (const row of body.included ?? []) {
    if (row.type === "Email" && row.attributes?.address) {
      const key = String(row.id ?? "");
      emailsById.set(key, [...(emailsById.get(key) ?? []), String(row.attributes.address)]);
    }
    if (row.type === "PhoneNumber" && row.attributes?.number) {
      const key = String(row.id ?? "");
      phonesById.set(key, [...(phonesById.get(key) ?? []), String(row.attributes.number)]);
    }
  }
  return (body.data ?? [])
    .filter((person) => person.id)
    .map((person) => ({
      id: String(person.id),
      name: String(person.attributes?.name ?? "").trim() || "Planning Center profile",
      emails: collectRelated(person, "emails", emailsById),
      phonesE164: collectRelated(person, "phone_numbers", phonesById),
    }));
}

function collectRelated(
  person: { relationships?: Record<string, unknown> },
  key: string,
  byId: Map<string, string[]>
): string[] {
  const rel = person.relationships?.[key] as { data?: Array<{ id?: string }> } | undefined;
  const ids = rel?.data?.map((row) => row.id).filter((id): id is string => Boolean(id)) ?? [];
  return ids.flatMap((id) => byId.get(id) ?? []);
}
