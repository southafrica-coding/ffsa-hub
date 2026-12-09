import { redirectSundaysOnlyFromMissio } from "./sundays-only-redirect";

/** Server layout used by /missio sections that a Sundays-only team leader should not stay on. */
export default async function MissioSundaysOnlyLayout({ children }: { children: React.ReactNode }) {
  await redirectSundaysOnlyFromMissio();
  return children;
}
