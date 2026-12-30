// The top of the step where a run is: what is asked with all its answers, or what goes on.

/** Whose turn it is. */
export function turnOf({ halting, question, offer, ended, phase, steps }) {
  if (halting) return "Stopping…";
  if (question?.waits) return "Waiting for the forum";
  if (question) return "Your turn";
  if (ended) return steps.some(({ state }) => state === "ended") ? "Stopped" : "This issue is finished";
  if (phase.queued) return "Waiting for its turn, after another issue";
  return offer ? "Waiting for others" : "Claude is working";
}

/**
 * The answers of a question or of an offer, each as `[choice, text]`: what is proposed in `main`, the others, then what
 * only leaves the page. Those that are `elsewhere` in the page, or that the message replaces, are not there.
 */
export function sorted(choices, { main, write, elsewhere = [] }) {
  const all = Object.entries(choices).filter(([choice]) => choice !== write && !elsewhere.includes(choice));
  const place = ([choice, text]) => (choice === main ? 0 : choice === "q" || /^back/.test(text) ? 2 : 1);
  return all.toSorted((one, other) => place(one) - place(other));
}

/**
 * Draws it in `root`: `title`, `why`, the nodes of `content`, then the buttons of `choices` in `answers`, which stay in
 * view while the operator reads. `what` says what each does, `press(choice)` makes its button, and `say` is the one
 * that leads to the message to Claude.
 */
export function drawTurn({ root, answers }, { el, title, why, content = [], choices, what = {}, press, say }) {
  root.replaceChildren(el("h2", title), ...[why && el("p", why, "lead"), ...content].filter(Boolean));
  const told = choices.filter(([choice]) => what[choice]);
  const buttons = choices.map(([choice]) => [choice, press(choice)]);
  const named = Object.fromEntries(buttons);
  const leaves = buttons.filter(([choice]) => choice === "q");
  answers.replaceChildren(...[...buttons.filter((one) => !leaves.includes(one)).map(([, button]) => button), say,
    ...leaves.map(([, button]) => button)].filter(Boolean), ...told.length > 0
    ? [el("details", [el("summary", "What each answer does"),
      el("dl", told.flatMap(([choice]) => [el("dt", named[choice].textContent), el("dd", what[choice])]), "what")])]
    : []);
}
