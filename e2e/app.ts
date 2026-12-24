// Drives the real app on an Android TV with remote keys only.
// Usage: node e2e/app.ts [part of a scenario name]
import assert from "node:assert/strict";
import { beacons, requests, startFixtures } from "../fixtures/server.ts";
import {
  adb, APP, barIsShown, crashPage, eventually, focusedItem, mark, nativeState, open, pageIsShown, press, screenText, sleep, splashIsShown, until, untilPage, wipe,
} from "./tv.ts";

const SITE = "http://localhost:18001";
let stop = await startFixtures();

const close = (a: number, b: number, slack: number, what: string) =>
  assert.ok(Math.abs(a - b) <= slack, `${what}: expected about ${b}, got ${a}`);

async function start(path: string, player = true): Promise<void> {
  await open(SITE + path);
  if (player) await until("player loaded", (b) => b.event === "loaded", 0, 30_000);
  else await untilPage("site open", (p) => p.url.startsWith(SITE), 30_000);
  await sleep(1500);
}

/** Film pages start on the player, so OK alone must do. Waits until the picture really moves. */
async function play(...before: string[]): Promise<void> {
  const from = mark();
  await press(...before, "DPAD_CENTER");
  await until("trusted click", (b) => b.event === "trusted-click", from);
  await until("video clock moving", (b) => b.event === "progress", from);
}

/** The bar must leave by itself while the film runs, and stay while it is paused. */
async function barHides(): Promise<void> {
  await press("DPAD_UP");
  assert.equal(await barIsShown(), true, "Up shows the bar");
  await eventually("bar hidden while playing", async () => !(await barIsShown()), 6000);
}

async function controls(fills: (b: (typeof beacons)[number]) => boolean): Promise<void> {
  await play();
  await until("player filling the screen", fills);
  await barHides();
  let from = mark();
  await press("DPAD_CENTER");
  const paused = await until("pause with OK", (b) => b.event === "pause", from);
  from = mark();
  await press("DPAD_RIGHT");
  const ahead = await until("seek with Right", (b) => b.event === "seeked", from);
  close(ahead.time!, paused.time! + 10, 1.5, "10 seconds ahead");
  from = mark();
  await press("MEDIA_REWIND");
  const back = await until("seek with Rewind", (b) => b.event === "seeked", from);
  close(back.time!, ahead.time! - 10, 1.5, "10 seconds back");
  from = mark();
  await press("MEDIA_PLAY_PAUSE");
  await until("resume with Play/Pause", (b) => b.event === "playing", from);
  from = mark();
  await press("BACK");
  await until("Back pauses", (b) => b.event === "pause", from);
  await sleep(1500);
  assert.ok(!beacons.slice(from).some((b) => b.event === "playing"), "stays paused after Back");
  assert.ok(!beacons.some((b) => b.event === "untrusted-click"), "no scripted clicks were used");
}

