import { createFileRoute } from "@tanstack/react-router";
import { OWNER_HEADER } from "@/lib/pwa/offline-library";
import { apiHandler, json } from "@/server/http";
import { libraryPageQuery, loadLibraryPage } from "@/server/services/library";
import { wipeLibrary } from "@/server/services/library-folders";

export const Route = createFileRoute("/api/library/")({
  server: {
    handlers: {
      // Tagged with the verified user, so the service worker's offline copy
      // is only ever shown to them (public/sw.js).
      GET: apiHandler({ query: libraryPageQuery }, async ({ userId, query }) =>
        json(await loadLibraryPage(userId, query), { headers: { [OWNER_HEADER]: userId } }),
      ),
      DELETE: apiHandler({}, ({ userId }) => wipeLibrary(userId)),
    },
  },
});
