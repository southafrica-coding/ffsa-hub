import { describe, expect, it } from "vitest";
import { SUNDAY_FEEDBACK_TEAM_KINDS } from "../teams";
import { teamFromParam } from "./team-param";

describe("teamFromParam (the reminder link's &team=)", () => {
  it.each(SUNDAY_FEEDBACK_TEAM_KINDS)("accepts the team key %s", (key) => {
    expect(teamFromParam(key)).toBe(key);
    expect(teamFromParam([key])).toBe(key);
  });

  it.each([
    undefined,
    null,
    "",
    "nope",
    "WORSHIP",
    "Worship",
    " worship",
    "worship ",
    "worship,host",
    "worship&team=host",
    "__proto__",
    "constructor",
    "toString",
    "0",
    "<script>",
    "../worship",
    ["a", "worship"],
    ["worship", "host"],
    [],
  ])("ignores %j", (value) => {
    expect(teamFromParam(value as string | string[] | undefined)).toBe("");
  });
});
