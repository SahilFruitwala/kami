import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { replaceArticleBody, replaceInCollections } from "@/server/services/collections";

export const Route = createFileRoute("/api/collections/replace-article")({
  server: {
    handlers: {
      POST: apiHandler({ body: replaceArticleBody }, ({ userId, body }) =>
        replaceInCollections(userId, body),
      ),
    },
  },
});
