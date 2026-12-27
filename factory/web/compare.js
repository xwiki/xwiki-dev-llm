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

/** How wide a part can be and still be read on the page. Less than that would hide what is beside for nothing. */
const READABLE = 900;

/** The part of a picture of this size to show: the `boxes`, with something around them. */
export function partAround(boxes, { width, height }) {
  const top = Math.max(0, Math.min(...boxes.map(({ y }) => y)) - AROUND);
  const first = Math.max(0, Math.min(...boxes.map(({ x }) => x)) - AROUND);
  const last = Math.min(width, Math.max(...boxes.map((box) => box.x + box.width)) + AROUND);
  const wide = Math.max(last - first, Math.min(READABLE, width));
  const left = Math.max(0, Math.min(first, width - wide));
  const right = left + wide;
  const bottom = Math.min(height, Math.max(...boxes.map((box) => box.y + box.height)) + AROUND);
  return { x: left, y: top, width: right - left, height: bottom - top };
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
 * Shows in `box` what differs between two images that are in it, each in its figure: only that part of them, with a
 * button for the whole pictures, and one that puts them in the same place. They stay as they are when nothing differs,
 * or when they cannot be compared.
 */
export async function compare(box, images) {
  try {
    await Promise.all(images.map((image) => image.decode()));
  } catch {
    return;
  }
  const [before, after] = images.map(pixels);
  if (before.width !== after.width) return;
  const boxes = differences(before, after);
  if (boxes.length === 0) return;
  const part = partAround(boxes, { width: before.width, height: Math.max(before.height, after.height) });
  // Frames around everything would show nothing.
  const framed = boxes.length > 12 ? [] : boxes;
  const canvases = images.map((image) => {
    const canvas = document.createElement("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `${image.alt}, only what differs`);
    drawPart(canvas, image, part, framed);
    (image.closest("a") ?? image).before(canvas);
    return canvas;
  });
  // Side by side when both can be read, one above the other in a narrow window.
  box.style.setProperty("--part", `${Math.round(part.width * 0.8)}px`);
  const modes = document.createElement("div");
  modes.className = "modes";
  const show = (mode) => {
    box.classList.toggle("whole", mode === "whole");
    box.classList.toggle("same-place", mode === "same");
    for (const button of modes.children) button.setAttribute("aria-pressed", button.value === mode);
  };
  for (const [mode, text] of [["part", "What differs"], ["same", "In the same place"], ["whole", "Whole pages"]]) {
    const button = document.createElement("button");
    Object.assign(button, { type: "button", value: mode, textContent: text });
    button.addEventListener("click", () => show(mode));
    modes.append(button);
  }
  const slider = document.createElement("input");
  Object.assign(slider, { type: "range", min: 0, max: 100, value: 50, className: "slider" });
  slider.setAttribute("aria-label", "How much is shown without the fix");
  const slide = () => {
    canvases[1].style.clipPath = box.classList.contains("same-place") ? `inset(0 0 0 ${slider.value}%)` : "";
  };
  slider.addEventListener("input", slide);
  modes.addEventListener("click", slide);
  box.before(modes);
  box.after(slider);
  show("part");
}
