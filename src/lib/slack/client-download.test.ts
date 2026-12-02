import { describe, expect, it } from "vitest";
import { readResponseBody } from "./client";

describe("readResponseBody", () => {
  it("returns the body when it is under the cap", async () => {
    const res = new Response(Buffer.from("hello"), { headers: { "content-length": "5" } });
    expect((await readResponseBody(res, 20)).toString()).toBe("hello");
  });

  it("refuses a response whose Content-Length is already over the cap", async () => {
    const res = new Response(new Uint8Array(20), { headers: { "content-length": "20" } });
    await expect(readResponseBody(res, 10)).rejects.toThrow(/exceeds 10 bytes/);
  });

  it("stops reading a stream once it grows past the cap", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8));
        controller.enqueue(new Uint8Array(8));
        controller.close();
      },
    });
    const res = new Response(body);
    await expect(readResponseBody(res, 10)).rejects.toThrow(/exceeds 10 bytes/);
  });
});
