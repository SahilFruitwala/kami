import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { readArticleImages } from "@/server/services/image-text";
import { articleIdParams } from "@/server/services/library";

export const Route = createFileRoute("/api/library/image-text/$id")({
  server: {
    handlers: {
      POST: apiHandler({ params: articleIdParams, rateLimit: "ocr" }, ({ userId, params }) =>
        readArticleImages(userId, params.id),
      ),
    },
  },
});
