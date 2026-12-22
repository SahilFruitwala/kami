import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { lookupStatus } from "@/server/services/lookup";

export const Route = createFileRoute("/api/lookup/status")({
  server: {
    handlers: {
      GET: apiHandler({}, () => lookupStatus()),
    },
  },
});
