// Reads rows for the native home screen out of a web page.
import { contains, parseUrl, queryAll } from "./dom.ts";
import type { Card, RowQuery } from "./protocol.ts";
import { valid } from "./profile.ts";

const MAX_CARDS = 40;

/** `img.poster@data-src` is a selector and an attribute. A bare `@href` means the card itself. */
function split(query: string): [selector: string, attribute: string | null] {
  const at = query.lastIndexOf("@");
  return at < 0 || query.includes("]", at) ? [query, null] : [query.slice(0, at), query.slice(at + 1)];
}

function find(card: Element, selector: string): Element | null {
  if (!selector) return card;
  return card.querySelector(selector) ?? queryAll(selector).find((el) => contains(card, el)) ?? null;
}

const absolute = (address: string | null | undefined) =>
  parseUrl(address, document.baseURI)?.href ?? null;

function picture(el: Element): string | null {
  if (el instanceof HTMLImageElement) return el.currentSrc || el.src || null;
  return /url\(["']?(.+?)["']?\)/.exec(getComputedStyle(el).backgroundImage)?.[1] ?? null;
}

export function readRow({ items, link, label, image }: RowQuery): Card[] {
  const queries = [link, label, ...(image ? [image] : [])].map((q) => split(q)[0]).filter(Boolean);
  if (![items, ...queries].every(valid)) return [];
  const cards = new Map<string, Card>();
  for (const card of queryAll(items)) {
    if (cards.size >= MAX_CARDS) break;
    const read = (query: string, fallback: (el: Element) => string | null) => {
      const [selector, attribute] = split(query);
      const el = find(card, selector);
      return el && (attribute ? el.getAttribute(attribute) : fallback(el));
    };
    const href = absolute(read(link, (el) => el.getAttribute("href")));
    const text = read(label, (el) => el.textContent)?.replace(/\s+/g, " ").trim();
    if (!href || !text || cards.has(href)) continue;
    cards.set(href, { link: href, label: text, image: (image && absolute(read(image, picture))) || null });
  }
  return [...cards.values()];
}

/** Pages fill themselves in late. Waits until nothing more is being added, or gives up. */
export function readRows(queries: RowQuery[], done: (found: Card[][]) => void): void {
  const started = performance.now();
  let last = "";
  let same = 0;
  const timer = setInterval(() => {
    const found = queries.map(readRow);
    const counts = found.map((cards) => cards.length).join();
    same = counts === last ? same + 1 : 0;
    last = counts;
    const ready = same >= 3 && found.every((cards) => cards.length > 0) && document.readyState !== "loading";
    if (!ready && performance.now() - started < 12_000) return;
    clearInterval(timer);
    done(found);
  }, 300);
}
