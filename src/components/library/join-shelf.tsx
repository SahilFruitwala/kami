import { useEffect, useId, useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { CardPage } from "@/components/card-page.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useJoinSharedShelf, useShelfInvite } from "@/hooks/use-shared-shelves.ts";
import { authPath } from "@/lib/auth/return-path";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { errorMessage } from "@/lib/errors";
import { focusNextHeading, focusOnMount } from "@/lib/focus.ts";
import { dropInvite, keepInvite, takeInvite } from "@/lib/invite-code.ts";
import { SHELF_THINGS, codeFromInput } from "@/lib/shelf-sharing.ts";
import { shelfPath, type ShelfTab } from "@/lib/shelves.ts";

const JOIN_PATH = "/shelves/join";

/**
 * Answer an invite to a shared shelf. Opening the link joins nothing: you see
 * whose shelf it is and how you'll appear on it, then decide.
 */
export function JoinShelf() {
  const { user, isPending } = useCurrentUserState();
  // Null until the address has been read, which only the browser can do.
  const [invite, setInvite] = useState<{ code: string | null; bad: boolean } | null>(null);
  const code = invite?.code;

  useEffect(() => {
    const read = () => {
      const found = takeInvite();
      // Reading clears the address, so a second look finds nothing: keep the first answer.
      setInvite((now) => (now && !found.code && !found.bad ? now : found));
    };
    read();
    // Pasting another invite link into this tab changes only the fragment.
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  if (isPending || !invite) {
    return (
      <CardPage>
        <p role="status" className="text-sm text-ink-muted">
          Opening the invite…
        </p>
      </CardPage>
    );
  }

  // Said before asking anyone to sign in: there is nothing to sign in for yet.
  if (!code && (user || invite.bad)) {
    return (
      <EnterCode
        badLink={invite.bad}
        onCode={(next) => {
          keepInvite(next);
          setInvite({ code: next, bad: false });
        }}
      />
    );
  }

  if (!user || !code) {
    return (
      <CardPage>
        <h1 className="text-lg font-medium">You’re invited to a shared shelf</h1>
        <p className="mt-2 text-sm text-ink-muted">
          Sign in to see whose it is and decide whether to join.
        </p>
        <Button
          size="lg"
          className="mt-5 w-full"
          render={<a href={authPath("/login", JOIN_PATH)} />}
          nativeButton={false}
        >
          Sign in
        </Button>
        <Button
          size="lg"
          variant="outline"
          className="mt-2 w-full"
          render={<a href={authPath("/sign-up", JOIN_PATH)} />}
          nativeButton={false}
        >
          Create an account
        </Button>
      </CardPage>
    );
  }

  return (
    <Invite
      key={code}
      code={code}
      onAnother={() => {
        dropInvite();
        setInvite({ code: null, bad: false });
      }}
    />
  );
}

function EnterCode({
  badLink,
  onCode,
}: {
  /** They followed a link whose code isn't one, such as a link cut short. */
  badLink: boolean;
  onCode: (code: string) => void;
}) {
  const fieldId = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState(
    badLink
      ? "That invite link is broken or cut short. Ask for it again, or type the code here."
      : "",
  );

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const code = codeFromInput(text);
    if (code) onCode(code);
    else setError("That isn’t an invite code. It has 16 letters and numbers.");
  }

  return (
    <CardPage>
      <h1 className="text-lg font-medium">Join a shared shelf</h1>
      <form onSubmit={onSubmit} className="mt-4 space-y-3">
        <label htmlFor={fieldId} className="block text-sm text-ink-muted">
          Invite code or link
        </label>
        <Input
          id={fieldId}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError("");
          }}
          placeholder="ABCD-1234-EFGH-5678"
          autoFocus
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-invalid={error !== ""}
          aria-describedby={error ? `${fieldId}-error` : undefined}
        />
        {error ? (
          <p id={`${fieldId}-error`} role="alert" className="text-sm text-hanko">
            {error}
          </p>
        ) : null}
        <Button type="submit" size="lg" className="w-full" disabled={!text.trim()}>
          Continue
        </Button>
      </form>
      <BackHome />
    </CardPage>
  );
}

