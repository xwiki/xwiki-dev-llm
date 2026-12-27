// A page that is drawn again while the operator writes in it.

/** Puts the `nodes` in `root`, and the operator back in the field where they were, which has the same id. */
export function redraw(root, nodes) {
  const { id, selectionStart: start, selectionEnd: end } = root.contains(document.activeElement)
    ? document.activeElement : {};
  root.replaceChildren(...nodes.filter(Boolean));
  const field = id && root.querySelector(`#${CSS.escape(id)}`);
  if (!field) return;
  field.focus({ preventScroll: true });
  // Only a field with a text has one.
  if (typeof start === "number") field.setSelectionRange(start, end);
}
