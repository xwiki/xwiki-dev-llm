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
  // What the operator folded or opened stays so.
  const wasOpen = Object.fromEntries([...root.querySelectorAll("details")].map(({ id, open }) => [id, open]));
  const fold = (id, name, rows, open) => {
    const node = el("details", [el("summary", `${name} (${rows.length})`), ...rows]);
    node.id = id;
    node.open = wasOpen[id] ?? open;
    return node;
  };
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
  root.replaceChildren(...[
    el("h2", waiting.length > 0 ? "Waiting for you" : "Nothing waits for you"),
    waiting.length > 0 && el("div", waiting.map((run) => card(run, true)), "cards"),
    el("div", Object.entries(COLUMNS).map(([id, name]) => {
      const mine = going.filter(({ column }) => column === id);
      return el("section", [el("h3", mine.length > 0 ? `${name} (${mine.length})` : name),
        ...mine.map((run) => card(run))]);
    }), "stages"),
    refused.length > 0 && fold("refused", "Not taken", refused.map((run) => el("div", [
      row(run, run.closed ? ` Closed in JIRA as ${run.closed}` : ""), el("p", run.reason || "No reason was given.")],
    "refused")), true),
    taken.length > 0 && fold("finished", "Finished",
      taken.map((run) => row(run, ` ${ENDS[run.text] ?? run.text}, ${mine(run)}`)), taken.length <= 5),
  ].filter(Boolean));
  if (focused) root.querySelector(`[href="${CSS.escape(focused)}"]`)?.focus();
}

const minutes = (ms) => `${Math.ceil(ms / 60_000)} min`;
const dollars = (usd) => `$${usd.toFixed(2)}`;
const isBad = ({ redAfter, fate }) => Boolean(redAfter || fate?.reopened || fate?.reverted);

/** What became of a fix, in a few words. */
function fateOf({ state, merge, fate, redAfter }) {
  if (state !== "merged") return state === "closed" ? "Closed without a merge" : capital(state);
  return ["Merged", redAfter && "CI red after it", fate?.reopened && "issue opened again", fate?.reverted && "reverted",
    merge && !fate && "not checked since"].filter(Boolean).join(", ");
}

/** Draws the numbers of all the runs in `root`. */
export function drawReport(root, { issues, refused, totals }, el) {
  const { merged, lastWeek, usual, full, costUsd, costPerMerged, failed, unknown } = totals;
  const time = (name, { count, medianMs }) =>
    `${name}: ${count === 0 ? "not measured yet" : `${minutes(medianMs)} (median of ${count})`}.`;
  const head = (text) => {
    const node = el("th", text);
    node.scope = "col";
    return node;
  };
  const row = (line) => {
    const { key, title, url, fullReview, operatorMs, answers, sentBack, fixes, costUsd: cost, activeMs } = line;
    const page = el("a", "pull request");
    Object.assign(page, { href: url ?? "", target: "_blank", rel: "noreferrer" });
    const review = fullReview ? "Full" : "Usual";
    return el("tr", [
      el("td", [toJira(el("a"), key), ` ${title ?? ""}`]),
      el("td", [fateOf(line), url && ", ", url && page], isBad(line) ? "wrong" : ""),
      ...[operatorMs === undefined ? "Not measured" : minutes(operatorMs), String(answers),
        fullReview === undefined ? "Not yet" : review, String(sentBack), String(fixes), dollars(cost),
        minutes(activeMs)].map((text) => el("td", text)),
    ]);
  };
  root.replaceChildren(...[
    el("ul", [
      el("li", `${merged} merged, ${lastWeek} of them in the last 7 days.`),
      el("li", `${time("Your time for a usual fix", usual)} The target is under 5 min.`),
      el("li", time("Your time for a fix that needs a full review", full)),
      el("li", `${failed} went wrong after the merge: CI red, issue opened again or fix reverted.${
        unknown > 0 ? ` ${unknown} could not be checked now.` : ""}`),
      el("li", `${dollars(costUsd)} spent in all.${costPerMerged === undefined ? ""
        : ` ${dollars(costPerMerged)} for each merged fix, with what was not taken and without what is under way.`}`),
    ]),
    issues.length > 0 && el("div", [el("table", [
      el("thead", [el("tr", ["Issue", "State", "Your time", "Answers", "Review", "Sent back by you", "Fix sessions",
        "Cost", "Time at work"].map(head))]),
      el("tbody", issues.map(row)),
    ])], "picture"),
    refused.length > 0 && el("h3", "Not taken"),
    ...refused.map(({ key, title, reason, costUsd: cost }) => el("p", [toJira(el("a"), key),
      ` ${[title, reason ?? "Taken off the board."].filter(Boolean).join(": ")} (${dollars(cost)})`])),
  ].filter(Boolean));
}
