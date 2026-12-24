import { contains, onShadowRoot, parseUrl, queryAll, watchShadowRoots } from "./dom.ts";
import {
  closeButton, collect, isTextField, openModal, pinnedRegion, tapPoint, visibleRect, watchClickHandlers, type Focusable,
} from "./focusables.ts";
import { pickEntry, pickNext, type Dir, type Rect } from "./geometry.ts";
import { recall, remember } from "./memory.ts";
import { applyProfile, badSelectors, player as playerSelector } from "./profile.ts";
import type { ToPage, ToShell, VideoState, View } from "./protocol.ts";
import { createRing } from "./ring.ts";
import { readRows } from "./rows.ts";
import { createTheatre } from "./theatre.ts";

interface Bridge {
  postMessage(message: string): void;
  onmessage: ((event: { data: string }) => void) | null;
}

declare global {
  interface Window {
    __s2tv?: Bridge;
    __s2tvLoaded?: boolean;
  }
}

const HELLO = "__s2tv_child_hello";
const THEATRE = "__s2tv_child_theatre";
const PLAYER = "__s2tv_child_player";
const isTop = window === window.top;

function start(bridge: Bridge): void {
  const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const ring = createRing();
  const theatre = createTheatre();
  const childFrames = new Map<Window, string>();
  /** Child frames that hold a video, directly or further down. */
  const playerFrames = new Set<Window>();
  let current: Element | null = null;
  let lastRect: Rect | null = null;
  let active = isTop;

  const send = (message: ToShell) => bridge.postMessage(JSON.stringify(message));

  const view = (): View => {
    const vv = window.visualViewport;
    return {
      scale: window.devicePixelRatio * (vv?.scale ?? 1),
      offsetX: vv?.offsetLeft ?? 0,
      offsetY: vv?.offsetTop ?? 0,
    };
  };

  const viewport = (): Rect => ({ left: 0, top: 0, right: innerWidth, bottom: innerHeight });

  const candidates = (): Focusable[] =>
    collect((frame) => !!frame.contentWindow && childFrames.has(frame.contentWindow));

  // ---- Focus ----

  let hoverTimer: ReturnType<typeof setTimeout> | undefined;

  function focus(el: Element): void {
    const field = document.activeElement;
    if (field !== el && isTextField(field)) (field as HTMLElement).blur();
    current = el;
    const { height } = el.getBoundingClientRect();
    // Keep the next row in sight too, unless the item is nearly as tall as the screen.
    const block = height < innerHeight * 0.6 ? "center" : "nearest";
    const r = el.getBoundingClientRect();
    const comfortable = r.top >= innerHeight * 0.08 && r.bottom <= innerHeight * 0.92;
    if (!comfortable || r.left < 0 || r.right > innerWidth) {
      el.scrollIntoView({ block, inline: "nearest", behavior: "instant" });
    }
    lastRect = visibleRect(el);
    ring.follow(el);
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      const rect = current === el && active ? visibleRect(el) : null;
      const point = rect && !(el instanceof HTMLIFrameElement) ? tapPoint(el, rect) : null;
      if (point) send({ t: "hover", id, ...point, view: view() });
    }, 120);
  }

  function enter(frame: HTMLIFrameElement, dir: Dir, press: boolean): void {
    const child = frame.contentWindow && childFrames.get(frame.contentWindow);
    if (!child) return;
    focus(frame);
    ring.hide();
    active = false;
    const r = frame.getBoundingClientRect();
    const style = getComputedStyle(frame);
    send({
      t: "enter",
      id,
      child,
      dir,
      press,
      watch: toWatch,
      x: r.left + frame.clientLeft + parseFloat(style.paddingLeft),
      y: r.top + frame.clientTop + parseFloat(style.paddingTop),
      view: view(),
    });
  }

  /** With `ok`, an earlier press of OK was meant for this target. */
  function land(target: Focusable, dir: Dir, ok = false): void {
    if (target.el instanceof HTMLIFrameElement) return enter(target.el, dir, ok);
    focus(target.el);
    if (ok) pressEarly(target.el);
  }

  /** This page was opened to watch something, see "expect". */
  let toWatch = false;
  let pressTimer: ReturnType<typeof setInterval> | undefined;
  /** Something has played on this page, so its player works and listens. */
  let played = false;
  const stopPressing = () => clearInterval(pressTimer);
  /** `currentSrc` would not do: it keeps the last address after a video has been emptied. */
  const hasSource = (v: HTMLVideoElement) => v.networkState === v.NETWORK_IDLE || v.networkState === v.NETWORK_LOADING;

  /** Is this point on the picture or on the play button in its middle, not on some control at the edge? */
  function onPicture(x: number, y: number): boolean {
    const r = mainVideo()?.getBoundingClientRect();
    if (!r) return false;
    return Math.abs(x - (r.left + r.right) / 2) < r.width / 4 && Math.abs(y - (r.top + r.bottom) / 2) < r.height / 4;
  }

  /**
   * Makes sure OK on a page opened to watch something really starts the film. Players are often
   * visible before they listen, and some replace their video while they set up. Any key, a video
   * that plays, or a dialog on top ends this.
   */
  function ensurePlaying(): void {
    stopPressing();
    let seconds = 0;
    pressTimer = setInterval(() => {
      const modal = openModal();
      if (!active || played || ++seconds > 25 || (modal && !(current && contains(modal, current)))) return stopPressing();
      const video = mainVideo();
      // A second click could pause what the first one has started. Asking the video itself cannot.
      if (video && hasSource(video)) return void (video.paused && video.play().catch(() => {}));
      if (seconds % 5) return;
      const player = candidates().find(isPlayer);
      if (player && !(player.el instanceof HTMLIFrameElement)) focus(player.el);
      tapCurrent();
    }, 1000);
  }

  /** Carries out an OK that came before the player did. */
  function pressEarly(el: Element): void {
    stopPressing();
    pressTimer = setTimeout(() => {
      const video = mainVideo();
      // Many players start by themselves. Pressing then would pause them.
      const starting = !!video && !video.paused && hasSource(video);
      if (active && current === el && !played && !starting) press();
    }, 250);
  }

  /** Set while focus is in this frame but its content has not appeared yet. */
  let waiting: { timer: ReturnType<typeof setInterval>; since: number; okPressed: boolean } | null = null;

  function stopWaiting(): void {
    if (waiting) clearInterval(waiting.timer);
    waiting = null;
  }

  function landInside(dir: Dir, patient = false, ok = false): boolean {
    const all = candidates().filter(({ rect }) => rect.bottom > 0 && rect.top < innerHeight);
    // An embedded frame with a video is a player: go to the picture, not to a logo in its corner.
    const player = isTop ? undefined : all.find(isPlayer);
    if (!player && patient && !isTop && queryAll("video").length) return false;
    const target = player ?? all[pickEntry(viewport(), all.map((c) => c.rect), dir)] ?? all[0];
    if (target) land(target, dir, ok);
    return !!target;
  }

  /** Players often build themselves late, so keep looking instead of losing the user's focus. */
  function arrive(dir: Dir, ok: boolean): void {
    stopWaiting();
    if (landInside(dir, true, ok)) return;
    send({ t: "idle", id, why: `enter: ${document.readyState}, ${innerWidth}x${innerHeight}` });
    const arrived = performance.now();
    const timer = setInterval(() => {
      if (!waiting) return;
      const { okPressed, since } = waiting;
      if (landInside(dir, performance.now() - arrived < 3000, okPressed)) stopWaiting();
      else if (okPressed && performance.now() - since > 3000) {
        // Nothing we recognise ever came. The middle of a player is the best guess for "play".
        waiting.okPressed = false;
        send({ t: "tap", id, x: innerWidth / 2, y: innerHeight / 2, view: view() });
      }
    }, 100);
    waiting = { timer, since: performance.now(), okPressed: ok };
  }

  function move(dir: Dir): void {
    if (waiting) {
      stopWaiting();
      if (!isTop) return send({ t: "exit", id, dir });
    }
    const here = current?.isConnected ? visibleRect(current) : null;
    const all = candidates();
    // Pages redraw themselves. If our item vanished, carry on from where it was.
    const from = here ?? (current ? lastRect : null);
    if (!from) return void landInside(dir);

    const modal = openModal();
    if (modal && current && !contains(modal, current)) return void landInside("down");

    const others = all.filter(({ el }) => el !== current && !(current && (contains(el, current) || contains(current, el))));
    const pick = (list: Focusable[]) => list[pickNext(from, list.map((c) => c.rect), dir)];
    let target = pick(others);
    if (target && current && (dir === "up" || dir === "down")) {
      // Up and down stay in the page, or in a sidebar or header, until there is nothing left there.
      const home = pinnedRegion(current);
      const region = pinnedRegion(target.el);
      const within = (wanted: Element | null) => pick(others.filter(({ el }) => pinnedRegion(el) === wanted));
      if (region !== home) target = within(home) ?? (region && within(null)) ?? target;
    }
    if (target) return land(target, dir);
    if (!isTop) {
      ring.hide();
      active = false;
      return send({ t: "exit", id, dir });
    }
    if (dir === "up" || dir === "down") {
      const before = scrollY;
      scrollBy({ top: (dir === "down" ? 0.6 : -0.6) * innerHeight, behavior: "instant" });
      if (scrollY === before) return;
      // The next row may only be found, or loaded, once it is near the screen.
      setTimeout(() => {
        const rect = current?.isConnected ? visibleRect(current) : null;
        const next = candidates().filter(({ el }) => el !== current);
        const found = rect && next[pickNext(rect, next.map((c) => c.rect), dir)];
        if (found && active) land(found, dir);
      }, 150);
    }
  }

  const sameSite = (url: string) => {
    const tail = (host: string) => host.split(".").slice(-2).join(".");
    return tail(parseUrl(url)?.hostname ?? "") === tail(location.hostname);
  };

  function press(): void {
    if (waiting) {
      waiting.okPressed = true;
      waiting.since = performance.now();
      return;
    }
    const r = current?.isConnected ? visibleRect(current) : null;
    if (!current || !r) {
      send({ t: "idle", id, why: `ok: ${current ? "focused item is gone" : "nothing focused"}` });
      // Only move there. Pressing something the user has not seen focused would be a surprise.
      return recover();
    }
    // New windows are blocked as popups, so the site's own links must open here.
    const link = current.closest("a[href]");
    if (link instanceof HTMLAnchorElement && link.target && sameSite(link.href)) link.removeAttribute("target");
    remember(current);
    const point = tapCurrent();
    if (point && toWatch && !played && onPicture(point.x, point.y)) ensurePlaying();
  }

  function tapCurrent(): { x: number; y: number } | null {
    const r = current?.isConnected ? visibleRect(current) : null;
    if (!current || !r) return null;
    const point = tapPoint(current, r) ?? { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
    send({ t: "tap", id, ...point, view: view() });
    return point;
  }

  function back(): void {
    const modal = openModal();
    const close = modal && closeButton(modal);
    if (close) {
      const r = visibleRect(close)!;
      const point = tapPoint(close, r) ?? { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
      send({ t: "tap", id, ...point, view: view() });
    } else if (modal) {
      const event = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true } as KeyboardEventInit);
      (document.activeElement ?? document.body).dispatchEvent(event);
      if (modal instanceof HTMLDialogElement) modal.close();
      // Still there: let Back leave the page instead of doing nothing forever.
      if (openModal() === modal) return send({ t: "back", id, handled: false });
    }
    send({ t: "back", id, handled: !!modal });
  }

  /** False until the user presses a key on this page. Only then may focus still move by itself. */
  let touched = false;
  let startTimer: ReturnType<typeof setInterval> | undefined;
  /** Set while a page opened to watch something has not shown its player yet. */
  let expecting: { ok: boolean } | null = null;

  const isPlayer = ({ el, rect }: Focusable) =>
    onScreen(rect) &&
    (!playerSelector || !queryAll(playerSelector).length || isChosenPlayer(el)) &&
    rect.right - rect.left >= 240 &&
    rect.bottom - rect.top >= 130 &&
    (el instanceof HTMLVideoElement ||
      (el instanceof HTMLIFrameElement && !!el.contentWindow && playerFrames.has(el.contentWindow)));

  /** The profile names the box around the player or the player itself. */
  const isChosenPlayer = (el: Element) =>
    !!playerSelector && queryAll(playerSelector).some((chosen) => contains(chosen, el) || contains(el, chosen));

  const onScreen = (r: Rect) => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;

  /**
   * TV apps never start without a visible focus. On a page with a player that is where it belongs,
   * so one press of OK starts the film; players may turn up late, so keep looking until a key is pressed.
   */
  function chooseStart(kind: "load" | "return" | "route"): void {
    clearInterval(startTimer);
    touched = false;
    played = false;
    const started = performance.now();
    let complete = 0;
    startTimer = setInterval(() => {
      const waited = performance.now() - started;
      if (touched || !active) return clearInterval(startTimer);
      // Someone waiting for a film sits through a slow page. Any arrow key still works meanwhile.
      const late = waited > (toWatch ? 30_000 : 10_000);
      if (late) clearInterval(startTimer);
      const known = kind === "return" && waited < 2500 ? recall() : null;
      if (known && visibleRect(known)) {
        clearInterval(startTimer);
        return focus(known);
      }
      if (document.readyState === "loading" || (kind === "return" && waited < 2500)) return;
      const all = candidates();
      const player = all.find(isPlayer);
      if (player) {
        clearInterval(startTimer);
        const ok = !!expecting?.ok;
        expecting = null;
        return land(player, "down", ok);
      }
      if (document.readyState === "complete") complete ||= waited;
      const noPlayer = late || (complete > 0 && waited - complete > 6000);
      // Focusing something else now would send an early OK to the wrong place.
      if (expecting && !noPlayer) return;
      expecting = null;
      if ((kind !== "route" || toWatch) && !current) {
        const first = all.find(({ el, rect }) => rect.top >= 0 && rect.bottom <= innerHeight && !(el instanceof HTMLIFrameElement));
        if (first) focus(first.el);
      }
    }, 100);
  }

  /** Pages remove or hide the focused item all the time. Move to whatever is nearest to where it was. */
  function recover(): void {
    if (!lastRect) return void landInside("down");
    const [x, y] = [(lastRect.left + lastRect.right) / 2, (lastRect.top + lastRect.bottom) / 2];
    const away = ({ rect: r }: Focusable) =>
      Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    const near = candidates()
      .filter((c) => onScreen(c.rect) && !(c.el instanceof HTMLIFrameElement))
      .sort((p, q) => away(p) - away(q))[0];
    if (near) focus(near.el);
    else ring.hide();
  }

  let missing = 0;
  setInterval(() => {
    const gone = active && !waiting && current && !(current.isConnected && visibleRect(current));
    missing = gone ? missing + 1 : 0;
    if (missing >= 2 && !theatre.isOpen && !document.fullscreenElement) recover();
  }, 250);

  // ---- Video ----

  function mainVideo(): HTMLVideoElement | null {
    let best: HTMLVideoElement | null = null;
    let bestScore = 0;
    const all = queryAll<HTMLVideoElement>("video");
    const chosen = all.filter(isChosenPlayer);
    for (const v of chosen.length ? chosen : all) {
      const score = v.clientWidth * v.clientHeight * (v.paused ? 1 : 4);
      if (score > bestScore) [best, bestScore] = [v, score];
    }
    return best;
  }

  function videoState(): VideoState | null {
    const v = mainVideo();
    if (!v) return null;
    return {
      playing: !v.paused && !v.ended,
      loading: !v.paused && !v.ended && v.readyState < v.HAVE_FUTURE_DATA,
      encrypted: !!v.mediaKeys,
      ended: v.ended,
      muted: v.muted || v.volume === 0,
      time: v.currentTime,
      duration: Number.isFinite(v.duration) ? v.duration : 0,
      width: v.clientWidth,
      height: v.clientHeight,
      src: v.currentSrc,
    };
  }

  function reportVideo(): void {
    const state = videoState();
    send({ t: "video", id, state });
    if (state && state.width >= 200) announcePlayer();
  }

  const announcePlayer = () => {
    if (!isTop) window.parent.postMessage({ type: PLAYER }, "*");
  };

  function media(message: Extract<ToPage, { t: "media" }>): void {
    const v = mainVideo();
    if (!v) return;
    const seekTo = (time: number) => {
      const end = Number.isFinite(v.duration) ? Math.max(0, v.duration - 1) : Infinity;
      v.currentTime = Math.min(end, Math.max(0, time));
    };
    if (message.cmd === "seek") seekTo(v.currentTime + message.by);
    else if (message.cmd === "seekTo") seekTo(message.to);
    else if (message.cmd === "pause" || (message.cmd === "toggle" && !v.paused)) v.pause();
    else void v.play().catch(reportVideo);
  }

  const askParent = (on: boolean) => {
    if (!isTop) window.parent.postMessage({ type: THEATRE, on }, "*");
  };

  const showFocus = () => {
    if (active && current?.isConnected && !(current instanceof HTMLIFrameElement)) ring.follow(current);
  };

  /** Chrome adds its own buttons to a fullscreen video. The app draws the controls instead. */
  const noControls = new CSSStyleSheet();
  noControls.replaceSync("video::-webkit-media-controls { display: none !important }");
  let controlsHiddenIn: Document | ShadowRoot | null = null;

  function hideControls(root: Document | ShadowRoot | null): void {
    if (controlsHiddenIn) controlsHiddenIn.adoptedStyleSheets = controlsHiddenIn.adoptedStyleSheets.filter((s) => s !== noControls);
    if (root) root.adoptedStyleSheets = [...root.adoptedStyleSheets, noControls];
    controlsHiddenIn = root;
  }

  function setFullscreen(on: boolean): void {
    if (!on) {
      hideControls(null);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      if (theatre.isOpen) {
        theatre.close();
        askParent(false);
      }
      showFocus();
      return;
    }
    const v = mainVideo();
    if (!v || document.fullscreenElement) return;
    ring.hide();
    const root = v.getRootNode();
    hideControls(root instanceof ShadowRoot ? root : document);
    const useTheatre = () => {
      theatre.open(v);
      askParent(true);
    };
    try {
      v.requestFullscreen({ navigationUI: "hide" }).catch(useTheatre);
    } catch {
      useTheatre();
    }
  }

  // ---- Wiring ----

  bridge.onmessage = (event) => {
    const message = JSON.parse(event.data) as ToPage;
    switch (message.t) {
      case "key":
        active = true;
        stopPressing();
        if (message.k === "ok" && expecting && !current) {
          expecting.ok = true;
          return;
        }
        touched = true;
        expecting = null;
        if (message.k === "ok") return press();
        if (message.k === "back") return back();
        return move(message.k);
      case "enter":
        active = true;
        toWatch = !!message.watch;
        return arrive(message.dir, !!message.press);
      case "expect":
        toWatch = true;
        if (!touched && !current) expecting = { ok: message.ok };
        return;
      case "fullscreen":
        return setFullscreen(message.on);
      case "media":
        // The app is in control of the video now.
        played = true;
        return media(message);
      case "rows":
        return readRows(message.rows, (found) => send({ t: "rows", id, found }));
    }
  };

  window.addEventListener("message", (event) => {
    const data = event.data as { type?: unknown; id?: unknown; on?: unknown } | null;
    const source = event.source as Window | null;
    if (!source || (data?.type !== HELLO && data?.type !== THEATRE && data?.type !== PLAYER)) return;
    event.stopImmediatePropagation();
    if (data.type === PLAYER) {
      playerFrames.add(source);
      return announcePlayer();
    }
    if (data.type === HELLO) {
      if (typeof data.id === "string") childFrames.set(source, data.id);
      return;
    }
    const frame = queryAll<HTMLIFrameElement>("iframe").find((f) => f.contentWindow === source);
    if (!frame) return;
    if (data.on) theatre.open(frame);
    else theatre.close();
    askParent(!!data.on);
  });

  // Media events neither bubble nor leave shadow roots, but each root can capture them.
  const watchMedia = (root: Document | ShadowRoot) => {
    for (const type of ["play", "playing", "waiting", "pause", "seeked", "loadedmetadata", "ended", "emptied", "volumechange"]) {
      root.addEventListener(type, reportVideo, true);
    }
    // Not "play": some players call play() on an empty video at the first tap, only to unlock it.
    root.addEventListener("playing", () => (played = true), true);
  };
  watchMedia(document);
  onShadowRoot(watchMedia);
  setInterval(() => {
    if (mainVideo()) reportVideo();
  }, 1000);

  document.addEventListener("focusin", (e) => send({ t: "text", id, editing: isTextField(e.composedPath()[0] as Element) }));
  document.addEventListener("focusout", () => send({ t: "text", id, editing: false }));

  const hello = () => {
    send({ t: "hello", id });
    if (!isTop) window.parent.postMessage({ type: HELLO, id }, "*");
  };
  window.addEventListener("pageshow", (event) => event.persisted && hello());
  hello();
  if (badSelectors.length) send({ t: "idle", id, why: `profile selectors not understood: ${badSelectors.join(" , ")}` });

  if (isTop) {
    const [entry] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    chooseStart(entry?.type === "back_forward" ? "return" : "load");
    // Single-page sites change screens without loading a page.
    window.addEventListener("popstate", () => chooseStart("return"));
    const push = history.pushState;
    history.pushState = function (this: History, ...args: Parameters<typeof push>) {
      push.apply(this, args);
      chooseStart("route");
    };
  }
}

// The shell shows an empty page behind its home screen. There is nothing to do on it.
const isBlank = isTop && location.protocol === "about:";

if (window.__s2tv && !window.__s2tvLoaded && !isBlank) {
  window.__s2tvLoaded = true;
  watchShadowRoots();
  watchClickHandlers();
  applyProfile(isTop);
  start(window.__s2tv);
}
