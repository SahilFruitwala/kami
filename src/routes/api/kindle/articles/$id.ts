import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { apiHandler } from "@/server/http";
import { downloadEpub, sendToKindle } from "@/server/services/kindle";
import { articleIdParams } from "@/server/services/library";

export const Route = createFileRoute("/api/kindle/articles/$id")({
  server: {
    handlers: {
      GET: apiHandler({ params: articleIdParams, rateLimit: "kindle" }, ({ userId, params }) =>
        downloadEpub(userId, params.id),
      ),
      POST: apiHandler(
        { params: articleIdParams, body: z.object({}), rateLimit: "kindle" },
        ({ userId, params }) => sendToKindle(userId, params.id),
      ),
    },
  },
});
