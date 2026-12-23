// Says what went wrong and offers to try again. The page's title and address
// come from the web, so everything is set as text, never as HTML.

import { createActions } from "./actions.js";
import { PROBLEMS } from "./lib.js";

const api = globalThis.browser ?? globalThis.chrome;
const kami = createActions(api);
const id = new URLSearchParams(location.search).get("id") || "";
const el = (name) => document.getElementById(name);

function show(problem, job) {
  document.title = `${problem.title} — KAMI`;
  el("title").textContent = problem.title;
  el("text").textContent = problem.text;
  el("retry").hidden = !problem.retry;
  el("sign-in").hidden = !problem.signIn;
  el("options").hidden = !problem.options;
  if (problem.signIn) el("retry").classList.remove("main");
  el("page").hidden = !job?.url;
  el("page-title").textContent = job?.title || "";
  el("page-url").textContent = job?.url || "";
  el("title").focus();
}

el("retry").addEventListener("click", () => {
  el("retry").disabled = true;
  el("text").textContent = "Trying again…";
  // The answer is this tab going to KAMI, or to a new problem.
  void api.runtime.sendMessage({ type: "retry", id });
});
el("sign-in").addEventListener("click", async () => {
  void api.tabs.create({ url: `${await kami.kamiOrigin()}/app` });
});
el("options").addEventListener("click", () => void api.runtime.openOptionsPage());

const job = await kami.readProblem(id);
show(PROBLEMS[job?.kind] ?? PROBLEMS.expired, job);
