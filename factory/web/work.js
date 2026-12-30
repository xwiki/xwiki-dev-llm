// The page where the operator works with Claude on one thing that waits for them: what they say, what it answers, and
// the texts that they can post.
import { JUDGED, plural } from "./boxes.js";
import { redraw } from "./redraw.js";

/** The private fork of a security advisory. Another private repository is known once Claude read it. */
const SECRET = /-ghsa-/;

/** What one click asks, as `[name, words]`, for what waits: its kinds, and whether it is the work of someone else. */
export function startsOf({ steps, theirs }) {
  const [pull, topic, issue] = ["pr", "topic", "issue"].map((one) => steps.some(({ kind }) => kind === one));
  return [
    pull && theirs && ["Review it", "Review this pull request, and write the comments to post."],
    (topic || (pull && !theirs)) && ["Draft my answers", "Draft my answers to what waits for one."],
    pull && !steps.some(({ id }) => SECRET.test(id)) && ["Finish its code",
      "Do what is left to do in the code of this pull request, and draft the answers to its reviewers."],
    pull && ["What is left to do?", "What is left to do before it can be merged, and by whom?"],
    topic && ["Who thinks what?", "Who thinks what, what is agreed, and what is still open?"],
    issue && !pull && ["What should be done?", "What should be done about this issue, and is it still worth it?"],
  ].filter(Boolean);
}

/** The address of the page that works on `id`. */
export const workPage = (id) => `#work/${encodeURIComponent(id)}`;

/** Where a text goes, in a few words. */
function placeOf({ on, to, path, line }) {
  const name = on.slice(on.indexOf(":") + 1);
  if (path) return `${path.split("/").at(-1)}, line ${line}`;
  if (on.startsWith("forum:")) return to ? `Answer to the post ${to}` : "Answer in the topic";
  if (on.startsWith("gh:")) return to ? `Answer to a comment on ${name.split("/")[1]}` : "On the whole pull request";
  return `Comment on ${name}`;
}

/**
 * Draws the page in `root`. `ask(name, body)` sends what the operator wants, `begin(key)` makes the button that has the
 * factory fix an issue, `render(markdown)` the nodes of a text, and `diff(file)` those of a patch.
 */
