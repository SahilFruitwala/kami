// Save to KAMI — the toolbar button (Alt+Shift+K), its menu, and the link menu.
// What each of them does is in actions.js.

import { createActions } from "./actions.js";

const api = globalThis.browser ?? globalThis.chrome;
const kami = createActions(api);

const MENU = {
  ask: "kami-save-ask",
  tabs: "kami-save-tabs",
  link: "kami-save-link",
};

api.action.onClicked.addListener((tab) => {
  void kami.savePage(tab);
});

// Menus normally outlive a restart, but not always when the extension's files
// were replaced by hand. One at a time, or the second run would add duplicates.
let menus = Promise.resolve();
function createMenus() {
  menus = menus.then(async () => {
    await api.contextMenus.removeAll();
    const add = (id, title, context) =>
      api.contextMenus.create({ id, title, contexts: [context] }, () => api.runtime.lastError);
    add(MENU.ask, "Save with folder or tags…", "action");
    add(MENU.tabs, "Save all open tabs…", "action");
    add(MENU.link, "Save link to KAMI", "link");
  });
  return menus;
}
api.runtime.onInstalled.addListener(createMenus);
api.runtime.onStartup.addListener(createMenus);

api.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU.ask) void kami.savePage(tab, { ask: true });
  if (info.menuItemId === MENU.tabs) void kami.askForTabs(tab);
  if (info.menuItemId === MENU.link && info.linkUrl) void kami.saveLink(info.linkUrl, tab);
});

// From our own problem.html and tabs.html, never from a web page. The answer
// tells the page when nothing happened, so it can offer the button again.
api.runtime.onMessage.addListener((message, sender, answer) => {
  if (sender.id !== api.runtime.id || !sender.tab) return;
  if (!String(sender.url || "").startsWith(api.runtime.getURL(""))) return;
  const { id, windowId } = sender.tab;
  let work;
  if (message?.type === "retry") work = kami.retry(String(message.id), id);
  if (message?.type === "tabs") {
    work = kami.saveTabs(windowId, id).then((tried) => (tried ? "started" : "blocked"));
  }
  if (!work) return;
  work.then(answer, () => answer("failed"));
  return true; // answered later
});
