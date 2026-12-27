// Two screenshots of the same page, before and after a change: where they differ, and that part of them, large.

const CELL = 8;
/** How far from each other two places that differ can be, in cells, to be one. */
const NEAR = 4;
/** What is shown around what differs, in pixels. */
const AROUND = 40;

/**
 * Where two pictures of the same width differ, as `{ x, y, width, height }` in pixels, the data of each being that of a
 * canvas. What only one of them has, at the bottom, is a difference.
 */
export function differences(before, after) {
  const width = Math.ceil(Math.min(before.width, after.width) / CELL);
  const height = Math.ceil(Math.max(before.height, after.height) / CELL);
  const differs = new Uint8Array(width * height);
  const right = Math.min(before.width, after.width);
  for (let y = 0; y < Math.max(before.height, after.height); y += 1) {
    const inBoth = y < before.height && y < after.height;
    for (let x = 0; x < right; x += 1) {
      const [i, j] = [(y * before.width + x) * 4, (y * after.width + x) * 4];
      // The smoothing of a letter is not a difference.
      if (!inBoth || Math.abs(before.data[i] - after.data[j]) + Math.abs(before.data[i + 1] - after.data[j + 1])
        + Math.abs(before.data[i + 2] - after.data[j + 2]) > 90) {
        differs[Math.floor(y / CELL) * width + Math.floor(x / CELL)] = 1;
      }
    }
  }
  const boxes = [];
  for (let at = 0; at < differs.length; at += 1) {
    if (differs[at] !== 1) continue;
    differs[at] = 2;
    const box = { left: width, top: height, right: 0, bottom: 0 };
    const todo = [at];
    while (todo.length > 0) {
      const cell = todo.pop();
      const [x, y] = [cell % width, Math.floor(cell / width)];
      Object.assign(box, { left: Math.min(box.left, x), top: Math.min(box.top, y), right: Math.max(box.right, x),
        bottom: Math.max(box.bottom, y) });
      for (let near = Math.max(0, y - NEAR); near <= Math.min(height - 1, y + NEAR); near += 1) {
        for (let side = Math.max(0, x - NEAR); side <= Math.min(width - 1, x + NEAR); side += 1) {
          if (differs[near * width + side] === 1) {
            differs[near * width + side] = 2;
            todo.push(near * width + side);
          }
        }
      }
    }
    boxes.push({ x: box.left * CELL, y: box.top * CELL, width: (box.right - box.left + 1) * CELL,
      height: (box.bottom - box.top + 1) * CELL });
  }
  return boxes;
}

/** The rows of a `box` in a picture that have something: what each one looks like, and between which columns it is. */
function rowsOf({ data, width, height }, box) {
  const colors = new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);
  const rows = [];
  // The background is what is beside the box.
  const start = Math.max(0, box.x - CELL);
  // What is pale did not count as different, so the box can start in the middle of something that moved.
  for (let y = Math.max(0, box.y - AROUND); y < Math.min(box.y + box.height, height); y += 1) {
    const row = colors.subarray(y * width + start, y * width + Math.min(box.x + box.width, width));
    let [left, right] = [row.length, 0];
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] === row[0]) continue;
      left = Math.min(left, x);
      right = x + 1;
    }
    if (right > 0) rows.push({ y, look: row.join(), left: start + left, right: start + right });
  }
  return rows;
}

/** More rows than that would take too long to compare. */
const MOST_ROWS = 3000;

/** The rows that two lists have in the same order, as pairs, as many as there can be. */
function sameRows(before, after) {
  const [n, m] = [before.length, after.length];
  const longest = new Uint16Array((n + 1) * (m + 1));
  const at = (i, j) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      longest[at(i, j)] = before[i].look === after[j].look ? longest[at(i + 1, j + 1)] + 1
        : Math.max(longest[at(i + 1, j)], longest[at(i, j + 1)]);
    }
  }
  const pairs = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (before[i].look === after[j].look) pairs.push([before[i++], after[j++]]);
    else if (longest[at(i + 1, j)] >= longest[at(i, j + 1)]) i += 1;
    else j += 1;
  }
  return pairs;
}

/** The boxes around these rows, those that are close being in the same one. */
function around(rows) {
  const boxes = [];
  for (const { y, left, right } of rows) {
    const last = boxes.at(-1);
    if (last && y - last.bottom <= NEAR * CELL) {
      Object.assign(last, { left: Math.min(last.left, left), right: Math.max(last.right, right), bottom: y + 1 });
    } else {
      boxes.push({ left, right, top: y, bottom: y + 1 });
    }
  }
  return boxes.map(({ left, right, top, bottom }) => ({ x: left, y: top, width: right - left, height: bottom - top }));
}

/** What is new in a `box` of each of two pictures, or gone, when the rest only moved. Undefined when it did not. */
function changedRows(before, after, box) {
  const drawn = [before, after].map((picture) => rowsOf(picture, box));
  if (drawn.some((rows) => rows.length > MOST_ROWS)) return undefined;
  const pairs = sameRows(...drawn);
  const moved = pairs.filter(([row, other]) => row.y !== other.y).length;
  if (moved === 0 || moved * 2 < Math.min(...drawn.map(({ length }) => length))) return undefined;
  return drawn.map((rows, side) => {
    const known = new Set(pairs.map((pair) => pair[side]));
    const last = pairs.at(-1);
    // What is lower than the last row of both may have been pushed below the end of the other picture.
    const isCut = ({ y }) => y > last[side].y
      && y - last[side].y + last[1 - side].y >= Math.min(box.y + box.height, [after, before][side].height);
    return around(rows.filter((row) => !known.has(row) && !isCut(row)));
  });
}

