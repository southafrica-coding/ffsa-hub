/**
 * Minimal Slack Web API client.
 *
 * No SDK — just `fetch`. Slack's API is a flat list of POST methods
 * returning JSON. We only need three of them:
 *
 *   • chat.postMessage         — post to a channel or DM
 *   • conversations.open       — open a DM with a user id
 *   • users.lookupByEmail      — map email → Slack user id
 *
 * Auth is a bot token (`xoxb-…`) from Vercel project env. Which bot
 * is chosen per call (`bot`, see lib/slack/bots): the default is the
 * original FFSA Hub app (`SLACK_BOT_TOKEN`).
 *
 * All methods return the raw Slack response object as JSON. Slack
 * uses an `ok: boolean` field — callers should check it before
 * relying on other fields. We surface `error` strings as-is.
 */

import { botToken, type SlackBotId } from "./bots";

const SLACK_API_BASE = "https://slack.com/api";

export type SlackResponse<T = unknown> = {
  ok: boolean;
  error?: string;
  warning?: string;
} & T;

/**
 * Shared transport. Throws if `SLACK_BOT_TOKEN` is missing so that
 * callers can decide whether to swallow or surface the error.
 * Network failures surface as plain `Error` from `fetch`.
 */
// Slack's Web API is NOT uniformly JSON. The write methods we use
// (chat.postMessage, conversations.open) accept an application/json
// body, but the users.* read methods only accept form encoding — send
// them JSON and Slack never parses the arguments, returning
// `invalid_arguments` as if the call itself were malformed.
//
// This bit us: users.lookupByEmail failed for every single user with
// invalid_arguments while channel posting worked fine, which looked
// for all the world like a scopes or token problem.
const FORM_ENCODED_METHODS = new Set([
  "users.lookupByEmail",
  "users.info",
  "users.list",
  "conversations.history",
  "files.getUploadURLExternal",
  "files.completeUploadExternal",
  "files.info",
]);

async function callSlack<T = Record<string, unknown>>(
  method: string,
  body: Record<string, unknown>,
  // Which of the Hub's Slack apps speaks (lib/slack/bots). Everything
  // defaults to the original FFSA Hub Activity bot.
  bot: SlackBotId = "hub",
  signal?: AbortSignal
): Promise<SlackResponse<T>> {
  const token = botToken(bot);
  if (!token) {
    throw new Error(`Slack bot token for "${bot}" not configured`);
  }
  return callSlackWith<T>(token, method, body, signal);
}

// Same transport with an explicit token — a person's own user token
// (xoxp-…) when the Hub acts as them (see lib/slack/user-tokens.ts).
async function callSlackWith<T = Record<string, unknown>>(
  token: string,
  method: string,
  body: Record<string, unknown>,
  signal?: AbortSignal
): Promise<SlackResponse<T>> {

  const useForm = FORM_ENCODED_METHODS.has(method);

  let contentType: string;
  let payload: string;
  if (useForm) {
    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(body)) {
      if (value === undefined || value === null) continue;
      form.set(key, String(value));
    }
    contentType = "application/x-www-form-urlencoded; charset=utf-8";
    payload = form.toString();
  } else {
    contentType = "application/json; charset=utf-8";
    payload = JSON.stringify(body);
  }

  const res = await fetch(`${SLACK_API_BASE}/${method}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": contentType,
    },
    body: payload,
    signal,
  });

  // Slack always returns JSON — even errors are HTTP 200 with ok:false.
  // Network/CDN errors are the only way we'd hit a non-2xx status.
  if (!res.ok) {
    throw new Error(`Slack API ${method} HTTP ${res.status}`);
  }
  return (await res.json()) as SlackResponse<T>;
}

// ────────────────────────────────────────────────────────────
// chat.postMessage
// ------------------------------------------------------------
// Post a message to a channel id (C…) or DM channel id (D…).
// `blocks` is the rich Block Kit payload; `text` is the fallback
// shown in notifications. Always supply both.
// ────────────────────────────────────────────────────────────

export function postMessage(args: {
  channel: string;
  text: string;
  blocks?: unknown[];
  unfurl_links?: boolean;
  thread_ts?: string;
  bot?: SlackBotId;
  /** Optional abort signal, e.g. AbortSignal.timeout(ms), so a hung Slack call cannot stall the caller. */
  signal?: AbortSignal;
}) {
  return callSlack<{ ts?: string; channel?: string }>("chat.postMessage", {
    channel: args.channel,
    text: args.text,
    blocks: args.blocks,
    // When set, reply inside the originating thread (used by the
    // inbound Q&A bot so channel answers stay tidy).
    thread_ts: args.thread_ts,
    // Disable link unfurling by default — our messages already
    // include explicit buttons, unfurled previews are visual noise.
    unfurl_links: args.unfurl_links ?? false,
  }, args.bot, args.signal);
}

// ────────────────────────────────────────────────────────────
// File download
// ------------------------------------------------------------
// A file someone shared with the bot (url_private_download, or one of
// its thumb_* URLs). Needs the files:read scope and the bot's token —
// without them Slack answers 200 with its HTML sign-in page, so the
// content type is checked rather than trusting the status.
// ────────────────────────────────────────────────────────────

/** Only Slack's own file host gets the bot token: a url_private from an
 *  event payload must never send it anywhere else. */
export function isSlackFileUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "files.slack.com" && !u.username && !u.password && !u.port;
  } catch {
    return false;
  }
}

export async function downloadFile(
  url: string,
  bot: SlackBotId = "hub",
  opts?: { maxBytes?: number }
): Promise<Buffer> {
  if (!isSlackFileUrl(url)) throw new Error("Not a Slack file address");
  const token = botToken(bot);
  if (!token) throw new Error(`Slack bot token for "${bot}" not configured`);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Slack file download HTTP ${res.status}`);
  if ((res.headers.get("content-type") ?? "").startsWith("text/html")) {
    throw new Error("Slack returned a web page instead of the file — is files:read granted?");
  }
  return readResponseBody(res, opts?.maxBytes);
}

