/** Public contact details, shown on /privacy and /support. Baked in at build time. */

/** `VITE_SUPPORT_EMAIL`: an address you are happy to publish. Empty when not set. */
export const SUPPORT_EMAIL = (import.meta.env.VITE_SUPPORT_EMAIL ?? "").trim();
export const SUPPORT_ISSUES_URL = "https://github.com/SahilFruitwala/kami/issues";
