// Helpers for driving a TV or emulator with remote keys only.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { beacons, requests, type Beacon } from "../fixtures/server.ts";

const run = promisify(execFile);
const adbPath = `${process.env.ANDROID_HOME ?? "/opt/homebrew/share/android-commandlinetools"}/platform-tools/adb`;
const serial = process.env.TV_SERIAL ? ["-s", process.env.TV_SERIAL] : [];

export const APP = process.env.TV_APP ?? "tv.site2.dev";
export const adb = async (...args: string[]) => (await run(adbPath, [...serial, ...args], { timeout: 60_000 })).stdout;
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function press(...keys: string[]): Promise<void> {
  for (const key of keys) {
    await adb("shell", "input", "keyevent", `KEYCODE_${key}`);
    await sleep(350);
  }
}

/** Back to a freshly installed app. */
export async function wipe(): Promise<void> {
  await adb("shell", "am", "force-stop", APP);
  await adb("shell", "pm", "clear", APP);
  // Android removes the old window up to a second later, and would take a new process down with it.
  await sleep(2000);
}

/** Opens a page of the test site in a fresh app process, or the app's own start screen. */
export async function open(url?: string): Promise<void> {
  beacons.length = 0;
  requests.length = 0;
  await adb("shell", "am", "force-stop", APP);
  await adb("logcat", "-c");
  const answer = await adb("shell", "am", "start", "-W", "-n", `${APP}/tv.site2.shell.MainActivity`, ...(url ? ["--es", "debugUrl", "'" + url.replaceAll("'", "'\\''") + "'"] : []));
  for (let i = 0; i < 50; i++) {
    if ((await adb("logcat", "-d", "-s", "S2TV")).includes("webview=")) return;
    await sleep(200);
  }
  const system = (await adb("logcat", "-d", "-b", "all")).split("\n").filter((l) => l.includes(APP)).slice(-15).join("\n");
  throw new Error(`The app did not start.\n${answer}\n${system}`);
}

/** Waits for the player page itself to report something. */
export async function until(what: string, test: (b: Beacon) => boolean, from = 0, ms = 15_000): Promise<Beacon> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const hit = beacons.slice(from).find(test);
    if (hit) return hit;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for: ${what}\nSeen: ${beacons.map((b) => `${b.event}@${b.origin}`).join(", ")}`);
}

export const mark = () => beacons.length;

const DEVTOOLS_PORT = 19222;

async function devtools(): Promise<{ title: string; url: string; webSocketDebuggerUrl: string }> {
  const pid = (await adb("shell", "pidof", APP)).trim();
  await adb("forward", `tcp:${DEVTOOLS_PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  const pages = (await (await fetch(`http://127.0.0.1:${DEVTOOLS_PORT}/json`)).json()) as any[];
  return pages.find((p) => p.type === "page");
}

/** Waits until the page on the TV satisfies `test`. Read through the browser's own debugger. */
export async function untilPage(what: string, test: (p: { title: string; url: string }) => boolean, ms = 12_000): Promise<void> {
  const deadline = Date.now() + ms;
  let seen: { title: string; url: string } | undefined;
  while (Date.now() < deadline) {
    seen = await devtools().catch(() => undefined);
    if (seen && test(seen)) return;
    await sleep(200);
  }
  throw new Error(`Timed out waiting for page: ${what}\nSeen: ${seen?.title} ${seen?.url}`);
}

export async function crashPage(): Promise<void> {
  const socket = new WebSocket((await devtools()).webSocketDebuggerUrl);
  await new Promise((resolve) => (socket.onopen = resolve));
  socket.send(JSON.stringify({ id: 1, method: "Page.crash" }));
  await sleep(300);
  socket.close();
}

async function screen(): Promise<string> {
  const dump = () => adb("shell", "uiautomator", "dump", "/sdcard/s2tv.xml");
  // Android's own tool crashes now and then. That says nothing about the app.
  await dump().catch(() => sleep(1000).then(dump));
  return adb("shell", "cat", "/sdcard/s2tv.xml");
}

/** Text currently visible in the app's own (native) views. */
export async function screenText(): Promise<string> {
  return [...(await screen()).matchAll(/ text="([^"]+)"/g)].map((m) => m[1]).join(" | ");
}

/** Name of the native item that has focus. The name may sit on a picture or text inside it. */
export async function focusedItem(): Promise<string | undefined> {
  const nodes = (await screen()).split("<node").filter((n) => !n.includes("android.webkit"));
  const at = nodes.findIndex((n) => n.includes(' focused="true"') && n.includes(' clickable="true"'));
  const name = (n: string) => /content-desc="([^"]+)"/.exec(n)?.[1] ?? / text="([^"]+)"/.exec(n)?.[1];
  return at < 0 ? undefined : nodes.slice(at, at + 3).map(name).find(Boolean);
}

/** Whether Android draws a view, read from the app's own view tree. Much faster than `screenText`. */
async function isShown(view: string): Promise<boolean> {
  const flags = new RegExp(`${view}\\{\\w+ ([VIG])`).exec(await adb("shell", "dumpsys", "activity", APP));
  if (!flags) throw new Error(`No ${view} in the view tree`);
  return flags[1] === "V";
}

export const splashIsShown = () => isShown("StatusScreen");
export const pageIsShown = () => isShown("WebView");
/** Title, clock and progress bar over a video. */
export const barIsShown = () => isShown("PlayerOverlay");

/** Last report of the native player. */
export async function nativeState(): Promise<{ playing: boolean; time: number; duration: number } | undefined> {
  const line = (await adb("logcat", "-d", "-s", "S2TV")).split("\n").filter((l) => l.includes("native {")).at(-1);
  return line && JSON.parse(line.slice(line.indexOf("{")));
}

export async function eventually(what: string, test: () => Promise<boolean>, ms = 15_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await test()) return;
    await sleep(300);
  }
  throw new Error(`Timed out waiting for: ${what}`);
}
