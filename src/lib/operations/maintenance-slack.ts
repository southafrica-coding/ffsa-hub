// Maintenance requests in Slack (migrations 442, 463): the button, the rules
// (only when needed), the form, the same-location duplicate check, the
// request post with its WhatsApp copy and "Sent to WhatsApp", the status
// buttons and dropdowns, the 07:00 follow-up and the monthly rules post.
// Messages are built in maintenance.ts.

import { after, NextResponse } from "next/server";
import * as slack from "@/lib/slack/client";
import {
  addUpdates,
  createItem,
  getItem,
  getMaintenancePerson,
  getSettings,
  lastDigest,
  listClosedSince,
  listMaintenanceSince,
  listBuildings,
  listOpenItems,
  listRooms,
  logDigest,
  touchMaintenancePerson,
  updateItem,
  updateSettings,
} from "@/services/operations";
import { applyChange, dm, dmRef, toItem } from "./change";
import {
  DUPLICATE_DAYS,
  MAINT_DUP_VIEW,
  MAINT_NEW,
  MAINT_NOTE,
  MAINT_PICK,
  MAINT_RULES_VIEW,
  MAINT_SET,
  MAINT_URGENCY,
  MAINT_VIEW,
  TO_ITEM_STATUS,
  buttonMessage,
  confirmationMessage,
  crewListText,
  followupMessage,
  isMaintStatus,
  hoursFrom,
  hoursNotice,
  isOutOfHours,
  isUrgency,
  MAINT_LABEL,
  urgencyLabel,
  requestForm,
  requestPost,
  duplicateView,
  isRulesPostTime,
  locationsFrom,
  needsRules,
  rulesPostMessage,
  rulesView,
  sameLocation,
  sentView,
  SOMEWHERE_ELSE,
  pickedRoom,
  roomsToLocations,
  whatsappMessage,
  type MaintDraft,
} from "./maintenance";
import { esc } from "./messages";
import { isMaintenanceLead } from "./access";
import { matchRoom } from "./rooms";
import { rateByRules, rateRequest, type Rating } from "./maintenance-urgency";
import { titleFromIssue } from "./parse-request";
import { storeRequestPhoto } from "./photos";
import { MAX_PHOTO_BYTES } from "./photo-types";
import { actorFor, noteModal, whoIs } from "./slack";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

const DAY_MS = 24 * 3600_000;

type SlackFile = { id: string; name?: string; mimetype?: string; url_private_download?: string; url_private?: string };

export type MaintInteraction = {
  type: string;
  user: { id: string; name?: string };
  trigger_id?: string;
  response_url?: string;
  container?: { channel_id?: string; message_ts?: string };
  channel?: { id: string };
  message?: { ts: string };
  actions?: { action_id: string; value?: string; selected_option?: { value: string } }[];
  view?: {
    callback_id: string;
    private_metadata?: string;
    state: {
      values: Record<
        string,
        Record<string, { value?: string | null; selected_option?: { value: string } | null; selected_options?: { value: string }[]; files?: SlackFile[] }>
      >;
    };
  };
};

export const isMaintView = (id?: string) => id === MAINT_VIEW || id === MAINT_RULES_VIEW || id === MAINT_DUP_VIEW;

async function tell(responseUrl: string | undefined, text: string) {
  if (!responseUrl) return;
  await fetch(responseUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ response_type: "ephemeral", replace_original: false, text }),
  }).catch(() => {});
}

// ── The button ──────────────────────────────────────────────

/** Post (or re-post) the "New maintenance request" button. Pin it by hand. */
export async function postRequestButton(admin: Client): Promise<{ ok: boolean; error?: string }> {
  const { data: settings } = await getSettings(admin);
  const channel = settings?.maintenance_button_channel as string | null;
  if (!channel) return { ok: false, error: "Set the channel for the request button first" };
  const res = await slack.postMessage({ channel, ...buttonMessage() });
  if (!res.ok) return { ok: false, error: `Slack said ${res.error}` };
  await updateSettings(admin, { maintenance_button_ts: res.ts ?? null });
  return { ok: true };
}

