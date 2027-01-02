// What the reviews of the past issues found that the factory can do better, in boxes by what becomes of it.
import { boxesOf, plural } from "./boxes.js";

const KINDS = { falseClaim: "Told wrongly", corrected: "You had to correct it", waste: "Lost time", bug: "Bug",
  design: "Code to simplify", architecture: "Architecture to improve" };
const PLACES = { rules: "What a session is told", program: "The program of the factory",
  knowledge: "The knowledge base of the plugin, not the factory" };
const VERDICTS = { confirmed: "A second session confirmed it", unsure: "A second session could not tell" };
/** What becomes of a finding, what asks something of the operator first. */
const STATES = { you: "Waits for you", opened: "Pull request opened", now: "Being corrected",
  auto: "The factory will correct it", corrected: "Corrected", done: "Left out" };

/** The findings that were not refuted, by what becomes of each: `{ you, opened, now, auto, corrected, done }`. */
export function byState({ done, auto, correcting }) {
  const states = Object.fromEntries(Object.keys(STATES).map((id) => [id, []]));
  for (const { started, findings } of done) {
    for (const one of findings.filter(({ check }) => check.verdict !== "refuted")) {
      const { number, correctable, correction } = one;
      const state = (correcting?.started === started && correcting.number === number && "now")
        || (correction?.dropped && (correction.corrected ? "corrected" : "done")) || (correction?.url && "opened")
        || (correctable && !correction && auto && "auto") || "you";
      states[state].push({ ...one, started });
    }
  }
  return states;
}

/**
 * Draws it in `root`. `explain(title, text)` makes a part of a text. `ask({ own })` has the factory review the issues
 * that wait or its own code, and `correct({ started, number, drop })` correct a finding, or leave it out.
 */
export function drawLearned(root, data, { el, explain, ask, correct }) {
  const { every, own, waiting, learning, correcting, refused, done } = data;
  const busy = learning || Boolean(correcting);
  const { fold, cards, link, button, group, counts } = boxesOf(root, el);
  const states = byState(data);
  const act = (name, what, main) => {
    const node = button(name, () => correct(what), main && "main");
    node.disabled = busy;
    return node;
  };
  /** What is said of a finding under its title, then what the operator can do. */
  const next = (state, { started, number, where, correctable, correction }) => {
    const it = { started, number };
    const rule = where === "knowledge";
    if (state === "now") return ["It takes some minutes, and you get a notification at the end."];
    if (state === "corrected") return ["It is corrected: nothing is left to do."];
    if (state === "done") {
      if (correction.corrected === undefined) return ["You left it out, or it was corrected already."];
      return [correction.url ? "Its pull request was closed without a merge." : "You did not want this change."];
    }
    if (state === "opened") return ["It is done once you merge or close it."];
    if (state === "auto") return ["Nothing for you to do.", act("Correct it now", it)];
    const drop = act(correction?.ready ? "I do not want it" : "Leave it out", { ...it, drop: true });
    const already = act("It is corrected already", { ...it, drop: true, corrected: true });
    if (!correctable) return ["The factory cannot correct this one by itself.", already, drop];
    if (correction?.ready) {
      return [`Its change is ready and proven${correction.stopped
        ? `, but its pull request could not be opened: ${correction.stopped}` : "."}`,
      act("Open its pull request", it, true), drop];
    }
    return [correction?.stopped && `${rule ? "Not proposed" : "Its correction stopped"}: ${correction.stopped}`,
      act((correction && "Try again") || (rule ? "Propose it for the knowledge base" : "Correct it"), it, true),
      already, drop];
  };
  const box = (state) => (one) => {
    const { started, number, kind, title, issues, said, evidence, where, change, proof, check, correction } = one;
    const [text, ...buttons] = next(state, one);
    return el("div", [
      el("small", KINDS[kind], "status"), el("h3", title.replaceAll("`", "")), text && el("p", text),
      correction?.url && el("p", [link("Its pull request", correction.url)]),
      buttons.length > 0 && el("div", buttons, "actions"),
      fold(`${started} ${number}`, "Details", [
        ...[["Issues", issues.join(", ")], ["What was said", said], ["What shows it", evidence],
          [VERDICTS[check.verdict], check.why], [PLACES[where], check.better || change],
          ["How to prove the change", proof]].flatMap(([name, content]) => explain(name, content)),
        ...correction?.ready ? explain("The change that is ready",
          correction.ready.texts.body.replace(/^#+ /gm, "").replace(/^\* /gm, "- ").replaceAll("**", "")) : [],
      ])], state === "you" ? "card waiting" : "card");
  };
  const review = ({ started, kind, runs, costUsd, findings, stopped }) => {
    const refuted = findings.filter(({ check }) => check.verdict === "refuted").length;
    const of = kind ? `its own code, ${KINDS[kind].toLowerCase()}`
      : [...new Set(runs.map(({ key }) => key))].join(", ");
    const found = stopped ? `it stopped: ${stopped}` : `${plural(findings.length - refuted, "finding")}${
      refuted > 0 ? `, and ${refuted} that the second session refuted` : ""}`;
    return el("li", `${new Date(started).toLocaleDateString()}, ${of}: ${found}. $${costUsd.toFixed(2)}.`);
  };
  const shown = Object.keys(STATES).filter((id) => states[id].length > 0);
  root.replaceChildren(...[
    el("h2", "What the factory can do better"),
    learning && el("p", "Claude is reading the runs of the last issues, or the code of the factory. It takes some "
      + "minutes, and you get a notification at the end."),
    refused && el("p", `Not corrected: ${refused}`),
    done[0]?.stopped && el("p", `The last review stopped: ${done[0].stopped}`),
    states.you.length + states.opened.length === 0 && el("p", "Nothing waits for you.", "lead"),
    shown.length > 0 && counts(shown.map((id) => [states[id].length, STATES[id], `state-${id}`])),
    ...shown.map((id) => {
      const nodes = states[id].map(box(id));
      return ["corrected", "done"].includes(id) ? fold(`state-${id}`, `${STATES[id]} (${nodes.length})`, [cards(nodes)])
        : group(`state-${id}`, STATES[id], nodes);
    }),
    fold("reviews", `Its reviews (${done.length})`, [
      el("p", `${waiting.length === 0 ? "No issue ended" : `${waiting.join(", ")} ended`} since the last review.${
        every ? ` One starts by itself when an issue ends and ${every} wait for it.` : ""}${
        own ? ` After ${own.every} of them, the factory reviews its own code.` : ""}`),
      el("div", [!busy && waiting.length > 0 && button("Review them now", () => ask({})),
        !busy && own && button("Review its own code now", () => ask({ own: true }))], "actions"),
      el("ul", done.map(review))]),
  ].filter(Boolean));
}
