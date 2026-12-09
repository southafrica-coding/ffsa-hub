// OPS Building Access: the one action endpoint's dispatcher.
// POST /api/departments/operations/access { action, ...fields }.

import { alarmAreasFor, getOlarmClient } from "./olarm";
import * as svc from "./service";
import type { ActionResult } from "./service";
import type { AccessStore } from "./store";
import type { Snapshot, Viewer } from "./types";

export const ACCESS_ACTIONS = [
  "request",
  "decide",
  "revoke",
  "sign",
  "walkthrough",
  "face",
  "set_cap",
  "set_season_end",
  "alarm",
  "lockup",
  "link_user",
  "school_request",
] as const;
export type AccessAction = (typeof ACCESS_ACTIONS)[number];
export const isAccessAction = (v: unknown): v is AccessAction => ACCESS_ACTIONS.includes(v as AccessAction);

const id = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 80 ? v : "");

export async function runAccessAction(
  store: AccessStore,
  viewer: Viewer,
  action: AccessAction,
  body: Record<string, unknown>,
  opts: { ip: string | null; areas?: Snapshot["areas"]; env?: NodeJS.ProcessEnv | Record<string, string | undefined> }
): Promise<ActionResult> {
  switch (action) {
    case "request":
      return svc.createRequest(store, viewer, body);
    case "decide":
      return svc.decide(store, viewer, id(body.member_id), body.decision);
    case "revoke":
      return svc.revoke(store, viewer, id(body.member_id), body.reason);
    case "sign":
      return svc.sign(store, viewer, id(body.member_id), body, opts.ip);
    case "walkthrough":
      return svc.tickWalkthrough(store, viewer, id(body.member_id));
    case "face":
      return svc.markFace(store, viewer, id(body.member_id));
    case "set_cap":
      return svc.setCap(store, viewer, id(body.group_id), body.cap);
    case "set_season_end":
      return svc.setSeasonEnd(store, viewer, id(body.member_id), body.season_end);
    case "alarm": {
      const env = opts.env ?? process.env;
      const initial = Object.fromEntries((opts.areas ?? []).map((a) => [a.area, a.state]));
      return svc.alarmAction(store, viewer, getOlarmClient(initial, env), body, { areas: alarmAreasFor(env) });
    }
    case "lockup":
      return svc.recordLockup(store, viewer, body);
    case "school_request":
      return svc.requestSelf(store, viewer, body);
    case "link_user":
      return svc.linkUser(store, viewer, id(body.member_id), body.email);
  }
}
