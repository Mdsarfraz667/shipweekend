import { describe, expect, it } from "vitest";
import { trustedProxyHops } from "@/config/env";
import { clientIp, UNKNOWN_CLIENT } from "@/lib/client-ip";

const from = (value?: string) => new Headers(value === undefined ? {} : { "x-forwarded-for": value });

describe("clientIp", () => {
  it("one proxy: takes the address that proxy added, not what the client wrote before it", () => {
    expect(clientIp(from("203.0.113.7"), 1)).toBe("203.0.113.7");
    expect(clientIp(from("1.1.1.1, 2.2.2.2, 203.0.113.7"), 1)).toBe("203.0.113.7");
  });

  it("two proxies: skips the inner proxy's entry", () => {
    expect(clientIp(from("6.6.6.6, 203.0.113.7, 10.0.0.5"), 2)).toBe("203.0.113.7");
  });

  it("fewer entries than hops: uses the first entry", () => {
    expect(clientIp(from("203.0.113.7"), 3)).toBe("203.0.113.7");
  });

  it.each([undefined, "", " , ", "not-an-ip", "203.0.113.7, <script>"])("%j → one shared bucket", (value) => {
    expect(clientIp(from(value), 1)).toBe(UNKNOWN_CLIENT);
  });

  it.each([
    ["203.0.113.7:51234", "203.0.113.7"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["::ffff:cb00:7107", "203.0.113.7"],
    ["::1", "0:0:0:0::/64"],
    ["2001:db8:1:2:aaaa::1", "2001:db8:1:2::/64"],
    ["2001:DB8:1:2::9", "2001:db8:1:2::/64"],
    ["[2001:db8:1:2::9]:443", "2001:db8:1:2::/64"],
    ["fe80::1%en0", "fe80:0:0:0::/64"],
  ])("normalises %s to %s", (raw, expected) => {
    expect(clientIp(from(raw), 1)).toBe(expected);
  });
});

describe("trustedProxyHops", () => {
  it.each([
    [undefined, 1],
    ["", 1],
    ["1", 1],
    ["2", 2],
    [" 10 ", 10],
  ])("%j → %i", (value, hops) => {
    expect(trustedProxyHops({ TRUSTED_PROXY_HOPS: value })).toBe(hops);
  });

  it.each(["0", "-1", "1.5", "11", "99", "two"])("%j is refused, not replaced by the default", (value) => {
    expect(() => trustedProxyHops({ TRUSTED_PROXY_HOPS: value })).toThrow(/TRUSTED_PROXY_HOPS must be a whole number from 1 to 10/);
  });
});
