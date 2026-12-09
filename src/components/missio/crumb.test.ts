import { describe, expect, it } from "vitest";
import { missioCrumbLabel } from "./crumb";

describe("Missio breadcrumb", () => {
  it("maps each route to its section, including nested pages", () => {
    expect(missioCrumbLabel("/missio")).toBe("Home");
    expect(missioCrumbLabel("/missio/people")).toBe("People");
    expect(missioCrumbLabel("/missio/people/person-theo")).toBe("People");
    expect(missioCrumbLabel("/missio/house-churches")).toBe("House churches");
    expect(missioCrumbLabel("/missio/house-churches/house-2")).toBe("House churches");
    expect(missioCrumbLabel("/missio/house-churches/review")).toBe("House churches");
    expect(missioCrumbLabel("/missio/follow-up")).toBe("Follow-up");
    expect(missioCrumbLabel("/missio/follow-up/r_1")).toBe("Follow-up");
    expect(missioCrumbLabel("/missio/follow-up?stage=joined")).toBe("Follow-up");
    expect(missioCrumbLabel("/missio/sundays")).toBe("Sundays");
    expect(missioCrumbLabel("/missio/sundays/team/7652627")).toBe("Sundays");
    expect(missioCrumbLabel("/missio/sundays/run-sheet")).toBe("Sundays");
    expect(missioCrumbLabel("/missio/sundays/volunteers/form")).toBe("Sundays");
    expect(missioCrumbLabel("/missio/sundays/feedback")).toBe("Sundays");
    expect(missioCrumbLabel("/serve/missio/preview/pastor")).toBe("Sundays");
    expect(missioCrumbLabel("/missio/calendar")).toBe("Calendar");
    expect(missioCrumbLabel("/missio/finance")).toBe("Finance");
    expect(missioCrumbLabel("/missio/whatsapp")).toBe("WhatsApp");
    expect(missioCrumbLabel("/missio/whatsapp/thread-1")).toBe("WhatsApp");
    expect(missioCrumbLabel("/missio/house-churches/feedback")).toBe("House churches");
    expect(missioCrumbLabel("/missio/house-churches/form")).toBe("House churches");
    expect(missioCrumbLabel("/dashboard")).toBe("Home");
  });
});
