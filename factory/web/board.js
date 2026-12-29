// The board: every run as a card, in the column of its stage. A card moves when its run does, so none can be dragged.
import { changeIn } from "./compare.js";
import { trackerOf } from "./trackers.js";

const COLUMNS = { triage: "Triage", reproduce: "Reproduce", fix: "Fix and checks", review: "Review",
  pull: "Pull request", after: "After the merge" };
/** How far the stage of a column is: the higher, the nearer to the end. */
export const stageOf = (column) => Object.keys(COLUMNS).indexOf(column);
const STATUS = { waiting: "Waiting for you", running: "Claude works", queued: "In the queue", watching: "Watching",
  forum: "Waiting for the forum",
  later: "For later", stopped: "Stopped" };
const ORDER = Object.keys(STATUS);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
/** Where a run is, in the few words that a narrow card has room for: its page says the rest. */
export function shortly({ status, text }) {
  const [first] = text.split(/, asked on |\. /);
  if (status === "running") return `${STATUS.running}: ${lower(text.split(/[:…]/)[0])}`;
  if (status === "watching") return capital(first.replace(/ on ci\.xwiki\.org…?$/, ""));
  return status === "forum" && /^not to merge/.test(text) ? capital(first) : STATUS[status];
}
const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);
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

/** What the fix of `run` gives, for the box that has it finished next. */
export const atAGlance = (run, el) => run.glance ? [el("p", run.glance.effect, "effect"),
  run.glance.marks.length > 0 && el("small", ticks(run.glance.marks)),
  run.glance.view && changeOf(run)].filter(Boolean) : [];

/**
 * Draws `runs` in `root`; `el` makes an element whose content is put there as text, `see(key)` dismisses one, and
 * `answer(key, id, choice)` answers the question `id` of one. `next` is what to finish next, as finishNext() gives it.
 */
