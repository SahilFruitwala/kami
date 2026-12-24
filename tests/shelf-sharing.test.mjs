import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { activityText } from "../src/lib/shelf-labels.ts";
import {
  codeFromInput,
  formatJoinCode,
  inviteUrl,
  joinedOn,
  publicName,
  sharedWithText,
  timeAgo,
} from "../src/lib/shelf-sharing.ts";
import { validateShelvesSearch } from "../src/lib/shelves-search.ts";

describe("names other members see", () => {
  it("are never an email address or an empty placeholder", () => {
    for (const bad of ["", "  ", "User", "user", "a@b.test", "Ann (ann@b.test)", null, undefined])
      assert.equal(publicName(bad), "A member");
  });
  it("are otherwise the person's name, trimmed and kept short", () => {
    assert.equal(publicName("  Ann Lee "), "Ann Lee");
    assert.equal(publicName("x".repeat(200)).length, 60);
  });
});

describe("join codes", () => {
  const code = "ABCD2345EFGH6789";
  it("are read from a code or an invite link", () => {
    for (const typed of [
      code,
      "abcd-2345-efgh-6789",
      " ABCD 2345 EFGH 6789 ",
      inviteUrl("https://kami.test", code),
      `kami.test/shelves/join#${code}`,
    ])
      assert.equal(codeFromInput(typed), code);
  });
  it("refuse anything else", () => {
    for (const bad of [
      "",
      "ABCD",
      `${code}Z`,
      "ABCD2345EFGH678U",
      "https://kami.test/shelves",
      null,
      7,
    ])
      assert.equal(codeFromInput(bad), null);
  });
  it("travel after the #, which browsers never send to a server", () => {
    const url = new URL(inviteUrl("https://kami.test", code));
    assert.deepEqual([url.pathname, url.search, url.hash], ["/shelves/join", "", `#${code}`]);
    assert.equal(formatJoinCode(code), "ABCD-2345-EFGH-6789");
  });
});

describe("who a shelf is shared with", () => {
  const you = { name: "Ann", isYou: true };
  const others = ["Bea", "Cal", "Dee", "Eve"].map((name) => ({ name, isYou: false }));
  it("reads from your side", () => {
    assert.equal(sharedWithText([you]), "Only you so far");
    assert.equal(sharedWithText([others[0], you]), "You and Bea");
    assert.equal(sharedWithText([you, ...others.slice(0, 2)]), "You, Bea and Cal");
    assert.equal(sharedWithText([you, ...others]), "You, Bea and 3 others");
    assert.equal(
      sharedWithText([you, { name: publicName(null), isYou: false }]),
      "You and a member",
    );
  });
});

describe("activity wording", () => {
  const say = (type, action, detail = null) =>
    activityText(type, { action, detail, itemTitle: "Dune" });
  it("fits the kind of shelf", () => {
    assert.equal(say("movie", "completed"), "marked “Dune” watched");
    assert.equal(say("book", "completed"), "marked “Dune” read");
    assert.equal(say("restaurant", "completed"), "went to “Dune”");
    assert.equal(say("wishlist", "completed"), "got “Dune”");
    assert.equal(say("book", "progress", "page 120"), "reached page 120 of “Dune”");
    assert.equal(say("tv", "watched", "S1E2"), "watched S1E2 of “Dune”");
    assert.equal(say("tv", "reverted"), "moved “Dune” back to “To watch”");
  });
});

describe("times in the activity list", () => {
  const now = Date.parse("2026-03-10T12:00:00Z");
  const at = (iso) => timeAgo(iso, now);
  it("go from minutes to days", () => {
    assert.equal(at("2026-03-10T11:59:40Z"), "just now");
    assert.equal(at("2026-03-10T12:00:30Z"), "just now");
    assert.equal(at("2026-03-10T11:55:00Z"), "5 minutes ago");
    assert.equal(at("2026-03-10T09:00:00Z"), "3 hours ago");
    assert.equal(at("2026-03-09T09:00:00Z"), "yesterday");
  });
});

describe("the shelf in a page's address", () => {
  it("is kept only when it looks like an id", () => {
    assert.equal(validateShelvesSearch({ shelf: "abc" }).shelf, "abc");
    for (const bad of ["", 7, ["a"], "x".repeat(201)])
      assert.equal(validateShelvesSearch({ shelf: bad }).shelf, undefined);
  });
});

describe("names that try to look like something else", () => {
  it("nothing visible is no name", () => {
    for (const blank of ["\u200b", " \u200d\u2060 ", "\ufeff", "\u0000\u0007", "\u3164"])
      assert.equal(publicName(blank), "A member", JSON.stringify(blank));
  });
  it("an address stays hidden however its @ is written", () => {
    for (const at of ["\uff20", "\ufe6b", "\u200b@"])
      assert.equal(publicName(`ann${at}example.test`), "A member", JSON.stringify(at));
    assert.equal(publicName("\uff35ser"), "A member");
  });
  it("hidden characters are taken out of a real name, and the rest is left as written", () => {
    assert.equal(publicName("An\u200bn\u202e"), "Ann");
    assert.equal(publicName("Zoë ﬁ 山田"), "Zoë ﬁ 山田");
  });
});

describe("when someone joined", () => {
  it("tells two people apart who joined within the same minute", () => {
    const [a, b] = ["2026-03-10T09:15:04Z", "2026-03-10T09:15:31Z"];
    assert.match(joinedOn(a), /^joined .*2026$/);
    assert.equal(joinedOn(a), joinedOn(b));
    assert.notEqual(joinedOn(a, true), joinedOn(b, true));
  });
});
