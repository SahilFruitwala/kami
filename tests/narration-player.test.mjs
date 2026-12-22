import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampSeek,
  formatClock,
  hidesMiniBar,
  nextSpeed,
  parseSpeed,
  readLastArticleId,
  shouldRestore,
  SPEEDS,
  writeLastArticleId,
} from "../src/lib/narration-player.ts";

describe("narration player helpers", () => {
  it("formats the clock", () => {
    assert.equal(formatClock(0), "0:00");
    assert.equal(formatClock(65.9), "1:05");
    assert.equal(formatClock(3725), "1:02:05");
    assert.equal(formatClock(-1), "0:00");
    assert.equal(formatClock(NaN), "0:00");
  });
  it("cycles speed and wraps", () => {
    assert.equal(nextSpeed(1), 1.25);
    assert.equal(nextSpeed(SPEEDS.at(-1)), SPEEDS[0]);
    assert.equal(nextSpeed(3), SPEEDS[0]);
  });
  it("parses saved speed", () => {
    assert.equal(parseSpeed("1.5"), 1.5);
    assert.equal(parseSpeed("9"), 1);
    assert.equal(parseSpeed(null), 1);
  });
  it("restores only a meaningful place", () => {
    assert.equal(shouldRestore(0, 100), false);
    assert.equal(shouldRestore(30, 100), true);
    assert.equal(shouldRestore(95, 100), false);
    assert.equal(shouldRestore(94, 100), true);
    assert.equal(shouldRestore(30, NaN), true);
  });
  it("clamps skips", () => {
    assert.equal(clampSeek(10, -15, 100), 0);
    assert.equal(clampSeek(90, 15, 100), 100);
    assert.equal(clampSeek(50, 15, 100), 65);
    assert.equal(clampSeek(50, 15, NaN), 65);
  });
  it("is safe without localStorage", () => {
    assert.equal(readLastArticleId(), null);
    assert.doesNotThrow(() => writeLastArticleId("a"));
  });
  it("hides the mini bar on public routes", () => {
    for (const p of ["/", "/login", "/login/x", "/sign-up", "/share"])
      assert.equal(hidesMiniBar(p), true);
    for (const p of ["/app", "/read", "/library", "/settings"])
      assert.equal(hidesMiniBar(p), false);
  });
});
