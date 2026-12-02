import { describe, expect, it } from "vitest";
import { ipBucketIdentity } from "./ip";

describe("ipBucketIdentity", () => {
  it("keeps IPv4 whole", () => {
    expect(ipBucketIdentity("203.0.113.9")).toBe("203.0.113.9");
  });
  it("keys IPv6 on its /64, however it is written", () => {
    const a = ipBucketIdentity("2001:db8:1:2:aaaa:bbbb:cccc:1");
    expect(a).toBe("2001:db8:1:2::/64");
    expect(ipBucketIdentity("2001:0DB8:0001:0002:ffff:ffff:ffff:ffff")).toBe(a);
    expect(ipBucketIdentity("2001:db8:1:2::9")).toBe(a);
    expect(ipBucketIdentity("2001:db8:1:3::1")).not.toBe(a);
    expect(ipBucketIdentity("::1")).toBe("0:0:0:0::/64");
  });
  it("treats an IPv4-mapped IPv6 address as that IPv4 client", () => {
    expect(ipBucketIdentity("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(ipBucketIdentity("::ffff:cb00:7109")).toBe("203.0.113.9");
  });
  it("leaves non-IPs alone", () => {
    expect(ipBucketIdentity("unknown")).toBe("unknown");
  });
});
