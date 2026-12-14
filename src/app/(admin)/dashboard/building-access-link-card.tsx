import Link from "next/link";

/**
 * A plain way into Building access (/operations/access) for access admins, who
 * need it whether or not they are on the access list themselves. The big Alarm
 * shortcut is only for list members with alarm control, so an admin without a
 * list row used to see nothing here. The server decides `show` (accessNavFor,
 * `isAdmin`); when it is false nothing is rendered at all. The page itself still
 * applies its own access rule: this link grants nothing.
 */
export function BuildingAccessLinkCard({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="px-5 pt-4 md:px-8">
      <Link
        href="/operations/access"
        data-testid="building-access-link"
        className="flex min-h-14 w-full min-w-0 items-center justify-between gap-4 border border-ink bg-bone px-5 py-3 text-ink no-underline hover:bg-bone-3"
      >
        <span className="min-w-0">
          <span className="block font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-[color:var(--text-secondary)]">
            Operations
          </span>
          <span className="mt-0.5 block text-[18px] font-semibold leading-tight">Building access</span>
          <span className="mt-0.5 block text-[14px] text-[color:var(--text-secondary)]">People, lockups and sign-offs</span>
        </span>
        <span aria-hidden className="shrink-0 text-[24px] leading-none">→</span>
      </Link>
    </div>
  );
}