// ── Interactions ────────────────────────────────────────────

type RoomRow = { id: string; code: string; aliases: string[]; building_id: string | null; kind: string; sort_order: number };

/** The base map's rooms (migration 464), or [] when it isn't there yet. */
async function loadRooms(admin: Client): Promise<{ rooms: RoomRow[]; buildings: { id: string; name: string; sort_order: number }[] }> {
  const [r, b] = await Promise.all([listRooms(admin), listBuildings(admin)]);
  if (r.error || b.error) return { rooms: [], buildings: [] };
  return { rooms: (r.data ?? []) as RoomRow[], buildings: (b.data ?? []) as { id: string; name: string; sort_order: number }[] };
}

/**
 * The form: the base map's rooms when there are any, else the simple list
 * from Slack settings; with the out-of-hours notice if the crew is off now.
 */
async function formFor(admin: Client, settings: Record<string, unknown> | null, now = new Date()) {
  const hours = hoursFrom(settings?.maintenance_hours);
  const { rooms, buildings } = await loadRooms(admin);
  return requestForm({
    outOfHours: isOutOfHours(now, hours),
    notice: hoursNotice(settings?.maintenance_hours_notice as string | null, now, hours),
    locations: rooms.length ? roomsToLocations(rooms, buildings) : locationsFrom(settings?.maintenance_locations),
  });
}

/** The out-of-hours notice to show after sending, or null in working hours. */
function noticeNow(settings: Record<string, unknown> | null, now = new Date()) {
  const hours = hoursFrom(settings?.maintenance_hours);
  return isOutOfHours(now, hours) ? hoursNotice(settings?.maintenance_hours_notice as string | null, now, hours) : null;
}

function parseDraft(raw: string | undefined): MaintDraft | null {
  try {
    const d = JSON.parse(raw ?? "") as Partial<MaintDraft>;
    if (typeof d.issue !== "string" || typeof d.where !== "string") return null;
    return { issue: d.issue, where: d.where, roomId: typeof d.roomId === "string" ? d.roomId : null, fileIds: Array.isArray(d.fileIds) ? d.fileIds.filter((x) => typeof x === "string").slice(0, 3) : [] };
  } catch {
    return null;
  }
}

