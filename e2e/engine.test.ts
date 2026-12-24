// Runs the real engine in desktop Chromium, with a small stand-in for the Kotlin shell.
// It covers focus and frame routing quickly; e2e/app.ts covers the actual TV app.
import { readFileSync } from "node:fs";
import { chromium, type Browser, type Frame, type Page } from "playwright-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PageProfile } from "../engine/src/profile.ts";
import type { ToPage, ToShell } from "../engine/src/protocol.ts";
import { beacons, startFixtures } from "../fixtures/server.ts";

const engine = readFileSync("shell/app/src/main/assets/engine.js", "utf8");
const SITE = "http://localhost:18001";

let browser: Browser;
let stop: () => void;
let page: Page;
let frames: Map<string, Frame>;
let backHandled: boolean | undefined;
let rows: Extract<ToShell, { t: "rows" }>["found"] | undefined;
let levels: { id: string; x: number; y: number }[];

const send = (id: string, message: ToPage) =>
  frames.get(id)!.evaluate((data) => window.__s2tv!.onmessage!({ data }), JSON.stringify(message));

async function onMessage(frame: Frame, raw: string): Promise<void> {
  const message = JSON.parse(raw) as ToShell;
  if (message.t === "hello") {
    if (!frame.parentFrame()) {
      frames.clear();
      levels = [{ id: message.id, x: 0, y: 0 }];
    }
    frames.set(message.id, frame);
    return;
  }
  if (message.t === "rows") rows = message.found;
  if (message.id !== levels.at(-1)?.id) return;
  if (message.t === "enter") {
    levels.push({ id: message.child, x: message.x, y: message.y });
    await send(message.child, { t: "enter", dir: message.dir, press: message.press, watch: message.watch });
  } else if (message.t === "exit") {
    levels.pop();
    await send(levels.at(-1)!.id, { t: "key", k: message.dir });
  } else if (message.t === "tap" || message.t === "hover") {
    const sum = (axis: "x" | "y") => levels.reduce((total, level) => total + level[axis], message[axis]);
    if (message.t === "hover") await page.mouse.move(sum("x"), sum("y"));
    else await page.mouse.click(sum("x"), sum("y"));
  } else if (message.t === "back") backHandled = message.handled;
}

async function press(...keys: Extract<ToPage, { t: "key" }>["k"][]): Promise<void> {
  for (const k of keys) {
    await send(levels.at(-1)!.id, { t: "key", k });
    await page.waitForTimeout(80);
  }
}

/** What the ring is drawn around in the frame that has focus. */
const focused = () =>
  frames.get(levels.at(-1)!.id)!.evaluate(() => {
    const ring = document.querySelector("s2tv-ring");
    if (!ring || getComputedStyle(ring).display === "none") return null;
    const r = ring.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return el?.id || el?.textContent?.trim() || el?.tagName || null;
  });

beforeAll(async () => {
  stop = await startFixtures();
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
});
afterAll(async () => {
  await browser?.close();
  stop?.();
});
beforeEach(() => fresh());

/** A new browser window, with the engine wrapped the way the shell does it. */
async function fresh(profile: PageProfile = {}): Promise<void> {
  await page?.context().close();
  const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
  page = await context.newPage();
  frames = new Map();
  levels = [];
  beacons.length = 0;
  rows = undefined;
  await page.exposeBinding("__s2tvPost", ({ frame }, raw: string) => onMessage(frame, raw));
  await page.addInitScript(
    `window.__s2tv = { onmessage: null, postMessage: (m) => window.__s2tvPost(m) };
    (function (__s2tvProfile) { ${engine} })(${JSON.stringify(profile)});`,
  );
}

/** Opens a page and waits for the focus every page must show on its own. */
async function open(path: string): Promise<void> {
  await page.goto(SITE + path);
  await expect.poll(focused).not.toBeNull();
}

describe("browsing", () => {
  beforeEach(() => open("/"));

  it("moves through the poster grid, including plain div cards", async () => {
    expect(await focused()).toBe("Home");
    await press("down");
    expect(await focused()).toBe("Link 0");
    await press("right");
    expect(await focused()).toBe("Div 1");
    await press("right", "down");
    expect(await focused()).toBe("Link 6");
  });

  it("scrolls to rows below the screen", async () => {
    await press("down", "down", "down", "down", "down");
    expect(await focused()).toBe("Link 16");
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  });

  it("opens a div card with OK, and comes back to it", async () => {
    await press("down", "down", "down", "right", "ok");
    await page.waitForURL("**/watch.html?v=9");
    await page.goBack();
    await expect.poll(focused).toBe("Div 9");
  });
});

