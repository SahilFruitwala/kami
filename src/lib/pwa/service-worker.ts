const API_CACHE = "kami-api-v1";

/** Register the offline shell worker. Production browser only. */
export function registerServiceWorker(): void {
  if (typeof window === "undefined" || !import.meta.env.PROD) return;
  if (!("serviceWorker" in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

/** Drop cached per-user data (library JSON) on sign-out or user switch. */
export function clearServiceWorkerUserCache(): void {
  if (typeof window === "undefined") return;
  try {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.controller?.postMessage({ type: "kami:clear-user-cache" });
    }
    if ("caches" in window) void window.caches.delete(API_CACHE).catch(() => {});
  } catch {
    /* best effort */
  }
}