/**
 * What to frame in each of two pictures, from the `boxes` where they differ: something new pushes down what is below
 * it, which is not a change. What moved without that is one.
 */
export function withoutMoves(before, after, boxes) {
  const all = boxes.map((box) => ({ box, own: changedRows(before, after, box) ?? [[box], [box]] }));
  const top = Math.min(...all.flatMap(({ own }) => own.flat()).map(({ y }) => y));
  const each = all.map(({ box, own }) => own.flat().length === 0 && box.y < top ? [[box], [box]] : own);
  return [0, 1].map((side) => each.flatMap((own) => own[side]));
}

/** How wide a part can be and still be read on the page. Less than that would hide what is beside for nothing. */
const READABLE = 900;

/** How high a part is at least on the page, to recognize the place. */
const LOW = 240;

/**
 * The part of a picture of this size to show: the `boxes`, with something around them, `readable` wide and `low` high
 * at least.
 */
export function partAround(boxes, { width, height }, readable = READABLE, low = LOW) {
  const top = Math.max(0, Math.min(...boxes.map(({ y }) => y)) - AROUND);
  const first = Math.max(0, Math.min(...boxes.map(({ x }) => x)) - AROUND);
  const last = Math.min(width, Math.max(...boxes.map((box) => box.x + box.width)) + AROUND);
  const wide = Math.max(last - first, Math.min(readable, width));
  const left = Math.max(0, Math.min(first, width - wide));
  const right = left + wide;
  const bottom = Math.min(height, Math.max(top + low, ...boxes.map((box) => box.y + box.height + AROUND)));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** More frames than that in a picture would show nothing. */
const MOST_FRAMES = 12;

/**
 * The `boxes` to frame in each of two pictures of this `part`: none in both when, in one of them, they would cover most
 * of it. The part alone then says where the change is, and frames would only be drawn over it.
 */
export function framesIn(boxes, part) {
  const covered = (own) => own.reduce((sum, { width, height }) => sum + width * height, 0);
  const tooMuch = (own) => own.length > MOST_FRAMES || covered(own) * 2 > part.width * part.height;
  return boxes.some(tooMuch) ? boxes.map(() => []) : boxes;
}

const pixels = (image) => {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width: image.naturalWidth, height: image.naturalHeight });
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
};

/** Draws in `canvas` the `part` of an image, with a frame around each of the `boxes`. */
function drawPart(canvas, image, part, boxes) {
  Object.assign(canvas, { width: part.width, height: part.height });
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, part.width, part.height);
  context.drawImage(image, -part.x, -part.y);
  Object.assign(context, { strokeStyle: "#e0457b", lineWidth: 2 });
  for (const { x, y, width, height } of boxes) {
    context.strokeRect(x - part.x - 3, y - part.y - 3, width + 6, height + 6);
  }
}

/**
 * What differs between two images: the `part` to show of both, and the `boxes` to frame in each. Undefined when nothing
 * does, or when they cannot be compared.
 */
async function difference(images, ...least) {
  await Promise.all(images.map((image) => image.decode()));
  const [before, after] = images.map(pixels);
  if (before.width !== after.width) return undefined;
  const found = differences(before, after);
  if (found.length === 0) return undefined;
  const boxes = withoutMoves(before, after, found);
  const whole = { width: before.width, height: Math.max(before.height, after.height) };
  const part = partAround(boxes.flat(), whole, ...least);
  return { part, boxes: framesIn(boxes, part) };
}

const canvasOf = (image, part, boxes) => {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", `${image.alt}, only what differs`);
  drawPart(canvas, image, part, boxes);
  return canvas;
};

/** How wide the part is that a card of the board shows, in pixels of the screenshot. */
const IN_CARD = 520;

/**
 * What differs in the second of two images, for a card of the board: undefined when nothing does, or when what differs
 * is only below its end. Rejects when an image cannot be read.
 */
export async function changeIn(images) {
  const found = await difference(images, IN_CARD, 0);
  const [, after] = images;
  if (!found || found.part.y + AROUND + CELL >= after.naturalHeight) return undefined;
  const [gone, added] = found.boxes;
  // Of what only went away, the card shows the place.
  return canvasOf(after, found.part, added.length > 0 ? added : gone);
}

/**
 * Shows in `box` what differs between two images that are in it, each in its figure: only that part of them, side by
 * side. Buttons show one of them alone, always in the same place, or the whole pictures. They stay as they are when
 * nothing differs, or when they cannot be compared.
 */
export async function compare(box, images) {
  const found = await difference(images).catch(() => undefined);
  if (!found) return;
  const { part, boxes } = found;
  images.forEach((image, side) => (image.closest("a") ?? image).before(canvasOf(image, part, boxes[side])));
  // Seeing both at once is worth smaller letters: one is above the other only in a narrow window.
  box.style.setProperty("--part", `${Math.round(part.width * 0.55)}px`);
  const modes = document.createElement("div");
  modes.className = "modes";
  const show = (mode) => {
    box.className = `shots ${mode}`;
    for (const button of modes.children) button.setAttribute("aria-pressed", button.value === mode);
  };
  const names = images.map((image) => image.closest("figure").querySelector("figcaption").textContent);
  for (const [mode, text] of [["part", "Side by side"], ["before", names[0]], ["after", names[1]],
    ["whole", "Whole pages"]]) {
    const button = document.createElement("button");
    Object.assign(button, { type: "button", value: mode, textContent: text });
    button.addEventListener("click", () => show(mode));
    modes.append(button);
  }
  box.before(modes);
  show("part");
}
