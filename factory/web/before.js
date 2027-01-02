// The cards of the board for what is no run of an issue: a conversation with Claude, a spec, a search for problems.
import { plural } from "./boxes.js";
import { followed } from "./merge.js";
import { leftIn, progressOf, waitsForForum, workOf } from "./waiting.js";
import { workPage } from "./work.js";

const KEYED = /^[A-Z][A-Z0-9]*-\d+: /;
const plain = (title) => title.replace(/^\[Misc\] /, "").replaceAll("`", "");

/** Whether what waits where `id` is was read after `at`: an update that failed keeps what was read before. */
function isReadSince({ at: began, ranked } = {}, id, at) {
  const [source] = id.split(":");
  return Boolean(ranked) && !ranked.errors?.[source] && !ranked.skipped?.[source]
    && [began, ranked.collectedAt].every((time) => Date.parse(time) > Date.parse(at));
}

/** The work with Claude on something that waits. `waiting` is what waits everywhere, as it was last read. */
function fromWork(work, waiting) {
  const { id, title, state, at, kind, label, url, watch } = work;
  const pull = kind === "pr";
  const card = { page: workPage(id), title: plain(title), since: Date.parse(at), column: pull ? "review" : "idea",
    kind: (pull && (KEYED.test(title) ? "Pull request" : "No issue")) || (kind === "topic" ? "Forum topic" : "Issue"),
    link: { label, url }, status: "running", says: progressOf(work)[0] };
  if (["merged", "closed"].includes(watch?.state) && (!watch.goesOn || work.settled)) {
    return { ...card, status: "done", over: watch.state, id, says: "" };
  }
  if (state === "working") return card;
  if (state === "queued") return { ...card, status: "queued" };
  if (state === "stopped") {
    return { ...card, status: "stopped", needed: true, halted: "Open it to see why.", says: "Stopped: needs you" };
  }
  const { left, done } = leftIn(work);
  if (!work.settled) {
    return { ...card, status: "waiting", needed: true,
      says: `${left.join(" and ") || "Read the answer"}${watch?.news ? ", but it changed since" : ""}` };
  }
  if (watch) {
    const [says, needed] = followed(watch);
    return { ...card, status: needed ? "waiting" : "watching", needed, says };
  }
  const sent = { ...card, status: "watching", says: done.join(", ") || "Nothing left to do" };
  if (!isReadSince(waiting, id, at)) return sent;
  // It is over when it no longer waits.
  const unit = waiting.ranked.units.find(({ steps }) => workOf([work], steps));
  return unit && { ...sent, status: "waiting", needed: true, says: unit.steps.find((step) => step.id === id).what };
}

function fromSpec({ started, idea, rounds, thinking, stopped, waits, unlinked = [], proposal, forum }) {
  const { title, questions = [], issues = [] } = rounds.at(-1)?.answer ?? {};
  const card = { page: `#spec/${encodeURIComponent(started)}`, kind: "Idea", column: "idea", since: Date.parse(started),
    title: plain(title || idea.split("\n")[0].slice(0, 80)) };
  if (thinking) return { ...card, status: "running", says: "Claude works" };
  if (stopped || !waits) {
    return { ...card, status: "stopped", needed: true, halted: "Open it to see why.", says: "Stopped: needs you" };
  }
  if (issues.length > 0 && issues.every(({ key }) => key)) {
    return unlinked.length > 0
      ? { ...card, status: "waiting", needed: true, says: `Add ${plural(unlinked.length, "link")} between its issues` }
      : { ...card, status: "watching", says: `${plural(issues.length, "issue")} created` };
  }
  if (waitsForForum({ rounds, forum })) return { ...card, status: "forum", says: "Waiting for the forum" };
  if (questions.length === 0 && proposal && !forum) {
    return { ...card, status: "waiting", needed: true, says: "Read the proposal" };
  }
  return { ...card, status: "waiting", needed: true,
    says: questions.length > 0 ? `Answer ${plural(questions.length, "question")}` : "Read the spec" };
}

const fromSearch = ({ started, where, kind, left }) => ({ page: "#care", kind: "Problem search", column: "idea",
  title: `${where}: ${kind}`, since: Date.parse(started), ...left === undefined
    ? { status: "running", says: "Claude works" }
    : { status: "waiting", needed: true, says: `Decide on ${plural(left, "problem")}` } });

/** The cards for `data`, what drawWaiting() gets. What is private stays in the list of what waits. */
export const cardsOf = ({ works = [], specs = [], searches = [], waiting }) => [
  ...works.filter(({ secret }) => !secret).map((work) => fromWork(work, waiting)),
  ...specs.map(fromSpec), ...searches.map(fromSearch)].filter(Boolean)
  .map((card) => ({ ...card, says: card.says.charAt(0).toUpperCase() + card.says.slice(1) }));