/** Read a fetch body, optionally aborting once it grows past maxBytes. */
export async function readResponseBody(res: Response, maxBytes?: number): Promise<Buffer> {
  if (maxBytes == null) return Buffer.from(await res.arrayBuffer());
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error(`Slack file exceeds ${maxBytes} bytes`);
  }
  const reader = res.body?.getReader();
  if (!reader) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error(`Slack file exceeds ${maxBytes} bytes`);
    return buf;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        /* already over the cap */
      }
      throw new Error(`Slack file exceeds ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

// ────────────────────────────────────────────────────────────
// File upload (files.getUploadURLExternal → POST the bytes →
// files.completeUploadExternal). Shares the file into a channel,
// optionally inside a thread. Needs the files:write scope.
// ────────────────────────────────────────────────────────────

export async function uploadFile(args: {
  channel: string;
  thread_ts?: string;
  filename: string;
  data: Buffer;
  title?: string;
  bot?: SlackBotId;
}): Promise<SlackResponse> {
  const ticket = await callSlack<{ upload_url?: string; file_id?: string }>(
    "files.getUploadURLExternal",
    { filename: args.filename, length: args.data.length },
    args.bot
  );
  if (!ticket.ok || !ticket.upload_url || !ticket.file_id) return ticket;
  const put = await fetch(ticket.upload_url, { method: "POST", body: new Uint8Array(args.data) });
  if (!put.ok) return { ok: false, error: `upload HTTP ${put.status}` };
  return callSlack(
    "files.completeUploadExternal",
    {
      files: JSON.stringify([{ id: ticket.file_id, title: args.title ?? args.filename }]),
      channel_id: args.channel,
      thread_ts: args.thread_ts,
    },
    args.bot
  );
}

/** A file's details (download URL) by id. Needs files:read. */
export function fileInfo(fileId: string, bot?: SlackBotId) {
  return callSlack<{ file?: { id: string; name?: string; url_private_download?: string; url_private?: string } }>(
    "files.info",
    { file: fileId },
    bot
  );
}

// ────────────────────────────────────────────────────────────
// chat.update / views.open
// ------------------------------------------------------------
// Rewrite a message we posted (e.g. an alert DM once someone has
// acted on it), and open a modal from a button click's trigger_id
// (valid for 3s, so call it before ACKing the interaction).
// ────────────────────────────────────────────────────────────

export function updateMessage(args: {
  channel: string;
  ts: string;
  text: string;
  blocks?: unknown[];
  bot?: SlackBotId;
}) {
  return callSlack(
    "chat.update",
    {
      channel: args.channel,
      ts: args.ts,
      text: args.text,
      blocks: args.blocks ?? [],
    },
    args.bot
  );
}

export function openView(triggerId: string, view: unknown, bot?: SlackBotId) {
  return callSlack("views.open", { trigger_id: triggerId, view }, bot);
}

// ────────────────────────────────────────────────────────────
// conversations.open
// ------------------------------------------------------------
// Open a DM channel with a Slack user id (U…). Returns the
// channel id (D…) which is what postMessage needs.
// ────────────────────────────────────────────────────────────

export function openConversation(slackUserId: string, bot?: SlackBotId) {
  return callSlack<{ channel?: { id: string } }>(
    "conversations.open",
    { users: slackUserId },
    bot
  );
}

// ────────────────────────────────────────────────────────────
// users.lookupByEmail
// ------------------------------------------------------------
// Map an email to a Slack user id. Used by the admin integration
// page to auto-populate users.slack_user_id.
// Returns ok:false with error:"users_not_found" when no match.
// ────────────────────────────────────────────────────────────

export function lookupUserByEmail(email: string) {
  return callSlack<{
    user?: { id: string; profile?: { email?: string; real_name?: string } };
  }>("users.lookupByEmail", { email });
}

// ────────────────────────────────────────────────────────────
// auth.test
// ------------------------------------------------------------
// Cheap ping that confirms the bot token is valid. Used by the
// admin integration page status section.
// ────────────────────────────────────────────────────────────

export function authTest() {
  return callSlack<{
    url?: string;
    team?: string;
    team_id?: string;
    user?: string;
    bot_id?: string;
  }>("auth.test", {});
}

// ────────────────────────────────────────────────────────────
// users.info
// ------------------------------------------------------------
// Resolve a Slack member id (U…) to its profile. Used when someone
// pastes their own member id on /profile so we can echo the matched
// name back at them — linking to a stranger's account by typo is
// otherwise silent and very hard to notice.
// ────────────────────────────────────────────────────────────

export function getUserInfo(slackUserId: string) {
  return callSlack<{
    user?: {
      id: string;
      name?: string;
      deleted?: boolean;
      is_bot?: boolean;
      profile?: { real_name?: string; display_name?: string; email?: string };
    };
  }>("users.info", { user: slackUserId });
}

// ────────────────────────────────────────────────────────────
// users.list
// ------------------------------------------------------------
// One page of workspace members, deactivated ones included
// (`deleted: true`). Used by the daily Slack-deactivation
// reconcile, which needs every member's state in a handful of
// calls rather than one users.info per linked person.
// ────────────────────────────────────────────────────────────

export function listUsers(cursor?: string) {
  return callSlack<{
    members?: Array<{ id: string; deleted?: boolean; is_bot?: boolean }>;
    response_metadata?: { next_cursor?: string };
  }>("users.list", { limit: 200, cursor });
}

// ────────────────────────────────────────────────────────────
// conversations.history (bot token)
// ------------------------------------------------------------
// Recent messages in a DM the bot is part of (needs im:history). The
// Hub assistant reads the last few so a reply like "the second one"
// keeps its context.
// ────────────────────────────────────────────────────────────

export function conversationHistory(
  args: { channel: string; latest?: string; limit?: number },
  bot?: SlackBotId
) {
  return callSlack<{ messages?: SlackHistoryMessage[] }>(
    "conversations.history",
    { channel: args.channel, latest: args.latest, limit: args.limit ?? 10 },
    bot
  );
}

// ────────────────────────────────────────────────────────────
// Acting as a person (user token)
// ------------------------------------------------------------
// With a user token the message is theirs: it appears in their own
// DM with the recipient, and replies come straight back to them.
// ────────────────────────────────────────────────────────────

export function openConversationAs(userToken: string, slackUserId: string) {
  return callSlackWith<{ channel?: { id: string } }>(userToken, "conversations.open", {
    users: slackUserId,
  });
}

export function postMessageAs(
  userToken: string,
  args: { channel: string; text: string; blocks?: unknown[] }
) {
  return callSlackWith<{ ts?: string; channel?: string }>(userToken, "chat.postMessage", {
    channel: args.channel,
    text: args.text,
    blocks: args.blocks,
    unfurl_links: false,
  });
}

export type SlackHistoryMessage = {
  ts: string;
  user?: string;
  bot_id?: string;
  text?: string;
  subtype?: string;
};

// The bot reading a channel it has been added to (needs channels:history
// for public channels, groups:history for private ones). Used by
// Operations to pick up posts from the maintenance request form. Separate
// from conversationHistory above (the assistant's DM reader), which keeps
// its own shape.
export function channelHistory(args: {
  channel: string;
  oldest?: string;
  limit?: number;
  cursor?: string;
  bot?: SlackBotId;
}) {
  return callSlack<{
    messages?: (SlackHistoryMessage & { bot_id?: string; blocks?: unknown[] })[];
    has_more?: boolean;
    response_metadata?: { next_cursor?: string };
  }>(
    "conversations.history",
    {
      channel: args.channel,
      oldest: args.oldest,
      // Exclusive: `oldest` is the last ts already imported.
      inclusive: false,
      limit: args.limit ?? 200,
      cursor: args.cursor,
    },
    args.bot
  );
}

export function conversationHistoryAs(
  userToken: string,
  args: { channel: string; oldest?: string; latest?: string; limit?: number }
) {
  return callSlackWith<{ messages?: SlackHistoryMessage[] }>(userToken, "conversations.history", {
    channel: args.channel,
    oldest: args.oldest,
    latest: args.latest,
    inclusive: true,
    limit: args.limit ?? 100,
  });
}

// oauth.v2.access — swap the code from "Connect my Slack" for the
// person's user token. Authenticated by the app's client id/secret,
// not a token, and form-encoded.
export async function exchangeOAuthCode(code: string, redirectUri: string) {
  const form = new URLSearchParams({
    code,
    redirect_uri: redirectUri,
    client_id: process.env.SLACK_CLIENT_ID ?? "",
    client_secret: process.env.SLACK_CLIENT_SECRET ?? "",
  });
  const res = await fetch(`${SLACK_API_BASE}/oauth.v2.access`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" },
    body: form.toString(),
  });
  if (!res.ok) throw new Error(`Slack API oauth.v2.access HTTP ${res.status}`);
  return (await res.json()) as SlackResponse<{
    team?: { id: string };
    authed_user?: { id: string; scope?: string; access_token?: string; token_type?: string };
  }>;
}
