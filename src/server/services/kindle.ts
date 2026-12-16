import "@tanstack/react-start/server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { KindleView } from "@/lib/api/kindle";
import { getDb } from "@/lib/db.server";
import { imageStore, loadImage } from "@/lib/image-store.server.ts";
import { parseKindleAddress } from "@/lib/kindle/address.ts";
import { buildEpub, epubFileName } from "@/lib/kindle/epub.server.ts";
import { kindleMailConfig, mailEpub } from "@/lib/kindle/mail.server.ts";
import { articles, kindleSettings } from "@/lib/schema";
import { HttpError, conflict, notFound } from "@/server/http";

/**
 * Send to Kindle: one of the caller's articles as an EPUB, either downloaded
 * or emailed to the Kindle address they saved.
 */

/** Vercel caps a function's response at 4.5 MB. */
const DOWNLOAD_IMAGE_BYTES = 3_500_000;
/** Base64 adds a third, and mail providers cap messages (Resend: 40 MB). */
const EMAIL_IMAGE_BYTES = 15_000_000;

export const kindleSettingsInput = z.object({
  email: z.string().transform((raw, ctx) => {
    const address = parseKindleAddress(raw);
    if (!address) {
      ctx.addIssue({ code: "custom", message: "Enter your Kindle address, like name@kindle.com." });
      return z.NEVER;
    }
    return address;
  }),
});

async function savedAddress(userId: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db
    .select({ email: kindleSettings.email })
    .from(kindleSettings)
    .where(eq(kindleSettings.userId, userId))
    .limit(1);
  return row?.email ?? null;
}

export async function getKindle(userId: string): Promise<KindleView> {
  const config = kindleMailConfig();
  if (!config) return { enabled: false, from: null, email: null };
  return { enabled: true, from: config.from, email: await savedAddress(userId) };
}

export async function saveKindle(
  userId: string,
  { email }: z.output<typeof kindleSettingsInput>,
): Promise<KindleView> {
  const db = await getDb();
  const updatedAt = new Date();
  await db
    .insert(kindleSettings)
    .values({ userId, email, updatedAt })
    .onConflictDoUpdate({ target: kindleSettings.userId, set: { email, updatedAt } });
  return getKindle(userId);
}

async function articleEpub(userId: string, articleId: string, maxImageBytes: number) {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(articles)
    .where(and(eq(articles.userId, userId), eq(articles.id, articleId)))
    .limit(1);
  if (!row) throw notFound();
  const html = row.contentHtml || "";
  if (!html.trim() || html.includes("Saved as a link.")) {
    throw conflict("This article has no saved text yet.");
  }
  const store = imageStore();
  const epub = await buildEpub(
    {
      id: row.id,
      title: row.title,
      author: row.author || "",
      siteName: row.siteName || "",
      url: row.canonicalUrl || row.url,
      contentHtml: html,
      heroImage: row.heroImage,
    },
    { maxImageBytes, loadImage: (target) => loadImage(store, target) },
  );
  return { epub, title: row.title, filename: epubFileName(row.title) };
}

export async function downloadEpub(userId: string, articleId: string): Promise<Response> {
  const { epub, filename } = await articleEpub(userId, articleId, DOWNLOAD_IMAGE_BYTES);
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return new Response(epub, {
    headers: {
      "content-type": "application/epub+zip",
      "content-disposition": `attachment; filename="article.epub"; filename*=UTF-8''${encoded}`,
      "cache-control": "private, no-store",
    },
  });
}

export async function sendToKindle(userId: string, articleId: string): Promise<{ email: string }> {
  const config = kindleMailConfig();
  if (!config) throw new HttpError(503, "Sending to Kindle isn't set up on this server.");
  const to = await savedAddress(userId);
  if (!to) throw conflict("Add your Kindle address first.");
  const { epub, title, filename } = await articleEpub(userId, articleId, EMAIL_IMAGE_BYTES);
  try {
    await mailEpub(config, { to, title, filename, epub });
  } catch (err) {
    console.error("[kindle] send", err);
    throw new HttpError(502, "Couldn't send it right now. Try again, or download the EPUB.");
  }
  return { email: to };
}
