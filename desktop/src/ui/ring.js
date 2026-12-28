const ring = document.getElementById("ring");
window.tapalong.on(({ x, y, w, h }) => {
  // Room around the target, and never so small that it is hard to see.
  const pw = Math.max(w + 30, 64), ph = Math.max(h + 30, 64);
  const next = ring.cloneNode();
  Object.assign(next.style, { left: `${Math.max(2, x + w / 2 - pw / 2)}px`, top: `${Math.max(2, y + h / 2 - ph / 2)}px`, width: `${pw}px`, height: `${ph}px` });
  document.body.replaceChildren(next);
});
