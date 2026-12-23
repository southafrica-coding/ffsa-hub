// Whether Home offers Departments. The shortcut is hidden when
// GET /api/departments 404s (feature not on this Hub yet) or the caller
// cannot open the list. The last answer is remembered per person so the
// row doesn't pop in late, or linger, when the phone is offline.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";

import { useSession } from "@/auth/session-provider";
import { ApiError } from "@/lib/api";
import { apiFetch } from "@/lib/api-client";

import { getDepartments } from "./api";

export const availabilityFlagKey = (userId: string) => `ffsa.departments.available.v1:${userId}`;

type Answer = { userId: string; value: boolean | null; fresh: boolean };

function isLive(err: unknown): boolean | null {
  if (err instanceof ApiError && (err.status === 404 || err.kind === "forbidden" || err.status === 403)) return false;
  return null;
}

export function useDepartmentsShortcut(): boolean {
  const { session } = useSession();
  const userId = session?.user?.id ?? null;
  const [answer, setAnswer] = useState<Answer | null>(null);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    const key = availabilityFlagKey(userId);
    void AsyncStorage.getItem(key)
      .then((saved) => {
        if (alive && saved !== null) {
          setAnswer((prev) => (prev?.userId === userId && prev.fresh ? prev : { userId, value: saved === "1", fresh: false }));
        }
      })
      .catch(() => {});
    getDepartments(apiFetch).then(
      () => {
        if (!alive) return;
        setAnswer({ userId, value: true, fresh: true });
        void AsyncStorage.setItem(key, "1").catch(() => {});
      },
      (err: unknown) => {
        if (!alive) return;
        const live = isLive(err);
        if (live === false) {
          setAnswer({ userId, value: false, fresh: true });
          void AsyncStorage.setItem(key, "0").catch(() => {});
          return;
        }
        setAnswer((prev) => (prev?.userId === userId && prev.value !== null ? prev : { userId, value: null, fresh: false }));
      },
    );
    return () => {
      alive = false;
    };
  }, [userId]);

  const mine = answer?.userId === userId ? answer : null;
  return mine?.value === true;
}
