import "server-only";
import type { DepartmentTargetOption } from "@/components/departments/l10/v2-types";

/**
 * Active departments a cascading message can be sent to, as { id, slug, name }.
 * No client endpoint returns department UUIDs (GET /api/departments returns a
 * bare DepartmentSummary[] without id), so the meeting page reads them on the
 * server with the viewer's session client. "Staff ministries are readable"
 * (126, restated in 538) lets any signed-in user read these rows.
 */
export async function loadCascadingTargets(supabase: unknown): Promise<DepartmentTargetOption[]> {
  const client = supabase as {
    from?: (table: string) => {
      select: (columns: string) => {
        eq: (column: string, value: boolean) => {
          order: (column: string, opts: { ascending: boolean }) => PromiseLike<{ data: unknown; error: unknown }>;
        };
      };
    };
  };
  if (typeof client?.from !== "function") return [];
  try {
    const res = await client
      .from("staff_ministries")
      .select("id, slug, name, is_active")
      .eq("is_active", true)
      .order("name", { ascending: true });
    if (res.error || !Array.isArray(res.data)) return [];
    return (res.data as Array<Record<string, unknown>>)
      .filter(
        (d) => typeof d.id === "string" && typeof d.slug === "string" && typeof d.name === "string" && d.is_active !== false
      )
      .map((d) => ({ id: d.id as string, slug: d.slug as string, name: d.name as string }));
  } catch {
    return [];
  }
}
