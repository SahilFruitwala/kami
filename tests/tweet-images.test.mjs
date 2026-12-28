import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tweetToArticle } from "../src/lib/extract-tweet.server.ts";

const URL_ = "https://x.com/kami/status/1";
const tweet = (text, photos = [{ url: "https://pbs.twimg.com/media/a.jpg" }]) => ({
  text,
  author: { name: "Kami", screen_name: "kami" },
  media: { photos },
});

describe("a post that is only pictures", () => {
  for (const text of ["", "https://t.co/abc123"]) {
    it(`is saved with its pictures (text: "${text}")`, () => {
      const article = tweetToArticle(tweet(text), URL_);
      assert.equal(article.title, "Post by @kami");
      assert.match(article.contentHtml, /src="https:\/\/pbs\.twimg\.com\/media\/a\.jpg/);
      assert.doesNotMatch(article.contentHtml, /t\.co/);
    });
  }

  it("is still nothing with neither words nor pictures", () => {
    assert.equal(tweetToArticle(tweet("", []), URL_), null);
  });
});
