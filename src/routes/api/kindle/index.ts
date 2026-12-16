import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { getKindle, kindleSettingsInput, saveKindle } from "@/server/services/kindle";

export const Route = createFileRoute("/api/kindle/")({
  server: {
    handlers: {
      GET: apiHandler({}, ({ userId }) => getKindle(userId)),
      PUT: apiHandler({ body: kindleSettingsInput }, ({ userId, body }) =>
        saveKindle(userId, body),
      ),
    },
  },
});
