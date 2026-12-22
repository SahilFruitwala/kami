import { parseBulkUrls } from "@/lib/session-article.ts";

type SharedParams = { url?: string; text?: string; title?: string };

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * The first http(s) URL in a Web Share Target payload. Android apps often put
 * the link in `text` ("Check this https://…"), so `url` is tried first, then
 * `text`. Any other scheme (`javascript:`, `data:`, `file:`, `intent:`) is
 * refused, so only a real web link can ever reach the save call.
 */
export function parseSharedUrl({ url, text }: SharedParams): string | null {
  for (const source of [url, text]) {
    if (!source) continue;
    const found = parseBulkUrls(source).find(isHttpUrl);
    if (found) return found;
  }
  return null;
}

/**
 * Same-origin `/share?…` path carrying the original share params, used as the
 * sign-in return target. Always a relative path, never an absolute URL.
 */
export function buildSharePath({ url, text, title }: SharedParams): string {
  const params = new URLSearchParams();
  if (url) params.set("url", url);
  if (text) params.set("text", text);
  if (title) params.set("title", title);
  const qs = params.toString();
  return qs ? `/share?${qs}` : "/share";
}
