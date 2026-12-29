// A patch as what a reviewer reads: the code first, and in each changed line the words that changed.

const WORDS = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;
const wordsOf = (line) => line.match(WORDS) ?? [];

/** The words of `one` and of `other` that are in both, in the same order, as pairs of places. */
function common(one, other) {
  const sizes = Array.from({ length: one.length + 1 }, () => new Uint16Array(other.length + 1));
  for (let i = one.length - 1; i >= 0; i -= 1) {
    for (let j = other.length - 1; j >= 0; j -= 1) {
      sizes[i][j] = one[i] === other[j] ? sizes[i + 1][j + 1] + 1 : Math.max(sizes[i + 1][j], sizes[i][j + 1]);
    }
  }
  const pairs = [];
  for (let i = 0, j = 0; i < one.length && j < other.length;) {
    if (one[i] === other[j]) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (sizes[i + 1][j] >= sizes[i][j + 1]) i += 1;
    else j += 1;
  }
  return pairs;
}

/** A line as its parts, `[text, changed]`, `kept` having the places of the words that did not change. */
function partsOf(words, kept) {
  const parts = [];
  for (const [i, word] of words.entries()) {
    // A space more is nothing to look at.
    const changed = !kept.has(i) && /\S/.test(word);
    if (parts.at(-1)?.[1] === changed) parts.at(-1)[0] += word;
    else parts.push([word, changed]);
  }
  return parts;
}

const isLong = (words) => words.length > 400;

/** What changed between two lines, as the parts of each; undefined when they have too little in common. */
export function changedWords(before, after) {
  const [one, other] = [wordsOf(before), wordsOf(after)];
  if (isLong(one) || isLong(other)) return undefined;
  const letters = (words) => words.join("").replace(/\s/g, "").length;
  const enough = Math.max(letters(one), letters(other)) * 0.6;
  // Those in both, in any order: it takes no time, and is enough for most lines that are not alike.
  const inBoth = new Set(other);
  if (letters(one.filter((word) => inBoth.has(word))) < enough) return undefined;
  const pairs = common(one, other);
  if (letters(pairs.map(([i]) => one[i])) < enough) return undefined;
  return [partsOf(one, new Set(pairs.map(([i]) => i))), partsOf(other, new Set(pairs.map(([, j]) => j)))];
}

/**
 * `text` with the characters that nobody sees written out, such as those that change the direction of what follows:
 * with them, a comment can look like code. The end of a line of Windows is nothing to look at.
 */
export const visible = (text) => text.replace(/(?!\r$)[^\P{C}\t]|[\u2028\u2029]/gu, (one) =>
  `\\u{${one.codePointAt(0).toString(16).toUpperCase()}}`);

/** How far a new line can be from the place of the one it replaces: comparing all with all would take long. */
const NEAR = 12;

/** The lines of a patch of one file, `{ kind, parts }`, `kind` being "add", "del", "hunk" or undefined. */
export function linesOf(lines) {
  const kinds = { "+": "add", "-": "del", "@": "hunk" };
  const found = lines.map((line) => ({ kind: kinds[line[0]], parts: [[line || " ", false]] }));
  for (let at = 0; at < found.length; at += 1) {
    if (found[at].kind !== "del") continue;
    const start = at;
    while (found[at]?.kind === "del") at += 1;
    const first = at;
    let next = first;
    while (found[at]?.kind === "add") at += 1;
    // Each line that is gone goes with the first new one that is like it, in the same order.
    for (let old = start; found[old]?.kind === "del"; old += 1) {
      const place = first + old - start;
      for (let now = Math.max(next, place - NEAR); now < Math.min(at, place + NEAR); now += 1) {
        const parts = changedWords(lines[old].slice(1), lines[now].slice(1));
        if (parts) {
          found[old].parts = [["-", false], ...parts[0]];
          found[now].parts = [["+", false], ...parts[1]];
          next = now + 1;
          break;
        }
      }
    }
    at -= 1;
  }
  return found;
}

const LICENSE = `See the NOTICE file distributed with this work for additional information regarding copyright
  ownership. This is free software; you can redistribute it and/or modify it under the terms of the GNU Lesser General
  Public License as published by the Free Software Foundation; either version 2.1 of the License, or (at your option)
  any later version. This software is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without
  even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU Lesser General Public
  License for more details. You should have received a copy of the GNU Lesser General Public License along with this
  software; if not, write to the Free Software Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA 02110-1301 USA,
  or see the FSF site: http://www.fsf.org.`.split(/\s+/).join(" ");
