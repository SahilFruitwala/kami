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

api.runtime.onInstalled.addListener(async () => {
  await api.contextMenus.removeAll();
  api.contextMenus.create({
    id: MENU.ask,
    title: "Save with folder or tags…",
    contexts: ["action"],
  });
  api.contextMenus.create({
    id: MENU.tabs,
    title: "Save all open tabs…",
    contexts: ["action"],
  });
  api.contextMenus.create({
    id: MENU.link,
    title: "Save link to KAMI",
    contexts: ["link"],
  });
});

api.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU.ask) void kami.savePage(tab, { ask: true });
  if (info.menuItemId === MENU.tabs) void kami.askForTabs(tab);
  if (info.menuItemId === MENU.link && info.linkUrl) void kami.saveLink(info.linkUrl, tab);
});

// From our own problem.html and tabs.html, never from a web page.
api.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== api.runtime.id || !sender.tab) return;
  if (!String(sender.url || "").startsWith(api.runtime.getURL(""))) return;
  if (message?.type === "retry") void kami.retry(String(message.id), sender.tab.id);
  if (message?.type === "tabs") void kami.saveTabs(sender.tab.windowId, sender.tab.id);
});
