# Save to KAMI — browser extension

A toolbar button (and **Alt+Shift+K**) that captures the page you're reading
in your own browser and hands it to KAMI. Because the page is read from your
tab, it works behind bot walls and on posts you're signed in to (e.g. paid
Substack posts), and nothing travels in a URL, so long articles aren't cut off.

Right-click any link → **Save link to KAMI** saves it by URL instead.

Right-click the **toolbar button** for two more:

- **Save with folder or tags…** captures the page the same way, but KAMI asks
  for a folder and tags first. Nothing is saved until you press Save.
- **Save all open tabs…** lists the web pages open in this window in KAMI, up to
  50, so you can untick some, choose a folder and tags, and save the rest. Only
  their addresses and titles are sent. KAMI says how many tabs it left out, and
  why: past the 50, an address over 2,000 characters, or one with a password in it. KAMI then opens each link itself, without
  your sign-ins, so a page behind a login may come out as its sign-in page or
  without text. For those, use the button on the page. Tabs in private windows
  are never listed.

If something goes wrong, a page says what happened, with **Retry** where trying
again can help. Retrying reads the page again: a captured page is never stored.
Closing KAMI's tab while it loads cancels the save, without an error.

## Permissions

| Permission                           | Why                                                          |
| ------------------------------------ | ------------------------------------------------------------ |
| `activeTab`, `scripting`             | Read the page you click the button on, and hand it to KAMI   |
| `storage`                            | Your KAMI address, and (in memory only) what to retry        |
| `contextMenus`                       | The right-click entries                                      |
| Your KAMI address                    | Hand pages over to it, and to nowhere else                   |
| `tabs` (optional, asked when needed) | See the addresses and titles of your open tabs, to list them |

`tabs` is asked for the first time you choose **Save all open tabs…**, after a
page that explains it; browsers may word it as reading your browsing history.
Say no and everything else works as before. You can take it back in the
browser's extension settings.

## Install (unpacked)

**Chrome / Edge / Brave**

1. Open `chrome://extensions`, turn on **Developer mode**.
2. **Load unpacked** → pick this `extension/` folder.

**Firefox (121+)**

1. Open `about:debugging#/runtime/this-firefox`.
2. **Load Temporary Add-on…** → pick `extension/manifest.json`.
3. Click the toolbar button once — the options page opens; press **Save**
   to grant access to your KAMI address.

## Self-hosting

The extension defaults to `https://kami.simplystupidapps.com`. To point it at
your own deployment, open the extension's **Options**, enter your KAMI URL and
press **Save**; the browser asks for permission to hand pages to that address.

## Updating

It isn't in a store, so it doesn't update itself. After pulling a new version,
press **Reload** on the extension's card (Chrome) or load it again (Firefox).
Older versions keep working with a newer KAMI.

## How it works

1. `snapshot()` in `actions.js` copies the active tab (`activeTab` +
   `scripting`), dropping scripts, styles and embeds.
2. It opens `<KAMI>/capture`, checks that the tab really ended up there, and
   injects a tiny script that answers the page's `kami:ready` ping with the
   snapshot (`kami:capture`) or the list of tabs (`kami:links`) via
   `window.postMessage`. `kami:received` says KAMI has it.
3. `/capture` stashes it and routes to Home, which runs full server-side
   extraction (site rules + Defuddle) and saves the clean copy, or shows the
   review step first.

| File                        | What it holds                                       |
| --------------------------- | --------------------------------------------------- |
| `background.js`             | The button and the menus                            |
| `actions.js`                | What they do                                        |
| `lib.js`                    | Which tabs to list, address checks, the error texts |
| `tabs.html`, `problem.html` | The permission page and the error page              |

The protocol is defined in `src/lib/bookmarklet.ts` and
`src/lib/capture-handoff.ts`; keep `snapshot()` in step with `SNAPSHOT_SRC`
there. Tests: `tests/extension.test.mjs`, `tests/capture-handoff.test.mjs`.
