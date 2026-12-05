/**
 * Property tests for the AI model chain.
 *
 * Bug 6146e50: a model that hung held the whole chain; it now gets
 * attemptTimeoutMs to answer before the next link is tried.
 * Bug 428d6e5: Claude links were sent "reasoning off", answered 400 and
 * always fell back; a link's `prepare` now adjusts the call for that link only.
 *
 * For any chain of links that answer, fail or hang (the last never hangs:
 * it has no timer), the chain answers with the first link that answers,
 * reports each fallback in order, never calls a link after the answer, and
 * hands every link exactly the options meant for it.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import { clipText, fallbackModel, withoutReasoningOff } from "../../src/lib/model-fallback.ts";

function fakeLink(i, behaviour, prepare) {
  const calls = [];
  const id = `p${i}:m${i}`;
  const model = {
    specificationVersion: "v4",
    provider: `p${i}`,
    modelId: `m${i}`,
    supportedUrls: {},
    doGenerate: (options) => {
      calls.push(options);
      if (behaviour === "ok") return Promise.resolve({ text: id, response: { id: "r" } });
      if (behaviour === "fail") return Promise.reject(new Error(`${id} failed`));
      // Hang until aborted, as a stuck provider does.
      return new Promise((_, reject) =>
        options.abortSignal?.addEventListener("abort", () => reject(options.abortSignal.reason)),
      );
    },
    doStream: () => Promise.reject(new Error("unused")),
  };
  return { link: { id, model, ...(prepare ? { prepare: withoutReasoningOff } : {}) }, calls };
}

const reasoningOff = { providerOptions: { openrouter: { reasoning: { effort: "none" }, x: 1 } } };

describe("fallback chain (6146e50, 428d6e5)", () => {
  it("answers with the first working link, in order, and leaves the rest alone", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.constantFrom("ok", "fail", "hang"), fc.boolean()), {
          minLength: 1,
          maxLength: 5,
        }),
        fc.constantFrom("ok", "fail"),
        fc.boolean(),
        async (head, lastBehaviour, prepareLast) => {
          const spec = [...head, [lastBehaviour, prepareLast]];
          const links = spec.map(([b, p], i) => fakeLink(i, b, p));
          const events = [];
          const chain = fallbackModel(
            links.map((l) => l.link),
            (e) => events.push(e),
            { attemptTimeoutMs: 5 },
          );
          const winner = spec.findIndex(([b]) => b === "ok");
          const call = chain.doGenerate(structuredClone(reasoningOff));
          if (winner === -1) {
            await assert.rejects(call);
          } else {
            const result = await call;
            assert.equal(result.response.modelId, links[winner].link.id);
          }
          const reached = winner === -1 ? spec.length - 1 : winner;
          assert.equal(events.length, reached, "one fallback event per link given up on");
          events.forEach((e, i) => {
            assert.equal(e.failed, links[i].link.id);
            assert.equal(e.next, links[i + 1].link.id);
          });
          links.forEach(({ calls }, i) => {
            assert.equal(calls.length, i <= reached ? 1 : 0, `link ${i} calls`);
            if (!calls.length) return;
            const effort = calls[0].providerOptions.openrouter.reasoning?.effort;
            assert.equal(effort, spec[i][1] ? undefined : "none", `link ${i} options`);
            assert.equal(calls[0].providerOptions.openrouter.x, 1);
          });
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe("withoutReasoningOff", () => {
  const arbOptions = fc.record(
    {
      temperature: fc.double({ noNaN: true }),
      providerOptions: fc.record(
        {
          openrouter: fc.record(
            {
              reasoning: fc.record(
                { effort: fc.constantFrom("none", "low", "high") },
                { noNullPrototype: true },
              ),
              models: fc.array(fc.string()),
            },
            { requiredKeys: [], noNullPrototype: true },
          ),
          google: fc.record({ k: fc.string() }, { noNullPrototype: true }),
        },
        { requiredKeys: [], noNullPrototype: true },
      ),
    },
    { requiredKeys: [], noNullPrototype: true },
  );

  it("drops reasoning-off, keeps everything else, and is idempotent", () => {
    fc.assert(
      fc.property(arbOptions, (options) => {
        const snapshot = structuredClone(options);
        const out = withoutReasoningOff(options);
        assert.deepEqual(options, snapshot, "input mutated");
        assert.notEqual(out.providerOptions?.openrouter?.reasoning?.effort, "none");
        assert.deepEqual(withoutReasoningOff(out), out);
        const off = options.providerOptions?.openrouter?.reasoning?.effort === "none";
        if (!off) assert.equal(out, options);
        else {
          const { reasoning: _r, ...rest } = options.providerOptions.openrouter;
          assert.deepEqual(out, {
            ...options,
            providerOptions: { ...options.providerOptions, openrouter: rest },
          });
        }
      }),
    );
  });
});

describe("clipText", () => {
  it("never exceeds the limit (plus the ellipsis) and only cuts from the end", () => {
    fc.assert(
      fc.property(
        fc
          .array(fc.constantFrom("a", "b", " ", ".", "\n", ". ", "\n\n", "\n\n\n"))
          .map((a) => a.join("")),
        fc.nat(200),
        (text, max) => {
          const out = clipText(text, max);
          const clean = text.replace(/\n{3,}/g, "\n\n").trim();
          if (clean.length <= max) return assert.equal(out, clean);
          assert.ok(out.endsWith(" …"));
          const body = out.slice(0, -2);
          assert.ok(body.length <= max, `${body.length} > ${max}`);
          assert.ok(clean.startsWith(body), "not a prefix of the cleaned text");
        },
      ),
      { numRuns: 1000 },
    );
  });
});
