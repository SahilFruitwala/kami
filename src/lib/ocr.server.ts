import "@tanstack/react-start/server-only";
import path from "node:path";
import eng from "@tesseract.js-data/eng";
import sharp from "sharp";
import { createWorker, PSM, type Worker } from "tesseract.js";
import type { ImageReading } from "./add-image-text.ts";
import { htmlImageSources, proxiedImageTarget } from "./image-url.ts";
import { imageStore, loadImage } from "./image-store.server.ts";
import { UNREAD_IMAGES_NOTE } from "./image-text.ts";
import { isMostlyText, ocrToHtml } from "./ocr-layout.ts";
import { decodeBasicEntities } from "./xml.ts";

/**
 * Reads the text in an article's images with Tesseract, on this server: no
 * image is sent to a third party. English only. A failure never fails the
 * caller; that image is simply left without text.
 */

/** Cost bounds for one go at an article; the reader can carry on from there. */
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

async function readImage(worker: Worker, image: Buffer) {
  const { data } = await worker.recognize(image, {}, { blocks: true });
  const paragraphs = (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.map((p) =>
      p.lines.map((l) => ({
        text: l.text.trimEnd(),
        confidence: l.confidence,
        x0: l.bbox.x0,
        x1: l.bbox.x1,
        y0: l.bbox.y0,
        y1: l.bbox.y1,
      })),
    ),
  );
  const { width = 0, height = 0 } = await sharp(image).metadata();
  return { html: ocrToHtml(paragraphs), textFirst: isMostlyText(paragraphs, width * height) };
}

/** Read the images in `contentHtml`, carrying on from where an earlier go stopped. */
export async function readImages(contentHtml: string): Promise<ImageReading> {
  const texts = new Map<string, string>();
  const textFirst = new Set<string>();
  const note = contentHtml.indexOf(UNREAD_IMAGES_NOTE);
  // `src` is read from HTML text, so its `&amp;`s are still encoded there.
  const sources = [
    ...new Set(htmlImageSources(contentHtml.slice(Math.max(0, note))).map(decodeBasicEntities)),
  ];
  const deadline = Date.now() + TIME_BUDGET_MS;
  let worker: Worker | null = null;
  let turns = 0;
  try {
    for (const src of sources) {
      // The first image always gets its turn, so every go makes progress.
      if (turns >= MAX_IMAGES || (turns > 0 && Date.now() >= deadline)) break;
      turns += 1;
      const target = proxiedImageTarget(src);
      if (!target) continue;
      try {
        const fetched = await loadImage(imageStore(), target);
        if (!fetched.ok) continue;
        const image = await prepare(fetched.bytes);
        if (!image) continue;
        worker ??= await startWorker();
        const { html, textFirst: mostlyText } = await readImage(worker, image);
        if (!html) continue;
        texts.set(src, html);
        if (mostlyText) textFirst.add(src);
      } catch (err) {
        console.error("[ocr] could not read", target, err);
      }
    }
  } finally {
    await worker?.terminate().catch(() => undefined);
  }
  return { texts, textFirst, unreadFrom: sources[turns] ?? null };
}
