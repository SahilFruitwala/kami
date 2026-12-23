import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { forgetPersonalQueries, queryKeys } from "../src/lib/query-client.ts";

describe("forgetPersonalQueries", () => {
  it("drops one person's shelves, links and Compass, and leaves lookups", () => {
    const client = new QueryClient();
    const personal = [
      queryKeys.shelves.counts(),
      queryKeys.shelves.detail("movie", "m1"),
      queryKeys.compass.all,
      queryKeys.compass.reviewPack,
      queryKeys.readingLinks.source("book", "b1"),
      queryKeys.readingLinkNotices.source("b1"),
      ["book-overview", "b1"],
      queryKeys.kindle.all,
    ];
    const shared = queryKeys.lookup.books("dune");
    for (const key of [...personal, shared]) client.setQueryData(key, "theirs");
    forgetPersonalQueries(client);
    for (const key of personal) assert.equal(client.getQueryData(key), undefined, key.join("/"));
    assert.equal(client.getQueryData(shared), "theirs");
    client.clear();
  });

  it("empties a query that is on screen, and fetches it again", async () => {
    const client = new QueryClient();
    const queryKey = queryKeys.shelves.counts();
    let who = "alice";
    const observer = new QueryObserver(client, { queryKey, queryFn: async () => who });
    const stop = observer.subscribe(() => {});
    await observer.refetch();
    assert.equal(observer.getCurrentResult().data, "alice");
    who = "bob";
    forgetPersonalQueries(client);
    assert.equal(client.getQueryData(queryKey), undefined);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(observer.getCurrentResult().data, "bob");
    stop();
    client.clear();
  });
});
