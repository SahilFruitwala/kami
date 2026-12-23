import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Copy, LoaderCircle, LogOut, RefreshCw, Trash2, UserMinus } from "lucide-react";
import { toast } from "sonner";
import { Segmented } from "@/components/gloss/index.ts";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { useManageSharedShelf, useShelfActivity } from "@/hooks/use-shared-shelves.ts";
import type { SharedShelfDetail } from "@/lib/api/shared-shelves";
import { confirmAction } from "@/lib/confirm.ts";
import { errorMessage, toastError } from "@/lib/errors";
import { activityText } from "@/lib/shelf-labels.ts";
import {
  MAX_MEMBERS,
  MAX_SHELF_NAME,
  formatJoinCode,
  inviteUrl,
  joinedOn,
  timeAgo,
} from "@/lib/shelf-sharing.ts";

type Tab = "people" | "activity";
type Member = SharedShelfDetail["members"][number];

/** Everything about a shared shelf itself: who is on it, inviting, what happened, leaving. */
export function SharedShelfDialog({
  shelf,
  open,
  onClose,
  onGone,
}: {
  shelf: SharedShelfDetail;
  open: boolean;
  onClose: () => void;
  /** After leaving or deleting it. */
  onGone: () => void;
}) {
  const [tab, setTab] = useState<Tab>("people");
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[85dvh] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="pr-8 [overflow-wrap:anywhere]">{shelf.name}</DialogTitle>
          <DialogDescription>
            Everyone here can add, change and remove things, and shares the same notes and progress.
            Nothing else in anyone’s library is shared.
          </DialogDescription>
        </DialogHeader>
        <div>
          <Segmented<Tab>
            size="sm"
            label="Show"
            value={tab}
            onChange={setTab}
            options={[
              { id: "people", label: "People" },
              { id: "activity", label: "Activity" },
            ]}
          />
        </div>
        {tab === "people" ? <People shelf={shelf} onGone={onGone} /> : <Activity shelf={shelf} />}
      </DialogContent>
    </Dialog>
  );
}

