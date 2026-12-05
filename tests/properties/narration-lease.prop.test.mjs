/**
 * Property tests for the narration engine.
 *
 * Bug 58f4d6f: "a lease can no longer expire mid-part and let a second run
 * speak the same narration". It still could: the lease was 240 s, renewed
 * only after a part, while one part may take Deepgram's 150 s plus an R2
 * write that retries (≈332 s), and a tidy step renewed nothing. A status
 * check then saw a live run as stalled, a second run claimed it and spoke the
 * same part again. The model below drives the engine the way the narration
 * service does and checks that no other run can claim the narration while a
 * step is in flight, for any durations the platform allows.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import {
  LEASE_MS,
  RUN_MAX_MS,
  SPEECH_TIMEOUT_MS,
  STEP_BUDGET_MS,
  applyEvent,
  canClaim,
  isActive,
  nextStep,
  resume,
  settleReservation,
} from "../../src/lib/narration-engine.ts";
import { R2_CALL_MAX_MS } from "../../src/lib/r2.server.ts";

const PART_MAX_MS = SPEECH_TIMEOUT_MS + R2_CALL_MAX_MS;

const narration = (parts, over = {}) => ({
  state: "queued",
  pausedReason: null,
  parts,
  partsDone: 0,
  reservedChars: parts.reduce((n, p) => n + p.length, 0),
  charsSpoken: 0,
  tidyAttempted: false,
  leaseUntil: null,
  runId: null,
  ...over,
});

const arbParts = fc.array(fc.string({ minLength: 1, maxLength: 30 }), {
  minLength: 1,
  maxLength: 8,
});
const arbTidyState = fc.constantFrom("pending", "failed", "done", "none");

/**
 * One invocation, as src/server/services/narration.ts runs it: claim, then
 * ask nextStep, renew the lease, do the step, fold the result in. A step
 * lasts whatever the generator says, up to its own limit, and the platform
 * stops the invocation at RUN_MAX_MS.
 */
function runInvocation(n0, { start, tidyState, durations, gaps, tidiedParts }) {
  const deadline = start + RUN_MAX_MS;
  let t = start;
  let n = applyEvent(n0, { type: "claimed", runId: "A", now: t });
  const violations = [];
  for (let step = 0; step < 50; step++) {
    const action = nextStep(n, {
      now: t,
      runId: "A",
      timeLeftMs: deadline - t,
      tidyState,
      deleted: false,
    });
    if (action.type === "exit" || action.type === "hand-off") break;
    if (canClaim(n, "B", t)) violations.push({ at: t, when: "between steps", n });
    n = applyEvent(n, { type: "renewed", now: t });

    const limit = action.type === "speak" ? PART_MAX_MS : RUN_MAX_MS;
    const wanted = Math.round(durations[step % durations.length] * limit);
    const end = Math.min(t + wanted, deadline);
    if (canClaim(n, "B", end)) violations.push({ at: end, action, n });
    if (end >= deadline) break; // the platform stopped this invocation mid-step

    if (action.type === "tidy") n = applyEvent(n, { type: "tidied", parts: tidiedParts });
    else if (action.type === "speak")
      n = applyEvent(n, { type: "spoken", index: action.index, chars: 1, now: end });
    else n = applyEvent(n, { type: "joined" });
    t = end + gaps[step % gaps.length];
  }
  return { n, violations };
}

