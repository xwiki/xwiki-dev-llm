// The page of what waits for the operator everywhere, as it was last read: what to start with, then the rest in groups.
import { effort, stageOf } from "./board.js";
import { JUDGED, boxesOf, plural } from "./boxes.js";
import { redraw } from "./redraw.js";
import { workPage } from "./work.js";

const when = (at) => new Date(at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const NAMES = { gh: "GitHub", jira: "JIRA", op: "OpenProject", forum: "the forum" };
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** The groups of the page, in the order of what to do first, each with why its first one is what to start with. */
const GROUPS = {
  stopped: ["Stopped until you answer", "It goes no further without you"],
  person: ["Someone waits for you", "The work of someone else waits for you"],
  quick: ["Quick to finish", "Nobody else waits for you"],
  thought: ["Needs some thought", "Nothing quick is left"],
  later: ["Can wait", "Nothing else is left"],
};
const ORDER = Object.keys(GROUPS);
/** A fix that has no more than this to read and to decide is quick. */
const SMALL = { lines: 30, points: 2 };

// It is done when the others are.
const FOLLOWS = /^close once its pull request/;
// What is written in the topic, rather than only read there.
const WRITES = /^(?:answer|tell|post|ping)\b/i;
// What the factory can take over: it needs an issue.
const TAKEN = /^(?:([A-Z][A-Z0-9]*-\d+): |\[Misc\] )/;
const OPENS = { pr: "Open the pull request", issue: "Open the issue" };
/** What the button that opens the work with Claude says, by how far it is. */
const WORKS = { working: "Follow it", queued: "Follow it", answered: "Read the answer", stopped: "See why it stopped" };
const BUSY = ["working", "queued"];
/** Whether Claude is at work on something, or is about to be: what the page says of it changes by itself. */
export const isBusy = ({ works = [] }) => works.some(({ state }) => BUSY.includes(state));
export const workOf = (works, steps = []) => works?.find((one) => steps.some(({ id }) => id === one.id));

/** What the last answer of Claude leaves to its operator, and what was done with it, in words. */
export const leftIn = ({ post, posted, send, sent, approve, approved }) => ({
  left: [send && "a change to send", post > 0 && `${plural(post, "text")} to post`,
    approve && "your approval to give"].filter(Boolean),
  done: [sent && "change sent", posted > 0 && `${plural(posted, "text")} posted`,
    approved && "approved"].filter(Boolean) });

/** How far the work with Claude is, as `[words, look]`: `look` is for what needs the operator, as on the board. */
export function progressOf({ state, since, doing, ahead, ...work }) {
  if (state === "working") {
    return [`Claude works${doing ? `: ${doing}` : `, since ${new Date(since).toLocaleTimeString("en-GB",
      { timeStyle: "short" })}`}`];
  }
  if (state === "queued") return [`In the queue: ${ahead > 0 ? `${ahead} before it` : "next"}`];
  if (state === "stopped") return ["Claude stopped", "stopped"];
  const { left, done } = leftIn(work);
  return left.length === 0 && done.length > 0 ? [`Done: ${done.join(", ")}`]
    : [`Waiting for you: ${left.join(" and ") || "Claude answered"}`, "waiting"];
}

/** An entry of the daily close: its first step is what to do. */
function fromUnit({ title, cls, waitingOnYou, theirs, age, steps }) {
  const todo = steps.filter(({ what }) => !FOLLOWS.test(what));
  const [first = steps[0]] = todo;
  const ready = cls === "ready";
  const person = waitingOnYou || (theirs && first.kind === "pr");
  return { id: steps[0].id, title: title.replace(/^\[Misc\] /, ""), href: first.url, place: first.label, age,
    // One with a pull request, or that is fixed already, is not to fix.
    fixes: cls === "not-close" && steps.length === 1 && first.kind === "issue" ? first.id.split(":")[1] : undefined,
    pull: !theirs && first.kind === "pr" && TAKEN.test(title) && !/-ghsa-/.test(first.id)
      && !first.what.startsWith("draft") ? first.id : undefined,
    group: (cls === "not-close" && "later") || (person && "person") || (ready && "quick") || "thought",
    ready, asked: waitingOnYou, size: Math.max(todo.length, 1), what: capital(first.what),
    opens: OPENS[first.kind] ?? (WRITES.test(first.what) ? "Answer" : "Read the topic"),
    takes: ready ? person && "Ready to finish" : todo.length > 1 && `${todo.length} things to do`,
    steps: steps.map((step) => ({ ...step, notes: step.notes.filter((note) => !JUDGED.test(note)) })) };
}

/** An issue of the factory: a fix to review, a question, or a run that stopped. */
function fromRun({ key, title, text, status, glance, column, halted }) {
  const quick = glance ? glance.points <= SMALL.points && glance.lines <= SMALL.lines : status === "waiting";
  return { id: `run ${key}`, title: title ?? key, href: `#${key}`, place: key, here: true, ready: quick,
    stage: Math.max(stageOf(column), 0), starts: column === "triage",
    group: (halted && "stopped") || (quick ? "quick" : "thought"), size: glance?.points ?? 1,
    takes: glance && effort(glance),
    // The button says the rest.
    what: status === "waiting" && !glance && capital(text),
    opens: (glance && "Review the fix") || (status === "waiting" ? "Answer" : "See why it stopped") };
}

/** Whether an idea waits for the answers of the forum, and for nothing from its operator. */
export const waitsForForum = ({ rounds, forum }) => Boolean(forum?.until)
  && rounds.at(-1)?.answer.questions.length === 0;

function fromSpec({ key, repository, idea, rounds, started }) {
  const { title, questions } = rounds.at(-1).answer;
  return { id: `spec ${started}`, title: title || idea.slice(0, 80), href: `#spec/${encodeURIComponent(started)}`,
    here: true, group: "thought",
    place: repository?.split("/")[1] ?? key, size: questions.length,
    opens: questions.length > 0 ? "Answer" : "Read the spec",
    takes: questions.length > 0 && plural(questions.length, "question") };
}

/**
 * What to do, in order: `first` is what to start with, `groups` has the others by the name of their group, `counts`
 * how many each group has with the first one, and `aside` what the operator put aside for today. In a group, what the
 * factory asks comes first, as it goes on by itself after the answer, the nearest to its end before the others; then
 * who wrote and waits for an answer, what is ready, what has the fewest steps, and the most recent: what waited for
 * months can wait one more day. An issue whose fix is not started is last: it adds work, and finishes nothing. What
 * Claude is at work on keeps its place, but is not what to start with. The board has the issues that are `started`,
 * and the addresses that are `over`: they are left out, as is what an idea of `ideas` comes from.
 */
export function arrange({ units = [], runs = [], specs = [], aside = [], over = [], started = [], works,
  ideas = specs }) {
  // The other steps of an entry can still wait, but not one that only follows those.
  const left = (unit) => {
    // Its conversation, or the idea that it became, is a card.
    if (workOf(works?.filter(({ secret }) => !secret), unit.steps)) return [];
    if (ideas.some(({ about }) => unit.steps.some(({ id }) => id === about?.id))) return [];
    const steps = unit.steps.filter(({ id, url }) => !over.includes(url) && !started.includes(id.split(":")[1]));
    return steps.length === unit.steps.length || steps.some(({ what }) => !FOLLOWS.test(what))
      ? [fromUnit({ ...unit, steps })] : [];
  };
  const all = [...runs.map(fromRun), ...specs.map(fromSpec), ...units.flatMap(left)];
  const is = (one) => Number(Boolean(one));
  const sorted = all.filter(({ id }) => !aside.includes(id)).sort((one, other) =>
    ORDER.indexOf(one.group) - ORDER.indexOf(other.group) || is(one.starts) - is(other.starts)
    || is(other.here) - is(one.here) || (other.stage ?? 0) - (one.stage ?? 0)
    || is(other.asked) - is(one.asked) || is(other.ready) - is(one.ready) || one.size - other.size
    || (one.age ?? 0) - (other.age ?? 0));
  const first = sorted.find(({ steps }) => !BUSY.includes(workOf(works, steps)?.state)) ?? sorted[0];
  const rest = sorted.filter((one) => one !== first);
  const groups = Object.fromEntries(ORDER.map((id) => [id, rest.filter(({ group }) => group === id)]));
  return { first, groups, aside: all.filter(({ id }) => aside.includes(id)),
    counts: Object.fromEntries(ORDER.map((id) => [id, groups[id].length + is(first?.group === id)])) };
}

/** Why an entry is what to do first. */
const why = ({ asked, group }) => asked && group === "person" ? "Someone wrote to you, and waits" : GROUPS[group][1];

/**
 * What makes the box of an entry. `parts` are those of boxesOf(), and the others as for drawWaiting(). A box can say
 * that it is what to `start` with, or give an entry `back`.
 */
function boxMaker({ fold, link, button }, { works, underWay = [] }, { el, put, begin }) {
  /** What opens the work with Claude on an entry of the daily close. */
  const workOn = (id, steps, name) => {
    if (!works || steps.length === 0) return undefined;
    const found = workOf(works, steps);
    const says = found ? WORKS[found.state] : "Ask Claude";
    const a = el("a", says, "button");
    a.id = `work ${id}`;
    a.href = workPage(found?.id ?? id);
    a.setAttribute("aria-label", `${says}: ${name}`);
    return a;
  };
  const step = stepMaker(el, link);
  return ({ id, title, href, place, age, what, takes, opens, here, fixes, pull, steps = [] },
    { start, back } = {}) => {
    const name = title.replaceAll("`", "");
    const page = here ? el("a", opens) : link(opens, href);
    const work = workOf(works, steps);
    const [progress, look] = work ? progressOf(work) : [];
    // With an id, the keyboard stays where it is when the page is drawn again.
    Object.assign(page, { id: `open ${id}`, href, className: start ? "page button main" : "page button" });
    page.setAttribute("aria-label", `${opens}: ${name}`);
    const move = button(back ? "Bring back" : "Not today", () => put(id, back));
    move.id = `move ${id}`;
    move.setAttribute("aria-label", `${back ? "Bring back" : "Not today"}: ${name}`);
    const old = age === 0 ? "opened today" : age > 0 && `opened ${plural(age, "day")} ago`;
    // One without an issue is known by its number, as in no-issue.mjs.
    const key = pull ? TAKEN.exec(title)?.[1] ?? `MISC-${pull.split("#")[1]}` : fixes;
    return el("div", [
      start && el("p", start, "status"),
      progress && el("p", progress, "status"),
      el("small", [here && "In the factory", place, old].filter(Boolean).join(" · ")),
      el("h3", name), what && el("p", what), takes && el("small", takes, "takes"),
      (steps.length > 1 || steps.some(({ notes }) => notes.length > 0))
        && fold(`why ${id}`, "Details", [el("ul", steps.map(step))]),
      el("div", [page, workOn(id, steps, name), key && !underWay.includes(key) && begin(key, pull), move]
        .filter(Boolean), "actions")], ["card", start && "start", look].filter(Boolean).join(" "));
  };
}

/** What makes the line of one thing to do. */
const stepMaker = (el, link) => ({ label, url, what, notes }) =>
  el("li", [link(label, url), ": ", [what, ...notes].filter(Boolean).map((said) => said.replace(/\.$/, ""))
    .join(". ")]);

/** What the board says of the rest: how much waits and is not started. `data` is what drawWaiting() gets. */
export function elsewhere({ waiting, aside, over, started, works, specs }, el) {
  const { counts } = arrange({ units: waiting?.ranked?.units, aside, over, started, works, ideas: specs });
  const left = ORDER.filter((id) => counts[id] > 0).map((id) => `${GROUPS[id][0].toLowerCase()} (${counts[id]})`);
  if (left.length === 0) return undefined;
  const link = el("a", left.join(", "));
  link.href = "#waiting";
  return el("p", ["Not started: ", link]);
}

/**
 * Draws the page in `root`. `runs` are the issues of the factory that wait, `update()` reads everything again, and
 * `put(id, back)` puts an entry aside until tomorrow, or `back`. `begin(key)` makes the button that has the factory fix
 * an issue, for those that are not `underWay`, and `begin(key, pull)` the one that has it finish a pull request.
 */
export function drawWaiting(root, { waiting, updating, refused, runs, specs, aside, over, started, works, underWay },
  { el, update, put, begin }) {
  const parts = boxesOf(root, el);
  const { fold, cards, link, button, group, counts } = parts;
  const ranked = waiting?.ranked;
  const step = stepMaker(el, link);
  const box = boxMaker(parts, { works, underWay }, { el, put, begin });
  const now = arrange({ units: ranked?.units, runs, aside, over, started, works, ideas: specs,
    specs: specs?.filter((spec) => spec.waits && !waitsForForum(spec)) });
  const missing = Object.entries({ ...ranked?.skipped, ...ranked?.errors })
    .map(([name, why]) => `${NAMES[name] ?? name}: ${why}`);
  const renew = button("Update now", update);
  renew.disabled = updating;
  const state = updating ? `Reading what changed. It takes some minutes, the first time above all. ${
    waiting ? `Below is what was found on ${when(waiting.at)}.` : ""}` : waiting && `Read on ${when(waiting.at)}.`;
  const start = now.first && box(now.first, { start: why(now.first) });
  const others = ORDER.filter((id) => now.groups[id].length > 0);
  // Alone in its group, it is where the count of the group leads.
  if (start && !others.includes(now.first.group)) start.id = `group-${now.first.group}`;
  const bots = ranked?.routine ?? [];
  // It no longer waits, but what was said is still there.
  const known = (ranked?.units ?? []).flatMap(({ steps }) => steps.map(({ id }) => id));
  const gone = (works ?? []).filter(({ id, secret }) => secret && !known.includes(id));
  redraw(root, [
    el("div", [el("p", state || "Nothing was read yet."), renew], "read"),
    refused && el("p", `Not updated: ${refused}`),
    waiting?.problem && el("p", `Something went wrong: ${waiting.problem}`),
    missing.length > 0 && el("div", [el("p", "Not read, so missing below:"),
      el("ul", missing.map((one) => el("li", one)))]),
    (start || ranked) && el("h2", start ? "Start here" : "Nothing waits for you"), start,
    start && counts(ORDER.filter((id) => now.counts[id] > 0)
      .map((id) => [now.counts[id], GROUPS[id][0], `group-${id}`])),
    ...others.map((id) => {
      const nodes = now.groups[id].map((one) => box(one));
      return id === "later" ? fold(`group-${id}`, `${GROUPS[id][0]} (${nodes.length})`, [cards(nodes)])
        : group(`group-${id}`, GROUPS[id][0], nodes);
    }),
    gone.length > 0 && fold("gone", `Your other work with Claude (${gone.length})`,
      [el("ul", gone.map((work) => {
        const a = el("a", work.title.replaceAll("`", ""));
        a.href = workPage(work.id);
        return el("li", [a, ` · ${progressOf(work)[0]}`]);
      }))]),
    bots.length > 0 && fold("routine", `Upgrades by bots, ready to merge (${bots.length})`,
      [el("ul", bots.map(({ title, ...one }) => step({ ...one, what: title })))]),
    now.aside.length > 0 && fold("aside", `Not today (${now.aside.length})`,
      [cards(now.aside.map((one) => box(one, { back: true })))]),
  ]);
}