export async function handleMaintenanceInteraction(admin: Client, p: MaintInteraction) {
  // ── the rules: "I agree" ticked → the form ──
  if (p.type === "view_submission" && p.view?.callback_id === MAINT_RULES_VIEW) {
    if (!(p.view.state.values.agree?.v?.selected_options ?? []).length) {
      return NextResponse.json({ response_action: "errors", errors: { agree: "Tick this once you've read the rules" } });
    }
    const [{ data: settings }] = await Promise.all([getSettings(admin), touchMaintenancePerson(admin, p.user.id, { agreed: true })]);
    return NextResponse.json({ response_action: "update", view: await formFor(admin, settings) });
  }

  // ── the form was sent ──
  if (p.type === "view_submission" && p.view?.callback_id === MAINT_VIEW) {
    const v = p.view.state.values;
    const issue = (v.issue?.v?.value ?? "").trim();
    const picked = v.where?.v?.selected_option?.value ?? null;
    const typed = (v.where?.v?.value ?? "").trim();
    const other = (v.where_other?.v?.value ?? "").trim();
    const room = pickedRoom(picked);
    const where = picked === SOMEWHERE_ELSE ? other : room ? room.code : (picked ?? typed);
    const fileIds = (v.photo?.v?.files ?? []).map((f) => f.id).filter(Boolean).slice(0, 3);
    const errors: Record<string, string> = {};
    if (issue.length < 3) errors.issue = "Say what's wrong";
    if (picked === SOMEWHERE_ELSE && !other) errors.where_other = "Say where it is";
    else if (!where) errors.where = "Say where it is";
    if (Object.keys(errors).length) return NextResponse.json({ response_action: "errors", errors });

    const now = new Date();
    const [{ data: settings }, { data: recent }, typedRooms] = await Promise.all([
      getSettings(admin),
      listMaintenanceSince(admin, new Date(now.getTime() - DUPLICATE_DAYS * 86_400_000).toISOString()),
      // "Somewhere else" (or the simple list): link it to a room when the place is clear.
      room ? Promise.resolve(null) : loadRooms(admin),
    ]);
    const roomId = room?.id ?? (typedRooms?.rooms.length ? matchRoom(where, typedRooms.rooms) : null);
    const draft: MaintDraft = { issue, where, roomId, fileIds };
    // Same place in the last 10 days? Ask before sending.
    const matches = sameLocation(((recent ?? []) as Parameters<typeof toItem>[0][]).map(toItem), where, now, DUPLICATE_DAYS, roomId);
    if (matches.length) return NextResponse.json({ response_action: "update", view: duplicateView(matches, draft) });
    return send(admin, p.user.id, draft, settings, now);
  }

  // ── "Submit new request" on the duplicate check ("Cancel request" just closes) ──
  if (p.type === "view_submission" && p.view?.callback_id === MAINT_DUP_VIEW) {
    const draft = parseDraft(p.view.private_metadata);
    if (!draft) return NextResponse.json({ response_action: "clear" });
    const { data: settings } = await getSettings(admin);
    return send(admin, p.user.id, draft, settings, new Date());
  }

  const action = p.actions?.[0];
  if (!action) return NextResponse.json({});
  const actionId = action.action_id;

  // ── the button: the rules only when needed, then the form (trigger_id lives 3s) ──
  if (actionId === MAINT_NEW) {
    if (!p.trigger_id) return NextResponse.json({});
    const [{ data: settings }, { data: person }] = await Promise.all([getSettings(admin), getMaintenancePerson(admin, p.user.id)]);
    const rules = (settings?.maintenance_rules as string | null)?.trim();
    const showRules =
      !!rules &&
      needsRules(person, settings?.maintenance_rules_changed_at as string | null, Number(settings?.maintenance_rules_days ?? 10));
    const res = await slack.openView(p.trigger_id, showRules ? rulesView(rules!) : await formFor(admin, settings));
    if (!res.ok) console.error("[maintenance] views.open", res.error);
    return NextResponse.json({});
  }

  // ── "Add a note" on the post: the shared note modal ──
  if (actionId === MAINT_NOTE && action.value) {
    const { data: item } = await getItem(admin, action.value);
    if (item && p.trigger_id) {
      await slack.openView(p.trigger_id, noteModal(item.id, item.title, "note", { channel: item.slack_channel ?? undefined, ts: item.slack_ts ?? undefined }));
    }
    return NextResponse.json({});
  }

  // ── the Maintenance lead changes the urgency (one tap on the post) ──
  if (actionId === MAINT_URGENCY) {
    const [urgency, itemId] = (action.selected_option?.value ?? "").split("|");
    if (!isUrgency(urgency) || !itemId) return NextResponse.json({});
    after(() => changeUrgency(admin, p.user.id, itemId, urgency, p.response_url).catch((err) => console.error("[maintenance] urgency", err)));
    return NextResponse.json({});
  }

  // ── a status: a button on the post, "Sent to WhatsApp", or the follow-up's dropdown ──
  if (actionId.startsWith(`${MAINT_SET}:`) || actionId === MAINT_PICK) {
    const value = action.selected_option?.value ?? action.value ?? "";
    const [status, itemId] = value.split("|");
    if (!isMaintStatus(status) || !itemId) return NextResponse.json({});
    const pressedIn = { channel: p.container?.channel_id ?? p.channel?.id, ts: p.container?.message_ts ?? p.message?.ts };
    after(async () => {
      const actor = await actorFor(admin, p.user.id, itemId);
      if ("error" in actor) return tell(p.response_url, actor.error);
      const res = await applyChange(admin, { itemId, status: TO_ITEM_STATUS[status], actor, via: "slack" });
      if (!res.ok) return tell(p.response_url, `Couldn't update it: ${res.error}`);
      const item = res.item;
      // "✓ Sent to WhatsApp" under the copy: the button becomes who sent it.
      if (status === "noted" && pressedIn.channel && pressedIn.ts && pressedIn.ts !== item.slack_ts) {
        await slack
          .updateMessage({ channel: pressedIn.channel, ts: pressedIn.ts, ...whatsappMessage(item, { name: actor.name, at: new Date().toISOString() }) })
          .catch(() => {});
      }
      // A line in the request's thread, so everyone sees it moved.
      if (item.slack_channel && item.slack_ts) {
        const words = status === "noted" ? "sent this to WhatsApp (*Noted*)" : `set this to *${MAINT_LABEL[status]}*`;
        await slack
          .postMessage({ channel: item.slack_channel, thread_ts: item.slack_ts, text: `${esc(actor.name ?? "Someone")} ${words}.` })
          .catch(() => {});
      }
    });
    return NextResponse.json({});
  }

  return NextResponse.json({}); // "Open in Hub" is a link
}

