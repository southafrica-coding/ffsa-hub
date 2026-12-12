"use client";

import { useEffect } from "react";
import { registerHulcServiceWorker } from "./sw";

/** Registers the HULC service worker for one scope once the page has loaded. Renders nothing. */
export function HulcServiceWorker({ scope }: { scope: string }) {
  useEffect(() => {
    void registerHulcServiceWorker(scope);
  }, [scope]);
  return null;
}
