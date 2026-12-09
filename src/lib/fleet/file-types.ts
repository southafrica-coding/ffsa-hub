// The photo and document types Fleet accepts (the fleet-files bucket, migration 350).
// One list for the upload route, the file pickers and adding files to a saved
// inspection (Jack's review of #794), so they can't drift apart. Client-safe.

export const FLEET_FILE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif", "application/pdf"];

/** For an <input type="file" accept=…>. */
export const FLEET_FILE_ACCEPT = FLEET_FILE_TYPES.join(",");

export const isFleetFileType = (t: unknown): t is string => typeof t === "string" && FLEET_FILE_TYPES.includes(t);