const LONGEST_LICENSE = 24;
/** How a comment starts, what each of its lines starts with, and how it ends. */
const COMMENTS = [[/^<!--$/, /^ ?\*? ?/, /^-->$/], [/^\/\*\*?$/, /^ \* ?/, /^ \*\/$/],
  [/^##( -*)?$/, /^## ?/, /^##( -*)?$/]];

/** Where the license that starts at `from` ends in `lines`: -1 when it is not that, word for word. */
function licenseEnd(lines, from) {
  const [, start, close] = COMMENTS.find(([open]) => open.test(lines[from])) ?? [];
  if (!start) return -1;
  const last = lines.slice(from, from + LONGEST_LICENSE).findIndex((line) => /http:\/\/www\.fsf\.org\.$/.test(line));
  const body = lines.slice(from + 1, from + last + 1);
  // Those of Velocity have a line of their own around the text.
  const isWhole = last >= 0 && close.test(lines[from + last + 1] ?? "");
  if (!isWhole || body.some((line) => line && !start.test(line))) return -1;
  const said = body.map((line) => line.replace(start, "")).join(" ").trim().split(/\s+/).join(" ");
  return said.replace(/^-+ /, "") === LICENSE ? from + last + 2 : -1;
}

/** Where the copy of an xclass that starts at `from` ends: -1 when one of its lines has more than plain tags. */
function classEnd(lines, from) {
  if (!/^ +<class>$/.test(lines[from])) return -1;
  const end = lines.findIndex((line, at) => at > from && line.includes("</class>"));
  const plain = (line) => /^ +<[\w.-]+(?:\/>|>[^<>]*<\/[\w.-]+>|>)$|^ +<\/[\w.-]+>$/.test(line);
  return end > 0 && lines.slice(from, end + 1).every(plain) && lines[end].trim() === "</class>" ? end + 1 : -1;
}

/** The parts of a Java patch that only change imports. */
function importsOnly(lines) {
  const starts = lines.flatMap((line, at) => line.startsWith("@@") ? [at] : []);
  return starts.map((from, i) => ({ from, to: starts[i + 1] ?? lines.length, what: "Only imports" }))
    .filter(({ from, to }) => {
      const changed = lines.slice(from + 1, to).filter((line) => /^[+-]./.test(line));
      return changed.length > 0 && changed.every((line) => /^[+-]import (static )?[\w.]+(\.\*)?;$/.test(line));
    });
}

/** Where in the `lines` of a patch each of the `places` is: the first line added or removed that is its `code`. */
export const placesIn = (lines, places) => places.map((place) => ({ ...place, at: lines.findIndex((line) =>
  /^[+-]/.test(line) && line.slice(1).trim() === place.code.trim()) })).filter(({ at }) => at >= 0);

/**
 * The lines of a patch that nobody has to read, as `{ from, to, what }`, `to` being after the last one. In a new file:
 * the license, word for word, and in a wiki page the copy of the xclass that each xobject has. In a file that was there
 * before, everything is shown but what only changes the imports of a Java class.
 */
export function foldsOf(lines, path) {
  if (!/^@@ -0,0 /.test(lines[0] ?? "")) return path.endsWith(".java") ? importsOnly(lines) : [];
  const added = lines.map((line) => line.slice(1));
  const folds = [];
  let inObject = false;
  for (let from = 1; from < added.length; from += 1) {
    if (/^ +<\/?object>$/.test(added[from])) inObject = !added[from].includes("/");
    const license = licenseEnd(added, from);
    const copy = inObject && path.endsWith(".xml") ? classEnd(added, from) : -1;
    const to = Math.max(license, copy);
    if (to < 0) continue;
    folds.push({ from, to, what: license > 0 ? "The license" : "The copy of the xclass" });
    from = to - 1;
  }
  return folds;
}

/** The name of a test as a sentence: that of a Java method has its words together. */
const sentence = (name) => {
  if (/\s/.test(name)) return name;
  const words = name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(/[ _]+/)
    .map((word) => /^[A-Z]?[a-z]|^A$/.test(word) ? word.toLowerCase() : word).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
/** How a test starts, by language: the first group is its indentation, the last one its name. */
const JAVA_TEST = /^( +)(?:public |protected )?void (\w+)\(/;
const SCRIPT_TEST = /^( *)(?:it|test)(?:\.\w+)?\((["'`])(.+?)\2,/;

/** The test whose name is on the line `at`, as `{ from, to, name }`, all of it new; undefined when it is not one. */
function testAt(lines, at, path) {
  const isJava = path.endsWith(".java");
  const found = lines[at][0] === "+" && (isJava ? JAVA_TEST : SCRIPT_TEST).exec(lines[at].slice(1));
  if (!found) return undefined;
  const [indent, name] = [found[1], found.at(-1)];
  let from = at;
  // Its annotations and its comment.
  while (isJava && /^\+ +\S/.test(lines[from - 1]) && lines[from - 1] !== `+${indent}}`) from -= 1;
  if (isJava && !lines.slice(from, at).some((line) => /^\+ +@\w*Test\b/.test(line))) return undefined;
  const end = lines.findIndex((line, i) => i >= at && (isJava ? line === `+${indent}}`
    : line.startsWith(`+${indent}})`) || (i === at && /\);$/.test(line))));
  // One with a line that was there before is a test that changed.
  if (end < 0 || lines.slice(from, end).some((line) => line[0] !== "+")) return undefined;
  // The empty line above goes with it.
  return { from: lines[from - 1] === "+" ? from - 1 : from, to: end + 1, name };
}

/**
 * The lines of a file of tests that its outline replaces, as foldsOf() gives them: each new test, `test` being its name
 * and `what` a sentence made of it, and in a new file what is around them. What changes in an existing test stays.
 * Empty when there is no new test that it can tell.
 */
export function outlineOf(lines, path) {
  const tests = lines.map((_, at) => testAt(lines, at, path)).filter(Boolean)
    .map(({ name, ...place }) => ({ ...place, test: name, what: sentence(name) }));
  if (tests.length === 0) return [];
  const inOrder = (folds) => folds.sort((one, other) => one.from - other.from);
  if (!/^@@ -0,0 /.test(lines[0])) return inOrder([...tests, ...foldsOf(lines, path)]);
  const around = [];
  let from = 1;
  for (const { from: start, to } of [...tests, { from: lines.length }]) {
    if (start > from) around.push({ from, to: start, what: "What is around the tests" });
    from = to;
  }
  const hasWords = ({ from: at, to }) => lines.slice(at, to).some((line) => /\w/.test(line));
  return inOrder([...tests, ...around.filter(hasWords)]);
}

/**
 * The files of a patch: the code before the `pom.xml` files, and tests last. Among each, the paths of `first` come in
 * their order, then those with the most to read. `module` is the folder that has `src`.
 */
export function filesOf(patch, isTest, first = []) {
  const files = patch.split(/(?<=^|\n)(?=diff --git )/).filter(Boolean).map((text) => {
    const all = text.replace(/\n$/, "").split("\n");
    const start = all.findIndex((line) => line.startsWith("@@"));
    const head = all.slice(0, start < 0 ? all.length : start);
    const said = (what) => head.find((line) => line.startsWith(what))?.slice(what.length);
    const path = / "?b\/(.*?)"?$/.exec(all[0])?.[1] ?? all[0];
    const from = said("rename from ");
    const became = (from && `renamed from ${from.split("/").at(-1)}`)
      ?? (said("deleted file") && "deleted") ?? (said("new file") && "new");
    const lines = start < 0 ? [] : all.slice(start);
    const count = (mark) => lines.filter((line) => line.startsWith(mark)).length;
    const folders = path.split("/").slice(0, -1);
    const source = folders.indexOf("src");
    return { path, name: path.split("/").at(-1), module: source > 0 ? folders[source - 1] : folders.join("/"),
      became, added: count("+"), removed: count("-"), lines, test: isTest(path),
      toRead: count("+") + count("-") - foldsOf(lines, path).reduce((sum, { from, to }) => sum + to - from, 0) };
  });
  const rank = ({ test, name }) => Number(test) * 2 + Number(name === "pom.xml");
  const place = ({ path }) => first.includes(path) ? first.indexOf(path) : first.length;
  return files.sort((one, other) => rank(one) - rank(other) || place(one) - place(other) || other.toRead - one.toRead);
}
