import { onShadowRoot } from "./dom.ts";

/** Hints for one site, from its profile. The shell hands them over by wrapping this script. */
export interface PageProfile {
  css?: string;
  hidden?: string[];
  focusable?: string[];
  player?: string;
  viewportWidth?: number;
}

declare const __s2tvProfile: PageProfile | undefined;
const given: PageProfile = typeof __s2tvProfile === "undefined" ? {} : __s2tvProfile;

/** Selectors this browser does not understand. One typo must not stop the whole engine. */
export const badSelectors: string[] = [];

export function valid(selector: string): boolean {
  try {
    document.createDocumentFragment().querySelector(selector);
    return true;
  } catch {
    badSelectors.push(selector);
    return false;
  }
}

export const focusable = (given.focusable ?? []).filter(valid);
export const player = given.player && valid(given.player) ? given.player : null;

export function applyProfile(isTop: boolean): void {
  const hide = (given.hidden ?? []).filter(valid).map((s) => `${s} { display: none !important }`);
  const css = [given.css ?? "", ...hide].join("\n").trim();
  if (css) {
    // Unlike a style element, a constructed sheet also works on sites that forbid inline styles.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    const add = (root: Document | ShadowRoot) => {
      if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    };
    add(document);
    // Components set their own sheets right after creating the root, so come after them.
    onShadowRoot((root) => queueMicrotask(() => add(root)));
  }
  if (isTop && given.viewportWidth) keepWidth(given.viewportWidth);
}

function keepWidth(width: number): void {
  const wanted = `width=${width}`;
  const apply = () => {
    const head = document.head;
    if (!head) return;
    const metas = head.querySelectorAll<HTMLMetaElement>("meta[name=viewport]");
    if (!metas.length) {
      const meta = document.createElement("meta");
      meta.name = "viewport";
      head.append(meta);
      meta.content = wanted;
    }
    for (const meta of metas) if (meta.content !== wanted) meta.content = wanted;
  };
  const observer = new MutationObserver(apply);
  observer.observe(document, { childList: true, subtree: true });
  window.addEventListener("load", () => {
    apply();
    observer.disconnect();
  });
}
