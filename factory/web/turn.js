// The top of the page of a run, the same at every step: whose turn it is, what is proposed, a place to say anything
// else, and the ways out.

/** The steps as the operator follows them, each with those of the factory. */
export const GROUPS = [
  ["Understand", ["triage", "reproduce"]], ["Fix", ["plan", "fix", "review", "uses", "show", "sum"]],
  ["Your review", ["decision"]], ["Pull request", ["publish", "respond"]], ["After the merge", ["after"]]];

/** More answers than this are a click away. */
const BESIDE = 2;

/** The groups that have `steps`, each with where it is and its own steps. */
export const grouped = (steps) => GROUPS.map(([name, ids]) => {
  const own = steps.filter(({ id }) => ids.includes(id));
  const at = own.find(({ state }) => !["done", "todo"].includes(state))?.state
    ?? (own.every(({ state }) => state === "done") ? "done" : "todo");
  return { name, steps: own, at };
}).filter((group) => group.steps.length > 0);

/** Whose turn it is, as `{ who, tone }`. */
export function turnOf({ halting, question, offer, ended, phase, steps }) {
  if (halting) return { who: "Stopping", tone: "stop" };
  if (question?.waits) return { who: "Waiting for the forum", tone: "other" };
  if (question) return { who: "Your turn", tone: "you" };
  if (ended && steps.some(({ state }) => state === "ended")) return { who: "Stopped", tone: "stop" };
  if (ended) return { who: "Finished", tone: "other" };
  if (phase.queued) return { who: "Waiting for its turn, after another issue", tone: "other" };
  return offer ? { who: "Waiting for others", tone: "other" } : { who: "Claude is working", tone: "claude" };
}

/**
 * The choices of a question or of an offer, `{ main, others, out }`, each as `[choice, text]`: what is proposed, the
 * other answers, and what only leaves the page. Those that are `elsewhere` in the page, or that the message replaces,
 * are not there.
 */
export function sorted(choices, { main, write, elsewhere = [], asked }) {
  const all = Object.entries(choices).filter(([choice]) => choice !== write && !elsewhere.includes(choice));
  const isOut = ([choice, text]) => choice === "q" || (asked ? choice === "b" && /^back/.test(text) : choice === "x");
  return { main: all.find((one) => one[0] === main && !isOut(one)), out: all.filter(isOut),
    others: all.filter((one) => one[0] !== main && !isOut(one)) };
}

/**
 * Draws it in `root`. `title`, `why`, the nodes of `content` and `choices` say what is proposed, `what` what each
 * choice does, `message` is the place of the message if any, and `press(choice)` makes the button of a choice. It
 * `asks` something, or only tells what can be done. `ways` are the other ways out, each `[button, what it does]`.
 */
export function drawTurn(root,
  { el, turn, title, why, content = [], choices, what = {}, message, press, asks, ways = [] }) {
  const { main, others, out } = choices;
  const row = (some) => some.map(([choice]) => press(choice));
  const listed = el("dl", others.flatMap((one) =>
    [el("dt", row([one])), el("dd", what[one[0]] ?? "")]), "what");
  const beside = asks && others.length <= BESIDE;
  // With nothing proposed, all the answers are there to compare.
  const extra = !beside && others.length > 0 && (asks && !main ? listed : el("details", [el("summary",
    asks ? `Other answers (${others.length})` : `What you can do all the same (${others.length})`), listed], "others"));
  const shown = [...main ? [main] : [], ...beside ? others : []].map(([choice]) => [choice, press(choice)]);
  // What the buttons do is said under them, when it says more than their names and than what is above.
  const told = shown.filter(([choice]) => what[choice] && what[choice] !== why);
  const does = told.length > 0 && el("dl", told.flatMap(([choice, button]) =>
    [el("dt", button.textContent), el("dd", what[choice])]), "what small");
  const leave = [...out.map((one) => [...row([one]), what[one[0]]]), ...ways]
    .map(([button, effect]) => el("p", [button, effect && el("small", effect)]));
  root.replaceChildren(el("div", [el("p", turn.who, `who ${turn.tone}`), el("h2", title), why && el("p", why, "lead"),
    ...content, shown.length > 0 && el("div", shown.map(([, button]) => button), "actions"), does, message, extra],
  "proposal"),
  el("div", leave.length > 0 ? [el("b", "You can always"), ...leave] : [], "out"));
}
