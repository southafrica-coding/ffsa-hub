// Native share sheet (iOS Share / Android Sharesheet). Used on events,
// bookings and Home announcements. Cancelling is not an error.

import { Share } from "react-native";

export type SharePayload = {
  title: string;
  message: string;
};

/** Open the system share sheet. Returns false if the person cancelled or sharing isn't available. */
export async function shareText({ title, message }: SharePayload): Promise<boolean> {
  try {
    const result = await Share.share({ title, message });
    return result.action === Share.sharedAction;
  } catch {
    return false;
  }
}
