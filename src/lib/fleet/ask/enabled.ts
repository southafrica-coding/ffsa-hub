// Fleet Ask is built but OFF until Gideon and Jack switch it on (Gideon, 30 Nov 2026: "keep
// updating the Ask app as we're building it out, and have a simple command to enable it
// when ready"). The switch is one environment variable:
//
//   FLEET_ASK_ENABLED=true      (Vercel → Settings → Environment Variables, then redeploy)
//
// It also needs the Hub's ANTHROPIC_API_KEY (Jack's OK, HUB-PLAN question 9). Unset, or
// anything but "true", and there's no Ask button and the route answers 404.

type Env = Record<string, string | undefined>;

export function fleetAskEnabled(env: Env = process.env): boolean {
  return env.FLEET_ASK_ENABLED === "true" && !!env.ANTHROPIC_API_KEY;
}

/** Claude Opus 5.5 unless FLEET_ASK_MODEL names another. */
export const fleetAskModel = (env: Env = process.env) => env.FLEET_ASK_MODEL?.trim() || "claude-opus-5-5";

/** Tokens per person per rolling 24 hours, shared with the Hub assistant's log. */
export const fleetAskDailyTokens = (env: Env = process.env) => Number(env.FLEET_ASK_DAILY_TOKENS) || 300_000;
