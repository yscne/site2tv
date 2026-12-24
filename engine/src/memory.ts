import { queryAll } from "./dom.ts";

/** Enough to find the same card again after leaving a page and coming back. */
interface Place {
  href: string | null;
  text: string;
  index: number;
  scroll: number;
}

const KEY = "__s2tv_place:";
const label = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 80);

function twins(tag: string, href: string | null, text: string): Element[] {
  return queryAll(tag).filter((el) => (href ? el.getAttribute("href") === href : label(el) === text));
}

export function remember(el: Element): void {
  const href = el.getAttribute("href");
  const text = label(el);
  const tag = el.tagName.toLowerCase();
  const place: Place & { tag: string } = { tag, href, text, index: twins(tag, href, text).indexOf(el), scroll: scrollY };
  try {
    sessionStorage.setItem(KEY + location.href, JSON.stringify(place));
  } catch {
    // Storage can be blocked. Focus then starts at the top, as on a first visit.
  }
}

export function recall(): Element | null {
  try {
    const saved = sessionStorage.getItem(KEY + location.href);
    if (!saved) return null;
    const place = JSON.parse(saved) as Place & { tag: string };
    const same = twins(place.tag, place.href, place.text);
    const el = same[place.index] ?? same[0] ?? null;
    // Lists that load as you scroll need to be back at the old position before the card exists.
    if (!el && scrollY < place.scroll) scrollTo(0, place.scroll);
    return el;
  } catch {
    return null;
  }
}
