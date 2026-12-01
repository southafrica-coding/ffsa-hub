// Fleet Ask: what a confirmed change looks like on the wire. Shared by the server (which
// builds proposals) and the chat panel (which sends them only after the user taps the
// button), so it must stay free of server-only imports.
//
// Ask never writes anything itself. A write tool returns a Proposal: the plain-language
// question the user confirms, and the request to one of Fleet's own routes that the
// page sends with the user's own session when they tap it. Those routes check access,
// validate and save exactly as they do for the Fleet screens.

export type AskMethod = "POST" | "PUT" | "PATCH";

export interface AskRequest {
  method: AskMethod;
  path: string;
  body: Record<string, unknown>;
}

export interface Proposal {
  /** Unique per proposal, so the page can mark it done or cancelled. */
  id: string;
  /** The tool that proposed it, e.g. "log_km". */
  tool: string;
  /** The question the user answers, e.g. "Log 315 900 km for the Honda CR-V on Mon 30 Nov?" */
  confirm: string;
  /** The button, e.g. "Log it". */
  ok: string;
  /** Shown once it's saved, when the route's reply has no message of its own. */
  done: string;
  request: AskRequest;
}

/** A link Ask offers instead of a change: a form the user fills in themselves. */
export interface AskLink {
  href: string;
  label: string;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// Every route Ask may send a change to, and how. Nothing else is sent, whatever comes back
// from the server: the page checks each proposal against this list before showing it.
// A DELETE is never here: Ask doesn't delete (vehicles-module/CLAUDE.md, Don'ts).
export const ASK_ROUTES: { method: AskMethod; path: RegExp; what: string }[] = [
  { method: "POST", path: new RegExp(`^/api/vehicles/fleet/vehicles/${UUID}/km$`), what: "log a km reading" },
  { method: "POST", path: new RegExp(`^/api/vehicles/fleet/vehicles/${UUID}/fixed$`), what: "mark a point fixed" },
  { method: "POST", path: new RegExp(`^/api/vehicles/fleet/vehicles/${UUID}/points$`), what: "log a result on one point" },
  { method: "PATCH", path: new RegExp(`^/api/vehicles/fleet/vehicles/${UUID}$`), what: "change a vehicle's details" },
  { method: "POST", path: /^\/api\/vehicles\/fleet\/visits$/, what: "book or log a workshop visit" },
  { method: "PUT", path: new RegExp(`^/api/vehicles/fleet/visits/${UUID}$`), what: "record a workshop visit's outcome" },
  { method: "PATCH", path: /^\/api\/vehicles\/fleet\/settings$/, what: "change the inspection schedule" },
];

/** Is this a request Ask is allowed to send? */
export function isAskRequest(r: unknown): r is AskRequest {
  if (!r || typeof r !== "object") return false;
  const { method, path, body } = r as Record<string, unknown>;
  if (typeof method !== "string" || typeof path !== "string") return false;
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  return ASK_ROUTES.some((x) => x.method === method && x.path.test(path));
}

/** Is this a proposal the page may show? */
export function isProposal(p: unknown): p is Proposal {
  if (!p || typeof p !== "object") return false;
  const x = p as Record<string, unknown>;
  return (
    typeof x.id === "string" &&
    typeof x.tool === "string" &&
    typeof x.confirm === "string" &&
    typeof x.ok === "string" &&
    typeof x.done === "string" &&
    isAskRequest(x.request)
  );
}

/** Ask only links within the Hub's vehicle pages. */
export const isAskLink = (l: unknown): l is AskLink =>
  !!l &&
  typeof l === "object" &&
  typeof (l as AskLink).href === "string" &&
  typeof (l as AskLink).label === "string" &&
  /^\/bookings\/vehicles(\/|\?|$)/.test((l as AskLink).href);
