/** EXAMPLE run sheet for tests and local previews. Fake titles and names only. */
import type { RunSheet, RunSheetItem } from "@/lib/missio/serve-join/pco-plan-items";

const min = (n: number) => n * 60;

function item(
  id: string,
  title: string,
  servicePosition: RunSheetItem["servicePosition"],
  lengthSeconds: number | null,
  extra: Partial<RunSheetItem> = {}
): RunSheetItem {
  return { id, kind: "item", title, description: null, lengthSeconds, servicePosition, song: null, notes: [], ...extra };
}

const header = (id: string, title: string, servicePosition: RunSheetItem["servicePosition"] = "during"): RunSheetItem =>
  item(id, title, servicePosition, null, { kind: "header" });

const song = (id: string, title: string, key: string, length: number, arrangementName: string, author: string | null) =>
  item(id, title, "during", min(length), { kind: "song", song: { key, arrangementName, author } });

export const EXAMPLE_RUN_SHEET: RunSheet = {
  fetchedAt: "2026-12-02T12:37:00Z",
  plan: {
    pcoPlanId: "example-plan",
    serviceDate: "2026-12-06",
    title: "Sunday Gathering",
    seriesTitle: "The Way of Jesus",
    startsAt: "2026-12-06T07:00:00Z",
    updatedAt: "2026-12-02T09:05:00Z",
    notes: [
      { category: "Rooms", content: "Hall A · Welcome desk" },
      { category: "Rows", content: "18" },
      { category: "Service", content: "Communion is next week, not this Sunday. Keep the welcome short." },
      { category: "Band", content: "New arrangement of Steady Light — start quieter than usual." },
    ],
    times: [
      { kind: "other", name: "Setup", startsAt: "2026-12-05T12:00:00Z", endsAt: "2026-12-05T13:30:00Z" },
      { kind: "rehearsal", name: "Rehearsal", startsAt: "2026-12-05T13:30:00Z", endsAt: "2026-12-05T15:00:00Z" },
      { kind: "service", name: "Service", startsAt: "2026-12-06T07:00:00Z", endsAt: "2026-12-06T08:30:00Z" },
    ],
  },
  items: [
    item("pre-1", "Sound check", "pre", min(30), { notes: [{ category: "Point person", content: "Example sound lead" }] }),
    item("pre-2", "Doors and welcome team", "pre", min(15), { notes: [{ category: "Location", content: "Front doors" }] }),
    header("h-1", "Welcome"),
    item("d-1", "Welcome and notices", "during", min(3)),
    header("h-2", "Worship"),
    song("s-1", "Come Alive", "G", 5, "Standard", "Morgan B."),
    song("s-2", "Steady Light", "D", 4, "Sunday arrangement", null),
    item("d-2", "Prayer", "during", min(3)),
    song("s-3", "All We Have", "A", 5, "Example Songs", null),
    header("h-3", "Word"),
    item("d-3", "Scripture reading", "during", null, { description: "Luke 15. Example passage." }),
    item("d-4", "Teaching", "during", min(28), { notes: [{ category: "Notes", content: "Slides from the series deck." }] }),
    header("h-4", "Response"),
    song("s-4", "Keep Us Near", "E", 4, "Standard", null),
    item("d-5", "Closing blessing", "during", min(2)),
    item("post-1", "Prayer team available", "post", min(15)),
    item("post-2", "Pack down", "post", min(20)),
  ],
};
