import { describe, expect, it } from "bun:test";
import { signInOrigin, visitorOf } from "./request-address.js";

const visitor = (address: string) =>
  visitorOf({ host: "nido.example.com", "x-forwarded-for": `203.0.113.9, ${address}` });

describe("visitorOf", () => {
  it("counts visitors by IPv6 /64 or individual IPv4 address", () => {
    expect(visitor("2001:db8:1:2::1")).toBe(visitor("2001:db8:1:2:ffff:1:2:3"));
    expect(visitor("2001:db8:1:2::1")).not.toBe(visitor("2001:db8:1:3::1"));
    expect(visitor("2001:db8::1")).toBe(visitor("2001:db8:0:0:9::"));
    expect(visitor("::1")).toBe("0:0:0:0::/64");
    expect(visitor("::ffff:192.0.2.1")).not.toBe(visitor("::ffff:192.0.2.2"));
    expect(visitor("192.0.2.1")).toBe("192.0.2.1");
    expect(visitor("2001:db8::1%eth0")).toBe(visitor("2001:db8::2"));
    expect(visitor("not an address")).toBe("unknown");
  });
});

describe("signInOrigin", () => {
  it("rejects paths and the literal null even on same-origin requests", () => {
    const from = (origin: string) =>
      signInOrigin({ host: "127.0.0.1:6436", origin, "sec-fetch-site": "same-origin" });
    expect(from("http://127.0.0.1:6436")).toBe("http://127.0.0.1:6436");
    expect(from("http://127.0.0.1:6436/path")).toBe(null);
    expect(from("null")).toBe(null);
  });
});