/** Send a request (after the form, or "Submit new request") and show the thanks. */
function send(admin: Client, slackUserId: string, draft: MaintDraft, settings: Record<string, unknown> | null, now: Date) {
  const notice = noticeNow(settings, now);
  // The fixed rules answer at once; when none fits, Claude rates it after the
  // modal closes (Slack gives us 3 seconds) and the confirmation carries it.
  const ruled = rateByRules(draft.issue, draft.where);
  after(() =>
    submitRequest(admin, {
      slackUserId,
      issue: draft.issue,
      where: draft.where,
      roomId: draft.roomId ?? null,
      rating: ruled,
      fileIds: draft.fileIds,
      outOfHours: notice !== null,
      notice,
      intake: (settings?.maintenance_intake_channel as string | null) ?? null,
      now,
    }).catch((err) => console.error("[maintenance] submit failed", err))
  );
  return NextResponse.json({ response_action: "update", view: sentView(notice, ruled?.urgency ?? null) });
}

// ── The lead changes the urgency ────────────────────────────

async function changeUrgency(admin: Client, slackUserId: string, itemId: string, urgency: string, responseUrl?: string) {
  const { data: user } = await admin.from("users").select("id").eq("slack_user_id", slackUserId).maybeSingle();
  if (!user || !(await isMaintenanceLead(admin, user.id))) {
    return tell(responseUrl, "Only the Maintenance lead can change how urgent a request is.");
  }
  const who = await whoIs(admin, slackUserId);
  const { data: row } = await getItem(admin, itemId);
  if (!row || row.urgency === urgency) return;
  const before = urgencyLabel(row.urgency) ?? "not set";
  const after = urgencyLabel(urgency) ?? urgency;
  const reason = `Changed by ${who.name ?? "the Maintenance lead"}`;
  const { error } = await updateItem(admin, itemId, { urgency, urgency_reason: reason, urgency_source: "lead" });
  if (error) return tell(responseUrl, `Couldn't change it: ${error.message}`);
  await addUpdates(admin, [
    { item_id: itemId, author_user_id: user.id, author_name: who.name, kind: "urgency", note: `Urgency: ${before} → ${after}`, via: "slack" },
  ]);
  const { data: fresh } = await getItem(admin, itemId);
  const item = toItem(fresh);
  if (item.slack_channel && item.slack_ts) {
    await slack.updateMessage({ channel: item.slack_channel, ts: item.slack_ts, ...requestPost(item) }).catch(() => {});
    await slack
      .postMessage({ channel: item.slack_channel, thread_ts: item.slack_ts, text: `${esc(who.name ?? "The Maintenance lead")} changed the urgency: ${esc(before)} → *${esc(after)}*.` })
      .catch(() => {});
  }
  // The person who asked sees the new level and timeline in their confirmation (no new alert).
  if (item.requester_dm_channel && item.requester_dm_ts) {
    await slack.updateMessage({ channel: item.requester_dm_channel, ts: item.requester_dm_ts, ...confirmationMessage(item, null) }).catch(() => {});
  }
}

