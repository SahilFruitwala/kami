import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import { parseCapturePayload } from "../src/lib/bookmarklet.ts";
import * as session from "../src/lib/session-article.ts";
import {
  LINKS_MESSAGE,
  MAX_HANDOFF_LINKS,
  acceptHandoff,
  parseLinksPayload,
} from "../src/lib/capture-handoff.ts";

const KAMI = "https://kami.example";
const own = { window: { name: "self" }, origin: KAMI, opener: { name: "opener" } };
const links = [{ url: "https://a.example/1", title: "One" }];
const message = (payload = { links, leftOut: 0 }) => ({ type: LINKS_MESSAGE, payload });
const page = (extra) => ({
  type: "kami:capture",
  payload: { url: "https://a.example/1", title: "One", html: "<p>Hi</p>", ...extra },
});

describe("a list of open tabs", () => {
  it("is taken from KAMI's own window", () => {
    const got = acceptHandoff({ data: message(), origin: KAMI, source: own.window }, own);
    assert.deepEqual(got, {
      kind: "links",
      payload: { links, leftOut: 0, tooLong: 0, withLogin: 0 },
    });
  });

  it("is refused from an opener, even one on KAMI's origin or the links' own", () => {
    for (const origin of [KAMI, "https://a.example", "https://evil.example"]) {
      assert.equal(acceptHandoff({ data: message(), origin, source: own.opener }, own), null);
    }
  });

  it("is refused from a frame, a stranger, or the wrong origin", () => {
    for (const source of [{ name: "frame" }, null]) {
      assert.equal(acceptHandoff({ data: message(), origin: KAMI, source }, own), null);
    }
    for (const origin of ["https://evil.example", "https://kami.example.evil.test", "null", ""]) {
      assert.equal(acceptHandoff({ data: message(), origin, source: own.window }, own), null);
    }
  });

  it("refuses junk", () => {
    const junk = [
      undefined,
      null,
      "x",
      [],
      {},
      { links: "https://a.example" },
      { links: {} },
      { links: [] },
      { links: [null, 3, "https://a.example", {}, { url: 5 }] },
      { links: Array.from({ length: 1001 }, (_, i) => ({ url: `https://a.example/${i}` })) },
    ];
    for (const payload of junk) assert.equal(parseLinksPayload(payload, KAMI), null);
    for (const data of [null, undefined, "x", 1, [], { type: "other" }]) {
      assert.equal(acceptHandoff({ data, origin: KAMI, source: own.window }, own), null);
    }
  });

  it("keeps only web addresses, once each, without passwords or KAMI itself", () => {
    const got = parseLinksPayload(
      {
        links: [
          "javascript:alert(1)",
          "data:text/html,<script>1</script>",
          "file:///etc/passwd",
          "chrome://settings",
          "about:blank",
          "blob:https://a.example/x",
          `https://a.example/${"x".repeat(2001)}`,
          "https://me:secret@a.example/",
          `${KAMI}/library`,
          "https://a.example/1",
          "https://A.example/1",
          "http://b.example",
        ].map((url) => ({ url, title: "T" })),
      },
      KAMI,
    );
    assert.deepEqual(
      got.links.map((l) => l.url),
      ["https://a.example/1", "http://b.example/"],
    );
    assert.deepEqual([got.tooLong, got.withLogin, got.leftOut], [1, 1, 0]);
  });

  it("keeps titles as one plain line, and ignores other fields", () => {
    const got = parseLinksPayload(
      {
        links: [
          {
            url: "https://a.example/",
            title: "<img src=x onerror=alert(1)>\n\u0000\u202eB",
            html: "x",
          },
          { url: "https://b.example/", title: { toString: () => "no" } },
          { url: "https://c.example/", title: "y".repeat(5000) },
        ],
      },
      KAMI,
    );
    assert.deepEqual(got.links[0], {
      url: "https://a.example/",
      title: "<img src=x onerror=alert(1)> B",
    });
    assert.equal(got.links[1].title, "");
    assert.equal(got.links[2].title.length, 300);
  });

  it("keeps the first fifty and counts the rest", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ url: `https://a.example/${i}` }));
    const got = parseLinksPayload({ links: many, leftOut: 7 }, KAMI);
    assert.equal(got.links.length, MAX_HANDOFF_LINKS);
    assert.equal(got.leftOut, 17);
    for (const leftOut of [-1, 1.5, "9", NaN, Infinity]) {
      assert.equal(parseLinksPayload({ links, leftOut }, KAMI).leftOut, 0);
    }
  });
});

describe("one captured page", () => {
  it("is taken from our own window, or from an opener for its own origin", () => {
    const self = { data: page(), origin: KAMI, source: own.window };
    assert.equal(acceptHandoff(self, own).kind, "page");
    const opener = { data: page(), origin: "https://a.example", source: own.opener };
    assert.equal(acceptHandoff(opener, own).kind, "page");
  });

  it("is refused from an opener speaking for another site", () => {
    const event = { data: page(), origin: "https://evil.example", source: own.opener };
    assert.equal(acceptHandoff(event, own), null);
    assert.equal(acceptHandoff({ ...event, source: { name: "frame" } }, own), null);
    assert.equal(
      acceptHandoff(
        { data: page(), origin: "https://a.example", source: null },
        { ...own, opener: null },
      ),
      null,
    );
  });

  it("asks for a folder only when told to with a plain `true`", () => {
    assert.equal(parseCapturePayload(page({ ask: true }).payload).ask, true);
    for (const ask of [undefined, "true", 1, {}]) {
      assert.ok(!("ask" in parseCapturePayload(page({ ask }).payload)));
    }
  });
});

describe("a list waiting in the tab's storage", () => {
  const store = new Map();
  const before = { window: globalThis.window, sessionStorage: globalThis.sessionStorage };
  beforeEach(() => {
    store.clear();
    globalThis.window = { location: { origin: KAMI } };
    globalThis.sessionStorage = {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => void store.set(key, value),
      removeItem: (key) => void store.delete(key),
    };
  });
  after(() => Object.assign(globalThis, before));
  const payload = { links, leftOut: 2, tooLong: 1, withLogin: 0 };

  it("comes back once", () => {
    session.stashLinksPayload(payload);
    assert.deepEqual(session.takeStashedLinksPayload(), payload);
    assert.equal(session.takeStashedLinksPayload(), null);
  });

  it("is checked again on the way out", () => {
    session.stashLinksPayload({
      links: [{ url: "javascript:alert(1)", title: "x" }, ...links],
      leftOut: "9",
    });
    assert.deepEqual(session.takeStashedLinksPayload(), {
      links,
      leftOut: 0,
      tooLong: 0,
      withLogin: 0,
    });
    session.stashLinksPayload({ links: "nonsense" });
    assert.equal(session.takeStashedLinksPayload(), null);
  });

  it("is forgotten when its reader signs out, and waits when nobody was signed in", () => {
    for (const [before, now, kept] of [
      ["ada", null, false],
      ["ada", "grace", false],
      ["ada", "ada", true],
      [null, null, true],
      [null, "ada", true],
    ]) {
      session.stashLinksPayload(payload);
      session.dropLinksOnSignOut(before, now);
      assert.equal(session.takeStashedLinksPayload() !== null, kept, `${before} to ${now}`);
    }
  });
});
