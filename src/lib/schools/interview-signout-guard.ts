import { countUnsyncedDrafts, type DraftStorage } from "@/lib/schools/interview-autosave";

/**
 * Sign-out is a plain form POST. Before it goes, say if interview notes on this
 * browser never reached the Hub. Nothing is deleted: the copies stay on the
 * device (a lapsed sign-in is exactly when they are the only copy), expire
 * after 14 days, and are restored next time the reviewer opens that applicant.
 * Returns true when the sign-out may go ahead.
 */
export function confirmSignOutWithDrafts(
  storage: DraftStorage | null | undefined,
  confirmFn: (message: string) => boolean,
  now: number = Date.now()
): boolean {
  const n = countUnsyncedDrafts(storage, now);
  if (n === 0) return true;
  const what = n === 1 ? "1 set of interview notes hasn't" : `${n} sets of interview notes haven't`;
  return confirmFn(
    `${what} reached the Hub yet. They stay on this device and come back when you open the applicant again. Sign out anyway?`
  );
}

export function guardSignOut(event: { preventDefault: () => void }): void {
  if (typeof window === "undefined") return;
  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  if (!confirmSignOutWithDrafts(storage, (m) => window.confirm(m))) event.preventDefault();
}
