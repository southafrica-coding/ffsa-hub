import "server-only";

import { AccessApp } from "@/components/departments/access/access-app";
import type { AccessScreen } from "@/components/departments/access/ui";
import { resolveAccessMode } from "@/lib/operations/building-access/context";
import { ACCESS_PAGE_BASE } from "@/lib/operations/building-access/paths";
import { requireSignedIn, sessionClient } from "@/lib/operations/building-access/session";
import { notFound } from "next/navigation";

/**
 * Every Building Access page (standalone at /operations/access, carved out
 * of #852). Signed in, then LIVE (486's tables, RLS) or DEMO (preview, or
 * the tables missing off production). Production without 486 says so
 * plainly. Who may see what is decided on the server (resolveAccessMode +
 * RLS) and re-checked on every POST.
 */
export async function renderAccess(screen: AccessScreen, rest = "", personId?: string) {
  const user = await requireSignedIn(`${ACCESS_PAGE_BASE}${rest}`);
  const supabase = await sessionClient();
  const mode = await resolveAccessMode(supabase, user.id, process.env, { entry: screen === "school", alarm: screen === "alarm" });
  if (mode.mode === "no_access") notFound();
  if (mode.mode === "not_set_up") {
    return (
      <div className="ffsa-screen px-5 py-8 md:px-8">
        <p className="masthead-context">Operations · Building access</p>
        <h1 className="mt-1 text-[22px] font-semibold normal-case tracking-normal text-ink">Not set up yet</h1>
        <p className="mt-2 max-w-prose text-[14px] text-[color:var(--text-secondary)]">
          Building access goes live once OPS has signed off the conditions and the checklist. Until then, keep using the paper list.
        </p>
      </div>
    );
  }
  const initial = mode.mode === "demo" ? mode.seed : mode.snapshot;
  return <AccessApp base={ACCESS_PAGE_BASE} mode={mode.mode} initial={initial} screen={screen} personId={personId} />;
}

export const idParam = (v: string) => (/^[A-Za-z0-9-]{1,80}$/.test(v) ? v : "");
