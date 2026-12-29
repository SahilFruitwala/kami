import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { deleteAccount } from "@/server/services/account";

export const Route = createFileRoute("/api/account")({
  server: {
    handlers: {
      DELETE: apiHandler({}, ({ userId }) => deleteAccount(userId)),
    },
  },
});
