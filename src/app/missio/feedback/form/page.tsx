import { permanentRedirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** The editor now lives as a tab of House churches. */
export default function MissioFeedbackFormRedirect() {
  permanentRedirect("/missio/house-churches/form");
}
