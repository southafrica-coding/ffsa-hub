import { describe, expect, it } from "vitest";
import { OPEN_LEDE } from "./copy";

describe("open form intro", () => {
  it("is Hub UI's agreed line", () => {
    expect(OPEN_LEDE).toBe("How did this Sunday go for your team? It takes about two minutes, and the pastors read every one.");
  });
});
