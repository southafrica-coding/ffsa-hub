import { requireActiveWaveBUser } from "@/lib/lms-wave-b/auth";
import { loadMyProgress } from "@/lib/lms-wave-b/progress";
import { waveBResultToResponse } from "@/app/api/lms/_lib/wave-b-server";

export async function GET(request: Request) {
  void request;
  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const result = await loadMyProgress(auth.supabase, auth.userId);
  return waveBResultToResponse(result, "student progress");
}
