// The board: every run as a card, in the column of its stage. A card moves when its run does, so none can be dragged.
const COLUMNS = { triage: "Triage", reproduce: "Reproduce", fix: "Fix and checks", review: "Review",
  pull: "Pull request", after: "After the merge" };
const STATUS = { waiting: "Waiting for you", running: "Working", queued: "In the queue", watching: "Watching",
  stopped: "Stopped" };
const ORDER = Object.keys(STATUS);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const ENDS = { merged: "Merged", closed: "Closed without a merge" };

/** Makes `node` lead to the issue in JIRA, in another tab. */
export function toJira(node, key) {
  node.textContent = key;
  node.href = `https://jira.xwiki.org/browse/${encodeURIComponent(key)}`;
  node.target = "_blank";
  node.rel = "noreferrer";
  node.title = "Open it in JIRA";
  return node;
}

/** What a run took from the operator. */
export const mine = ({ operatorMs, answers }) =>
  `${Math.ceil(operatorMs / 60_000)} min of yours, ${answers} ${answers === 1 ? "answer" : "answers"}`;

/** Draws `runs` in `root`; `el` makes an element whose content is put there as text. */
export function drawBoard(root, runs, el) {
  const focused = root.contains(document.activeElement) && document.activeElement.getAttribute("href");
  const open = root.querySelector("details")?.open;
  const card = ({ key, title, status, text, costUsd, column }, named) => {
    // Its link covers the whole card, under the one to JIRA.
    const page = el("a", title ?? "Its title is not read yet", "page");
    page.href = `#${key}`;
    return el("div", [
      toJira(el("a", "", "key"), key), page,
      el("small", named ? COLUMNS[column] : STATUS[status], "status"), el("small", capital(text)),
      !named && el("small", `$${costUsd.toFixed(2)}`),
    ], `card ${status}`);
  };
  const byNeed = (one, other) => ORDER.indexOf(one.status) - ORDER.indexOf(other.status) || one.since - other.since;
  const going = runs.filter(({ status }) => status !== "done").sort(byNeed);
  const waiting = going.filter(({ status }) => status === "waiting");
  const done = runs.filter(({ status }) => status === "done");
  const row = (run, said) => {
    const link = el("a", run.title ?? "Its title was not read");
    link.href = `#${run.key}`;
    const details = el("a", "Details");
    details.href = link.href;
    details.setAttribute("aria-label", `Details of ${run.key}`);
    return el("p", [toJira(el("a"), run.key), " ", link, said, " ", details]);
  };
  // Why matters more than the rest for an issue that was not taken, so it is there without a click.
  const refused = done.filter(({ text }) => text === "not taken");
  const taken = done.filter((run) => !refused.includes(run));
  const ended = taken.length > 0 && el("details", [el("summary", `Finished (${taken.length})`),
    ...taken.map((run) => row(run, ` ${ENDS[run.text] ?? run.text}, ${mine(run)}`))]);
  // A short list hides nothing, unless the operator closed it.
  if (ended) ended.open = open ?? taken.length <= 5;
  root.replaceChildren(...[
    el("h2", waiting.length > 0 ? "Waiting for you" : "Nothing waits for you"),
    waiting.length > 0 && el("div", waiting.map((run) => card(run, true)), "cards"),
    el("div", Object.entries(COLUMNS).map(([id, name]) => {
      const mine = going.filter(({ column }) => column === id);
      return el("section", [el("h3", mine.length > 0 ? `${name} (${mine.length})` : name),
        ...mine.map((run) => card(run))]);
    }), "stages"),
    refused.length > 0 && el("section", [el("h2", "Not taken"), ...refused.map((run) => el("div", [
      row(run, run.closed ? ` Closed in JIRA as ${run.closed}` : ""), el("p", run.reason || "No reason was given.")],
    "refused"))]),
    ended,
  ].filter(Boolean));
  if (focused) root.querySelector(`[href="${CSS.escape(focused)}"]`)?.focus();
}
