// The page where a spec is made: what the operator wants, the questions of Claude, then the spec and its issues.
import { offerPlaces } from "./places.js";
import { redraw } from "./redraw.js";
import { syntaxOf, trackerOf } from "./trackers.js";

const plural = (count, one) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** What the operator chose for a question, in a few words. */
export function chosen({ options }, { option, text } = {}) {
  return [options[option]?.name, text].filter(Boolean).join(". ") || "No answer";
}

/** The answers with the option that Claude recommends, the first one, where there was none. */
export const withRecommended = (choices) => choices.map((one) =>
  one.option === undefined && !one.text.trim() ? { ...one, option: 0 } : one);

/**
 * Draws the page in `root`. `render(markdown)` makes the nodes of a text, `figures(files, addressOf)` those of files,
 * and `ask(name, body)` sends what the operator wants.
 */
export function drawSpecs(root, { places, problem, tokens, specs }, { el, render, figures, ask }) {
  // Drawn again while Claude works: what the operator opened, chose or wrote stays.
  const nodes = (selector) => [...root.querySelectorAll(selector)];
  const seen = new Map(nodes("details").map(({ id, open }) => [id, open]));
  const ticked = new Set(nodes("input[type=radio]:checked").map(({ id }) => id));
  const written = new Map(nodes("select, textarea, input:not([type=radio])").map(({ id, value }) => [id, value]));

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
        radio.checked = ticked.has(radio.id);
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
      const [label, words] = field("input", `${id} text`, "In your words");
      const node = el("fieldset", [el("legend", `${i + 1}. ${question.title}`), ...render(question.text),
        el("div", cards, "options"), question.why ? el("p", `Why the first one: ${question.why}`, "why") : "",
        fold(`${id} more`, "Answer something else, or add a remark", [label, words])]);
      return { node, read: () => {
        const option = radios.findIndex(({ checked }) => checked);
        return { ...option >= 0 && { option }, text: words.value };
      } };
    });
    const [noteLabel, note] = field("textarea", `${started} ${at} note`, "Anything else", { rows: 3 });
    const send = (change = (choices) => choices) =>
      ask("spec-answer", { started, choices: change(asked.map(({ read }) => read())), note: note.value });
    return [el("div", figures(files.filter((name) => !inOptions.includes(name)), addressOf(started, at)), "drawings"),
      left.length > 0 && el("p", `Not shown: ${left.join("; ")}.`),
      ...asked.map(({ node }) => node), noteLabel, note,
      row(button("Send my answers", () => send(), true),
        button("Take what Claude recommends where I chose nothing", () => send(withRecommended)))];
  }

  /** An issue of the spec: `read` gives its texts when the factory can create it. */
  function issue({ key, started }, at, { key: created, type, title, description, after, security }, i) {
    const number = i + 1;
    const id = `${started} ${at} issue ${number}`;
    const needs = after.length > 0 ? `, after ${after.join(" and ")}` : "";
    if (created) return { node: el("p", [`${number}. `, link(created), ` ${title}${needs}`]) };
    const [titleLabel, name] = field("input", `${id} title`, `The title of this ${type}`, { value: title });
    const [textLabel, text] = field("textarea", `${id} text`, `Its description, in ${syntaxOf(key)}`,
      { value: description, rows: 12 });
    const read = () => ({ number, title: name.value, description: text.value });
    const can = key && !tokens[key] && !security;
    const create = (more) => ask("spec-create", { started, issues: [read()], ...more });
    return { read: can && read, node: fold(id, `${number}. ${title}${needs}`, [titleLabel, name, textLabel, text,
      security && el("p", "It may tell of a vulnerability: create it yourself, as a restricted issue."),
      can && row(button("Create it and start", () => create({ fix: true }), true),
        button("Only create it", () => create()))]) };
  }

  /** The spec once written, its issues, and how to change it. */
  function result(spec) {
    const { key, repository, started, rounds, unlinked = [] } = spec;
    const at = rounds.length - 1;
    const { answer, files } = rounds[at];
    // The spec names what was drawn for it in any round.
    const words = answer.spec.split(/[^\w.-]+/).map((word) => word.replace(/\.$/, ""));
    const named = [...new Set(rounds.flatMap((round) => round.files))]
      .filter((name) => files.includes(name) || words.includes(name));
    const issues = answer.issues.map((one, i) => issue(spec, at, one, i));
    const left = issues.filter(({ read }) => read);
    const file = el("a", "Download it");
    Object.assign(file, { href: `spec-file?${new URLSearchParams({ of: started, name: "spec.md" })}`,
      download: "spec.md" });
    const [noteLabel, note] = field("textarea", `${started} ${at} note`, "Something to change or to ask", { rows: 3 });
    return [
      fold(`${started} ${at} spec`, "The spec", [...render(answer.spec), el("p", [file])], true),
      el("div", figures(named, lastOf(started, rounds)), "drawings"),
      el("h3", `${plural(issues.length, "issue")} to make it`), ...issues.map(({ node }) => node),
      ...unlinked.map((text) => el("p", text)),
      tokens[key] && issues.length > 0 && el("p", `The factory cannot create them, as ${tokens[key]} is not set where `
        + "you started it."),
      !key && issues.length > 0 && el("p", `${repository} has no project in XWiki's trackers: create them where its `
        + "issues are."),
      left.length > 1 && row(button(`Create ${left.length === issues.length ? "all of them" : "the others"}`, () =>
        ask("spec-create", { started, issues: left.map(({ read }) => read()) }))),
      noteLabel, note, row(button("Send", () => ask("spec-answer", { started, note: note.value }))),
    ];
  }

  /** What was asked and what is settled, each part folded, in one row. */
  function settled({ started, idea, rounds }) {
    const { decided, later, outOfScope } = rounds.at(-1)?.answer ?? { decided: [], later: [], outOfScope: [] };
    const parts = [fold(`${started} idea`, "What you asked", [el("p", idea, "mine")]),
      decided.length > 0 && fold(`${started} decided`, `${plural(decided.length, "decision")} taken`,
        [el("ul", decided.map(({ what, why }) => el("li", [...render(what), el("small", why)])))]),
      later.length > 0 && fold(`${started} later`, `${later.length} to decide later`, [list(later)]),
      outOfScope.length > 0 && fold(`${started} out`, `${outOfScope.length} left out`, [list(outOfScope)]),
      ...rounds.map(({ answer, replies }, round) => replies && fold(`${started} round ${round}`,
        `Your answers, round ${round + 1}`, [el("ul", [...answer.questions.map((question, i) =>
          el("li", [el("b", `${question.title}: `), chosen(question, replies.choices[i])])),
        ...replies.note ? [el("li", replies.note)] : []])])),
    ].filter(Boolean);
    for (const node of parts) node.className = "plain";
    return el("div", parts, "chips");
  }

  function draw(spec, i) {
    const { started, key, repository, idea, rounds, costUsd, stopped, thinking, waits } = spec;
    const last = rounds.at(-1)?.answer;
    let state;
    let body;
    if (thinking) {
      state = "Claude is at work";
      const starts = repository || key ? "reads the code and looks for what to ask you"
        : "finds the repository it belongs to, then reads its code";
      body = [el("p", `Claude ${last ? "goes on with your answers" : starts}. `
        + "It takes some minutes, and you get a notification.", "lead")];
    } else if (!waits) {
      state = "stopped";
      body = [el("p", stopped ? `It stopped: ${stopped}` : "The factory was closed while Claude worked on it."),
        row(button("Go on", () => ask("spec-again", { started }), true))];
    } else if (last.questions.length > 0) {
      state = plural(last.questions.length, "question");
      body = [stopped && el("p", stopped), ...questions(spec)];
    } else {
      state = "written";
      body = result(spec);
    }
    const node = fold(started, `${last?.title ?? idea.split("\n")[0].slice(0, 80)}${
      repository || key ? ` (${repository?.split("/")[1] ?? key})` : ""}: ${state}`, [
      ...last ? render(last.understood) : [], settled(spec), ...body,
      row(el("small", `$${costUsd.toFixed(2)} spent`),
        !thinking && button("Take it off this page", () => ask("spec-close", { started }))),
    ], i === 0);
    node.className = "spec";
    return node;
  }

  const [ideaLabel, idea] = field("textarea", "spec-idea", "What do you want, and for whom?", { rows: 5 });
  const [whereLabel, where] = field("input", "spec-where",
    "In which repository? Leave it empty to have Claude find it.");
  const known = offerPlaces(where, places, el);
  const start = button("Start", () => {
    const words = idea.value;
    // It stays when there is nothing to start with.
    if (words.trim()) idea.value = "";
    return ask("spec-start", { where: where.value, idea: words });
  }, true);
  const alert = problem && el("p", problem);
  if (alert) alert.setAttribute("role", "alert");
  redraw(root, [
    el("p", "For something that has no issue yet. Claude reads the code, then asks you what only you can decide, with "
      + "what it recommends. In the end you get a spec, and the issues that make it, ready to create."),
    fold("spec-new", "A new spec", [ideaLabel, idea, whereLabel, where, known, row(start)], specs.length === 0),
    alert, ...specs.map(draw)]);
}
