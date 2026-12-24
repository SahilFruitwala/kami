import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cached,
  invalidateUserCache,
  setCacheClientForTests,
  userFeatureKey,
} from "@/lib/cache.server";
import { fakeRedis } from "./support/redis.mjs";

describe("invalidateUserCache", () => {
  it("drops only the written feature for that user", async () => {
    const redis = fakeRedis();
    setCacheClientForTests(redis);
    try {
      const put = (key) => cached(key, 60, async () => "v");
      await put(userFeatureKey("u1", "library", "page"));
      await put(userFeatureKey("u1", "shelves", "counts"));
      await put(userFeatureKey("u2", "library", "page"));
      // A user id that starts with another must not be caught by its prefix.
      await put(userFeatureKey("u1x", "library", "page"));

      await invalidateUserCache("u1", "library");

      assert.deepEqual([...redis.kv.keys()].sort(), [
        userFeatureKey("u1", "shelves", "counts"),
        userFeatureKey("u1x", "library", "page"),
        userFeatureKey("u2", "library", "page"),
      ]);
    } finally {
      setCacheClientForTests(undefined);
    }
  });

  it("is a no-op without Redis", async () => {
    setCacheClientForTests(null);
    await invalidateUserCache("u1", "library");
    setCacheClientForTests(undefined);
  });
});
