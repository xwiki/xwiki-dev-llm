// What the page of an issue and that of an idea share: the steps at the left, and the parts of a step as tabs.

/** The mark of a step and what is said of it, by its state. */
export const STATES = { done: ["✓", "Done"], running: ["●", "Under way"], waiting: ["●", "Waiting for you"],
  forum: ["●", "Waiting for the forum"],
  ended: ["■", "Stopped here"], refused: ["✕", "Refused"], todo: ["○", "Not started"] };

/** The buttons of `steps`, each `{ id, name, state, says }`: `open(id)` shows one, and `shown` is the one in view. */
export const stepsAs = (steps, { shown, open, el }) => steps.map(({ id, name, state, says }) => {
  const [mark, text] = STATES[state];
  const node = el("button", [el("span", mark), el("div", [el("b", name), el("small", says ?? text)])], state);
  if (id === shown) node.setAttribute("aria-current", "step");
  node.addEventListener("click", () => open(id));
  return node;
});

/** The name of a part, without what it counts. */
export const partOf = (name) => name.replace(/ \(.*/, "");

/**
 * The `parts` of a step, each `{ name, content }`, as tabs: `nodes` to put in the page, and `show(name)`, which opens
 * the first one when there is no such part. `opened(name)` is told what the operator opens.
 */
export function tabsOf(parts, { opened, el }) {
  const panels = parts.map(({ content }) => el("section", content, "panel"));
  const show = (wanted) => {
    const at = Math.max(parts.findIndex(({ name }) => partOf(name) === partOf(wanted ?? "")), 0);
    panels.forEach((panel, i) => {
      panel.hidden = i !== at;
      if (i === at) nav.children[i].setAttribute("aria-current", "true");
      else nav.children[i].removeAttribute("aria-current");
    });
  };
  const nav = el("nav", parts.map(({ name }) => {
    const node = el("button", name);
    node.type = "button";
    node.addEventListener("click", () => {
      opened(partOf(name));
      show(name);
    });
    return node;
  }), "tabs");
  nav.setAttribute("aria-label", "Parts of this step");
  return { nodes: [nav, ...panels], show };
}