describe("awkward pages", () => {
  const title = () => page.title();

  it("reaches cards that only a framework knows are clickable", async () => {
    await open("/features.html");
    await press("down");
    expect(await focused()).toBe("React A");
    await press("right", "ok");
    await expect.poll(title).toBe("clicked React B");
  });

  it("reaches buttons inside closed shadow roots", async () => {
    await open("/features.html");
    await press("down", "down", "ok");
    await expect.poll(title).toBe("clicked shadow");
  });

  it("walks a carousel past the edge of the screen", async () => {
    await open("/features.html");
    await press("down", "down", "down", "right", "right", "right", "right", "right", "right");
    expect(await focused()).toBe("Slide 6");
  });

  it("opens hover menus and moves into them", async () => {
    await open("/features.html");
    await press("right");
    await page.waitForTimeout(250);
    await press("down");
    expect(await focused()).toBe("Drama");
  });

  it("keeps focus inside a dialog until it closes", async () => {
    await open("/features.html?wall");
    expect(await focused()).toBe("accept");
    await press("down", "up", "left");
    expect(await focused()).toBe("accept");
    await press("back");
    await expect.poll(title).toBe("wall closed");
    expect(backHandled).toBe(true);
    await press("down");
    expect(await focused()).not.toBe("accept");
    await press("back");
    expect(backHandled).toBe(false);
  });

  it("keeps up and down out of a fixed sidebar, and left and right able to reach it", async () => {
    await open("/sidebar.html");
    const path: (string | null)[] = [await focused()];
    for (const k of ["down", "down", "down", "up", "up", "up", "down", "left", "down", "right"] as const) {
      await press(k);
      path.push(await focused());
    }
    expect(path.join(" ")).toBe("Logo Tab Card 1 Card 2 Card 1 Tab Logo Tab S1 S2 Tab");
  });

  it("moves on when the focused item disappears", async () => {
    await open("/features.html");
    await press("down");
    expect(await focused()).toBe("React A");
    await page.evaluate(() => document.getElementById("delegated")!.remove());
    await press("ok");
    expect(await title()).toBe("Features");
    await press("ok");
    await expect.poll(title).toBe("clicked shadow");
  });

  it("opens the site's own new-tab links in place", async () => {
    await open("/features.html");
    await press("down", "down", "down", "down", "right", "right");
    expect(await focused()).toBe("blank");
    await press("ok");
    await page.waitForURL("**/watch.html");
  });
});

