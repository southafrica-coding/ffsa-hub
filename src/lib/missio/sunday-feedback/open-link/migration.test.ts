import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUNDAY_FEEDBACK_TEAM_KINDS } from "../teams";

const root = path.resolve(__dirname, "../../../../../supabase");
const sql = readFileSync(path.join(root, "migrations/475_missio_sunday_feedback_open_link.sql"), "utf8");

describe("475 migration (open link)", () => {
  it("is the only 475, has a rollback, and touches only missio_sunday_feedback", () => {
    expect(readdirSync(path.join(root, "migrations")).filter((f) => f.startsWith("475_"))).toHaveLength(1);
    expect(readFileSync(path.join(root, "rollbacks/475_missio_sunday_feedback_open_link.sql"), "utf8")).toContain("source = 'open_link'");
    const tables = [...sql.matchAll(/ALTER TABLE public\.(\w+)/g)].map((m) => m[1]);
    expect(new Set(tables)).toEqual(new Set(["missio_sunday_feedback"]));
    expect(sql).not.toMatch(/GRANT|POLICY|DROP TABLE/);
  });

  it("allows exactly the nine team kinds and one open row per org + Sunday + team + name", () => {
    for (const kind of SUNDAY_FEEDBACK_TEAM_KINDS) expect(sql).toContain(`'${kind}'`);
    expect(sql).toMatch(/UNIQUE INDEX IF NOT EXISTS missio_sunday_feedback_open_link_key[\s\S]*\(org_id, service_date, team_kind, submitter_key\)[\s\S]*WHERE source = 'open_link'/);
  });
});
