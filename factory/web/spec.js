// The page of an idea: the questions of Claude about what the operator wants, then the spec and its issues.
import { stepsAs, tabsOf } from "./frame.js";
import { redraw } from "./redraw.js";
import { syntaxOf, trackerOf } from "./trackers.js";

const plural = (count, one) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** What the operator chose for a question, in a few words. */
export function chosen({ options }, { option, text } = {}) {
  return [options[option]?.name, text].filter(Boolean).join(". ") || "No answer";
}

/** What the top of the page says of an idea. */
export const aboutSpec = ({ rounds, idea, repository, key, costUsd }) => ({
  title: rounds.at(-1)?.answer.title || idea.split("\n")[0].slice(0, 80),
  spent: [repository?.split("/")[1] ?? key, `$${costUsd.toFixed(2)} spent`].filter(Boolean).join(", ") });

/** The step that the operator looks at and the parts open there, by idea and round: a new round starts anew. */
const chose = {};
/** What they opened, picked and wrote, by the id of its node: they can leave a step, and it is drawn again. */
const seen = new Map();
const picked = new Map();
export const written = new Map();

/**
 * Draws the page of `spec` in `root`. `render(markdown)` makes the nodes of a text, `figures(files, addressOf)` those
 * of files, and `ask(name, body)` sends what the operator wants.
 */