const scenarios: Record<string, () => Promise<void>> = {
  "slow startup shows retry and recovers without a reload": async () => {
    await open(SITE + "/slow.html");
    await sleep(2500);
    assert.equal(await splashIsShown(), true);
    await eventually("retry prompt", async () => /Still loading/.test(await screenText()), 20000);
    await eventually("page revealed", async () => !(await splashIsShown()), 15000);
    assert.equal(requests.filter(p => p === "/slow.html").length, 1);
  },

  async "iframe player: real fullscreen and controls"() {
    await start("/watch.html");
    await controls((b) => b.event === "fullscreen-on");
    await until("fullscreen left", (b) => b.event === "fullscreen-off");
  },
  async "late player: OK pressed too early still plays"() {
    await start("/watch.html?late");
    await play("DPAD_DOWN");
  },
  async "nested player: fills the screen where fullscreen is forbidden"() {
    await start("/nested.html");
    await controls((b) => b.event === "resize" && b.detail === "960x540");
    await until("back to normal size", (b) => b.event === "resize" && b.detail === "640x360");
  },
  async "resume: continues after the app was closed"() {
    await start("/watch.html?v=resume");
    await play();
    const from = mark();
    for (let i = 0; i < 4; i++) await press("DPAD_RIGHT");
    await until("seeked past 40s", (b) => b.event === "seeked" && b.time! > 40, from);
    await sleep(1200);
    await press("HOME");
    await sleep(800);
    await start("/watch.html?v=resume");
    await play();
    const resumed = await until("resumed", (b) => b.event === "seeked");
    assert.ok(resumed.time! > 40, `resumed at ${resumed.time}`);
  },
  async "browse: Back returns to the same card"() {
    await start("/", false);
    await press("DPAD_DOWN", "DPAD_DOWN", "DPAD_RIGHT", "DPAD_CENTER");
    await untilPage("card 5 open", (p) => p.url.endsWith("v=5"));
    await sleep(700);
    await press("BACK");
    await untilPage("home again", (p) => p.url === `${SITE}/`);
    await sleep(900);
    await press("DPAD_RIGHT", "DPAD_CENTER");
    await untilPage("the card next to it", (p) => p.url.endsWith("v=6"));
  },
  async "popups and redirects are refused"() {
    await start("/features.html", false);
    await press("DPAD_DOWN", "DPAD_DOWN", "DPAD_DOWN", "DPAD_DOWN", "DPAD_RIGHT", "DPAD_CENTER");
    await untilPage("popup blocked", (p) => p.title === "popup blocked");
    await press("DPAD_LEFT", "DPAD_CENTER");
    await sleep(800);
    assert.match(await screenText(), /Leave this site\?.*127\.0\.0\.1/i);
    await press("DPAD_CENTER");
    await untilPage("still on the site", (p) => p.url.startsWith(SITE));
  },
  async "the site's own new-tab links open in place"() {
    await start("/features.html", false);
    await press("DPAD_DOWN", "DPAD_DOWN", "DPAD_DOWN", "DPAD_DOWN", "DPAD_RIGHT", "DPAD_RIGHT", "DPAD_CENTER");
    await untilPage("film page open", (p) => p.url.endsWith("/watch.html"));
  },
  async "search: typing and Enter reach the page"() {
    await start("/features.html", false);
    await press("DPAD_RIGHT", "DPAD_RIGHT", "DPAD_CENTER");
    await sleep(1200);
    await adb("shell", "input", "text", "metropolis");
    await press("ENTER");
    await untilPage("search submitted", (p) => p.title === "searched metropolis");
  },
  async "pointer mode: reaches things by hand"() {
    await start("/features.html", false);
    await adb("shell", "input", "keyevent", "--longpress", "KEYCODE_MENU");
    await sleep(500);
    // From the middle of the screen, 80 px down is the third slide of the carousel.
    for (let i = 0; i < 8; i++) await press("DPAD_DOWN");
    await press("DPAD_CENTER");
    await untilPage("slide 2 open", (p) => p.url.endsWith("v=2"));
  },
  async "crash: the page comes back by itself"() {
    await start("/watch.html");
    const from = mark();
    await crashPage();
    await until("page reloaded", (b) => b.event === "loaded", from);
    await sleep(700);
    await play();
  },
  async "site down: shows a message, OK retries"() {
    stop();
    try {
      await open(`${SITE}/watch.html`);
      await sleep(2500);
      assert.match(await screenText(), /did not load|No internet/);
    } finally {
      stop = await startFixtures();
    }
    await press("DPAD_CENTER");
    await until("loaded after retry", (b) => b.event === "loaded");
  },
  async "native player: takes over, seeks, and hands back at the same spot"() {
    await start("/watch.html?native");
    await press("DPAD_CENTER");
    await until("the page's own video stands by", (b) => b.event === "pause");
    await eventually("native picture moving", async () => (await nativeState())?.playing === true && (await nativeState())!.time > 3);
    await barHides();
    assert.equal((await nativeState())?.playing, true, "the film runs on without the bar");
    // Only the native player asks for the pieces of the stream; the page plays from a blob.
    assert.ok(requests.some((r) => r.startsWith("/media/seg00")), "stream pieces were loaded");
    // Some TVs put the page's video on a hardware layer above everything, so the page must be hidden.
    assert.equal(await pageIsShown(), false, "page hidden behind the native player");
    await press("DPAD_CENTER");
    await eventually("paused with OK", async () => (await nativeState())?.playing === false);
    await sleep(5000);
    assert.equal(await barIsShown(), true, "the bar stays while paused");
    const paused = (await nativeState())!.time;
    for (let i = 0; i < 5; i++) await press("DPAD_RIGHT");
    await sleep(1500);
    close((await nativeState())!.time, paused + 50, 1, "50 seconds ahead");
    const from = mark();
    await press("BACK");
    const back = await until("page is at the same spot", (b) => b.event === "seeked", from);
    close(back.time!, paused + 50, 1.5, "handed back");
    assert.ok(back.paused, "and stays paused");
    assert.equal(await pageIsShown(), true, "page shown again");
    assert.ok(!beacons.some((b) => b.event === "fullscreen-on"), "the page never filled the screen");
  },
  async "native player: resumes after the app was closed"() {
    await start("/watch.html?native&v=1");
    await press("DPAD_CENTER");
    await eventually("playing", async () => (await nativeState())?.playing === true);
    for (let i = 0; i < 4; i++) await press("DPAD_RIGHT");
    await sleep(1500);
    await press("HOME");
    await sleep(800);
    await start("/watch.html?native&v=1");
    await press("DPAD_CENTER");
    await eventually("continues past 40 s", async () => ((await nativeState())?.time ?? 0) > 40);
  },
  async "native player: a missing stream falls back to the page"() {
    await start("/watch.html?native=missing.m3u8");
    await press("DPAD_CENTER");
    await until("page fills the screen", (b) => b.event === "fullscreen-on");
    await until("page plays again", (b) => b.event === "progress");
  },
  async "native player: refuses the stream of another video"() {
    await start("/watch.html?native=other.m3u8");
    await press("DPAD_CENTER");
    await until("page fills the screen", (b) => b.event === "fullscreen-on");
    await until("page plays again", (b) => b.event === "progress");
  },
  async "native player: a stream that breaks off continues in the page"() {
    await start("/watch.html?native=broken.m3u8");
    await press("DPAD_CENTER");
    await eventually("native picture moving", async () => ((await nativeState())?.time ?? 0) > 3);
    const back = await until("page takes over near the break", (b) => b.event === "seeked", 0, 30_000);
    assert.ok(back.time! > 9 && back.time! < 14, `continued at ${back.time}`);
    await until("page fills the screen", (b) => b.event === "fullscreen-on" || b.detail === "960x540");
    const from = mark();
    await press("DPAD_CENTER");
    const paused = await until("page paused with OK", (b) => b.event === "pause", from);
    assert.ok(paused.time! > back.time!, "it was playing");
  },
  async "native player: plays DASH"() {
    await start("/watch.html?native=film.mpd");
    await press("DPAD_CENTER");
    await eventually("native picture moving", async () => ((await nativeState())?.time ?? 0) > 3);
    assert.ok(requests.some((r) => /dash-\d-1\.m4s/.test(r)));
  },
  async "home: rows from feed and page, Back returns to the same card"() {
    await wipe();
    await open();
    await eventually("both rows", async () => /From a feed.*Feed film 200.*From a page.*Film 0/.test(await screenText()), 30_000);
    assert.doesNotMatch(await screenText(), /Broken feed/);
    assert.equal(await focusedItem(), "Feed film 200");
    await press("DPAD_DOWN", "DPAD_RIGHT", "DPAD_RIGHT");
    assert.equal(await focusedItem(), "Film 2");
    await press("DPAD_CENTER");
    await untilPage("card open", (p) => p.url.endsWith("v=2"));
    await until("player loaded", (b) => b.event === "loaded");
    await sleep(1500);
    await play();
    await press("DPAD_UP");
    assert.match(await screenText(), /Film 2/);
    await press("BACK");
    await sleep(700);
    await press("BACK");
    await eventually("home on the same card", async () => (await focusedItem()) === "Film 2");
    await press("DPAD_UP", "DPAD_UP", "DPAD_CENTER");
    await untilPage("website open", (p) => p.url === `${SITE}/`);
    await sleep(700);
    await press("BACK");
    await eventually("home on the first card", async () => (await focusedItem()) === "Feed film 200");
    await press("BACK", "BACK");
    await sleep(1000);
    assert.doesNotMatch(await adb("shell", "dumpsys", "activity", "activities"), new RegExp(`ResumedActivity.*${APP}`));
  },
  async "home: OK pressed before the film page is ready still plays"() {
    await open();
    await eventually("rows", async () => (await focusedItem()) === "Feed film 200");
    await press("DPAD_RIGHT", "DPAD_CENTER", "DPAD_CENTER");
    await untilPage("late film open", (p) => p.url.endsWith("late"));
    await until("video clock moving", (b) => b.event === "progress", 0, 20_000);
    assert.ok(beacons.some((b) => b.event === "trusted-click"));
    await press("BACK", "BACK");
    await eventually("home again", async () => (await focusedItem()) === "Feed film 201");
    const from = mark();
    await press("DPAD_RIGHT", "DPAD_CENTER", "DPAD_CENTER");
    await until("a player that ignored the first press", (b) => b.event === "progress", from, 20_000);
    assert.ok(beacons.slice(from).some((b) => b.event === "ignored-click"));
  },
  async "home: saved rows appear while the site is down"() {
    stop();
    try {
      await open();
      await eventually("saved rows", async () => /Feed film 200.*From a page/.test(await screenText()));
      await press("DPAD_CENTER");
      await eventually("message", async () => /did not load|No internet/.test(await screenText()));
      await press("BACK");
      await eventually("home again", async () => (await focusedItem()) === "Feed film 200");
    } finally {
      stop = await startFixtures();
    }
  },
  async "exit: Back twice leaves the app"() {
    await start("/", false);
    await press("BACK");
    await sleep(600);
    assert.match(await adb("shell", "dumpsys", "activity", "activities"), new RegExp(`ResumedActivity.*${APP}`));
    await press("BACK");
    await sleep(1200);
    assert.doesNotMatch(await adb("shell", "dumpsys", "activity", "activities"), new RegExp(`ResumedActivity.*${APP}`));
  },
};

// Several scenarios can be picked with a comma: "home,native".
const wanted = (process.argv[2] ?? "").split(",");
let failed = 0;
try {
  await adb("reverse", "tcp:18001", "tcp:18001");
  await adb("reverse", "tcp:18002", "tcp:18002");
  await wipe();
  for (const [name, run] of Object.entries(scenarios)) {
    if (!wanted.some((w) => name.includes(w))) continue;
    const began = Date.now();
    try {
      await run();
      console.log(`PASS  ${name} (${((Date.now() - began) / 1000).toFixed(0)}s)`);
    } catch (error) {
      failed++;
      console.log(`FAIL  ${name}\n      ${(error as Error).message.split("\n").join("\n      ")}`);
      const log = await adb("logcat", "-d", "-s", "S2TV", "AndroidRuntime:E");
      console.log(log.split("\n").slice(-14).map((l) => `      ${l.slice(19, 230)}`).join("\n"));
    }
  }
} finally {
  stop();
}
process.exitCode = failed ? 1 : 0;
