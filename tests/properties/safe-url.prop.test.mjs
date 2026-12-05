/**
 * Property tests for the SSRF guard (src/lib/safe-url.ts).
 *
 * Invariant: a URL passes assertPublicHttpUrl only if the address it names is
 * public, however that address is written. For any IPv4 address and any
 * encoding a URL parser or resolver accepts (dotted, hex, octal, a single
 * integer, inet_aton shorthand, and the IPv6 forms that embed IPv4), the
 * guard blocks exactly the addresses in the non-public ranges below, an
 * oracle written independently of the implementation.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import { assertPublicHttpUrl, isBlockedIpLiteral } from "../../src/lib/safe-url.ts";

const NON_PUBLIC = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8],
  ["168.63.0.0", 16], // Azure host-local metadata
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3], // multicast, reserved, broadcast
].map(([ip, bits]) => [toInt(ip), bits]);

function toInt(ip) {
  return ip.split(".").reduce((n, o) => n * 256 + Number(o), 0);
}
const isNonPublic = (n) =>
  NON_PUBLIC.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === base / 2 ** (32 - bits));

const octets = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const hex = (x) => x.toString(16);

/** Ways to write IPv4 address `n` as a URL host. */
const ENCODINGS = {
  dotted: (n) => octets(n).join("."),
  integer: (n) => String(n),
  hexInteger: (n) => "0x" + hex(n),
  hexOctets: (n) =>
    octets(n)
      .map((o) => "0x" + hex(o))
      .join("."),
  octalOctets: (n) =>
    octets(n)
      .map((o) => "0" + o.toString(8))
      .join("."),
  shorthand3: (n) => {
    const [a, b] = octets(n);
    return `${a}.${b}.${n & 0xffff}`;
  },
  shorthand2: (n) => `${n >>> 24}.${n & 0xffffff}`,
  mapped: (n) => `[::ffff:${octets(n).join(".")}]`,
  mappedHex: (n) => `[::ffff:${hex(n >>> 16)}:${hex(n & 0xffff)}]`,
  compatible: (n) => `[::${octets(n).join(".")}]`,
  nat64: (n) => `[64:ff9b::${octets(n).join(".")}]`,
  sixToFour: (n) => `[2002:${hex(n >>> 16)}:${hex(n & 0xffff)}::1]`,
};

/** Addresses near every range edge, plus anything at all. */
const arbIPv4 = fc.oneof(
  fc.integer({ min: 0, max: 0xffffffff }),
  fc
    .tuple(fc.constantFrom(...NON_PUBLIC), fc.integer({ min: -2, max: 2 }), fc.boolean())
    .map(([[base, bits], d, end]) => {
      const n = (end ? base + 2 ** (32 - bits) - 1 : base) + d;
      return Math.min(0xffffffff, Math.max(0, n));
    }),
);

const blocks = (url) => {
  try {
    assertPublicHttpUrl(url);
    return false;
  } catch {
    return true;
  }
};

describe("SSRF guard", () => {
  it("blocks an address in every encoding exactly when it is non-public", () => {
    fc.assert(
      fc.property(arbIPv4, fc.constantFrom(...Object.keys(ENCODINGS)), (n, how) => {
        const host = ENCODINGS[how](n);
        const url = `http://${host}/path`;
        const expected = isNonPublic(n);
        assert.equal(blocks(url), expected, `${url} (${octets(n).join(".")}) via ${how}`);
      }),
      { numRuns: 5000 },
    );
  });

  it("blocks the resolved form of every non-public address", () => {
    fc.assert(
      fc.property(arbIPv4, (n) => {
        assert.equal(isBlockedIpLiteral(octets(n).join(".")), isNonPublic(n));
        assert.equal(isBlockedIpLiteral(`::ffff:${octets(n).join(".")}`), isNonPublic(n));
      }),
      { numRuns: 5000 },
    );
  });
});
