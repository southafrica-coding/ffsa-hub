// Fleet Ask: one question, answered. The tool loop runs here, on the server, with the
// Claude call passed in so tests can use a fake. Read tools answer straight away; write
// tools only collect proposals for the page to show (./tools.ts, ./requests.ts).

import type {
  BetaMessage,
  BetaMessageParam,
  BetaTextBlockParam,
  BetaToolResultBlockParam,
  BetaToolUseBlock,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { FleetData } from "../rules";
import type { AskLink, Proposal } from "./requests";
import { askRules, askSnapshot } from "./snapshot";
import { askToolsFor, runAskTool, type AskDeps } from "./tools";

export type AskTurn = { role: "user" | "assistant"; content: string };

export const ASK_LIMITS = {
  turns: 6, // tool rounds per question
  ms: 50_000, // wall clock, inside the route's 60 s
  history: 12, // messages kept from the conversation
  chars: 4_000, // per message
  toolResult: 8_000, // chars of tool output fed back
  proposals: 3,
  links: 3,
  maxTokens: 4_000,
};

/** The conversation from the page, checked: alternating text turns, ending with the user. */
export function parseAskMessages(raw: unknown): AskTurn[] | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const msgs: AskTurn[] = [];
  for (const m of raw.slice(-ASK_LIMITS.history)) {
    if (!m || (m.role !== "user" && m.role !== "assistant")) return null;
    if (typeof m.content !== "string" || !m.content.trim()) return null;
    msgs.push({ role: m.role, content: m.content.slice(0, ASK_LIMITS.chars) });
  }
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") return null;
  // Two turns in a row from the same side (a failed request, say) are joined.
  const out: AskTurn[] = [];
  for (const m of msgs) {
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += "\n\n" + m.content;
    else out.push({ ...m });
  }
  return out;
}

export type CreateMessage = (params: {
  system: BetaTextBlockParam[];
  tools: ReturnType<typeof askToolsFor>;
  messages: BetaMessageParam[];
}) => Promise<BetaMessage>;

export interface AskAnswer {
  answer: string;
  proposals: Proposal[];
  links: AskLink[];
  toolCalls: { name: string; input: unknown }[];
  inputTokens: number;
  outputTokens: number;
  model: string;
}

const REFUSED = "Ask couldn’t answer that. Try asking it differently.";
const TOO_LONG = "That took too long. Try a shorter or more specific question.";

export async function answerAsk(opts: {
  F: FleetData;
  canManage: boolean;
  coordinator?: string | null;
  messages: AskTurn[];
  deps: AskDeps;
  create: CreateMessage;
  now?: () => number;
}): Promise<AskAnswer> {
  const now = opts.now || Date.now;
  const t0 = now();
  const tools = askToolsFor(opts.canManage);
  // Rules and tools are the same for every question, so they're cached; the data isn't.
  const system: BetaTextBlockParam[] = [
    { type: "text", text: askRules(opts.F, opts.canManage), cache_control: { type: "ephemeral" } },
    { type: "text", text: `FLEET DATA (live, as of now):\n${JSON.stringify(askSnapshot(opts.F, { coordinator: opts.coordinator }))}` },
  ];
  const convo: BetaMessageParam[] = opts.messages.map((m) => ({ role: m.role, content: m.content }));
  const out: AskAnswer = { answer: "", proposals: [], links: [], toolCalls: [], inputTokens: 0, outputTokens: 0, model: "" };
  const ctx = { F: opts.F, canManage: opts.canManage, deps: opts.deps };

  for (let turn = 0; turn < ASK_LIMITS.turns; turn++) {
    if (now() - t0 > ASK_LIMITS.ms) return { ...out, answer: TOO_LONG };
    const res = await opts.create({ system, tools, messages: convo });
    out.model = res.model;
    // Everything the request read (fresh, cache writes, cache reads) counts towards the daily budget.
    out.inputTokens += (res.usage?.input_tokens ?? 0) + (res.usage?.cache_creation_input_tokens ?? 0) + (res.usage?.cache_read_input_tokens ?? 0);
    out.outputTokens += res.usage?.output_tokens ?? 0;

    // A refusal can come with partial text: drop it, and everything proposed on the way.
    if (res.stop_reason === "refusal") return { ...out, proposals: [], links: [], answer: REFUSED };
    const text = res.content
      .filter((c): c is Extract<typeof c, { type: "text" }> => c.type === "text")
      .map((c) => c.text)
      .join("\n")
      .trim();
    if (res.stop_reason === "max_tokens") return { ...out, answer: (text ? text + "\n\n" : "") + "(The answer was cut short. Ask for less at a time.)" };

    const uses = res.content.filter((c): c is BetaToolUseBlock => c.type === "tool_use");
    if (!uses.length || res.stop_reason !== "tool_use") return { ...out, answer: text || "I couldn’t find an answer to that." };

    convo.push({ role: "assistant", content: res.content as BetaMessageParam["content"] });
    const results: BetaToolResultBlockParam[] = [];
    for (const u of uses) {
      out.toolCalls.push({ name: u.name, input: u.input });
      let r = await runAskTool(u.name, u.input, ctx);
      if (r.proposal && out.proposals.length >= ASK_LIMITS.proposals)
        r = { output: { error: `Only ${ASK_LIMITS.proposals} changes at a time. Ask the user to confirm these first.` } };
      if (r.proposal) out.proposals.push(r.proposal);
      if (r.link && out.links.length < ASK_LIMITS.links && !out.links.some((l) => l.href === r.link!.href)) out.links.push(r.link);
      const isError = !!(r.output && typeof r.output === "object" && "error" in (r.output as object));
      results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(r.output ?? null).slice(0, ASK_LIMITS.toolResult), ...(isError ? { is_error: true } : {}) });
    }
    convo.push({ role: "user", content: results });
  }
  return { ...out, answer: out.proposals.length ? "Check the changes below." : "I couldn’t wrap that up. Try asking something more specific." };
}