// ── A request comes in ──────────────────────────────────────

async function submitRequest(
  admin: Client,
  r: {
    slackUserId: string;
    issue: string;
    where: string;
    rating: Rating | null;
    roomId: string | null;
    fileIds: string[];
    outOfHours: boolean;
    notice: string | null;
    intake: string | null;
    now: Date;
  }
) {
  const who = await whoIs(admin, r.slackUserId);
  const rating = r.rating ?? (await rateRequest(r.issue, r.where));
  await touchMaintenancePerson(admin, r.slackUserId);
  // Photos from the form, by id (they may have waited through the duplicate check).
  const files: SlackFile[] = [];
  for (const id of r.fileIds) {
    const info = await slack.fileInfo(id).catch(() => null);
    if (info?.ok && info.file) files.push(info.file);
  }
  const { data: created, error } = await createItem(admin, {
    area: "maintenance",
    title: titleFromIssue(r.issue),
    details: r.issue,
    location: r.where,
    room_id: r.roomId,
    source: "slack",
    requested_by_name: who.name,
    requested_by_slack_id: r.slackUserId,
    requested_by_user_id: who.userId,
    urgency: rating.urgency,
    urgency_reason: rating.reason,
    urgency_source: rating.source,
    photo_count: files.length,
    out_of_hours: r.outOfHours,
    created_at: r.now.toISOString(),
  });
  if (error || !created) {
    console.error("[maintenance] insert failed", error?.message);
    await dm(r.slackUserId, {
      text: "Sorry, your maintenance request didn't go through. Please try again.",
      blocks: [{ type: "section", text: { type: "mrkdwn", text: `Sorry, your maintenance request didn't go through. Please try again.\n> ${esc(r.issue)}` } }],
    });
    return;
  }
  const id = (created as { id: string }).id;
  await addUpdates(admin, [{ item_id: id, author_user_id: who.userId, author_name: who.name, kind: "created", via: "slack" }]);

  const { data: row } = await getItem(admin, id);
  const item = toItem(row);

  // Each photo is downloaded once: a copy kept on the request in the Hub
  // (it shows on the room's page), and the same bytes go to the thread.
  const photos: { name: string; data: Buffer }[] = [];
  for (const f of files) {
    const url = f.url_private_download ?? f.url_private;
    if (!url) continue;
    try {
      photos.push({ name: f.name ?? "photo.jpg", data: await slack.downloadFile(url, "hub", { maxBytes: MAX_PHOTO_BYTES }) });
    } catch (err) {
      console.error("[maintenance] photo download", err);
    }
  }
  for (const p of photos) {
    try {
      const kept = await storeRequestPhoto(admin, { itemId: id, bytes: p.data, takenByName: who.name });
      if (!kept.ok) console.error("[maintenance] photo not kept", kept.error);
    } catch (err) {
      console.error("[maintenance] photo not kept", err);
    }
  }

  // The post for the team, then its thread: the WhatsApp copy and the photos.
  if (r.intake) {
    const posted = await slack.postMessage({ channel: r.intake, ...requestPost(item) }).catch((err) => {
      console.error("[maintenance] post failed", err);
      return null;
    });
    if (posted?.ok && posted.ts) {
      await updateItem(admin, id, { slack_channel: r.intake, slack_ts: posted.ts });
      await slack.postMessage({ channel: r.intake, thread_ts: posted.ts, ...whatsappMessage(item) }).catch(() => {});
      let shared = 0;
      for (const p of photos) {
        try {
          const up = await slack.uploadFile({ channel: r.intake, thread_ts: posted.ts, filename: p.name, data: p.data });
          if (up.ok) shared += 1;
          else console.error("[maintenance] photo upload", up.error);
        } catch (err) {
          console.error("[maintenance] photo", err);
        }
      }
      if (shared !== item.photo_count) {
        // Say what's really in the thread.
        await updateItem(admin, id, { photo_count: shared });
        await slack.updateMessage({ channel: r.intake, ts: posted.ts, ...requestPost({ ...item, photo_count: shared }) }).catch(() => {});
      }
    } else if (posted) {
      console.error("[maintenance] post", posted.error);
    }
  }

  // The confirmation stays up to date with the status (change.ts edits it).
  const ref = await dmRef(r.slackUserId, confirmationMessage(item, r.notice));
  if (ref) await updateItem(admin, id, { requester_dm_channel: ref.channel, requester_dm_ts: ref.ts });
}

