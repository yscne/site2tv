import { describe, expect, it } from "vitest";
import { pickEntry, pickNext, type Rect } from "../src/geometry.ts";

const box = (left: number, top: number, w = 100, h = 60): Rect => ({
  left,
  top,
  right: left + w,
  bottom: top + h,
});

// 3 columns x 2 rows: 0 1 2 / 3 4 5
const grid = [0, 1].flatMap((row) => [0, 1, 2].map((col) => box(col * 120, row * 80)));
const step = (i: number, dir: "up" | "down" | "left" | "right") => pickNext(grid[i]!, grid, dir);

describe("pickNext", () => {
  it("walks a poster grid", () => {
    expect(step(0, "right")).toBe(1);
    expect(step(1, "left")).toBe(0);
    expect(step(1, "down")).toBe(4);
    expect(step(5, "up")).toBe(2);
  });

  it("stops at the edges", () => {
    expect(step(2, "right")).toBe(-1);
    expect(step(3, "left")).toBe(-1);
    expect(step(0, "up")).toBe(-1);
    expect(step(4, "down")).toBe(-1);
  });

  it("prefers the aligned item over a closer diagonal one", () => {
    expect(pickNext(box(0, 0), [box(130, 70), box(220, 0)], "right")).toBe(1);
  });

  it("does not jump sideways to a distant row", () => {
    expect(pickNext(box(0, 0), [box(300, 600)], "right")).toBe(-1);
  });

  it("reaches a narrow row below a wide banner", () => {
    expect(pickNext(box(0, 0, 900, 300), [box(0, 340), box(120, 340)], "down")).toBeGreaterThanOrEqual(0);
  });

  it("does not skip a player to reach a far link that happens to line up", () => {
    const [home, player, next] = [box(24, 12, 42, 20), box(158, 60, 644, 364), box(24, 440, 50, 20)];
    expect(pickNext(home, [next, player], "down")).toBe(1);
  });

  it("goes to the card below rather than a slightly nearer sidebar box", () => {
    // Measured on archive.org: sort button, sidebar year box, film card.
    const [sort, year, card] = [box(224, 250, 42, 41), box(56, 307, 90, 20), box(227, 327, 229, 260)];
    expect(pickNext(sort, [year, card], "down")).toBe(1);
  });

  it("goes down to an item that is far to the side when it is the only one", () => {
    expect(pickNext(box(800, 0), [box(0, 200)], "down")).toBe(0);
  });
});

describe("pickEntry", () => {
  const region = { left: 0, top: 0, right: 340, bottom: 140 };
  it("lands on the side focus came from", () => {
    expect(pickEntry(region, grid, "down")).toBe(0);
    expect(pickEntry(region, grid, "up")).toBe(3);
    expect(pickEntry(region, grid, "right")).toBe(0);
    expect(pickEntry(region, grid, "left")).toBe(2);
  });

  it("ignores how far an item is from the centre line", () => {
    expect(pickEntry({ left: 0, top: 0, right: 960, bottom: 540 }, [box(24, 12), box(400, 60)], "down")).toBe(0);
  });
});