export function drawBoard(root, runs, el, { see, answer, next }) {
  const focused = root.contains(document.activeElement) && document.activeElement.getAttribute("href");
  /** Lets one that stopped in the middle go on, without opening it. */
  const goOn = ({ key, goOn: { id, text } }) => {
    const button = el("button", capital(text));
    button.setAttribute("aria-label", `${key}: ${text}`);
    button.addEventListener("click", () => {
      button.disabled = true;
      // Once it is taken, the board is drawn again.
      answer(key, id, "g").then(({ ok }) => ok, () => false).then((ok) => {
        button.disabled = ok;
      });
    });
    return button;
  };
  const card = (run, named) => {
    const { key, title, status, text, column, proposed, glance, halted, held } = run;
    // Its link covers the whole card, under the one to the issue.
    const page = el("a", title ?? "Its title is not read yet", "page");
    page.href = `#${key}`;
    page.title = named ? "" : `${title ?? ""}\n${capital(text)}`;
    const place = proposed ? "Suggested by the factory" : COLUMNS[column];
    const where = named ? `${place}${halted ? ": stopped" : ""}` : shortly(run);
    return el("div", [
      toIssue(el("a", "", "key"), key), page,
      el("small", [where, named && glance?.marks.length > 0 && ` · ${ticks(glance.marks)}`],
        "status"),
      named && held && el("small", held, "held"),
      named && glance && el("small", effort(glance)),
      named && glance ? el("p", glance.effect, "effect")
        : named && el("small", halted || capital(text)),
      named && glance?.view && changeOf(run),
      named && run.goOn && goOn(run),
    ], `card ${status}${halted ? " halted" : ""}`);
  };
  /** Where one that waits is: the rest of it is above. */
  const marker = ({ key, title, status, halted }) => {
    const page = el("a", key, "page");
    page.href = `#${key}`;
    page.title = title ?? "";
    return el("div", [page, el("small", halted ? "Stopped: needs you" : STATUS[status], "status")],
      `card ${status}${halted ? " halted" : ""}`);
  };
  const byNeed = (one, other) => ORDER.indexOf(one.status) - ORDER.indexOf(other.status) || one.since - other.since;
  const going = runs.filter(({ status }) => status !== "done").sort(byNeed);
  const waiting = going.filter(({ needed, halted }) => needed && !halted).sort(byEffort);
  const stopped = going.filter(({ needed, halted }) => needed && halted);
  const shown = new Set(waiting.filter(({ glance }) => glance?.view).map(idOf));
  for (const id of changes.keys()) if (!shown.has(id)) changes.delete(id);
  /** An issue that ended and that the operator did not look at: with why, as nothing else tells them. */
  const ended = ({ key, title, text, reason, closed }) => {
    const page = el("a", title ?? "Its title was not read");
    page.href = `#${key}`;
    page.title = reason ?? "";
    const dismiss = el("button", "Dismiss");
    dismiss.setAttribute("aria-label", `Dismiss ${key}`);
    dismiss.addEventListener("click", () => see(key));
    const how = [ENDS[text] ?? capital(text), closed && `issue closed as ${closed}`].filter(Boolean).join(", ");
    return el("li", [el("p", [el("b", how), " ", toIssue(el("a"), key), " ", page, reason && ` ${reason}`]
      .filter(Boolean)), dismiss]);
  };
  const seeAll = () => {
    const button = el("button", "Dismiss all");
    button.addEventListener("click", () => unseen.forEach(({ key }) => see(key)));
    return button;
  };
  const others = waiting.filter(({ key }) => key !== next?.run);
  const unseen = runs.filter((run) => run.unseen)
    .sort((one, other) => Date.parse(other.endedAt) - Date.parse(one.endedAt));
  root.replaceChildren(...[
    stopped.length > 0 && el("h2", `Stopped until you answer (${stopped.length})`, "alert"),
    stopped.length > 0 && el("div", stopped.map((run) => card(run, true)), "cards"),
    next && el("h2", "Finish next"), ...next?.nodes ?? [],
    others.length > 0 && el("h2", next ? "Also waiting for you here" : "Waiting for you"),
    waiting.length + stopped.length === 0 && !next && el("h2", "Nothing waits for you"),
    others.filter(({ glance }) => glance).length > 1 && el("p", "The quickest to review come first."),
    others.length > 0 && el("div", others.map((run) => card(run, true)), "cards"),
    el("div", Object.entries(COLUMNS).map(([id, name]) => {
      const mine = going.filter(({ column }) => column === id);
      return el("section", [el("h3", mine.length > 0 ? `${name} (${mine.length})` : name),
        ...mine.map((run) => run.needed ? marker(run) : card(run))]);
    }), "stages"),
    unseen.length > 0 && el("div", [el("h2", `Just ended (${unseen.length})`), unseen.length > 1 && seeAll()]
      .filter(Boolean), "read"),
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
function drawTotals(root,
  { merged, lastWeek, usual, full, waited, advised, costUsd, costPerMerged, failed, unknown }, el) {
  const box = (number, name, more) => el("div", [el("b", number), el("span", name), more && el("small", more)]
    .filter(Boolean));
  const time = ({ count, medianMs }, name, more) => box(count === 0 ? "–" : minutes(medianMs), name,
    [count === 0 ? "not measured yet" : `median of ${count}`, more].filter(Boolean).join(", "));
  root.replaceChildren(el("div", [
    box(`${merged}`, "merged", `${lastWeek} in the last 7 days`),
    box(`${failed}`, "went wrong after the merge", ["CI red, issue opened again or fix reverted",
      unknown > 0 && `${unknown} could not be checked now`].filter(Boolean).join(". ")),
    time(usual, "of your time for a usual fix", "target: under 5 min"),
    time(full, "of your time for a full review"),
    box(waited.count === 0 ? "–" : lasting(waited.medianMs), "that a merged fix waited for your answers",
      waited.count === 0 ? "not measured yet" : `median of ${waited.count}`),
    advised.count > 0 && box(`${advised.same} of ${advised.count}`, "of your decisions are what Claude advised"),
    box(costPerMerged === undefined ? "–" : dollars(costPerMerged), "for each merged fix",
      `with those not taken. ${dollars(costUsd)} spent in all, with what is under way`),
  ].filter(Boolean), "counts"));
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
