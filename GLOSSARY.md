# Kami

A calm personal reading library: saved articles, shelves and habits for a single reader, who can share a shelf made for sharing.

## Language

### Reading

**Article**:
A piece of writing the reader saved to their library, owned by exactly one user.
_Avoid_: Item, post, link (when the clean text exists)

**Gist**:
The AI summary of an article: a TL;DR, a handful of key points and a suggested folder.
_Avoid_: Summary card, AI summary

**Tidy**:
Removing clutter blocks (ads, sponsor slots, subscribe prompts, footers) from an article's saved copy without rewriting any of its text; happens automatically after a single save.
_Avoid_: Clean, clean-up (in code), sanitize (that's the HTML safety pass)

**Original copy**:
An article's body as captured, before Tidy, kept so the reader can restore it.
_Avoid_: Raw HTML, backup

**Collection**:
A named list of articles in an order the reader chose; an article can be in several. Deleting one never deletes articles.
_Avoid_: Playlist, folder (a folder files an article in one place and has no order), shelf, list

**Up Next**:
The one collection, if any, whose first unread article leads Home.
_Avoid_: Queue (in the interface), reading plan

### Listening

**Narration**:
The spoken audio of an article's full text, made only when its owner asks for it and private to them.
_Avoid_: Audio, TTS, podcast, read-aloud (read-aloud was the old browser voice)

**Narration part**:
One stretch of an article's text spoken in a single Deepgram call; a narration is built from its parts in order.
_Avoid_: Chunk, segment

**Narration allowance**:
How many characters a user may still have narrated, granted by the operator; every user starts at zero.
_Avoid_: Credits, quota, balance (on its own)

**Reservation**:
The part of a narration allowance set aside for a narration that has started but not finished; it becomes a spend as parts finish, or returns when the narration is deleted.
_Avoid_: Hold, lock

**Deepgram balance**:
The money left in the operator's Deepgram account, which pays for every narration regardless of who asked for it. Never shown in the app.
_Avoid_: Credits, remaining credit

### Shelves

**Shared shelf**:
A named shelf of one type, made to be shared, whose members see and change the same items, notes and progress. Never one of a reader's own shelves.
_Avoid_: Group, team, shared list, public shelf

**Shelf owner**:
The member who made a shared shelf; the only one who can rename or delete it, remove people or change its join code.
_Avoid_: Admin, owner (on its own, where the operator could be meant)

**Editor**:
Any other member of a shared shelf; can add, change and remove items, and leave.
_Avoid_: Guest, collaborator, viewer

**Join code**:
The secret, shown as a link or as 16 characters, that lets a signed-in user join a shared shelf until the shelf owner replaces it or turns it off.
_Avoid_: Password, token, view code

### People

**Operator**:
The person who runs this Kami deployment and pays its third-party bills; grants narration allowance and AI access.
_Avoid_: Admin, owner