export function drawSpec(root, { problem, tokens, canPost, spec }, { el, render, figures, ask }) {
  for (const { id, open } of root.querySelectorAll("details")) seen.set(id, open);
  for (const { id, checked } of root.querySelectorAll("input[type=radio]")) picked.set(id, checked);
  for (const { id, value } of root.querySelectorAll("textarea, input:not([type=radio])")) written.set(id, value);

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
  const field = (tag, id, name, { value = "", rows } = {}) => {
    const label = el("label", name);
    const node = el(tag, "");
    label.htmlFor = id;
    Object.assign(node, { id, autocomplete: "off", value: written.get(id) ?? value, ...rows && { rows } });
    return [label, node];
  };
  const fold = (id, name, children, open = false) => {
    const node = el("details", [el("summary", name), ...children.filter(Boolean)]);
    Object.assign(node, { id, open: seen.get(id) ?? open });
    return node;
  };
  const row = (...buttons) => el("div", buttons.filter(Boolean), "actions");
  const link = (key) => {
    const a = el("a", key);
    Object.assign(a, { href: `${trackerOf(key).issues}${encodeURIComponent(key)}`, target: "_blank",
      rel: "noreferrer" });
    return a;
  };
  const out = (name, href) => Object.assign(el("a", name), { href, target: "_blank", rel: "noreferrer" });
  const list = (texts) => el("ul", texts.map((text) => el("li", render(text))));
  const addressOf = (of, at) => (name) => `spec-file?${new URLSearchParams({ of, at, name })}`;

  /** The address of a file as it was last shown. */
  const lastOf = (of, rounds) => (name) =>
    addressOf(of, rounds.findLastIndex(({ files }) => files.includes(name)))(name);

  /** The questions of the last round, each with its options side by side. */
  function questions({ started, rounds }) {
    const at = rounds.length - 1;
    const { answer, files, left } = rounds[at];
    const inOptions = answer.questions.flatMap(({ options }) => options.map(({ file }) => file));
    const asked = answer.questions.map((question, i) => {
      const id = `${started} ${at} ${i}`;
      const radios = question.options.map((_, j) => {
        const radio = el("input", "");
        Object.assign(radio, { type: "radio", name: id, id: `${id} ${j}` });
        // The one that Claude recommends is chosen until the operator says otherwise.
        radio.checked = picked.get(radio.id) ?? j === 0;
        return radio;
      });
      const cards = question.options.map(({ name, text, file }, j) => {
        const title = el("label", [radios[j], el("b", name), j === 0 ? el("small", "Recommended") : ""]);
        title.htmlFor = radios[j].id;
        const shows = file ? figures([file], lastOf(started, rounds)) : [];
        const card = el("div", [title, ...shows, ...render(text)], "option");
        card.addEventListener("click", ({ target }) => {
          // The end of a selection is a click too.
          if (!target.closest("a, label") && getSelection().isCollapsed) radios[j].click();
        });
        return card;
      });
      const [label, words] = field("input", `${id} text`,
        "In your words. It replaces the choice, unless you choose it again: it is then a remark.");
      const wasEmpty = !words.value;
      words.addEventListener("input", () => {
        if (!wasEmpty || words.dataset.own) return;
        words.dataset.own = "true";
        for (const radio of radios) radio.checked = false;
      });
      const node = el("fieldset", [el("legend", `${i + 1}. ${question.title}`), ...render(question.text),
        el("div", cards, "options"), question.why ? el("p", `Why the first one: ${question.why}`, "why") : "",
        fold(`${id} more`, "Answer something else, or add a remark", [label, words])]);
      return { node, read: () => {
        const option = radios.findIndex(({ checked }) => checked);
        return { ...option >= 0 && { option }, text: words.value };
      } };
    });
    const [noteLabel, note] = field("textarea", `${started} ${at} note`, "Anything else", { rows: 3 });
    return [el("p", "Each answer that Claude recommends is already chosen.", "why"),
      el("div", figures(files.filter((name) => !inOptions.includes(name)), addressOf(started, at)), "drawings"),
      left.length > 0 && el("p", `Not shown: ${left.join("; ")}.`),
      ...asked.map(({ node }) => node), noteLabel, note,
      row(button("Send my answers", () => ask("spec-answer", { started, choices: asked.map(({ read }) => read()),
        note: note.value }), true))];
  }

  /** An issue of the spec: `read` gives its texts when the factory can create it. */
  function issue({ key, started }, at, { key: created, type, title, description, after, security, misc }, i) {
    const number = i + 1;
    const id = `${started} ${at} issue ${number}`;
    const needs = after.length > 0 ? `, after ${after.join(" and ")}` : "";
    if (created) {
      const where = misc ? Object.assign(el("a", "Under way"), { href: `#${created}` }) : link(created);
      return { node: el("p", [`${number}. `, where, ` ${title}${needs}`]) };
    }
    const [titleLabel, name] = field("input", `${id} title`, `The title of this ${misc ? "change" : type}`,
      { value: title });
    const [textLabel, text] = field("textarea", `${id} text`, `Its description, in ${
      misc ? "Markdown" : syntaxOf(key)}`, { value: description, rows: 12 });
    const read = () => ({ number, title: name.value, description: text.value });
    const can = !misc && key && !tokens[key] && !security;
    const create = (more) => ask("spec-create", { started, issues: [read()], ...more });
    return { read: can && read, node: fold(id, `${number}. ${title}${needs}`, [titleLabel, name, textLabel, text,
      misc && !security && el("p", "It is too small for an issue: its pull request starts with [Misc].", "why"),
      misc && !security && row(button("Start without an issue", () => create({ misc: true }), true)),
      security && el("p", "It may tell of a vulnerability: create it yourself, as a restricted issue."),
      can && row(button("Create it and start", () => create({ fix: true }), true),
        button("Only create it", () => create()))]) };
  }

  /** The issues of a spec once it is written, the spec itself, and how to change it. */
  function plan() {
    const { key, repository, started, rounds, unlinked = [] } = spec;
    const at = rounds.length - 1;
    const { answer, files } = rounds[at];
    // The spec names what was drawn for it in any round.
    const words = answer.spec.split(/[^\w.-]+/).map((word) => word.replace(/\.$/, ""));
    const named = [...new Set(rounds.flatMap((round) => round.files))]
      .filter((name) => files.includes(name) || words.includes(name));
    const issues = answer.issues.map((one, i) => issue(spec, at, one, i));
    const isTracked = answer.issues.some(({ misc }) => !misc);
    const left = issues.filter(({ read }) => read);
    const file = el("a", "Download it");
    Object.assign(file, { href: `spec-file?${new URLSearchParams({ of: started, name: "spec.md" })}`,
      download: "spec.md" });
    const [noteLabel, note] = field("textarea", `${started} ${at} note`, "Something to change or to ask", { rows: 3 });
    return [
      { name: `Issues (${issues.length})`, content: [...issues.map(({ node }) => node),
        ...unlinked.map((text) => el("p", text)),
        tokens[key] && isTracked && el("p", `The factory cannot create them, as ${tokens[key]} is not set `
          + "where you started it."),
        !key && isTracked && el("p", `${repository} has no project in XWiki's trackers: create them where its `
          + "issues are."),
        left.length > 1 && row(button(`Create ${left.length === issues.length ? "all of them" : "the others"}`, () =>
          ask("spec-create", { started, issues: left.map(({ read }) => read()) }), true))] },
      { name: "The spec", content: [...render(answer.spec), el("p", [file]),
        el("div", figures(named, lastOf(started, rounds)), "drawings")] },
      { name: "Ask for a change", content: [noteLabel, note,
        row(button("Send", () => ask("spec-answer", { started, note: note.value }), true))] },
    ];
  }

  /** What is settled so far, and what was said to get there. */
  function settled() {
    const { idea, about, rounds } = spec;
    const { decided, later, outOfScope } = rounds.at(-1)?.answer ?? { decided: [], later: [], outOfScope: [] };
    const said = rounds.filter(({ replies }) => replies);
    const agreed = [
      decided.length > 0 && el("ul", decided.map(({ what, why }) => el("li", [...render(what), el("small", why)])),
        "agreed"),
      ...later.length > 0 ? [el("h3", "To decide later"), list(later)] : [],
      ...outOfScope.length > 0 ? [el("h3", "Left out"), list(outOfScope)] : []].filter(Boolean);
    return [...agreed.length > 0 ? [{ name: `What we agreed (${decided.length})`, content: agreed }] : [],
      { name: `Discussion (${said.length + 1})`, content: [el("h3", "What you asked"), el("p", idea),
        about && el("p", ["It comes from ", out(about.title, about.url), "."]),
        ...said.flatMap(({ answer, replies }, round) => replies.fromForum
          ? [el("h3", "People answered on the forum"), el("p", "Claude read what they said, then went on.")]
          : [el("h3", `Your answers, round ${
            said.slice(0, round + 1).filter((one) => !one.replies.fromForum).length}`),
          el("ul", [...answer.questions.map((question, i) =>
            el("li", [el("b", `${question.title.replace(/[?:]?$/, (end) => end || ":")} `),
              chosen(question, replies.choices[i])])),
          ...replies.note ? [el("li", replies.note)] : []])])] }];
  }

  /** The proposal on the forum, which the operator can do without: what Claude wrote, then what became of it. */
  function forumStep() {
    const { started, about, proposal, drafts, forum, proposalTried } = spec;
    const step = { id: "forum", name: "Forum" };
    const top = (title, ...more) => [el("h2", title), ...more.filter(Boolean)];
    if (forum) {
      const answers = forum.answers === 0 ? "Nobody has answered yet." : `${plural(forum.answers, "answer")} so far.`;
      const at = forum.url ? el("p", [out("Open the topic", forum.url), `. ${answers}`])
        : el("p", forum.held.lost && !forum.until ? "Nobody can see your topic yet, a month after it was posted: a "
          + "moderator may have refused it. The factory looks for it again if you wait for more answers."
          : "A moderator must approve your topic before people can see it. The factory looks for it by itself.");
      const day = new Date(forum.until).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
      return forum.until ? { ...step, state: "forum", top: top("Waiting for the forum", at,
        el("p", `Nothing for you to do. Claude reads the answers by itself, then asks you what they leave to decide. `
          + `Without any, this card comes back to you on ${day}.`),
        row(button("Go on without waiting", () => ask("spec-wait", { started })))) }
        : { ...step, state: "done", says: "Posted", top: top("On the forum", at,
          row(button("Wait for more answers", () => ask("spec-wait", { started, more: true })))) };
    }
    if (about) {
      return { ...step, state: "done", says: "It comes from there", top: top("On the forum",
        el("p", [out(about.title, about.url), ". Claude reads its new answers each time that it goes on."])) };
    }
    if (!proposal) {
      return { ...step, state: "todo", says: "Only if you want it", top: top("Ask the developers first",
        el("p", "Claude writes a proposal from what you agreed. You read it and change it, then post it under your "
          + "name. The factory then follows the answers. Your questions stay as they are."),
        row(button("Write the proposal", () => ask("spec-draft", { started }), true))) };
    }
    const id = `${started} proposal ${drafts}`;
    const fields = [field("input", `${id} title`, "Title", { value: proposal.title }),
      field("input", `${id} tags`, "Tags, separated by commas", { value: proposal.tags.join(", ") }),
      field("textarea", `${id} body`, "Text, in Markdown", { value: proposal.body, rows: 18 })];
    const read = () => {
      const [title, tags, body] = fields.map(([, { value }]) => value);
      return { title, tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean), body };
    };
    const shown = spec.rounds.flatMap(({ files }) => files).filter((name) => proposal.body.includes(name));
    const [wordsLabel, words] = field("textarea", `${id} words`, "What Claude has to change", { rows: 3 });
    return { ...step, state: "waiting", says: "Read the proposal",
      top: top("The proposal for the forum", el("p", `It goes in the category ${
        proposal.category || "Development"}, under your name, with a line that says it was written with Claude.`),
      proposalTried && el("p", "The last try had no answer: it may be posted already. Look there first.", "careful"),
      !canPost && el("p", "The factory cannot post it, as the forum credentials of docs/setup.md are not set where you "
        + "started it.", "careful")),
      parts: [{ name: "The text", content: [...fields.flat(), el("div", figures([...new Set(shown)],
        lastOf(started, spec.rounds)), "drawings"),
      row(canPost && button("Post it on the forum", () => ask("spec-post", { started, proposal: read() }), true),
        button("Do without it", () => ask("spec-drop", { started })))] },
      { name: "Ask for a change", content: [wordsLabel, words, row(button("Send", () => words.value.trim()
        && ask("spec-draft", { started, words: words.value, proposal: read() }), true))] }] };
  }

  /** Where the idea is, and what each of its steps shows: `top`, then its `parts` as tabs. */
  function stepsOf() {
    const { started, key, repository, rounds, stopped, thinking, waits } = spec;
    const last = rounds.at(-1)?.answer;
    const top = (title, ...more) => [el("h2", title), ...more.filter(Boolean)];
    const understood = last && el("div", render(last.understood), "lead");
    const discussion = { id: "discussion", name: "Discussion", parts: settled() };
    const issues = { id: "issues", name: "Issues", state: "todo", says: "When nothing is left to ask" };
    if (thinking) {
      const starts = repository || key ? "It reads the code and looks for what to ask you."
        : "It finds the repository that your idea belongs to, then reads its code.";
      const doing = spec.asked ? "It writes the proposal for the forum." : "It goes on with the answers.";
      return [{ ...discussion, state: "running", says: "Claude works", top: top("Claude works",
        el("p", `${last ? doing : starts} It takes some minutes, and you get a notification.`,
          "lead")) }, issues];
    }
    if (!waits) {
      return [{ ...discussion, state: "ended", says: "Stopped", top: top("It stopped",
        el("p", stopped || "The factory was closed while Claude worked on it."),
        row(button("Go on", () => ask("spec-again", { started }), true))) }, issues];
    }
    if (last.questions.length > 0) {
      return [{ ...discussion, state: "waiting",
        top: top(`${plural(last.questions.length, "question")} before the plan is complete`, understood,
          stopped && el("p", stopped)),
        parts: [{ name: "Questions", content: questions(spec) }, ...discussion.parts] }, forumStep(), issues];
    }
    const isCreated = last.issues.length > 0 && last.issues.every((one) => one.key);
    const onForum = forumStep();
    const isLater = ["forum", "waiting"].includes(onForum.state);
    const isNow = isLater ? ["todo", "When you are ready"] : ["waiting"];
    const [state, says] = isCreated ? ["done", "Created"] : isNow;
    return [{ ...discussion, state: "done", top: top("How you got there") }, onForum,
      { ...issues, state, says,
        top: top(isCreated ? `${plural(last.issues.length, "issue")} created` : "The plan is complete", understood),
        parts: plan() }];
  }

  const alert = problem && el("p", problem, "careful");
  if (alert) alert.setAttribute("role", "alert");
  if (!spec) {
    return redraw(root, [el("div", "", "side"), el("main", [alert || el("p", "There is nothing here any more.")])]);
  }
  const steps = stepsOf();
  const now = (steps.find(({ state }) => !["done", "todo"].includes(state)) ?? steps.at(-1)).id;
  const id = `${spec.started} ${spec.rounds.length} ${now}`;
  const { step = now, open = {} } = chose[id] ?? {};
  const nav = el("nav", stepsAs(steps, { shown: step, el, open: (to) => {
    chose[id] = { step: to, open };
    drawSpec(root, { problem, tokens, canPost, spec }, { el, render, figures, ask });
  } }), "steps");
  nav.setAttribute("aria-label", "Steps of the idea");
  const [reasonLabel, reason] = field("input", `${spec.started} reason`, "Why, if it helps later");
  const ways = el("div", [!spec.thinking && fold(`${spec.started} close`, "Take it off the board", [
    reasonLabel, reason, button("Take it off", () =>
      ask("spec-close", { started: spec.started, reason: reason.value })),
    el("small", "It stays in Past issues, and can come back.")])].filter(Boolean), "ways");
  const { top = [el("p", "Nothing yet.")], parts = [] } = steps.find((one) => one.id === step);
  const tabs = parts.length > 0 && tabsOf(parts.map((one) => ({ ...one, content: one.content.filter(Boolean) })), { el,
    opened: (name) => {
      open[step] = name;
      chose[id] = { step, open };
    } });
  // Before it is put in the page: a hidden field cannot get the focus back.
  if (tabs) tabs.show(open[step]);
  return redraw(root, [el("div", [el("div", [nav, ways])], "side"),
    el("main", [alert, ...top, ...tabs ? tabs.nodes : []].filter(Boolean))]);
}
