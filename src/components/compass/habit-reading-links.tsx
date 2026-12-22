import {
  useCreateLink,
  useHabitLinks,
  useRemoveLink,
  useSetLinkMode,
} from "@/hooks/use-reading-links.ts";
import { useShelfItems } from "@/hooks/use-shelf-queries.ts";
import { useLibraryStore } from "@/lib/store";
import type { LinkMode, LinkSourceType, ReadingLink } from "@/lib/api/reading-links";

const KINDS: Record<LinkSourceType, { name: string; when: (title: string) => string }> = {
  book: { name: "A book", when: (t) => `When I update ${t}` },
  tv: { name: "A series", when: (t) => `When I tick an episode of ${t}` },
  movie: { name: "A movie", when: (t) => `When I watch ${t}` },
  folder: { name: "A folder", when: (t) => `When an article in ${t} is archived` },
};

/**
 * Books, series, movies and saved-post folders that can tick this habit.
 * Optional: a habit with none behaves as before, and you can always tick it
 * yourself. Changes apply at once (like Pause), not on Save.
 */
export function HabitReadingLinks({ habitId }: { habitId: string }) {
  const links = useHabitLinks(habitId);
  const shelf = { query: "", limit: 50 };
  const books = useShelfItems({ ...shelf, type: "book", status: "in_progress" });
  const shows = useShelfItems({ ...shelf, type: "tv", status: "in_progress" });
  const movies = useShelfItems({ ...shelf, type: "movie", status: "to_try" });
  const folders = useLibraryStore((st) => st.folders);
  const create = useCreateLink();
  const setMode = useSetLinkMode();
  const remove = useRemoveLink();

  const all = links.data ?? [];
  // Finished things keep their link (and the days it counted) but step out of the way.
  const current = all.filter((l) => l.sourceStatus !== "done");
  const finished = all.filter((l) => l.sourceStatus === "done");
  const linkedIds = new Set(all.map((l) => l.sourceId));
  const groups: { type: LinkSourceType; label: string; items: { id: string; title: string }[] }[] =
    [
      { type: "book" as const, label: "Books you're reading", items: books.data ?? [] },
      { type: "tv" as const, label: "Series you're watching", items: shows.data ?? [] },
      { type: "movie" as const, label: "Movies to watch", items: movies.data ?? [] },
      {
        type: "folder" as const,
        label: "Saved-post folders",
        items: folders.map((f) => ({ id: f.id, title: f.name })),
      },
    ]
      .map((g) => ({ ...g, items: g.items.filter((x) => !linkedIds.has(x.id)) }))
      .filter((g) => g.items.length > 0);

  const add = (value: string) => {
    const [type, id] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)];
    create.mutate({
      sourceType: type as LinkSourceType,
      sourceId: id,
      targetType: "habit",
      targetId: habitId,
      // A folder has nowhere to ask, so it ticks automatically.
      ...(type === "folder" ? { mode: "auto" as const } : {}),
    });
  };

  const list = (items: ReadingLink[]) => (
    <ul style={{ display: "grid", gap: 8, margin: "4px 0 8px", padding: 0, listStyle: "none" }}>
      {items.map((l) => (
        <li key={l.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <span style={{ flex: "1 1 100%", minWidth: 0 }}>
            {l.sourceType === "folder" ? "Folder: " : ""}
            {l.sourceTitle ?? KINDS[l.sourceType].name}
          </span>
          <select
            className="cp-input"
            style={{ width: "auto" }}
            aria-label={KINDS[l.sourceType].when(l.sourceTitle ?? "it")}
            value={l.mode}
            onChange={(e) => setMode.mutate({ id: l.id, mode: e.target.value as LinkMode })}
          >
            {l.sourceType !== "folder" ? <option value="ask">Ask me</option> : null}
            <option value="auto">Tick automatically</option>
            <option value="off">Do nothing</option>
          </select>
          <button
            type="button"
            className="cp-btn cp-btn--sm"
            onClick={() => remove.mutate(l.id)}
            aria-label={`Stop counting ${l.sourceTitle ?? "it"}`}
          >
            Unlink
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="cp-field">
      <span>Reading and watching that counts</span>
      {current.length > 0 ? list(current) : null}
      {groups.length > 0 ? (
        <select
          className="cp-input"
          aria-label="Add a book, series, movie or folder"
          disabled={create.isPending}
          value=""
          onChange={(e) => e.target.value && add(e.target.value)}
        >
          <option value="">Add a book, series, movie or folder…</option>
          {groups.map((g) => (
            <optgroup key={g.type} label={g.label}>
              {g.items.map((x) => (
                <option key={x.id} value={`${g.type}:${x.id}`}>
                  {x.title}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      ) : all.length === 0 ? (
        <small>Start a book or a series on your shelves, then link it here.</small>
      ) : null}
      {finished.length > 0 ? (
        <details style={{ marginTop: 8 }}>
          <summary style={{ cursor: "pointer" }}>Finished ({finished.length})</summary>
          {list(finished)}
        </details>
      ) : null}
      <small>
        Optional. When you update a linked book, tick an episode, watch a movie or archive an
        article in a linked folder, this habit can be ticked for you. Days already counted stay if
        you unlink.
      </small>
    </div>
  );
}
