// The page where the operator works with Claude on one thing that waits for them: what they say, what it answers, and
// the texts that they can post.
import { JUDGED, plural } from "./boxes.js";
import { stepsAs, tabsOf } from "./frame.js";
import { mergeStep } from "./merge.js";
import { redraw } from "./redraw.js";

/** The private fork of a security advisory. Another private repository is known once Claude read it. */
const SECRET = /-ghsa-/;

const FINISH = "Finish its code";
const CAN_MERGE = "Is it good to be merged?";
/** What one click asks, as `[name, words]`, for what waits: its kinds, and whether it is the work of someone else. */
export function startsOf({ steps, theirs }) {
  const [pull, topic, issue] = ["pr", "topic", "issue"].map((one) =>
    steps.some(({ kind, added }) => kind === one && !added));
  return [
    pull && theirs && ["Review it", "Review this pull request, and write the comments to post."],
    pull && theirs && [CAN_MERGE, "Is this pull request good to be merged? Start with yes or no. If it is no, or only "
      + "once something is done, say what. Leave out what was settled here already."],
    (topic || (pull && !theirs)) && ["Draft my answers", "Draft my answers to what waits for one."],
    pull && !steps.some(({ id }) => SECRET.test(id)) && [FINISH,
      "Do what is left to do in the code of this pull request, and draft the answers to its reviewers."],
    pull && ["What is left to do?", "What is left to do before it can be merged, and by whom?"],
    topic && ["Who thinks what?", "Who thinks what, what is agreed, and what is still open?"],
    issue && !pull && ["What should be done?", "What should be done about this issue, and is it still worth it?"],
  ].filter(Boolean);
}

/** The address of the page that works on `id`. */
export const workPage = (id) => `#work/${encodeURIComponent(id)}`;

/** What the top of the page says of a conversation. */
export const aboutWork = ({ title, steps: [{ label, url } = {}] }, work) => ({ label, url,
  title: title.replaceAll("`", ""),
  spent: work ? `${plural(work.rounds.length, "question")}, $${work.costUsd.toFixed(2)} spent` : "" });

/** The step that the operator looks at and the parts open there, by conversation: a new answer starts anew. */
const chose = {};

/** What started an answer: the words of the operator, or what the factory saw on the pull request. */
const saidBy = (said, by) => by ? `The factory saw: ${said}` : said;

/** Where a text goes, in a few words. */
function placeOf({ on, to, path, line, description }) {
  const name = on.slice(on.indexOf(":") + 1);
  if (description) return `The description of ${name.split("/")[1]}`;
  if (path) return `${path.split("/").at(-1)}, line ${line} of ${name.split("/")[1]}`;
  if (on.startsWith("forum:")) return to ? `Answer to the post ${to} of topic ${name}` : `Answer in the topic ${name}`;
  if (on.startsWith("gh:")) return to ? `Answer to a comment on ${name.split("/")[1]}`
    : `On the whole pull request ${name.split("/")[1]}`;
  return `Comment on ${name}`;
}

/**
 * Draws the page in `root`. `ask(name, body)` sends what the operator wants, `begin(key)` makes the button that has the
 * factory fix an issue, `render(markdown)` the nodes of a text, and `diff(file)` those of a patch.
 */
