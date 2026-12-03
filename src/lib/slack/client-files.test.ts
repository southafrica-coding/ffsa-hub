import { describe, expect, it } from "vitest";
import { isSlackFileUrl } from "./client";

describe("isSlackFileUrl", () => {
  it("takes Slack's own file host over https", () => {
    expect(isSlackFileUrl("https://files.slack.com/files-pri/T1-F1/photo.jpg")).toBe(true);
  });

  it("refuses anything that would send the bot token elsewhere", () => {
    for (const url of [
      "http://files.slack.com/files-pri/T1-F1/photo.jpg",
      "https://files.slack.com.evil.example/x.jpg",
      "https://evil.example/files.slack.com/x.jpg",
      "https://user:pw@files.slack.com/x.jpg",
      "https://files.slack.com:8443/x.jpg",
      "https://slack.com/x.jpg",
      "not a url",
    ]) {
      expect(isSlackFileUrl(url)).toBe(false);
    }
  });
});