export function drawWork(root, { id, entry, work, thinking, doing, problem }, { el, render, ask, begin, diff }) {
  // Drawn again while Claude works: what the operator opened, chose or wrote stays.
  const nodes = (selector) => [...root.querySelectorAll(selector)];
  const written = new Map(nodes("textarea").map((node) => [node.id, node.value]));
  const ticks = new Map(nodes("input[type=checkbox]").map((node) => [node.id, node.checked]));
  const opened = new Map(nodes("details").map((node) => [node.id, node.open]));
  const button = (name, act, main) => {
    const node = el("button", name, main ? "main" : "");
    node.type = "button";
    node.addEventListener("click", async () => {
      node.disabled = true;
      await act();
      node.disabled = false;
    });
    return node;
  };
  const row = (...all) => el("div", all.filter(Boolean), "actions");
  const area = (name, label, value = "", rows = 3) => {
    const node = el("textarea", "");
    Object.assign(node, { id: name, rows, value: written.get(name) ?? value });
    const text = el("label", label);
    text.htmlFor = name;
    return [text, node];
  };
  const out = (label, url) => {
    const a = el("a", label);
    Object.assign(a, { href: url, target: "_blank", rel: "noreferrer" });
    return a;
  };
  // The texts as they are now in the fields, by their number.
  const fields = new Map();
  const say = (words) => ask("work-say", { id, words,
    texts: [...fields].map(([number, node]) => ({ number, text: node.value })) });
  const shown = entry ?? work;
  if (!shown) return redraw(root, [el("p", problem ?? "This does not wait for you any more.")]);

  const rounds = work?.rounds ?? [];
  const answered = rounds.at(-1)?.answer;
  const over = !answered && work && !thinking;

  /** A text to post, with the words of the operator: `read` gives it when the factory can post it. */
  function card(text, inReview) {
    const place = placeOf(text);
    if (text.posted) {
      return { node: el("div", [el("p", ["✓ ", out("Posted", text.posted), ` · ${place}`], "status"),
        ...render(text.text)], "text") };
    }
    const name = `text ${rounds.length} ${text.number}`;
    const [label, node] = area(name, place, text.text);
    fields.set(text.number, node);
    const read = () => ({ number: text.number, text: node.value });
    const parts = [text.about && el("p", text.about, "why"), label, node,
      text.tried && el("p", "The last try had no answer: it may be posted already. Look there first.")];
    const box = (...more) => el("div", [...parts, ...more].filter(Boolean), "text");
    if (text.security) return { node: box(el("p", "It may tell of a vulnerability: the factory does not post it.")) };
    if (!inReview) {
      return { node: box(row(button("Post it", () => ask("work-post", { id, texts: [read()] }), true))) };
    }
    const tick = el("input", "");
    Object.assign(tick, { type: "checkbox", id: `${name} in`, checked: ticks.get(`${name} in`) ?? true });
    const include = el("label", [tick, "Post it"]);
    include.htmlFor = tick.id;
    return { node: box(include), read: () => tick.checked && read() };
  }

  /** The texts of the last answer: those on a pull request go out together, as one review, and each other one alone. */
  function texts() {
    const all = answered.texts.map((text, i) => ({ ...text, number: i + 1 }));
    const isNew = ({ on, to }) => on.startsWith("gh:") && !to;
    const review = all.filter(isNew).map((text) => card(text, true));
    const left = review.filter(({ read }) => read);
    const others = all.filter((text) => !isNew(text)).map((text) => card(text));
    const early = work.code && !work.code.sent && all.some(({ on, posted }) => on === work.code.on && !posted);
    return [
      early && el("p", "Send the change first: what follows may say that it is there."),
      review.length > 0 && el("h2", `Comments on ${all.find(isNew).on.slice("gh:".length)}`),
      ...review.map(({ node }) => node),
      left.length > 0 && row(button("Post what is ticked", () => {
        const chosen = left.map(({ read }) => read()).filter(Boolean);
        return chosen.length > 0 && ask("work-post", { id, texts: chosen });
      }, true)),
      others.length > 0 && el("h2", others.length === 1 ? "Your answer" : "Your answers"),
      ...others.map(({ node }) => node),
      all.some(({ posted, security }) => !posted && !security) && el("p", "It goes out under your name, with a line "
        + "that says it was written with Claude. It approves nothing.", "why"),
    ];
  }

  /** The change that Claude made to the code of the pull request, until the operator sends it. */
  function change() {
    const { code } = work;
    const name = code.on.slice("gh:".length);
    if (code.sent) return [el("p", ["✓ ", out("Sent", code.sent), ` to ${name}`], "status")];
    return [el("h2", `The change of ${name}`), el("pre", code.commit),
      code.checks.length > 0 && el("ul", code.checks.map((text) => el("li", text))),
      diff(`work.patch?of=${encodeURIComponent(id)}`),
      el("p", "It passed the checks of the factory. It goes out as one commit, under your name, on the branch of the "
        + "pull request. It is not merged.", "why"),
      row(button("Send this change", () => ask("work-send", { id }), true))];
  }

  const turns = rounds.map(({ said, answer }, i) => {
    const node = el("details", [el("summary", said, "mine"), answer && el("div", render(answer.reply), "said")]
      .filter(Boolean));
    const isLast = i === rounds.length - 1;
    // A new question folds what was said before.
    const asBefore = opened.size === rounds.length ? opened.get(`turn ${i}`) : undefined;
    return Object.assign(node, { id: `turn ${i}`, className: "turn", open: asBefore ?? isLast });
  });
  const posted = rounds.slice(0, -1).flatMap(({ answer }) => answer?.texts ?? []).filter((text) => text.posted);
  const secret = work?.private || shown.steps.some(({ id: one }) => SECRET.test(one));
  const starts = startsOf(shown).map(([name, words], i) => button(name, () => say(words), i === 0));
  // An issue that has a pull request is fixed there.
  const keys = shown.steps.some(({ kind }) => kind === "pr") ? []
    : shown.steps.filter(({ kind }) => kind === "issue").map((step) => step.id.split(":")[1]);
  const [wordsLabel, words] = area("work-words", rounds.length === 0 ? "Or say what you want"
    : "Go on: ask, correct, or say what to change");
  // It stays until the factory has it.
  if (words.value.trim() && words.value.trim() === rounds.at(-1)?.said) words.value = "";
  const send = button("Send", () => words.value.trim() && say(words.value));
  const toIssues = !secret && shown.steps.some((step) => step.id === id && step.kind === "topic")
    && button("Turn it into issues", () => ask("spec-start", { about: id, idea: words.value }));
  const alert = problem && el("p", problem);
  if (alert) alert.setAttribute("role", "alert");
  const first = rounds.length === 0;
  return redraw(root, [
    el("h2", shown.title.replaceAll("`", "")),
    el("ul", shown.steps.map(({ label, url, what, notes }) => el("li", [out(label, url), ": ",
      [what, ...notes.filter((note) => !JUDGED.test(note))].filter(Boolean).map((one) => one.replace(/\.$/, ""))
        .join(". ")]))),
    alert,
    first && el("p", "Claude reads all of it and the code, then answers here. Nothing goes out before you post it."),
    secret && el("p", "This is private: Claude works without the web, and its texts can only be posted "
      + "on what is private. Your Claude account must have training turned off.", "why"),
    ...turns,
    posted.length > 0 && el("p", ["Posted before: ", ...posted.flatMap((text, i) =>
      [i > 0 ? ", " : "", out(placeOf(text), text.posted)])]),
    thinking && el("p", doing ?? "Claude is at work. It takes some minutes, and you get a notification.", "lead"),
    over && el("p", work.stopped ? `It stopped: ${work.stopped}` : "The factory was closed while Claude worked on it."),
    over && row(button("Go on", () => ask("work-again", { id }), true)),
    ...answered && work.code ? change() : [],
    ...answered ? texts() : [],
    first && row(...starts, toIssues, ...keys.map(begin)),
    answered?.next.length > 0 && row(...answered.next.map((text) => button(text, () => say(text)))),
    answered && toIssues && row(toIssues, el("small", "Claude asks you what is still open, then writes the "
      + "issues. This conversation goes with it, and nothing is created before you say so.")),
    ...first || answered ? [wordsLabel, words, row(send)] : [],
    work && row(el("small", `${plural(rounds.length, "question")}, $${work.costUsd.toFixed(2)} spent`),
      !thinking && button(secret ? "End this conversation" : "Take it off the board", () => ask("work-end", { id }))),
  ]);
}
