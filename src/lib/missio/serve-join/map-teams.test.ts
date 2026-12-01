import { describe, expect, it } from "vitest";
import { defaultServeFormConfig } from "@/lib/missio/serve-form-config";
import { mapWhatsAppServeTeams } from "./map-teams";

const config = defaultServeFormConfig();

describe("mapWhatsAppServeTeams", () => {
  it("keeps Form settings slugs and aliases fallback names", () => {
    expect(
      mapWhatsAppServeTeams(
        [
          { id: "tech-team", name: "Tech team" },
          { id: "fallback-production", name: "Production / tech" },
          { id: "fallback-welcome", name: "Welcome" },
          { id: "fallback-kids", name: "Kids" },
        ],
        config
      )
    ).toEqual({ teamIds: ["tech-team", "welcoming", "kids-church"], teamOther: null });
  });

  it("puts Worship / band and unknown typed names in team_other", () => {
    expect(
      mapWhatsAppServeTeams(
        [
          { id: "fallback-worship", name: "Worship / band" },
          { id: "fallback-production", name: "Production / tech" },
          { id: null, name: "Parking" },
        ],
        config
      )
    ).toEqual({ teamIds: ["tech-team"], teamOther: "Worship / band; Parking" });
  });

  it("maps Setup and set down by label", () => {
    expect(mapWhatsAppServeTeams([{ id: null, name: "Setup and set down" }], config)).toEqual({
      teamIds: ["setup-and-set-down"],
      teamOther: null,
    });
  });
});
