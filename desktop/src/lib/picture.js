// Comparing two pictures of the screen, as raw BGRA bytes of the same size.

/** The share of the screen that differs, 0 to 1, in blocks so that a blinking cursor stays tiny. */
export function changed(a, b, width, height, block = 8) {
  if (a.length !== b.length) return 1;
  let diff = 0, blocks = 0;
  for (let y = 0; y < height; y += block) for (let x = 0; x < width; x += block) {
    blocks++;
    let d = 0, n = 0;
    for (let dy = 0; dy < block && y + dy < height; dy += 2) for (let dx = 0; dx < block && x + dx < width; dx += 2) {
      const i = ((y + dy) * width + x + dx) * 4;
      d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3;
    }
    if (d / n > 10) diff++;
  }
  return diff / blocks;
}

/**
 * Waits until the screen differs from `before` and has then stopped moving.
 * `grab` returns { data, width, height }.
 */
export async function settledChange(before, grab, signal, { every = 600, threshold = 0.02, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let previous = before;
  for (;;) {
    await sleep(every);
    signal.throwIfAborted();
    const now = await grab();
    signal.throwIfAborted();
    const differs = changed(before.data, now.data, now.width, now.height) >= threshold;
    const still = changed(previous.data, now.data, now.width, now.height) < threshold / 4;
    if (differs && still) return;
    previous = now;
  }
}

/** Paints a flat rectangle over Tapalong's own card, so it never sees or points at itself. */
export function cover(data, width, height, r) {
  const x0 = Math.max(0, Math.floor(r.x)), x1 = Math.min(width, Math.ceil(r.x + r.width));
  const y0 = Math.max(0, Math.floor(r.y)), y1 = Math.min(height, Math.ceil(r.y + r.height));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.fill(128, (y * width + x) * 4, (y * width + x) * 4 + 3);
}

export const overlaps = (a, b, gap = 0) =>
  a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
