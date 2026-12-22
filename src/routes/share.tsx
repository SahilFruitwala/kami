import { createFileRoute } from "@tanstack/react-router";
import { ShareConfirm } from "@/components/share/share-confirm.tsx";

type ShareSearch = {
  url?: string;
  text?: string;
  title?: string;
};

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 4000) : undefined;
}

/**
 * Web Share Target (see `share_target` in site.webmanifest). When KAMI is
 * installed as an app, the OS share sheet sends `?url=&text=&title=` here.
 * Any site can link to this page, so loading it only *shows* the link: the
 * save happens on the reader's own tap (see `ShareConfirm`).
 */
export const Route = createFileRoute("/share")({
  validateSearch: (search: Record<string, unknown>): ShareSearch => ({
    url: str(search.url),
    text: str(search.text),
    title: str(search.title),
  }),
  component: SharePage,
});

function SharePage() {
  const search = Route.useSearch();
  // Another shared link starts over, rather than keeping the last one's "Saved".
  return <ShareConfirm key={`${search.url}\n${search.text}`} {...search} />;
}
