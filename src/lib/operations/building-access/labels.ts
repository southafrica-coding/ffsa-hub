import type { RevokeReason } from "./types";

export const REVOKE_REASON_LABEL: Record<RevokeReason, string> = {
  failed_lockup: "Failed lockup",
  season_end: "Season ended",
  sponsor_request: "Sponsor asked",
  left_group: "Left the group",
};

export const COMMAND_LABEL = { arm: "Arm", disarm: "Disarm", stay: "Stay", sleep: "Sleep", read: "State check", unknown: "Unknown command" } as const;
