import { describe, expect, it } from "vitest";
import { toConnectBody, validateConnect } from "./validate";
import { EMPTY_CONNECT_DRAFT, type ConnectDraft } from "./types";

function draft(overrides: Partial<ConnectDraft> = {}): ConnectDraft {
  return {
    ...EMPTY_CONNECT_DRAFT,
    name: "Lerato Mokoena",
    phone: "082 555 0142",
    visitType: "first_time",
    area: "Grimbeek Park",
    wantsHouseChurch: "yes",
    knowsSomeone: "no",
    ageRange: "25_34",
    lifeStage: "university",
    heardAbout: "friend_family",
    baptized: "yes",
    ...overrides,
  };
}

describe("connect card validation", () => {
  it("accepts a short card and always sends an empty honeypot", () => {
    expect(validateConnect(draft())).toEqual({});
    expect(toConnectBody(draft({ email: "  ", prayerRequest: "  " }))).toEqual({
      name: "Lerato Mokoena",
      phone: "082 555 0142",
      visitType: "first_time",
      area: "Grimbeek Park",
      wantsHouseChurch: true,
      knowsSomeone: false,
      knowsSomeoneNames: null,
      ageRange: "25_34",
      lifeStage: "university",
      lifeStageOther: null,
      heardAbout: "friend_family",
      heardAboutOther: null,
      baptized: true,
      baptismInterest: null,
      wantsPrayer: false,
      website: "",
    });
  });

  it("keeps optional email and a prayer request when they are filled in", () => {
    const body = toConnectBody(
      draft({
        email: " lerato@example.com ",
        prayerRequest: " My mother is unwell. ",
      })
    );
    expect(body.email).toBe("lerato@example.com");
    expect(body.prayerRequest).toBe("My mother is unwell.");
    expect(body.wantsPrayer).toBe(true);
    expect(body.website).toBe("");
  });

  it("reports each missing or oversized field", () => {
    const errors = validateConnect(
      draft({
        name: " A ",
        phone: "12",
        email: "not-an-email",
        visitType: "",
        area: "",
        wantsHouseChurch: "",
        ageRange: "",
        lifeStage: "",
        heardAbout: "",
        baptized: "",
        prayerRequest: "y".repeat(1001),
      })
    );
    expect(errors.name).toMatch(/name/);
    expect(errors.phone).toMatch(/phone/);
    expect(errors.email).toMatch(/email/);
    expect(errors.visitType).toBe("Choose one.");
    expect(errors.area).toBe("Enter the area you live in.");
    expect(errors.wantsHouseChurch).toBe("Choose one.");
    expect(errors.ageRange).toBe("Choose a range.");
    expect(errors.lifeStage).toBe("Choose one.");
    expect(errors.heardAbout).toBe("Choose one.");
    expect(errors.baptized).toBe("Choose one.");
    expect(errors.prayerRequest).toMatch(/1,000/);
  });

  it("asks for a name when the field is blank", () => {
    expect(validateConnect(draft({ name: "  " })).name).toBe("Enter your name.");
    expect(validateConnect(draft({ phone: "   " })).phone).toBe("Enter a phone number.");
  });

  it("requires Who? when they know someone, and sends null names otherwise", () => {
    expect(validateConnect(draft({ knowsSomeone: "yes", knowsSomeoneNames: "  " })).knowsSomeoneNames).toBe(
      "Enter a name."
    );
    const yes = toConnectBody(draft({ knowsSomeone: "yes", knowsSomeoneNames: " Thabo, North house " }));
    expect(yes.knowsSomeone).toBe(true);
    expect(yes.knowsSomeoneNames).toBe("Thabo, North house");

    const no = toConnectBody(draft({ knowsSomeone: "no", knowsSomeoneNames: "Thabo should be cleared" }));
    expect(no.knowsSomeone).toBe(false);
    expect(no.knowsSomeoneNames).toBeNull();

    const skipped = toConnectBody(draft({ knowsSomeone: "", knowsSomeoneNames: "leftover" }));
    expect(skipped.knowsSomeone).toBeNull();
    expect(skipped.knowsSomeoneNames).toBeNull();
  });

  it("requires Please tell us when life stage is Other, and sends null otherwise", () => {
    expect(validateConnect(draft({ lifeStage: "other", lifeStageOther: "  " })).lifeStageOther).toBe("Please tell us.");
    const other = toConnectBody(draft({ lifeStage: "other", lifeStageOther: " Gap year " }));
    expect(other.lifeStage).toBe("other");
    expect(other.lifeStageOther).toBe("Gap year");

    const working = toConnectBody(draft({ lifeStage: "working", lifeStageOther: "should clear" }));
    expect(working.lifeStage).toBe("working");
    expect(working.lifeStageOther).toBeNull();
  });

  it("requires Please tell us when how they heard is Other, and sends null otherwise", () => {
    expect(validateConnect(draft({ heardAbout: "other", heardAboutOther: "" })).heardAboutOther).toBe("Please tell us.");
    const other = toConnectBody(draft({ heardAbout: "other", heardAboutOther: " A poster " }));
    expect(other.heardAbout).toBe("other");
    expect(other.heardAboutOther).toBe("A poster");

    const social = toConnectBody(draft({ heardAbout: "social", heardAboutOther: "should clear" }));
    expect(social.heardAbout).toBe("social");
    expect(social.heardAboutOther).toBeNull();

    const blank = toConnectBody(
      draft({
        lifeStage: "",
        lifeStageOther: "Gap year",
        heardAbout: "",
        heardAboutOther: "A poster",
      })
    );
    expect(blank.lifeStageOther).toBeNull();
    expect(blank.heardAboutOther).toBeNull();
  });

  it("requires baptism interest when they are not baptised, and sends null when they are", () => {
    expect(validateConnect(draft({ baptized: "no", baptismInterest: "" })).baptismInterest).toBe("Choose one.");
    const no = toConnectBody(draft({ baptized: "no", baptismInterest: "maybe" }));
    expect(no.baptized).toBe(false);
    expect(no.baptismInterest).toBe("maybe");

    const yes = toConnectBody(draft({ baptized: "yes", baptismInterest: "yes" }));
    expect(yes.baptized).toBe(true);
    expect(yes.baptismInterest).toBeNull();
  });
});
