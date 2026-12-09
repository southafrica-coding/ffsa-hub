import { describe, expect, it } from "vitest";
import { defaultOgCard } from "@/lib/og/default-card";
import { readerShareCard } from "./reader-share";

describe("readerShareCard", () => {
  it("is the generic branded default card, with no product name", async () => {
    const [card, generic] = await Promise.all([readerShareCard(), defaultOgCard()]);
    expect(Buffer.from(await card.arrayBuffer())).toEqual(
      Buffer.from(await generic.arrayBuffer())
    );
  }, 30_000);
});