function People({ shelf, onGone }: { shelf: SharedShelfDetail; onGone: () => void }) {
  const { leave, remove, removeMember } = useManageSharedShelf(shelf.id);
  const isOwner = shelf.role === "owner";
  const listRef = useRef<HTMLUListElement>(null);
  const [refocus, setRefocus] = useState(0);
  // The button that was pressed went with the person; stay in the dialog.
  useEffect(() => {
    if (refocus) listRef.current?.focus();
  }, [refocus]);
  // People without a name all read "A member", so say when they joined, to the second:
  // a link sent to a group is often opened by several at once.
  const names = shelf.members.map((m) => m.name);
  const joinedText = (m: Member) =>
    joinedOn(m.joinedAt, names.indexOf(m.name) !== names.lastIndexOf(m.name));

  async function onRemoveMember({ id, name, ...m }: Member) {
    const ok = await confirmAction({
      title: `Remove ${name} from “${shelf.name}”?`,
      description: `They ${joinedText({ id, name, ...m })}. They lose access straight away. What they added stays.${shelf.code ? " The join code is replaced, so the old link stops working for everyone." : ""}`,
      confirmLabel: "Remove",
    });
    if (!ok) return;
    try {
      const { removed, codeReplaced } = await removeMember.mutateAsync(id);
      const said = removed ? `Removed ${name}` : `${name} had already left`;
      toast.success(codeReplaced ? `${said}. There’s a new code.` : said);
    } catch (e) {
      toastError(e, "Couldn't remove them.");
    }
    setRefocus((n) => n + 1);
  }

  async function onLeave() {
    const ok = await confirmAction({
      title: `Leave “${shelf.name}”?`,
      description: "You won’t see it any more. What you added stays on it.",
      confirmLabel: "Leave",
    });
    if (!ok) return;
    try {
      await leave.mutateAsync();
      toast.success(`Left “${shelf.name}”`);
      onGone();
    } catch (e) {
      toastError(e, "Couldn't leave the shelf.");
    }
  }

  async function onDelete() {
    const things = `${shelf.itemCount} ${shelf.itemCount === 1 ? "thing" : "things"}`;
    const ok = await confirmAction({
      title: `Delete “${shelf.name}” for everyone?`,
      description: `The shelf and the ${things} on it, with notes and progress, are deleted for good. This can’t be undone.`,
      confirmLabel: "Delete shelf",
    });
    if (!ok) return;
    try {
      await remove.mutateAsync();
      toast.success(`Deleted “${shelf.name}”`);
      onGone();
    } catch (e) {
      toastError(e, "Couldn't delete the shelf.");
    }
  }

  return (
    <div className="space-y-6">
      <ul
        ref={listRef}
        tabIndex={-1}
        aria-label="People on this shelf"
        className="divide-y divide-line outline-none"
      >
        {shelf.members.map((m) => (
          <li key={m.id} className="flex min-h-12 items-center gap-3 py-1.5">
            <span
              aria-hidden="true"
              className="grid size-8 shrink-0 place-items-center rounded-full bg-paper-warm font-display text-base text-ink-soft"
            >
              {m.name.charAt(0).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1 font-sans text-sm text-ink [overflow-wrap:anywhere]">
              {m.name}
              {m.isYou ? <span className="text-ink-muted"> (you)</span> : null}
              <span className="block text-xs text-ink-muted first-letter:uppercase">
                {joinedText(m)}
              </span>
            </span>
            <span className="font-sans text-xs text-ink-muted">
              {m.role === "owner" ? "Owner" : "Editor"}
            </span>
            {isOwner && !m.isYou ? (
              <Button
                variant="ghost"
                size="icon-lg"
                disabled={removeMember.isPending}
                onClick={() => void onRemoveMember(m)}
                aria-label={`Remove ${m.name}, ${joinedText(m)}`}
                className="text-ink-muted hover:text-hanko"
              >
                <UserMinus aria-hidden="true" />
              </Button>
            ) : null}
          </li>
        ))}
      </ul>

      {isOwner ? (
        <>
          <Invite shelf={shelf} />
          <Rename shelf={shelf} />
          <div className="border-t border-line pt-4">
            <Button
              variant="ghost"
              disabled={remove.isPending}
              onClick={() => void onDelete()}
              className="-ml-4 text-hanko hover:bg-hanko/10"
            >
              <Trash2 aria-hidden="true" />
              Delete shelf
            </Button>
          </div>
        </>
      ) : (
        <div className="border-t border-line pt-4">
          <Button
            variant="ghost"
            disabled={leave.isPending}
            onClick={() => void onLeave()}
            className="-ml-4 text-hanko hover:bg-hanko/10"
          >
            <LogOut aria-hidden="true" />
            Leave shelf
          </Button>
        </div>
      )}
    </div>
  );
}

function Invite({ shelf }: { shelf: SharedShelfDetail }) {
  const { newCode, revokeCode } = useManageSharedShelf(shelf.id);
  const headingId = useId();
  const busy = newCode.isPending || revokeCode.isPending;
  // Making, replacing and turning off swap the buttons; focus goes to the main one now there.
  const mainRef = useRef<HTMLButtonElement>(null);
  const [refocus, setRefocus] = useState(0);
  useEffect(() => {
    if (refocus) mainRef.current?.focus();
  }, [refocus]);
  const onSettled = () => setRefocus((n) => n + 1);
  const link = shelf.code ? inviteUrl(window.location.origin, shelf.code) : null;
  const full = shelf.memberCount >= MAX_MEMBERS;

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Copied the ${what}`);
    } catch {
      toast.error(`Couldn't copy. Select the ${what} and copy it yourself.`);
    }
  }

  async function onReplace() {
    const ok = await confirmAction({
      title: "Replace the invite link and code?",
      description: "The current ones stop working. People already on the shelf stay.",
      confirmLabel: "Replace",
      destructive: false,
    });
    if (!ok) return;
    newCode.mutate(undefined, {
      onError: (e) => toastError(e, "Couldn't replace it."),
      onSettled,
    });
  }

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h3 id={headingId} className="kami-label text-ink-muted">
        Invite people
      </h3>
      {!shelf.sharingOn ? (
        <p className="font-sans text-sm text-ink-soft">
          Sharing is switched off for your account, so only you can see this shelf and no one can
          join. Nothing has been deleted.
        </p>
      ) : link && shelf.code ? (
        <>
          <p className="font-sans text-sm text-ink-soft">
            {full
              ? `The shelf is full: it can have ${MAX_MEMBERS} people.`
              : "Anyone signed in to KAMI with this link or code can join and edit, so send it only to people you trust."}
          </p>
          <div className="flex items-center gap-2">
            <Input
              readOnly
              value={link}
              aria-label="Invite link"
              onFocus={(e) => e.target.select()}
              className="min-w-0 flex-1"
            />
            <Button ref={mainRef} onClick={() => void copy(link, "link")}>
              <Copy aria-hidden="true" />
              Copy link
            </Button>
          </div>
          <p className="flex flex-wrap items-center gap-x-2 font-sans text-sm text-ink-soft">
            Or the code
            <code className="font-mono text-ink select-all">{formatJoinCode(shelf.code)}</code>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void copy(formatJoinCode(shelf.code!), "code")}
            >
              Copy code
            </Button>
            <span className="basis-full text-xs text-ink-muted [overflow-wrap:anywhere]">
              To use the code, open {window.location.host}/shelves/join.
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void onReplace()}>
              <RefreshCw aria-hidden="true" />
              Replace
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                revokeCode.mutate(undefined, {
                  onSuccess: () => toast.success("Invite turned off"),
                  onError: (e) => toastError(e, "Couldn't turn it off."),
                  onSettled,
                })
              }
            >
              Turn off invite
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="font-sans text-sm text-ink-soft">
            No one can join right now. Make a link to invite people; you can turn it off again.
          </p>
          <Button
            ref={mainRef}
            disabled={busy}
            onClick={() =>
              newCode.mutate(undefined, {
                onError: (e) => toastError(e, "Couldn't make a link."),
                onSettled,
              })
            }
          >
            {newCode.isPending ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            ) : null}
            Make an invite link
          </Button>
        </>
      )}
    </section>
  );
}

