import { NextResponse } from "next/server";
import { uploadRoomPhoto } from "@/lib/operations/photos";
import { MAX_PHOTO_BYTES } from "@/lib/operations/photo-types";
import { getRoom } from "@/services/operations";
import { UUID, hospitalityGuard } from "../../guard";

// POST /api/operations/rooms/[id]/photos — upload a photo onto a room's page
// (multipart: "photo", optional "caption"). JPEG, PNG, WebP or HEIC, up to
// 10 MB, checked from the file itself. Operations team and Hospitality.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await hospitalityGuard();
  if ("error" in g) return g.error;
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("photo");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a photo" }, { status: 400 });
  if (file.size > MAX_PHOTO_BYTES) return NextResponse.json({ error: "That photo is over 10 MB. Try a smaller one." }, { status: 400 });
  const captionRaw = form?.get("caption");
  const caption = typeof captionRaw === "string" && captionRaw.trim() ? captionRaw.trim().slice(0, 200) : null;

  const { data: room } = await getRoom(g.supabase, id);
  if (!room) return NextResponse.json({ error: "That room isn't on the base map" }, { status: 404 });

  const result = await uploadRoomPhoto(g.supabase, {
    roomId: id,
    bytes: new Uint8Array(await file.arrayBuffer()),
    caption,
    actor: { userId: g.user.id, name: g.name },
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ success: true, id: result.id });
}
