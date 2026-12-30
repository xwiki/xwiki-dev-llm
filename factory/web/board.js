// The board: every run as a card, in the column of its stage. A card moves when its run does, so none can be dragged.
import { trackerOf } from "./trackers.js";

const COLUMNS = { idea: "Before an issue", triage: "Triage", reproduce: "Reproduce", fix: "Fix and checks",
  review: "Review", pull: "Pull request", after: "After the merge" };
/** How far the stage of a column is: the higher, the nearer to the end. */
export const stageOf = (column) => Object.keys(COLUMNS).indexOf(column);
const STATUS = { waiting: "Waiting for you", running: "Claude works", queued: "In the queue", watching: "Watching",
  forum: "Waiting for the forum",
  later: "For later", stopped: "Stopped" };
const ORDER = Object.keys(STATUS);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
/** Where a run is, in the few words that a narrow card has room for: its page says the rest. */
export function shortly({ status, text, needed, halted, glance }) {
  if (needed) return (halted && "Stopped: needs you") || (glance ? "Review the fix" : capital(text));
  const [first] = text.split(/, asked on |\. /);
  if (status === "running") return `${STATUS.running}: ${lower(text.split(/[:…]/)[0])}`;
  if (status === "watching") return capital(first.replace(/ on ci\.xwiki\.org…?$/, ""));
  return status === "forum" && /^not to merge/.test(text) ? capital(first) : STATUS[status];
}
const is = (one) => Number(Boolean(one));
const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);
const ENDS = { merged: "Merged", closed: "Pull request closed", refused: "Not taken",
  "not taken": "Not taken", "set aside": "Taken off the board" };

/**
 * Makes `node` lead to the issue in its tracker, in another tab. A run without an issue has its pull request instead,
 * with its `place` and its `url`.
 */
