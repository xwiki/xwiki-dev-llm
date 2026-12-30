// The last step of a conversation about a pull request: the factory follows it until it is merged, which the operator
// can do here.

const list = (all) => all.filter(Boolean).join(", ");
/** Who the pull request waits for: `watch` is what watchOf() gives. */
export const awaited = ({ own, author }) => own ? "its reviewers" : author ?? "its author";

/** What the card says of a pull request where the operator has nothing left to send, as `[words, needed]`. */
export function followed(watch) {
  const { news, waits, canMerge, authorMerges, declined, silent, accepted, checks, conflict } = watch;
  if (news) return waits ? [`New there: ${news}`, true] : ["New there: Claude reads it soon", false];
  if (canMerge && !declined && !authorMerges) return ["Ready to merge", true];
  if (silent) return [canMerge ? `Not merged for ${silent} days` : `No answer for ${silent} days`, true];
  const wrong = list([checks === "red" && "checks fail", conflict && "conflicts",
    checks === "running" && "checks run"]);
  return [`${accepted ? `Approved, waiting for ${authorMerges ? watch.author : "someone"} to merge it`
    : `Waiting for ${awaited(watch)}`}${wrong && ` (${wrong})`}`,
    false];
}

/**
 * The step, `{ id, name, state, says, top }`. `say(words)` asks Claude, `ask(name, body)` the factory, and
 * `field(name, label, value, rows)` gives the label and the field of a text.
 */
export function mergeStep({ id, watch, settled }, { el, row, button, field, out, ask, say }) {
  const step = { id: "merge", name: "Until it is merged" };
  const { state, url, author, own, news, waits, canMerge, authorMerges, whyNot, since, silent, declined, commit,
    at } = watch;
  const name = id.split("/")[1];
  if (state !== "open") {
    const how = state === "merged" ? "Merged" : "Closed without a merge";
    return { ...step, state: state === "merged" ? "done" : "ended", says: how,
      top: [el("h2", how), el("p", [state === "merged" && "✓ ", out(name, url), state === "merged"
        ? " is merged. There is nothing left to do here." : " is closed. The factory no longer follows it."]
        .filter(Boolean), "status")] };
  }
  const looked = el("p", `The factory last looked there at ${new Date(at).toLocaleTimeString("en-GB",
    { timeStyle: "short" })}. It costs nothing: Claude reads it again only when something changed.`, "why");
  const keep = () => button(canMerge ? "Leave the merge to others" : "Wait longer", () => ask("work-wait", { id }));
  const changed = news && el("p", `New there since Claude read it: ${news}.${!settled || waits
    ? " Ask Claude to read it again." : " Claude reads it once it is quiet there."}`);
  const again = news && button("Read it again", () => say("Read again what is new there: what does it change?"));
  if (canMerge) {
    const [titleLabel, title] = field("merge title", "Its title", commit.title, 1);
    const [bodyLabel, body] = field("merge body", "What it says, if anything more", commit.body, 5);
    const isTheirs = authorMerges && !silent;
    return { ...step, state: declined || !settled || isTheirs ? "todo" : "waiting",
      says: isTheirs ? `Waiting for ${author}` : "Ready to merge", top: [
      el("h2", `Merge ${name}?`), changed,
      isTheirs && el("p", `${author} can merge it, so nothing waits for you here. You can do it yourself all the `
        + "same."),
      silent && el("p", `Nobody merged it for ${silent} days.`),
      since && el("p", ["Commits came after your approval. Claude read them, and says that nothing in them matters: ",
        out("see what they change", since), "."]),
      el("p", "It becomes one commit with this message. Who wrote its commits is added below it."),
      titleLabel, title, bodyLabel, body,
      row(button(`Merge ${name}`, () => ask("work-merge", { id, title: title.value, body: body.value }), true), again,
        !declined && !isTheirs && keep()), looked] };
  }
  const waiting = `Waiting for ${awaited(watch)}`;
  return { ...step, state: silent && settled ? "waiting" : "todo",
    says: silent ? `No answer for ${silent} days` : waiting, top: [
      el("h2", waiting), el("p", `It cannot be merged from here yet: ${whyNot}.`), changed,
      silent && el("p", `Nothing happened there for ${silent} days.`),
      row(silent && button("Write a reminder", () => say(`Write a short and courteous reminder to ${own
        ? "those who have to review it" : author}, for the pull request: nothing happened there for ${silent} days.`),
      true), silent && keep(), again), looked] };
}