function Rename({ shelf }: { shelf: SharedShelfDetail }) {
  const { rename } = useManageSharedShelf(shelf.id);
  const fieldId = useId();
  // Null until typed in, so it follows the saved name, and typing survives a refetch.
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? shelf.name;
  const changed = name.trim() !== "" && name.trim() !== shelf.name;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!changed || rename.isPending) return;
    rename.mutate(name.trim(), {
      onSuccess: () => {
        setTyped((now) => (now === name ? null : now));
        toast.success("Renamed the shelf");
      },
      onError: (err) => toastError(err, "Couldn't rename it."),
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-1.5">
      <label htmlFor={fieldId} className="kami-label text-ink-muted">
        Shelf name
      </label>
      <div className="flex gap-2">
        <Input
          id={fieldId}
          value={name}
          onChange={(e) => setTyped(e.target.value)}
          maxLength={MAX_SHELF_NAME}
          autoComplete="off"
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="outline" disabled={!changed || rename.isPending}>
          Rename
        </Button>
      </div>
    </form>
  );
}

const PAGE = 20;
const MOST = 100;

function Activity({ shelf }: { shelf: SharedShelfDetail }) {
  const [limit, setLimit] = useState(PAGE);
  const query = useShelfActivity(shelf.id, limit, true);
  const entries = query.data;

  if (!entries) {
    return query.isError ? (
      <div role="alert" className="space-y-3 py-4 text-center">
        <p className="font-sans text-sm text-ink-soft">
          {errorMessage(query.error, "Couldn't load the activity.")}
        </p>
        <Button variant="outline" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    ) : (
      <div className="space-y-3" aria-busy="true" aria-label="Loading activity">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    );
  }

  return (
    <div>
      <ul aria-label="Activity" className="divide-y divide-line">
        {entries.map((a) => (
          <li key={a.id} className="py-2.5 font-sans text-sm text-ink-soft">
            <p className="[overflow-wrap:anywhere]">
              <span className="font-semibold text-ink">{a.actor.isYou ? "You" : a.actor.name}</span>{" "}
              {activityText(shelf.type, a)}
            </p>
            <time dateTime={a.at} className="text-xs text-ink-muted">
              {timeAgo(a.at)}
            </time>
          </li>
        ))}
      </ul>
      {entries.length >= limit && limit < MOST ? (
        <Button
          variant="ghost"
          className="mt-2"
          disabled={query.isFetching}
          onClick={() => setLimit((n) => Math.min(MOST, n + PAGE))}
        >
          Show more
        </Button>
      ) : null}
    </div>
  );
}
