import type { Metadata, Viewport } from "next";
import { ALARM_APP_TITLE, ALARM_MANIFEST, ALARM_THEME, ALARM_TOUCH_ICON } from "./app-meta";

// r10: /alarm is its own little home-screen app. Only this segment gets the
// manifest and Apple web-app tags; the rest of the Hub is unchanged (there
// is no global manifest). No Hub shell here: just the page.

export const metadata: Metadata = {
  title: { absolute: ALARM_APP_TITLE },
  applicationName: ALARM_APP_TITLE,
  manifest: ALARM_MANIFEST,
  appleWebApp: { capable: true, title: ALARM_APP_TITLE, statusBarStyle: "black" },
  icons: { apple: [{ url: ALARM_TOUCH_ICON, sizes: "180x180", type: "image/png" }] },
  robots: { index: false, follow: false },
  // Next emits mobile-web-app-capable; older iOS still reads the Apple name.
  other: { "apple-mobile-web-app-capable": "yes" },
};

export const viewport: Viewport = {
  themeColor: ALARM_THEME,
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function AlarmLayout({ children }: { children: React.ReactNode }) {
  return children;
}
