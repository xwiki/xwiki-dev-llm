// The board: every run as a card, in the column of its stage. A card moves when its run does, so none can be dragged.
import { changeIn } from "./compare.js";
import { trackerOf } from "./trackers.js";

const COLUMNS = { triage: "Triage", reproduce: "Reproduce", fix: "Fix and checks", review: "Review",
  pull: "Pull request", after: "After the merge" };
const STATUS = { waiting: "Waiting for you", running: "Working", queued: "In the queue", watching: "Watching",
  later: "For later", stopped: "Stopped" };
const ORDER = Object.keys(STATUS);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const ENDS = { merged: "Merged", closed: "Pull request closed", refused: "Not taken",
  "not taken": "Not taken", "set aside": "Taken off the board" };

/** Makes `node` lead to the issue in its tracker, in another tab. */
export function toIssue(node, key) {
  node.textContent = key;
  const { name, issues } = trackerOf(key);
  node.href = `${issues}${encodeURIComponent(key)}`;
  node.target = "_blank";
  node.rel = "noreferrer";
  node.title = `Open it in ${name}`;
  return node;
}

// Not one in an address or in a longer name, nor a standard or an advisory, which are written alike.
const STANDARDS = "AES|[AL]?GPL|CVE|ES|HTTP|ISO|JAVA|JDK|MD|RFC|RSA|SHA|SSL|TLS|UTF|WCAG";
const MENTION = new RegExp(`(?<![\\w/.=-])(?!(?:${STANDARDS})-)([A-Z][A-Z0-9]+-[1-9]\\d*)(?![\\w/-]|\\.\\d)`);
/** Splits a text at the issues it mentions: their keys are at the odd places. */
export const mentions = (text) => text.split(MENTION);

/** What a run took from the operator. */
export const mine = ({ operatorMs, answers }) =>
  `${Math.ceil(operatorMs / 60_000)} min of yours, ${answers} ${answers === 1 ? "answer" : "answers"}`;

/** What the fixes that wait change on the screen: the board is drawn again at each step of any issue. */
const changes = new Map();
const idOf = ({ key, glance: { view } }) => [key, view.of, view.before, view.after].join(" ");
function changeOf(run) {
  const { key, glance: { view } } = run;
  const url = (name) => `${name}?run=${encodeURIComponent(key)}&of=${encodeURIComponent(view.of)}`;
  const id = idOf(run);
  if (!changes.has(id)) {
    const place = document.createElement("div");
    place.className = "change";
    changes.set(id, place);
    changeIn([view.before, view.after].map((name) => Object.assign(new Image(), { src: url(name), alt: view.title })))
      .then((canvas) => canvas && place.append(canvas), () => changes.delete(id));
  }
  return changes.get(id);
}
/** How many of the things expected are true, and whether one is not. */
export const ticks = (marks) => {
  const wrong = marks.includes("wrong");
  return `${wrong ? "✕" : marks.includes("unknown") ? "?" : "✓"} ${
    marks.filter((mark) => mark === "right").length} of ${marks.length} expected`;
};

/** How much a fix leaves to read and to decide. */
export const effort = ({ lines, points }) => [
  lines !== undefined && (lines === 0 ? "No code, only tests or text"
    : `${lines} ${lines === 1 ? "line" : "lines"} of code`),
  points > 0 && `${points} ${points === 1 ? "point" : "points"} to look at`].filter(Boolean).join(", ");
/** Of two runs that wait, the one that takes the operator less time first: what can be merged, before questions. */
export const byEffort = ({ glance: one }, { glance: other }) => {
  if (!one || !other) return Number(!one) - Number(!other);
  return one.points - other.points || (one.lines ?? Infinity) - (other.lines ?? Infinity) || 0;
};

