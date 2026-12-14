// Plain, calm copy for failed requests in the Communications screens.
// The server's own `error` text is never shown to the user: it can be a raw
// database message. Map by HTTP status (and the action) to fixed copy instead.

export type CommsAction =
  | "unschedule"
  | "create-label"
  | "update-label"
  | "delete-label";

export const PERMISSION_COPY = "You don't have permission to do that.";
export const SIGNED_OUT_COPY = "You've been signed out. Sign in again to continue.";
export const NOT_FOUND_COPY = "That item no longer exists. Refresh and try again.";
export const GENERIC_COPY = "Something went wrong. Try again.";

/**
 * @param status HTTP status of the failed response, or 0 when the request
 *   never got a response (offline, network error).
 */
export function commsErrorCopy(status: number, action: CommsAction): string {
  if (status === 401) return SIGNED_OUT_COPY;
  if (status === 403) return PERMISSION_COPY;

  if (status === 404) return NOT_FOUND_COPY;

  if (status === 409) {
    switch (action) {
      case "unschedule":
        return "This email has already been sent, so it can't be unscheduled.";
      case "delete-label":
        return "This label is built in or still in use, so it can't be deleted. You can hide it instead.";
      default:
        return GENERIC_COPY;
    }
  }

  if (status === 400) {
    switch (action) {
      case "create-label":
        return "That label name can't be used. Try a different name.";
      case "update-label":
        return "That change couldn't be saved. Check the name or colour and try again.";
      default:
        return GENERIC_COPY;
    }
  }

  return GENERIC_COPY;
}

/** Read the HTTP status from a fetch that may have thrown (returns 0). */
export async function statusOf(
  request: Promise<Response>
): Promise<{ res: Response | null; status: number }> {
  try {
    const res = await request;
    return { res, status: res.status };
  } catch {
    return { res: null, status: 0 };
  }
}
