// The page that looks for problems in a repository: what to look for and where, then what was found.
import { offerPlaces } from "./places.js";
import { redraw } from "./redraw.js";
import { syntaxOf, trackerOf } from "./trackers.js";

const VERDICTS = { confirmed: "A second session saw it too", unsure: "A second session could not tell",
  unchecked: "No second session checked it, and the tracker was not searched for it" };
const SIZES = { small: "a few lines", medium: "a few files", large: "a big change" };
const placeOf = (where, part) => part ? `${where}, ${part}` : where;
const plural = (count, one) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** What a search cost, as far as it is known: a session only tells its cost when it ends. */
export function costOf({ costUsd, cut, stopped, ended }) {
  if (!cut && (stopped || ended)) return `$${costUsd.toFixed(2)}`;
  return costUsd > 0 ? `more than $${costUsd.toFixed(2)}` : "cost not known";
}

/**
 * Draws the page in `root`. `explain(title, text)` makes a part of a text, and `ask(name, body)` sends what the
 * operator wants.
 */
export function drawCare(root, { kinds, places, caring, problem, tokens, done }, { el, explain, ask }) {
  // Drawn again while something is under way: what the operator opened, chose or wrote stays.
  const opened = new Set([...root.querySelectorAll("details[open]")].map(({ id }) => id));
  const written = Object.fromEntries([...root.querySelectorAll("select, input, textarea")]
    .map(({ id, value }) => [id, value]));
  const button = (name, act, main) => {
    const node = el("button", name, main ? "main" : "");
    node.type = "button";
    node.addEventListener("click", () => {
      node.disabled = true;
      act();
    });
    return node;
  };
  const choose = (id, name, options) => {
    const label = el("label", name);
    label.htmlFor = id;
    const node = el("select", options.map(([value, text]) => {
      const option = el("option", text);
      option.value = value;
      return option;
    }));
    node.id = id;
    if (written[id]) node.value = written[id];
    return [label, node];
  };
  const link = (key) => {
    const a = el("a", key);
    Object.assign(a, { href: `${trackerOf(key).issues}${encodeURIComponent(key)}`, target: "_blank",
      rel: "noreferrer" });
    return a;
  };

  /** What one click shows. It stays open when the page is drawn again. */
  const folded = (id, name, content) => {
    const node = el("details", [el("summary", name), ...content]);
    node.id = id;
    node.open = opened.has(id);
    return node;
  };

  /** What the operator can do with a finding, or what they did. */
  const decide = ({ started, kind, key, repository, stopped, ended }, one) => {
    if (!stopped && !ended) return [];
    const { number, issue, issueKey, noPicture, dropped, security, reported } = one;
    if (issueKey) {
      return [el("p", ["Its issue: ", link(issueKey),
        noPicture ? `. The picture could not be added: ${noPicture}` : ""])];
    }
    if (dropped) return [el("p", `Dropped: ${dropped}`)];
    const field = (tag, name, id, value = "") => {
      const label = el("label", name);
      const node = el(tag, "");
      label.htmlFor = `${id}-${started}-${number}`;
      Object.assign(node, { id: label.htmlFor, value: written[label.htmlFor] ?? value, autocomplete: "off" });
      return [label, node];
    };
    const [whyLabel, why] = field("input", "Why drop it", "why");
    const [titleLabel, title] = field("input", `The issue to create, a ${issue.type}`, "title", issue.title);
    const [, text] = field("textarea", "", "text", issue.description);
    const textName = `Its description, in ${syntaxOf(key)}`;
    text.setAttribute("aria-label", textName);
    text.rows = 8;
    const missing = tokens[key];
    const canCreate = key && !missing && !security;
    const canFix = kind === "tests" || issue.type === "Bug";
    if (!canCreate) for (const node of [title, text]) node.readOnly = true;
    const details = folded(`${started} ${number} text`, textName, [text]);
    // Everyone will read it, under the name of the operator: in view, unless they closed it.
    if (canCreate && !Object.hasOwn(written, text.id)) details.open = true;
    const of = { started, number };
    const create = (more) => ask("care-file", { ...of, title: title.value, description: text.value, ...more });
    return [
      reported && el("p", reported),
      titleLabel, title, details,
      security && el("p", "It may be a vulnerability, so the factory does not create its issue, which everyone could "
        + "read: create it yourself, as a restricted one, unless it is reported already."),
      !security && missing && el("p", `The factory cannot create the issue, as ${missing} is not set where you `
        + "started it."),
      !security && !key && el("p", `${repository} has no project in XWiki's trackers: create the issue where its `
        + "issues are."),
      canCreate && !canFix && el("p", "The factory only fixes bugs and writes tests so far: this one is for you once "
        + "its issue is created."),
      canCreate && el("div", canFix ? [
        button(`Create the issue and ${kind === "tests" ? "write the test" : "fix it"}`,
          () => create({ fix: true }), true),
        button("Only create the issue", () => create())] : [
        button("Create the issue", () => create(), true)], "actions"),
      el("div", [whyLabel, why, button("Drop it", () => ask("care-drop", { ...of, reason: why.value }))], "actions"),
    ].filter(Boolean);
  };
  const finding = (run, one) => {
    const { started } = run;
    const { number, title, why, proof, places, size, picture, check, issueKey, dropped } = one;
    const state = (issueKey && ` (${issueKey})`) || (dropped && " (dropped)") || "";
    const image = picture && el("img", "");
    if (image) {
      image.src = `care-picture?of=${encodeURIComponent(started)}&file=${encodeURIComponent(picture)}`;
      image.alt = title;
    }
    // Two sessions that agree leave nothing to weigh: how the second one checked is for who wants the proof.
    const agreed = check.verdict === "confirmed";
    const shows = folded(`${started} ${number} proof`, "The proof, and where it is", [
      ...explain("What shows it", proof), ...agreed ? explain("What the second session did", check.why) : [],
      ...explain("Where", places.map((place) => `- ${place}`).join("\n"))]);
    return folded(`${started} ${number}`, title.replaceAll("`", "") + state, [
      el("p", why), image && el("figure", [image]),
      ...!agreed && check.why ? explain(VERDICTS[check.verdict], check.why) : [],
      el("p", [agreed || !check.why ? `${agreed ? "✓ " : ""}${VERDICTS[check.verdict]}. ` : "",
        `To correct it: ${SIZES[size]}.`]),
      ...explain("What it corrected", check.better), shows, ...decide(run, one),
    ].filter(Boolean));
  };
  const search = (run) => {
    const { started, key, repository, part, kind, looked, notLooked, findings, stopped, ended } = run;
    const kept = findings.filter(({ check }) => check.verdict !== "refuted");
    const refuted = findings.length - kept.length;
    const covered = folded(`${started} looked`, `What was looked at (${looked.length})`, [
      el("ul", looked.map(({ what, result }) => el("li", `${what}: ${result}`))),
      ...explain("Left for the next time", notLooked.map((one) => `- ${one}`).join("\n"))]);
    const unended = stopped ? `It stopped: ${stopped}`
      : !ended && "It is under way in another window of the factory.";
    const result = unended || `${kept.length === 0 ? "Nothing to correct" : plural(kept.length, "problem")}${
        refuted > 0 ? `, ${refuted} left out because the second session refuted them` : ""}.`;
    return [
      el("h2", `${placeOf(repository ?? key, part)}: ${kinds[kind].name}`),
      el("p", `${new Date(started).toLocaleDateString()}, ${costOf(run)}. ${result}`),
      ...kept.map((one) => finding(run, one)), looked.length > 0 && covered,
    ].filter(Boolean);
  };

  const input = (id, name) => {
    const label = el("label", name);
    label.htmlFor = id;
    const node = el("input", "");
    Object.assign(node, { id, autocomplete: "off", value: written[id] ?? "" });
    return [label, node];
  };
  const [whereLabel, where] = input("care-where", "Repository");
  const [onlyLabel, only] = input("care-only", "Only this part (optional)");
  only.placeholder = "A module, a feature or a folder";
  const start = el("form", [
    whereLabel, where, offerPlaces(where, places, el), onlyLabel, only,
    ...choose("care-kind", "Look for", Object.entries(kinds).map(([id, { name }]) => [id, name])),
    button("Start", () => ask("care-start", { where: where.value, only: only.value,
      kind: root.querySelector("#care-kind").value }), true),
  ]);
  start.addEventListener("submit", (event) => event.preventDefault());
  const alert = problem && el("p", problem);
  if (alert) alert.setAttribute("role", "alert");
  redraw(root, [
    el("p", "A Claude session looks for one kind of problem in a repository, and proves each one. Another session "
      + "then tries to refute them. Nothing changes until you decide."),
    caring ? el("p", `Looking in ${placeOf(caring.where, caring.only)}: ${kinds[caring.kind].name.toLowerCase()}. `
      + "It can take an hour or more, as it waits for the issues under way. You get a notification at the end.") : start,
    alert, ...done.flatMap(search)]);
}