/** Draws `runs` in `root`; `el` makes an element whose content is put there as text, and `see(key)` dismisses one. */
export function drawBoard(root, runs, el, see) {
  const focused = root.contains(document.activeElement) && document.activeElement.getAttribute("href");
  const card = (run, named) => {
    const { key, title, status, text, costUsd, column, proposed, glance } = run;
    // Its link covers the whole card, under the one to the issue.
    const page = el("a", title ?? "Its title is not read yet", "page");
    page.href = `#${key}`;
    const place = proposed ? "Suggested by the factory" : COLUMNS[column];
    const stop = status === "stopped" ? ": stopped" : "";
    const where = named ? `${place}${stop}` : STATUS[status];
    return el("div", [
      toIssue(el("a", "", "key"), key), page,
      el("small", [where, named && glance?.marks.length > 0 && ` · ${ticks(glance.marks)}`],
        "status"),
      named && glance && el("small", effort(glance)),
      named && glance ? el("p", glance.effect, "effect") : status !== "queued" && el("small", capital(text)),
      named && glance?.view && changeOf(run),
      !named && costUsd > 0 && el("small", dollars(costUsd)),
    ], `card ${status}`);
  };
  /** Where one that waits is: the rest of it is above. */
  const marker = ({ key, title, status }) => {
    const page = el("a", key, "page");
    page.href = `#${key}`;
    page.title = title ?? "";
    return el("div", [page, el("small", STATUS[status], "status")], `card ${status}`);
  };
  const byNeed = (one, other) => ORDER.indexOf(one.status) - ORDER.indexOf(other.status) || one.since - other.since;
  const going = runs.filter(({ status }) => status !== "done").sort(byNeed);
  const waiting = going.filter(({ needed }) => needed).sort(byEffort);
  const shown = new Set(waiting.filter(({ glance }) => glance?.view).map(idOf));
  for (const id of changes.keys()) if (!shown.has(id)) changes.delete(id);
  /** An issue that ended and that the operator did not look at: with why, as nothing else tells them. */
  const ended = ({ key, title, text, reason, closed }) => {
    const page = el("a", title ?? "Its title was not read");
    page.href = `#${key}`;
    const dismiss = el("button", "Dismiss");
    dismiss.setAttribute("aria-label", `Dismiss ${key}`);
    dismiss.addEventListener("click", () => see(key));
    const how = [ENDS[text] ?? capital(text), closed && `issue closed as ${closed}`].filter(Boolean).join(", ");
    return el("li", [el("div", [el("p", [toIssue(el("a"), key), " ", page]),
      el("p", reason ? `${how}. ${reason}` : how)]), dismiss]);
  };
  const unseen = runs.filter((run) => run.unseen)
    .sort((one, other) => Date.parse(other.endedAt) - Date.parse(one.endedAt));
  root.replaceChildren(...[
    el("h2", waiting.length > 0 ? "Waiting for you" : "Nothing waits for you"),
    waiting.filter(({ glance }) => glance).length > 1 && el("p", "The quickest to review come first."),
    waiting.length > 0 && el("div", waiting.map((run) => card(run, true)), "cards"),
    el("div", Object.entries(COLUMNS).map(([id, name]) => {
      const mine = going.filter(({ column }) => column === id);
      return el("section", [el("h3", mine.length > 0 ? `${name} (${mine.length})` : name),
        ...mine.map((run) => run.needed ? marker(run) : card(run))]);
    }), "stages"),
    unseen.length > 0 && el("h2", "Just ended"),
    unseen.length > 0 && el("ul", unseen.map(ended), "ended"),
  ].filter(Boolean));
  if (focused) root.querySelector(`[href="${CSS.escape(focused)}"]`)?.focus();
}

const minutes = (ms) => `${Math.ceil(ms / 60_000)} min`;
const lasting = (ms) => ms < 2 * 3_600_000 ? minutes(ms) : `${Math.round(ms / 3_600_000)} h`;
const dollars = (usd) => `$${usd.toFixed(2)}`;
const isBad = ({ redAfter, fate }) => Boolean(redAfter || fate?.reopened || fate?.reverted);

/** What became of a merged fix since, in a few words. */
const fateOf = ({ merge, fate, redAfter }) => {
  const wrong = [redAfter && "CI was red after it", fate?.reopened && "the issue was opened again",
    fate?.reverted && "the fix was reverted"].filter(Boolean).join(", ");
  return capital(wrong || (merge && fate ? "nothing went wrong since" : "could not be checked now"));
};
const resultOf = ({ state, closed, late }) =>
  [state === "refused" && late ? "Stopped" : ENDS[state], closed && `closed as ${closed}`].filter(Boolean).join(", ");
const FILTERS = { all: ["All", () => true], merged: ["Merged", ({ state }) => state === "merged"],
  others: ["Not merged", ({ state }) => state !== "merged"], wrong: ["Went wrong after the merge", isBad] };

/** The numbers of all the runs. */
function drawTotals(root, { merged, lastWeek, usual, full, waited, costUsd, costPerMerged, failed, unknown }, el) {
  const time = (name, { count, medianMs }) =>
    `${name}: ${count === 0 ? "not measured yet" : `${minutes(medianMs)} (median of ${count})`}.`;
  root.replaceChildren(el("ul", [
    el("li", `${merged} merged, ${lastWeek} of them in the last 7 days.`),
    el("li", `${time("Your time for a usual fix", usual)} The target is under 5 min.`),
    el("li", time("Your time for a fix that needs a full review", full)),
    el("li", waited.count === 0 ? "How long a merged fix waited for your answers: not measured yet."
      : `A merged fix waited ${lasting(waited.medianMs)} for your answers (median of ${waited.count}).`),
    el("li", `${failed} went wrong after the merge: CI red, issue opened again or fix reverted.${
      unknown > 0 ? ` ${unknown} could not be checked now.` : ""}`),
    el("li", `${dollars(costUsd)} spent in all.${costPerMerged === undefined ? ""
      : ` ${dollars(costPerMerged)} for each merged fix, with what was not taken and without what is under way.`}`),
  ]));
}