export function toIssue(node, key, { place, url } = {}) {
  node.textContent = place ?? key;
  const { name, issues } = place ? { name: "GitHub" } : trackerOf(key);
  node.href = place ? url : `${issues}${encodeURIComponent(key)}`;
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

/**
 * Draws `runs` in `root`; `el` makes an element whose content is put there as text, `see(key)` dismisses one, and
 * `answer(key, id, choice)` answers the question `id` of one. `others` are the cards of
 * what is no run, as cardsOf() gives them, and `elsewhere` the line on what is not on the board.
 */
export function drawBoard(root, runs, el, { see, dismiss, answer, others: all = [], elsewhere }) {
  const others = all.filter(({ over }) => !over);
  const over = all.filter((one) => one.over);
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
  const card = (run) => {
    const { key, title, status, text = "", proposed, glance, halted, held, needed, kind, link, says } = run;
    // Its link covers the whole card, under the one to the issue.
    const page = el("a", title ?? "Its title is not read yet", "page");
    page.href = run.page ?? `#${key}`;
    page.title = `${title ?? ""}\n${capital(text)}`;
    const to = link && el("a", link.label, "key");
    if (to) Object.assign(to, { href: link.url, target: "_blank", rel: "noreferrer" });
    return el("div", [
      kind ? el("small", kind) : toIssue(el("a", "", "key"), key, run), to, page,
      el("small", says ?? shortly(run), "status"),
      ...needed ? [proposed && el("small", "Suggested by the factory"), held && el("small", held, "held"),
        halted && el("small", halted), glance && el("small", effort(glance)),
        glance?.marks.length > 0 && el("small", ticks(glance.marks)), run.goOn && goOn(run)] : [],
    ], `card ${status}${halted ? " halted" : ""}`);
  };
  const byNeed = (one, other) => is(other.halted) - is(one.halted) || is(other.needed) - is(one.needed)
    || (one.needed && byEffort(one, other)) || ORDER.indexOf(one.status) - ORDER.indexOf(other.status)
    || one.since - other.since;
  const going = [...runs.filter(({ status }) => status !== "done"), ...others].sort(byNeed);
  const needed = going.filter((run) => run.needed);
  // How long the others take is not known.
  const [quick] = needed.filter(({ glance, halted }) => glance && !halted).sort(byEffort);
  const quickest = ({ key, place }) => {
    const link = el("a", place ?? key);
    link.href = `#${key}`;
    return el("p", ["Quickest: ", link]);
  };
  /** The cards of a column: what is for later is folded, and stays open when the board is drawn again. */
  const column = ([id, name]) => {
    const mine = going.filter((run) => run.column === id);
    const later = mine.filter(({ status }) => status === "later");
    const fold = el("details", [el("summary", `For later (${later.length})`), ...later.map(card)]);
    fold.id = `later-${id}`;
    fold.open = root.querySelector(`#${fold.id}`)?.open ?? false;
    return el("section", [el("h3", mine.length > 0 ? `${name} (${mine.length})` : name),
      ...mine.filter((run) => !later.includes(run)).map(card), later.length > 0 && fold]);
  };
  /** An issue that ended and that the operator did not look at: with why, as nothing else tells them. */
  const ended = ({ key, title, text, reason, closed, place, url }) => {
    const page = el("a", title ?? "Its title was not read");
    page.href = `#${key}`;
    page.title = reason ?? "";
    const dismiss = el("button", "Dismiss");
    dismiss.setAttribute("aria-label", `Dismiss ${key}`);
    dismiss.addEventListener("click", () => see(key));
    const how = [ENDS[text] ?? capital(text), closed && `issue closed as ${closed}`].filter(Boolean).join(", ");
    return el("li", [el("p", [el("b", how), " ", toIssue(el("a"), key, { place, url }), " ", page,
      reason && ` ${reason}`].filter(Boolean)), dismiss]);
  };
  /** The same for a pull request that the operator talked about with Claude. */
  const followedToEnd = ({ id, page, title, link: { label, url }, over: how }) => {
    const to = el("a", title);
    to.href = page;
    const place = el("a", label);
    Object.assign(place, { href: url, target: "_blank", rel: "noreferrer" });
    const button = el("button", "Dismiss");
    button.setAttribute("aria-label", `Dismiss ${label}`);
    button.addEventListener("click", () => dismiss(id));
    return el("li", [el("p", [el("b", ENDS[how]), " ", place, " ", to]), button]);
  };
  const seeAll = () => {
    const button = el("button", "Dismiss all");
    button.addEventListener("click", () => {
      unseen.forEach(({ key }) => see(key));
      over.forEach(({ id }) => dismiss(id));
    });
    return button;
  };
  const unseen = runs.filter((run) => run.unseen)
    .sort((one, other) => Date.parse(other.endedAt) - Date.parse(one.endedAt));
  const count = unseen.length + over.length;
  root.replaceChildren(...[
    needed.length > 0 ? el("h2", needed.length === 1 ? "1 card waits for you" : `${needed.length} cards wait for you`,
      "alert") : el("h2", "No card waits for you"),
    needed.length > 1 && quick && quickest(quick), elsewhere,
    el("div", Object.entries(COLUMNS).map(column), "stages"),
    count > 0 && el("div", [el("h2", `Just ended (${count})`), count > 1 && seeAll()].filter(Boolean), "read"),
    count > 0 && el("ul", [...unseen.map(ended), ...over.map(followedToEnd)], "ended"),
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

const gigabytes = (size) => size < 0.95 ? "less than 1 GB" : `${Math.round(size)} GB`;
/** What the factory takes on the disk, in words. */
export const spaceOf = ({ issues, shared, images, free, needed }) =>
  `On this disk, the factory takes ${gigabytes(issues + shared + images)}: ${[
    images > 0 && `its sandboxes ${gigabytes(images)}`, `the issues ${gigabytes(issues)}`,
    `what they share ${gigabytes(shared)}`].filter(Boolean).join(", ")}. ${free} GB are free, and it waits for ${
    needed} before it builds. The code of an issue is removed when the issue ends.`;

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
    const issue = [toIssue(el("a"), key, line), " "];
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

/** Draws the `ideas` that are off the board: `back(started)` puts one that is not `done` on it again. */
export function drawIdeas(root, ideas, { el, back }) {
  const line = ({ started, title, reason, created, costUsd, at, done }) => {
    const again = el("button", "Put it back on the board");
    again.type = "button";
    again.addEventListener("click", () => {
      again.disabled = true;
      return back(started);
    });
    // One without an issue is only known here.
    const leadTo = (key) => key.startsWith("MISC-")
      ? Object.assign(el("a", "a change without an issue"), { href: `#${key}` }) : toIssue(el("a"), key);
    const made = created.flatMap((key, i) => [i === 0 ? " It became " : ", ", leadTo(key)]);
    return el("li", [el("p", [el("b", title), reason && `: ${reason.replace(/\.$/, "")}`, ".", ...made,
      made.length > 0 && "."].filter(Boolean)),
    el("small", `${new Date(at).toLocaleDateString()}, ${dollars(costUsd)}`), !done && again].filter(Boolean));
  };
  root.replaceChildren(...ideas.length === 0 ? [] : [el("h2", `Ideas off the board (${ideas.length})`),
    el("ul", ideas.map(line))]);
}

/**
 * What the full reviews changed, by the reason that asked for them. `leave(id, out)` stops asking for one, or asks
 * again.
 */
export function drawReviews(root, reviews, { el, leave }) {
  const row = ({ id, says, reviews: count, changed, inRow, enough, since }) => {
    const name = el("th", says);
    name.scope = "row";
    const button = el("button", since ? "Ask me again" : "Stop asking for it");
    button.type = "button";
    button.addEventListener("click", () => {
      button.disabled = true;
      leave(id, !since);
    });
    const now = since ? [`Not asked since ${new Date(since).toLocaleDateString()} `, button]
      : inRow >= enough ? [button] : [`${inRow} of ${enough} in a row changed nothing`];
    return el("tr", [name, el("td", `${count}`), el("td", changed.length > 0 ? changed.join(", ") : "None"),
      el("td", now)]);
  };
  const head = ["Why you were asked for a full review", "Fixes you reviewed", "Changed by you, or went wrong", "Now"]
    .map((text) => Object.assign(el("th", text), { scope: "col" }));
  if (!reviews) return root.replaceChildren();
  const { enough } = reviews[0];
  const fold = el("details", [el("summary", "Which reasons still deserve your full review"),
    el("p", `Once ${enough} fixes in a row were merged without any change from you, you can stop being asked for that `
      + "reason alone: such a fix is then a usual one, which the factory can merge after your one decision. It asks "
      + "again by itself after the first one that goes wrong. Everything else, such as a high risk, always asks."),
    el("div", [el("table", [el("tr", head), ...reviews.map(row)])], "picture")]);
  fold.open = reviews.some(({ since, inRow }) => !since && inRow >= enough)
    || root.querySelector("details")?.open || false;
  return root.replaceChildren(fold);
}

/** Draws the page of the past issues, in `totals` and `table`, by what `filter` and `search` hold. */
export function drawPast({ totals, table, filter, search }, data, el) {
  drawTotals(totals, data.totals, el);
  if (data.disk) totals.append(el("p", spaceOf(data.disk), "why"));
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
