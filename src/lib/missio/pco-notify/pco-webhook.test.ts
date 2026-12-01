import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parsePcoDeliveries, verifyPcoAuthenticity } from "./pco-webhook";

const SECRET = "test-secret-not-real";
const sign = (body: string) => createHmac("sha256", SECRET).update(body).digest("hex");

const delivery = (id: string, name: string, planId: string) =>
  JSON.stringify({
    data: [{ id, type: "EventDelivery", attributes: { name, attempt: 1, payload: JSON.stringify({ data: { type: "Plan", id: planId } }) } }],
  });

describe("verifyPcoAuthenticity", () => {
  it("accepts the right HMAC only", () => {
    const body = delivery("d1", "services.v2.events.plan.updated", "800000001");
    expect(verifyPcoAuthenticity(body, sign(body), SECRET)).toBe(true);
    expect(verifyPcoAuthenticity(body, sign(body).toUpperCase(), SECRET)).toBe(true);
    expect(verifyPcoAuthenticity(body + " ", sign(body), SECRET)).toBe(false);
    expect(verifyPcoAuthenticity(body, "00", SECRET)).toBe(false);
    expect(verifyPcoAuthenticity(body, null, SECRET)).toBe(false);
    expect(verifyPcoAuthenticity(body, sign(body), null)).toBe(false);
  });
});

describe("parsePcoDeliveries", () => {
  it("reads the delivery id, event and plan id", () => {
    expect(parsePcoDeliveries(delivery("d1", "services.v2.events.plan.updated", "800000001"))).toEqual([
      { deliveryId: "d1", eventName: "services.v2.events.plan.updated", planId: "800000001", relevant: true },
    ]);
  });
  it("marks other events irrelevant and drops junk", () => {
    expect(parsePcoDeliveries(delivery("d2", "services.v2.events.song.updated", "1"))[0].relevant).toBe(false);
    expect(parsePcoDeliveries(delivery("d3", "services.v2.events.plan.updated", "abc"))[0].planId).toBeNull();
    expect(parsePcoDeliveries(delivery("d4", "Bad Name!", "1"))).toEqual([]);
    expect(parsePcoDeliveries("not json")).toEqual([]);
  });
});
