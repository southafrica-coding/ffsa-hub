import { describe, expect, it } from "vitest";
import { buildExportCsv, buildExportJson, buildExportMarkdown, type ExportInput } from "./export";

function input(): ExportInput {
  const positions = [
    { id: "worship_leader", label: "Worship Leader", is_optional: false, sort_order: 10 },
    { id: "vocals", label: "Vocals", is_optional: false, sort_order: 20 },
    { id: "keys", label: "Keys", is_optional: false, sort_order: 40 },
    { id: "violin", label: "Violin", is_optional: true, sort_order: 80 },
  ];
  const dates = [
    { id: "d1", set_date: "2027-01-12", weekday: "tue", colour: "blue" },
    { id: "d2", set_date: "2027-01-14", weekday: "thu", colour: "blue" },
  ];
  const slots = [
    { id: "s1", date_id: "d1", section: "leading", position_id: "worship_leader", slot_index: 1, person_id: "p1", is_open: false },
    { id: "s2", date_id: "d1", section: "leading", position_id: "vocals", slot_index: 1, person_id: "p2", is_open: false },
    { id: "s3", date_id: "d1", section: "leading", position_id: "vocals", slot_index: 2, person_id: null, is_open: true },
    { id: "s4", date_id: "d1", section: "band", position_id: "violin", slot_index: 1, person_id: null, is_open: true },
    { id: "s5", date_id: "d2", section: "band", position_id: "keys", slot_index: 1, person_id: "p3", is_open: false },
    { id: "s6", date_id: "d2", section: "leading", position_id: "worship_leader", slot_index: 1, person_id: "p1", is_open: false },
  ];
  const people = new Map([
    ["p1", { id: "p1", display_name: "Jaden", email: "jaden@example.com", pco_person_id: "123" }],
    ["p2", { id: "p2", display_name: "=HYPERLINK(1)", email: null, pco_person_id: null }],
    ["p3", { id: "p3", display_name: "Keys | Person", email: null, pco_person_id: null }],
  ]);
  return {
    rotation: { id: "r", name: "Q1 2027", start_date: "2027-01-12", end_date: "2027-02-05", week1_colour: "blue", status: "final", finalized_at: "2027-01-05T10:00:00.000Z" },
    dates,
    positions,
    slots,
    people,
    generatedAt: "2027-01-06T00:00:00.000Z",
  };
}

describe("AI handoff export", () => {
  it("CSV: date/colour/day/section/position/person; OPEN for gaps, blank for optional", () => {
    const csv = buildExportCsv(input());
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("date,colour,day,section,position,person");
    expect(lines).toContain("2027-01-12,blue,Tuesday,Worship Leading,Worship Leader,Jaden");
    expect(lines).toContain("2027-01-12,blue,Tuesday,Worship Leading,Vocals 2,OPEN");
    expect(lines).toContain("2027-01-12,blue,Tuesday,Band,Violin,");
    // Formula injection is neutralised.
    expect(lines).toContain("2027-01-12,blue,Tuesday,Worship Leading,Vocals 1,'=HYPERLINK(1)");
  });

  it("Markdown mirrors the Teams and By Date tabs", () => {
    const md = buildExportMarkdown(input());
    expect(md).toContain("# Q1 2027 (Final)");
    expect(md).toContain("## Teams");
    expect(md).toContain("### Tuesday (Blue)");
    expect(md).toContain("### Thursday (Blue) — Worship in the Word");
    expect(md).toContain("| Section | Position | 12 Jan |");
    expect(md).toContain("## By Date");
    expect(md).toContain("### Tue 12 Jan 2027 — Blue");
    expect(md).toContain("- Vocals 2: OPEN");
    expect(md).toContain("Keys \\| Person");
  });

  it("JSON is structured by team and by date, and carries no notes", () => {
    const json = buildExportJson(input());
    expect(json.teams.map((t) => t.key)).toEqual(["tue-blue", "thu-blue"]);
    expect(json.teams[1].worship_in_the_word).toBe(true);
    expect(json.by_date[0].cells[0]).toMatchObject({
      position_id: "worship_leader",
      person: { id: "p1", name: "Jaden", email: "jaden@example.com", pco_person_id: "123" },
    });
    expect(JSON.stringify(json)).not.toContain("carry_over_notes");
  });
});
