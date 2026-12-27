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
/** What a comment says, without what draws it. */
const saidIn = (lines) => lines.map((line) => line.slice(1).replace(/^\s*(?:<!--|-->|\/\*+|\*+\/|\*|##?)?/, ""))
  .join(" ").trim().split(/\s+/).join(" ");
const LONGEST_LICENSE = 24;

/**
 * The lines of a patch of one file that nobody has to read, as `{ from, to, what }`, `to` being after the last one: the
 * license, word for word, and in a wiki page the copy of the xclass that each xobject has. All the lines of one are
 * new, or all are gone: a change inside is shown.
 */
export function foldsOf(lines) {
  const folds = [];
  const same = (from, to) => {
    const [kind] = lines[from];
    return /[+-]/.test(kind) && lines.slice(from, to).every(([mark]) => mark === kind);
  };
  let inObject = false;
  for (let from = 0; from < lines.length; from += 1) {
    const line = lines[from].slice(1).trim();
    if (line === "<object>" || line === "</object>") inObject = line === "<object>";
    let to = -1;
    let what;
    if (/^(?:<!--|\/\*+|##)$/.test(line)) {
      const end = lines.slice(from + 1, from + LONGEST_LICENSE)
        .findIndex((other) => /http:\/\/www\.fsf\.org\.$/.test(other));
      if (end >= 0) to = from + end + 2;
      // What closes the comment.
      if (/^(?:-->|\*+\/|##)$/.test(lines[to]?.slice(1).trim())) to += 1;
      what = "The license";
      if (to > 0 && saidIn(lines.slice(from, to)) !== LICENSE) to = -1;
    } else if (inObject && line === "<class>") {
      to = lines.findIndex((other, at) => at > from && other.slice(1).trim() === "</class>") + 1;
      what = "The copy of the xclass";
    }
    if (to <= from || !same(from, to)) continue;
    folds.push({ from, to, what });
    from = to - 1;
  }
  return folds;
}

/** The files of a patch, those with the most code first and tests last. `module` is the folder that has `src`. */
export function filesOf(patch, isTest) {
  const files = patch.split(/^(?=diff --git )/m).filter(Boolean).map((text) => {
    const all = text.replace(/\n$/, "").split("\n");
    const start = all.findIndex((line) => line.startsWith("@@"));
    const path = / b\/(.*)$/.exec(all[0])?.[1] ?? all[0];
    const lines = start < 0 ? [] : all.slice(start);
    const count = (mark) => lines.filter((line) => line.startsWith(mark)).length;
    const folders = path.split("/").slice(0, -1);
    const source = folders.indexOf("src");
    return { path, name: path.split("/").at(-1), module: source > 0 ? folders[source - 1] : folders.join("/"),
      added: count("+"), removed: count("-"), lines, test: isTest(path),
      toRead: count("+") + count("-") - foldsOf(lines).reduce((sum, { from, to }) => sum + to - from, 0) };
  });
  const rank = ({ test, name }) => Number(test) * 2 + Number(name === "pom.xml");
  return files.sort((one, other) => rank(one) - rank(other) || other.toRead - one.toRead);
}
