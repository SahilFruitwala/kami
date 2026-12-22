/**
 * A sign-in return target taken from `?redirect_url=`. Only a same-origin
 * relative path is honoured (`/share?…`); anything else — an absolute URL,
 * a protocol-relative `//host`, a backslash trick — falls back, so the login
 * page can never be used as an open redirect.
 */
export function safeReturnPath(raw: unknown, fallback = "/app"): string {
  if (typeof raw !== "string") return fallback;
  const value = raw.trim();
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  try {
    const parsed = new URL(value, "https://kami.invalid");
    if (parsed.origin !== "https://kami.invalid") return fallback;
    // `/.//host` and `/a/..//host` resolve to `//host`, which a browser reads as another site.
    if (parsed.pathname.startsWith("//")) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
