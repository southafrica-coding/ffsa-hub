import { describe, expect, it } from "vitest";
import { isMissingRelation } from "./access";

describe("isMissingRelation: only 486's own tables count as 'not set up'", () => {
  it("is true for a missing ops_access_* table", () => {
    expect(isMissingRelation({ code: "42P01", message: 'relation "public.ops_access_groups" does not exist' })).toBe(true);
    expect(isMissingRelation({ code: "PGRST205", message: "Could not find the table 'public.ops_access_members' in the schema cache" })).toBe(true);
    expect(isMissingRelation({ message: 'relation "ops_access_failed_lockups" does not exist' })).toBe(true);
  });

  it("is false for anything else", () => {
    expect(isMissingRelation(null)).toBe(false);
    expect(isMissingRelation({ code: "42P01", message: 'relation "public.users" does not exist' })).toBe(false);
    expect(isMissingRelation({ code: "PGRST205", message: "Could not find the table 'public.staff_ministries' in the schema cache" })).toBe(false);
    expect(isMissingRelation({ code: "42703", message: 'column ops_access_members.walkthrough_by does not exist' })).toBe(false);
    expect(isMissingRelation({ code: "42501", message: "permission denied for table ops_access_members" })).toBe(false);
    expect(isMissingRelation({ message: "function public.ops_access_alarm_allowed(uuid) does not exist" })).toBe(false);
  });
});
