export type Dir = "up" | "down" | "left" | "right";

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Turns a move in any direction into a move "right", so scoring is written once.
 * After this, `left`/`right` run along the direction of travel.
 */
function orient(r: Rect, dir: Dir): Rect {
  switch (dir) {
    case "right":
      return r;
    case "left":
      return { left: -r.right, right: -r.left, top: r.top, bottom: r.bottom };
    case "down":
      return { left: r.top, right: r.bottom, top: r.left, bottom: r.right };
    case "up":
      return { left: -r.bottom, right: -r.top, top: r.left, bottom: r.right };
  }
}

const mid = (a: number, b: number) => (a + b) / 2;

/**
 * Index of the best candidate in `dir`, or -1 when there is nothing that way.
 *
 * Same idea as Android's own focus search, so apps built with this feel like native ones:
 * an item in line with the current one wins, unless another is so much nearer that it is worth the detour.
 */
export function pickNext(from: Rect, candidates: readonly Rect[], dir: Dir): number {
  const f = orient(from, dir);
  const horizontal = dir === "left" || dir === "right";
  // Sideways moves should not fall off the end of a row onto a distant one.
  const maxSideGap = horizontal ? Math.max(f.bottom - f.top, 100) : Infinity;

  const distance = (c: Rect) => Math.max(0, c.left - f.right);
  const sideGap = (c: Rect) => Math.max(0, c.top - f.bottom, f.top - c.bottom);
  const inLine = (c: Rect) => c.top < f.bottom && c.bottom > f.top;
  const cost = (c: Rect) => 13 * distance(c) ** 2 + (mid(c.top, c.bottom) - mid(f.top, f.bottom)) ** 2;
  const winsByLine = (a: Rect, b: Rect) =>
    inLine(a) && !inLine(b) && (horizontal || distance(a) < distance(b) + 2 * sideGap(b) + 40);

  let best = -1;
  let bestRect: Rect | undefined;
  candidates.forEach((candidate, i) => {
    const c = orient(candidate, dir);
    const ahead = mid(c.left, c.right) > mid(f.left, f.right) + 1 && c.left > f.left + 1;
    if (!ahead || sideGap(c) > maxSideGap) return;
    const better =
      !bestRect || winsByLine(c, bestRect) || (!winsByLine(bestRect, c) && cost(c) < cost(bestRect));
    if (better) {
      best = i;
      bestRect = c;
    }
  });
  return best;
}

/**
 * Where focus should land when it enters a region while travelling in `dir`:
 * the item nearest the edge it came through, and the earliest one on a tie.
 */
export function pickEntry(region: Rect, candidates: readonly Rect[], dir: Dir): number {
  const edge = orient(region, dir).left;
  let best = -1;
  let bestDistance = Infinity;
  candidates.forEach((candidate, i) => {
    const distance = Math.max(0, orient(candidate, dir).left - edge);
    if (distance < bestDistance - 4) {
      bestDistance = distance;
      best = i;
    }
  });
  return best;
}