export function drawWork(root, data, { el, render, ask: tell, begin, diff }) {
  const { id, entry, work, approve, thinking, doing, problem, watch, settled } = data;
  // With the answer that the operator reads: another one can come while this page is open.
  const ask = (name, body) => tell(name, { ...body,
    ...name.startsWith("work-") && { shown: work?.rounds.length } });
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
  /** Each gives one text as it is now, or false for one that is not ticked. */
  let reads = [];
  // The texts as they are now in the fields, by their number.
  const fields = new Map();
  const say = (words) => ask("work-say", { id, words,
    texts: [...fields].map(([number, node]) => ({ number, text: node.value })) });
  const shown = entry ?? work;
  if (!shown) {
    return redraw(root, [el("div", "", "side"),
      el("main", [el("p", problem ?? "This does not wait for you any more.")])]);
  }

  const rounds = work?.rounds ?? [];
  const answered = rounds.at(-1)?.answer;
  /** How many things the operator can send. */
  const left = !answered ? 0 : answered.texts.filter(({ posted, security }) => !posted && !security).length
    + (work.code && !work.code.sent ? 1 : 0);

  /** A text to post, with the words of the operator: `read` gives it when the factory can post it. */
  function card(text, inReview) {
    const place = placeOf(text);
    if (text.posted) {
      const done = out(text.description ? "Changed" : "Posted", text.posted);
      return { node: el("div", [el("p", ["✓ ", done, ` · ${place}`], "status"),
        ...render(text.text)], "text") };
    }
    const name = `text ${rounds.length} ${text.number}`;
    const [label, node] = area(name, place, text.text, text.description ? 12 : undefined);
    fields.set(text.number, node);
    const read = () => ({ number: text.number, text: node.value });
    const parts = [text.about && el("p", text.about, "why"), label, node,
      text.tried && el("p", "The last try had no answer: it may be posted already. Look there first.")];
    const box = (...more) => el("div", [...parts, ...more].filter(Boolean), "text");
    if (text.security) return { node: box(el("p", "It may tell of a vulnerability: the factory does not post it.")) };
    if (text.description) {
      return { read, node: el("div", [text.about && el("p", text.about, "why"), el("h3", "What changes"),
        diff(`work.patch?of=${encodeURIComponent(id)}&text=${text.number}`), el("h3", "All of it, to change it"),
        ...parts.slice(1), row(button("Change the description", () => ask("work-post", { id, texts: [read()] }),
          !together))].filter(Boolean), "text") };
    }
    if (!inReview) {
      return { read, node: box(row(button("Post it", () => ask("work-post", { id, texts: [read()] }), !together))) };
    }
    const tick = el("input", "");
    Object.assign(tick, { type: "checkbox", id: `${name} in`, checked: ticks.get(`${name} in`) ?? true });
    const include = el("label", [tick, "Post it"]);
    include.htmlFor = tick.id;
    return { node: box(include), read: () => tick.checked && read() };
  }

  /**
   * The texts of the last answer, as parts of the page: those on a pull request go out together, as one review, and
   * each other one alone.
   */
  function texts() {
    const all = answered.texts.map((text, i) => ({ ...text, number: i + 1 }));
    const pull = all.find(({ on, to, description }) => on.startsWith("gh:") && !to && !description)?.on;
    const isNew = ({ on, to, description }) => on === pull && !to && !description;
    const review = all.filter(isNew).map((text) => card(text, true));
    const unread = review.filter(({ read }) => read);
    const descriptions = all.filter(({ description }) => description).map((text) => card(text));
    const others = all.filter((text) => !isNew(text) && !text.description).map((text) => card(text));
    reads = [...review, ...others, ...descriptions].map(({ read }) => read).filter(Boolean);
    const how = () => left > 0 && el("p", "It goes out under your name, with a line that says it was written with "
      + "Claude.", "why");
    return [
      review.length > 0 && { name: `Comments (${review.length})`, content: [
        el("p", `On ${pull.slice("gh:".length)}, as one review.`), ...review.map(({ node }) => node),
        unread.length > 0 && row(button("Post what is ticked", () => {
          const chosen = unread.map(({ read }) => read()).filter(Boolean);
          return chosen.length > 0 && ask("work-post", { id, texts: chosen });
        }, !together)), how()] },
      descriptions.length > 0 && { name: "The description", content: descriptions.map(({ node }) => node) },
      others.length > 0 && { name: `Answers (${others.length})`, content: [...others.map(({ node }) => node), how()] },
    ];
  }

  /** The change that Claude made to the code of the pull request, until the operator sends it. */
  function change() {
    const { code } = work;
    const name = code.on.slice("gh:".length);
    if (code.sent) return [el("p", ["✓ ", out("Sent", code.sent), ` to ${name}`], "status")];
    return [el("p", `The commit to add to ${name}:`), el("pre", code.commit),
      code.checks.length > 0 && el("ul", code.checks.map((text) => el("li", text))),
      diff(`work.patch?of=${encodeURIComponent(id)}`),
      el("p", `${code.unbuilt ? "" : "It passed the checks of the factory. "}It goes out as one commit, under your `
        + "name, on the branch of the pull request. It is not merged.", "why"),
      row(button("Send this change", () => ask("work-send", { id }), true))];
  }

  const posted = rounds.slice(0, -1).flatMap(({ answer }) => answer?.texts ?? []).filter((text) => text.posted);
  const secret = work?.private || shown.steps.some(({ id: one }) => SECRET.test(one));
  // An issue that has a pull request is fixed there.
  const keys = shown.steps.some(({ kind }) => kind === "pr") ? []
    : shown.steps.filter(({ kind }) => kind === "issue").map((step) => step.id.split(":")[1]);
  const pullName = approve?.on.split("/")[1];
  const withText = (answered?.texts ?? []).some(({ posted: at }) => at && at === approve?.url);
  /** What went out since the answer, which still says that it is to send. */
  const went = work ? [work.code?.sent && ["The change is sent", work.code.sent],
    ...(answered?.texts ?? []).filter(({ posted: at }) => at && at !== approve?.url)
      .map(({ description, posted: at }) => [description ? "The description is changed" : "The text is posted", at]),
    approve?.url && [`You approved ${pullName}${withText ? ", with your comment" : ""}`, approve.url]].filter(Boolean)
    .filter(([, url], i, all) => all.findIndex((one) => one[1] === url) === i) : [];
  const done = (some) => some.map(([label, url]) => el("p", ["✓ ", out(label, url)], "status"));
  const approved = () => approve?.url && done(went.slice(-1))[0];
  const canApprove = approve && !approve.url;
  const unsent = answered?.texts.filter(({ posted, security }) => !posted && !security) ?? [];
  const isSending = Boolean(work?.code && !work.code.sent);
  /** All that one click does, when Claude prepared more than one thing; what it says of the code is not there yet. */
  const deeds = isSending ? [] : [unsent.some(({ description }) => description) && "change the description",
    unsent.some(({ description }) => !description) && (unsent.filter(({ description }) => !description).length === 1
      ? "post the text" : "post the texts"),
    answered?.approve && canApprove && "approve"].filter(Boolean);
  const together = deeds.length > 1 && deeds.join(", ").replace(/, ([^,]*)$/, " and $1").replace(/^./, (one) =>
    one.toUpperCase());
  const atOnce = () => together && button(together, () => ask("work-post", { id,
    texts: reads.map((read) => read()).filter(Boolean), approve: deeds.includes("approve") }), true);
  /** Approves the pull request of someone else: the `main` thing to do once nothing is left to send. */
  const approval = () => canApprove && !(together && deeds.includes("approve"))
    && button(`Approve ${pullName}`, () => ask("work-approve", { id }), left === 0);
  const aboutApproval = () => canApprove && el("p", "Approving says on GitHub, under your name, that you accept "
    + "the pull request. It does not merge it, and is refused when someone pushed commits that Claude "
      + "did not read.", "why");
  const [wordsLabel, words] = area("work-words", rounds.length === 0 ? "Or say what you want"
    : "Or say anything else: a question, a correction, an answer to write, a change of the code");
  // It stays until the factory has it.
  if (words.value.trim() && words.value.trim() === rounds.at(-1)?.said) words.value = "";
  const speak = [wordsLabel, words, row(button("Send", () => words.value.trim() && say(words.value)))];
  const toIssues = !secret && shown.steps.some((step) => step.id === id && step.kind === "topic")
    && button("Turn it into issues", () => ask("spec-start", { about: id, idea: words.value }));

  /** The discussion: what to do first, or where Claude is, then its answer and what was said before. */
  function discussion() {
    const step = { id: "discussion", name: "Discussion" };
    const about = { name: "What it is about", content: [el("ul", shown.steps.map(({ label, url, what, notes }) =>
      el("li", [out(label, url), ": ", [what, ...notes.filter((note) => !JUDGED.test(note))].filter(Boolean)
        .map((one) => one.replace(/\.$/, "")).join(". ")])))] };
    const turn = ({ said, by, answer }, i) => {
      const node = el("details", [el("summary", saidBy(said, by), "mine"),
        answer && el("div", render(answer.reply), "said")].filter(Boolean));
      return Object.assign(node, { id: `turn ${i}`, className: "turn", open: opened.get(`turn ${i}`) ?? false });
    };
    const earlier = answered ? rounds.slice(0, -1) : rounds;
    const before = earlier.length > 0 && { name: `Before (${earlier.length})`, content: earlier.map(turn) };
    if (rounds.length === 0) {
      const starts = startsOf(shown).map(([name, wanted], i) => button(name, () => say(wanted), i === 0));
      return { ...step, state: "waiting", says: "Say what you want", top: [el("h2", "What should Claude do?"),
        el("p", "Claude reads all of it and the code, then answers here. Nothing goes out before you post it."),
        row(...starts, toIssues, ...keys.map(begin)), ...speak], parts: [about] };
    }
    if (thinking) {
      return { ...step, state: "running", says: "Claude works", top: [el("h2", "Claude works"),
        el("p", doing ?? "It takes some minutes, and you get a notification.", "lead")], parts: [before, about] };
    }
    if (!answered) {
      return { ...step, state: "ended", says: "Stopped", top: [el("h2", "It stopped"),
        el("p", work.stopped || "The factory was closed while Claude worked on it."),
        row(button("Go on", () => ask("work-again", { id }), true))], parts: [before, about] };
    }
    // Doing the change oneself is always a way, even after a review.
    const finish = !work.code && startsOf(shown).find(([name]) => name === FINISH);
    const canMerge = canApprove && startsOf({ ...shown, theirs: true }).find(([name]) => name === CAN_MERGE);
    const asks = [canMerge, ...answered.next.map((text) => [text, text]), finish].filter(Boolean);
    const next = asks.length > 0 && row(...asks.map(([name, wanted]) => button(name, () => say(wanted))));
    const toRead = left > 0 && button(left > 1 ? `Read the ${left} that go out`
      : isSending ? "Read the change to send" : "Read the text to post", () => show("out"), true);
    // To read is all that is left: the card stays orange until the operator says that they did.
    const toLeave = watch?.state === "open" && !settled && button(left > 0 || (answered.approve && canApprove)
      ? "Send nothing, and keep following it" : "Nothing to do: keep following it", () => ask("work-wait", { id }));
    const toMerge = settled && watch?.canMerge && button("Merge it…", () => show("merge"),
      !watch.authorMerges || Boolean(watch.silent));
    const acts = (toRead || canApprove || toLeave || toMerge) && row(toRead, toMerge, approval(), toLeave);
    return { ...step,
      ...left > 0 || went.length > 0 ? { state: "done", says: "Claude answered" }
        : { state: "waiting", says: "Read the answer" },
      // Above the answer, which can be long and was written before.
      top: [el("h2", "What Claude answered"), ...done(went), acts, aboutApproval()],
      parts: [{ name: "The answer", content: [el("p", saidBy(rounds.at(-1).said, rounds.at(-1).by), "mine"),
        el("div", render(answered.reply), "said"), next && el("h3", "What next?"), next, ...speak,
        toIssues && row(toIssues, el("small", "Claude asks you what is still open, then writes the issues. This "
          + "conversation goes with it, and nothing is created before you say so."))] }, before, about] };
  }

  /** What Claude prepared for others to read, until the operator sends it. */
  function goesOut() {
    const step = { id: "out", name: "What goes out" };
    const was = posted.length > 0 && { name: `Posted before (${posted.length})`,
      content: [el("ul", posted.map((text) => el("li", [out(placeOf(text), text.posted)])))] };
    const changed = answered && work.code && { name: "The change", content: change() };
    const isSent = Boolean(work?.code?.sent);
    // What is left to do comes first.
    const parts = [!isSent && changed, ...answered ? texts() : [], isSent && changed, was];
    if (left > 0) {
      const early = isSending
        && answered.texts.some(({ on, posted: at }) => on === work.code.on && !at);
      return { ...step, state: "waiting", says: `${left} to read`, top: [
        el("h2", left === 1 ? "Read it, then send it" : `Read these ${left}, then send them`),
        early && el("p", "Send the change first: what follows may say that it is there."),
        row(atOnce(), button("Ask Claude for something else", () => show("discussion")),
          approval()), aboutApproval()], parts };
    }
    if (!parts.some(Boolean)) {
      return { ...step, state: "todo", says: "Nothing yet", top: [el("h2", "Nothing goes out yet"),
        el("p", "What Claude writes for others comes here. You read it and change it before you send it."),
        approved(), canApprove && row(approval()), aboutApproval()] };
    }
    const isYours = answered?.texts.some(({ security, posted: at }) => security && !at);
    return { ...step, state: "done", says: isYours ? "For you alone" : "Sent",
      top: [el("h2", isYours ? "The factory does not send all of it" : "What went out"),
        approved(), canApprove && row(approval()), aboutApproval()], parts };
  }

  const at = `${id} ${rounds.length} ${Boolean(answered)}`;
  // The answer comes first: it can say what to know of the texts, or ask something.
  const { step: current = "discussion", open = {} } = chose[at] ?? {};
  function show(to) {
    chose[at] = { step: to, open };
    drawWork(root, data, { el, render, ask, begin, diff });
  }
  const steps = [discussion(), goesOut(), watch && !thinking && answered && mergeStep({ id, watch, settled },
    { el, row, button, field: area, out, ask, say })].filter(Boolean);
  const nav = el("nav", stepsAs(steps, { shown: current, el, open: show }), "steps");
  nav.setAttribute("aria-label", "Steps of the conversation");
  const ways = el("div", [work && !thinking && button(secret ? "End this conversation" : "Take it off the board", () =>
    ask("work-end", { id }))].filter(Boolean), "ways");
  const alert = problem && el("p", problem, "careful");
  if (alert) alert.setAttribute("role", "alert");
  // Both are in the page: what the operator changed in one goes with what they say in the other.
  const mains = steps.map(({ id: name, top, parts = [] }) => {
    const all = parts.filter(Boolean).map((one) => ({ ...one, content: one.content.filter(Boolean) }));
    const tabs = all.length > 0 && tabsOf(all, { el, opened: (part) => {
      open[name] = part;
      chose[at] = { step: name, open };
    } });
    if (tabs) tabs.show(open[name]);
    const main = el("main", [name === current && alert, ...top.filter(Boolean), secret && el("p",
      "This is private: Claude works without the web, and its texts can only be posted on what is private. Your Claude "
        + "account must have training turned off.", "why"), ...tabs ? tabs.nodes : []].filter(Boolean));
    main.hidden = name !== current;
    return main;
  });
  return redraw(root, [el("div", [el("div", [nav, ways])], "side"), ...mains]);
}