// ── 07:00 Mon–Fri: the follow-up ────────────────────────────

export async function sendMaintenanceFollowup(admin: Client, now = new Date()) {
  const { data: settings } = await getSettings(admin);
  const channel = settings?.maintenance_followup_channel as string | null;
  if (!channel) return { sent: false, reason: "No follow-up channel set" };

  const { data: last } = await lastDigest(admin, "followup");
  const since = last?.sent_at ? new Date(last.sent_at) : new Date(now.getTime() - DAY_MS);
  const [{ data: open }, { data: closed }] = await Promise.all([
    listOpenItems(admin, { area: "maintenance" }),
    listClosedSince(admin, since.toISOString(), { area: "maintenance" }),
  ]);
  const items = ((open ?? []) as Parameters<typeof toItem>[0][]).map(toItem);
  const finished = ((closed ?? []) as Parameters<typeof toItem>[0][]).map(toItem).filter((i) => i.status === "done");

  const res = await slack.postMessage({ channel, ...followupMessage(items, finished, now) });
  if (!res.ok) throw new Error(`follow-up: ${res.error}`);
  const crew = crewListText(items, now);
  if (crew && res.ts) await slack.postMessage({ channel, thread_ts: res.ts, text: esc(crew) }).catch(() => {});
  await logDigest(admin, { kind: "followup", channel, slack_ts: res.ts ?? null });
  return { sent: true, active: items.length };
}

// ── 1st Monday of the month, 12:00: the rules post ──────────

/**
 * Posts the rules in the request channel (where the button is) once a month.
 * Safe to call more often: it only posts on the first Monday after 12:00
 * SAST, and only once that month.
 */
export async function sendMaintenanceRulesPost(admin: Client, now = new Date()) {
  if (!isRulesPostTime(now)) return { sent: false, reason: "Not the first Monday after 12:00" };
  const { data: settings } = await getSettings(admin);
  if (settings && settings.maintenance_rules_post === false) return { sent: false, reason: "Turned off in settings" };
  const channel = settings?.maintenance_button_channel as string | null;
  const rules = (settings?.maintenance_rules as string | null)?.trim();
  if (!channel || !rules) return { sent: false, reason: "No request channel or no rules set" };
  const { data: last } = await lastDigest(admin, "rules_post");
  if (last?.sent_at && Date.now() - new Date(last.sent_at).getTime() < 20 * DAY_MS) return { sent: false, reason: "Already posted this month" };
  const res = await slack.postMessage({ channel, ...rulesPostMessage(rules) });
  if (!res.ok) throw new Error(`rules post: ${res.error}`);
  await logDigest(admin, { kind: "rules_post", channel, slack_ts: res.ts ?? null });
  return { sent: true };
}
