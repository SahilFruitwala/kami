import "@tanstack/react-start/server-only";
import { and, eq } from "drizzle-orm";
import type { ImageTextResult } from "@/lib/api/types";
import type { Article } from "@/lib/article-types.ts";
import { countWords, excerptOf, textFromHtml } from "@/lib/article-build.server.ts";
import { invalidateUserCache } from "@/lib/cache.server.ts";
import { getDb } from "@/lib/db.server";
import { addImageText } from "@/lib/add-image-text.ts";
import { canReadImages, UNREAD_IMAGES_NOTE, withoutImageText } from "@/lib/image-text.ts";
import { readImages } from "@/lib/ocr.server.ts";
import { articles } from "@/lib/schema";
import { notFound } from "@/server/http";
import { getArticle } from "@/server/services/library";

/** A body with fewer words than this is carried by its images. */
const LITTLE_TEXT_WORDS = 40;

function counts(contentHtml: string) {
  const words = countWords(textFromHtml(contentHtml));
  return { wordCount: words, readingMinutes: Math.max(1, Math.round(words / 200)) };
}

/**
 * Add the text of a freshly extracted article's images, before it is stored.
 * With `wanted` unset, only when the article has little text of its own.
 */
export async function withImageText(article: Article, wanted?: boolean): Promise<Article> {
  const little =
    countWords(textFromHtml(withoutImageText(article.contentHtml))) < LITTLE_TEXT_WORDS;
  if (!(wanted ?? little) || !canReadImages(article.contentHtml)) return article;
  const contentHtml = addImageText(article.contentHtml, await readImages(article.contentHtml));
  if (contentHtml === article.contentHtml) return article;
  return {
    ...article,
    contentHtml,
    excerpt:
      article.excerpt || excerptOf(textFromHtml(contentHtml.replace(UNREAD_IMAGES_NOTE, ""))),
    ...counts(contentHtml),
  };
}

/** Read the images of an article already in the library. */
export async function readArticleImages(userId: string, id: string): Promise<ImageTextResult> {
  const db = await getDb();
  const owned = and(eq(articles.id, id), eq(articles.userId, userId));
  const [row] = await db
    .select({ html: articles.contentHtml, originalHtml: articles.originalHtml })
    .from(articles)
    .where(owned)
    .limit(1);
  if (!row) throw notFound("That article is no longer in your library.");

  const result = async (status: ImageTextResult["status"]) => ({
    item: await getArticle(userId, id),
    status,
  });
  if (!canReadImages(row.html)) return result("already");
  const reading = await readImages(row.html);
  const contentHtml = addImageText(row.html, reading);
  const status = reading.unreadFrom !== null ? "partial" : reading.texts.size ? "added" : "none";
  if (contentHtml === row.html) return result(status);

  await db
    .update(articles)
    .set({
      contentHtml,
      // The Original copy gets the same text, so restoring it keeps what was read.
      originalHtml: row.originalHtml === null ? null : addImageText(row.originalHtml, reading),
      ...counts(contentHtml),
    })
    // Only onto the body that was read: a newer save wins.
    .where(and(owned, eq(articles.contentHtml, row.html)));
  await invalidateUserCache(userId, "library");
  return result(status);
}
