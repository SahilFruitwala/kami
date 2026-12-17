import { strFromU8, unzipSync } from "fflate";

/** Per-file cap on what is unpacked: a hostile zip can't blow up memory. */
const MAX_ENTRY_BYTES = 8_000_000;

export function isZip(name: string, bytes: Uint8Array): boolean {
  return /\.zip$/i.test(name) || (bytes[0] === 0x50 && bytes[1] === 0x4b);
}

export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/**
 * Unpack the entries `want` accepts (by full path) as text, keyed by path.
 * macOS resource-fork folders are always skipped.
 */
export function unzipText(bytes: Uint8Array, want: (path: string) => boolean): Map<string, string> {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) =>
        !f.name.endsWith("/") &&
        !f.name.startsWith("__MACOSX/") &&
        f.originalSize <= MAX_ENTRY_BYTES &&
        want(f.name),
    });
  } catch {
    throw new Error("That zip file couldn't be opened.");
  }
  return new Map(Object.entries(files).map(([path, data]) => [path, strFromU8(data)]));
}

/** Entry paths in the zip (no unpacking). */
export function listZip(bytes: Uint8Array): string[] {
  const names: string[] = [];
  try {
    unzipSync(bytes, {
      filter: (f) => {
        if (!f.name.endsWith("/") && !f.name.startsWith("__MACOSX/")) names.push(f.name);
        return false;
      },
    });
  } catch {
    throw new Error("That zip file couldn't be opened.");
  }
  return names;
}