describe("players in iframes", () => {
  const event = (name: string) => expect.poll(() => beacons.map((b) => b.event), { timeout: 8000 }).toContain(name);

  /** Film pages start on the player without any key. */
  const onPlayer = (depth: number) => expect.poll(() => levels.length, { timeout: 5000 }).toBe(depth);

  it("starts on a cross-origin player, plays it, and leaves at the bottom", async () => {
    await open("/watch.html");
    await onPlayer(2);
    await expect.poll(focused).toBe("big");
    await press("ok");
    await event("trusted-click");
    await event("playing");
    await press("down", "down");
    expect(levels.length).toBe(1);
    expect(await focused()).toMatch(/^Next/);
    await press("up", "up", "up", "up");
    expect(levels.length).toBe(1);
    expect(await focused()).toBe("Home");
  });

  it("waits for a player that builds itself late", async () => {
    await open("/watch.html?late");
    await press("down");
    expect(levels.length).toBe(2);
    expect(beacons.map((b) => b.event)).not.toContain("built");
    await press("ok");
    await event("playing");
  });

  it("keeps an early OK for the player of a page opened to watch", async () => {
    await page.goto(`${SITE}/watch.html?late`);
    await send(levels[0]!.id, { t: "expect", ok: false });
    await press("ok");
    await page.waitForTimeout(300);
    expect(await focused()).toBeNull();
    await onPlayer(2);
    await event("playing");
    expect(page.url()).toBe(`${SITE}/watch.html?late`);
  });

  it("starts the film even if the player ignored OK while setting up, and never pauses it", async () => {
    for (const ok of [true, false]) {
      beacons.length = 0;
      await page.goto(`${SITE}/watch.html?deaf`);
      await send(levels[0]!.id, { t: "expect", ok });
      await onPlayer(2);
      if (!ok) await press("ok");
      await event("ignored-click");
      await event("playing");
      await page.waitForTimeout(2200);
      expect(beacons.map((b) => b.event)).not.toContain("pause");
    }
  });

  it("clicks again when nothing was loaded at all", async () => {
    await page.goto(`${SITE}/watch.html?deaf&empty`);
    await send(levels[0]!.id, { t: "expect", ok: true });
    await onPlayer(2);
    await event("ignored-click");
    await expect.poll(() => beacons.map((b) => b.event), { timeout: 9000 }).toContain("playing");
    expect(beacons.filter((b) => b.event === "trusted-click").length).toBe(1);
  });

  it("falls back to normal focus when such a page has no player", async () => {
    await page.goto(`${SITE}/`);
    await send(levels[0]!.id, { t: "expect", ok: true });
    await expect.poll(focused, { timeout: 9000 }).toBe("Home");
    expect(page.url()).toBe(`${SITE}/`);
  });

  it("starts on a player wrapped in a focusable box, in the page itself", async () => {
    await page.goto("http://127.0.0.1:18002/late.html");
    await event("built");
    await expect.poll(focused).toBe("big");
    await press("ok");
    await event("playing");
  });

  it("moves to a late player by itself, but never after a key press", async () => {
    await open("/watch.html?late");
    expect(await focused()).toBe("Home");
    await onPlayer(2);
    // On the whole player, not just the play button in its middle.
    const ring = page.frames().find((f) => f.url().includes("late.html"))!.locator("s2tv-ring");
    await expect.poll(async () => (await ring.boundingBox())?.width).toBeGreaterThan(600);
    await open("/watch.html?late");
    await press("left");
    await event("built");
    await page.waitForTimeout(1500);
    expect(levels.length).toBe(1);
  });

  it("does not trap focus in a player that is still empty", async () => {
    await open("/watch.html?late");
    await press("down", "down");
    expect(levels.length).toBe(1);
    expect(await focused()).toMatch(/^Next/);
  });

  it("fills the screen even when the frames forbid fullscreen", async () => {
    await open("/nested.html");
    await onPlayer(3);
    const video = page.frames().find((f) => f.url().includes("?nested"))!.locator("video");
    const whole = { x: 0, y: 0, width: 960, height: 540 };
    const before = await video.boundingBox();
    await send(levels.at(-1)!.id, { t: "fullscreen", on: true });
    await expect.poll(() => video.boundingBox()).toEqual(whole);
    await send(levels.at(-1)!.id, { t: "fullscreen", on: false });
    await expect.poll(() => video.boundingBox()).toEqual(before);
    await expect.poll(focused).toBe("big");
  });

  it("reaches a player two frames deep", async () => {
    await open("/nested.html");
    await onPlayer(3);
    await press("ok");
    await event("playing");
    expect(beacons.at(-1)!.depth).toBe(2);
    expect(beacons.some((b) => b.event === "untrusted-click")).toBe(false);
  });
});

describe("profiles", () => {
  const box = (selector: string) => page.locator(selector).boundingBox();

  it("hides, restyles and adds focus targets, even where inline styles are forbidden", async () => {
    const shadowAd = () => page.evaluate(() => getComputedStyle((window as any).shadowAd).display);
    await open("/tuned.html");
    expect(await box("#ad")).not.toBeNull();
    expect(await shadowAd()).not.toBe("none");
    await fresh({ hidden: [".ad", "a:not-a-thing("], focusable: [".odd"], css: "#home { margin-left: 100px }" });
    await open("/tuned.html");
    expect(await box("#ad")).toBeNull();
    expect(await shadowAd()).toBe("none");
    expect((await box("#home"))!.x).toBe(100);
    // This page starts on its video; both items above it must be reachable.
    await press("up");
    expect(await focused()).toBe("odd");
    await press("up");
    expect(await focused()).toBe("home");
  });

  it("starts on the player the profile names, and only controls that one", async () => {
    await open("/tuned.html");
    await expect.poll(focused).toBe("teaser");
    await fresh({ player: "#film" });
    await page.goto(`${SITE}/tuned.html`);
    await expect.poll(focused).toBe("main");
    await send(levels.at(-1)!.id, { t: "fullscreen", on: true });
    await expect.poll(async () => (await box("#main"))?.width).toBe(960);
  });

  it("gives the page the width it asks for", async () => {
    await fresh({ viewportWidth: 1280 });
    await open("/");
    expect(await page.locator("meta[name=viewport]").getAttribute("content")).toBe("width=1280");
  });

  it("reads home rows from a page that fills in late", async () => {
    await page.goto(`${SITE}/lazy-cards.html`);
    await send(levels[0]!.id, {
      t: "rows",
      rows: [{ items: ".film", link: "a", label: "h3", image: ".pic" }, { items: ".film", link: "a", label: "@data-id" }],
    });
    await expect.poll(() => rows, { timeout: 8000 }).toBeDefined();
    expect(rows!.map((cards) => cards.length)).toEqual([6, 6]);
    expect(rows![0]![4]).toEqual({ link: `${SITE}/watch.html?v=4`, label: "Film 4", image: `${SITE}/media/poster0.jpg` });
    expect(rows![1]![2]).toMatchObject({ label: "2", image: null });
  });
});
