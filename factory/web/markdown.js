// Reads the Markdown of a reply into `[tag, children, attributes]` nodes, whose texts stay texts: what a session wrote
// never becomes markup of its own.
const INLINE = new RegExp([/`([^`\n]+)`/, /\*\*(\S(?:[^*\n]*[^\s*])?)\*\*/,
  /(?<![\w*])\*([^\s*](?:[^*\n]*[^\s*])?)\*(?![\w*])/, /\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)/,
  /(https:\/\/[^\s<>()`]*[^\s<>()`.,;:!?'"])/].map(({ source }) => source).join("|"));
const FENCE = /^\s*(`{3,}|~{3,})/;
const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const HEADING = /^#{1,6}\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const isTable = (lines, i) => lines[i].includes("|") && lines[i + 1]?.includes("-") && DIVIDER.test(lines[i + 1])
  && cells(lines[i]).length === cells(lines[i + 1]).length;

/** A line of a table, whose cells can hold `\|`, and a `|` in code. */
function cells(line) {
  const found = [""];
  let code = false;
  const text = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "`") code = !code;
    if (text[i] === "\\" && text[i + 1] === "|") found[found.length - 1] += text[i += 1];
    else if (text[i] === "|" && !code) found.push("");
    else found[found.length - 1] += text[i];
  }
  return found.map((cell) => cell.trim());
}

/** The names, addresses and stresses of a text. */
export function inline(text) {
  const found = INLINE.exec(text);
  if (!found) return text ? [text] : [];
  const [all, code, bold, italic, title, to, address] = found;
  const node = code !== undefined && ["code", [code]] || bold !== undefined && ["strong", inline(bold)]
    || italic !== undefined && ["em", inline(italic)]
    || ["a", [title ?? address], { href: to ?? address }];
  return [text.slice(0, found.index), node].filter(Boolean).concat(inline(text.slice(found.index + all.length)));
}

/** The blocks of a text. A line break in a paragraph is kept, as in a conversation. */
export function markdown(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let i = 0;
  const starts = (at) => FENCE.test(lines[at]) || HEADING.test(lines[at]) || RULE.test(lines[at])
    || ITEM.test(lines[at]) || lines[at].startsWith(">") || isTable(lines, at);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) i += 1;
    else if (FENCE.test(line)) {
      const [, fence] = FENCE.exec(line);
      const code = [];
      const indent = line.length - line.trimStart().length;
      for (i += 1; i < lines.length && !lines[i].trim().startsWith(fence); i += 1) {
        code.push(lines[i].slice(Math.min(indent, lines[i].length - lines[i].trimStart().length)));
      }
      i += 1;
      blocks.push(["pre", [code.join("\n")]]);
    } else if (HEADING.test(line)) {
      blocks.push(["h4", inline(HEADING.exec(line)[1])]);
      i += 1;
    } else if (RULE.test(line)) {
      blocks.push(["hr", []]);
      i += 1;
    } else if (line.startsWith(">")) {
      const quoted = [];
      for (; lines[i]?.startsWith(">"); i += 1) quoted.push(lines[i].replace(/^> ?/, ""));
      blocks.push(["blockquote", markdown(quoted.join("\n"))]);
    } else if (isTable(lines, i)) {
      const head = cells(line);
      const rows = [];
      for (i += 2; lines[i]?.trim() && lines[i].includes("|"); i += 1) rows.push(cells(lines[i]));
      blocks.push(["table", [["thead", [["tr", head.map((cell) => ["th", inline(cell), { scope: "col" }])]]],
        ["tbody", rows.map((row) => ["tr", head.map((_, n) => ["td", inline(row[n] ?? "")])])]]]);
    } else if (ITEM.test(line)) i = list(i);
    else {
      const texts = [line.trim()];
      for (i += 1; lines[i]?.trim() && !starts(i); i += 1) texts.push(lines[i].trim());
      blocks.push(["p", texts.flatMap((one, n) => n > 0 ? [["br", []], ...inline(one)] : inline(one))]);
    }
  }
  return blocks;

  /** Reads a list from the line `from`. Resolves to the line after it. */
  function list(from) {
    const [, { length: indent }, mark] = ITEM.exec(lines[from]);
    const ordered = /\d/.test(mark);
    const items = [];
    let at = from;
    while (at < lines.length) {
      const found = ITEM.exec(lines[at]);
      if (!found || found[1].length > indent + 1 || found[1].length < indent || /\d/.test(found[2]) !== ordered
        || RULE.test(lines[at])) break;
      // What is further to the right belongs to the item: a text, another list, some code.
      const inside = [];
      for (at += 1; at < lines.length; at += 1) {
        const deeper = /^\s*/.exec(lines[at])[0].length > indent;
        const next = lines.slice(at).find((one) => one.trim());
        if (lines[at].trim() ? !deeper : next === undefined || /^\s*/.exec(next)[0].length <= indent) break;
        inside.push(lines[at]);
      }
      const shift = Math.min(...inside.filter((one) => one.trim()).map((one) => /^\s*/.exec(one)[0].length));
      const rest = markdown(inside.map((one) => one.slice(shift)).join("\n"));
      // A line that goes on with the text of the item.
      const more = rest[0]?.[0] === "p" && inside[0].trim() ? [" ", ...rest.shift()[1]] : [];
      items.push(["li", [...inline(found[3]), ...more, ...rest]]);
      // Items can be apart from each other.
      let next = at;
      while (next < lines.length && !lines[next].trim()) next += 1;
      if (next < lines.length && ITEM.test(lines[next])) at = next;
    }
    const start = Number.parseInt(mark, 10);
    blocks.push([ordered ? "ol" : "ul", items, ordered && start !== 1 ? { start } : undefined]);
    return at;
  }
}
