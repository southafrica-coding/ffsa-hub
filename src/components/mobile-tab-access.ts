import { canManagePrayerSets } from "@/components/prayer-sets/access";
import { isHulcFieldOnly } from "@/lib/departments/hulc-access";
import { loadCachedDepartmentsIndex } from "@/lib/departments/load";
import { getFinanceHubAccess } from "@/lib/finance-access";
import { canEditFinanceProjects, canReadFinanceXero } from "@/lib/finance/orgs";
import { getVisaAccess } from "@/lib/visas/access";
import { getRequestViewer } from "@/lib/viewer-cache";
import type { MobileTabAccess } from "@/components/mobile-tab-bar";

async function safe<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch {
    return fallback;
  }
}

/**
 * The viewer's access for the phone bottom tab bar, using the same checks the
 * destination pages use. Anything that fails to load stays closed, so the bar
 * never offers a tab whose page would refuse the viewer.
 */
export async function loadMobileTabAccess(): Promise<MobileTabAccess> {
  const viewer = await getRequestViewer();
  const supabase = viewer.supabase;
  const userId = viewer.user?.id;
  if (!userId) return { departments: [] };
  // No usable session client: keep every gated tab closed.
  if (typeof supabase?.from !== "function" || typeof supabase?.rpc !== "function") return { departments: [] };

  const [index, prayerScheduler, financeBudgets, visas] = await Promise.all([
    safe(() => loadCachedDepartmentsIndex(supabase), null),
    safe(() => canManagePrayerSets(supabase, userId), false),
    safe(async () => {
      const [{ fullFinance }, canEdit, canRead] = await Promise.all([
        getFinanceHubAccess(supabase, userId),
        canEditFinanceProjects(supabase, userId),
        canReadFinanceXero(supabase, userId),
      ]);
      return Boolean(fullFinance || canEdit || canRead);
    }, false),
    safe(async () => (await getVisaAccess(supabase, userId)).open === true, false),
  ]);

  const departments =
    index && index.kind === "ok"
      ? index.data.map((row) => ({
          slug: row.slug,
          detail: row.access.canSeeDepartmentDetail,
          budget: row.access.canSeeBudget,
          hulcFieldOnly: isHulcFieldOnly(row.access),
        }))
      : [];

  return { departments, prayerScheduler, financeBudgets, visas };
}
