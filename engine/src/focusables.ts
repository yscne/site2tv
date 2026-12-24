import { contains, hit, parentOf, queryAll } from "./dom.ts";
import type { Rect } from "./geometry.ts";
import { focusable } from "./profile.ts";

const SELECTOR = [
  "video",
  "iframe",
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "summary",
  "[onclick]",
  "[role=button]",
  "[role=link]",
  "[role=menuitem]",
  "[role=option]",
  "[role=tab]",
  "[contenteditable=true]",
  "[tabindex]:not([tabindex='-1'])",
  ...focusable,
].join(",");

/** The sidebar or header, pinned to the screen, that an element belongs to. Null for normal page content. */
export function pinnedRegion(el: Element): Element | null {
  for (let at: Element | null = el; at && at !== document.body; at = parentOf(at)) {
    const { position } = getComputedStyle(at);
    if (position === "fixed" || position === "sticky") return at;
  }
  return null;
}

const MODAL = "dialog[open],[aria-modal=true],[role=dialog],[role=alertdialog]";

const clickable = new WeakSet<Element>();
const marked = new Set<WeakRef<Element>>();

/** Remembers elements that get click handlers, so plain `div` cards are reachable. */
export function watchClickHandlers(): void {
  const original = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, ...rest: any[]) {
    if ((type === "click" || type === "pointerup") && this instanceof Element && !clickable.has(this)) {
      clickable.add(this);
      marked.add(new WeakRef(this));
    }
    return (original as any).call(this, type, ...rest);
  } as typeof original;
}

export function visibleRect(el: Element): Rect | null {
  const r = el.getBoundingClientRect();
  if (r.width < 8 || r.height < 8) return null;
  const rect = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  // JW Player and others keep the video invisible, behind a poster, until it plays.
  if (el instanceof HTMLVideoElement && r.width >= 240 && r.height >= 130) return rect;
  if ("checkVisibility" in el) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true } as CheckVisibilityOptions)) return null;
  } else {
    // WebView older than 105.
    const style = getComputedStyle(el as Element);
    if (style.visibility !== "visible" || style.opacity === "0") return null;
  }
  return rect;
}

const onScreen = (r: Rect) => r.right > 4 && r.bottom > 4 && r.left < innerWidth - 4 && r.top < innerHeight - 4;
const area = (r: Rect) => (r.right - r.left) * (r.bottom - r.top);

/** A spot where a tap really lands on the element, or null when something covers it. */
export function tapPoint(el: Element, rect: Rect): { x: number; y: number } | null {
  const left = Math.max(0, rect.left);
  const top = Math.max(0, rect.top);
  const width = Math.min(innerWidth, rect.right) - left;
  const height = Math.min(innerHeight, rect.bottom) - top;
  if (width <= 0 || height <= 0) return null;
  for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.2], [0.5, 0.8], [0.15, 0.5], [0.85, 0.5]] as const) {
    const [x, y] = [left + width * fx, top + height * fy];
    const top_ = hit(x, y);
    if (!top_) continue;
    if (contains(el, top_)) return { x, y };
    // Players lay their own controls over the video. A page-wide backdrop is much bigger than that.
    if (el instanceof HTMLVideoElement && !(top_ instanceof HTMLIFrameElement)) {
      const cover = top_.getBoundingClientRect();
      if (cover.width * cover.height <= area(rect) * 1.3) return { x, y };
    }
  }
  return null;
}

/** The dialog, cookie wall or menu that currently sits on top of the page. */
export function openModal(): Element | null {
  const dialogs = queryAll(MODAL).filter((el) => {
    const r = visibleRect(el);
    return r && onScreen(r) && tapPoint(el, r);
  });
  return dialogs[dialogs.length - 1] ?? null;
}

const CLOSE = /^(close|dismiss|cancel|no thanks|not now|skip|x|×|✕|✖)$/i;

export function closeButton(modal: Element): Element | null {
  for (const el of queryAll("button,[role=button],a[href]")) {
    if (!contains(modal, el) || !visibleRect(el)) continue;
    const label = el.getAttribute("aria-label") ?? el.getAttribute("title") ?? el.textContent ?? "";
    if (CLOSE.test(label.trim()) || /\bclose\b/i.test(el.getAttribute("aria-label") ?? "")) return el;
  }
  return null;
}

/** Frameworks like React attach no handler to the card itself; the hand cursor gives it away. */
function pointerCards(): Element[] {
  const out: Element[] = [];
  for (const el of queryAll<HTMLElement>("div,li,span,img,article,figure,section").slice(0, 3000)) {
    const r = el.getBoundingClientRect();
    if (r.width < 24 || r.height < 16 || r.bottom < -innerHeight || r.top > innerHeight * 2) continue;
    if (getComputedStyle(el).cursor !== "pointer") continue;
    const parent = parentOf(el);
    if (!parent || getComputedStyle(parent).cursor !== "pointer") out.push(el);
  }
  return out;
}

export interface Focusable {
  el: Element;
  rect: Rect;
}

export function collect(isEnterable: (frame: HTMLIFrameElement) => boolean): Focusable[] {
  const found = new Set<Element>(queryAll(SELECTOR));
  const guesses = pointerCards();
  for (const ref of marked) {
    const el = ref.deref();
    if (!el) marked.delete(ref);
    else if (el.isConnected && el !== document.body && el !== document.documentElement) guesses.push(el);
  }
  // A handler on a wrapper around real controls is event delegation, not a button.
  for (const el of guesses) if (!el.querySelector(SELECTOR) && !el.closest("a[href],button")) found.add(el);

  const modal = openModal();
  const out: Focusable[] = [];
  for (const el of found) {
    if ((el as HTMLButtonElement).disabled || (modal && !contains(modal, el))) continue;
    const rect = visibleRect(el);
    if (!rect) continue;
    if (el instanceof HTMLIFrameElement) {
      if (rect.right - rect.left < 80 || rect.bottom - rect.top < 60 || !isEnterable(el)) continue;
    }
    if (onScreen(rect) && !tapPoint(el, rect)) continue;
    // A card and its only link often share one outline. Stopping on both feels broken.
    const twin = out.findIndex(
      ({ rect: o }) =>
        Math.abs(o.left - rect.left) < 6 &&
        Math.abs(o.top - rect.top) < 6 &&
        Math.abs(o.right - rect.right) < 6 &&
        Math.abs(o.bottom - rect.bottom) < 6,
    );
    if (twin < 0) out.push({ el, rect });
    // Players wrap the video in a focusable box. The video is what we need to recognise.
    else if (el instanceof HTMLVideoElement) out[twin] = { el, rect };
  }
  return out;
}

export function isTextField(el: Element | null): boolean {
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !/^(button|submit|reset|checkbox|radio|range|color|file|image)$/.test(el.type);
  return el instanceof HTMLElement && el.isContentEditable;
}
