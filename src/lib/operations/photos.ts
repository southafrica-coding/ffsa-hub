import "server-only";
// Operations — room and request photos (migration 466). The 'ops-photos'
// bucket is private with no storage policies: every read, upload and
// removal first touches the ops_photos row AS THE USER (RLS decides), and
// only then uses the service role on the file. Request photos from the
// Slack form are written by the intake, which already runs as the service
// role (storeRequestPhoto).

import { createAdminClient } from "@/lib/supabase/admin";
import { addPhoto, deletePhoto, getPhoto } from "@/services/operations";
import { detectImage, MAX_PHOTO_BYTES, PHOTO_BUCKET, SIGNED_PHOTO_TTL } from "./photo-types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type PhotoResult = { ok: true; id: string } | { ok: false; status: number; error: string };

/** A photo uploaded on a room's page, by the person signed in. */
export async function uploadRoomPhoto(
  supabase: Client,
  input: { roomId: string; bytes: Uint8Array; caption: string | null; actor: { userId: string; name: string | null } }
): Promise<PhotoResult> {
  if (input.bytes.byteLength === 0) return { ok: false, status: 400, error: "Choose a photo" };
  if (input.bytes.byteLength > MAX_PHOTO_BYTES) return { ok: false, status: 400, error: "That photo is over 10 MB. Try a smaller one." };
  const kind = detectImage(input.bytes);
  if (!kind) return { ok: false, status: 400, error: "That isn't a photo the Hub can keep (JPEG, PNG, WebP or HEIC)." };

  const id = crypto.randomUUID();
  const path = `${id}.${kind.ext}`;
  // The row first, as the user: RLS says whether they may add a photo here.
  const { error: rowErr } = await addPhoto(supabase, {
    id, room_id: input.roomId, item_id: null, path, content_type: kind.type,
    caption: input.caption, source: "upload", taken_by_user_id: input.actor.userId, taken_by_name: input.actor.name,
  });
  if (rowErr) return { ok: false, status: /row-level security|42501/.test(rowErr.message) ? 403 : 500, error: rowErr.message };

  const { error: upErr } = await createAdminClient().storage.from(PHOTO_BUCKET).upload(path, input.bytes, { contentType: kind.type, upsert: false });
  if (upErr) {
    await deletePhoto(supabase, id); // the uploader may remove their own row
    return { ok: false, status: 500, error: "The photo didn't save. Try again." };
  }
  return { ok: true, id };
}

/** A copy of a photo sent with a Slack request, kept on the request. It shows on whichever room the
 *  request is in, so moving the request moves its photos. Service role only (the intake). */
export async function storeRequestPhoto(
  admin: Client,
  input: { itemId: string; bytes: Uint8Array; takenByName: string | null }
): Promise<PhotoResult> {
  if (input.bytes.byteLength === 0 || input.bytes.byteLength > MAX_PHOTO_BYTES) return { ok: false, status: 400, error: "Photo too big or empty" };
  const kind = detectImage(input.bytes);
  if (!kind) return { ok: false, status: 400, error: "Not a photo" };
  const id = crypto.randomUUID();
  const path = `${id}.${kind.ext}`;
  const { error: upErr } = await admin.storage.from(PHOTO_BUCKET).upload(path, input.bytes, { contentType: kind.type, upsert: false });
  if (upErr) return { ok: false, status: 500, error: upErr.message };
  const { error } = await addPhoto(admin, {
    id, room_id: null, item_id: input.itemId, path, content_type: kind.type,
    caption: null, source: "request", taken_by_user_id: null, taken_by_name: input.takenByName,
  });
  if (error) {
    await admin.storage.from(PHOTO_BUCKET).remove([path]);
    return { ok: false, status: 500, error: error.message };
  }
  return { ok: true, id };
}

/** A short-lived link to a photo the user may see, or null. */
export async function signPhoto(supabase: Client, id: string): Promise<string | null> {
  const { data: row } = await getPhoto(supabase, id); // RLS: only if they may see it
  if (!row) return null;
  const { data } = await createAdminClient().storage.from(PHOTO_BUCKET).createSignedUrl(row.path, SIGNED_PHOTO_TTL);
  return data?.signedUrl ?? null;
}

/** Remove a photo: the person who uploaded it, or an admin (RLS on the row). */
export async function removePhoto(supabase: Client, id: string): Promise<PhotoResult> {
  const { data: row } = await getPhoto(supabase, id);
  if (!row) return { ok: false, status: 404, error: "Not found" };
  const { data: gone, error } = await deletePhoto(supabase, id);
  if (error) return { ok: false, status: 500, error: error.message };
  if (!gone?.length) return { ok: false, status: 403, error: "Only the person who added a photo, or an admin, can remove it" };
  await createAdminClient().storage.from(PHOTO_BUCKET).remove([row.path]);
  return { ok: true, id };
}
