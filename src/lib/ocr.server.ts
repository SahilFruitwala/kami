import "@tanstack/react-start/server-only";
import path from "node:path";
import eng from "@tesseract.js-data/eng";
import sharp from "sharp";
import { createWorker, PSM, type Worker } from "tesseract.js";
import { htmlImageSources, proxiedImageTarget } from "./image-url.ts";
import { imageStore, loadImage } from "./image-store.server.ts";
import { ocrToHtml } from "./ocr-layout.ts";
import { decodeBasicEntities } from "./xml.ts";

/**
 * Reads the text in an article's images with Tesseract, on this server: no
 * image is sent to a third party. English only. A failure never fails the
 * caller; that image is simply left without text.
 */

/** Cost bounds for one article. */
const MAX_IMAGES = 20;
const TIME_BUDGET_MS = 30_000;
/** Below these sizes it is an avatar, icon or spacer. */
const MIN_WIDTH = 200;
const MIN_HEIGHT = 60;

/** Tesseract reads dark text on white, at a generous size, far better. */
async function prepare(bytes: Uint8Array): Promise<Buffer | null> {
  const { width = 0, height = 0 } = await sharp(bytes).metadata();
  if (width < MIN_WIDTH || height < MIN_HEIGHT) return null;
  const grey = await sharp(bytes).flatten({ background: "#fff" }).grayscale().png().toBuffer();
  const { channels } = await sharp(grey).stats();
  let image = sharp(grey);
  if (channels[0]!.mean < 110) image = image.negate({ alpha: false });
  return image
    .resize({ width: Math.min(width * 3, 2400), height: 6000, fit: "inside" })
    .png()
    .toBuffer();
}

async function startWorker(): Promise<Worker> {
  const worker = await createWorker("eng", 1, {
    // The language data ships with the app; nothing is downloaded at run time.
    // The package's own `langPath` is its larger, slower model.
    langPath: path.join(eng.langPath, "..", "4.0.0_best_int"),
    cacheMethod: "none",
    errorHandler: (err) => console.error("[ocr] worker", err),
  });
  await worker.setParameters({
    // Its default treats the image as one block, merging headings and columns.
    tessedit_pageseg_mode: PSM.AUTO,
    preserve_interword_spaces: "1",
  });
  return worker;
}

async function readImage(worker: Worker, image: Buffer): Promise<string> {
  const { data } = await worker.recognize(image, {}, { blocks: true });
  const paragraphs = (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.map((p) =>
      p.lines.map((l) => ({
        text: l.text.trimEnd(),
        confidence: l.confidence,
        x0: l.bbox.x0,
        x1: l.bbox.x1,
      })),
    ),
  );
  return ocrToHtml(paragraphs);
}

/** The text of each readable image in `contentHtml`, keyed by its `src`. */
export async function readImages(contentHtml: string): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  const sources = [...new Set(htmlImageSources(contentHtml))].slice(0, MAX_IMAGES);
  if (!sources.length) return texts;
  const deadline = Date.now() + TIME_BUDGET_MS;
  let worker: Worker | null = null;
  try {
    for (const src of sources) {
      if (Date.now() >= deadline) break;
      // `src` is read from HTML text, so its `&amp;`s are still encoded there.
      const target = proxiedImageTarget(decodeBasicEntities(src));
      if (!target) continue;
      try {
        const fetched = await loadImage(imageStore(), target);
        if (!fetched.ok) continue;
        const image = await prepare(fetched.bytes);
        if (!image) continue;
        worker ??= await startWorker();
        const text = await readImage(worker, image);
        if (text) texts.set(decodeBasicEntities(src), text);
      } catch (err) {
        console.error("[ocr] could not read", target, err);
      }
    }
  } finally {
    await worker?.terminate().catch(() => undefined);
  }
  return texts;
}