/** Draws the past issues that `filter`, one of FILTERS, and the words `search` keep. */
function drawTable(root, issues, { filter, search }, el) {
  const head = (text) => {
    const node = el("th", text);
    node.scope = "col";
    return node;
  };
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const kept = issues.filter(FILTERS[filter][1]).filter(({ key, title, reason }) =>
    words.every((word) => `${key} ${title ?? ""} ${reason ?? ""}`.toLowerCase().includes(word)));
  const row = (line) => {
    const { key, title, url, state, reason, aside, operatorMs, answers, costUsd, endedAt } = line;
    const issue = [toIssue(el("a"), key), " "];
    if (aside) issue.push(title ?? "");
    else {
      const page = el("a", title ?? "Its title was not read");
      page.href = `#${key}`;
      issue.push(page);
    }
    const pull = el("a", "pull request");
    Object.assign(pull, { href: url ?? "", target: "_blank", rel: "noreferrer" });
    const node = el("tr", [
      el("td", issue), el("td", [resultOf(line), url && ", ", url && pull]),
      el("td", state === "merged" ? fateOf(line) : reason ?? "", isBad(line) ? "wrong" : ""),
      el("td", operatorMs === undefined ? "Not measured"
        : `${minutes(operatorMs)}, ${answers} ${answers === 1 ? "answer" : "answers"}`),
      el("td", dollars(costUsd)), el("td", new Date(endedAt).toLocaleDateString()),
    ], aside ? "" : "opens");
    if (!aside) {
      node.addEventListener("click", ({ target }) => {
        // A link leads elsewhere, and text can be selected.
        if (!target.closest("a") && getSelection().isCollapsed) location.hash = key;
      });
    }
    return node;
  };
  if (kept.length === 0) return root.replaceChildren(el("p", issues.length > 0 ? "No issue matches." : "None yet."));
  return root.replaceChildren(el("div", [el("table", [
    el("thead", [el("tr", ["Issue", "Result", "Why, or what happened since", "Your time", "Cost", "Ended"].map(head))]),
    el("tbody", kept.map(row))])], "picture"));
}

/** Draws the page of the past issues, in `totals` and `table`, by what `filter` and `search` hold. */
export function drawPast({ totals, table, filter, search }, data, el) {
  drawTotals(totals, data.totals, el);
  if (filter.children.length === 0) {
    filter.append(...Object.entries(FILTERS).map(([value, [name]]) => {
      const node = el("option", name);
      node.value = value;
      return node;
    }));
  }
  const draw = () => drawTable(table, data.issues, { filter: filter.value, search: search.value }, el);
  filter.onchange = draw;
  search.oninput = draw;
  draw();
}

/** What failed in the run of an issue that ended, and the runs that were set aside before it. */
export const drawHistory = ({ earlier, notes }, el) => [
  notes.length > 0 && el("details", [el("summary", `What failed in the sessions (${notes.length})`),
    el("ul", notes.map(({ stage, source, text, times }) => el("li", `${capital(stage)}. ${source}${
      times > 1 ? `, ${times} times` : ""}: ${text}`)))]),
  earlier.length > 0 && el("h3", "Earlier runs on this issue"),
  earlier.length > 0 && el("ul", earlier.map(({ started, state, reason, costUsd }) => el("li",
    `${new Date(started).toLocaleString()}: ${state === "set aside" ? "started again before its end" : ENDS[state]}, ${
      dollars(costUsd)}.${reason ? ` ${reason}` : ""}`))),
].filter(Boolean);

const KINDS = { falseClaim: "Told wrongly", corrected: "You had to correct it", waste: "Lost time", bug: "Bug",
  design: "Code to simplify", architecture: "Architecture to improve" };
const PLACES = { rules: "What a session is told", program: "The program of the factory",
  knowledge: "The knowledge base of the plugin, not the factory" };
const VERDICTS = { confirmed: "A second session confirmed it", unsure: "A second session could not tell" };

/**
 * Draws what the reviews of the past issues found. `explain(title, text)` makes a part of a text. `ask({ own })` has
 * the factory review the issues that wait or its own code, and `correct({ started, number })` correct a finding.
 */
