import { API_CACHE } from "@/lib/pwa/offline-library";

/** Register the offline worker. Production browser only. */
export function registerServiceWorker(): void {
  if (typeof window === "undefined" || !import.meta.env.PROD) return;
  if (!("serviceWorker" in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

/** Resolves once the worker handles this page's requests (never, without one). */
async function workerInCharge(): Promise<ServiceWorker> {
  const container = navigator.serviceWorker;
  await container.ready;
  if (!container.controller) {
    await new Promise((resolve) =>
      container.addEventListener("controllerchange", resolve, { once: true }),
    );
  }
  return container.controller!;
}

/**
 * Hand the worker every hashed file this page has loaded. On a first visit the
 * page loads before the worker is in charge, so without this the app's own
 * code would be missing offline.
 */
export async function cacheLoadedAssets(): Promise<void> {
  if (typeof window === "undefined" || !import.meta.env.PROD) return;
  if (!("serviceWorker" in navigator)) return;
  const worker = await workerInCharge();
  const prefix = `${window.location.origin}/assets/`;
  const urls = performance
    .getEntriesByType("resource")
    .map((entry) => entry.name)
    .filter((name) => name.startsWith(prefix));
  worker.postMessage({ type: "kami:cache-assets", urls });
}

/** Drop the cached library list (sign-out, user switch, wipe). */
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
