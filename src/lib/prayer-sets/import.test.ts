import { describe, expect, it } from "vitest";
import { csvToImportRows, importRowToPersonInput, normaliseLevel, normalisePositions } from "./import";

const ids = new Set(["worship_leader", "vocals", "acoustic", "keys", "bass_guitar", "cajon", "md", "violin"]);

describe("MASTER sheet import", () => {
  it("maps the sheet's level words", () => {
    expect(normaliseLevel("Prayer sets")).toBe("prayer_set");
    expect(normaliseLevel("Ministry Nights")).toBe("ministry_night");
    expect(normaliseLevel("Devo sets")).toBe("devo");
    expect(normaliseLevel("Events")).toBe("event");
    expect(normaliseLevel("")).toBeNull();
    expect(normaliseLevel("Superstar")).toBe("invalid");
  });

  it("maps position words and reports unknown ones", () => {
    expect(normalisePositions("WL; Vocals | Piano / Keys, Strings, Drums", ids)).toEqual({
      ids: ["worship_leader", "vocals", "keys", "violin"],
      unknown: ["Drums"],
    });
  });

  it("reads CSV with loose headers and quoted cells", () => {
    const csv = 'Name,Email,Level,Roles,Team,In PCO,Ignored\r\n"Scholtz, Jaden",jaden@example.com,Events,"WL, Keys",Blue Tue,yes,x\r\nLizaan,,Prayer sets,Vocals,,no,\r\n';
    const { rows } = csvToImportRows(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ display_name: "Scholtz, Jaden", email: "jaden@example.com", evaluation_level: "Events" });
    const p = importRowToPersonInput(rows[0], ids);
    expect(p.ok && p.value).toMatchObject({
      display_name: "Scholtz, Jaden",
      evaluation_level: "event",
      cleared_positions: ["worship_leader", "keys"],
      current_team: "Blue Tue",
      in_pco: true,
    });
    expect(importRowToPersonInput({ display_name: "" }, ids).ok).toBe(false);
  });
});
