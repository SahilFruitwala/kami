import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { INSTALL_DISMISS_MS, isDismissed } from "../src/lib/pwa/dismissal.ts";

const manifest = JSON.parse(readFileSync("public/site.webmanifest", "utf8"));

describe("web manifest", () => {
  it("is installable", () => {
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.start_url, "/app");
    assert.equal(manifest.scope, "/");
    assert.equal(manifest.id, "/");
  });
  it("has 192 and 512 PNG icons plus a maskable one", () => {
    const has = (size, purpose) =>
      manifest.icons.some(
        (i) => i.sizes === `${size}x${size}` && i.type === "image/png" && i.purpose === purpose,
      );
    assert.ok(has(192, "any"));
    assert.ok(has(512, "any"));
    assert.ok(manifest.icons.some((i) => i.purpose === "maskable"));
  });
  it("references only icon files that exist", () => {
    for (const icon of manifest.icons) {
      assert.ok(existsSync(`public${icon.src}`), icon.src);
    }
  });
  it("keeps the share target", () => {
    assert.deepEqual(manifest.share_target, {
      action: "/share",
      method: "GET",
      params: { title: "title", text: "text", url: "url" },
    });
  });
});

describe("install dismissal window", () => {
  const now = 1_000_000_000_000;
  it("is dismissed inside the window", () => {
    assert.equal(isDismissed(now, String(now - 1000)), true);
    assert.equal(isDismissed(now, now - INSTALL_DISMISS_MS + 1), true);
  });
  it("expires after 14 days", () => {
    assert.equal(isDismissed(now, now - INSTALL_DISMISS_MS), false);
  });
  it("ignores missing, garbage and future values", () => {
    assert.equal(isDismissed(now, null), false);
    assert.equal(isDismissed(now, "abc"), false);
    assert.equal(isDismissed(now, now + 5000), false);
  });
});
