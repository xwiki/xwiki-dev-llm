// What the pages that say what to do next have in common: counts that lead to their group, and groups of boxes.
const SHOWN = 6;

/** A note of the daily close that helps nobody to decide: when it was judged. */
export const JUDGED = /^judged \d{4}-/;
export const plural = (count, one) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** The parts of the page in `root`. Drawn again while something is under way: what the operator opened stays. */
export function boxesOf(root, el) {
  const opened = new Set([...root.querySelectorAll("details[open]")].map(({ id }) => id));
  const fold = (id, name, content) => {
    const node = el("details", [el("summary", name), ...content]);
    Object.assign(node, { id, open: opened.has(id) });
    return node;
  };
  const cards = (nodes) => el("div", nodes, "cards");
  return {
    fold, cards,
    link(label, url) {
      const a = el("a", label);
      Object.assign(a, { href: url, target: "_blank", rel: "noreferrer" });
      return a;
    },
    button(name, act, className) {
      const node = el("button", name, className);
      node.addEventListener("click", () => {
        // First: a button that is disabled loses the keyboard.
        act();
        node.disabled = true;
      });
      return node;
    },
    /** A group with its first boxes, and the others behind a click. */
    group(id, name, nodes) {
      const more = nodes.slice(SHOWN);
      const node = el("section", [el("h2", name), cards(nodes.slice(0, SHOWN)),
        more.length > 0 && fold(`${id}-more`, `${more.length} more`, [cards(more)])]);
      node.id = id;
      return node;
    },
    /** How many each group has, as `[count, name, id]`: a click shows the group. One alone needs none. */
    counts: (groups) => groups.length > 1 && el("div", groups.map(([count, name, id]) => {
      const node = el("button", [el("b", String(count)), ` ${name}`]);
      node.addEventListener("click", () => {
        const group = document.getElementById(id);
        if (group.tagName === "DETAILS") group.open = true;
        group.scrollIntoView();
        group.querySelector("a, button, summary")?.focus({ preventScroll: true });
      });
      return node;
    }), "counts"),
  };
}
