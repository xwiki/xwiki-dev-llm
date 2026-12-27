// The page of what waits for the operator everywhere, as it was last read.
const when = (at) => new Date(at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const NAMES = { gh: "GitHub", jira: "JIRA", op: "OpenProject", forum: "the forum" };

/** The groups of the page, in the order of what to do first. An entry is in the first one that wants it. */
const GROUPS = [
  ["Someone waits for you", ({ waitingOnYou, cls }) => waitingOnYou && cls !== "not-close"],
  ["Ready to finish", ({ cls, theirs }) => cls === "ready" && !theirs],
  ["One step from done", ({ cls, theirs }) => cls === "close" && !theirs],
  ["The work of others", ({ cls }) => cls !== "not-close"],
  ["Nothing to do for now", () => true],
];

/** The `units` of the daily close in the groups of the page, without the empty ones. */
export function grouped(units) {
  const left = new Set(units);
  return GROUPS.map(([name, wants]) => {
    const taken = [...left].filter(wants);
    for (const one of taken) left.delete(one);
    return [name, taken];
  }).filter(([, taken]) => taken.length > 0);
}

/** Draws the page in `root`. `runs` are the issues of the factory that wait, and `update()` reads everything again. */
export function drawWaiting(root, { waiting, updating, refused, runs, specs = [] }, { el, update }) {
  // Drawn again while something is under way: what the operator opened stays.
  const opened = new Set([...root.querySelectorAll("details[open]")].map(({ id }) => id));
  const link = (label, url) => {
    const a = el("a", label);
    Object.assign(a, { href: url, target: "_blank", rel: "noreferrer" });
    return a;
  };
  const step = ({ label, url, what, notes }) =>
    el("li", [link(label, url), ": ",
      [what, ...notes].filter(Boolean).map((said) => said.replace(/\.$/, "")).join(". ")]);
  const unit = ({ title, age, steps }) =>
    el("li", [el("b", title), " ", el("small", age === 0 ? "today" : `${age} day${age === 1 ? "" : "s"}`),
      el("ul", steps.map(step))]);
  const fold = (id, name, nodes) => {
    const node = el("details", [el("summary", name), ...nodes]);
    Object.assign(node, { id, open: opened.has(id) });
    return node;
  };
  const button = el("button", "Update now");
  button.disabled = updating;
  button.addEventListener("click", () => {
    button.disabled = true;
    update();
  });
  const ranked = waiting?.ranked;
  const missing = Object.entries({ ...ranked?.skipped, ...ranked?.errors })
    .map(([name, why]) => `${NAMES[name] ?? name}: ${why}`);
  const state = updating ? `Reading what changed. It takes some minutes, the first time above all. ${
    waiting ? `Below is what was found on ${when(waiting.at)}.` : ""}` : waiting && `Read on ${when(waiting.at)}.`;
  const here = runs.map(({ key, title, text }) => {
    const a = el("a", key);
    a.href = `#${key}`;
    return el("li", [a, ` ${title ?? ""}: ${text}`]);
  });
  const written = specs.map(({ key, repository, idea, rounds }) => {
    const { title, questions } = rounds.at(-1).answer;
    const a = el("a", title || idea.slice(0, 80));
    a.href = "#spec";
    const where = repository?.split("/")[1] ?? key;
    const text = questions.length > 0 ? "it has questions for you" : "the spec is written";
    return el("li", [a, where && ` (${where})`, `: ${text}`]);
  });
  root.replaceChildren(...[
    el("p", state || "Nothing was read yet."), button,
    refused && el("p", `Not updated: ${refused}`),
    waiting?.problem && el("p", `Something went wrong: ${waiting.problem}`),
    missing.length > 0 && el("div", [el("p", "Not read, so missing below:"),
      el("ul", missing.map((one) => el("li", one)))]),
    here.length + written.length > 0 && el("section", [el("h2", `In the factory (${here.length + written.length})`),
      el("ul", [...here, ...written])]),
    ...grouped(ranked?.units ?? []).map(([name, units]) => {
      const title = `${name} (${units.length})`;
      const items = el("ul", units.map(unit));
      return units[0].cls === "not-close" ? fold("later", title, [items])
        : el("section", [el("h2", title), items]);
    }),
    ranked?.routine.length > 0 && fold("routine", `Upgrades by bots, ready to merge (${ranked.routine.length})`,
      [el("ul", ranked.routine.map(({ title, ...one }) => step({ ...one, what: title })))]),
  ].filter(Boolean));
}
