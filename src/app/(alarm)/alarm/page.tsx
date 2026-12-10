import { QuickAlarm, QuickAlarmFrame, QuickNoAccess, QuickNotice } from "@/components/departments/access/quick-alarm";
import { resolveAccessMode } from "@/lib/operations/building-access/context";
import { requireSignedIn, sessionClient } from "@/lib/operations/building-access/session";

export const dynamic = "force-dynamic";

/**
 * /alarm: signed in (middleware + requireSignedIn), then the SAME
 * resolveAccessMode the OPS alarm tab uses (alarm: true → one live state
 * read on open, only for someone alarm-allowed, inside the read budget).
 * No access is a page, not a 404, so a phone shortcut says why.
 */
export default async function AlarmPage() {
  const user = await requireSignedIn("/alarm");
  const supabase = await sessionClient();
  const mode = await resolveAccessMode(supabase, user.id, process.env, { alarm: true });
  if (mode.mode === "no_access") {
    return (
      <QuickAlarmFrame>
        <QuickNoAccess />
      </QuickAlarmFrame>
    );
  }
  if (mode.mode === "not_set_up") {
    return (
      <QuickAlarmFrame>
        <QuickNotice testId="alarm-not-set-up" title="Not set up yet">
          <p>Building access isn&apos;t live in the Hub yet. Use the keypad.</p>
        </QuickNotice>
      </QuickAlarmFrame>
    );
  }
  return <QuickAlarm mode={mode.mode} initial={mode.mode === "demo" ? mode.seed : mode.snapshot} />;
}
