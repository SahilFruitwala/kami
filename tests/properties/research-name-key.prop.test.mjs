/**
 * Property tests for Research's Player key.
 *
 * Bug d390406: Players were split by edition words ("QuickBooks Online") and
 * by suffixes after "and" ("AND CO."). nameKey's promise is that one product
 * gets one key however it is written: case, accents, spacing, a company
 * suffix and a domain ending don't matter. Checked here for any mix of them.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import { nameKey } from "../../src/lib/research/players.ts";

const WORDS = [
  "notion",
  "quick",
  "books",
  "monday",
  "acme",
  "linear",
  "figma",
  "café",
  "zeta",
  "hub",
];
const arbBase = fc
  .array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 3 })
  .map((w) => w.join(" "));
const arbTld = fc.constantFrom("", ".com", ".io", ".ai", ".so");
const arbSuffix = fc.constantFrom("", " Inc.", " Inc", ", Inc.", " LLC", " Ltd.", " GmbH", " Corp");
const arbEdition = fc.constantFrom("", " Online", " Desktop", " for Mac");
const arbCase = fc.constantFrom(
  (s) => s,
  (s) => s.toUpperCase(),
  (s) => s.replace(/\b\w/g, (c) => c.toUpperCase()),
);

describe("nameKey", () => {
  it("gives one key per product, whatever the case, accents, domain or company suffix", () => {
    fc.assert(
      fc.property(
        arbBase,
        arbTld,
        arbEdition,
        arbSuffix,
        arbCase,
        fc.constantFrom("", " ", "  "),
        (base, tld, edition, suffix, recase, pad) => {
          const plain = nameKey(base);
          fc.pre(plain !== null);
          const written = pad + recase(base + edition + tld + suffix) + pad;
          assert.equal(nameKey(written), plain, `${JSON.stringify(written)} vs ${base}`);
        },
      ),
      { numRuns: 2000 },
    );
  });

  it("returns letters and digits only, 2–60 long, or null", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (s) => {
        const k = nameKey(s);
        if (k !== null) assert.match(k, /^[a-z0-9]{2,60}$/);
      }),
    );
  });
});
