import { HubShell } from "@/components/hub-shell";
import { HulcSignOutWatch } from "@/components/departments/hulc/signout-watch";
import { departmentsForShell } from "@/lib/departments/load";
import { getSidebarAccess } from "@/lib/sidebar-access";
import { getShellProfile } from "@/lib/user-initials";
import { getRequestViewer } from "@/lib/viewer-cache";
import { hasEquipmentAccess } from "@/services/equipment";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const viewer = await getRequestViewer();
  const supabase = viewer.supabase;
  const known = viewer.user ? { userId: viewer.user.id, active: viewer.active } : undefined;
  const [
    { userRoles, roleNames, permittedModules, staffSignals, menuLoadFailed },
    { initials, colorScheme },
    equipmentStaff,
    departments,
  ] = await Promise.all([
    getSidebarAccess(supabase, known),
    getShellProfile(supabase, viewer.user ?? undefined),
    hasEquipmentAccess(supabase).catch(() => false),
    departmentsForShell(supabase),
  ]);

  return (
    <HubShell
      userRoles={userRoles}
      roleNames={roleNames}
      staffSignals={staffSignals}
      permittedModules={permittedModules}
      menuLoadFailed={menuLoadFailed}
      initials={initials}
      colorScheme={colorScheme}
      departments={departments}
      equipmentStaff={equipmentStaff}
      variant="staff"
    >
      <HulcSignOutWatch />
      {children}
    </HubShell>
  );
}
