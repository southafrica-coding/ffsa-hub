import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RATING, aiRatingEnabled, rateByRules, rateRequest } from "./maintenance-urgency";
import { requestForm, sentView, TIMELINE_NOTE, urgencyLine } from "./maintenance";

// Made-up requests that follow Gideon's rules (1 Dec 2026). Never real request text.
const level = (issue: string, where: string | null = "B3") => rateByRules(issue, where)?.urgency ?? null;

describe("the fixed urgency rules", () => {
  it("Urgent: leaks, no water, dirty water, fire or gas smell, kitchen utilities, gates that won't secure", () => {
    expect(level("The toilet has been leaking for a while")).toBe("urgent");
    expect(level("Tap is dripping at the base")).toBe("urgent");
    expect(level("No water coming out of the taps")).toBe("urgent");
    expect(level("Water pressure is almost nothing in the whole block")).toBe("urgent");
    expect(level("Toilet flushes brown water")).toBe("urgent");
    expect(level("The kettle caught fire")).toBe("urgent");
    expect(level("It smells like gas outside")).toBe("urgent");
    expect(level("Out of gas, can't cook", "OG Kitchen")).toBe("urgent");
    expect(level("Power keeps tripping", "Container Kitchen")).toBe("urgent");
    expect(level("The gate isn't locking when it closes", "Pedestrian gate")).toBe("urgent");
  });

  it("ASAP: room utilities, shower head off, blocked sink, wasps, stuck gates, keypads, filters, washing machines", () => {
    expect(level("No power in our room")).toBe("asap");
    expect(level("No hot water since yesterday", "H block")).toBe("asap");
    expect(level("The shower head broke off the pipe")).toBe("asap");
    expect(level("Sink is blocked and won't drain")).toBe("asap");
    expect(level("Wasp nest above the stove", "OG Kitchen")).toBe("asap");
    expect(level("Gate is stuck and won't let me out", "Pedestrian gate")).toBe("asap");
    expect(level("The keypad outside doesn't work", "OG Kitchen gate / keypad")).toBe("asap");
    expect(level("Still no filtered water from the tap", "OG Kitchen")).toBe("asap");
    expect(level("Washing machine 2 won't spin", "LB Laundry Room")).toBe("asap");
  });

  it("This week and When you can", () => {
    expect(level("Bathroom light bulb is broken")).toBe("this_week");
    expect(level("The light keeps falling off", "OG Kitchen")).toBe("this_week");
    expect(level("Cupboard door hinge broke", "OG Kitchen")).toBe("this_week");
    expect(level("The bunk bed beam cracked")).toBe("this_week");
    expect(level("Curtain rod is falling down")).toBe("when_you_can");
  });

  it("a washing machine that leaks is a leak", () => {
    expect(level("Washing machine 5 is leaking", "OG Laundry Room")).toBe("urgent");
  });

  it("finds no rule for something new", () => {
    expect(rateByRules("The noticeboard needs new pins", "Auditorium")).toBeNull();
  });
});

describe("when no rule fits", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses This week while Claude's rating is switched off", async () => {
    vi.stubEnv("MAINT_AI_RATING_ENABLED", "");
    expect(aiRatingEnabled()).toBe(false);
    expect(await rateRequest("The noticeboard needs new pins", "Auditorium")).toEqual(DEFAULT_RATING);
  });
});

describe("what the person sees", () => {
  it("no longer asks how urgent it is", () => {
    expect(JSON.stringify(requestForm({ outOfHours: false, notice: "" }))).not.toContain("How urgent");
  });

  it("shows the level, the timeline and Gideon's note after sending", () => {
    const view = JSON.stringify(sentView(null, "asap"));
    expect(view).toContain("ASAP*: expect it within the next 2–4 days.");
    expect(view).toContain(TIMELINE_NOTE.slice(0, 40));
    expect(urgencyLine("urgent")).toBe("🔴 *Urgent*: expect it within the next 1–2 days.");
    expect(urgencyLine("when_you_can")).toBe("⚪ *When you can*: expect it as soon as the crew has availability.");
  });

  it("says the level is on its way when Claude is still rating it", () => {
    expect(JSON.stringify(sentView(null, null))).toContain("in a moment");
  });
});
