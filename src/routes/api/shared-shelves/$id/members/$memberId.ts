import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { removeMember, sharedMemberParams } from "@/server/services/shared-shelves";

export const Route = createFileRoute("/api/shared-shelves/$id/members/$memberId")({
  server: {
    handlers: {
      DELETE: apiHandler({ params: sharedMemberParams }, ({ userId, params }) =>
        removeMember(userId, params),
      ),
    },
  },
});
