// Where a run stopped, and what the operator can do from there.

/**
 * Where a run stopped, as `{ id, why, secret }`: the stage, the reason if it gave one, and whether it is about a
 * vulnerability. Undefined when no stage was under way.
 */
export function stopOf({ stages }) {
  const open = Object.entries(stages).filter(([id, { result, attempts }]) => id !== "discuss" && !result
    && attempts > 0);
  const [id, state] = open.findLast(([, { stopped }]) => stopped) ?? open.at(-1) ?? [];
  return id && { id, why: state.stopped, secret: Boolean(state.isVulnerability) };
}

/** What the operator can do with a run that stopped there, as pause() of its page takes it. */
export function choicesAt(stop) {
  if (!stop) return [{ g: "go on" }];
  const { why, secret } = stop;
  const again = "Claude starts this step again, and reads what you discussed.";
  if (!secret) {
    return [{ g: "go on", w: "ask Claude" }, undefined, { write: "w", view: "stop", why, what: { g: again } }];
  }
  return [{ g: "try again", w: "ask Claude", n: "go on in public" }, undefined, { write: "w", view: "stop", why,
    title: "What to do about this security problem?", what: {
      g: `${again} It stops here again when it still finds the problem.`,
      n: "You judge that it is no vulnerability, or that anyone may know of it. The factory goes on as for any other "
        + "fix, and its pull request is public." } }];
}

/** What the next session of the stage `id` must know of the discussion since it stopped; undefined without one. */
export function saidSince({ stopTalk: talk }, id) {
  const said = talk?.of === id ? talk.said.slice(talk.since ?? 0) : [];
  if (said.length === 0) return undefined;
  return `An earlier session of this stage stopped${talk.why ? `: ${talk.why}` : "."}\n\nThe operator then discussed `
    + "it with Claude. Follow what they decided there; what Claude alone proposed is only an idea:\n\n"
    + said.map(({ by, text }) => `${by}: ${text}`).join("\n\n");
}