function Invite({ code, onAnother }: { code: string; onAnother: () => void }) {
  const navigate = useNavigate();
  const invite = useShelfInvite(code);
  const join = useJoinSharedShelf();

  function open(id: string, type: ShelfTab) {
    dropInvite();
    focusNextHeading();
    void navigate({ to: shelfPath(type), search: { shelf: id }, replace: true });
  }

  if (invite.isPending) {
    return (
      <CardPage>
        <p role="status" className="text-sm text-ink-muted">
          Opening the invite…
        </p>
      </CardPage>
    );
  }

  if (invite.isError) {
    return (
      <CardPage>
        <div role="alert">
          <h1 ref={focusOnMount} tabIndex={-1} className="text-lg font-medium outline-none">
            Can’t open this invite
          </h1>
          <p className="mt-2 text-sm text-ink-muted">
            {errorMessage(invite.error, "Something went wrong. Please try again.")}
          </p>
        </div>
        <Button size="lg" className="mt-5 w-full" onClick={onAnother}>
          Enter another code
        </Button>
        <Button
          size="lg"
          variant="outline"
          className="mt-2 w-full"
          disabled={invite.isFetching}
          onClick={() => void invite.refetch()}
        >
          Try again
        </Button>
        <BackHome />
      </CardPage>
    );
  }

  const { name, type, ownerName, memberCount, youAppearAs, joinedId } = invite.data;

  if (joinedId) {
    return (
      <CardPage>
        <h1
          ref={focusOnMount}
          tabIndex={-1}
          className="text-lg font-medium outline-none [overflow-wrap:anywhere]"
        >
          You’re already on “{name}”
        </h1>
        <Button size="lg" className="mt-5 w-full" onClick={() => open(joinedId, type)}>
          Open the shelf
        </Button>
      </CardPage>
    );
  }

  return (
    <CardPage>
      <p className="text-sm text-ink-muted">{ownerName} invited you to a shared shelf</p>
      <h1
        ref={focusOnMount}
        tabIndex={-1}
        className="mt-1 font-display text-3xl leading-tight outline-none [overflow-wrap:anywhere]"
      >
        {name}
      </h1>
      <p className="mt-2 text-sm text-ink-muted">
        A shelf of {SHELF_THINGS[type]}, with {memberCount}{" "}
        {memberCount === 1 ? "person" : "people"} on it.
      </p>
      <ul className="mt-4 list-disc space-y-1.5 pl-5 text-sm text-ink-soft">
        <li>
          Others will see you as <strong className="font-semibold text-ink">{youAppearAs}</strong>,
          and what you do on this shelf.
        </li>
        <li>Everyone on it can add, change and remove things, and shares notes and progress.</li>
        <li>The rest of your library stays private.</li>
      </ul>
      {join.isError ? (
        <p role="alert" className="mt-4 text-sm font-medium text-hanko">
          {errorMessage(join.error, "Couldn't join. Please try again.")}
        </p>
      ) : null}
      <Button
        size="lg"
        className="mt-5 w-full"
        disabled={join.isPending}
        onClick={() =>
          join.mutate(code, {
            onSuccess: (shelf) => {
              toast.success(`You joined “${name}”`);
              open(shelf.id, shelf.type);
            },
          })
        }
      >
        {join.isPending ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : null}
        Join shelf
      </Button>
      <BackHome label="Not now" />
    </CardPage>
  );
}

function BackHome({ label = "Back to KAMI" }: { label?: string }) {
  return (
    <Button
      size="lg"
      variant="ghost"
      className="mt-2 w-full"
      render={<Link to="/app" onClick={dropInvite} />}
      nativeButton={false}
    >
      {label}
    </Button>
  );
}
