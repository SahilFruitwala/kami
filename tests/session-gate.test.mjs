import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

const { holdRequests, mayRequest, requestsHeld, sessionSettled, sessionUnreachable, showingTo } =
  await import("@/lib/auth/session-gate");

describe("requests before Clerk has answered", () => {
  beforeEach(() => {
    sessionSettled(null);
    holdRequests();
  });

  it("wait, then go out for the user on screen", async () => {
    showingTo("alice");
    let sent = false;
    const request = mayRequest().then(() => (sent = true));
    await Promise.resolve();
    assert.equal(sent, false);
    sessionSettled("alice");
    await request;
    assert.equal(sent, true);
    assert.equal(requestsHeld(), false);
    assert.equal(mayRequest(), undefined);
  });

  it("are never sent as somebody else", async () => {
    showingTo("alice");
    const request = mayRequest();
    sessionSettled("bob");
    await assert.rejects(request, (err) => err.name === "ApiError" && err.status === 401);
  });

  it("are refused when nobody is signed in after all", async () => {
    showingTo("alice");
    const request = mayRequest();
    sessionSettled(null);
    await assert.rejects(request, { status: 401 });
  });

  it("go out as usual when nothing was shown early", async () => {
    const request = mayRequest();
    sessionSettled("bob");
    await request;
  });

  it("fail like a lost connection when Clerk can't be reached, and later ones still wait", async () => {
    const request = mayRequest();
    sessionUnreachable();
    await assert.rejects(request, TypeError);
    assert.equal(requestsHeld(), true);
  });
});
