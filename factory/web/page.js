// Shows what page.mjs sends: a run, or the board. What comes from a run is put in the page as text, never as markup.
import {
  byEffort, drawBoard, drawHistory, drawIdeas, drawPast, drawReviews, effort, mentions, mine, toIssue,
} from "./board.js";
import { drawCare } from "./care.js";
import { cardsOf } from "./before.js";
import { compare } from "./compare.js";
import { changedWords, filesOf, foldsOf, linesOf, outlineOf, placesIn, visible } from "./diff.js";
import { markdown } from "./markdown.js";
import { isTest } from "./paths.mjs";
import { aboutSpec, drawSpec, written } from "./spec.js";
import { whatIs } from "./start.js";
import { stepsAs, tabsOf } from "./frame.js";
import { isToDecide, warningAs } from "./tone.js";
import { loadTrackers } from "./trackers.js";
import { drawLearned } from "./learned.js";
import { drawTurn, sorted, turnOf } from "./turn.js";
import { drawWaiting, elsewhere, isBusy } from "./waiting.js";
import { aboutWork, drawWork, workPage } from "./work.js";

await loadTrackers();

{
  const $ = (id) => document.getElementById(id);
  const NAMES = { before: "Before the issue", triage: "Triage", reproduce: "Reproduce", plan: "Plan",
    fix: "Fix and checks",
    review: "Second opinion", uses: "Other uses", show: "In XWiki", sum: "Summary",
    decision: "Your review", publish: "Publish",
    respond: "Pull request",
    after: "After the merge" };
  /** What a step is called. A pull request without an issue is not judged as an issue is, nor fixed. */
  const nameOf = (id) => (state.place && !state.isNew && { triage: "Taken over", fix: "Checks" }[id]) || NAMES[id];
  /** Where what the change must do is written. */
  const source = () => state.isNew ? "request" : state.place ? "pull request" : "issue";
  const capital = (text) => text[0].toUpperCase() + text.slice(1);
  const DECISIONS = { fix: "Correct the fix", unrelated: "Not caused by the fix", decline: "No change to the fix",
    separate: "Real, but for another issue", none: "Nothing to do", ignore: "Left alone" };
  const CHECKS = { pending: "running", green: "passes", red: "is red" };
  let state;
  let feed = [];
  let progress;
  // The step that the operator chose to look at; none when they follow the run.
  let chosen;
  let drawn;
  let clock = 0;

  const el = (tag, content, className) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (Array.isArray(content)) node.append(...content.filter(Boolean));
    // What is between backticks is a name or a value. Elsewhere, an issue leads to its tracker.
    else if (["p", "li", "td", "th", "summary", "button"].includes(tag) && content) {
      node.append(...content.split(/`([^`\n]+)`/).flatMap((text, i) => i % 2 === 1 ? [el("code", text)]
        // A click on these does something else.
        : ["summary", "button"].includes(tag) ? [text]
          : mentions(text).map((part, j) => j % 2 === 1 ? toIssue(el("a"), part) : part)));
    }
    else if (content !== undefined) node.textContent = content;
    return node;
  };
  const list = (texts) => el("ul", texts.map((text) => el("li", text)));
  const more = (title, text) => text && el("details", [el("summary", title), el("p", text)]);
  const part = (title, ...content) => [el("h3", title), ...content];
  /** A part of a long step that is shown alone, when the operator clicks its name. */
  const tab = (name, ...content) => ({ name, content: content.filter(Boolean) });
  /** A part whose lines can start with "- "; nothing without a text, as in the runs of earlier versions. */
  function explain(title, text) {
    if (!text) return [];
    const blocks = [];
    for (const line of text.split("\n").filter((one) => one.trim())) {
      if (!line.startsWith("- ")) blocks.push(el("p", line));
      else {
        if (blocks.at(-1)?.tagName !== "UL") blocks.push(el("ul", []));
        blocks.at(-1).append(el("li", line.slice(2)));
      }
    }
    return part(title, ...blocks);
  }
  /** A table, or chains of steps. The session gives only its texts. */
  function picture({ kind, columns = [], rows = [] } = { kind: "none" }) {
    if (kind === "none" || rows.length === 0) return undefined;
    // In a row that is wrong or right, only what the fix changes stands out.
    const marked = rows.filter((row) => row.mark !== "plain");
    const changes = (i) => marked.length < 2 || marked.some(({ cells }) => cells[i] !== marked[0].cells[i]);
    if (kind === "steps") {
      return el("div", rows.map(({ label, mark, cells }) => el("div", [el("b", label),
        el("ol", cells.map((text, i) => el("li", text, changes(i) ? "" : "same")), "chain")], mark)), "picture");
    }
    const header = (text, scope) => {
      const node = el("th", text);
      node.scope = scope;
      return node;
    };
    // `stages/writing.md` names the column of what happens now: what is wrong is there, and what is right is not.
    const today = columns.map((text) => /\btoday\b/i.test(text));
    const isMarked = (mark, i) => changes(i) && (!today.includes(true) || today[i] === (mark === "wrong"));
    return el("div", [el("table", [
      el("thead", [el("tr", [el("td", ""), ...columns.map((text) => header(text, "col"))])]),
      el("tbody", rows.map(({ label, mark, cells }) =>
        el("tr", [header(label, "row"), ...cells.map((text, i) => el("td", text, isMarked(mark, i) ? mark : ""))]))),
    ])], "picture");
  }
  const fileOf = (name) =>
    `${name}?run=${encodeURIComponent(state.key)}&of=${encodeURIComponent(state.results.show.of)}`;
  const shot = (name, title, text) => {
    const image = el("img");
    image.src = fileOf(name);
    image.alt = `${title}, ${text}`;
    const full = el("a", [image]);
    full.href = image.src;
    full.target = "_blank";
    return el("figure", [el("figcaption", capital(text)), full]);
  };
  /** The same movement without the fix and with it, which start together. */
  const moving = (title, { before, after }) => {
    const figure = (name, text) => {
      const video = el("video");
      Object.assign(video, { src: fileOf(name), controls: true, muted: true, loop: true, playsInline: true });
      video.setAttribute("aria-label", `${title}, ${text}`);
      return el("figure", [el("figcaption", capital(text)), video]);
    };
    const shots = el("div", [figure(before, `without the ${thing()}`), figure(after, `with the ${thing()}`)], "shots");
    const play = el("button", "▶ Play both");
    play.type = "button";
    play.addEventListener("click", () => {
      for (const video of shots.querySelectorAll("video")) {
        video.currentTime = 0;
        video.play();
      }
    });
    return el("div", [el("div", [play], "modes"), shots]);
  };
  const count = (number, name) => `${number} ${name}${number === 1 ? "" : "s"}`;
  /** Lines of evidence behind their summary: what is all right takes one line, and opens for who wants it. */
  const folded = (summary, ...content) => el("details", [el("summary", summary), ...content]);
  /** The same line without the orange of what is to decide; more() gives none for an empty text. */
  const calm = (node) => node && Object.assign(node, { className: "plain" });

  /** What a session that has not seen the code tried in XWiki with the fix, as `{ wrong, summary, all }`. */
  function tries() {
    const { tried: test } = state.shown ?? {};
    if (!test || test.failed) return undefined;
    const heads = test.checks.some(({ after }) => after !== undefined)
      && el("tr", ["", "", `Without the ${thing()}`, `With the ${thing()}`].map((text) => el("th", text)));
    const bad = test.checks.filter(({ result }) => result !== "right");
    const isOld = bad.length > 0 && test.wrong.length >= bad.length && test.wrong.every(({ cause }) =>
      cause === "before");
    const row = ({ what, before, after, change, result }) => el("tr", [
      result === "right" ? el("td", "✓ Right", "right") : el("td", isOld ? "Older problem" : "✕ Wrong",
        isOld ? "" : "wrong"), el("td", what),
      ...after === undefined ? [] : [el("td", change === "none" ? "The same" : before), el("td", after)]]);
    const good = test.checks.filter(({ result }) => result === "right");
    const caused = test.wrong.some(({ cause }) => cause === "fix");
    const unasked = test.checks.filter(({ change }) => change === "other").length;
    let result = "all right";
    if (caused) result = "something is wrong because of the fix";
    else if (bad.length > 0 && !isOld) result = `${bad.length} wrong`;
    // The operator decides whether those are right.
    else if (unasked > 0) result = `${unasked} changed though the ${source()} does not ask for it`;
    else if (isOld) result = "nothing wrong because of the fix";
    const mark = caused || unasked > 0 || (bad.length > 0 && !isOld) ? "" : "✓ ";
    const because = (wanted, says) => test.wrong.filter(({ cause }) => cause === wanted)
      .map(({ title, what, steps, picture: file, reply }) => {
        const seenThere = [el("p", what), el("p", "To see it:"),
          ...steps.split("\n").filter((line) => line.trim()).map((line) => el("p", line)),
          file && el("div", [shot(file, title, "what was seen")], "shots")];
        const node = el("details", [el("summary", `${says}: ${title}`), ...reply
          ? [el("p", `The author of the ${thing()} was asked, and answers: ${reply}`),
            el("details", [el("summary", "What was seen, and how to see it"), ...seenThere])] : seenThere]);
        node.open = wanted === "fix";
        return node;
      });
    return { summary: `${mark}${count(test.checks.length, "situation")} tried in XWiki: ${result}${
      test.notTried.length > 0 ? `, ${test.notTried.length} not tried` : ""}`,
      fix: because("fix", "Because of the fix"), before: because("before", "Without the fix too"),
      all: [el("p", "By a session that has not seen the code."),
        el("div", [el("table", [heads, ...[...bad, ...good].map(row)].filter(Boolean))], "picture"),
        ...test.notTried.length > 0 ? [el("p", "Not tried:"), list(test.notTried)] : []] };
  }
  function tried() {
    const { tried: test } = state.shown ?? {};
    if (!test) return [];
    if (test.failed) return part("Tried by hand in XWiki", el("p", `It could not be done. ${test.failed}`));
    const { fix, before, all } = tries();
    return part("Tried by hand in XWiki, by a session that has not seen the code", ...fix, ...before, ...all);
  }
  /** The `parts` of a text, `[text, changed]`, as nodes: what is between backticks is a name, which can have both. */
  function inCode(parts) {
    const nodes = [];
    let name;
    for (const [text, changed] of parts) {
      for (const [i, piece] of text.split("`").entries()) {
        if (i > 0) {
          name = name ? undefined : el("code");
          if (name) nodes.push(name);
        }
        const node = changed && piece ? el("mark", piece) : piece;
        if (name) name.append(node);
        else nodes.push(node);
      }
    }
    return nodes;
  }
  /** What changes for users, case by case, what nobody asked for first; the rest is in what was tried. */
  function cases() {
    const changed = (state.shown?.tried?.checks ?? []).filter(({ change }) => ["asked", "other"].includes(change));
    if (changed.length === 0) return [];
    const isOther = ({ change }) => change === "other";
    const shows = [...changed.filter(isOther), ...changed.filter((one) => !isOther(one))].slice(0, 5);
    const head = ["Case", `Without the ${thing()}`, `With the ${thing()}`].map((text) => {
      const cell = el("th", text);
      cell.scope = "col";
      return cell;
    });
    const row = (one) => {
      const title = el("th", [el("p", one.what), isOther(one) && el("small", `Not asked for in the ${source()}`)]);
      title.scope = "row";
      const texts = changedWords(one.before, one.after) ?? [one.before, one.after].map((text) => [[text, false]]);
      return el("tr", [title, ...texts.map((parts, i) => el("td", inCode(parts), i === 0 ? "del" : "add"))],
        isOther(one) ? "other" : "");
    };
    return part("What changes for users", el("div", [el("table", [el("tr", head), ...shows.map(row)])],
      "picture cases"));
  }
  /** The steps that users do to get to the `last` pictures: a click on one shows XWiki right after it. */
  function stepsTo({ title, steps, last }) {
    const shows = [...steps.map(({ before, after }) => () =>
      el("div", [el("div", [shot(before, title, `without the ${thing()}`),
        shot(after, title, `with the ${thing()}`)], "shots")])),
    () => last];
    let now = last;
    const buttons = [...steps.map(({ does }) => does), "The result"].map((does, i) => {
      const button = el("button", `${i + 1}. ${does}`);
      button.type = "button";
      button.setAttribute("aria-pressed", String(i === steps.length));
      button.addEventListener("click", () => {
        const next = shows[i]();
        now.replaceWith(next);
        now = next;
        for (const one of buttons) one.setAttribute("aria-pressed", String(one === button));
      });
      return button;
    });
    return el("div", buttons, "modes steps");
  }
  /** XWiki without the fix, and with it. */
  function pictures() {
    const { views = [], looks: { wrong } = { wrong: [] }, notThere = [], nothing, failed } = state.shown ?? {};
    if (!state.shown) return [];
    return part("What users see",
      failed && el("p", `No screenshot could be taken. ${failed}`), nothing && el("p", `No screenshot. ${nothing}`),
      ...views.flatMap(({ title, look, before, after, steps = [], video: [video] = [] }) => {
        const shots = el("div", [shot(before, title, `without the ${thing()}`),
          shot(after, title, `with the ${thing()}`)], "shots");
        compare(shots, [...shots.querySelectorAll("img")]);
        const last = el("div", [shots], "compared");
        return [el("p", look), video && moving(title, video),
          steps.length > 0 && stepsTo({ title, steps, last }), last].filter(Boolean);
      }),
      ...wrong.length > 0 ? [el("p", "Still looks wrong with the fix:"), list(wrong)] : [],
      ...notThere.length > 0
        ? [el("p", "The author of the fix supposed this, but XWiki does not show it:"), list(notThere)] : [],
      state.url && views.length > 0
        && el("p", state.notUploaded ?? "The pull request keeps the screenshots it was opened with."));
  }
  let sitesPart;
  let sitesDrawn;
  /** What opens an XWiki without the fix and one with it, for the operator to use. */
  function sites() {
    sitesPart = el("div");
    sitesDrawn = undefined;
    drawSites();
    return [sitesPart];
  }
  function drawSites() {
    const key = JSON.stringify([state.key, state.sites, state.shown, state.after]);
    if (!sitesPart || key === sitesDrawn) return;
    sitesDrawn = key;
    sitesPart.replaceChildren(...sitesNow());
  }
  function sitesNow() {
    // Not when there is nothing to see in XWiki, nor once it is merged.
    if (!state.sites || !state.shown || state.after) return [];
    const { state: at, sites: addresses, until, problem } = state.sites;
    const send = (text, body, main) => {
      const node = el("button", text, main ? "main" : "");
      node.type = "button";
      node.addEventListener("click", () => {
        node.disabled = true;
        fetch("sites", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ run: state.key, ...body }) });
      });
      return node;
    };
    const site = (of, text) => {
      const node = el("a", text, "button");
      Object.assign(node, { href: addresses[of], target: "_blank", rel: "noreferrer" });
      return node;
    };
    const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const shows = {
      starting: () => [el("p", "Building XWiki without the fix and with it. It takes some minutes…"),
        el("div", [send("Stop", { stop: true })], "actions")],
      open: () => [el("div", [site("before", `Without the ${thing()}`), site("after", `With the ${thing()}`),
        send("Close them", { stop: true })], "actions"),
      el("p", `You are logged in as \`Admin\`, with the password \`admin\`. They close at ${time(until)}.`)],
      failed: () => [el("p", `They could not be opened: ${problem}`), el("div", [send("Try again")], "actions")],
    }[at] ?? (() => [el("div", [send(`Open XWiki without the ${thing()} and with it`)], "actions")]);
    return part("Try it yourself", ...shows());
  }
  const oldLooks = () => {
    const { old = [] } = state.shown?.looks ?? {};
    return old.length > 0 ? [el("p", "Looks wrong without the fix too, so not corrected:"), list(old)] : [];
  };
  /** Whether pictures() has more to say than that there is none. */
  const seen = () => {
    const { views = [], looks: { wrong } = { wrong: [] }, notThere = [] } = state.shown ?? {};
    return views.length + wrong.length + notThere.length > 0;
  };
  /** What was expected before the fix was written, each with whether it is so. How it is known opens under it. */
  function expected() {
    const MARKS = { right: "✓", wrong: "✕", unknown: "?" };
    return state.expected.length > 0 && el("ul", state.expected.map(({ what, mark, how, why }) => {
      const line = el("summary", [el("b", MARKS[mark], mark), el("span", inCode([[what]])), el("small", how)]);
      return el("li", [why ? el("details", [line, el("p", why)]) : el("div", [line])]);
    }), "expected");
  }
  const watchOut = (texts) => texts?.length > 0 ? part("Watch out", list(texts)) : [];
  const duration = (ms) => {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  };

  /** Where the reviewer says to look in the code, by the number that the list of the page gives. */
  const places = () => (state?.places ?? []).map((place, i) => ({ ...place, number: i + 1 }));
  const placeId = (number) => `place-${number}`;
  function goTo(number) {
    const note = document.getElementById(placeId(number));
    // The code is not there yet.
    if (!note) return;
    note.closest("details").open = true;
    note.scrollIntoView({ block: "center" });
  }
  const placeButton = (text, number) => {
    const node = el("button", text);
    node.type = "button";
    node.addEventListener("click", () => goTo(number));
    return node;
  };

  /** What the fix says of a new test that passes without it too; undefined for any other. */
  const guardOf = (path, name) => {
    const ofJava = `${path.split("/").at(-1).split(".")[0]}#${name}`;
    return state?.results.fix?.answer?.guards?.find(({ test }) => test === ofJava || test.endsWith(`.${ofJava}`)
      || test === name || test.endsWith(` > ${name}`));
  };

  /**
   * A file of a patch, which is drawn once opened, with the places to look `at` that it has. The name of a file says
   * more than its folders.
   */
  function changedFile({ path, name, module, became, added, removed, lines, test }, at) {
    const summary = el("summary", [el("span", visible(name)), el("span", `+${added}`, "plus"),
      el("span", `−${removed}`, "minus"), el("small", visible(module)),
      became && el("small", visible(became))]);
    summary.title = visible(path);
    const node = el("details", [summary], "file");
    const outline = test ? outlineOf(lines, path) : [];
    const drawLines = () => {
      if (!node.open || node.children.length > 1) return;
      if (lines.length === 0) {
        node.append(el("p", "Nothing to show as text."));
        return;
      }
      const shows = linesOf(lines).map(({ kind, parts }) =>
        el("span", parts.map(([text, changed]) => changed ? el("mark", visible(text)) : visible(text)), kind));
      const noted = placesIn(lines, at.filter((place) => place.path === path)).map(({ at: line, number, why }) => {
        const note = el("span", [el("b", String(number)), ...inCode([[why]])], "place");
        note.id = placeId(number);
        return { at: line, line: shows[line], note };
      });
      const folds = (outline.length > 0 ? outline : foldsOf(lines, path))
        .filter(({ from, to }) => !noted.some(({ at }) => at >= from && at < to));
      // The last one first: the places of the others stay right.
      for (const { from, to, what, test: name } of folds.reverse()) {
        const kept = name && guardOf(path, name);
        const unfold = el("button", [visible(what), el("small", `${to - from} lines`),
          kept && el("small", "passes without the fix too")], name ? "fold test" : "fold");
        if (kept) unfold.title = kept.why;
        unfold.type = "button";
        const hidden = shows.splice(from, to - from, unfold);
        unfold.addEventListener("click", () => unfold.replaceWith(...hidden));
      }
      node.append(el("pre", shows));
      for (const { line, note } of noted) line.before(note);
    };
    node.addEventListener("toggle", drawLines);
    // What changes in an existing test is what can hide a mistake.
    const isNew = /^@@ -0,0 /.test(lines[0] ?? "");
    node.open = !test || outline.length > 0 || !isNew || at.some((place) => place.path === path);
    drawLines();
    return node;
  }

  const KEPT = "not sent yet";
  const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? "{}");
  sessionStorage.removeItem(KEPT);
  for (const [id, text] of kept.written ?? []) written.set(id, text);
  /** Loads the page again with what the operator wrote and did not send, which is not all in the fields shown now. */
  const reload = () => {
    sessionStorage.setItem(KEPT, JSON.stringify({ unsent, drafts, written: [...written] }));
    location.reload();
  };
  /** What the operator wrote in answer to a question and did not send, by run. */
  const unsent = kept.unsent ?? {};
  /** The patches read so far: they are still shown once the factory has stopped. */
  const patches = {};

  /** The places to look at, in the order to read them. Each leads to its line. */
  const guide = () => places().length > 0 && el("ol", places().map(({ number, path, why }) => {
    const item = el("li", [placeButton(why, number), el("small", path.split("/").at(-1))]);
    item.dataset.place = number;
    return item;
  }), "guide");
  /**
   * Leaves in the `list` only the places that are in the code, which may have changed since the reviewer read it, and
   * counts them from 1.
   */
  const keepFound = (list, code) => {
    if (!list) return;
    const noteOf = ({ dataset }) => code.querySelector(`#${placeId(dataset.place)}`);
    for (const item of [...list.children]) if (!noteOf(item)) item.remove();
    for (const [i, item] of [...list.children].entries()) {
      noteOf(item).querySelector("b").textContent = i + 1;
      const next = item.nextElementSibling;
      if (next) noteOf(item).append(placeButton("Next", next.dataset.place));
    }
  };

  /** The patch `name`. The places to look at are only in the one that has their `list` above it. */
  function diff(name, list) {
    const box = el("div");
    const at = list ? places() : [];
    const show = (patch) => {
      box.replaceChildren(...filesOf(patch, isTest, at.map(({ path }) => path))
        .map((file) => changedFile(file, at)));
      if (!patch && name === "since.patch") {
        box.textContent = "It could not be compared with the pull request: read the whole change in your review.";
      }
    };
    const file = name.includes("?") ? name : `${name}?run=${encodeURIComponent(state.key)}`;
    // What was read before is there at once: the page keeps its place.
    const before = patches[file];
    if (before) show(before);
    else box.textContent = "Loading…";
    fetch(file).then((response) => response.text()).then((patch) => {
      // Another drawing of the page can have read it meanwhile.
      if (patch !== before) show(patch);
      patches[file] = patch;
    }).catch(() => {
      if (!patches[file]) box.textContent = "It could not be read.";
      // Only then: what was read before may be the code of an earlier fix.
    }).finally(() => keepFound(list, box));
    return box;
  }

  function link(url) {
    const node = el("a", url);
    if (/^https:\/\/(?:github\.com|(?:ci|forum|jira|op)\.xwiki\.org)\//.test(url)) node.href = url;
    node.rel = "noreferrer";
    node.target = "_blank";
    return el("p", [node]);
  }

  /** What the forum has to say: what comes first, as long as nobody decided, or the fix waits for it. */
  const forum = () => state.forum && (state.forum.holds || !state.outcome) ? [el("div", [
    el("b", state.forum.title), el("p", state.forum.text), link(state.forum.url),
  ], state.forum.waits ? "awaited" : "careful")] : [];

  /** Gives `area` what the operator had written in it for this question, or `text`, and keeps what they write. */
  function keepDraft(area, id, text = "") {
    // A question that is asked again after "Back" has the same title.
    const name = `${id === "text" ? state.question.title : state.question.id} ${id}`;
    const own = unsent[state.key] ??= {};
    area.value = own[name] ?? text;
    area.addEventListener("input", () => {
      own[name] = area.value;
    });
  }
  /** What the operator can edit before it goes out. */
  const fields = () => state.question.fields.flatMap(({ id, label: title, rows }) => {
    const label = el("label", title);
    const area = el("textarea");
    area.id = `text-${id}`;
    label.htmlFor = area.id;
    area.rows = rows;
    keepDraft(area, id, state.question.texts[id]);
    return [label, area];
  });
  /** The question of the operator without its issue, which the page already names. */
  const asks = ({ title }) => capital(title.trim().replace(`${state.key}: `, ""));
  /** What a question sends out: the operator must see all of it, whatever the step. */
  const publishing = () => [el("p", state.question.texts.what), ...fields(), ...picturesOf(state.question)];

  /** What came up on the pull request: each with what is proposed, or was decided. */
  const drawItems = (all, sending) => all.flatMap(({ number, title, url, decision, why, evidence, reply,
    needsYou, body, sent }) => [
    el("h3", `${number}. ${title}`), url && link(url),
    el("p", decision ? `${decision === "fix" && state.corrects ? "Corrected, not sent yet" : DECISIONS[decision]}. ${
      why ?? ""}` : "Not judged yet."),
    needsYou && el("p", [el("b", "Yours to decide: "), needsYou]),
    sent && el("p", [el("b", "Sent under your name, without asking you: "), sent]),
    // The answer depends on it.
    sending && reply && decision !== "fix" && el("p", [el("b", "Proposed reply: "), reply]),
    more("The whole comment", body), more("Evidence", evidence),
    (!sending || decision === "fix") && more("Proposed reply", reply)]);
  /**
   * All of them, those that need nothing more from the operator in a fold unless a question is `asked` about them. What
   * was corrected is over once it is sent.
   */
  function items(asked, sending) {
    const all = state.items ?? [];
    const isOver = ({ decision, needsYou }) => !asked && decision && !needsYou?.trim()
      && (decision !== "fix" || !state.corrects);
    const over = all.filter(isOver);
    const answered = over.filter(({ sent }) => sent).length;
    return [...drawItems(all.filter((item) => !isOver(item)), sending),
      over.length > 0 && folded(`Nothing for you to do on ${count(over.length, "point")}${
        answered > 0 ? `, ${answered} answered under your name` : ""}`, ...drawItems(over))];
  }

  /** The checks of the pull request: those that pass are only counted. */
  function checksOf({ checks }) {
    const passed = checks.filter(({ state: at }) => at === "green");
    const others = checks.filter(({ state: at }) => at !== "green");
    const names = (some) => list(some.map((check) => `${check.name} ${CHECKS[check.state]}`));
    return [others.length > 0 && names(others), passed.length > 0 && folded(`✓ ${
      passed.length === 1 ? "1 check passes" : `${passed.length} checks pass`}`, names(passed))];
  }

  /** What was corrected in answer to the pull request, and is not sent. */
  const corrected = () => [state.corrects.titles.length > 0 && list(state.corrects.titles),
    el("p", [el("b", "What was done: "), state.corrects.done.join(" ")]),
    el("p", [el("b", "Everything that changed since, what you asked for included:")]),
  diff("since.patch")];

  /** What the reviewer found, a line each. */
  function findings() {
    const old = ({ severity }) => severity === "existing";
    const open = state.findings.filter((finding) => finding.state === "open" && !old(finding));
    const before = state.findings.filter((finding) => finding.state === "open" && old(finding));
    const closed = state.findings.filter((finding) => finding.state !== "open");
    const place = ({ path, line }) => path ? `\n\n${path}:${line}` : "";
    return {
      open: open.map((finding) => {
        const node = more(`Not done, ${finding.severity}: ${finding.title}`,
          `${finding.why ? `${finding.why}\n\n` : ""}${finding.detail}${place(finding)}`);
        return isToDecide(finding) ? node : calm(node);
      }),
      before: before.map((finding) => more(finding.title, `${finding.detail}${place(finding)}`)),
      closed: closed.map((finding) => more(`${finding.state === "solved" ? "Solved" : "Accepted as it is"}: ${
        finding.title}`, finding.why || finding.detail)) };
  }
  /** The findings as the step of the reviewer shows them. */
  function reviewed() {
    const { open, before, closed } = findings();
    return [el("p", open.length > 0 ? "The reviewer suggests what follows. None of it is done."
      : "The reviewer has nothing left to ask."), ...open,
    ...before.length > 0 ? part("Already wrong before this fix, for another issue", ...before) : [],
    ...closed.length > 0 ? part("What the reviewer asked, and got an answer", ...closed) : []];
  }

  /** What is wrong in the fields of the issue, and what was done about it. */
  function inJira({ changes = [], notes: wrong = [] } = {}) {
    const said = ({ text }) => {
      if (!state.corrected) return text;
      return `${state.corrected.includes(text) ? "✓ Corrected" : "Left as it is"}. ${text}`;
    };
    return changes.length + wrong.length > 0
      ? part("To correct in the issue", list([...changes.map(said), ...wrong])) : [];
  }

  /** What was checked in the fix, and why something was not. */
  function covered() {
    const row = ({ name, how, why, open }) => {
      const title = el("th", name);
      title.scope = "row";
      return el("tr", [title, el("td", how, how === "Not checked" ? "wrong" : ""),
        el("td", `${why}${open > 0 ? ` (${open} finding${open > 1 ? "s" : ""} still open)` : ""}`)]);
    };
    const about = state.covered.filter(({ how }) => how !== "Not concerned");
    const others = state.covered.filter(({ how }) => how === "Not concerned").map(({ name }) => name);
    const skipped = about.filter(({ how }) => how === "Not checked").map(({ name }) => name);
    const missing = skipped.length > 0 ? `, but not: ${skipped.join(", ")}` : "";
    return about.length > 0 && folded(
      `${missing ? "" : "✓ "}${count(about.length - skipped.length, "point")} reviewed${missing}`,
      el("div", [el("table", about.map(row))], "picture"),
      others.length > 0 && el("p", `The change cannot affect: ${others.join(", ")}.`));
  }

  /** The ways to use what changed that testers forget, and what was seen in each. */
  function angles() {
    if (state.angles.length === 0) return false;
    const by = (wanted) => state.angles.filter(({ how }) => how === wanted);
    const [done, left, free] = ["ran", "notChecked", "notConcerned"].map(by);
    const names = (all) => all.map(({ name }) => name).join(", ");
    const rows = (all, how) => all.map(({ name, why }) => {
      const title = el("th", name);
      title.scope = "row";
      return el("tr", [title, el("td", how, how === "Not tried" ? "wrong" : ""), el("td", why)]);
    });
    const table = el("div", [el("table", [...rows(left, "Not tried"), ...rows(done, "Tried"),
      ...rows(free, "No difference")])], "picture");
    const tried = done.length > 0 && `with ${names(done)}`;
    if (left.length > 0) return folded(`Not tried with ${names(left)}${tried ? `, but ${tried}` : ""}`, table);
    return tried ? folded(`✓ Tried ${tried}`, table)
      : calm(folded(`Not tried with ${names(free)}: it makes no difference`, table));
  }

  /** The mistakes that the reviewer made on purpose in the new code, to see whether a test sees them. */
  function mistakes() {
    const all = state.mistakes;
    if (all.length === 0) return false;
    const missed = all.filter(({ seen: caught }) => !caught);
    const made = `${count(all.length, "mistake")} made on purpose in the new code`;
    const line = ({ mistake, seen: caught }) => `${caught ? "✓ Seen" : "Not seen"}: ${mistake}`;
    return folded(missed.length === 0 ? `✓ ${made}, ${all.length > 1 ? "all " : ""}seen by the tests`
      : `${made}, ${missed.length} not seen by any test`,
    list([...missed, ...all.filter(({ seen: caught }) => caught)].map(line)));
  }

  /** What else uses what the change touches, and how each was checked. */
  function otherUses() {
    const { uses } = state;
    if (uses.length === 0) return false;
    const [wrong, unknown] = ["wrong", "unknown"].map((tone) => uses.filter((one) => one.tone === tone));
    const right = uses.filter(({ tone, test }) => tone === "right" && test);
    const tested = right.filter(({ passed }) => passed).length;
    const red = right.length - tested;
    const left = unknown.length > 0 ? `${unknown.length} not checked` : "";
    const summary = wrong.length > 0 ? [`It breaks: ${wrong.map(({ who }) => who).join(", ")}`, left]
      : [`${left ? "" : "✓ "}Nothing else broken: ${count(uses.length, "other use")} looked at`,
        tested > 0 ? `${tested} by ${tested > 1 ? "their" : "its"} functional test${tested > 1 ? "s" : ""}` : "",
      red > 0 ? `${red} with a functional test that fails without the fix too` : "", left];
    const row = ({ who, how, why, test, tone }) => {
      const title = el("th", who);
      title.scope = "row";
      return el("tr", [title, el("td", test ? `${how}: \`${test}\`` : how, tone === "right" ? "" : "wrong"),
        el("td", why)]);
    };
    return folded(summary.filter(Boolean).join(", "), el("div", [el("table", uses.map(row))], "picture"));
  }

  /** The evidence for the decision, a line each. */
  function evidence({ checks }, asSeen) {
    const { notRun } = state;
    const { tried: test, nothing, failed, looks: { old } = { old: [] } } = state.shown ?? {};
    const { summary, fix = [], before: earlier = [], all } = tries() ?? {};
    const { open, before, closed } = findings();
    const older = old.length + before.length + earlier.length;
    const proven = proofs();
    const red = onlyTests() ? "red with a mistake in the code, green without" : "red without the fix, green with it";
    const chips = [asSeen && folded(`✓ ${count(state.expected.length, "expected result")} seen in XWiki`, expected()),
    folded(`${notRun.length > 0 ? "" : "✓ "}${
      proven.length > 0 ? `${count(proven.length, "test")} ${red}` : "Built and tested"}${
      notRun.length > 0 ? `, ${count(notRun.length, "functional test")} could not run` : ""}`,
    list([...proven, ...checks])),
    failed && folded("No screenshot could be taken", el("p", failed)),
    nothing && !seen() && !all && calm(folded("No screenshot", el("p", nothing))),
    all && folded(summary, nothing && !seen() && el("p", `No screenshot. ${nothing}`), ...all),
    ...fix, test?.failed && folded("Not tried in XWiki", el("p", test.failed)),
    angles(), mistakes(), otherUses(), covered(), ...open,
    closed.length > 0 && folded(`✓ ${count(closed.length, "remark")} of the reviewer answered`, ...closed),
    ].filter(Boolean);
    // What is all right first, then what is to decide, then what is only good to know.
    const good = chips.filter((node) => node.firstChild.textContent.startsWith("✓"));
    for (const node of good) node.className = "good";
    const known = older > 0 && calm(folded(`${count(older, "older problem")}, for another issue`,
      el("p", `They are there without the ${thing()} too. Discuss it to create an issue.`),
      ...old.length > 0 ? [list(old)] : [], ...before, ...earlier,
      el("div", [], "actions older")));
    const plain = chips.filter(({ className }) => className === "plain");
    return [el("div", [...good, ...chips.filter(({ className }) => !className), ...plain, known], "chips")];
  }

  /** What the operator wrote and did not send, by run. */
  const drafts = kept.drafts ?? {};
  /** Before the fix, a discussion only corrects what its step says: it prepares nothing else. */
  const isEarly = (step) => ["triage", "plan", "stop"].includes(step);
  const talkOf = (step) => (isEarly(step) ? state[`${step}Talk`] : state.talk) ?? {};
  const answering = (step) => {
    const last = talkOf(step).said?.at(-1);
    return Boolean(last) && !state.question && last.by !== "claude";
  };
  const TALKS = {
    triage: ["Discussion", "Ask anything, or say what is wrong here"],
    plan: ["Discussion", "Ask anything, or say what the plan should do instead"],
    decision: ["Discussion", "Ask anything, or say all that you want, such as: post it, take that "
      + "issue too, then change the code"],
    respond: ["", "What should be corrected? You review it before it goes out"],
    after: ["Discussion", "Ask anything, or say what should change"],
    stop: ["Discussion", "Ask why it stopped, or say what it should do instead"],
  };
  /** The discussion that the operator can write in now: that of the step, or of why the run stopped there. */
  const talkNow = () => state.offer?.view ?? current();

  /** Whether the run stopped at this step, and can be discussed there, or was. */
  const stoppedAt = (step) => step === current() && (state.offer?.view === "stop"
    || (answering("stop") && !state.offer)) || state.stopTalk?.of === step && !talkOf(step).said?.length;

  /** The Markdown of a session, made of nodes whose texts are only texts. */
  const render = ([tag, children, attributes = {}]) => {
    const node = document.createElement(tag);
    for (const child of children) {
      if (Array.isArray(child)) node.append(render(child));
      else if (["code", "pre", "a"].includes(tag)) node.append(child);
      else node.append(...mentions(child).map((part, i) => i % 2 === 1 ? toIssue(el("a"), part) : part));
    }
    Object.assign(node, attributes);
    if (tag === "a") Object.assign(node, { target: "_blank", rel: "noreferrer" });
    return tag === "table" ? el("div", [node], "picture") : node;
  };
  /** Shows files that a session made: pictures and pages as they look, and the others to download. */
  function figures(files, addressOf) {
    return files.map((name) => {
      const address = addressOf(name);
      const open = el("a", name);
      open.href = address;
      open.target = "_blank";
      open.rel = "noreferrer";
      const caption = el("figcaption", [open]);
      if (/\.(?:png|jpe?g|gif|webp|svg)$/i.test(name)) {
        const image = el("img");
        image.src = address;
        image.alt = name;
        const full = open.cloneNode();
        full.replaceChildren(image);
        return el("figure", [caption, full]);
      }
      if (!/\.html?$/i.test(name)) return el("figure", [caption]);
      const frame = el("iframe");
      frame.setAttribute("sandbox", "");
      frame.title = name;
      frame.src = address;
      return el("figure", [caption, frame]);
    });
  }
  /** The files that came with the reply `at` of the discussion of a step. */
  function made(step, at, { files = [], left = [] }) {
    // It is one discussion, before and after the merge.
    const of = step === "after" ? "decision" : step;
    // The first places are those of the plan itself.
    const place = step === "plan" ? at + 2 : at;
    const shows = figures(files, (name) => `made?${new URLSearchParams({ run: state.key, of, at: place, name })}`);
    return [...shows, left.length > 0 && el("p", `Not shown: ${left.join("; ")}.`)];
  }

  /** What the plan draws, each file as the discussion last changed it. */
  function drawing({ files = [], left } = {}) {
    const { said = [], since = 0 } = talkOf("plan");
    return [...files.flatMap((name) => {
      const at = said.findLastIndex((one, i) => i >= since && one.files?.includes(name));
      return made("plan", at, { files: [name] });
    }), ...made("plan", -1, { left })].filter(Boolean);
  }

  /** The files of the discussion that go out with a question, each as it was last shown. */
  function picturesOf({ view, files: sent = [] }) {
    if (sent.length === 0) return [];
    const { said = [] } = talkOf(view);
    const seenLater = (name, at) => said.slice(at + 1).some(({ files = [] }) => files.includes(name));
    return said.flatMap(({ files = [] }, at) =>
      made(view, at, { files: files.filter((name) => sent.includes(name) && !seenLater(name, at)) }));
  }

  /** The messages that the operator opened or closed by hand: they stay so when the page is drawn again. */
  const opened = {};
  /** The first words of an answer, which can start with a table or a block of code. */
  const firstLine = (text) => text.split("\n").find((line) => /^[^`|]*\p{L}/u.test(line) || /^`[^`]/.test(line))
    ?.replace(/[`*#]/g, "").trim() || "open it to see what it shows.";
  /** Whether the text has this name of a file, and not only as a part of a longer one. */
  const names = (text, name) => new RegExp(`(?<![\\w.-])${name.replace(/[.-]/g, "\\$&")}(?![\\w-])`).test(text);
  /**
   * What was said since `from`, each message of the operator with its answer under it. Only the last one is open, while
   * something is asked or on its way, or once the run ended. While the factory only waits for others, it is closed.
   */
  function turns(step, said, from) {
    /** Each file is shown under the first part of the answer that names it, and those that none names at its end. */
    const answer = (one, at) => {
      let { files = [] } = one;
      const blocks = markdown(one.text).map(render).flatMap((block) => {
        const named = files.filter((name) => names(block.textContent, name));
        files = files.filter((name) => !named.includes(name));
        return [block, ...made(step, at, { files: named })];
      });
      return el("div", [...blocks, ...made(step, at, { ...one, files })], "said claude");
    };
    const toRead = Boolean(state.question && !state.question.waits) || state.ended || answering(step);
    const starts = said.flatMap(({ by }, at) => by === "claude" || at < from ? [] : [at]);
    const upTo = (start, end) => said.slice(start, end).map((one, i) => answer(one, start + i));
    const all = [...upTo(from, starts[0]), ...starts.map((at, i) => {
      const answers = upTo(at + 1, starts[i + 1]);
      const id = `${state.key} ${step} ${at}`;
      const who = said[at].by === "factory" ? "The factory" : "You";
      const summary = el("summary", [el("strong", who), el("p", said[at].text.trim(), "mine"),
        answers.length > 0 && el("span", `Claude: ${firstLine(said[at + 1].text)}`, "start")]);
      const node = el("details", [summary, ...answers], "turn");
      node.open = opened[id] ?? (toRead && i === starts.length - 1);
      summary.addEventListener("click", () => {
        opened[id] = !node.open;
      });
      return node;
    })];
    // The last ones are what the operator reads.
    if (all.length < 4) return all;
    const id = `${state.key} ${step} earlier`;
    const earlier = folded(`Earlier (${all.length - 2})`, ...all.slice(0, -2));
    earlier.open = opened[id] ?? false;
    earlier.addEventListener("toggle", () => {
      opened[id] = earlier.open;
    });
    return [earlier, ...all.slice(-2)];
  }

  /** What Claude prepared for the operator, whole: what a click sends or changes. */
  function prepared() {
    const { proposed = [], toApply = [], posts = [], also = [] } = state.talk ?? {};
    const changes = [...toApply, ...proposed];
    if (posts.length + also.length + changes.length === 0) return [];
    return [
      ...posts.flatMap(({ title, url, text, pictures, until, tried: again }) => [
        el("p", [el("b", "Post this under your name on "), url ? Object.assign(link(url).firstChild,
          { textContent: title }) : title]),
        el("div", [...markdown(text.replace(/!\[[^\]\n]*\]\((?:<[^>\n]+>|[^)\s]+)\)/g, "")).map(render),
          ...picturesOf({ view: "decision", files: pictures }),
          el("p", [el("small", "A last line says that it was written with Claude.")])], "said message"),
        until && el("p", `The factory then does not merge the fix before ${until}.`),
        again && el("p", "It may be posted already, as the last try had no answer: look there first.")]),
      ...also.map((one) => el("p", [el("b", "Solve this issue with the same fix: "), toIssue(el("a", one.key), one.key),
        ` ${one.title}`])),
      ...changes.length > 0 ? [el("p", [el("b", "Change the fix:")]), list(changes)] : []]
      .filter(Boolean);
  }
  /** Where the button of `choice` is shown again, beside what it is about: the other ones can be far above. */
  function answerHere(choice) {
    const node = el("div", [], "actions here");
    node.dataset.choice = choice;
    return node;
  }

  /**
   * Has the factory start on an issue, or take over its pull request `pull`. Resolves to what prevents it, empty when
   * nothing does.
   */
  async function startOn(key, pull) {
    try {
      const response = await fetch("start", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, pull }) });
      return response.ok ? "" : await response.text();
    } catch {
      return "The factory did not get it. Is it still running?";
    }
  }
  /** The issues started from here: they stay so when the page is drawn again. */
  const begun = new Set();
  /** The button that starts on the issue `key`, from the pull request `pull` if any, with what prevents it. */
  function begin(key, pull) {
    const box = el("span", []);
    const show = (problem = "") => box.replaceChildren(...begun.has(key)
      ? [el("small", "The factory works on it: see the board.")] : [button, el("small", ` ${problem}`)]);
    const button = el("button", pull ? "Have the factory finish it" : "Have the factory fix it");
    button.addEventListener("click", async () => {
      button.disabled = true;
      const problem = await startOn(key, pull);
      if (!problem) begun.add(key);
      button.disabled = false;
      show(problem);
    });
    show();
    return box;
  }

  /** The discussion that the operator has at a step, one of TALKS, and where to go on with it. */
  function discussion(step) {
    const { said = [], toApply = [], proposed = [], issues = [], created = [], sent = [] } = talkOf(step);
    const [title] = TALKS[step];
    const open = Boolean(state.question?.write) && state.question.view === step;
    const since = step === "after" ? said.findIndex(({ merged }) => merged) : 0;
    const from = since < 0 ? said.length : since;
    const { write } = state.question ?? state.offer ?? {};
    const box = write && step === talkNow() && messageBox({ write, view: step });
    const ready = !isEarly(step) && open ? prepared() : [];
    if (from === said.length && !box && ready.length === 0) return [];
    const content = [
      ...turns(step, said, from),
      answering(step) && el("p", said.at(-1).check
        ? "Claude checks it, once another issue gives it its turn. It takes up to 40 minutes…"
        : "Claude is answering. It takes a minute or two, or up to 15 when it tries something in an XWiki…"),
      // Its text is what the operator has to check now.
      ...issues.map(({ project, type, title, description }, i) => {
        const node = el("details", [el("summary", title), el("p", description ?? "")]);
        node.open = open;
        return el("div", [el("small", `New issue${project ? ` in ${project}` : ""}, ${type}, not created yet`), node,
          // They are created one by one.
          i === 0 && answerHere("i")], "draft");
      }),
      ...ready.length > 0 ? [Object.assign(el("div", [el("b", "Ready, and done only when you click above"), ...ready],
        "known"), { id: "ready" })] : [],
      ...!isEarly(step) ? [] : [
        ...toApply.length > 0 ? [el("p", "Agreed, and not in the fix yet:"), list(toApply)] : [],
        ...proposed.length > 0 ? [el("p", "Claude proposes:"), list(proposed)] : [], answerHere("c"), answerHere("o")],
      ...sent.length > 0 ? [el("p", "Posted:"), ...sent.map(({ url }) => link(url))] : [],
      ...created.length > 0 ? [el("p", "Created:"), ...created.map(({ key, title }) => {
        const node = el("a", key);
        toIssue(node, key);
        return el("p", [node, `: ${title} `, state.board && begin(key)]);
      })] : [], box];
    const number = said.slice(from).filter(({ by }) => by !== "claude").length;
    return [tab(`${title}${number > 0 ? ` (${number})` : ""}`, ...content)];
  }

  /** Where the operator says anything else than what is proposed; what they wrote stays there until it is sent. */
  function messageBox({ write, view }) {
    const { unanswered } = talkOf(view);
    const words = el("textarea");
    words.id = "message";
    words.rows = 2;
    words.placeholder = TALKS[view]?.[1] ?? "";
    words.value = drafts[state.key] ?? unanswered?.text ?? "";
    words.addEventListener("input", () => {
      drafts[state.key] = words.value;
    });
    const send = el("button", "Send");
    send.addEventListener("click", async () => {
      if (!words.value.trim()) return;
      const { key } = state;
      const text = words.value;
      // They may be writing the next message already.
      if (await reply({ choice: write, text }, [send]) && drafts[key] === text) delete drafts[key];
    });
    const label = el("label", view === "respond" ? "Ask for a correction" : "Your message to Claude");
    label.htmlFor = words.id;
    return el("div", [unanswered && el("div", [el("b", "Claude could not answer"), el("p", unanswered.why),
      el("p", "Your message is still here: send it again, or change it.")], "careful"), label, words, send], "say");
  }

  /** Whether the issue only asks for tests: the code is right, and only a deliberate mistake makes them fail. */
  const onlyTests = () => state.results.triage?.answer?.work === "test";
  /** What the run makes, in one word. */
  const thing = () => ({ test: "test", feature: "change" })[state.results.triage?.answer?.work] ?? "fix";
  /** The tests that show the bug: they were run on the code without the fix. */
  const proofs = () => (state.results.reproduce?.answer?.tests ?? []).map(({ class: name, method }) =>
    `${onlyTests() ? "Fails with a deliberate mistake in the code, and passes without it"
      : "Fails without the fix, and passes with it"}: \`${name.split(".").at(-1)}#${method}\``);

  /** What the factory does by itself once the operator agrees. */
  const next = ({ commit, body }) => [
    ...part("What the factory then does", list([
      `It ${state.url || (state.source && !state.isNew) ? "sends what changed to the pull request"
        : "opens the pull request"} under your name, with the texts below${state.shown?.views.length > 0
        ? `, and adds the screenshots to it${state.place ? "" : " and to the issue"}` : ""}.`,
      state.asked ? `${state.asked.login} is asked for a review, and gets a notification. It merges it once they `
        + "approved its last commit, ci.xwiki.org has built it and every check passes."
        : state.look?.length === 0 ? "It merges it once ci.xwiki.org has built it and every check passes. A red check, "
          + "a comment or a change by someone else cancels that."
          : "It watches the checks and the comments. You merge it when you want, here or on GitHub.",
      !state.place && "It fills in the fix version, the tests and the documentation fields of the issue, then closes "
        + "it. It asks you when there is a choice."].filter(Boolean)),
    more("Commit message", commit), more("Text of the pull request", body)),
    ...state.corrected ? [] : inJira(state.results.triage?.fields)];

  const VIEWS = {
    before: () => {
      const { idea, about, decided, outOfScope, answers, costUsd } = state.before;
      const texts = (text) => markdown(text).map(render);
      return [el("h2", "What you agreed before the issue existed"),
        el("ul", decided.map(({ what, why }) => el("li", [...texts(what), el("small", why)])), "agreed"),
        outOfScope.length > 0 && el("div", [el("h3", "Left out"), list(outOfScope)]),
        about && el("div", [el("h3", "It comes from"), link(about.url)]),
        folded("What you asked", el("p", idea)),
        ...answers.map((said, i) => folded(`Your answers, round ${i + 1}`, ...texts(said))),
        el("p", `$${costUsd.toFixed(2)} spent before the issue.`)];
    },
    triage: ({ answer, refusal, fields: jira } = {}) => {
      if (!answer) return refusal && [el("h2", "The factory does not take it"), el("p", refusal)];
      const refused = Boolean(state.refusal);
      const closed = answer.closing?.resolution;
      return [
        el("h2", refused ? (closed && "Nothing to fix") || "Not taken"
          : state.place ? `What the ${state.isNew ? "change" : "pull request"} does, ${answer.tier.level} risk`
          : `Worth ${answer.work === "feature" ? "doing" : "fixing"}, ${answer.tier.level} risk`),
        ...forum(),
        refused && el("p", state.refusal),
        !refused && answer.waitFor && el("div", [el("b", "To settle before it starts"), el("p", answer.waitFor)],
          "careful"),
        answer.background && folded("What to know first", ...explain("", answer.background).slice(1)),
        ...explain((state.place && "Why this change")
          || ({ test: "What no test checks", feature: "What is missing" }[answer.work] ?? "The bug"),
          answer.problem),
        picture(answer.picture),
        ...explain((refused && "What to do") || (state.place && !state.isNew ? "What it does, and what it still needs"
          : `The planned ${thing()}`), answer.fix),
        ...watchOut(answer.watchOut),
        ...answer.expected?.length > 0 ? part("What must be true once it is done", list(answer.expected)) : [],
        ...answer.agreement.recommended ? part("A proposal on the forum is recommended first",
          el("p", answer.agreement.why), answer.agreement.link && link(answer.agreement.link)) : [],
        !refused && !state.place && (state.risk.why.length > 0 || answer.work === "feature")
          && el("p", "Before any code is written, you will see a plan and approve it."),
        // The question lists them already.
        ...(refused || state.outcome) && state.question ? []
          : [tab("To correct in the issue", ...inJira(jira).slice(1))],
        tab("Details", more("Why it happens", answer.cause), more("Who is affected", answer.affected),
          more(`Why it ${answer.stillApplies.answer ? "still" : "no longer"} applies`, answer.stillApplies.evidence),
          more("Proposal on the forum", !answer.agreement.recommended && answer.agreement.why),
          more(refused ? "The test that could show it" : "The test that will prove it",
            [answer.proof, answer.failingCheck.how].join("\n\n")),
          more("Why this risk level", answer.tier.why)),
        ...discussion("triage"),
      ];
    },
    reproduce: ({ answer } = {}) => {
      if (!answer) return undefined;
      if (answer.outcome !== "done") {
        return [el("h2", onlyTests() ? "The test could not be written" : "The bug could not be reproduced"),
          el("p", answer.problem), el("p", answer.why)];
      }
      return [el("h2", onlyTests() ? "The new test catches a mistake that no other test catches"
        : "The bug is reproduced"), el("p", answer.scenario), el("p", answer.result),
      ...watchOut(answer.watchOut), ...part("The test", diff("reproduce.patch")),
      ...onlyTests() ? part("The deliberate mistake, which goes nowhere", diff("mistake.patch")) : [],
      ...part("Details", more(onlyTests() ? "Why no other test catches it" : "Why it proves the bug", answer.why))];
    },
    plan: ({ answer, drawn } = {}) => {
      if (!answer) return undefined;
      const risks = state.risk.why.length === 0 ? [] : part("Why it is high risk",
        state.risk.what.length > 0 && list(state.risk.what.map(capital)),
        more("What the stages say of it", state.risk.why.join("\n\n")));
      if (answer.outcome !== "done") {
        return [el("h2", "No plan was found"), el("p", answer.problem), ...risks, ...discussion("plan")];
      }
      return [
        ...drawing(drawn), ...explain("Background", answer.background),
        ...explain("What would change", answer.change), picture(answer.picture), ...watchOut(answer.watchOut),
        tab("Risks", ...explain("What could go wrong", answer.risk),
          ...explain("What protects from it", answer.safety), ...risks),
        tab("Details", more("What would change, file by file", answer.steps.join("\n\n")),
          more("Tests", answer.tests), more("Compatibility and existing data", answer.compatibility),
          more("Other ways, not chosen", answer.alternatives)),
        ...discussion("plan"),
      ];
    },
    fix: ({ answer, checked } = {}) => answer && [
      el("h2", `The ${thing()} passes every check`), list(checked.checks),
      ...part("What it changes", el("p", answer.change), el("p", answer.effect)), ...watchOut(answer.watchOut),
      ...answer.replies?.length > 0
        ? part("What was asked", ...answer.replies.map(({ comment, reply: said }) => more(comment, said))) : [],
      ...part("Details", more("Approach", answer.approach), more("Remark on the design", answer.design),
        more("Other defects, not fixed", answer.otherDefects)),
    ],
    review: (result) => (result || state.findings.length > 0) && [
      el("h2", "What another session thinks of the fix"), ...reviewed(),
      state.proof && el("p",
        `${state.proof.matches ? `The test shows ${
          onlyTests() ? "what the issue asks for" : "the reported bug"}.` : "It doubts the test."} ${state.proof.why}`),
    ],
    uses: () => [otherUses()],
    show: (result) => result && [el("h2", `The ${thing()} in XWiki`), ...pictures(), ...sites(), ...oldLooks(),
      ...tried(),
      ...part("Read in the page", ...(state.shown.views).map(({ title, foundBefore, foundAfter }) =>
        more(title, `Without the fix: ${foundBefore}\n\nWith the fix: ${foundAfter}`)))],
    sum: ({ answer, failed } = {}) => (answer || failed) && [el("h2", "What you read first, checked"),
      failed && el("p", `${answer
        ? "It could not be written again: this is what it said before of the same fix."
        : `It could not be checked, so it is what the author of the ${thing()} wrote.`} ${failed}`),
      answer && el("p", answer.effect), ...answer?.corrected.length > 0 ? part("Corrected",
        ...answer.corrected.map(({ said, why }) => more(said, why))) : []],
    decision: () => {
      const { checked } = state.results.fix ?? {};
      const answer = state.told;
      const { texts } = state.question ?? {};
      const once = state.look?.length === 0;
      const { title, tone } = warningAs(state.look);
      const withPictures = seen();
      const toRead = guide();
      // The factory has asked Claude to check what nobody did: the operator decides after that.
      const checking = answering("decision") && talkOf("decision").said.at(-1).check;
      // The pictures say it, so one line is enough for the rest.
      const asSeen = state.shown?.views?.length > 0 && state.expected.length > 0
        && state.expected.every(({ mark, how }) => mark === "right" && how === "Seen in XWiki");
      return answer && [
        ...forum(), checking && el("h2", "Not for you yet: Claude checks what nobody checked"),
        el("p", answer.effect, "lead"), state.corrects && el("div", [el("b",
          "Corrected since what is on the pull request, which gets it once you agree"), ...corrected()], "known"),
        !asSeen && expected(),
        ...state.look?.length > 0 ? [el("div", [el("b", "Why it needs your full review"), list(state.look)], "careful")]
          : [],
        state.spared?.length > 0 && folded("No full review for this, as you chose in Past issues", list(state.spared)),
        ...withPictures ? pictures().slice(1) : [picture(answer.picture)], ...cases(),
        answer.watchOut.length > 0 && el("div", [el("b", title), list(answer.watchOut)], tone),
        answer.notChecked.length > 0 && el("div", [
          el("b", checking ? "Claude checks this now" : "Nobody checked"), list(answer.notChecked),
          state.looked && !checking ? el("p", "Claude looked at it: see its answer in the discussion.")
            : el("div", [], "actions unchecked")], "known"),
        answer.background && folded("Background", ...explain("", answer.background).slice(1)),
        withPictures && answer.picture?.rows?.length > 0 && folded("An example", picture(answer.picture)),
        tab("Checks", ...evidence(checked, asSeen),
          answer.ifWrong && el("p", [el("b", "If it turns out wrong: "), ...inCode([[answer.ifWrong]])]), ...sites()),
        tab("Code", el("p", answer.change), answer.alike && el("p", answer.alike), el("div", [], "actions beside"),
          toRead, diff("fix.patch", toRead)),
        texts && tab(SENT, ...next(texts)),
        ...discussion("decision"),
      ];
    },
    publish: () => {
      return state.url && [el("h2", "Published"), link(state.url),
        state.notUploaded && el("p", state.notUploaded), state.pictures && el("p",
        state.pictures.problem ?? `Its ${state.pictures.attached} screenshots are on the issue too.`)];
    },
    respond: () => {
      const asked = state.question?.view === "respond";
      const { write } = state.question ?? state.offer ?? {};
      const shownNow = current() === "respond";
      return state.url && [
        ...forum(), link(state.url),
        ...state.corrects ? part("Corrected here, and not on the pull request yet",
          ...corrected()) : [],
        ...state.pull && !asked ? [state.corrects && el("p", "The checks of what is on the pull request now:"),
          ...checksOf(state.pull)] : [],
        ...items(asked, asked && state.question.choices.g),
        write && shownNow && talkNow() === "respond" && messageBox({ write, view: "respond" }),
      ];
    },
    after: () => {
      const { after } = state;
      if (!after) return undefined;
      const { branches, updated = [], notes: left = [], lessons = [], followUps = [], done, news = [], quiet = [] }
        = after;
      const asked = followUps.find(({ number }) => number === state.question?.about);
      return [
        ...asked ? deciding(asked) : [],
        tab("Since the merge", el("h2", done ? "Merged, and followed to its end" : "The fix is merged"),
        ...news.length > 0 ? part("Written about the merged fix", ...news.flatMap(({ author, body, url }) =>
          [el("p", [el("b", `${author}: `), body]), link(url)])) : [],
        ...state.forum?.change ? forum() : [],
        ...part("On ci.xwiki.org", ...branches.flatMap(onBranch)),
        ...followUps.length > 0 ? part("What it still needed", ...followUps.flatMap(onFollowUp)) : [],
        ...quiet.length > 0 ? part("Written there since, with nothing to do", list(quiet)) : [],
        ...left.length > 0 ? part("Left for you in the issue", list(left)) : []),
        updated.length > 0 && tab(`Done in the issue (${updated.length})`, list(updated)),
        lessons.length > 0 && tab(`Corrected on the way (${lessons.length})`,
          ...lessons.flatMap(({ source, text }) => [el("h4", source.replace(/^The operator/, "You")), el("p", text)])),
        ...discussion("after"),
      ];
    },
  };

  /** What people wrote on the pull request of one, with the answer, for the operator to decide. */
  const onComments = ({ number, name, answer, remarks, corrected, checks }) => [
    el("h2", `Written on ${name}`),
    ...remarks.flatMap(({ number: at, author, body, url }) => {
      const { reply = "" } = answer.replies.find((one) => one.number === at) ?? {};
      return [el("p", [el("strong", `${author}: `), ...inCode([[body]])]), link(url),
        el("p", reply ? [el("strong", "The reply: "), ...inCode([[reply]])] : "No reply.")];
    }),
    ...corrected ? [...explain("What it changes", answer.change), ...watchOut(answer.watchOut),
      ...part("What was checked", list(checks)), tab("Code", diff(`follow-${number}-since.patch`)),
      tab("Commit message", el("p", answer.commit))] : [el("p", "The code does not change."),
      ...watchOut(answer.watchOut)]];
  /** What is ready to go out after the merge, for the operator to decide. */
  const deciding = ({ number, name, why, answer, checks, ...of }) => of.remarks
    ? onComments({ number, name, answer, checks, ...of }) : [
    el("h2", capital(name)), why && el("p", why),
    ...explain("What it changes", answer.change), ...explain("What users get", answer.effect),
    ...watchOut(answer.watchOut), ...part("What was checked", list(checks)),
    tab("Code", diff(`follow-${number}.patch`)),
    tab(SENT, ...part("Commit message", el("p", answer.commit)),
      ...answer.body ? part("Text of the pull request", el("p", answer.body)) : [])];
  const FOLLOWED = { todo: "the factory prepares it next", ready: "waits for you", sending: "being sent",
    sent: "its pull request is open", merged: "merged", closed: "closed without a merge", dropped: "dropped" };
  // A backport waits for the builds of the branch that has the fix.
  const onFollowUp = ({ name, kind, state: at, url, needs }) => [
    el("p", `${capital(name)}: ${url && ["todo", "ready", "sending"].includes(at)
      ? "someone wrote on its pull request, and Claude answers" : at === "todo" && kind === "backport"
      ? `the factory prepares it once the fix does well on ${state.after.merge.base}` : FOLLOWED[at]}${
      at === "sent" && needs ? `, and is yours to finish: ${needs}` : ""}.`),
    url && link(url)];

  /** A branch that has the fix: how CI does there. */
  const onBranch = ({ text, other, verdict: { url = other?.url, tests = [], summary } = {} }) => {
    const failing = tests.length > 0 && el("details", [el("summary", `Failing tests (${tests.length})`),
      list(tests.map(({ test, message, before }) =>
        `${test}${before ? " (it already failed before the merge)" : ""}: ${message}`))]);
    if (failing) failing.open = true;
    // The verdict comes first, then why.
    const [, says, why = ""] = /^(.+?\.)(?: (.+))?$/s.exec(text) ?? [undefined, text];
    return [el("p", [el("strong", says), ` ${why}`]), url && link(url), failing,
      summary && el("details", [el("summary", "What the build says"), el("pre", summary)])];
  };

  function notes() {
    const texts = state.notes.map(({ kind, text, label }) => {
      if (kind === "title") return el("h3", text);
      // The address of what it names comes last.
      const [, words, url] = /^(.+) (https:\/\/\S+)$/s.exec(text) ?? [undefined, text];
      const node = el("p", `${kind === "item" ? "• " : ""}${label ? `${label}: ` : ""}${words}`);
      if (url) node.append(" ", link(url).firstChild);
      return node;
    });
    return texts.length > 0 && el("div", texts, "notes");
  }

  async function reply(answer, buttons) {
    for (const button of buttons) button.disabled = true;
    const { id: answered, title } = state.question ?? state.offer;
    const own = unsent[state.key] ?? {};
    const values = state.question?.fields
      && Object.fromEntries(state.question.fields.map(({ id }) => [id, $(`text-${id}`).value]));
    try {
      const { ok, status } = await fetch("answer", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ run: state.key, id: answered, values, attention: taken(), ...answer }) });
      // The next question may be there already, with what the operator writes in it.
      if (ok) for (const name of Object.keys(own)) if (name.startsWith(`${answered} `)) delete own[name];
      if (ok && own[`${title} text`] === answer.text) delete own[`${title} text`];
      if (!ok) $("status").textContent = status === 409
        ? "The factory did not take this answer. Was it already answered?"
        : "The factory could not read this answer. It may be too long.";
      if (!ok && status !== 409) for (const button of buttons) button.disabled = false;
      return ok;
    } catch {
      $("status").textContent = "The factory did not get your answer. Is it still running?";
      for (const button of buttons) button.disabled = false;
    }
  }

  /** What is asked now or what goes on, at the step where the run is, whose content is in `view`. */
  function drawNow(view) {
    const { question, offer, ended, corrects, phase } = state;
    const buttons = [];
    // What the operator wrote on the code comes first: approving would leave it out.
    const said = question?.view === "decision" && question.choices?.s ? state.comments : "";
    const asked = { ...question ? question.choices : offer?.choices };
    if (phase.queued && state.board) delete asked.q;
    const all = said ? { ...asked, s: "send back with your comments", d: "get an answer first" } : asked;
    let main = ended && all.g && !offer?.title ? "g" : undefined;
    if (question) main = said ? "s" : question.main ?? Object.keys(all)[0];
    if (!Object.hasOwn(all, main)) main = undefined;
    const what = { q: question ? "It stays on your list." : undefined, ...(question ?? offer)?.what };
    const press = (choice) => {
      const node = el("button", capital(all[choice]), choice === main ? "main" : "");
      node.addEventListener("click", () => {
        if (!question) return send("answer", { run: state.key, id: state.offer?.id, choice });
        const isLost = choice !== "q" && node.closest("#answers, .here") && drafts[state.key]?.trim();
        if (isLost && !confirm("Your message to Claude is not sent. Go on without it?")) return undefined;
        const text = said && choice === "d" ? "Answer my comments on the code." : undefined;
        return reply({ choice, text }, buttons);
      });
      buttons.push(node);
      return node;
    };
    // What helps to look at the code is beside it.
    const elsewhere = [];
    const put = (node, choices) => {
      node.replaceChildren(...choices.filter((choice) => Object.hasOwn(all, choice)).map(press));
      elsewhere.push(...choices.filter((choice) => choice !== main));
    };
    if (question) {
      for (const [name, choices] of Object.entries(question.places ?? {})) {
        const node = view.querySelector(`.actions.${name}`);
        if (node) put(node, choices);
      }
      for (const node of view.querySelectorAll(".actions.here")) put(node, [node.dataset.choice]);
    }
    let title = turnOf(state);
    // The title says it already when nobody answered.
    let why = question?.waits === title ? "Nothing for you to do."
      : question?.waits ?? (offer ? capital(phase.text.replace(/^[^:]*: /, "")) : undefined);
    let words;
    if (question && !question.waits) {
      title = said ? "Send it back with your comments?" : question.proposal ?? asks(question);
      why = question.why ?? (question.proposal && !said ? what[main] : undefined);
      if (!question.choices) words = answerBox(question, buttons);
    } else if (ended && (main || offer?.title)) {
      title = offer?.title ?? (corrects ? "Go on, and send what was corrected?" : "Go on where it stopped?");
      // What it just said of it is below.
      why = state.notes.length > 0 ? ended.text : offer?.why ?? ended.text;
    }
    if (state.halting) why = "What was done is kept.";
    else if (!question && !main && !offer?.title) why = [why, "Nothing for you to do."].filter(Boolean).join(" ");
    const { write } = question ?? offer ?? {};
    // Nothing is asked here: what else waits for them, the quickest first.
    const [next] = question && !question.waits || main || offer?.title ? [] : (state.others ?? []).toSorted(byEffort);
    const toNext = next && el("a", `Next for you: ${[next.key, next.glance && effort(next.glance)].filter(Boolean)
      .join(", ")} →`, "button");
    if (toNext) Object.assign(toNext, { id: "next", href: `#${next.key}`, title: next.title ?? "" });
    const say = write && el("button", talkNow() === "respond" ? "Ask for a correction" : "Discuss");
    say?.addEventListener("click", () => {
      openTab?.(TALKS[talkNow()][0]);
      $("message")?.focus();
    });
    // It is under a discussion that can be long, or in a tab that is closed.
    const isReady = ["decision", "after"].includes(question?.view) && question.write && prepared().length > 0;
    const read = isReady && el("button", "Read what is ready");
    if (read) read.addEventListener("click", () => {
      openTab?.(TALKS[question.view][0]);
      $("ready")?.scrollIntoView();
    });
    drawTurn({ root: $("turn"), answers: $("answers") }, { el, title, why, press, what,
      content: [notes(), said && el("p", said, "said-on-code"), read, words, toNext].filter(Boolean),
      say, choices: sorted(all, { main, write: said ? undefined : write, elsewhere }) });
  }

  /** How to stop a run, or to take it off the board, whatever it does. */
  function drawWays() {
    const { question, ended, offer, phase } = state;
    const leaveBy = (text, effect, drop) => {
      const node = el("button", text);
      node.title = effect;
      node.addEventListener("click", () => {
        if (drop && !confirm(`Take ${state.key} off the board? ${effect}`)) return;
        node.disabled = true;
        send("leave", { run: state.key, drop });
      });
      return node;
    };
    const isAtWork = !question && !ended && (!offer || phase.queued);
    const canLeave = state.board && !state.halting;
    $("ways").replaceChildren(...[
      canLeave && isAtWork && leaveBy("Stop here", "What was done is kept, and you can go on later.", false),
      canLeave && !state.after && (!ended || offer?.choices?.g)
        && leaveBy("Take it off the board",
          `The factory stops working on it${state.place ? "" : ", and gives the issue back"}. What is on GitHub stays.`,
          true)]
      .filter(Boolean));
  }

  /** A question that is answered with words. */
  function answerBox(question, buttons) {
    const words = el("textarea");
    words.rows = 5;
    words.setAttribute("aria-label", question.title.trim());
    keepDraft(words, "text");
    const send = el("button", "Send", "main");
    send.addEventListener("click", () => reply({ text: words.value }, buttons));
    const back = question.cancel && el("button", "Back");
    if (back) back.addEventListener("click", () => reply({ choice: "cancel" }, buttons));
    buttons.push(...[send, back].filter(Boolean));
    return el("div", [words, el("div", [send, back], "actions")]);
  }

  const current = () => (state.steps.find(({ state: at }) => !["done", "todo"].includes(at)) ?? state.steps.at(-1)).id;

  function drawSteps(shown) {
    $("steps").replaceChildren(...stepsAs(state.steps.map((one) => ({ ...one, name: nameOf(one.id) })), { shown, el,
      open: (id) => {
        chosen = id === current() ? undefined : id;
        draw();
      } }));
  }

  /** The part that the operator opened, by step and question; the first one otherwise. */
  const opens = {};
  let openTab;
  /** Shows `content` in `view`: what is above the parts of a step stays, and one of them is shown at a time. */
  function drawContent(view, content, shown) {
    const tabs = content.filter((one) => one?.content?.length > 0);
    const above = content.filter((one) => one && !one.content);
    openTab = undefined;
    if (tabs.length === 0) return view.replaceChildren(...above);
    const first = above.length > 0 ? [{
      name: shown === "triage" ? `The ${source()}` : FIRST[shown] ?? "What it is", content: above }] : [];
    const all = [...first, ...tabs];
    if (all.length === 1) return view.replaceChildren(...all[0].content);
    const step = stoppedAt(shown) ? "stop" : shown;
    const [talk] = TALKS[step] ?? [];
    const { said, unanswered, issues, since } = talkOf(step);
    // What Claude just answered is read first, unless the question is about something else.
    const isNew = talk && shown === current() && (answering(step) || unanswered
      || (step === "stop" && said?.length > 0)
      || (state.question && !state.question.about && !state.question.waits && (issues?.length > 0
        || (isEarly(step) ? said?.length > (since ?? 0) && said.at(-1).by === "claude"
          : state.heard || prepared().length > 0))));
    const id = `${state.key} ${shown} ${state.question?.id}`;
    const { nodes, show } = tabsOf(all, { el, opened: (name) => {
      opens[id] = name;
    } });
    openTab = show;
    view.replaceChildren(...nodes);
    return openTab(opens[id] ?? (isNew ? talk : all[0].name));
  }
  const SENT = "What goes out";
  const FIRST = { plan: "The plan", decision: "What changes", after: "What it changes" };

  function draw() {
    const now = current();
    const shown = chosen ?? now;
    const running = shown === now && state.steps.some(({ state: at }) => at === "running");
    toIssue($("key"), state.key, { place: state.place, url: state.url ?? state.source });
    $("title").textContent = state.title ?? "XWiki software factory";
    $("spent").textContent = `$${state.costUsd.toFixed(2)} spent, ${Math.round(state.activeMs / 60_000)} min of work, ${
      mine(state)}`;
    let mark = "…";
    if (state.question) mark = "● Your turn:";
    else if (state.ended) mark = "■";
    document.title = `${mark} ${state.place ?? state.key}`;
    drawSteps(shown);
    // The top says already what is waited for.
    $("live").hidden = !running || Boolean(state.offer);
    isFed = running;
    drawFeed();
    // Drawn again only when it changed: the operator may be reading it, or writing in it.
    const { question, results, findings: found, comments, outcome, url, ended, pull, items: came, corrected,
      after, talk, triageTalk, planTalk, stopTalk, forum: topic, uses, told, mistakes: made } = state;
    const asked = [question?.id, state.notes, state.offer?.choices, state.offer && state.phase.text, state.phase.queued,
      now, state.others, state.halting];
    const key = JSON.stringify([shown, running, asked, results, found, comments, outcome, url, ended, pull, came,
      state.corrects, corrected, after, talk, triageTalk, planTalk, stopTalk, topic, uses, told, made]);
    // They open while the operator reads or writes: only their own part is drawn again.
    if (key === drawn) return drawSites();
    drawn = key;
    $("status").textContent = "";
    const view = $("view");
    // While the pull request or CI is watched, what is there stays in view.
    const kept = ["respond", "after"].includes(shown) || (Object.hasOwn(TALKS, shown) && answering(shown))
      || (stoppedAt(shown) && answering("stop"))
      || Boolean(state.offer);
    let content = shown === now && question?.fields && publishing();
    content ||= running && !kept ? [] : VIEWS[shown](results[shown]) || [];
    if (stoppedAt(shown)) content = [...content, ...discussion("stop")];
    drawContent(view, content.filter(Boolean), shown);
    drawWays();
    if (shown === now) drawNow(view);
    else for (const id of ["turn", "answers"]) $(id).replaceChildren();
    if (!running && view.children.length === 0) view.append(el("p", "Nothing yet."));
  }

  /** Whether the step that is shown is the one at work. */
  let isFed = false;
  const isModule = (text) => /^Builds /.test(text);
  function drawFeed() {
    // Of the modules that a build goes through, the last one says where it is.
    const lines = feed.filter(({ text }, i) => !isModule(text) || !isModule(feed[i + 1]?.text));
    // The top says what it waits for.
    $("log").hidden = !isFed || lines.length < (state?.offer ? 2 : 1);
    $("feed").replaceChildren(...lines.slice(-12).reverse().map(({ kind, text, detail, at }) => {
      const said = el("span", text);
      // The command itself, under the pointer.
      if (detail) said.title = detail;
      return el("li", [el("time", new Date(at).toLocaleTimeString()), said], kind);
    }));
  }

  function tick() {
    if (!state) return;
    $("phase").textContent = state.phase.text;
    const parts = [`For ${duration(Date.now() - clock - state.phase.since)}`];
    if (progress?.modules) parts.push(`module ${progress.module} of ${progress.modules}`);
    if (progress?.tests) {
      parts.push(`${progress.tests} tests run${progress.failures > 0 ? `, ${progress.failures} failed` : ""}`);
    }
    $("progress").textContent = parts.join(" · ");
    $("bar").hidden = !progress?.modules;
    if (progress?.modules) {
      $("bar").max = progress.modules;
      $("bar").value = progress.module - 1;
    }
  }

  // The time the operator spends on the question of this page: it counts while the page has the focus, until they have
  // not touched anything for a minute.
  let attention = 0;
  let touched = Date.now();
  for (const type of ["pointermove", "pointerdown", "keydown", "wheel", "scroll"]) {
    addEventListener(type, () => {
      touched = Date.now();
    }, { passive: true, capture: true });
  }
  function taken() {
    const ms = attention;
    attention = 0;
    return ms;
  }
  function attend() {
    if (state?.question && document.hasFocus() && Date.now() - touched < 60_000) attention += 1000;
    if (state?.unseen && document.hasFocus()) see(state.key);
    if (attention >= 10_000) {
      send("attention", { run: state.key, ms: taken() });
    }
  }

  const add = (line) => {
    // A new phase starts from nothing.
    progress = line.kind === "phase" ? undefined : line.progress ?? progress;
  };
  const send = (name, body) => fetch(name, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body) }).catch(() => {});
  /** The operator saw how a run ended: the board does not tell them any more. */
  const see = (key) => send("seen", { run: key });

  /** Reads what the page `at` needs, and draws it unless the operator left it meanwhile. */
  async function read(at, url, show, failed) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`The factory answered ${response.status}`);
      const data = await response.json();
      if (location.hash === at) show(data);
    } catch {
      if (location.hash === at) failed?.();
    }
  }
  let reading;
  /** What the reviews of the past issues found, read again while one is under way. */
  function showLearned() {
    clearTimeout(reading);
    read("#past", "learned", (data) => {
      const send = async (name, body) => {
        await fetch(name, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body) });
        showLearned();
      };
      drawLearned($("learned"), data, { el, explain, ask: (what) => send("learn", what),
        correct: (finding) => send("correct", finding) });
      if (data.learning || data.correcting) reading = setTimeout(showLearned, 5000);
    });
  }
  function showPast() {
    showLearned();
    $("reading").textContent = "Reading the runs, and what became of the merged fixes…";
    read("#past", "report", (data) => {
      $("reading").textContent = "";
      drawPast({ totals: $("totals"), table: $("table"), filter: $("filter"), search: $("search") }, data, el);
      drawReviews($("reviews"), data.reviews, { el, leave: (id, out) => send("usual", { id, out }).then(showPast) });
      drawIdeas($("ideas"), data.ideas ?? [], { el, back: async (started) => {
        const done = await send("spec-reopen", { started });
        if (done?.ok) location.hash = `spec/${encodeURIComponent(started)}`;
      } });
    }, () => {
      $("reading").textContent = "The past issues could not be read. Reload the page to try again.";
    });
  }

  /** What the top of the page says of the idea in view, as `{ title, spent }`. */
  let idea;
  /** Makes the top of the page lead to what the conversation is about, in another tab, and to nothing without one. */
  function placeIdea() {
    const { label, url } = idea ?? {};
    Object.assign($("key"), { textContent: label ?? "", target: "_blank", rel: "noreferrer" });
    if (url) $("key").href = url;
    else $("key").removeAttribute("href");
  }
  const lastShown = new Map();
  /** Whether `root` shows `data` already: drawing it again would only move what the operator reads. */
  const isShown = (root, data) => {
    const what = JSON.stringify(data);
    const same = root.hasChildNodes() && lastShown.get(root) === what;
    lastShown.set(root, what);
    return same;
  };
  /** An idea and its spec, read again while Claude works on it. */
  function showSpecs() {
    clearTimeout(reading);
    const at = location.hash;
    const only = decodeURIComponent(at.slice("#spec/".length));
    read(at, "specs", (data) => {
      const ask = async (name, body) => {
        const said = await (await send(name, body))?.text();
        lastShown.delete($("spec"));
        if (name === "spec-close") location.hash = "";
        // The issue that the factory now works on.
        else if (name === "spec-create" && said) location.hash = said;
        else showSpecs();
      };
      const spec = data.specs.find(({ started }) => started === only);
      if (spec?.thinking) reading = setTimeout(showSpecs, 5000);
      if (isShown($("spec"), { ...data, spec })) return;
      idea = spec && aboutSpec(spec);
      $("title").textContent = idea?.title ?? "Before an issue";
      $("spent").textContent = idea?.spent ?? "";
      drawSpec($("spec"), { ...data, spec }, { el, figures, ask, render: (text) => markdown(text).map(render) });
    });
  }

  /** What the searches for problems found, read again while one is under way. */
  function showCare() {
    clearTimeout(reading);
    read("#care", "care", (data) => {
      const ask = async (name, body) => {
        await send(name, body);
        showCare();
      };
      drawCare($("care"), data, { el, explain, ask });
      if (data.caring) reading = setTimeout(showCare, 10_000);
    });
  }

  let shownWaiting;
  /** What waits for the operator everywhere, read again while the factory looks for what changed or Claude works. */
  function showWaiting() {
    clearTimeout(reading);
    return read("#waiting", "waiting", (data) => {
      const ask = async (name, body) => {
        const done = await send(name, body);
        shownWaiting = undefined;
        await showWaiting();
        if (!done?.ok) $("lost").textContent = "The factory could not do it. Try again.";
      };
      const again = () => {
        if (data.updating || isBusy(data)) reading = setTimeout(showWaiting, 5000);
      };
      const what = JSON.stringify(data);
      if (what === shownWaiting) return again();
      shownWaiting = what;
      drawWaiting($("waiting"), data, { el, begin, update: () => ask("update", {}),
        put: async (id, back) => {
          const buttons = () => [...$("waiting").querySelectorAll(".card button")];
          const at = buttons().indexOf(document.activeElement);
          await ask("aside", { id, back });
          // With the keyboard, the operator goes on from there.
          buttons()[at]?.focus({ preventScroll: true });
        } });
      return again();
    });
  }

  /** Says in the title of the tab how many of `cards` wait for the operator. */
  function tellCount(cards) {
    const count = cards.filter(({ needed }) => needed).length;
    document.title = count > 0 ? `● ${count} waiting for you` : "XWiki software factory";
  }
  let onBoard = [];
  let painted;
  /** The board, with how much waits elsewhere: it is read again each time that something changed. */
  function showBoard(runs = onBoard) {
    onBoard = runs;
    clearTimeout(reading);
    const root = $("runs");
    const paint = (data = {}) => {
      const others = cardsOf(data);
      tellCount([...onBoard, ...others]);
      const what = JSON.stringify([onBoard, data]);
      if (what === painted) return;
      painted = what;
      const left = elsewhere(data, el);
      drawBoard(root, onBoard, el, { see, others,
        dismiss: (work) => send("work-end", { id: work }).then(() => showBoard()), elsewhere: left,
        answer: (run, id, choice) => fetch("answer", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ run, id, choice }) }) });
      // With nothing to finish, it is the time to start something.
      if (!left && others.length === 0 && !onBoard.some(({ status }) => status !== "done")) $("more").open = true;
    };
    return read("", "waiting", (data) => {
      paint(data);
      const isThinking = data.specs?.some(({ thinking }) => thinking)
        || data.searches?.some(({ left }) => left === undefined);
      if (data.updating || isBusy(data) || isThinking) {
        reading = setTimeout(() => location.hash === "" && showBoard(), 10_000);
      }
    }, () => paint());
  }

  /** Whether the work that is shown is private: the board does not have it. */
  let isSecretWork = false;
  /** What the operator works on with Claude, read again while it is at it. */
  function showWork() {
    clearTimeout(reading);
    const at = location.hash;
    const id = decodeURIComponent(at.slice("#work/".length));
    return read(at, `work?of=${encodeURIComponent(id)}`, (data) => {
      const ask = async (name, body) => {
        const done = await send(name, body);
        lastShown.delete($("work"));
        if (name === "spec-start" && done?.ok) {
          // Without a name, that page says why it did not start.
          const idea = await done.text();
          location.hash = idea ? `spec/${encodeURIComponent(idea)}` : "spec";
          return;
        }
        await showWork();
        if (!done?.ok) $("lost").textContent = "The factory did not get it. Try again.";
      };
      if (data.thinking) reading = setTimeout(showWork, 5000);
      if (isShown($("work"), [id, data])) return;
      isSecretWork = Boolean(data.secret);
      if (isSecretWork) Object.assign($("back"), { href: "#waiting", textContent: "← Waiting for you" });
      const about = data.entry ?? data.work;
      idea = about && aboutWork(about, data.work);
      $("title").textContent = idea?.title ?? "Work with Claude";
      placeIdea();
      $("spent").textContent = idea?.spent ?? "";
      drawWork($("work"), data, { el, ask, begin, diff,
        render: (text) => markdown(text).map(render) });
    }, () => {
      $("lost").textContent = "It could not be read. Reload the page to try again.";
    });
  }

  /** Tells of a newer version of the factory, or what a restart waits for. */
  function drawRestart({ newer = 0, waits } = {}) {
    $("newer").hidden = !newer && !waits;
    $("restart").hidden = Boolean(waits);
    $("no-restart").hidden = !waits;
    const changes = `${newer} ${newer === 1 ? "change" : "changes"}`;
    $("newer-why").textContent = !waits ? `A newer version of the factory is available, with ${changes}.`
      : waits.length === 0 ? "The factory restarts now…"
        : `The factory restarts by itself once this ends: ${waits.join(", ")}. Nothing new starts until then.`;
  }
  const isWriting = () => [...document.querySelectorAll("textarea, input:not([type=number])")]
    .some(({ value, defaultValue }) => value !== defaultValue);

  let boot;
  let events;
  /** Follows what the address names: a run, or everything without a name (the board, or the only run of the page). */
  function connect() {
    events?.close();
    const past = location.hash === "#past";
    const care = location.hash === "#care";
    const waiting = location.hash === "#waiting";
    const spec = location.hash === "#spec" || location.hash.startsWith("#spec/");
    if (spec) $("spec").replaceChildren();
    idea = undefined;
    const work = location.hash.startsWith("#work/");
    if (work) $("work").replaceChildren();
    const key = past || care || waiting || spec || work ? "" : location.hash.slice(1);
    taken();
    state = undefined;
    chosen = undefined;
    drawn = undefined;
    $("status").textContent = "";
    $("earlier").replaceChildren();
    if (key) read(`#${key}`, `past?run=${encodeURIComponent(key)}`,
      (found) => $("earlier").replaceChildren(...drawHistory(found, el)));
    events = new EventSource(key ? `events?run=${encodeURIComponent(key)}` : "events");
    const on = (name, act) => events.addEventListener(name, ({ data }) => {
      $("lost").textContent = "";
      act(JSON.parse(data));
    });
    const goesBack = (href, textContent) => Object.assign($("back"), { href, textContent });
    const show = (id) => {
      for (const one of ["board", "run", "past", "care", "waiting", "spec", "work"]) $(one).hidden = one !== id;
    };
    on("start", (activity) => {
      feed = activity;
      progress = undefined;
      feed.forEach(add);
      drawFeed();
      drawn = undefined;
    });
    on("activity", (line) => {
      feed = [...feed, line].slice(-300);
      add(line);
      drawFeed();
      tick();
    });
    on("state", (now) => {
      show("run");
      // Not where the operator was in the page before.
      if (!state) scrollTo(0, 0);
      state = now;
      clock = Date.now() - state.now;
      $("back").hidden = !state.board;
      goesBack("#", "← The board");
      draw();
      tick();
      // The page of a single run stops with it.
      if (state.ended && !state.board) events.close();
    });
    on("boot", (now) => {
      // The scripts of this page may be older than the factory that came back.
      if (boot && boot !== now && !isWriting()) reload();
      boot = now;
    });
    on("boxLogin", ({ problem }) => {
      $("box-login").hidden = !problem;
      $("box-login-why").textContent = problem ?? "";
    });
    on("board", ({ runs, news, proposes, fixesEasy, loginProblem, restart }) => {
      drawRestart(restart);
      $("login").hidden = !loginProblem;
      $("login-why").textContent = loginProblem ?? "";
      $("propose").hidden = !proposes;
      $("easy").hidden = !fixesEasy;
      show((past && "past") || (care && "care") || (waiting && "waiting") || (spec && "spec") || (work && "work")
        || "board");
      $("back").hidden = !past && !care && !waiting && !spec && !work;
      const isListed = work && isSecretWork;
      goesBack(isListed ? "#waiting" : "#", isListed ? "← Waiting for you" : "← The board");
      placeIdea();
      $("title").textContent = (past && "Past issues") || (care && "Look for problems")
        || (waiting && "Waiting for you") || (spec && (idea?.title ?? "Before an issue"))
        || (work && (idea?.title ?? "Work with Claude")) || "XWiki software factory";
      $("spent").textContent = idea?.spent ?? "";
      // The board counts its other cards too, once it has read them.
      if (past || care || waiting || spec || work) tellCount(runs);
      const ended = runs.filter(({ status }) => status === "done");
      const what = JSON.stringify((past && ended.map(({ key: one, text }) => [one, text]))
        || (waiting && [news, runs.filter(({ needed }) => needed).map(({ key: one, text }) => [one, text])])
        || (care && "care") || ((spec || work) && [news]) || [news, runs]);
      if (what === drawn) return;
      drawn = what;
      if (care) return showCare();
      if (waiting) return showWaiting();
      if (spec) return showSpecs();
      if (work) return showWork();
      if (past) showPast();
      else showBoard(runs);
    });
    // The run was taken off the board, or was never there.
    on("gone", () => {
      events.close();
      // Without a new page in the history: "back" would come here again.
      location.replace("#");
    });
    on("failed", ({ message }) => {
      $("lost").textContent =
        `This page cannot be shown, because of a defect of the factory: ${message}. The run goes on.`;
    });
    events.addEventListener("error", () => {
      $("lost").textContent = "The factory no longer answers. If you stopped it, run the same command to go on.";
    });
  }

  /** Starts on what the operator wrote, and goes to its page. */
  async function startNew() {
    const { kind, key, id, says } = whatIs($("new").value);
    $("understood").textContent = says;
    $("problem").textContent = "";
    if (!kind) return;
    let page = kind === "issue" ? key : workPage(id);
    if (kind === "idea") {
      const started = await fetch("spec-start", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idea: $("new").value }) }).then((response) => response.text(), () => undefined);
      if (started === undefined) {
        $("problem").textContent = "The factory did not get it. Is it still running?";
        return;
      }
      if (!started) {
        // That page says why it did not start. What they wrote stays here.
        location.hash = "spec";
        return;
      }
      page = `spec/${encodeURIComponent(started)}`;
    } else if (kind !== "topic") {
      const problem = await startOn(key, id);
      const talk = problem && id && el("a", "Work on it with Claude");
      if (talk) talk.href = page;
      $("problem").replaceChildren(problem, talk ? " " : "", talk || "");
      if (problem) return;
      // Its issue is only known to the factory.
      if (id) page = "";
    }
    $("new").value = "";
    $("understood").textContent = "";
    location.hash = page;
  }
  let starting = false;
  $("start").addEventListener("submit", async (event) => {
    event.preventDefault();
    // Enter twice would start the same idea twice.
    if (starting) return;
    starting = true;
    await startNew();
    starting = false;
  });
  $("new").addEventListener("input", () => {
    $("understood").textContent = whatIs($("new").value).says;
  });
  $("new").addEventListener("keydown", (event) => {
    // As in a chat. While letters are composed, it only ends them.
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    $("start").requestSubmit();
  });
  $("login-again").addEventListener("click", async ({ target }) => {
    target.disabled = true;
    $("login-said").textContent = "Asking Claude…";
    const wrong = await fetch("login", { method: "POST", body: "{}" }).then((response) => response.text())
      .catch(() => "The factory does not answer.");
    $("login-said").textContent = wrong && `It still does not answer: ${wrong}`;
    target.disabled = false;
  });
  for (const [id, body] of [["restart", {}], ["no-restart", { cancel: true }]]) {
    $(id).addEventListener("click", () => fetch("restart", { method: "POST", body: JSON.stringify(body) }));
  }
  /** Has the factory look for issues, and says what it does with them. */
  async function look(button, name, body) {
    button.disabled = true;
    $("problem").textContent = "Looking for issues…";
    try {
      $("problem").textContent = await (await fetch(name, { method: "POST", body: JSON.stringify(body) })).text();
    } catch {
      $("problem").textContent = "The factory did not get it. Is it still running?";
    }
    button.disabled = false;
  }
  $("propose").addEventListener("click", () => look($("propose"), "propose", {}));
  $("easy").addEventListener("submit", (event) => {
    event.preventDefault();
    look(event.submitter, "easy", { projects: $("easy-projects").value, count: $("easy-count").value });
  });
  // The second click of a double click is not for what took the place of the button meanwhile.
  let clicked;
  addEventListener("click", (event) => {
    const node = event.target.closest("a, button");
    if (event.detail < 2) clicked = node;
    else if (node && node !== clicked) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  addEventListener("hashchange", connect);
  setInterval(tick, 1000);
  setInterval(attend, 1000);
  connect();
}