export function drawLearned(root, { every, own, auto, waiting, learning, correcting, refused, done },
  { el, explain, ask, correct }) {
  const busy = learning || Boolean(correcting);
  // Drawn again while something is under way: what the operator opened stays open.
  const opened = new Set([...root.querySelectorAll("details[open]")].map(({ id }) => id));
  const link = (url) => {
    const a = el("a", url);
    a.href = url;
    a.target = "_blank";
    return a;
  };
  /** Who a finding waits for. */
  const waitsFor = (started, { number, correctable, correction }) => {
    if (correcting?.started === started && correcting.number === number) return "Being corrected";
    if (correction?.dropped) return "Left out";
    if (correction?.url) return "Pull request opened";
    return correctable && !correction && auto ? "The factory will correct it" : "Waits for you";
  };
  /** What became of the correction of a finding, and the button that starts it. */
  const correctionOf = (started, { number, where, correctable, correction }) => {
    const rule = where === "knowledge";
    if (correcting?.started === started && correcting.number === number) {
      return [el("p", "Claude is working on it. It takes some minutes, and you get a notification at the end.")];
    }
    if (correction?.url) return [el("p", [el("span", rule ? "Proposed: " : "Its correction: "), link(correction.url)])];
    if (correction?.dropped) return [el("p", "You did not want this change, or it was done already.")];
    const ready = correction?.ready;
    const drop = el("button", ready ? "I do not want this change" : "Do not correct it, or it is done already");
    drop.addEventListener("click", () => correct({ started, number, drop: true }));
    drop.disabled = busy;
    if (!correctable) return [el("p", "The factory cannot correct this one by itself."), el("p", drop)];
    const start = el("button", (ready && "Open its pull request") || (correction && "Try again")
      || (rule ? "Propose it for the knowledge base" : "Correct it, and open the pull request"));
    start.disabled = busy;
    start.addEventListener("click", () => {
      start.disabled = true;
      correct({ started, number });
    });
    return [...ready ? explain("The factory prepared this change and proved it",
      ready.texts.body.replace(/^#+ /gm, "").replace(/^\* /gm, "- ").replaceAll("**", "")) : [],
      correction?.stopped && el("p", `${rule ? "Not proposed" : "Its correction stopped"}: ${correction.stopped}`),
      auto && !correction && el("p", "Nothing for you to do: the factory prepares one correction each time an issue "
        + "ends, the oldest first. You can also ask for this one now."),
      el("p", [start, " ", drop])].filter(Boolean);
  };
  const button = (label, what) => {
    const node = el("button", label);
    node.addEventListener("click", () => {
      node.disabled = true;
      ask(what);
    });
    return node;
  };
  const finding = (started, one) => {
    const { kind, title, issues, said, evidence, where, change, proof, check, number } = one;
    const details = el("details", [
      el("summary", `${waitsFor(started, one)} · ${KINDS[kind]}: ${title.replaceAll("`", "")}`),
      ...[["Issues", issues.join(", ")], ["What was said", said], ["What shows it", evidence],
        [VERDICTS[check.verdict], check.why], [PLACES[where], check.better || change],
        ["How to prove the change", proof]].flatMap(([name, content]) => explain(name, content)),
      ...correctionOf(started, one),
    ]);
    details.id = `${started} ${number}`;
    details.open = opened.has(details.id);
    return details;
  };
  const review = ({ started, kind, runs, costUsd, findings, stopped }) => {
    const kept = findings.filter(({ check }) => check.verdict !== "refuted");
    const refuted = findings.length - kept.length;
    return [
      el("h3", `${new Date(started).toLocaleDateString()}: ${
        kind ? `its own code, ${KINDS[kind].toLowerCase()}` : runs.map(({ key }) => key).join(", ")}`),
      el("p", stopped ? `It stopped: ${stopped}`
        : `${kept.length === 0 ? "Nothing to correct" : `${kept.length} to look at`}${
          refuted > 0 ? `, ${refuted} left out because the second session refuted them` : ""}. ${dollars(costUsd)}.`),
      ...kept.map((one) => finding(started, one)),
    ];
  };
  const state = learning ? "Claude is reading the runs of the last issues, or the code of the factory. It takes some "
    + "minutes, and you get a notification at the end."
    : `${waiting.length === 0 ? "No issue ended" : `${waiting.join(", ")} ended`} since the last review.${
      every ? ` One starts by itself when an issue ends and ${every} wait for it.` : ""}${
      own ? ` After ${own.every} of them, the factory reviews its own code.` : ""}`;
  root.replaceChildren(el("h2", "What the factory can do better"), el("p", state),
    ...refused ? [el("p", `Not corrected: ${refused}`)] : [],
    ...!busy && waiting.length > 0 ? [button("Review them now", {})] : [],
    ...!busy && own ? [button("Review its own code now", { own: true })] : [],
    ...done.flatMap(review));
}
