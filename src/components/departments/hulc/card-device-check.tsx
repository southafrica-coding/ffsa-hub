"use client";

/**
 * The PUBLIC connect card (/connect/hulc/<token>) has no signed-in user. If a host's HULC data
 * is on this phone ("hulc:user" stored), it is cleared: the host outbox, the "hulc*" storage
 * keys and the "hulc-" caches (clearHulcData scope "user"). The card's own public queue
 * (HULC_CARD_OUTBOX_DB: no token, no user, 24 h at most) is KEPT, so an attendee's queued card
 * still sends. Renders nothing.
 */
import { useEffect } from "react";
import { clearHulcData } from "./clear-data";
import { HULC_USER_KEY, type ClearFn } from "./session-binding";

/** Clears a host's data on the card page; true when it did. Never throws. */
export async function clearHostDataOnCard({
  storage,
  clear,
}: {
  storage: Pick<Storage, "getItem"> | null | undefined;
  clear: ClearFn;
}): Promise<boolean> {
  let stored: string | null = null;
  try {
    stored = storage?.getItem(HULC_USER_KEY) ?? null;
  } catch {
    return false;
  }
  if (!stored) return false;
  try {
    await clear({ reason: "public_page", scope: "user" });
  } catch {
    // clearHulcData never throws; an injected one might.
  }
  return true;
}

function browserStorage(): Pick<Storage, "getItem"> | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function HulcCardDeviceCheck({
  storage,
  clear,
}: {
  /** Injected in tests. Defaults to window.localStorage. */
  storage?: Pick<Storage, "getItem"> | null;
  /** Injected in tests. Defaults to clearHulcData with the browser's pieces. */
  clear?: ClearFn;
}) {
  useEffect(() => {
    void clearHostDataOnCard({
      storage: storage === undefined ? browserStorage() : storage,
      clear: clear ?? ((args) => clearHulcData(args)),
    });
  }, [storage, clear]);
  return null;
}