describe("narration lease (58f4d6f)", () => {
  it("outlasts the longest step the platform allows", () => {
    assert.ok(LEASE_MS > PART_MAX_MS, `lease ${LEASE_MS} ms ≤ one part ${PART_MAX_MS} ms`);
    assert.ok(LEASE_MS > RUN_MAX_MS, `lease ${LEASE_MS} ms ≤ one invocation ${RUN_MAX_MS} ms`);
    assert.ok(STEP_BUDGET_MS > SPEECH_TIMEOUT_MS);
  });

  it("no second run can claim a narration while a step is running", () => {
    fc.assert(
      fc.property(
        arbParts,
        arbTidyState,
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 1, maxLength: 10 }),
        fc.array(fc.integer({ min: 0, max: 5_000 }), { minLength: 1, maxLength: 10 }),
        fc.option(arbParts, { nil: null }),
        (parts, tidyState, durations, gaps, tidiedParts) => {
          const { violations } = runInvocation(narration(parts), {
            start: 1_000_000,
            tidyState,
            durations,
            gaps,
            tidiedParts,
          });
          assert.deepEqual(violations, []);
        },
      ),
      { numRuns: 500 },
    );
  });
});

/**
 * Event sequences as racing runs might deliver them. Claims and renewals
 * follow the service's guards (the SQL claim only takes an active narration
 * that canClaim allows; a run only renews after nextStep gave it work); the
 * rest arrive in any order.
 */
const arbEvent = fc.oneof(
  fc.record({
    type: fc.constant("claimed"),
    runId: fc.constantFrom("A", "B"),
    now: fc.nat(1e7),
  }),
  fc.record({ type: fc.constant("renewed"), now: fc.nat(1e7) }),
  fc.constant({ type: "tidying" }),
  fc.record({ type: fc.constant("tidied"), parts: fc.option(arbParts, { nil: null }) }),
  fc.record({
    type: fc.constant("spoken"),
    index: fc.nat(10),
    chars: fc.nat(100),
    now: fc.nat(1e7),
  }),
  fc.constant({ type: "joined" }),
  fc.record({ type: fc.constant("failed"), reason: fc.string() }),
  fc.constant({ type: "resume" }),
);

describe("narration engine invariants", () => {
  it("never counts more parts done than the script has, and never goes back", () => {
    fc.assert(
      fc.property(arbParts, fc.array(arbEvent, { maxLength: 40 }), (parts, events) => {
        let n = narration(parts);
        for (const e of events) {
          const before = n;
          if (e.type === "claimed" && !canClaim(n, e.runId, e.now)) continue;
          if (e.type === "renewed" && !isActive(n.state)) continue;
          n = e.type === "resume" ? resume(n) : applyEvent(n, e);
          assert.ok(n.partsDone <= n.parts.length, "partsDone past the end of the script");
          assert.ok(n.partsDone >= before.partsDone, "partsDone went backwards");
          assert.ok(n.charsSpoken >= before.charsSpoken, "charsSpoken went backwards");
          if (before.partsDone > 0) assert.equal(n.parts, before.parts, "script swapped mid-way");
          // Tidy only shrinks the script: never above what was reserved.
          const total = n.parts.reduce((s, p) => s + p.length, 0);
          if (n.parts !== before.parts) assert.ok(total <= n.reservedChars);
          if (n.state === "ready" || n.state === "paused") assert.equal(n.leaseUntil, null);
        }
      }),
      { numRuns: 500 },
    );
  });

  it("settles a reservation within [0, reserved]", () => {
    fc.assert(
      fc.property(fc.nat(1e6), fc.nat(2e6), (reservedChars, charsSpoken) => {
        const back = settleReservation({ reservedChars, charsSpoken });
        assert.ok(back >= 0 && back <= reservedChars);
      }),
    );
  });

  it("only speaks the next unspoken part", () => {
    fc.assert(
      fc.property(arbParts, fc.nat(8), arbTidyState, (parts, done, tidyState) => {
        const n = narration(parts, {
          state: "narrating",
          partsDone: Math.min(done, parts.length),
          tidyAttempted: true,
        });
        const a = nextStep(n, {
          now: 0,
          runId: "A",
          timeLeftMs: RUN_MAX_MS,
          tidyState,
          deleted: false,
        });
        if (a.type === "speak") assert.equal(a.index, n.partsDone);
        if (n.partsDone >= parts.length) assert.equal(a.type, "join");
      }),
    );
  });
});
