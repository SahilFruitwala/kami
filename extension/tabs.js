// Explains the `tabs` permission before the browser asks for it.

const api = globalThis.browser ?? globalThis.chrome;
const allow = document.getElementById("allow");
const status = document.getElementById("status");

allow.addEventListener("click", async () => {
  // Must be the first thing this click does, or the browser refuses to ask.
  const granted = await api.permissions.request({ permissions: ["tabs"] });
  if (!granted) {
    status.textContent =
      "No problem: nothing was read. Saving one page at a time works as before. Press Continue if you change your mind.";
    return;
  }
  allow.disabled = true;
  status.textContent = "Opening KAMI…";
  void api.runtime.sendMessage({ type: "tabs" });
});

document.getElementById("cancel").addEventListener("click", async () => {
  const tab = await api.tabs.getCurrent();
  void api.tabs.remove(tab.id);
});
